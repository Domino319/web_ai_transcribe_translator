/**
 * エントリーポイント
 * - 記録: 会議音声＋マイク → AudioWorklet（PCM・VAD）→ ElevenLabs Scribe v3 Live → 表示・IndexedDB 保存
 * - 翻訳: committed の発言を翻訳エンジン（Haiku 仮訳 → Opus 精製）に渡す。翻訳は保存・文字起こしと切り離して非同期に行う
 * - デモ（Phase 2 / Step 1）: 用意された会話をダミー STT で再生する。翻訳はダミーのプロバイダーで同じエンジンを動かす。
 *   API を呼ばず、IndexedDB に保存せず、費用も出さない（CLAUDE.md §4-C-3）
 * - 状態で出し分ける（§4-C-1）: キー未設定ならようこそ画面、設定済みで会議を表示していなければ記録の前の画面、
 *   会議を表示していれば記録の表示（Phase 2 / Step 1・2）
 * - いつもの画面（Phase 2 / Step 2。UX 案の画面 3〜8・11）: 整理したヘッダー、会議の情報の行（タイトルの変更）、
 *   設定・履歴・音声の選び方はページの上に開くパネル、困ったときの帯、記録できない端末では閲覧と書き出しだけ
 */
import './styles.css';
import type {
  AppSettings,
  ConnectionStatus,
  DisplayMode,
  MeetingSession,
  RecordingPause,
  SessionUsageMetrics,
  TranslationProviderAdapter,
  TranslationStatus,
  UtteranceSegment,
} from './types/contracts';
import { buildFileSession } from './app/fileSession';
import { planTranslation, type TranslationPlan } from './app/sessionTranslation';
import { SessionController } from './app/sessionController';
import { acquireSources, Recorder, releaseSources, type AcquiredSources } from './app/recorder';
import { claimPrimaryTab } from './app/tabLock';
import { WorkletLoadError } from './audio/audioPipeline';
import { CaptureError } from './audio/displayCapture';
import { demoScript } from './mock/dummyScript';
import { DummySttAdapter } from './mock/dummySttAdapter';
import { demoSettings, demoTargetLanguage, MockTranslationProvider, translationSettingsReader, type DemoTargetLanguage } from './mock/mockTranslation';
import {
  DISPLAY_MODES,
  effectiveDisplayMode,
  FONT_SIZES,
  effectiveTranslationMode,
  hasTranslationKey,
  usableTranslationProvider,
  hasSavedSettings,
  isTranslationEffective,
  loadLastOnMode,
  loadSettings,
  oneOf,
  onSettingsSavedInOtherTab,
  saveLastOnMode,
  saveSettings,
  withUiLanguage,
} from './settings/settingsStore';
import { copySessionMarkdown, downloadAllSessionsJson, downloadSessionJson, downloadSessionMarkdown } from './storage/exporters';
import { createEmptyUsage, IndexedDbSessionRepository } from './storage/indexedDbSessionRepository';
import { countSegments, hasTranslationText } from './storage/sessionBlocks';
import { FileTranscribeCancelled, FileTranscribeError, transcribeFile, usableKeyterms } from './stt/fileTranscriber';
import { AudioMonitorView } from './ui/audioMonitor';
import { Banners } from './ui/banners';
import { initCaptureGuide } from './ui/captureGuide';
import { byId } from './ui/dom';
import { initFileImport, type FileImportFailure } from './ui/fileImport';
import { initHistoryDrawer } from './ui/historyDrawer';
import { languageName } from './ui/historyFormat';
import { initKeyPanel } from './ui/keyPanel';
import { initMenu } from './ui/menu';
import { initReady } from './ui/ready';
import { initSessionTranslate, type SessionTranslateResult } from './ui/sessionTranslate';
import { initSettingsModal } from './ui/settingsModal';
import { LINKS, S, UI_LANG } from './ui/strings';
import { initWelcome } from './ui/welcome';
import { Timeline } from './ui/timeline';
import { AnthropicTranslationProvider } from './translation/anthropicTranslationProvider';
import { GeminiTranslationProvider } from './translation/geminiTranslationProvider';
import { BrowserTranslationProvider, type TranslatorPair } from './translation/browserTranslationProvider';
import { BATCH_MODELS, estimateBatchCostUsd, translateBatches } from './translation/batchTranslator';
import { sttCostUsd, sttFileCostUsd } from './translation/pricing';
import { TranslationEngine } from './translation/translationEngine';
import { formatDateTime, formatDuration, sessionClock } from './utils/format';
import { browserLanguages, resolveUiLanguage } from './settings/uiLanguage';

// ------------------------------------------------------------------ 要素

const el = {
  connStatus: byId('conn-status', HTMLSpanElement),
  recElapsed: byId('rec-elapsed', HTMLSpanElement),
  btnRecord: byId('btn-record', HTMLButtonElement),
  btnPause: byId('btn-pause', HTMLButtonElement),
  audioGroup: byId('audio-group', HTMLDivElement),
  btnMic: byId('btn-mic', HTMLButtonElement),
  dummySpeed: byId('dummy-speed', HTMLSelectElement),
  btnTranslation: byId('btn-translation', HTMLButtonElement),
  btnFollow: byId('btn-follow', HTMLButtonElement),
  btnExportMenu: byId('btn-export-menu', HTMLButtonElement),
  exportMenu: byId('export-menu', HTMLDivElement),
  btnExportJson: byId('btn-export-json', HTMLButtonElement),
  btnExportMd: byId('btn-export-md', HTMLButtonElement),
  btnCopyMd: byId('btn-copy-md', HTMLButtonElement),
  btnViewMenu: byId('btn-view-menu', HTMLButtonElement),
  viewMenu: byId('view-menu', HTMLDivElement),
  viewFontLabel: byId('view-font-label', HTMLSpanElement),
  btnHistory: byId('btn-history', HTMLButtonElement),
  btnSettings: byId('btn-settings', HTMLButtonElement),
  sessionBadge: byId('session-badge', HTMLSpanElement),
  sessionTitle: byId('session-title', HTMLButtonElement),
  sessionTitleInput: byId('session-title-input', HTMLInputElement),
  sessionStats: byId('session-stats', HTMLSpanElement),
  translationNote: byId('translation-note', HTMLSpanElement),
  btnTranslateSession: byId('btn-translate-session', HTMLButtonElement),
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
  demoBadge: byId('demo-badge', HTMLSpanElement),
  meters: byId('meters', HTMLSpanElement),
  meterLabelTab: byId('meter-label-tab', HTMLSpanElement),
  meterLabelMic: byId('meter-label-mic', HTMLSpanElement),
  vadLamp: byId('vad-lamp', HTMLSpanElement),
  displayGroup: byId('display-group', HTMLDivElement),
  colHeadOrig: byId('col-head-orig', HTMLDivElement),
  colHeadTrans: byId('col-head-trans', HTMLDivElement),
};
const displayButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-display]'));
const fontButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-font]'));

/** 文言は src/ui/strings.ts から入れる（CLAUDE.md §6）。ページの言語も表示の言語にする（Phase 2 / Step 6） */
function applyStaticText(): void {
  document.documentElement.lang = UI_LANG;
  document.title = S.pageTitle;
  el.meters.title = S.header.metersTitle;
  el.meterLabelTab.textContent = S.header.meterMeeting;
  el.meterLabelMic.textContent = S.header.meterMic;
  el.vadLamp.title = S.header.vadLampTitle;
  el.displayGroup.setAttribute('aria-label', S.header.displayModeGroup);
  for (const b of displayButtons) b.textContent = S.header.displayModes[oneOf(b.dataset.display, DISPLAY_MODES, 'original_only')];
  el.btnFollow.title = S.header.followTitle;
  el.btnFollow.textContent = S.header.follow;
  el.demoBadge.textContent = S.demo.label;
  el.colHeadOrig.textContent = S.timeline.colOriginal;
  el.colHeadTrans.textContent = S.timeline.colTranslation;
  el.newBadge.textContent = S.timeline.newBadge;
  el.btnExportMenu.textContent = S.header.exportMenu;
  el.btnExportMd.textContent = S.header.exportMd;
  el.btnCopyMd.textContent = S.header.copyMd;
  el.btnExportJson.textContent = S.header.exportJson;
  el.btnViewMenu.textContent = S.header.viewMenu;
  el.viewFontLabel.textContent = S.header.fontSize;
  for (const b of fontButtons) b.textContent = S.header.fontLabels[oneOf(b.dataset.font, FONT_SIZES, 'md')];
  el.btnHistory.textContent = S.header.history;
  el.btnSettings.textContent = S.header.settings;
  el.recElapsed.title = S.header.elapsedTitle;
  el.dummySpeed.title = S.demo.speed;
  el.dummySpeed.setAttribute('aria-label', S.demo.speed);
  el.demoStop.textContent = S.demo.stop;
  el.demoSetKey.textContent = S.demo.setKey;
  el.sessionTitle.title = S.sessionBar.renameTitle;
  el.sessionTitleInput.setAttribute('aria-label', S.sessionBar.renameLabel);
  el.btnTranslateSession.title = S.sessionBar.translateTitle;
  el.btnCloseView.textContent = S.sessionBar.closeView;
  el.audioGroup.setAttribute('aria-label', S.header.audioGroup);
  el.btnMic.title = S.header.micTitle;
}
applyStaticText();

// ------------------------------------------------------------------ 状態

/**
 * この端末・ブラウザで記録できるか（会議の音声を取る getDisplayMedia があるか）。
 * スマートフォンのブラウザにはないため、音声ファイルの文字起こし・閲覧・書き出しだけにする（UX 案の画面 11。Phase 2 / Step 8-B）
 */
const canRecord = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
document.body.classList.toggle('cannot-record', !canRecord);

let settings: AppSettings = loadSettings();
/**
 * 閲覧専用のタブか（2 つ目以降に開いたタブ。履歴の閲覧・エクスポートのみ）。
 * 主タブかどうかが確定するまでは閲覧専用として扱う。
 */
let readOnly = true;
const banners = new Banners(el.banners);
/** 保存先の更新が、ほかのタブの古い版のアプリに止められている */
let storageBlocked = false;
/**
 * 記録の開始で会議の作成を待ちきれず、まだ終わっていない（onblocked が届かない場合の代わり。Step 2 再々監査）。
 * 作成が終わったら、または onBlocked(false) で false にする
 */
let createStalled = false;
/**
 * 止められている・作成を待ちきれない間は、赤い帯で知らせる（記録が保存されない問題: §4-C-4。Step 2 監査 W-1）。
 * どちらも同じ帯（storage-blocked）にして二重に出さず、文は分かっていることに合わせて選ぶ:
 * onblocked が届いていれば「ほかのタブの古い版」と言い切り、待ちきれなかっただけなら言い切らない。
 * 閲覧専用のタブは記録しないので、履歴を読み込めないことを書く（Step 2 再監査 N-α）
 */
function showStorageBlocked(): void {
  if (readOnly) {
    if (storageBlocked) banners.show('storage-blocked', 'error', S.banners.storageBlockedReadOnlyBody, { title: S.banners.storageBlockedReadOnlyTitle });
  } else if (storageBlocked) {
    banners.show('storage-blocked', 'error', S.banners.storageBlockedBody, { title: S.banners.storageBlockedTitle });
  } else if (createStalled) {
    banners.show('storage-blocked', 'error', S.banners.storageStalledBody, { title: S.banners.storageStalledTitle });
  }
}
/**
 * 止められている・待ちきれないのどちらでもなくなったら、帯を閉じる（片方だけの解除では閉じない）。
 * 解除の知らせで、閉じられた帯を出し直さない
 */
function clearStorageBlockedIfResolved(): void {
  if (!storageBlocked && !createStalled) banners.dismiss('storage-blocked');
}
const repo = new IndexedDbSessionRepository({
  onBlocked: (blocked) => {
    storageBlocked = blocked;
    if (blocked) {
      showStorageBlocked();
      return;
    }
    // 止めていたタブが閉じたら、待っていた作成もすぐ続くので、待ちきれない知らせも合わせて閉じる
    createStalled = false;
    clearStorageBlockedIfResolved();
  },
});
const controller = new SessionController(repo, (e) => {
  if (!e) {
    banners.dismiss('storage');
    return;
  }
  banners.show('storage', 'error', S.banners.storageBody(e.message), { title: S.banners.storageTitle });
});
const timeline = new Timeline(
  el.timeline,
  el.timelineList,
  el.newBadge,
  (following) => {
    el.btnFollow.textContent = following ? S.header.follow : S.header.resume;
    el.btnFollow.classList.toggle('active', !following);
  },
  {
    // 話者名の変更（Phase 2 / Step 7-A）。閲覧専用のタブでは変えない。デモは表示だけ変える（保存しない）
    canEdit: () => !readOnly && controller.session !== null,
    onRename: (speakerId, name) => {
      controller.renameSpeaker(speakerId, name).catch((e: unknown) => {
        banners.show('rename-speaker', 'error', S.sessionBar.speakerRenameFailed(e instanceof Error ? e.message : String(e)), {
          title: S.banners.storageTitle,
        });
      });
    },
  }
);

let stt: DummySttAdapter | null = null;
/** 実音声の記録（記録中のみ） */
let recorder: Recorder | null = null;
/** 記録の開始・停止の処理中 */
let recordBusy = false;
/** 記録の停止処理中か（停止の待ちの間、開始処理の後始末でボタンが「記録停止」に戻らないようにする。再監査 Nit-1） */
let recordStopping = false;
/** 一時停止・再開の処理中（Phase 2 / Step 6.5） */
/**
 * 一時停止・再開の処理中（Phase 2 / Step 6.5）。どの記録についての処理かを持つ（再開の途中で停止し、次の記録を始めても、
 * 古い記録の処理中の印で新しい記録のボタンを止めない。Gemini の監査 W-2）
 */
let pauseOp: { rec: Recorder; kind: 'pausing' | 'resuming' } | null = null;
const isPausingNow = (): boolean => pauseOp !== null && pauseOp.rec === recorder && pauseOp.kind === 'pausing';
const isResumingNow = (): boolean => pauseOp !== null && pauseOp.rec === recorder && pauseOp.kind === 'resuming';
/** 一時停止した時刻（一時停止中だけ。再開に失敗しても、一時停止はこの時刻から続いている） */
let pauseStartedAtMs: number | null = null;
/**
 * 再開を押してから、まだ会議に足していない一時停止の区間。再開できたとき、または再開のあとの最初の発言の確定の前に足す
 * （区間のあとの発言を、区間の前のブロックに結合しないため）。再開に失敗したら捨てる（一時停止は続いている）
 */
let pendingPause: RecordingPause | null = null;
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
const geminiTranslator = new GeminiTranslationProvider();
const browserTranslator = new BrowserTranslationProvider();
/** 記録中の翻訳エンジン（記録ごとに作る） */
let recordEngine: TranslationEngine | null = null;
/** デモ再生中の翻訳エンジン */
let dummyEngine: TranslationEngine | null = null;
/** デモの表示モード（デモでは翻訳を ON にして見せる。保存済みの表示設定は変えない） */
let demoDisplayMode: DisplayMode = 'dual';
/**
 * 翻訳が OFF のとき・音声ファイルの会議で、保存した訳を見るための表示モード（Phase 2 / Step 8-C）。
 * 見るだけなので料金はかからず、保存済みの設定も変えない。会議を開くたびに設定の表示モードに戻す
 */
let savedDisplayMode: DisplayMode = 'dual';
/** 記録の経過時間の表示を更新するタイマー（記録中のみ） */
let elapsedTimer: ReturnType<typeof setInterval> | null = null;

/** ElevenLabs のキーが設定済みか（未設定ならようこそ画面を出す） */
function hasElevenLabsKey(): boolean {
  return settings.apiKeys.elevenLabsApiKey.trim() !== '';
}

/** デモの翻訳先（訳文を用意した ja / en に寄せる。保存済みの設定は変えない: Step 1 監査 N-2） */
function demoTarget(): DemoTargetLanguage {
  return demoTargetLanguage(settings.targetLanguage, UI_LANG);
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

// ------------------------------------------------------------------ 設定の適用

function setSettings(next: AppSettings): void {
  // 設定を保存するのは主タブだけ。閲覧専用のタブでは、このタブの表示にだけ反映する
  if (!readOnly && !saveSettings(next)) {
    banners.show('settings', 'error', S.settings.saveFailed, { title: S.banners.settingsTitle });
  }
  applySettings(next);
}

/** 保存せずに、設定を画面に反映する（保存は呼び出し側で済ませたとき） */
function applySettings(next: AppSettings): void {
  settings = next;
  applySettingsToUi();
  updateView();
  // 翻訳先を変えると「この会議を翻訳」のボタンも変わる（Phase 2 / Step 8-C）
  updateSessionBar();
}

// 閲覧専用のタブは、主タブで保存された設定（API キー等）を取り込む。翻訳 ON/OFF と表示設定はこのタブの値を保つ
onSettingsSavedInOtherTab((saved) => {
  if (!readOnly) return;
  settings = { ...saved, translationMode: settings.translationMode, ui: settings.ui };
  applySettingsToUi();
  updateView();
});

/** applyTabRole で最後に反映したタブの役目（まだ反映していなければ null） */
let appliedReadOnly: boolean | null = null;

/** 主タブ／閲覧専用タブに応じて、書き込みを伴う操作を有効・無効にする */
function applyTabRole(): void {
  updateRecordButtons();
  el.btnSettings.disabled = readOnly;
  const note = readOnly ? S.welcome.readOnlyNote : '';
  welcome.setKeyButton.disabled = readOnly;
  welcome.setKeyButton.title = note;
  welcome.languageSelect.disabled = readOnly;
  welcome.languageSelect.title = note;
  timeline.setSpeakerEditable(!readOnly);
  el.btnSettings.title = note;
  applySettingsToUi();
  updateView();
  if (readOnly) {
    banners.show('tab', 'info', S.banners.readOnlyBody, { title: S.banners.readOnlyTitle });
  } else {
    banners.dismiss('tab');
  }
  // 閲覧専用から主タブに変わったら、止められている間は記録の帯を出す。閲覧専用のタブで閉じた「履歴を読み込めません」とは
  // 中身が違うので、閉じられていても出し直す（Step 2 再々監査 Nit-1）。役目が変わらないときは、閉じられた帯を出し直さない
  const becamePrimary = !readOnly && appliedReadOnly !== false;
  appliedReadOnly = readOnly;
  if (storageBlocked && (becamePrimary || banners.has('storage-blocked'))) showStorageBlocked();
}

/** 翻訳 ON/OFF と 3 モード表示切替の連動（CLAUDE.md §4-4） */
function applySettingsToUi(): void {
  applyTranslationControls();
  // ブラウザ内蔵翻訳をやめたら、その準備の帯は要らない（Step 7-C）
  if (settings.translationProvider !== 'browser') banners.dismiss('tr-prepare');
  for (const b of fontButtons) b.classList.toggle('active', b.dataset.font === settings.ui.fontSize);
  timeline.setFontSize(settings.ui.fontSize);

  const audio = settings.audio;
  el.btnMic.textContent = S.header.mic(audio.micEnabled);
  el.btnMic.setAttribute('aria-pressed', String(audio.micEnabled));
  el.btnMic.disabled = readOnly;
  recorder?.updateAudioConfig(audio);
}

/**
 * 保存した訳を、翻訳の設定と関係なく見ているか（Phase 2 / Step 8-C）:
 * 記録の終わった会議に訳があり、音声ファイルの会議か、翻訳が OFF・キー未設定のとき
 */
function viewsSavedTranslation(): boolean {
  const s = controller.session;
  if (!s || controller.mode !== 'viewing' || controller.isEphemeral) return false;
  if (!s.source && isTranslationEffective(settings)) return false;
  return s.blocks.some((b) => b.segments.some(hasTranslationText));
}

/** 翻訳先の言語の名前（画面の言語で。「日本語」「英語」） */
function targetLanguageName(code: string): string {
  try {
    return new Intl.DisplayNames([UI_LANG], { type: 'language' }).of(code) ?? code;
  } catch {
    return languageName(code);
  }
}

/**
 * 翻訳ボタン・表示モードボタン・表示モードの反映。
 * 翻訳が実質 OFF（翻訳 OFF・キー未設定）なら「原文のみ」に固定し、他の 2 モードを無効にする。
 */
function applyTranslationControls(): void {
  const demo = controller.isEphemeral;
  const view = viewSettings();
  const effective = isTranslationEffective(view, demo);
  // 音声ファイルから作った会議はリアルタイムの翻訳をしないので、訳がなければ原文のみにする（翻訳の設定は変えない。Phase 2 / Step 8-A）
  const fromFile = controller.session?.source !== undefined;
  // 保存した訳があれば、翻訳が OFF でも 3 つの表示を選べる（Phase 2 / Step 8-C）
  const saved = viewsSavedTranslation();
  const displayMode = saved ? savedDisplayMode : fromFile ? 'original_only' : effectiveDisplayMode(view, demo);

  // 音声ファイルの会議では、翻訳していないのに「ON」と見えないようにする（設定は変えない）
  el.btnTranslation.textContent = demo ? S.header.translationDemo : S.header.translation(effective && !fromFile);
  el.btnTranslation.setAttribute('aria-pressed', String(effective && !fromFile));
  el.btnTranslation.disabled = demo || fromFile;
  el.btnTranslation.title = fromFile
    ? S.header.translationFileTitle
    : demo
    ? S.header.translationDemoTitle
    : hasTranslationKey(settings)
      ? S.header.translationModeTitle(S.header.providerNames[settings.translationProvider], effectiveTranslationMode(settings))
      : settings.translationProvider === 'browser'
        ? S.header.translationUnsupportedTitle
        : S.header.translationNoKeyTitle(S.header.providerNames[settings.translationProvider]);

  for (const b of displayButtons) {
    const mode = oneOf(b.dataset.display, DISPLAY_MODES, 'original_only');
    b.disabled = !saved && (!effective || fromFile) && mode !== 'original_only';
    b.classList.toggle('active', mode === displayMode);
    if (mode === 'original_only') b.title = effective && !demo && !fromFile ? S.header.originalOnlyTitle : '';
  }

  const T = S.sessionBar;
  const savedLanguage = targetLanguageName(controller.session?.targetLanguage ?? settings.targetLanguage);
  if (fromFile) {
    el.translationNote.textContent = saved ? T.fileSessionTranslated(savedLanguage) : T.fileSession;
  } else if (demo) {
    el.translationNote.textContent = '';
  } else if (saved) {
    el.translationNote.textContent = T.savedTranslation(savedLanguage);
  } else if (settings.translationMode !== 'off' && !hasTranslationKey(settings)) {
    el.translationNote.textContent = settings.translationProvider === 'browser' ? T.translationUnsupported : T.translationNoKey;
  } else if (!effective || settings.translationMode === 'off') {
    el.translationNote.textContent = T.translationOff;
  } else {
    el.translationNote.textContent =
      T.translationOn(
        targetLanguageName(settings.targetLanguage),
        T.providerMode(S.header.providerNames[settings.translationProvider], T.modeShort[effectiveTranslationMode(settings) === 'haiku_opus' ? 'haiku_opus' : 'haiku_only'])
      );
  }
  timeline.setDisplayMode(displayMode);
}

/** 記録・デモのボタン状態（同時には動かさない） */
function updateRecordButtons(): void {
  el.btnRecord.disabled = !canRecord || readOnly || recordBusy || recordStopping || stt !== null;
  el.btnRecord.textContent = recordStopping ? S.header.stopping : recorder ? S.header.stop : S.header.record;
  el.btnRecord.title = !canRecord ? S.header.cannotRecordTitle : readOnly ? S.welcome.readOnlyNote : S.header.recordTitle;
  el.btnRecord.classList.toggle('recording', recorder !== null);
  // 一時停止のボタン（記録中だけ。Phase 2 / Step 6.5）
  const paused = recorder?.isPaused === true;
  el.btnPause.hidden = recorder === null;
  el.btnPause.disabled = readOnly || recordBusy || recordStopping || isPausingNow() || isResumingNow();
  el.btnPause.textContent = isPausingNow() ? S.header.pausingRec : isResumingNow() ? S.header.resumingRec : paused ? S.header.resumeRec : S.header.pauseRec;
  el.btnPause.title = paused ? S.header.resumeTitle : S.header.pauseTitle;
  el.btnPause.classList.toggle('paused', paused);
  const demoBusy = readOnly || recordBusy || recordStopping || recorder !== null || stt !== null;
  welcome.demoButton.disabled = demoBusy;
  welcome.demoButton.title = readOnly ? S.welcome.readOnlyNote : '';
  ready.update({
    canRecord,
    hasTranslationKey: hasTranslationKey(settings),
    readOnly,
    busy: recordBusy || recordStopping || recorder !== null || stt !== null,
    readOnlyNote: S.welcome.readOnlyNote,
  });
  // 記録中・デモの再生中だけ、接続の状態・経過時間・音量を出す
  const active = recorder !== null || stt !== null || recordBusy;
  el.connStatus.hidden = !active && !el.connStatus.classList.contains('st-error');
  el.recElapsed.hidden = recorder === null;
  el.audioGroup.hidden = recorder === null;
}

/**
 * 状態で出し分ける（CLAUDE.md §4-C-1）: キー未設定で会議を表示していなければようこそ画面、
 * キー設定済みで会議を表示していなければ記録の前の画面、会議を表示していれば記録の表示。
 * デモの会議を表示している間はデモの帯を出す。
 */
function updateView(): void {
  const empty = controller.mode === 'empty';
  const showWelcome = !hasElevenLabsKey() && empty;
  const showReady = hasElevenLabsKey() && empty;
  welcome.setVisible(showWelcome);
  document.querySelector('.app-header')?.classList.toggle('on-welcome', showWelcome);
  ready.setVisible(showReady);
  // 店頭版への入口。記録を始める前だけ、広い画面のヘッダーの空きに出す（狭い画面では記録の前の画面の一番下）
  hdrShop.hidden = !showReady;
  updateUnsupportedBanner(showWelcome);
  el.timelineWrap.hidden = empty;
  el.sessionBar.hidden = empty;

  const demo = controller.isEphemeral;
  const playing = demo && controller.mode === 'live';
  el.demoBar.hidden = !demo;
  el.demoText.textContent = playing ? S.demo.text : S.demo.ended;
  el.demoStop.hidden = !playing;
  // キー設定済みの人には「キーを設定する」は出さない
  el.demoSetKey.hidden = hasElevenLabsKey();
  applyTranslationControls();
  updateRecordButtons();
}

// ------------------------------------------------------------------ 会議の情報の行

function currentSession(): MeetingSession | null {
  return controller.session;
}

/** タイトルを変えられるか（デモ・閲覧専用のタブでは変えない） */
function canRename(): boolean {
  return controller.session !== null && !controller.isEphemeral && !readOnly;
}

function updateSessionBar(): void {
  const s = currentSession();
  const mode = controller.mode;
  const demo = controller.isEphemeral;
  const T = S.sessionBar;
  // デモはタイトルとデモの帯で分かるので、印は出さない
  el.sessionBadge.textContent = !s || demo ? '' : mode === 'live' ? (recorder?.isPaused ? T.paused : T.live) : T.viewing;
  el.sessionBadge.className = `session-badge${mode === 'live' && !demo ? ' live' : ''}`;
  if (el.sessionTitleInput.hidden) el.sessionTitle.textContent = s?.title ?? '';
  el.sessionTitle.disabled = !canRename();
  el.sessionTitle.title = canRename() ? T.renameTitle : '';
  // デモは費用の表示を出さない（API を使っていないため）
  if (!s) {
    el.sessionStats.textContent = '';
    el.sessionStats.title = '';
  } else if (demo) {
    el.sessionStats.textContent = T.segments(countSegments(s.blocks));
    el.sessionStats.title = '';
  } else {
    el.sessionStats.textContent = `${T.segments(countSegments(s.blocks))}${T.separator}${T.cost(s.usage.estimatedCostUsd)}`;
    el.sessionStats.title =
      `${formatDateTime(s.createdAtMs)}${T.separator}${T.costTitle(formatDuration(s.usage.sttAudioSeconds), s.usage.estimatedCostUsd)}` +
      // ブラウザ内蔵翻訳は費用に入らない（docs/phase2_step7_plan.md §3-3。監査 W-4）
      (settings.translationProvider === 'browser' ? `${T.separator}${T.browserFree}` : '');
  }
  updateTranslateButton();
  el.btnCloseView.hidden = mode !== 'viewing';
  // デモの会話は書き出さない（保存しない会話のため）
  const noSession = !s || demo;
  el.btnExportMenu.disabled = noSession;
  el.btnExportJson.disabled = noSession;
  el.btnExportMd.disabled = noSession;
  el.btnCopyMd.disabled = noSession;
}

/**
 * 表示中の会議で、あとから翻訳する発言（Phase 2 / Step 8-C）。
 * 記録中・デモ・閲覧専用のタブ・発言のない会議では null
 */
function translationPlan(): TranslationPlan | null {
  const s = currentSession();
  if (!s || controller.mode !== 'viewing' || controller.isEphemeral || readOnly || s.blocks.length === 0) return null;
  const plan = planTranslation(s, settings.targetLanguage, settings.skipSameLanguage);
  // 別の言語に訳し直すのは、記録中の翻訳が届き終わってから（あとから届いた前の言語の訳が混ざらないように）
  return plan.replace && plan.pending ? null : plan;
}

/** 「この会議を翻訳」のボタン。訳がそろっている会議では出さない */
function updateTranslateButton(): void {
  const T = S.sessionBar;
  const plan = translationPlan();
  el.btnTranslateSession.hidden = !plan || (plan.items.length === 0 && plan.hasTranslation);
  if (!plan) return;
  el.btnTranslateSession.textContent = plan.replace
    ? T.translateAgain(targetLanguageName(settings.targetLanguage))
    : plan.hasTranslation
      ? T.translateRest(plan.items.length)
      : T.translateSession;
}

function beginRename(): void {
  const s = currentSession();
  if (!s || !canRename()) return;
  el.sessionTitleInput.value = s.title;
  el.sessionTitle.hidden = true;
  el.sessionTitleInput.hidden = false;
  el.sessionTitleInput.focus();
  el.sessionTitleInput.select();
}

function endRename(commit: boolean): void {
  if (el.sessionTitleInput.hidden) return;
  const value = el.sessionTitleInput.value;
  el.sessionTitleInput.hidden = true;
  el.sessionTitle.hidden = false;
  updateSessionBar();
  if (!commit) return;
  controller.renameShown(value).catch((e: unknown) => {
    banners.show('rename', 'error', S.sessionBar.renameFailed(e instanceof Error ? e.message : String(e)), { title: S.banners.storageTitle });
  });
}

el.sessionTitle.addEventListener('click', beginRename);
el.sessionTitleInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  if (e.key === 'Enter') endRename(true);
  else if (e.key === 'Escape') endRename(false);
});
el.sessionTitleInput.addEventListener('blur', () => endRename(true));

controller.subscribe((e) => {
  switch (e.type) {
    case 'reset':
      savedDisplayMode = settings.ui.displayMode;
      // 表示を切り替えたらタイトルの入力をやめる（別の会議の名前にしないため）
      endRename(false);
      timeline.reset(
        controller.session?.blocks ?? [],
        S.timeline.waiting,
        controller.session?.pauses ?? [],
        controller.session?.speakerNames ?? {},
        controller.session ? sessionClock(controller.session) : undefined
      );
      // 表示を作り直したので、表示の更新に失敗した知らせは不要になる
      banners.dismiss('settle');
      break;
    case 'block':
      timeline.upsertBlock(e.block, e.newSegment);
      break;
    case 'pause':
      timeline.addPause(e.pause);
      return;
    case 'speakerNames':
      timeline.setSpeakerNames(e.names);
      return;
    case 'partial':
      timeline.setPartial(e.partial);
      return;
    case 'discarded':
      // 複数の会議を破棄した場合に先の通知を上書きしないよう、会議ごとに別の帯にする。
      // 記録が保存されない問題なので赤（黄色は翻訳だけの問題に限る: §4-C-4。Step 2 監査 W-3）
      banners.show(`discarded:${e.sessionId}`, 'error', S.banners.discardedBody(e.title, e.segmentCount), {
        title: S.banners.discardedTitle,
      });
      return;
    case 'createStalled':
      createStalled = e.stalled;
      if (e.stalled) showStorageBlocked();
      else clearStorageBlockedIfResolved();
      return;
    case 'mode':
    case 'usage':
    case 'title':
      break;
  }
  if (e.type === 'reset' || e.type === 'mode') updateView();
  updateSessionBar();
});

// ------------------------------------------------------------------ デモ（Phase 2 / Step 1。保存しない）

function setConnStatus(status: ConnectionStatus, detail?: string): void {
  let label: string = S.status[status];
  // 一時停止中は、閉じた接続の状態ではなく一時停止中と示す（Phase 2 / Step 6.5）
  const paused = recorder?.isPaused === true && !isResumingNow();
  if (paused) label = S.status.paused;
  else if (status === 'connected' && stt) label = S.status.demoPlaying;
  // 記録中の idle は、無音が続いて切断され、次の発話を待っている状態
  else if (status === 'idle' && recorder) label = S.status.standby;
  el.connStatus.textContent = label;
  el.connStatus.className = `conn-status st-${paused ? 'paused' : status}`;
  el.connStatus.title = detail ?? S.status.title;
  // 接続が切れてつなぎ直している間は、赤い帯で知らせる（無音のあとのふつうの再接続は理由がないので出さない）
  if (status === 'reconnecting' && detail && recorder) {
    banners.show('stt-reconnect', 'error', S.banners.reconnectBody(detail), { title: S.banners.reconnectTitle });
  } else if (status === 'connected' || status === 'idle') {
    banners.dismiss('stt-reconnect');
  }
  updateRecordButtons();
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

/** 設定の方式の翻訳（Phase 2 / Step 7-B・7-C） */
function providerFor(s: AppSettings): TranslationProviderAdapter {
  if (s.translationProvider === 'gemini') return geminiTranslator;
  if (s.translationProvider === 'browser') return browserTranslator;
  return anthropicTranslator;
}

/**
 * ブラウザ内蔵翻訳の準備の帯（黄。Phase 2 / Step 7-C。docs/phase2_step7_plan.md §2 の 8）。
 * 言語のデータのダウンロードは利用者がボタンを押したときだけ行う（自動で何も開かない・記録を止めない）。
 * 閲覧専用のタブでは出さない（記録していないため）
 */
function showBrowserPrepareBanner(pairs: TranslatorPair[]): void {
  if (pairs.length === 0 || readOnly) return;
  const T = S.browserTranslation;
  const list = pairs.map((p) => `${p.sourceLanguage} → ${p.targetLanguage}`).join(', ');
  banners.show('tr-prepare', 'warn', T.prepareBody(list), {
    title: T.prepareTitle,
    action: { label: T.prepareAction, onClick: prepareBrowserTranslation },
  });
}

/** 準備のボタン。create() を利用者のクリックの中で呼ぶため、ここで await をはさまずに prepare() を呼ぶ */
function prepareBrowserTranslation(): void {
  const T = S.browserTranslation;
  // 準備の途中でブラウザ内蔵翻訳をやめたら、帯を出し直さない（監査 W-2）
  const stillBrowser = (): boolean => settings.translationProvider === 'browser';
  const job = browserTranslator.prepare((loaded) => {
    if (!stillBrowser()) return;
    const percent = Math.max(0, Math.min(100, Math.round(loaded * 100)));
    banners.show('tr-prepare', 'info', T.preparing(percent), { title: T.preparingTitle });
  });
  banners.show('tr-prepare', 'info', T.preparing(null), { title: T.preparingTitle });
  void job.then((r) => {
    if (!stillBrowser()) return;
    if (r.failed.length > 0) {
      banners.show('tr-prepare', 'warn', T.prepareFailed(r.failed[0].message), {
        title: T.prepareTitle,
        action: readOnly ? undefined : { label: T.prepareAction, onClick: prepareBrowserTranslation },
      });
      return;
    }
    // 準備の間に、ほかの組み合わせが新しく準備待ちになっていたら、そのボタンを残す（「できました」で消さない: 監査 W-2）
    const waiting = browserTranslator.pendingPairs;
    if (waiting.length > 0) {
      showBrowserPrepareBanner(waiting);
      return;
    }
    banners.show('tr-prepare', 'info', T.prepared, { title: T.preparingTitle });
  });
}
browserTranslator.onPendingChange(showBrowserPrepareBanner);

/** 翻訳エラーの警告（記録・デモの開始時に消す。準備の帯は、まだ準備待ちの組み合わせがあれば記録の開始で出し直す: 監査 Nit） */
const TRANSLATION_BANNERS = ['tr-draft', 'tr-refine', 'tr-prepare'];

/** 翻訳エンジンを作る。結果は会議（sessionId）に書き込む。失敗は警告を出すだけで、文字起こしと保存は止めない（CLAUDE.md §3-3） */
/** kind: 'anthropic' は本物の翻訳（方式は設定で Claude・Gemini を選ぶ。名前は前の版のまま）、'mock' はデモ */
function createEngine(sessionId: string, kind: 'anthropic' | 'mock'): TranslationEngine {
  // 翻訳が成功しても警告は自動では消さない（訳文のない発言があったことを残す。× で閉じるか、次の記録・デモの開始で消える）
  // 黄色の帯（翻訳だけの問題）。キー・残高の問題を直せるよう、設定を開くボタンを付ける
  const showError = (key: string, label: string) => (message: string): void =>
    banners.show(key, 'warn', `⚠ ${S.banners.translationBody(label, message)}`, {
      title: S.banners.translationTitle,
      action: readOnly ? undefined : { label: S.banners.openSettings, onClick: () => settingsModal.open({ focus: 'translationKey' }) },
    });
  // ブラウザ内蔵翻訳の準備が要るときは、準備の帯（ボタンつき）だけを出す（同じことを仮訳の警告でくり返さない。Step 7-C）
  const showDraftError = showError('tr-draft', S.banners.draftLabel);
  const onDraftError = (message: string): void => {
    const waiting = browserTranslator.pendingPairs.some((p) => message.includes(S.browserTranslation.needsPreparation(p.sourceLanguage, p.targetLanguage)));
    if (waiting) return;
    showDraftError(message);
  };
  // デモ（mock）はいつもデモ用の設定（キーは空）で翻訳し、使用量・費用を数えない。
  // viewSettings は渡さない: デモを閉じたあとに残った処理が本物の設定（キー・翻訳先）を読まないように（Step 1 の再監査 N-b）
  const getSettings = translationSettingsReader(kind, () => settings, demoTarget);
  return new TranslationEngine(
    // 本物の翻訳は、呼ぶたびに設定の方式（Claude・Gemini・ブラウザ内蔵）で選ぶ（記録中に設定を変えても次の発言から効く。Phase 2 / Step 7-B・7-C）
    kind === 'anthropic' ? providerFor : mockTranslator,
    getSettings,
    {
      patch: (segmentId, patch) => controller.patchTranslation(sessionId, segmentId, patch),
      addUsage: (delta) => {
        if (kind === 'anthropic') addUsage(sessionId, delta);
      },
      onDraftError,
      onRefineError: showError('tr-refine', S.banners.refineLabel),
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
  // 再開のあとの最初の発言より先に、一時停止の区間を会議に足す（Phase 2 / Step 6.5）
  flushPendingPause();
  controller.commitSegment(segment);
  engine.onCommitted(segment, status === 'draft_pending');
}

async function startDummy(): Promise<void> {
  if (readOnly || recorder || recordBusy || stt) return;
  try {
    // デモの会話は保存しない（IndexedDB を使わない会議として始める。CLAUDE.md §4-C-3）
    demoDisplayMode = 'dual';
    const session = controller.startEphemeralSession(S.demo.sessionTitle, demoTarget());
    for (const key of TRANSLATION_BANNERS) banners.dismiss(key);
    const engine = createEngine(session.sessionId, 'mock');
    dummyEngine = engine;
    const adapter = new DummySttAdapter({ speed: () => speed, onFinished: () => stopDummy(), script: demoScript(demoTarget()) });
    stt = adapter;
    updateView();
    await adapter.connect({
      singleUseToken: 'dummy',
      keyterms: settings.keyterms,
      callbacks: {
        onPartial: (p) => controller.setPartial(p),
        onCommitted: (seg) => handleCommitted(seg, engine),
        onStatusChange: setConnStatus,
        onError: (err) => banners.show('stt', 'error', S.banners.sttError(err.message)),
      },
    });
  } catch (e) {
    // 想定外の失敗（会議の作成は IndexedDB が失敗しても続けるため、通常は起きない）。
    // 始めかけた再生を止め、理由を知らせる（Step 4 エラーハンドリング点検）
    if (stt || dummyEngine) stopDummy();
    banners.show('rec-start', 'error', S.demo.startFailed(e instanceof Error ? e.message : String(e)));
  } finally {
    updateView();
  }
}

function stopDummy(): void {
  stt?.disconnect();
  stt = null;
  // ためている精製をすぐ送る（停止後に届いた翻訳も、元の会議に保存される）
  dummyEngine?.flush();
  dummyEngine = null;
  controller.endLiveSession();
  setConnStatus('idle');
  updateView();
}

// ------------------------------------------------------------------ 記録（実音声 → Scribe v3 Live）

/**
 * 案内を表示して会議音声とマイクを取得する。音声トラックがなければ選び直しの案内を出して繰り返す。
 * 一度うまく取れたら、次からは案内を省く（音声が届かなかったとき・「選び方を見る」からは出す）。
 * キャンセルされたら null。
 */
async function chooseSources(showGuide: boolean): Promise<AcquiredSources | null> {
  let error: string | undefined;
  for (;;) {
    if (showGuide || error || !captureGuide.skipped) {
      const r = await captureGuide.open({ error, micEnabled: settings.audio.micEnabled });
      if (!r.proceed) return null;
      // 「自分のマイクの声も一緒に記録する」は、進んだときだけ設定に入れる（キャンセルしたら変えない）
      if (r.micEnabled !== settings.audio.micEnabled) setSettings({ ...settings, audio: { ...settings.audio, micEnabled: r.micEnabled } });
    }
    try {
      const sources = await acquireSources(settings.audio);
      captureGuide.markSucceeded();
      return sources;
    } catch (e) {
      if (!(e instanceof CaptureError)) throw e;
      if (e.kind === 'cancelled') return null;
      if (e.kind === 'no_audio') {
        error = S.recording.noAudio;
        continue;
      }
      banners.show('rec-capture', 'error', e.message, { title: S.banners.captureTitle });
      return null;
    }
  }
}

function showRecWarning(key: string, message: string | null): void {
  if (!message) {
    banners.dismiss(`rec-${key}`);
    return;
  }
  // マイクが使えないのはお知らせ（会議の音声の記録は続く）。音声を送れなかったのは文字起こしの欠けなので赤
  if (key === 'mic') banners.show(`rec-${key}`, 'info', message, { title: S.banners.micTitle });
  else banners.show(`rec-${key}`, 'error', message, { title: S.banners.sttWarnTitle });
}

function startElapsedTimer(createdAtMs: number): void {
  stopElapsedTimer();
  const tick = (): void => {
    el.recElapsed.textContent = formatDuration((Date.now() - createdAtMs) / 1000);
  };
  tick();
  elapsedTimer = setInterval(tick, 1000);
}

function stopElapsedTimer(): void {
  if (elapsedTimer) clearInterval(elapsedTimer);
  elapsedTimer = null;
  el.recElapsed.textContent = '';
}

async function startRecording(showGuide = false): Promise<void> {
  if (!canRecord || readOnly || recorder || recordBusy || stt) return;
  if (!settings.apiKeys.elevenLabsApiKey.trim()) {
    keyPanel.open();
    return;
  }
  recordBusy = true;
  updateRecordButtons();
  try {
    const sources = await chooseSources(showGuide);
    if (!sources) return;
    for (const key of ['rec-start', 'rec-capture', 'rec-ended', 'rec-stt-buffer', 'rec-stt-discarded', 'stt-reconnect', ...TRANSLATION_BANNERS]) banners.dismiss(key);
    // ブラウザ内蔵翻訳の準備待ちの組み合わせが残っていれば、ボタンを出し直す（前の記録で押さなかったとき）
    if (settings.translationProvider === 'browser') showBrowserPrepareBanner(browserTranslator.pendingPairs);

    let session: MeetingSession;
    try {
      session = await controller.startLiveSession(S.recording.sessionTitle(formatDateTime(Date.now())), settings.targetLanguage);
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
          showRecWarning(key, message && (key === 'stt-buffer' || key === 'stt-discarded') ? S.recording.warningFor(session.title, message) : message),
        onEnded: (reason) => {
          finishRecording(rec);
          banners.show('rec-ended', 'error', S.banners.recEndedBody(reason), {
            title: S.banners.recEndedTitle,
            action: { label: S.banners.recordAgain, onClick: () => void startRecording() },
          });
        },
      }
    );
    recorder = rec;
    startElapsedTimer(session.createdAtMs);
    updateRecordButtons();
    try {
      await rec.start();
    } catch (e) {
      // 開始に失敗（キーの拒否など）。Recorder は停止済み。発言のない会議は履歴に残さない
      const message = e instanceof Error ? e.message : String(e);
      const empty = countSegments(controller.session?.blocks ?? []) === 0;
      finishRecording(rec);
      setConnStatus('error', message);
      if (e instanceof WorkletLoadError) {
        // キーの問題ではないので、キーの設定への案内は出さない
        banners.show('rec-start', 'error', S.recording.workletLoadFailed, { title: S.banners.recStartTitle });
      } else {
        banners.show('rec-start', 'error', S.recording.sttStartFailed(message), {
          title: S.banners.recStartTitle,
          action: { label: S.banners.checkKey, onClick: () => settingsModal.open({ section: 'keys' }) },
        });
      }
      if (empty) {
        // 会議の作成がほかのタブに止められていると、消す処理はそのタブが閉じるまで終わらない。
        // 完了を待たずにボタンを戻す（作成が終わったら、作られた会議を消す。Step 2 再監査 W-A）
        void controller.discardEmptyLive(sessionId).catch(() => undefined);
        // 発言のない会議は保存しないので、記録の前の画面に戻す
        if (controller.mode === 'viewing' && controller.session?.sessionId === sessionId) controller.close();
      }
    }
  } catch (e) {
    banners.show('rec-start', 'error', S.recording.startFailed(e instanceof Error ? e.message : String(e)), { title: S.banners.recStartTitle });
  } finally {
    recordBusy = false;
    updateRecordButtons();
  }
}

/** 再開を押したあとの一時停止の区間を、まだ足していなければ会議に足す（Phase 2 / Step 6.5） */
function flushPendingPause(): void {
  if (!pendingPause) return;
  controller.addPause(pendingPause);
  pendingPause = null;
}

/**
 * 文字起こしを一時停止する（Phase 2 / Step 6.5）。話している途中の発言の確定を待ってから接続を閉じる。
 * 画面共有とマイクはつないだまま。翻訳は確定した分を最後まで進める（翻訳エンジンには触らない）
 */
async function pauseRecording(): Promise<void> {
  const rec = recorder;
  if (!rec || rec.isPaused || recordBusy || recordStopping || pauseOp?.rec === rec) return;
  pauseOp = { rec, kind: 'pausing' };
  updateRecordButtons();
  try {
    // 区間の始まりは、直前までの発言の確定を待ったあとの時刻（その発言より後になる）
    if ((await rec.pause()) && recorder === rec) pauseStartedAtMs = Date.now();
  } finally {
    if (pauseOp?.rec === rec) pauseOp = null;
    // 停止の途中なら状態の表示は停止の処理に任せる（一瞬「無音待機中」と出さない。Gemini の監査 Nit）
    if (recorder === rec && !recordStopping) setConnStatus('idle');
    updateRecordButtons();
    updateSessionBar();
  }
}

/** 文字起こしを再開する（Phase 2 / Step 6.5）。新しいトークンで接続し直し、同じ会議の続きに記録する */
async function resumeRecording(): Promise<void> {
  const rec = recorder;
  if (!rec || !rec.isPaused || recordBusy || recordStopping || pauseOp?.rec === rec) return;
  const startedAtMs = pauseStartedAtMs ?? Date.now();
  pauseOp = { rec, kind: 'resuming' };
  banners.dismiss('rec-resume');
  updateRecordButtons();
  pendingPause = { startedAtMs, endedAtMs: Math.max(startedAtMs, Date.now()) };
  try {
    await rec.resume();
    if (recorder === rec && !rec.isPaused) {
      flushPendingPause();
      pauseStartedAtMs = null;
    }
  } catch (e) {
    // 一時停止のまま（画面共有は保っている）。区間はまだ続いているので足さない。停止したあとなら、ほかの記録の状態に触らない
    if (recorder === rec) pendingPause = null;
    if (recorder === rec && rec.isPaused) {
      // 再開の文は理由のあとに句点を足すので、案内の文の最後の句点は外す
      const reason = e instanceof WorkletLoadError ? S.recording.workletLoadFailed.replace(/[。.]$/, '') : e instanceof Error ? e.message : String(e);
      banners.show('rec-resume', 'error', S.recording.resumeFailed(reason), {
        title: S.recording.resumeFailedTitle,
      });
    }
  } finally {
    if (pauseOp?.rec === rec) pauseOp = null;
    if (recorder === rec && rec.isPaused && !recordStopping) setConnStatus('idle');
    updateRecordButtons();
    updateSessionBar();
  }
}

/** 記録の後始末（Recorder の停止が済んでから呼ぶ） */
function finishRecording(rec: Recorder): void {
  if (recorder !== rec) return;
  recorder = null;
  // 一時停止したまま止めた区間は残さない（そこで記録が終わっている）。再開の途中で止めた区間も同じ
  pauseStartedAtMs = null;
  pendingPause = null;
  if (pauseOp?.rec === rec) pauseOp = null;
  banners.dismiss('rec-resume');
  // ためている精製をすぐ送る（停止後に届いた翻訳も、元の会議に保存される）
  recordEngine?.flush();
  recordEngine = null;
  controller.endLiveSession();
  stopElapsedTimer();
  setConnStatus('idle');
  // 音声を捨てた警告（rec-stt-buffer・rec-stt-discarded）は記録に欠けがあることを示すため残す（再監査 Nit-5）
  banners.dismiss('rec-mic');
  banners.dismiss('stt-reconnect');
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

// ------------------------------------------------------------------ 音声ファイルの文字起こし（Phase 2 / Step 8-A）

/** 音声ファイルの文字起こしを始めてよいか（主タブで、記録・デモをしていない） */
function canImportFile(): boolean {
  return !readOnly && !recorder && !recordBusy && !recordStopping && !stt && controller.mode !== 'live';
}

/** 選んだファイルを文字起こしして保存し、開く。翻訳はしない。失敗しても自動では送り直さない（二重に料金をかけないため） */
async function runFileTranscription(
  file: File,
  hooks: { signal: AbortSignal; onProgress: (sent: number) => void }
): Promise<'done' | FileImportFailure> {
  const keyterms = usableKeyterms(settings.keyterms);
  // 記録・デモの途中では結果を表示できない。送る前（料金がかかる前）に止める
  if (!canImportFile()) return { message: S.fileImport.errorBusyHere, maybeCharged: false };
  try {
    const transcript = await transcribeFile({ apiKey: settings.apiKeys.elevenLabsApiKey, file, keyterms, phone: !canRecord, ...hooks });
    const session = buildFileSession(transcript, {
      fileName: file.name,
      nowMs: Date.now(),
      targetLanguage: settings.targetLanguage,
      withKeyterms: keyterms.length > 0,
    });
    if (!session) return { message: S.fileImport.errorNoSpeech, maybeCharged: true };
    // 保存の失敗は帯で知らせ、表示したまま再試行する（結果を失わない）。ここでは待たない
    void controller.showImportedSession(session);
    return 'done';
  } catch (e) {
    if (e instanceof FileTranscribeCancelled) return { message: S.fileImport.cancelled, maybeCharged: e.maybeCharged };
    return { message: e instanceof Error ? e.message : String(e), maybeCharged: e instanceof FileTranscribeError && e.maybeCharged };
  }
}

const fileImport = initFileImport({
  phone: !canRecord,
  canStart: canImportFile,
  withKeyterms: () => usableKeyterms(settings.keyterms).length > 0,
  costUsd: (seconds) => sttFileCostUsd(seconds, usableKeyterms(settings.keyterms).length > 0),
  run: runFileTranscription,
});

function chooseAudioFile(): void {
  if (canImportFile() && !fileImport.busy) fileImport.choose();
}

// ------------------------------------------------------------------ 記録のあとの翻訳（Phase 2 / Step 8-C）

/** キーのあるモデル。今の翻訳の方式のものを先に並べる */
function batchModels(): typeof BATCH_MODELS {
  const hasKey = { anthropic: settings.apiKeys.anthropicApiKey.trim() !== '', gemini: settings.apiKeys.geminiApiKey.trim() !== '', browser: false };
  const usable = BATCH_MODELS.filter((m) => hasKey[m.provider]);
  const preferred = usable.filter((m) => m.provider === settings.translationProvider);
  return [...preferred, ...usable.filter((m) => !preferred.includes(m))];
}

/**
 * 表示中の会議を翻訳し、訳せた分から保存・表示する。文字起こしの記録には触らない。
 * パネルはモーダルなので、途中で会議を切り替えることはない。切り替わっても、保存は元の会議に行う
 */
async function runSessionTranslation(
  model: string,
  hooks: { signal: AbortSignal; onProgress: (done: number, total: number) => void }
): Promise<SessionTranslateResult> {
  const session = controller.session;
  const plan = translationPlan();
  const entry = batchModels().find((m) => m.model === model);
  const sessionId = plan && entry ? controller.beginTranslating() : null;
  if (!session || !plan || !entry || sessionId === null) return { missing: 0, error: null, cancelled: true };
  if (settings.batchTranslationModel !== model) setSettings({ ...settings, batchTranslationModel: model });

  // 履歴から開いた会議では、これまでの使用量に足していく（0 から数え直さない）
  if (!liveUsage.has(sessionId)) liveUsage.set(sessionId, { ...session.usage });
  const provider = entry.provider === 'gemini' ? geminiTranslator : anthropicTranslator;
  const targetLanguage = settings.targetLanguage;
  // 前の言語の訳は、新しい訳が最初に届いたときに消す（1 件も訳せなかったら残す）
  let first = true;
  let done = 0;
  const r = await translateBatches({
    all: plan.all,
    items: plan.items,
    provider,
    apiKey: entry.provider === 'gemini' ? settings.apiKeys.geminiApiKey : settings.apiKeys.anthropicApiKey,
    model,
    targetLanguage,
    keyterms: settings.keyterms,
    meetingContext: settings.meetingContext,
    signal: hooks.signal,
    onBatch: (translations) => {
      const entries = Object.entries(translations);
      // 訳が横に並ぶと行の高さが変わる。読んでいる位置を保つため、最下部への追従は止める
      if (first) timeline.pauseFollow();
      controller.applyTranslations(sessionId, {
        targetLanguage,
        clearExisting: first && plan.replace,
        segments: [
          ...(first ? plan.skipIds.map((segmentId) => ({ segmentId, result: { kind: 'skipped' as const } })) : []),
          ...entries.map(([segmentId, text]) => ({ segmentId, result: { kind: 'translated' as const, text, model } })),
        ],
      });
      if (first && savedDisplayMode === 'original_only') savedDisplayMode = 'dual';
      if (first) applyTranslationControls();
      first = false;
      done += entries.length;
      hooks.onProgress(done, plan.items.length);
    },
    onUsage: (u) => {
      const draft = model === provider.models.draft;
      addUsage(sessionId, {
        estimatedCostUsd: u.costUsd,
        // 仮訳の段のモデルにはキャッシュ読み込みの欄がない（リアルタイムの翻訳と同じ。費用には入っている）
        ...(draft
          ? { haikuInputTokens: u.inputTokens, haikuOutputTokens: u.outputTokens }
          : { opusInputTokens: u.inputTokens, opusOutputTokens: u.outputTokens, opusCacheReadTokens: u.cacheReadTokens }),
      });
    },
  });
  // 最後まで送っても訳が返らなかった発言に印を付ける。置き換えで 1 件も訳せなかったときは、前の訳を残すので付けない
  if (r.error === null && !r.cancelled && r.missingIds.length > 0 && !(first && plan.replace)) {
    controller.applyTranslations(sessionId, {
      targetLanguage,
      clearExisting: false,
      segments: r.missingIds.map((segmentId) => ({ segmentId, result: { kind: 'failed', message: S.sessionTranslate.missingSegment } })),
    });
  }
  // 使用量の保存は間引かれているので、終わったらすぐ保存する（直後にページを離れても確認が出ないように）
  void controller.flush();
  applyTranslationControls();
  updateSessionBar();
  return { missing: r.missingIds.length, error: r.error, cancelled: r.cancelled };
}

const sessionTranslate = initSessionTranslate({
  phone: !canRecord,
  models: batchModels,
  selectedModel: () => settings.batchTranslationModel,
  state: () => {
    const plan = translationPlan();
    const s = currentSession();
    if (!plan || !s) return null;
    return {
      count: plan.items.length,
      target: targetLanguageName(settings.targetLanguage),
      replacing: plan.replace ? targetLanguageName(s.targetLanguage) : null,
      withContext: settings.meetingContext.trim() !== '',
    };
  },
  costUsd: (model) => estimateBatchCostUsd(translationPlan()?.items ?? [], model),
  run: runSessionTranslation,
  onOpenSettings: () => settingsModal.open({ section: 'keys', focus: 'translationKey' }),
});
el.btnTranslateSession.addEventListener('click', () => sessionTranslate.open());

// ------------------------------------------------------------------ 表示の言語（Phase 2 / Step 6）

/** 表示の言語を変えられるか。閲覧専用のタブは保存しない。記録中は、読み込み直すと記録が止まるので変えない（計画 §2 の 3） */
function canChangeUiLanguage(): boolean {
  return !readOnly && !recorder && !recordBusy && !recordStopping;
}

/**
 * 保存した表示の言語が今の画面の言語と違えば、ページを読み込み直す（実行中に辞書は変えない）。
 * 「auto」と、ブラウザの言語と同じ言語を選び直したときなど、画面の言語が変わらないときは読み込み直さない
 */
function reloadIfLanguageChanged(): void {
  if (resolveUiLanguage(settings.ui.language, browserLanguages()) !== UI_LANG) location.reload();
}

// ------------------------------------------------------------------ パネル・履歴

/** 保存している会議をすべて読み込む（「すべて書き出す」） */
async function loadAllSessions(): Promise<MeetingSession[]> {
  await controller.flush();
  const list = await repo.listSessions();
  const sessions: MeetingSession[] = [];
  for (const s of list) {
    const session = await controller.loadSession(s.sessionId, !readOnly);
    if (session) sessions.push(session);
  }
  return sessions;
}

/** このブラウザのキーと記録をすべて消す（設定の「データ」）。記録中・デモの再生中は消さない */
async function deleteKeysAndRecords(): Promise<void> {
  if (readOnly || recorder || recordBusy || stt) throw new Error(S.settings.data.deleteAllLive);
  await controller.deleteAllSessions();
  liveUsage.clear();
  setSettings({ ...settings, apiKeys: { elevenLabsApiKey: '', anthropicApiKey: '', geminiApiKey: '' } });
}

const settingsModal = initSettingsModal({
  getSettings: () => settings,
  getLastOnMode: loadLastOnMode,
  onSave: (next, quality) => {
    if (readOnly) return false;
    saveLastOnMode(quality);
    // 記録中は表示の言語を変えない（設定画面でも選べなくしてある。念のためここでも今の値に戻す）
    if (!canChangeUiLanguage()) next = { ...next, ui: { ...next.ui, language: settings.ui.language } };
    // 保存は 1 回だけ（Step 2 監査 N-6）。失敗したら false を返し、設定画面に失敗を出す
    if (!saveSettings(next)) return false;
    applySettings(next);
    reloadIfLanguageChanged();
    return true;
  },
  countSessions: () => repo.listSessions().then((l) => l.length, () => null),
  canDeleteAll: () => !readOnly && !recorder && !recordBusy && !stt,
  canChangeLanguage: canChangeUiLanguage,
  onExportAll: async () => downloadAllSessionsJson(await loadAllSessions()),
  onDeleteAll: deleteKeysAndRecords,
});

function exportSession(session: MeetingSession, format: 'json' | 'md'): void {
  if (format === 'json') downloadSessionJson(session);
  else downloadSessionMarkdown(session);
}

/** 閲覧中の会議の翻訳中の発言を「中断」として表示し直す。失敗しても reject を残さず、帯で知らせる */
function settleShownTranslations(): void {
  controller.settleShownTranslations().catch((e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    banners.show('settle', 'error', S.banners.settleFailed(message));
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
      if (!confirm(recorder ? S.history.confirmOpenWhileRecording : S.history.confirmOpenWhileDemo)) {
        return false;
      }
      if (recorder) await stopRecording();
      else stopDummy();
    }
    const settleInterrupted = !readOnly;
    const ok = await controller.openSession(sessionId, settleInterrupted);
    if (!ok) banners.show('history', 'error', S.history.notFound, { title: S.banners.historyTitle });
    // 閲覧専用として開いている間に主タブへ切り替わった場合は、完了しなくなった翻訳を「中断」として扱い直す
    else if (!settleInterrupted && !readOnly) settleShownTranslations();
    return true;
  },
  onDelete: async (sessionId) => {
    await controller.deleteSession(sessionId);
    liveUsage.delete(sessionId);
  },
  onExport: exportSession,
  onError: (message) => banners.show('history', 'error', message, { title: S.banners.historyTitle }),
});

const keyPanel = initKeyPanel({
  getKeys: () => ({ ...settings.apiKeys }),
  onSave: (keys) => {
    if (readOnly) return false;
    const apiKeys = { elevenLabsApiKey: keys.elevenLabsApiKey, anthropicApiKey: keys.anthropicApiKey, geminiApiKey: keys.geminiApiKey };
    // 選んでいる方式で翻訳できず、ほかの方式のキーだけがあるなら、その方式に切り替える（Gemini だけ入れた人に訳が出るように。Phase 2 / Step 7-B・7-C）
    const translationProvider = usableTranslationProvider({ ...settings, apiKeys }, settings.translationProvider);
    const addedTranslationKey = !hasTranslationKey(settings) && hasTranslationKey({ ...settings, apiKeys, translationProvider });
    const next: AppSettings = {
      ...settings,
      apiKeys,
      translationProvider,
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

let unsupportedShown = false;
/** 記録できない端末の知らせ。ようこそ画面では出さない（画面の中に書いてあり、入口では店頭版まで使えないと誤解されるため） */
function updateUnsupportedBanner(onWelcome: boolean): void {
  if (canRecord) return;
  if (onWelcome) {
    banners.dismiss('unsupported');
    unsupportedShown = false;
  } else if (!unsupportedShown) {
    unsupportedShown = true;
    banners.show('unsupported', 'info', S.banners.unsupported, { title: S.banners.unsupportedTitle });
  }
}

const welcome = initWelcome({
  canRecord,
  onSetKey: () => {
    if (!readOnly) keyPanel.open();
  },
  getLanguage: () => settings.ui.language,
  onLanguageChange: (language) => {
    if (!canChangeUiLanguage()) return false;
    // 初めて開いた（保存された設定がない）ときは、翻訳先も選んだ表示の言語に合わせる（Step 6-A の監査 W-1）
    const next = withUiLanguage(settings, language, !hasSavedSettings(), browserLanguages());
    if (!saveSettings(next)) {
      banners.show('settings', 'error', S.uiLanguage.saveFailed, { title: S.banners.settingsTitle });
      return false;
    }
    settings = next;
    reloadIfLanguageChanged();
    return true;
  },
  onDemo: () => {
    if (!readOnly && !stt) void startDummy();
  },
});

const hdrShop = byId('hdr-shop', HTMLAnchorElement);
hdrShop.textContent = S.entry.readyShopShort;
hdrShop.href = LINKS.shopApp;
hdrShop.title = S.entry.readyShop;
const ready = initReady({
  onFile: chooseAudioFile,
  onRecord: () => void startRecording(),
  onCaptureHelp: () => void startRecording(true),
  onDemo: () => {
    if (!readOnly && !stt) void startDummy();
  },
  onAddTranslationKey: () => {
    if (!readOnly) settingsModal.open({ section: 'keys', focus: 'translationKey' });
  },
  onOpenHistory: () => void historyDrawer.open(),
});

/** デモを止めて、キーの設定パネルを開く */
function demoToKeyPanel(): void {
  if (stt) stopDummy();
  if (controller.isEphemeral) controller.close();
  if (!readOnly) keyPanel.open();
}

// ------------------------------------------------------------------ イベント

initMenu(el.btnExportMenu, el.exportMenu);
initMenu(el.btnViewMenu, el.viewMenu, { closeOnItem: false });

el.demoStop.addEventListener('click', () => {
  if (stt) stopDummy();
});
el.demoSetKey.addEventListener('click', demoToKeyPanel);

el.btnRecord.addEventListener('click', () => {
  if (readOnly || recordBusy || recordStopping) return;
  if (recorder) void stopRecording();
  else void startRecording();
});

el.btnPause.addEventListener('click', () => {
  if (readOnly || !recorder) return;
  if (recorder.isPaused) void resumeRecording();
  else void pauseRecording();
});

el.btnMic.addEventListener('click', () => {
  if (readOnly) return;
  setSettings({ ...settings, audio: { ...settings.audio, micEnabled: !settings.audio.micEnabled } });
});

el.dummySpeed.addEventListener('change', () => {
  speed = Number(el.dummySpeed.value) || 1;
});

el.btnTranslation.addEventListener('click', () => {
  if (el.btnTranslation.disabled) return;
  if (!hasTranslationKey(settings)) {
    if (!readOnly) settingsModal.open({ section: 'keys', focus: 'translationKey' });
    return;
  }
  if (settings.translationMode === 'off') {
    setSettings({ ...settings, translationMode: loadLastOnMode() });
  } else {
    turnTranslationOff();
  }
});

/** 翻訳を OFF にする。表示モードは変えない（ON に戻したとき、元の表示に戻る） */
function turnTranslationOff(): void {
  if (settings.translationMode === 'off') return;
  // 訳のある会議を見ているときも、OFF にしたら原文のみにする（訳は表示のボタンで見られる。Phase 2 / Step 8-C）
  savedDisplayMode = 'original_only';
  if (!readOnly) saveLastOnMode(settings.translationMode);
  setSettings({ ...settings, translationMode: 'off' });
}

for (const b of displayButtons) {
  b.addEventListener('click', () => {
    if (b.disabled) return;
    // 翻訳が実効 OFF の間は強制「原文のみ」表示中なので、保存済みの表示モードを上書きしない（ON 復帰時に元のモードへ戻す）
    if (controller.isEphemeral) {
      demoDisplayMode = oneOf(b.dataset.display, DISPLAY_MODES, demoDisplayMode);
      applyTranslationControls();
      return;
    }
    // 保存した訳を見ているだけなら、翻訳の設定は変えない（Phase 2 / Step 8-C）
    if (viewsSavedTranslation()) {
      savedDisplayMode = oneOf(b.dataset.display, DISPLAY_MODES, savedDisplayMode);
      applyTranslationControls();
      return;
    }
    if (!isTranslationEffective(settings) || controller.session?.source) return;
    const mode = oneOf(b.dataset.display, DISPLAY_MODES, settings.ui.displayMode);
    // 「原文のみ」は翻訳も止める（見ていない訳にトークンを使わない。2026-12-16 のユーザーの決定）
    if (mode === 'original_only') {
      turnTranslationOff();
      return;
    }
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
  if (s && !controller.isEphemeral) exportSession(s, 'json');
});
el.btnExportMd.addEventListener('click', () => {
  const s = currentSession();
  if (s && !controller.isEphemeral) exportSession(s, 'md');
});
el.btnCopyMd.addEventListener('click', () => {
  const s = currentSession();
  if (!s || controller.isEphemeral) return;
  copySessionMarkdown(s).then(
    () => {
      el.btnExportMenu.textContent = S.header.copied;
      setTimeout(() => (el.btnExportMenu.textContent = S.header.exportMenu), 1500);
    },
    () => banners.show('clipboard', 'error', S.header.copyFailed)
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
  // 音声ファイルの文字起こしの途中で離れると、料金だけかかって結果を失う（Phase 2 / Step 8-A）
  if ((controller.mode !== 'live' || controller.isEphemeral) && !controller.hasPendingWrites() && !fileImport.busy && !sessionTranslate.busy) return;
  // 未保存データの保存を進めておく（離脱がキャンセルされた場合に保存が済むように）
  void controller.flush();
  e.preventDefault();
  // 旧仕様ブラウザ向け（returnValue の設定で確認ダイアログを表示）
  e.returnValue = '';
});

// 想定外の失敗の受け皿（Step 4）。各処理は自分で失敗を扱うが、取りこぼした場合も黙って失敗させず、帯で知らせる。
// 文字起こし・保存は止めない。内容はログに出さない（API キー・発言を含みうるため: CLAUDE.md §3-1）
window.addEventListener('unhandledrejection', (e) => {
  const reason: unknown = e.reason;
  banners.show('unexpected', 'error', S.banners.unexpectedBody(reason instanceof Error ? reason.message : String(reason)), {
    title: S.banners.unexpectedTitle,
  });
});

// ------------------------------------------------------------------ 起動

applySettingsToUi();
timeline.reset([], S.timeline.waiting);
updateView();
updateSessionBar();
setConnStatus('idle');
el.btnSettings.disabled = true;
welcome.setKeyButton.disabled = true;
welcome.languageSelect.disabled = true;
void claimPrimaryTab(() => {
  // 主タブが閉じられて、このタブが主タブになった。閲覧専用の間に保存された設定を読み込み直す
  readOnly = false;
  settings = loadSettings();
  applyTabRole();
  // 翻訳していた主タブが閉じられたため、閲覧中の会議の翻訳中の発言は完了しない。「中断」として表示し直す
  settleShownTranslations();
}).then((primary) => {
  // 待機中にすでに主タブへ切り替わっていた場合は、閲覧専用に戻さない
  if (primary) readOnly = false;
  applyTabRole();
  updateSessionBar();
});
