/**
 * 「この会議を翻訳」のパネル（Phase 2 / Step 8-C）。ページの上に開く（CLAUDE.md §4-C-2）。
 * 押しただけでは送らず、モデルと料金の目安を見せてから始める。
 * モーダルで開くので、処理中は記録・デモ・別の会議を開く操作を触れない。訳せた分は呼び出し側が順に保存する。
 */
import type { TranslationProviderId } from '../types/contracts';
import { byId, externalLink, h } from './dom';
import { keepScreenOn } from './keepScreenOn';
import { LINKS, S } from './strings';

const T = S.sessionTranslate;

export interface SessionTranslateState {
  /** 訳す発言の数 */
  count: number;
  /** 翻訳先の言語の名前 */
  target: string;
  /** 別の言語の訳を置き換えるなら、前の翻訳先の名前 */
  replacing: string | null;
  /** 会議の説明を設定に入れているか（今の設定のものを使うことを示す） */
  withContext: boolean;
}

export interface SessionTranslateResult {
  missing: number;
  error: string | null;
  cancelled: boolean;
}

export interface SessionTranslate {
  open(): void;
  readonly busy: boolean;
}

export function initSessionTranslate(opts: {
  phone: boolean;
  /** キーのあるモデル（選ぶ順）。なければ空 */
  models: () => readonly { model: string; provider: TranslationProviderId; label: string }[];
  /** 最初に選ぶモデル */
  selectedModel: () => string;
  state: () => SessionTranslateState | null;
  costUsd: (model: string) => number;
  run: (
    model: string,
    hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void }
  ) => Promise<SessionTranslateResult>;
  onOpenSettings: () => void;
}): SessionTranslate {
  const dialog = byId('translate-dialog', HTMLDialogElement);
  const summary = h('p', { attrs: { id: 'tr-summary' } });
  const replaceNote = h('p', { class: 'capture-error', attrs: { id: 'tr-replace' } });
  const model = h('select', { class: 'select', attrs: { id: 'tr-model' } });
  const modelField = h('label', { class: 'field field-inline' }, h('span', { text: T.model }), model);
  const estimate = h('p', { class: 'file-estimate', attrs: { id: 'tr-estimate' } });
  const noKey = h('p', { attrs: { id: 'tr-no-key' }, text: T.noKey });
  const error = h('p', { class: 'capture-error', attrs: { id: 'tr-error', role: 'alert' } });
  const progress = h('progress', { attrs: { id: 'tr-progress', max: '1', 'aria-label': T.title } });
  const progressText = h('p', { class: 'note', attrs: { id: 'tr-progress-text', role: 'status' } });
  const progressArea = h(
    'div',
    { class: 'file-progress' },
    progress,
    progressText,
    h('p', { class: opts.phone ? 'file-keep-open' : 'hint', text: opts.phone ? T.keepOpenPhone : T.keepOpen })
  );
  const contextNote = h('p', { class: 'hint', text: T.contextNote });
  const geminiNote = h(
    'p',
    { class: 'hint', attrs: { id: 'tr-gm-free' } },
    S.settings.keys.gmFreeBefore,
    externalLink(S.settings.keys.gmFreeLink, LINKS.geminiTerms),
    S.settings.keys.gmFreeAfter
  );
  const notes = h('div', { class: 'file-notes' }, ...T.notes.map((t) => h('p', { class: 'hint', text: t })), contextNote, geminiNote);
  const cancel = h('button', { class: 'btn', attrs: { type: 'button', id: 'tr-cancel' } });
  const settings = h('button', { class: 'btn btn-primary', text: T.openSettings, attrs: { type: 'button', id: 'tr-settings' } });
  const start = h('button', { class: 'btn btn-primary', attrs: { type: 'button', id: 'tr-start' } });

  dialog.setAttribute('aria-label', T.title);
  dialog.replaceChildren(
    h(
      'div',
      { class: 'dialog-body file-panel' },
      h('h2', { class: 'dialog-title', text: T.title }),
      summary,
      replaceNote,
      noKey,
      modelField,
      estimate,
      error,
      progressArea,
      notes,
      h('div', { class: 'dialog-actions' }, cancel, settings, start)
    )
  );

  let job: AbortController | null = null;
  let message: string | null = null;

  const render = (): void => {
    const s = opts.state();
    const running = job !== null;
    const models = opts.models();
    const usable = models.length > 0;
    const todo = s !== null && s.count > 0;
    // 処理中は残りの数が減っていくので、始めたときの文のままにする（進み具合は別に出す）
    if (!running) summary.textContent = s ? (todo ? T.summary(s.count, s.target) : T.nothing(s.target)) : '';
    replaceNote.hidden = running || !todo || s.replacing === null;
    replaceNote.textContent = s?.replacing ? T.replace(s.replacing) : '';
    noKey.hidden = usable;
    settings.hidden = usable || running;
    modelField.hidden = !usable || !todo;
    model.disabled = running;
    estimate.hidden = running || !usable || !todo;
    if (usable && todo) estimate.textContent = T.estimate(opts.costUsd(model.value));
    notes.hidden = running || !usable || !todo;
    contextNote.hidden = s?.withContext !== true;
    geminiNote.hidden = models.find((m) => m.model === model.value)?.provider !== 'gemini';
    error.hidden = message === null || running;
    error.textContent = message ?? '';
    progressArea.hidden = !running;
    start.hidden = running || !usable || !todo;
    start.textContent = message === null ? T.start : T.resume;
    cancel.textContent = running ? T.abort : T.close;
  };

  const setProgress = (done: number, total: number): void => {
    progress.value = total > 0 ? done / total : 0;
    progressText.textContent = T.progress(done, total);
  };

  const run = async (current: AbortController, total: number): Promise<void> => {
    const releaseScreen = keepScreenOn();
    setProgress(0, total);
    let r: SessionTranslateResult;
    try {
      r = await opts.run(model.value, { signal: current.signal, onProgress: setProgress });
    } catch (e) {
      r = { missing: 0, error: e instanceof Error ? e.message : String(e), cancelled: false };
    }
    releaseScreen();
    job = null;
    if (!r.cancelled && r.error === null && r.missing === 0) {
      dialog.close();
      return;
    }
    message = r.cancelled ? T.cancelled : r.error !== null ? T.failed(r.error.replace(/[。.]+$/, '')) : T.missing(r.missing);
    render();
  };

  model.addEventListener('change', render);
  settings.addEventListener('click', () => {
    dialog.close();
    opts.onOpenSettings();
  });
  cancel.addEventListener('click', () => {
    if (job) job.abort();
    else dialog.close();
  });
  start.addEventListener('click', () => {
    const s = opts.state();
    if (job || !s || s.count === 0) return;
    job = new AbortController();
    render();
    void run(job, s.count);
  });
  dialog.addEventListener('cancel', (e) => {
    if (job) e.preventDefault();
  });
  // ブラウザが Esc の 2 回目などで閉じても、処理中なら開き直す（料金のかかる処理が見えないまま進まないように）
  dialog.addEventListener('close', () => {
    if (job && !dialog.open) dialog.showModal();
  });

  return {
    open() {
      if (job) return;
      const models = opts.models();
      model.replaceChildren(...models.map((m) => h('option', { text: m.label, attrs: { value: m.model } })));
      const wanted = opts.selectedModel();
      if (models.some((m) => m.model === wanted)) model.value = wanted;
      message = null;
      render();
      if (!dialog.open) dialog.showModal();
    },
    get busy() {
      return job !== null;
    },
  };
}
