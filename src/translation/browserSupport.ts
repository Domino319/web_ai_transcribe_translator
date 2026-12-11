/**
 * ブラウザ内蔵翻訳（Chrome の Translator API）が使える環境かを確かめる（Phase 2 / Step 7-C）。
 * docs/api_spec_verified.md §6.1: `'Translator' in self` で有無を確かめる。Firefox・Safari にはない。
 * 設定の読み書き（settingsStore）からも使うため、画面の文言などを読み込まない小さなファイルにしてある。
 */

/** 使用量・推定コストの記録に入れる名前（料金表にないので費用は 0） */
export const BROWSER_TRANSLATOR_MODEL = 'chrome-translator';

/** 訳す側の最小の形（translate だけを使う） */
export interface BrowserTranslator {
  translate(text: string): Promise<string>;
}

export type BrowserTranslatorAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

export interface BrowserTranslatorMonitor {
  addEventListener(type: 'downloadprogress', listener: (e: Event & { loaded?: number }) => void): void;
}

/** Translator（グローバル）の、このアプリが使う部分 */
export interface BrowserTranslatorFactory {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(options: {
    sourceLanguage: string;
    targetLanguage: string;
    monitor?: (m: BrowserTranslatorMonitor) => void;
  }): Promise<BrowserTranslator>;
}

/** Translator があればそれを返す（なければ null）。テストでは globalThis.Translator を差し替える */
export function browserTranslatorFactory(): BrowserTranslatorFactory | null {
  const g = globalThis as { Translator?: BrowserTranslatorFactory };
  const t = g.Translator;
  return t && typeof t.availability === 'function' && typeof t.create === 'function' ? t : null;
}

/** ブラウザ内蔵翻訳が使える環境か */
export function isBrowserTranslationSupported(): boolean {
  return browserTranslatorFactory() !== null;
}
