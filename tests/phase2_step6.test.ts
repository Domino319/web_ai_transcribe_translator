// Phase 2 / Step 6-A（表示の言語: 仕組みと画面の英語化）の模擬テスト。docs/phase2_step6_plan.md §3-7
// - 英語の辞書: すべての文が空でなく、日本語の文字（ひらがな・カタカナ・漢字）を含まない（理由のある例外だけ除く）
// - 言語の決め方: ja-JP → 日本語、en-US・fr など → 英語、手動の値が優先
// - 設定: 表示の言語の読み込み（不正な値は auto）、翻訳先の初期値は保存された設定がないときだけ表示の言語に合わせる
// - Worker: 文を作らず種類だけを返す（src/ui/strings.ts を読み込まない）。古い版のタブのための error は英語の固定文
// - 画面（tokenClient）: 種類から文を選ぶ。再試行するかは今までどおり code で決める
// - 書き出し（MD）の見出しは表示の言語。JSON の形は変えない
// - デモ: 翻訳先が英語なら訳文が英語の台本。API を呼ばない（模擬のプロバイダー）
// - 辞書の外の日本語: src/ の画面の文言に残っていない（コメントは除く。残すものは理由を書いて除く）
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { MeetingSession } from '../src/types/contracts';
import { DUMMY_SCRIPT, DUMMY_SCRIPT_EN, demoScript } from '../src/mock/dummyScript';
import { MockTranslationProvider } from '../src/mock/mockTranslation';
import { createDefaultSettings, normalizeSettings, withUiLanguage } from '../src/settings/settingsStore';
import { resolveUiLanguage } from '../src/settings/uiLanguage';
import { toExportJson, toMarkdown } from '../src/storage/exporters';
import { fetchScribeToken, TokenError, tokenErrorMessage } from '../src/stt/tokenClient';
import { DICTIONARIES, LINKS, S, UI_LANG, type RichText } from '../src/ui/strings';
import worker from '../src/worker/index';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}

const ROOT = process.cwd();
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const JAPANESE = /[぀-ゟ゠-ヿ㐀-䶿一-鿿ｦ-ﾟ]/;
const EN = DICTIONARIES.en;
const JA = DICTIONARIES.ja;

// ---------------------------------------------------------------- 英語の辞書の点検

/** 辞書の値をすべて文字列にして集める（関数は仮の引数で呼ぶ: 数 → 文字列の順に試す） */
function collect(value: unknown, path: string, out: { path: string; text: string }[]): void {
  if (typeof value === 'string') {
    out.push({ path, text: value });
  } else if (typeof value === 'function') {
    const fn = value as (...args: unknown[]) => unknown;
    const tries: unknown[][] = [Array(fn.length).fill(1), Array(fn.length).fill('x'), Array(fn.length).fill(null)];
    let done = false;
    for (const args of tries) {
      try {
        collect(fn(...args), `${path}()`, out);
        done = true;
        break;
      } catch {
        // 次の引数で試す
      }
    }
    if (!done) out.push({ path: `${path}()`, text: '' });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => collect(v, `${path}[${i}]`, out));
  } else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value)) collect(v, path ? `${path}.${k}` : k, out);
  }
}

/** 英語の辞書で日本語を含めてよい所（理由つき） */
const EN_JAPANESE_ALLOWED: Readonly<Record<string, string>> = {
  // 日本語が読める人も見つけられるよう、ようこそ画面の切り替えの名前は両方の言語を並べる
  'uiLanguage.welcomeLabel': 'Language / 表示の言語',
};

const enTexts: { path: string; text: string }[] = [];
collect(EN, '', enTexts);
const jaTexts: { path: string; text: string }[] = [];
collect(JA, '', jaTexts);
check('英語の辞書: 文を集められた（点検の仕組みが動いている）', enTexts.length > 300, String(enTexts.length));
const empty = enTexts.filter((t) => t.text.trim() === '' && !/\(\)$/.test(t.path));
check('英語の辞書: 空の文がない', empty.length === 0, empty.map((t) => t.path).join(', '));
const emptyFn = enTexts.filter((t) => t.text === '' && /\(\)$/.test(t.path));
check('英語の辞書: 関数の文も空でない（仮の引数で呼べる）', emptyFn.length === 0, emptyFn.map((t) => t.path).join(', '));
const japaneseInEn = enTexts.filter((t) => JAPANESE.test(t.text) && EN_JAPANESE_ALLOWED[t.path] !== t.text);
check('英語の辞書: 日本語の文字を含まない（理由のある例外を除く）', japaneseInEn.length === 0, japaneseInEn.map((t) => `${t.path}: ${t.text}`).join(' | '));
const enKeys = (o: unknown, p = ''): string[] =>
  typeof o === 'object' && o !== null && !Array.isArray(o) ? Object.entries(o).flatMap(([k, v]) => [`${p}${k}`, ...enKeys(v, `${p}${k}.`)]) : [];
check('辞書: 日本語と英語の項目がそろっている（型でも確かめている）', JSON.stringify(enKeys(JA)) === JSON.stringify(enKeys(EN)));
check('辞書: 日本語の辞書も空の文がない', jaTexts.every((t) => t.text.trim() !== '' || /\(\)$/.test(t.path)));

// 規約・表示（CLAUDE.md §4-B）を英語の画面でも守る
const legal = read('docs/legal_drafts.md');
const prEn = /\*\*Ad\*\* (The next button is a referral link\.[^\r\n]+)/.exec(legal)?.[1] ?? '';
check('PR 表記（英語）: 印は Ad、文は docs/legal_drafts.md §3.1 の英文のとおり', EN.keyPanel.prLabel === 'Ad' && prEn !== '' && EN.keyPanel.prText === prEn, EN.keyPanel.prText);
check('紹介でないリンク（英語）: 紹介リンクでないことを書く', /not a referral link/.test(EN.keyPanel.homeLinkNote) && /not a referral link/.test(EN.keyPanel.apiKeysNote) && /not a referral link/.test(EN.settings.keys.apiKeysAfter));
check('紹介リンク（英語）: ボタンに紹介リンクと書く', /referral link/.test(EN.keyPanel.referralButton));
const allEn = enTexts.map((t) => t.text).join('\n');
check('英語の辞書: 「公式」「提携」「認定」と読める語を使わない', !/\b(official|officially|partner|partnered|partnership|certified|endorsed|approved by)\b/i.test(allEn));
const richHas = (r: RichText, href: string): boolean => r.some((p) => typeof p !== 'string' && p.href === href);
const richText = (r: RichText): string => r.map((p) => (typeof p === 'string' ? p : p.text)).join('');
const freeStep = EN.welcome.steps[0]?.body ?? [];
check(
  '無料（英語・ようこそ）: 時点・非商用・規約と料金ページへのリンク',
  /as of December 2026/.test(richText(freeStep)) && /non-commercial/.test(richText(freeStep)) && richHas(freeStep, LINKS.elevenLabsTerms) && richHas(freeStep, LINKS.elevenLabsPricing),
  richText(freeStep)
);
check(
  '無料（英語・キーの設定パネル）: 非商用の条件と規約へのリンク・時点と料金ページ',
  /non-commercial/.test(richText(EN.keyPanel.freeCondition)) && richHas(EN.keyPanel.freeCondition, LINKS.elevenLabsTerms) && /as of December 2026/.test(richText(EN.keyPanel.asOf)) && richHas(EN.keyPanel.asOf, LINKS.elevenLabsPricing)
);
check('無料（英語）: 規約にない解釈（仕事なら有料など）を書かない', !/\b(for work|business use requires|must pay|need a paid)\b/i.test(allEn));
check(
  'スマートフォン: 「過去の記録を見る・書き出す」と書かない（履歴は端末ごとで、スマートフォンでは常に空。2026-12-08 の決定）',
  !/過去の記録/.test(JA.ready.cannotRecord + JA.banners.unsupported) && !/past recordings|view .*history|export/i.test(EN.ready.cannotRecord + EN.banners.unsupported)
);
check('スマートフォン: 記録はパソコンの Chrome / Edge で、と書く', /パソコンの Chrome \/ Edge/.test(JA.ready.cannotRecord) && /Chrome or Edge on a computer/.test(EN.ready.cannotRecord));

// ---------------------------------------------------------------- 言語の決め方
check('言語: ja-JP → 日本語', resolveUiLanguage('auto', ['ja-JP', 'en-US']) === 'ja');
check('言語: ja → 日本語', resolveUiLanguage('auto', ['ja']) === 'ja');
check('言語: en-US → 英語', resolveUiLanguage('auto', ['en-US', 'ja']) === 'en');
check('言語: fr → 英語', resolveUiLanguage('auto', ['fr-FR']) === 'en');
check('言語: 一覧が空 → 英語', resolveUiLanguage('auto', []) === 'en');
check('言語: 手動の ja が優先（ブラウザが英語でも）', resolveUiLanguage('ja', ['en-US']) === 'ja');
check('言語: 手動の en が優先（ブラウザが日本語でも）', resolveUiLanguage('en', ['ja-JP']) === 'en');
check('言語: Node（模擬テスト）では日本語の辞書', UI_LANG === 'ja' && S === JA);

// ---------------------------------------------------------------- 設定
const saved = { ...createDefaultSettings(), ui: { displayMode: 'dual', fontSize: 'md' } };
check('設定: 表示の言語がない古い設定は auto', normalizeSettings(saved).ui.language === 'auto');
check('設定: 不正な値（fr）は auto', normalizeSettings({ ...saved, ui: { ...saved.ui, language: 'fr' } }).ui.language === 'auto');
check('設定: en は en のまま', normalizeSettings({ ...saved, ui: { ...saved.ui, language: 'en' } }).ui.language === 'en');
check('設定: 既定の表示の言語は auto', createDefaultSettings().ui.language === 'auto');
check('設定: 初めて開いた英語の画面では翻訳先の初期値が en', createDefaultSettings('en').targetLanguage === 'en');
check('設定: 初めて開いた日本語の画面では翻訳先の初期値が ja', createDefaultSettings('ja').targetLanguage === 'ja');
check(
  '設定: すでに使っている人の翻訳先は変えない（保存された値のまま。翻訳先がない古い設定は ja）',
  normalizeSettings({ ...saved, targetLanguage: 'de' }).targetLanguage === 'de' && normalizeSettings({ ui: {} }).targetLanguage === 'ja'
);
// Step 6-A の監査 W-1: 初めて開いたときにようこそ画面で選んだ表示の言語に、翻訳先も合わせる
const firstEn = createDefaultSettings('en');
const toJa = withUiLanguage(firstEn, 'ja', true, ['en-US']);
check('W-1: 初めて開いた英語のブラウザで「日本語」を選ぶと、翻訳先も ja', toJa.ui.language === 'ja' && toJa.targetLanguage === 'ja', toJa.targetLanguage);
const toEn = withUiLanguage(createDefaultSettings('ja'), 'en', true, ['ja-JP']);
check('W-1: 初めて開いた日本語のブラウザで English を選ぶと、翻訳先も en', toEn.ui.language === 'en' && toEn.targetLanguage === 'en', toEn.targetLanguage);
check('W-1: 初めて開いたときに auto を選ぶと、翻訳先はブラウザの言語', withUiLanguage(createDefaultSettings('ja'), 'auto', true, ['en-GB']).targetLanguage === 'en');
const kept = withUiLanguage({ ...createDefaultSettings('en'), targetLanguage: 'de' }, 'ja', false, ['en-US']);
check('W-1: 保存した設定がある人は、言語を変えても翻訳先は変えない', kept.ui.language === 'ja' && kept.targetLanguage === 'de', kept.targetLanguage);

// ---------------------------------------------------------------- Worker（文を作らない）
const workerSrc = read('src/worker/index.ts');
check('Worker: src/ui/strings.ts を読み込まない（Step 1 の再監査 N-a）', !/from ['"][^'"]*ui\/strings['"]/.test(workerSrc));
check('Worker: ソースに日本語の文がない（コメントを除く）', !JAPANESE.test(stripComments(workerSrc)));
const API_KEY = 'sk_' + 'c'.repeat(48);
const realFetch = globalThis.fetch;
const callWorker = async (upstream: (() => Promise<Response>) | null, headers: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> => {
  globalThis.fetch = upstream ?? (async () => new Response('{}'));
  try {
    const req = new Request('http://localhost/api/elevenlabs/token', { method: 'POST', headers });
    const env = { ASSETS: { fetch: async () => new Response('') }, TOKEN_LIMITER: { limit: async () => ({ success: true }) } } as unknown as Parameters<typeof worker.fetch>[1];
    const res = await worker.fetch(req as Parameters<typeof worker.fetch>[0], env, {} as Parameters<typeof worker.fetch>[2]);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  } finally {
    globalThis.fetch = realFetch;
  }
};
const jsonRes = (status: number, body: unknown) => async (): Promise<Response> => new Response(JSON.stringify(body), { status });
const cases = [
  { name: 'キーなし', call: () => callWorker(null, {}), code: 'MISSING_API_KEY', detail: undefined, upstreamStatus: undefined },
  { name: 'キーの ID', call: () => callWorker(jsonRes(400, { detail: { status: 'api_key_id_used_as_api_key' } }), { 'X-ElevenLabs-Api-Key': API_KEY }), code: 'UPSTREAM_AUTH_FAILED', detail: 'KEY_ID_USED_AS_KEY', upstreamStatus: undefined },
  { name: 'キーの拒否', call: () => callWorker(jsonRes(401, {}), { 'X-ElevenLabs-Api-Key': API_KEY }), code: 'UPSTREAM_AUTH_FAILED', detail: undefined, upstreamStatus: 401 },
  { name: '上流の HTTP エラー', call: () => callWorker(jsonRes(500, {}), { 'X-ElevenLabs-Api-Key': API_KEY }), code: 'UPSTREAM_ERROR', detail: undefined, upstreamStatus: 500 },
  { name: '上流に届かない', call: () => callWorker(async () => { throw new Error('down'); }, { 'X-ElevenLabs-Api-Key': API_KEY }), code: 'UPSTREAM_ERROR', detail: 'UPSTREAM_UNREACHABLE', upstreamStatus: undefined },
  { name: 'トークンなし', call: () => callWorker(jsonRes(200, {}), { 'X-ElevenLabs-Api-Key': API_KEY }), code: 'UPSTREAM_ERROR', detail: 'UPSTREAM_NO_TOKEN', upstreamStatus: undefined },
] as const;
for (const c of cases) {
  const r = await c.call();
  const text = JSON.stringify(r.body);
  check(
    `Worker（${c.name}）: code・detail・upstreamStatus だけを返す`,
    r.body.code === c.code && r.body.detail === c.detail && r.body.upstreamStatus === c.upstreamStatus,
    text
  );
  check(
    `Worker（${c.name}）: 古い版のタブ向けの error は英語の固定文（日本語・キーを含まない）`,
    typeof r.body.error === 'string' && r.body.error !== '' && !JAPANESE.test(r.body.error) && !text.includes(API_KEY),
    text
  );
}

// ---------------------------------------------------------------- 画面（tokenClient）: 種類から文を選ぶ
const clientError = async (status: number, body: unknown): Promise<TokenError | null> => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
  try {
    await fetchScribeToken(API_KEY);
    return null;
  } catch (e) {
    return e instanceof TokenError ? e : null;
  } finally {
    globalThis.fetch = realFetch;
  }
};
const keyId = await clientError(401, { code: 'UPSTREAM_AUTH_FAILED', detail: 'KEY_ID_USED_AS_KEY', error: 'x' });
check('画面: キーの ID は辞書の文・致命的', keyId?.message === S.token.keyIdUsedAsKey && keyId.fatal === true, keyId?.message);
const rejected = await clientError(401, { code: 'UPSTREAM_AUTH_FAILED', upstreamStatus: 403, error: 'x' });
check('画面: キーの拒否は HTTP の番号つきの文・致命的', rejected?.message === S.token.authFailed(403) && rejected.fatal === true, rejected?.message);
const oldWorker = await clientError(502, { code: 'UPSTREAM_ERROR', error: 'ElevenLabs に接続できませんでした。' });
check('画面: 古い版の Worker（detail なし・日本語の error）でも code から文を選ぶ・再試行', oldWorker?.message === S.token.upstreamFailed(null) && oldWorker.fatal === false, oldWorker?.message);
const unknownCode = await clientError(500, { code: 'SOMETHING_NEW', error: 'x' });
check('画面: 知らない code は HTTP の番号つきの文・再試行', unknownCode?.message === S.token.failed(500) && unknownCode.fatal === false, unknownCode?.message);
check(
  '画面: 英語の辞書でも種類ごとに文を選べる',
  EN.token.keyIdUsedAsKey.includes('sk_') && tokenErrorMessage({ code: 'RATE_LIMITED', detail: null, upstreamStatus: null }) === S.token.rateLimited
);

// ---------------------------------------------------------------- 書き出し
const session: MeetingSession = {
  sessionId: 's1',
  title: 'T',
  createdAtMs: Date.UTC(2026, 11, 8, 1, 2),
  updatedAtMs: Date.UTC(2026, 11, 8, 2, 3),
  targetLanguage: 'en',
  blocks: [
    {
      blockId: 'b1',
      sessionId: 's1',
      speakerId: 'speaker_0',
      startedAtMs: 0,
      updatedAtMs: 0,
      segments: [{ segmentId: 'g1', timestampMs: 0, speakerId: 'speaker_0', detectedLanguage: 'ja', originalText: 'こんにちは', refinedTranslation: 'Hello', translationStatus: 'refined' }],
    },
  ],
  usage: { sttAudioSeconds: 0, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0 },
};
const mdEn = toMarkdown(session, EN.exportMd);
const mdJa = toMarkdown(session);
check('書き出し（英語）: 見出し・項目名が英語', /- Started: /.test(mdEn) && /- Last updated: /.test(mdEn) && /- Lines: 1/.test(mdEn) && /- Translated into: en/.test(mdEn), mdEn);
check('書き出し（英語）: 項目名に日本語を含まない（発言の本文を除く）', !JAPANESE.test(mdEn.replace('こんにちは', '')));
check('書き出し（日本語）: 今までどおり', /- 開始: /.test(mdJa) && /- 発言数: 1/.test(mdJa) && /- 翻訳先言語: en/.test(mdJa));
check('書き出し: 発言の行の形は言語で変えない', mdEn.split('\n').filter((l) => l.startsWith('[')).join() === mdJa.split('\n').filter((l) => l.startsWith('[')).join());
const json = toExportJson(session);
check('書き出し（JSON）: 形は変えない', JSON.stringify(Object.keys(json)) === JSON.stringify(['schemaVersion', 'exportedAtIso', 'session']) && json.schemaVersion === '1.0');

// ---------------------------------------------------------------- デモ（翻訳先が英語）
check('デモ: 翻訳先が en なら英語の台本、ja なら今までの台本', demoScript('en') === DUMMY_SCRIPT_EN && demoScript('ja') === DUMMY_SCRIPT);
check('デモ（英語）: どの行にも英語の訳文がある', DUMMY_SCRIPT_EN.every((l) => l.translations?.en?.draft && l.translations.en.refined));
check('デモ（英語）: 訳文に日本語を含まない', DUMMY_SCRIPT_EN.every((l) => !JAPANESE.test(`${l.translations?.en?.draft} ${l.translations?.en?.refined}`)));
const nonEnglish = DUMMY_SCRIPT_EN.filter((l) => l.language !== 'en').length;
check('デモ（英語）: 原文は多言語で、英語以外の発言が大半（翻訳を見せる）', nonEnglish >= DUMMY_SCRIPT_EN.length - 2 && new Set(DUMMY_SCRIPT_EN.map((l) => l.language)).size >= 4, `${nonEnglish}/${DUMMY_SCRIPT_EN.length}`);
const provider = new MockTranslationProvider(() => 1000);
const zh = DUMMY_SCRIPT_EN.find((l) => l.language === 'zh');
const zhLine = zh?.text ?? '';
const draft = await provider.translateDraft({ apiKey: '', text: zhLine, sourceLanguage: 'zh', targetLanguage: 'en', keyterms: [], meetingContext: '', recentContext: [] });
check('デモ（英語）: 両方の台本にある中国語の発言も、英語の訳文を返す', draft.translatedText === zh?.translations?.en?.draft, draft.translatedText);
const draftJa = await provider.translateDraft({ apiKey: '', text: zhLine, sourceLanguage: 'zh', targetLanguage: 'ja', keyterms: [], meetingContext: '', recentContext: [] });
check('デモ（日本語）: 同じ発言で翻訳先が ja なら今までどおり日本語', JAPANESE.test(draftJa.translatedText), draftJa.translatedText);

// ---------------------------------------------------------------- Step 6-B: 規約・ポリシーの英語版
const ATTRIBUTION_TEXT = 'ElevenLabs and the ElevenLabs logo are registered trademarks or trademarks of ElevenLabs, Inc. Used with permission. Vertalingo is not sponsored by, endorsed by, or affiliated with ElevenLabs except as an independent participant in the ElevenLabs Creator Affiliate Program.';
const count = (html: string, re: RegExp): number => (html.match(re) ?? []).length;
// canonical・hreflang は自分のドメインの URL を示すだけで、ファイルは読み込まない
const withoutSelfUrls = (html: string): string => html.replace(/<link rel="(canonical|alternate)"[^>]*href="https:\/\/vertalingo\.com\/[^"]*"[^>]*>/g, '');
const externalHrefs = (html: string): string[] => [...withoutSelfUrls(html).matchAll(/href="(https?:[^"]*)"/g)].map((m) => m[1] ?? '').sort();
for (const [page, jaPath, enPath, other] of [
  ['terms', 'public/terms.html', 'public/en/terms.html', 'privacy'],
  ['privacy', 'public/privacy.html', 'public/en/privacy.html', 'terms'],
] as const) {
  const ja = read(jaPath);
  const en = read(enPath);
  const enBody = en.replace(/<!--[\s\S]*?-->/g, '');
  check(`6-B ${page}: 英語のページ（lang="en"）`, en.includes('<html lang="en">'));
  check(`6-B ${page}: 日本語版が正本と書く`, /The Japanese version is the authoritative text; if the two differ, the Japanese version prevails\./.test(en));
  check(`6-B ${page}: 英語版 → 日本語版のリンク`, en.includes(`href="/${page}" hreflang="ja"`) && en.includes(`<link rel="alternate" hreflang="ja" href="https://vertalingo.com/${page}" />`));
  check(`6-B ${page}: 日本語版 → 英語版のリンク`, ja.includes(`href="/en/${page}" hreflang="en"`) && ja.includes(`<link rel="alternate" hreflang="en" href="https://vertalingo.com/en/${page}" />`));
  check(`6-B ${page}: 正規の URL（canonical）は、それぞれ自分自身の 1 つだけ`, count(ja, /rel="canonical"/g) === 1 && count(en, /rel="canonical"/g) === 1 && ja.includes(`<link rel="canonical" href="https://vertalingo.com/${page}" />`) && en.includes(`<link rel="canonical" href="https://vertalingo.com/en/${page}" />`));
  check(`6-B ${page}: もう一方の英語版のページへのリンク`, en.includes(`href="/en/${other}"`));
  check(`6-B ${page}: 見出し・項目・表の行の数が日本語版と同じ（訳し漏れがない）`,
    ['<h2>', '<li>', '<tr>', '<p'].every((t) => count(ja, new RegExp(t, 'g')) + (t === '<p' ? 1 : 0) === count(en, new RegExp(t, 'g'))),
    ['<h2>', '<li>', '<tr>', '<p'].map((t) => `${t} ${count(ja, new RegExp(t, 'g'))}/${count(en, new RegExp(t, 'g'))}`).join(', '));
  check(`6-B ${page}: 外部へのリンク先が日本語版と同じ`, JSON.stringify(externalHrefs(ja)) === JSON.stringify(externalHrefs(en)), JSON.stringify(externalHrefs(en)));
  check(`6-B ${page}: 外部のリンクは新しいタブで、参照元を渡さない`, [...en.matchAll(/<a [^>]*href="https?:[^"]*"[^>]*>/g)].every((m) => m[0].includes('target="_blank"') && m[0].includes('rel="noopener noreferrer"')));
  check(`6-B ${page}: インラインのスクリプト・スタイルがなく、外部のファイルを読まない（CSP で動く）`, !/<script|<style|\sstyle="/.test(en) && !/<(link|script|img)[^>]+(href|src)="https?:/.test(withoutSelfUrls(en)));
  check(`6-B ${page}: 商標の帰属表示（英文のまま）`, en.includes(ATTRIBUTION_TEXT));
  const withoutAttribution = enBody.replace(ATTRIBUTION_TEXT, '');
  check(`6-B ${page}: 「公式」「提携」「認定」と読める語がない（§4-B-5）`, !/\b(official|partner|partnership|certified|endorsed|approved)\b/i.test(withoutAttribution));
  check(`6-B ${page}: 日本語は日本語版へのリンクの「日本語」だけ`, !JAPANESE.test(withoutAttribution.replace('>日本語</a>', '></a>')));
  check(`6-B ${page}: 問い合わせ先は GitHub の Issues・制定日は日本語版と同じ`, en.includes('/issues') && ja.includes('制定: 2026年12月8日') && en.includes('Established: December 8, 2026'));
}
const termsEn = read('public/en/terms.html');
check('6-B 利用規約: 無料プランの記載に、非商用の事実・時点・規約へのリンク（§4-B-6）', termsEn.includes('non-commercial') && termsEn.includes('as of December 2026') && termsEn.includes('https://elevenlabs.io/terms-of-use'));
check('6-B 利用規約: ライセンスを付けない（All rights reserved）', termsEn.includes('All rights reserved'));
const art8En = /Article 8 \(Limitation of liability\)<\/h2>([\s\S]*?)<h2>/.exec(termsEn)?.[1] ?? '';
check('6-B 利用規約 第 8 条: 故意・重過失は制限せず、軽過失に限って範囲を限る', art8En.includes('intentional misconduct or gross negligence') && art8En.includes('Only where such damage is caused by the Operator’s minor negligence') && !/not (be )?liable/i.test(art8En), art8En);
const privacyEn = read('public/en/privacy.html');
check('6-B プライバシーポリシー: 送信先と運営者のサーバー、IP の回数の制限、Cookie、PartnerStack', ['ElevenLabs, Inc.', 'Anthropic, PBC', 'Cloudflare', 'IP address you connect from is used to limit', 'does not use cookies or tracking', 'PartnerStack'].every((t) => privacyEn.includes(t)));
check('6-B プライバシーポリシー: 紹介リンクの印は英語の画面と同じ Ad', privacyEn.includes('marked “Ad”') && EN.keyPanel.prLabel === 'Ad');
check('6-B プライバシーポリシー: 消し方のボタン名が英語の画面と同じ', [EN.settings.keys.clear, EN.history.delete, EN.settings.data.deleteAll].every((t) => privacyEn.includes(`“${t}”`)));
check('ページの題名: 先頭はアプリ名・index.html は日本語の題名と同じ', [JA, EN].every((d) => d.pageTitle.startsWith(`${d.appName} — `)) && read('index.html').includes(`<title>${JA.pageTitle}</title>`));
check('6-B アプリ: 英語の画面の規約へのリンクは英語版', EN.legal.termsHref === '/en/terms' && EN.legal.privacyHref === '/en/privacy' && !/Japanese/.test(EN.legal.terms + EN.legal.privacy));
check('6-B アプリ: 日本語の画面の規約へのリンクは日本語版のまま', JA.legal.termsHref === '/terms' && JA.legal.privacyHref === '/privacy');
check('6-B CSP: 英語版のページにも効く（_headers の /*）', /^\/\*\s*$/m.test(read('public/_headers')));

// ---------------------------------------------------------------- 辞書の外の日本語（機械的な点検）

/** コメントを空白にする（文字列の中の // などは残す） */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') j++;
        j++;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
const walk = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((f) => {
    const p = `${dir}/${f}`;
    return statSync(join(ROOT, p)).isDirectory() ? walk(p) : [p];
  });

/** 辞書の外で日本語を残してよいファイル・文（理由つき） */
const SCAN_SKIP_FILES: Readonly<Record<string, string>> = {
  'src/ui/strings.ts': '文言の辞書そのもの',
  'src/mock/dummyScript.ts': 'デモの会話の台本（会議の原文と訳文。多言語であることがデモの中身）',
};
const SCAN_ALLOWED_LINES: readonly RegExp[] = [
  // 翻訳先の言語の選択肢は、各言語での名前（表示の言語によらず同じ）
  /\['ja', '日本語 \(ja\)'\]/,
  /\['zh', '中文 \(zh\)'\]/,
];
const leftovers: string[] = [];
for (const file of walk('src').filter((f) => f.endsWith('.ts') && !SCAN_SKIP_FILES[f])) {
  stripComments(read(file))
    .split('\n')
    .forEach((line, i) => {
      if (JAPANESE.test(line) && !SCAN_ALLOWED_LINES.some((re) => re.test(line))) leftovers.push(`${file}:${i + 1}: ${line.trim().slice(0, 80)}`);
    });
}
check('辞書の外の日本語: src/ の画面の文言に残っていない（コメント・辞書・デモの台本・言語の名前を除く）', leftovers.length === 0, leftovers.join(' | '));
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const htmlLeft = html.split('\n').filter((l) => JAPANESE.test(l) && !/<meta name="description"/.test(l) && l.trim() !== `<title>${JA.pageTitle}</title>`);
check('辞書の外の日本語: index.html は meta description（日英を並べる）と、起動時に入れ直す題名だけ', htmlLeft.length === 0, htmlLeft.join(' | '));
check('index.html: meta description は日本語と英語の両方', /<meta name="description" content="[^"]*[぀-ヿ][^"]*Live, speaker-by-speaker transcription/.test(read('index.html')));

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
