// Phase 2 / Step 6-A: 英語の画面を確かめる（ブラウザの言語を en-US にして開く）。費用なし（外部の API を呼ばない）。
// - ようこそ画面・キーの設定パネル（PR 表記が英語で紹介リンクのすぐ上）・記録の前の画面・デモ（訳文が英語・保存しない）・設定画面
// - 初めて開いた英語の画面では、翻訳先の初期値が en
// - 記録（偽物の通信: record_mock.js）: 記録中は表示の言語を変えられない（disabled と理由）、書き出し（MD）の見出しが英語
// - 言語の切り替え: 設定画面で日本語にすると保存して読み込み直す → 日本語の画面。auto に戻すと英語。ようこそ画面の下からも切り替えられる
// - 画面に、辞書の外の日本語が出ていない（言語の名前など、理由のあるものを除く）
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step6_en_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--lang=en-US', '--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;

const JAPANESE = '[\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff]';
/** 英語の画面で日本語を含めてよい文（各言語での言語の名前・ようこそ画面の切り替えの名前） */
const ALLOWED_JA = ['Language / 表示の言語', '日本語 (ja)', '中文 (zh)', '日本語'];
/** 要素の中の見えている文から、許した文を除いて、日本語を含む行を返す */
const japaneseLines = (selector) =>
  ev(`(() => {
    const root = document.querySelector(${JSON.stringify(selector)});
    if (!root) return ['(no element)'];
    const texts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const el = n.parentElement;
      if (!el || el.closest('[hidden]')) continue;
      const t = n.textContent.trim();
      if (t) texts.push(t);
    }
    for (const el of root.querySelectorAll('[title], [aria-label]')) {
      if (el.closest('[hidden]')) continue;
      if (el.title) texts.push(el.title);
      if (el.getAttribute('aria-label')) texts.push(el.getAttribute('aria-label'));
    }
    const allowed = ${JSON.stringify(ALLOWED_JA)};
    return texts.filter((t) => new RegExp(${JSON.stringify(JAPANESE)}).test(t) && !allowed.includes(t));
  })()`);
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
const savedSettings = () => ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}') ?? 'null')`);

/** ページが読み込み直されるのを待つ（timeOrigin が変わり、読み込みが終わる） */
async function waitReload(before, label) {
  await waitFor(`performance.timeOrigin !== ${before} && document.readyState === 'complete'`, 15_000, label);
}

// 書き出したファイルの中身を取る（ダウンロードの代わりに Blob を覚えておく）
const BLOB_HOOK = `window.__blobs = [];
const __create = URL.createObjectURL.bind(URL);
URL.createObjectURL = (blob) => { if (blob instanceof Blob) window.__blobs.push(blob); return __create(blob); };`;

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: BLOB_HOOK });

  // ================================================================ ようこそ画面
  console.log('\n--- ようこそ画面（英語）');
  await navigate();
  await ev(`localStorage.clear(); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('welcome-ui-language').disabled`, 15_000, 'ようこそ画面');
  check('ブラウザの言語は en-US', (await ev(`navigator.languages[0]`)) === 'en-US');
  check('<html lang> は en', (await ev(`document.documentElement.lang`)) === 'en');
  check('<title> は英語（先頭はアプリ名）', (await ev(`document.title`)) === 'Vertalingo — Real-time meeting transcription & translation');
  check('ようこそ画面: 見出しが英語', (await text('.welcome-title')).startsWith('Turn meeting speech into text'), await text('.welcome-title'));
  const welcomeSteps = await text('.welcome-steps');
  check('ようこそ画面: 無料の記載に時点・非商用', /as of December 2026/.test(welcomeSteps) && /non-commercial/.test(welcomeSteps), welcomeSteps.slice(0, 200));
  check(
    'ようこそ画面: 規約と料金ページへのリンク',
    await ev(`!!document.querySelector('#welcome a[href="https://elevenlabs.io/terms-of-use"]') && !!document.querySelector('#welcome a[href="https://elevenlabs.io/pricing/api"]')`)
  );
  check('ようこそ画面: 商標の帰属表示（英文のまま）', (await text('#welcome .attribution')).includes('ElevenLabs Creator Affiliate Program'));
  check('ようこそ画面: 規約・ポリシーへのリンクは英語版（6-B）', JSON.stringify(await ev(`[...document.querySelectorAll('#welcome .legal-links a')].map((a) => [a.textContent, a.getAttribute('href'), a.target].join('|'))`)) === JSON.stringify(['Terms of Use|/en/terms|_blank', 'Privacy Policy|/en/privacy|_blank']));
  check('ようこそ画面: 下に表示の言語の切り替え（auto）', (await ev(`document.getElementById('welcome-ui-language').value`)) === 'auto' && (await text('.welcome-language')).includes('Language'));
  check('ようこそ画面: 切り替えの選択肢は各言語の名前', JSON.stringify(await ev(`[...document.querySelectorAll('#welcome-ui-language option')].map((o) => o.textContent)`)) === JSON.stringify(['Match the browser', '日本語', 'English']));
  const welcomeJa = await japaneseLines('#welcome');
  check('ようこそ画面: 日本語が出ていない（言語の名前を除く）', welcomeJa.length === 0, JSON.stringify(welcomeJa));
  const headerJa = await japaneseLines('.app-header');
  check('ヘッダー: 日本語が出ていない', headerJa.length === 0, JSON.stringify(headerJa));
  check('ヘッダー: 表示モードのボタンが英語', JSON.stringify(await ev(`[...document.querySelectorAll('[data-display]')].map((b) => b.textContent)`)) === JSON.stringify(['Original + translation', 'Translation only', 'Original only']));

  // ================================================================ キーの設定パネル
  console.log('\n--- キーの設定パネル（英語）');
  await ev(`document.getElementById('welcome-set-key').click(); true`);
  await waitFor(`document.getElementById('key-dialog').open`, 5_000, 'キーの設定パネル');
  check('キーの設定パネル: 見出しが英語', (await text('#key-dialog .dialog-title')) === 'Set your transcription key');
  check('PR 表記: 印は Ad', (await text('#key-dialog .pr-badge')) === 'Ad');
  check('PR 表記: 英文（docs/legal_drafts.md §3.1）', (await text('#key-dialog .pr-note')).includes('The next button is a referral link. The author of this app is an independent ElevenLabs affiliate'));
  check(
    'PR 表記: 紹介リンクのすぐ上（同じまとまりの直前の要素・上にある）',
    await ev(`(() => {
      const note = document.querySelector('#key-dialog .pr-note');
      const link = document.querySelector('#key-dialog .referral-link');
      return !!note && !!link && note.nextElementSibling === link && note.getBoundingClientRect().bottom <= link.getBoundingClientRect().top + 1;
    })()`)
  );
  check('紹介リンク: ボタンに紹介リンクと書く', (await text('#key-dialog .referral-link')).includes('referral link'));
  check('紹介でないリンク: 紹介リンクでないと書く', (await text('#key-dialog')).includes('This is not a referral link.'));
  check('キーの設定パネル: 無料の条件・時点・規約へのリンク', /non-commercial/.test(await text('#key-dialog .free-condition')) && /as of December 2026/.test(await text('#key-dialog .free-box')) && (await ev(`!!document.querySelector('#key-dialog .free-condition a[href="https://elevenlabs.io/terms-of-use"]')`)));
  check('キーの設定パネル: 商標の帰属表示', (await text('#key-dialog .attribution')).includes('ElevenLabs Creator Affiliate Program'));
  check('キーの設定パネル: 紹介リンクを自動で開かない（新しいタブがない）', (await ev(`window.__fake.tokenRequests.length`)) === 0);
  await ev(`{ const i = document.getElementById('key-el'); i.value = 'abc_not_a_key'; i.dispatchEvent(new Event('input')); } document.getElementById('key-check').click(); true`);
  await sleep(300);
  check('sk_ で始まらない値: 英語の案内', (await text('#key-status')).includes('start with “sk_”'), await text('#key-status'));
  const keyJa = await japaneseLines('#key-dialog');
  check('キーの設定パネル: 日本語が出ていない', keyJa.length === 0, JSON.stringify(keyJa));
  await ev(`{ const i = document.getElementById('key-el'); i.value = 'sk_e2e_step6_fake_key'; i.dispatchEvent(new Event('input')); } document.getElementById('key-save').click(); true`);
  await waitFor(`!document.getElementById('key-dialog').open`, 5_000, 'キーを保存');
  const first = await savedSettings();
  check('初めて開いた英語の画面: 翻訳先の初期値が en', first?.targetLanguage === 'en', JSON.stringify(first?.targetLanguage));
  check('初めて開いた英語の画面: 表示の言語は auto で保存', first?.ui?.language === 'auto', JSON.stringify(first?.ui));

  // ================================================================ 記録の前の画面・デモ
  console.log('\n--- 記録の前の画面・デモ（英語）');
  await waitFor(`!document.getElementById('ready').hidden`, 5_000, '記録の前の画面');
  check('記録の前の画面: 英語', (await text('.ready-title')) === 'You’re all set', await text('.ready-title'));
  const readyJa = await japaneseLines('#ready');
  check('記録の前の画面: 日本語が出ていない', readyJa.length === 0, JSON.stringify(readyJa));
  const apiBefore = requests.filter((u) => /anthropic|elevenlabs/.test(u)).length;
  await ev(`document.getElementById('dummy-speed').value = '4'; document.getElementById('dummy-speed').dispatchEvent(new Event('change')); document.getElementById('ready-demo').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '● Playing (demo)'`, 10_000, 'デモの再生');
  check('デモ: 帯の印と説明が英語', (await text('#demo-badge')) === 'Demo' && (await text('#demo-text')).startsWith('Playing a prepared conversation'));
  check('デモ: 翻訳ボタンは「Translation: ON (demo)」', (await text('#btn-translation')) === 'Translation: ON (demo)');
  // 精製まで届くのを待つ（4 倍速）
  await waitFor(`[...document.querySelectorAll('.cell-trans .seg')].filter((s) => /[A-Za-z]{4}/.test(s.textContent)).length >= 6`, 40_000, 'デモの訳文');
  const transTexts = await ev(`[...document.querySelectorAll('.cell-trans .seg')].map((s) => s.textContent)`);
  const transJa = transTexts.filter((t) => new RegExp(JAPANESE).test(t));
  check('デモ: 訳文が英語（日本語を含まない）', transJa.length === 0 && transTexts.length > 0, JSON.stringify(transJa.slice(0, 3)));
  check('デモ: 原文は多言語（日本語・スペイン語などが流れる）', await ev(`[...document.querySelectorAll('.cell-orig .turn-text')].some((e) => new RegExp(${JSON.stringify(JAPANESE)}).test(e.textContent))`));
  check('デモ: 列の見出しが英語', (await text('#col-head-orig')) === 'Original' && (await text('#col-head-trans')) === 'Translation');
  await ev(`document.getElementById('demo-stop').click(); true`);
  await waitFor(`document.getElementById('demo-stop').hidden`, 5_000, 'デモを止める');
  check('デモ: 保存しない（IndexedDB に会議がない）', (await ev(READ_SESSIONS)).length === 0);
  check('デモ: API を呼ばない（Anthropic・ElevenLabs への通信なし）', requests.filter((u) => /anthropic|elevenlabs/.test(u)).length === apiBefore && (await ev(`window.__fake.anth.length + window.__fake.tokenRequests.length`)) === 0);
  await ev(`document.getElementById('btn-close-view').click(); true`);

  // ================================================================ 設定画面
  console.log('\n--- 設定画面（英語）');
  await ev(`document.getElementById('btn-settings').click(); true`);
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定を開く');
  check('設定画面: 見出しが英語', (await text('#settings-dialog .dialog-title')) === 'Settings');
  check('設定画面: 「Display」の項目に表示の言語（auto・変えられる）', (await text('#set-sec-display h3')) === 'Display' && (await ev(`document.getElementById('set-ui-language').value === 'auto' && !document.getElementById('set-ui-language').disabled`)));
  check('設定画面: 紹介でないリンクだと書く', (await text('#set-sec-keys')).includes('(not a referral link)'));
  check('設定画面: 商標の帰属表示', (await text('#settings-dialog .attribution')).includes('ElevenLabs Creator Affiliate Program'));
  check('設定画面: 翻訳先は en（初めて開いた英語の画面の初期値）', (await ev(`document.getElementById('set-target').value`)) === 'en');
  const settingsJa = await japaneseLines('#settings-dialog');
  check('設定画面: 日本語が出ていない（言語の名前を除く）', settingsJa.length === 0, JSON.stringify(settingsJa));
  await ev(`document.getElementById('settings-cancel').click(); true`);

  // ================================================================ 記録中は表示の言語を変えられない・書き出しの見出し
  console.log('\n--- 記録（偽物の通信）');
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: 'sk_e2e_step6_fake_key', anthropicApiKey: 'sk-ant-e2e-step6' },
    translationMode: 'haiku_only',
    targetLanguage: 'en',
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
    ui: { displayMode: 'dual', fontSize: 'md', language: 'auto' },
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))}); localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '● Transcribing'`, 15_000, '記録の開始');
  check('記録中: ボタン・印・タイトルが英語', (await text('#btn-record')) === '■ Stop' && (await text('#session-badge')) === 'Recording' && /^Meeting \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(await text('#session-title')), await text('#session-title'));
  check('記録中: 翻訳の説明が英語（言語の名前も英語）', (await text('#translation-note')) === 'Translation: to English (Claude, draft only)', await text('#translation-note'));
  check('記録中: 発言を送る', await ev(`window.__fake.say('こんにちは、今日の計画会議を始めます。', 'jpn', 'speaker_0')`));
  await sleep(1500);
  await ev(`document.getElementById('btn-settings').click(); true`);
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '記録中に設定を開く');
  check('記録中: 表示の言語は変えられない（disabled）', await ev(`document.getElementById('set-ui-language').disabled`));
  check('記録中: 変えられない理由を示す', (await text('#set-ui-language-disabled')).includes('cannot change this while recording') && (await ev(`document.getElementById('set-ui-language').title`)).includes('while recording'));
  await ev(`document.getElementById('settings-cancel').click(); true`);
  const recJa = await japaneseLines('.app-header');
  check('記録中: ヘッダーに日本語が出ていない', recJa.length === 0, JSON.stringify(recJa));
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● Record' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
  await sleep(3000);
  check('記録: IndexedDB に保存される（動きは変わらない）', (await ev(READ_SESSIONS)).length === 1);
  await ev(`window.__blobs = []; document.getElementById('btn-export-md').click(); true`);
  await waitFor(`window.__blobs.length > 0`, 5_000, '書き出し');
  const md = await ev(`window.__blobs[0].text()`);
  check('書き出し（MD）: 見出し・項目名が英語', /^# Meeting /.test(md) && /- Started: /.test(md) && /- Last updated: /.test(md) && /- Lines: 1/.test(md), md.slice(0, 200));
  check('書き出し（MD）: 発言の行の形は変わらない', /\[\d{2}:\d{2}:\d{2}\] Speaker 1 \(JA\): こんにちは/.test(md), md);

  // ================================================================ 言語の切り替え（設定画面）
  console.log('\n--- 言語の切り替え（設定画面）');
  await ev(`document.getElementById('btn-settings').click(); true`);
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定を開く');
  check('停止後: 表示の言語を変えられる', !(await ev(`document.getElementById('set-ui-language').disabled`)) && (await text('#set-ui-language-disabled')) === '');
  let before = await ev('performance.timeOrigin');
  await ev(`document.getElementById('set-ui-language').value = 'ja'; document.getElementById('settings-save').click(); true`);
  await waitReload(before, '日本語へ切り替えて読み込み直す');
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（読み込み直し後）');
  check('切り替え: 保存して読み込み直し、日本語の画面になる', (await ev(`document.documentElement.lang`)) === 'ja' && (await text('#btn-settings')) === '設定', await text('#btn-settings'));
  check('切り替え: 表示の言語 ja が保存される・翻訳先は変えない', (await savedSettings())?.ui?.language === 'ja' && (await savedSettings())?.targetLanguage === 'en');
  check('切り替え: 記録は残っている', (await ev(READ_SESSIONS)).length === 1);
  await ev(`document.getElementById('btn-settings').click(); true`);
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定を開く（日本語）');
  check('日本語の画面: 選択肢の「ブラウザに合わせる」', (await ev(`document.querySelector('#set-ui-language option[value="auto"]').textContent`)) === 'ブラウザに合わせる');
  before = await ev('performance.timeOrigin');
  await ev(`document.getElementById('set-ui-language').value = 'auto'; document.getElementById('settings-save').click(); true`);
  await waitReload(before, 'auto に戻して読み込み直す');
  await waitFor(`document.readyState === 'complete' && document.documentElement.lang === 'en'`, 15_000, '英語の画面');
  check('切り替え: auto に戻すと、ブラウザの言語（英語）の画面', (await text('#btn-settings')) === 'Settings');

  // ================================================================ 言語の切り替え（ようこそ画面の下）
  console.log('\n--- 言語の切り替え（ようこそ画面の下）');
  await ev(`localStorage.clear(); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('welcome-ui-language').disabled`, 15_000, 'ようこそ画面');
  before = await ev('performance.timeOrigin');
  await ev(`{ const s = document.getElementById('welcome-ui-language'); s.value = 'ja'; s.dispatchEvent(new Event('change')); } true`);
  await waitReload(before, 'ようこそ画面から日本語へ');
  await waitFor(`!document.getElementById('welcome').hidden`, 15_000, 'ようこそ画面（日本語）');
  check('ようこそ画面から切り替え: 日本語の画面になる', (await ev(`document.documentElement.lang`)) === 'ja' && (await text('.welcome-title')).startsWith('会議の声を'), await text('.welcome-title'));
  check('ようこそ画面から切り替え: 選択は ja のまま', (await ev(`document.getElementById('welcome-ui-language').value`)) === 'ja');
  // Step 6-A の監査 W-1: 初めて開いた（設定を保存していない）英語のブラウザで日本語を選んだら、翻訳先も ja
  check('ようこそ画面から切り替え: 初めて開いたときは翻訳先も ja', (await savedSettings())?.targetLanguage === 'ja', JSON.stringify((await savedSettings())?.targetLanguage));
  check('ようこそ画面の切り替えの名前は両方の言語', (await text('.welcome-language')).includes('表示の言語 / Language'));

  check('CSP の違反なし', (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));

  // ================================================================ 規約・ポリシーの英語版（Step 6-B）
  for (const [path, title, other, jaPath] of [
    ['/en/terms', 'Terms of Use', '/en/privacy', '/terms'],
    ['/en/privacy', 'Privacy Policy', '/en/terms', '/privacy'],
  ]) {
    console.log(`
--- ${path}`);
    await navigate(new URL(path, APP).href);
    await waitFor(`document.readyState === 'complete'`, 10_000, path);
    check(`${path}: 配信される（タイトル・見出し・lang）`, (await ev(`document.title`)) === `${title} | Vertalingo` && (await text('h1')) === title && (await ev(`document.documentElement.lang`)) === 'en', await ev(`document.title`));
    check(`${path}: スタイルが効いている（CSP で止められていない）`, (await ev(`getComputedStyle(document.body).backgroundColor`)) === 'rgb(17, 19, 24)');
    check(`${path}: CSP の違反なし`, (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));
    check(`${path}: 日本語版が正本と書く`, (await text('.lang-note')).includes('the Japanese version prevails'));
    check(`${path}: 日本語版・アプリ・もう一方の英語版へのリンク`, await ev(`!!document.querySelector('.legal-head a.lang-alt[href="${jaPath}"]') && !!document.querySelector('.legal-foot a[href="/"]') && !!document.querySelector('.legal-foot a[href="${other}"]')`));
    check(`${path}: 商標の帰属表示`, (await text('.legal-foot')).includes('ElevenLabs Creator Affiliate Program'));
    check(`${path}: 横にはみ出さない`, await ev(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
    await navigate(new URL(jaPath, APP).href);
    await waitFor(`document.readyState === 'complete'`, 10_000, jaPath);
    check(`${jaPath}: 日本語版から英語版へのリンク`, await ev(`!!document.querySelector('.legal-head a.lang-alt[href="${path}"]')`));
    check(`${jaPath}: CSP の違反なし`, (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));
  }
  check('ページの例外なし', exceptions.length === 0, JSON.stringify(exceptions));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
