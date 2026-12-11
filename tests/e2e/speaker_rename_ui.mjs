// 話者名の変更（Phase 2 / Step 7-A）を、記録の本物の経路で費用なしに確かめる（record_mock.js の偽物の通信を使う）。
// 1. 記録中に話者名を押して名前を付ける → その話者の発言すべて（左右の列・あとの発言）に効く。Esc で取り消し、空で元に戻る
// 2. 停止後に保存・書き出し（MD）・読み込み直して履歴から開いたときに名前が残る。履歴から開いた会議でも変えられる
// 3. 入力欄のはみ出しがない（幅 1400・800）
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/speaker_rename_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TRANSCRIBING = '● 文字起こし中';

const DOWNLOAD_HOOK = `window.__downloads = [];
const __blobs = new Map();
const __create = URL.createObjectURL;
URL.createObjectURL = (blob) => { const u = __create.call(URL, blob); __blobs.set(u, blob); return u; };
const __click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  const blob = __blobs.get(this.href);
  if (this.download && blob) { const d = { name: this.download, text: null }; window.__downloads.push(d); blob.text().then((t) => (d.text = t)); return; }
  return __click.call(this);
};`;

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;

const click = (id) => ev(`document.getElementById('${id}').click(); true`);
/** 話者 speakerId の、タイムラインのブロックの話者名（左右の列の全部） */
const labels = (speakerId) =>
  ev(`[...document.querySelectorAll('#timeline .turn:not(.live) .spk[data-speaker-id="${speakerId}"]')].map((x) => x.textContent)`);
const editorOpen = () => ev(`!!document.querySelector('#timeline .spk-input')`);

async function say(t, speaker = 'speaker_0') {
  check(`発言を送る: ${t}`, await ev(`window.__fake.say(${JSON.stringify(t)}, 'eng', '${speaker}')`));
  await sleep(400);
}
/** 話者名を押して入力欄を開き、value を入れて key（Enter・Escape）を押す */
async function rename(speakerId, value, key = 'Enter') {
  await ev(`document.querySelector('#timeline .turn:not(.live) .cell-orig .spk-edit[data-speaker-id="${speakerId}"]').click(); true`);
  await waitFor(`!!document.querySelector('#timeline .spk-input')`, 3_000, '入力欄');
  await ev(`(() => {
    const i = document.querySelector('#timeline .spk-input');
    i.value = ${JSON.stringify(value)};
    i.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }));
    return true;
  })()`);
  await sleep(300);
}
async function startRecording() {
  await click('btn-record');
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
}
async function stopRecording() {
  await click('btn-record');
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
}

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: DOWNLOAD_HOOK });
  await navigate();
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: 'sk_e2e_fake_elevenlabs_key', anthropicApiKey: '' },
    translationMode: 'off',
    targetLanguage: 'ja',
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');

  // ================================================================ 1. 記録中に名前を付ける
  console.log('\n--- 1. 記録中に名前を付ける');
  await startRecording();
  await say('Hello, this is the first speaker.', 'speaker_0');
  await say('And this is the second speaker.', 'speaker_1');
  check('話者名は押せるボタン（変えられる見た目）', await ev(`document.getElementById('timeline').classList.contains('spk-editable') && !!document.querySelector('#timeline .spk-edit[data-speaker-id="speaker_0"]')`));
  check('話者名のボタンに説明がある', (await ev(`document.querySelector('#timeline .spk-edit').title`)).includes('名前を変えられます'));

  await rename('speaker_0', '田中', 'Escape');
  check('Esc: 入力欄を閉じ、名前は変えない', !(await editorOpen()) && (await labels('speaker_0')).every((t) => t === 'Speaker 1'), JSON.stringify(await labels('speaker_0')));

  await ev(`document.querySelector('#timeline .cell-orig .spk-edit[data-speaker-id="speaker_0"]').click(); true`);
  await waitFor(`!!document.querySelector('#timeline .spk-input')`, 3_000, '入力欄');
  const input = await ev(`(() => { const i = document.querySelector('#timeline .spk-input'); const r = i.getBoundingClientRect(); const t = document.getElementById('timeline').getBoundingClientRect();
    return { placeholder: i.placeholder, focused: document.activeElement === i, maxLength: i.maxLength, inside: r.left >= t.left - 1 && r.right <= t.right + 1, aria: i.getAttribute('aria-label') }; })()`);
  check('入力欄: 元の名前を placeholder に・入力できる状態・上限 40 文字・枠の中', input.placeholder === 'Speaker 1' && input.focused && input.maxLength === 40 && input.inside, JSON.stringify(input));
  check('入力欄: 読み上げ用の名前', input.aria === 'Speaker 1 の名前', input.aria);
  await ev(`document.querySelector('#timeline .spk-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);

  await rename('speaker_0', '  田中  ');
  check('Enter: 入力欄を閉じる', !(await editorOpen()));
  const l0 = await labels('speaker_0');
  check('Enter: その話者の名前が左右の列とも変わる（前後の空白は除く）', l0.length === 2 && l0.every((t) => t === '田中'), JSON.stringify(l0));
  check('ほかの話者は変わらない', (await labels('speaker_1')).every((t) => t === 'Speaker 2'));

  await say('The first speaker again.', 'speaker_0');
  const l0b = await labels('speaker_0');
  check('あとの発言のブロックも名前で出る', l0b.length === 4 && l0b.every((t) => t === '田中'), JSON.stringify(l0b));


  await rename('speaker_1', '佐藤');
  await rename('speaker_1', '');
  check('空で確定: 元の名前（Speaker 2）に戻る', (await labels('speaker_1')).every((t) => t === 'Speaker 2'), JSON.stringify(await labels('speaker_1')));
  await rename('speaker_1', '佐藤');

  // 入力欄のはみ出し（狭い画面）
  for (const w of [1400, 800, 500]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    await ev(`document.querySelector('#timeline .turn:not(.live) .cell-orig .spk-edit[data-speaker-id="speaker_1"]').click(); true`);
    await waitFor(`!!document.querySelector('#timeline .spk-input')`, 3_000, '入力欄');
    const fit = await ev(`(() => { const i = document.querySelector('#timeline .spk-input'); const r = i.getBoundingClientRect();
      return r.right <= document.documentElement.clientWidth + 1 && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1; })()`);
    check(`幅 ${w}: 入力欄が画面からはみ出さない`, fit);
    await ev(`document.querySelector('#timeline .spk-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  }
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);

  // 閲覧専用のタブと同じ状態（変えられない）では、押せない・説明を出さない（Gemini の監査 W-3）
  check('変えられるときは押せる・説明あり', await ev(`(() => { const x = document.querySelector('#timeline .spk-edit'); return !x.disabled && x.title !== ''; })()`));

  await stopRecording();

  // ================================================================ 2. 保存・書き出し・履歴
  console.log('\n--- 2. 保存・書き出し・履歴');
  await sleep(3000);
  const s1 = (await ev(READ_SESSIONS))[0];
  check('保存: 名前が会議に保存される', s1?.speakerNames?.speaker_0 === '田中' && s1?.speakerNames?.speaker_1 === '佐藤', JSON.stringify(s1?.speakerNames));
  check('保存: 発言の speakerId は変えない', s1?.blocks.every((x) => x.speakerId === 'speaker_0' || x.speakerId === 'speaker_1'));

  await click('btn-history');
  await waitFor(`!!document.querySelector('#history-list .history-item')`, 5_000, '履歴');
  await ev(`document.querySelectorAll('#history-list .history-item .history-actions button')[1].click(); true`);
  await waitFor(`window.__downloads.length === 1 && window.__downloads[0].text !== null`, 5_000, 'Markdown');
  const md = await ev(`window.__downloads[0].text`);
  check('書き出し（MD）: 名前で出る', md.includes('] 田中 (') && md.includes('] 佐藤 (') && !md.includes('Speaker 1 ('), md.split('\n').filter((l) => l.startsWith('[')).slice(0, 3).join(' / '));

  await ev(`location.reload(); true`);
  await sleep(500);
  await waitFor(`document.readyState === 'complete' && !document.getElementById('btn-settings').disabled`, 15_000, '読み込み直し');
  await click('btn-history');
  await waitFor(`!!document.querySelector('#history-list .history-item')`, 5_000, '履歴');
  await ev(`document.querySelector('#history-list .history-item .history-actions button').click(); true`);
  await waitFor(`document.querySelectorAll('#timeline .turn').length >= 3`, 5_000, '履歴から開く');
  check('履歴から開く: 名前で出る', (await labels('speaker_0')).every((t) => t === '田中') && (await labels('speaker_1')).every((t) => t === '佐藤'));

  await rename('speaker_0', '田中 一郎');
  check('履歴から開いた会議でも変えられる', (await labels('speaker_0')).every((t) => t === '田中 一郎'));
  await sleep(500);
  const s2 = (await ev(READ_SESSIONS))[0];
  check('履歴から開いた会議の変更も保存される', s2?.speakerNames?.speaker_0 === '田中 一郎', JSON.stringify(s2?.speakerNames));
  await click('btn-close-view');

  check('本物の ElevenLabs・Anthropic へは通信しない', !requests.some((u) => /elevenlabs\.io|anthropic\.com/.test(u)));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
}
finish();
