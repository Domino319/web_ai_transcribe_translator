/**
 * Gemini による翻訳プロバイダー（TranslationProviderAdapter 実装。Phase 2 / Step 7-B）
 *
 * - 仮訳（translateDraft）: gemini-3.5-flash-lite＋思考 MINIMAL（1 文 0.7〜0.8 秒: docs/api_spec_verified.md §6.6.6）。
 * - 仕上げ（refineSegments）: gemini-4-hydrogen＋思考 LOW（1 文 約 4 秒。計画の gemini-3.8-flash は無料枠で 20〜40 秒かかったため: §6.6.6）。
 * - プロンプトは Claude と同じもの（prompts.ts）。用語集・会議の説明は systemInstruction に置く（暗黙のキャッシュは
 *   4,096 トークン以上で効くことがある: §6.3。保証はない）。
 * - 思考のトークンは出力として課金されるので、使用量の出力に含める（geminiClient.ts）。
 *
 * @security API キー・原文・訳文をログに出さない。
 */
import type { TranslationProviderAdapter, TranslationResult } from '../types/contracts';
import { S } from '../ui/strings';
import { GEMINI_DRAFT_MODEL, GEMINI_REFINE_MODEL, GeminiError, generateContent } from './geminiClient';
import {
  batchInstructions,
  draftInstructions,
  draftUserText,
  referenceBlock,
  refinedBySegment,
  refineInstructions,
  refineUserText,
  type BatchParams,
  type DraftParams,
  type RefineParams,
} from './prompts';

type BatchResult = Awaited<ReturnType<NonNullable<TranslationProviderAdapter['translateBatch']>>>;
type RefineResult = Awaited<ReturnType<TranslationProviderAdapter['refineSegments']>>;

/** 仮訳の出力上限（思考を含む。MINIMAL ではほぼ思考しない） */
const DRAFT_MAX_TOKENS = 1024;
/** 仕上げの出力上限（思考を含む。LOW でも 1 文で約 200 トークン考えた: §6.6.6） */
const REFINE_MAX_TOKENS = 8192;
const DRAFT_TIMEOUT_MS = 30_000;
const REFINE_TIMEOUT_MS = 90_000;
/** 記録のあとの翻訳の 1 回（50 発言まで。出力の上限は思考を含む。§6.9 の実測: Flash-Lite で 39 秒。無料枠は混雑で遅いことがある） */
const BATCH_MAX_TOKENS = 16_000;
const BATCH_TIMEOUT_MS = 240_000;

function systemText(instructions: string, keyterms: string[], meetingContext: string): string {
  const ref = referenceBlock(keyterms, meetingContext);
  return ref ? `${instructions}\n\n${ref}` : instructions;
}

export class GeminiTranslationProvider implements TranslationProviderAdapter {
  readonly models = { draft: GEMINI_DRAFT_MODEL, refine: GEMINI_REFINE_MODEL } as const;

  async translateDraft(params: DraftParams): Promise<TranslationResult> {
    const res = await generateContent({
      apiKey: params.apiKey,
      model: GEMINI_DRAFT_MODEL,
      systemText: systemText(draftInstructions(params.targetLanguage), params.keyterms, params.meetingContext),
      userText: draftUserText(params),
      maxOutputTokens: DRAFT_MAX_TOKENS,
      thinkingLevel: 'MINIMAL',
      timeoutMs: DRAFT_TIMEOUT_MS,
    });
    const translatedText = res.text.trim();
    // 空の応答も課金されるため、使用量を付けて投げる（W-3）
    if (!translatedText) throw new GeminiError('unusable', S.gemini.noDraft, null, null, { model: res.model, usage: res.usage });
    return {
      translatedText,
      model: res.model,
      inputTokens: res.usage.inputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }

  /** 記録のあとの翻訳（Phase 2 / Step 8-C）。選んだモデル 1 回 */
  async translateBatch(params: BatchParams): Promise<BatchResult> {
    const res = await generateContent({
      apiKey: params.apiKey,
      model: params.model,
      systemText: systemText(batchInstructions(params.targetLanguage), params.keyterms, params.meetingContext),
      userText: refineUserText(params),
      maxOutputTokens: BATCH_MAX_TOKENS,
      thinkingLevel: params.model === GEMINI_DRAFT_MODEL ? 'MINIMAL' : 'LOW',
      timeoutMs: BATCH_TIMEOUT_MS,
      signal: params.signal,
      retryTimeout: false,
    });
    return {
      translationBySegmentId: refinedBySegment(params, res.text),
      model: res.model,
      inputTokens: res.usage.inputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }

  async refineSegments(params: RefineParams): Promise<RefineResult> {
    const res = await generateContent({
      apiKey: params.apiKey,
      model: GEMINI_REFINE_MODEL,
      systemText: systemText(refineInstructions(params.targetLanguage), params.keyterms, params.meetingContext),
      userText: refineUserText(params),
      maxOutputTokens: REFINE_MAX_TOKENS,
      thinkingLevel: 'LOW',
      timeoutMs: REFINE_TIMEOUT_MS,
    });
    return {
      refinedBySegmentId: refinedBySegment(params, res.text),
      model: res.model,
      inputTokens: res.usage.inputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }
}
