/** Phase 2 / Step 7-C: ブラウザ内蔵翻訳（Chrome の Translator API）の模擬テスト（globalThis.Translator を偽物にする） */
import { readFileSync } from 'node:fs';
import type { AppSettings, SessionUsageMetrics, TranslationProviderAdapter, UtteranceSegment } from '../src/types/contracts';
import { BROWSER_TRANSLATOR_MODEL, BrowserTranslationProvider, toTranslatorLanguage, type TranslatorPair } from '../src/translation/browserTranslationProvider';
import { isBrowserTranslationSupported } from '../src/translation/browserSupport';
import { TranslationApiError } from '../src/translation/translationError';
import { TranslationEngine } from '../src/translation/translationEngine';
import { HAIKU_MODEL, OPUS_MODEL } from '../src/translation/anthropicClient';
import {
  createDefaultSettings,
  effectiveTranslationMode,
  hasAnyTranslationKey,
  hasTranslationKey,
  isTranslationEffective,
  normalizeSettings,
  translationApiKey,
  usableTranslationProvider,
} from '../src/settings/settingsStore';
import { S } from '../src/ui/strings';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ---- 偽物の Translator ----
interface FakeState {
  /** ダウンロード済み（create にクリックが要らない）組み合わせ */
  installed: Set<string>;
  /** 対応しない組み合わせ */
  unsupported: Set<string>;
  /** いまクリックの中か（create の条件） */
  activation: boolean;
  creates: string[];
  translates: Array<{ pair: string; text: string }>;
  failTranslate: string | null;
  failCreate: string | null;
}
const st: FakeState = { installed: new Set(), unsupported: new Set(['en>xx']), activation: false, creates: [], translates: [], failTranslate: null, failCreate: null };
const named = (name: string, message = name): Error => Object.assign(new Error(message), { name });
const fakeTranslator = {
  async availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<string> {
    const k = `${o.sourceLanguage}>${o.targetLanguage}`;
    if (st.unsupported.has(k)) return 'unavailable';
    return st.installed.has(k) ? 'available' : 'downloadable';
  },
  create(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: { addEventListener: (t: string, l: (e: { loaded: number }) => void) => void }) => void }) {
    const k = `${o.sourceLanguage}>${o.targetLanguage}`;
    // クリックの扱いは create を呼んだ瞬間に判定する（Chrome の動きに合わせる）
    const allowed = st.installed.has(k) || st.activation;
    st.creates.push(k);
    let progress: ((e: { loaded: number }) => void) | null = null;
    o.monitor?.({ addEventListener: (_t, l) => (progress = l) });
    return (async () => {
      await sleep(5);
      if (st.unsupported.has(k)) throw named('NotSupportedError');
      if (!allowed) throw named('NotAllowedError', 'Requires a user gesture');
      if (st.failCreate) throw named('NetworkError', st.failCreate);
      progress?.({ loaded: 0.5 });
      progress?.({ loaded: 1 });
      st.installed.add(k);
      return {
        async translate(text: string): Promise<string> {
          st.translates.push({ pair: k, text });
          if (st.failTranslate) throw named(st.failTranslate);
          return ` [${k}] ${text} `;
        },
      };
    })();
  },
};
const g = globalThis as { Translator?: unknown };

const draftParams = (text: string, sourceLanguage = 'en', targetLanguage = 'ja') => ({
  apiKey: '',
  text,
  sourceLanguage,
  targetLanguage,
  keyterms: ['Vertalingo'],
  meetingContext: '定例',
  recentContext: [],
});
async function expectError(p: Promise<unknown>): Promise<TranslationApiError | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof TranslationApiError ? e : null;
  }
}

async function main(): Promise<void> {
  // 1. 使える環境か
  delete g.Translator;
  check('Translator がなければ使えない環境', !isBrowserTranslationSupported());
  const base = createDefaultSettings();
  const br: AppSettings = { ...base, translationMode: 'haiku_opus', translationProvider: 'browser' };
  check('使えない環境でブラウザ内蔵を選んでいても翻訳しない', !hasTranslationKey(br) && !isTranslationEffective(br));
  {
    const p = new BrowserTranslationProvider();
    const e = await expectError(p.translateDraft(draftParams('Hello there everyone.')));
    check('使えない環境で呼ばれたら fatal（翻訳だけを止める）', e?.kind === 'fatal' && e.message === S.browserTranslation.unsupported);
  }
  g.Translator = fakeTranslator;
  check('Translator があれば使える環境', isBrowserTranslationSupported());
  check('ブラウザ内蔵はキーなしで翻訳できる', hasTranslationKey(br) && isTranslationEffective(br) && translationApiKey(br) === '');
  check('ブラウザ内蔵はキーのある方式に数えない', !hasAnyTranslationKey(br));
  check('仕上げありを選んでいても、実際は仮訳のみ', effectiveTranslationMode(br) === 'haiku_only' && effectiveTranslationMode({ ...br, translationProvider: 'gemini' }) === 'haiku_opus');
  check('保存された browser を読める', normalizeSettings({ translationProvider: 'browser' }).translationProvider === 'browser');
  const gmOnly: AppSettings = { ...base, apiKeys: { ...base.apiKeys, geminiApiKey: 'AQ.x' } };
  check('方式の自動の切り替え: Claude を選んで Gemini のキーだけなら Gemini', usableTranslationProvider(gmOnly, 'anthropic') === 'gemini');
  check('方式の自動の切り替え: ブラウザ内蔵が使えるなら、選んだまま', usableTranslationProvider(gmOnly, 'browser') === 'browser');
  delete g.Translator;
  check('方式の自動の切り替え: ブラウザ内蔵が使えず Gemini のキーがあれば Gemini', usableTranslationProvider(gmOnly, 'browser') === 'gemini');
  g.Translator = fakeTranslator;

  // 2. 言語のコード
  check('言語のコード: unknown・空は訳さない', toTranslatorLanguage('unknown') === null && toTranslatorLanguage('') === null);
  check('言語のコード: ノルウェー語（nb・nn）は no', toTranslatorLanguage('nb') === 'no' && toTranslatorLanguage('nn') === 'no');
  check('言語のコード: ほかはそのまま（小文字）', toTranslatorLanguage('JA') === 'ja');

  // 3. 仮訳: 準備が要る組み合わせ → ボタン → 訳す
  {
    const p = new BrowserTranslationProvider();
    check('仕上げの段はない（models.refine は null）', p.models.refine === null && p.models.draft === BROWSER_TRANSLATOR_MODEL);
    const notified: TranslatorPair[][] = [];
    p.onPendingChange((pairs) => notified.push(pairs));
    const createsAtStart = st.creates.length;
    let e = await expectError(p.translateDraft(draftParams('Hello there everyone.')));
    check('言語のデータがないとき、create を呼ばずに準備が要ると知らせる（自動でダウンロードしない）', st.creates.length === createsAtStart);
    check('言語のデータがないとき、準備が要ると知らせる（unusable・止めない）', e?.kind === 'unusable' && e.message === S.browserTranslation.needsPreparation('en', 'ja'), e?.message);
    check('準備が要る組み合わせを 1 回知らせる', notified.length === 1 && notified[0][0].sourceLanguage === 'en' && notified[0][0].targetLanguage === 'ja');
    const createsBefore = st.creates.length;
    e = await expectError(p.translateDraft(draftParams('Second line here.')));
    check('準備を待つ間は create をくり返さない', e?.kind === 'unusable' && st.creates.length === createsBefore && notified.length === 1);
    // ボタン（クリックの中）
    st.activation = true;
    const progress: number[] = [];
    const job = p.prepare((x) => progress.push(x));
    st.activation = false; // create はクリックの中で同期的に呼び始めている
    const res = await job;
    check('準備: クリックの中で create を呼んでダウンロードする', res.ready.length === 1 && res.failed.length === 0 && p.pendingPairs.length === 0, JSON.stringify(res));
    check('準備: 進み具合を伝える', progress.includes(1), JSON.stringify(progress));
    check('準備のあと、知らせる組み合わせは空', notified.length === 2 && notified[1].length === 0);
    const d = await p.translateDraft(draftParams('Hello there everyone.'));
    check('準備のあとは訳す（前後の空白を落とす・費用 0）', d.translatedText === '[en>ja] Hello there everyone.' && d.inputTokens === 0 && d.outputTokens === 0 && d.model === BROWSER_TRANSLATOR_MODEL, d.translatedText);
    const n = st.creates.length;
    await p.translateDraft(draftParams('Again.'));
    check('同じ組み合わせの Translator は使い回す', st.creates.length === n);
    check('用語集・会議の説明は渡せない（原文だけを訳す）', st.translates.at(-1)?.text === 'Again.');
  }
  // 4. 対応しない組み合わせ・言語が不明・長すぎる・失敗
  {
    const p = new BrowserTranslationProvider();
    let e = await expectError(p.translateDraft(draftParams('Hello there.', 'en', 'xx')));
    check('対応しない組み合わせは unusable（理由つき）', e?.kind === 'unusable' && e.message === S.browserTranslation.unsupportedPair('en', 'xx'));
    e = await expectError(p.translateDraft(draftParams('Hello there.', 'unknown', 'ja')));
    check('言語が判定できない発言は訳さない', e?.kind === 'unusable' && e.message === S.browserTranslation.unknownLanguage);
    st.failTranslate = 'QuotaExceededError';
    e = await expectError(p.translateDraft(draftParams('very long')));
    check('入力の上限を超えたら unusable（長すぎる）', e?.kind === 'unusable' && e.message === S.browserTranslation.tooLong);
    st.failTranslate = 'UnknownError';
    e = await expectError(p.translateDraft(draftParams('x y z')));
    check('ほかの失敗は transient', e?.kind === 'transient');
    st.failTranslate = null;
    const er = await expectError(p.refineSegments({} as Parameters<TranslationProviderAdapter['refineSegments']>[0]));
    check('仕上げを呼ばれても投げるだけ', er?.kind === 'unusable');
  }
  // 5. 準備の失敗は、もう一度押せる
  {
    const p = new BrowserTranslationProvider();
    await expectError(p.translateDraft(draftParams('Bonjour à tous.', 'fr', 'ja')));
    st.activation = true;
    st.failCreate = 'download failed';
    const job = p.prepare();
    st.activation = false;
    const r1 = await job;
    check('準備の失敗: 理由を返し、準備が要るまま', r1.failed.length === 1 && r1.failed[0].message === 'download failed' && p.pendingPairs.length === 1);
    st.failCreate = null;
    st.activation = true;
    const job2 = p.prepare();
    st.activation = false;
    const r2 = await job2;
    check('準備の失敗のあと、もう一度押せば準備できる', r2.ready.length === 1 && p.pendingPairs.length === 0);
  }
  // 5b. 準備で「対応しない」と言われた組み合わせは、準備待ちから外す（ボタンを出し続けない）
  {
    const p = new BrowserTranslationProvider();
    await expectError(p.translateDraft(draftParams('Guten Morgen zusammen.', 'de', 'ja')));
    check('準備待ちに入る（de → ja）', p.pendingPairs.length === 1);
    st.unsupported.add('de>ja');
    st.activation = true;
    const job = p.prepare();
    st.activation = false;
    const r = await job;
    st.unsupported.delete('de>ja');
    check('準備で NotSupportedError: 準備待ちから外し、理由（対応しない組み合わせ）を返す', p.pendingPairs.length === 0 && r.failed.length === 1 && r.failed[0].message === S.browserTranslation.unsupportedPair('de', 'ja'), JSON.stringify(r));
  }

  // 6. エンジン: 仕上げの段がない方式は仮訳で確定。費用 0
  {
    st.installed.add('en>ja');
    const browser = new BrowserTranslationProvider();
    const refineCalls: string[] = [];
    const claude: TranslationProviderAdapter = {
      models: { draft: HAIKU_MODEL, refine: OPUS_MODEL },
      translateDraft: async (p) => ({ translatedText: `C(${p.text})`, model: HAIKU_MODEL, inputTokens: 10, outputTokens: 1, cacheReadTokens: 0 }),
      refineSegments: async (p) => {
        refineCalls.push(p.segments.map((x) => x.segmentId).join());
        return { refinedBySegmentId: Object.fromEntries(p.segments.map((x) => [x.segmentId, `R(${x.originalText})`])), model: OPUS_MODEL, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
      },
    };
    const box = { settings: { ...br, apiKeys: { ...br.apiKeys, anthropicApiKey: 'sk-ant' } } as AppSettings };
    const patches = new Map<string, { status?: string; draft?: string }>();
    const usage: SessionUsageMetrics = { sttAudioSeconds: 0, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 };
    const engine = new TranslationEngine((s) => (s.translationProvider === 'browser' ? browser : claude), () => box.settings, {
      patch: (id, p) => patches.set(id, { ...(patches.get(id) ?? {}), ...(p.translationStatus ? { status: p.translationStatus } : {}), ...(p.draftTranslation ? { draft: p.draftTranslation } : {}) }),
      addUsage: (d) => {
        for (const k of Object.keys(d) as Array<keyof SessionUsageMetrics>) usage[k] += d[k] ?? 0;
      },
      onDraftError: () => undefined,
      onRefineError: () => undefined,
    });
    let n = 0;
    const commit = (text: string, speaker = 'speaker_0'): string => {
      const id = `s${++n}`;
      const seg: UtteranceSegment = { segmentId: id, timestampMs: Date.now(), speakerId: speaker, detectedLanguage: 'en', originalText: text, translationStatus: 'draft_pending', modelsUsed: { stt: 'scribe_v3_live' } };
      engine.onCommitted(seg, true);
      return id;
    };
    const a = commit('This is a long enough english sentence for refinement.');
    await sleep(50);
    engine.flush();
    await sleep(50);
    check('エンジン: ブラウザ内蔵は仕上げありでも仮訳で確定（refining にしない）', patches.get(a)?.status === 'draft_ready' && refineCalls.length === 0, JSON.stringify(patches.get(a)));
    check('エンジン: ブラウザ内蔵の費用は 0', usage.estimatedCostUsd === 0 && usage.haikuInputTokens === 0);
  }
  {
    // 精製を待つ間にブラウザ内蔵へ切り替えたら、仕上げを呼ばない
    const browser = new BrowserTranslationProvider();
    const refineCalls: string[] = [];
    const claude: TranslationProviderAdapter = {
      models: { draft: HAIKU_MODEL, refine: OPUS_MODEL },
      translateDraft: async (p) => ({ translatedText: `C(${p.text})`, model: HAIKU_MODEL, inputTokens: 10, outputTokens: 1, cacheReadTokens: 0 }),
      refineSegments: async (p) => {
        refineCalls.push(p.segments.map((x) => x.segmentId).join());
        return { refinedBySegmentId: {}, model: OPUS_MODEL, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 };
      },
    };
    const box = { settings: { ...base, translationMode: 'haiku_opus', translationProvider: 'anthropic', apiKeys: { ...base.apiKeys, anthropicApiKey: 'sk-ant' } } as AppSettings };
    const patches = new Map<string, string>();
    const engine = new TranslationEngine((s) => (s.translationProvider === 'browser' ? browser : claude), () => box.settings, {
      patch: (id, p) => {
        if (p.translationStatus) patches.set(id, p.translationStatus);
      },
      addUsage: () => undefined,
      onDraftError: () => undefined,
      onRefineError: () => undefined,
    });
    const seg: UtteranceSegment = { segmentId: 'x1', timestampMs: Date.now(), speakerId: 'speaker_0', detectedLanguage: 'en', originalText: 'This is a long enough english sentence for refinement.', translationStatus: 'draft_pending', modelsUsed: { stt: 'scribe_v3_live' } };
    engine.onCommitted(seg, true);
    await sleep(30);
    check('エンジン: Claude の仮訳のあと精製待ち', patches.get('x1') === 'refining');
    box.settings = { ...box.settings, translationProvider: 'browser' };
    engine.flush();
    await sleep(30);
    check('エンジン: 精製待ちの間にブラウザ内蔵へ切り替えたら、仕上げを呼ばず仮訳で確定', refineCalls.length === 0 && patches.get('x1') === 'draft_ready');
  }

  // 7. 送信先・法務
  const headers = readFileSync('public/_headers', 'utf8');
  check('CSP: ブラウザ内蔵翻訳で送信先は増えない（Google の Translator 用の宛先を足していない）', !/connect-src[^;]*(translate|chrome)/i.test(headers));
  for (const [path, words] of [
    ['public/privacy.html', ['ブラウザ内蔵', 'https://developer.chrome.com/docs/ai/get-started', 'ブラウザ内蔵翻訳を追加']],
    ['public/en/privacy.html', ['Built into the browser', 'https://developer.chrome.com/docs/ai/get-started', 'added browser translation']],
    ['public/terms.html', ['ブラウザの翻訳の機能']],
    ['public/en/terms.html', ['the browser’s translation feature']],
  ] as const) {
    const html = readFileSync(path, 'utf8');
    check(`${path}: ブラウザ内蔵翻訳を書いた`, words.every((w) => html.includes(w)));
  }
  check('設定: 使えないブラウザでの理由に時点', S.settings.translation.providerUnsupported.includes('2026'));
}

process.on('exit', () => {
  if (failed) process.exitCode = 1;
});
void main();
