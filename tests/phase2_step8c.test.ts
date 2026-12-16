/**
 * Phase 2 / Step 8-C: 記録のあとの翻訳の模擬テスト（DOM・本物の通信を使わない部分）
 * - どの発言を訳すか（訳のあるものを残す・別の言語なら全部・同じ言語・翻訳待ち）
 * - 1 回の量の分け方、抜けの送り直し、使えない応答の分割、失敗・取り消し、使用量
 * - 1 回分の反映（置き換え・飛ばす・失敗の印）
 * - SessionController: 履歴から開いた会議への保存・保存の失敗と再試行・デモと記録中は対象外
 * - Claude・Gemini への送り方（モデル・effort）と、取り消し・時間切れで送り直さないこと
 */
import type { MeetingSession, SessionRepository, TranslationProviderAdapter, TranslationStatus, UtteranceSegment } from '../src/types/contracts';
import { SessionController } from '../src/app/sessionController';
import { planTranslation } from '../src/app/sessionTranslation';
import { normalizeSettings } from '../src/settings/settingsStore';
import { applyTranslationBatch } from '../src/storage/sessionBlocks';
import { AnthropicError, HAIKU_MODEL, OPUS_MODEL, SONNET_MODEL } from '../src/translation/anthropicClient';
import { AnthropicTranslationProvider } from '../src/translation/anthropicTranslationProvider';
import { BATCH_MODELS, estimateBatchCostUsd, splitBatches, translateBatches, type BatchItem, type BatchUsage } from '../src/translation/batchTranslator';
import { GEMINI_DRAFT_MODEL, GEMINI_REFINE_MODEL } from '../src/translation/geminiClient';
import { GeminiTranslationProvider } from '../src/translation/geminiTranslationProvider';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const seg = (id: string, status: TranslationStatus = 'off', extra: Partial<UtteranceSegment> = {}): UtteranceSegment => ({
  segmentId: id,
  timestampMs: 1000,
  speakerId: 'Speaker 1',
  detectedLanguage: 'en',
  originalText: `text ${id}`,
  translationStatus: status,
  modelsUsed: { stt: 'scribe_v3' },
  ...extra,
});
const usage = { sttAudioSeconds: 60, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0.5 };
const meeting = (segments: UtteranceSegment[], targetLanguage = 'ja'): MeetingSession => ({
  sessionId: 'ses_1',
  title: 't',
  createdAtMs: 0,
  updatedAtMs: 0,
  targetLanguage,
  blocks: segments.map((s) => ({ blockId: `blk_${s.segmentId}`, sessionId: 'ses_1', speakerId: s.speakerId, startedAtMs: 0, updatedAtMs: 0, segments: [s] })),
  usage: { ...usage },
});

console.log('\n--- どの発言を訳すか');
{
  const m = meeting([
    seg('a', 'refined', { refinedTranslation: '訳a' }),
    seg('b', 'off'),
    seg('c', 'error', { translationError: 'x' }),
    seg('d', 'off', { detectedLanguage: 'ja' }),
    seg('e', 'draft_pending'),
    seg('f', 'draft_ready', { draftTranslation: '仮訳f' }),
    seg('g', 'off', { originalText: ' ' }),
    seg('h', 'error', { draftTranslation: '仮訳h' }),
  ]);
  const p = planTranslation(m, 'ja', true);
  check('訳のない発言だけ（訳・仮訳のあるもの、翻訳待ち、空は除く）', same(p.items.map((i) => i.segmentId), ['b', 'c']) && !p.replace && p.hasTranslation, JSON.stringify(p.items.map((i) => i.segmentId)));
  check('翻訳先と同じ言語の発言は訳さず印を付ける', same(p.skipIds, ['d']));
  check('文脈に今ある訳を使う', p.all[0].translation === '訳a' && p.all.length === 8);
  check('同じ言語も訳す設定なら訳す', planTranslation(m, 'ja', false).items.some((i) => i.segmentId === 'd'));
  const r = planTranslation(m, 'ko', true);
  check('別の言語なら全部を訳し直す（前の訳は文脈に使わない）', r.replace && same(r.items.map((i) => i.segmentId), ['a', 'b', 'c', 'd', 'f', 'h']) && r.all.every((i) => i.translation === undefined));
  check('リアルタイムの翻訳を待っている発言があることを知らせる', r.pending && !planTranslation(meeting([seg('a')]), 'ja', true).pending);
  const none = planTranslation(meeting([seg('a')], 'en'), 'ja', true);
  check('訳が 1 件もなければ、記録のときの翻訳先が違っても置き換えではない', !none.replace && none.items.length === 1);
}

console.log('\n--- 1 回の量');
{
  const items = (n: number, len: number): { originalText: string }[] => Array.from({ length: n }, () => ({ originalText: 'x'.repeat(len) }));
  check('50 発言で分ける', same(splitBatches(items(120, 10)).map((b) => b.length), [50, 50, 20]));
  check('6,000 文字で分ける', same(splitBatches(items(10, 2000)).map((b) => b.length), [3, 3, 3, 1]));
  check('上限より長い発言は 1 つだけで送る', same(splitBatches([...items(1, 10), ...items(1, 9000), ...items(1, 10)]).map((b) => b.length), [1, 1, 1]));
  check('0 件なら送らない', splitBatches([]).length === 0);
}

const makeItems = (n: number): BatchItem[] => Array.from({ length: n }, (_, i) => ({ segmentId: `s${i}`, speakerId: 'Speaker 1', sourceLanguage: 'en', originalText: `text ${i}` }));
type Params = Parameters<NonNullable<TranslationProviderAdapter['translateBatch']>>[0];
function provider(reply: (p: Params, call: number) => string[] | Error): TranslationProviderAdapter & { calls: Params[] } {
  const calls: Params[] = [];
  return {
    calls,
    models: { draft: HAIKU_MODEL, refine: OPUS_MODEL },
    translateDraft: () => Promise.reject(new Error('unused')),
    refineSegments: () => Promise.reject(new Error('unused')),
    translateBatch: async (p) => {
      calls.push(p);
      const r = reply(p, calls.length);
      if (r instanceof Error) throw r;
      return { translationBySegmentId: Object.fromEntries(r.map((id) => [id, `訳 ${id}`])), model: 'm', inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0 };
    },
  };
}
async function run(n: number, p: TranslationProviderAdapter, signal = new AbortController().signal): Promise<{ out: Awaited<ReturnType<typeof translateBatches>>; got: string[]; used: BatchUsage[] }> {
  const got: string[] = [];
  const used: BatchUsage[] = [];
  const items = makeItems(n);
  const out = await translateBatches({
    all: items, items, provider: p, apiKey: 'k', model: OPUS_MODEL, targetLanguage: 'ja', keyterms: [], meetingContext: '', signal,
    onBatch: (t) => got.push(...Object.keys(t)),
    onUsage: (u) => used.push(u),
  });
  return { out, got, used };
}
const allIds = (p: Params): string[] => p.segments.map((s) => s.segmentId);

console.log('\n--- 送る順番・抜け・失敗');
{
  const p = provider(allIds);
  const { out, got, used } = await run(120, p);
  check('3 回に分けて順番に送り、全部訳す', p.calls.length === 3 && got.length === 120 && out.missingIds.length === 0 && out.error === null && !out.cancelled);
  check('2 回目は直前の 5 発言を訳つきで文脈に渡す', p.calls[1].recentContext.length === 5 && p.calls[1].recentContext[4].original === 'text 49' && p.calls[1].recentContext[4].translation === '訳 s49' && p.calls[0].recentContext.length === 0);
  check('使用量を 1 回ごとに知らせる（Opus の単価）', used.length === 3 && Math.abs(used[0].costUsd - 0.006) < 1e-9, String(used[0].costUsd));

  const lost = provider((q, call) => (call === 1 ? allIds(q).slice(0, 8) : allIds(q)));
  const a = await run(10, lost);
  check('抜けた番号だけを送り直す', lost.calls.length === 2 && same(allIds(lost.calls[1]), ['s8', 's9']) && a.out.missingIds.length === 0);
  const never = provider((q) => allIds(q).filter((id) => id !== 's3'));
  const b = await run(10, never);
  check('送り直しは 1 回だけ。残りは抜けとして返す', never.calls.length === 2 && same(b.out.missingIds, ['s3']));

  const billed = { model: OPUS_MODEL, usage: { inputTokens: 500, cacheCreationInputTokens: 500, cacheReadInputTokens: 0, outputTokens: 16000 } };
  const tooLong = provider((q) => (q.segments.length > 5 ? new AnthropicError('unusable', 'max', 200, null, billed) : allIds(q)));
  const c = await run(10, tooLong);
  check('使えない応答は半分に分けて送り直す', tooLong.calls.length === 3 && c.out.missingIds.length === 0);
  check('使えない応答の料金も数える', c.used.length === 3 && Math.abs(c.used[0].costUsd - 0.324) < 1e-9, String(c.used[0].costUsd));
  const bad = provider((q) => (allIds(q).includes('s0') ? new AnthropicError('unusable', 'refusal', 200, null, billed) : allIds(q)));
  const d = await run(10, bad);
  check('分けても使えなければ、その半分だけが抜け。それ以上は送らない', bad.calls.length === 3 && d.out.missingIds.length === 5 && d.out.error === null);

  const fatal = provider((q, call) => (call === 2 ? new AnthropicError('fatal', 'キーが違います', 401) : allIds(q)));
  const e = await run(120, fatal);
  check('失敗したら止め、それまでの訳は渡してある', fatal.calls.length === 2 && e.got.length === 50 && e.out.error === 'キーが違います' && e.out.missingIds.length === 70);

  const stop = new AbortController();
  const cancelled = provider((q, call) => {
    if (call === 2) {
      stop.abort();
      return new AnthropicError('transient', 'timeout');
    }
    return allIds(q);
  });
  const f = await run(120, cancelled, stop.signal);
  check('取り消したら続きを送らず、失敗とは扱わない', cancelled.calls.length === 2 && f.out.cancelled && f.out.error === null && f.got.length === 50);
}

console.log('\n--- 1 回分の反映');
{
  const m = meeting([seg('a', 'refined', { draftTranslation: '仮', refinedTranslation: '旧a', modelsUsed: { stt: 'st', draft: 'h', refine: 'o' } }), seg('b', 'error', { translationError: 'x' }), seg('c')]);
  applyTranslationBatch(m, { targetLanguage: 'ja', clearExisting: false, segments: [{ segmentId: 'b', result: { kind: 'translated', text: '訳b', model: OPUS_MODEL } }, { segmentId: 'zzz', result: { kind: 'skipped' } }] });
  const [a, b, c] = m.blocks.map((x) => x.segments[0]);
  check('訳を入れ、前の失敗を消す。ほかの発言は変えない', b.refinedTranslation === '訳b' && b.translationStatus === 'refined' && !('translationError' in b) && a.refinedTranslation === '旧a' && c.translationStatus === 'off');
  check('使ったモデルを残す', same(b.modelsUsed, { stt: 'scribe_v3', refine: OPUS_MODEL }));
  applyTranslationBatch(m, { targetLanguage: 'ko', clearExisting: true, segments: [{ segmentId: 'c', result: { kind: 'translated', text: '새', model: OPUS_MODEL } }, { segmentId: 'a', result: { kind: 'skipped' } }] });
  check('置き換えでは前の訳がすべて消え、翻訳先が変わる', m.targetLanguage === 'ko' && !a.refinedTranslation && !a.draftTranslation && a.translationStatus === 'skipped' && !b.refinedTranslation && b.translationStatus === 'off' && c.refinedTranslation === '새');
  applyTranslationBatch(m, { targetLanguage: 'ko', clearExisting: false, segments: [{ segmentId: 'b', result: { kind: 'failed', message: 'なし' } }] });
  applyTranslationBatch(m, { targetLanguage: 'fr', clearExisting: false, segments: [{ segmentId: 'b', result: { kind: 'failed', message: 'なし' } }] });
  check('失敗の印だけの回では、会議の翻訳先を変えない', m.targetLanguage === 'ko');
  check('訳せなかった発言に印を付ける', b.translationStatus === 'error' && b.translationError === 'なし' && b.originalText === 'text b');
}

console.log('\n--- SessionController');
{
  const stored = meeting([seg('a'), seg('b', 'draft_pending')]);
  let fail = false;
  const repo = {
    getSession: async () => structuredClone(stored),
    saveTranslations: async (_: string, batch: Parameters<SessionRepository['saveTranslations']>[1]) => {
      if (fail) throw new Error('disk');
      applyTranslationBatch(stored, batch);
    },
    updateUsage: async (_: string, u: MeetingSession['usage']) => {
      stored.usage = { ...u };
    },
    listSessions: async () => [],
  } as unknown as SessionRepository;
  let status: Error | null = null;
  const c = new SessionController(repo, (e) => (status = e));
  check('会議を表示していなければ対象外', c.beginTranslating() === null);
  await c.openSession('ses_1');
  const id = c.beginTranslating();
  check('履歴から開いた会議に書き込める', id === 'ses_1' && !c.hasPendingWrites());
  c.applyTranslations('ses_1', { targetLanguage: 'ja', clearExisting: false, segments: [{ segmentId: 'a', result: { kind: 'translated', text: '訳a', model: 'm' } }] });
  await c.flush();
  check('表示と保存の両方に入る', c.session?.blocks[0].segments[0].refinedTranslation === '訳a' && stored.blocks[0].segments[0].refinedTranslation === '訳a');
  fail = true;
  c.applyTranslations('ses_1', { targetLanguage: 'ja', clearExisting: false, segments: [{ segmentId: 'b', result: { kind: 'translated', text: '訳b', model: 'm' } }] });
  await c.flush();
  check('保存に失敗したら知らせ、訳を残す（離脱の確認の対象）', status !== null && c.hasPendingWrites() && c.session?.blocks[1].segments[0].refinedTranslation === '訳b');
  const reopened = await c.loadSession('ses_1');
  check('保存前でも、書き出し・開き直しに訳が入る', reopened?.blocks[1].segments[0].refinedTranslation === '訳b');
  fail = false;
  await c.flush();
  check('次の機会に保存できる', !c.hasPendingWrites() && stored.blocks[1].segments[0].refinedTranslation === '訳b' && status === null);
  stored.blocks[0].segments[0].translationStatus = 'draft_pending';
  await c.openSession('ses_1');
  check('登録した会議でも、中断された翻訳を「翻訳中」のまま残さない', c.session?.blocks[0].segments[0].translationStatus === 'error');
  c.startEphemeralSession('demo', 'ja');
  check('デモ・記録中は対象外', c.beginTranslating() === null);
  c.endLiveSession();
  check('終わったデモも対象外', c.beginTranslating() === null);
}

console.log('\n--- Claude・Gemini への送り方');
{
  const bodies: Record<string, unknown>[] = [];
  let mode: 'ok' | 'hang' | '503' = 'ok';
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    if (mode === 'hang') {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('x', 'AbortError'))));
    }
    if (mode === '503') return Promise.resolve(new Response('{}', { status: 503 }));
    const text = '<t id="1">いち</t>\n<t id="3">さん</t>';
    const json = url.includes('anthropic')
      ? { model: 'x', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } }
      : { modelVersion: 'x', candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } };
    return Promise.resolve(new Response(JSON.stringify(json), { status: 200 }));
  }) as typeof fetch;
  const params = (model: string, signal = new AbortController().signal): Params => ({ apiKey: 'k', model, segments: makeItems(3), targetLanguage: 'ja', keyterms: ['Vertalingo'], meetingContext: '', recentContext: [], signal });
  const claude = new AnthropicTranslationProvider();
  const gemini = new GeminiTranslationProvider();
  const r = await claude.translateBatch(params(OPUS_MODEL));
  check('番号で対応させ、ない番号は入れない', same(r.translationBySegmentId, { s0: 'いち', s2: 'さん' }));
  await claude.translateBatch(params(SONNET_MODEL));
  await claude.translateBatch(params(HAIKU_MODEL));
  check('Claude の effort は Opus medium・Sonnet high・Haiku medium。思考は切らない', same(bodies.map((b) => (b.output_config as { effort: string }).effort), ['medium', 'high', 'medium']) && bodies.every((b) => !('thinking' in b) && !('temperature' in b)) && same(bodies.map((b) => b.model), [OPUS_MODEL, SONNET_MODEL, HAIKU_MODEL]));
  check('用語集を渡し、仮訳の欄は出さない', JSON.stringify(bodies[0].system).includes('Vertalingo') && !JSON.stringify(bodies[0]).includes('<draft>'));
  bodies.length = 0;
  await gemini.translateBatch(params(GEMINI_REFINE_MODEL));
  await gemini.translateBatch(params(GEMINI_DRAFT_MODEL));
  const level = (b: Record<string, unknown>): string => (b.generationConfig as { thinkingConfig: { thinkingLevel: string } }).thinkingConfig.thinkingLevel;
  check('Gemini の思考は Hydrogen LOW・Flash-Lite MINIMAL', same(bodies.map(level), ['LOW', 'MINIMAL']));

  for (const [name, p, model] of [['Claude', claude, OPUS_MODEL], ['Gemini', gemini, GEMINI_REFINE_MODEL]] as const) {
    bodies.length = 0;
    mode = 'hang';
    const stop = new AbortController();
    const job = p.translateBatch(params(model, stop.signal)).then(() => 'ok', () => 'error');
    setTimeout(() => stop.abort(), 20);
    check(`${name}: 取り消すとすぐ止まり、送り直さない`, (await job) === 'error' && bodies.length === 1);
    bodies.length = 0;
    mode = '503';
    const stop2 = new AbortController();
    const t0 = Date.now();
    const job2 = p.translateBatch(params(model, stop2.signal)).then(() => 'ok', () => 'error');
    setTimeout(() => stop2.abort(), 50);
    check(`${name}: 混雑の再試行を待つあいだも取り消せる`, (await job2) === 'error' && bodies.length === 1 && Date.now() - t0 < 800);
    mode = 'ok';
  }
  globalThis.fetch = realFetch;
}

console.log('\n--- 料金の目安・設定');
{
  // 実測（docs/api_spec_verified.md §6.9）: 英語 50 発言・4,217 文字で Opus $0.058・Sonnet $0.029・Haiku $0.0015
  const items = Array.from({ length: 50 }, (_, i) => ({ ...makeItems(1)[0], segmentId: `s${i}`, originalText: 'x'.repeat(84) }));
  const near = (model: string, usd: number): boolean => Math.abs(estimateBatchCostUsd(items, model) / usd - 1) < 0.2;
  check('目安が実測の 2 割以内', near(OPUS_MODEL, 0.058) && near(SONNET_MODEL, 0.029) && near(HAIKU_MODEL, 0.0015), String([OPUS_MODEL, SONNET_MODEL, HAIKU_MODEL].map((m) => estimateBatchCostUsd(items, m).toFixed(4))));
  check('選べるモデルすべてに単価がある', BATCH_MODELS.every((m) => estimateBatchCostUsd(items, m.model) > 0));
  check('Claude の最初は Opus、Gemini の最初は Hydrogen', BATCH_MODELS.find((m) => m.provider === 'anthropic')?.model === OPUS_MODEL && BATCH_MODELS.find((m) => m.provider === 'gemini')?.model === GEMINI_REFINE_MODEL);
  check('前の版の設定にはモデルがない → 空', normalizeSettings({}).batchTranslationModel === '' && normalizeSettings({ batchTranslationModel: SONNET_MODEL }).batchTranslationModel === SONNET_MODEL);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exitCode = failed ? 1 : 0;
