/**
 * Workers 経由で ElevenLabs 単回利用トークンを取得する（POST /api/elevenlabs/token）
 * Worker のエラーは種類（code など）で受け取り、文は表示の言語の辞書から選ぶ（Phase 2 / Step 6）
 * @security API キーはこのリクエストのヘッダーに載せるだけで、ログ出力・保存しない（CLAUDE.md §3-1）。
 */
import type { ApiErrorCode, ApiErrorDetail, ElevenLabsTokenResponse } from '../types/contracts';
import { S } from '../ui/strings';

export class TokenError extends Error {
  constructor(
    message: string,
    /** 再試行しても解決しない（キー未設定・キー拒否） */
    readonly fatal: boolean
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

const API_ERROR_CODES: readonly ApiErrorCode[] = ['MISSING_API_KEY', 'UPSTREAM_AUTH_FAILED', 'UPSTREAM_ERROR', 'RATE_LIMITED'];
const API_ERROR_DETAILS: readonly ApiErrorDetail[] = ['KEY_ID_USED_AS_KEY', 'UPSTREAM_UNREACHABLE', 'UPSTREAM_UNREADABLE', 'UPSTREAM_NO_TOKEN'];
/** 再試行しても解決しないエラー（RATE_LIMITED・UPSTREAM_ERROR は待てば通りうるので含めない） */
const FATAL_CODES: readonly ApiErrorCode[] = ['MISSING_API_KEY', 'UPSTREAM_AUTH_FAILED'];

/** Worker のエラーの応答から、画面に必要な種類だけを読む（error の文は使わない: contracts.ts の ApiErrorResponse） */
interface ParsedApiError {
  code: ApiErrorCode;
  detail: ApiErrorDetail | null;
  upstreamStatus: number | null;
}

function parseApiError(v: unknown): ParsedApiError | null {
  if (typeof v !== 'object' || v === null || !('code' in v)) return null;
  const code = API_ERROR_CODES.find((c) => c === v.code);
  if (!code) return null;
  const detail = 'detail' in v ? (API_ERROR_DETAILS.find((d) => d === v.detail) ?? null) : null;
  const upstreamStatus = 'upstreamStatus' in v && typeof v.upstreamStatus === 'number' ? v.upstreamStatus : null;
  return { code, detail, upstreamStatus };
}

/**
 * エラーの種類から、表示の言語の文を選ぶ（Phase 2 / Step 6。Worker は文を作らない: Step 1 の再監査 N-a）。
 * 古い版の Worker（detail・upstreamStatus を返さない）でも、code から文を選べる
 */
export function tokenErrorMessage(e: ParsedApiError): string {
  const T = S.token;
  switch (e.code) {
    case 'MISSING_API_KEY':
      return T.missingKey;
    case 'RATE_LIMITED':
      return T.rateLimited;
    case 'UPSTREAM_AUTH_FAILED':
      return e.detail === 'KEY_ID_USED_AS_KEY' ? T.keyIdUsedAsKey : T.authFailed(e.upstreamStatus);
    case 'UPSTREAM_ERROR':
      if (e.detail === 'UPSTREAM_UNREACHABLE') return T.upstreamUnreachable;
      if (e.detail === 'UPSTREAM_UNREADABLE') return T.upstreamUnreadable;
      if (e.detail === 'UPSTREAM_NO_TOKEN') return T.upstreamNoToken;
      return T.upstreamFailed(e.upstreamStatus);
  }
}

function isTokenResponse(v: unknown): v is ElevenLabsTokenResponse {
  return typeof v === 'object' && v !== null && 'token' in v && typeof v.token === 'string' && v.token !== '';
}

/** kind: 'realtime' は記録、'batch' は音声ファイルの文字起こし（Phase 2 / Step 8-A） */
export async function fetchScribeToken(apiKey: string, kind: 'realtime' | 'batch' = 'realtime', signal?: AbortSignal): Promise<string> {
  if (!apiKey.trim()) throw new TokenError(S.token.noKey, true);
  let res: Response;
  try {
    res = await fetch(kind === 'batch' ? '/api/elevenlabs/batch-token' : '/api/elevenlabs/token', {
      method: 'POST',
      headers: { 'X-ElevenLabs-Api-Key': apiKey.trim() },
      cache: 'no-store',
      signal,
    });
  } catch {
    throw new TokenError(S.token.unreachable, false);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok && isTokenResponse(body)) return body.token;
  const apiError = parseApiError(body);
  if (apiError) {
    throw new TokenError(tokenErrorMessage(apiError), FATAL_CODES.includes(apiError.code));
  }
  throw new TokenError(S.token.failed(res.status), false);
}
