/**
 * Web会議リアルタイム文字起こし・翻訳ツール（Phase 1）
 * 共通データ型・モジュール間インターフェース契約
 *
 * 【不変条件】
 * - すべてのモジュール（Audio / STT / Translation / Storage / UI / Workers）はこの型を唯一の正とする。
 * - Phase 1 スコープ外のプロバイダー・機能向けフィールドを勝手に追加しないこと。
 */

// ============================================================================
// 1. 基本列挙・設定型（BYOK / UI / VAD / 2段階翻訳）
// ============================================================================

/**
 * 翻訳エンジンの動作モード。
 * Phase 2 / Step 7-B で翻訳の方式を選べるようにした。値の名前は保存済みの設定と互換を保つため変えず、意味を広げる:
 * - haiku_only: 仮訳のみ（どの方式でも、速さ重視の段だけ）
 * - haiku_opus: 仮訳 → 仕上げの 2 段階（仕上げの段を持たない方式では仮訳のみと同じ）
 */
export type TranslationMode = 'off' | 'haiku_only' | 'haiku_opus';

/**
 * 翻訳の方式（Phase 2 / Step 7-B で追加。docs/phase2_step7_plan.md §2 の 3）。
 * anthropic: Claude（Haiku → Opus）／ gemini: Gemini（docs/api_spec_verified.md §6.6.6）。
 * browser: ブラウザ内蔵翻訳（Chrome の Translator API。キー・費用なし・仮訳のみ。Phase 2 / Step 7-C。docs/api_spec_verified.md §6.1）。
 * あとで 'openai' を足す。保存された値が不正・欠けているときは 'anthropic'（Step 7-B より前の動き）
 */
export type TranslationProviderId = 'anthropic' | 'gemini' | 'browser';

/**
 * 字幕エリアの表示モード。original_only は翻訳 OFF のときだけの表示で、設定には保存しない
 * （以前の版で保存された値は、読み込むときに翻訳 OFF・dual に直す。2026-12-16）
 */
export type DisplayMode = 'dual' | 'translation_only' | 'original_only';

/** 字幕の文字サイズ */
export type FontSize = 'sm' | 'md' | 'lg';

/**
 * 画面の表示の言語（Phase 2 / Step 6 で追加。docs/phase2_step6_plan.md §2）。
 * 会議の言語（自動判定）や翻訳先の言語とは別のもの。
 */
export type UiLanguage = 'ja' | 'en';
/** 設定に保存する表示の言語。auto はブラウザの言語（navigator.languages の先頭が ja で始まれば日本語、それ以外は英語） */
export type UiLanguagePreference = 'auto' | UiLanguage;

/**
 * BYOK APIキー設定
 * @security ブラウザの localStorage のみに保存し、サーバーへ永続化しないこと
 */
export interface ApiKeyConfig {
  elevenLabsApiKey: string;
  anthropicApiKey: string;
  /** Gemini の API キー（Phase 2 / Step 7-B で追加。任意。空なら未設定） */
  geminiApiKey: string;
}

/** 無音カット（VAD）およびマイク入力設定 */
export interface AudioVadConfig {
  /** 自分のマイク音声を1ストリーム合成に含めるか */
  micEnabled: boolean;
  /** ブラウザ内蔵エコーキャンセル（デフォルト true） */
  echoCancellation: boolean;
  /** 無音カット機能の ON/OFF */
  vadEnabled: boolean;
  /** 発話検知の音量閾値（dBFS 目安: -50 〜 -20） */
  thresholdDb: number;
  /** 語頭欠け防止のプリロールバッファ長（推奨: 300〜500ms） */
  preRollMs: number;
  /** 語尾欠け防止のハングオーバー長（推奨: 500〜1000ms） */
  hangoverMs: number;
}

/** Claude 2段階翻訳（Haiku → Opus）の制御パラメータ */
export interface OpusRefinementConfig {
  /** 日本語（スペース区切りなし言語）で Opus 精製をスキップする文字数閾値（例: 15） */
  minCharsNonSpaced: number;
  /** 英語等のスペース区切り言語で Opus 精製をスキップする単語数閾値（例: 5） */
  minWordsSpaced: number;
  /** 同一話者の連続発話で Opus をまとめて発火させる文数上限（例: 3） */
  maxSentencesPerBatch: number;
  /** Opus に文脈として渡す直近の発言ブロック数（例: 6） */
  contextWindowBlocks: number;
  /** Anthropic Prompt Caching の有効化（デフォルト true） */
  enablePromptCaching: boolean;
}

/** アプリケーション全体設定（localStorage 保存対象） */
export interface AppSettings {
  apiKeys: ApiKeyConfig;
  translationMode: TranslationMode;
  /** 翻訳の方式（Phase 2 / Step 7-B で追加。既定 'anthropic'） */
  translationProvider: TranslationProviderId;
  /** 翻訳先の基準言語（ISO 639-1 準拠, デフォルト 'ja'） */
  targetLanguage: string;
  /** 検出言語 === targetLanguage の場合に翻訳をスキップするか（デフォルト true） */
  skipSameLanguage: boolean;
  /** 専門用語辞書（ElevenLabs Keyterm Prompting および Claude 翻訳プロンプトへ共有） */
  keyterms: string[];
  /** 会議の前提コンテキスト（プロジェクト名・議題など） */
  meetingContext: string;
  audio: AudioVadConfig;
  opusRefinement: OpusRefinementConfig;
  /**
   * 記録のあとの翻訳（「この会議を翻訳」）で最後に選んだモデル（Phase 2 / Step 8-C で追加。既定 ''）。
   * 空・キーのない方式のモデルなら、使える方式の最初のモデルにする（batchTranslator.ts の BATCH_MODELS）
   */
  batchTranslationModel: string;
  ui: {
    displayMode: DisplayMode;
    fontSize: FontSize;
    /**
     * 表示の言語（Phase 2 / Step 6 で追加。既定 'auto'）。保存された値が不正・欠けているときは 'auto' に戻す。
     * 切り替えたら設定を保存してページを読み込み直す（実行中に言語は変わらない）
     */
    language: UiLanguagePreference;
  };
}

// ============================================================================
// 2. リアルタイム接続・音声監視・コスト計測
// ============================================================================

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

/** ヘッダー音量メーター・VAD ランプ用のリアルタイム監視状態 */
export interface AudioMonitorState {
  /** 会議タブ音声の正規化レベル（0.0 〜 1.0） */
  tabLevel: number;
  /** マイク音声の正規化レベル（0.0 〜 1.0） */
  micLevel: number;
  /** VAD が発話中と判定して送信しているか */
  isSpeechActive: boolean;
  /** タブ音声トラックが正常に取得できているか */
  hasTabAudioTrack: boolean;
}

/**
 * セッション単位の推定 API 使用量・コスト。
 * haiku* は仮訳の段、opus* は仕上げの段のトークン（Phase 2 / Step 7-B で方式を選べるようにしたが、保存済みの記録と互換を保つため名前は変えない）。
 * estimatedCostUsd は、使った方式のモデルの単価で足した合計
 */
export interface SessionUsageMetrics {
  /** ElevenLabs へ実際に送信した音声時間（秒） */
  sttAudioSeconds: number;
  /** 仮訳の段（Claude なら Haiku）の累計入力・出力トークン */
  haikuInputTokens: number;
  haikuOutputTokens: number;
  /** 仕上げの段（Claude なら Opus）の累計入力・キャッシュ読込・出力トークン */
  opusInputTokens: number;
  opusCacheReadTokens: number;
  opusOutputTokens: number;
  /** 概算コスト合計（USD） */
  estimatedCostUsd: number;
}

// ============================================================================
// 3. 発話・翻訳データ構造（UI 描画 ＆ IndexedDB 永続化のコア）
// ============================================================================

export type TranslationStatus =
  | 'off'           // 翻訳機能自体が OFF
  | 'skipped'       // 同一言語スキップ対象
  | 'draft_pending' // Haiku 仮訳リクエスト中
  | 'draft_ready'   // Haiku 仮訳完了（Opus スキップまたは待機中）
  | 'refining'      // Opus 精製リクエスト中
  | 'refined'       // Opus 精製完了（確定訳）
  | 'error';        // 翻訳 API エラー（原文は保持・継続）

/**
 * 発話中（partial）の暫定データ
 * @invariant DB に保存しない。翻訳 API にも絶対に送信しない。
 */
export interface PartialUtterance {
  speakerId: string;
  detectedLanguage?: string;
  text: string;
  updatedAtMs: number;
}

/**
 * ElevenLabs Scribe から確定（committed）した 1 発話単位
 */
export interface UtteranceSegment {
  segmentId: string;
  timestampMs: number;
  speakerId: string;
  /** ElevenLabs が自動検出した言語コード（例: 'en', 'ja', 'zh', 'unknown'） */
  detectedLanguage: string;
  originalText: string;
  /** Haiku による即時仮訳 */
  draftTranslation?: string;
  /** Opus による精製済み確定訳 */
  refinedTranslation?: string;
  translationStatus: TranslationStatus;
  /** 翻訳失敗時のエラー概要（デバッグ・警告表示用） */
  translationError?: string;
  modelsUsed?: {
    stt: string;
    draft?: string;
    refine?: string;
  };
}

/**
 * UI 表示およびターン単位精製のための連続発言ブロック
 * 同一話者（speakerId）の連続発話を 1 ブロックに結合して高密度表示する。
 */
export interface SpeakerTurnBlock {
  blockId: string;
  sessionId: string;
  speakerId: string;
  startedAtMs: number;
  updatedAtMs: number;
  segments: UtteranceSegment[];
}

/** IndexedDB に保存される 1 会議分のセッションレコード */
export interface MeetingSession {
  sessionId: string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  targetLanguage: string;
  blocks: SpeakerTurnBlock[];
  usage: SessionUsageMetrics;
  /**
   * 記録を一時停止した区間（Phase 2 / Step 6.5 で追加。古い会議・一時停止しなかった会議にはない）。古い順。
   * 再開したときにだけ足す（一時停止したまま止めた区間は、そこで記録が終わっているので残さない）。
   * 区間をまたいで同じ話者の発言を 1 ブロックに結合しない（sessionBlocks.ts の appendSegmentToBlocks）
   */
  pauses?: RecordingPause[];
  /**
   * 話者の名前（Phase 2 / Step 7-A で追加。speakerId → 名前）。名前を付けた話者だけを持つ。
   * 表示・書き出しで `Speaker 1` の代わりに使う。翻訳の LLM には送らない（docs/phase2_step7_plan.md §2 の 2）。
   * 古い記録には無い（undefined は、名前を付けた話者がないのと同じ）
   */
  speakerNames?: Record<string, string>;
  /**
   * 音声ファイルから作った会議（Phase 2 / Step 8-A で追加）。ない会議はこれまでどおりの記録。
   * あるときは、createdAtMs は読み込んだ時刻、発言の timestampMs は「createdAtMs＋音声の先頭からの経過時間」で、
   * 画面と書き出しでは経過時間で出す
   */
  source?: FileSource;
}

/** 音声ファイルから作った会議の元のファイル（Phase 2 / Step 8-A）。音声そのものは保存しない */
export interface FileSource {
  kind: 'file';
  fileName: string;
  durationMs: number;
}

/** 記録を一時停止した区間（Phase 2 / Step 6.5） */
export interface RecordingPause {
  /** 一時停止した時刻（直前までの発言の確定を待ってから。直前の発言の timestampMs 以上） */
  startedAtMs: number;
  /** 再開した時刻（再開のあとの発言の timestampMs 以下） */
  endedAtMs: number;
}

/** 一覧表示用の軽量サマリー */
export interface MeetingSessionSummary {
  sessionId: string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  segmentCount: number;
  estimatedCostUsd: number;
  /**
   * 以下は履歴パネル（UX 案の画面 6）の表示用（Phase 2 / Step 2 で追加）。
   * 会議の記録（MeetingSession）から求める値で、IndexedDB の版 2 への更新時に既存の会議の分も作り直す。
   */
  /** 記録の長さ（開始から最後の発言まで。発言がなければ 0） */
  durationMs: number;
  /** 話者の数 */
  speakerCount: number;
  /** 検出された言語（ISO 639-1。多い順。unknown は含めない） */
  languages: string[];
  /** 訳文（仮訳・精製した訳）のある発言が 1 件でもあるか */
  hasTranslation: boolean;
}

/** JSON ローカルエクスポートのスキーマ */
export interface SessionExportJson {
  schemaVersion: '1.0';
  exportedAtIso: string;
  session: MeetingSession;
}

/** すべての会議をまとめた JSON エクスポートのスキーマ（設定の「すべて書き出す」。Phase 2 / Step 2 で追加） */
export interface AllSessionsExportJson {
  schemaVersion: '1.0';
  exportedAtIso: string;
  /** 新しい順 */
  sessions: MeetingSession[];
}

// ============================================================================
// 4. モジュール間アダプター契約（疎結合の強制）
// ============================================================================

export interface SttCallbacks {
  onPartial: (partial: PartialUtterance) => void;
  onCommitted: (segment: UtteranceSegment) => void;
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onError: (error: Error) => void;
}

/** 文字起こし（STT）層の抽象インターフェース */
export interface SttProviderAdapter {
  connect(params: {
    singleUseToken: string;
    keyterms: string[];
    callbacks: SttCallbacks;
  }): Promise<void>;
  /** 16kHz / 16bit / Mono PCM チャンクを送信 */
  sendPcmChunk(pcmInt16: Int16Array): void;
  disconnect(): void;
}

export interface TranslationResult {
  translatedText: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
}

/**
 * 翻訳層の抽象インターフェース（STT 層からは直接依存しない）。
 * Phase 2 / Step 7-B で方式（Claude・Gemini）に依存しない形にした。apiKey は選んだ方式のキー（キーを使わない方式では空）
 */
export interface TranslationProviderAdapter {
  /**
   * 各段で要求するモデル（推定コストの単価を引くのに使う。応答の model が別の文字列で返っても 0 にしないため: pricing.ts）。
   * Phase 2 / Step 7-B で追加。refine が null の方式は仕上げの段を持たない（ブラウザ内蔵翻訳。Step 7-C）。
   * そのときは翻訳の質に「仕上げあり」を選んでいても仮訳で確定し、refineSegments を呼ばない
   */
  readonly models: { readonly draft: string; readonly refine: string | null };

  /** 仮訳（速さ重視の段。Claude なら Haiku） */
  translateDraft(params: {
    apiKey: string;
    text: string;
    sourceLanguage: string;
    targetLanguage: string;
    keyterms: string[];
    meetingContext: string;
    recentContext: Array<{ speakerId: string; original: string; translation?: string }>;
  }): Promise<TranslationResult>;

  /** 仕上げ（ターン／バッチ単位の高精度の段。Claude なら Opus） */
  refineSegments(params: {
    apiKey: string;
    segments: Array<{
      segmentId: string;
      speakerId: string;
      sourceLanguage: string;
      originalText: string;
      draftTranslation?: string;
    }>;
    targetLanguage: string;
    keyterms: string[];
    meetingContext: string;
    recentContext: Array<{ speakerId: string; original: string; translation?: string }>;
    enablePromptCaching: boolean;
  }): Promise<{
    refinedBySegmentId: Record<string, string>;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
  }>;

  /**
   * 記録のあとで、発言をまとめて訳す（Phase 2 / Step 8-C で追加）。選んだモデルで 1 回で訳す（仮訳・仕上げの段はない）。
   * ない方式（ブラウザ内蔵翻訳・デモ）では「この会議を翻訳」を使えない。
   * 訳が返らなかった発言は translationBySegmentId に入れない（呼び出し側が抜けとして数える）
   */
  translateBatch?(params: {
    apiKey: string;
    model: string;
    segments: Array<{ segmentId: string; speakerId: string; sourceLanguage: string; originalText: string }>;
    targetLanguage: string;
    keyterms: string[];
    meetingContext: string;
    recentContext: Array<{ speakerId: string; original: string; translation?: string }>;
    signal: AbortSignal;
  }): Promise<{
    translationBySegmentId: Record<string, string>;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
  }>;
}

/** IndexedDB 永続化リポジトリ契約 */
/** 記録のあとの翻訳の 1 回分（Phase 2 / Step 8-C で追加） */
export interface TranslationBatch {
  /** 翻訳先の言語（会議の targetLanguage もこれに変える） */
  targetLanguage: string;
  /** 先に、会議の今の訳をすべて消すか（別の言語で訳し直すときの 1 回目） */
  clearExisting: boolean;
  segments: Array<{
    segmentId: string;
    result: { kind: 'translated'; text: string; model: string } | { kind: 'skipped' } | { kind: 'failed'; message: string };
  }>;
}

export interface SessionRepository {
  createSession(title: string, targetLanguage: string): Promise<MeetingSession>;
  appendCommittedSegment(sessionId: string, segment: UtteranceSegment): Promise<SpeakerTurnBlock>;
  updateSegmentTranslation(
    sessionId: string,
    segmentId: string,
    patch: Partial<
      Pick<
        UtteranceSegment,
        'draftTranslation' | 'refinedTranslation' | 'translationStatus' | 'translationError' | 'modelsUsed'
      >
    >
  ): Promise<void>;
  /**
   * 記録のあとの翻訳の 1 回分を、1 つのトランザクションで保存する（Phase 2 / Step 8-C で追加）。
   * 見つからない発言の分は飛ばす
   */
  saveTranslations(sessionId: string, batch: TranslationBatch): Promise<void>;
  updateUsage(sessionId: string, usage: SessionUsageMetrics): Promise<void>;
  /** 音声ファイルから作った会議を、発言も含めて一度に保存する（Phase 2 / Step 8-A で追加。途中までの会議を残さない） */
  saveImportedSession(session: MeetingSession): Promise<void>;
  getSession(sessionId: string): Promise<MeetingSession | null>;
  listSessions(): Promise<MeetingSessionSummary[]>;
  deleteSession(sessionId: string): Promise<void>;
  /** 会議のタイトルを変える（Phase 2 / Step 2 で追加。記録中・記録後のどちらでも） */
  updateTitle(sessionId: string, title: string): Promise<void>;
  /** 一時停止した区間を足す（Phase 2 / Step 6.5 で追加。同じ startedAtMs の区間がすでにあれば足さない） */
  addPause(sessionId: string, pause: RecordingPause): Promise<void>;
  /**
   * 話者の名前を変える（Phase 2 / Step 7-A で追加）。その会議のその話者の全部の発言に効く。
   * 名前は normalizeSpeakerName で整えた値を渡す。空文字なら名前を消し、元の表示（Speaker 1 など）に戻す
   */
  renameSpeaker(sessionId: string, speakerId: string, name: string): Promise<void>;
}

// ============================================================================
// 5. Cloudflare Workers API 契約（単回利用トークン発行のみ）
// ============================================================================

/**
 * POST /api/elevenlabs/token（リアルタイム用）・POST /api/elevenlabs/batch-token（音声ファイル用。Phase 2 / Step 8-A で追加）
 * ヘッダー `X-ElevenLabs-Api-Key` でユーザーのキーを受け取り、
 * メモリ上でのみ ElevenLabs へ中継して単回利用トークンを返す。
 * @security キーをログ出力・保存しないこと
 */
export interface ElevenLabsTokenResponse {
  token: string;
  expiresAtIso?: string;
}

/**
 * Worker が返すエラーの種類（Phase 2 / Step 6 で型に名前を付けた。値は Step 3 までと同じ）。
 * RATE_LIMITED: 同じ接続元（IP）からの発行が多すぎる（Phase 2 / Step 3 で追加。HTTP 429。少し待てば通るので、再試行してよい）
 */
export type ApiErrorCode = 'MISSING_API_KEY' | 'UPSTREAM_AUTH_FAILED' | 'UPSTREAM_ERROR' | 'RATE_LIMITED';

/**
 * code をさらに分けた理由（Phase 2 / Step 6 で追加。画面の文を選ぶためだけに使い、再試行するかは code だけで決める）。
 * - KEY_ID_USED_AS_KEY: キーの一覧に出る ID を貼り付けた（code は UPSTREAM_AUTH_FAILED）
 * - UPSTREAM_UNREACHABLE: ElevenLabs に接続できなかった
 * - UPSTREAM_UNREADABLE: ElevenLabs の応答を読み取れなかった
 * - UPSTREAM_NO_TOKEN: ElevenLabs の応答にトークンがなかった
 */
export type ApiErrorDetail = 'KEY_ID_USED_AS_KEY' | 'UPSTREAM_UNREACHABLE' | 'UPSTREAM_UNREADABLE' | 'UPSTREAM_NO_TOKEN';

/**
 * Phase 2 / Step 6 で変えた（Step 1 の再監査 N-a）: Worker は画面の文を作らず、種類（code・detail・upstreamStatus）だけを返す。
 * 文は画面の側（src/stt/tokenClient.ts）が表示の言語の辞書から選ぶ。Worker は src/ui/strings.ts を読み込まない。
 *
 * error は残す（英語の短い固定文。キー・上流の本文は入れない: CLAUDE.md §3-1）。理由: 開いたままの古い版のタブ
 * （Step 5 以前の tokenClient）は、error が文字列でないと応答をエラーと見なさず、キーの拒否（再試行しても直らない）も
 * 「再試行する失敗」として扱ってしまう。error があれば、古いタブも今までどおり code で再試行を決め、この文を表示する。
 * 新しい画面は error を表示に使わない（古い版の Worker が日本語の error を返しても、code から文を選ぶ）。
 */
export interface ApiErrorResponse {
  code: ApiErrorCode;
  /** code の細かい理由（なければ code だけで文を選ぶ） */
  detail?: ApiErrorDetail;
  /** 上流（ElevenLabs）の HTTP ステータス（UPSTREAM_AUTH_FAILED・UPSTREAM_ERROR で、上流が HTTP エラーを返したとき） */
  upstreamStatus?: number;
  /** 古い版のタブ向けの英語の短い固定文（上記）。新しい画面は表示に使わない */
  error: string;
}
