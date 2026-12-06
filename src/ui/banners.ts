/**
 * 困ったときの帯（UX 案の画面 8。CLAUDE.md §4-C-4）。
 * - 何が起きたか（見出し）・記録が続いているか・次に何をするか（本文と操作のボタン）を 1 行で示す
 * - 色: 黄（warn）= 翻訳だけの問題、赤（error）= 文字起こし・音声の問題、灰（info）= お知らせ
 * - 同時に見せるのは 1 段だけ（いちばん重いもの。同じ重さなら新しいもの）。ほかは「ほか N 件」で数を示し、押すと広げる
 * 文字起こしは止めずに知らせるだけ（CLAUDE.md §3-3）。
 */
import { h } from './dom';
import { S } from './strings';

export type BannerKind = 'warn' | 'error' | 'info';

export interface BannerOptions {
  /** 何が起きたか（太字で先頭に出す） */
  title?: string;
  /** 次に何をするかのボタン（押したら帯を閉じる） */
  action?: { label: string; onClick: () => void };
}

interface Item {
  key: string;
  kind: BannerKind;
  seq: number;
  el: HTMLElement;
}

const WEIGHT: Record<BannerKind, number> = { error: 3, warn: 2, info: 1 };

export class Banners {
  private readonly items = new Map<string, Item>();
  private seq = 0;
  private expanded = false;
  private readonly moreBtn: HTMLButtonElement;

  constructor(private readonly container: HTMLElement) {
    this.moreBtn = h('button', { class: 'btn btn-small banner-more', attrs: { type: 'button', id: 'banner-more' } });
    this.moreBtn.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.layout();
    });
  }

  show(key: string, kind: BannerKind, text: string, opts: BannerOptions = {}): void {
    const close = h('button', { class: 'btn banner-close', text: '×', title: S.banners.close, attrs: { type: 'button', 'aria-label': S.banners.close } });
    close.addEventListener('click', () => this.dismiss(key));
    let action: HTMLButtonElement | null = null;
    if (opts.action) {
      const { onClick } = opts.action;
      action = h('button', { class: 'btn btn-small banner-action', text: opts.action.label, attrs: { type: 'button' } });
      action.addEventListener('click', () => {
        this.dismiss(key);
        onClick();
      });
    }
    const el = h(
      'div',
      { class: `banner banner-${kind}`, attrs: { role: kind === 'info' ? 'status' : 'alert', 'data-key': key } },
      h(
        'span',
        { class: 'banner-body' },
        opts.title ? h('strong', { class: 'banner-title', text: opts.title }) : null,
        h('span', { class: 'banner-text', text })
      ),
      action,
      close
    );
    const existing = this.items.get(key);
    existing?.el.remove();
    this.items.set(key, { key, kind, seq: ++this.seq, el });
    this.layout();
  }

  dismiss(key: string): void {
    const item = this.items.get(key);
    if (!item) return;
    item.el.remove();
    this.items.delete(key);
    this.layout();
  }

  has(key: string): boolean {
    return this.items.has(key);
  }

  /** 重い順・新しい順に並べ、先頭の 1 段だけを見せる（広げているときはすべて） */
  private layout(): void {
    const sorted = [...this.items.values()].sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind] || b.seq - a.seq);
    if (sorted.length <= 1) this.expanded = false;
    sorted.forEach((item, i) => {
      item.el.classList.toggle('banner-collapsed', i > 0 && !this.expanded);
      this.container.append(item.el);
    });
    const top = sorted[0];
    if (top && sorted.length > 1) {
      this.moreBtn.textContent = this.expanded ? S.banners.collapse : S.banners.more(sorted.length - 1);
      this.moreBtn.setAttribute('aria-expanded', String(this.expanded));
      top.el.querySelector('.banner-body')?.after(this.moreBtn);
    } else {
      this.moreBtn.remove();
    }
  }
}
