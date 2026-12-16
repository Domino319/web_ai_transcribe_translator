// 記録のあとの翻訳「この会議を翻訳」（Phase 2 / Step 8-C）を、本物の画面で費用なしに確かめる。
// Claude・Gemini への通信だけを CDP（Fetch）で差し替える。ページの中は差し替えないので、CSP は本物のまま効く。
// 1. 音声ファイルの会議: 始めるまで送らない → 進み具合 → 取り消し → 残りを翻訳 → 抜け → 読み込み直しても残る・費用・設定は変わらない
// 2. ふつうの会議（翻訳 OFF）: 残りだけを訳す → 別の言語に訳し直す（確認・前の訳が消える・失敗なら残る）
// 3. キーなし・Gemini・スマートフォンの幅・英語の画面
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step8c_translate_ui.mjs（SHOTS=<フォルダー> で画面の画像を残す）
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CSP_COLLECTOR, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, exceptions } = b;

/** 翻訳の会社への要求（本文） */
const sent = [];
/** 応答の作り方: (番号の並び, 何回目か) → 返す番号 / 'hang' / { status } */
let reply = (ids) => ids;
let pending = null;
const CORS = [
  { name: 'access-control-allow-origin', value: '*' },
  { name: 'access-control-allow-headers', value: '*' },
  { name: 'content-type', value: 'application/json' },
];
const fulfill = (requestId, status, body) =>
  cdp('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: CORS, body: Buffer.from(JSON.stringify(body)).toString('base64') });
b.on('Fetch.requestPaused', ({ requestId, request }) => {
  if (request.method === 'OPTIONS') return void fulfill(requestId, 200, {});
  const body = JSON.parse(request.postData);
  const gemini = request.url.includes('googleapis');
  const userText = gemini ? body.contents[0].parts[0].text : body.messages[0].content;
  const ids = [...userText.matchAll(/<segment id="(\d+)"/g)].map((m) => Number(m[1]));
  sent.push({ url: request.url, model: gemini ? request.url.match(/models\/([^:]+)/)[1] : body.model, body, userText, ids });
  const r = reply(ids, sent.length);
  if (r === 'hang') return void (pending = requestId);
  if (!Array.isArray(r)) return void fulfill(requestId, r.status, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
  const lang = /into (\w+)/.exec(JSON.stringify(gemini ? body.systemInstruction : body.system))[1];
  const text = r.map((i) => `<t id="${i}">[${lang}] 訳${i}</t>`).join('\n');
  void fulfill(
    requestId,
    200,
    gemini
      ? { modelVersion: 'g', candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1000 } }
      : { model: body.model, stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10000, output_tokens: 10000 } }
  );
});

const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const text = (id) => ev(`document.getElementById('${id}')?.textContent ?? ''`);
const visible = (id) => ev(`(() => { const e = document.getElementById('${id}'); return !!e && e.checkVisibility(); })()`);
const dialogOpen = `document.getElementById('translate-dialog').open`;
const active = () => ev(`document.querySelector('[data-display].active').dataset.display`);
const trans = () => ev(`[...document.querySelectorAll('#timeline .seg.tr')].map((x) => x.textContent)`);
const saved = async (id) => (await ev(READ_SESSIONS)).find((s) => s.sessionId === id);
const segs = (s) => s.blocks.flatMap((x) => x.segments);
const fits = () =>
  ev(`(() => { const d = document.querySelector('dialog[open]'); const r = d?.getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && (!d || (r.left >= 0 && r.right <= innerWidth && d.scrollWidth <= d.clientWidth)); })()`);
async function shot(name) {
  if (!process.env.SHOTS) return;
  await sleep(200);
  const r = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(process.env.SHOTS, `${name}.png`), Buffer.from(r.result.data, 'base64'));
}
async function useSettings(over) {
  const s = baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_e2e_file', anthropicApiKey: 'sk-ant-e2e', geminiApiKey: '' }, ...over });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(s))}); true`);
  await sleep(300); // 直前の保存を待つ（保存が残っていると離脱の確認が出る）
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
}
async function openMeeting(title) {
  await click('btn-history');
  await waitFor(`!!document.querySelector('.history-item')`, 5_000, '履歴');
  await ev(`[...document.querySelectorAll('.history-item')].find((x) => x.textContent.includes('${title}')).querySelector('.btn').click(); true`);
  await waitFor(`document.getElementById('session-title').textContent === '${title}'`, 5_000, '会議を開く');
}

const T0 = Date.parse('2026-12-16T01:00:00Z');
const usage = (usd) => ({ sttAudioSeconds: 600, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: usd });
function meeting(id, title, segments, extra = {}) {
  return {
    sessionId: id, title, createdAtMs: T0, updatedAtMs: T0, targetLanguage: 'ja', usage: usage(0.5),
    blocks: segments.map((s, i) => ({
      blockId: `blk_${id}_${i}`, sessionId: id, speakerId: `Speaker ${(i % 2) + 1}`, startedAtMs: T0 + i * 1000, updatedAtMs: T0 + i * 1000,
      segments: [{ segmentId: `${id}_${i}`, timestampMs: T0 + i * 1000, speakerId: `Speaker ${(i % 2) + 1}`, detectedLanguage: 'en', originalText: `Line number ${i}.`, translationStatus: 'off', modelsUsed: { stt: 'scribe_v3' }, ...s }],
    })),
    ...extra,
  };
}
const FILE = meeting('ses_file', 'file meeting', Array.from({ length: 120 }, () => ({})), { source: { kind: 'file', fileName: 'a.mp3', durationMs: 600_000 } });
const NORMAL = meeting('ses_normal', 'normal meeting', [
  { translationStatus: 'refined', refinedTranslation: '前からの訳' },
  {},
  { translationStatus: 'error', translationError: 'x' },
  { detectedLanguage: 'ja', originalText: '日本語の発言です。' },
]);
const PLAIN = meeting('ses_plain', 'plain meeting', [{}, {}]);

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await cdp('Fetch.enable', { patterns: [{ urlPattern: 'https://api.anthropic.com/*' }, { urlPattern: 'https://generativelanguage.googleapis.com/*' }] });
  await navigate();
  await useSettings({});
  // アプリに IndexedDB を作らせてから、会議を入れる
  await click('btn-history');
  await waitFor(`!!document.querySelector('#history-dialog[open]')`, 5_000, '履歴');
  await sleep(500);
  await ev(`document.getElementById('history-dialog').close(); true`);
  await ev(`new Promise((ok, ng) => {
    const r = indexedDB.open('meeting-translator');
    r.onerror = () => ng(new Error('db'));
    r.onsuccess = () => {
      const tx = r.result.transaction(['sessions', 'summaries'], 'readwrite');
      for (const s of ${JSON.stringify([FILE, NORMAL, PLAIN])}) {
        tx.objectStore('sessions').put(s);
        tx.objectStore('summaries').put({ sessionId: s.sessionId, title: s.title, createdAtMs: s.createdAtMs, updatedAtMs: s.updatedAtMs, segmentCount: s.blocks.length, estimatedCostUsd: 0.5, durationMs: 600000, speakerCount: 2, languages: ['en'], hasTranslation: false });
      }
      tx.oncomplete = () => { r.result.close(); ok(true); };
    };
  })`);

  console.log('\n--- 1. 音声ファイルの会議');
  check('会議を開いていないときはボタンを出さない', !(await visible('btn-translate-session')));
  await openMeeting('file meeting');
  check('「この会議を翻訳」を出す。訳がないうちは原文のみ', (await text('btn-translate-session')) === 'この会議を翻訳' && (await active()) === 'original_only' && (await ev(`document.querySelector('[data-display=dual]').disabled`)));
  await shot('1-bar');
  await click('btn-translate-session');
  await waitFor(dialogOpen, 3_000, 'パネル');
  check('件数・翻訳先・料金の目安を出す', (await text('tr-summary')).includes('120 件') && (await text('tr-summary')).includes('日本語') && /約 \$0\.\d\d/.test(await text('tr-estimate')), await text('tr-estimate'));
  check('最初は Opus 5.5。キーのある方式だけを並べる', (await ev(`document.getElementById('tr-model').value`)) === 'claude-opus-5-5' && (await ev(`document.getElementById('tr-model').options.length`)) === 3);
  check('Gemini の無料枠の注意は出さない', !(await visible('tr-gm-free')));
  const before = await text('tr-estimate');
  await ev(`(() => { const s = document.getElementById('tr-model'); s.value = 'claude-sonnet-5-5'; s.dispatchEvent(new Event('change')); return true; })()`);
  check('モデルを変えると目安が変わる', (await text('tr-estimate')) !== before);
  check('開いただけでは送らない', sent.length === 0);
  await shot('2-panel');

  reply = (ids, n) => (n === 2 ? 'hang' : ids);
  await click('tr-start');
  await waitFor(`document.getElementById('tr-progress-text').textContent.includes('50 / 120')`, 10_000, '1 回目');
  check('進み具合を出し、訳せた分から画面に出す', (await active()) === 'dual' && (await trans())[0] === '[Japanese] 訳1' && (await ev(`document.querySelector('#tr-progress').checkVisibility()`)));
  await shot('3-progress');
  check('処理中はモデルを変えられない・始めるボタンを出さない', (await ev(`document.getElementById('tr-model').disabled`)) && !(await visible('tr-start')));
  for (let i = 0; i < 50 && !pending; i++) await sleep(100);
  await click('tr-cancel');
  await waitFor(`!document.getElementById('tr-error').hidden`, 5_000, '取り消し');
  check('取り消すと、訳せた分が残り、料金のことを書く', (await text('tr-error')).includes('取り消しました') && (await text('tr-error')).includes('料金') && (await text('tr-start')) === '残りを翻訳する' && (await text('tr-summary')).includes('70 件'));
  await sleep(300);
  let s = await saved('ses_file');
  check('訳せた 50 件を保存している', segs(s).filter((x) => x.refinedTranslation).length === 50);
  check('これまでの費用に足す（Sonnet: 10,000＋10,000 トークンで $0.12）', /0\.62/.test(await text('session-stats')), await text('session-stats'));
  await click('tr-cancel');
  check('残りの数をボタンに出す', (await text('btn-translate-session')) === '残りを翻訳（70）');

  sent.length = 0;
  // 残り 70 件のうち、1 回目の応答で 3 番目が抜ける。抜けの送り直しでも返らない
  reply = (ids, n) => (n === 1 ? ids.filter((i) => i !== 3) : n === 3 ? [] : ids);
  await click('btn-translate-session');
  check('最後に選んだモデルを覚えている', (await ev(`document.getElementById('tr-model').value`)) === 'claude-sonnet-5-5');
  await click('tr-start');
  await waitFor(`!document.getElementById('tr-error').hidden`, 10_000, '抜けの表示');
  check('残りだけを送り、抜けは 1 件だけ送り直す', JSON.stringify(sent.map((x) => x.ids.length)) === '[50,20,1]' && sent[0].userText.includes('Line number 50.'), JSON.stringify(sent.map((x) => x.ids.length)));
  check('抜けた件数を示す', (await text('tr-error')).startsWith('1 件は訳が返ってきませんでした'), await text('tr-error'));
  check('effort を明示し、キーはヘッダーだけに載せる', sent[0].body.output_config.effort === 'high' && !JSON.stringify(sent[0].body).includes('sk-ant-e2e'));
  await shot('4-missing');
  await click('tr-cancel');
  check('抜けた発言に印を付ける', (await ev(`document.querySelectorAll('#timeline .err-ind').length`)) === 1 && (await text('btn-translate-session')) === '残りを翻訳（1）');
  reply = (ids) => ids;
  await click('btn-translate-session');
  await click('tr-start');
  await waitFor(`!${dialogOpen}`, 10_000, '完了でパネルが閉じる');
  check('全部そろったらボタンを消す', !(await visible('btn-translate-session')));
  check('訳ありと示す', (await text('translation-note')).includes('日本語の訳あり'), await text('translation-note'));
  check('リアルタイムの翻訳の設定は変わらない', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).translationMode`)) === 'off');
  await ev(`document.querySelector('[data-display=original_only]').click(); true`);
  check('原文のみに切り替えられ、戻せる', (await active()) === 'original_only' && !(await ev(`document.querySelector('[data-display=dual]').disabled`)));
  await ev(`document.querySelector('[data-display=translation_only]').click(); true`);
  check('翻訳のみも見られる', (await active()) === 'translation_only');
  check('表示の切り替えで設定を変えない', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).ui.displayMode`)) === 'dual');
  await sleep(300);
  s = await saved('ses_file');
  check('使用量も保存する', s.usage.estimatedCostUsd > 0.98 && s.usage.opusOutputTokens === 50000, JSON.stringify(s.usage));
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  await openMeeting('file meeting');
  check('読み込み直しても 120 件の訳が出る', (await active()) === 'dual' && (await trans()).filter((x) => x.startsWith('[Japanese]')).length === 120);
  const md = await ev(`(async () => { let got = ''; const real = URL.createObjectURL; const blobs = []; URL.createObjectURL = (x) => { blobs.push(x); return real.call(URL, x); }; HTMLAnchorElement.prototype.click = () => {}; document.getElementById('btn-export-md').click(); if (blobs[0]) got = await blobs[0].text(); return got; })()`);
  check('書き出しに訳が入る', (md.match(/\[Japanese\]/g) ?? []).length === 120);

  console.log('\n--- 2. ふつうの会議');
  sent.length = 0;
  await useSettings({});
  await openMeeting('normal meeting');
  check('翻訳が OFF でも、前からの訳を見られる', (await active()) === 'dual' && (await trans())[0] === '前からの訳' && (await text('translation-note')).includes('保存した訳'));
  check('訳のない英語の発言だけが対象', (await text('btn-translate-session')) === '残りを翻訳（2）');
  await click('btn-translate-session');
  check('置き換えの確認は出さない', !(await visible('tr-replace')));
  await click('tr-start');
  await waitFor(`!${dialogOpen}`, 10_000, '完了');
  const t1 = await trans();
  check('前からの訳は残り、日本語の発言は訳さない', sent.length === 1 && sent[0].ids.length === 2 && t1[0] === '前からの訳' && t1[1].startsWith('[Japanese]') && t1[2].startsWith('[Japanese]') && t1[3].includes('日本語の発言です。') && !sent[0].userText.includes('<source>日本語'), JSON.stringify(t1));
  await useSettings({ targetLanguage: 'ko' });
  await openMeeting('normal meeting');
  check('翻訳先を変えると「訳し直す」になる', (await text('btn-translate-session')) === '韓国語に訳し直す', await text('btn-translate-session'));
  sent.length = 0;
  reply = () => ({ status: 401 });
  await click('btn-translate-session');
  check('前の訳が消えることを先に示す', (await visible('tr-replace')) && (await text('tr-replace')).includes('日本語の訳は消え'));
  await shot('5-replace');
  await click('tr-start');
  await waitFor(`!document.getElementById('tr-error').hidden`, 10_000, '失敗の表示');
  check('キーの誤りなら 1 回で止め、前の訳を残す', sent.length === 1 && (await text('tr-error')).startsWith('途中で止まりました') && (await trans())[0] === '前からの訳' && segs(await saved('ses_normal'))[0].refinedTranslation === '前からの訳', await text('tr-error'));
  reply = (ids) => ids;
  await click('tr-start');
  await waitFor(`!${dialogOpen}`, 10_000, '完了');
  await sleep(300);
  s = await saved('ses_normal');
  check('全部が新しい言語の訳に置き換わる', s.targetLanguage === 'ko' && segs(s).every((x) => x.refinedTranslation?.startsWith('[Korean]')) && !(await visible('btn-translate-session')));

  console.log('\n--- 3. キーなし・Gemini・スマートフォンの幅・英語');
  await useSettings({ apiKeys: { elevenLabsApiKey: 'sk_e2e_file', anthropicApiKey: '', geminiApiKey: '' } });
  await openMeeting('plain meeting');
  await click('btn-translate-session');
  check('キーがなければ、設定への案内だけを出す', (await visible('tr-no-key')) && (await visible('tr-settings')) && !(await visible('tr-start')) && !(await visible('tr-model')));
  await click('tr-settings');
  check('設定が開く', (await ev(`document.getElementById('settings-dialog').open`)) && !(await ev(dialogOpen)));
  sent.length = 0;
  await useSettings({ apiKeys: { elevenLabsApiKey: 'sk_e2e_file', anthropicApiKey: '', geminiApiKey: 'gm-e2e' }, translationProvider: 'gemini', translationMode: 'haiku_only', meetingContext: '予算の会議' });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 740, deviceScaleFactor: 2, mobile: true });
  await openMeeting('plain meeting');
  check('スマートフォンの幅で横にはみ出さない（会議の情報の行）', await fits());
  await click('btn-translate-session');
  check('Gemini だけなら Hydrogen が最初。無料枠の注意・会議の説明の注意を出す', (await ev(`document.getElementById('tr-model').value`)) === 'gemini-4-hydrogen' && (await visible('tr-gm-free')) && (await text('translate-dialog')).includes('会議の説明'));
  check('パネルが横にはみ出さない', await fits());
  await shot('6-phone');
  await click('tr-start');
  await waitFor(`!${dialogOpen}`, 10_000, '完了');
  check('Gemini に送って訳が出る', sent.length === 1 && sent[0].model === 'gemini-4-hydrogen' && (await trans()).every((x) => x.startsWith('[Japanese]')));
  await shot('7-phone-done');
  await cdp('Emulation.clearDeviceMetricsOverride', {});
  await useSettings({ ui: { displayMode: 'dual', fontSize: 'md', language: 'en' }, targetLanguage: 'fr' });
  await openMeeting('plain meeting');
  await click('btn-translate-session');
  const enText = await ev(`document.getElementById('translate-dialog').textContent + document.getElementById('session-bar').textContent`);
  check('英語の画面に日本語が混じらない', !/[぀-ヿ一-鿿]/.test(enText) && enText.includes('French') && enText.includes('Retranslate into French'), enText.slice(0, 200));
  await shot('8-en');
  check('CSP の違反・例外がない', (await ev(`window.__csp.length`)) === 0 && exceptions.length === 0, JSON.stringify(exceptions));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  finish();
}
