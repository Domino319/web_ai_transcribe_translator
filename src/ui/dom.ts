/** 最小限の DOM ヘルパー。ユーザー由来テキストは必ず textContent 経由で挿入する（innerHTML 禁止）。 */

type Child = Node | string | null | undefined | false;

export interface ElProps {
  class?: string;
  text?: string;
  title?: string;
  attrs?: Record<string, string>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.title) el.title = props.title;
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) el.setAttribute(k, v);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

/** id で要素を取得し、期待する型であることを実行時に検証する */
export function byId<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) throw new Error(`Element #${id} not found or wrong type`);
  return el;
}

/** 外部リンク（新しいタブ。移動先に参照元とこのページへの参照を渡さない） */
export function externalLink(text: string, href: string, cls?: string): HTMLAnchorElement {
  return h('a', { class: cls, text, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
}

/** 文字列とリンクの並びを、テキストノードとリンクにして返す（innerHTML を使わない） */
export function richText(parts: readonly (string | { text: string; href: string })[]): Node[] {
  return parts.map((p) => (typeof p === 'string' ? document.createTextNode(p) : externalLink(p.text, p.href)));
}
