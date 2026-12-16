/**
 * Cloudflare Worker（Phase 1。Phase 2 / Step 3 でトークン発行に連打対策を追加）
 *
 * - 静的アセットは ASSETS バインディングから配信する。
 * - /api/* だけを Worker で処理する。
 *   - GET  /api/health: 疎通確認
 *   - POST /api/elevenlabs/token: ElevenLabs 単回利用トークン発行の中継（docs/api_spec_verified.md §1）。接続元の IP ごとに回数を制限する
 *   - POST /api/elevenlabs/batch-token: 同じ中継の、音声ファイルの文字起こし用（§6.8。Phase 2 / Step 8-A）。回数の枠は上と共用。
 *     音声ファイルはブラウザから ElevenLabs に直接送り、この Worker は通らない
 *
 * エラーは種類（code・detail・upstreamStatus）だけを返し、画面の文は作らない（Phase 2 / Step 6。Step 1 の再監査 N-a）。
 * 文は画面の側（src/stt/tokenClient.ts）が表示の言語の辞書から選ぶ。このファイルは src/ui/strings.ts を読み込まない。
 *
 * @security リクエストヘッダー・ボディ・API キー・上流のレスポンス本文を console.log 等で出力しないこと。
 *   エラーメッセージにも埋め込まない（CLAUDE.md §3-1）。キーはこのリクエストの処理中だけメモリ上で扱う。
 */
import type { ApiErrorCode, ApiErrorDetail, ApiErrorResponse, ElevenLabsTokenResponse } from '../types/contracts';

interface Env {
  ASSETS: Fetcher;
  /** トークン発行の連打対策（wrangler.jsonc の ratelimits。docs/phase2_research.md §4） */
  TOKEN_LIMITER: RateLimit;
}

/** トークンを発行する入口と上流の URL（docs/api_spec_verified.md §1・§6.8）。種類は入口で決まり、利用者の入力からは作らない */
const TOKEN_ROUTES: ReadonlyMap<string, string> = new Map([
  ['/api/elevenlabs/token', 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe'],
  ['/api/elevenlabs/batch-token', 'https://api.elevenlabs.io/v1/single-use-token/batch_scribe'],
]);
/** トークンの有効期限（発行から 15 分。docs/api_spec_verified.md §1） */
const TOKEN_TTL_MS = 15 * 60 * 1000;
/** ブラウザから API キーを受け取るヘッダー（contracts.ts ElevenLabsTokenResponse の注記） */
const API_KEY_HEADER = 'X-ElevenLabs-Api-Key';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      // public/_headers は Worker の応答に効かないため、ここで付ける（Step 4）
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  });
}

/**
 * 古い版のタブ向けの英語の短い固定文（contracts.ts の ApiErrorResponse の error。新しい画面は表示に使わない）。
 * キー・上流の本文は入れない（CLAUDE.md §3-1）
 */
const LEGACY_ERROR_TEXT: Readonly<Record<ApiErrorCode, string>> = {
  MISSING_API_KEY: 'No ElevenLabs API key was provided.',
  UPSTREAM_AUTH_FAILED: 'ElevenLabs rejected the API key.',
  UPSTREAM_ERROR: 'Could not get a token from ElevenLabs.',
  RATE_LIMITED: 'Too many requests. Please wait a moment and try again.',
};

function apiError(status: number, code: ApiErrorCode, extra: { detail?: ApiErrorDetail; upstreamStatus?: number } = {}): Response {
  const body: ApiErrorResponse = { code, ...extra, error: LEGACY_ERROR_TEXT[code] };
  return json(body, status);
}

/** 制限の窓（wrangler.jsonc の TOKEN_LIMITER の period と同じ 60 秒）。429 の Retry-After に使う */
const RATE_LIMIT_PERIOD_S = 60;

/**
 * 上流の 400 が「キーの ID をキーとして使った」（detail.status === 'api_key_id_used_as_api_key'）か。
 * 本文はこの判定にだけ使い、ログにも応答にも出さない（§3-1）
 */
async function isKeyIdUsedAsKey(upstream: Response): Promise<boolean> {
  let data: unknown;
  try {
    data = await upstream.json();
  } catch {
    return false;
  }
  if (typeof data !== 'object' || data === null || !('detail' in data)) return false;
  const detail: unknown = data.detail;
  return typeof detail === 'object' && detail !== null && 'status' in detail && detail.status === 'api_key_id_used_as_api_key';
}

/**
 * 接続元（IP）ごとの回数の制限。キーやそのハッシュは使わない（CLAUDE.md §3-6）。IP は制限の判定にだけ使い、記録しない。
 * 目的は、この中継を使って上流（ElevenLabs）に要求を大量に送ること（他人のキーが使えるかを試すなど）を減らすこと。
 * Workers の無料枠は守れない（429 を返した要求も Worker の 1 リクエストに数えられる）。
 * Cloudflare の制限は拠点ごとのおおよそのもの（docs/phase2_research.md §4）
 */
async function isRateLimited(request: Request, env: Env): Promise<boolean> {
  // 本番では Cloudflare が必ず付ける。付いていない（ローカルなど）ときは 1 つの枠にまとめる
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  try {
    const { success } = await env.TOKEN_LIMITER.limit({ key: ip });
    return !success;
  } catch {
    // 制限の仕組みが使えないときは通す（文字起こしを止めない。上流の ElevenLabs にも利用者のキーでの制限がある）
    return false;
  }
}

async function issueElevenLabsToken(request: Request, env: Env, tokenUrl: string): Promise<Response> {
  if (await isRateLimited(request, env)) {
    const res = apiError(429, 'RATE_LIMITED');
    res.headers.set('retry-after', String(RATE_LIMIT_PERIOD_S));
    return res;
  }
  const apiKey = request.headers.get(API_KEY_HEADER)?.trim() ?? '';
  if (!apiKey) return apiError(400, 'MISSING_API_KEY');

  let upstream: Response;
  try {
    upstream = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey },
    });
  } catch {
    return apiError(502, 'UPSTREAM_ERROR', { detail: 'UPSTREAM_UNREACHABLE' });
  }

  // キーの一覧に出る ID を貼り付けた（HTTP 400。docs/phase2_research.md §3）。再試行しても直らないので、キーの拒否として返す
  if (upstream.status === 400 && (await isKeyIdUsedAsKey(upstream))) {
    return apiError(401, 'UPSTREAM_AUTH_FAILED', { detail: 'KEY_ID_USED_AS_KEY' });
  }
  if (upstream.status === 401 || upstream.status === 403) {
    return apiError(401, 'UPSTREAM_AUTH_FAILED', { upstreamStatus: upstream.status });
  }
  if (!upstream.ok) {
    return apiError(502, 'UPSTREAM_ERROR', { upstreamStatus: upstream.status });
  }

  let data: unknown;
  try {
    data = await upstream.json();
  } catch {
    return apiError(502, 'UPSTREAM_ERROR', { detail: 'UPSTREAM_UNREADABLE' });
  }
  if (typeof data !== 'object' || data === null || !('token' in data) || typeof data.token !== 'string' || !data.token) {
    return apiError(502, 'UPSTREAM_ERROR', { detail: 'UPSTREAM_NO_TOKEN' });
  }
  const body: ElevenLabsTokenResponse = {
    token: data.token,
    expiresAtIso: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
  };
  return json(body);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json({ ok: true });
      }
      const tokenUrl = TOKEN_ROUTES.get(url.pathname);
      if (tokenUrl !== undefined) {
        if (request.method !== 'POST') return json({ error: 'Method Not Allowed' }, 405);
        return issueElevenLabsToken(request, env, tokenUrl);
      }
      return json({ error: 'Not Found' }, 404);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
