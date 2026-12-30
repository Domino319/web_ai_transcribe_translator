// スマートフォンでの音声ファイルの文字起こし（Phase 2 / Step 8-B）を、スマートフォンを模した画面で費用なしに確かめる。
// 幅 390・指の操作・getDisplayMedia なし。外への通信だけを CDP（Fetch）で差し替える。
// 本物の iPhone・Android の動き（ファイルの選び方・画面を消したとき・書き出し）は確かめられない。人間の実機で見る。
// 1. ようこそ画面: ファイルの手順、翻訳の手順なし。キーの設定パネルが画面に収まり、入力欄の文字が 16px 以上
// 2. 記録の前の画面 → 確認 → 文字起こし → 表示。注意の文。横にはみ出さない
// 3. 処理中は画面を消さないようにし、終わったら戻す。隠れている間に切れたら、その理由を出す
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step8b_phone_ui.mjs（SHOTS=<フォルダー> で画面の画像を残す）
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const WAV = join(dirname(fileURLToPath(import.meta.url)), '..', 'real', 'audio', 's00.wav');
const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, exceptions } = b;

const words = [...'今日の議題です。予算から始めます。'].map((c, i) => ({ text: c, start: i * 0.2, end: i * 0.2 + 0.2, type: 'word', speaker_id: i < 8 ? 'speaker_0' : 'speaker_1' }));
let reply = 'ok';
let pending = null;
const CORS = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-headers', value: '*' },
  { name: 'content-type', value: 'application/json' },
];
const fulfill = (requestId, body) =>
  cdp('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: CORS, body: Buffer.from(JSON.stringify(body)).toString('base64') });
b.on('Fetch.requestPaused', ({ requestId, request }) => {
  if (request.url.includes('/api/elevenlabs/')) return void fulfill(requestId, { token: 'tok' });
  if (request.method === 'OPTIONS') return void fulfill(requestId, {});
  if (reply === 'hang') return void (pending = requestId);
  void fulfill(requestId, { language_code: 'jpn', text: 'x', words, audio_duration_secs: 60 });
});

const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const text = (sel) => ev(`document.querySelector('${sel}')?.textContent ?? ''`);
const visible = (id) => ev(`(() => { const e = document.getElementById('${id}'); return !!e && e.checkVisibility(); })()`);
/** 画面・開いているパネルが横にはみ出していないか */
const fits = () =>
  ev(`(() => { const d = document.querySelector('dialog[open]'); const r = d?.getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && (!d || (r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth)); })()`);
const smallInputs = () =>
  ev(`[...document.querySelectorAll('input, select, textarea')].filter((e) => e.checkVisibility() && !['checkbox', 'radio', 'range', 'file'].includes(e.type) && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id || e.className)`);
async function choose() {
  const { result } = await cdp('DOM.getDocument');
  const { result: q } = await cdp('DOM.querySelector', { nodeId: result.root.nodeId, selector: '#file-input' });
  await cdp('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [WAV] });
  await waitFor(`document.getElementById('file-dialog').open && document.getElementById('file-estimate').textContent.includes('$')`, 8_000, '確認のパネル');
}
async function shot(name) {
  if (!process.env.SHOTS) return;
  await sleep(200);
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}

try {
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
  // wakeLock は数だけ数える偽物にする（ヘッドレスでは本物が断られることがある）
  await cdp('Page.addScriptToEvaluateOnNewDocument', {
    source: `${CSP_COLLECTOR}
      delete MediaDevices.prototype.getDisplayMedia;
      window.__lock = { held: 0, requested: 0 };
      Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
        window.__lock.held++; window.__lock.requested++;
        const l = { released: false, release: async () => { if (!l.released) { l.released = true; window.__lock.held--; } } };
        window.__last = l;
        return l;
      } } });`,
  });
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://api.elevenlabs.io/*' }, { urlPattern: '*/api/elevenlabs/*' }] });
  await navigate();
  await ev(`localStorage.clear(); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('welcome-set-key').disabled`, 15_000, 'ようこそ画面');

  console.log('\n--- 1. ようこそ画面とキーの設定');
  const unsupported = `!!document.querySelector('#banners [data-key="unsupported"]')`;
  check('入口: 「記録できません」の帯を出さず、会議のカードに書く', !(await ev(unsupported)) && (await text('#entry-meeting')).includes('その場の文字起こしは、パソコンの Chrome / Edge で'));
  await click('entry-meeting');
  check('会議版の説明: できること・できないこと（会議のその場の文字起こし）を書き、帯は出さない', (await visible('welcome-limits')) && (await text('#welcome-limits')).includes('Zoom・Google Meet・Teams') && !(await ev(unsupported)));
  check('会議版の説明: 「その場で文字に」という見出しを出さない', !(await text('.welcome-title')).includes('その場で') && (await text('.welcome-title')).includes('録音した会議'));
  const steps = await ev(`[...document.querySelectorAll('.welcome-step h2')].map((x) => x.textContent)`);
  check('手順は、キー・音声ファイル・翻訳（任意）の 3 つ（会議の共有は出さない）', steps.length === 3 && steps[1].includes('音声ファイル'), steps.join(' / '));
  check('ようこそ画面が横にはみ出さない', await fits());
  await shot('1-welcome');
  await click('welcome-set-key');
  await waitFor(`document.getElementById('key-dialog').open`, 5_000, 'キーの設定パネル');
  check('キーの設定パネルが横にはみ出さない', await fits());
  check('ボタンが枠からはみ出さない', await ev(`[...document.querySelectorAll('#key-dialog .btn')].filter((x) => x.checkVisibility()).every((x) => x.getBoundingClientRect().right <= x.parentElement.getBoundingClientRect().right + 0.5)`));
  check('キーの入力欄の文字が 16px 以上（iPhone で画面が拡大されない）', (await smallInputs()).length === 0, String(await smallInputs()));
  check('PR 表記・帰属表示がパネルにある', /PR|広告/.test(await text('#key-dialog')) && (await text('#key-dialog')).includes('registered trademarks'));
  const bottom = await ev(`(() => { const d = document.getElementById('key-dialog'); const bs = [...d.querySelectorAll('button')].filter((x) => x.checkVisibility()); const last = bs[bs.length - 1]; last.scrollIntoView(); const r = last.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`);
  check('キーの設定パネルの最後のボタンまで届く', bottom);
  await ev(`document.getElementById('key-dialog').scrollTop = 0; true`);
  await shot('2-key');

  console.log('\n--- 2. ファイルの文字起こし');
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_e2e_phone', anthropicApiKey: '' } })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  check('「音声ファイルを文字起こし」を押せる', (await visible('ready-file-phone')) && !(await ev(`document.getElementById('ready-file-phone').disabled`)));
  check('記録は出さず、翻訳のキーの追加は出す', !(await visible('ready-record')) && !(await visible('btn-record')) && !(await visible('ready-file')) && (await visible('ready-add-translation')));
  const ready = await text('#ready');
  check('記録できないこと・iPhone の保存の期限を書く', ready.includes('スマートフォンでは記録できません') && ready.includes('7 日分'));
  check('記録の前の画面: 「記録できません」の帯を出す', await ev(unsupported));
  check('記録の前の画面が横にはみ出さない', await fits());
  await shot('3-ready');
  await ev(`window.__picked = 0; document.getElementById('file-input').addEventListener('click', (e) => { window.__picked++; e.preventDefault(); }); document.getElementById('ready-file-phone').click(); true`);
  check('押すとファイルを選ぶ画面が開く', (await ev(`window.__picked`)) === 1);
  await choose();
  check('始める前に、画面を消さない・移らない注意を出す', (await ev(`document.querySelector('.file-notes').checkVisibility()`)) && (await text('.file-notes')).includes('画面を消したり'));
  check('確認のパネルが横にはみ出さない', await fits());
  check('選んだだけでは画面の消灯を止めない', (await ev(`window.__lock.requested`)) === 0);
  await shot('4-confirm');

  reply = 'hang';
  await click('file-start');
  for (let i = 0; i < 50 && pending === null; i++) await sleep(100);
  await sleep(300);
  check('処理中も注意を出す', (await ev(`document.querySelector('.file-keep-open').checkVisibility()`)) && (await fits()));
  check('処理中は画面を消さないようにする', (await ev(`window.__lock.held`)) === 1);
  await shot('5-progress');
  const setHidden = (v) => ev(`Object.defineProperty(document, 'visibilityState', { value: '${v}', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); true`);
  await setHidden('hidden');
  await ev(`window.__last.release(); true`);
  await setHidden('visible');
  await sleep(100);
  check('戻ってきたら、消灯を止め直す', (await ev(`JSON.stringify(window.__lock)`)) === JSON.stringify({ held: 1, requested: 2 }), await ev(`JSON.stringify(window.__lock)`));
  await cdp('Fetch.failRequest', { requestId: pending, errorReason: 'ConnectionReset' });
  await waitFor(`!document.getElementById('file-error').hidden`, 5_000, '失敗の表示');
  check('隠れている間に切れたら、その理由を出す', (await text('#file-error')).includes('画面が消えたか'), await text('#file-error'));
  check('終わったら消灯を戻す', (await ev(`window.__lock.held`)) === 0);
  await shot('6-error');

  pending = null;
  await click('file-start');
  for (let i = 0; i < 50 && pending === null; i++) await sleep(100);
  await cdp('Fetch.failRequest', { requestId: pending, errorReason: 'ConnectionReset' });
  await waitFor(`!document.getElementById('file-error').hidden`, 5_000, '失敗の表示 2');
  check('隠れていなければ、ふつうの通信の理由を出す', (await text('#file-error')).includes('会社のネットワーク'));

  reply = 'ok';
  await click('file-start');
  await waitFor(`!document.getElementById('file-dialog').open && document.querySelectorAll('#timeline article').length === 2`, 10_000, '結果');
  check('結果が横にはみ出さない・書き出せる', (await fits()) && !(await ev(`document.getElementById('btn-export-md').disabled`)));
  check('終わったら消灯を戻す（成功）', (await ev(`window.__lock.held`)) === 0);
  await shot('7-result');
  await click('btn-export-menu');
  const menu = await ev(`(() => { const r = document.getElementById('export-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`);
  check('書き出しのメニューが画面に収まる', menu);
  await shot('8-export');
  await ev(`document.body.click(); true`);
  await click('btn-settings');
  await sleep(200);
  check('設定が横にはみ出さず、入力欄の文字が 16px 以上', (await fits()) && (await smallInputs()).length === 0, String(await smallInputs()));
  await shot('9-settings');

  console.log('\n--- 3. 英語');
  await ev(`(() => { const s = JSON.parse(localStorage.getItem('${SETTINGS_KEY}')); s.ui.language = 'en'; localStorage.setItem('${SETTINGS_KEY}', JSON.stringify(s)); })(); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（英語）');
  check('英語でも同じ画面が収まる', (await text('#ready')).includes('transcribe recorded audio files') && (await fits()));
  await shot('10-ready-en');

  check('CSP の違反がない', (await ev(`window.__csp.length`)) === 0);
  check('ページの例外がない', exceptions.length === 0, JSON.stringify(exceptions.slice(0, 3)));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  finish();
}
