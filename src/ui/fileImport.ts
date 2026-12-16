/**
 * 音声ファイルの文字起こしのパネル（Phase 2 / Step 8-A）。ページの上に開く（CLAUDE.md §4-C-2）。
 * 選んだだけでは送らず、長さと料金の目安を見せてから始める（費用がかかるため）。
 * モーダルで開くので、処理中は記録・デモ・設定を触れない。処理中は Esc では閉じない（取り消すボタンだけ）。
 */
import { checkFile } from '../stt/fileTranscriber';
import { formatElapsed } from '../utils/format';
import { byId, h } from './dom';
import { ATTRIBUTION, S } from './strings';

const T = S.fileImport;
/** 音声の長さを読むのを待つ上限（読めなくても始められる） */
const DURATION_TIMEOUT_MS = 5000;
/** 拡張子も並べる（端末によっては、種類だけだと M4A などが選べないことがあるため。Phase 2 / Step 8-B） */
const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac,.amr,.3gp,.mp4,.mov,.webm';

export interface FileImport {
  /** ファイルを選ぶ画面を開く（利用者のクリックの中で呼ぶ） */
  choose(): void;
  /** 送信中・文字起こし中か（離脱の確認に使う） */
  readonly busy: boolean;
}

/** 失敗・取り消しの表示に使う文 */
export type FileImportFailure = { message: string; maybeCharged: boolean };

/** 音声の長さ（秒）をブラウザで読む。読めない形式・長さの分からないファイルは null */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement('video');
    let done = false;
    const finish = (sec: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      media.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(sec !== null && Number.isFinite(sec) && sec > 0 ? sec : null);
    };
    const timer = setTimeout(() => finish(null), DURATION_TIMEOUT_MS);
    media.preload = 'metadata';
    media.onloadedmetadata = () => finish(media.duration);
    media.onerror = () => finish(null);
    media.src = url;
  });
}

/**
 * 処理中に画面が自動で消えないようにする（消えると通信が切れるおそれがある。Phase 2 / Step 8-B）。
 * 使えない・断られたときは何もしない。別のアプリに移ると外れるので、戻ったときに取り直す。
 * @returns やめるときに呼ぶ関数
 */
function keepScreenOn(): () => void {
  if (!('wakeLock' in navigator)) return () => undefined;
  let stopped = false;
  let lock: WakeLockSentinel | null = null;
  const request = (): void => {
    if (stopped || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    navigator.wakeLock.request('screen').then(
      (l) => {
        if (stopped || (lock && !lock.released)) void l.release().catch(() => undefined);
        else lock = l;
      },
      () => undefined
    );
  };
  document.addEventListener('visibilitychange', request);
  request();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', request);
    void lock?.release().catch(() => undefined);
  };
}

export function initFileImport(opts: {
  /** スマートフォンなど、画面を消す・別のアプリに移ると通信が切れるおそれのある端末か（注意を出す） */
  phone: boolean;
  /** 用語集を送るか（料金の目安に含める） */
  withKeyterms: () => boolean;
  /** 今、始めてよいか（ファイルを選ぶ画面を開いている間に、記録・デモが始まっていないか） */
  canStart: () => boolean;
  /** 推定の料金（USD）。長さ（秒）から */
  costUsd: (seconds: number) => number;
  /** 文字起こしして保存し、開く。失敗・取り消しなら理由を返す。うまくいけば 'done' */
  run: (file: File, hooks: { signal: AbortSignal; onProgress: (sent: number) => void }) => Promise<'done' | FileImportFailure>;
}): FileImport {
  const dialog = byId('file-dialog', HTMLDialogElement);
  const input = h('input', { attrs: { id: 'file-input', type: 'file', accept: ACCEPT } });
  input.hidden = true;
  const name = h('strong', { attrs: { id: 'file-name' } });
  const size = h('span', { attrs: { id: 'file-size' } });
  const estimate = h('p', { class: 'file-estimate', attrs: { id: 'file-estimate' } });
  const error = h('p', { class: 'capture-error', attrs: { id: 'file-error', role: 'alert' } });
  const progress = h('progress', { attrs: { id: 'file-progress', max: '1', 'aria-label': T.title } });
  const progressText = h('p', { class: 'note', attrs: { id: 'file-progress-text', role: 'status' } });
  const progressArea = h('div', { class: 'file-progress' }, progress, progressText, h('p', { class: opts.phone ? 'file-keep-open' : 'hint', text: opts.phone ? T.keepOpenPhone : T.keepOpen }));
  const cancel = h('button', { class: 'btn', attrs: { type: 'button', id: 'file-cancel' } });
  const other = h('button', { class: 'btn', text: T.chooseOther, attrs: { type: 'button', id: 'file-other' } });
  const start = h('button', { class: 'btn btn-primary', attrs: { type: 'button', id: 'file-start' } });
  const notes = h('div', { class: 'file-notes' }, ...[...(opts.phone ? [T.keepOpenPhone] : []), ...T.notes].map((t) => h('p', { class: 'hint', text: t })));

  dialog.setAttribute('aria-label', T.title);
  dialog.replaceChildren(
    h(
      'div',
      { class: 'dialog-body file-panel' },
      h('h2', { class: 'dialog-title', text: T.title }),
      h('p', { class: 'file-line' }, name, ' ', size),
      estimate,
      error,
      progressArea,
      notes,
      h('div', { class: 'dialog-actions' }, cancel, other, start),
      h('p', { class: 'hint', text: ATTRIBUTION, attrs: { lang: 'en' } })
    )
  );
  document.body.append(input);

  let file: File | null = null;
  let job: AbortController | null = null;
  /** 選び直したあとに、前のファイルの長さを出さないための番号 */
  let generation = 0;

  const render = (errorText: string | null, canStart: boolean): void => {
    const running = job !== null;
    error.textContent = errorText ?? '';
    error.hidden = errorText === null;
    progressArea.hidden = !running;
    estimate.hidden = running;
    notes.hidden = running;
    other.hidden = running;
    start.hidden = running || !canStart;
    start.textContent = errorText === null ? T.start : T.retry;
    cancel.textContent = running ? T.abort : T.close;
  };

  const setProgress = (sent: number): void => {
    if (sent >= 1) {
      // 送り終わったあとの時間は分からないので、動き続ける表示にする
      progress.removeAttribute('value');
      progressText.textContent = T.transcribing;
    } else {
      progress.value = sent;
      progressText.textContent = T.uploading(Math.round(sent * 100));
    }
  };

  const select = async (f: File): Promise<void> => {
    const gen = ++generation;
    file = f;
    name.textContent = f.name;
    size.textContent = T.size(f.size / 1_000_000);
    const problem = checkFile(f);
    estimate.textContent = problem ? '' : T.readingDuration;
    render(problem, problem === null);
    if (!dialog.open) dialog.showModal();
    if (problem) return;
    const sec = await readDuration(f);
    if (gen !== generation) return;
    const keyterms = opts.withKeyterms();
    estimate.textContent =
      sec === null ? T.estimateUnknown(opts.costUsd(3600), keyterms) : T.estimate(formatElapsed(sec * 1000), opts.costUsd(sec), keyterms);
  };

  input.addEventListener('change', () => {
    const f = input.files?.[0];
    // 同じファイルを選び直しても change が届くようにする
    input.value = '';
    if (f && opts.canStart()) void select(f);
  });
  other.addEventListener('click', () => input.click());
  cancel.addEventListener('click', () => {
    if (job) job.abort();
    else dialog.close();
  });
  start.addEventListener('click', () => {
    if (!file || job) return;
    const current = new AbortController();
    job = current;
    const releaseScreen = keepScreenOn();
    setProgress(0);
    render(null, false);
    void opts.run(file, { signal: current.signal, onProgress: setProgress }).then(
      (result) => result,
      (e: unknown): FileImportFailure => ({ message: e instanceof Error ? e.message : String(e), maybeCharged: true })
    ).then((result) => {
      releaseScreen();
      job = null;
      if (result === 'done') {
        file = null;
        dialog.close();
        return;
      }
      render(result.maybeCharged ? `${result.message} ${T.maybeCharged}` : result.message, true);
    });
  });
  dialog.addEventListener('cancel', (e) => {
    if (job) e.preventDefault();
  });
  // ブラウザが Esc の 2 回目などで閉じても、処理中なら開き直す（料金のかかる処理が見えないまま進まないように）
  dialog.addEventListener('close', () => {
    if (job && !dialog.open) dialog.showModal();
  });

  return {
    choose: () => input.click(),
    get busy() {
      return job !== null;
    },
  };
}
