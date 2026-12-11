/** Phase 2 / Step 7-B: 翻訳の方式の選択と Gemini の模擬テスト（fetch を差し替える。本物の API は呼ばない） */
import { readFileSync } from 'node:fs';
import type { AppSettings, SessionUsageMetrics, TranslationProviderAdapter, UtteranceSegment } from '../src/types/contracts';
import { checkGeminiKey, GeminiError, GEMINI_DRAFT_MODEL, GEMINI_REFINE_MODEL, generateContent } from '../src/translation/geminiClient';
import { GeminiTranslationProvider } from '../src/translation/geminiTranslationProvider';
import { HAIKU_MODEL, OPUS_MODEL } from '../src/translation/anthropicClient';
import { translationCostUsd } from '../src/translation/pricing';
import { TranslationEngine } from '../src/translation/translationEngine';
import {
  createDefaultSettings,
  hasAnyTranslationKey,
  hasTranslationKey,
  isTranslationEffective,
  normalizeSettings,
  translationApiKey,
} from '../src/settings/settingsStore';
import { LINKS, S } from '../src/ui/strings';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ---- fetch の差し替え ----
interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}
let calls: Captured[] = [];
type Reply = { status: number; json: unknown; headers?: Record<string, string> } | 'network';
let replies: Reply[] = [];
globalThis.fetch = (async (url: string, init: { method?: string; headers: Record<string, string>; body?: string }) => {
  calls.push({ url, method: init.method ?? 'GET', headers: init.headers, body: init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null });
  const r = replies.shift();
  if (!r || r === 'network') throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(r.json), { status: r.status, headers: r.headers });
}) as unknown as typeof fetch;

const KEY = 'AQ.test-KEY';
const ok = (text: string, extra: Record<string, unknown> = {}) => ({
  status: 200,
  json: {
    candidates: [{ content: { role: 'model', parts: [{ text: '考え中', thought: true }, { text }] }, finishReason: 'STOP' }],
    usageMetadata: { promptTokenCount: 120, cachedContentTokenCount: 20, candidatesTokenCount: 10, thoughtsTokenCount: 5 },
    modelVersion: GEMINI_DRAFT_MODEL,
    ...extra,
  },
});
const gerr = (status: number, gstatus: string, message: string, details: unknown[] = [], headers?: Record<string, string>) => ({
  status,
  json: { error: { code: status, message, status: gstatus, details } },
  headers,
});
const req = { apiKey: KEY, model: GEMINI_DRAFT_MODEL, systemText: 'sys', userText: 'hi', maxOutputTokens: 100, thinkingLevel: 'MINIMAL' as const, timeoutMs: 5000 };

async function expectError(p: Promise<unknown>): Promise<GeminiError | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof GeminiError ? e : null;
  }
}

// ---- エンジンの方式の切り替え ----
class Fake implements TranslationProviderAdapter {
  keys: string[] = [];
  constructor(
    readonly name: string,
    readonly models: { draft: string; refine: string },
    readonly fail: (() => Error) | null = null
  ) {}
  async translateDraft(p: { apiKey: string; text: string }) {
    this.keys.push(p.apiKey);
    await sleep(5);
    if (this.fail) throw this.fail();
    return { translatedText: `${this.name}(${p.text})`, model: this.models.draft, inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 };
  }
  async refineSegments() {
    return { refinedBySegmentId: {}, model: this.models.refine, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
  }
}
function rig(an: Fake, gm: Fake, settings: AppSettings) {
  const patches: Array<{ id: string; text?: string; status?: string }> = [];
  const usage: SessionUsageMetrics = { sttAudioSeconds: 0, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 };
  const errors: string[] = [];
  const box = { settings };
  const engine = new TranslationEngine((s) => (s.translationProvider === 'gemini' ? gm : an), () => box.settings, {
    patch: (id, p) => patches.push({ id, text: p.draftTranslation, status: p.translationStatus }),
    addUsage: (d) => {
      for (const k of Object.keys(d) as Array<keyof SessionUsageMetrics>) usage[k] += d[k] ?? 0;
    },
    onDraftError: (m) => errors.push(m),
    onRefineError: (m) => errors.push(m),
  });
  let n = 0;
  const commit = (text: string): void => {
    const seg: UtteranceSegment = { segmentId: `s${++n}`, timestampMs: Date.now(), speakerId: 'speaker_0', detectedLanguage: 'en', originalText: text, translationStatus: 'draft_pending', modelsUsed: { stt: 'scribe_v3_live' } };
    engine.onCommitted(seg, true);
  };
  return { engine, patches, usage, errors, box, commit };
}

async function main(): Promise<void> {
  // 1. リクエストの形
  calls = [];
  replies = [ok('こんにちは')];
  const r1 = await generateContent(req);
  const c = calls[0];
  check('URL: v1beta の generateContent', c.url === `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_DRAFT_MODEL}:generateContent`, c.url);
  check('キーは x-goog-api-key ヘッダー（URL に入れない）', c.headers['x-goog-api-key'] === KEY && !c.url.includes(KEY));
  check('ボディ: systemInstruction・contents・thinkingLevel・maxOutputTokens', JSON.stringify(c.body) === JSON.stringify({
    systemInstruction: { parts: [{ text: 'sys' }] },
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    generationConfig: { maxOutputTokens: 100, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
  }), JSON.stringify(c.body));
  check('思考の要約（thought: true）は訳文に入れない', r1.text === 'こんにちは', r1.text);
  check('使用量: 入力はキャッシュを除く・出力は思考を含む', r1.usage.inputTokens === 100 && r1.usage.cacheReadInputTokens === 20 && r1.usage.outputTokens === 15, JSON.stringify(r1.usage));

  // 2. エラー
  replies = [gerr(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }])];
  calls = [];
  let e = await expectError(generateContent(req));
  check('キーの誤り（400・API_KEY_INVALID）は fatal・再試行しない', e?.kind === 'fatal' && e.errorType === 'API_KEY_INVALID' && calls.length === 1, `${e?.kind} ${e?.errorType} ${calls.length}`);
  check('キーの誤りの文はキーを確かめる案内', e?.message.startsWith(S.gemini.keyInvalid('').slice(0, 10)) === true, e?.message);
  check('エラーの文にキーを含めない', e !== null && !e.message.includes(KEY));

  replies = [gerr(400, 'INVALID_ARGUMENT', 'Thinking level MINIMAL is not supported for this model.')];
  e = await expectError(generateContent(req));
  check('ほかの 400 も fatal', e?.kind === 'fatal' && e.status === 400);

  calls = [];
  replies = [gerr(500, 'INTERNAL', 'x', [], { 'retry-after': '0' }), ok('再試行後')];
  const r2 = await generateContent(req);
  check('500 は再試行して成功', r2.text === '再試行後' && calls.length === 2, String(calls.length));

  calls = [];
  replies = [gerr(503, 'UNAVAILABLE', 'x', [], { 'retry-after': '0' }), gerr(503, 'UNAVAILABLE', 'x', [], { 'retry-after': '0' }), gerr(503, 'UNAVAILABLE', 'x', [], { 'retry-after': '0' })];
  e = await expectError(generateContent(req));
  check('503 が続けば 3 回であきらめる（transient）', e?.kind === 'transient' && calls.length === 3, `${e?.kind} ${calls.length}`);

  calls = [];
  replies = [gerr(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded', [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '45s' }])];
  e = await expectError(generateContent(req));
  check('429 で待ちが 20 秒より長ければすぐあきらめ、止める目安を付ける', e?.kind === 'transient' && calls.length === 1 && e.pause?.retryAfterMs === 45000, `${calls.length} ${JSON.stringify(e?.pause)}`);

  calls = [];
  replies = [gerr(429, 'RESOURCE_EXHAUSTED', 'q', [], { 'retry-after': '0' }), gerr(429, 'RESOURCE_EXHAUSTED', 'q', [], { 'retry-after': '0' }), gerr(429, 'RESOURCE_EXHAUSTED', 'q', [], { 'retry-after': '0' })];
  e = await expectError(generateContent(req));
  check('429 が続けばあきらめて止める目安を付ける', calls.length === 3 && e?.pause !== null && e?.pause !== undefined, String(calls.length));

  calls = [];
  replies = ['network', 'network', 'network'];
  const t0 = Date.now();
  e = await expectError(generateContent(req));
  check('通信エラーは transient（再試行のあと）', e?.kind === 'transient' && e.message === S.gemini.network && calls.length === 3, `${e?.kind} ${calls.length} ${Date.now() - t0}ms`);

  replies = [ok('途中まで', { candidates: [{ content: { parts: [{ text: '途中' }] }, finishReason: 'MAX_TOKENS' }] })];
  e = await expectError(generateContent(req));
  check('MAX_TOKENS は使わない（unusable・課金を付ける）', e?.kind === 'unusable' && e.billed !== null && e.billed?.usage.inputTokens === 100);
  replies = [ok('', { candidates: [{ content: { parts: [] }, finishReason: 'SAFETY' }] })];
  e = await expectError(generateContent(req));
  check('STOP 以外（SAFETY）は使わない', e?.kind === 'unusable' && e.errorType === 'SAFETY');
  replies = [ok('', { candidates: [], promptFeedback: { blockReason: 'OTHER' } })];
  e = await expectError(generateContent(req));
  check('入力の拒否（blockReason）は使わない', e?.kind === 'unusable' && e.errorType === 'OTHER');

  calls = [];
  e = await expectError(generateContent({ ...req, apiKey: 'AQ.キー' }));
  check('ヘッダーに入れられない文字のキーは送らずにキーの誤り（fatal）', e?.kind === 'fatal' && calls.length === 0);
  calls = [];
  replies = [gerr(503, 'UNAVAILABLE', 'x', [], { 'retry-after': '  ' }), ok('空白の retry-after')];
  const tWs = Date.now();
  await generateContent(req);
  check('空白だけの retry-after は 0 秒と読まない（既定の待ち）', Date.now() - tWs >= 900, `${Date.now() - tWs}ms`);

  // 3. キーの確かめ
  calls = [];
  replies = [{ status: 200, json: { models: [] } }];
  await checkGeminiKey(KEY);
  check('キーの確かめ: モデルの一覧を 1 件（生成しない）', calls[0].url === 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1' && calls[0].method === 'GET' && calls[0].headers['x-goog-api-key'] === KEY, calls[0].url);
  replies = [gerr(400, 'INVALID_ARGUMENT', 'API key not valid.', [{ reason: 'API_KEY_INVALID' }])];
  e = await expectError(checkGeminiKey(KEY));
  check('キーの確かめ: 誤りは fatal', e?.kind === 'fatal');
  calls = [];
  e = await expectError(checkGeminiKey('AQ.キー'));
  check('キーの確かめ: ヘッダーに入れられない文字はキーの誤り（送らない）', e?.kind === 'fatal' && calls.length === 0);
  replies = ['network'];
  e = await expectError(checkGeminiKey(KEY));
  check('キーの確かめ: 通信エラーは transient（キーのせいと言わない）', e?.kind === 'transient');

  // 4. 翻訳の方式（Gemini）
  const gp = new GeminiTranslationProvider();
  check('モデル: 仮訳は flash-lite・仕上げは hydrogen', gp.models.draft === 'gemini-3.5-flash-lite' && gp.models.refine === 'gemini-4-hydrogen');
  calls = [];
  replies = [ok(' Hello ')];
  const d = await gp.translateDraft({ apiKey: KEY, text: 'こんにちは', sourceLanguage: 'ja', targetLanguage: 'en', recentContext: [{ speakerId: 'speaker_1', original: '前の発言', translation: 'Earlier' }], keyterms: ['Vertalingo'], meetingContext: '定例' });
  const body = calls[0].body as { systemInstruction: { parts: Array<{ text: string }> }; contents: Array<{ parts: Array<{ text: string }> }>; generationConfig: { thinkingConfig: { thinkingLevel: string } } };
  check('仮訳: MINIMAL・前後の空白を落とす', body.generationConfig.thinkingConfig.thinkingLevel === 'MINIMAL' && d.translatedText === 'Hello', d.translatedText);
  check('仮訳: 用語集と会議の説明は systemInstruction に入る', body.systemInstruction.parts[0].text.includes('Vertalingo') && body.systemInstruction.parts[0].text.includes('定例'));
  check('仮訳: 発言は user に入る', body.contents[0].parts[0].text.includes('こんにちは'));
  check('仮訳: 直近の文脈も user に入る', body.contents[0].parts[0].text.includes('前の発言'));
  replies = [ok('   ')];
  e = await expectError(gp.translateDraft({ apiKey: KEY, text: 'x', sourceLanguage: 'ja', targetLanguage: 'en', recentContext: [], keyterms: [], meetingContext: '' }));
  check('仮訳: 空の応答は unusable（課金を付ける）', e?.kind === 'unusable' && e.billed !== null);
  calls = [];
  replies = [ok('<t id="1">Good morning.</t>\n<t id="2">Thanks.</t>', { modelVersion: GEMINI_REFINE_MODEL })];
  const rf = await gp.refineSegments({
    apiKey: KEY,
    targetLanguage: 'en',
    segments: [
      { segmentId: 'a', speakerId: 'speaker_0', sourceLanguage: 'ja', originalText: 'おはよう', draftTranslation: 'Morning' },
      { segmentId: 'b', speakerId: 'speaker_1', sourceLanguage: 'ja', originalText: 'ありがとう', draftTranslation: 'Thanks' },
    ],
    recentContext: [],
    keyterms: [],
    meetingContext: '',
    enablePromptCaching: true,
  });
  const rtext = (calls[0].body as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0].parts[0].text;
  check('仕上げ: 原文と仮訳を送る（undefined を送らない）', rtext.includes('おはよう') && rtext.includes('ありがとう') && rtext.includes('Morning') && !rtext.includes('undefined'));
  const rbody = calls[0].body as { generationConfig: { thinkingConfig: { thinkingLevel: string } } };
  check('仕上げ: hydrogen・LOW', calls[0].url.includes(GEMINI_REFINE_MODEL) && rbody.generationConfig.thinkingConfig.thinkingLevel === 'LOW');
  check('仕上げ: 発言ごとに分ける', JSON.stringify(rf.refinedBySegmentId) === JSON.stringify({ a: 'Good morning.', b: 'Thanks.' }), JSON.stringify(rf.refinedBySegmentId));

  // 5. 料金
  check('料金: flash-lite（入力 100 万で $0.30）', Math.abs(translationCostUsd(GEMINI_DRAFT_MODEL, { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 }) - 0.3) < 1e-9);
  check('料金: hydrogen（出力 100 万で $7.50）', Math.abs(translationCostUsd(GEMINI_REFINE_MODEL, { inputTokens: 0, outputTokens: 1_000_000, cacheReadTokens: 0 }) - 7.5) < 1e-9);

  // 6. 設定
  const def = createDefaultSettings();
  check('設定の初期値: 方式は Claude・Gemini のキーは空', def.translationProvider === 'anthropic' && def.apiKeys.geminiApiKey === '');
  const old = normalizeSettings({ apiKeys: { elevenLabsApiKey: 'sk_x', anthropicApiKey: 'sk-ant' }, translationMode: 'haiku_opus' });
  check('前の版の設定（方式なし）は Claude のまま読める', old.translationProvider === 'anthropic' && old.apiKeys.geminiApiKey === '' && old.apiKeys.anthropicApiKey === 'sk-ant');
  const bad = normalizeSettings({ translationProvider: 'openai', apiKeys: { geminiApiKey: 42 } });
  check('知らない方式・文字列でないキーは初期値に戻す', bad.translationProvider === 'anthropic' && bad.apiKeys.geminiApiKey === '');
  const gm: AppSettings = { ...def, translationMode: 'haiku_only', translationProvider: 'gemini', apiKeys: { ...def.apiKeys, anthropicApiKey: 'sk-ant', geminiApiKey: ' AQ.g ' } };
  check('選んだ方式のキーを使う（前後の空白を落とす）', translationApiKey(gm) === 'AQ.g' && hasTranslationKey(gm));
  const gmNoKey: AppSettings = { ...gm, apiKeys: { ...gm.apiKeys, geminiApiKey: '' } };
  check('Gemini を選んで Gemini のキーがなければ、Claude のキーがあっても翻訳しない', !hasTranslationKey(gmNoKey) && !isTranslationEffective(gmNoKey) && hasAnyTranslationKey(gmNoKey));

  // 7. エンジン: 方式の切り替え・止める単位・費用
  {
    const an = new Fake('AN', { draft: HAIKU_MODEL, refine: OPUS_MODEL });
    const gmf = new Fake('GM', { draft: GEMINI_DRAFT_MODEL, refine: GEMINI_REFINE_MODEL });
    const r = rig(an, gmf, gm);
    r.commit('hello there');
    await sleep(60);
    check('エンジン: Gemini を選ぶと Gemini に Gemini のキーで送る', gmf.keys.join() === 'AQ.g' && an.keys.length === 0, `${gmf.keys} / ${an.keys}`);
    check('エンジン: 費用は Gemini の仮訳のモデルで数える', Math.abs(r.usage.estimatedCostUsd - 0.3) < 1e-9, String(r.usage.estimatedCostUsd));
    r.box.settings = { ...gm, translationProvider: 'anthropic' };
    r.commit('next one');
    await sleep(60);
    check('エンジン: 記録中に方式を変えると次の発言から効く', an.keys.join() === 'sk-ant' && gmf.keys.length === 1, `${an.keys}`);
  }
  {
    const an = new Fake('AN', { draft: HAIKU_MODEL, refine: OPUS_MODEL });
    const gmf = new Fake('GM', { draft: GEMINI_DRAFT_MODEL, refine: GEMINI_REFINE_MODEL }, () => new GeminiError('fatal', 'bad key', 400, 'API_KEY_INVALID'));
    const r = rig(an, gmf, gm);
    r.commit('first');
    await sleep(60);
    r.commit('second');
    await sleep(60);
    check('エンジン: Gemini のキーの誤りで Gemini を止める（2 件目は送らない）', gmf.keys.length === 1, String(gmf.keys.length));
    r.box.settings = { ...gm, translationProvider: 'anthropic' };
    r.commit('third');
    await sleep(60);
    check('エンジン: Gemini を止めても Claude に変えれば送る（止めるのは方式とキーの組）', an.keys.length === 1);
    check('エンジン: 失敗は警告だけ（文字起こしと保存は止めない: 警告の文を出す）', r.errors.length >= 1);
  }
  {
    const an = new Fake('AN', { draft: HAIKU_MODEL, refine: OPUS_MODEL });
    const gmf = new Fake('GM', { draft: GEMINI_DRAFT_MODEL, refine: GEMINI_REFINE_MODEL }, () => new GeminiError('transient', 'quota', 429, 'RESOURCE_EXHAUSTED', null, { retryAfterMs: null }));
    const r = rig(an, gmf, gm);
    r.commit('first');
    await sleep(60);
    r.commit('second');
    await sleep(60);
    check('エンジン: 429 で待ちがわからないときは止めて、上限の案内を出す', gmf.keys.length === 1 && r.errors.some((m) => m.includes(S.translationEngine.quotaLimit(60_000).slice(0, 8))), JSON.stringify(r.errors));
  }

  // 8. 送信先・法務・リンク
  const headers = readFileSync('public/_headers', 'utf8');
  check('CSP: Gemini の API を connect-src に足した', /connect-src [^;]*https:\/\/generativelanguage\.googleapis\.com/.test(headers));
  for (const [name, path, words] of [
    ['プライバシーポリシー（日本語）', 'public/privacy.html', ['Google LLC', 'https://ai.google.dev/gemini-api/terms', 'https://policies.google.com/privacy', '改定']],
    ['プライバシーポリシー（英語）', 'public/en/privacy.html', ['Google LLC', 'https://ai.google.dev/gemini-api/terms', 'https://policies.google.com/privacy', 'Revised']],
    ['利用規約（日本語）', 'public/terms.html', ['Google LLC（Gemini）']],
    ['利用規約（英語）', 'public/en/terms.html', ['Google LLC (Gemini)']],
  ] as const) {
    const html = readFileSync(path, 'utf8');
    check(`${name}: Google（Gemini）を書いた`, words.every((w) => html.includes(w)));
  }
  check('無料枠の注意: 時点・規約へのリンク・機密情報の注意', S.settings.keys.gmFreeBefore.includes('2026') && LINKS.geminiTerms === 'https://ai.google.dev/gemini-api/terms' && /機密|confidential/.test(S.settings.keys.gmFreeAfter));
  check('Gemini のキーのページは紹介リンクでないと書く', /紹介リンクではありません|not a referral/.test(S.settings.keys.gmApiKeysAfter));
}

process.on('exit', () => {
  if (failed) process.exitCode = 1;
});
void main();
