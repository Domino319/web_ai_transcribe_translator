/**
 * ダミー翻訳プロバイダー（Anthropic API には一切接続しない）
 *
 * TranslationProviderAdapter 契約に従い、ダミースクリプトの訳文を遅延付きで返す。
 * ダミー会話再生で本物と同じ翻訳エンジン（src/translation/translationEngine.ts）を動かし、
 * 短文フィルタ・ターン集約・障害時の扱いを費用をかけずに画面で確かめるために使う（Step 3）。
 */
import type { TranslationProviderAdapter, TranslationResult } from '../types/contracts';
import { DUMMY_SCRIPT, type DummyLine } from './dummyScript';

export const MOCK_DRAFT_MODEL = 'mock-haiku';
export const MOCK_REFINE_MODEL = 'mock-opus';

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
