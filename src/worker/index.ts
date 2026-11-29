/**
 * Cloudflare Worker（Phase 1 / Step 1: 土台のみ）
 *
 * - 静的アセットは ASSETS バインディングから配信する。
 * - /api/* だけを Worker で処理する。Step 1 では疎通確認用の /api/health のみ。
 * - ElevenLabs 単回利用トークン発行（POST /api/elevenlabs/token）は Step 2 で実装する。
 *
 * @security リクエストヘッダー・ボディ・API キーを console.log 等で出力しないこと（CLAUDE.md §3-1）。
 */

interface Env {
  ASSETS: Fetcher;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json({ ok: true, step: 1 });
      }
      return json({ error: 'Not Found' }, 404);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
