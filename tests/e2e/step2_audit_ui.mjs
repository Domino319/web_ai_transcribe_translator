// Phase 2 / Step 2 の監査の指摘（W-1・W-3）を、本物の画面と IndexedDB で確かめる。費用なし（外部の API は record_mock.js の偽物）。
// W-1: 版 1 の IndexedDB を開いたままの古いタブ（Phase 1 のビルドの代わり）があると、版 2 への更新が止まる。
//      そのあいだは赤い帯で知らせ、記録は始められる。古いタブの接続を閉じたら帯が消え、版 2 に上がって保存を続ける
// W-3: 終了済みの会議の保存先が消えていて、未保存の発言を捨てたときの帯は赤（黄色は翻訳だけの問題に限る）
// W-A（再監査）: 止められているあいだに記録の開始が失敗しても、ボタンはすぐ戻る。古いタブを閉じたあと、発言のない会議は履歴に残らない
// N-α（再監査）: 閲覧専用のタブでは、止められた帯の本文が記録・発言に触れない。主タブに変わったら本文を入れ替える
// 再々監査 Nit-1: 閲覧専用のタブで帯を閉じてから主タブに変わったら、記録の帯が出る
// 再々監査: 閲覧専用のタブが先に止められ、閉じたあとで主タブが記録を始めると、主タブに onblocked が届かないことがある。
//          作成を待ちきれなかったら帯を出す。作成が単に遅い（onblocked がない）ときは理由を言い切らない帯を出し、終わったら消す
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step2_audit_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EL_KEY = 'sk_e2e_step2_audit_key';
const TRANSCRIBING = '● 文字起こし中';

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, openPage, requests, exceptions } = b;

/** 見出しで帯を探す（たたまれた帯も含む）。[色, 本文] か null */
const bannerByTitle = (title) =>
  ev(`(() => { const t = [...document.querySelectorAll('#banners .banner')].find((x) => x.querySelector('.banner-title')?.textContent === ${JSON.stringify(title)});
    return t ? [t.className.match(/banner-(error|warn|info)/)?.[1] ?? '', t.querySelector('.banner-text')?.textContent ?? ''] : null; })()`);

async function startRecording() {
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 20_000, '文字起こしの開始');
}
async function stopRecording() {
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
}

// 古いタブ（版 1）が持つ会議
const OLD = {
  sessionId: 'ses_v1_old',
  title: '版 1 の会議',
  createdAtMs: Date.now() - 86_400_000,
  updatedAtMs: Date.now() - 86_400_000,
  targetLanguage: 'ja',
  blocks: [],
  usage: { sttAudioSeconds: 0, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 },
};
/** 版 1 の DB を作り、接続を開いたままにする（onversionchange を持たない Phase 1 のタブと同じ） */
const HOLD_V1 = `new Promise((res, rej) => {
  const r = indexedDB.open('meeting-translator', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sessions', { keyPath: 'sessionId' }); r.result.createObjectStore('summaries', { keyPath: 'sessionId' }); };
  r.onerror = () => rej(r.error);
  r.onsuccess = () => {
    const db = r.result;
    window.__v1 = db;
    const tx = db.transaction(['sessions', 'summaries'], 'readwrite');
    const s = ${JSON.stringify(OLD)};
    tx.objectStore('sessions').put(s);
    tx.objectStore('summaries').put({ sessionId: s.sessionId, title: s.title, createdAtMs: s.createdAtMs, updatedAtMs: s.updatedAtMs, segmentCount: 0, estimatedCostUsd: 0 });
    tx.oncomplete = () => res(db.version);
    tx.onerror = () => rej(tx.error);
  };
})`;

// 保存（readwrite のトランザクション）だけを失敗させる切り替え。読み込みは通す
const FAIL_RW_HOOK = `window.__origTx = IDBDatabase.prototype.transaction;
window.__failRW = false;
IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
  if (window.__failRW && mode === 'readwrite') throw new DOMException('模擬の保存の失敗', 'UnknownError');
  return window.__origTx.call(this, stores, mode, ...rest);
};`;

// DB を開く成功の知らせを遅らせる切り替え（作成が単に遅い場面。onblocked は起きない）。
// ほかのタブで書き込みを続けて遅くすると、同じオリジンのタブはスレッドを共有するため、主タブのタイマーまで止まってしまう
const SLOW_OPEN_HOOK = `window.__slowOpenMs = 0;
window.__origOpen = IDBFactory.prototype.open;
IDBFactory.prototype.open = function (...args) {
  const req = window.__origOpen.apply(this, args);
  const ms = window.__slowOpenMs;
  if (ms > 0) {
    let handler = null;
    req.addEventListener('success', (e) => setTimeout(() => handler && handler.call(req, e), ms));
    Object.defineProperty(req, 'onsuccess', { configurable: true, get: () => handler, set: (h) => { handler = h; } });
  }
  return req;
};`;

let oldTab = null;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FAIL_RW_HOOK });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: SLOW_OPEN_HOOK });

  // ================================================================ W-1
  console.log('\n--- W-1: 古い版のタブが IndexedDB の更新を止めている');
  // アプリを読み込まない同じオリジンのページを「古いタブ」にして、版 1 の接続を開いたままにする
  oldTab = await openPage(new URL('/api/health', APP).toString());
  check('準備: 古いタブが版 1 の接続を開いたまま', (await oldTab.ev(HOLD_V1)) === 1);

  await navigate(new URL('/api/health', APP).toString());
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '' },
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');

  // 履歴を開くと IndexedDB を開く → 古いタブに止められる
  await ev(`document.getElementById('btn-history').click(); true`);
  await waitFor(`[...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '記録を保存できません')`, 10_000, '止められた帯');
  const blockedBanner = await bannerByTitle('記録を保存できません');
  check('W-1: 赤い帯で知らせる（記録が保存されない問題）', blockedBanner?.[0] === 'error', JSON.stringify(blockedBanner));
  check('W-1: 帯の本文は「古い版のタブを閉じると保存を続ける」', (blockedBanner?.[1] ?? '').includes('ほかのタブで古い版のアプリが開いている') && blockedBanner[1].includes('そのタブを閉じると、保存を続けます'), blockedBanner?.[1]);
  check('W-1: 止められている間、履歴は読み込み中', (await ev(`document.getElementById('history-dialog').textContent`)).includes('読み込み中'));
  await ev(`document.getElementById('history-dialog').close(); true`);

  // 止められていても記録は始められる（会議の作成は待ちきれなかったら、記録を先に始める）
  const t0 = Date.now();
  await startRecording();
  check('W-1: 止められていても記録を始められる', true, `${Date.now() - t0}ms`);
  check('W-1: 発言を送る', await ev(`window.__fake.say('止められている間の発言です。', 'jpn', 'speaker_0')`));
  await waitFor(`document.getElementById('timeline-list').textContent.includes('止められている間の発言です。')`, 10_000, '発言の表示');
  check('W-1: 発言は画面に出る', true);
  check('W-1: 止められている間は保存しない（古いタブの DB は 1 件のまま）', (await oldTab.ev(`new Promise((res) => { const q = window.__v1.transaction('sessions').objectStore('sessions').count(); q.onsuccess = () => res(q.result); })`)) === 1);
  check('W-1: 帯は出たまま', (await bannerByTitle('記録を保存できません')) !== null);

  // 古いタブの接続を閉じる → 版 2 に上がり、帯が消え、保存を続ける
  await oldTab.ev(`window.__v1.close(); true`);
  await waitFor(`![...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '記録を保存できません')`, 10_000, '帯が消える');
  check('W-1: 古いタブの接続を閉じたら帯が消える', true);
  await stopRecording();
  let sessions = [];
  for (let i = 0; i < 40; i++) {
    sessions = await ev(READ_SESSIONS);
    if (sessions.length === 2 && sessions[0].blocks.length === 1) break;
    await sleep(250);
  }
  const version = await ev(`new Promise((res) => { const r = indexedDB.open('meeting-translator'); r.onsuccess = () => { res(r.result.version); r.result.close(); }; r.onerror = () => res(null); })`);
  check('W-1: 版 2 に上がる', version === 2, String(version));
  check('W-1: 止められている間の発言が保存される（会議は 1 つだけ作る）', sessions.length === 2 && sessions[0].blocks[0]?.segments[0]?.originalText === '止められている間の発言です。' && sessions[1].sessionId === OLD.sessionId, JSON.stringify(sessions.map((s) => [s.sessionId, s.blocks.length])));
  check('W-1: 保存の失敗の帯は出ていない', (await bannerByTitle('ブラウザ内の保存に失敗しました')) === null);

  // ================================================================ W-A（再監査）
  console.log('\n--- W-A: 止められているあいだに記録の開始が失敗する');
  // DB を消して、古いタブに版 1 の接続を開いたままにし直す（アプリのページは離れて接続を閉じておく）
  await navigate(new URL('/api/health', APP).toString());
  check('準備: DB を消す', await oldTab.ev(`new Promise((res) => { const r = indexedDB.deleteDatabase('meeting-translator'); r.onsuccess = () => res(true); r.onerror = () => res(false); r.onblocked = () => res(false); })`));
  check('準備: 古いタブが版 1 の接続を開いたまま', (await oldTab.ev(HOLD_V1)) === 1);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');

  // 文字起こしの開始を失敗させる（トークン発行がキーを拒否する）
  await ev(`window.__fake.tokenFail = true; true`);
  const t1 = Date.now();
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`[...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '記録を始められませんでした')`, 15_000, '開始の失敗');
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 5_000, 'ボタンが戻る');
  check('W-A: 止められていても、開始の失敗のあとボタンはすぐ押せる', true, `${Date.now() - t1}ms`);
  check('W-A: 止められた帯は出たまま（古いタブはまだ開いている）', (await bannerByTitle('記録を保存できません')) !== null);
  check('W-A: 記録の前の画面に戻る（発言のない会議を表示しない）', await ev(`document.getElementById('session-bar').hidden && document.getElementById('timeline-wrap').hidden`));
  // 古いタブの接続を閉じる → 版 2 に上がり、作られた会議を消す
  await oldTab.ev(`window.__v1.close(); true`);
  await waitFor(`![...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '記録を保存できません')`, 10_000, '帯が消える');
  let afterA = [];
  for (let i = 0; i < 20; i++) {
    await sleep(250);
    afterA = await ev(READ_SESSIONS);
  }
  check('W-A: 古いタブを閉じたあと、発言のない会議は履歴に残らない', afterA.length === 1 && afterA[0].sessionId === OLD.sessionId, JSON.stringify(afterA.map((s) => [s.sessionId, s.title])));
  check('W-A: 記録をやり直せる（ボタンが押せる）', await ev(`!document.getElementById('btn-record').disabled`));
  await ev(`window.__fake.tokenFail = false; true`);

  // ================================================================ N-α（再監査）
  console.log('\n--- N-α: 閲覧専用のタブの、止められた帯の本文');
  // W-A と分けて、もう一度 DB を消して版 1 の接続を開いたままにする（2 つ目のタブの開く要求が W-A の場面に残らないように）
  await navigate(new URL('/api/health', APP).toString());
  check('準備: DB を消す', await oldTab.ev(`new Promise((res) => { const r = indexedDB.deleteDatabase('meeting-translator'); r.onsuccess = () => res(true); r.onerror = () => res(false); r.onblocked = () => res(false); })`));
  check('準備: 古いタブが版 1 の接続を開いたまま', (await oldTab.ev(HOLD_V1)) === 1);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');

  // N-α（再監査）: 閲覧専用のタブでは、止められた帯の本文が記録・発言に触れない。主タブに変わったら本文を入れ替える
  {
    const tab2 = await openPage(APP);
    const waitTab2 = async (expr, label) => {
      for (let i = 0; i < 80; i++) {
        if (await tab2.ev(expr).catch(() => false)) return true;
        await sleep(150);
      }
      throw new Error(`2 つ目のタブ: ${label} を待ちきれませんでした`);
    };
    const blockedBanner2 = `(() => { const t = [...document.querySelectorAll('#banners .banner')].find((x) => x.dataset.key === 'storage-blocked');
      return t ? [t.className.match(/banner-(error|warn|info)/)?.[1] ?? '', t.querySelector('.banner-title')?.textContent ?? '', t.querySelector('.banner-text')?.textContent ?? ''] : null; })()`;
    await waitTab2(`document.getElementById('btn-settings').disabled && [...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '閲覧専用のタブです')`, '閲覧専用');
    await tab2.ev(`document.getElementById('btn-history').click(); true`);
    await waitTab2(`${blockedBanner2} !== null`, '止められた帯');
    const ro = await tab2.ev(blockedBanner2);
    check('N-α: 閲覧専用のタブでも赤い帯で知らせる', ro?.[0] === 'error', JSON.stringify(ro));
    check('N-α: 閲覧専用のタブの本文は、記録・発言に触れない', ro?.[1] === '履歴を読み込めません' && !/発言|記録を保存/.test(ro?.[1] + ro?.[2]) && (ro?.[2] ?? '').includes('そのタブを閉じると、履歴を読み込めます'), JSON.stringify(ro));
    await tab2.ev(`document.getElementById('history-dialog').close(); true`);
    // 主タブを読み込み直す → ロックが手放され、待っていた 2 つ目のタブが主タブになる → 記録の本文に入れ替わる
    await navigate();
    await waitTab2(`!document.getElementById('btn-settings').disabled`, '主タブへの切り替え');
    const primary2 = await tab2.ev(blockedBanner2);
    check('N-α: 主タブに変わったら、記録の本文に入れ替わる', primary2?.[0] === 'error' && primary2?.[1] === '記録を保存できません' && primary2[2].includes('そのタブを閉じると、保存を続けます'), JSON.stringify(primary2));
    // 2 つ目のタブを閉じる → 読み込み直したこのタブが主タブに戻る
    await tab2.close();
    await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（戻す）');
  }
  await oldTab.ev(`window.__v1.close(); true`);

  /** DB を消して、古いタブに版 1 の接続を開いたままにし、このページを主タブとして開き直す（まだ DB を開かない） */
  const resetBlockedV1 = async () => {
    await navigate(new URL('/api/health', APP).toString());
    check('準備: DB を消す', await oldTab.ev(`new Promise((res) => { const r = indexedDB.deleteDatabase('meeting-translator'); r.onsuccess = () => res(true); r.onerror = () => res(false); r.onblocked = () => res(false); })`));
    check('準備: 古いタブが版 1 の接続を開いたまま', (await oldTab.ev(HOLD_V1)) === 1);
    await navigate();
    await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  };
  const BLOCKED_BANNER = `(() => { const t = [...document.querySelectorAll('#banners .banner')].filter((x) => x.dataset.key === 'storage-blocked');
    return t.length ? [t.length, t[0].className.match(/banner-(error|warn|info)/)?.[1] ?? '', t[0].querySelector('.banner-title')?.textContent ?? '', t[0].querySelector('.banner-text')?.textContent ?? ''] : null; })()`;
  const waitIn = async (tab, expr, label) => {
    for (let i = 0; i < 80; i++) {
      if (await tab.ev(expr).catch(() => false)) return true;
      await sleep(150);
    }
    throw new Error(`${label} を待ちきれませんでした`);
  };

  // ================================================================ 再々監査 Nit-1
  console.log('\n--- 再々監査 Nit-1: 閲覧専用のタブで帯を閉じてから主タブに変わる');
  await resetBlockedV1();
  {
    const tab3 = await openPage(APP);
    await waitIn(tab3, `document.getElementById('btn-settings').disabled && [...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '閲覧専用のタブです')`, '3 つ目のタブ: 閲覧専用');
    await tab3.ev(`document.getElementById('btn-history').click(); true`);
    await waitIn(tab3, `${BLOCKED_BANNER} !== null`, '3 つ目のタブ: 止められた帯');
    check('Nit-1: 準備: 閲覧専用のタブの帯は「履歴を読み込めません」', (await tab3.ev(BLOCKED_BANNER))?.[2] === '履歴を読み込めません');
    await tab3.ev(`document.getElementById('history-dialog').close(); document.querySelector('#banners .banner[data-key="storage-blocked"] .banner-close').click(); true`);
    check('Nit-1: 準備: 帯を閉じた', (await tab3.ev(BLOCKED_BANNER)) === null);
    // 主タブを読み込み直す → 3 つ目のタブが主タブになる
    await navigate();
    await waitIn(tab3, `!document.getElementById('btn-settings').disabled`, '3 つ目のタブ: 主タブへの切り替え');
    const p3 = await tab3.ev(BLOCKED_BANNER);
    check('Nit-1: 閉じていても、主タブに変わったら記録の帯が出る', p3?.[0] === 1 && p3[1] === 'error' && p3[2] === '記録を保存できません' && p3[3].includes('そのタブを閉じると、保存を続けます'), JSON.stringify(p3));
    await tab3.close();
    await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（戻す）');
  }
  await oldTab.ev(`window.__v1.close(); true`);

  // ================================================================ 再々監査: 主タブに onblocked が届かない順番
  console.log('\n--- 再々監査: 閲覧専用のタブが先に止められ、閉じたあとで主タブが記録を始める');
  await resetBlockedV1();
  let stalledReproduced = false;
  {
    // 1. 古いタブが版 1 の接続を開いている  2. 閲覧専用のタブが先に DB を開こうとして止められる
    const tab4 = await openPage(APP);
    await waitIn(tab4, `document.getElementById('btn-settings').disabled && [...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '閲覧専用のタブです')`, '4 つ目のタブ: 閲覧専用');
    await tab4.ev(`document.getElementById('btn-history').click(); true`);
    await waitIn(tab4, `${BLOCKED_BANNER} !== null`, '4 つ目のタブ: 止められた帯');
    // 3. そのタブを閉じる
    await tab4.close();
    await sleep(500);
    check('順番: 準備: 主タブにはまだ帯がない', (await ev(BLOCKED_BANNER)) === null);
    // 4. 主タブが記録を始める
    await startRecording();
    await waitFor(`${BLOCKED_BANNER} !== null`, 10_000, '主タブの帯');
    const m = await ev(BLOCKED_BANNER);
    stalledReproduced = m?.[2] === '記録をまだ保存できていません';
    console.log(`  （主タブの帯: ${m?.[2]}。${stalledReproduced ? 'onblocked は届かず、作成を待ちきれない知らせで出た' : 'onblocked が届いた（Chrome の挙動は再現しなかった）'}）`);
    check('順番: 主タブに赤い帯が 1 つ出る', m?.[0] === 1 && m[1] === 'error', JSON.stringify(m));
    // 再々監査の監査 Nit-3: 待ちきれない知らせの経路を通ったことまで確かめる（落ちたら、Chrome がこの順番でも onblocked を
    // 届けるように変わった可能性がある。そのときはアプリは正しく動いているので、この確認を見直す）
    check('順番: onblocked は届かず、待ちきれない知らせで帯が出る', stalledReproduced, JSON.stringify(m));
    check('順番: 記録は続く（発言が画面に出る）', await ev(`window.__fake.say('帯が出ている間の発言です。', 'jpn', 'speaker_0')`));
    await waitFor(`document.getElementById('timeline-list').textContent.includes('帯が出ている間の発言です。')`, 10_000, '発言の表示');
    // 古いタブの接続を閉じる → 帯が消え、保存を続ける
    await oldTab.ev(`window.__v1.close(); true`);
    await waitFor(`${BLOCKED_BANNER} === null`, 10_000, '帯が消える');
    check('順番: 古いタブを閉じたら帯が消える', true);
    await stopRecording();
    let saved = [];
    for (let i = 0; i < 40; i++) {
      saved = await ev(READ_SESSIONS);
      if (saved.length === 2 && saved[0].blocks.length === 1) break;
      await sleep(250);
    }
    check('順番: 帯が出ている間の発言が保存される', saved[0]?.blocks[0]?.segments[0]?.originalText === '帯が出ている間の発言です。', JSON.stringify(saved.map((s) => [s.sessionId, s.blocks.length])));
    check('順番: 保存の失敗の帯は出ていない', (await bannerByTitle('ブラウザ内の保存に失敗しました')) === null);
  }

  // ================================================================ 再々監査: 作成が単に遅いとき（onblocked はない）
  console.log('\n--- 再々監査: 作成が 2 秒を超えて遅い（DB を開くのが遅い。onblocked はない）');
  {
    // このページを開き直して（まだ DB を開いていない）、DB を開く成功を 6 秒遅らせる
    await navigate();
    await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
    await ev(`window.__slowOpenMs = 6000; true`);
    // 記録の開始（文字起こし中になる）を待たずに、押した直後から帯を待つ
    const ts = Date.now();
    await ev(`document.getElementById('btn-record').click(); true`);
    const bannerMs = await waitFor(`${BLOCKED_BANNER} !== null`, 10_000, '待ちきれない帯').catch(() => -1);
    const s = await ev(BLOCKED_BANNER);
    console.log(`  （帯が出るまで ${bannerMs}ms）`);
    await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 30_000, '文字起こしの開始');
    console.log(`  （記録の開始まで ${Date.now() - ts}ms）`);
    check('遅い: 作成を待ちきれなかったら、赤い帯が 1 つ出る', s?.[0] === 1 && s[1] === 'error' && s[2] === '記録をまだ保存できていません', JSON.stringify(s));
    check('遅い: 理由をほかのタブのせいと言い切らない', !(s?.[3] ?? '').includes('開いているため') && (s?.[3] ?? '').includes('文字起こしは止まらず'), s?.[3]);
    check('遅い: 記録は続く（発言が画面に出る）', await ev(`window.__fake.say('遅い間の発言です。', 'jpn', 'speaker_0')`));
    await waitFor(`document.getElementById('timeline-list').textContent.includes('遅い間の発言です。')`, 10_000, '発言の表示');
    await waitFor(`${BLOCKED_BANNER} === null`, 15_000, '作成が終わって帯が消える');
    check('遅い: 作成が終わったら帯が消える', true);
    await ev(`window.__slowOpenMs = 0; true`);
    await stopRecording();
    let saved = [];
    for (let i = 0; i < 40; i++) {
      saved = await ev(READ_SESSIONS);
      if (saved.length === 3 && saved[0].blocks.length === 1) break;
      await sleep(250);
    }
    check('遅い: 遅い間の発言が保存される', saved[0]?.blocks[0]?.segments[0]?.originalText === '遅い間の発言です。', JSON.stringify(saved.map((s) => [s.sessionId, s.blocks.length])));
  }

  await oldTab.close();
  oldTab = null;

  // ================================================================ W-3
  console.log('\n--- W-3: 保存先が消えていて発言を捨てたときの帯は赤');
  await startRecording();
  await ev(`window.__failRW = true; true`);
  check('W-3: 準備: 保存できない状態で発言を送る', await ev(`window.__fake.say('保存できない発言です。', 'jpn', 'speaker_0')`));
  await waitFor(`document.getElementById('timeline-list').textContent.includes('保存できない発言です。')`, 10_000, '発言の表示');
  await stopRecording();
  const target = (await ev(READ_SESSIONS))[0];
  check('W-3: 準備: 記録した会議は発言なしで保存されている', target && target.blocks.length === 0 && target.sessionId !== OLD.sessionId);
  // サイトデータの消去などで、終了済みの会議が消えた場面を作る
  await ev(`new Promise((res, rej) => { const r = indexedDB.open('meeting-translator'); r.onsuccess = () => { const db = r.result; const tx = window.__origTx.call(db, ['sessions', 'summaries'], 'readwrite');
    tx.objectStore('sessions').delete(${JSON.stringify(target.sessionId)}); tx.objectStore('summaries').delete(${JSON.stringify(target.sessionId)});
    tx.oncomplete = () => { db.close(); res(true); }; tx.onerror = () => rej(tx.error); }; r.onerror = () => rej(r.error); })`);
  await ev(`window.__failRW = false; true`);
  // 再試行（5 秒から倍に延びる）を待つ
  await waitFor(`[...document.querySelectorAll('#banners .banner-title')].some((x) => x.textContent === '保存できなかった発言があります')`, 60_000, '発言を捨てた帯');
  const discarded = await bannerByTitle('保存できなかった発言があります');
  check('W-3: 発言を捨てた帯は赤', discarded?.[0] === 'error', JSON.stringify(discarded));
  check('W-3: 本文に件数と取り出し方', (discarded?.[1] ?? '').includes('未保存の発言 1 件') && discarded[1].includes('「書き出し」から取り出せます'), discarded?.[1]);
  check('W-3: 消えた会議を作り直さない', (await ev(READ_SESSIONS)).every((s) => s.sessionId !== target.sessionId));

  // ---- 全体
  check('外部へ通信しない（自分のオリジンだけ）', requests.filter((u) => !u.startsWith(APP) && !u.startsWith('data:') && !u.startsWith('blob:')).length === 0, requests.filter((u) => !u.startsWith(APP)).join(' '));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  if (oldTab) await oldTab.close();
  await b.close();
  finish();
}
