// 記録の経路（main.ts の handleCommitted → IndexedDB への保存・翻訳の書き込み・使用量）を、費用なしで確かめる。
// アプリのコードはそのまま動かし、トークン発行・Scribe の WebSocket・Anthropic だけをページの中で偽物にする（record_mock.js）。
// 旧 dummy_ui.mjs がデモ（当時は保存していた）で確かめていた内容を、本物の記録の経路で確かめ直す（Phase 2 / Step 1 監査 W-3）。
// 1. すべてうまくいく場合 2. 精製（Opus）が 429 で失敗する場合 3. Anthropic のキーが 401 で拒否される場合（再監査 N-c）
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/record_ui.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const EL_KEY = 'sk_e2e_fake_elevenlabs_key';
const AN_KEY = 'sk-ant-e2e-fake-anthropic-key';
const TRANSCRIBING = '● 文字起こし中';

const { check, fail, finish } = createChecker();
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;

const connStatus = () => ev(`document.getElementById('conn-status').textContent`);
const banners = (kind) => ev(`[...document.querySelectorAll('#banners .banner${kind ? '-' + kind : ''} .banner-text')].map((x) => x.textContent).join(' | ')`);

async function startRecording() {
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('conn-status').textContent === '${TRANSCRIBING}'`, 15_000, '文字起こしの開始');
}

async function say(lines) {
  for (const [text, lang, speaker] of lines) {
    check(`発言を送る: ${text.slice(0, 20)}…`, await ev(`window.__fake.say(${JSON.stringify(text)}, '${lang}', '${speaker}')`));
    await sleep(400);
  }
}

async function stopRecording() {
  await ev(`document.getElementById('btn-record').click(); true`);
  await waitFor(`document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`, 30_000, '停止');
}

/** 停止後に届く翻訳と、使用量の保存（2 秒ごと）を待ってから、いちばん新しい会議を読む */
async function readSettledSession(count, sessionsBefore) {
  let session = null;
  let segs = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    await sleep(1000);
    const all = await ev(READ_SESSIONS);
    session = all.length > sessionsBefore ? all[0] : null;
    segs = session ? session.blocks.flatMap((x) => x.segments ?? []) : [];
    if (segs.length === count && segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus))) break;
  }
  await sleep(3000);
  const all = await ev(READ_SESSIONS);
  session = all.length > sessionsBefore ? all[0] : null;
  if (!session) throw new Error('会議が IndexedDB に保存されていません');
  segs = session.blocks.flatMap((x) => x.segments ?? []);
  for (const g of segs) console.log(`    [${g.speakerId} ${g.detectedLanguage}] ${g.translationStatus} ${g.originalText} → ${g.refinedTranslation ?? g.draftTranslation ?? '(訳なし)'}`);
  return { session, segs };
}

/** 失敗した発言は「原文のみ」（訳なし）か「仮訳のまま」（精製なし）で、翻訳中のまま残らない */
const savedAsOriginalOrDraft = (g) =>
  g.refinedTranslation === undefined &&
  ((g.translationStatus === 'error' && g.draftTranslation === undefined) || (g.translationStatus === 'draft_ready' && g.draftTranslation === '仮の訳です'));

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
    localStorage.setItem('meeting-translator.skipCaptureGuide.v2', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  check('キー設定済みはいつもの画面（ようこそ画面を出さず、記録の前の画面）', await ev(`document.getElementById('welcome').hidden && !document.getElementById('ready').hidden`));
  check('翻訳 ON で起動', await ev(`document.getElementById('btn-translation').textContent === '翻訳: ON'`));

  // ================================================================ 1. すべてうまくいく場合
  console.log('\n--- 1. すべてうまくいく場合');
  await startRecording();
  // 記録中の画面（Phase 2 / Step 2。UX 案の画面 4）
  const isShown = (id) => ev(`(() => { const e = document.getElementById('${id}'); return !!e && !e.closest('[hidden]') && e.getClientRects().length > 0; })()`);
  check('記録中: 店頭版への入口を出さない', !(await isShown('hdr-shop')) && !(await isShown('ready-shop')));
  check('記録中: 経過時間・音量・停止のボタンを出す', (await isShown('rec-elapsed')) && (await isShown('audio-group')) && (await ev(`document.getElementById('btn-record').textContent`)) === '■ 停止');
  check('記録中: 会議の情報の行に「記録中」と日時のタイトル', (await ev(`document.getElementById('session-badge').textContent`)) === '記録中' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} の会議$/.test(await ev(`document.getElementById('session-title').textContent`)));
  check('記録中: 翻訳の方式と翻訳先を示す', (await ev(`document.getElementById('translation-note').textContent`)) === '翻訳: 日本語へ（Claude・仮訳 → 仕上げ）', await ev(`document.getElementById('translation-note').textContent`));
  // 記録中にタイトルを変える（ほかの書き込みと同じ順番で保存される）
  await ev(`document.getElementById('session-title').click(); const i = document.getElementById('session-title-input'); i.value = '計画会議（記録中に変更）'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); true`);
  check('記録中: タイトルを変えられる', (await ev(`document.getElementById('session-title').textContent`)) === '計画会議（記録中に変更）');
  // 同じ話者の英語 3 文 → 話者交代（英語）→ 翻訳先と同じ日本語（スキップ）
  const lines = [
    ['Thanks everyone for joining the planning meeting today.', 'eng', 'speaker_0'],
    ['We need to finalize the scope before development starts.', 'eng', 'speaker_0'],
    ['Can we align on this by next Tuesday please?', 'eng', 'speaker_0'],
    ['Yes, I will prepare the draft by Monday morning.', 'eng', 'speaker_1'],
    ['はい、月曜日の朝までに資料を用意します。', 'jpn', 'speaker_1'],
  ];
  await say(lines);
  await sleep(1500);
  await stopRecording();
  const { session, segs } = await readSettledSession(lines.length, 0);
  check('記録中に変えたタイトルが IndexedDB に保存される', session.title === '計画会議（記録中に変更）', session.title);
  check('停止後: 経過時間・音量を隠す', await ev(`document.getElementById('rec-elapsed').hidden && document.getElementById('audio-group').hidden`));

  check('保存: 5 発言がすべて IndexedDB に保存される（原文）', segs.length === lines.length && lines.every(([t]) => segs.some((g) => g.originalText === t)), `${segs.length} 件`);
  check('保存: 同じ話者の連続発言は 1 ブロック', session.blocks.length === 2, `${session.blocks.length} ブロック`);
  check('保存: 翻訳中のまま残った発言がない', segs.every((g) => !['draft_pending', 'refining'].includes(g.translationStatus)));
  check('保存: 翻訳先と同じ言語の発言はスキップ', segs.find((g) => g.detectedLanguage === 'ja')?.translationStatus === 'skipped');
  check('保存: 英語の発言は精製した訳が書き込まれる', segs.filter((g) => g.detectedLanguage === 'en').every((g) => g.translationStatus === 'refined' && g.refinedTranslation !== undefined && g.draftTranslation === '仮の訳です'));
  // 偽物は <segment id="N"> の <source> を「精製: <元の文>」として返す。各発言に自分の原文の訳が入っていること（N-c）
  const misplaced = segs.filter((g) => g.detectedLanguage === 'en' && g.refinedTranslation !== `精製: ${g.originalText}`);
  check('保存: 精製した訳は、それぞれ正しい発言に入る（自分の原文の訳）', misplaced.length === 0, misplaced.map((g) => `${g.originalText} → ${g.refinedTranslation}`).join(' / '));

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
  const okBanners = await banners();
  check('エラーのバナーなし', okBanners === '', okBanners);

  // ================================================================ 2. 精製（Opus）が 429（retry-after あり）で失敗する場合
  // retry-after 30 秒は再試行の上限（20 秒）を超えるため、待たずに失敗して翻訳を 30 秒止める。
  // 仮訳（Haiku）はうまくいくので、精製に失敗した発言は「仮訳のまま」、止めている間の発言は「原文のみ」で保存される
  console.log('\n--- 2. 精製（Opus）が 429 で失敗する場合');
  await ev(`window.__fake.anthFail = { status: 429, retryAfter: 30, only: 'opus' }; window.__fake.anthFailures = 0; true`);
  await startRecording();
  const before429 = [
    ['First, let us review the budget for the next quarter.', 'eng', 'speaker_0'],
    ['The marketing costs went up by about ten percent.', 'eng', 'speaker_0'],
    ['I think we should look at the vendor contracts again.', 'eng', 'speaker_1'], // 話者交代 → speaker_0 の 2 文を精製に送る → 429
  ];
  await say(before429);
  await waitFor('window.__fake.anthFailures > 0', 15_000, '精製の 429');
  const after429 = [
    ['Agreed, I will send the contract list after this call.', 'eng', 'speaker_0'],
    ['Please include the renewal dates in that list.', 'eng', 'speaker_1'],
    ['了解です、更新日も入れておきます。', 'jpn', 'speaker_0'],
  ];
  await say(after429);
  await sleep(1500);
  check('429: 失敗のあとも文字起こしは止まらない（「文字起こし中」のまま）', (await connStatus()) === TRANSCRIBING, await connStatus());
  const warn429 = await banners('warn');
  check('429: 黄色の帯（翻訳だけの問題）が出る', warn429.includes('文字起こしと保存は継続しています'), warn429);
  check('429: 帯の見出しと「設定を開く」', (await ev(`document.querySelector('#banners .banner-warn .banner-title')?.textContent`)) === '翻訳のエラー' && (await ev(`document.querySelector('#banners .banner-warn .banner-action')?.textContent`)) === '設定を開く');
  check('429: 赤い帯（文字起こし・音声の問題）は出ない', (await banners('error')) === '', await banners('error'));
  await stopRecording();
  const r429 = await readSettledSession(before429.length + after429.length, 1);
  check('429: 失敗の前後の発言がすべて IndexedDB に保存される', r429.segs.length === 6 && [...before429, ...after429].every(([t]) => r429.segs.some((g) => g.originalText === t)), `${r429.segs.length} 件`);
  const en429 = r429.segs.filter((g) => g.detectedLanguage === 'en');
  check('429: 失敗した発言は原文のみか仮訳のまま保存される（精製した訳なし・翻訳中のまま残らない）', en429.every(savedAsOriginalOrDraft), en429.map((g) => `${g.translationStatus}:${g.draftTranslation ?? '-'}`).join(' '));
  // 429 のあとに送った英語の発言は、精製の 429 で翻訳が止まっている間に来るので、決まって原文のみになる
  const enAfter429 = r429.segs.filter((g) => g.detectedLanguage === 'en' && after429.some(([t]) => t === g.originalText));
  check('429: 429 のあとに送った英語の発言は原文のみで保存される（仮訳も精製した訳もなし）', enAfter429.length === 2 && enAfter429.every((g) => g.translationStatus === 'error' && g.draftTranslation === undefined && g.refinedTranslation === undefined), enAfter429.map((g) => `${g.translationStatus}:${g.draftTranslation ?? '-'}`).join(' '));
  check('429: 精製に失敗した発言は仮訳のまま残る', r429.segs.filter((g) => before429.slice(0, 2).some(([t]) => t === g.originalText)).every((g) => g.translationStatus === 'draft_ready' && g.draftTranslation === '仮の訳です'));
  check('429: 翻訳先と同じ言語の発言はスキップのまま', r429.segs.find((g) => g.detectedLanguage === 'ja')?.translationStatus === 'skipped');

  // ================================================================ 3. Anthropic のキーが 401 で拒否される場合
  // 仮訳も精製も失敗する。発言は「原文のみ」で保存され、翻訳は止まるが文字起こしは続く
  console.log('\n--- 3. Anthropic のキーが 401 で拒否される場合');
  await ev(`window.__fake.anthFail = { status: 401 }; window.__fake.anthFailures = 0; true`);
  await startRecording();
  const before401 = [['Can everyone hear me clearly on this call?', 'eng', 'speaker_0']];
  await say(before401);
  await waitFor('window.__fake.anthFailures > 0', 15_000, '仮訳の 401');
  const after401 = [
    ['Yes, the audio is fine on my side today.', 'eng', 'speaker_1'],
    ['Great, then let us start with the first agenda item.', 'eng', 'speaker_0'],
  ];
  await say(after401);
  await sleep(1500);
  check('401: 失敗のあとも文字起こしは止まらない（「文字起こし中」のまま）', (await connStatus()) === TRANSCRIBING, await connStatus());
  const warn401 = await banners('warn');
  check('401: 黄色の帯（翻訳だけの問題）が出る', warn401.includes('文字起こしと保存は継続しています'), warn401);
  check('401: 赤い帯（文字起こし・音声の問題）は出ない', (await banners('error')) === '', await banners('error'));
  check('401: 帯にキーを出さない', !warn401.includes(AN_KEY));
  await stopRecording();
  const r401 = await readSettledSession(before401.length + after401.length, 2);
  check('401: 失敗の前後の発言がすべて IndexedDB に保存される', r401.segs.length === 3 && [...before401, ...after401].every(([t]) => r401.segs.some((g) => g.originalText === t)), `${r401.segs.length} 件`);
  check('401: 失敗した発言は原文のみで保存される', r401.segs.every((g) => g.translationStatus === 'error' && g.draftTranslation === undefined && g.refinedTranslation === undefined), r401.segs.map((g) => g.translationStatus).join(' '));
  await ev(`window.__fake.anthFail = null; true`);

  // ================================================================ 全体
  check('本物の ElevenLabs・Anthropic へは通信しない', !requests.some((u) => /elevenlabs\.io|anthropic\.com/.test(u)), requests.filter((u) => /elevenlabs|anthropic/.test(u)).join(' '));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));
  // このテストでは fetch と WebSocket をページの中で偽物にしているため、API の通信は CSP の connect-src まで届かない。
  // ここで確かめるのは、ページの読み込み（スクリプト・スタイル・AudioWorklet など）で違反がないことだけ。
  // 本物の宛先（Anthropic・ElevenLabs）への通信での CSP は demo_ui.mjs で確かめている
  check('ページの読み込みで CSP の違反なし（API の通信は偽物のため対象外）', (await ev('JSON.stringify(window.__csp)')) === '[]', await ev('JSON.stringify(window.__csp)'));
  const shown = await ev('document.body.innerText');
  check('API キーが画面に出ていない', !shown.includes(EL_KEY) && !shown.includes(AN_KEY));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
