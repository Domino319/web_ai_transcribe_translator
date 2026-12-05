/**
 * 表示中セッションの状態管理と IndexedDB 永続化の仲介
 *
 * - 画面表示はインメモリ状態を即時更新し、IndexedDB 書き込みは直列キューで非同期に行う。
 *   保存に失敗しても表示・文字起こしは止めない（onStorageError で警告のみ）。
 * - partial は保存しない（contracts.ts PartialUtterance の不変条件）。
 */
import type {
  MeetingSession,
  PartialUtterance,
  SessionRepository,
  SessionUsageMetrics,
  SpeakerTurnBlock,
  UtteranceSegment,
} from '../types/contracts';
import { createEmptyUsage } from '../storage/indexedDbSessionRepository';
import {
  appendSegmentToBlocks,
  applyTranslationPatch,
  settleInterruptedTranslations,
  type SegmentTranslationPatch,
} from '../storage/sessionBlocks';
import { newId } from '../utils/format';

export type SessionViewMode = 'empty' | 'live' | 'viewing';

export type SessionEvent =
  | { type: 'reset' }
  | { type: 'mode'; mode: SessionViewMode }
  | { type: 'block'; block: SpeakerTurnBlock; newSegment: boolean }
  | { type: 'partial'; partial: PartialUtterance | null }
  | { type: 'usage'; usage: SessionUsageMetrics };

/** 使用量の IndexedDB 書き込みをまとめる間隔（W4: 翻訳完了ごとの書き込みを間引く） */
const USAGE_FLUSH_INTERVAL_MS = 2000;

/** 会議の作成に失敗し、まだ IndexedDB に保存できていないライブセッション */
interface UnstoredSession {
  title: string;
  targetLanguage: string;
  /** 再作成に成功した後の保存先 ID（画面側の sessionId とは異なる） */
  storedId: string | null;
  /** 保存待ちの確定発話 */
  backlog: UtteranceSegment[];
}

export class SessionController {
  private _session: MeetingSession | null = null;
  private _mode: SessionViewMode = 'empty';
  private _partial: PartialUtterance | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  /** 書き込みキューに積まれて未完了のタスク数 */
  private pendingWriteCount = 0;
  /** デバウンス中でまだキューに積んでいない使用量（sessionId → 最新値） */
  private readonly pendingUsage = new Map<string, SessionUsageMetrics>();
  private usageTimer: ReturnType<typeof setTimeout> | null = null;
  /** 作成に失敗したセッション（画面側の sessionId → 保存待ち情報） */
  private readonly unstored = new Map<string, UnstoredSession>();
  /** このページで開始したセッション（翻訳がまだ実行中の可能性がある） */
  private readonly startedHere = new Set<string>();
  /** 削除済みセッション（遅れて届いた翻訳・使用量を書き込まない） */
  private readonly deletedIds = new Set<string>();
  private listeners = new Set<(e: SessionEvent) => void>();

  constructor(
    private readonly repo: SessionRepository,
    private readonly onStorageError: (error: Error) => void
  ) {}

  get session(): MeetingSession | null {
    return this._session;
  }
  /** 表示中セッションの IndexedDB 上の ID */
  get storedSessionId(): string | null {
    const id = this._session?.sessionId;
    return id === undefined ? null : (this.unstored.get(id)?.storedId ?? id);
  }
  get mode(): SessionViewMode {
    return this._mode;
  }
  get partial(): PartialUtterance | null {
    return this._partial;
  }

  subscribe(listener: (e: SessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: SessionEvent): void {
    for (const l of this.listeners) l(e);
  }

  /** IndexedDB 書き込みを直列化する。失敗してもキューは継続する */
  private enqueue(task: () => Promise<unknown>): void {
    this.pendingWriteCount++;
    this.writeQueue = this.writeQueue
      .then(task)
      .then(
        () => undefined,
        (e: unknown) => this.onStorageError(e instanceof Error ? e : new Error(String(e)))
      )
      .finally(() => {
        this.pendingWriteCount--;
      });
  }

  /** セッションへの書き込みをキューへ積む。削除済みなら何もしない */
  private enqueueWrite(sessionId: string, write: (storedId: string) => Promise<unknown>): void {
    this.enqueue(async () => {
      const storedId = await this.ensureStored(sessionId);
      if (!this.deletedIds.has(storedId)) await write(storedId);
    });
  }

  /** 作成に失敗していたセッションなら作成し直し、保存待ちの発話を書き込む。保存先の ID を返す */
  private async ensureStored(sessionId: string): Promise<string> {
    const unstored = this.unstored.get(sessionId);
    if (!unstored) return sessionId;
    if (unstored.storedId === null) {
      const created = await this.repo.createSession(unstored.title, unstored.targetLanguage);
      unstored.storedId = created.sessionId;
      this.startedHere.add(created.sessionId);
    }
    while (unstored.backlog.length > 0 && !this.deletedIds.has(unstored.storedId)) {
      await this.repo.appendCommittedSegment(unstored.storedId, unstored.backlog[0]);
      unstored.backlog.shift();
    }
    return unstored.storedId;
  }

  /** デバウンス中の使用量を即座に書き込みキューへ積む */
  flushUsage(): void {
    if (this.usageTimer) clearTimeout(this.usageTimer);
    this.usageTimer = null;
    for (const [sessionId, usage] of this.pendingUsage) {
      this.enqueueWrite(sessionId, (id) => this.repo.updateUsage(id, usage));
    }
    this.pendingUsage.clear();
  }

  /** 書き込みキューが空になるまで待つ（履歴一覧を開く前などに使用） */
  flush(): Promise<void> {
    this.flushUsage();
    return this.writeQueue;
  }

  /** IndexedDB への未保存データ（実行待ちキュー・デバウンス中の使用量・保存待ちの発話）が残っているか */
  hasPendingWrites(): boolean {
    return (
      this.pendingWriteCount > 0 ||
      this.pendingUsage.size > 0 ||
      [...this.unstored.values()].some((u) => u.backlog.length > 0)
    );
  }

  async startLiveSession(title: string, targetLanguage: string): Promise<MeetingSession> {
    let session: MeetingSession;
    try {
      session = await this.repo.createSession(title, targetLanguage);
    } catch (e) {
      // IndexedDB が使えない環境でも文字起こし表示は継続させる（保存は次の発話以降で再試行する）
      this.onStorageError(e instanceof Error ? e : new Error(String(e)));
      const now = Date.now();
      session = {
        sessionId: newId('ses'),
        title,
        createdAtMs: now,
        updatedAtMs: now,
        targetLanguage,
        blocks: [],
        usage: createEmptyUsage(),
      };
      this.unstored.set(session.sessionId, { title, targetLanguage, storedId: null, backlog: [] });
    }
    this.startedHere.add(session.sessionId);
    // リポジトリが返したオブジェクトと共有しないよう複製して保持する
    this._session = structuredClone(session);
    this._mode = 'live';
    this._partial = null;
    this.emit({ type: 'reset' });
    return this._session;
  }

  /** 履歴から復元したセッションを閲覧モードで表示する */
  async openSession(sessionId: string): Promise<boolean> {
    await this.flush();
    const session = await this.repo.getSession(sessionId);
    if (!session) return false;
    // 以前のページで中断された翻訳は完了しないため、「翻訳中…」のまま残さない
    if (!this.startedHere.has(sessionId)) settleInterruptedTranslations(session.blocks);
    this._session = session;
    this._mode = 'viewing';
    this._partial = null;
    this.emit({ type: 'reset' });
    return true;
  }

  close(): void {
    this._session = null;
    this._mode = 'empty';
    this._partial = null;
    this.emit({ type: 'reset' });
  }

  /** ライブセッションを終了し、表示はそのまま閲覧モードに切り替える */
  endLiveSession(): void {
    if (this._mode !== 'live') return;
    this.setPartial(null);
    this.flushUsage();
    this._mode = this._session ? 'viewing' : 'empty';
    this.emit({ type: 'mode', mode: this._mode });
  }

  setPartial(partial: PartialUtterance | null): void {
    if (this._mode !== 'live') return;
    this._partial = partial && partial.text.trim() !== '' ? partial : null;
    this.emit({ type: 'partial', partial: this._partial });
  }

  /** committed 発話を即時表示し、IndexedDB に保存する（翻訳の成否に依存しない） */
  commitSegment(segment: UtteranceSegment): void {
    const session = this._session;
    if (this._mode !== 'live' || !session) return;
    this._partial = null;
    const block = appendSegmentToBlocks(session.blocks, session.sessionId, segment);
    session.updatedAtMs = Math.max(session.updatedAtMs, segment.timestampMs);
    this.emit({ type: 'partial', partial: null });
    this.emit({ type: 'block', block, newSegment: true });
    const unstored = this.unstored.get(session.sessionId);
    if (unstored) {
      unstored.backlog.push(segment);
      this.enqueue(() => this.ensureStored(session.sessionId));
      return;
    }
    const toSave = structuredClone(segment);
    this.enqueueWrite(session.sessionId, (id) => this.repo.appendCommittedSegment(id, toSave));
  }

  /** 翻訳結果を反映する。セッションが切り替わっていても保存は元のセッションへ行う */
  patchTranslation(sessionId: string, segmentId: string, patch: SegmentTranslationPatch): void {
    const session = this._session;
    if (session && session.sessionId === sessionId) {
      const block = applyTranslationPatch(session.blocks, segmentId, patch);
      if (block) this.emit({ type: 'block', block, newSegment: false });
    }
    const toSave = structuredClone(patch);
    this.enqueueWrite(sessionId, (id) => this.repo.updateSegmentTranslation(id, segmentId, toSave));
  }

  updateUsage(sessionId: string, usage: SessionUsageMetrics): void {
    const session = this._session;
    if (session && session.sessionId === sessionId) {
      session.usage = { ...usage };
      this.emit({ type: 'usage', usage: session.usage });
    }
    // 書き込みはデバウンスし、USAGE_FLUSH_INTERVAL_MS ごと（＋会議終了時）にまとめて保存する
    this.pendingUsage.set(sessionId, { ...usage });
    this.usageTimer ??= setTimeout(() => this.flushUsage(), USAGE_FLUSH_INTERVAL_MS);
  }

  /** 履歴からセッションを削除する。表示中なら閉じる */
  async deleteSession(sessionId: string): Promise<void> {
    // 実行中の翻訳が削除後に届いても書き込まないよう、削除の前に印を付ける
    this.deletedIds.add(sessionId);
    try {
      await this.repo.deleteSession(sessionId);
    } catch (e) {
      this.deletedIds.delete(sessionId);
      throw e;
    }
    if (this.storedSessionId === sessionId && this._mode !== 'live') this.close();
  }
}
