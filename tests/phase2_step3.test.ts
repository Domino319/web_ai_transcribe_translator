// Phase 2 / Step 3（公開の準備）の模擬テスト。
// - 連打対策: 接続元の IP ごとに制限し、キーを使わない（CLAUDE.md §3-6）。制限したら 429・RATE_LIMITED、上流を呼ばない
// - 画面側: RATE_LIMITED は待てば通るので、再試行する（致命的なエラーにしない）
// - 法務ページ: 送信先（CSP の connect-src）とプライバシーポリシーの記載が合っている（§3-8）。紛らわしい言葉がない（§4-B）
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchScribeToken, TokenError } from '../src/stt/tokenClient';
import { S } from '../src/ui/strings';
import worker from '../src/worker/index';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `  (${detail})` : ''}`);
  }
}

const ROOT = process.cwd();
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

// ---------------------------------------------------------------- Worker の連打対策
const API_KEY = 'sk_' + 'b'.repeat(48);
const IP = '203.0.113.7';
const realFetch = globalThis.fetch;

interface WorkerCall {
  status: number;
  text: string;
  retryAfter: string | null;
  upstreamCalls: number;
  limiterKeys: string[];
}
const callWorker = async (limiter: (key: string) => Promise<{ success: boolean }>, headers: Record<string, string>): Promise<WorkerCall> => {
  let upstreamCalls = 0;
  const limiterKeys: string[] = [];
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    return new Response(JSON.stringify({ token: 'tok' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const req = new Request('http://localhost/api/elevenlabs/token', { method: 'POST', headers });
    const env = {
      ASSETS: { fetch: async () => new Response('') },
      TOKEN_LIMITER: {
        limit: async ({ key }: { key: string }) => {
          limiterKeys.push(key);
          return limiter(key);
        },
      },
    } as unknown as Parameters<typeof worker.fetch>[1];
    const res = await worker.fetch(req as Parameters<typeof worker.fetch>[0], env, {} as Parameters<typeof worker.fetch>[2]);
    return { status: res.status, text: await res.text(), retryAfter: res.headers.get('retry-after'), upstreamCalls, limiterKeys };
  } finally {
    globalThis.fetch = realFetch;
  }
};

const allowed = await callWorker(async () => ({ success: true }), { 'X-ElevenLabs-Api-Key': API_KEY, 'CF-Connecting-IP': IP });
check('連打対策: 制限の内ならトークンを返す', allowed.status === 200 && allowed.text.includes('tok') && allowed.upstreamCalls === 1, allowed.text);
check('連打対策: 制限の単位は接続元の IP（キーは使わない: §3-6）', JSON.stringify(allowed.limiterKeys) === JSON.stringify([IP]), JSON.stringify(allowed.limiterKeys));
check('連打対策: 制限の key にキーの値・その一部を含めない', allowed.limiterKeys.every((k) => !k.includes(API_KEY) && !k.includes(API_KEY.slice(3, 15))));

const denied = await callWorker(async () => ({ success: false }), { 'X-ElevenLabs-Api-Key': API_KEY, 'CF-Connecting-IP': IP });
check('連打対策: 制限を超えたら 429・RATE_LIMITED', denied.status === 429 && denied.text.includes('RATE_LIMITED'), denied.text);
check('連打対策: 制限を超えたら ElevenLabs を呼ばない', denied.upstreamCalls === 0);
check('連打対策: 429 に Retry-After: 60 を付ける（窓の長さ）', denied.retryAfter === '60', String(denied.retryAfter));
check('連打対策: 制限の内の応答には Retry-After を付けない', allowed.retryAfter === null);
check('連打対策: 応答にキーの値も IP も含めない', !denied.text.includes(API_KEY) && !denied.text.includes(IP));
// 文は画面の側の辞書から選ぶ（Phase 2 / Step 6）。画面の文が、待てば通ることを伝える
check('連打対策: 画面の文は、待てば通ることを伝える', S.token.rateLimited.includes('少し待って'));

const noKey = await callWorker(async () => ({ success: false }), { 'CF-Connecting-IP': IP });
check('連打対策: キーのない連打も数える（キーの確認より先に制限する）', noKey.status === 429 && noKey.limiterKeys.length === 1);

const noIp = await callWorker(async () => ({ success: true }), { 'X-ElevenLabs-Api-Key': API_KEY });
check('連打対策: IP がない（ローカルなど）ときは 1 つの枠にまとめる', JSON.stringify(noIp.limiterKeys) === '["unknown"]' && noIp.status === 200, JSON.stringify(noIp.limiterKeys));

const broken = await callWorker(
  async () => {
    throw new Error('模擬: 制限の仕組みが使えない');
  },
  { 'X-ElevenLabs-Api-Key': API_KEY, 'CF-Connecting-IP': IP }
);
check('連打対策: 制限の仕組みが使えないときは通す（文字起こしを止めない）', broken.status === 200 && broken.upstreamCalls === 1, broken.text);

// ---------------------------------------------------------------- 画面側（tokenClient）
const clientError = async (status: number, body: unknown): Promise<TokenError | null> => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  try {
    await fetchScribeToken(API_KEY);
    return null;
  } catch (e) {
    return e instanceof TokenError ? e : null;
  } finally {
    globalThis.fetch = realFetch;
  }
};
const rl = await clientError(429, { error: 'x', code: 'RATE_LIMITED' });
check('画面: RATE_LIMITED は再試行する（致命的にしない）', rl !== null && !rl.fatal && rl.message === S.token.rateLimited, String(rl?.fatal));
const auth = await clientError(401, { error: 'x', code: 'UPSTREAM_AUTH_FAILED' });
check('画面: キーの拒否はこれまでどおり致命的', auth !== null && auth.fatal);
const upstream = await clientError(502, { error: 'x', code: 'UPSTREAM_ERROR' });
check('画面: 上流のエラーはこれまでどおり再試行', upstream !== null && !upstream.fatal);

// ---------------------------------------------------------------- 設定（wrangler.jsonc）
const wrangler = read('wrangler.jsonc');
check('設定: 連打対策のバインディング（TOKEN_LIMITER・1 分 30 回。共有 IP を考えた枠: W-1）', /"name":\s*"TOKEN_LIMITER"[\s\S]*?"limit":\s*30,\s*"period":\s*60/.test(wrangler));
check('設定: 独自ドメイン vertalingo.com', /"pattern":\s*"vertalingo\.com",\s*"custom_domain":\s*true/.test(wrangler));
check('設定: サーバー側のストレージ（D1・KV・R2・Durable Objects）を使わない', !/"(d1_databases|kv_namespaces|r2_buckets|durable_objects)"/.test(wrangler));
check('設定: Workers Logs は切ったまま', /"observability":\s*\{\s*"enabled":\s*false/.test(wrangler));

// ---------------------------------------------------------------- 法務ページと CSP
const headers = read('public/_headers');
const csp = /Content-Security-Policy:\s*(.+)/.exec(headers)?.[1] ?? '';
const connect = (/connect-src ([^;]+)/.exec(csp)?.[1] ?? '').trim().split(/\s+/);
check(
  '送信先: CSP の connect-src は自分・Anthropic・Google（Gemini）・ElevenLabs だけ（増えたらプライバシーポリシーを直す: §3-8）',
  JSON.stringify(connect) === JSON.stringify(["'self'", 'https://api.anthropic.com', 'https://generativelanguage.googleapis.com', 'https://api.elevenlabs.io', 'wss://api.elevenlabs.io']),
  JSON.stringify(connect)
);
check('CSP: 外部のスクリプト・スタイルを読まない', /script-src 'self';/.test(csp) && /style-src 'self';/.test(csp));
check('ヘッダー: HSTS を付ける', /Strict-Transport-Security: max-age=\d+/.test(headers));

const terms = read('public/terms.html');
const privacy = read('public/privacy.html');
for (const [name, html] of [
  ['利用規約', terms],
  ['プライバシーポリシー', privacy],
] as const) {
  check(`${name}: 日本語のページ`, html.includes('<html lang="ja">'));
  check(`${name}: インラインのスクリプト・スタイルがない（CSP で動く）`, !/<script|<style|\sstyle="/.test(html));
  check(`${name}: 外部のファイルを読まない`, !/<(link|script|img)[^>]+(href|src)="https?:/.test(html.replace(/<link rel="(canonical|alternate)"[^>]*href="https:\/\/vertalingo\.com\/[^"]*"[^>]*>/g, ''))); // canonical・hreflang は自分のドメインの URL を示すだけで、ファイルは読み込まない
  check(`${name}: ElevenLabs の名前を出すので、商標の帰属表示がある（§4-B-4）`, html.includes(S.appName) && html.includes('ElevenLabs and the ElevenLabs logo are registered trademarks'));
  check(`${name}: 「公式」「提携」「認定」と書かない（§4-B-5）`, !/公式|提携|認定/.test(html));
  check(`${name}: 埋め残しは公開日だけ`, (html.match(/\[[^\]]*\]/g) ?? []).every((m) => m === '[公開日]'), JSON.stringify(html.match(/\[[^\]]*\]/g)));
  check(`${name}: 問い合わせ先は GitHub の Issues`, html.includes('/issues'));
  check(`${name}: 外部のリンクは新しいタブで、参照元を渡さない`, [...html.matchAll(/<a [^>]*href="https?:[^"]*"[^>]*>/g)].every((m) => m[0].includes('rel="noopener noreferrer"')));
}
check('利用規約: 無料プランの記載に、非商用の事実・時点・規約へのリンク（§4-B-6）', terms.includes('非商用') && terms.includes('2026 年 12 月時点') && terms.includes('https://elevenlabs.io/terms-of-use'));
check('利用規約: ライセンスを付けない（All rights reserved）', terms.includes('All rights reserved'));
const art8 = /第 8 条（責任の制限）<\/h2>([\s\S]*?)<h2>/.exec(terms)?.[1] ?? '';
check(
  '利用規約 第 8 条: 故意・重過失は制限せず、軽過失に限って範囲を限る（全部免除にしない: W-2）',
  art8.includes('故意または重大な過失') && art8.includes('軽過失による場合に限り') && !art8.includes('責任を負いません'),
  art8
);
check('プライバシーポリシー: 記録にタイトルと検出した言語を含むと書く（N-5）', /会議の記録（[^）]*会議のタイトル[^）]*検出した言語/.test(privacy));
check('プライバシーポリシー: 送信先（ElevenLabs・Anthropic）と運営者のサーバー（Cloudflare）を書く', privacy.includes('ElevenLabs, Inc.') && privacy.includes('Anthropic, PBC') && privacy.includes('Cloudflare'));
check('プライバシーポリシー: 連打対策で IP を使うことを書く', privacy.includes('IP アドレスを回数の制限に使います'));
check('プライバシーポリシー: アクセス解析・Cookie を使わないこと、紹介リンクの移動先のこと', privacy.includes('使っていません') && privacy.includes('PartnerStack'));
check('アプリ: 法務ページへのリンク先', S.legal.termsHref === '/terms' && S.legal.privacyHref === '/privacy');

// ---------------------------------------------------------------- README
const readme = read('README.md');
check('README: ライセンスを付けないことを書く', readme.includes('All rights reserved') && readme.includes('ライセンスは付与していません'));
check('README: ゼロ知識設計の説明', readme.includes('ゼロ知識設計') && readme.includes('localStorage') && readme.includes('IndexedDB'));
check('README: 紹介リンクを置かない（紹介リンクはキーの設定パネルの 1 か所）', !readme.includes('try.elevenlabs.io'));

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
