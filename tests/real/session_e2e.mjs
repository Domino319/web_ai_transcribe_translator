// 本物の ElevenLabs（文字起こし）＋ Anthropic（Haiku → Opus）で、記録 → 翻訳 → 保存を通しで確かめる。**課金あり（1 回 約 $0.01）**。
// 会議の音声だけを音声ファイル（tests/real/audio。テスト用に合成した日本語の文）の再生に差し替える。トークン発行・接続は本物。
// キー: tests/real/keys/el_key.txt（必須）・an_key.txt（なければ翻訳 OFF で文字起こしだけ確かめる）。Git には入らない。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/real/session_e2e.mjs
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const readKey = (name) => {
  const p = join(HERE, 'keys', name);
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : '';
};
const EL_KEY = readKey('el_key.txt');
const AN_KEY = readKey('an_key.txt');
if (!EL_KEY) {
  console.log('tests/real/keys/el_key.txt がありません（ElevenLabs のキーを 1 行で置く）');
  process.exit(1);
}
const translate = AN_KEY !== '';
const CLIPS = ['s00', 's01', 's02', 's03'];
/** 文ごとの目印（表記ゆれを許す） */
const MARK = [/企画/, /りんご|リンゴ|林檎/, /東京タワー/, /月曜/];

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate } = b;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'inject.js'), 'utf8') });
  await navigate();
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: AN_KEY },
    translationMode: translate ? 'haiku_opus' : 'off',
    targetLanguage: 'en',
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v1', '1'); true`);
  await navigate(new URL('?diag=1', APP).href);
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  for (const c of CLIPS) {
    const b64 = readFileSync(join(HERE, 'audio', `${c}.wav`)).toString('base64');
    await ev(`__rt.load(${JSON.stringify(c)}, ${JSON.stringify(b64)})`);
  }
  check(`翻訳 ${translate ? 'ON' : 'OFF'} で起動`, await ev(`document.getElementById('btn-translation').textContent === '翻訳: ${translate ? 'ON' : 'OFF'}'`));

  // 記録 → 4 文を流す → 停止
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '● 文字起こし中'`, 15_000, '文字起こしの開始');
  await sleep(500);
  await ev(`__rt.play(${JSON.stringify(CLIPS)}, 1200)`);
  await sleep(3000);
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');

  // 停止後に届く翻訳を待ち、使用量の保存（2 秒ごと）も待つ
  let segs = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 60_000) {
    await sleep(1000);
    const [s] = await ev(READ_SESSIONS);
    segs = s ? s.blocks.flatMap((x) => x.segments ?? []) : [];
    if (segs.length && segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus))) break;
  }
  await sleep(4000);
  const [session] = await ev(READ_SESSIONS);
  for (const g of segs) console.log(`    [${g.speakerId} ${g.detectedLanguage}] ${g.translationStatus} ${g.originalText}\n        → ${g.refinedTranslation ?? g.draftTranslation ?? '(訳なし)'}`);
  const text = segs.map((g) => g.originalText).join(' ');
  const missing = MARK.map((m, i) => (m.test(text) ? null : i)).filter((x) => x !== null);
  check('文字起こし: 4 文がすべて保存される', missing.length === 0, missing.length ? `欠け: ${missing.join(',')}` : `${segs.length} 件`);
  check('使用量: 文字起こしの秒数が保存される', session.usage.sttAudioSeconds > 0);

  if (translate) {
    check('翻訳: 翻訳中のまま残った発言がない', segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus)));
    check('翻訳: すべての発言に訳文がある', segs.every((g) => (g.refinedTranslation ?? g.draftTranslation ?? '').length > 0));
    check('翻訳: Opus で精製された発言がある', segs.some((g) => g.translationStatus === 'refined' && /opus/.test(g.modelsUsed?.refine ?? '')));
    // 保存された使用量を、API の応答の usage の合計と突き合わせる（inject.js が応答ごとの usage だけを記録する）
    const calls = await ev('window.__anth');
    const sum = (m, k) => calls.filter((c) => (c.model ?? '').includes(m)).reduce((t, c) => t + (c.usage?.[k] ?? 0), 0);
    console.log(`    Anthropic の呼び出し ${calls.length} 回 / 使用量 ${JSON.stringify(session.usage)}`);
    check(
      '使用量: 保存値が API の応答の合計と一致する（Haiku・Opus の出力）',
      session.usage.haikuOutputTokens === sum('haiku', 'output_tokens') && session.usage.opusOutputTokens === sum('opus', 'output_tokens') && session.usage.estimatedCostUsd > 0
    );
  }

  const banners = await ev(`[...document.querySelectorAll('#banners .banner-text')].map((x) => x.textContent).join(' | ')`);
  check('エラーのバナーなし', banners === '', banners);
  const csp = await ev('JSON.stringify(window.__csp)');
  check('CSP の違反なし（トークン発行・Scribe・Anthropic・AudioWorklet）', csp === '[]', csp);
  const consoleLines = await ev('__rt.console.join("\\n")');
  check('API キーがコンソールに出ていない', !consoleLines.includes(EL_KEY) && !(AN_KEY && consoleLines.includes(AN_KEY)));
  const shown = await ev('document.body.innerText');
  check('API キーが画面に出ていない', !shown.includes(EL_KEY) && !(AN_KEY && shown.includes(AN_KEY)));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
