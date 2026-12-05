/**
 * エントリーポイント（Phase 1 / Step 1）
 * ダミー STT + ダミー翻訳で UI・永続化・エクスポートを一通り動作させる。
 * 実 API（ElevenLabs / Anthropic）への接続は Step 2 / Step 3 で差し替える。
 */
import './styles.css';
import type {
  AppSettings,
  ConnectionStatus,
  MeetingSession,
  SessionUsageMetrics,
  TranslationStatus,
  UtteranceSegment,
} from './types/contracts';
import { SessionController } from './app/sessionController';
import { DummySttAdapter } from './mock/dummySttAdapter';
import { MockTranslationProvider, runMockTranslation } from './mock/mockTranslation';
import {
  DISPLAY_MODES,
  effectiveDisplayMode,
  FONT_SIZES,
  hasAnthropicKey,
  isTranslationEffective,
  loadLastOnMode,
  loadSettings,
  oneOf,
  onSettingsSavedInOtherTab,
  saveLastOnMode,
  saveSettings,
} from './settings/settingsStore';
import { copySessionMarkdown, downloadSessionJson, downloadSessionMarkdown } from './storage/exporters';
import { createEmptyUsage, IndexedDbSessionRepository } from './storage/indexedDbSessionRepository';
import { countSegments } from './storage/sessionBlocks';
import { Banners } from './ui/banners';
import { byId } from './ui/dom';
import { initHistoryDrawer } from './ui/historyDrawer';
import { initSettingsModal } from './ui/settingsModal';
import { Timeline } from './ui/timeline';
import { formatDateTime, formatDuration } from './utils/format';

// ------------------------------------------------------------------ 要素

const el = {
  connStatus: byId('conn-status', HTMLSpanElement),
  btnDummy: byId('btn-dummy', HTMLButtonElement),
  dummySpeed: byId('dummy-speed', HTMLSelectElement),
  btnTranslation: byId('btn-translation', HTMLButtonElement),
  btnFollow: byId('btn-follow', HTMLButtonElement),
  btnExportJson: byId('btn-export-json', HTMLButtonElement),
  btnExportMd: byId('btn-export-md', HTMLButtonElement),
  btnCopyMd: byId('btn-copy-md', HTMLButtonElement),
  btnHistory: byId('btn-history', HTMLButtonElement),
  btnSettings: byId('btn-settings', HTMLButtonElement),
  sessionTitle: byId('session-title', HTMLSpanElement),
  sessionStats: byId('session-stats', HTMLSpanElement),
  translationNote: byId('translation-note', HTMLSpanElement),
  btnCloseView: byId('btn-close-view', HTMLButtonElement),
  timeline: byId('timeline', HTMLDivElement),
  timelineList: byId('timeline-list', HTMLDivElement),
  newBadge: byId('new-badge', HTMLButtonElement),
  banners: byId('banners', HTMLDivElement),
};
const displayButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-display]'));
const fontButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-font]'));

// ------------------------------------------------------------------ 状態

let settings: AppSettings = loadSettings();
/** localStorage に保存する翻訳モード。別タブで変更されると、このタブで使用中の settings.translationMode と異なる */
let savedTranslationMode = settings.translationMode;
const repo = new IndexedDbSessionRepository();
const banners = new Banners(el.banners);
const controller = new SessionController(repo, (e) => {
  if (!e) {
    banners.dismiss('storage');
    return;
  }
  banners.show(
    'storage',
    'error',
    `ブラウザ内保存（IndexedDB）に失敗しました: ${e.message}。表示は継続し、未保存の内容は後で再試行します（このタブを閉じないでください）。`
  );
});
const timeline = new Timeline(el.timeline, el.timelineList, el.newBadge, (following) => {
  el.btnFollow.textContent = following ? '⏸ 追従停止' : '▶ 追従再開';
  el.btnFollow.classList.toggle('active', !following);
});

let stt: DummySttAdapter | null = null;
/** 記録中の会議の翻訳条件。別タブの設定変更では変えず、このタブの設定画面で変更したときだけ変える */
let meetingLanguage: Pick<AppSettings, 'targetLanguage' | 'skipSameLanguage'> | null = null;
/**
 * 会議ごとの累計使用量（sessionId → 使用量）。
 * 終了済み会議の翻訳が後から完了しても、他会議の使用量や IndexedDB を上書きしないよう会議単位で保持する。
 */
const liveUsage = new Map<string, SessionUsageMetrics>();
let speed = Number(el.dummySpeed.value) || 1;
const mockTranslator = new MockTranslationProvider(() => speed);

const EMPTY_MESSAGE = '「▶ ダミー会話再生」で会話のシミュレーションを開始できます。過去の会議は「履歴」から開けます。';

// ------------------------------------------------------------------ 設定の適用

function setSettings(next: AppSettings): void {
  // このタブで翻訳モードを変えたときだけ、保存済みの値を置き換える
  if (next.translationMode !== settings.translationMode) savedTranslationMode = next.translationMode;
  settings = next;
  if (!saveSettings({ ...next, translationMode: savedTranslationMode })) {
    banners.show('settings', 'error', '設定を localStorage に保存できませんでした。');
  }
  applySettingsToUi();
}

// 別タブの変更を取り込む。翻訳モードと表示設定はタブごとに保ち、記録中の会議の翻訳が勝手に切り替わらないようにする
onSettingsSavedInOtherTab((saved) => {
  savedTranslationMode = saved.translationMode;
  settings = { ...saved, translationMode: settings.translationMode, ui: settings.ui };
  applySettingsToUi();
});

/** 翻訳 ON/OFF と 3 モード表示切替の連動（CLAUDE.md §4-4） */
function applySettingsToUi(): void {
  const effective = isTranslationEffective(settings);
  const displayMode = effectiveDisplayMode(settings);

  el.btnTranslation.textContent = `翻訳: ${effective ? 'ON' : 'OFF'}`;
  el.btnTranslation.setAttribute('aria-pressed', String(effective));
  el.btnTranslation.title = hasAnthropicKey(settings)
    ? `翻訳モード: ${settings.translationMode === 'haiku_opus' ? 'Haiku → Opus 2 段階' : settings.translationMode === 'haiku_only' ? 'Haiku 単段' : 'OFF'}`
    : 'Anthropic API キー未設定（クリックで設定を開く）';

  for (const b of displayButtons) {
    const mode = oneOf(b.dataset.display, DISPLAY_MODES, 'original_only');
    b.disabled = !effective && mode !== 'original_only';
    b.classList.toggle('active', mode === displayMode);
  }
  for (const b of fontButtons) b.classList.toggle('active', b.dataset.font === settings.ui.fontSize);

  if (settings.translationMode !== 'off' && !hasAnthropicKey(settings)) {
    el.translationNote.textContent = 'Anthropic キー未設定のため翻訳は無効です（原文のみ表示）';
  } else if (!effective) {
    el.translationNote.textContent = '翻訳 OFF（文字起こしのみ）';
  } else if (settings.ui.displayMode === 'original_only') {
    el.translationNote.textContent = '表示は原文のみ（翻訳処理と保存は継続中）';
  } else {
    el.translationNote.textContent = '';
  }

  timeline.setDisplayMode(displayMode);
  timeline.setFontSize(settings.ui.fontSize);
}

// ------------------------------------------------------------------ セッション表示

function currentSession(): MeetingSession | null {
  return controller.session;
}

function updateSessionBar(): void {
  const s = currentSession();
  const mode = controller.mode;
  el.sessionTitle.textContent = s ? `${mode === 'live' ? '● 記録中: ' : '📂 閲覧中: '}${s.title}` : 'セッションなし';
  el.sessionStats.textContent = s
    ? `${formatDateTime(s.createdAtMs)} 開始 ・ ${countSegments(s.blocks)} 発言 ・ STT ${formatDuration(s.usage.sttAudioSeconds)} ・ 推定コスト $${s.usage.estimatedCostUsd.toFixed(4)}（Step 3 で算出）`
    : '';
  el.btnCloseView.hidden = mode !== 'viewing';
  const noSession = !s;
  el.btnExportJson.disabled = noSession;
  el.btnExportMd.disabled = noSession;
  el.btnCopyMd.disabled = noSession;
}

controller.subscribe((e) => {
  switch (e.type) {
    case 'reset':
      timeline.reset(controller.session?.blocks ?? [], EMPTY_MESSAGE);
      break;
    case 'block':
      timeline.upsertBlock(e.block, e.newSegment);
      break;
    case 'partial':
      timeline.setPartial(e.partial);
      return;
    case 'mode':
    case 'usage':
      break;
  }
  updateSessionBar();
});

// ------------------------------------------------------------------ ダミー再生（Step 1）

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  idle: '○ 待機中',
  connecting: '◌ 接続中…',
  connected: '● 再生中（ダミー）',
  reconnecting: '◌ 再接続中…',
  error: '× エラー',
};

function setConnStatus(status: ConnectionStatus, detail?: string): void {
  el.connStatus.textContent = STATUS_LABEL[status];
  el.connStatus.className = `conn-status st-${status}`;
  el.connStatus.title = detail ?? '接続ステータス';
}

function addUsage(sessionId: string, delta: Partial<SessionUsageMetrics>): void {
  const current = liveUsage.get(sessionId) ?? createEmptyUsage();
  const next: SessionUsageMetrics = {
    ...current,
    sttAudioSeconds: current.sttAudioSeconds + (delta.sttAudioSeconds ?? 0),
    haikuInputTokens: current.haikuInputTokens + (delta.haikuInputTokens ?? 0),
    haikuOutputTokens: current.haikuOutputTokens + (delta.haikuOutputTokens ?? 0),
    opusInputTokens: current.opusInputTokens + (delta.opusInputTokens ?? 0),
    opusCacheReadTokens: current.opusCacheReadTokens + (delta.opusCacheReadTokens ?? 0),
    opusOutputTokens: current.opusOutputTokens + (delta.opusOutputTokens ?? 0),
  };
  liveUsage.set(sessionId, next);
  controller.updateUsage(sessionId, next);
}

/**
 * committed 発話の処理: ① 翻訳要否を決めて即時表示・保存 → ② 必要なら翻訳（ダミー）を非同期で開始。
 * 翻訳の成否は ① に影響しない（CLAUDE.md §3-3）。partial ではここを通らない（§4-5）。
 */
function handleCommitted(sessionId: string, segment: UtteranceSegment, adapter: DummySttAdapter): void {
  const snapshot: AppSettings = { ...settings, ...meetingLanguage };
  let status: TranslationStatus = 'off';
  if (isTranslationEffective(snapshot)) {
    status =
      snapshot.skipSameLanguage && segment.detectedLanguage === snapshot.targetLanguage ? 'skipped' : 'draft_pending';
  }
  segment.translationStatus = status;
  controller.commitSegment(segment);
  addUsage(sessionId, { sttAudioSeconds: adapter.getPlayedInfo(segment.segmentId)?.audioSeconds ?? 0 });

  if (status !== 'draft_pending') return;
  void runMockTranslation(mockTranslator, segment, snapshot, {
    patch: (segmentId, patch) => controller.patchTranslation(sessionId, segmentId, patch),
    addUsage: (delta) => addUsage(sessionId, delta),
    onError: (message) =>
      banners.show('translation', 'warn', `⚠ 翻訳 API エラー: ${message} — 文字起こしと保存は継続しています。`),
  });
}

async function startDummy(): Promise<void> {
  el.btnDummy.disabled = true;
  try {
    const title = `ダミー会議 ${formatDateTime(Date.now())}`;
    const { targetLanguage, skipSameLanguage } = settings;
    meetingLanguage = { targetLanguage, skipSameLanguage };
    const session = await controller.startLiveSession(title, targetLanguage);
    liveUsage.set(session.sessionId, createEmptyUsage());
    const adapter = new DummySttAdapter({ speed, onFinished: () => stopDummy() });
    stt = adapter;
    el.btnDummy.textContent = '■ 停止';
    await adapter.connect({
      singleUseToken: 'dummy',
      keyterms: settings.keyterms,
      callbacks: {
        onPartial: (p) => controller.setPartial(p),
        onCommitted: (seg) => handleCommitted(session.sessionId, seg, adapter),
        onStatusChange: setConnStatus,
        onError: (err) => banners.show('stt', 'error', `文字起こしエラー: ${err.message}`),
      },
    });
  } finally {
    el.btnDummy.disabled = false;
  }
}

function stopDummy(): void {
  stt?.disconnect();
  stt = null;
  meetingLanguage = null;
  controller.endLiveSession();
  el.btnDummy.textContent = '▶ ダミー会話再生';
  setConnStatus('idle');
}

// ------------------------------------------------------------------ モーダル・履歴

const settingsModal = initSettingsModal({
  getSettings: () => ({ ...settings, ...meetingLanguage }),
  onSave: (changes) => {
    const next: AppSettings = { ...settings, ...changes, apiKeys: { ...settings.apiKeys, ...changes.apiKeys } };
    if (meetingLanguage) {
      meetingLanguage = {
        targetLanguage: changes.targetLanguage ?? meetingLanguage.targetLanguage,
        skipSameLanguage: changes.skipSameLanguage ?? meetingLanguage.skipSameLanguage,
      };
    }
    if (changes.translationMode && changes.translationMode !== 'off') saveLastOnMode(changes.translationMode);
    setSettings(next);
  },
});

function exportSession(session: MeetingSession, format: 'json' | 'md'): void {
  if (format === 'json') downloadSessionJson(session);
  else downloadSessionMarkdown(session);
}

const historyDrawer = initHistoryDrawer({
  repo,
  beforeList: () => controller.flush(),
  currentSessionId: () => controller.storedSessionId,
  isLive: () => controller.mode === 'live',
  onOpenSession: async (sessionId) => {
    if (controller.mode === 'live') {
      if (!confirm('記録中のダミー再生を停止して、この会議を開きますか？')) return false;
      stopDummy();
    }
    const ok = await controller.openSession(sessionId);
    if (!ok) banners.show('history', 'error', '会議データが見つかりませんでした。');
    return true;
  },
  onDelete: async (sessionId) => {
    await controller.deleteSession(sessionId);
    liveUsage.delete(sessionId);
  },
  onExport: exportSession,
  onError: (message) => banners.show('history', 'error', `履歴操作に失敗しました: ${message}`),
});

// ------------------------------------------------------------------ イベント

el.btnDummy.addEventListener('click', () => {
  if (stt) stopDummy();
  else void startDummy();
});

el.dummySpeed.addEventListener('change', () => {
  speed = Number(el.dummySpeed.value) || 1;
});

el.btnTranslation.addEventListener('click', () => {
  if (!hasAnthropicKey(settings)) {
    settingsModal.open('anthropic');
    return;
  }
  if (settings.translationMode === 'off') {
    setSettings({ ...settings, translationMode: loadLastOnMode() });
  } else {
    saveLastOnMode(settings.translationMode);
    setSettings({ ...settings, translationMode: 'off' });
  }
});

for (const b of displayButtons) {
  b.addEventListener('click', () => {
    if (b.disabled) return;
    // 翻訳が実効 OFF の間は強制「原文のみ」表示中なので、保存済みの表示モードを上書きしない（ON 復帰時に元のモードへ戻す）
    if (!isTranslationEffective(settings)) return;
    const mode = oneOf(b.dataset.display, DISPLAY_MODES, settings.ui.displayMode);
    setSettings({ ...settings, ui: { ...settings.ui, displayMode: mode } });
  });
}

for (const b of fontButtons) {
  b.addEventListener('click', () => {
    const fontSize = oneOf(b.dataset.font, FONT_SIZES, settings.ui.fontSize);
    setSettings({ ...settings, ui: { ...settings.ui, fontSize } });
  });
}

el.btnFollow.addEventListener('click', () => {
  if (timeline.isFollowing) timeline.pauseFollow();
  else timeline.resumeFollow();
});

el.btnExportJson.addEventListener('click', () => {
  const s = currentSession();
  if (s) exportSession(s, 'json');
});
el.btnExportMd.addEventListener('click', () => {
  const s = currentSession();
  if (s) exportSession(s, 'md');
});
el.btnCopyMd.addEventListener('click', () => {
  const s = currentSession();
  if (!s) return;
  copySessionMarkdown(s).then(
    () => {
      el.btnCopyMd.textContent = 'コピー済';
      setTimeout(() => (el.btnCopyMd.textContent = 'MDコピー'), 1500);
    },
    () => banners.show('clipboard', 'error', 'クリップボードへのコピーに失敗しました。')
  );
});

el.btnHistory.addEventListener('click', () => void historyDrawer.open());
el.btnSettings.addEventListener('click', () => settingsModal.open());
el.btnCloseView.addEventListener('click', () => controller.close());

// 記録中、または IndexedDB への未保存データが残っている間はページ離脱を確認する
window.addEventListener('beforeunload', (e) => {
  if (controller.mode !== 'live' && !controller.hasPendingWrites()) return;
  // 未保存データの保存を進めておく（離脱がキャンセルされた場合に保存が済むように）
  void controller.flush();
  e.preventDefault();
  // 旧仕様ブラウザ向け（returnValue の設定で確認ダイアログを表示）
  e.returnValue = '';
});

// ------------------------------------------------------------------ 起動

applySettingsToUi();
timeline.reset([], EMPTY_MESSAGE);
updateSessionBar();
setConnStatus('idle');
