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

export class AnthropicError extends Error {
  constructor(
    readonly kind: AnthropicErrorKind,
    message: string,
    readonly status: number | null = null,
    readonly errorType: string | null = null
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
    case 400:
      return `リクエストが拒否されました（支出上限に達した場合もこのエラーです）${detail}`;
    case 401:
      return `Anthropic API キーが無効です（設定を確認してください）${detail}`;
    case 402:
      return `Anthropic の支払い情報に問題があります（残高不足など）${detail}`;
    case 403:
      return `Anthropic API の権限がありません${detail}`;
    case 404:
      return `Anthropic API の対象が見つかりません${detail}`;
    case 413:
      return `翻訳リクエストが大きすぎます${detail}`;
    case 429:
      return `Anthropic API のレート制限です（月間の支出上限に達した場合は解除まで続きます）${detail}`;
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
    throw new AnthropicError(isFatalStatus(res.status) ? 'fatal' : 'transient', message, res.status, errorType);
  }

  if (!isObject(json)) throw new AnthropicError('unusable', 'Anthropic API の応答を読めませんでした', res.status);
  // §3.5: refusal（HTTP 200）と max_tokens は翻訳失敗として扱う
  const stopReason = str(json, 'stop_reason');
  if (stopReason === 'refusal') throw new AnthropicError('unusable', 'Claude が翻訳を拒否しました（refusal）', res.status);
  if (stopReason === 'max_tokens') throw new AnthropicError('unusable', '訳文が出力の上限（max_tokens）で途切れました', res.status);

  const parts: string[] = [];
  if (Array.isArray(json.content)) {
    for (const block of json.content) {
      if (isObject(block) && block.type === 'text') parts.push(str(block, 'text') ?? '');
    }
  }
  const usage = isObject(json.usage) ? json.usage : {};
  return {
    text: parts.join(''),
    model: str(json, 'model') ?? req.model,
    usage: {
      inputTokens: num(usage, 'input_tokens'),
      cacheCreationInputTokens: num(usage, 'cache_creation_input_tokens'),
      cacheReadInputTokens: num(usage, 'cache_read_input_tokens'),
      outputTokens: num(usage, 'output_tokens'),
    },
  };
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

/** Messages API を呼ぶ。再試行できる失敗は上限つきで再試行し、だめなら AnthropicError を投げる */
export async function createMessage(req: MessagesRequest): Promise<MessagesResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendOnce(req);
    } catch (e) {
      if (!(e instanceof RetryableError)) throw e;
      if (attempt >= MAX_RETRIES) throw e.error;
      const wait = e.retryAfter ?? BACKOFF_BASE_MS * 2 ** attempt;
      if (wait > MAX_RETRY_AFTER_MS) throw e.error;
      await sleep(wait);
    }
  }
}
