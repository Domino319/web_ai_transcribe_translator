/**
 * ようこそ画面（UX 案の画面 1）。キー未設定のときだけ、記録の表示の代わりに出す（CLAUDE.md §4-C-1）。
 * 導入用の別ページは作らず、同じページの中で出し分ける。
 * 下に表示の言語の切り替えを置く（設定画面を開く前の人のため。Phase 2 / Step 6。計画 §2 の 2）。
 */
import type { UiLanguagePreference } from '../types/contracts';
import { byId, h, richText } from './dom';
import { languageSelect, selectedLanguage } from './languageSelect';
import { legalLinks } from './legalLinks';
import { ATTRIBUTION, S } from './strings';

const T = S.welcome;
const T_LANG = S.uiLanguage;

export interface Welcome {
  setVisible(visible: boolean): void;
  /** デモのボタン（主タブでないときは押せなくする） */
  readonly demoButton: HTMLButtonElement;
  /** キーを設定するボタン（主タブでないときは押せなくする） */
  readonly setKeyButton: HTMLButtonElement;
  /** 表示の言語の切り替え（主タブでないときは変えられなくする） */
  readonly languageSelect: HTMLSelectElement;
}

export function initWelcome(opts: {
  /** この端末で記録できるか。できなければ、音声ファイルの文字起こしの手順を出す（Phase 2 / Step 8-B） */
  canRecord: boolean;
  onSetKey: () => void;
  onDemo: () => void;
  /** 今の表示の言語の設定 */
  getLanguage: () => UiLanguagePreference;
  /** 表示の言語を変えた（保存して読み込み直す）。保存できなければ false（選択を元に戻す） */
  onLanguageChange: (pref: UiLanguagePreference) => boolean;
}): Welcome {
  const root = byId('welcome', HTMLElement);
  const setKey = h('button', { class: 'btn btn-primary', text: T.setKey, attrs: { type: 'button', id: 'welcome-set-key' } });
  const demo = h('button', { class: 'btn', text: T.demo, attrs: { type: 'button', id: 'welcome-demo' } });
  setKey.addEventListener('click', opts.onSetKey);
  demo.addEventListener('click', opts.onDemo);
  const language = languageSelect('welcome-ui-language');
  language.value = opts.getLanguage();
  language.addEventListener('change', () => {
    if (!opts.onLanguageChange(selectedLanguage(language))) language.value = opts.getLanguage();
  });

  const steps = opts.canRecord ? T.steps : [T.steps[0], T.fileStep, T.steps[2]];
  root.replaceChildren(
    h(
      'div',
      { class: 'welcome-inner' },
      h('h1', { class: 'welcome-title', text: T.title }),
      h('p', { class: 'welcome-lead', text: T.lead }),
      h(
        'ol',
        { class: 'welcome-steps' },
        ...steps.map((step, i) =>
          h(
            'li',
            { class: 'welcome-step' },
            h('span', { class: 'step-num', text: String(i + 1) }),
            h('div', {}, h('h2', { text: step.title }), h('p', {}, ...richText(step.body)), i === 0 ? setKey : null)
          )
        )
      ),
      h('div', { class: 'welcome-demo' }, h('p', { text: T.demoLead }), demo),
      h(
        'dl',
        { class: 'welcome-facts' },
        ...T.facts.flatMap((f) => [h('dt', { text: f.title }), h('dd', {}, ...richText(f.body))])
      ),
      h(
        'div',
        { class: 'welcome-language' },
        h('label', { class: 'field field-inline' }, h('span', { text: T_LANG.welcomeLabel }), language)
      ),
      legalLinks(),
      h('p', { class: 'attribution', text: ATTRIBUTION })
    )
  );

  return {
    demoButton: demo,
    setKeyButton: setKey,
    languageSelect: language,
    setVisible(visible) {
      root.hidden = !visible;
    },
  };
}
