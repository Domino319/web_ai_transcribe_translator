/** Step 3: anthropicClient / provider の模擬テスト（fetch を差し替える） */
import { AnthropicError, createMessage, HAIKU_MODEL, OPUS_MODEL } from '../src/translation/anthropicClient';
import { AnthropicTranslationProvider, parseRefined } from '../src/translation/anthropicTranslationProvider';
import { translationCostUsd, sttCostUsd } from '../src/translation/pricing';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}
let calls: Captured[] = [];
type Reply = { status: number; json: unknown; headers?: Record<string, string> } | 'network';
let replies: Reply[] = [];

globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
  calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
  const r = replies.shift();
  if (!r || r === 'network') throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(r.json), { status: r.status, headers: r.headers });
}) as unknown as typeof fetch;

const ok = (text: string, extra: Record<string, unknown> = {}) => ({
  status: 200,
  json: {
    model: HAIKU_MODEL,
    stop_reason: 'end_turn',
    content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
    usage: { input_tokens: 100, cache_creation_input_tokens: 600, cache_read_input_tokens: 0, output_tokens: 20 },
    ...extra,
  },
});
const err = (status: number, type: string, message: string, headers?: Record<string, string>) => ({
  status,
  json: { type: 'error', error: { type, message }, request_id: 'req_x' },
  headers,
});
const base = { apiKey: 'sk-test-KEY', model: HAIKU_MODEL, maxTokens: 100, system: [{ type: 'text' as const, text: 'sys' }], userText: 'hi', effort: 'low' as const, timeoutMs: 5000 };

async function main(): Promise<void> {
  // 1. ヘッダーとボディ（Haiku）
  calls = [];
  replies = [ok('こんにちは')];
  const r1 = await createMessage({ ...base, disableThinking: true });
  const c = calls[0];
  check('URL', c.url === 'https://api.anthropic.com/v1/messages');
  check(
    'ヘッダー（x-api-key・version・direct-browser-access・content-type）',
    c.headers['x-api-key'] === 'sk-test-KEY' &&
      c.headers['anthropic-version'] === '2026-10-21' &&
      c.headers['anthropic-dangerous-direct-browser-access'] === 'true' &&
      c.headers['content-type'] === 'application/json'
  );
  check('Haiku: thinking disabled・output_config.effort・temperature なし', JSON.stringify(c.body.thinking) === '{"type":"disabled"}' && JSON.stringify(c.body.output_config) === '{"effort":"low"}' && !('temperature' in c.body) && !('effort' in c.body));
  check('text ブロックだけを取り出す（thinking を含めない）', r1.text === 'こんにちは');
  check('usage を読む', r1.usage.inputTokens === 100 && r1.usage.cacheCreationInputTokens === 600 && r1.usage.outputTokens === 20);

  // 2. Opus は thinking を送らない
  calls = [];
  replies = [ok('x')];
  await createMessage({ ...base, model: OPUS_MODEL, disableThinking: false });
  check('Opus: thinking フィールドを省略', !('thinking' in calls[0].body));

  // 3. 529 → 再試行で成功
  calls = [];
  replies = [err(529, 'overloaded_error', 'Overloaded'), ok('y')];
  let t0 = Date.now();
  const r3 = await createMessage({ ...base, disableThinking: true });
  check('529 は再試行して成功', r3.text === 'y' && calls.length === 2, `${Date.now() - t0}ms`);

  // 4. 429 retry-after を守る
  calls = [];
  replies = [err(429, 'rate_limit_error', 'slow down', { 'retry-after': '0.2' }), ok('z')];
  t0 = Date.now();
  await createMessage({ ...base, disableThinking: true });
  const waited = Date.now() - t0;
  check('429 retry-after（0.2 秒）を待って再試行', calls.length === 2 && waited >= 180 && waited < 900, `${waited}ms`);

  // 5. 429 retry-after が長すぎる → すぐ失敗（transient）
  calls = [];
  replies = [err(429, 'rate_limit_error', 'limit', { 'retry-after': '120' })];
  try {
    await createMessage({ ...base, disableThinking: true });
    check('長い retry-after はすぐ失敗', false);
  } catch (e) {
    check('長い retry-after はすぐ失敗（transient）', e instanceof AnthropicError && e.kind === 'transient' && calls.length === 1);
  }

  // 6. 再試行の上限（3 回目で諦める）
  calls = [];
  replies = [err(500, 'api_error', 'x'), err(500, 'api_error', 'x'), err(500, 'api_error', 'x'), ok('never')];
  try {
    await createMessage({ ...base, disableThinking: true });
    check('500 の再試行上限', false);
  } catch (e) {
    check('500 は 2 回まで再試行して失敗', e instanceof AnthropicError && e.kind === 'transient' && calls.length === 3);
  }

  // 7. x-should-retry: false は再試行しない
  calls = [];
  replies = [err(500, 'api_error', 'x', { 'x-should-retry': 'false' })];
  try {
    await createMessage({ ...base, disableThinking: true });
  } catch (e) {
    check('x-should-retry: false は再試行しない', e instanceof AnthropicError && calls.length === 1);
  }

  // 8. 401（fatal）・ZDR の CORS
  for (const [msg, expectZdr] of [['invalid x-api-key', false], ['CORS requests are not allowed for this Organization because of ZDR', true]] as const) {
    calls = [];
    replies = [err(401, 'authentication_error', msg)];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      const zdr = e instanceof Error && e.message.includes('ブラウザからの利用が許可されていません');
      check(`401 は fatal・再試行しない（${expectZdr ? 'ZDR' : 'キー不正'}を区別）`, e instanceof AnthropicError && e.kind === 'fatal' && calls.length === 1 && zdr === expectZdr);
      check('エラー文に API キーを含めない', e instanceof Error && !e.message.includes('sk-test-KEY'));
    }
  }

  // 9. 402・400 は fatal
  for (const s of [400, 402, 403]) {
    replies = [err(s, 'x', 'y')];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      check(`${s} は fatal`, e instanceof AnthropicError && e.kind === 'fatal');
    }
  }

  // 10. refusal・max_tokens は unusable
  for (const sr of ['refusal', 'max_tokens']) {
    replies = [ok('partial', { stop_reason: sr })];
    try {
      await createMessage({ ...base, disableThinking: true });
      check(`${sr} は失敗`, false);
    } catch (e) {
      check(`${sr} は unusable`, e instanceof AnthropicError && e.kind === 'unusable');
    }
  }

  // 11. 通信エラーは再試行
  calls = [];
  replies = ['network', ok('net ok')];
  const r11 = await createMessage({ ...base, disableThinking: true });
  check('通信エラーは再試行', r11.text === 'net ok' && calls.length === 2);

  // 12. プロバイダー: system のキャッシュ指定と user に文脈
  const p = new AnthropicTranslationProvider();
  calls = [];
  replies = [ok(' 訳文 ')];
  const d = await p.translateDraft({
    apiKey: 'sk-test-KEY',
    text: 'Hello world',
    sourceLanguage: 'en',
    targetLanguage: 'ja',
    keyterms: ['Kubernetes'],
    meetingContext: 'Q3 review',
    recentContext: [{ speakerId: 'speaker_0', original: 'Hi', translation: 'やあ' }],
  });
  const sys = calls[0].body.system as Array<{ text: string; cache_control?: unknown }>;
  check('仮訳: 訳文を trim', d.translatedText === '訳文');
  check('仮訳: system の最後のブロックにだけ cache_control', sys.length === 2 && !sys[0].cache_control && JSON.stringify(sys[1].cache_control) === '{"type":"ephemeral"}' && sys[1].text.includes('Kubernetes') && sys[1].text.includes('Q3 review'));
  check('仮訳: 原文と文脈は user に入り、system に入らない', !JSON.stringify(sys).includes('Hello world') && String((calls[0].body.messages as Array<{ content: string }>)[0].content).includes('Hello world') && String((calls[0].body.messages as Array<{ content: string }>)[0].content).includes('やあ'));
  check('仮訳: model は Haiku', calls[0].body.model === HAIKU_MODEL);
  check('仮訳: inputTokens は入力＋キャッシュ書き込み', d.inputTokens === 700 && d.cacheReadTokens === 0);

  // 13. 精製: キャッシュ OFF のとき cache_control なし、<t id> を対応付け
  calls = [];
  replies = [ok('<t id="1">一つ目</t>\n<t id="2">二つ目</t>', { model: OPUS_MODEL })];
  const rf = await p.refineSegments({
    apiKey: 'sk-test-KEY',
    segments: [
      { segmentId: 'a', speakerId: 's0', sourceLanguage: 'en', originalText: 'one', draftTranslation: '1' },
      { segmentId: 'b', speakerId: 's0', sourceLanguage: 'en', originalText: 'two' },
    ],
    targetLanguage: 'ja',
    keyterms: [],
    meetingContext: '',
    recentContext: [],
    enablePromptCaching: false,
  });
  check('精製: model は Opus・thinking なし', calls[0].body.model === OPUS_MODEL && !('thinking' in calls[0].body));
  check('精製: キャッシュ OFF なら cache_control なし', !JSON.stringify(calls[0].body.system).includes('cache_control'));
  check('精製: id で対応付け', rf.refinedBySegmentId.a === '一つ目' && rf.refinedBySegmentId.b === '二つ目');

  // 14. parseRefined の欠け
  const m = parseRefined('<t id="2">b</t>\nnoise\n<t id="1"> </t>');
  check('parseRefined: 空の訳は使わない', m.get(2) === 'b' && !m.has(1));

  // 15. 料金
  const hc = translationCostUsd(HAIKU_MODEL, { model: HAIKU_MODEL, inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 });
  const oc = translationCostUsd(OPUS_MODEL, { model: OPUS_MODEL, inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000 });
  check('料金: Haiku 0.10+0.50+0.01', Math.abs(hc - 0.61) < 1e-9, String(hc));
  check('料金: Opus 4+20+0.20', Math.abs(oc - 24.2) < 1e-9, String(oc));
  check('料金: ダミーのモデルは 0', translationCostUsd(HAIKU_MODEL, { model: 'mock-haiku', inputTokens: 999, outputTokens: 999 }) === 0 && translationCostUsd(OPUS_MODEL, { model: 'mock-opus', inputTokens: 999, outputTokens: 999 }) === 0);
  // N-3: 応答の model が要求と違う文字列でも、要求したモデルの料金で引く
  const n3 = translationCostUsd(OPUS_MODEL, { model: 'claude-opus-5-5-20261201', inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0 });
  check('N-3: 応答の model が違っても要求したモデルの料金（Opus 入力 $4）', Math.abs(n3 - 4) < 1e-9, String(n3));

  // W-2: 一時停止の印
  {
    calls = [];
    replies = [err(429, 'rate_limit_error', 'm'), err(429, 'rate_limit_error', 'm'), err(429, 'rate_limit_error', 'm')];
    try {
      await createMessage({ ...base, disableThinking: true });
      check('W-2: retry-after なしの 429 を使い切る', false);
    } catch (e) {
      check('W-2: retry-after なしの 429 を使い切ると pause（retryAfterMs null）', e instanceof AnthropicError && e.kind === 'transient' && calls.length === 3 && e.pause !== null && e.pause.retryAfterMs === null);
    }
    calls = [];
    replies = [err(429, 'rate_limit_error', 'limit', { 'retry-after': '120' })];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      check('W-2: retry-after 120 秒の 429 は pause 120000ms', e instanceof AnthropicError && calls.length === 1 && e.pause?.retryAfterMs === 120_000);
    }
    calls = [];
    replies = [err(429, 'rate_limit_error', 'm', { 'x-should-retry': 'false' })];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      check('W-2: x-should-retry: false の 429 も pause', e instanceof AnthropicError && calls.length === 1 && e.pause !== null);
    }
    for (const [label, rs] of [
      ['500', [err(500, 'api_error', 'x'), err(500, 'api_error', 'x'), err(500, 'api_error', 'x')]],
      ['529', [err(529, 'overloaded_error', 'x'), err(529, 'overloaded_error', 'x'), err(529, 'overloaded_error', 'x')]],
      ['通信エラー', ['network', 'network', 'network']],
      ['401', [err(401, 'authentication_error', 'x')]],
    ] as Array<[string, Reply[]]>) {
      replies = [...rs];
      try {
        await createMessage({ ...base, disableThinking: true });
      } catch (e) {
        check(`W-2: ${label} には pause を付けない`, e instanceof AnthropicError && e.pause === null);
      }
    }
  }

  // 表示: fatal のエラー文に確認先を添える
  for (const [status, msg, want, notWant] of [
    [400, 'x', '支出上限に達した可能性があります。Anthropic のコンソールで確認できます', 'API キーを確認'],
    [401, 'invalid x-api-key', 'API キーを確認してください', 'コンソール'],
    [402, 'x', 'Anthropic のコンソールで残高を確認してください', 'API キーを確認'],
    [403, 'x', 'API キーを確認してください', 'コンソール'],
    [404, 'x', '対象が見つかりません', 'してください'],
    [413, 'x', '大きすぎます', 'してください'],
    [401, 'CORS requests are not allowed for this Organization because of ZDR', 'キーは有効でも翻訳できません', 'API キーを確認'],
  ] as Array<[number, string, string, string]>) {
    replies = [err(status, 't', msg)];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      check(`表示: ${status}（${msg.slice(0, 12)}）の確認先`, e instanceof AnthropicError && e.kind === 'fatal' && m.includes(want) && !m.includes(notWant), m);
    }
  }

  // W-3: unusable に課金分の usage を付ける
  for (const sr of ['refusal', 'max_tokens']) {
    replies = [ok('partial', { stop_reason: sr, model: OPUS_MODEL })];
    try {
      await createMessage({ ...base, model: OPUS_MODEL, disableThinking: false });
    } catch (e) {
      check(
        `W-3: ${sr} の例外に usage と model`,
        e instanceof AnthropicError && e.billed?.model === OPUS_MODEL && e.billed.usage.inputTokens === 100 && e.billed.usage.cacheCreationInputTokens === 600 && e.billed.usage.outputTokens === 20
      );
    }
  }
  {
    replies = [ok('   ')];
    try {
      await new AnthropicTranslationProvider().translateDraft({ apiKey: 'k', text: 'hello', sourceLanguage: 'en', targetLanguage: 'ja', keyterms: [], meetingContext: '', recentContext: [] });
      check('W-3: 空の訳文は失敗', false);
    } catch (e) {
      check('W-3: 空の訳文の例外に usage', e instanceof AnthropicError && e.kind === 'unusable' && e.billed?.usage.outputTokens === 20 && e.billed.model === HAIKU_MODEL);
    }
    replies = [err(500, 'api_error', 'x'), err(500, 'api_error', 'x'), err(500, 'api_error', 'x')];
    try {
      await createMessage({ ...base, disableThinking: true });
    } catch (e) {
      check('W-3: 再試行で捨てた失敗（5xx）には usage を付けない', e instanceof AnthropicError && e.billed === null);
    }
  }
  check('料金: STT 1 時間 0.22・用語集あり 0.27', Math.abs(sttCostUsd(3600, false) - 0.22) < 1e-9 && Math.abs(sttCostUsd(3600, true) - 0.27) < 1e-9);

  console.log(failed ? `\n${failed} FAIL` : '\nALL PASS');
}
process.on('exit', () => {
  // npm test で失敗を検出できるように（FAIL があれば終了コード 1）
  if (failed) process.exitCode = 1;
});
void main();
