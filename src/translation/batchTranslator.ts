/**
 * 記録のあとの翻訳（「この会議を翻訳」。Phase 2 / Step 8-C）。発言をまとめて、1 回ずつ順番に送る。
 *
 * - 1 回の量は発言の数と合計の文字数の両方で区切る（片方だけだと、長い発言が続いたときに出力の上限を超える）。
 * - 番号で原文と対応させ、返らなかった番号を「抜け」として数える。抜けは最後に 1 回だけ送り直す（料金を増やしすぎないため）。
 * - 使えない応答（出力の上限・拒否）は、半分に分けて 1 回だけ送り直す。
 * - キーの誤り・残高・混雑・通信の失敗では、そこで止めて理由を返す。それまでの訳は onBatch で渡し済み。
 * 画面と保存は知らない。文字起こしには影響しない（CLAUDE.md §3-3）。
 *
 * @security API キー・原文・訳文をログに出さない。
 */
import type { TranslationProviderAdapter, TranslationProviderId } from '../types/contracts';
import { HAIKU_MODEL, OPUS_MODEL, SONNET_MODEL } from './anthropicClient';
import { GEMINI_DRAFT_MODEL, GEMINI_REFINE_MODEL } from './geminiClient';
import { translationCostUsd } from './pricing';
import { TranslationApiError } from './translationError';

/** 選べるモデル。方式ごとに先頭が最初の選択（Android 版の全文翻訳に揃える: docs/phase2_step8c_plan.md §2-1） */
export const BATCH_MODELS: readonly { model: string; provider: TranslationProviderId; label: string }[] = [
  { model: OPUS_MODEL, provider: 'anthropic', label: 'Claude Opus 5.5' },
  { model: SONNET_MODEL, provider: 'anthropic', label: 'Claude Sonnet 5.5' },
  { model: HAIKU_MODEL, provider: 'anthropic', label: 'Claude Haiku 5.5' },
  { model: GEMINI_REFINE_MODEL, provider: 'gemini', label: 'Gemini 4 Hydrogen' },
  { model: GEMINI_DRAFT_MODEL, provider: 'gemini', label: 'Gemini 3.5 Flash-Lite' },
];

/** 1 回に送る量（docs/api_spec_verified.md §6.9 の実測: 50 発言で抜けなし） */
export const BATCH_MAX_SEGMENTS = 50;
export const BATCH_MAX_CHARS = 6000;
/** 文脈として渡す直前の発言の数 */
const CONTEXT_SEGMENTS = 5;

export interface BatchItem {
  segmentId: string;
  speakerId: string;
  sourceLanguage: string;
  originalText: string;
  /** すでにある訳（文脈に使う） */
  translation?: string;
}

/** 使った量（1 回の応答ごと） */
export interface BatchUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
}

export interface BatchOutcome {
  /** 訳が返らなかった発言（途中で止めたときは、まだ送っていない分も含む） */
  missingIds: string[];
  /** 途中で止めた理由（最後まで進んだら null） */
  error: string | null;
  cancelled: boolean;
}

/** 発言の並びを、1 回に送る量に分ける。上限より長い発言は 1 つだけで送る */
export function splitBatches<T extends { originalText: string }>(
  items: readonly T[],
  maxSegments = BATCH_MAX_SEGMENTS,
  maxChars = BATCH_MAX_CHARS
): T[][] {
  const out: T[][] = [];
  let chars = 0;
  for (const item of items) {
    const last = out[out.length - 1];
    if (!last || last.length >= maxSegments || chars + item.originalText.length > maxChars) {
      out.push([item]);
      chars = item.originalText.length;
    } else {
      last.push(item);
      chars += item.originalText.length;
    }
  }
  return out;
}

/** 文字数 → おおよそのトークン数（日本語などは 1 文字で約 1、英語などは 4 文字で約 1） */
function roughTokens(text: string): number {
  const wide = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/gu)?.length ?? 0;
  return wide + (text.length - wide) / 4;
}

/**
 * 料金の目安（USD）。式は §6.9 の実測に合わせたもの: 入力は 1 回 400＋1 発言 45＋原文、出力は 1 発言 14＋原文の 1.4 倍。
 * 用語集・会議の説明の分は含まない
 */
export function estimateBatchCostUsd(items: readonly BatchItem[], model: string): number {
  const source = items.reduce((n, i) => n + roughTokens(i.originalText), 0);
  return translationCostUsd(model, {
    model,
    inputTokens: splitBatches(items).length * 400 + items.length * 45 + source,
    outputTokens: items.length * 14 + source * 1.4,
    cacheReadTokens: 0,
  });
}

export async function translateBatches(params: {
  /** 会議の全部の発言（古い順。文脈に使う） */
  all: readonly BatchItem[];
  /** 訳す発言（古い順） */
  items: readonly BatchItem[];
  provider: TranslationProviderAdapter;
  apiKey: string;
  model: string;
  targetLanguage: string;
  keyterms: string[];
  meetingContext: string;
  signal: AbortSignal;
  /** 1 回分の訳（segmentId → 訳） */
  onBatch: (translations: Record<string, string>) => void;
  /** 使った量（使えなかった応答の分も含む） */
  onUsage: (usage: BatchUsage) => void;
}): Promise<BatchOutcome> {
  const { all, provider, model, signal } = params;
  const translateBatch = provider.translateBatch?.bind(provider);
  if (!translateBatch) throw new Error('translateBatch is not supported');
  const indexOf = new Map(all.map((s, i) => [s.segmentId, i]));
  const translated = new Map<string, string>();
  /** 使えない応答で、送り直しも済んだ発言 */
  const unusable = new Set<string>();

  const addUsage = (u: { inputTokens: number; outputTokens: number; cacheReadTokens: number }): void =>
    params.onUsage({
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      cacheReadTokens: u.cacheReadTokens,
      costUsd: translationCostUsd(model, {
        model,
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        cacheReadTokens: u.cacheReadTokens,
      }),
    });

  const contextBefore = (first: BatchItem): Array<{ speakerId: string; original: string; translation?: string }> => {
    const at = indexOf.get(first.segmentId) ?? 0;
    return all.slice(Math.max(0, at - CONTEXT_SEGMENTS), at).map((s) => ({
      speakerId: s.speakerId,
      original: s.originalText,
      translation: translated.get(s.segmentId) ?? s.translation,
    }));
  };

  /** 1 回分を送る。使えない応答なら、canSplit のときだけ半分に分けて送り直す */
  const send = async (batch: readonly BatchItem[], canSplit: boolean): Promise<void> => {
    if (signal.aborted) return;
    try {
      const r = await translateBatch({
        apiKey: params.apiKey,
        model,
        segments: batch.map((s) => ({
          segmentId: s.segmentId,
          speakerId: s.speakerId,
          sourceLanguage: s.sourceLanguage,
          originalText: s.originalText,
        })),
        targetLanguage: params.targetLanguage,
        keyterms: params.keyterms,
        meetingContext: params.meetingContext,
        recentContext: contextBefore(batch[0]),
        signal,
      });
      addUsage(r);
      for (const [id, text] of Object.entries(r.translationBySegmentId)) translated.set(id, text);
      if (Object.keys(r.translationBySegmentId).length > 0) params.onBatch(r.translationBySegmentId);
    } catch (e) {
      if (!(e instanceof TranslationApiError) || e.kind !== 'unusable') throw e;
      if (e.billed) {
        const u = e.billed.usage;
        addUsage({
          inputTokens: u.inputTokens + u.cacheCreationInputTokens,
          outputTokens: u.outputTokens,
          cacheReadTokens: u.cacheReadInputTokens,
        });
      }
      if (!canSplit || batch.length === 1) {
        for (const s of batch) unusable.add(s.segmentId);
        return;
      }
      const half = Math.ceil(batch.length / 2);
      await send(batch.slice(0, half), false);
      await send(batch.slice(half), false);
    }
  };

  const missing = (): BatchItem[] => params.items.filter((s) => !translated.has(s.segmentId));
  let error: string | null = null;
  try {
    for (const batch of splitBatches(params.items)) await send(batch, true);
    // 抜けだけを 1 回送り直す。使えない応答で送り直し済みの分は含めない
    for (const batch of splitBatches(missing().filter((s) => !unusable.has(s.segmentId)))) await send(batch, false);
  } catch (e) {
    if (!signal.aborted) error = e instanceof Error ? e.message : String(e);
  }
  return { missingIds: missing().map((s) => s.segmentId), error, cancelled: signal.aborted };
}
