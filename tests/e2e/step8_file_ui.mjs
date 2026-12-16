// 音声ファイルの文字起こし（Phase 2 / Step 8-A）を、本物の画面で費用なしに確かめる。
// 外への通信だけを CDP（Fetch）で差し替える。ページの中は差し替えないので、CSP は本物のまま効く。
// 1. 選ぶ → 確認（長さ・料金）→ 送信 → 保存・表示（経過時間・原文のみ）→ 読み込み直しても残る → 書き出しのボタン
// 2. 取り消し・音声でないファイル・キーの誤り・枠切れ・通信の切断・発言なし。会議は増えない。自動で送り直さない
// 3. 処理中の Esc・離脱の確認。キーを ElevenLabs に送らない・ファイルを自分のサーバーに送らない。CSP の違反がない
// 4. 長い結果（1 時間・2000 発言くらい）の表示の時間
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step8_file_ui.mjs（SHOTS=<フォルダー> で画面の画像を残す）
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WAV = join(HERE, '..', 'real', 'audio', 's00.wav');
const KEY = 'sk_e2e_fake_file_key';
const tmp = mkdtempSync(join(tmpdir(), 'mt-file-'));
const fakeMp3 = join(tmp, 'こわれた.mp3');
const pdf = join(tmp, 'a.pdf');
const empty = join(tmp, 'empty.mp3');
writeFileSync(fakeMp3, 'not audio');
writeFileSync(pdf, '%PDF');
writeFileSync(empty, '');

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, exceptions } = b;

const word = (text, start, speaker = 'speaker_0') => ({ text, start, end: start + 0.2, type: 'word', speaker_id: speaker, logprob: 0 });
const chars = (s, t0, speaker) => [...s].map((c, i) => word(c, t0 + i * 0.2, speaker));
const transcript = (words, duration = 3725) => ({ language_code: 'jpn', language_probability: 1, text: words.map((x) => x.text).join(''), words, audio_duration_secs: duration });
const GOOD = transcript([...chars('今日の議題です。', 0), ...chars('予算から始めます。', 65, 'speaker_1'), ...chars('分かりました。', 3700)]);

/** 次の応答。{ status, body } / 'drop'（通信の切断） / 'hang'（応答しない） */
let reply = { status: 200, body: GOOD };
let tokenReply = { status: 200, body: { token: 'tok-e2e' } };
const toEleven = [];
const toOwn = [];
const CORS = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-headers', value: '*' },
  { name: 'access-control-allow-methods', value: 'POST' },
  { name: 'content-type', value: 'application/json' },
];
const fulfill = (requestId, { status, body }) =>
  cdp('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: CORS, body: Buffer.from(JSON.stringify(body)).toString('base64') });
b.on('Fetch.requestPaused', ({ requestId, request }) => {
  if (request.url.includes('/api/elevenlabs/')) {
    toOwn.push(request);
    return void fulfill(requestId, tokenReply);
  }
  if (request.method === 'OPTIONS') return void fulfill(requestId, { status: 200, body: {} });
  toEleven.push(request);
  if (reply === 'hang') return;
  if (reply === 'drop') return void cdp('Fetch.failRequest', { requestId, errorReason: 'ConnectionReset' });
  void fulfill(requestId, reply);
});

const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const text = (id) => ev(`document.getElementById('${id}')?.textContent ?? null`);
const visible = (id) => ev(`(() => { const e = document.getElementById('${id}'); return !!e && e.checkVisibility(); })()`);
const open = () => ev(`document.getElementById('file-dialog').open`);
const sessions = () =>
  ev(`new Promise((ok) => { const r = indexedDB.open('meeting-translator'); r.onsuccess = () => { const db = r.result; const q = db.transaction('sessions').objectStore('sessions').getAll(); q.onsuccess = () => { db.close(); ok(q.result); }; }; })`);
async function choose(path) {
  const { result } = await cdp('DOM.getDocument');
  const { result: q } = await cdp('DOM.querySelector', { nodeId: result.root.nodeId, selector: '#file-input' });
  await cdp('DOM.setFileInputFiles', { nodeId: q.nodeId, files: [path] });
  await waitFor(`document.getElementById('file-dialog').open`, 5_000, 'パネル');
}
const waitError = () => waitFor(`!document.getElementById('file-error').hidden && !document.getElementById('file-start').hidden`, 10_000, '失敗の表示');
async function shot(name) {
  if (!process.env.SHOTS) return;
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://api.elevenlabs.io/*' }, { urlPattern: '*/api/elevenlabs/*' }] });
  await navigate();
  const settings = baseSettings({ apiKeys: { elevenLabsApiKey: KEY, anthropicApiKey: 'sk-ant-e2e' }, translationMode: 'haiku_only' });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');

  console.log('\n--- 1. 選ぶ → 確認 → 文字起こし');
  check('記録の前の画面にボタンがある', (await visible('ready-file')) && !(await ev(`document.getElementById('ready-file').disabled`)));
  await shot('ready');
  await choose(WAV);
  await waitFor(`document.getElementById('file-estimate').textContent.includes('$')`, 8_000, '料金の目安');
  const est = await text('file-estimate');
  check('長さと料金の目安を出す', est.includes('00:00:0') && est.includes('$0.001 未満'), est);
  check('選んだだけでは何も送らない', toEleven.length === 0 && toOwn.length === 0);
  const panel = await ev(`document.getElementById('file-dialog').textContent`);
  check('送り先・同意・帰属表示を書く', panel.includes('ElevenLabs に直接送ります') && panel.includes('同意') && panel.includes('registered trademarks'));
  await shot('confirm');
  await click('file-start');
  await waitFor(`!document.getElementById('file-dialog').open`, 10_000, '完了');
  const times = await ev(`[...document.querySelectorAll('#timeline .cell-orig time')].map((t) => t.textContent)`);
  check('時刻は音声の先頭から', JSON.stringify(times) === JSON.stringify(['00:00:00', '00:01:05', '01:01:40']), times.join(' '));
  check('タイトルはファイル名', (await text('session-title')) === 's00', await text('session-title'));
  check('翻訳が ON でも原文のみ・翻訳なしと示す', (await ev(`document.querySelector('[data-display].active').dataset.display`)) === 'original_only' && (await ev(`document.querySelector('[data-display=dual]').disabled`)) && (await text('translation-note')).includes('翻訳なし'));
  await ev(`document.querySelector('[data-display=original_only]').click(); true`);
  check('ファイルの会議で「原文のみ」を押しても翻訳の設定は変わらない', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).translationMode`)) === 'haiku_only');
  check('翻訳のボタンは OFF と示し、押せない', (await text('btn-translation')).includes('OFF') && (await ev(`document.getElementById('btn-translation').disabled`)));
  check('書き出せる', !(await ev(`document.getElementById('btn-export-md').disabled`)));
  await shot('result');
  await sleep(300);
  const s1 = await sessions();
  check('一度に保存する', s1.length === 1 && s1[0].blocks.length === 3 && s1[0].source.fileName === 's00.wav' && Math.abs(s1[0].usage.estimatedCostUsd - (3725 / 3600) * 0.2) < 1e-6, JSON.stringify(s1[0]?.usage));
  check('送信は 1 回ずつ', toEleven.length === 1 && toOwn.length === 1);
  const up = toEleven[0];
  check('ElevenLabs にはトークンだけを渡し、キーは送らない', up.url.endsWith('?token=tok-e2e') && !JSON.stringify(up).includes(KEY));
  check('自分のサーバーにはファイルを送らない', toOwn[0].url.endsWith('/api/elevenlabs/batch-token') && !toOwn[0].hasPostData);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（読み込み直し）');
  await click('btn-history');
  await waitFor(`!!document.querySelector('.history-item')`, 5_000, '履歴');
  check('履歴に音声の長さで出る', (await ev(`document.querySelector('.history-when').textContent`)).includes('62 分'), await ev(`document.querySelector('.history-when').textContent`));
  await ev(`document.querySelector('.history-item .btn').click(); true`);
  await waitFor(`document.querySelectorAll('#timeline .cell-orig time').length === 3`, 5_000, '履歴から開く');
  check('履歴から開いても経過時間', (await ev(`document.querySelectorAll('#timeline .cell-orig time')[1].textContent`)) === '00:01:05');
  await click('btn-close-view');

  console.log('\n--- 2. 失敗・取り消し');
  const count = () => toEleven.length;
  await choose(pdf);
  check('音声でない種類は送る前に止める', (await text('file-error')).includes('音声・動画のファイルではない') && !(await visible('file-start')));
  await choose(empty);
  check('空のファイルは送る前に止める', (await text('file-error')).includes('空です') && !(await visible('file-start')));
  const cases = [
    ['音声として読めない', { status: 400, body: { detail: { code: 'invalid_audio', status: 'invalid_content', message: 'x' } } }, '読み取れませんでした', false],
    ['枠切れ', { status: 401, body: { detail: { status: 'quota_exceeded', message: 'x' } } }, '利用枠か残高', false],
    ['通信の切断', 'drop', '通信が切れました', null],
    ['読めない応答', { status: 200, body: { hello: 1 } }, '応答を読み取れません', true],
    ['5xx', { status: 504, body: {} }, 'HTTP 504', true],
    ['発言なし', { status: 200, body: transcript([], 5) }, '話し声が見つかりません', true],
  ];
  await choose(fakeMp3);
  await waitFor(`document.getElementById('file-estimate').textContent.includes('1 時間あたり')`, 8_000, '長さが読めないときの目安');
  check('長さが読めなくても、1 時間あたりの目安で始められる', await visible('file-start'));
  for (const [name, r, expected, charged] of cases) {
    reply = r;
    const before = count();
    await click('file-start');
    await waitError();
    const msg = await text('file-error');
    check(`${name}: 理由を出し、自動では送り直さない`, msg.includes(expected) && count() === before + 1, msg);
    if (charged !== null) check(`${name}: 料金がかかった可能性の注意は${charged ? '出す' : '出さない'}`, msg.includes('料金がかかっていることがあります') === charged);
  }
  await shot('error');
  tokenReply = { status: 401, body: { code: 'UPSTREAM_AUTH_FAILED', upstreamStatus: 401, error: 'x' } };
  const beforeKey = count();
  await click('file-start');
  await waitError();
  check('キーの誤り: 理由を出し、ファイルは送らない', (await text('file-error')).includes('API キーを拒否') && count() === beforeKey, await text('file-error'));
  tokenReply = { status: 200, body: { token: 'tok-e2e' } };

  reply = 'hang';
  const prompts = `(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`;
  check('処理していないときは離脱の確認を出さない', !(await ev(prompts)));
  await click('file-start');
  await waitFor(`document.getElementById('file-progress').checkVisibility()`, 5_000, '進み具合');
  await sleep(500);
  await shot('progress');
  check('処理中は離脱を確認する', await ev(prompts));
  for (let i = 0; i < 3; i++) {
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(150);
  }
  check('処理中の Esc ではパネルが閉じたままにならない', await open());
  await click('file-cancel');
  await waitError();
  check('取り消せる', (await text('file-error')).includes('取り消しました') && !(await ev(prompts)));
  check('失敗・取り消しで会議は増えない', (await sessions()).length === 1);
  await click('file-cancel');
  check('閉じられる', !(await open()));

  // ファイルを選ぶ画面を開いている間にデモが始まったら、選んでも始めない（料金をかけて結果を失わないように）
  const beforeDemo = count();
  await ev(`document.getElementById('ready-demo').click(); true`);
  await waitFor(`!document.getElementById('demo-bar').hidden`, 5_000, 'デモ');
  const doc = await cdp('DOM.getDocument');
  const inp = await cdp('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#file-input' });
  await cdp('DOM.setFileInputFiles', { nodeId: inp.result.nodeId, files: [WAV] });
  await sleep(500);
  check('デモ中に選んでもパネルを開かず、送らない', !(await open()) && count() === beforeDemo);
  await click('demo-stop');
  await click('btn-close-view');

  console.log('\n--- 4. 長い結果');
  const many = [];
  for (let i = 0; i < 2000; i++) many.push(...chars('これは長い会議の発言です。', i * 1.8, `speaker_${i % 4}`));
  reply = { status: 200, body: transcript(many, 3600) };
  await choose(WAV);
  const t0 = Date.now();
  await click('file-start');
  await waitFor(`!document.getElementById('file-dialog').open && document.querySelectorAll('#timeline article').length === 2000`, 30_000, '長い結果の表示');
  const ms = Date.now() - t0;
  check('1 時間・2000 発言を 5 秒以内に出す', ms < 5000, `${ms}ms`);
  await sleep(500);
  check('長い結果も保存される', (await sessions()).some((s) => s.blocks.length === 2000));

  console.log('\n--- 5. CSP・例外');
  const csp = await ev(`window.__csp`);
  check('CSP の違反がない', csp.length === 0, JSON.stringify(csp));
  check('ページの例外がない', exceptions.length === 0, JSON.stringify(exceptions.slice(0, 3)));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  rmSync(tmp, { recursive: true, force: true });
  finish();
}
