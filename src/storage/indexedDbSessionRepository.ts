/**
 * IndexedDB による SessionRepository 実装（ブラウザ内のみ。サーバーへは一切送信しない）
 *
 * ストア構成:
 * - `sessions`  : MeetingSession 全体（keyPath: sessionId）
 * - `summaries` : MeetingSessionSummary（一覧表示用の軽量レコード、keyPath: sessionId）
 * 両ストアは常に同一トランザクションで更新し、整合性を保つ。
 *
 * 版 2（Phase 2 / Step 2）: summaries に履歴パネルの表示用の項目（時間・話者数・言語・翻訳の有無）を足した。
 * 版 1 から開いたときは、sessions から summaries をすべて作り直す。
 *
 * 版の更新は、古い版の接続（Phase 1 のビルドのタブ。onversionchange で閉じない）が開いている間は止まる。
 * そのあいだは onBlocked で知らせ、そのタブが閉じて開けたら解除を知らせる（Step 2 監査 W-1）。
 * 知らせる口は IndexedDB の実装に固有のため、SessionRepository の契約（contracts.ts）には入れない。
 */
import type {
  MeetingSession,
  MeetingSessionSummary,
  SessionRepository,
  RecordingPause,
  SessionUsageMetrics,
  SpeakerTurnBlock,
  TranslationBatch,
  UtteranceSegment,
} from '../types/contracts';
import { newId } from '../utils/format';
import {
  addPauseTo,
  normalizeSpeakerName,
  setSpeakerName,
  appendSegmentToBlocks,
  applyTranslationBatch,
  applyTranslationPatch,
  summarizeSession as toSummary,
  type SegmentTranslationPatch,
} from './sessionBlocks';

const DB_NAME = 'meeting-translator';
const DB_VERSION = 2;
const STORE_SESSIONS = 'sessions';
const STORE_SUMMARIES = 'summaries';

export function createEmptyUsage(): SessionUsageMetrics {
  return {
    sttAudioSeconds: 0,
    haikuInputTokens: 0,
    haikuOutputTokens: 0,
    opusInputTokens: 0,
    opusCacheReadTokens: 0,
    opusOutputTokens: 0,
    estimatedCostUsd: 0,
  };
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export interface IndexedDbSessionRepositoryOptions {
  /**
   * 開くのがほかの接続（古い版のタブ）に止められたら true、その後に開けた・失敗したら false で呼ぶ。
   * 止められている間も開く処理は待ち続け、そのタブが閉じたら続けて成功する
   */
  onBlocked?: (blocked: boolean) => void;
}

export class IndexedDbSessionRepository implements SessionRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(private readonly options: IndexedDbSessionRepositoryOptions = {}) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        let blocked = false;
        const unblock = (): void => {
          if (!blocked) return;
          blocked = false;
          this.options.onBlocked?.(false);
        };
        // 古い版の接続が閉じるまで、更新（onupgradeneeded）も成功も起きない
        req.onblocked = () => {
          if (blocked) return;
          blocked = true;
          this.options.onBlocked?.(true);
        };
        req.onupgradeneeded = (e) => {
          const db = req.result;
          const tx = req.transaction;
          if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
            db.createObjectStore(STORE_SESSIONS, { keyPath: 'sessionId' });
          }
          if (!db.objectStoreNames.contains(STORE_SUMMARIES)) {
            db.createObjectStore(STORE_SUMMARIES, { keyPath: 'sessionId' });
          }
          // 版 1 の summaries には履歴パネルの項目がないため、会議の記録から作り直す（同じ更新のトランザクションの中で行う）
          if (e.oldVersion >= 1 && e.oldVersion < 2 && tx) {
            const summaries = tx.objectStore(STORE_SUMMARIES);
            const cursorReq = tx.objectStore(STORE_SESSIONS).openCursor();
            cursorReq.onsuccess = () => {
              const cursor = cursorReq.result;
              if (!cursor) return;
              summaries.put(toSummary(cursor.value as MeetingSession));
              cursor.continue();
            };
          }
        };
        req.onsuccess = () => {
          unblock();
          const db = req.result;
          // 新しい版のページが開かれたら接続を閉じ、その更新を止めない（次の呼び出しで開き直す）
          db.onversionchange = () => {
            db.close();
            this.dbPromise = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          // 失敗は保存の失敗として別に知らせる（止められた知らせは残さない）
          unblock();
          reject(req.error ?? new Error('IndexedDB open failed'));
        };
      });
      // 失敗時は次回呼び出しで再試行できるようにする
      this.dbPromise.catch(() => {
        this.dbPromise = null;
      });
    }
    return this.dbPromise;
  }

  /** トランザクションを開始する。接続がブラウザ側で閉じられていた場合は 1 回だけ開き直す */
  private async transaction(stores: string | string[], mode: IDBTransactionMode): Promise<IDBTransaction> {
    const opened = this.db();
    const db = await opened;
    try {
      return db.transaction(stores, mode);
    } catch (e) {
      if (!(e instanceof DOMException) || e.name !== 'InvalidStateError') throw e;
      // 並行する呼び出しが既に開き直していれば、その接続を使う
      if (this.dbPromise === opened) this.dbPromise = null;
      return (await this.db()).transaction(stores, mode);
    }
  }

  /**
   * 1 セッションを読み込み → 変更 → 保存（summary も同時更新）を単一の readwrite トランザクションで行う。
   * IndexedDB は同一スコープの readwrite トランザクションを作成順に直列実行するため、連続呼び出しでも競合しない。
   */
  private async mutateSession<R>(
    sessionId: string,
    mutate: (session: MeetingSession) => R
  ): Promise<R> {
    const tx = await this.transaction([STORE_SESSIONS, STORE_SUMMARIES], 'readwrite');
    const done = transactionDone(tx);
    const sessions = tx.objectStore(STORE_SESSIONS);
    const summaries = tx.objectStore(STORE_SUMMARIES);
    let result: R | undefined;
    let mutateError: unknown = null;

    const getReq = sessions.get(sessionId);
    getReq.onsuccess = () => {
      const session = getReq.result as MeetingSession | undefined;
      if (!session) {
        mutateError = new Error(`Session not found: ${sessionId}`);
        tx.abort();
        return;
      }
      try {
        result = mutate(session);
      } catch (e) {
        mutateError = e;
        tx.abort();
        return;
      }
      sessions.put(session);
      summaries.put(toSummary(session));
    };

    try {
      await done;
    } catch (e) {
      throw mutateError ?? e;
    }
    if (mutateError) throw mutateError;
    return result as R;
  }

  async createSession(title: string, targetLanguage: string): Promise<MeetingSession> {
    const now = Date.now();
    const session: MeetingSession = {
      sessionId: newId('ses'),
      title,
      createdAtMs: now,
      updatedAtMs: now,
      targetLanguage,
      blocks: [],
      usage: createEmptyUsage(),
    };
    const tx = await this.transaction([STORE_SESSIONS, STORE_SUMMARIES], 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(STORE_SESSIONS).put(session);
    tx.objectStore(STORE_SUMMARIES).put(toSummary(session));
    await done;
    return session;
  }

  async saveImportedSession(session: MeetingSession): Promise<void> {
    const tx = await this.transaction([STORE_SESSIONS, STORE_SUMMARIES], 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(STORE_SESSIONS).put(session);
    tx.objectStore(STORE_SUMMARIES).put(toSummary(session));
    await done;
  }

  appendCommittedSegment(sessionId: string, segment: UtteranceSegment): Promise<SpeakerTurnBlock> {
    return this.mutateSession(sessionId, (session) => {
      const block = appendSegmentToBlocks(session.blocks, sessionId, segment, session.pauses);
      session.updatedAtMs = Math.max(session.updatedAtMs, segment.timestampMs);
      return block;
    });
  }

  async addPause(sessionId: string, pause: RecordingPause): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      addPauseTo(session, pause);
    });
  }

  async updateSegmentTranslation(
    sessionId: string,
    segmentId: string,
    patch: SegmentTranslationPatch
  ): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      if (!applyTranslationPatch(session.blocks, segmentId, patch)) {
        throw new Error(`Segment not found: ${segmentId}`);
      }
      session.updatedAtMs = Date.now();
    });
  }

  async saveTranslations(sessionId: string, batch: TranslationBatch): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      applyTranslationBatch(session, batch);
    });
  }

  async updateUsage(sessionId: string, usage: SessionUsageMetrics): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      session.usage = { ...usage };
      session.updatedAtMs = Date.now();
    });
  }

  async getSession(sessionId: string): Promise<MeetingSession | null> {
    const tx = await this.transaction(STORE_SESSIONS, 'readonly');
    const session = await requestToPromise<MeetingSession | undefined>(
      tx.objectStore(STORE_SESSIONS).get(sessionId) as IDBRequest<MeetingSession | undefined>
    );
    return session ?? null;
  }

  async listSessions(): Promise<MeetingSessionSummary[]> {
    const tx = await this.transaction(STORE_SUMMARIES, 'readonly');
    const all = await requestToPromise<MeetingSessionSummary[]>(
      tx.objectStore(STORE_SUMMARIES).getAll() as IDBRequest<MeetingSessionSummary[]>
    );
    return all.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  async renameSpeaker(sessionId: string, speakerId: string, name: string): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      setSpeakerName(session, speakerId, normalizeSpeakerName(name));
    });
  }

  async updateTitle(sessionId: string, title: string): Promise<void> {
    await this.mutateSession(sessionId, (session) => {
      session.title = title;
    });
  }

  async deleteSession(sessionId: string): Promise<void> {
    const tx = await this.transaction([STORE_SESSIONS, STORE_SUMMARIES], 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.objectStore(STORE_SUMMARIES).delete(sessionId);
    await done;
  }
}
