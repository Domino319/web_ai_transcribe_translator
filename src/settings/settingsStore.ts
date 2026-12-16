/**
 * AppSettings の localStorage 永続化
 * @security API キーはこの localStorage 以外へ保存・送信・ログ出力しないこと（CLAUDE.md §3-1）。
 */
import type { AppSettings, DisplayMode, FontSize, TranslationMode, TranslationProviderId, UiLanguage, UiLanguagePreference } from '../types/contracts';
import { isBrowserTranslationSupported } from '../translation/browserSupport';
import { browserLanguages, resolveUiLanguage, UI_LANGUAGE_PREFERENCES } from './uiLanguage';

const SETTINGS_KEY = 'meeting-translator.settings.v1';
/** ヘッダーの [翻訳: ON] で復帰させる直近の翻訳モード（UI 状態。AppSettings 外） */
const LAST_ON_MODE_KEY = 'meeting-translator.lastTranslationOnMode.v1';

export type TranslationOnMode = Exclude<TranslationMode, 'off'>;

/** 音声設定の範囲（contracts.ts AudioVadConfig のコメント・CLAUDE.md §2 の推奨値） */
export const AUDIO_LIMITS = {
  thresholdDb: { min: -50, max: -20 },
  preRollMs: { min: 300, max: 500 },
  hangoverMs: { min: 500, max: 1000 },
} as const;

export function clamp(v: number, range: { min: number; max: number }): number {
  return Math.min(range.max, Math.max(range.min, Math.round(v)));
}

/** Keyterms の UI 制限（docs/api_spec_verified.md §2.7: 安全側で最大 50 語・合計 1000 文字） */
export const KEYTERMS_MAX_COUNT = 50;
export const KEYTERMS_MAX_TOTAL_CHARS = 1000;

/**
 * 既定の設定。
 * @param uiLanguage 表示の言語。翻訳先の言語の初期値をこれに合わせる（英語の画面なら 'en'）。
 *   保存された設定がない（初めて開いた）ときだけ loadSettings が渡す。すでに使っている人の設定は変えない（Phase 2 / Step 6。計画 §2 の 4）
 */
export function createDefaultSettings(uiLanguage: UiLanguage = 'ja'): AppSettings {
  return {
    apiKeys: { elevenLabsApiKey: '', anthropicApiKey: '', geminiApiKey: '' },
    translationMode: 'off',
    translationProvider: 'anthropic',
    targetLanguage: uiLanguage,
    skipSameLanguage: true,
    keyterms: [],
    meetingContext: '',
    audio: {
      micEnabled: true,
      echoCancellation: true,
      vadEnabled: true,
      thresholdDb: -45,
      preRollMs: 400,
      hangoverMs: 800,
    },
    opusRefinement: {
      minCharsNonSpaced: 15,
      minWordsSpaced: 5,
      maxSentencesPerBatch: 3,
      contextWindowBlocks: 6,
      enablePromptCaching: true,
    },
    batchTranslationModel: '',
    ui: { displayMode: 'dual', fontSize: 'md', language: 'auto' },
  };
}

type JsonObject = Record<string, unknown>;

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}
function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}
export function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export const TRANSLATION_MODES: readonly TranslationMode[] = ['off', 'haiku_only', 'haiku_opus'];
/** 翻訳の方式（Phase 2 / Step 7-B） */
export const TRANSLATION_PROVIDERS: readonly TranslationProviderId[] = ['anthropic', 'gemini', 'browser'];
/** キーを使う方式（Phase 2 / Step 7-C。ブラウザ内蔵翻訳はキーを使わない） */
export const KEYED_TRANSLATION_PROVIDERS: readonly TranslationProviderId[] = ['anthropic', 'gemini'];
export const DISPLAY_MODES: readonly DisplayMode[] = ['dual', 'translation_only', 'original_only'];
export const FONT_SIZES: readonly FontSize[] = ['sm', 'md', 'lg'];

/** 保存値を検証しつつ既定値とマージする（壊れた値・古いスキーマでも起動できるように） */
export function normalizeSettings(raw: unknown): AppSettings {
  const d = createDefaultSettings();
  if (!isObject(raw)) return d;
  const keys = isObject(raw.apiKeys) ? raw.apiKeys : {};
  const audio = isObject(raw.audio) ? raw.audio : {};
  const opus = isObject(raw.opusRefinement) ? raw.opusRefinement : {};
  const ui = isObject(raw.ui) ? raw.ui : {};
  return {
    apiKeys: {
      elevenLabsApiKey: str(keys.elevenLabsApiKey, ''),
      anthropicApiKey: str(keys.anthropicApiKey, ''),
      // Step 7-B より前に保存した設定にはない
      geminiApiKey: str(keys.geminiApiKey, ''),
    },
    translationMode: oneOf(raw.translationMode, TRANSLATION_MODES, d.translationMode),
    // Step 7-B より前に保存した設定にはない。不正な値・欠けているときは Claude（それまでの動き）
    translationProvider: oneOf(raw.translationProvider, TRANSLATION_PROVIDERS, d.translationProvider),
    targetLanguage: str(raw.targetLanguage, d.targetLanguage) || d.targetLanguage,
    skipSameLanguage: bool(raw.skipSameLanguage, d.skipSameLanguage),
    keyterms: Array.isArray(raw.keyterms)
      ? raw.keyterms.filter((t): t is string => typeof t === 'string')
      : d.keyterms,
    meetingContext: str(raw.meetingContext, d.meetingContext),
    audio: {
      micEnabled: bool(audio.micEnabled, d.audio.micEnabled),
      echoCancellation: bool(audio.echoCancellation, d.audio.echoCancellation),
      vadEnabled: bool(audio.vadEnabled, d.audio.vadEnabled),
      thresholdDb: clamp(num(audio.thresholdDb, d.audio.thresholdDb), AUDIO_LIMITS.thresholdDb),
      preRollMs: clamp(num(audio.preRollMs, d.audio.preRollMs), AUDIO_LIMITS.preRollMs),
      hangoverMs: clamp(num(audio.hangoverMs, d.audio.hangoverMs), AUDIO_LIMITS.hangoverMs),
    },
    opusRefinement: {
      minCharsNonSpaced: num(opus.minCharsNonSpaced, d.opusRefinement.minCharsNonSpaced),
      minWordsSpaced: num(opus.minWordsSpaced, d.opusRefinement.minWordsSpaced),
      maxSentencesPerBatch: num(opus.maxSentencesPerBatch, d.opusRefinement.maxSentencesPerBatch),
      contextWindowBlocks: num(opus.contextWindowBlocks, d.opusRefinement.contextWindowBlocks),
      enablePromptCaching: bool(opus.enablePromptCaching, d.opusRefinement.enablePromptCaching),
    },
    // Step 8-C より前に保存した設定にはない
    batchTranslationModel: str(raw.batchTranslationModel, d.batchTranslationModel),
    ui: {
      displayMode: oneOf(ui.displayMode, DISPLAY_MODES, d.ui.displayMode),
      fontSize: oneOf(ui.fontSize, FONT_SIZES, d.ui.fontSize),
      // Step 5 以前に保存した設定にはない。不正な値・欠けているときは auto
      language: oneOf(ui.language, UI_LANGUAGE_PREFERENCES, d.ui.language),
    },
  };
}

/** 保存された設定がないときの既定値（翻訳先はブラウザの言語から決めた表示の言語に合わせる。計画 §2 の 4） */
function firstRunSettings(): AppSettings {
  return createDefaultSettings(resolveUiLanguage('auto', browserLanguages()));
}

/** 設定が一度でも保存されているか（読めないときは保存されていないとみなす） */
export function hasSavedSettings(): boolean {
  try {
    return localStorage.getItem(SETTINGS_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * 表示の言語を変えた設定を返す（ようこそ画面の切り替え。Phase 2 / Step 6）。
 * 保存された設定がない（firstRun）ときは、翻訳先も新しい表示の言語に合わせる（計画 §2 の 4。Step 6-A の監査 W-1:
 * ブラウザの言語で決めた翻訳先のまま保存しないため）。すでに保存した設定がある人の翻訳先は変えない
 */
export function withUiLanguage(
  settings: AppSettings,
  language: UiLanguagePreference,
  firstRun: boolean,
  browserLangs: readonly string[]
): AppSettings {
  const next: AppSettings = { ...settings, ui: { ...settings.ui, language } };
  return firstRun ? { ...next, targetLanguage: resolveUiLanguage(language, browserLangs) } : next;
}

/**
 * 「翻訳 ON・原文のみ」をなくす（2026-12-16 のユーザーの決定: 見ていない訳にトークンを使わない）。
 * 「原文のみ」は翻訳 OFF として扱い、ON に戻したときに訳が見えるよう、覚えておく表示は「原文+翻訳」にする
 */
export function withoutHiddenTranslation(settings: AppSettings): AppSettings {
  if (settings.ui.displayMode !== 'original_only') return settings;
  return { ...settings, translationMode: 'off', ui: { ...settings.ui, displayMode: 'dual' } };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return firstRunSettings();
    const saved = normalizeSettings(JSON.parse(raw) as unknown);
    const next = withoutHiddenTranslation(saved);
    // 以前の版で「翻訳 ON・原文のみ」のまま保存した人。ON に戻したときに同じ段で翻訳するよう、段を覚えておく
    if (saved.translationMode !== 'off' && next.translationMode === 'off') saveLastOnMode(saved.translationMode);
    return next;
  } catch {
    return firstRunSettings();
  }
}

/** 保存に成功したら true（容量超過・ストレージ無効化などで失敗した場合は false） */
export function saveSettings(settings: AppSettings): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** 別タブ（主タブ）で設定が保存されたときに通知する。閲覧専用のタブが最新の設定を取り込むために使う */
export function onSettingsSavedInOtherTab(listener: (saved: AppSettings) => void): void {
  window.addEventListener('storage', (e) => {
    // key === null は localStorage.clear()
    if (e.storageArea === localStorage && (e.key === SETTINGS_KEY || e.key === null)) listener(loadSettings());
  });
}

export function loadLastOnMode(): TranslationOnMode {
  try {
    const v = localStorage.getItem(LAST_ON_MODE_KEY);
    return v === 'haiku_only' || v === 'haiku_opus' ? v : 'haiku_opus';
  } catch {
    return 'haiku_opus';
  }
}

/** 保存に成功したら true */
export function saveLastOnMode(mode: TranslationOnMode): boolean {
  try {
    localStorage.setItem(LAST_ON_MODE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}

export function hasAnthropicKey(settings: AppSettings): boolean {
  return settings.apiKeys.anthropicApiKey.trim() !== '';
}

/** 方式ごとの翻訳のキー（Phase 2 / Step 7-B。キーを使わない方式は空） */
export function translationKeyFor(settings: AppSettings, provider: TranslationProviderId): string {
  if (provider === 'browser') return '';
  return provider === 'gemini' ? settings.apiKeys.geminiApiKey.trim() : settings.apiKeys.anthropicApiKey.trim();
}

/** 選んでいる方式の翻訳のキー（Phase 2 / Step 7-B） */
export function translationApiKey(settings: AppSettings): string {
  return translationKeyFor(settings, settings.translationProvider);
}

/**
 * 選んでいる方式で翻訳できるか（キーを使う方式はキーがあるか。Phase 2 / Step 7-B。それより前は Anthropic のキーだけを見ていた）。
 * ブラウザ内蔵翻訳はキーを使わないので、このブラウザに Translator API があるかで決める（Step 7-C）
 */
export function hasTranslationKey(settings: AppSettings): boolean {
  if (settings.translationProvider === 'browser') return isBrowserTranslationSupported();
  return translationApiKey(settings) !== '';
}

/** どれか 1 つでも翻訳のキーがあるか（Phase 2 / Step 7-B。キーを使う方式だけを見る） */
export function hasAnyTranslationKey(settings: AppSettings): boolean {
  return KEYED_TRANSLATION_PROVIDERS.some((p) => translationKeyFor(settings, p) !== '');
}

/**
 * 選んだ方式で翻訳できなければ、キーのある方式に切り替える（Phase 2 / Step 7-B の W-2 を一般化。Step 7-C）。
 * キーの設定パネル・設定画面で、Gemini のキーだけを入れた人に訳が出るように使う。どれもなければ選んだ方式のまま
 */
export function usableTranslationProvider(settings: AppSettings, chosen: TranslationProviderId): TranslationProviderId {
  if (hasTranslationKey({ ...settings, translationProvider: chosen })) return chosen;
  return KEYED_TRANSLATION_PROVIDERS.find((p) => translationKeyFor(settings, p) !== '') ?? chosen;
}

/** 実際に使う段（仕上げの段がない方式では「仕上げあり」でも仮訳のみ。Phase 2 / Step 7-C） */
export function effectiveTranslationMode(settings: AppSettings): TranslationMode {
  return settings.translationProvider === 'browser' && settings.translationMode === 'haiku_opus' ? 'haiku_only' : settings.translationMode;
}

/**
 * 翻訳が実効的に有効か（翻訳 ON かつ選んでいる方式のキー設定済み）。CLAUDE.md §4-4
 * @param demo デモの会議か。デモの翻訳はダミーでキーを使わないため、キーの有無を見ない
 *   （設定のキーの欄に偽の値を入れて判定を通さない: Step 1 監査 N-1）
 */
export function isTranslationEffective(settings: AppSettings, demo = false): boolean {
  return settings.translationMode !== 'off' && (demo || hasTranslationKey(settings));
}

/** 実際に画面へ適用する表示モード（翻訳が実効 OFF なら強制的に原文のみ） */
export function effectiveDisplayMode(settings: AppSettings, demo = false): DisplayMode {
  return isTranslationEffective(settings, demo) ? settings.ui.displayMode : 'original_only';
}

/** テキストエリア入力（1 行 1 語）→ keyterms 配列。重複・空行を除去し UI 制限を適用 */
export function parseKeyterms(input: string): { terms: string[]; truncated: boolean } {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    const t = line.trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      all.push(t);
    }
  }
  const terms: string[] = [];
  let total = 0;
  for (const t of all) {
    if (terms.length >= KEYTERMS_MAX_COUNT || total + t.length > KEYTERMS_MAX_TOTAL_CHARS) break;
    terms.push(t);
    total += t.length;
  }
  return { terms, truncated: terms.length < all.length };
}
