/**
 * 字幕タイムライン（議事録型の高密度リスト。吹き出し UI は使わない: CLAUDE.md §4-1）
 *
 * - 1 発言ブロック = 1 行。`dual` モード（>= 768px）では原文/翻訳セルを同一グリッド行に置き、高さを揃える。
 * - 自動追従: ユーザーが上方向へ少しでもスクロールした瞬間に停止し、新着件数バッジを表示する（§4-6）。
 * - 追従停止中の DOM 更新（仮訳→確定訳の差し替え等）は、画面内の発話を基準にスクロール位置を補正する。
 * - partial が直前ブロックと同一話者なら、新しい行を作らずそのブロックの原文末尾に続けて表示する
 *   （確定時に同じ位置へ確定文が入るため、行の追加・削除によるガタつきが起きない）。
 */
import type {
  DisplayMode,
  FontSize,
  PartialUtterance,
  RecordingPause,
  SpeakerTurnBlock,
  TranslationStatus,
  UtteranceSegment,
} from '../types/contracts';
import { interleavePauses, normalizeSpeakerName, SPEAKER_NAME_MAX } from '../storage/sessionBlocks';
import { formatClock, languageBadge, speakerColorIndex, speakerDisplayName, speakerLabel } from '../utils/format';
import { h } from './dom';
import { S } from './strings';
import { BROWSER_TRANSLATOR_MODEL } from '../translation/browserSupport';

const T = S.timeline;

const AT_BOTTOM_PX = 2;

/** 一時停止した区間の区切りの行（原文・翻訳の 2 列にまたがる 1 行。Phase 2 / Step 6.5） */
function createPauseEl(pause: RecordingPause): HTMLElement {
  return h('div', {
    class: 'pause-mark',
    attrs: { role: 'separator' },
    text: T.pauseMark(formatClock(pause.startedAtMs), formatClock(pause.endedAtMs)),
  });
}

/** 話者名の変更（Phase 2 / Step 7-A）。Timeline は入力欄を出すだけで、保存は呼び出し側が行う */
export interface SpeakerRenameHooks {
  /** 今、名前を変えられるか（閲覧専用のタブでは変えない） */
  canEdit: () => boolean;
  /** 入力が確定した（name は整える前の値。同じ名前のときは呼ばない） */
  onRename: (speakerId: string, name: string) => void;
}

/** display: none で隠れていないか */
const isRendered = (el: HTMLElement): boolean => el.getClientRects().length > 0;

export class Timeline {
  private readonly blockEls = new Map<string, HTMLElement>();
  private readonly expanded = new Set<string>();
  private readonly lastStatus = new Map<string, TranslationStatus>();
  /** 別話者の partial 用「発話中」行 */
  private liveEl: HTMLElement | null = null;
  /** 直前ブロックと同一話者の partial を原文セル末尾に表示する span */
  private inlinePartialEl: HTMLElement | null = null;
  /** 現在表示中の partial（ブロック再描画時にインライン表示を復元するため保持） */
  private partial: PartialUtterance | null = null;
  /** タイムライン末尾のブロック */
  private lastBlock: { blockId: string; speakerId: string } | null = null;
  private lastTouchY: number | null = null;
  private emptyEl: HTMLElement | null = null;
  private displayMode: DisplayMode = 'original_only';
  private following = true;
  /** 追従停止の原因が原文の展開か（ユーザー自身が止めた場合は false） */
  private pausedByExpand = false;
  private newCount = 0;
  private lastScrollTop = 0;
  /** 話者の名前（speakerId → 名前。Phase 2 / Step 7-A） */
  private speakerNames: Readonly<Record<string, string>> = {};
  /** 発言の時刻の書き方（音声ファイルから作った会議は経過時間。Phase 2 / Step 8-A） */
  private clock: (ms: number) => string = formatClock;
  /** 話者名の入力欄（開いているときだけ）。ブロックの描き直しで消えないよう、一覧の外（スクロールする枠の中）に置く */
  private nameEditor: { input: HTMLInputElement; speakerId: string } | null = null;
  /** 話者名を押して変えられるか（閲覧専用のタブでは false。Gemini の監査 W-3） */
  private speakerEditable = true;

  constructor(
    private readonly scroller: HTMLElement,
    private readonly list: HTMLElement,
    private readonly badge: HTMLButtonElement,
    private readonly onFollowChange: (following: boolean) => void,
    private readonly speakerRename?: SpeakerRenameHooks
  ) {
    scroller.addEventListener('wheel', (e) => this.onWheel(e), { passive: true });
    scroller.addEventListener('scroll', () => this.onScroll(), { passive: true });
    scroller.addEventListener('keydown', (e) => this.onKeyDown(e));
    scroller.addEventListener('touchstart', (e) => this.onTouchStart(e), { passive: true });
    scroller.addEventListener('touchmove', (e) => this.onTouchMove(e), { passive: true });
    scroller.addEventListener('touchend', () => (this.lastTouchY = null), { passive: true });
    scroller.addEventListener('touchcancel', () => (this.lastTouchY = null), { passive: true });
    list.addEventListener('click', (e) => this.onListClick(e));
    badge.addEventListener('click', () => this.resumeFollow());
    this.updateBadge();
  }

  get isFollowing(): boolean {
    return this.following;
  }

  // ---------------------------------------------------------------- 表示設定

  setDisplayMode(mode: DisplayMode): void {
    if (mode === this.displayMode) return;
    this.mutate(() => {
      this.displayMode = mode;
      const root = this.scroller;
      root.classList.remove('mode-dual', 'mode-translation_only', 'mode-original_only');
      root.classList.add(`mode-${mode}`);
      this.placePartial();
    });
  }

  setFontSize(size: FontSize): void {
    this.mutate(() => {
      this.scroller.classList.remove('fs-sm', 'fs-md', 'fs-lg');
      this.scroller.classList.add(`fs-${size}`);
    });
  }

  // ---------------------------------------------------------------- 内容更新

  reset(
    blocks: SpeakerTurnBlock[],
    emptyMessage: string,
    pauses: readonly RecordingPause[] = [],
    speakerNames: Readonly<Record<string, string>> = {},
    clock: (ms: number) => string = formatClock
  ): void {
    // 表示を作り直すときは話者名の入力をやめる（別の会議の話者の名前にしないため）
    this.closeNameEditor(false);
    this.speakerNames = { ...speakerNames };
    this.clock = clock;
    this.list.replaceChildren();
    this.blockEls.clear();
    this.expanded.clear();
    this.lastStatus.clear();
    this.liveEl = null;
    this.inlinePartialEl = null;
    this.partial = null;
    this.emptyEl = null;
    const last = blocks.length > 0 ? blocks[blocks.length - 1] : undefined;
    this.lastBlock = last ? { blockId: last.blockId, speakerId: last.speakerId } : null;
    // 一時停止した区間は、再開のあとの最初のブロックの前に区切りの行として出す（Phase 2 / Step 6.5）
    for (const item of interleavePauses(blocks, pauses)) {
      if (item.type === 'pause') {
        this.list.append(createPauseEl(item.pause));
        continue;
      }
      const b = item.block;
      for (const s of b.segments) this.lastStatus.set(s.segmentId, s.translationStatus);
      const el = this.createBlockEl(b);
      this.list.append(el);
    }
    // 末尾が区切りの行なら、次の発言を直前のブロックの中に続けて出さない
    if (pauses.length > 0 && this.list.lastElementChild?.classList.contains('pause-mark')) this.lastBlock = null;
    if (blocks.length === 0 && pauses.length === 0) {
      this.emptyEl = h('div', { class: 'timeline-empty', text: emptyMessage });
      this.list.append(this.emptyEl);
    }
    this.newCount = 0;
    this.following = true;
    this.pausedByExpand = false;
    this.onFollowChange(true);
    this.updateBadge();
    this.scrollToBottom();
  }

  upsertBlock(block: SpeakerTurnBlock, newSegment: boolean): void {
    this.detectUserScrollUp();
    if (newSegment && !this.following) this.newCount++;
    this.mutate(() => {
      this.emptyEl?.remove();
      this.emptyEl = null;
      const existing = this.blockEls.get(block.blockId);
      if (existing) {
        this.renderBlockInto(existing, block);
      } else {
        const el = this.createBlockEl(block);
        if (this.liveEl) this.list.insertBefore(el, this.liveEl);
        else this.list.append(el);
        this.lastBlock = { blockId: block.blockId, speakerId: block.speakerId };
      }
    });
    this.updateBadge();
  }

  /**
   * 一時停止した区間の区切りの行を末尾に足す（記録中に再開したとき。Phase 2 / Step 6.5）。
   * 以降の発言は、区切りの前のブロックに続けて出さない（保存の側も別のブロックにする: sessionBlocks.ts）
   */
  addPause(pause: RecordingPause): void {
    this.detectUserScrollUp();
    this.mutate(() => {
      this.emptyEl?.remove();
      this.emptyEl = null;
      this.removeInlinePartial();
      this.lastBlock = null;
      const el = createPauseEl(pause);
      if (this.liveEl) this.list.insertBefore(el, this.liveEl);
      else this.list.append(el);
    });
    this.updateBadge();
  }

  /** 話者の名前を変えたあと、表示中の話者名を書き換える（Phase 2 / Step 7-A。names は全部の名前） */
  setSpeakerNames(names: Readonly<Record<string, string>>): void {
    this.mutate(() => {
      this.speakerNames = { ...names };
      for (const label of Array.from(this.list.querySelectorAll<HTMLElement>('.spk[data-speaker-id]'))) {
        const id = label.dataset.speakerId ?? '';
        label.textContent = speakerDisplayName(id, this.speakerNames);
      }
    });
  }

  /** 話者名を押して変えられる見た目にするか（閲覧専用のタブでは変えない。Phase 2 / Step 7-A） */
  setSpeakerEditable(editable: boolean): void {
    this.speakerEditable = editable;
    this.scroller.classList.toggle('spk-editable', editable && this.speakerRename !== undefined);
    // 変えられないときは押せない（無効の）ボタンにし、「押すと変えられます」の説明も出さない（Gemini の監査 W-3）
    for (const label of Array.from(this.list.querySelectorAll<HTMLButtonElement>('button.spk-edit'))) this.applyEditable(label);
    if (!editable) this.closeNameEditor(false);
  }

  private applyEditable(label: HTMLButtonElement): void {
    label.disabled = !this.speakerEditable;
    label.title = this.speakerEditable ? T.renameSpeakerTitle : '';
  }

  /**
   * partial を表示する（保存・翻訳はしない）。
   * 直前ブロックと同一話者なら、そのブロックの原文セル末尾に `.partial-text` として続けて表示し、
   * 別話者ならタイムライン末尾の「発話中」行に表示する。
   */
  setPartial(partial: PartialUtterance | null): void {
    this.mutate(() => {
      this.partial = partial;
      this.placePartial();
    });
  }

  /** 現在の partial を表示モード・末尾ブロックに応じた位置へ配置する（mutate 内で呼ぶこと） */
  private placePartial(): void {
    const partial = this.partial;
    if (!partial) {
      this.removeLiveRow();
      this.removeInlinePartial();
      return;
    }
    this.emptyEl?.remove();
    this.emptyEl = null;
    // 翻訳のみモードでは原文セルが折りたたまれているため、インライン表示せず「発話中」行を使う
    const inline =
      this.displayMode !== 'translation_only' &&
      this.lastBlock !== null &&
      this.lastBlock.speakerId === partial.speakerId;
    if (inline) {
      this.removeLiveRow();
      this.renderInlinePartial();
    } else {
      this.removeInlinePartial();
      this.renderLiveRow(partial);
    }
  }

  private removeLiveRow(): void {
    this.liveEl?.remove();
    this.liveEl = null;
  }

  private removeInlinePartial(): void {
    this.inlinePartialEl?.remove();
    this.inlinePartialEl = null;
  }

  /** 末尾ブロックの原文セル末尾へ partial を表示（ブロック再描画後の復元にも使う） */
  private renderInlinePartial(): void {
    const partial = this.partial;
    const last = this.lastBlock;
    if (!partial || !last || last.speakerId !== partial.speakerId || this.displayMode === 'translation_only') return;
    const blockEl = this.blockEls.get(last.blockId);
    const origText = blockEl?.querySelector<HTMLElement>('.cell-orig .turn-text');
    if (!origText) return;
    const span = this.inlinePartialEl ?? h('span', { class: 'seg partial-text', attrs: { title: T.speaking } });
    span.textContent = partial.text;
    if (span.parentElement !== origText || origText.lastElementChild !== span) origText.append(span);
    this.inlinePartialEl = span;
  }

  private renderLiveRow(partial: PartialUtterance): void {
    const el = this.liveEl ?? h('article', { class: 'turn live' });
    el.className = `turn live spk-${speakerColorIndex(partial.speakerId)}`;
    const meta = h(
      'div',
      { class: 'turn-meta' },
      h('span', { class: 'live-dot', text: '●' }),
      h('span', { class: 'spk', text: speakerDisplayName(partial.speakerId, this.speakerNames), attrs: { 'data-speaker-id': partial.speakerId } }),
      partial.detectedLanguage ? h('span', { class: 'lang', text: languageBadge(partial.detectedLanguage) }) : null,
      h('span', { class: 'live-label', text: T.speaking })
    );
    el.replaceChildren(
      h('div', { class: 'cell cell-orig' }, meta, h('div', { class: 'turn-text partial-text', text: partial.text })),
      h('div', { class: 'cell cell-trans live-trans' }, h('span', { class: 'muted', text: T.afterCommit }))
    );
    if (!this.liveEl) {
      this.liveEl = el;
      this.list.append(el);
    }
  }

  // ---------------------------------------------------------------- ブロック描画

  private createBlockEl(block: SpeakerTurnBlock): HTMLElement {
    const el = h('article', { class: 'turn', attrs: { 'data-block-id': block.blockId } });
    this.blockEls.set(block.blockId, el);
    this.renderBlockInto(el, block);
    return el;
  }

  private renderBlockInto(el: HTMLElement, block: SpeakerTurnBlock): void {
    el.className = `turn spk-${speakerColorIndex(block.speakerId)}`;
    el.classList.toggle('expanded', this.expanded.has(block.blockId));

    const langs = [...new Set(block.segments.map((s) => languageBadge(s.detectedLanguage)))].join('/');
    const metaFor = (withLang: boolean, extra?: HTMLElement): HTMLElement =>
      h(
        'div',
        { class: 'turn-meta' },
        h('time', { text: this.clock(block.startedAtMs) }),
        this.speakerLabelEl(block.speakerId),
        withLang ? h('span', { class: 'lang', text: langs }) : null,
        extra
      );

    const origText = h('div', { class: 'turn-text' });
    const transText = h('div', { class: 'turn-text' });
    let prevStatus: TranslationStatus | null = null;
    for (const seg of block.segments) {
      origText.append(h('span', { class: 'seg', text: seg.originalText, attrs: { 'data-seg-id': seg.segmentId } }), ' ');
      // 「訳なし」マーカーが同一ブロック内で連続する場合は 1 つにまとめる
      const repeatMarker = prevStatus === seg.translationStatus;
      transText.append(this.renderTranslation(seg, repeatMarker), ' ');
      this.lastStatus.set(seg.segmentId, seg.translationStatus);
      prevStatus = seg.translationStatus;
    }

    el.replaceChildren(
      h('div', { class: 'cell cell-orig' }, metaFor(true), origText),
      h(
        'div',
        { class: 'cell cell-trans' },
        metaFor(false, h('span', { class: 'expand-hint', text: this.expanded.has(block.blockId) ? T.originalExpanded : T.originalCollapsed })),
        transText
      )
    );

    // 再描画で消えたインライン partial を復元する（翻訳パッチ等で末尾ブロックが再描画された場合）
    if (this.inlinePartialEl && this.lastBlock?.blockId === block.blockId) {
      this.inlinePartialEl = null;
      this.renderInlinePartial();
    }
  }

  /** ブロックの話者名。名前を変えられるときは押せるボタンにする（Phase 2 / Step 7-A） */
  private speakerLabelEl(speakerId: string): HTMLElement {
    const text = speakerDisplayName(speakerId, this.speakerNames);
    if (!this.speakerRename) return h('span', { class: 'spk', text, attrs: { 'data-speaker-id': speakerId } });
    const label = h('button', { class: 'spk spk-edit', text, attrs: { type: 'button', 'data-speaker-id': speakerId } });
    this.applyEditable(label);
    return label;
  }

  /** 話者名の入力欄を開く（押した話者名の上に重ねる） */
  private openNameEditor(label: HTMLElement): void {
    const hooks = this.speakerRename;
    const speakerId = label.dataset.speakerId;
    if (!hooks || !speakerId || !hooks.canEdit()) return;
    this.closeNameEditor(true);
    const input = h('input', {
      class: 'spk-input',
      attrs: {
        type: 'text',
        maxlength: String(SPEAKER_NAME_MAX),
        placeholder: speakerLabel(speakerId),
        'aria-label': T.renameSpeakerLabel(speakerLabel(speakerId)),
        title: T.renameSpeakerHint,
      },
    }) as HTMLInputElement;
    input.value = this.speakerNames[speakerId] ?? '';
    const box = this.scroller.getBoundingClientRect();
    const r = label.getBoundingClientRect();
    input.style.top = `${r.top - box.top + this.scroller.scrollTop - 2}px`;
    input.style.left = `${Math.max(0, r.left - box.left + this.scroller.scrollLeft - 4)}px`;
    input.addEventListener('keydown', (e) => {
      // 入力欄の中のカーソル移動（Home・ArrowUp など）で、タイムラインの追従を止めない（Gemini の監査 W-1）
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        this.closeNameEditor(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.closeNameEditor(false);
      }
    });
    input.addEventListener('blur', () => this.closeNameEditor(true));
    // 入力欄の中のクリックで、翻訳のみモードの原文の展開が起きないように
    input.addEventListener('click', (e) => e.stopPropagation());
    this.nameEditor = { input, speakerId };
    this.scroller.append(input);
    // 右の列や狭い画面で、入力欄が枠の右端からはみ出さないように詰める（Gemini の監査 W-2）
    const maxLeft = this.scroller.scrollLeft + this.scroller.clientWidth - input.offsetWidth - 4;
    if (input.offsetLeft > maxLeft) input.style.left = `${Math.max(0, maxLeft)}px`;
    input.focus();
    input.select();
  }

  /** 話者名の入力欄を閉じる。commit なら、名前が変わったときだけ呼び出し側に知らせる */
  private closeNameEditor(commit: boolean): void {
    const editor = this.nameEditor;
    if (!editor) return;
    this.nameEditor = null;
    const value = editor.input.value;
    editor.input.remove();
    if (!commit || !this.speakerRename) return;
    if (normalizeSpeakerName(value) === (this.speakerNames[editor.speakerId] ?? '')) return;
    this.speakerRename.onRename(editor.speakerId, value);
  }

  private renderTranslation(seg: UtteranceSegment, repeatMarker: boolean): HTMLElement {
    const prev = this.lastStatus.get(seg.segmentId);
    const status = seg.translationStatus;
    const span = h('span', { class: `seg tr st-${status}`, attrs: { 'data-seg-id': seg.segmentId } });

    switch (status) {
      case 'off':
      case 'skipped': {
        // dual では「訳なし」の印だけ、翻訳のみモードでは原文をそのまま見せる（CSS で出し分け）
        if (!repeatMarker) {
          span.append(h('span', { class: 'fb-dual muted', text: status === 'skipped' ? T.sameLanguage : '—' }));
        }
        span.append(h('span', { class: 'fb-tonly', text: seg.originalText }));
        break;
      }
      case 'draft_pending':
        span.append(h('span', { class: 'muted pending', text: T.translating }));
        break;
      case 'draft_ready':
        span.textContent = seg.draftTranslation ?? '';
        break;
      case 'refining':
        span.append(
          h('span', { class: 'draft-text', text: seg.draftTranslation ?? '' }),
          h('span', { class: 'refining-ind', text: T.refining, title: T.refiningTitle })
        );
        break;
      case 'refined':
        span.textContent = seg.refinedTranslation ?? seg.draftTranslation ?? '';
        if (prev && prev !== 'refined') span.classList.add('just-refined');
        break;
      case 'error':
        if (seg.draftTranslation) span.append(h('span', { text: seg.draftTranslation }), ' ');
        span.append(h('span', { class: 'err-ind', text: T.failed, title: seg.translationError ?? '' }));
        span.append(h('span', { class: 'fb-tonly muted', text: ` ${seg.originalText}` }));
        break;
    }
    const models = seg.modelsUsed;
    if (models?.draft || models?.refine) {
      // ブラウザ内蔵翻訳はモデル名の代わりに「ブラウザ内蔵（費用なし）」（Phase 2 / Step 7-C）
      span.title = [models.draft && T.modelDraft(models.draft === BROWSER_TRANSLATOR_MODEL ? T.browserModel : models.draft), models.refine && T.modelRefine(models.refine)]
        .filter(Boolean)
        .join(' / ');
    }
    return span;
  }

  /** 翻訳のみモード: ブロッククリックで原文をアコーディオン展開 */
  private onListClick(e: MouseEvent): void {
    // 話者名を押したら名前の入力欄を開く（翻訳のみモードでも原文は展開しない。Phase 2 / Step 7-A）
    const label = e.target instanceof Element ? e.target.closest<HTMLElement>('.spk-edit') : null;
    if (label) {
      if (this.scroller.classList.contains('spk-editable')) this.openNameEditor(label);
      return;
    }
    if (this.displayMode !== 'translation_only') return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return; // テキスト選択中は展開しない
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('.turn[data-block-id]') : null;
    if (!target) return;
    const id = target.dataset.blockId;
    if (!id) return;
    this.detectUserScrollUp();
    if (this.expanded.has(id)) this.expanded.delete(id);
    else this.expanded.add(id);
    target.classList.toggle('expanded', this.expanded.has(id));
    const hint = target.querySelector('.expand-hint');
    if (hint) hint.textContent = this.expanded.has(id) ? T.originalExpanded : T.originalCollapsed;
    // 最下部へは飛ばさず、クリックした発言が見える最小限だけスクロールする
    target.scrollIntoView({ block: 'nearest' });
    this.lastScrollTop = this.scroller.scrollTop;
    const atBottom = this.distanceFromBottom() <= AT_BOTTOM_PX;
    if (this.following && !atBottom) {
      // 展開で最下部から離れた場合は、次の発言で流されないよう追従を止める
      this.pauseFollow();
      this.pausedByExpand = true;
    } else if (this.pausedByExpand && atBottom && !this.expanded.has(id)) {
      // 展開で止まった追従は、閉じて最下部に戻ったら再開する
      this.resumeFollow();
    }
  }

  // ---------------------------------------------------------------- スクロール制御

  /** ユーザー操作による停止。展開で停止中に呼ばれた場合も、以後はユーザーが止めたものとして扱う */
  pauseFollow(): void {
    this.pausedByExpand = false;
    if (!this.following) return;
    this.following = false;
    this.newCount = 0;
    this.onFollowChange(false);
    this.updateBadge();
  }

  resumeFollow(): void {
    this.following = true;
    this.pausedByExpand = false;
    this.newCount = 0;
    this.onFollowChange(true);
    this.updateBadge();
    this.scrollToBottom();
  }

  private distanceFromBottom(): number {
    const s = this.scroller;
    return s.scrollHeight - s.clientHeight - s.scrollTop;
  }

  private isScrollable(): boolean {
    return this.scroller.scrollHeight > this.scroller.clientHeight + AT_BOTTOM_PX;
  }

  private onWheel(e: WheelEvent): void {
    if (e.deltaY < 0 && this.isScrollable()) this.pauseFollow();
    else if (e.deltaY > 0 && !this.following && this.distanceFromBottom() <= AT_BOTTOM_PX) this.resumeFollow();
  }

  private onTouchStart(e: TouchEvent): void {
    this.lastTouchY = e.touches.length === 1 ? e.touches[0].clientY : null;
    this.detectUserScrollUp();
  }

  /** 指を下へ動かす（＝内容を上方向へスクロールする）操作で即時停止 */
  private onTouchMove(e: TouchEvent): void {
    if (e.touches.length !== 1) {
      this.lastTouchY = null;
      return;
    }
    const y = e.touches[0].clientY;
    if (this.lastTouchY !== null && y > this.lastTouchY + 1 && this.isScrollable()) {
      this.pauseFollow();
    }
    this.lastTouchY = y;
  }

  /**
   * scroll イベント到着前でも、前回記録位置より上へ動いていればユーザー操作とみなして追従を停止する。
   * 内容縮小によるクランプ（最下部に張り付いたまま）は停止扱いにしない。
   */
  private detectUserScrollUp(): void {
    if (this.scroller.scrollTop < this.lastScrollTop - 1 && this.distanceFromBottom() > AT_BOTTOM_PX) {
      this.pauseFollow();
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if ((e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home') && this.isScrollable()) this.pauseFollow();
  }

  private onScroll(): void {
    const top = this.scroller.scrollTop;
    const dist = this.distanceFromBottom();
    if (top < this.lastScrollTop - 1 && dist > AT_BOTTOM_PX) {
      // 上方向への移動（スクロールバー操作・タッチ等）で即時停止。
      // 内容縮小によるブラウザ側のクランプ（最下部に張り付いたまま）は停止扱いにしない。
      this.pauseFollow();
    } else if (!this.following && top > this.lastScrollTop && dist <= AT_BOTTOM_PX) {
      // ユーザーが自分で最下部まで戻した場合は追従を再開
      this.resumeFollow();
    }
    this.lastScrollTop = this.scroller.scrollTop;
  }

  private scrollToBottom(): void {
    this.scroller.scrollTop = this.scroller.scrollHeight;
    this.lastScrollTop = this.scroller.scrollTop;
  }

  /**
   * DOM 更新をスクロール制御付きで行う。
   * 追従中は最下部へ、停止中は基準の発話の画面上の位置が変わらないよう scrollTop を補正する。
   */
  private mutate(fn: () => void): void {
    // 追従判定の前に、未処理の上スクロールを検知して停止側へ逃がす（強制的に最下部へ戻さない）
    this.detectUserScrollUp();
    if (this.following) {
      fn();
      this.scrollToBottom();
      return;
    }
    const measureShift = this.captureAnchor();
    fn();
    const delta = measureShift();
    if (Math.abs(delta) >= 0.5) this.scroller.scrollTop += delta;
    this.lastScrollTop = this.scroller.scrollTop;
  }

  /**
   * 画面内で始まる最初の発話の位置を記録し、DOM 更新後のずれ（px）を返す関数を返す。
   * 長いブロックの途中を閲覧中でも補正できるよう、ブロックではなく発話を基準にする。
   * ブロック再描画で要素は作り直されるため、segmentId で探し直す。
   */
  private captureAnchor(): () => number {
    const view = this.scroller.getBoundingClientRect();
    let firstVisible: HTMLElement | null = null;
    for (const block of Array.from(this.list.children)) {
      if (!(block instanceof HTMLElement)) continue;
      const rect = block.getBoundingClientRect();
      if (rect.bottom <= view.top + 1) continue;
      if (rect.top >= view.bottom) break;
      firstVisible ??= block;
      const seg = this.findSegmentInView(block, view);
      if (!seg) continue;
      const before = seg.getBoundingClientRect().top;
      const selector = `[data-seg-id="${CSS.escape(seg.dataset.segId ?? '')}"]`;
      const inTrans = seg.closest('.cell-trans') !== null;
      return () => {
        // 表示モード切替で元の列が隠れた場合は、もう一方の列の同じ発話を使う
        const shown = Array.from(block.querySelectorAll<HTMLElement>(selector)).filter(isRendered);
        const after = shown.find((e) => (e.closest('.cell-trans') !== null) === inTrans) ?? shown[0];
        return after ? after.getBoundingClientRect().top - before : 0;
      };
    }
    const fallback = firstVisible;
    if (!fallback) return () => 0;
    const before = fallback.getBoundingClientRect().top;
    return () => (fallback.isConnected ? fallback.getBoundingClientRect().top - before : 0);
  }

  /** ブロック内で、先頭行が画面内にある最も上の発話。左右 2 カラム時は後から書き換わる翻訳列を優先する */
  private findSegmentInView(block: HTMLElement, view: DOMRect): HTMLElement | null {
    const pick = (cell: string): HTMLElement | null => {
      let best: HTMLElement | null = null;
      let bestTop = view.bottom;
      for (const el of Array.from(block.querySelectorAll<HTMLElement>(`${cell} [data-seg-id]`))) {
        if (!isRendered(el)) continue;
        const top = el.getBoundingClientRect().top;
        if (top >= view.top && top < bestTop) {
          best = el;
          bestTop = top;
        }
      }
      return best;
    };
    const orig = block.querySelector('.cell-orig')?.getBoundingClientRect();
    const trans = block.querySelector('.cell-trans')?.getBoundingClientRect();
    const sideBySide = !!orig && !!trans && orig.width > 0 && trans.width > 0 && trans.left > orig.left;
    return sideBySide ? (pick('.cell-trans') ?? pick('.cell-orig')) : pick('.cell');
  }

  private updateBadge(): void {
    this.badge.hidden = this.following;
    this.badge.textContent =
      this.newCount > 0 ? T.newCount(this.newCount) : T.backToLatest;
  }
}
