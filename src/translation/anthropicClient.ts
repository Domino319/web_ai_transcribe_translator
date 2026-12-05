/**
 * Anthropic Messages API をブラウザから直接呼ぶ（CLAUDE.md §3-2。Workers を経由しない）
 *
 * URL・ヘッダー・ボディ・レスポンス・エラーは docs/api_spec_verified.md §3 に記載のものだけを使う（CLAUDE.md §3-4）。
 * 公式 SDK は使わず fetch で呼ぶ（依存とバンドルサイズを増やさないため。§3.2 で Builder が選ぶとされている）。
 *
 * @security API キーは x-api-key ヘッダーにだけ載せる。キー・訳文・原文をログに出さない。
 *           エラーメッセージにはサーバーが返した error.message（キーを含まない）だけを使う。
 */

/** §3.1（2026-11-29 時点の最新版。日付サフィックスなしの固定スナップショット） */
export const HAIKU_MODEL = 'claude-haiku-5-5';
export const OPUS_MODEL = 'claude-opus-5-5';

/** §3.2 */
const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2026-10-21';

/** 再試行の上限回数（§3.6: SDK を使わない場合は回数に上限を設ける） */
const MAX_RETRIES = 2;
/** retry-after がないときの待ち（指数バックオフ。§3.6: SDK は 0.5〜8 秒） */
const BACKOFF_BASE_MS = 1000;
/** retry-after がこれより長ければ待たずに失敗にする（月間の支出上限などで長く続く制限） */
const MAX_RETRY_AFTER_MS = 20_000;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface SystemBlock {
  type: 'text';
  text: string;
  /** §3.4: ブロック単位のキャッシュ指定（既定 TTL 5 分） */
  cache_control?: { type: 'ephemeral' };
}

export interface MessagesRequest {
  apiKey: string;
  model: string;
  maxTokens: number;
  system: SystemBlock[];
  userText: string;
  effort: Effort;
  /**
   * Haiku 5.5: effort が high 以下のときだけ { type: 'disabled' } にできる。
   * Opus 5.5: disabled を送ると 400 になるため、必ず false（thinking フィールドを省略する）（§3.3）
   */
  disableThinking: boolean;
  timeoutMs: number;
}

export interface MessagesUsage {
  inputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  outputTokens: number;
}

export interface MessagesResponse {
  /** type === 'text' のブロックだけを連結したもの（§3.5: thinking ブロックを含めない） */
  text: string;
  model: string;
  usage: MessagesUsage;
}

/** エラーの種類（翻訳層の扱いを決める） */
export type AnthropicErrorKind =
  /** キー不正・失効・権限・支払い・支出上限・リクエスト不正など。同じキーで何度送っても直らない */
  | 'fatal'
  /** レート制限・過負荷・サーバーエラー・通信エラー・タイムアウト。再試行の上限を超えた */
  | 'transient'
  /** 応答はあったが訳文として使えない（refusal・max_tokens・空の応答） */
  | 'unusable';

/**
 * 応答はあったが使えなかった（unusable）ときに、課金された分。
 * HTTP 200 の max_tokens・refusal・空の応答も課金されるため、推定コストに足すのに使う（Step 3 監査 W-3）。
 */
export interface BilledUsage {
  /** 応答の model（料金は要求したモデルで引く: pricing.ts） */
  model: string;
  usage: MessagesUsage;
}

/**
 * 一時停止すべき失敗の印（Step 3 監査 W-2）。
 * 429 で再試行を使い切った・再試行しない 429・retry-after が MAX_RETRY_AFTER_MS を超えた 429 に付ける
 * （月間の支出上限の 429 は retry-after が付かず、解除されるまで失敗し続ける: §3.6）。
 */
export interface PauseHint {
  /** retry-after の ms。付いていなければ null（エンジンが FATAL_PAUSE_MS で止める） */
  retryAfterMs: number | null;
}

export class AnthropicError extends Error {
  constructor(
    readonly kind: AnthropicErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly errorType: string | null = null,
    /** unusable のとき、課金された使用量（W-3） */
    readonly billed: BilledUsage | null = null,
    /** 一時停止すべき失敗のとき（W-2） */
    readonly pause: PauseHint | null = null
  ) {
    super(message);
    this.name = 'AnthropicError';
  }
}

type JsonObject = Record<string, unknown>;
function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function num(o: JsonObject, key: string): number {
  const v = o[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function str(o: JsonObject, key: string): string | null {
  const v = o[key];
  return typeof v === 'string' ? v : null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** §3.6 の表から、ユーザーに見せる説明 */
function describeHttpError(status: number, errorType: string | null, serverMessage: string | null): string {
  const detail = serverMessage ? `: ${serverMessage}` : '';
  // §3.2: ZDR 組織はブラウザから呼べない（キーが有効でも 401）。キー不正と区別して表示する
  if (status === 401 && serverMessage?.startsWith('CORS requests are not allowed for this Organization')) {
    return 'この Anthropic の組織はブラウザからの利用が許可されていません（ゼロデータ保持の組織など）。キーは有効でも翻訳できません';
  }
  switch (status) {
    // 確認先（どこを見れば直るか）を添える。翻訳を止めたことはエンジンが書き足す
    case 400:
      return `リクエストが拒否されました${detail}。支出上限に達した可能性があります。Anthropic のコンソールで確認できます`;
    case 401:
      return `Anthropic API キーが無効です${detail}。API キーを確認してください`;
    case 402:
      return `Anthropic の支払い情報に問題があります（残高不足など）${detail}。Anthropic のコンソールで残高を確認してください`;
    case 403:
      return `Anthropic API の権限がありません${detail}。API キーを確認してください`;
    case 404:
      return `Anthropic API の対象が見つかりません${detail}`;
    case 413:
      return `翻訳リクエストが大きすぎます${detail}`;
    case 429:
      // 止めた理由・再開の見込み（支出上限の可能性など）は、エンジンが retry-after の有無で書き足す
      return `Anthropic API のレート制限です${detail}`;
    case 529:
      return `Anthropic API が過負荷です${detail}`;
    default:
      return `Anthropic API エラー（HTTP ${status}${errorType ? ` ${errorType}` : ''}）${detail}`;
  }
}

/** 再試行してよい HTTP エラーか（§3.6） */
function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 504 || status === 529 || status >= 502;
}

/** 同じキーで送り直しても直らないエラーか（§3.6: 400・401・402・403・404・413） */
function isFatalStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** retry-after（秒）を ms に。読めなければ null（CORS で公開されていないヘッダーは読めない） */
function retryAfterMs(res: Response): number | null {
  const v = res.headers.get('retry-after');
  if (!v) return null;
  const sec = Number(v);
  return Number.isFinite(sec) && sec >= 0 ? sec * 1000 : null;
}

function buildBody(req: MessagesRequest): string {
  const body: JsonObject = {
    model: req.model,
    max_tokens: req.maxTokens,
    system: req.system,
    messages: [{ role: 'user', content: req.userText }],
    // §3.3: effort は output_config の中に置く。temperature 等は 2026-10-21 版では送ると 400 になるため送らない
    output_config: { effort: req.effort },
  };
  if (req.disableThinking) body.thinking = { type: 'disabled' };
  return JSON.stringify(body);
}

/** 1 回送る。成功ならレスポンス、失敗なら AnthropicError（retryAfter 付き）を投げる */
async function sendOnce(req: MessagesRequest): Promise<MessagesResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  let res: Response;
  try {
    res = await fetch(MESSAGES_URL, {
      method: 'POST',
      headers: {
        'x-api-key': req.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },
      body: buildBody(req),
      signal: controller.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const timedOut = e instanceof DOMException && e.name === 'AbortError';
    throw new RetryableError(
      new AnthropicError('transient', timedOut ? `Anthropic API の応答が ${req.timeoutMs / 1000} 秒以内にありませんでした` : 'Anthropic API に接続できませんでした（ネットワークエラー）'),
      null
    );
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    // §3.6: { type: "error", error: { type, message }, request_id }
    const err = isObject(json) && isObject(json.error) ? json.error : null;
    const errorType = err ? str(err, 'type') : null;
    const serverMessage = err ? str(err, 'message') : null;
    const message = describeHttpError(res.status, errorType, serverMessage);
    const shouldRetryHeader = res.headers.get('x-should-retry');
    if (isRetryableStatus(res.status) && shouldRetryHeader !== 'false') {
      throw new RetryableError(new AnthropicError('transient', message, res.status, errorType), retryAfterMs(res));
    }
    // x-should-retry: false の 429 も、再試行を使い切った 429 と同じく一時停止させる（W-2）
    const pause = res.status === 429 ? { retryAfterMs: retryAfterMs(res) } : null;
    throw new AnthropicError(isFatalStatus(res.status) ? 'fatal' : 'transient', message, res.status, errorType, null, pause);
  }

  if (!isObject(json)) throw new AnthropicError('unusable', 'Anthropic API の応答を読めませんでした', res.status);
  const usageJson = isObject(json.usage) ? json.usage : {};
  const usage: MessagesUsage = {
    inputTokens: num(usageJson, 'input_tokens'),
    cacheCreationInputTokens: num(usageJson, 'cache_creation_input_tokens'),
    cacheReadInputTokens: num(usageJson, 'cache_read_input_tokens'),
    outputTokens: num(usageJson, 'output_tokens'),
  };
  const model = str(json, 'model') ?? req.model;
  // §3.5: refusal（HTTP 200）と max_tokens は翻訳失敗として扱う。どちらも課金されるため使用量を付けて投げる（W-3）
  const stopReason = str(json, 'stop_reason');
  if (stopReason === 'refusal') {
    throw new AnthropicError('unusable', 'Claude が翻訳を拒否しました（refusal）', res.status, null, { model, usage });
  }
  if (stopReason === 'max_tokens') {
    throw new AnthropicError('unusable', '訳文が出力の上限（max_tokens）で途切れました', res.status, null, { model, usage });
  }

  const parts: string[] = [];
  if (Array.isArray(json.content)) {
    for (const block of json.content) {
      if (isObject(block) && block.type === 'text') parts.push(str(block, 'text') ?? '');
    }
  }
  return { text: parts.join(''), model, usage };
}

/** 再試行できる失敗（内部用） */
class RetryableError extends Error {
  constructor(
    readonly error: AnthropicError,
    readonly retryAfter: number | null
  ) {
    super(error.message);
  }
}

/**
 * 再試行をあきらめた失敗を返す。429 なら一時停止の印を付ける（W-2）。
 * 500 系・529・通信エラー・タイムアウトは印を付けない（一時停止しない）。
 */
function withPauseIf429(e: RetryableError): AnthropicError {
  const err = e.error;
  if (err.status !== 429) return err;
  return new AnthropicError(err.kind, err.message, err.status, err.errorType, null, { retryAfterMs: e.retryAfter });
}

/** Messages API を呼ぶ。再試行できる失敗は上限つきで再試行し、だめなら AnthropicError を投げる */
export async function createMessage(req: MessagesRequest): Promise<MessagesResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendOnce(req);
    } catch (e) {
      if (!(e instanceof RetryableError)) throw e;
      const wait = e.retryAfter ?? BACKOFF_BASE_MS * 2 ** attempt;
      if (attempt >= MAX_RETRIES || wait > MAX_RETRY_AFTER_MS) throw withPauseIf429(e);
      await sleep(wait);
    }
  }
}
