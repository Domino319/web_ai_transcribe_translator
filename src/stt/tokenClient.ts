/**
 * Workers 経由で ElevenLabs 単回利用トークンを取得する（POST /api/elevenlabs/token）
 * @security API キーはこのリクエストのヘッダーに載せるだけで、ログ出力・保存しない（CLAUDE.md §3-1）。
 */
import type { ApiErrorResponse, ElevenLabsTokenResponse } from '../types/contracts';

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

const API_ERROR_CODES: readonly ApiErrorResponse['code'][] = ['MISSING_API_KEY', 'UPSTREAM_AUTH_FAILED', 'UPSTREAM_ERROR', 'RATE_LIMITED'];
/** 再試行しても解決しないエラー（RATE_LIMITED・UPSTREAM_ERROR は待てば通りうるので含めない） */
const FATAL_CODES: readonly ApiErrorResponse['code'][] = ['MISSING_API_KEY', 'UPSTREAM_AUTH_FAILED'];

function isApiError(v: unknown): v is ApiErrorResponse {
  return (
    typeof v === 'object' &&
    v !== null &&
    'error' in v &&
    typeof v.error === 'string' &&
    'code' in v &&
    typeof v.code === 'string' &&
    (API_ERROR_CODES as readonly string[]).includes(v.code)
  );
}

function isTokenResponse(v: unknown): v is ElevenLabsTokenResponse {
  return typeof v === 'object' && v !== null && 'token' in v && typeof v.token === 'string' && v.token !== '';
}

export async function fetchScribeToken(apiKey: string): Promise<string> {
  if (!apiKey.trim()) throw new TokenError('ElevenLabs API キーが設定されていません。', true);
  let res: Response;
  try {
    res = await fetch('/api/elevenlabs/token', {
      method: 'POST',
      headers: { 'X-ElevenLabs-Api-Key': apiKey.trim() },
      cache: 'no-store',
    });
  } catch {
    throw new TokenError('トークン発行 API に接続できませんでした。', false);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (res.ok && isTokenResponse(body)) return body.token;
  if (isApiError(body)) {
    throw new TokenError(body.error, FATAL_CODES.includes(body.code));
  }
  throw new TokenError(`トークン発行に失敗しました（HTTP ${res.status}）。`, false);
}
