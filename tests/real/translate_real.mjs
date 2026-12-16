// 記録のあとの翻訳（Phase 2 / Step 8-C）を、本物の画面と本物の Claude で確かめる。費用がかかる（Opus で 約 $0.07）。
// 会議の文は合成したもの（batch_translate_probe.mjs の 50 発言＋先頭の 5 発言で、2 回に分かれる）。キーは出力しない。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/real/translate_real.mjs [モデル]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const model = process.argv[2] ?? 'claude-opus-5-5';
const key = readFileSync(join(HERE, 'keys', 'an_key.txt'), 'utf8').trim();
const probe = readFileSync(join(HERE, 'batch_translate_probe.mjs'), 'utf8').replace(/\r\n/g, '\n');
const lines = /const LINES = `([\s\S]*?)`/.exec(probe)[1].split('\n');
const all = [...lines, ...lines.slice(0, 5)];
const T0 = Date.parse('2026-12-16T01:00:00Z');
const session = {
  sessionId: 'ses_real', title: 'real', createdAtMs: T0, updatedAtMs: T0, targetLanguage: 'ja',
  source: { kind: 'file', fileName: 'real.mp3', durationMs: 300_000 },
  usage: { sttAudioSeconds: 300, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 },
  blocks: all.map((l, i) => ({
    blockId: `b${i}`, sessionId: 'ses_real', speakerId: `Speaker ${l[0]}`, startedAtMs: T0 + i * 5000, updatedAtMs: T0 + i * 5000,
    segments: [{ segmentId: `r${i}`, timestampMs: T0 + i * 5000, speakerId: `Speaker ${l[0]}`, detectedLanguage: 'en', originalText: l.slice(2), translationStatus: 'off' }],
  })),
};

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate } = b;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await navigate();
  const settings = { ...baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_unused', anthropicApiKey: key } }), batchTranslationModel: model };
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  await ev(`document.getElementById('btn-history').click(); true`);
  await sleep(800);
  await ev(`document.getElementById('history-dialog').close(); true`);
  await ev(`new Promise((ok) => { const r = indexedDB.open('meeting-translator'); r.onsuccess = () => { const s = ${JSON.stringify(session)}; const tx = r.result.transaction(['sessions', 'summaries'], 'readwrite'); tx.objectStore('sessions').put(s);
    tx.objectStore('summaries').put({ sessionId: s.sessionId, title: s.title, createdAtMs: s.createdAtMs, updatedAtMs: s.updatedAtMs, segmentCount: s.blocks.length, estimatedCostUsd: 0, durationMs: 300000, speakerCount: 2, languages: ['en'], hasTranslation: false });
    tx.oncomplete = () => { r.result.close(); ok(true); }; }; })`);
  await ev(`document.getElementById('btn-history').click(); true`);
  await waitFor(`!!document.querySelector('.history-item')`, 5_000, '履歴');
  await ev(`document.querySelector('.history-item .btn').click(); true`);
  await waitFor(`!document.getElementById('btn-translate-session').hidden`, 5_000, 'ボタン');
  await ev(`document.getElementById('btn-translate-session').click(); true`);
  console.log(await ev(`document.getElementById('tr-model').value + ' / ' + document.getElementById('tr-estimate').textContent`));
  const t0 = Date.now();
  await ev(`document.getElementById('tr-start').click(); true`);
  await waitFor(`!document.getElementById('translate-dialog').open || !document.getElementById('tr-error').hidden`, 300_000, '完了');
  const open = await ev(`document.getElementById('translate-dialog').open`);
  check('抜けなく翻訳できた', !open, open ? await ev(`document.getElementById('tr-error').textContent`) : `${Date.now() - t0}ms`);
  await sleep(500);
  const saved = (await ev(READ_SESSIONS))[0];
  const segs = saved.blocks.flatMap((x) => x.segments);
  check('全部の発言の訳を保存した', segs.every((s) => s.translationStatus === 'refined' && s.refinedTranslation), `${segs.filter((s) => s.refinedTranslation).length}/${segs.length}`);
  console.log(JSON.stringify(saved.usage), await ev(`document.getElementById('session-stats').textContent`));
  for (const i of [0, 4, 5, 12, 31, 49, 50, 54]) console.log(`${i}: ${segs[i].originalText}\n   → ${segs[i].refinedTranslation}`);
  const csp = await ev(`window.__csp`);
  check('CSP の違反がない', csp.length === 0, JSON.stringify(csp));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  finish();
}
