/**
 * Gemini の generateContent をブラウザから直接呼ぶ（CLAUDE.md §3-2。Workers を経由しない。Phase 2 / Step 7-B）
 *
 * URL・ヘッダー・ボディ・レスポンス・エラーは docs/api_spec_verified.md §6.3・§6.6 に記録したものだけを使う（CLAUDE.md §3-4）。
 * - 入口は generateContent（§6.6.6: Interactions と速さは同程度で、エラーの形を実測済み）。SDK は使わず fetch で呼ぶ。
 * - エラーは Google の形 { error: { code: 数値, message, status: "INVALID_ARGUMENT" など, details: [{ reason }] } }（§6.6.1・§6.6.6）。
 *   キーの誤りは 400 と reason API_KEY_INVALID で返る（401 ではない）。
 * - 再試行は Claude と同じ方針（429・500・502〜504 を上限つきで。§6.3「429・503 は指数的に待って再試行、400・402・403 は再試行しない」）。
 *
 * @security API キーは x-goog-api-key ヘッダーにだけ載せる（URL の ?key= には載せない）。キー・訳文・原文をログに出さない。
 *           エラーメッセージにはサーバーが返した error.message（キーを含まない）だけを使う。
 */
import { S } from '../ui/strings';
import { sleep, timeoutController, TranslationApiError, type BilledUsage, type PauseHint, type TokenUsage, type TranslationErrorKind } from './translationError';

/** §6.6.6（2026-12-11 に読み直し・実測） */
export const GEMINI_DRAFT_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_REFINE_MODEL = 'gemini-4-hydrogen';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const MAX_RETRIES = 2;
const BACKOFF_BASE_MS = 1000;
/** 待つ時間がこれより長ければ待たずに失敗にする（1 日の上限などで長く続く制限） */
const MAX_RETRY_AFTER_MS = 20_000;
/** キーの確認（モデルの一覧）の時間の上限 */
const CHECK_TIMEOUT_MS = 15_000;

/** §6.6.6: generateContent の thinkingConfig.thinkingLevel（MINIMAL は 3.8-flash・Gemini 4 で使えない） */
export type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export interface GenerateRequest {
  apiKey: string;
  model: string;
  /** systemInstruction（テキストのみ: §6.6.6） */
  systemText: string;
  userText: string;
  /** 思考のトークンを含む出力の上限（§6.6.6） */
  maxOutputTokens: number;
  thinkingLevel: ThinkingLevel;
  timeoutMs: number;
  /** 取り消し（記録のあとの翻訳。Phase 2 / Step 8-C） */
  signal?: AbortSignal;
  /** 時間切れでも送り直すか（既定 true）。まとめて送る翻訳は 1 回の料金が大きいので、二重にかけないよう false にする */
  retryTimeout?: boolean;
}

export interface GenerateResponse {
  text: string;
  model: string;
  usage: TokenUsage;
}

export class GeminiError extends TranslationApiError {
  constructor(
    kind: TranslationErrorKind,
    message: string,
    status: number | null = null,
    errorType: string | null = null,
    billed: BilledUsage | null = null,
    pause: PauseHint | null = null
  ) {
    super(kind, message, status, errorType, billed, pause);
    this.name = 'GeminiError';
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


/** Google の形のエラーの中身 */
interface GoogleError {
  status: string | null;
  message: string | null;
  /** details[].reason（API_KEY_INVALID など） */
  reasons: string[];
  /** details の RetryInfo.retryDelay（"30s" など）を ms にしたもの。なければ null */
  retryDelayMs: number | null;
}

function readGoogleError(json: unknown): GoogleError {
  const err = isObject(json) && isObject(json.error) ? json.error : null;
  const out: GoogleError = { status: err ? str(err, 'status') : null, message: err ? str(err, 'message') : null, reasons: [], retryDelayMs: null };
  const details = err && Array.isArray(err.details) ? err.details : [];
  for (const d of details) {
    if (!isObject(d)) continue;
    const reason = str(d, 'reason');
    if (reason) out.reasons.push(reason);
    const delay = str(d, 'retryDelay');
    const m = delay ? /^(\d+(?:\.\d+)?)s$/.exec(delay) : null;
    if (m) out.retryDelayMs = Math.round(Number(m[1]) * 1000);
  }
  return out;
}

/** 待つ時間: retry-after ヘッダー（秒）か RetryInfo の retryDelay。どちらもなければ null */
function retryAfterMs(res: Response, g: GoogleError): number | null {
  const v = res.headers.get('retry-after')?.trim();
  const sec = v ? Number(v) : NaN;
  if (Number.isFinite(sec) && sec >= 0) return sec * 1000;
  return g.retryDelayMs;
}

/** キーの誤りか（§6.6.1: 400 と reason API_KEY_INVALID。401 で返る場合も含める） */
function isKeyInvalid(status: number, g: GoogleError): boolean {
  return status === 401 || g.reasons.includes('API_KEY_INVALID') || g.status === 'UNAUTHENTICATED';
}

/** 画面に出す説明（確認先を添える。翻訳を止めたことはエンジンが書き足す） */
function describeHttpError(status: number, g: GoogleError): string {
  const G = S.gemini;
  // Google の文は「.」で終わることが多い。後ろに文を続けるので、終わりの句点を落とす（「.。」にしない）
  const detail = g.message ? G.detail(g.message.trim().replace(/[.。]+$/, '')) : '';
  if (isKeyInvalid(status, g)) return G.keyInvalid(detail);
  switch (status) {
    case 400:
      return G.http400(detail);
    case 403:
      return G.http403(detail);
    case 404:
      return G.http404(detail);
    case 429:
      return G.http429(detail);
    case 500:
    case 502:
    case 503:
    case 504:
      return G.http5xx(status, detail);
    default:
      return G.httpOther(status, g.status, detail);
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status >= 502;
}

function isFatalStatus(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

function buildBody(req: GenerateRequest): string {
  return JSON.stringify({
    systemInstruction: { parts: [{ text: req.systemText }] },
    contents: [{ role: 'user', parts: [{ text: req.userText }] }],
    generationConfig: { maxOutputTokens: req.maxOutputTokens, thinkingConfig: { thinkingLevel: req.thinkingLevel } },
  });
}

/** usageMetadata を方式によらない形に（思考のトークンは出力として課金されるので出力に足す: §6.6.6） */
function readUsage(json: JsonObject): TokenUsage {
  const u = isObject(json.usageMetadata) ? json.usageMetadata : {};
  const prompt = num(u, 'promptTokenCount');
  const cached = Math.min(prompt, num(u, 'cachedContentTokenCount'));
  return {
    inputTokens: prompt - cached,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: cached,
    outputTokens: num(u, 'candidatesTokenCount') + num(u, 'thoughtsTokenCount'),
  };
}

class RetryableError extends Error {
  constructor(
    readonly error: GeminiError,
    readonly retryAfter: number | null
  ) {
    super(error.message);
  }
}

/** HTTP のヘッダーに入れられない文字（日本語など）を含むキー。fetch が TypeError を投げ、通信エラーに見えてしまうので先に分ける */
function hasInvalidHeaderChars(key: string): boolean {
  return !/^[\x21-\x7e]*$/.test(key);
}

async function sendOnce(req: GenerateRequest): Promise<GenerateResponse> {
  if (hasInvalidHeaderChars(req.apiKey)) throw new GeminiError('fatal', S.gemini.keyInvalid(''), null, 'INVALID_KEY_CHARS');
  const { controller, cleanUp } = timeoutController(req.timeoutMs, req.signal);
  /** 時間切れ・取り消しの失敗。まとめて送る翻訳と取り消しは送り直さない */
  const aborted = (): Error => {
    const error = new GeminiError('transient', S.gemini.timeout(req.timeoutMs / 1000));
    return req.signal?.aborted || req.retryTimeout === false ? error : new RetryableError(error, null);
  };
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/models/${encodeURIComponent(req.model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': req.apiKey, 'content-type': 'application/json' },
      body: buildBody(req),
      signal: controller.signal,
    });
  } catch (e) {
    cleanUp();
    if (controller.signal.aborted) throw aborted();
    throw new RetryableError(new GeminiError('transient', S.gemini.network), null);
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    // 本文を読んでいる途中に時間切れで止めたなら、時間切れ（再試行できる）として扱う
    if (controller.signal.aborted) throw aborted();
    json = null;
  } finally {
    cleanUp();
  }

  if (!res.ok) {
    const g = readGoogleError(json);
    const message = describeHttpError(res.status, g);
    const errorType = g.reasons[0] ?? g.status;
    if (isRetryableStatus(res.status)) throw new RetryableError(new GeminiError('transient', message, res.status, errorType), retryAfterMs(res, g));
    throw new GeminiError(isFatalStatus(res.status) ? 'fatal' : 'transient', message, res.status, errorType);
  }

  if (!isObject(json)) throw new GeminiError('unusable', S.gemini.unreadable, res.status);
  const usage = readUsage(json);
  const model = str(json, 'modelVersion') ?? req.model;
  // 入力が拒否された（promptFeedback.blockReason）。入力は課金されうるため使用量を付ける
  const feedback = isObject(json.promptFeedback) ? json.promptFeedback : null;
  if (feedback && str(feedback, 'blockReason')) {
    throw new GeminiError('unusable', S.gemini.blocked, res.status, str(feedback, 'blockReason'), { model, usage });
  }
  const candidate = Array.isArray(json.candidates) && isObject(json.candidates[0]) ? json.candidates[0] : null;
  const finishReason = candidate ? str(candidate, 'finishReason') : null;
  if (finishReason === 'MAX_TOKENS') throw new GeminiError('unusable', S.gemini.maxTokens, res.status, finishReason, { model, usage });
  // STOP 以外（SAFETY・RECITATION など）は訳文として使わない
  if (finishReason !== null && finishReason !== 'STOP') {
    throw new GeminiError('unusable', S.gemini.blocked, res.status, finishReason, { model, usage });
  }
  const content = candidate && isObject(candidate.content) ? candidate.content : null;
  const parts: string[] = [];
  if (content && Array.isArray(content.parts)) {
    for (const p of content.parts) {
      // 思考の要約（thought: true）は訳文に含めない
      if (isObject(p) && p.thought !== true) parts.push(str(p, 'text') ?? '');
    }
  }
  return { text: parts.join(''), model, usage };
}

function withPauseIf429(e: RetryableError): GeminiError {
  const err = e.error;
  if (err.status !== 429) return err;
  return new GeminiError(err.kind, err.message, err.status, err.errorType, null, { retryAfterMs: e.retryAfter });
}

/** generateContent を呼ぶ。再試行できる失敗は上限つきで再試行し、だめなら GeminiError を投げる */
export async function generateContent(req: GenerateRequest): Promise<GenerateResponse> {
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

/**
 * キーを確かめる（モデルの一覧を 1 件だけ取る。生成をしないのでトークンを使わない: §6.6.6）。
 * 成功なら何も返さず、失敗なら GeminiError を投げる（fatal ならキーの問題）。
 */
export async function checkGeminiKey(apiKey: string): Promise<void> {
  if (hasInvalidHeaderChars(apiKey)) throw new GeminiError('fatal', S.gemini.keyInvalid(''), null, 'INVALID_KEY_CHARS');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}/models?pageSize=1`, { headers: { 'x-goog-api-key': apiKey }, signal: controller.signal });
  } catch (e) {
    const timedOut = e instanceof DOMException && e.name === 'AbortError';
    throw new GeminiError('transient', timedOut ? S.gemini.timeout(CHECK_TIMEOUT_MS / 1000) : S.gemini.network);
  } finally {
    clearTimeout(timer);
  }
  if (res.ok) return;
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  const g = readGoogleError(json);
  throw new GeminiError(isFatalStatus(res.status) ? 'fatal' : 'transient', describeHttpError(res.status, g), res.status, g.reasons[0] ?? g.status);
}
