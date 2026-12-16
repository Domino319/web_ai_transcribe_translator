/**
 * Anthropic Messages API をブラウザから直接呼ぶ（CLAUDE.md §3-2。Workers を経由しない）
 *
 * URL・ヘッダー・ボディ・レスポンス・エラーは docs/api_spec_verified.md §3 に記載のものだけを使う（CLAUDE.md §3-4）。
 * 公式 SDK は使わず fetch で呼ぶ（依存とバンドルサイズを増やさないため。§3.2 で Builder が選ぶとされている）。
 *
 * @security API キーは x-api-key ヘッダーにだけ載せる。キー・訳文・原文をログに出さない。
 *           エラーメッセージにはサーバーが返した error.message（キーを含まない）だけを使う。
 */
import { S } from '../ui/strings';
import { sleep, timeoutController, TranslationApiError, type BilledUsage, type PauseHint, type TokenUsage, type TranslationErrorKind } from './translationError';

export type { BilledUsage, PauseHint } from './translationError';

/** §3.1（2026-11-29 時点の最新版。日付サフィックスなしの固定スナップショット） */
export const HAIKU_MODEL = 'claude-haiku-5-5';
export const OPUS_MODEL = 'claude-opus-5-5';
/** 記録のあとの翻訳だけで使う（§6.9。2026-12-16） */
export const SONNET_MODEL = 'claude-sonnet-5-5';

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
  /** 取り消し（記録のあとの翻訳。Phase 2 / Step 8-C） */
  signal?: AbortSignal;
  /** 時間切れでも送り直すか（既定 true）。まとめて送る翻訳は 1 回の料金が大きいので、二重にかけないよう false にする */
  retryTimeout?: boolean;
}

/** 方式によらない形と同じ（translationError.ts の TokenUsage） */
export type MessagesUsage = TokenUsage;

export interface MessagesResponse {
  /** type === 'text' のブロックだけを連結したもの（§3.5: thinking ブロックを含めない） */
  text: string;
  model: string;
  usage: MessagesUsage;
}

/** エラーの種類（翻訳層の扱いを決める。方式によらない形: translationError.ts） */
export type AnthropicErrorKind = TranslationErrorKind;

/**
 * Claude の API の失敗（方式によらない TranslationApiError の 1 つ。Phase 2 / Step 7-B で共通の形に分けた）。
 * 429 で再試行を使い切った・再試行しない 429・retry-after が MAX_RETRY_AFTER_MS を超えた 429 には pause を付ける
 * （月間の支出上限の 429 は retry-after が付かず、解除されるまで失敗し続ける: §3.6）。
 */
export class AnthropicError extends TranslationApiError {
  constructor(
    kind: AnthropicErrorKind,
    message: string,
    status: number | null = null,
    errorType: string | null = null,
    billed: BilledUsage | null = null,
    pause: PauseHint | null = null
  ) {
    super(kind, message, status, errorType, billed, pause);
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


/** §3.6 の表から、ユーザーに見せる説明 */
function describeHttpError(status: number, errorType: string | null, serverMessage: string | null): string {
  const A = S.anthropic;
  const detail = serverMessage ? A.detail(serverMessage) : '';
  // §3.2: ZDR 組織はブラウザから呼べない（キーが有効でも 401）。キー不正と区別して表示する
  if (status === 401 && serverMessage?.startsWith('CORS requests are not allowed for this Organization')) {
    return A.corsOrg;
  }
  switch (status) {
    // 確認先（どこを見れば直るか）を添える。翻訳を止めたことはエンジンが書き足す
    case 400:
      return A.http400(detail);
    case 401:
      return A.http401(detail);
    case 402:
      return A.http402(detail);
    case 403:
      return A.http403(detail);
    case 404:
      return A.http404(detail);
    case 413:
      return A.http413(detail);
    case 429:
      // 止めた理由・再開の見込み（支出上限の可能性など）は、エンジンが retry-after の有無で書き足す
      return A.http429(detail);
    case 529:
      return A.http529(detail);
    default:
      return A.httpOther(status, errorType, detail);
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
  const { controller, cleanUp } = timeoutController(req.timeoutMs, req.signal);
  /** 時間切れ・取り消しの失敗。まとめて送る翻訳と取り消しは送り直さない */
  const aborted = (): Error => {
    const error = new AnthropicError('transient', S.anthropic.timeout(req.timeoutMs / 1000));
    return req.signal?.aborted || req.retryTimeout === false ? error : new RetryableError(error, null);
  };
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
    cleanUp();
    if (controller.signal.aborted) throw aborted();
    throw new RetryableError(new AnthropicError('transient', S.anthropic.network), null);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // 本文を読んでいる途中の時間切れ・取り消し（まとめて送る翻訳は本文が長い）
    if (controller.signal.aborted) throw aborted();
    json = null;
  } finally {
    cleanUp();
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

  if (!isObject(json)) throw new AnthropicError('unusable', S.anthropic.unreadable, res.status);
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
    throw new AnthropicError('unusable', S.anthropic.refusal, res.status, null, { model, usage });
  }
  if (stopReason === 'max_tokens') {
    throw new AnthropicError('unusable', S.anthropic.maxTokens, res.status, null, { model, usage });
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
      await sleep(wait, req.signal);
      if (req.signal?.aborted) throw e.error;
    }
  }
}
