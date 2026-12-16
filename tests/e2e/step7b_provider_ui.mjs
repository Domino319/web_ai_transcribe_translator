// 翻訳の方式の選択と Gemini（Phase 2 / Step 7-B）を、本物の画面と記録の経路で費用なしに確かめる（record_mock.js の偽物の通信を使う）。
// 1. キーの設定パネル: Gemini のキーだけを入れて保存 → 方式が Gemini になり、翻訳 ON
// 2. 設定画面: Gemini のキーの欄・確かめ・無料枠の注意（時点・規約へのリンク・機密情報）・紹介でないリンク・方式の選択
// 3. 記録すると Gemini に Gemini のキーで送り、Anthropic には送らない。訳文が出る。方式を Claude に変えると次から Claude
// 4. Gemini のキーの誤りは確かめで分かる。CSP の違反がない
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step7b_provider_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TRANSCRIBING = '● 文字起こし中';
const EL_KEY = 'sk_e2e_fake_elevenlabs_key';
const GM_KEY = 'AQ.e2e-fake-gemini-key';

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, exceptions } = b;

const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const setInput = (id, value, event = 'input') =>
  `(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('${event}')); return true; })()`;
const saved = () => ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}'))`);
const text = (id) => ev(`document.getElementById('${id}')?.textContent ?? null`);

async function say(t, speaker = 'speaker_0') {
  check(`発言を送る: ${t}`, await ev(`window.__fake.say(${JSON.stringify(t)}, 'eng', '${speaker}')`));
  await sleep(500);
}

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await navigate();
  await ev(`localStorage.clear(); indexedDB.deleteDatabase('meeting-translator'); true`);
  await navigate();
  await waitFor(`!!document.getElementById('welcome-set-key')`, 15_000, 'ようこそ画面');

  // ================================================================ 1. キーの設定パネル
  console.log('\n--- 1. キーの設定パネル（Gemini のキーだけ）');
  await click('welcome-set-key');
  await waitFor(`document.getElementById('key-gm') !== null && document.getElementById('key-gm').closest('dialog').open`, 5_000, 'キーの設定パネル');
  const panel = await ev(`(() => { const d = document.getElementById('key-gm').closest('dialog');
    const links = [...d.querySelectorAll('.key-translation a')].map((a) => ({ href: a.href, text: a.textContent, blank: a.target === '_blank', rel: a.rel }));
    return { links, text: d.querySelector('.key-translation').textContent }; })()`);
  check('パネル: Gemini のキーの欄がある', (await ev(`document.getElementById('key-gm').type`)) === 'text' || (await ev(`document.getElementById('key-gm').type`)) === 'password');
  check('パネル: AI Studio のキーのページは紹介リンクでないと書く', panel.links.some((l) => l.href === 'https://aistudio.google.com/apikey') && panel.text.includes('紹介リンクではありません'), JSON.stringify(panel.links));
  check('パネル: 無料枠の注意（時点・規約へのリンク・機密情報）', panel.links.some((l) => l.href === 'https://ai.google.dev/gemini-api/terms') && panel.text.includes('2026 年 12 月時点') && panel.text.includes('機密情報'));
  check('パネル: 外部のリンクは新しいタブ・noopener', panel.links.every((l) => l.blank && l.rel.includes('noopener')));
  await ev(setInput('key-el', EL_KEY));
  await ev(setInput('key-gm', GM_KEY));
  await click('key-save');
  await sleep(300);
  const s1 = await saved();
  check('パネル: Gemini のキーだけなら方式を Gemini にする', s1.translationProvider === 'gemini' && s1.apiKeys.geminiApiKey === GM_KEY && s1.apiKeys.anthropicApiKey === '', JSON.stringify([s1.translationProvider]));
  check('パネル: 翻訳のキーを入れたので翻訳 ON', s1.translationMode !== 'off', s1.translationMode);
  check('パネル: 閉じたあと入力欄にキーを残さない', (await ev(`document.getElementById('key-gm').value`)) === '');
  await ev(`localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);

  // ================================================================ 2. 画面の上・設定画面
  console.log('\n--- 2. 画面の上と設定画面');
  const title = await ev(`document.getElementById('btn-translation').title`);
  check('翻訳のボタンの説明に Gemini', title.includes('Gemini'), title);
  check('会議の情報の行に Gemini', ((await text('translation-note')) ?? '').includes('Gemini'), await text('translation-note'));

  await click('btn-settings');
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定画面');
  const st = await ev(`(() => { const d = document.getElementById('settings-dialog');
    const free = document.getElementById('set-gm-free');
    return {
      provider: document.getElementById('set-provider').value,
      options: [...document.getElementById('set-provider').options].map((o) => o.value + ':' + o.textContent),
      note: document.getElementById('set-provider-note').textContent,
      nokey: document.getElementById('set-provider-nokey').textContent,
      gmKey: document.getElementById('set-gm-key').value,
      gmMasked: document.getElementById('set-gm-key').classList.contains('masked'),
      freeText: free.textContent,
      freeLink: free.querySelector('a')?.href,
      attribution: d.textContent.includes('ElevenLabs is a trademark') || d.textContent.includes('ElevenLabs'),
    }; })()`);
  check('設定: 方式は Gemini・選べるのは Claude・Gemini・ブラウザ内蔵（7-C）', st.provider === 'gemini' && st.options.length === 3 && st.options.some((o) => o.startsWith('anthropic:')) && st.options.some((o) => o.startsWith('gemini:')) && st.options.some((o) => o.startsWith('browser:')), JSON.stringify(st.options));
  check('設定: 方式のモデルの説明（flash-lite・hydrogen）', st.note.includes('gemini-3.5-flash-lite') || st.note.toLowerCase().includes('flash'), st.note);
  check('設定: キーがあるので「キーがない」の案内は出ない', st.nokey === '', st.nokey);
  check('設定: Gemini のキーを入れてあり、伏せてある', st.gmKey === GM_KEY && st.gmMasked);
  check('設定: 無料枠の注意に時点・規約へのリンク', st.freeText.includes('2026') && st.freeLink === 'https://ai.google.dev/gemini-api/terms', st.freeLink);

  // 確かめ（偽物の Google）
  await click('set-gm-check');
  await waitFor(`document.getElementById('set-gm-status').textContent.includes('確かめました')`, 5_000, 'Gemini のキーの確かめ');
  const chk = await ev(`window.__fake.gmChecks`);
  check('確かめ: モデルの一覧をキー付きで 1 回（生成しない）', chk.length === 1 && chk[0].apiKey === GM_KEY && (await ev(`window.__fake.gm.length`)) === 0);
  // Claude に切り替えると、Claude のキーがない案内
  await ev(setInput('set-provider', 'anthropic', 'change'));
  check('設定: Claude を選ぶと「キーがない」の案内', ((await text('set-provider-nokey')) ?? '') !== '', await text('set-provider-nokey'));
  await ev(setInput('set-provider', 'gemini', 'change'));
  // キーの誤り
  await ev(`window.__fake.gmBadKey = true; true`);
  await click('set-gm-check');
  await waitFor(`document.getElementById('set-gm-status').textContent.includes('使えませんでした')`, 5_000, 'Gemini のキーの誤り');
  check('確かめ: キーの誤りは「このキーは使えませんでした」', ((await text('set-gm-status')) ?? '').includes('API キーが無効') || ((await text('set-gm-status')) ?? '').includes('使えませんでした'), await text('set-gm-status'));
  check('確かめ: エラーの文にキーを出さない', !((await text('set-gm-status')) ?? '').includes(GM_KEY));
  await ev(`window.__fake.gmBadKey = false; true`);
  await click('settings-save');
  await sleep(200);
  check('設定: 保存しても方式は Gemini のまま', (await saved()).translationProvider === 'gemini');

  // ================================================================ 3. 記録
  console.log('\n--- 3. 記録すると Gemini に送る');
  await click('btn-record');
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
  await say('Hello everyone, thank you for joining the planning meeting today.');
  await waitFor(`window.__fake.gm.length >= 1`, 5_000, 'Gemini の呼び出し');
  await waitFor(`[...document.querySelectorAll('#timeline .cell-trans')].some((c) => c.textContent.includes('Gemini の仮の訳です'))`, 5_000, 'Gemini の訳文');
  const gm = await ev(`window.__fake.gm`);
  check('記録: 仮訳は flash-lite・MINIMAL・Gemini のキー', gm[0].model === 'gemini-3.5-flash-lite' && gm[0].thinkingLevel === 'MINIMAL' && gm[0].apiKey === GM_KEY, JSON.stringify(gm[0]));
  check('記録: Anthropic には送らない', (await ev(`window.__fake.anth.length`)) === 0);
  check('記録: 訳文が出る', true);

  // 記録中に Claude のキーを足して方式を変える → 次の発言から Claude
  await click('btn-settings');
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定画面（記録中）');
  await ev(setInput('set-an-key', 'sk-ant-e2e-7b'));
  await ev(setInput('set-provider', 'anthropic', 'change'));
  await click('settings-save');
  await sleep(200);
  const gmBefore = await ev(`window.__fake.gm.length`);
  await say('Now the second sentence after switching to Claude for translation.', 'speaker_1');
  await waitFor(`window.__fake.anth.length >= 1`, 5_000, 'Claude の呼び出し');
  check('記録中に方式を Claude に変えると、次の発言は Claude に送る', (await ev(`window.__fake.anth[0].apiKey`)) === 'sk-ant-e2e-7b');
  check('Claude に変えたあとの仮訳は Gemini に送らない', (await ev(`window.__fake.gm.filter((g) => g.model === 'gemini-3.5-flash-lite').length`)) === gm.filter((g) => g.model === 'gemini-3.5-flash-lite').length, String(gmBefore));
  check('翻訳のボタンの説明が Claude に変わる', (await ev(`document.getElementById('btn-translation').title`)).includes('Claude'));

  // 「原文のみ」は翻訳も止める（見ていない訳にトークンを使わない。2026-12-16 のユーザーの決定）
  const active = () => ev(`document.querySelector('[data-display].active').dataset.display`);
  const calls = () => ev(`window.__fake.anth.length + window.__fake.gm.length`);
  await ev(`document.querySelector('[data-display=translation_only]').click(); true`);
  await ev(`document.querySelector('[data-display=dual]').click(); true`);
  check('原文のみを押す前は翻訳 ON・原文+翻訳', (await active()) === 'dual' && (await saved()).translationMode !== 'off');
  await sleep(4000); // 送り済みの仕上げが終わるのを待つ
  const modeBefore = (await saved()).translationMode;
  await ev(`document.querySelector('[data-display=original_only]').click(); true`);
  check('原文のみを押すと翻訳も OFF', (await saved()).translationMode === 'off' && (await text('btn-translation')).includes('OFF') && (await active()) === 'original_only', await text('btn-translation'));
  const callsBefore = await calls();
  await say('This third sentence must not be sent to any translation provider.', 'speaker_0');
  await sleep(4000);
  check('原文のみの間は翻訳を呼ばない', (await calls()) === callsBefore, `${callsBefore} → ${await calls()}`);
  check('原文のみの間も文字起こしは続く', (await text('timeline')).includes('This third sentence must not be sent'));
  await click('btn-translation');
  check('翻訳 ON に戻すと原文+翻訳・同じ段に戻る', (await active()) === 'dual' && (await saved()).translationMode === modeBefore, await active());
  await say('The fourth sentence should be translated again after turning it on.', 'speaker_1');
  await waitFor(`window.__fake.anth.length + window.__fake.gm.length > ${callsBefore}`, 5_000, '翻訳の再開');
  check('翻訳 ON に戻すと次の発言から翻訳する', true);

  await click('btn-record');
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');

  // ================================================================ 3b. 設定画面で Gemini のキーだけを入れる（監査 W-2）
  console.log('\n--- 3b. 設定画面で Gemini のキーだけを入れる');
  // 停止の直後は、訳文と使用量の保存が残っていて（使用量はまとめて保存する）、読み込み直すと離脱の確認（beforeunload）が出る。
  // これはアプリの正しい動き（Step 7-B の前から）。保存が終わって確認が出なくなるのを待ってから読み込み直す
  const noPrompt = `(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; })()`;
  const waited = await waitFor(noPrompt, 40_000, '保存の完了（離脱の確認が出なくなる）');
  check('停止のあと保存が終われば、離脱の確認を出さない', true, `${waited}ms`);
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '', geminiApiKey: '' }, translationMode: 'off' })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（読み込み直し）');
  await click('btn-translation');
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '翻訳のボタンから設定画面');
  check('キーがないときの翻訳のボタンは、選んでいる方式のキーの欄に移る', (await ev(`document.activeElement?.id`)) === 'set-an-key', await ev(`document.activeElement?.id`));
  await ev(setInput('set-gm-key', GM_KEY));
  await click('settings-save');
  await sleep(200);
  const s3 = await saved();
  check('設定画面: 方式を変えずに Gemini のキーだけを入れたら、方式を Gemini にして翻訳 ON', s3.translationProvider === 'gemini' && s3.translationMode !== 'off', JSON.stringify([s3.translationProvider, s3.translationMode]));
  await click('btn-settings');
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定画面');
  await ev(setInput('set-an-key', 'sk-ant-e2e-7b'));
  await ev(setInput('set-provider', 'anthropic', 'change'));
  await ev(setInput('set-gm-key', ''));
  await click('settings-save');
  await sleep(200);
  check('設定画面: 自分で Claude を選んで Claude のキーを入れたら Claude', (await saved()).translationProvider === 'anthropic');

  // ================================================================ 3c. 以前の版で「翻訳 ON・原文のみ」を保存した人
  console.log('\n--- 3c. 以前の「翻訳 ON・原文のみ」の設定');
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: 'sk-ant-e2e-7b', geminiApiKey: '' }, translationMode: 'haiku_only', ui: { displayMode: 'original_only', fontSize: 'md' } })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（読み込み直し）');
  check('以前の設定: 翻訳 OFF で開く', (await text('btn-translation')).includes('OFF') && (await ev(`document.querySelector('[data-display].active').dataset.display`)) === 'original_only');
  await click('btn-translation');
  const s4 = await saved();
  check('以前の設定: ON にすると原文+翻訳・元の段（仮訳のみ）', s4.translationMode === 'haiku_only' && s4.ui.displayMode === 'dual', JSON.stringify([s4.translationMode, s4.ui.displayMode]));

  // ================================================================ 4. CSP・例外
  console.log('\n--- 4. CSP・例外');
  check('CSP の違反がない', (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));
  check('ページの例外がない', exceptions.length === 0, JSON.stringify(exceptions.slice(0, 3)));
  const html = await ev(`document.documentElement.outerHTML`);
  check('ページの中にキーを書き出していない', !html.includes(GM_KEY));
} catch (e) {
  fail(e);
} finally {
  await b.close();
  finish();
}
