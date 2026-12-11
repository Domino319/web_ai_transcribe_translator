/**
 * キーの設定パネル（UX 案の画面 2）。ページを移動せず、アプリの上に開く（CLAUDE.md §4-C-2）。
 * - 紹介リンクはここの 1 か所だけ。PR 表記をリンクのすぐ上（クリックの前に読める位置）に、ページと同じ言語で置く（§4-B-1）
 * - 紹介でないリンクには、紹介リンクでないことを書く（§4-B-2）。紹介リンクは自動で開かない（§4-B-7）
 * - ElevenLabs の名前を出すので、商標の帰属表示を置く（§4-B-4）
 * @security 入力されたキーは localStorage への保存と、確かめるためのトークン発行（自分の Worker 経由）以外に使わない。ログに出さない（§3-1）。
 */
import { fetchScribeToken, TokenError } from '../stt/tokenClient';
import { byId, externalLink, h, richText } from './dom';
import { ATTRIBUTION, ELEVENLABS_REFERRAL_URL, LINKS, S } from './strings';

const T = S.keyPanel;

export interface KeyPanelResult {
  elevenLabsApiKey: string;
  /** 空なら翻訳のキーなし（開いたときに今のキーを入れておくので、消さなければ変わらない） */
  anthropicApiKey: string;
  /** 空なら Gemini のキーなし（Phase 2 / Step 7-B） */
  geminiApiKey: string;
}

export interface KeyPanel {
  open(): void;
}

/** ElevenLabs の API キーの形（sk_ で始まる）。キーの ID を貼り付けた場合の案内に使う（docs/phase2_research.md §3） */
export function looksLikeElevenLabsKey(value: string): boolean {
  return value.trim().startsWith('sk_');
}

/** キーの入力欄（設定の画面でも使う） */
export function secretInput(id: string): HTMLInputElement {
  // type="password" はブラウザのパスワード保存を誘発するため使わず、CSS の伏せ字クラスで隠す（settingsModal と同じ）
  return h('input', {
    class: 'secret-input masked',
    attrs: {
      id,
      type: 'text',
      autocomplete: 'off',
      spellcheck: 'false',
      autocapitalize: 'off',
      autocorrect: 'off',
      'data-1p-ignore': '',
      'data-lpignore': 'true',
      'data-form-type': 'other',
    },
  });
}

/** 入力欄のキーを表示する・隠すボタン（設定の画面でも使う） */
export function revealButton(input: HTMLInputElement): HTMLButtonElement {
  const btn = h('button', { class: 'btn btn-small', text: T.reveal, attrs: { type: 'button' } });
  btn.addEventListener('click', () => {
    const reveal = input.classList.contains('masked');
    input.classList.toggle('masked', !reveal);
    btn.textContent = reveal ? T.hide : T.reveal;
  });
  return btn;
}

export function initKeyPanel(opts: {
  getKeys: () => { elevenLabsApiKey: string; anthropicApiKey: string; geminiApiKey: string };
  onSave: (keys: KeyPanelResult) => boolean;
}): KeyPanel {
  const dialog = byId('key-dialog', HTMLDialogElement);
  dialog.setAttribute('aria-label', T.title);

  const elKey = secretInput('key-el');
  const anKey = secretInput('key-an');
  const elReveal = revealButton(elKey);
  const anReveal = revealButton(anKey);
  const gmKey = secretInput('key-gm');
  const gmReveal = revealButton(gmKey);
  const checkBtn = h('button', { class: 'btn btn-small', text: T.check, attrs: { type: 'button', id: 'key-check' } });
  const status = h('p', { class: 'key-status', attrs: { id: 'key-status', 'aria-live': 'polite' } });
  const closeBtn = h('button', { class: 'btn btn-small dialog-x', text: '×', title: T.close, attrs: { type: 'button' } });
  const laterBtn = h('button', { class: 'btn', text: T.later, attrs: { type: 'button', id: 'key-later' } });
  const saveBtn = h('button', { class: 'btn btn-primary', text: T.save, attrs: { type: 'button', id: 'key-save' } });

  // 紹介リンクがまだないあいだは、PR 表記も出さず、紹介でないトップページへのリンクにする
  const signup = ELEVENLABS_REFERRAL_URL
    ? h(
        'div',
        { class: 'referral' },
        h('p', { class: 'pr-note' }, h('span', { class: 'pr-badge', text: T.prLabel }), ' ', T.prText),
        externalLink(T.referralButton, ELEVENLABS_REFERRAL_URL, 'btn btn-primary referral-link')
      )
    : h('p', { class: 'hint' }, externalLink(T.homeLink, LINKS.elevenLabsHome), T.homeLinkNote);

  const body = h(
    'div',
    { class: 'dialog-body key-panel' },
    h('div', { class: 'dialog-head' }, h('h2', { class: 'dialog-title', text: T.title }), closeBtn),
    h('p', { class: 'note', text: T.intro }),
    h(
      'section',
      { class: 'key-section' },
      h('h3', { text: T.noAccount }),
      h('ol', { class: 'key-steps' }, ...T.noAccountSteps.map((s) => h('li', { text: s }))),
      h(
        'div',
        { class: 'free-box' },
        h('p', { class: 'free-title', text: T.freeTitle }),
        h('ul', {}, ...T.freeFacts.map((s) => h('li', {}, ...richText(s)))),
        h('p', { class: 'free-condition' }, h('strong', { text: T.freeConditionLabel }), ...richText(T.freeCondition)),
        h('p', { class: 'hint' }, ...richText(T.asOf))
      ),
      signup
    ),
    h(
      'section',
      { class: 'key-section' },
      h('h3', { text: T.hasAccount }),
      h('p', { class: 'hint' }, externalLink(T.apiKeysLink, LINKS.elevenLabsApiKeys), T.apiKeysNote)
    ),
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'field-label', text: T.keyLabel }),
      h('span', { class: 'key-row' }, elKey, elReveal, checkBtn)
    ),
    status,
    h(
      'details',
      { class: 'key-section key-translation' },
      h('summary', { text: T.translationTitle }),
      h('p', { class: 'hint', text: T.translationBody }),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: T.anthropicLabel }), h('span', { class: 'key-row' }, anKey, anReveal)),
      h('label', { class: 'field' }, h('span', { class: 'field-label', text: T.geminiLabel }), h('span', { class: 'key-row' }, gmKey, gmReveal)),
      h('p', { class: 'hint' }, S.settings.keys.gmApiKeysBefore, externalLink(S.settings.keys.gmApiKeysLink, LINKS.geminiApiKeys), S.settings.keys.gmApiKeysAfter),
      h('p', { class: 'hint' }, S.settings.keys.gmFreeBefore, externalLink(S.settings.keys.gmFreeLink, LINKS.geminiTerms), S.settings.keys.gmFreeAfter)
    ),
    h('div', { class: 'dialog-actions' }, laterBtn, saveBtn),
    h('p', { class: 'attribution', text: ATTRIBUTION })
  );
  dialog.replaceChildren(body);

  /** 確かめる処理の世代（閉じたり入力し直したりしたら、古い結果を表示しない） */
  let checkGen = 0;

  const setStatus = (kind: 'ok' | 'error' | 'info' | null, text: string): void => {
    status.textContent = text;
    status.className = `key-status${kind ? ` key-status-${kind}` : ''}`;
  };

  /** 形の案内（sk_ で始まらない値）。入力のたびに出し分ける */
  const showFormatHint = (): void => {
    const v = elKey.value.trim();
    if (v && !looksLikeElevenLabsKey(v)) setStatus('error', T.notSk);
    else setStatus(null, '');
  };

  elKey.addEventListener('input', () => {
    checkGen++;
    checkBtn.disabled = false;
    showFormatHint();
  });

  checkBtn.addEventListener('click', () => {
    const v = elKey.value.trim();
    if (!v) return setStatus('error', T.empty);
    if (!looksLikeElevenLabsKey(v)) return setStatus('error', T.notSk);
    const gen = ++checkGen;
    checkBtn.disabled = true;
    setStatus('info', T.checking);
    // 単回利用トークンを 1 つ発行できるかで確かめる（自分の Worker 経由。トークンは使わずに捨てる）
    fetchScribeToken(v).then(
      () => {
        if (gen === checkGen) setStatus('ok', T.checkOk);
      },
      (e: unknown) => {
        if (gen !== checkGen) return;
        const message = e instanceof Error ? e.message : String(e);
        // 再試行で直りうる失敗（通信・上流の障害・連打対策）は、キーのせいと言わない
        setStatus('error', e instanceof TokenError && !e.fatal ? T.checkUnavailable(message) : T.checkFailed(message));
      }
    ).finally(() => {
      if (gen === checkGen) checkBtn.disabled = false;
    });
  });

  closeBtn.addEventListener('click', () => dialog.close());
  laterBtn.addEventListener('click', () => dialog.close());

  saveBtn.addEventListener('click', () => {
    const v = elKey.value.trim();
    if (!v) {
      setStatus('error', T.empty);
      elKey.focus();
      return;
    }
    if (!opts.onSave({ elevenLabsApiKey: v, anthropicApiKey: anKey.value.trim(), geminiApiKey: gmKey.value.trim() })) {
      setStatus('error', T.saveFailed);
      return;
    }
    dialog.close();
  });

  // 閉じたら入力欄のキーを消し、DOM に平文を残さない
  dialog.addEventListener('close', () => {
    checkGen++;
    elKey.value = '';
    anKey.value = '';
    gmKey.value = '';
    for (const input of [elKey, anKey, gmKey]) input.classList.add('masked');
    elReveal.textContent = T.reveal;
    anReveal.textContent = T.reveal;
    gmReveal.textContent = T.reveal;
    checkBtn.disabled = false;
    setStatus(null, '');
  });

  return {
    open() {
      const keys = opts.getKeys();
      elKey.value = keys.elevenLabsApiKey;
      anKey.value = keys.anthropicApiKey;
      gmKey.value = keys.geminiApiKey;
      showFormatHint();
      dialog.showModal();
      elKey.focus();
    },
  };
}
