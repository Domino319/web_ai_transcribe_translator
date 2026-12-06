// 想定外の失敗の扱いを確かめる（Step 4 エラーハンドリング点検）。費用なし。
// - デモの開始に失敗したら、バナーで知らせてボタンを元に戻す
// - 処理が取りこぼした失敗（unhandledrejection）もバナーで知らせる
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/error_ui.mjs
import { createChecker, openBrowser, sleep } from './browser.mjs';

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { ev, waitFor, navigate } = b;
const bannerTexts = `[...document.querySelectorAll('#banners .banner-text')].map((x) => x.textContent).join(' | ')`;
try {
  await navigate();
  await waitFor(`!document.getElementById('btn-dummy').disabled`, 15_000, '主タブ');

  // デモの会議の作成でわざと例外を起こす（会議の ID を作る crypto.randomUUID を壊す）
  await ev(`crypto.randomUUID = () => { throw new Error('模擬: 会議の作成に失敗'); }; true`);
  await ev(`document.getElementById('btn-dummy').click(); true`);
  await sleep(1500);
  const banners = await ev(bannerTexts);
  check('デモの開始の失敗はバナーで知らせる', banners.includes('デモを開始できませんでした: 模擬: 会議の作成に失敗'), banners);
  check('ボタンが元に戻る（再生中のままにならない）', await ev(`document.getElementById('btn-dummy').textContent.includes('デモを再生') && !document.getElementById('btn-dummy').disabled`));

  await ev(`Promise.reject(new Error('模擬の取りこぼし')); true`);
  await sleep(300);
  check('取りこぼした失敗もバナーで知らせる', (await ev(bannerTexts)).includes('予期しないエラーが発生しました: 模擬の取りこぼし'));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
