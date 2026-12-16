/**
 * Claude による翻訳プロバイダー（TranslationProviderAdapter 実装）
 *
 * - 仮訳（translateDraft）: Haiku 5.5。effort low ＋ thinking disabled で最小遅延にする（docs/api_spec_verified.md §3.3）。
 * - 精製（refineSegments）: Opus 5.5。thinking は省略（常に adaptive。disabled は 400）＋ effort low（§3.3）。
 * - 記録のあとの翻訳（translateBatch。Phase 2 / Step 8-C）: 選んだモデル 1 回。effort はモデルの既定値を明示する（§6.9）。
 * - 固定の翻訳指示・用語集・会議コンテキストは system に置き、最後のブロックに cache_control を付ける（§3.4）。
 *   リクエストごとに変わる値（直近の文脈・原文）は system に入れず、user メッセージに置く。
 *   system が 512 トークン未満だとキャッシュされない（エラーにはならない）。
 * - 出力形式は system で指示する（Haiku 5.5・Opus 5.5 は assistant prefill に対応しない: §3.2）。
 *
 * @security API キー・原文・訳文をログに出さない。
 */
import type { TranslationProviderAdapter, TranslationResult } from '../types/contracts';
import { AnthropicError, createMessage, HAIKU_MODEL, OPUS_MODEL, SONNET_MODEL, type SystemBlock } from './anthropicClient';
import { S } from '../ui/strings';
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

/** 仕上げの出力を読む関数（テストが使う。Phase 2 / Step 7-B で prompts.ts に移した） */
export { parseRefined } from './prompts';

type BatchResult = Awaited<ReturnType<NonNullable<TranslationProviderAdapter['translateBatch']>>>;
type RefineResult = Awaited<ReturnType<TranslationProviderAdapter['refineSegments']>>;

/** 仮訳の出力上限（1 発言の訳文には十分。thinking は無効） */
const DRAFT_MAX_TOKENS = 1024;
/** 精製の出力上限（Opus は思考が常に ON で、思考トークンも max_tokens に含まれるため余裕を持たせる: §3.3） */
const REFINE_MAX_TOKENS = 8192;
const DRAFT_TIMEOUT_MS = 30_000;
const REFINE_TIMEOUT_MS = 90_000;
/** 記録のあとの翻訳の 1 回（50 発言まで。出力の上限は思考を含む。§6.9 の実測: 約 2,200 トークン・10〜19 秒） */
const BATCH_MAX_TOKENS = 16_000;
const BATCH_TIMEOUT_MS = 240_000;

function systemBlocks(instructions: string, keyterms: string[], meetingContext: string, cache: boolean): SystemBlock[] {
  const ref = referenceBlock(keyterms, meetingContext);
  const blocks: SystemBlock[] = [{ type: 'text', text: instructions }];
  if (ref) blocks.push({ type: 'text', text: ref });
  if (cache) blocks[blocks.length - 1].cache_control = { type: 'ephemeral' };
  return blocks;
}

export class AnthropicTranslationProvider implements TranslationProviderAdapter {
  readonly models = { draft: HAIKU_MODEL, refine: OPUS_MODEL } as const;

  async translateDraft(params: DraftParams): Promise<TranslationResult> {
    const res = await createMessage({
      apiKey: params.apiKey,
      model: HAIKU_MODEL,
      maxTokens: DRAFT_MAX_TOKENS,
      // translateDraft の契約にはキャッシュの指定がないため常に付ける（512 トークン未満なら効かないだけ: §3.4）
      system: systemBlocks(draftInstructions(params.targetLanguage), params.keyterms, params.meetingContext, true),
      userText: draftUserText(params),
      effort: 'low',
      disableThinking: true,
      timeoutMs: DRAFT_TIMEOUT_MS,
    });
    const translatedText = res.text.trim();
    // 空の応答も課金されるため、使用量を付けて投げる（W-3）
    if (!translatedText) {
      throw new AnthropicError('unusable', S.anthropic.noDraft, null, null, { model: res.model, usage: res.usage });
    }
    return {
      translatedText,
      model: res.model,
      // キャッシュ読み込みは別に数える（料金が異なるため）。書き込みは通常の入力として数える（pricing.ts の近似）
      inputTokens: res.usage.inputTokens + res.usage.cacheCreationInputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }

  async translateBatch(params: BatchParams): Promise<BatchResult> {
    const res = await createMessage({
      apiKey: params.apiKey,
      model: params.model,
      maxTokens: BATCH_MAX_TOKENS,
      system: systemBlocks(batchInstructions(params.targetLanguage), params.keyterms, params.meetingContext, true),
      userText: refineUserText(params),
      // モデルの既定値と同じ（§6.9）。既定値が変わっても質と料金が変わらないよう明示する
      effort: params.model === SONNET_MODEL ? 'high' : 'medium',
      disableThinking: false,
      timeoutMs: BATCH_TIMEOUT_MS,
      signal: params.signal,
      retryTimeout: false,
    });
    return {
      translationBySegmentId: refinedBySegment(params, res.text),
      model: res.model,
      inputTokens: res.usage.inputTokens + res.usage.cacheCreationInputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }

  async refineSegments(params: RefineParams): Promise<RefineResult> {
    const res = await createMessage({
      apiKey: params.apiKey,
      model: OPUS_MODEL,
      maxTokens: REFINE_MAX_TOKENS,
      system: systemBlocks(
        refineInstructions(params.targetLanguage),
        params.keyterms,
        params.meetingContext,
        params.enablePromptCaching
      ),
      userText: refineUserText(params),
      effort: 'low',
      // §3.3: Opus 5.5 に thinking: disabled を送ると 400
      disableThinking: false,
      timeoutMs: REFINE_TIMEOUT_MS,
    });
    return {
      refinedBySegmentId: refinedBySegment(params, res.text),
      model: res.model,
      inputTokens: res.usage.inputTokens + res.usage.cacheCreationInputTokens,
      outputTokens: res.usage.outputTokens,
      cacheReadTokens: res.usage.cacheReadInputTokens,
    };
  }
}
