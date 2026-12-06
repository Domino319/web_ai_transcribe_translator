/**
 * 履歴パネル（UX 案の画面 6）。ページの右から開き、ページは移動しない（CLAUDE.md §4-C-2）。
 * - 言葉で探す（タイトルはすぐ、発言は記録を読み込んで探す）
 * - 日付のまとまり（今日・この 7 日・年月）ごとに、時間・話者数・言語・翻訳の有無を出す
 * - 開く・Markdown・JSON・消す
 */
import type { MeetingSession, MeetingSessionSummary, SessionRepository } from '../types/contracts';
import { byId, h } from './dom';
import { historyGroup, historyMeta, historyWhen, normalizeForSearch } from './historyFormat';
import { S } from './strings';

const T = S.history;

export interface HistoryDrawer {
  open(): Promise<void>;
}

/** 発言の全文（原文と訳文）。言葉で探すときに使う */
function sessionText(session: MeetingSession): string {
  const parts: string[] = [session.title];
  for (const seg of session.blocks.flatMap((b) => b.segments)) {
    parts.push(seg.originalText);
    if (seg.draftTranslation) parts.push(seg.draftTranslation);
    if (seg.refinedTranslation) parts.push(seg.refinedTranslation);
  }
  return normalizeForSearch(parts.join('\n'));
}

export function initHistoryDrawer(opts: {
  repo: SessionRepository;
  /** 一覧取得前に未保存の書き込みを待つ */
  beforeList: () => Promise<void>;
  /** 書き出し・言葉で探す用に会議を読み込む（まだ保存できていない内容も含める） */
  loadSession: (sessionId: string) => Promise<MeetingSession | null>;
  currentSessionId: () => string | null;
  isLive: () => boolean;
  /** 消せるか（閲覧専用のタブでは消さない） */
  canDelete: () => boolean;
  /** 開く処理を実行したら true。確認ダイアログでキャンセルされたら false（パネルを閉じない） */
  onOpenSession: (sessionId: string) => Promise<boolean>;
  onDelete: (sessionId: string) => Promise<void>;
  onExport: (session: MeetingSession, format: 'json' | 'md') => void;
  onError: (message: string) => void;
}): HistoryDrawer {
  const dialog = byId('history-dialog', HTMLDialogElement);
  const count = h('span', { class: 'history-count', attrs: { id: 'history-count' } });
  const closeBtn = h('button', { class: 'btn btn-small', text: '×', title: T.close, attrs: { type: 'button', id: 'history-close', 'aria-label': T.close } });
  const search = h('input', { class: 'history-search', attrs: { id: 'history-search', type: 'search', placeholder: T.search, 'aria-label': T.search } });
  const list = h('div', { class: 'history-list', attrs: { id: 'history-list' } });
  dialog.setAttribute('aria-label', T.title);
  dialog.replaceChildren(
    h(
      'div',
      { class: 'dialog-body history-panel' },
      h('div', { class: 'drawer-head' }, h('h2', { class: 'dialog-title', text: T.title }), count, closeBtn),
      search,
      h('p', { class: 'note', text: T.lead }),
      list,
      h('p', { class: 'hint history-footer', text: T.footer })
    )
  );
  closeBtn.addEventListener('click', () => dialog.close());

  let summaries: MeetingSessionSummary[] = [];
  /** 言葉で探すための全文（sessionId → 全文）。パネルを開くたびに作り直す */
  let texts = new Map<string, string>();
  /** 全文の読み込み（1 回だけ。パネルを開き直したら捨てる） */
  let textsLoading: Promise<void> | null = null;
  /** 描き直しの世代（古い検索の結果で描かない） */
  let renderGen = 0;

  const run = (task: () => void | Promise<void>): void => {
    Promise.resolve()
      .then(task)
      .catch((e: unknown) => opts.onError(e instanceof Error ? e.message : String(e)));
  };

  const exportById = async (sessionId: string, format: 'json' | 'md'): Promise<void> => {
    const session = await opts.loadSession(sessionId);
    if (session) opts.onExport(session, format);
  };

  const renderItem = (s: MeetingSessionSummary, now: number): HTMLElement => {
    const isCurrent = s.sessionId === opts.currentSessionId();
    const isLiveCurrent = isCurrent && opts.isLive();
    const btn = (label: string, onClick: () => void | Promise<void>, cls = ''): HTMLButtonElement => {
      const b = h('button', { class: `btn btn-small ${cls}`, text: label, attrs: { type: 'button' } });
      b.addEventListener('click', () => run(onClick));
      return b;
    };
    const openBtn = btn(T.open, async () => {
      if (await opts.onOpenSession(s.sessionId)) dialog.close();
    });
    if (isCurrent) openBtn.disabled = true;
    const delBtn = btn(
      T.delete,
      async () => {
        if (!confirm(T.confirmDelete(s.title))) return;
        await opts.onDelete(s.sessionId);
        await refresh();
      },
      'btn-danger'
    );
    if (isLiveCurrent) {
      delBtn.disabled = true;
      delBtn.title = T.liveNoDelete;
    } else if (!opts.canDelete()) {
      delBtn.disabled = true;
      delBtn.title = T.readOnlyNoDelete;
    }
    return h(
      'div',
      { class: `history-item${isCurrent ? ' current' : ''}`, attrs: { 'data-session-id': s.sessionId } },
      h(
        'div',
        { class: 'history-row' },
        h('span', { class: 'history-title', text: s.title + (isLiveCurrent ? T.live : isCurrent ? T.shown : '') }),
        h('span', { class: 'history-when', text: historyWhen(s, now) })
      ),
      h('div', { class: 'history-meta', text: historyMeta(s) }),
      h(
        'div',
        { class: 'history-actions' },
        openBtn,
        btn(T.markdown, () => exportById(s.sessionId, 'md')),
        btn(T.json, () => exportById(s.sessionId, 'json')),
        delBtn
      )
    );
  };

  /** 見えている会議を、日付のまとまりごとに描く */
  const render = (shown: MeetingSessionSummary[]): void => {
    if (summaries.length === 0) {
      list.replaceChildren(h('div', { class: 'timeline-empty', text: T.empty }));
      return;
    }
    if (shown.length === 0) {
      list.replaceChildren(h('div', { class: 'timeline-empty', text: T.noMatch }));
      return;
    }
    const now = Date.now();
    const nodes: HTMLElement[] = [];
    let group = '';
    for (const s of shown) {
      const g = historyGroup(s.createdAtMs, now);
      if (g !== group) {
        group = g;
        nodes.push(h('h3', { class: 'history-group', text: g }));
      }
      nodes.push(renderItem(s, now));
    }
    list.replaceChildren(...nodes);
  };

  const loadTexts = (): Promise<void> => {
    // 開き直して作り直した一覧・全文に、古い読み込みの結果を混ぜない
    const map = texts;
    const items = summaries;
    textsLoading ??= (async () => {
      for (const s of items) {
        if (map.has(s.sessionId)) continue;
        const session = await opts.loadSession(s.sessionId);
        map.set(s.sessionId, session ? sessionText(session) : normalizeForSearch(s.title));
      }
    })();
    return textsLoading;
  };

  /** 検索欄の言葉で絞って描く。タイトルで先に絞って描き、発言を読み込んだら描き直す */
  const applySearch = async (): Promise<void> => {
    const gen = ++renderGen;
    const q = normalizeForSearch(search.value.trim());
    if (q === '') {
      render(summaries);
      return;
    }
    render(summaries.filter((s) => normalizeForSearch(s.title).includes(q)));
    await loadTexts();
    if (gen !== renderGen) return;
    render(summaries.filter((s) => (texts.get(s.sessionId) ?? normalizeForSearch(s.title)).includes(q)));
  };

  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  search.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => run(applySearch), 150);
  });

  const refresh = async (): Promise<void> => {
    await opts.beforeList();
    // 新しく始めた会議が上に来るよう、開始の新しい順に並べる（日付のまとまりと順番をそろえる）
    summaries = (await opts.repo.listSessions()).sort((a, b) => b.createdAtMs - a.createdAtMs);
    count.textContent = T.count(summaries.length);
    texts = new Map();
    textsLoading = null;
    await applySearch();
  };

  return {
    async open() {
      search.value = '';
      count.textContent = '';
      list.replaceChildren(h('div', { class: 'timeline-empty', text: T.loading }));
      dialog.showModal();
      try {
        await refresh();
      } catch (e) {
        list.replaceChildren(h('div', { class: 'timeline-empty', text: T.loadFailed }));
        opts.onError(e instanceof Error ? e.message : String(e));
      }
    },
  };
}
