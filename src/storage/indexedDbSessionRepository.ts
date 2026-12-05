/**
 * IndexedDB による SessionRepository 実装（ブラウザ内のみ。サーバーへは一切送信しない）
 *
 * ストア構成:
 * - `sessions`  : MeetingSession 全体（keyPath: sessionId）
 * - `summaries` : MeetingSessionSummary（一覧表示用の軽量レコード、keyPath: sessionId）
 * 両ストアは常に同一トランザクションで更新し、整合性を保つ。
 */
import type {
  MeetingSession,
  MeetingSessionSummary,
  SessionRepository,
  SessionUsageMetrics,
  SpeakerTurnBlock,
  UtteranceSegment,
} from '../types/contracts';
import { newId } from '../utils/format';
import {
  appendSegmentToBlocks,
  applyTranslationPatch,
  countSegments,
  type SegmentTranslationPatch,
} from './sessionBlocks';

const DB_NAME = 'meeting-translator';
const DB_VERSION = 1;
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

function toSummary(session: MeetingSession): MeetingSessionSummary {
  return {
    sessionId: session.sessionId,
    title: session.title,
    createdAtMs: session.createdAtMs,
    updatedAtMs: session.updatedAtMs,
    segmentCount: countSegments(session.blocks),
    estimatedCostUsd: session.usage.estimatedCostUsd,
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

export class IndexedDbSessionRepository implements SessionRepository {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private db(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
            db.createObjectStore(STORE_SESSIONS, { keyPath: 'sessionId' });
          }
          if (!db.objectStoreNames.contains(STORE_SUMMARIES)) {
            db.createObjectStore(STORE_SUMMARIES, { keyPath: 'sessionId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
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

  appendCommittedSegment(sessionId: string, segment: UtteranceSegment): Promise<SpeakerTurnBlock> {
    return this.mutateSession(sessionId, (session) => {
      const block = appendSegmentToBlocks(session.blocks, sessionId, segment);
      session.updatedAtMs = Math.max(session.updatedAtMs, segment.timestampMs);
      return block;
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

  async deleteSession(sessionId: string): Promise<void> {
    const tx = await this.transaction([STORE_SESSIONS, STORE_SUMMARIES], 'readwrite');
    const done = transactionDone(tx);
    tx.objectStore(STORE_SESSIONS).delete(sessionId);
    tx.objectStore(STORE_SUMMARIES).delete(sessionId);
    await done;
  }
}
