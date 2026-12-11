/**
 * 疎結合の 2 段階翻訳エンジン（Phase 1 / Step 3。Phase 2 / Step 7-B で方式（Claude・Gemini）を選べるようにした）
 *
 * 方式は設定（translationProvider）で選び、発言ごとにその時点の方式のプロバイダー・キーを使う（記録の途中で変えたら次の発言から）。
 * 以下の「Haiku」「Opus」は Claude の場合の名前で、Gemini では仮訳・仕上げの段のモデル（geminiTranslationProvider.ts）。
 *
 * 文字起こし層からは committed の発言を受け取るだけで、文字起こし・保存の流れには一切影響しない（CLAUDE.md §3-3）。
 * - 呼ぶのは committed のときだけ（partial では呼ばない: CLAUDE.md §4-5）。
 * - 仮訳（Haiku）: committed ごとにすぐ送る。
 * - 精製（Opus, haiku_opus のときだけ）:
 *   - 短文フィルタ: 相槌などの短い発言は仮訳で確定し、Opus に送らない（OpusRefinementConfig の閾値）。
 *   - ターン集約: 同じ話者の発言をためて、話者が交代したとき・maxSentencesPerBatch 件たまったとき・
 *     BATCH_IDLE_MS 新しい発言がないとき・記録の停止時にまとめて送る。
 *   - 直近 contextWindowBlocks ブロックの発言を文脈として渡す。Prompt Caching は設定に従う（プロバイダーが付ける）。
 * - 障害時: 例外を外へ投げない。仮訳の失敗は発言を 'error' に、精製の失敗は仮訳を残して 'draft_ready' にし、
 *   警告（バナー）を出すだけで続ける。キー不正・残高不足など同じキーで直らないエラーの後は、
 *   キーが変わるか FATAL_PAUSE_MS たつまで API を呼ばずに 'error' にする（失敗するリクエストを送り続けない）。
 *   429 で再試行をあきらめたとき（月間の支出上限など）も同じ仕組みで、retry-after の秒数（なければ FATAL_PAUSE_MS）止める。
 * - 推定コスト: 応答の usage から算出して使用量に足す（pricing.ts）。max_tokens・refusal・空の応答も課金されるため足す。
 *
 * @security API キー・原文・訳文をログに出さない。
 */
import type {
  AppSettings,
  SessionUsageMetrics,
  TranslationProviderAdapter,
  TranslationProviderId,
  TranslationResult,
  UtteranceSegment,
} from '../types/contracts';
import type { SegmentTranslationPatch } from '../storage/sessionBlocks';
import { hasTranslationKey, translationApiKey } from '../settings/settingsStore';
import { translationCostUsd } from './pricing';
import { TranslationApiError } from './translationError';
import { S } from '../ui/strings';

/** 同じ話者の発言が続いている間、新しい発言がこの時間なければ、ためた分を精製に送る */
export const BATCH_IDLE_MS = 6000;
/** 同時に送る仮訳リクエストの上限 */
const MAX_DRAFT_IN_FLIGHT = 3;
/** 同時に送る精製リクエストの上限 */
const MAX_REFINE_IN_FLIGHT = 2;
/** 仮訳に渡す直近の発言数 */
const DRAFT_CONTEXT_SEGMENTS = 3;
/** 同じキーで直らないエラーの後、API を呼ばずに待つ時間（残高の補充など、キーを変えずに直る場合に備えて再試行する） */
export const FATAL_PAUSE_MS = 60_000;
/** 文脈用に覚えておく発言数 */
const HISTORY_LIMIT = 300;

/** スペースで区切らない言語（文字数で短文を判定する） */
const NON_SPACED = new Set(['ja', 'zh', 'th']);

/** Opus 精製をスキップする短文か（OpusRefinementConfig の閾値を使う。plan.md §3.4「短文フィルタ」） */
export function isShortUtterance(text: string, language: string, settings: AppSettings): boolean {
  const cfg = settings.opusRefinement;
  if (NON_SPACED.has(language)) return Array.from(text.trim()).length < cfg.minCharsNonSpaced;
  return text.trim().split(/\s+/).filter(Boolean).length < cfg.minWordsSpaced;
}

/**
 * 設定から、その時点で使うプロバイダーを選ぶ関数（Phase 2 / Step 7-B）。
 * 1 つのプロバイダーを渡したときは、方式によらずそれを使う（デモのダミー翻訳）
 */
export type TranslationProviderResolver = (settings: AppSettings) => TranslationProviderAdapter;

export interface TranslationEngineHooks {
  patch: (segmentId: string, patch: SegmentTranslationPatch) => void;
  addUsage: (delta: Partial<SessionUsageMetrics>) => void;
  /**
   * 仮訳の失敗を知らせる。成功しても自動では消さない（失敗した発言があったことを残す。発言には 'error' の印も付く）
   */
  onDraftError: (message: string) => void;
  /** 精製の失敗を知らせる（仮訳を表示中。成功しても自動では消さない） */
  onRefineError: (message: string) => void;
}

interface HistoryEntry {
  seq: number;
  segmentId: string;
  speakerId: string;
  sourceLanguage: string;
  original: string;
  stt: string;
  draft?: string;
  draftModel?: string;
  refined?: string;
}

/** その時点の方式・プロバイダー・キー（1 回の呼び出しのあいだ変えない） */
interface Route {
  provider: TranslationProviderAdapter;
  providerId: TranslationProviderId;
  apiKey: string;
}

/** 同時実行数の上限つきで順番に実行する */
class Limiter {
  private running = 0;
  private readonly queue: Array<() => void> = [];
  constructor(private readonly max: number) {}
  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      this.queue.shift()?.();
    }
  }
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class TranslationEngine {
  private seq = 0;
  private readonly history: HistoryEntry[] = [];
  private lastCommittedSpeaker: string | null = null;
  private batch: HistoryEntry[] = [];
  private batchTimer: ReturnType<typeof setTimeout> | null = null;
  /** 記録の停止後（これ以降にたまった精製はすぐ送る） */
  private flushed = false;
  /** 一時停止の原因になったキーと、その説明（同じキーで直らないエラー・429 で再試行をあきらめたとき） */
  private fatal: { providerId: TranslationProviderId; apiKey: string; message: string; untilMs: number; note: string } | null = null;
  private readonly resolve: TranslationProviderResolver;
  private readonly draftLimiter = new Limiter(MAX_DRAFT_IN_FLIGHT);
  private readonly refineLimiter = new Limiter(MAX_REFINE_IN_FLIGHT);

  /**
   * @param options.keyless キーを使わないプロバイダー（デモのダミー翻訳）か。true ならキーの有無で翻訳を止めず、
   *   プロバイダーには設定のキーの欄（デモでは空）をそのまま渡す
   */
  constructor(
    provider: TranslationProviderAdapter | TranslationProviderResolver,
    private readonly getSettings: () => AppSettings,
    private readonly hooks: TranslationEngineHooks,
    private readonly options: { keyless?: boolean } = {}
  ) {
    this.resolve = typeof provider === 'function' ? provider : () => provider;
  }

  /** その時点の方式・プロバイダー・キー（キーを使わないプロバイダーには設定のキーの欄をそのまま渡す） */
  private route(settings: AppSettings): Route {
    return { provider: this.resolve(settings), providerId: settings.translationProvider, apiKey: translationApiKey(settings) };
  }

  /** 翻訳に使うキーがあるか（キーを使わないプロバイダーなら常に true。ブラウザ内蔵翻訳は使える環境か: Step 7-C） */
  private hasKey(settings: AppSettings): boolean {
    return this.options.keyless === true || hasTranslationKey(settings);
  }

  /**
   * committed の発言ごとに呼ぶ（翻訳しない発言も。話者交代の検出と文脈に使う）。
   * @param translate 翻訳する発言か（呼び出し側が draft_pending にしたもの）
   */
  onCommitted(segment: UtteranceSegment, translate: boolean): void {
    const entry: HistoryEntry = {
      seq: this.seq++,
      segmentId: segment.segmentId,
      speakerId: segment.speakerId,
      sourceLanguage: segment.detectedLanguage,
      original: segment.originalText,
      stt: segment.modelsUsed?.stt ?? 'unknown',
    };
    this.history.push(entry);
    if (this.history.length > HISTORY_LIMIT) this.history.shift();
    // 話者が交代したら、前の話者のためた発言を精製に送る（ターン集約）
    if (this.batch.length > 0 && this.batch[0].speakerId !== segment.speakerId) this.flushBatch();
    this.lastCommittedSpeaker = segment.speakerId;
    if (translate) void this.draft(entry);
  }

  /** 記録の停止時に呼ぶ。ためている精製をすぐ送り、以降にたまる分もすぐ送る */
  flush(): void {
    this.flushed = true;
    this.flushBatch();
  }

  // ---------------------------------------------------------------- 仮訳

  private async draft(entry: HistoryEntry): Promise<void> {
    try {
      await this.draftLimiter.run(() => this.runDraft(entry));
    } catch (e) {
      // runDraft は例外を外へ出さないが、念のため（文字起こしの流れに影響させない）
      this.hooks.patch(entry.segmentId, { translationStatus: 'error', translationError: messageOf(e) });
    }
  }

  private async runDraft(entry: HistoryEntry): Promise<void> {
    const settings = this.getSettings();
    // 順番待ちの間に翻訳が OFF にされたら送らない（課金を止めるための OFF: plan.md §3.5）
    if (settings.translationMode === 'off' || !this.hasKey(settings)) {
      this.hooks.patch(entry.segmentId, { translationStatus: 'off' });
      return;
    }
    const route = this.route(settings);
    const paused = this.pausedMessage(route);
    if (paused) {
      this.hooks.patch(entry.segmentId, { translationStatus: 'error', translationError: paused });
      return;
    }
    let result: TranslationResult;
    try {
      result = await route.provider.translateDraft({
        apiKey: route.apiKey,
        text: entry.original,
        sourceLanguage: entry.sourceLanguage,
        targetLanguage: settings.targetLanguage,
        keyterms: settings.keyterms,
        meetingContext: settings.meetingContext,
        recentContext: this.contextBefore(entry, { maxSegments: DRAFT_CONTEXT_SEGMENTS }),
      });
    } catch (e) {
      this.addBilledUsage(e, 'draft', route);
      const message = this.noteFailure(e, route);
      this.hooks.patch(entry.segmentId, { translationStatus: 'error', translationError: message });
      this.hooks.onDraftError(message);
      return;
    }
    this.hooks.addUsage({
      // Haiku の入力はキャッシュ読み込みを含めた合計で数える（SessionUsageMetrics に読み込みの欄がないため）
      haikuInputTokens: result.inputTokens + (result.cacheReadTokens ?? 0),
      haikuOutputTokens: result.outputTokens,
      estimatedCostUsd: translationCostUsd(route.provider.models.draft, result),
    });
    entry.draft = result.translatedText;
    entry.draftModel = result.model;

    const latest = this.getSettings();
    // 仕上げの段がない方式（ブラウザ内蔵翻訳。models.refine が null）は仮訳で確定する（Step 7-C）
    const refine =
      latest.translationMode === 'haiku_opus' &&
      this.route(latest).provider.models.refine !== null &&
      !isShortUtterance(entry.original, entry.sourceLanguage, latest);
    this.hooks.patch(entry.segmentId, {
      draftTranslation: result.translatedText,
      translationStatus: refine ? 'refining' : 'draft_ready',
      modelsUsed: { stt: entry.stt, draft: result.model },
    });
    if (refine) this.addToBatch(entry);
  }

  // ---------------------------------------------------------------- 精製（ターン集約）

  private addToBatch(entry: HistoryEntry): void {
    // 別の話者の発言をまたいでまとめない（Step 3 監査 W-1）。仮訳の完了順は発言順と限らないため、seq で判定する
    if (this.batch.length > 0 && this.interruptedBetween(this.batch, entry)) this.flushBatch();
    // 仮訳の完了順は発言順と限らないため、発言順に並べる
    this.batch.push(entry);
    this.batch.sort((a, b) => a.seq - b.seq);
    const max = Math.max(1, Math.floor(this.getSettings().opusRefinement.maxSentencesPerBatch));
    // 仮訳を待つ間に話者が交代していた・上限に達した・停止後なら、すぐ送る
    if (this.flushed || this.lastCommittedSpeaker !== entry.speakerId || this.batch.length >= max) {
      this.flushBatch();
      return;
    }
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = setTimeout(() => this.flushBatch(), BATCH_IDLE_MS);
  }

  /**
   * バッチと entry の間に、別の話者の発言（翻訳しない発言・短文も含む）が history にあるか。
   * entry の seq がバッチの途中に入る場合も含め、バッチと entry を合わせた seq の範囲で調べる
   * （バッチ自体は常に別の話者をまたがないため、途中に入る場合は false になる）。
   */
  private interruptedBetween(batch: HistoryEntry[], entry: HistoryEntry): boolean {
    if (batch.some((b) => b.speakerId !== entry.speakerId)) return true;
    const lo = Math.min(batch[0].seq, entry.seq);
    const hi = Math.max(batch[batch.length - 1].seq, entry.seq);
    return this.history.some((h) => h.seq > lo && h.seq < hi && h.speakerId !== entry.speakerId);
  }

  private flushBatch(): void {
    if (this.batchTimer) clearTimeout(this.batchTimer);
    this.batchTimer = null;
    const items = this.batch;
    this.batch = [];
    if (items.length > 0) void this.refine(items);
  }

  private async refine(items: HistoryEntry[]): Promise<void> {
    try {
      await this.refineLimiter.run(() => this.runRefine(items));
    } catch (e) {
      // runRefine は例外を外へ出さないが、念のため仮訳で確定させる
      for (const it of items) this.hooks.patch(it.segmentId, { translationStatus: 'draft_ready', translationError: messageOf(e) });
    }
  }

  private async runRefine(items: HistoryEntry[]): Promise<void> {
    const settings = this.getSettings();
    const keepDraft = (translationError?: string): void => {
      for (const it of items) {
        this.hooks.patch(it.segmentId, translationError ? { translationStatus: 'draft_ready', translationError } : { translationStatus: 'draft_ready' });
      }
    };
    // 待つ間に翻訳 OFF・Haiku 単段に切り替えられたら、精製せず仮訳で確定する
    if (settings.translationMode !== 'haiku_opus' || !this.hasKey(settings)) {
      keepDraft();
      return;
    }
    const route = this.route(settings);
    // 待つ間に仕上げの段がない方式（ブラウザ内蔵翻訳）に切り替えられたら、仮訳で確定する（Step 7-C）
    const refineModel = route.provider.models.refine;
    if (refineModel === null) {
      keepDraft();
      return;
    }
    const paused = this.pausedMessage(route);
    if (paused) {
      keepDraft(paused);
      return;
    }
    let res: Awaited<ReturnType<TranslationProviderAdapter['refineSegments']>>;
    try {
      res = await route.provider.refineSegments({
        apiKey: route.apiKey,
        segments: items.map((it) => ({
          segmentId: it.segmentId,
          speakerId: it.speakerId,
          sourceLanguage: it.sourceLanguage,
          originalText: it.original,
          draftTranslation: it.draft,
        })),
        targetLanguage: settings.targetLanguage,
        keyterms: settings.keyterms,
        meetingContext: settings.meetingContext,
        recentContext: this.contextBefore(items[0], {
          maxBlocks: Math.max(0, Math.floor(settings.opusRefinement.contextWindowBlocks)),
        }),
        enablePromptCaching: settings.opusRefinement.enablePromptCaching,
      });
    } catch (e) {
      this.addBilledUsage(e, 'refine', route);
      const message = this.noteFailure(e, route);
      keepDraft(S.translationEngine.refineFailed(message));
      this.hooks.onRefineError(message);
      return;
    }
    this.hooks.addUsage({
      opusInputTokens: res.inputTokens,
      opusCacheReadTokens: res.cacheReadTokens,
      opusOutputTokens: res.outputTokens,
      estimatedCostUsd: translationCostUsd(refineModel, res),
    });
    for (const it of items) {
      const text = res.refinedBySegmentId[it.segmentId];
      if (!text) {
        this.hooks.patch(it.segmentId, { translationStatus: 'draft_ready', translationError: S.translationEngine.missingInRefine });
        continue;
      }
      it.refined = text;
      this.hooks.patch(it.segmentId, {
        refinedTranslation: text,
        translationStatus: 'refined',
        modelsUsed: { stt: it.stt, draft: it.draftModel, refine: res.model },
      });
    }
  }

  // ---------------------------------------------------------------- 文脈・障害

  /**
   * entry より前の発言を文脈として返す（翻訳は精製済み → 仮訳の順に使う）。
   * maxBlocks: 話者のまとまり（ブロック）単位の上限 / maxSegments: 発言数の上限
   */
  private contextBefore(
    entry: HistoryEntry,
    limit: { maxBlocks?: number; maxSegments?: number }
  ): Array<{ speakerId: string; original: string; translation?: string }> {
    const end = this.history.findIndex((h) => h.seq === entry.seq);
    const picked: HistoryEntry[] = [];
    let blocks = 0;
    let prevSpeaker: string | null = null;
    for (let i = (end < 0 ? this.history.length : end) - 1; i >= 0; i--) {
      const h = this.history[i];
      if (h.speakerId !== prevSpeaker) {
        blocks++;
        prevSpeaker = h.speakerId;
      }
      if (limit.maxBlocks !== undefined && blocks > limit.maxBlocks) break;
      if (limit.maxSegments !== undefined && picked.length >= limit.maxSegments) break;
      picked.push(h);
    }
    return picked.reverse().map((h) => {
      const translation = h.refined ?? h.draft;
      return translation ? { speakerId: h.speakerId, original: h.original, translation } : { speakerId: h.speakerId, original: h.original };
    });
  }

  /**
   * 一時停止中なら、その説明（キーが変わるか、止めた時間がたったら解除）。
   * 同じキーで直らないエラー（fatal）と、429 で再試行をあきらめたとき（W-2）に止める。
   * 方式を変えたときも解除する（Phase 2 / Step 7-B）
   */
  private pausedMessage(route: Route): string | null {
    if (!this.fatal) return null;
    if (this.fatal.providerId !== route.providerId || this.fatal.apiKey !== route.apiKey || Date.now() >= this.fatal.untilMs) {
      this.fatal = null;
      return null;
    }
    return S.translationEngine.paused(this.fatal.message, this.fatal.note);
  }

  /**
   * 失敗を記録し、表示用の説明を返す（発言の説明と警告バナーに使う）。
   * 429 で一時停止したときは、会議中に操作しなくてよいことが分かるよう、止めた理由と再開の見込みを書き足す
   */
  private noteFailure(e: unknown, route: Route): string {
    const message = messageOf(e);
    if (!(e instanceof TranslationApiError)) return message;
    const { providerId, apiKey } = route;
    if (e.kind === 'fatal') {
      // 確認先（キー・残高・支出上限）はエラー文に入っている。キーを変えるとすぐ再開する動きは残すが、案内はしない
      const T = S.translationEngine;
      const every = T.every(FATAL_PAUSE_MS);
      this.fatal = { providerId, apiKey, message, untilMs: Date.now() + FATAL_PAUSE_MS, note: T.checking(every) };
      return T.stopped(message, every);
    }
    if (e.pause) {
      const retryAfter = e.pause.retryAfterMs;
      // retry-after あり: 一時的な送りすぎ。その時間で治る
      // retry-after なし: 月間の支出上限の可能性（§3.6: 解除されるまで続く）。FATAL_PAUSE_MS ごとに確かめる
      const note =
        retryAfter !== null
          ? S.translationEngine.resumeAfter(retryAfter)
          : providerId === 'gemini'
            ? S.translationEngine.quotaLimit(FATAL_PAUSE_MS)
            : S.translationEngine.spendLimit(FATAL_PAUSE_MS);
      this.fatal = { providerId, apiKey, message, untilMs: Date.now() + (retryAfter ?? FATAL_PAUSE_MS), note };
      return S.translationEngine.withNote(message, note);
    }
    return message;
  }

  /**
   * 応答はあったが使えなかった失敗（max_tokens・refusal・空の応答）の課金分を、成功時と同じ方法で使用量に足す（W-3）。
   * 再試行で捨てた失敗（429・5xx）は課金されず、billed も付かないため足さない。
   */
  private addBilledUsage(e: unknown, stage: 'draft' | 'refine', route: Route): void {
    if (!(e instanceof TranslationApiError) || !e.billed) return;
    const u = e.billed.usage;
    const r = {
      model: e.billed.model,
      inputTokens: u.inputTokens + u.cacheCreationInputTokens,
      outputTokens: u.outputTokens,
      cacheReadTokens: u.cacheReadInputTokens,
    };
    if (stage === 'draft') {
      this.hooks.addUsage({
        haikuInputTokens: r.inputTokens + r.cacheReadTokens,
        haikuOutputTokens: r.outputTokens,
        estimatedCostUsd: translationCostUsd(route.provider.models.draft, r),
      });
    } else {
      this.hooks.addUsage({
        opusInputTokens: r.inputTokens,
        opusCacheReadTokens: r.cacheReadTokens,
        opusOutputTokens: r.outputTokens,
        estimatedCostUsd: translationCostUsd(route.provider.models.refine ?? '', r),
      });
    }
  }
}
