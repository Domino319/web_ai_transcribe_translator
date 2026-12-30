/**
 * 設定（UX 案の画面 5）。ページを移動せず、アプリの上に開く（CLAUDE.md §4-C-2）。
 * 項目: API キー・翻訳・用語集と会議の説明・音声・表示（表示の言語。Phase 2 / Step 6）・データ。
 * ElevenLabs の名前を出すので、商標の帰属表示を置く（CLAUDE.md §4-B-4。Step 1 の監査 W-4）。
 * API キーのページへのリンクは紹介リンクではないことを書く（§4-B-2）。紹介リンクは置かない（キーの設定パネルの 1 か所だけ）。
 * 翻訳の方式（Claude・Gemini）を選べる（Phase 2 / Step 7-B）。Gemini の無料枠のデータの扱いを、時点と公式ページへのリンクを添えて書く（§4-B-5）。
 * @security 入力された API キーは localStorage への保存と、確かめるための呼び出し（ElevenLabs は自分の Worker 経由のトークン発行、
 *   Gemini はブラウザから直接モデルの一覧）以外に使わない。
 *   ログ出力禁止（CLAUDE.md §3-1）。閉じたら入力欄からキーを消す。
 */
import type { AppSettings, TranslationMode, TranslationProviderId } from '../types/contracts';
import {
  AUDIO_LIMITS,
  clamp,
  hasTranslationKey,
  oneOf,
  TRANSLATION_PROVIDERS,
  usableTranslationProvider,
  KEYTERMS_MAX_COUNT,
  KEYTERMS_MAX_TOTAL_CHARS,
  parseKeyterms,
  type TranslationOnMode,
} from '../settings/settingsStore';
import { fetchScribeToken, TokenError } from '../stt/tokenClient';
import { checkGeminiKey, GeminiError } from '../translation/geminiClient';
import { isBrowserTranslationSupported } from '../translation/browserSupport';
import { byId, externalLink, h } from './dom';
import { looksLikeElevenLabsKey, revealButton, secretInput } from './keyPanel';
import { languageSelect, selectedLanguage } from './languageSelect';
import { legalLinks } from './legalLinks';
import { ATTRIBUTION, LINKS, S } from './strings';

const T = S.settings;

/** 翻訳先の言語（表示は各言語での名前で、表示の言語によらず同じ。コードは Anthropic への指示と同じもの） */
const TARGET_LANGUAGES: readonly (readonly [string, string])[] = [
  ['ja', '日本語 (ja)'],
  ['en', 'English (en)'],
  ['zh', '中文 (zh)'],
  ['ko', '한국어 (ko)'],
  ['es', 'Español (es)'],
  ['fr', 'Français (fr)'],
  ['de', 'Deutsch (de)'],
  ['pt', 'Português (pt)'],
  ['it', 'Italiano (it)'],
  ['vi', 'Tiếng Việt (vi)'],
  ['th', 'ไทย (th)'],
  ['id', 'Bahasa Indonesia (id)'],
];

export type SettingsSection = 'keys' | 'translation' | 'terms' | 'audio' | 'display' | 'data';

export interface SettingsModal {
  /** focus: 'translationKey' なら、選んでいる翻訳の方式のキーの欄に移る（Phase 2 / Step 7-B） */
  open(opts?: { section?: SettingsSection; focus?: 'translationKey' }): void;
}

function toOnMode(v: string): TranslationOnMode {
  return v === 'haiku_only' ? 'haiku_only' : 'haiku_opus';
}

export function initSettingsModal(opts: {
  getSettings: () => AppSettings;
  /** 翻訳 OFF のときに「翻訳の質」に出す値（最後に ON にしていたときの方式） */
  getLastOnMode: () => TranslationOnMode;
  /** 保存する。quality は「翻訳の質」の値（翻訳 OFF のままでも、次に ON にしたときに使う）。保存できたら true */
  onSave: (next: AppSettings, quality: TranslationOnMode) => boolean;
  /** 保存している会議の件数（読めなければ null） */
  countSessions: () => Promise<number | null>;
  /** すべて消せるか（記録中・デモの再生中・閲覧専用のタブでは消さない） */
  canDeleteAll: () => boolean;
  /** 表示の言語を変えられるか（記録中は変えない: 読み込み直すと記録が止まるため。Phase 2 / Step 6） */
  canChangeLanguage: () => boolean;
  onExportAll: () => Promise<void>;
  onDeleteAll: () => Promise<void>;
}): SettingsModal {
  const dialog = byId('settings-dialog', HTMLDialogElement);
  dialog.setAttribute('aria-label', T.title);

  // ---------------------------------------------------------------- 入力欄
  const elKey = secretInput('set-el-key');
  const anKey = secretInput('set-an-key');
  anKey.placeholder = 'sk-ant-...';
  const gmKey = secretInput('set-gm-key');
  const elReveal = revealButton(elKey);
  const anReveal = revealButton(anKey);
  const gmReveal = revealButton(gmKey);
  const smallBtn = (text: string, id: string, cls = ''): HTMLButtonElement =>
    h('button', { class: `btn btn-small ${cls}`, text, attrs: { type: 'button', id } });
  const elClear = smallBtn(T.keys.clear, 'set-el-clear');
  const anClear = smallBtn(T.keys.clear, 'set-an-clear');
  const gmClear = smallBtn(T.keys.clear, 'set-gm-clear');
  const gmCheck = smallBtn(T.keys.check, 'set-gm-check');
  const gmStatus = h('span', { class: 'key-state', attrs: { id: 'set-gm-status', 'aria-live': 'polite' } });
  const elCheck = smallBtn(T.keys.check, 'set-el-check');
  const elStatus = h('span', { class: 'key-state', attrs: { id: 'set-el-status', 'aria-live': 'polite' } });
  const anStatus = h('span', { class: 'key-state', attrs: { id: 'set-an-status' } });
  const elHint = h('p', { class: 'key-status key-status-error', attrs: { id: 'set-el-hint' } });

  const select = (id: string, options: readonly (readonly [string, string])[]): HTMLSelectElement =>
    h('select', { class: 'select', attrs: { id } }, ...options.map(([v, label]) => h('option', { text: label, attrs: { value: v } })));
  const provider = select(
    'set-provider',
    TRANSLATION_PROVIDERS.map((p) => [p, T.translation.providerOptions[p]] as const)
  );
  // ブラウザ内蔵翻訳がないブラウザ（Safari・Firefox など）では選べない（Step 7-C。理由は案内の行に出す）
  const browserOption = provider.querySelector<HTMLOptionElement>('option[value="browser"]');
  if (browserOption && !isBrowserTranslationSupported()) {
    browserOption.disabled = true;
    browserOption.textContent += T.translation.providerUnsupportedSuffix;
  }
  const providerNote = h('p', { class: 'hint', attrs: { id: 'set-provider-note' } });
  const providerNoKey = h('p', { class: 'key-status key-status-error', attrs: { id: 'set-provider-nokey' } });
  const qualityNote = h('p', { class: 'hint', attrs: { id: 'set-quality-browser' } });
  const quality = select('set-quality', [
    ['haiku_only', T.translation.qualityOptions.haiku_only],
    ['haiku_opus', T.translation.qualityOptions.haiku_opus],
  ]);
  const target = select('set-target', TARGET_LANGUAGES);
  const checkbox = (id: string): HTMLInputElement => h('input', { attrs: { id, type: 'checkbox' } });
  const skipSame = checkbox('set-skip-same');
  const keyterms = h('textarea', { attrs: { id: 'set-keyterms', rows: '4', spellcheck: 'false' } });
  const keytermsCounter = h('span', { class: 'hint', attrs: { id: 'keyterms-counter' } });
  const context = h('textarea', { attrs: { id: 'set-context', rows: '3' } });
  const mic = checkbox('set-mic');
  const echo = checkbox('set-echo');
  const vad = checkbox('set-vad');
  const num = (id: string, range: { min: number; max: number }, step: number): HTMLInputElement =>
    h('input', { class: 'num-input', attrs: { id, type: 'number', min: String(range.min), max: String(range.max), step: String(step) } });
  const threshold = num('set-threshold', AUDIO_LIMITS.thresholdDb, 1);
  const preRoll = num('set-preroll', AUDIO_LIMITS.preRollMs, 50);
  const hangover = num('set-hangover', AUDIO_LIMITS.hangoverMs, 50);
  const uiLanguage = languageSelect('set-ui-language');
  const uiLanguageDisabled = h('p', { class: 'hint', attrs: { id: 'set-ui-language-disabled' } });
  const dataLead = h('p', { class: 'note', attrs: { id: 'set-data-lead' } });
  const exportAll = smallBtn(T.data.exportAll, 'set-export-all');
  const deleteAll = smallBtn(T.data.deleteAll, 'set-delete-all', 'btn-danger');
  const dataStatus = h('p', { class: 'key-status', attrs: { id: 'set-data-status', 'aria-live': 'polite' } });
  const closeBtn = h('button', { class: 'btn btn-small', text: '×', title: T.close, attrs: { type: 'button', 'aria-label': T.close } });
  const cancel = h('button', { class: 'btn', text: T.cancel, attrs: { type: 'button', id: 'settings-cancel' } });
  const save = h('button', { class: 'btn btn-primary', text: T.save, attrs: { type: 'button', id: 'settings-save' } });
  const saveStatus = h('p', { class: 'key-status key-status-error', attrs: { id: 'settings-save-status' } });

  // ---------------------------------------------------------------- 組み立て
  const field = (label: string, ...control: Node[]): HTMLElement =>
    h('label', { class: 'field' }, h('span', { class: 'field-label', text: label }), ...control);
  const inline = (input: HTMLInputElement, label: string): HTMLElement =>
    h('label', { class: 'field field-inline' }, input, h('span', { text: label }));
  const section = (key: SettingsSection, title: string, ...children: (Node | null)[]): HTMLElement =>
    h('section', { class: 'set-section', attrs: { id: `set-sec-${key}`, 'aria-label': title } }, h('h3', { text: title }), ...children);

  const sections: Record<SettingsSection, HTMLElement> = {
    keys: section(
      'keys',
      T.keys.title,
      h('p', { class: 'note', text: T.keys.lead }),
      h(
        'div',
        { class: 'set-key' },
        h('div', { class: 'set-key-head' }, h('label', { class: 'field-label', text: T.keys.elLabel, attrs: { for: 'set-el-key' } }), h('span', { class: 'req', text: T.keys.required }), elStatus),
        h('div', { class: 'key-row' }, elKey, elReveal, elClear, elCheck),
        elHint,
        h('p', { class: 'hint' }, T.keys.apiKeysBefore, externalLink(T.keys.apiKeysLink, LINKS.elevenLabsApiKeys), T.keys.apiKeysAfter)
      ),
      h(
        'div',
        { class: 'set-key' },
        h('div', { class: 'set-key-head' }, h('label', { class: 'field-label', text: T.keys.anLabel, attrs: { for: 'set-an-key' } }), h('span', { class: 'opt', text: T.keys.optional }), anStatus),
        h('div', { class: 'key-row' }, anKey, anReveal, anClear),
        h('p', { class: 'hint', text: T.keys.anNote })
      ),
      h(
        'div',
        { class: 'set-key' },
        h('div', { class: 'set-key-head' }, h('label', { class: 'field-label', text: T.keys.gmLabel, attrs: { for: 'set-gm-key' } }), h('span', { class: 'opt', text: T.keys.optional }), gmStatus),
        h('div', { class: 'key-row' }, gmKey, gmReveal, gmClear, gmCheck),
        h('p', { class: 'hint' }, T.keys.gmApiKeysBefore, externalLink(T.keys.gmApiKeysLink, LINKS.geminiApiKeys), T.keys.gmApiKeysAfter),
        h('p', { class: 'hint', attrs: { id: 'set-gm-free' } }, T.keys.gmFreeBefore, externalLink(T.keys.gmFreeLink, LINKS.geminiTerms), T.keys.gmFreeAfter)
      )
    ),
    translation: section(
      'translation',
      T.translation.title,
      field(T.translation.provider, provider),
      providerNote,
      providerNoKey,
      h('div', { class: 'set-grid' }, field(T.translation.quality, quality), field(T.translation.target, target)),
      qualityNote,
      inline(skipSame, T.translation.skipSame),
      h('p', { class: 'hint', text: T.translation.qualityNote })
    ),
    terms: section(
      'terms',
      T.terms.title,
      h('p', { class: 'note', text: T.terms.lead }),
      h('div', { class: 'set-grid' }, field(T.terms.keyterms, keyterms, keytermsCounter), field(T.terms.context, context))
    ),
    audio: section(
      'audio',
      T.audio.title,
      inline(mic, T.audio.mic),
      inline(echo, T.audio.echo),
      inline(vad, T.audio.vad),
      h(
        'details',
        { class: 'set-details' },
        h('summary', { text: T.audio.details }),
        h('p', { class: 'hint', text: T.audio.detailsLead }),
        field(T.audio.threshold, threshold),
        field(T.audio.preRoll, preRoll),
        field(T.audio.hangover, hangover)
      )
    ),
    display: section(
      'display',
      T.display.title,
      field(S.uiLanguage.label, uiLanguage),
      h('p', { class: 'hint', text: S.uiLanguage.note }),
      uiLanguageDisabled
    ),
    data: section('data', T.data.title, dataLead, h('div', { class: 'set-data-actions' }, exportAll, deleteAll), dataStatus),
  };
  const order: SettingsSection[] = ['keys', 'translation', 'terms', 'audio', 'display', 'data'];
  const content = h('div', { class: 'set-content' }, ...order.map((k) => sections[k]));
  const nav = h(
    'nav',
    { class: 'set-nav', attrs: { 'aria-label': T.nav } },
    ...order.map((k) => {
      const b = h('button', { class: 'btn-link set-nav-link', text: sections[k].getAttribute('aria-label') ?? k, attrs: { type: 'button' } });
      b.addEventListener('click', () => sections[k].scrollIntoView({ block: 'start', behavior: 'smooth' }));
      return b;
    })
  );
  dialog.replaceChildren(
    h(
      'div',
      { class: 'dialog-body settings-panel' },
      h('div', { class: 'dialog-head' }, h('h2', { class: 'dialog-title', text: T.title }), closeBtn),
      h('div', { class: 'set-layout' }, nav, content),
      saveStatus,
      h('div', { class: 'dialog-actions' }, cancel, save),
      legalLinks(),
      h('p', { class: 'hint', attrs: { id: 'set-shop-app' } }, S.entry.settingsLead, externalLink(S.entry.settingsLink, LINKS.shopApp), S.entry.settingsTail),
      h('p', { class: 'attribution', text: ATTRIBUTION })
    )
  );

  // ---------------------------------------------------------------- 動き
  /** キーの確かめの世代（閉じたり入力し直したりしたら、古い結果を表示しない） */
  let checkGen = 0;
  /** Gemini のキーの確かめの世代（Phase 2 / Step 7-B） */
  let gmCheckGen = 0;

  const setKeyState = (el: HTMLElement, kind: 'ok' | 'error' | 'info' | 'muted', text: string): void => {
    el.textContent = text;
    el.className = `key-state key-state-${kind}`;
  };
  const showElState = (): void => {
    const v = elKey.value.trim();
    setKeyState(elStatus, v ? 'info' : 'muted', v ? T.keys.elSet : T.keys.elUnset);
    elHint.textContent = v && !looksLikeElevenLabsKey(v) ? S.keyPanel.notSk : '';
  };
  /** 選んだ方式のモデルと、その方式のキーがないことの案内（Phase 2 / Step 7-B。ブラウザ内蔵翻訳: Step 7-C） */
  const showProviderState = (): void => {
    const p = oneOf<TranslationProviderId>(provider.value, TRANSLATION_PROVIDERS, 'anthropic');
    providerNote.textContent = T.translation.providerModels[p];
    if (p === 'browser') {
      providerNoKey.textContent = isBrowserTranslationSupported() ? '' : T.translation.providerUnsupported;
    } else {
      const key = (p === 'gemini' ? gmKey : anKey).value.trim();
      providerNoKey.textContent = key ? '' : T.translation.providerNoKey;
    }
    // ブラウザ内蔵翻訳は仮訳だけなので、翻訳の質は選べない（保存された値は Claude・Gemini に戻したときのために残す）
    quality.disabled = p === 'browser';
    qualityNote.textContent = p === 'browser' ? T.translation.qualityBrowser : '';
  };
  const showAnState = (): void => {
    const v = anKey.value.trim();
    setKeyState(anStatus, v ? 'info' : 'muted', v ? T.keys.anSet : T.keys.anUnset);
    showProviderState();
  };
  const showGmState = (): void => {
    const v = gmKey.value.trim();
    setKeyState(gmStatus, v ? 'info' : 'muted', v ? T.keys.gmSet : T.keys.gmUnset);
    showProviderState();
  };
  elKey.addEventListener('input', () => {
    checkGen++;
    elCheck.disabled = false;
    showElState();
  });
  anKey.addEventListener('input', showAnState);
  gmKey.addEventListener('input', () => {
    gmCheckGen++;
    gmCheck.disabled = false;
    showGmState();
  });
  provider.addEventListener('change', showProviderState);
  gmClear.addEventListener('click', () => {
    gmCheckGen++;
    gmKey.value = '';
    gmCheck.disabled = false;
    showGmState();
    gmKey.focus();
  });
  gmCheck.addEventListener('click', () => {
    const v = gmKey.value.trim();
    if (!v) {
      showGmState();
      return;
    }
    const gen = ++gmCheckGen;
    gmCheck.disabled = true;
    setKeyState(gmStatus, 'info', T.keys.checking);
    // モデルの一覧を 1 件だけ取れるかで確かめる（ブラウザから Google に直接。生成をしないのでトークンを使わない: §6.6.6）
    checkGeminiKey(v)
      .then(
        () => {
          if (gen === gmCheckGen) setKeyState(gmStatus, 'ok', T.keys.gmCheckOk);
        },
        (e: unknown) => {
          if (gen !== gmCheckGen) return;
          const message = e instanceof Error ? e.message : String(e);
          // 再試行で直りうる失敗（通信・上限・障害）は、キーのせいと言わない
          setKeyState(gmStatus, 'error', e instanceof GeminiError && e.kind !== 'fatal' ? T.keys.gmCheckUnavailable(message) : T.keys.gmCheckFailed(message));
        }
      )
      .finally(() => {
        if (gen === gmCheckGen) gmCheck.disabled = false;
      });
  });
  elClear.addEventListener('click', () => {
    checkGen++;
    elKey.value = '';
    showElState();
    elKey.focus();
  });
  anClear.addEventListener('click', () => {
    anKey.value = '';
    showAnState();
    anKey.focus();
  });
  elCheck.addEventListener('click', () => {
    const v = elKey.value.trim();
    if (!v || !looksLikeElevenLabsKey(v)) {
      showElState();
      return;
    }
    const gen = ++checkGen;
    elCheck.disabled = true;
    setKeyState(elStatus, 'info', T.keys.checking);
    // 単回利用トークンを 1 つ発行できるかで確かめる（自分の Worker 経由。トークンは使わずに捨てる）
    fetchScribeToken(v)
      .then(
        () => {
          if (gen === checkGen) setKeyState(elStatus, 'ok', T.keys.checkOk);
        },
        (e: unknown) => {
          if (gen !== checkGen) return;
          const message = e instanceof Error ? e.message : String(e);
          // 再試行で直りうる失敗（通信・上流の障害・連打対策）は、キーのせいと言わない
          setKeyState(elStatus, 'error', e instanceof TokenError && !e.fatal ? T.keys.checkUnavailable(message) : T.keys.checkFailed(message));
        }
      )
      .finally(() => {
        if (gen === checkGen) elCheck.disabled = false;
      });
  });

  const updateCounter = (): void => {
    const lines = keyterms.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const chars = lines.reduce((n, l) => n + l.length, 0);
    const over = lines.length > KEYTERMS_MAX_COUNT || chars > KEYTERMS_MAX_TOTAL_CHARS;
    keytermsCounter.textContent = T.terms.counter(lines.length, KEYTERMS_MAX_COUNT, chars, KEYTERMS_MAX_TOTAL_CHARS, over);
    keytermsCounter.classList.toggle('over', over);
  };
  keyterms.addEventListener('input', updateCounter);

  const showDataState = async (): Promise<void> => {
    dataLead.textContent = T.data.lead(null);
    deleteAll.disabled = !opts.canDeleteAll();
    deleteAll.title = deleteAll.disabled ? T.data.deleteAllLive : '';
    const n = await opts.countSessions();
    if (dialog.open) dataLead.textContent = T.data.lead(n);
  };
  const setDataStatus = (text: string): void => {
    dataStatus.textContent = text;
    dataStatus.className = `key-status${text ? ' key-status-error' : ''}`;
  };
  exportAll.addEventListener('click', () => {
    setDataStatus('');
    exportAll.disabled = true;
    opts
      .onExportAll()
      .catch((e: unknown) => setDataStatus(T.data.exportFailed(e instanceof Error ? e.message : String(e))))
      .finally(() => (exportAll.disabled = false));
  });
  deleteAll.addEventListener('click', () => {
    if (!opts.canDeleteAll() || !confirm(T.data.confirmDeleteAll)) return;
    setDataStatus('');
    deleteAll.disabled = true;
    opts.onDeleteAll().then(
      () => dialog.close(),
      (e: unknown) => {
        setDataStatus(T.data.deleteFailed(e instanceof Error ? e.message : String(e)));
        deleteAll.disabled = !opts.canDeleteAll();
      }
    );
  });

  cancel.addEventListener('click', () => dialog.close());
  closeBtn.addEventListener('click', () => dialog.close());

  // <form> を使わず保存ボタンのクリックのみで処理する（ブラウザのパスワード保存ポップアップを防ぐ）
  save.addEventListener('click', () => {
    const current = opts.getSettings();
    const { terms } = parseKeyterms(keyterms.value);
    const chosen = toOnMode(quality.value);
    const anthropicApiKey = anKey.value.trim();
    const geminiApiKey = gmKey.value.trim();
    const apiKeys = { elevenLabsApiKey: elKey.value.trim(), anthropicApiKey, geminiApiKey };
    const chosenProvider = oneOf<TranslationProviderId>(provider.value, TRANSLATION_PROVIDERS, current.translationProvider);
    // 方式を自分で変えておらず、その方式で翻訳できず、ほかの方式のキーだけがあるなら、その方式にする
    // （「API キー」で Gemini のキーだけを入れた人に訳が出るように。キーの設定パネルと同じ。Step 7-B の監査 W-2）
    const translationProvider =
      chosenProvider === current.translationProvider ? usableTranslationProvider({ ...current, apiKeys }, chosenProvider) : chosenProvider;
    // 翻訳の ON / OFF は画面の上の「翻訳」で切り替える。OFF のままなら OFF を保つ。
    // ただし翻訳できなかったのが、キーを入れた・ブラウザ内蔵翻訳を選んだことで翻訳できるようになったら ON にする
    // （入れたのに訳が出ない、を避ける。キーの設定パネルと同じ）
    const addedTranslationKey = !hasTranslationKey(current) && hasTranslationKey({ ...current, apiKeys, translationProvider });
    const translationMode: TranslationMode = current.translationMode === 'off' && !addedTranslationKey ? 'off' : chosen;
    const next: AppSettings = {
      ...current,
      apiKeys,
      translationMode,
      translationProvider,
      targetLanguage: target.value || 'ja',
      skipSameLanguage: skipSame.checked,
      keyterms: terms,
      meetingContext: context.value,
      audio: {
        micEnabled: mic.checked,
        echoCancellation: echo.checked,
        vadEnabled: vad.checked,
        // 空欄・範囲外は現在値または範囲の端にそろえる
        thresholdDb: clamp(Number(threshold.value || current.audio.thresholdDb), AUDIO_LIMITS.thresholdDb),
        preRollMs: clamp(Number(preRoll.value || current.audio.preRollMs), AUDIO_LIMITS.preRollMs),
        hangoverMs: clamp(Number(hangover.value || current.audio.hangoverMs), AUDIO_LIMITS.hangoverMs),
      },
      // 変えられないとき（記録中）は今の値のまま。変わったら呼び出し側が読み込み直す
      ui: { ...current.ui, language: uiLanguage.disabled ? current.ui.language : selectedLanguage(uiLanguage) },
    };
    if (!opts.onSave(next, chosen)) {
      saveStatus.textContent = T.saveFailed;
      return;
    }
    dialog.close();
  });

  // 閉じたら入力欄のキーを消し、DOM に平文を残さない
  dialog.addEventListener('close', () => {
    checkGen++;
    gmCheckGen++;
    elKey.value = '';
    anKey.value = '';
    gmKey.value = '';
    for (const input of [elKey, anKey, gmKey]) input.classList.add('masked');
    elReveal.textContent = S.keyPanel.reveal;
    anReveal.textContent = S.keyPanel.reveal;
    gmReveal.textContent = S.keyPanel.reveal;
    elCheck.disabled = false;
    gmCheck.disabled = false;
  });

  return {
    open({ section: sec, focus } = {}) {
      const s = opts.getSettings();
      elKey.value = s.apiKeys.elevenLabsApiKey;
      anKey.value = s.apiKeys.anthropicApiKey;
      gmKey.value = s.apiKeys.geminiApiKey;
      provider.value = s.translationProvider;
      showElState();
      showAnState();
      showGmState();
      quality.value = s.translationMode === 'off' ? opts.getLastOnMode() : s.translationMode;
      target.value = s.targetLanguage;
      if (target.value !== s.targetLanguage) target.value = 'ja';
      skipSame.checked = s.skipSameLanguage;
      keyterms.value = s.keyterms.join('\n');
      context.value = s.meetingContext;
      mic.checked = s.audio.micEnabled;
      echo.checked = s.audio.echoCancellation;
      vad.checked = s.audio.vadEnabled;
      threshold.value = String(s.audio.thresholdDb);
      preRoll.value = String(s.audio.preRollMs);
      hangover.value = String(s.audio.hangoverMs);
      uiLanguage.value = s.ui.language;
      uiLanguage.disabled = !opts.canChangeLanguage();
      uiLanguage.title = uiLanguage.disabled ? S.uiLanguage.recordingDisabled : '';
      uiLanguageDisabled.textContent = uiLanguage.disabled ? S.uiLanguage.recordingDisabled : '';
      saveStatus.textContent = '';
      setDataStatus('');
      updateCounter();
      dialog.showModal();
      void showDataState();
      const el = sections[sec ?? 'keys'];
      el.scrollIntoView({ block: 'start' });
      const translationKey = s.translationProvider === 'gemini' ? gmKey : anKey;
      (focus === 'translationKey' ? translationKey : sec ? el.querySelector<HTMLElement>('input, select, textarea, button') ?? elKey : elKey).focus();
    },
  };
}
