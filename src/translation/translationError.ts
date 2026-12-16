/**
 * 翻訳の API（Claude・Gemini）の失敗の共通の形（Phase 2 / Step 7-B）。
 * 翻訳エンジンはこの形だけを見て、一時停止・課金の加算・表示を決める（方式に依存しない）。
 * 文字起こし・保存の流れには影響させない（CLAUDE.md §3-3）。
 *
 * @security message にはキーを含めない（サーバーが返したエラーの説明だけを使う）。
 */

/** 待つ。取り消されたらすぐ終わる（再試行の前の待ち。Claude・Gemini で共通） */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * 時間切れと取り消しのどちらでも止まる AbortController（Claude・Gemini で共通。Phase 2 / Step 8-C）。
 * 応答を読み終わったら cleanUp を呼ぶ
 */
export function timeoutController(timeoutMs: number, signal?: AbortSignal): { controller: AbortController; cleanUp: () => void } {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  const timer = setTimeout(abort, timeoutMs);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  return {
    controller,
    cleanUp: () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    },
  };
}

/** 失敗の種類（翻訳層の扱いを決める） */
export type TranslationErrorKind =
  /** キー不正・失効・権限・支払い・支出上限・リクエスト不正など。同じキーで何度送っても直らない */
  | 'fatal'
  /** レート制限・過負荷・サーバーエラー・通信エラー・タイムアウト。再試行の上限を超えた */
  | 'transient'
  /** 応答はあったが訳文として使えない（拒否・出力の上限・空の応答） */
  | 'unusable';

/** 課金されたトークン（方式によらない形。Claude の usage と同じ項目） */
export interface TokenUsage {
  /** キャッシュの読み込みを含まない入力 */
  inputTokens: number;
  /** キャッシュの書き込み（通常の入力として数える: pricing.ts の近似）。書き込みを分けて返さない方式では 0 */
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  /** 出力（思考のトークンが出力として課金される方式では、それを含む） */
  outputTokens: number;
}

/**
 * 応答はあったが使えなかった（unusable）ときに、課金された分。
 * 拒否・出力の上限・空の応答も課金されるため、推定コストに足すのに使う（Step 3 監査 W-3）。
 */
export interface BilledUsage {
  /** 応答の model（料金は要求したモデルで引く: pricing.ts） */
  model: string;
  usage: TokenUsage;
}

/**
 * 一時停止すべき失敗の印（Step 3 監査 W-2）。
 * 429 で再試行を使い切った・再試行しない 429・retry-after が長すぎる 429 に付ける。
 */
export interface PauseHint {
  /** retry-after の ms。付いていなければ null（エンジンが FATAL_PAUSE_MS で止める） */
  retryAfterMs: number | null;
}

export class TranslationApiError extends Error {
  constructor(
    readonly kind: TranslationErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly errorType: string | null = null,
    /** unusable のとき、課金された使用量（W-3） */
    readonly billed: BilledUsage | null = null,
    /** 一時停止すべき失敗のとき（W-2） */
    readonly pause: PauseHint | null = null
  ) {
    super(message);
    this.name = 'TranslationApiError';
  }
}
