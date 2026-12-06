/**
 * 会議の音声の選び方の案内（UX 案の画面 7）と、音声が届かなかったときの選び直しの案内。
 * - 会議をブラウザで開いている / アプリで開いている、の 2 つを並べて示す
 * - 一度うまく音声を取れたら、次からは案内を省いてすぐに共有の画面を開く（音声が届かなかったときは、また出す）
 * - 「会議の音声の選び方を見る」からは、いつでも開ける
 */
import { byId, h } from './dom';
import { S } from './strings';

const T = S.capture;
/**
 * 案内を省く印。v1 は Phase 1 の「次回から表示しない」と同じ印で、一度も音声を取れていない人でも案内が出なくなるため、
 * 名前を変えた（Step 2 監査 N-7）。古い印は読まずに消す
 */
export const SKIP_KEY = 'meeting-translator.skipCaptureGuide.v2';
const OLD_SKIP_KEY = 'meeting-translator.skipCaptureGuide.v1';

export interface CaptureGuideResult {
  /** 「共有の画面を開く」が押されたら true、キャンセル・閉じるなら false */
  proceed: boolean;
  /** 「自分のマイクの声も一緒に記録する」の値 */
  micEnabled: boolean;
}

export interface CaptureGuide {
  /** 案内を省くか（一度うまく音声を取れたあと） */
  readonly skipped: boolean;
  /**
   * 案内を表示する。
   * @param error 選び直しを促す文（音声が届かなかったときなど）
   */
  open(opts: { error?: string; micEnabled: boolean }): Promise<CaptureGuideResult>;
  /** 音声を取れたら呼ぶ（次から案内を省く） */
  markSucceeded(): void;
}

function isMac(): boolean {
  return /Mac/i.test(navigator.platform || navigator.userAgent);
}

/** ブラウザの共有画面の図（スイッチの位置に印）。画像を使わず、要素で描く */
function figure(): HTMLElement {
  const F = T.figure;
  return h(
    'figure',
    { class: 'cap-figure', attrs: { 'aria-label': F.label } },
    h('div', { class: 'cap-fig-tabs', attrs: { 'aria-hidden': 'true' } }, ...F.tabs.map((t, i) => h('span', { class: i === 0 ? 'on' : '', text: t }))),
    h('div', { class: 'cap-fig-item', attrs: { 'aria-hidden': 'true' }, text: F.item }),
    h(
      'div',
      { class: 'cap-fig-toggle', attrs: { 'aria-hidden': 'true' } },
      h('span', { class: 'cap-fig-switch' }),
      h('span', { text: F.toggle })
    ),
    h('div', { class: 'cap-fig-share', attrs: { 'aria-hidden': 'true' } }, h('span', { text: F.share })),
    h('figcaption', { text: F.label })
  );
}

function option(o: { title: string; sub: string; steps: readonly string[] }, extra: HTMLElement[]): HTMLElement {
  return h(
    'section',
    { class: 'cap-option' },
    h('h3', { text: o.title }),
    h('p', { class: 'cap-sub', text: o.sub }),
    h('ol', {}, ...o.steps.map((s) => h('li', { text: s }))),
    ...extra
  );
}

export function initCaptureGuide(): CaptureGuide {
  try {
    localStorage.removeItem(OLD_SKIP_KEY);
  } catch {
    // 消せなくても読まないので構わない
  }
  const dialog = byId('capture-dialog', HTMLDialogElement);
  const errorTitle = h('strong', { text: T.noAudioTitle });
  const errorText = h('span', { attrs: { id: 'capture-error-text' } });
  const errorBox = h('p', { class: 'capture-error', attrs: { id: 'capture-error', role: 'alert' } }, errorTitle, ' ', errorText);
  const mic = h('input', { attrs: { id: 'capture-mic', type: 'checkbox' } });
  const closeBtn = h('button', { class: 'btn btn-small', text: '×', title: T.close, attrs: { type: 'button', 'aria-label': T.close } });
  const cancel = h('button', { class: 'btn', text: T.cancel, attrs: { type: 'button', id: 'capture-cancel' } });
  const proceed = h('button', { class: 'btn btn-primary', text: T.proceed, attrs: { type: 'button', id: 'capture-proceed' } });
  const macNote = h('p', { class: 'capture-mac-note', text: T.macNote, attrs: { id: 'capture-mac-note' } });
  macNote.hidden = !isMac();

  dialog.replaceChildren(
    h(
      'div',
      { class: 'dialog-body capture-panel' },
      h('div', { class: 'dialog-head' }, h('h2', { class: 'dialog-title', text: T.title }), closeBtn),
      errorBox,
      h('p', { class: 'note', text: T.lead }),
      macNote,
      h(
        'div',
        { class: 'cap-options' },
        option(T.browser, [figure()]),
        option(T.app, [h('p', { class: 'cap-note', text: T.app.note })])
      ),
      h('p', { class: 'hint', text: T.noise }),
      h('label', { class: 'field field-inline' }, mic, h('span', { text: T.mic })),
      h('div', { class: 'dialog-actions' }, cancel, proceed),
      h('p', { class: 'hint', text: T.remember })
    )
  );

  let resolver: ((r: CaptureGuideResult) => void) | null = null;
  const finish = (ok: boolean): void => {
    const r = resolver;
    resolver = null;
    if (dialog.open) dialog.close();
    r?.({ proceed: ok, micEnabled: mic.checked });
  };
  cancel.addEventListener('click', () => finish(false));
  closeBtn.addEventListener('click', () => finish(false));
  proceed.addEventListener('click', () => finish(true));
  // Esc などで閉じられたとき。close の知らせは閉じたあとに遅れて届くため、そのあいだに開き直していたら
  // （音声が届かず選び直しの案内を出したときなど）新しい案内を閉じない
  dialog.addEventListener('close', () => {
    if (!dialog.open) finish(false);
  });

  return {
    get skipped() {
      try {
        return localStorage.getItem(SKIP_KEY) === '1';
      } catch {
        return false;
      }
    },
    open({ error, micEnabled }) {
      finish(false);
      errorText.textContent = error ?? '';
      errorBox.hidden = !error;
      proceed.textContent = error ? T.retry : T.proceed;
      mic.checked = micEnabled;
      dialog.showModal();
      return new Promise<CaptureGuideResult>((resolve) => {
        resolver = resolve;
      });
    },
    markSucceeded() {
      try {
        localStorage.setItem(SKIP_KEY, '1');
      } catch {
        // 保存できなくても記録は続ける（次も案内を出すだけ）
      }
    },
  };
}
