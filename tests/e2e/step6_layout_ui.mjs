// Phase 2 / Step 6-A: 英語と日本語の画面で、文が長くなっても見た目が崩れないことを機械的に確かめる。費用なし。
// 画面（ようこそ・キーの設定パネル・記録の前・デモ・表示の調整・設定・履歴・音声の選び方・帯）ごとに、
// 画面幅 1400・1024・768・390 で次を見る:
// - ページが横にはみ出していない（横スクロールが出ない）
// - 見えているボタン・リンク・見出し・ラベルが、画面の外や、開いているパネルの外にはみ出していない
// - ボタンの文が 1 行に収まらずにボタンからあふれていない（scrollWidth > clientWidth）
// - ヘッダーのボタン同士が重なっていない
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step6_layout_ui.mjs
import { SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const { check, fail, finish } = createChecker();
const WIDTHS = [1400, 1024, 768, 390];

/** 見えている要素の崩れを調べて、問題のある要素の説明を返す */
const PROBLEMS = `(() => {
  const vw = document.documentElement.clientWidth;
  const out = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push('page scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
  const openDialog = [...document.querySelectorAll('dialog')].find((d) => d.open);
  const root = openDialog ?? document.body;
  const box = openDialog ? openDialog.getBoundingClientRect() : { left: 0, right: vw };
  const visible = (el) => {
    if (el.closest('[hidden]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  };
  const name = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + ' "' + (el.textContent || '').trim().slice(0, 30) + '"';
  for (const el of root.querySelectorAll('button, a, h1, h2, h3, label, select, .pr-note, .field-label, summary, .menu-item')) {
    if (!visible(el)) continue;
    // スクロールする入れ物の中は、入れ物の幅で見る
    const r = el.getBoundingClientRect();
    if (r.left < box.left - 1 || r.right > box.right + 1) out.push('outside: ' + name(el) + ' [' + Math.round(r.left) + ',' + Math.round(r.right) + '] box [' + Math.round(box.left) + ',' + Math.round(box.right) + ']');
    if ((el.tagName === 'BUTTON' || el.tagName === 'SELECT') && el.scrollWidth > el.clientWidth + 2) out.push('text overflows: ' + name(el) + ' ' + el.scrollWidth + '>' + el.clientWidth);
  }
  if (!openDialog) {
    const btns = [...document.querySelectorAll('.app-header button, .app-header .conn-status')].filter(visible).map((el) => [el, el.getBoundingClientRect()]);
    for (let i = 0; i < btns.length; i++)
      for (let j = i + 1; j < btns.length; j++) {
        const [a, ra] = btns[i];
        const [b, rb] = btns[j];
        const overlap = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left) > 2 && Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top) > 2;
        if (overlap && !a.contains(b) && !b.contains(a)) out.push('overlap: ' + name(a) + ' / ' + name(b));
      }
  }
  return out;
})()`;

async function runFor(lang) {
  const b = await openBrowser({ extraArgs: [`--lang=${lang}`] });
  const { cdp, ev, waitFor, navigate, exceptions } = b;
  const label = lang === 'en-US' ? '英語' : '日本語';
  const setWidth = async (w) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 768 });
    await sleep(250);
  };
  const inspect = async (screen) => {
    for (const w of WIDTHS) {
      await setWidth(w);
      const problems = await ev(PROBLEMS);
      check(`${label}・${screen}・幅 ${w}: はみ出し・あふれ・重なりなし`, problems.length === 0, JSON.stringify(problems.slice(0, 4)));
    }
    await setWidth(1400);
  };
  try {
    console.log(`\n=== ${label}`);
    await navigate();
    await ev(`localStorage.clear(); true`);
    await navigate();
    await waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('welcome-set-key').disabled`, 15_000, 'ようこそ画面');
    await inspect('ようこそ画面');
    await ev(`document.getElementById('welcome-set-key').click(); true`);
    await waitFor(`document.getElementById('key-dialog').open`, 5_000, 'キーの設定パネル');
    await inspect('キーの設定パネル');
    await ev(`document.getElementById('key-later').click(); true`);

    const target = lang === 'en-US' ? 'en' : 'ja';
    await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_layout', anthropicApiKey: 'sk-ant-layout' }, translationMode: 'haiku_opus', targetLanguage: target, ui: { displayMode: 'dual', fontSize: 'md', language: 'auto' } })))}); true`);
    await navigate();
    await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
    await inspect('記録の前の画面');
    await ev(`document.getElementById('dummy-speed').value = '4'; document.getElementById('dummy-speed').dispatchEvent(new Event('change')); document.getElementById('ready-demo').click(); true`);
    await sleep(7000);
    await inspect('デモ');
    await ev(`document.getElementById('demo-stop').click(); true`);
    await sleep(300);
    await ev(`document.getElementById('btn-view-menu').click(); true`);
    await sleep(200);
    await inspect('表示の調整のメニュー');
    await ev(`document.body.click(); document.getElementById('btn-export-menu').disabled || document.getElementById('btn-export-menu').click(); true`);
    await ev(`document.body.click(); document.getElementById('btn-close-view').click(); true`);
    await ev(`document.getElementById('btn-settings').click(); true`);
    await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定');
    await inspect('設定画面（上）');
    await ev(`document.getElementById('set-sec-display').scrollIntoView(); document.querySelector('#set-sec-audio details').open = true; true`);
    await inspect('設定画面（音声・表示・データ）');
    await ev(`document.getElementById('settings-cancel').click(); document.getElementById('btn-history').click(); true`);
    await sleep(600);
    await inspect('履歴');
    await ev(`document.getElementById('history-close').click(); document.getElementById('ready-capture-help').click(); true`);
    await sleep(400);
    await inspect('音声の選び方');
    await ev(`document.getElementById('capture-cancel').click(); Promise.reject(new Error('layout')); true`);
    await sleep(300);
    await inspect('困ったときの帯');
    check(`${label}: ページの例外なし（意図して起こした 1 件を除く）`, exceptions.filter((e) => !/layout/.test(e)).length === 0, JSON.stringify(exceptions));
  } finally {
    await b.close();
  }
}

try {
  await runFor('en-US');
  await runFor('ja-JP');
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  finish();
}
