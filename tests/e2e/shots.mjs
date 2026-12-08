// 画面の見た目を確かめるためのスクリーンショット（手元の確認用。npm run test:e2e には入れない）。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/shots.mjs <出力フォルダー> [en]
// en を付けると、ブラウザの言語を en-US にして英語の画面を撮る（Phase 2 / Step 6）。ようこそ画面とキーの設定パネルも撮る
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS_KEY, baseSettings, openBrowser, sleep } from './browser.mjs';

const OUT = process.argv[2];
if (!OUT) throw new Error('出力フォルダーを指定してください');
mkdirSync(OUT, { recursive: true });
const LANG = process.argv[3] === 'en' ? 'en-US' : 'ja-JP';
const b = await openBrowser({ extraArgs: [`--lang=${LANG}`] });
const { cdp, ev, waitFor, navigate } = b;
const shot = async (name) => {
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
};
try {
  await navigate();
  await ev(`localStorage.clear(); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('welcome-set-key').disabled`, 15_000, 'ようこそ画面');
  await shot('00a-welcome');
  await ev(`document.getElementById('welcome-set-key').click(); true`);
  await sleep(400);
  await shot('00b-key-panel');
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_x', anthropicApiKey: '' }, targetLanguage: LANG === 'en-US' ? 'en' : 'ja' })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  await shot('01-ready');
  await ev(`document.getElementById('dummy-speed').value = '4'; document.getElementById('dummy-speed').dispatchEvent(new Event('change')); document.getElementById('ready-demo').click(); true`);
  await sleep(6000);
  await shot('02-demo');
  await ev(`document.getElementById('demo-stop').click(); true`);
  await sleep(500);
  await ev(`document.getElementById('btn-view-menu').click(); true`);
  await sleep(200);
  await shot('03-view-menu');
  await ev(`document.body.click(); document.getElementById('btn-close-view').click(); document.getElementById('btn-settings').click(); true`);
  await sleep(400);
  await shot('04-settings');
  await ev(`document.getElementById('settings-cancel').click(); document.getElementById('btn-history').click(); true`);
  await sleep(600);
  await shot('05-history');
  await ev(`document.getElementById('history-close').click(); document.getElementById('ready-capture-help').click(); true`);
  await sleep(400);
  await shot('06-capture');
  await ev(`document.getElementById('capture-cancel').click(); Promise.reject(new Error('模擬')); true`);
  await sleep(300);
  await shot('07-banner');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'delete MediaDevices.prototype.getDisplayMedia;' });
  await navigate();
  await sleep(1500);
  await shot('08-mobile');
} finally {
  await b.close();
}
