// 記録の経路（main.ts の handleCommitted → IndexedDB への保存・翻訳の書き込み・使用量）を、費用なしで確かめる。
// アプリのコードはそのまま動かし、トークン発行・Scribe の WebSocket・Anthropic だけをページの中で偽物にする（record_mock.js）。
// 旧 dummy_ui.mjs がデモ（当時は保存していた）で確かめていた内容を、本物の記録の経路で確かめ直す（Phase 2 / Step 1 監査 W-3）。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/record_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EL_KEY = 'sk_e2e_fake_elevenlabs_key';
const AN_KEY = 'sk-ant-e2e-fake-anthropic-key';

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;
try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'record_mock.js'), 'utf8') });
  await navigate();
  const settings = baseSettings({
    apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: AN_KEY },
    translationMode: 'haiku_opus',
    targetLanguage: 'ja',
    // 無音カットを切り、記録の開始からすぐ接続して音声を送る
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: false, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
  });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(settings))});
    localStorage.setItem('meeting-translator.skipCaptureGuide.v1', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  check('キー設定済みはいつもの画面（ようこそ画面を出さない）', await ev(`document.getElementById('welcome').hidden && !document.getElementById('timeline-wrap').hidden`));
  check('翻訳 ON で起動', await ev(`document.getElementById('btn-translation').textContent === '翻訳: ON'`));

  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '● 文字起こし中'`, 15_000, '文字起こしの開始');

  // 同じ話者の英語 3 文 → 話者交代（英語）→ 翻訳先と同じ日本語（スキップ）
  const lines = [
    ['Thanks everyone for joining the planning meeting today.', 'eng', 'speaker_0'],
    ['We need to finalize the scope before development starts.', 'eng', 'speaker_0'],
    ['Can we align on this by next Tuesday please?', 'eng', 'speaker_0'],
    ['Yes, I will prepare the draft by Monday morning.', 'eng', 'speaker_1'],
    ['はい、月曜日の朝までに資料を用意します。', 'jpn', 'speaker_1'],
  ];
  for (const [text, lang, speaker] of lines) {
    check(`発言を送る: ${text.slice(0, 20)}…`, await ev(`window.__fake.say(${JSON.stringify(text)}, '${lang}', '${speaker}')`));
    await sleep(400);
  }
  await sleep(1500);
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');

  // 停止後に届く翻訳と、使用量の保存（2 秒ごと）を待つ
  let session = null;
  let segs = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    await sleep(1000);
    [session] = await ev(READ_SESSIONS);
    segs = session ? session.blocks.flatMap((x) => x.segments ?? []) : [];
    if (segs.length === lines.length && segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus))) break;
  }
  await sleep(3000);
  [session] = await ev(READ_SESSIONS);
  segs = session.blocks.flatMap((x) => x.segments ?? []);
  for (const g of segs) console.log(`    [${g.speakerId} ${g.detectedLanguage}] ${g.translationStatus} ${g.originalText} → ${g.refinedTranslation ?? g.draftTranslation ?? '(訳なし)'}`);

  check('保存: 5 発言がすべて IndexedDB に保存される（原文）', segs.length === lines.length && lines.every(([t]) => segs.some((g) => g.originalText === t)), `${segs.length} 件`);
  check('保存: 同じ話者の連続発言は 1 ブロック', session.blocks.length === 2, `${session.blocks.length} ブロック`);
  check('保存: 翻訳中のまま残った発言がない', segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus)));
  check('保存: 翻訳先と同じ言語の発言はスキップ', segs.find((g) => g.detectedLanguage === 'ja')?.translationStatus === 'skipped');
  check('保存: 英語の発言は精製した訳が書き込まれる', segs.filter((g) => g.detectedLanguage === 'en').every((g) => g.translationStatus === 'refined' && /精製した訳/.test(g.refinedTranslation ?? '') && g.draftTranslation === '仮の訳です'));

  const anth = await ev('window.__fake.anth');
  const sum = (m, k) => anth.filter((c) => (c.model ?? '').includes(m)).reduce((t, c) => t + (c.usage?.[k] ?? 0), 0);
  console.log(`    Anthropic（偽物）の呼び出し ${anth.length} 回 / 使用量 ${JSON.stringify(session.usage)}`);
  check('翻訳: 設定のキーで呼ぶ（デモの値などを送らない）', anth.length > 0 && anth.every((c) => c.apiKey === AN_KEY));
  check('使用量: Haiku・Opus のトークンが応答の合計と一致して保存される',
    session.usage.haikuInputTokens === sum('haiku', 'input_tokens') && session.usage.haikuOutputTokens === sum('haiku', 'output_tokens') &&
      session.usage.opusInputTokens === sum('opus', 'input_tokens') && session.usage.opusOutputTokens === sum('opus', 'output_tokens'),
    JSON.stringify(session.usage));
  check('使用量: 文字起こしの秒数と推定コストが保存される', session.usage.sttAudioSeconds > 0 && session.usage.estimatedCostUsd > 0);
  check('トークン発行はキー付きで呼ぶ（偽物）', (await ev('window.__fake.tokenRequests.length')) > 0 && (await ev('window.__fake.tokenRequests.every((r) => r.hasKey)')));
  check('本物の ElevenLabs・Anthropic へは通信しない', !requests.some((u) => /elevenlabs\.io|anthropic\.com/.test(u)), requests.filter((u) => /elevenlabs|anthropic/.test(u)).join(' '));

  const banners = await ev(`[...document.querySelectorAll('#banners .banner-text')].map((x) => x.textContent).join(' | ')`);
  check('エラーのバナーなし', banners === '', banners);
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));
  check('CSP の違反なし', (await ev('JSON.stringify(window.__csp)')) === '[]', await ev('JSON.stringify(window.__csp)'));
  const shown = await ev('document.body.innerText');
  check('API キーが画面に出ていない', !shown.includes(EL_KEY) && !shown.includes(AN_KEY));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
