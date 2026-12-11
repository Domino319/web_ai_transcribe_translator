/**
 * ブラウザ内蔵翻訳（Chrome の Translator API。Phase 2 / Step 7-C）。docs/api_spec_verified.md §6.1・§6.7。
 * - キー・費用なし。仮訳だけで、仕上げの段はない（models.refine は null）。用語集・会議の説明・文脈は渡せない。
 * - 原文の言語は Scribe の判定（ISO 639-1）を使い、言語の組み合わせごとに Translator を作って使い回す。
 * - 言語のデータは「翻訳の準備」ボタンを押したときだけダウンロードする（docs/phase2_step7_plan.md §2 の 8・プライバシーポリシー）。
 *   availability が 'available' でない組み合わせは、ここでは create() を呼ばずに「準備が要る組み合わせ」として知らせる
 *   （直前のクリックの扱いが残っていると、操作の外でもダウンロードが始まってしまうため。Step 7-C の監査 W-3）。
 *   create() は利用者の操作の中でしか呼べない（NotAllowedError: §6.7）ので、ボタンから prepare() を呼んでもらう。
 * - 外部の事業者に送らない（Chrome の機能。ページから新しい送信先は増えない: CLAUDE.md §3-8）。
 */
import type { TranslationProviderAdapter, TranslationResult } from '../types/contracts';
import { S } from '../ui/strings';
import { BROWSER_TRANSLATOR_MODEL, browserTranslatorFactory, type BrowserTranslator } from './browserSupport';
import { TranslationApiError } from './translationError';

export { BROWSER_TRANSLATOR_MODEL };

type DraftParams = Parameters<TranslationProviderAdapter['translateDraft']>[0];
type RefineParams = Parameters<TranslationProviderAdapter['refineSegments']>[0];

/** Scribe の言語コード（ISO 639-1）を Translator の言語コードに（ノルウェー語は 'no' だけが載っている: §6.7） */
export function toTranslatorLanguage(code: string): string | null {
  const c = code.trim().toLowerCase();
  if (!c || c === 'unknown') return null;
  if (c === 'nb' || c === 'nn') return 'no';
  return c;
}

/** 準備（言語のデータのダウンロード）が要る言語の組み合わせ */
export interface TranslatorPair {
  sourceLanguage: string;
  targetLanguage: string;
}

export interface PrepareResult {
  ready: TranslatorPair[];
  failed: Array<TranslatorPair & { message: string }>;
}

const pairKey = (p: TranslatorPair): string => `${p.sourceLanguage}>${p.targetLanguage}`;

function errorName(e: unknown): string {
  return typeof e === 'object' && e !== null && 'name' in e && typeof e.name === 'string' ? e.name : '';
}
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export class BrowserTranslationProvider implements TranslationProviderAdapter {
  readonly models = { draft: BROWSER_TRANSLATOR_MODEL, refine: null } as const;

  /**
   * 組み合わせごとの Translator（確かめ・作っている途中も含む）。失敗は TranslationApiError にして reject する。
   * 同じ組み合わせの発言が同時に来ても、確かめと create() を 1 回にまとめる（Step 7-C の監査 W-1）
   */
  private readonly translators = new Map<string, Promise<BrowserTranslator>>();
  /** ボタンからダウンロードしている組み合わせ（2 回押しても作り直さない: 監査 W-2） */
  private readonly preparing = new Set<string>();
  /** 準備が要る組み合わせ（利用者の操作を待っている） */
  private readonly pending = new Map<string, TranslatorPair>();
  private readonly listeners = new Set<(pairs: TranslatorPair[]) => void>();

  /** 準備が要る組み合わせが変わったら呼ぶ（空の配列なら、もう準備は要らない） */
  onPendingChange(listener: (pairs: TranslatorPair[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get pendingPairs(): TranslatorPair[] {
    return [...this.pending.values()];
  }

  private emitPending(): void {
    const pairs = this.pendingPairs;
    for (const l of this.listeners) l(pairs);
  }

  async translateDraft(params: DraftParams): Promise<TranslationResult> {
    const factory = browserTranslatorFactory();
    if (!factory) throw new TranslationApiError('fatal', S.browserTranslation.unsupported);
    const source = toTranslatorLanguage(params.sourceLanguage);
    if (!source) throw new TranslationApiError('unusable', S.browserTranslation.unknownLanguage);
    const target = toTranslatorLanguage(params.targetLanguage) ?? params.targetLanguage;
    const pair: TranslatorPair = { sourceLanguage: source, targetLanguage: target };
    const translator = await this.translatorFor(pair);
    let text: string;
    try {
      text = await translator.translate(params.text);
    } catch (e) {
      // 1 回の入力の上限を超えた（inputQuota: §6.7）。ほかの失敗は一時的なものとして扱う
      if (errorName(e) === 'QuotaExceededError') throw new TranslationApiError('unusable', S.browserTranslation.tooLong);
      throw new TranslationApiError('transient', S.browserTranslation.failed(errorMessage(e)));
    }
    const translatedText = text.trim();
    if (!translatedText) throw new TranslationApiError('unusable', S.browserTranslation.empty);
    return { translatedText, model: BROWSER_TRANSLATOR_MODEL, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  }

  /** 仕上げの段はない（エンジンは models.refine が null なら呼ばない） */
  async refineSegments(_params: RefineParams): Promise<never> {
    throw new TranslationApiError('unusable', S.browserTranslation.noRefine);
  }

  /** 組み合わせの Translator を返す。準備（ボタン）が要るときは、準備が要ると知らせて投げる。失敗はいつも TranslationApiError */
  private translatorFor(pair: TranslatorPair): Promise<BrowserTranslator> {
    const key = pairKey(pair);
    if (this.pending.has(key)) {
      return Promise.reject(new TranslationApiError('unusable', S.browserTranslation.needsPreparation(pair.sourceLanguage, pair.targetLanguage)));
    }
    const existing = this.translators.get(key);
    if (existing) return existing;
    const job = this.openTranslator(pair);
    this.translators.set(key, job);
    // 失敗したら覚えておかない（次の発言で確かめ直す。準備が要るときは pending で止まる）
    job.catch(() => {
      if (this.translators.get(key) === job) this.translators.delete(key);
    });
    return job;
  }

  private async openTranslator(pair: TranslatorPair): Promise<BrowserTranslator> {
    const factory = browserTranslatorFactory();
    if (!factory) throw new TranslationApiError('fatal', S.browserTranslation.unsupported);
    let availability: string;
    try {
      availability = await factory.availability(pair);
    } catch (e) {
      throw new TranslationApiError('transient', S.browserTranslation.failed(errorMessage(e)));
    }
    if (availability === 'unavailable') throw new TranslationApiError('unusable', S.browserTranslation.unsupportedPair(pair.sourceLanguage, pair.targetLanguage));
    if (availability !== 'available') {
      // ダウンロードはボタンを押したときだけ（監査 W-3）。ボタンを押してもらうまで、この組み合わせは訳さない
      this.markPending(pair);
      throw new TranslationApiError('unusable', S.browserTranslation.needsPreparation(pair.sourceLanguage, pair.targetLanguage));
    }
    return this.normalizeCreate(factory.create(pair), pair);
  }

  /** create() の失敗を TranslationApiError に（言語のデータが要るなら準備が要る組み合わせにする） */
  private async normalizeCreate(created: Promise<BrowserTranslator>, pair: TranslatorPair): Promise<BrowserTranslator> {
    try {
      return await created;
    } catch (e) {
      const name = errorName(e);
      if (name === 'NotAllowedError') {
        this.markPending(pair);
        throw new TranslationApiError('unusable', S.browserTranslation.needsPreparation(pair.sourceLanguage, pair.targetLanguage));
      }
      if (name === 'NotSupportedError') throw new TranslationApiError('unusable', S.browserTranslation.unsupportedPair(pair.sourceLanguage, pair.targetLanguage));
      throw new TranslationApiError('transient', S.browserTranslation.failed(errorMessage(e)));
    }
  }

  private markPending(pair: TranslatorPair): void {
    const key = pairKey(pair);
    if (this.pending.has(key)) return;
    this.pending.set(key, pair);
    this.emitPending();
  }

  /**
   * 準備が要る組み合わせの言語のデータをダウンロードする。**利用者のクリックの中で（await の前に）呼ぶこと**（create() の条件: §6.7）。
   * onProgress には 0〜1 の進み具合を渡す（届かないこともある）。
   */
  prepare(onProgress?: (loaded: number) => void): Promise<PrepareResult> {
    const factory = browserTranslatorFactory();
    const pairs = this.pendingPairs;
    const result: PrepareResult = { ready: [], failed: [] };
    if (!factory) return Promise.resolve({ ready: [], failed: pairs.map((p) => ({ ...p, message: S.browserTranslation.unsupported })) });
    // create() はクリックの中で同期的に呼び始める（await をはさむと操作の扱いが切れることがある）
    // ダウンロード中の組み合わせは作り直さない（2 回押されたとき: 監査 W-2）。進み具合は組み合わせの平均（監査 Nit）
    const targets = pairs.filter((p) => !this.preparing.has(pairKey(p)));
    const loaded = new Map<string, number>();
    const report = (): void => {
      if (!onProgress || targets.length === 0) return;
      let sum = 0;
      for (const p of targets) sum += loaded.get(pairKey(p)) ?? 0;
      onProgress(sum / targets.length);
    };
    const jobs = targets.map((pair) => {
      const key = pairKey(pair);
      this.preparing.add(key);
      const created = factory.create({
        ...pair,
        monitor: (m) =>
          m.addEventListener('downloadprogress', (e) => {
            loaded.set(key, typeof e.loaded === 'number' ? e.loaded : 0);
            report();
          }),
      });
      return created.then(
        (translator) => {
          this.preparing.delete(key);
          this.pending.delete(key);
          this.translators.set(key, Promise.resolve(translator));
          result.ready.push(pair);
        },
        (e: unknown) => {
          this.preparing.delete(key);
          // 対応しない組み合わせは、もう準備を求めない（押し続けても直らない: 監査 Nit）
          if (errorName(e) === 'NotSupportedError') {
            this.pending.delete(key);
            result.failed.push({ ...pair, message: S.browserTranslation.unsupportedPair(pair.sourceLanguage, pair.targetLanguage) });
            return;
          }
          result.failed.push({ ...pair, message: errorMessage(e) });
        }
      );
    });
    return Promise.all(jobs).then(() => {
      this.emitPending();
      return result;
    });
  }
}
