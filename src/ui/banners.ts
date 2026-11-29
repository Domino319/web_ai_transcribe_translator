/** UI 上部の警告バナー（翻訳エラー等。文字起こしは止めずに通知のみ行う: CLAUDE.md §3-3） */
import { h } from './dom';

export type BannerKind = 'warn' | 'error';

export class Banners {
  private readonly items = new Map<string, HTMLElement>();

  constructor(private readonly container: HTMLElement) {}

  show(key: string, kind: BannerKind, text: string): void {
    const existing = this.items.get(key);
    const textEl = h('span', { class: 'banner-text', text });
    if (existing) {
      existing.className = `banner banner-${kind}`;
      existing.querySelector('.banner-text')?.replaceWith(textEl);
      return;
    }
    const close = h('button', { class: 'btn', text: '×', title: '閉じる', attrs: { type: 'button' } });
    const el = h('div', { class: `banner banner-${kind}`, attrs: { role: 'alert' } }, textEl, close);
    close.addEventListener('click', () => this.dismiss(key));
    this.items.set(key, el);
    this.container.append(el);
  }

  dismiss(key: string): void {
    this.items.get(key)?.remove();
    this.items.delete(key);
  }
}
