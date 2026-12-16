// 音声ファイルの文字起こし（Phase 2 / Step 8-A）を、本物の画面と本物の ElevenLabs で確かめる。費用がかかる（$0.20/時間）。
// キーはローカルの wrangler dev だけに渡り、出力しない。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/real/file_real.mjs <音声ファイル> [用語（カンマ区切り）]
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [file, terms = ''] = process.argv.slice(2);
const key = readFileSync(join(HERE, 'keys', 'el_key_restricted.txt'), 'utf8').trim();
const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate } = b;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await navigate();
  const settings = baseSettings({ apiKeys: { elevenLabsApiKey: key, anthropicApiKey: '' }, translationMode: 'off', keyterms: terms ? terms.split(',') : [] });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  const doc = await cdp('DOM.getDocument');
  const q = await cdp('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await cdp('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [file] });
  await waitFor(`document.getElementById('file-estimate').textContent.includes('$')`, 10_000, '料金の目安');
  console.log(await ev(`document.getElementById('file-estimate').textContent`));
  const t0 = Date.now();
  await ev(`document.getElementById('file-start').click(); true`);
  await waitFor(`!document.getElementById('file-dialog').open || !document.getElementById('file-error').hidden`, 600_000, '完了');
  const error = await ev(`document.getElementById('file-dialog').open ? document.getElementById('file-error').textContent : ''`);
  check('文字起こしできた', error === '', error || `${Date.now() - t0}ms`);
  const rows = await ev(`[...document.querySelectorAll('#timeline .cell-orig')].map((c) => c.innerText.replace(/\\s+/g, ' '))`);
  console.log(rows.join('\n'));
  console.log(await ev(`document.getElementById('session-stats').textContent`));
  check('発言がある', rows.length > 0);
  const csp = await ev(`window.__csp`);
  check('CSP の違反がない', csp.length === 0, JSON.stringify(csp));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  finish();
}
