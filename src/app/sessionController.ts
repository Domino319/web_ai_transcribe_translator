/**
 * 表示中セッションの状態管理と IndexedDB 永続化の仲介
 *
 * - 画面表示はインメモリ状態を即時更新し、IndexedDB 書き込みは直列キューで非同期に行う。
 *   保存に失敗しても表示・文字起こしは止めず、書き込みを残して次の機会に順番どおり再試行する。
 * - partial は保存しない（contracts.ts PartialUtterance の不変条件）。
 */
import type {
  MeetingSession,
  PartialUtterance,
  RecordingPause,
  SessionRepository,
  SessionUsageMetrics,
  SpeakerTurnBlock,
  TranslationBatch,
  UtteranceSegment,
} from '../types/contracts';
import { createEmptyUsage } from '../storage/indexedDbSessionRepository';
import {
  addPauseTo,
  normalizeSpeakerName,
  setSpeakerName,
  appendSegmentToBlocks,
  applyTranslationBatch,
  applyTranslationPatch,
  findSegment,
  settleInterruptedTranslations,
  type SegmentTranslationPatch,
} from '../storage/sessionBlocks';
import { S } from '../ui/strings';
import { newId } from '../utils/format';

export type SessionViewMode = 'empty' | 'live' | 'viewing';

export type SessionEvent =
  | { type: 'reset' }
  | { type: 'mode'; mode: SessionViewMode }
  | { type: 'block'; block: SpeakerTurnBlock; newSegment: boolean }
  | { type: 'partial'; partial: PartialUtterance | null }
  | { type: 'usage'; usage: SessionUsageMetrics }
  /** 表示中の会議のタイトルが変わった */
  | { type: 'title'; title: string }
  /** 記録中の会議に一時停止の区間を足した（再開したとき。Phase 2 / Step 6.5） */
  | { type: 'pause'; pause: RecordingPause }
  /** 表示中の会議の話者の名前が変わった（Phase 2 / Step 7-A。names は変えたあとの全部の名前） */
  | { type: 'speakerNames'; names: Record<string, string> }
  /** 終了済み会議の保存先が消えていたため、未保存の発話を破棄した */
  | { type: 'discarded'; sessionId: string; title: string; segmentCount: number }
  /**
   * 記録の開始で、会議の作成（IndexedDB）を CREATE_WAIT_MS 待ちきれなかった（true）／その作成が終わった（false。成功・失敗とも）。
   * true は待ちきれない作成のたびに知らせる（閉じた帯も、新しい記録では出し直すため。Step 2 再々監査の監査 Nit-1）。
   * false は、待ちきれない作成がすべて終わったときに 1 回だけ知らせる。
   * 理由（ほかのタブに止められている・単に遅い）は区別しない（Step 2 再々監査）
   */
  | { type: 'createStalled'; stalled: boolean };

/** 使用量の IndexedDB 書き込みをまとめる間隔（W4: 翻訳完了ごとの書き込みを間引く） */
const USAGE_FLUSH_INTERVAL_MS = 2000;
/** 保存に失敗したときの自動再試行の間隔（失敗が続くたびに倍にし、上限で止める） */
const SAVE_RETRY_MIN_MS = 5000;
const SAVE_RETRY_MAX_MS = 60000;
/**
 * 記録の開始で、会議の作成（IndexedDB）を待つ長さ。これを過ぎたら記録を先に始め、作成は保存の順番の中で待つ。
 * 古い版のタブが IndexedDB の更新を止めていると、作成はそのタブが閉じるまで終わらないため（Step 2 監査 W-1）
 */
export const CREATE_WAIT_MS = 2000;

type PendingWrite =
  | { type: 'segment'; segment: UtteranceSegment }
  | { type: 'translation'; segmentId: string; patch: SegmentTranslationPatch }
  /** 記録のあとの翻訳の 1 回分（Phase 2 / Step 8-C） */
  | { type: 'translations'; batch: TranslationBatch }
  | { type: 'title'; title: string }
  | { type: 'pause'; pause: RecordingPause }
  | { type: 'speaker'; speakerId: string; name: string };

/** このページで開始した会議（と、記録のあとで翻訳した会議）の保存状態 */
interface SessionSave {
  title: string;
  targetLanguage: string;
  /** IndexedDB 上の ID（作成し直すと画面側の sessionId と異なる）。未作成なら null */
  storedId: string | null;
  /** 未保存の書き込み（古い順）。保存に成功するまで残す */
  writes: PendingWrite[];
  /** 未保存の使用量（累計値なので最新だけ残す） */
  usage: SessionUsageMetrics | null;
  /** 履歴から削除された（以降は書き込まない） */
  deleted: boolean;
  /** 発言のない会議として捨てた（discardEmptyLive）。「すべて消す」の失敗で印を戻さない */
  discarded: boolean;
  /** 記録の開始で待ちきれなかった、作成中の会議（終わったら storedId にする。作り直さない） */
  creating: Promise<MeetingSession> | null;
  /** 音声ファイルから作った、まだ保存していない会議（Phase 2 / Step 8-A）。createSession の代わりに、これを一度に保存する */
  imported: MeetingSession | null;
  /**
   * 履歴から開いた会議を、記録のあとの翻訳のために登録したもの（Phase 2 / Step 8-C）。
   * このページで記録した会議と違い、リアルタイムの翻訳は進行していない
   */
  adopted: boolean;
}

export class SessionController {
  private _session: MeetingSession | null = null;
  private _mode: SessionViewMode = 'empty';
  private _partial: PartialUtterance | null = null;
  /** 実行中の保存処理。保存は必ずこの後ろにつなげて直列化する */
  private saving: Promise<void> = Promise.resolve();
  /** デバウンス中の使用量（sessionId → 最新値） */
  private readonly pendingUsage = new Map<string, SessionUsageMetrics>();
  private usageTimer: ReturnType<typeof setTimeout> | null = null;
  /** 画面側の sessionId → 保存状態 */
  private readonly saves = new Map<string, SessionSave>();
  private storageFailed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryDelayMs = SAVE_RETRY_MIN_MS;
  private listeners = new Set<(e: SessionEvent) => void>();
  /** 保存しない会議（デモ）の sessionId。IndexedDB には作らず、書き込みもしない（CLAUDE.md §4-C-3） */
  private ephemeralId: string | null = null;
  /** 記録の開始で待ちきれず、まだ終わっていない会議の作成の数（createStalled の知らせに使う） */
  private stalledCreates = 0;

  constructor(
    private readonly repo: SessionRepository,
    /** 保存に失敗したらエラー、その後すべて保存できたら null を通知する */
    private readonly onStorageStatus: (error: Error | null) => void
  ) {}

  get session(): MeetingSession | null {
    return this._session;
  }
  /**
   * 表示中セッションの IndexedDB 上の ID。
   * このページで記録した会議で、保存先がまだない（作成待ち・作成の失敗）なら null（画面側の仮の ID は返さない。Step 2 再監査 W-A）
   */
  get storedSessionId(): string | null {
    const id = this._session?.sessionId;
    if (id === undefined) return null;
    const save = this.saves.get(id);
    return save ? save.storedId : id;
  }
  /** 表示中の会議が保存しない会議（デモ）か */
  get isEphemeral(): boolean {
    return this._session !== null && this._session.sessionId === this.ephemeralId;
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

  private reportStorageError(e: unknown): void {
    this.storageFailed = true;
    this.onStorageStatus(e instanceof Error ? e : new Error(String(e)));
  }

  /** 未保存の書き込みをすべて試みる。失敗した会議の分は残し、他の会議の保存は続ける */
  private save(): Promise<void> {
    this.saving = this.saving.then(async () => {
      for (const [liveId, save] of this.saves) {
        try {
          await this.saveSession(liveId, save);
        } catch (e) {
          this.reportStorageError(e);
        }
      }
      if (this.hasUnsavedSession()) {
        // 会議の終了後など、次の発話や操作がなくても保存を再試行する
        this.scheduleRetry();
      } else {
        this.retryDelayMs = SAVE_RETRY_MIN_MS;
        if (this.storageFailed) {
          this.storageFailed = false;
          this.onStorageStatus(null);
        }
      }
    });
    return this.saving;
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(delay * 2, SAVE_RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.save();
    }, delay);
  }

  /** 保存処理と直列に実行する（実行中は保存が進まない）。失敗しても後続の保存は止めない */
  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.saving.then(task);
    this.saving = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private isLive(liveId: string): boolean {
    return this._mode === 'live' && this._session?.sessionId === liveId;
  }

  private async saveSession(liveId: string, save: SessionSave): Promise<void> {
    while (!save.deleted) {
      if (save.storedId === null) {
        const creating = save.creating;
        if (creating) {
          // 記録の開始で始めた作成の終わりを待つ（二重に作らない）。失敗したら次の機会に作り直す
          save.creating = null;
          // 待っているあいだに変えたタイトルは、書き込みの列（title）に入っているので、作成のあとで書き込まれる
          save.storedId = (await creating).sessionId;
          continue;
        }
        const imported = save.imported;
        if (imported) {
          await this.repo.saveImportedSession(imported);
          save.imported = null;
          save.storedId = imported.sessionId;
          continue;
        }
        save.storedId = (await this.repo.createSession(save.title, save.targetLanguage)).sessionId;
        continue;
      }
      const write = save.writes.length > 0 ? save.writes[0] : null;
      const usage = save.usage;
      if (!write && !usage) return;
      try {
        if (write?.type === 'segment') await this.repo.appendCommittedSegment(save.storedId, write.segment);
        else if (write?.type === 'title') await this.repo.updateTitle(save.storedId, write.title);
        else if (write?.type === 'pause') await this.repo.addPause(save.storedId, write.pause);
        else if (write?.type === 'speaker') await this.repo.renameSpeaker(save.storedId, write.speakerId, write.name);
        else if (write?.type === 'translations') await this.repo.saveTranslations(save.storedId, write.batch);
        else if (write) await this.repo.updateSegmentTranslation(save.storedId, write.segmentId, write.patch);
        else if (usage) await this.repo.updateUsage(save.storedId, usage);
      } catch (e) {
        // 保存先が消えていなければ一時的な失敗とみなし、書き込みを残して次の機会に再試行する
        const stored = await this.repo.getSession(save.storedId);
        const targetExists = stored && (write?.type !== 'translation' || findSegment(stored.blocks, write.segmentId));
        if (targetExists) throw e;
        if (write?.type === 'segment') {
          if (this.isLive(liveId)) {
            // 記録中の会議がサイトデータの消去などで消えた場合は、作成し直して以降の発話を保存する
            save.storedId = null;
            continue;
          }
          // 終了済みの会議が消えていた（サイトデータの消去等）場合は作り直さず、未保存分を破棄して知らせる。
          // 保存状態も取り除き、後から届く翻訳結果を溜め込まないようにする
          const segmentCount = save.writes.filter((w) => w.type === 'segment').length;
          save.deleted = true;
          save.writes = [];
          save.usage = null;
          this.saves.delete(liveId);
          this.pendingUsage.delete(liveId);
          this.emit({ type: 'discarded', sessionId: liveId, title: save.title, segmentCount });
          return;
        }
        // 消えた発話の翻訳・消えた会議の使用量・タイトル・一時停止の区間・話者の名前は保存先がないため、書き込み済みとして扱う
      }
      if (write) save.writes.shift();
      else if (save.usage === usage) save.usage = null;
    }
  }

  private hasUnsavedSession(): boolean {
    return [...this.saves.values()].some(
      (s) => !s.deleted && (s.storedId === null || s.writes.length > 0 || s.usage !== null)
    );
  }

  private enqueueWrite(sessionId: string, write: PendingWrite): void {
    const save = this.saves.get(sessionId);
    if (!save) return;
    save.writes.push(write);
    void this.save();
  }

  /** デバウンス中の使用量も含めて未保存データの保存（再試行）を行い、完了を待つ。失敗しても例外は投げない */
  flush(): Promise<void> {
    if (this.usageTimer) clearTimeout(this.usageTimer);
    this.usageTimer = null;
    for (const [sessionId, usage] of this.pendingUsage) {
      const save = this.saves.get(sessionId);
      if (save) save.usage = usage;
    }
    this.pendingUsage.clear();
    return this.save();
  }

  /** IndexedDB への未保存データが残っているか */
  hasPendingWrites(): boolean {
    return this.pendingUsage.size > 0 || this.hasUnsavedSession();
  }

  /**
   * 保存しない会議（デモ）を始める。IndexedDB を使わず、発言・翻訳・使用量も書き込まない。
   * 保存先の登録（saves）がないため、commitSegment・patchTranslation・updateUsage の書き込みは行われない。
   */
  startEphemeralSession(title: string, targetLanguage: string): MeetingSession {
    void this.flush();
    const now = Date.now();
    const session: MeetingSession = {
      sessionId: newId('demo'),
      title,
      createdAtMs: now,
      updatedAtMs: now,
      targetLanguage,
      blocks: [],
      usage: createEmptyUsage(),
    };
    this.ephemeralId = session.sessionId;
    this._session = session;
    this._mode = 'live';
    this._partial = null;
    this.emit({ type: 'reset' });
    return session;
  }

  async startLiveSession(title: string, targetLanguage: string): Promise<MeetingSession> {
    // 以前の会議の未保存データを再試行する（会議の開始は待たせない）
    void this.flush();
    let created: MeetingSession | null = null;
    let creating: Promise<MeetingSession> | null = null;
    const pending = this.repo.createSession(title, targetLanguage);
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      created = await Promise.race([
        pending,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), CREATE_WAIT_MS);
        }),
      ]);
      if (!created) {
        // 作成が終わらない（ほかのタブに止められているなど）。記録は先に始め、作成は保存の順番の中で待つ
        creating = pending;
        pending.catch(() => undefined);
        // 保存が進んでいないことを、ほかのタブの onblocked を待たずに知らせる（Chrome は、ほかのタブの要求の
        // うしろに並んだ要求に blocked を知らせないことがある。Step 2 再々監査）
        this.stalledCreates += 1;
        this.emit({ type: 'createStalled', stalled: true });
        const settled = (): void => {
          this.stalledCreates -= 1;
          if (this.stalledCreates === 0) this.emit({ type: 'createStalled', stalled: false });
        };
        pending.then(settled, settled);
      }
    } catch (e) {
      // IndexedDB が使えない環境でも文字起こし表示は継続させる（作成は次の保存時に再試行する）
      this.reportStorageError(e);
    } finally {
      if (timer) clearTimeout(timer);
    }
    const now = Date.now();
    const session: MeetingSession = created ?? {
      sessionId: newId('ses'),
      title,
      createdAtMs: now,
      updatedAtMs: now,
      targetLanguage,
      blocks: [],
      usage: createEmptyUsage(),
    };
    this.saves.set(session.sessionId, {
      title,
      targetLanguage,
      storedId: created ? created.sessionId : null,
      writes: [],
      usage: null,
      deleted: false,
      discarded: false,
      creating,
      imported: null,
      adopted: false,
    });
    if (creating) void this.save();
    // リポジトリが返したオブジェクトと共有しないよう複製して保持する
    this._session = structuredClone(session);
    this._mode = 'live';
    this._partial = null;
    this.emit({ type: 'reset' });
    return this._session;
  }

  /**
   * 音声ファイルから作った会議を保存し、閲覧モードで表示する（Phase 2 / Step 8-A）。
   * 料金をかけて作った結果なので、保存に失敗しても捨てない。表示したまま、ほかの未保存の書き込みと同じように再試行し、
   * 保存できるまでは離脱の前に確認する（hasPendingWrites）。
   * @returns 最初の保存の試みの完了（失敗しても reject しない。失敗は onStorageStatus で知らせる）
   */
  showImportedSession(session: MeetingSession): Promise<void> {
    if (this._mode === 'live') throw new Error('Cannot import while a session is live');
    this.saves.set(session.sessionId, {
      title: session.title,
      targetLanguage: session.targetLanguage,
      storedId: null,
      writes: [],
      usage: null,
      deleted: false,
      discarded: false,
      creating: null,
      imported: structuredClone(session),
      adopted: false,
    });
    this._session = session;
    this._mode = 'viewing';
    this._partial = null;
    this.emit({ type: 'reset' });
    return this.save();
  }

  private findSaveByStoredId(storedId: string): [string, SessionSave] | undefined {
    return [...this.saves].find(([, save]) => save.storedId === storedId);
  }

  /** 表示中なら返す。作成し直した会議を履歴から開いた場合（ID が保存先のもの）も含む */
  private shownSession(sessionId: string): MeetingSession | null {
    const shown = this._session;
    if (!shown) return null;
    return shown.sessionId === sessionId || shown.sessionId === this.saves.get(sessionId)?.storedId ? shown : null;
  }

  /**
   * 履歴から復元したセッションを閲覧モードで表示する。
   * @param settleInterrupted 完了していない翻訳を「中断」として扱うか。
   *   閲覧専用のタブでは、主タブで記録中の会議の翻訳が進行中の場合があるため false にする
   */
  async openSession(sessionId: string, settleInterrupted = true): Promise<boolean> {
    await this.flush();
    // 読み込みと未保存分の反映の間に保存が進んで発話が抜けないよう、保存処理と直列に行う
    return this.serialized(async () => {
      const session = await this.loadStored(sessionId, settleInterrupted);
      if (!session) return false;
      this._session = session;
      this._mode = 'viewing';
      this._partial = null;
      this.emit({ type: 'reset' });
      return true;
    });
  }

  /** 履歴からのエクスポート用に、未保存の内容も含めて会議を読み込む */
  async loadSession(sessionId: string, settleInterrupted = true): Promise<MeetingSession | null> {
    await this.flush();
    return this.serialized(() => this.loadStored(sessionId, settleInterrupted));
  }

  /** IndexedDB から読み込み、まだ保存できていない内容を反映する（保存処理と直列に呼ぶこと） */
  private async loadStored(sessionId: string, settleInterrupted: boolean): Promise<MeetingSession | null> {
    const session = await this.repo.getSession(sessionId);
    if (!session) return null;
    const found = this.findSaveByStoredId(sessionId);
    if (found) this.applyUnsaved(session, ...found);
    // 以前のページで中断された翻訳は完了しないため、「翻訳中…」のまま残さない
    if ((!found || found[1].adopted) && settleInterrupted) settleInterruptedTranslations(session.blocks);
    return session;
  }

  /** IndexedDB から読み込んだ会議に、まだ保存できていない内容を反映する */
  private applyUnsaved(session: MeetingSession, liveId: string, save: SessionSave): void {
    for (const write of save.writes) {
      if (write.type === 'segment') {
        // 画面側の発話は翻訳で書き換わるため、保存待ちの内容と共有しない
        appendSegmentToBlocks(session.blocks, session.sessionId, structuredClone(write.segment), session.pauses);
        session.updatedAtMs = Math.max(session.updatedAtMs, write.segment.timestampMs);
      } else if (write.type === 'title') {
        session.title = write.title;
      } else if (write.type === 'pause') {
        addPauseTo(session, write.pause);
      } else if (write.type === 'speaker') {
        setSpeakerName(session, write.speakerId, write.name);
      } else if (write.type === 'translations') {
        applyTranslationBatch(session, write.batch);
      } else {
        applyTranslationPatch(session.blocks, write.segmentId, write.patch);
      }
    }
    const usage = this.pendingUsage.get(liveId) ?? save.usage;
    if (usage) session.usage = { ...usage };
  }

  /**
   * 閲覧中の会議で完了していない翻訳を「中断」として扱い、表示を更新する。
   * 閲覧専用のタブが主タブに切り替わったとき（翻訳していた主タブが閉じられ、翻訳が完了しなくなったとき）に使う。
   * 開いた後に主タブが保存した訳を IndexedDB から読み直して表示に反映し、IndexedDB でも完了していない翻訳だけを「中断」にする。
   * IndexedDB には書き込まない。開いた後に記録された発言は追加しない。
   * このタブで記録した会議は翻訳が進行中の場合があるため対象外とする。
   * IndexedDB の読み込みに失敗しても例外は投げない（画面上の内容だけで判断する）。
   * 画面更新の処理（購読側）で起きた例外は reject として返すため、呼び出し側で処理すること。
   */
  async settleShownTranslations(): Promise<void> {
    const session = this._session;
    if (this._mode !== 'viewing' || !session) return;
    if (this.saves.has(session.sessionId) || this.findSaveByStoredId(session.sessionId)) return;
    // 保存・開く・削除の処理と直列に読み込む
    await this.serialized(async () => {
      let stored: MeetingSession | null = null;
      try {
        stored = await this.repo.getSession(session.sessionId);
      } catch {
        // 読み込めない場合は画面上の内容だけで判断する
        stored = null;
      }
      // 読み込み中に別の会議を開いた・閉じた・削除した場合は、古い結果で表示を書き換えない
      if (this._session !== session || this._mode !== 'viewing') return;
      const changed = new Set<SpeakerTurnBlock>();
      if (stored) {
        // IndexedDB でも完了していない翻訳は先に「中断」にしてから比べ、変わっていない発言で更新を出さない
        settleInterruptedTranslations(stored.blocks);
        for (const storedSegment of stored.blocks.flatMap((b) => b.segments)) {
          const shown = findSegment(session.blocks, storedSegment.segmentId);
          if (!shown || !syncTranslation(shown.segment, storedSegment)) continue;
          changed.add(shown.block);
        }
        if (JSON.stringify(stored.usage) !== JSON.stringify(session.usage)) {
          session.usage = { ...stored.usage };
          this.emit({ type: 'usage', usage: session.usage });
        }
      }
      for (const block of session.blocks) {
        const pending = block.segments.some(
          (s) => s.translationStatus === 'draft_pending' || s.translationStatus === 'refining'
        );
        if (!pending) continue;
        settleInterruptedTranslations([block]);
        changed.add(block);
      }
      // ブロック単位で更新し、閲覧中のスクロール位置や原文の展開状態を保つ
      for (const block of session.blocks) {
        if (changed.has(block)) this.emit({ type: 'block', block, newSegment: false });
      }
    });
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
    void this.flush();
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
    const block = appendSegmentToBlocks(session.blocks, session.sessionId, segment, session.pauses);
    session.updatedAtMs = Math.max(session.updatedAtMs, segment.timestampMs);
    this.emit({ type: 'partial', partial: null });
    this.emit({ type: 'block', block, newSegment: true });
    // 画面側の発話は翻訳で書き換わるため、確定時点の内容を複製して保存する
    this.enqueueWrite(session.sessionId, { type: 'segment', segment: structuredClone(segment) });
  }

  /**
   * 記録中の会議に、一時停止した区間を足す（再開したとき。Phase 2 / Step 6.5）。
   * 画面にすぐ反映し（区切りの行）、保存は発言と同じ書き込みの列で順番どおりに行う（区間のあとの発言を別のブロックにするため）
   */
  addPause(pause: RecordingPause): void {
    const session = this._session;
    if (this._mode !== 'live' || !session) return;
    if (!addPauseTo(session, pause)) return;
    this._partial = null;
    this.emit({ type: 'partial', partial: null });
    this.emit({ type: 'pause', pause: { ...pause } });
    this.enqueueWrite(session.sessionId, { type: 'pause', pause: { ...pause } });
  }

  /** 翻訳結果を反映する。セッションが切り替わっていても保存は元のセッションへ行う */
  patchTranslation(sessionId: string, segmentId: string, patch: SegmentTranslationPatch): void {
    const session = this.shownSession(sessionId);
    if (session) {
      const block = applyTranslationPatch(session.blocks, segmentId, patch);
      if (block) this.emit({ type: 'block', block, newSegment: false });
    }
    this.enqueueWrite(sessionId, { type: 'translation', segmentId, patch: structuredClone(patch) });
  }

  /**
   * 表示中の会議に、記録のあとの翻訳を書き込めるようにする（Phase 2 / Step 8-C）。
   * 料金をかけて作った訳なので、保存に失敗しても捨てず、発言と同じ書き込みの列で再試行する。
   * 履歴から開いた会議は、ここでその列に登録する。
   * @returns 書き込みに使う ID。記録中・デモ・会議を表示していないときは null
   */
  beginTranslating(): string | null {
    const session = this._session;
    if (!session || this._mode !== 'viewing' || this.isEphemeral) return null;
    const id = session.sessionId;
    if (this.saves.has(id)) return id;
    const own = this.findSaveByStoredId(id);
    if (own) return own[0];
    this.saves.set(id, {
      title: session.title,
      targetLanguage: session.targetLanguage,
      storedId: id,
      writes: [],
      usage: null,
      deleted: false,
      discarded: false,
      creating: null,
      imported: null,
      adopted: true,
    });
    return id;
  }

  /** 記録のあとの翻訳の 1 回分を表示し、保存する（Phase 2 / Step 8-C）。sessionId は beginTranslating の値 */
  applyTranslations(sessionId: string, batch: TranslationBatch): void {
    const session = this.shownSession(sessionId);
    if (session) {
      for (const block of applyTranslationBatch(session, batch)) this.emit({ type: 'block', block, newSegment: false });
    }
    this.enqueueWrite(sessionId, { type: 'translations', batch: structuredClone(batch) });
  }

  updateUsage(sessionId: string, usage: SessionUsageMetrics): void {
    const session = this.shownSession(sessionId);
    if (session) {
      session.usage = { ...usage };
      this.emit({ type: 'usage', usage: session.usage });
    }
    // 保存しない会議（デモ）の使用量は保存待ちにしない（離脱の確認が出続けないように）
    if (!this.saves.has(sessionId)) return;
    // 書き込みはデバウンスし、USAGE_FLUSH_INTERVAL_MS ごと（＋会議終了時）にまとめて保存する
    this.pendingUsage.set(sessionId, { ...usage });
    this.usageTimer ??= setTimeout(() => void this.flush(), USAGE_FLUSH_INTERVAL_MS);
  }

  /**
   * 表示中の会議のタイトルを変える（記録中・記録後・履歴から開いた会議。デモは保存しないため変えない）。
   * このページで記録した会議は、ほかの書き込みと同じ順番で保存する（保存に失敗しても表示は変え、あとで再試行する）。
   * それ以外の会議は IndexedDB に書き込んでから表示を変える（失敗したら例外を投げ、表示は変えない）。
   * @returns 変えたら true（空・同じタイトル・デモなら false）
   */
  async renameShown(title: string): Promise<boolean> {
    const session = this._session;
    const next = title.trim();
    if (!session || this.isEphemeral || next === '' || next === session.title) return false;
    const own = this.saves.has(session.sessionId)
      ? ([session.sessionId, this.saves.get(session.sessionId)] as const)
      : this.findSaveByStoredId(session.sessionId);
    if (own && own[1] && !own[1].deleted) {
      own[1].title = next;
      session.title = next;
      this.emit({ type: 'title', title: next });
      this.enqueueWrite(own[0], { type: 'title', title: next });
      return true;
    }
    await this.serialized(() => this.repo.updateTitle(session.sessionId, next));
    // 書き込みの間に別の会議を開いた場合は、その会議の表示を変えない
    if (this._session === session) {
      session.title = next;
      this.emit({ type: 'title', title: next });
    }
    return true;
  }

  /**
   * 表示中の会議の話者の名前を変える（Phase 2 / Step 7-A。記録中・記録後・履歴から開いた会議・デモ）。
   * 空にすると名前を消し、元の表示（Speaker 1 など）に戻す。デモは保存しない（表示だけ変える: CLAUDE.md §4-C-3）。
   * このページで記録した会議は、ほかの書き込みと同じ順番で保存する（保存に失敗しても表示は変え、あとで再試行する）。
   * それ以外の会議は IndexedDB に書き込んでから表示を変える（失敗したら例外を投げ、表示は変えない）。
   * @returns 変えたら true（同じ名前なら false）
   */
  async renameSpeaker(speakerId: string, name: string): Promise<boolean> {
    const session = this._session;
    if (!session) return false;
    const next = normalizeSpeakerName(name);
    if ((session.speakerNames?.[speakerId] ?? '') === next) return false;
    const show = (): void => {
      setSpeakerName(session, speakerId, next);
      this.emit({ type: 'speakerNames', names: { ...(session.speakerNames ?? {}) } });
    };
    if (this.isEphemeral) {
      show();
      return true;
    }
    const own = this.saves.has(session.sessionId)
      ? ([session.sessionId, this.saves.get(session.sessionId)] as const)
      : this.findSaveByStoredId(session.sessionId);
    if (own && own[1] && !own[1].deleted) {
      show();
      this.enqueueWrite(own[0], { type: 'speaker', speakerId, name: next });
      return true;
    }
    await this.serialized(() => this.repo.renameSpeaker(session.sessionId, speakerId, next));
    // 書き込みの間に別の会議を開いた場合は、その会議の表示を変えない
    if (this._session === session) show();
    return true;
  }

  /** 保存する会議を記録中か（デモは保存しないので含めない） */
  private get recordingLive(): boolean {
    return this._mode === 'live' && !this.isEphemeral;
  }

  /**
   * 保存したすべての会議を消す（設定の「キーと記録をすべて消す」）。記録中は消さない（例外を投げる）。
   * 消したあとは表示を閉じる。まだ保存できていない書き込みも捨てる。
   * 途中で失敗したら、消し終わった会議の分だけ書き込みを捨て、残った会議は保存を続けてから例外を投げる（Step 2 監査 N-2）。
   */
  async deleteAllSessions(): Promise<void> {
    // 例外の文は設定画面に出る（「消せませんでした: …」）
    if (this.recordingLive) throw new Error(S.settings.data.deleteAllLive);
    return this.serialized(async () => {
      // 保存の順番を待っているあいだに記録が始まったら、何も消さない（Step 2 監査 N-1）
      if (this.recordingLive) throw new Error(S.settings.data.deleteAllLive);
      // 実行中の翻訳が削除後に届いても書き込まないよう、削除の前に印を付ける
      for (const save of this.saves.values()) save.deleted = true;
      const deletedIds = new Set<string>();
      // 保存状態を取り除く前に、表示中の会議の保存先を覚えておく
      const shownStoredId = this.storedSessionId;
      try {
        const all = await this.repo.listSessions();
        for (const s of all) {
          await this.repo.deleteSession(s.sessionId);
          deletedIds.add(s.sessionId);
        }
      } catch (e) {
        for (const [liveId, save] of [...this.saves]) {
          if (save.storedId !== null && deletedIds.has(save.storedId)) {
            this.saves.delete(liveId);
            this.pendingUsage.delete(liveId);
          } else if (!save.discarded) {
            // まだ消していない会議は、印を戻して保存待ちの書き込みを続ける
            save.deleted = false;
          }
        }
        // 表示中の会議を消し終わっていたら、成功したときと同じく閉じる（消えた会議に書き込まないように。Step 2 再監査 N-β）
        if (shownStoredId !== null && deletedIds.has(shownStoredId) && this._mode !== 'live') this.close();
        if (this.hasUnsavedSession()) void this.save();
        throw e;
      }
      for (const [liveId, save] of [...this.saves]) {
        if (!save.deleted) continue;
        this.saves.delete(liveId);
        this.pendingUsage.delete(liveId);
      }
      if (this._mode !== 'live') this.close();
    });
  }

  /**
   * このページで記録を始めた会議を、発言がなければ保存しない（作っていれば消す）。記録の開始に失敗したときに使う（Step 2 再監査 W-A）。
   * 印はすぐ付けるので、以降に届く翻訳・使用量・タイトルの書き込みで会議を作ったり作り直したりしない。
   * - 保存先があれば消す。
   * - 作成待ちなら、作成が終わってから作られた会議を消す（二重に作らない）。
   * - 作成が失敗済みなら、保存の対象から外すだけ（再試行で作らない）。
   * 消す処理は保存の順番の中で行う。呼び出し側は完了を待たなくてよい（ほかのタブに止められていると、閉じるまで終わらない）。
   * 表示は変えない（閉じるのは呼び出し側）。
   * @returns 消す処理の完了。保存先の削除に失敗したら reject（会議は履歴に残る）
   */
  discardEmptyLive(liveId: string): Promise<void> {
    const save = this.saves.get(liveId);
    if (!save || save.deleted) return Promise.resolve();
    // 発言が届いていたら捨てない（呼び出し側の判断との食い違いに備える）
    const shown = this.shownSession(liveId);
    if (save.writes.some((w) => w.type === 'segment') || (shown && shown.blocks.length > 0)) return Promise.resolve();
    save.deleted = true;
    save.discarded = true;
    save.writes = [];
    save.usage = null;
    this.pendingUsage.delete(liveId);
    return this.serialized(async () => {
      try {
        let storedId = save.storedId;
        const creating = save.creating;
        if (storedId === null && creating) {
          // 作成の終わりを待って、作られた会議を消す（保存の処理がすでに待っていれば storedId に入っている）
          save.creating = null;
          storedId = await creating.then(
            (s) => s.sessionId,
            () => null
          );
          save.storedId = storedId;
        }
        if (storedId !== null) await this.repo.deleteSession(storedId);
      } finally {
        this.saves.delete(liveId);
      }
    });
  }

  /** 履歴からセッションを削除する。表示中なら閉じる */
  async deleteSession(sessionId: string): Promise<void> {
    // 開く処理・保存と直列に行い、削除中に同じ会議が開かれたり書き込まれたりしないようにする
    return this.serialized(async () => {
      const found = this.findSaveByStoredId(sessionId);
      // 実行中の翻訳が削除後に届いても書き込まないよう、削除の前に印を付ける
      if (found) found[1].deleted = true;
      try {
        await this.repo.deleteSession(sessionId);
      } catch (e) {
        if (found) found[1].deleted = false;
        throw e;
      }
      // 削除中に開かれた場合も閉じられるよう、表示中かどうかは削除の後で判定する
      const isShown = this.storedSessionId === sessionId;
      if (found) this.saves.delete(found[0]);
      if (isShown && this._mode !== 'live') this.close();
    });
  }
}

/** 翻訳結果のうち省略できる項目（contracts.ts の SessionRepository.updateSegmentTranslation で更新できるもの） */
const OPTIONAL_TRANSLATION_KEYS = [
  'draftTranslation',
  'refinedTranslation',
  'translationError',
  'modelsUsed',
] as const satisfies readonly (keyof SegmentTranslationPatch)[];

/** 画面側の発言の翻訳結果を IndexedDB の内容にそろえる。変わったら true を返す */
function syncTranslation(shown: UtteranceSegment, stored: UtteranceSegment): boolean {
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  let changed = false;
  if (shown.translationStatus !== stored.translationStatus) {
    shown.translationStatus = stored.translationStatus;
    changed = true;
  }
  for (const key of OPTIONAL_TRANSLATION_KEYS) {
    if (same(shown[key], stored[key])) continue;
    changed = true;
    // IndexedDB にない項目（例: 翻訳し直して消えた translationError）は画面側からも取り除く
    if (stored[key] === undefined) delete shown[key];
    else Object.assign(shown, structuredClone({ [key]: stored[key] }));
  }
  return changed;
}
