/** Phase 2 / Step 1: デモの会話を保存しないこと（CLAUDE.md §4-C-3）と、キーの形の案内の模擬テスト */
import type { AppSettings, MeetingSession, SessionRepository, TranslationProviderAdapter, UtteranceSegment } from '../src/types/contracts';
import { SessionController } from '../src/app/sessionController';
import { demoSettings, demoTargetLanguage, translationSettingsReader } from '../src/mock/mockTranslation';
import { createDefaultSettings, effectiveDisplayMode, isTranslationEffective, withoutHiddenTranslation } from '../src/settings/settingsStore';
import { TranslationEngine } from '../src/translation/translationEngine';
import { looksLikeElevenLabsKey } from '../src/ui/keyPanel';
import { ATTRIBUTION, ELEVENLABS_REFERRAL_URL, LINKS, S } from '../src/ui/strings';
import worker from '../src/worker/index';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}

/** 呼ばれたメソッドを数えるだけのリポジトリ（保存の呼び出しが 1 つもないことを確かめる） */
const calls: string[] = [];
const repo: SessionRepository = {
  createSession: async (title, targetLanguage) => {
    calls.push('createSession');
    const now = Date.now();
    return {
      sessionId: 'ses_stored',
      title,
      createdAtMs: now,
      updatedAtMs: now,
      targetLanguage,
      blocks: [],
      usage: {
        sttAudioSeconds: 0,
        haikuInputTokens: 0,
        haikuOutputTokens: 0,
        opusInputTokens: 0,
        opusCacheReadTokens: 0,
        opusOutputTokens: 0,
        estimatedCostUsd: 0,
      },
    } satisfies MeetingSession;
  },
  appendCommittedSegment: async () => {
    calls.push('appendCommittedSegment');
    throw new Error('not used');
  },
  updateSegmentTranslation: async () => {
    calls.push('updateSegmentTranslation');
  },
  updateUsage: async () => {
    calls.push('updateUsage');
  },
  getSession: async () => {
    calls.push('getSession');
    return null;
  },
  listSessions: async () => {
    calls.push('listSessions');
    return [];
  },
  deleteSession: async () => {
    calls.push('deleteSession');
  },
  updateTitle: async () => {
    calls.push('updateTitle');
  },
  addPause: async () => {
    calls.push('addPause');
  },
  renameSpeaker: async () => {
    calls.push('renameSpeaker');
  },
};

const segment = (id: string, speakerId: string, text: string): UtteranceSegment => ({
  segmentId: id,
  timestampMs: Date.now(),
  speakerId,
  detectedLanguage: 'en',
  originalText: text,
  translationStatus: 'draft_pending',
});

const controller = new SessionController(repo, () => undefined);
const session = controller.startEphemeralSession(S.demo.sessionTitle, 'ja');
check('デモの会議は live・保存しない会議として始まる', controller.mode === 'live' && controller.isEphemeral);
controller.commitSegment(segment('s1', 'speaker_0', 'Hello'));
controller.commitSegment(segment('s2', 'speaker_1', 'Hi'));
controller.patchTranslation(session.sessionId, 's1', { draftTranslation: 'こんにちは', translationStatus: 'refining' });
controller.updateUsage(session.sessionId, { ...session.usage, haikuInputTokens: 10 });
check('デモの発言は画面には出る', controller.session?.blocks.length === 2);
check('デモの翻訳も画面には出る', controller.session?.blocks[0]?.segments[0]?.draftTranslation === 'こんにちは');
controller.endLiveSession();
await controller.flush();
check('デモの会議は終わっても保存しない会議のまま閲覧', controller.mode === 'viewing' && controller.isEphemeral);
check('デモで IndexedDB に一切書き込まない', calls.length === 0, calls.join(','));
check('デモの後に未保存データが残らない（離脱の確認が出ない）', !controller.hasPendingWrites());

// デモの後の本物の記録は、これまでどおり保存する
await controller.startLiveSession('会議', 'ja');
check('本物の記録は保存しない会議ではない', !controller.isEphemeral);
check('本物の記録は IndexedDB に会議を作る', calls.includes('createSession'));
controller.close();

check('sk_ で始まるキーは形が合う', looksLikeElevenLabsKey('sk_abc') && looksLikeElevenLabsKey('  sk_abc  '));
check('キーの ID（sk_ で始まらない）は案内を出す', !looksLikeElevenLabsKey('abcd1234') && !looksLikeElevenLabsKey(''));

// 表記の決まり（CLAUDE.md §4-B）
const all = JSON.stringify(S);
check('「公式」「提携」「認定」と読める言葉を使わない', !/公式|提携|認定/.test(all));
check('「無料」の記載に非商用の事実と規約へのリンクがある', all.includes('非商用') && all.includes('https://elevenlabs.io/terms-of-use'));

/**
 * S の文言を、画面に出るひとまとまりごとの文字列にする。リンクは「text<href>」の形で残す。
 * リンクを含む配列（RichText）は 1 つにつなぎ、文字列だけの配列は要素ごとに分ける。関数（エラーの文）は除く
 */
function texts(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) {
    const isLink = (x: unknown): x is { text: string; href: string } => typeof x === 'object' && x !== null && 'href' in x;
    if (v.some(isLink) && v.every((x) => typeof x === 'string' || isLink(x))) {
      return [v.map((x) => (typeof x === 'string' ? x : `${x.text}<${x.href}>`)).join('')];
    }
    return v.flatMap(texts);
  }
  if (typeof v === 'object' && v !== null) return Object.values(v).flatMap(texts);
  return [];
}
/** 文に分ける（「。」で区切る。括弧（）の中の「。」では区切らない） */
function sentences(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of text) {
    cur += c;
    if (c === '（') depth++;
    else if (c === '）') depth = Math.max(0, depth - 1);
    else if (c === '。' && depth === 0) {
      out.push(cur);
      cur = '';
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const priced = texts(S).flatMap(sentences).filter((x) => x.includes('約 2.5 時間') || x.includes('$'));
const undated = priced.filter((x) => !x.includes('2026 年 12 月時点') || !x.includes(`<${LINKS.elevenLabsPricing}>`));
check('料金・無料枠の文には、同じ文に時点と料金ページへのリンクがある', priced.length >= 3 && undated.length === 0, undated.join(' / ') || `${priced.length} 文`);
check('ようこそ画面の無料枠の文に時点と料金ページへのリンク（W-1）', texts(S.welcome.steps[0].body).flatMap(sentences).some((x) => x.includes('約 2.5 時間') && x.includes('2026 年 12 月時点') && x.includes(LINKS.elevenLabsPricing)));
check('ようこそ画面の無料枠の記載に非商用の事実と規約へのリンクを残す', texts(S.welcome.steps[0].body)[0].includes('非商用') && texts(S.welcome.steps[0].body)[0].includes(LINKS.elevenLabsTerms));

// 保存の約束は「運営者のサーバーに保存しない」まで（W-2。docs/legal_drafts.md §2）
check('「ブラウザの外に保存されません」と言わない', !all.includes('ブラウザの外'));
check('ようこそ画面: 運営者のサーバーに保存しないこと・音声は ElevenLabs に直接送ることを書く', S.welcome.lead.includes('運営者のサーバーには保存しません') && S.welcome.lead.includes('ElevenLabs に直接送ります'));
check('キーの確認の結果は、確かめた範囲に合わせる（N-3）', !S.keyPanel.checkOk.includes('文字起こしができます') && S.keyPanel.checkOk.includes('文字起こしの接続'));
check('帰属表示は規約の文', ATTRIBUTION.startsWith('ElevenLabs and the ElevenLabs logo are registered trademarks'));
check('PR 表記は日本語で紹介リンクであることを書く', S.keyPanel.prText.includes('紹介リンク') && S.keyPanel.prLabel === 'PR');
check('紹介でないリンクに紹介リンクでないことを書く', S.keyPanel.apiKeysNote.includes('紹介リンクではありません') && S.keyPanel.homeLinkNote.includes('紹介リンクではありません'));
check('紹介リンクは PartnerStack のカスタムリンクで、使う人ごとの値を付けない', ELEVENLABS_REFERRAL_URL === 'https://try.elevenlabs.io/vertalingo-app');

// ---------------------------------------------------------------- N-1: デモはキーの欄に偽の値を入れずに翻訳 ON として扱う
const noKey: AppSettings = { ...createDefaultSettings(), translationMode: 'haiku_opus' };
check('キーなしは翻訳 OFF 扱い（いつもの画面）', !isTranslationEffective(noKey) && effectiveDisplayMode(noKey) === 'original_only');
const hidden: AppSettings = { ...noKey, translationMode: 'haiku_only', ui: { ...noKey.ui, displayMode: 'original_only' } };
const fixed = withoutHiddenTranslation(hidden);
check('以前の「翻訳 ON・原文のみ」は翻訳 OFF にし、覚えておく表示は原文+翻訳', fixed.translationMode === 'off' && fixed.ui.displayMode === 'dual');
check('翻訳 OFF・原文のみの設定は OFF のまま、覚えておく表示だけ原文+翻訳', ((s) => s.translationMode === 'off' && s.ui.displayMode === 'dual')(withoutHiddenTranslation({ ...hidden, translationMode: 'off' })));
check('「翻訳のみ」「原文+翻訳」の設定は変えない', withoutHiddenTranslation(noKey) === noKey);
check('デモはキーなしでも翻訳 ON 扱い（demo 引数）', isTranslationEffective(noKey, true) && effectiveDisplayMode(noKey, true) === 'dual');
check('デモでも翻訳 OFF なら OFF', !isTranslationEffective({ ...noKey, translationMode: 'off' }, true));

const seenKeys: string[] = [];
const fakeProvider: TranslationProviderAdapter = {
  models: { draft: 'mock-draft', refine: 'mock-refine' },
  translateDraft: async (p) => {
    seenKeys.push(p.apiKey);
    return { translatedText: '訳', model: 'mock-haiku', inputTokens: 1, outputTokens: 1 };
  },
  refineSegments: async (p) => {
    seenKeys.push(p.apiKey);
    return { refinedBySegmentId: {}, model: 'mock-opus', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 };
  },
};
const patches: string[] = [];
const hooks = {
  patch: (_id: string, p: { translationStatus?: string }) => void patches.push(p.translationStatus ?? ''),
  addUsage: () => undefined,
  onDraftError: () => undefined,
  onRefineError: () => undefined,
};
const seg = segment('k1', 'speaker_0', 'Hello everyone');
new TranslationEngine(fakeProvider, () => noKey, hooks, { keyless: true }).onCommitted(seg, true);
await new Promise((r) => setTimeout(r, 50));
check('キーを使わないプロバイダー（デモ）はキーの欄が空でも翻訳する', patches.includes('draft_ready') || patches.includes('refining'), patches.join(','));
check('デモの翻訳に渡るキーの欄は空（偽の値を送らない）', seenKeys.length > 0 && seenKeys.every((k) => k === ''), JSON.stringify(seenKeys));
patches.length = 0;
seenKeys.length = 0;
new TranslationEngine(fakeProvider, () => noKey, hooks).onCommitted(segment('k2', 'speaker_0', 'Hello everyone'), true);
await new Promise((r) => setTimeout(r, 50));
check('本物の翻訳（keyless なし）はキーがなければ送らない', seenKeys.length === 0 && patches.includes('off'), patches.join(','));

// ---------------------------------------------------------------- N-2: デモの翻訳先は訳文を用意した ja / en に寄せる
check('デモの翻訳先: ja・en はそのまま', demoTargetLanguage('ja', 'ja') === 'ja' && demoTargetLanguage('en', 'ja') === 'en');
check('デモの翻訳先: ほかの言語は画面の言語に寄せる', demoTargetLanguage('de', 'ja') === 'ja' && demoTargetLanguage('fr', 'en-US') === 'en' && demoTargetLanguage('zh', '') === 'ja');

// ---------------------------------------------------------------- 再監査 N-b: デモを閉じたあとに残った翻訳の処理も、本物の設定を読まない
// main.ts の createEngine と同じ関数（translationSettingsReader）で、翻訳エンジンに渡す「設定を読む関数」を作る。
// 画面の表示は viewSettings（デモの間だけデモの設定）。デモの翻訳エンジンには viewSettings を渡さない
const realSettings: AppSettings = { ...createDefaultSettings(), translationMode: 'haiku_opus', targetLanguage: 'de', apiKeys: { elevenLabsApiKey: 'sk_real_el', anthropicApiKey: 'sk-ant-real' } };
check('demoSettings: 両方のキーは空・翻訳 ON・翻訳先はデモの翻訳先', (() => {
  const d = demoSettings(realSettings, 'ja');
  return d.apiKeys.elevenLabsApiKey === '' && d.apiKeys.anthropicApiKey === '' && d.translationMode === 'haiku_opus' && d.targetLanguage === 'ja';
})());
check('demoSettings: 元の設定（保存する設定）は変えない', realSettings.apiKeys.anthropicApiKey === 'sk-ant-real' && realSettings.targetLanguage === 'de');
let demoOpen = true;
const viewSettings = (): AppSettings => (demoOpen ? demoSettings(realSettings, 'ja') : realSettings);
const lateCalls: { apiKey: string; target: string; afterClose: boolean }[] = [];
let releaseDraft: () => void = () => undefined;
const draftGate = new Promise<void>((r) => (releaseDraft = r));
const slowProvider: TranslationProviderAdapter = {
  models: { draft: 'mock-draft', refine: 'mock-refine' },
  translateDraft: async (p) => {
    await draftGate; // デモを閉じるまで仮訳を返さない
    lateCalls.push({ apiKey: p.apiKey, target: p.targetLanguage, afterClose: !demoOpen });
    return { translatedText: '訳', model: 'mock-haiku', inputTokens: 1, outputTokens: 1 };
  },
  refineSegments: async (p) => {
    lateCalls.push({ apiKey: p.apiKey, target: p.targetLanguage, afterClose: !demoOpen });
    return { refinedBySegmentId: Object.fromEntries(p.segments.map((x) => [x.segmentId, '精製'])), model: 'mock-opus', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0 };
  },
};
const mockReader = translationSettingsReader('mock', () => realSettings, () => 'ja');
const anthropicReader = translationSettingsReader('anthropic', () => realSettings, () => 'ja');
check('translationSettingsReader(anthropic): 本物の設定をそのまま返す', anthropicReader() === realSettings);
check('translationSettingsReader(mock): デモの間もキーは空・翻訳先はデモの翻訳先', (() => {
  const d = mockReader();
  return d.apiKeys.elevenLabsApiKey === '' && d.apiKeys.anthropicApiKey === '' && d.targetLanguage === 'ja' && d.translationMode === 'haiku_opus';
})());
const demoEngine = new TranslationEngine(slowProvider, mockReader, hooks, { keyless: true });
for (let i = 0; i < 4; i++) demoEngine.onCommitted(segment(`late${i}`, 'speaker_0', `This is a fairly long sentence number ${i} for the refine batch.`), true);
await new Promise((r) => setTimeout(r, 20));
demoOpen = false; // デモを閉じる（controller.close() で isEphemeral が false になる）
check('デモを閉じると、画面の表示の設定は本物に戻る（viewSettings の動きは変えない）', viewSettings().apiKeys.anthropicApiKey === 'sk-ant-real');
check('translationSettingsReader(mock): デモを閉じたあと（本物の設定を返す状態）でもキーは空・翻訳先はデモの翻訳先', (() => {
  const d = mockReader();
  return d.apiKeys.elevenLabsApiKey === '' && d.apiKeys.anthropicApiKey === '' && d.targetLanguage === 'ja';
})(), JSON.stringify(mockReader().apiKeys));
releaseDraft();
await new Promise((r) => setTimeout(r, 100));
demoEngine.flush(); // 停止したときと同じく、残った精製を送る
await new Promise((r) => setTimeout(r, 100));
const after = lateCalls.filter((c) => c.afterClose);
check('デモを閉じたあとに残った処理でも、偽物の翻訳に渡るキーは空', after.length > 0 && after.every((c) => c.apiKey === ''), JSON.stringify(lateCalls));
check('デモを閉じたあとに残った処理でも、翻訳先はデモの翻訳先のまま', after.every((c) => c.target === 'ja'), JSON.stringify(after));

// ---------------------------------------------------------------- N-4: キーの ID を貼った場合の Worker のエラー
const KEY_ID = 'a'.repeat(64);
const realFetch = globalThis.fetch;
const callWorker = async (status: number, body: unknown): Promise<{ status: number; text: string }> => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  try {
    const req = new Request('http://localhost/api/elevenlabs/token', { method: 'POST', headers: { 'X-ElevenLabs-Api-Key': KEY_ID } });
    const env = { ASSETS: { fetch: async () => new Response('') } } as unknown as Parameters<typeof worker.fetch>[1];
    const res = await worker.fetch(req as Parameters<typeof worker.fetch>[0], env, {} as Parameters<typeof worker.fetch>[2]);
    return { status: res.status, text: await res.text() };
  } finally {
    globalThis.fetch = realFetch;
  }
};
const idUsed = await callWorker(400, {
  detail: { type: 'authentication_error', code: 'invalid_api_key', status: 'api_key_id_used_as_api_key', message: 'API key ID used as API key' },
});
check('Worker: キーの ID はキーの拒否（401・UPSTREAM_AUTH_FAILED）として返す', idUsed.status === 401 && idUsed.text.includes('UPSTREAM_AUTH_FAILED'), idUsed.text);
// 文は画面の側が選ぶ（Phase 2 / Step 6）。Worker は理由（detail）だけを返す
check('Worker: キーの ID だと分かる理由（detail: KEY_ID_USED_AS_KEY）', idUsed.text.includes('"detail":"KEY_ID_USED_AS_KEY"'), idUsed.text);
check('Worker: 応答にキーの値を含めない', !idUsed.text.includes(KEY_ID));
const other400 = await callWorker(400, { detail: { status: 'something_else' } });
check('Worker: ほかの 400 はこれまでどおり上流のエラー', other400.status === 502 && other400.text.includes('UPSTREAM_ERROR') && !other400.text.includes(KEY_ID), other400.text);

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
