/**
 * エントリーポイント（Phase 1 / Step 3）
 * - 記録: 会議音声＋マイク → AudioWorklet（PCM・VAD）→ ElevenLabs Scribe v3 Live → 表示・IndexedDB 保存
 * - 翻訳: committed の発言を翻訳エンジン（Haiku 仮訳 → Opus 精製）に渡す。翻訳は保存・文字起こしと切り離して非同期に行う
 * - デモ（Phase 2 / Step 1）: 用意された会話をダミー STT で再生する。翻訳はダミーのプロバイダーで同じエンジンを動かす。
 *   API を呼ばず、IndexedDB に保存せず、費用も出さない（CLAUDE.md §4-C-3）
 * - キー未設定ならようこそ画面、設定済みならいつもの画面（Phase 2 / Step 1。§4-C-1）
 */
import './styles.css';
import type {
  AppSettings,
  ConnectionStatus,
  DisplayMode,
  MeetingSession,
  SessionUsageMetrics,
  TranslationStatus,
  UtteranceSegment,
} from './types/contracts';
import { SessionController } from './app/sessionController';
import { acquireSources, Recorder, releaseSources, type AcquiredSources } from './app/recorder';
import { claimPrimaryTab } from './app/tabLock';
import { CaptureError } from './audio/displayCapture';
import { DummySttAdapter } from './mock/dummySttAdapter';
import { demoSettings, demoTargetLanguage, MockTranslationProvider, type DemoTargetLanguage } from './mock/mockTranslation';
import {
  AUDIO_LIMITS,
  clamp,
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
import { AudioMonitorView } from './ui/audioMonitor';
import { Banners } from './ui/banners';
import { initCaptureGuide } from './ui/captureGuide';
import { byId } from './ui/dom';
import { initHistoryDrawer } from './ui/historyDrawer';
import { initKeyPanel } from './ui/keyPanel';
import { initSettingsModal } from './ui/settingsModal';
import { S } from './ui/strings';
import { initWelcome } from './ui/welcome';
import { Timeline } from './ui/timeline';
import { AnthropicTranslationProvider } from './translation/anthropicTranslationProvider';
import { sttCostUsd } from './translation/pricing';
import { TranslationEngine } from './translation/translationEngine';
import { formatDateTime, formatDuration } from './utils/format';

// ------------------------------------------------------------------ 要素

const el = {
  connStatus: byId('conn-status', HTMLSpanElement),
  btnRecord: byId('btn-record', HTMLButtonElement),
  btnMic: byId('btn-mic', HTMLButtonElement),
  btnVad: byId('btn-vad', HTMLButtonElement),
  vadSensitivity: byId('vad-sensitivity', HTMLInputElement),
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
  sessionBar: byId('session-bar', HTMLDivElement),
  timelineWrap: byId('timeline-wrap', HTMLElement),
  demoBar: byId('demo-bar', HTMLDivElement),
  demoText: byId('demo-text', HTMLSpanElement),
  demoStop: byId('demo-stop', HTMLButtonElement),
  demoSetKey: byId('demo-set-key', HTMLButtonElement),
};
const displayButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-display]'));
const fontButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-font]'));

// ------------------------------------------------------------------ 状態

let settings: AppSettings = loadSettings();
/**
 * 閲覧専用のタブか（2 つ目以降に開いたタブ。履歴の閲覧・エクスポートのみ）。
 * 主タブかどうかが確定するまでは閲覧専用として扱う。
 */
let readOnly = true;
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
/** 実音声の記録（記録中のみ） */
let recorder: Recorder | null = null;
/** 記録の開始・停止の処理中 */
let recordBusy = false;
/** 記録の停止処理中か（停止の待ちの間、開始処理の後始末でボタンが「記録停止」に戻らないようにする。再監査 Nit-1） */
let recordStopping = false;
const captureGuide = initCaptureGuide();
const audioMonitor = new AudioMonitorView();
/**
 * 会議ごとの累計使用量（sessionId → 使用量）。
 * 終了済み会議の翻訳が後から完了しても、他会議の使用量や IndexedDB を上書きしないよう会議単位で保持する。
 */
const liveUsage = new Map<string, SessionUsageMetrics>();
let speed = Number(el.dummySpeed.value) || 1;
const mockTranslator = new MockTranslationProvider(() => speed);
const anthropicTranslator = new AnthropicTranslationProvider();
/** 記録中の翻訳エンジン（記録ごとに作る） */
let recordEngine: TranslationEngine | null = null;
/** デモ再生中の翻訳エンジン */
let dummyEngine: TranslationEngine | null = null;
/** デモの表示モード（デモでは翻訳を ON にして見せる。保存済みの表示設定は変えない） */
let demoDisplayMode: DisplayMode = 'dual';

const EMPTY_MESSAGE =
  '「● 記録開始」で会議の音声を文字起こしします（「▶ デモを再生」は画面の見え方を確かめるための用意された会話です）。過去の会議は「履歴」から開けます。';

/** ElevenLabs のキーが設定済みか（未設定ならようこそ画面を出す） */
function hasElevenLabsKey(): boolean {
  return settings.apiKeys.elevenLabsApiKey.trim() !== '';
}

/** デモの翻訳先（訳文を用意した ja / en に寄せる。保存済みの設定は変えない: Step 1 監査 N-2） */
function demoTarget(): DemoTargetLanguage {
  return demoTargetLanguage(settings.targetLanguage, document.documentElement.lang);
}

/**
 * 画面の表示と翻訳に使う設定。デモの会議を表示している間は翻訳 ON・ダミーの翻訳として扱う。
 * デモでは本物のキーを渡さず、キーの欄は空にする。翻訳が使えるかは isTranslationEffective の demo 引数で判定し、
 * キーの欄に偽の値を入れない（Step 1 監査 N-1）。
 */
function viewSettings(): AppSettings {
  if (!controller.isEphemeral) return settings;
  return { ...demoSettings(settings, demoTarget()), ui: { ...settings.ui, displayMode: demoDisplayMode } };
}
const NO_AUDIO_MESSAGE =
  '共有に音声が含まれていませんでした。もう一度選び直してください。ブラウザ版の会議は「タブ」を選んで「タブの音声も共有する」を、デスクトップアプリの会議は「画面全体」を選んで「システムの音声も共有する」をオンにしてください（「ウィンドウ」を選ぶと音声を共有できない場合があります）。';

// ------------------------------------------------------------------ 設定の適用

function setSettings(next: AppSettings): void {
  settings = next;
  // 設定を保存するのは主タブだけ。閲覧専用のタブでは、このタブの表示にだけ反映する
  if (!readOnly && !saveSettings(next)) {
    banners.show('settings', 'error', '設定を localStorage に保存できませんでした。');
  }
  applySettingsToUi();
  updateView();
}

// 閲覧専用のタブは、主タブで保存された設定（API キー等）を取り込む。翻訳 ON/OFF と表示設定はこのタブの値を保つ
onSettingsSavedInOtherTab((saved) => {
  if (!readOnly) return;
  settings = { ...saved, translationMode: settings.translationMode, ui: settings.ui };
  applySettingsToUi();
  updateView();
});

/** 主タブ／閲覧専用タブに応じて、書き込みを伴う操作を有効・無効にする */
function applyTabRole(): void {
  updateRecordButtons();
  el.btnSettings.disabled = readOnly;
  const note = readOnly ? S.welcome.readOnlyNote : '';
  el.btnDummy.title = note || S.demo.buttonTitle;
  welcome.demoButton.disabled = readOnly;
  welcome.demoButton.title = note;
  welcome.setKeyButton.disabled = readOnly;
  welcome.setKeyButton.title = note;
  el.btnRecord.title = note || '会議の音声とマイクを文字起こしして記録する';
  el.btnSettings.title = note;
  applySettingsToUi();
  if (readOnly) {
    banners.show(
      'tab',
      'warn',
      'このアプリは別のタブで開かれています。このタブは閲覧専用です（履歴の閲覧・エクスポートのみ）。別のタブで記録中の会議は、開いた時点の内容です（翻訳中の発言は更新されません）。別のタブを閉じると、このタブで記録・設定ができるようになります。'
    );
  } else {
    banners.dismiss('tab');
  }
}

/** 翻訳 ON/OFF と 3 モード表示切替の連動（CLAUDE.md §4-4） */
function applySettingsToUi(): void {
  applyTranslationControls();
  for (const b of fontButtons) b.classList.toggle('active', b.dataset.font === settings.ui.fontSize);
  timeline.setFontSize(settings.ui.fontSize);

  const audio = settings.audio;
  el.btnMic.textContent = `マイク: ${audio.micEnabled ? 'ON' : 'OFF'}`;
  el.btnMic.setAttribute('aria-pressed', String(audio.micEnabled));
  el.btnVad.textContent = `無音カット: ${audio.vadEnabled ? 'ON' : 'OFF'}`;
  el.btnVad.setAttribute('aria-pressed', String(audio.vadEnabled));
  // スライダーは右ほど敏感（閾値が低い）にするため符号を反転して持つ
  el.vadSensitivity.min = String(-AUDIO_LIMITS.thresholdDb.max);
  el.vadSensitivity.max = String(-AUDIO_LIMITS.thresholdDb.min);
  el.vadSensitivity.value = String(-audio.thresholdDb);
  el.vadSensitivity.title = `無音カットの感度（発話と判定する音量: ${audio.thresholdDb} dBFS。右ほど小さな声にも反応）`;
  el.btnMic.disabled = readOnly;
  el.btnVad.disabled = readOnly;
  el.vadSensitivity.disabled = readOnly || !audio.vadEnabled;
  recorder?.updateAudioConfig(audio);
}

/**
 * 翻訳ボタン・表示モードボタン・表示モードの反映。
 * 翻訳が実質 OFF（翻訳 OFF・キー未設定）なら「原文のみ」に固定し、他の 2 モードを無効にする。
 */
function applyTranslationControls(): void {
  const demo = controller.isEphemeral;
  const view = viewSettings();
  const effective = isTranslationEffective(view, demo);
  const displayMode = effectiveDisplayMode(view, demo);

  el.btnTranslation.textContent = demo ? '翻訳: ON（デモ）' : `翻訳: ${effective ? 'ON' : 'OFF'}`;
  el.btnTranslation.setAttribute('aria-pressed', String(effective));
  el.btnTranslation.disabled = demo;
  el.btnTranslation.title = demo
    ? 'デモではダミーの翻訳を表示しています'
    : hasAnthropicKey(settings)
      ? `翻訳モード: ${settings.translationMode === 'haiku_opus' ? 'Haiku → Opus 2 段階' : settings.translationMode === 'haiku_only' ? 'Haiku 単段' : 'OFF'}`
      : 'Anthropic API キー未設定（クリックで設定を開く）';

  for (const b of displayButtons) {
    const mode = oneOf(b.dataset.display, DISPLAY_MODES, 'original_only');
    b.disabled = !effective && mode !== 'original_only';
    b.classList.toggle('active', mode === displayMode);
  }

  if (demo) {
    el.translationNote.textContent = '';
  } else if (settings.translationMode !== 'off' && !hasAnthropicKey(settings)) {
    el.translationNote.textContent = 'Anthropic キー未設定のため翻訳は無効です（原文のみ表示）';
  } else if (!effective) {
    el.translationNote.textContent = '翻訳 OFF（文字起こしのみ）';
  } else if (settings.ui.displayMode === 'original_only') {
    el.translationNote.textContent = '表示は原文のみ（翻訳処理と保存は継続中）';
  } else {
    el.translationNote.textContent = '';
  }
  timeline.setDisplayMode(displayMode);
}

/** 記録・デモのボタン状態（同時には動かさない） */
function updateRecordButtons(): void {
  el.btnRecord.disabled = readOnly || recordBusy || recordStopping || stt !== null;
  el.btnRecord.textContent = recordStopping ? '■ 停止中…' : recorder ? '■ 記録停止' : '● 記録開始';
  el.btnRecord.classList.toggle('recording', recorder !== null);
  el.btnDummy.disabled = readOnly || recordBusy || recordStopping || recorder !== null;
  welcome.demoButton.disabled = el.btnDummy.disabled || stt !== null;
}

/**
 * 状態で出し分ける（CLAUDE.md §4-C-1）: キー未設定で会議を表示していなければようこそ画面、
 * それ以外はいつもの画面。デモの会議を表示している間はデモの帯を出す。
 */
function updateView(): void {
  const showWelcome = !hasElevenLabsKey() && controller.mode === 'empty';
  welcome.setVisible(showWelcome);
  el.timelineWrap.hidden = showWelcome;
  el.sessionBar.hidden = showWelcome;

  const demo = controller.isEphemeral;
  const playing = demo && controller.mode === 'live';
  el.demoBar.hidden = !demo;
  el.demoText.textContent = playing ? S.demo.text : S.demo.ended;
  el.demoStop.hidden = !playing;
  // キー設定済みの人には「キーを設定する」は出さない
  el.demoSetKey.hidden = hasElevenLabsKey();
  applyTranslationControls();
}

// ------------------------------------------------------------------ セッション表示

function currentSession(): MeetingSession | null {
  return controller.session;
}

function updateSessionBar(): void {
  const s = currentSession();
  const mode = controller.mode;
  const demo = controller.isEphemeral;
  el.sessionTitle.textContent = s
    ? demo
      ? `${mode === 'live' ? '▶ 再生中: ' : ''}${s.title}`
      : `${mode === 'live' ? '● 記録中: ' : '📂 閲覧中: '}${s.title}`
    : 'セッションなし';
  // デモは費用の表示を出さない（API を使っていないため）
  el.sessionStats.textContent = demo
    ? `${countSegments(s?.blocks ?? [])} 発言`
    : s
    ? `${formatDateTime(s.createdAtMs)} 開始 ・ ${countSegments(s.blocks)} 発言 ・ STT ${formatDuration(s.usage.sttAudioSeconds)} ・ 推定コスト $${s.usage.estimatedCostUsd.toFixed(4)}`
    : '';
  el.btnCloseView.hidden = mode !== 'viewing';
  // デモの会話は書き出さない（保存しない会話のため）
  const noSession = !s || demo;
  el.btnExportJson.disabled = noSession;
  el.btnExportMd.disabled = noSession;
  el.btnCopyMd.disabled = noSession;
}

controller.subscribe((e) => {
  switch (e.type) {
    case 'reset':
      timeline.reset(controller.session?.blocks ?? [], EMPTY_MESSAGE);
      // 表示を作り直したので、表示の更新に失敗した知らせは不要になる
      banners.dismiss('settle');
      break;
    case 'block':
      timeline.upsertBlock(e.block, e.newSegment);
      break;
    case 'partial':
      timeline.setPartial(e.partial);
      return;
    case 'discarded':
      // 複数の会議を破棄した場合に先の通知を上書きしないよう、会議ごとに別のバナーにする
      banners.show(
        `discarded:${e.sessionId}`,
        'warn',
        `「${e.title}」の保存先が IndexedDB から消えていたため、未保存の発言 ${e.segmentCount} 件を保存できませんでした。この会議を表示中であれば、画面上部の JSON / MD からエクスポートできます。`
      );
      return;
    case 'mode':
    case 'usage':
      break;
  }
  if (e.type === 'reset' || e.type === 'mode') updateView();
  updateSessionBar();
});

// ------------------------------------------------------------------ デモ（Phase 2 / Step 1。保存しない）

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  idle: '○ 待機中',
  connecting: '◌ 接続中…',
  connected: '● 文字起こし中',
  reconnecting: '◌ 再接続中…',
  error: '× エラー',
};

function setConnStatus(status: ConnectionStatus, detail?: string): void {
  let label = STATUS_LABEL[status];
  if (status === 'connected' && stt) label = '● 再生中（デモ）';
  // 記録中の idle は、無音が続いて切断され、次の発話を待っている状態
  else if (status === 'idle' && recorder) label = '○ 無音待機中';
  el.connStatus.textContent = label;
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
    // 推定コストは呼び出し側が算出した差分を足す（Haiku のキャッシュ読み込みなど、トークン数の欄だけでは算出できないため）
    estimatedCostUsd: current.estimatedCostUsd + (delta.estimatedCostUsd ?? 0),
  };
  liveUsage.set(sessionId, next);
  controller.updateUsage(sessionId, next);
}

/** 翻訳エラーの警告（記録・デモの開始時に消す） */
const TRANSLATION_BANNERS = ['tr-draft', 'tr-refine'];

/** 翻訳エンジンを作る。結果は会議（sessionId）に書き込む。失敗は警告を出すだけで、文字起こしと保存は止めない（CLAUDE.md §3-3） */
function createEngine(sessionId: string, kind: 'anthropic' | 'mock'): TranslationEngine {
  // 翻訳が成功しても警告は自動では消さない（訳文のない発言があったことを残す。× で閉じるか、次の記録・デモの開始で消える）
  const showError = (key: string, label: string) => (message: string): void =>
    banners.show(key, 'warn', `⚠ ${label}: ${message} — 文字起こしと保存は継続しています（失敗した発言は原文のみ、または仮訳のまま保存されます）。`);
  // デモ（mock）はいつもデモ用の設定（キーは空）で翻訳し、使用量・費用を数えない。
  // viewSettings は渡さない: デモを閉じたあとに残った処理が本物の設定（キー・翻訳先）を読まないように（Step 1 の再監査 N-b）
  const getSettings = kind === 'anthropic' ? (): AppSettings => settings : (): AppSettings => demoSettings(settings, demoTarget());
  return new TranslationEngine(
    kind === 'anthropic' ? anthropicTranslator : mockTranslator,
    getSettings,
    {
      patch: (segmentId, patch) => controller.patchTranslation(sessionId, segmentId, patch),
      addUsage: (delta) => {
        if (kind === 'anthropic') addUsage(sessionId, delta);
      },
      onDraftError: showError('tr-draft', '翻訳（Haiku 仮訳）のエラー'),
      onRefineError: showError('tr-refine', '翻訳の精製（Opus）のエラー'),
    },
    // ダミーの翻訳はキーを使わない（デモの設定のキーの欄は空）
    { keyless: kind === 'mock' }
  );
}

/**
 * committed 発話の処理: ① 翻訳要否を決めて即時表示・保存 → ② 必要なら翻訳エンジンへ渡す（非同期）。
 * 翻訳の成否は ① に影響しない（CLAUDE.md §3-3）。partial ではここを通らない（§4-5）。
 */
function handleCommitted(segment: UtteranceSegment, engine: TranslationEngine): void {
  // デモの会議では翻訳 ON として扱う（viewSettings）。実音声の送信秒数は Recorder が送信量から別途加算する
  const view = viewSettings();
  let status: TranslationStatus = 'off';
  if (isTranslationEffective(view, controller.isEphemeral)) {
    status = view.skipSameLanguage && segment.detectedLanguage === view.targetLanguage ? 'skipped' : 'draft_pending';
  }
  segment.translationStatus = status;
  controller.commitSegment(segment);
  engine.onCommitted(segment, status === 'draft_pending');
}

async function startDummy(): Promise<void> {
  if (readOnly || recorder || recordBusy) return;
  el.btnDummy.disabled = true;
  el.btnRecord.disabled = true;
  try {
    // デモの会話は保存しない（IndexedDB を使わない会議として始める。CLAUDE.md §4-C-3）
    demoDisplayMode = 'dual';
    const session = controller.startEphemeralSession(S.demo.sessionTitle, demoTarget());
    for (const key of TRANSLATION_BANNERS) banners.dismiss(key);
    const engine = createEngine(session.sessionId, 'mock');
    dummyEngine = engine;
    const adapter = new DummySttAdapter({ speed, onFinished: () => stopDummy() });
    stt = adapter;
    el.btnDummy.textContent = S.demo.buttonPlaying;
    await adapter.connect({
      singleUseToken: 'dummy',
      keyterms: settings.keyterms,
      callbacks: {
        onPartial: (p) => controller.setPartial(p),
        onCommitted: (seg) => handleCommitted(seg, engine),
        onStatusChange: setConnStatus,
        onError: (err) => banners.show('stt', 'error', `文字起こしエラー: ${err.message}`),
      },
    });
  } catch (e) {
    // 想定外の失敗（会議の作成は IndexedDB が失敗しても続けるため、通常は起きない）。
    // 始めかけた再生を止め、理由を知らせる（Step 4 エラーハンドリング点検）
    if (stt || dummyEngine) stopDummy();
    banners.show('rec-start', 'error', `デモを開始できませんでした: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    updateRecordButtons();
  }
}

function stopDummy(): void {
  stt?.disconnect();
  stt = null;
  // ためている精製をすぐ送る（停止後に届いた翻訳も、元の会議に保存される）
  dummyEngine?.flush();
  dummyEngine = null;
  controller.endLiveSession();
  el.btnDummy.textContent = S.demo.buttonIdle;
  setConnStatus('idle');
  updateRecordButtons();
}

// ------------------------------------------------------------------ 記録（Step 2: 実音声 → Scribe v3 Live）

/**
 * 案内を表示して会議音声とマイクを取得する。音声トラックがなければ再選択ガイドを出して繰り返す。
 * キャンセルされたら null。
 */
async function chooseSources(): Promise<AcquiredSources | null> {
  let error: string | undefined;
  for (;;) {
    if (error || !captureGuide.skipped) {
      if (!(await captureGuide.open(error))) return null;
    }
    try {
      return await acquireSources(settings.audio);
    } catch (e) {
      if (!(e instanceof CaptureError)) throw e;
      if (e.kind === 'cancelled') return null;
      if (e.kind === 'no_audio') {
        error = NO_AUDIO_MESSAGE;
        continue;
      }
      banners.show('rec-capture', 'error', e.message);
      return null;
    }
  }
}

function showRecWarning(key: string, message: string | null): void {
  if (message) banners.show(`rec-${key}`, 'warn', message);
  else banners.dismiss(`rec-${key}`);
}

async function startRecording(): Promise<void> {
  if (readOnly || recorder || recordBusy || stt) return;
  if (!settings.apiKeys.elevenLabsApiKey.trim()) {
    keyPanel.open();
    return;
  }
  recordBusy = true;
  updateRecordButtons();
  try {
    const sources = await chooseSources();
    if (!sources) return;
    for (const key of ['rec-start', 'rec-capture', 'rec-ended', 'rec-stt-buffer', 'rec-stt-discarded', ...TRANSLATION_BANNERS]) banners.dismiss(key);

    let session: MeetingSession;
    try {
      session = await controller.startLiveSession(`会議 ${formatDateTime(Date.now())}`, settings.targetLanguage);
    } catch (e) {
      releaseSources(sources);
      throw e;
    }
    const sessionId = session.sessionId;
    liveUsage.set(sessionId, createEmptyUsage());
    const engine = createEngine(sessionId, 'anthropic');
    recordEngine = engine;
    // keyterm prompting の追加料金は、記録の開始時に用語集を送ったかで決まる（§2.8）
    const withKeyterms = settings.keyterms.length > 0;
    const rec = new Recorder(
      sources,
      { getApiKey: () => settings.apiKeys.elevenLabsApiKey, keyterms: [...settings.keyterms], audio: settings.audio },
      {
        onPartial: (p) => controller.setPartial(p),
        onCommitted: (seg) => handleCommitted(seg, engine),
        onStatus: setConnStatus,
        onMonitor: (m) => audioMonitor.update(m, recorder !== null),
        onAudioSeconds: (seconds) =>
          addUsage(sessionId, { sttAudioSeconds: seconds, estimatedCostUsd: sttCostUsd(seconds, withKeyterms) }),
        // 音声を捨てた警告は記録の終了後も残るため、どの記録についての警告かを文の頭に付ける（再々監査 N-e）
        onWarning: (key, message) =>
          showRecWarning(key, message && (key === 'stt-buffer' || key === 'stt-discarded') ? `「${session.title}」: ${message}` : message),
        onEnded: (reason) => {
          finishRecording(rec);
          banners.show('rec-ended', 'warn', reason);
        },
      }
    );
    recorder = rec;
    updateRecordButtons();
    try {
      await rec.start();
    } catch (e) {
      // 開始に失敗（キーの拒否など）。Recorder は停止済み。発言のない会議は履歴に残さない
      const message = e instanceof Error ? e.message : String(e);
      const storedId = controller.storedSessionId;
      const empty = countSegments(controller.session?.blocks ?? []) === 0;
      finishRecording(rec);
      setConnStatus('error', message);
      banners.show('rec-start', 'error', `文字起こしを開始できませんでした: ${message}`);
      if (empty && storedId) await controller.deleteSession(storedId).catch(() => undefined);
    }
  } catch (e) {
    banners.show('rec-start', 'error', `記録を開始できませんでした: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    recordBusy = false;
    updateRecordButtons();
  }
}

/** 記録の後始末（Recorder の停止が済んでから呼ぶ） */
function finishRecording(rec: Recorder): void {
  if (recorder !== rec) return;
  recorder = null;
  // ためている精製をすぐ送る（停止後に届いた翻訳も、元の会議に保存される）
  recordEngine?.flush();
  recordEngine = null;
  controller.endLiveSession();
  setConnStatus('idle');
  // 音声を捨てた警告（rec-stt-buffer・rec-stt-discarded）は記録に欠けがあることを示すため残す（再監査 Nit-5）
  banners.dismiss('rec-mic');
  audioMonitor.update({ tabLevel: 0, micLevel: 0, isSpeechActive: false, hasTabAudioTrack: false }, false);
  updateRecordButtons();
}

/** 最後の発言の確定を待ってから記録を止める */
async function stopRecording(): Promise<void> {
  const rec = recorder;
  if (!rec) return;
  recordStopping = true;
  updateRecordButtons();
  try {
    await rec.stop();
  } finally {
    recordStopping = false;
    finishRecording(rec);
    updateRecordButtons();
  }
}

// ------------------------------------------------------------------ モーダル・履歴

const settingsModal = initSettingsModal({
  getSettings: () => settings,
  onSave: (next) => {
    if (next.translationMode !== 'off') saveLastOnMode(next.translationMode);
    setSettings(next);
  },
});

function exportSession(session: MeetingSession, format: 'json' | 'md'): void {
  if (format === 'json') downloadSessionJson(session);
  else downloadSessionMarkdown(session);
}

/** 閲覧中の会議の翻訳中の発言を「中断」として表示し直す。失敗しても reject を残さず、バナーで知らせる */
function settleShownTranslations(): void {
  controller.settleShownTranslations().catch((e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    banners.show('settle', 'error', `翻訳状態の表示の更新に失敗しました。「閲覧を閉じる」を押してから、履歴でこの会議を開き直してください: ${message}`);
  });
}

const historyDrawer = initHistoryDrawer({
  repo,
  beforeList: () => controller.flush(),
  // 閲覧専用のタブでは、主タブで記録中の会議の翻訳を「中断」と誤って扱わないよう、翻訳中のまま読み込む
  loadSession: (sessionId) => controller.loadSession(sessionId, !readOnly),
  currentSessionId: () => controller.storedSessionId,
  isLive: () => controller.mode === 'live',
  canDelete: () => !readOnly,
  onOpenSession: async (sessionId) => {
    if (controller.mode === 'live') {
      if (!confirm(recorder ? '記録を停止して、この会議を開きますか？' : 'デモを止めて、この会議を開きますか？')) {
        return false;
      }
      if (recorder) await stopRecording();
      else stopDummy();
    }
    const settleInterrupted = !readOnly;
    const ok = await controller.openSession(sessionId, settleInterrupted);
    if (!ok) banners.show('history', 'error', '会議データが見つかりませんでした。');
    // 閲覧専用として開いている間に主タブへ切り替わった場合は、完了しなくなった翻訳を「中断」として扱い直す
    else if (!settleInterrupted && !readOnly) settleShownTranslations();
    return true;
  },
  onDelete: async (sessionId) => {
    await controller.deleteSession(sessionId);
    liveUsage.delete(sessionId);
  },
  onExport: exportSession,
  onError: (message) => banners.show('history', 'error', `履歴操作に失敗しました: ${message}`),
});

const keyPanel = initKeyPanel({
  getKeys: () => ({ ...settings.apiKeys }),
  onSave: (keys) => {
    if (readOnly) return false;
    const addedTranslationKey = !hasAnthropicKey(settings) && keys.anthropicApiKey !== '';
    const next: AppSettings = {
      ...settings,
      apiKeys: { elevenLabsApiKey: keys.elevenLabsApiKey, anthropicApiKey: keys.anthropicApiKey },
      // 翻訳のキーを新しく入れたら翻訳を ON にする（入れたのに訳が出ない、を避ける）
      translationMode: addedTranslationKey && settings.translationMode === 'off' ? loadLastOnMode() : settings.translationMode,
    };
    if (!saveSettings(next)) return false;
    settings = next;
    applySettingsToUi();
    updateView();
    return true;
  },
});

const welcome = initWelcome({
  onSetKey: () => {
    if (!readOnly) keyPanel.open();
  },
  onDemo: () => {
    if (!readOnly && !stt) void startDummy();
  },
});

/** デモを止めて、キーの設定パネルを開く */
function demoToKeyPanel(): void {
  if (stt) stopDummy();
  if (controller.isEphemeral) controller.close();
  if (!readOnly) keyPanel.open();
}

// ------------------------------------------------------------------ イベント

el.demoStop.textContent = S.demo.stop;
el.demoSetKey.textContent = S.demo.setKey;
el.demoStop.addEventListener('click', () => {
  if (stt) stopDummy();
});
el.demoSetKey.addEventListener('click', demoToKeyPanel);

el.btnDummy.addEventListener('click', () => {
  if (readOnly) return;
  if (stt) stopDummy();
  else void startDummy();
});

el.btnRecord.addEventListener('click', () => {
  if (readOnly || recordBusy || recordStopping) return;
  if (recorder) void stopRecording();
  else void startRecording();
});

el.btnMic.addEventListener('click', () => {
  if (readOnly) return;
  setSettings({ ...settings, audio: { ...settings.audio, micEnabled: !settings.audio.micEnabled } });
});

el.btnVad.addEventListener('click', () => {
  if (readOnly) return;
  setSettings({ ...settings, audio: { ...settings.audio, vadEnabled: !settings.audio.vadEnabled } });
});

el.vadSensitivity.addEventListener('change', () => {
  if (readOnly) return;
  const thresholdDb = clamp(-Number(el.vadSensitivity.value), AUDIO_LIMITS.thresholdDb);
  setSettings({ ...settings, audio: { ...settings.audio, thresholdDb } });
});

el.dummySpeed.addEventListener('change', () => {
  speed = Number(el.dummySpeed.value) || 1;
});

el.btnTranslation.addEventListener('click', () => {
  if (el.btnTranslation.disabled) return;
  if (!hasAnthropicKey(settings)) {
    if (!readOnly) settingsModal.open('anthropic');
    return;
  }
  if (settings.translationMode === 'off') {
    setSettings({ ...settings, translationMode: loadLastOnMode() });
  } else {
    if (!readOnly) saveLastOnMode(settings.translationMode);
    setSettings({ ...settings, translationMode: 'off' });
  }
});

for (const b of displayButtons) {
  b.addEventListener('click', () => {
    if (b.disabled) return;
    // 翻訳が実効 OFF の間は強制「原文のみ」表示中なので、保存済みの表示モードを上書きしない（ON 復帰時に元のモードへ戻す）
    if (controller.isEphemeral) {
      demoDisplayMode = oneOf(b.dataset.display, DISPLAY_MODES, demoDisplayMode);
      applyTranslationControls();
      return;
    }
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
el.btnSettings.addEventListener('click', () => {
  if (!readOnly) settingsModal.open();
});
el.btnCloseView.addEventListener('click', () => controller.close());

// 記録中、または IndexedDB への未保存データが残っている間はページ離脱を確認する
window.addEventListener('beforeunload', (e) => {
  // デモは保存しないため、再生中でも確認しない
  if ((controller.mode !== 'live' || controller.isEphemeral) && !controller.hasPendingWrites()) return;
  // 未保存データの保存を進めておく（離脱がキャンセルされた場合に保存が済むように）
  void controller.flush();
  e.preventDefault();
  // 旧仕様ブラウザ向け（returnValue の設定で確認ダイアログを表示）
  e.returnValue = '';
});

// 想定外の失敗の受け皿（Step 4）。各処理は自分で失敗を扱うが、取りこぼした場合も黙って失敗させず、バナーで知らせる。
// 文字起こし・保存は止めない。内容はログに出さない（API キー・発言を含みうるため: CLAUDE.md §3-1）
window.addEventListener('unhandledrejection', (e) => {
  const reason: unknown = e.reason;
  banners.show('unexpected', 'error', `予期しないエラーが発生しました: ${reason instanceof Error ? reason.message : String(reason)}`);
});

// ------------------------------------------------------------------ 起動

applySettingsToUi();
timeline.reset([], EMPTY_MESSAGE);
updateView();
updateSessionBar();
setConnStatus('idle');
updateRecordButtons();
el.btnSettings.disabled = true;
welcome.setKeyButton.disabled = true;
void claimPrimaryTab(() => {
  // 主タブが閉じられて、このタブが主タブになった。閲覧専用の間に保存された設定を読み込み直す
  readOnly = false;
  settings = loadSettings();
  applySettingsToUi();
  updateView();
  applyTabRole();
  // 翻訳していた主タブが閉じられたため、閲覧中の会議の翻訳中の発言は完了しない。「中断」として表示し直す
  settleShownTranslations();
}).then((primary) => {
  // 待機中にすでに主タブへ切り替わっていた場合は、閲覧専用に戻さない
  if (primary) readOnly = false;
  applyTabRole();
});
