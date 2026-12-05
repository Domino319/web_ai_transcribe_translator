/** 会議履歴ドロワー（IndexedDB の一覧・復元・エクスポート・個別削除） */
import type { MeetingSession, MeetingSessionSummary, SessionRepository } from '../types/contracts';
import { formatDateTime } from '../utils/format';
import { byId, h } from './dom';

export interface HistoryDrawer {
  open(): Promise<void>;
}

export function initHistoryDrawer(opts: {
  repo: SessionRepository;
  /** 一覧取得前に未保存の書き込みを待つ */
  beforeList: () => Promise<void>;
  /** エクスポート用に会議を読み込む（まだ保存できていない内容も含める） */
  loadSession: (sessionId: string) => Promise<MeetingSession | null>;
  currentSessionId: () => string | null;
  isLive: () => boolean;
  /** 削除できるか（閲覧専用のタブでは削除しない） */
  canDelete: () => boolean;
  /** 開く処理を実行したら true。確認ダイアログでキャンセルされたら false（ドロワーを閉じない） */
  onOpenSession: (sessionId: string) => Promise<boolean>;
  onDelete: (sessionId: string) => Promise<void>;
  onExport: (session: MeetingSession, format: 'json' | 'md') => void;
  onError: (message: string) => void;
}): HistoryDrawer {
  const dialog = byId('history-dialog', HTMLDialogElement);
  const list = byId('history-list', HTMLDivElement);
  byId('history-close', HTMLButtonElement).addEventListener('click', () => dialog.close());

  const exportById = async (sessionId: string, format: 'json' | 'md'): Promise<void> => {
    const session = await opts.loadSession(sessionId);
    if (session) opts.onExport(session, format);
  };

  const renderItem = (s: MeetingSessionSummary): HTMLElement => {
    const isCurrent = s.sessionId === opts.currentSessionId();
    const isLiveCurrent = isCurrent && opts.isLive();
    const btn = (label: string, onClick: () => void | Promise<void>, cls = ''): HTMLButtonElement => {
      const b = h('button', { class: `btn btn-small ${cls}`, text: label, attrs: { type: 'button' } });
      b.addEventListener('click', () => {
        Promise.resolve(onClick()).catch((e: unknown) => opts.onError(e instanceof Error ? e.message : String(e)));
      });
      return b;
    };
    const openBtn = btn('開く', async () => {
      if (await opts.onOpenSession(s.sessionId)) dialog.close();
    });
    if (isCurrent) openBtn.disabled = true;
    const delBtn = btn(
      '削除',
      async () => {
        if (!confirm(`「${s.title}」を削除しますか？（元に戻せません）`)) return;
        await opts.onDelete(s.sessionId);
        await refresh();
      },
      'btn-danger'
    );
    if (isLiveCurrent) {
      delBtn.disabled = true;
      delBtn.title = '記録中のセッションは削除できません';
    } else if (!opts.canDelete()) {
      delBtn.disabled = true;
      delBtn.title = '閲覧専用のタブでは削除できません';
    }
    return h(
      'div',
      { class: `history-item${isCurrent ? ' current' : ''}` },
      h('div', { class: 'history-title', text: s.title + (isLiveCurrent ? '（記録中）' : isCurrent ? '（表示中）' : '') }),
      h('div', {
        class: 'history-meta',
        text: `${formatDateTime(s.createdAtMs)} 開始 ・ 更新 ${formatDateTime(s.updatedAtMs)} ・ ${s.segmentCount} 発言 ・ 推定 $${s.estimatedCostUsd.toFixed(4)}`,
      }),
      h(
        'div',
        { class: 'history-actions' },
        openBtn,
        btn('JSON', () => exportById(s.sessionId, 'json')),
        btn('MD', () => exportById(s.sessionId, 'md')),
        delBtn
      )
    );
  };

  const refresh = async (): Promise<void> => {
    await opts.beforeList();
    const sessions = await opts.repo.listSessions();
    list.replaceChildren(
      ...(sessions.length > 0
        ? sessions.map(renderItem)
        : [h('div', { class: 'timeline-empty', text: '保存された会議はまだありません。' })])
    );
  };

  return {
    async open() {
      list.replaceChildren(h('div', { class: 'timeline-empty', text: '読み込み中…' }));
      dialog.showModal();
      try {
        await refresh();
      } catch (e) {
        list.replaceChildren(h('div', { class: 'timeline-empty', text: '履歴を読み込めませんでした。' }));
        opts.onError(e instanceof Error ? e.message : String(e));
      }
    },
  };
}
