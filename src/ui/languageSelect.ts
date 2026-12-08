/**
 * 表示の言語の選択肢（Phase 2 / Step 6。設定画面とようこそ画面の下で使う）。
 * 選択肢の言語名は各言語での名前（日本語 / English）にし、どちらの画面でも読めるようにする。
 */
import type { UiLanguagePreference } from '../types/contracts';
import { UI_LANGUAGE_PREFERENCES } from '../settings/uiLanguage';
import { h } from './dom';
import { LANGUAGE_ENDONYMS, S } from './strings';

export function languageOptionLabel(pref: UiLanguagePreference): string {
  return pref === 'auto' ? S.uiLanguage.auto : LANGUAGE_ENDONYMS[pref];
}

export function languageSelect(id: string): HTMLSelectElement {
  return h(
    'select',
    { class: 'select', attrs: { id } },
    ...UI_LANGUAGE_PREFERENCES.map((pref) => h('option', { text: languageOptionLabel(pref), attrs: { value: pref } }))
  );
}

/** 選ばれた値（不正なら auto） */
export function selectedLanguage(select: HTMLSelectElement): UiLanguagePreference {
  return UI_LANGUAGE_PREFERENCES.find((p) => p === select.value) ?? 'auto';
}
