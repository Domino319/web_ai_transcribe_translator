// ダミー会話再生で、画面・翻訳エンジン・IndexedDB 保存と、本番のセキュリティヘッダー（CSP など）を確かめる。
// 費用なし: 翻訳はダミーのプロバイダー。Anthropic・ElevenLabs へは、CSP の確認で無効なキー・トークンを 1 回ずつ送るだけ。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/dummy_ui.mjs
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, CSP_COLLECTOR, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const DIST_ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'assets');
const WORKLET = '/assets/' + readdirSync(DIST_ASSETS).find((f) => f.startsWith('pcmVadProcessor.worklet'));

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;
try {
  // 応答ヘッダー（public/_headers・src/worker/index.ts）
  const page = await fetch(APP);
  const csp = page.headers.get('content-security-policy') ?? '';
  check('画面の応答に CSP が付いている', csp.includes("script-src 'self'") && csp.includes("connect-src 'self' https://api.anthropic.com wss://api.elevenlabs.io"), csp);
  const api = await fetch(new URL('/api/health', APP));
  check('/api/* の応答に nosniff が付いている', api.headers.get('x-content-type-options') === 'nosniff');

  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });
  await navigate();
  const settings = baseSettings({ apiKeys: { elevenLabsApiKey: '', anthropicApiKey: 'dummy-not-used' }, translationMode: 'haiku_opus' });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-dummy').disabled`, 15_000, '主タブ');
  check('翻訳 ON 表示・翻訳ボタンが有効', await ev(`document.getElementById('btn-translation').textContent === '翻訳: ON' && !document.getElementById('btn-translation').disabled`));

  // ダミー会話を ×4 で再生
  await ev(`document.getElementById('dummy-speed').value = '4'; document.getElementById('dummy-speed').dispatchEvent(new Event('change')); true`);
  await ev(`document.getElementById('btn-dummy').click(); true`);
  await waitFor(`document.getElementById('btn-dummy').textContent.includes('停止')`, 15_000, 'ダミー再生の開始');
  await waitFor(`document.getElementById('btn-dummy').textContent.includes('ダミー会話再生')`, 180_000, 'ダミー再生の終了');
  await sleep(4000); // 停止後の精製の完了と保存を待つ

  const [s] = await ev(READ_SESSIONS);
  const segs = s.blocks.flatMap((x) => x.segments);
  const count = {};
  for (const g of segs) count[g.translationStatus] = (count[g.translationStatus] ?? 0) + 1;
  console.log('状態の内訳', JSON.stringify(count), '件数', segs.length);
  check('翻訳中のまま残った発言がない（draft_pending・refining なし）', !count.draft_pending && !count.refining);
  check('Opus 精製された発言がある', (count.refined ?? 0) > 0);
  check('短文は仮訳で確定（draft_ready）', (count.draft_ready ?? 0) > 0);
  check('同一言語はスキップ', (count.skipped ?? 0) > 0);
  check('障害シミュレーションの発言は error（原文は保存）', segs.some((g) => g.translationStatus === 'error' && g.originalText));
  check('使用量が保存されている（Haiku・Opus トークン）', s.usage.haikuInputTokens > 0 && s.usage.opusInputTokens > 0, JSON.stringify(s.usage));
  check('ダミー翻訳のコストは 0・STT 分だけ', s.usage.estimatedCostUsd > 0 && s.usage.estimatedCostUsd < 0.01, String(s.usage.estimatedCostUsd));
  check('画面に推定コスト', await ev(`document.getElementById('session-stats').textContent.includes('推定コスト')`));
  check('翻訳エラーの警告が残っている（成功で消さない）', await ev(`[...document.querySelectorAll('#banners .banner-text')].some((x) => x.textContent.includes('仮訳'))`));
  check('Anthropic への通信なし（ダミー）', !requests.some((u) => u.includes('anthropic.com')));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));

  // 2 カラム表示: 原文と訳文が同じ行・同じ高さで左右に並ぶ
  const layout = await ev(`(() => {
    const turns = [...document.querySelectorAll('#timeline-list article.turn')];
    const rows = turns.map((t) => { const o = t.querySelector('.cell-orig'), r = t.querySelector('.cell-trans'); if (!o || !r) return null;
      const a = o.getBoundingClientRect(), c = r.getBoundingClientRect(); return { sameRow: Math.abs(a.top - c.top) < 2 && Math.abs(a.height - c.height) < 2, rightOf: c.left >= a.right - 1, trLen: r.querySelector('.turn-text').textContent.trim().length }; }).filter(Boolean);
    return { n: rows.length, allRow: rows.every((x) => x.sameRow && x.rightOf), withTr: rows.filter((x) => x.trLen > 0).length };
  })()`);
  check('2 カラム: 原文と訳文が同じ行・同じ高さで左右に並ぶ', layout.n > 0 && layout.allRow, JSON.stringify(layout));
  check('2 カラム: 右カラムに訳文が描画されている', layout.withTr > 0);
  await ev(`document.querySelector('[data-display=translation_only]').click(); true`);
  await sleep(300);
  check('翻訳のみ表示に切り替えられる', await ev(`document.querySelector('[data-display=translation_only]').classList.contains('active')`));

  // CSP・Permissions-Policy（Step 4）
  check('CSP: ダミー再生中の違反なし', (await ev('JSON.stringify(window.__csp)')) === '[]', await ev('JSON.stringify(window.__csp)'));
  const addMod = await ev(`(async () => { try { const c = new AudioContext(); await c.audioWorklet.addModule('${WORKLET}'); await c.close(); return 'ok'; } catch (e) { return String(e); } })()`);
  check('CSP: AudioWorklet を読み込める', addMod === 'ok', addMod);
  const anth = await ev(`fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': 'sk-invalid', 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' }, body: '{}' }).then((r) => String(r.status)).catch((e) => 'ERR ' + e)`);
  check('CSP: Anthropic へ送れる（無効なキーで 401）', anth === '401', anth);
  const wsr = await ev(`new Promise((res) => { const w = new WebSocket('wss://api.elevenlabs.io/v1/speech-to-text/realtime?token=invalid'); w.onclose = (e) => res('closed ' + e.code); setTimeout(() => res('timeout'), 8000); })`);
  check('CSP: ElevenLabs の WebSocket が止められない', (await ev('JSON.stringify(window.__csp)')) === '[]', `${wsr} ${await ev('JSON.stringify(window.__csp)')}`);
  const bad = await ev(`fetch('https://example.com/').then(() => 'sent').catch(() => 'blocked')`);
  await sleep(300);
  const v = await ev('JSON.stringify(window.__csp)');
  check('CSP: 許可していない送信先は止まる（効いていることの確認）', bad === 'blocked' && v.includes('connect-src') && v.includes('example.com'), `${bad} ${v}`);
  const pp = await ev(`['microphone', 'display-capture', 'camera'].map((f) => f + '=' + document.featurePolicy.allowsFeature(f)).join(' ')`);
  check('Permissions-Policy: マイク・画面共有は許可、カメラは不許可', pp === 'microphone=true display-capture=true camera=false', pp);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
