/**
 * ようこそ画面（UX 案の画面 1）。キー未設定のときだけ、記録の表示の代わりに出す（CLAUDE.md §4-C-1）。
 * 導入用の別ページは作らず、同じページの中で出し分ける。
 */
import { byId, h, richText } from './dom';
import { legalLinks } from './legalLinks';
import { ATTRIBUTION, S } from './strings';

const T = S.welcome;

export interface Welcome {
  setVisible(visible: boolean): void;
  /** デモのボタン（主タブでないときは押せなくする） */
  readonly demoButton: HTMLButtonElement;
  /** キーを設定するボタン（主タブでないときは押せなくする） */
  readonly setKeyButton: HTMLButtonElement;
}

export function initWelcome(opts: { onSetKey: () => void; onDemo: () => void }): Welcome {
  const root = byId('welcome', HTMLElement);
  const setKey = h('button', { class: 'btn btn-primary', text: T.setKey, attrs: { type: 'button', id: 'welcome-set-key' } });
  const demo = h('button', { class: 'btn', text: T.demo, attrs: { type: 'button', id: 'welcome-demo' } });
  setKey.addEventListener('click', opts.onSetKey);
  demo.addEventListener('click', opts.onDemo);

  root.replaceChildren(
    h(
      'div',
      { class: 'welcome-inner' },
      h('h1', { class: 'welcome-title', text: T.title }),
      h('p', { class: 'welcome-lead', text: T.lead }),
      h(
        'ol',
        { class: 'welcome-steps' },
        ...T.steps.map((step, i) =>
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
      legalLinks(),
      h('p', { class: 'attribution', text: ATTRIBUTION })
    )
  );

  return {
    demoButton: demo,
    setKeyButton: setKey,
    setVisible(visible) {
      root.hidden = !visible;
    },
  };
}
