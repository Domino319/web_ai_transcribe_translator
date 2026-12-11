/**
 * ダミー翻訳プロバイダー（Anthropic API には一切接続しない）
 *
 * TranslationProviderAdapter 契約に従い、ダミースクリプトの訳文を遅延付きで返す。
 * ダミー会話再生で本物と同じ翻訳エンジン（src/translation/translationEngine.ts）を動かし、
 * 短文フィルタ・ターン集約を費用をかけずに画面で確かめるために使う（Step 3）。
 */
import type { AppSettings, TranslationProviderAdapter, TranslationResult } from '../types/contracts';
import { DUMMY_SCRIPT, DUMMY_SCRIPT_EN, type DummyLine } from './dummyScript';

export const MOCK_DRAFT_MODEL = 'mock-haiku';
export const MOCK_REFINE_MODEL = 'mock-opus';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const jitter = (min: number, max: number): number => min + Math.random() * (max - min);
const roughTokens = (text: string): number => Math.max(1, Math.ceil(text.length / 3));

/** デモの訳文を用意してある翻訳先 */
export const DEMO_TARGET_LANGUAGES = ['ja', 'en'] as const;
export type DemoTargetLanguage = (typeof DEMO_TARGET_LANGUAGES)[number];

/**
 * デモで使う翻訳先。設定の翻訳先に訳文が用意されていればそれを、なければ画面の言語（ja / en）に寄せる。
 * ほかの言語を選んでいる人にも、用意した訳文を見せるため（保存済みの設定は変えない）
 */
export function demoTargetLanguage(target: string, uiLanguage: string): DemoTargetLanguage {
  const t = target.trim().toLowerCase();
  if (t === 'ja' || t === 'en') return t;
  return uiLanguage.trim().toLowerCase().startsWith('en') ? 'en' : 'ja';
}

/**
 * デモの翻訳に使う設定。翻訳 ON・両方のキーは空・翻訳先はデモの翻訳先（demoTarget）。
 * デモの翻訳エンジンは、デモを閉じたあとに残った処理でもこれを読む。本物のキーと保存済みの翻訳先が
 * ダミーの翻訳に渡る道を作らないため（Step 1 の再監査 N-b）。画面の表示の設定（ui）は base のまま
 */
export function demoSettings(base: AppSettings, demoTarget: DemoTargetLanguage): AppSettings {
  return {
    ...base,
    translationMode: 'haiku_opus',
    targetLanguage: demoTarget,
    // 方式は Claude に固定（デモはダミーの翻訳で、どの方式のキーも使わない）
    translationProvider: 'anthropic',
    apiKeys: { elevenLabsApiKey: '', anthropicApiKey: '', geminiApiKey: '' },
  };
}

/**
 * 翻訳エンジンに渡す「設定を読む関数」を選ぶ（main.ts の createEngine が使う。DOM に依存しない）。
 * - anthropic: 本物の設定をそのまま返す
 * - mock（デモ）: いつも demoSettings（キーは空・翻訳先はデモの翻訳先）。画面の表示の設定（viewSettings）は渡さない。
 *   デモを閉じたあとに残った処理が本物の設定（キー・翻訳先）を読まないように（Step 1 の再監査 N-b）
 */
export function translationSettingsReader(
  kind: 'anthropic' | 'mock',
  readSettings: () => AppSettings,
  readDemoTarget: () => DemoTargetLanguage
): () => AppSettings {
  if (kind === 'anthropic') return readSettings;
  return () => demoSettings(readSettings(), readDemoTarget());
}

/** 2 つの台本に同じ文（中国語の発言など）があるので、翻訳先の訳文を持つ行を先に探す */
function findLine(originalText: string, target: string): DummyLine | undefined {
  const all = [...DUMMY_SCRIPT, ...DUMMY_SCRIPT_EN];
  return all.find((l) => l.text === originalText && l.translations?.[target as 'ja' | 'en']) ?? all.find((l) => l.text === originalText);
}

function dummyTranslation(line: DummyLine | undefined, original: string, target: string, kind: 'draft' | 'refined'): string {
  const t = line?.translations?.[target as 'ja' | 'en'];
  if (t) return t[kind];
  // 訳文を用意していない組み合わせ（ふつうは起きない）。どちらの画面でも読めるよう、言語に依らない印にする
  return `[demo → ${target}] ${original}`;
}

export class MockTranslationProvider implements TranslationProviderAdapter {
  readonly models = { draft: MOCK_DRAFT_MODEL, refine: MOCK_REFINE_MODEL } as const;

  constructor(private readonly speed: () => number) {}

  async translateDraft(params: Parameters<TranslationProviderAdapter['translateDraft']>[0]): Promise<TranslationResult> {
    await wait(jitter(350, 900) / this.speed());
    const line = findLine(params.text, params.targetLanguage);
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
      const text = dummyTranslation(findLine(s.originalText, params.targetLanguage), s.originalText, params.targetLanguage, 'refined');
      refinedBySegmentId[s.segmentId] = text;
      inputTokens += roughTokens(s.originalText);
      outputTokens += roughTokens(text);
    }
    return { refinedBySegmentId, model: MOCK_REFINE_MODEL, inputTokens, outputTokens, cacheReadTokens: 0 };
  }
}
