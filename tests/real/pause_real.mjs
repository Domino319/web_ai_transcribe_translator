// 文字起こしの一時停止（Phase 2 / Step 6.5）を、本物の ElevenLabs で確かめる。**課金あり（1 回 約 $0.01 未満）**。翻訳は使わない。
// 2 文を流す → 一時停止 → 一時停止中に 1 文を流す（記録されないこと）→ 再開（新しいトークンで接続し直す）→ 1 文を流す → 停止。
// キー: tests/real/keys/el_key.txt（必須）。Git には入らない。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/real/pause_real.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const keyPath = join(HERE, 'keys', 'el_key.txt');
const EL_KEY = existsSync(keyPath) ? readFileSync(keyPath, 'utf8').trim() : '';
if (!EL_KEY) {
  console.log('tests/real/keys/el_key.txt がありません（ElevenLabs のキーを 1 行で置く）');
  process.exit(1);
}
const CLIPS = ['s00', 's01', 's02', 's03'];
/** 文ごとの目印（表記ゆれを許す）。s02（東京タワー）は一時停止中に流すので、記録されないこと */
const MARK = { s00: /企画/, s01: /りんご|リンゴ|林檎/, s02: /東京タワー/, s03: /月曜/ };
const TRANSCRIBING = '● 文字起こし中';

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate } = b;
const text = (id) => ev(`document.getElementById('${id}').textContent`);
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'inject.js'), 'utf8') });
  await navigate();
  const settings = baseSettings({ apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '' }, translationMode: 'off', targetLanguage: 'en' });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate(new URL('?diag=1', APP).href);
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  for (const c of CLIPS) {
    const b64 = readFileSync(join(HERE, 'audio', `${c}.wav`)).toString('base64');
    await ev(`__rt.load(${JSON.stringify(c)}, ${JSON.stringify(b64)})`);
  }

  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
  await sleep(500);
  await ev(`__rt.play(['s00', 's01'], 1200)`);
  await sleep(1500);

  // 一時停止（話している途中の確定を待ってから接続を閉じる）
  await ev(`document.getElementById('btn-pause').click(); true`);
  await waitFor(`document.getElementById('btn-pause').textContent === '▶ 再開' && !document.getElementById('btn-pause').disabled`, 30_000, '一時停止');
  check('一時停止: 状態の表示', (await text('conn-status')).startsWith('⏸ 一時停止中'), await text('conn-status'));
  const before = await ev(READ_SESSIONS);
  const segsBefore = before[0]?.blocks.flatMap((x) => x.segments) ?? [];
  check('一時停止: それまでの 2 文が確定している', MARK.s00.test(segsBefore.map((g) => g.originalText).join(' ')) && MARK.s01.test(segsBefore.map((g) => g.originalText).join(' ')), segsBefore.map((g) => g.originalText).join(' / '));

  // 一時停止中に流す文は記録されない
  await ev(`__rt.play(['s02'], 300)`);
  await sleep(1500);

  await ev(`document.getElementById('btn-pause').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}' && document.getElementById('btn-pause').textContent === '⏸ 一時停止'`, 20_000, '再開');
  await sleep(500);
  await ev(`__rt.play(['s03'], 1200)`);
  await sleep(3000);
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
  await sleep(3000);

  const [session] = await ev(READ_SESSIONS);
  const segs = session.blocks.flatMap((x) => x.segments ?? []);
  for (const g of segs) console.log(`    [${g.speakerId} ${g.detectedLanguage}] ${g.originalText}`);
  const all = segs.map((g) => g.originalText).join(' ');
  check('文字起こし: 一時停止の前の 2 文と再開のあとの 1 文が 1 つの会議に保存される', MARK.s00.test(all) && MARK.s01.test(all) && MARK.s03.test(all), all);
  check('文字起こし: 一時停止中に流した文は記録されない', !MARK.s02.test(all), all);
  const pauses = session.pauses ?? [];
  check('保存: 区間が 1 つ', pauses.length === 1, JSON.stringify(pauses));
  const after = segs.filter((g) => MARK.s03.test(g.originalText));
  check('保存: 再開のあとの文は区間のあと', pauses[0] !== undefined && after.length > 0 && after.every((g) => g.timestampMs >= pauses[0].endedAtMs));
  check('画面: 区切りの行が 1 つ', (await ev(`document.querySelectorAll('#timeline .pause-mark').length`)) === 1);
  const sockets = await ev(`__rt.ws.length`);
  check('接続: 一時停止で閉じ、再開で接続し直した（WebSocket が 2 本以上）', sockets >= 2, String(sockets));
  const banners = await ev(`[...document.querySelectorAll('#banners .banner-text')].map((x) => x.textContent).join(' | ')`);
  check('エラーのバナーなし', banners === '', banners);
  const csp = await ev('JSON.stringify(window.__csp)');
  check('CSP の違反なし', csp === '[]', csp);
  const consoleLines = await ev('__rt.console.join("\\n")');
  check('API キーがコンソールに出ていない', !consoleLines.includes(EL_KEY));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
