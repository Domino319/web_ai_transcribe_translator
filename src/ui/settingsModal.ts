/**
 * 設定モーダル（BYOK）
 * @security 入力された API キーは localStorage への保存以外に使わない。ログ出力禁止（CLAUDE.md §3-1）。
 */
import type { AppSettings, TranslationMode } from '../types/contracts';
import {
  KEYTERMS_MAX_COUNT,
  KEYTERMS_MAX_TOTAL_CHARS,
  parseKeyterms,
} from '../settings/settingsStore';
import { byId } from './dom';

export interface SettingsModal {
  open(focus?: 'anthropic'): void;
}

function toTranslationMode(v: string): TranslationMode {
  return v === 'haiku_only' || v === 'haiku_opus' ? v : 'off';
}

export function initSettingsModal(opts: {
  getSettings: () => AppSettings;
  onSave: (next: AppSettings) => void;
}): SettingsModal {
  const dialog = byId('settings-dialog', HTMLDialogElement);
  const elKey = byId('set-el-key', HTMLInputElement);
  const anKey = byId('set-an-key', HTMLInputElement);
  const mode = byId('set-mode', HTMLSelectElement);
  const target = byId('set-target', HTMLSelectElement);
  const skipSame = byId('set-skip-same', HTMLInputElement);
  const keyterms = byId('set-keyterms', HTMLTextAreaElement);
  const keytermsCounter = byId('keyterms-counter', HTMLSpanElement);
  const context = byId('set-context', HTMLTextAreaElement);
  const cancel = byId('settings-cancel', HTMLButtonElement);
  const save = byId('settings-save', HTMLButtonElement);

  const updateCounter = (): void => {
    const lines = keyterms.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const chars = lines.reduce((n, l) => n + l.length, 0);
    const over = lines.length > KEYTERMS_MAX_COUNT || chars > KEYTERMS_MAX_TOTAL_CHARS;
    keytermsCounter.textContent =
      `${lines.length} / ${KEYTERMS_MAX_COUNT} 語・${chars} / ${KEYTERMS_MAX_TOTAL_CHARS} 文字` +
      (over ? '（上限超過分は保存時に切り捨てます）' : '');
    keytermsCounter.classList.toggle('over', over);
  };
  keyterms.addEventListener('input', updateCounter);

  for (const btn of Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-reveal]'))) {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.reveal ?? '');
      if (!(input instanceof HTMLInputElement)) return;
      // type="password" はブラウザのパスワード保存を誘発するため使わず、CSS の伏せ字クラスで切り替える
      const reveal = input.classList.contains('masked');
      input.classList.toggle('masked', !reveal);
      btn.textContent = reveal ? '隠す' : '表示';
    });
  }

  const resetReveal = (): void => {
    for (const input of [elKey, anKey]) input.classList.add('masked');
    for (const btn of Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-reveal]'))) btn.textContent = '表示';
  };

  cancel.addEventListener('click', () => dialog.close());

  // <form> を使わず保存ボタンのクリックのみで処理する（ブラウザのパスワード保存ポップアップを防ぐ）
  save.addEventListener('click', () => {
    const current = opts.getSettings();
    const { terms } = parseKeyterms(keyterms.value);
    const next: AppSettings = {
      ...current,
      apiKeys: {
        elevenLabsApiKey: elKey.value.trim(),
        anthropicApiKey: anKey.value.trim(),
      },
      translationMode: toTranslationMode(mode.value),
      targetLanguage: target.value || 'ja',
      skipSameLanguage: skipSame.checked,
      keyterms: terms,
      meetingContext: context.value,
    };
    opts.onSave(next);
    dialog.close();
  });

  // 閉じたらフォーム上のキーを消し、DOM に平文を残さない
  dialog.addEventListener('close', () => {
    elKey.value = '';
    anKey.value = '';
    resetReveal();
  });

  return {
    open(focus) {
      const s = opts.getSettings();
      elKey.value = s.apiKeys.elevenLabsApiKey;
      anKey.value = s.apiKeys.anthropicApiKey;
      mode.value = s.translationMode;
      target.value = s.targetLanguage;
      if (target.value !== s.targetLanguage) target.value = 'ja';
      skipSame.checked = s.skipSameLanguage;
      keyterms.value = s.keyterms.join('\n');
      context.value = s.meetingContext;
      updateCounter();
      resetReveal();
      dialog.showModal();
      (focus === 'anthropic' ? anKey : elKey).focus();
    },
  };
}
