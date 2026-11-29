/**
 * Step 1 専用: ダミー翻訳プロバイダーと簡易パイプライン（Anthropic API には一切接続しない）
 *
 * - MockTranslationProvider は TranslationProviderAdapter 契約に従い、ダミースクリプトの訳文を遅延付きで返す。
 * - runMockTranslation は「Haiku 仮訳 → （長文のみ）Opus 精製」の状態遷移を UI 確認用に再現する。
 *   本番の短文フィルタ・ターン集約・Prompt Caching・障害時リトライは Step 3 で実装する。
 */
import type {
  AppSettings,
  SessionUsageMetrics,
  TranslationProviderAdapter,
  TranslationResult,
  UtteranceSegment,
} from '../types/contracts';
import type { SegmentTranslationPatch } from '../storage/sessionBlocks';
import { DUMMY_SCRIPT, type DummyLine } from './dummyScript';

export const MOCK_DRAFT_MODEL = 'mock-haiku';
export const MOCK_REFINE_MODEL = 'mock-opus';

const NON_SPACED = new Set(['ja', 'zh', 'th']);

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number): number => min + Math.random() * (max - min);
const roughTokens = (text: string): number => Math.max(1, Math.ceil(text.length / 3));

function findLine(originalText: string): DummyLine | undefined {
  return DUMMY_SCRIPT.find((l) => l.text === originalText);
}

function dummyTranslation(line: DummyLine | undefined, original: string, target: string, kind: 'draft' | 'refined'): string {
  const t = line?.translations?.[target as 'ja' | 'en'];
  if (t) return t[kind];
  return `[ダミー訳→${target}] ${original}`;
}

class MockApiError extends Error {}

export class MockTranslationProvider implements TranslationProviderAdapter {
  constructor(private readonly speed: () => number) {}

  async translateDraft(params: Parameters<TranslationProviderAdapter['translateDraft']>[0]): Promise<TranslationResult> {
    await wait(jitter(350, 900) / this.speed());
    const line = findLine(params.text);
    if (line?.simulateTranslationError) {
      throw new MockApiError('429 rate_limit_error（ダミーの障害シミュレーション）');
    }
    const translatedText = dummyTranslation(line, params.text, params.targetLanguage, 'draft');
    return {
      translatedText,
      model: MOCK_DRAFT_MODEL,
      inputTokens: roughTokens(params.text) + 300,
      outputTokens: roughTokens(translatedText),
    };
  }

  async refineSegments(
    params: Parameters<TranslationProviderAdapter['refineSegments']>[0]
  ): ReturnType<TranslationProviderAdapter['refineSegments']> {
    await wait(jitter(1500, 3000) / this.speed());
    const refinedBySegmentId: Record<string, string> = {};
    let inputTokens = 600;
    let outputTokens = 0;
    for (const s of params.segments) {
      const text = dummyTranslation(findLine(s.originalText), s.originalText, params.targetLanguage, 'refined');
      refinedBySegmentId[s.segmentId] = text;
      inputTokens += roughTokens(s.originalText);
      outputTokens += roughTokens(text);
    }
    return { refinedBySegmentId, model: MOCK_REFINE_MODEL, inputTokens, outputTokens, cacheReadTokens: 0 };
  }
}

/** Opus 精製をスキップする短文か（OpusRefinementConfig の閾値を使用） */
export function isShortUtterance(text: string, language: string, settings: AppSettings): boolean {
  const cfg = settings.opusRefinement;
  if (NON_SPACED.has(language)) return Array.from(text.trim()).length < cfg.minCharsNonSpaced;
  return text.trim().split(/\s+/).filter(Boolean).length < cfg.minWordsSpaced;
}

export interface MockTranslationHooks {
  patch: (segmentId: string, patch: SegmentTranslationPatch) => void;
  addUsage: (delta: Partial<SessionUsageMetrics>) => void;
  onError: (message: string) => void;
}

/**
 * committed 済みセグメント 1 件に対するダミー翻訳フロー。
 * 呼び出し側は committed 時のみ呼ぶこと（partial では呼ばない: CLAUDE.md §4-5）。
 * 失敗しても例外を外へ投げず、セグメントを 'error' にするだけで文字起こしは継続する。
 */
export async function runMockTranslation(
  provider: TranslationProviderAdapter,
  segment: UtteranceSegment,
  settings: AppSettings,
  hooks: MockTranslationHooks
): Promise<void> {
  const mode = settings.translationMode;
  const apiKey = settings.apiKeys.anthropicApiKey; // ダミーでは使用しない（送信・ログ出力もしない）
  const base = {
    apiKey,
    targetLanguage: settings.targetLanguage,
    keyterms: settings.keyterms,
    meetingContext: settings.meetingContext,
    recentContext: [],
  };

  let draft: TranslationResult;
  try {
    draft = await provider.translateDraft({
      ...base,
      text: segment.originalText,
      sourceLanguage: segment.detectedLanguage,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    hooks.patch(segment.segmentId, { translationStatus: 'error', translationError: message });
    hooks.onError(message);
    return;
  }
  hooks.addUsage({ haikuInputTokens: draft.inputTokens, haikuOutputTokens: draft.outputTokens });

  const needsRefine =
    mode === 'haiku_opus' && !isShortUtterance(segment.originalText, segment.detectedLanguage, settings);
  hooks.patch(segment.segmentId, {
    draftTranslation: draft.translatedText,
    translationStatus: needsRefine ? 'refining' : 'draft_ready',
    modelsUsed: { stt: segment.modelsUsed?.stt ?? 'unknown', draft: draft.model },
  });
  if (!needsRefine) return;

  try {
    const refined = await provider.refineSegments({
      ...base,
      segments: [
        {
          segmentId: segment.segmentId,
          speakerId: segment.speakerId,
          sourceLanguage: segment.detectedLanguage,
          originalText: segment.originalText,
          draftTranslation: draft.translatedText,
        },
      ],
      enablePromptCaching: settings.opusRefinement.enablePromptCaching,
    });
    hooks.addUsage({
      opusInputTokens: refined.inputTokens,
      opusOutputTokens: refined.outputTokens,
      opusCacheReadTokens: refined.cacheReadTokens,
    });
    const text = refined.refinedBySegmentId[segment.segmentId];
    hooks.patch(segment.segmentId, {
      refinedTranslation: text,
      translationStatus: text ? 'refined' : 'draft_ready',
      modelsUsed: { stt: segment.modelsUsed?.stt ?? 'unknown', draft: draft.model, refine: refined.model },
    });
  } catch (e) {
    // 精製失敗時は Haiku 仮訳を残して確定扱いにする
    const message = e instanceof Error ? e.message : String(e);
    hooks.patch(segment.segmentId, { translationStatus: 'draft_ready', translationError: message });
    hooks.onError(message);
  }
}
