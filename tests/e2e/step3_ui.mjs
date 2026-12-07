// Phase 2 / Step 3: 公開の準備を確かめる。費用なし（外部の API を呼ばない）。
// - 利用規約・プライバシーポリシーのページ（/terms・/privacy）が CSP のもとで表示される（違反なし・スタイルが効く）
// - ようこそ画面と設定画面に、法務ページへのリンク（新しいタブ）がある
// - キーの確認が連打対策（RATE_LIMITED）で止められたら、キーのせいと言わない
// Worker の実際の回数の制限は、窓（1 分）を使い切ってほかのテストを止めるため、ここでは呼ばない（模擬テストと手元の確認で行う）。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step3_ui.mjs
import { APP, CSP_COLLECTOR, SETTINGS_KEY, baseSettings, createChecker, openBrowser } from './browser.mjs';

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, exceptions } = b;
const LINKS = (scope) =>
  `[...document.querySelectorAll('${scope} .legal-links a')].map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel].join('|'))`;
const EXPECTED = ['利用規約|/terms|_blank|noopener noreferrer', 'プライバシーポリシー|/privacy|_blank|noopener noreferrer'];

// トークン発行を、連打対策で止められた応答（429・RATE_LIMITED）に差し替える
const RATE_LIMITED_HOOK = `window.__rateLimited = false;
const __fetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.url;
  if (window.__rateLimited && url.endsWith('/api/elevenlabs/token')) {
    return new Response(JSON.stringify({ error: '接続の要求が短い時間に多すぎます。少し待ってから、もう一度試してください。', code: 'RATE_LIMITED' }), { status: 429, headers: { 'content-type': 'application/json' } });
  }
  return __fetch(input, init);
};`;

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: RATE_LIMITED_HOOK });

  // ================================================================ 法務ページ
  for (const [path, title, other] of [
    ['/terms', '利用規約', '/privacy'],
    ['/privacy', 'プライバシーポリシー', '/terms'],
  ]) {
    console.log(`\n--- ${path}`);
    await navigate(new URL(path, APP).href);
    await waitFor(`document.readyState === 'complete'`, 10_000, path);
    check(`${path}: タイトル`, (await ev(`document.title`)) === `${title} | Vertalingo`, await ev(`document.title`));
    check(`${path}: 見出し`, (await ev(`document.querySelector('h1')?.textContent`)) === title);
    check(`${path}: スタイルが効いている（CSP で止められていない）`, (await ev(`getComputedStyle(document.body).backgroundColor`)) === 'rgb(17, 19, 24)', await ev(`getComputedStyle(document.body).backgroundColor`));
    check(`${path}: CSP の違反なし`, (await ev(`window.__csp.length`)) === 0, JSON.stringify(await ev(`window.__csp`)));
    check(`${path}: アプリへ戻るリンクと、もう一方のページへのリンク`, await ev(`!!document.querySelector('.legal-foot a[href="/"]') && !!document.querySelector('.legal-foot a[href="${other}"]')`));
    check(`${path}: 商標の帰属表示`, await ev(`document.querySelector('.legal-foot').textContent.includes('ElevenLabs Creator Affiliate Program')`));
  }

  // ================================================================ ようこそ画面（キー未設定）
  console.log('\n--- ようこそ画面');
  await navigate();
  await ev(`localStorage.clear(); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome').hidden`, 15_000, 'ようこそ画面');
  check('ようこそ画面: 法務ページへのリンク（新しいタブ）', JSON.stringify(await ev(LINKS('#welcome'))) === JSON.stringify(EXPECTED), JSON.stringify(await ev(LINKS('#welcome'))));

  // ================================================================ 設定画面
  console.log('\n--- 設定画面');
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: 'sk_e2e_step3_key', anthropicApiKey: '' } })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  await ev(`document.getElementById('btn-settings').click(); true`);
  await waitFor(`document.getElementById('settings-dialog').open`, 5_000, '設定を開く');
  check('設定画面: 法務ページへのリンク（新しいタブ）', JSON.stringify(await ev(LINKS('#settings-dialog'))) === JSON.stringify(EXPECTED), JSON.stringify(await ev(LINKS('#settings-dialog'))));

  // ================================================================ 連打対策で止められたキーの確認
  console.log('\n--- キーの確認が連打対策で止められる');
  await ev(`window.__rateLimited = true; true`);
  await ev(`document.getElementById('set-el-check').click(); true`);
  await waitFor(`document.getElementById('set-el-status').textContent.includes('確かめられませんでした')`, 10_000, '確認の結果');
  const status = await ev(`document.getElementById('set-el-status').textContent`);
  check('連打対策: キーのせいと言わない（「このキーでは」と書かない）', !status.includes('このキーでは') && status.includes('今はキーを確かめられませんでした'), status);
  check('連打対策: 待てば通ることを伝える', status.includes('少し待って'), status);
  check('ページの例外なし', exceptions.length === 0, JSON.stringify(exceptions));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
