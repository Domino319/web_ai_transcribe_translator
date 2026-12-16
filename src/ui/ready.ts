/**
 * 記録の前の画面（UX 案の画面 3）。キー設定済みで、会議を表示していないときに、記録の表示の代わりに出す（CLAUDE.md §4-C-1）。
 * 開いてすぐ記録を始められるよう、「記録開始」を大きく置く。
 * 記録できない端末（スマートフォンなど。UX 案の画面 11）では、記録の代わりに音声ファイルの文字起こしと履歴を出す（Phase 2 / Step 8-B）。
 */
import { byId, h } from './dom';
import { S } from './strings';

const T = S.ready;

export interface Ready {
  setVisible(visible: boolean): void;
  /** 状態を反映する（記録できるか・翻訳のキーがあるか・主タブか） */
  update(state: { canRecord: boolean; hasTranslationKey: boolean; readOnly: boolean; busy: boolean; readOnlyNote: string }): void;
}

export function initReady(opts: {
  onRecord: () => void;
  /** 音声ファイルを選ぶ（Phase 2 / Step 8-A） */
  onFile: () => void;
  onCaptureHelp: () => void;
  onDemo: () => void;
  onAddTranslationKey: () => void;
  onOpenHistory: () => void;
}): Ready {
  const root = byId('ready', HTMLElement);
  const btn = (id: string, text: string, cls: string, onClick: () => void): HTMLButtonElement => {
    const b = h('button', { class: `btn ${cls}`, text, attrs: { type: 'button', id } });
    b.addEventListener('click', onClick);
    return b;
  };
  const record = btn('ready-record', T.record, 'btn-rec btn-big', opts.onRecord);
  const captureHelp = btn('ready-capture-help', T.captureHelp, 'btn-link', opts.onCaptureHelp);
  const file = btn('ready-file', T.file, '', opts.onFile);
  const filePhone = btn('ready-file-phone', T.file, 'btn-primary btn-big', opts.onFile);
  const demo = btn('ready-demo', T.demo, '', opts.onDemo);
  const addKey = btn('ready-add-translation', T.addTranslationKey, '', opts.onAddTranslationKey);
  const openHistory = btn('ready-open-history', T.openHistory, '', opts.onOpenHistory);

  const recordArea = h(
    'div',
    { class: 'ready-record' },
    h('p', { class: 'ready-lead', text: T.lead }),
    h('div', { class: 'ready-cta' }, record, captureHelp),
    h('div', { class: 'ready-cta ready-file' }, file, h('span', { class: 'ready-file-note', text: T.fileNote }))
  );
  const cannotRecord = h(
    'div',
    { class: 'ready-record ready-cannot' },
    h('h1', { class: 'ready-title', text: T.phoneTitle }),
    h('p', { class: 'ready-lead', text: T.phoneLead }),
    h('div', { class: 'ready-cta' }, filePhone, openHistory),
    h('p', { class: 'ready-note', text: T.cannotRecord }),
    h('p', { class: 'ready-note', text: T.phoneStorage })
  );

  const title = h('h1', { class: 'ready-title', text: T.title });
  const tips = h('div', { class: 'ready-tips' }, h('h2', { text: T.tipsTitle }), h('ul', {}, ...T.tips.map((t) => h('li', { text: t }))));

  root.replaceChildren(
    h(
      'div',
      { class: 'ready-inner' },
      title,
      recordArea,
      cannotRecord,
      tips,
      h('div', { class: 'ready-more' }, demo, addKey),
      h('p', { class: 'ready-note', text: T.note })
    )
  );

  return {
    setVisible(visible) {
      root.hidden = !visible;
    },
    update({ canRecord, hasTranslationKey, readOnly, busy, readOnlyNote }) {
      recordArea.hidden = !canRecord;
      cannotRecord.hidden = canRecord;
      tips.hidden = !canRecord;
      title.hidden = !canRecord;
      record.disabled = readOnly || busy;
      file.disabled = readOnly || busy;
      filePhone.disabled = readOnly || busy;
      demo.disabled = readOnly || busy;
      // 記録できない端末で使えるのはファイルの文字起こしだけで、翻訳はしないので勧めない
      addKey.hidden = hasTranslationKey || !canRecord;
      addKey.disabled = readOnly;
      for (const b of [record, file, filePhone, demo, addKey]) b.title = readOnly ? readOnlyNote : '';
    },
  };
}
