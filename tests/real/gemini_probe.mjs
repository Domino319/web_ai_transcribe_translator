// Step 7-B の前の実測（Role 1: Researcher）: Gemini の generateContent と Interactions の速さ・応答の形・思考の設定・モデルの一覧。
// 無料枠の上限に気をつけ、呼び出しのあいだを 6 秒空ける。呼ぶ回数は合計 9 回（モデルの一覧 1 回を含む）。
// 使い方: node tests/real/gemini_probe.mjs（tests/real/keys/gm_key.txt が必要）
// キーは表示しない・ログに出さない（CLAUDE.md §3-1）。応答の本文に含まれうるキーの断片も伏せる。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const KEY_PATH = join(HERE, 'keys', 'gm_key.txt');
if (!existsSync(KEY_PATH)) {
  console.log('tests/real/keys/gm_key.txt がありません');
  process.exit(1);
}
const KEY = readFileSync(KEY_PATH, 'utf8').trim();
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const SYSTEM = 'Translate the user text into English. Output only the translation.';
const TEXTS = ['こんにちは、今日の計画会議を始めます。', '次のリリースは来週の金曜日を予定しています。', '予算の件は、来月の会議で決めましょう。'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mask = (s) => s.split(KEY).join('<KEY>');

async function call(label, url, body) {
  const t0 = performance.now();
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': KEY, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ms = Math.round(performance.now() - t0);
  const text = mask(await r.text());
  const retryAfter = r.headers.get('retry-after');
  console.log(`\n## ${label}: HTTP ${r.status} ${ms} ms${retryAfter ? ` retry-after=${retryAfter}` : ''}`);
  return { status: r.status, ms, text };
}

const gen = (model, text, thinkingLevel) => ({
  systemInstruction: { parts: [{ text: SYSTEM }] },
  contents: [{ role: 'user', parts: [{ text }] }],
  generationConfig: { maxOutputTokens: 512, ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}) },
});

// 1. モデルの一覧（キーの確認に使えるか）
{
  const r = await call('GET /models', `${BASE}/models?pageSize=5`, null);
  try {
    const j = JSON.parse(r.text);
    console.log('models:', (j.models ?? []).map((m) => m.name).join(', '), '| keys:', Object.keys(j).join(','));
  } catch {
    console.log(r.text.slice(0, 500));
  }
}

// 2. generateContent・flash-lite・MINIMAL（3 回）
for (const t of TEXTS) {
  await sleep(6000);
  const r = await call('generateContent flash-lite MINIMAL', `${BASE}/models/gemini-3.5-flash-lite:generateContent`, gen('gemini-3.5-flash-lite', t, 'MINIMAL'));
  try {
    const j = JSON.parse(r.text);
    const c = j.candidates?.[0];
    console.log('text:', c?.content?.parts?.map((p) => p.text).join(''), '| finishReason:', c?.finishReason, '| usage:', JSON.stringify(j.usageMetadata));
  } catch {
    console.log(r.text.slice(0, 800));
  }
}

// 3. Interactions・flash-lite・minimal（3 回）
for (const t of TEXTS) {
  await sleep(6000);
  const r = await call('interactions flash-lite minimal', `${BASE}/interactions`, {
    model: 'gemini-3.5-flash-lite',
    system_instruction: SYSTEM,
    input: t,
    generation_config: { thinking_level: 'minimal', max_output_tokens: 512 },
    store: false,
  });
  try {
    const j = JSON.parse(r.text);
    const out = (j.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).map((c) => c.text).join('');
    console.log('text:', out, '| status:', j.status, '| usage:', JSON.stringify(j.usage));
  } catch {
    console.log(r.text.slice(0, 800));
  }
}

// 4. generateContent・3.8-flash・LOW（仕上げ用。1 回）と MINIMAL（使えないはず。1 回）
await sleep(6000);
{
  const r = await call('generateContent 3.8-flash LOW', `${BASE}/models/gemini-3.8-flash:generateContent`, gen('gemini-3.8-flash', TEXTS[0], 'LOW'));
  try {
    const j = JSON.parse(r.text);
    const c = j.candidates?.[0];
    console.log('text:', c?.content?.parts?.map((p) => p.text).join(''), '| finishReason:', c?.finishReason, '| usage:', JSON.stringify(j.usageMetadata));
  } catch {
    console.log(r.text.slice(0, 800));
  }
}
await sleep(6000);
{
  const r = await call('generateContent 3.8-flash MINIMAL（エラーの形を見る）', `${BASE}/models/gemini-3.8-flash:generateContent`, gen('gemini-3.8-flash', TEXTS[0], 'MINIMAL'));
  console.log(r.text.slice(0, 800));
}
