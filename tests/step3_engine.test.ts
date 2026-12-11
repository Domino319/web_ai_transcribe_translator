/** Step 3: TranslationEngine の模擬テスト（実時間。プロバイダーは模擬） */
import type { AppSettings, TranslationProviderAdapter, UtteranceSegment, SessionUsageMetrics } from '../src/types/contracts';
import { createDefaultSettings } from '../src/settings/settingsStore';
import { TranslationEngine, BATCH_IDLE_MS, FATAL_PAUSE_MS } from '../src/translation/translationEngine';
import { AnthropicError, HAIKU_MODEL, OPUS_MODEL } from '../src/translation/anthropicClient';
import type { SegmentTranslationPatch } from '../src/storage/sessionBlocks';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}

type DraftP = Parameters<TranslationProviderAdapter['translateDraft']>[0];
type RefineP = Parameters<TranslationProviderAdapter['refineSegments']>[0];

class FakeProvider implements TranslationProviderAdapter {
  readonly models = { draft: HAIKU_MODEL, refine: OPUS_MODEL };
  draftCalls: DraftP[] = [];
  refineCalls: RefineP[] = [];
  draftDelay: (text: string) => number = () => 20;
  draftFail: (text: string) => Error | null = () => null;
  refineFail: Error | null = null;
  refineDrop = new Set<string>();
  async translateDraft(p: DraftP) {
    this.draftCalls.push(p);
    await sleep(this.draftDelay(p.text));
    const f = this.draftFail(p.text);
    if (f) throw f;
    return { translatedText: `D(${p.text})`, model: HAIKU_MODEL, inputTokens: 1000, outputTokens: 100, cacheReadTokens: 500 };
  }
  async refineSegments(p: RefineP) {
    this.refineCalls.push(p);
    await sleep(20);
    if (this.refineFail) throw this.refineFail;
    const refinedBySegmentId: Record<string, string> = {};
    for (const s of p.segments) if (!this.refineDrop.has(s.originalText)) refinedBySegmentId[s.segmentId] = `R(${s.originalText})`;
    return { refinedBySegmentId, model: OPUS_MODEL, inputTokens: 2000, outputTokens: 200, cacheReadTokens: 1000 };
  }
}

interface Rig {
  engine: TranslationEngine;
  prov: FakeProvider;
  settings: AppSettings;
  state: Map<string, SegmentTranslationPatch>;
  usage: SessionUsageMetrics;
  draftErr: Array<string>;
  refineErr: Array<string>;
  commit: (id: string, speaker: string, text: string, lang?: string, translate?: boolean) => void;
}
function rig(mode: AppSettings['translationMode'] = 'haiku_opus'): Rig {
  const settings = createDefaultSettings();
  settings.translationMode = mode;
  settings.apiKeys.anthropicApiKey = 'KEY1';
  const prov = new FakeProvider();
  const state = new Map<string, SegmentTranslationPatch>();
  const usage: SessionUsageMetrics = { sttAudioSeconds: 0, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 };
  const draftErr: Array<string> = [];
  const refineErr: Array<string> = [];
  const r: Rig = {
    prov,
    settings,
    state,
    usage,
    draftErr,
    refineErr,
    engine: new TranslationEngine(prov, () => r.settings, {
      patch: (id, p) => state.set(id, { ...(state.get(id) ?? {}), ...p }),
      addUsage: (d) => {
        for (const k of Object.keys(d) as Array<keyof SessionUsageMetrics>) usage[k] += d[k] ?? 0;
      },
      onDraftError: (m) => draftErr.push(m),
      onRefineError: (m) => refineErr.push(m),
    }),
    commit: (id, speaker, text, lang = 'en', translate = true) => {
      const seg: UtteranceSegment = { segmentId: id, timestampMs: Date.now(), speakerId: speaker, detectedLanguage: lang, originalText: text, translationStatus: translate ? 'draft_pending' : 'off', modelsUsed: { stt: 'scribe_v3_live' } };
      r.engine.onCommitted(seg, translate);
    },
  };
  return r;
}
const LONG = (n: number) => `this is a long english sentence number ${n}`;
const st = (r: Rig, id: string) => r.state.get(id)?.translationStatus;

async function main(): Promise<void> {
  // 1. Haiku 単段: 長文でも精製しない
  {
    const r = rig('haiku_only');
    r.commit('a', 's0', LONG(1));
    await sleep(100);
    check('Haiku 単段: draft_ready・Opus を呼ばない', st(r, 'a') === 'draft_ready' && r.state.get('a')?.draftTranslation === `D(${LONG(1)})` && r.prov.refineCalls.length === 0);
    check('Haiku 単段: modelsUsed', JSON.stringify(r.state.get('a')?.modelsUsed) === JSON.stringify({ stt: 'scribe_v3_live', draft: HAIKU_MODEL }));
  }
  // 2. 短文フィルタ
  {
    const r = rig();
    r.commit('a', 's0', 'Yeah, sure.');
    r.commit('b', 's0', 'はい、なるほど', 'ja');
    await sleep(100);
    r.engine.flush();
    await sleep(100);
    check('短文フィルタ: 英語 5 語未満・日本語 15 文字未満は Opus に送らない', st(r, 'a') === 'draft_ready' && st(r, 'b') === 'draft_ready' && r.prov.refineCalls.length === 0);
  }
  // 3. ターン集約: 話者交代で送る
  {
    const r = rig();
    r.commit('a', 's0', LONG(1));
    r.commit('b', 's0', LONG(2));
    await sleep(100);
    check('ターン集約: 同じ話者の間は精製を待つ（refining）', st(r, 'a') === 'refining' && st(r, 'b') === 'refining' && r.prov.refineCalls.length === 0);
    r.commit('c', 's1', 'ok', 'en', true);
    await sleep(100);
    check('ターン集約: 話者交代で 2 件まとめて 1 回送る', r.prov.refineCalls.length === 1 && r.prov.refineCalls[0].segments.map((s) => s.segmentId).join() === 'a,b');
    check('ターン集約: refined になる', st(r, 'a') === 'refined' && r.state.get('b')?.refinedTranslation === `R(${LONG(2)})`);
    check('精製: modelsUsed に draft・refine', JSON.stringify(r.state.get('a')?.modelsUsed) === JSON.stringify({ stt: 'scribe_v3_live', draft: HAIKU_MODEL, refine: OPUS_MODEL }));
  }
  // 4. 上限件数で送る
  {
    const r = rig();
    r.settings.opusRefinement.maxSentencesPerBatch = 3;
    for (let i = 0; i < 4; i++) r.commit(`s${i}`, 's0', LONG(i));
    await sleep(150);
    check('上限 3 件で送る（4 件目は待つ）', r.prov.refineCalls.length === 1 && r.prov.refineCalls[0].segments.length === 3 && st(r, 's3') === 'refining');
    r.engine.flush();
    await sleep(100);
    check('停止（flush）で残りを送る', r.prov.refineCalls.length === 2 && st(r, 's3') === 'refined');
  }
  // 5. 仮訳が発言順と逆に終わっても、発言順で送る
  {
    const r = rig();
    r.prov.draftDelay = (t) => (t === LONG(1) ? 150 : 10);
    r.commit('a', 's0', LONG(1));
    r.commit('b', 's0', LONG(2));
    await sleep(250);
    r.engine.flush();
    await sleep(100);
    check('発言順で送る', r.prov.refineCalls.length === 1 && r.prov.refineCalls[0].segments.map((s) => s.segmentId).join() === 'a,b');
  }
  // 6. 仮訳の間に話者が交代した → 仮訳後すぐ送る
  {
    const r = rig();
    r.prov.draftDelay = () => 100;
    r.commit('a', 's0', LONG(1));
    r.commit('b', 's1', 'hm', 'en', false);
    await sleep(200);
    check('仮訳の完了前に話者交代 → 仮訳後すぐ送る', r.prov.refineCalls.length === 1 && st(r, 'a') === 'refined');
  }
  // 7. 新しい発言がなければ BATCH_IDLE_MS で送る
  {
    const r = rig();
    r.commit('a', 's0', LONG(1));
    await sleep(BATCH_IDLE_MS - 500);
    const before = r.prov.refineCalls.length;
    await sleep(800);
    check(`無発言 ${BATCH_IDLE_MS}ms で送る`, before === 0 && r.prov.refineCalls.length === 1);
  }
  // 8. 仮訳の失敗（transient）: error・警告・次は送る・成功で警告解除
  {
    const r = rig('haiku_only');
    r.prov.draftFail = (t) => (t === LONG(1) ? new AnthropicError('transient', 'レート制限') : null);
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    check('仮訳の失敗は error・説明つき', st(r, 'a') === 'error' && r.state.get('a')?.translationError === 'レート制限');
    check('一時的な失敗の後も次の発言は送る・警告は成功で消さない', st(r, 'b') === 'draft_ready' && r.draftErr.join('|') === 'レート制限');
  }
  // 9. fatal: 以降は API を呼ばない・キーを変えると再開
  {
    const r = rig('haiku_only');
    r.prov.draftFail = () => new AnthropicError('fatal', 'Anthropic API キーが無効です');
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    check('fatal の後は API を呼ばずに error', r.prov.draftCalls.length === 1 && st(r, 'b') === 'error' && (r.state.get('b')?.translationError ?? '').includes('一時停止中'));
    check('表示: fatal の発言の説明は「1 分ごとに確認しています」（キーの変更は促さない）', r.state.get('b')?.translationError === '翻訳を一時停止中（Anthropic API キーが無効です）。1 分ごとに確認しています', r.state.get('b')?.translationError);
    check('表示: fatal のバナーに「翻訳を止めています（1 分ごとに確認）」', r.draftErr.length === 1 && r.draftErr[0] === 'Anthropic API キーが無効です。翻訳を止めています（1 分ごとに確認）', r.draftErr.join(' | '));
    r.settings = { ...r.settings, apiKeys: { ...r.settings.apiKeys, anthropicApiKey: 'KEY2' } };
    r.prov.draftFail = () => null;
    r.commit('c', 's0', LONG(3));
    await sleep(80);
    check('キーを変えると再開', r.prov.draftCalls.length === 2 && st(r, 'c') === 'draft_ready');
  }
  // 9b. fatal: キーを変えなくても FATAL_PAUSE_MS たてば再開し、それより前は止まったまま（時計を進めて確かめる）
  {
    const r = rig('haiku_only');
    const realNow = Date.now;
    let offset = 0;
    Date.now = () => realNow() + offset;
    try {
      r.prov.draftFail = () => new AnthropicError('fatal', 'Anthropic API キーが無効です');
      r.commit('a', 's0', LONG(1));
      await sleep(80);
      r.prov.draftFail = () => null;
      offset = FATAL_PAUSE_MS - 1000;
      r.commit('b', 's0', LONG(2));
      await sleep(80);
      check('fatal: FATAL_PAUSE_MS より前は止まったまま', r.prov.draftCalls.length === 1 && st(r, 'b') === 'error');
      offset = FATAL_PAUSE_MS + 1000;
      r.commit('c', 's0', LONG(3));
      await sleep(80);
      check('fatal: FATAL_PAUSE_MS たてば同じキーで再開', FATAL_PAUSE_MS === 60_000 && r.prov.draftCalls.length === 2 && st(r, 'c') === 'draft_ready');
    } finally {
      Date.now = realNow;
    }
  }
  // 10. 精製の失敗: 仮訳を残して draft_ready
  {
    const r = rig();
    r.prov.refineFail = new AnthropicError('transient', '過負荷');
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    const s = r.state.get('a');
    check('精製の失敗は仮訳で確定（draft_ready・訳文あり・説明つき）', s?.translationStatus === 'draft_ready' && s.draftTranslation === `D(${LONG(1)})` && (s.translationError ?? '').includes('過負荷') && r.refineErr[0] === '過負荷');
  }
  // 11. 精製結果の欠け
  {
    const r = rig();
    r.prov.refineDrop.add(LONG(2));
    r.commit('a', 's0', LONG(1));
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    check('精製結果に欠けた発言は仮訳のまま', st(r, 'a') === 'refined' && st(r, 'b') === 'draft_ready');
  }
  // 12. 順番待ち中に翻訳 OFF → 送らない
  {
    const r = rig('haiku_only');
    r.prov.draftDelay = () => 100;
    for (let i = 0; i < 5; i++) r.commit(`x${i}`, 's0', LONG(i)); // 上限 3 件まで同時、残りは順番待ち
    r.settings = { ...r.settings, translationMode: 'off' };
    await sleep(400);
    check('順番待ちの間に OFF → 送らず off', r.prov.draftCalls.length === 3 && st(r, 'x3') === 'off' && st(r, 'x4') === 'off');
  }
  // 13. 精製待ちの間に Haiku 単段へ → 精製しない
  {
    const r = rig();
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.settings = { ...r.settings, translationMode: 'haiku_only' };
    r.engine.flush();
    await sleep(80);
    check('精製待ちの間に Haiku 単段へ → 精製しない', r.prov.refineCalls.length === 0 && st(r, 'a') === 'draft_ready');
  }
  // 14. 文脈: 精製には直近 contextWindowBlocks ブロック、翻訳しない発言も含む
  {
    const r = rig();
    r.settings.opusRefinement.contextWindowBlocks = 2;
    r.commit('p1', 's1', 'first block', 'ja', false);
    r.commit('p2', 's2', 'second block', 'ja', false);
    r.commit('p3', 's3', 'third block', 'ja', false);
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    const ctx = r.prov.refineCalls[0].recentContext.map((c) => c.original).join('|');
    check('精製の文脈は直近 2 ブロック', ctx === 'second block|third block', ctx);
    const dctx = r.prov.draftCalls[0].recentContext.map((c) => c.original).join('|');
    check('仮訳の文脈は直近 3 発言', dctx === 'first block|second block|third block', dctx);
  }
  // 15. 使用量と推定コスト
  {
    const r = rig();
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    const expected = (1000 * 0.1 + 100 * 0.5 + 500 * 0.01) / 1e6 + (2000 * 4 + 200 * 20 + 1000 * 0.2) / 1e6;
    check('使用量: Haiku 入力はキャッシュ読み込みを含む合計', r.usage.haikuInputTokens === 1500 && r.usage.haikuOutputTokens === 100);
    check('使用量: Opus 入力・読み込み・出力', r.usage.opusInputTokens === 2000 && r.usage.opusCacheReadTokens === 1000 && r.usage.opusOutputTokens === 200);
    check('推定コスト', Math.abs(r.usage.estimatedCostUsd - expected) < 1e-12, `${r.usage.estimatedCostUsd}`);
  }
  // 16. 同時実行の上限（仮訳 3）
  {
    const r = rig('haiku_only');
    let inflight = 0;
    let peak = 0;
    r.prov.draftDelay = () => {
      inflight++;
      peak = Math.max(peak, inflight);
      setTimeout(() => inflight--, 49);
      return 50;
    };
    for (let i = 0; i < 8; i++) r.commit(`c${i}`, 's0', LONG(i));
    await sleep(400);
    check('仮訳の同時実行は 3 まで・全件終わる', peak === 3 && [...Array(8).keys()].every((i) => st(r, `c${i}`) === 'draft_ready'), `peak=${peak}`);
  }
  // 17. プロバイダーが例外以外で壊れても外へ投げない
  {
    const r = rig('haiku_only');
    r.prov.draftFail = () => new TypeError('boom');
    let threw = false;
    try {
      r.commit('a', 's0', LONG(1));
    } catch {
      threw = true;
    }
    await sleep(80);
    check('想定外の例外も外へ投げず error', !threw && st(r, 'a') === 'error');
  }
  // ---- Step 3 監査対応の回帰テスト
  const segsOf = (r: Rig) => r.prov.refineCalls.map((c) => c.segments.map((x) => x.segmentId).join(','));
  // W-1(a): A1 → B1 → A2、A1 の仮訳が A2 の確定・仮訳より後に完了 → A1 と A2 を別々に精製
  {
    const r = rig();
    r.prov.draftDelay = (t) => (t === LONG(1) ? 300 : 20);
    r.commit('a1', 'A', LONG(1));
    await sleep(50);
    r.commit('b1', 'B', 'No.');
    await sleep(50);
    r.commit('a2', 'A', LONG(2));
    await sleep(500);
    r.engine.flush();
    await sleep(80);
    const calls = segsOf(r);
    check('W-1: 割り込みをまたいでまとめない（a1 と a2 は別の精製）', calls.length === 2 && calls.includes('a1') && calls.includes('a2'), calls.join(' / '));
    const a2call = r.prov.refineCalls.find((c) => c.segments[0].segmentId === 'a2');
    check('W-1: a2 の精製の文脈に B1 が入る', (a2call?.recentContext ?? []).some((c) => c.speakerId === 'B'), JSON.stringify(a2call?.recentContext.map((c) => c.speakerId)));
    check('W-1: a1・a2 とも refined', st(r, 'a1') === 'refined' && st(r, 'a2') === 'refined');
  }
  // W-1(b): seq が途中に入る（割り込みなし）: A1・A2・A3 で A2 の仮訳が最後 → 3 件を 1 回で発言順に
  {
    const r = rig();
    r.prov.draftDelay = (t) => (t === LONG(2) ? 200 : 20);
    r.commit('a1', 'A', LONG(1));
    r.commit('a2', 'A', LONG(2));
    r.commit('a3', 'A', LONG(3));
    await sleep(300);
    r.engine.flush();
    await sleep(80);
    check('W-1: 途中に入る seq（割り込みなし）は 1 回にまとめ、発言順', segsOf(r).join(' / ') === 'a1,a2,a3', segsOf(r).join(' / '));
  }
  // W-1(c): seq が途中に入る（割り込みあり）: A1・A2・B・A3 で A2 の仮訳が最後
  {
    const r = rig();
    r.prov.draftDelay = (t) => (t === LONG(2) ? 200 : 20);
    r.commit('a1', 'A', LONG(1));
    r.commit('a2', 'A', LONG(2));
    r.commit('b', 'B', 'hm', 'en', false);
    r.commit('a3', 'A', LONG(3));
    await sleep(300);
    r.engine.flush();
    await sleep(80);
    const calls = segsOf(r);
    const crosses = calls.some((c) => c.includes('a3') && (c.includes('a1') || c.includes('a2')));
    check('W-1: 割り込みの前後を 1 回にまとめない（途中に入る seq）', !crosses && calls.length >= 2 && ['a1', 'a2', 'a3'].every((id) => st(r, id) === 'refined'), calls.join(' / '));
  }
  // W-1(d): 割り込みのない A1・A2 はこれまでどおりまとめる（仮訳が逆順に完了しても）
  {
    const r = rig();
    r.prov.draftDelay = (t) => (t === LONG(1) ? 150 : 10);
    r.commit('a1', 'A', LONG(1));
    r.commit('a2', 'A', LONG(2));
    await sleep(250);
    r.engine.flush();
    await sleep(80);
    check('W-1: 同じ話者だけなら 1 回にまとめる', segsOf(r).join(' / ') === 'a1,a2');
  }
  // W-2: retry-after のない 429 → FATAL_PAUSE_MS 一時停止・キーを変えると再開
  {
    const r = rig('haiku_only');
    r.prov.draftFail = () => new AnthropicError('transient', 'レート制限', 429, 'rate_limit_error', null, { retryAfterMs: null });
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    const msg = r.state.get('b')?.translationError ?? '';
    check('W-2: 429（retry-after なし）の後は API を呼ばずに error・一時停止の説明', r.prov.draftCalls.length === 1 && st(r, 'b') === 'error' && msg.includes('一時停止中'), msg);
    const spendNote = '支出上限に達した可能性があります。解除されるまで翻訳は止まります（1 分ごとに確認）。上限は Anthropic のコンソールで確認できます';
    check('表示: retry-after なしの 429 は、発言の説明に支出上限の可能性（キーの変更は促さない）', msg.includes(spendNote) && !msg.includes('キー'), msg);
    check('表示: 同じ説明をバナーにも出す（1 回だけ）', r.draftErr.length === 1 && r.draftErr[0] === `レート制限。${spendNote}` && !r.draftErr[0].includes('キー'), r.draftErr.join(' | '));
    r.settings = { ...r.settings, apiKeys: { ...r.settings.apiKeys, anthropicApiKey: 'KEY2' } };
    r.prov.draftFail = () => null;
    r.commit('c', 's0', LONG(3));
    await sleep(80);
    check('W-2: キーを変えると再開', r.prov.draftCalls.length === 2 && st(r, 'c') === 'draft_ready');
  }
  // W-2: retry-after つきの 429 → その時間だけ止める
  {
    const r = rig('haiku_only');
    r.prov.draftFail = () => new AnthropicError('transient', 'レート制限', 429, 'rate_limit_error', null, { retryAfterMs: 300 });
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.prov.draftFail = () => null;
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    const m2 = r.state.get('b')?.translationError ?? '';
    check('W-2: retry-after の間は呼ばない', r.prov.draftCalls.length === 1 && st(r, 'b') === 'error', m2);
    check('表示: retry-after ありの 429 は「○秒後に自動で再開します」（キーの変更は促さない）', m2 === '翻訳を一時停止中（レート制限）。1 秒後に自動で再開します' && r.draftErr[0] === 'レート制限。1 秒後に自動で再開します', `${m2} | ${r.draftErr.join(' | ')}`);
    await sleep(300);
    r.commit('c', 's0', LONG(3));
    await sleep(80);
    check('W-2: retry-after が過ぎたら再開', r.prov.draftCalls.length === 2 && st(r, 'c') === 'draft_ready');
  }
  // W-2: 精製の 429 でも止まる（仮訳も止まる）
  {
    const r = rig();
    r.prov.refineFail = new AnthropicError('transient', 'レート制限', 429, 'rate_limit_error', null, { retryAfterMs: null });
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    check('W-2: 精製の 429 の後は仮訳も呼ばない', r.prov.draftCalls.length === 1 && st(r, 'a') === 'draft_ready' && st(r, 'b') === 'error');
    check('表示: 精製の 429 もバナーに支出上限の可能性', (r.refineErr[0] ?? '').includes('支出上限に達した可能性'), r.refineErr.join(' | '));
  }
  // W-3: unusable の課金分を足す（仮訳・精製）。billed のない失敗は足さない
  {
    const r = rig('haiku_only');
    const billedUsage = { inputTokens: 1000, cacheCreationInputTokens: 200, cacheReadInputTokens: 500, outputTokens: 100 };
    r.prov.draftFail = (t) =>
      t === LONG(1)
        ? new AnthropicError('unusable', '空', null, null, { model: HAIKU_MODEL, usage: billedUsage })
        : new AnthropicError('transient', '過負荷', 529);
    r.commit('a', 's0', LONG(1));
    r.commit('b', 's0', LONG(2));
    await sleep(80);
    const expected = (1200 * 0.1 + 100 * 0.5 + 500 * 0.01) / 1e6;
    check('W-3: 仮訳の unusable の使用量（入力はキャッシュ書き込み・読み込み込み）を 1 回だけ足す', r.usage.haikuInputTokens === 1700 && r.usage.haikuOutputTokens === 100 && Math.abs(r.usage.estimatedCostUsd - expected) < 1e-12, JSON.stringify(r.usage));
    check('W-3: 仮訳の unusable は error のまま', st(r, 'a') === 'error' && st(r, 'b') === 'error');
  }
  {
    const r = rig();
    r.prov.refineFail = new AnthropicError('unusable', '途切れ', 200, null, { model: OPUS_MODEL, usage: { inputTokens: 3000, cacheCreationInputTokens: 400, cacheReadInputTokens: 1000, outputTokens: 8192 } });
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    const before = r.usage.estimatedCostUsd;
    r.engine.flush();
    await sleep(80);
    const delta = r.usage.estimatedCostUsd - before;
    // 入力 3400（3000＋書き込み 400）× $4 ＋ 読み込み 1000 × $0.2 ＋ 出力 8192 × $20（/MTok）
    check('W-3: 精製の max_tokens の使用量を Opus に足す（入力・読み込み・出力を分ける。約 $0.1776）', r.usage.opusInputTokens === 3400 && r.usage.opusCacheReadTokens === 1000 && r.usage.opusOutputTokens === 8192 && Math.abs(delta - 0.17764) < 1e-9 && st(r, 'a') === 'draft_ready', `${delta}`);
  }
  // N-3: 応答の model が要求と違う文字列でも、要求したモデルの料金
  {
    const r = rig();
    const origD = r.prov.translateDraft.bind(r.prov);
    const origR = r.prov.refineSegments.bind(r.prov);
    r.prov.translateDraft = async (p) => ({ ...(await origD(p)), model: 'claude-haiku-5-5-x' });
    r.prov.refineSegments = async (p) => ({ ...(await origR(p)), model: 'claude-opus-5-5-x' });
    r.commit('a', 's0', LONG(1));
    await sleep(80);
    r.engine.flush();
    await sleep(80);
    const expected = (1000 * 0.1 + 100 * 0.5 + 500 * 0.01) / 1e6 + (2000 * 4 + 200 * 20 + 1000 * 0.2) / 1e6;
    check('N-3: 要求したモデルの料金で引く', Math.abs(r.usage.estimatedCostUsd - expected) < 1e-12, `${r.usage.estimatedCostUsd}`);
    check('N-3: modelsUsed は応答の model のまま', r.state.get('a')?.modelsUsed?.refine === 'claude-opus-5-5-x' && r.state.get('a')?.modelsUsed?.draft === 'claude-haiku-5-5-x');
  }
  console.log(failed ? `\n${failed} FAIL` : '\nALL PASS');
}
process.on('exit', () => {
  // npm test で失敗を検出できるように（FAIL があれば終了コード 1）
  if (failed) process.exitCode = 1;
});
process.on('unhandledRejection', (e) => {
  failed++;
  console.log('FAIL unhandledRejection', e);
});
void main();
