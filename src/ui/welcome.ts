/**
 * ようこそ画面（UX 案の画面 1）。キー未設定のときだけ、記録の表示の代わりに出す（CLAUDE.md §4-C-1）。
 * 導入用の別ページは作らず、同じページの中で出し分ける。
 * 最初はサービスの入口（会議で使う・お店で使う）だけを出し、「会議で使う」を押した人に会議版の説明を出す（2026-12-30）。
 * お店のほうは店頭版（talk.vertalingo.com）へ移る。どちらを開いていたかは保存しない。
 * 下に表示の言語の切り替えを置く（設定画面を開く前の人のため。Phase 2 / Step 6。計画 §2 の 2）。
 */
import type { UiLanguagePreference } from '../types/contracts';
import { byId, h, richText } from './dom';
import { languageSelect, selectedLanguage } from './languageSelect';
import { legalLinks } from './legalLinks';
import { ATTRIBUTION, LINKS, S } from './strings';

const T = S.welcome;
const T_LANG = S.uiLanguage;
const T_ENTRY = S.entry;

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

  const title = h('h1', { class: 'welcome-title', text: opts.canRecord ? T.title : T.noRecord.title, attrs: { tabindex: '-1' } });
  const meeting = h(
    'button',
    { class: 'entry-card', attrs: { type: 'button', id: 'entry-meeting' } },
    h('span', { class: 'entry-icon', attrs: { 'aria-hidden': 'true' } }),
    h('span', { class: 'entry-title', text: T_ENTRY.meetingTitle }),
    h('span', { class: 'entry-body', text: opts.canRecord ? T_ENTRY.meetingBody : T_ENTRY.meetingBodyNoRecord })
  );
  // 自分のサービスへの入口なので、同じタブで移る（この画面では記録していない）
  const shop = h(
    'a',
    { class: 'entry-card', attrs: { href: LINKS.shopApp, id: 'entry-shop', rel: 'noreferrer' } },
    h('span', { class: 'entry-icon', attrs: { 'aria-hidden': 'true' } }),
    h('span', { class: 'entry-title', text: T_ENTRY.shopTitle }),
    h('span', { class: 'entry-body', text: T_ENTRY.shopBody })
  );

  const steps = opts.canRecord ? T.steps : [T.steps[0], T.fileStep, T.steps[2]];
  const back = h('button', { class: 'btn entry-back', text: T_ENTRY.back, attrs: { type: 'button', id: 'entry-back' } });
  const top = h(
    'section',
    { class: 'entry', attrs: { id: 'welcome-top' } },
    h('h1', { class: 'entry-label', text: T_ENTRY.label }),
    h('p', { class: 'entry-lead', text: T_ENTRY.lead }),
    h('div', { class: 'entry-cards' }, meeting, shop),
    h('p', { class: 'entry-note', text: T_ENTRY.note })
  );
  const about = h(
    'section',
    { class: 'welcome-meeting', attrs: { id: 'welcome-meeting' } },
    back,
    title,
    h('p', { class: 'welcome-lead', text: opts.canRecord ? T.lead : T.noRecord.lead }),
    opts.canRecord
      ? null
      : h(
          'div',
          { class: 'welcome-limits', attrs: { id: 'welcome-limits' } },
          h('h2', { text: T.noRecord.canTitle }),
          h('ul', {}, ...T.noRecord.can.map((t) => h('li', { text: t }))),
          h('h2', { text: T.noRecord.cannotTitle }),
          h('p', { text: T.noRecord.cannot })
        ),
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
    )
  );
  /** 入口と会議版の説明を入れ替える */
  const showMeeting = (show: boolean): void => {
    top.hidden = show;
    about.hidden = !show;
    root.scrollTop = 0;
  };
  showMeeting(false);
  meeting.addEventListener('click', () => {
    showMeeting(true);
    title.focus({ preventScroll: true });
  });
  back.addEventListener('click', () => {
    showMeeting(false);
    meeting.focus({ preventScroll: true });
  });

  root.replaceChildren(
    h(
      'div',
      { class: 'welcome-inner' },
      top,
      about,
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
