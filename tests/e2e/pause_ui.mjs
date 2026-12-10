// 文字起こしの一時停止（Phase 2 / Step 6.5）を、記録の本物の経路で費用なしに確かめる（record_mock.js の偽物の通信を使う）。
// 1. 一時停止 → 音声を送らない・接続を閉じる・画面共有は保つ → 再開（同じ会議の続き・区切りの行・別のブロック）→ 停止 → 保存・書き出し・履歴
// 2. 一時停止したまま停止すると、区間を残さない
// 3. 再開に失敗（キーの拒否）すると、一時停止のまま帯を出し、もう一度の再開で続けられる
// 4. 記録中・一時停止中のヘッダーのはみ出し・重なりがない（幅 1400・1024・800）
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/pause_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TRANSCRIBING = '● 文字起こし中';
const PAUSED = '⏸ 一時停止中（音声は送っていません）';

const DOWNLOAD_HOOK = `window.__downloads = [];
const __blobs = new Map();
const __create = URL.createObjectURL;
URL.createObjectURL = (blob) => { const u = __create.call(URL, blob); __blobs.set(u, blob); return u; };
const __click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  const blob = __blobs.get(this.href);
  if (this.download && blob) { const d = { name: this.download, text: null }; window.__downloads.push(d); blob.text().then((t) => (d.text = t)); return; }
  return __click.call(this);
};
window.__displayMediaCalls = 0;
const __gdm = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getDisplayMedia = (...a) => { window.__displayMediaCalls++; return __gdm(...a); };`;

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;

const text = (id) => ev(`document.getElementById('${id}').textContent`);
const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const errorBanners = () => ev(`[...document.querySelectorAll('#banners .banner-error .banner-text')].map((x) => x.textContent).join(' | ')`);
const openSockets = () => ev(`window.__fake.sockets.filter((s) => s.readyState === 1).length`);

async function say(t, speaker = 'speaker_0') {
  check(`発言を送る: ${t}`, await ev(`window.__fake.say(${JSON.stringify(t)}, 'eng', '${speaker}')`));
  await sleep(400);
}
async function startRecording() {
  await click('btn-record');
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
}
async function pause() {
  await click('btn-pause');
  await waitFor(`document.getElementById('btn-pause').textContent === '▶ 再開' && !document.getElementById('btn-pause').disabled`, 15_000, '一時停止');
}
async function resume() {
  await click('btn-pause');
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}' && document.getElementById('btn-pause').textContent === '⏸ 一時停止'`, 15_000, '再開');
}
async function stopRecording() {
  await click('btn-record');
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
}
async function newestSession(count) {
  await sleep(3000);
  const all = await ev(READ_SESSIONS);
  return all.length >= count ? all[0] : null;
}

const LAYOUT = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push('page scrollWidth ' + document.documentElement.scrollWidth);
  const vis = (el) => !el.closest('[hidden]') && el.getClientRects().length > 0;
  const els = [...document.querySelectorAll('.app-header button, .app-header .conn-status, .app-header .rec-elapsed')].filter(vis);
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1) out.push('outside: ' + (el.id || el.className));
    if (el.tagName === 'BUTTON' && el.scrollWidth > el.clientWidth + 2) out.push('text overflows: ' + el.id);
  }
  for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) {
    const a = els[i].getBoundingClientRect(), c = els[j].getBoundingClientRect();
    if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 2 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 2 && !els[i].contains(els[j]) && !els[j].contains(els[i])) out.push('overlap: ' + (els[i].id || els[i].className) + ' / ' + (els[j].id || els[j].className));
  }
  return out;
})()`;
async function checkLayout(label) {
  for (const w of [1400, 1024, 800]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    const problems = await ev(LAYOUT);
    check(`${label}・幅 ${w}: ヘッダーのはみ出し・あふれ・重なりなし`, problems.length === 0, JSON.stringify(problems.slice(0, 4)));
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
}

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: DOWNLOAD_HOOK });
  await navigate();
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: 'sk_e2e_fake_elevenlabs_key', anthropicApiKey: '' },
    translationMode: 'off',
    targetLanguage: 'ja',
    // 無音カットを切り、つないでいるあいだは音声を送り続ける（一時停止中に送らないことを見るため）
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  check('記録の前: 一時停止のボタンは出さない', await ev(`document.getElementById('btn-pause').hidden`));

  // ================================================================ 1. 一時停止 → 再開 → 停止
  console.log('\n--- 1. 一時停止 → 再開 → 停止');
  await startRecording();
  check('記録中: 一時停止のボタンを出す', (await ev(`!document.getElementById('btn-pause').hidden`)) && (await text('btn-pause')) === '⏸ 一時停止');
  await checkLayout('記録中');
  await say('Before the break, the first point.');
  await say('Before the break, the second point.');
  const tokensBefore = await ev(`window.__fake.tokenRequests.length`);
  await pause();
  check('一時停止中: 状態の表示', (await text('conn-status')) === PAUSED, await text('conn-status'));
  check('一時停止中: 会議の情報の行は「一時停止中」', (await text('session-badge')) === '一時停止中', await text('session-badge'));
  check('一時停止中: 文字起こしの接続を閉じる', (await openSockets()) === 0);
  const sends = await ev(`window.__fake.sends`);
  await sleep(1500);
  check('一時停止中: 音声を送らない', (await ev(`window.__fake.sends`)) === sends, `${sends} → ${await ev('window.__fake.sends')}`);
  check('一時停止中: 停止のボタンは押せる・経過時間は出たまま', (await text('btn-record')) === '■ 停止' && !(await ev(`document.getElementById('btn-record').disabled`)) && (await ev(`!document.getElementById('rec-elapsed').hidden`)));
  check('一時停止中: 区切りの行はまだ出さない（再開で出す）', (await ev(`document.querySelectorAll('#timeline .pause-mark').length`)) === 0);
  await checkLayout('一時停止中');

  await resume();
  check('再開: 画面共有を選び直さない（getDisplayMedia は 1 回だけ）', (await ev(`window.__displayMediaCalls`)) === 1, String(await ev(`window.__displayMediaCalls`)));
  check('再開: 新しいトークンで接続し直す', (await ev(`window.__fake.tokenRequests.length`)) === tokensBefore + 1 && (await openSockets()) === 1);
  check('再開: 会議の情報の行は「記録中」に戻る', (await text('session-badge')) === '記録中');
  check('再開: 区切りの行が 1 つ出る', (await ev(`document.querySelectorAll('#timeline .pause-mark').length`)) === 1 && (await ev(`document.querySelector('#timeline .pause-mark').textContent`)).startsWith('⏸ 一時停止 '), await ev(`document.querySelector('#timeline .pause-mark')?.textContent ?? ''`));
  await say('After the break, same speaker.');
  const order = await ev(`[...document.querySelectorAll('#timeline .turn, #timeline .pause-mark')].map((e) => e.classList.contains('pause-mark') ? 'P' : 'B').join('')`);
  check('再開: 同じ話者でも区切りの行のあとの別のブロックに出る', order === 'BPB', order);
  await stopRecording();
  check('停止後: 一時停止のボタンを隠す', await ev(`document.getElementById('btn-pause').hidden`));

  const s1 = await newestSession(1);
  const segs1 = s1?.blocks.flatMap((x) => x.segments) ?? [];
  const p1 = s1?.pauses ?? [];
  check('保存: 1 つの会議に 3 発言（再開のあとも同じ会議）', (await ev(READ_SESSIONS)).length === 1 && segs1.length === 3, `${segs1.length} 発言`);
  check('保存: 区間が 1 つ、2 ブロック', p1.length === 1 && s1?.blocks.length === 2, JSON.stringify(p1));
  check('保存: 区間は 2 発言目のあとから 3 発言目の前まで', p1[0] && segs1[1].timestampMs <= p1[0].startedAtMs && p1[0].startedAtMs <= p1[0].endedAtMs && p1[0].endedAtMs <= segs1[2].timestampMs);

  // 書き出し（履歴の Markdown）と、履歴から開いたときの区切りの行
  await click('btn-history');
  await waitFor(`!!document.querySelector('#history-list .history-item')`, 5_000, '履歴');
  await ev(`document.querySelectorAll('#history-list .history-item .history-actions button')[1].click(); true`);
  await waitFor(`window.__downloads.length === 1 && window.__downloads[0].text !== null`, 5_000, 'Markdown');
  const md = await ev(`window.__downloads[0].text`);
  const iBefore = md.indexOf('second point');
  const iPause = md.indexOf('— 一時停止 ');
  const iAfter = md.indexOf('After the break');
  check('書き出し（MD）: 区切りの行が休憩の前と後の発言のあいだにある', iBefore >= 0 && iBefore < iPause && iPause < iAfter, md.split('\n').filter((l) => l.includes('一時停止')).join(' / '));
  await ev(`location.reload(); true`);
  await sleep(500);
  await waitFor(`document.readyState === 'complete' && !document.getElementById('btn-settings').disabled`, 15_000, '読み込み直し');
  await click('btn-history');
  await waitFor(`!!document.querySelector('#history-list .history-item')`, 5_000, '履歴');
  await ev(`document.querySelector('#history-list .history-item .history-actions button').click(); true`);
  await waitFor(`document.querySelectorAll('#timeline .turn').length === 2`, 5_000, '履歴から開く');
  const order2 = await ev(`[...document.querySelectorAll('#timeline .turn, #timeline .pause-mark')].map((e) => e.classList.contains('pause-mark') ? 'P' : 'B').join('')`);
  check('履歴から開く: 区切りの行がブロックのあいだに出る', order2 === 'BPB', order2);
  await click('btn-close-view');

  // ================================================================ 2. 一時停止したまま停止
  console.log('\n--- 2. 一時停止したまま停止');
  await startRecording();
  await say('Only one line before stopping.');
  await pause();
  await stopRecording();
  const s2 = await newestSession(2);
  check('一時停止のまま停止: 区間を残さない', s2 && (s2.pauses ?? []).length === 0 && s2.blocks.flatMap((x) => x.segments).length === 1, JSON.stringify(s2?.pauses));
  check('一時停止のまま停止: 状態の表示は一時停止中のままにしない', (await text('conn-status')) !== PAUSED, await text('conn-status'));
  await click('btn-close-view');

  // ================================================================ 3. 再開の失敗
  console.log('\n--- 3. 再開の失敗（キーの拒否）');
  await startRecording();
  await say('A line before the pause.');
  await pause();
  await ev(`window.__fake.tokenFail = true; true`);
  await click('btn-pause');
  await waitFor(`document.getElementById('btn-pause').textContent === '▶ 再開' && !document.getElementById('btn-pause').disabled && document.querySelectorAll('#banners .banner-error').length > 0`, 15_000, '再開の失敗');
  check('再開の失敗: 赤い帯で知らせ、次に何をするかを書く', (await errorBanners()).includes('一時停止のままです'), await errorBanners());
  check('再開の失敗: 一時停止のまま（状態・会議の情報の行）', (await text('conn-status')) === PAUSED && (await text('session-badge')) === '一時停止中', await text('conn-status'));
  check('再開の失敗: 区切りの行は出さない（区間はまだ続いている）', (await ev(`document.querySelectorAll('#timeline .pause-mark').length`)) === 0);
  await ev(`window.__fake.tokenFail = false; true`);
  await resume();
  check('もう一度の再開: 帯を消す', !(await errorBanners()).includes('一時停止のままです'), await errorBanners());
  await say('A line after the pause.');
  await stopRecording();
  const s3 = await newestSession(3);
  check('再開の失敗のあと: 区間は 1 つだけ（失敗で分けない）', (s3?.pauses ?? []).length === 1 && s3?.blocks.length === 2, JSON.stringify(s3?.pauses));

  check('本物の ElevenLabs・Anthropic へは通信しない', !requests.some((u) => /elevenlabs\.io|anthropic\.com/.test(u)));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
}
finish();
