// Step 7 の前の調査（Role 1: Researcher）: OpenAI・Gemini をブラウザ（ヘッドレス Chrome）の fetch から直接呼べるかを確かめる。
// アプリのコードは使わない。localhost に空のページを立て、そのページから fetch する（アプリの CSP の外で、API の CORS だけを見る）。
//
// 使い方: node tests/real/translation_providers_probe.mjs
// - tests/real/keys/oa_key.txt（OpenAI）・gm_key.txt（Gemini）があれば、そのキーで本物の呼び出しも行う。なければ偽のキーだけ。
// - キーは表示しない・ログに出さない（CLAUDE.md §3-1）。応答の本文に含まれうるキーの断片も伏せる。
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const readKey = (name) => {
  const p = join(HERE, 'keys', name);
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
};
const OA_KEY = readKey('oa_key.txt');
const GM_KEY = readKey('gm_key.txt');
const OA_MODEL = process.env.OA_MODEL ?? 'gpt-6-luna';
const GM_MODEL = process.env.GM_MODEL ?? 'gemini-3.5-flash-lite';

const server = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><title>probe</title>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://localhost:${server.address().port}/`;

const SYSTEM = 'Translate the user text into English. Output only the translation.';
const TEXT = 'こんにちは、今日の計画会議を始めます。';

/** ページの中で fetch し、結果（状態・本文の一部・例外）を返す式。キーは JSON で埋め込み、結果からは伏せる */
const probe = (label, url, headers, body, secret) => `(async () => {
  const t0 = performance.now();
  try {
    const r = await fetch(${JSON.stringify(url)}, ${body === null ? `{ headers: ${JSON.stringify(headers)} }` : `{ method: 'POST', headers: ${JSON.stringify(headers)}, body: ${JSON.stringify(JSON.stringify(body))} }`});
    let text = await r.text();
    const s = ${JSON.stringify(secret ?? '')};
    if (s) text = text.split(s).join('<KEY>');
    return { label: ${JSON.stringify(label)}, ok: r.ok, status: r.status, ms: Math.round(performance.now() - t0), body: text.slice(0, 1500) };
  } catch (e) {
    return { label: ${JSON.stringify(label)}, threw: String(e), ms: Math.round(performance.now() - t0) };
  }
})()`;

const cases = [];
const oa = (label, key) =>
  cases.push(probe(label, 'https://api.openai.com/v1/responses', { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, { model: OA_MODEL, instructions: SYSTEM, input: TEXT }, key));
const gmI = (label, key) =>
  cases.push(probe(label, 'https://generativelanguage.googleapis.com/v1beta/interactions', { 'x-goog-api-key': key, 'content-type': 'application/json' }, { model: GM_MODEL, system_instruction: SYSTEM, input: TEXT }, key));
const gmG = (label, key) =>
  cases.push(
    probe(
      label,
      `https://generativelanguage.googleapis.com/v1beta/models/${GM_MODEL}:generateContent`,
      { 'x-goog-api-key': key, 'content-type': 'application/json' },
      { systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts: [{ text: TEXT }] }] },
      key
    )
  );

// キーの確認に使えるか: GET /v1/models は、キーが違っても CORS のヘッダーが付く（curl の実測 2026-12-09）
const oaModels = (label, key) => cases.push(probe(label, 'https://api.openai.com/v1/models', { authorization: `Bearer ${key}` }, null, key));

oa('OpenAI responses（偽のキー）', 'sk-invalid-dummy');
oaModels('OpenAI GET /v1/models（偽のキー）', 'sk-invalid-dummy');
gmI('Gemini interactions（偽のキー）', 'AIzaInvalidDummy');
gmG('Gemini generateContent（偽のキー）', 'AIzaInvalidDummy');
if (OA_KEY) {
  oa(`OpenAI responses（本物のキー・${OA_MODEL}）`, OA_KEY);
  oaModels('OpenAI GET /v1/models（本物のキー）', OA_KEY);
} else console.log('（OpenAI のキーなし: tests/real/keys/oa_key.txt）');
if (GM_KEY && !process.env.SKIP_GM) {
  gmI(`Gemini interactions（本物のキー・${GM_MODEL}）`, GM_KEY);
  gmG(`Gemini generateContent（本物のキー・${GM_MODEL}）`, GM_KEY);
} else console.log(GM_KEY ? '（Gemini の本物の呼び出しは SKIP_GM で省いた）' : '（Gemini のキーなし: tests/real/keys/gm_key.txt）');

const b = await openBrowser();
try {
  await b.navigate(ORIGIN);
  console.log(`ページの Origin: ${await b.ev('location.origin')}`);
  for (const c of cases) console.log(JSON.stringify(await b.ev(c), null, 2));
} finally {
  await b.close();
  server.close();
}
