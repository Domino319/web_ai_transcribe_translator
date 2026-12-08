/**
 * 表示の言語の決め方（Phase 2 / Step 6。docs/phase2_step6_plan.md §2 の 1）。DOM を使わない（模擬テストから確かめる）。
 * - 設定が ja / en ならそれ（手動の値が優先）
 * - auto（既定）は、ブラウザの言語（navigator.languages の先頭）が ja で始まれば日本語、それ以外は英語
 */
import type { UiLanguage, UiLanguagePreference } from '../types/contracts';

export const UI_LANGUAGE_PREFERENCES: readonly UiLanguagePreference[] = ['auto', 'ja', 'en'];

export function resolveUiLanguage(preference: UiLanguagePreference, browserLanguages: readonly string[]): UiLanguage {
  if (preference === 'ja' || preference === 'en') return preference;
  return (browserLanguages[0] ?? '').trim().toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

/**
 * ブラウザの言語の一覧（好みの順）。ブラウザの外（Node の模擬テスト）では日本語として扱う
 * （Node にも navigator.language があり、OS の言語で辞書が変わると模擬テストの結果が環境で変わるため）
 */
export function browserLanguages(): readonly string[] {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return ['ja'];
  const list = navigator.languages;
  return list && list.length > 0 ? list : [navigator.language];
}
