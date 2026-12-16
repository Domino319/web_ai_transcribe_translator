/**
 * Phase 2 / Step 8-A: 音声ファイルの文字起こしの模擬テスト（DOM・通信を使わない部分）
 * - 単語 → 発言のまとめ方（airecorder の ElevenLabsSttTest.kt の 3 例と、足した例）
 * - 応答・エラーの読み方、送る前の確かめ、用語集の絞り込み
 * - 会議の記録の作り方（経過時間・言語・料金）、書き出し、一覧の長さ
 * - SessionController: 一度に保存・保存の失敗と再試行（結果を失わない）
 * - Worker: ファイル用のトークンの入口
 */
import type { MeetingSession, SessionRepository } from '../src/types/contracts';
import { buildFileSession, titleFromFileName } from '../src/app/fileSession';
import { SessionController } from '../src/app/sessionController';
import { toMarkdown } from '../src/storage/exporters';
import { summarizeSession } from '../src/storage/sessionBlocks';
import { checkFile, parseTranscript, upstreamErrorMessage, usableKeyterms } from '../src/stt/fileTranscriber';
import { groupWords, type FileWord } from '../src/stt/groupWords';
import { DICTIONARIES, S } from '../src/ui/strings';
import { formatClock, formatElapsed, sessionClock } from '../src/utils/format';
import worker from '../src/worker/index';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const w = (text: string, t: number, speakerId: string | null = 'speaker_0'): FileWord => ({ text, type: 'word', startSec: t, endSec: t + 0.1, speakerId });
const sp = (t: number): FileWord => ({ text: ' ', type: 'spacing', startSec: t, endSec: t, speakerId: 'speaker_0' });
const chars = (s: string, t0: number, spk = 'speaker_0'): FileWord[] => [...s].map((c, i) => w(c, t0 + i * 0.1, spk));
const en = (t0: number, ...words: string[]): FileWord[] => words.flatMap((x, i) => (i === 0 ? [w(x, t0)] : [sp(t0 + i * 0.2 - 0.1), w(x, t0 + i * 0.2)]));
const texts = (words: FileWord[]): string[] => groupWords(words).map((u) => u.text);

console.log('\n--- 単語 → 発言');
{
  const got = texts([
    ...chars('予定です', 9.3), ...en(9.94, '。Hello,', 'nice', 'to', 'meet', 'you.'), sp(10.9),
    ...en(10.95, 'Where', 'is', 'the', 'station?'), ...chars('これはいくらですか', 19.7), ...en(20.78, '？It\'s', 'ten', 'dollars.'), ...chars('これは十ドルです。', 24.46),
  ]);
  check('言語が変わる所で分け、前の文の句点を戻す（airecorder の例）', same(got, ['予定です。', 'Hello, nice to meet you. Where is the station?', 'これはいくらですか？', "It's ten dollars.", 'これは十ドルです。']), JSON.stringify(got));
  const hes = texts([...en(1, 'but', 'it', 'remains', 'to', 'be'), sp(2.1), ...en(4.6, 'a', 'blocker', 'to', 'trust.'), sp(5.5), ...en(7.5, 'I', 'agree.')]);
  check('文の途中の言いよどみでは分けない（airecorder の例）', same(hes, ['but it remains to be a blocker to trust.', 'I agree.']), JSON.stringify(hes));
  const mr = texts(en(30.1, "I'll", 'meet', 'with,', 'uh,', 'Mr.', 'Tanaka', 'at', '3', 'PM', 'at', 'the', 'big', 'station', 'in', 'Shibuya.'));
  check('略語では分けない（airecorder の例）', same(mr, ["I'll meet with, uh, Mr. Tanaka at 3 PM at the big station in Shibuya."]), JSON.stringify(mr));
  const spk = groupWords([...chars('はい。', 0), ...chars('そうです。', 0.4, 'speaker_1')]);
  check('話者が変わったら分ける', same(spk.map((u) => [u.speakerId, u.text]), [['speaker_0', 'はい。'], ['speaker_1', 'そうです。']]));
  const late = texts([...chars('終わり', 0), { ...w('。', 9), speakerId: 'speaker_1' }, ...chars('次', 9.2)]);
  check('遅れて来た句点は前の発言に付け、句点だけの発言を作らない', late[0] === '終わり。' && late.length === 2, JSON.stringify(late));
  check('「.NET」の点を前の発言に移さない', same(texts(en(0, 'Use', '.NET', 'now.')), ['Use .NET now.']));
  const long = groupWords(chars('あ'.repeat(5000), 0));
  check('区切りのない長い発言は 2,000 文字くらいで分け、文字を落とさない', long.length === 3 && long.map((u) => u.text).join('') === 'あ'.repeat(5000), String(long.map((u) => u.text.length)));
  const sentence = en(0, ...'we could try and work around you to say, \'Look, all you need to do is dedicate an hour, and that\'s it.\'" Then it\'s once.'.split(' '));
  check('引用符の付いた文末でも分ける', same(texts(sentence), ['we could try and work around you to say, \'Look, all you need to do is dedicate an hour, and that\'s it.\'"', "Then it's once."]), JSON.stringify(texts(sentence)));
  const noCut = en(0, ...('so '.repeat(200) + 'done.').split(' '));
  check('400 文字を超えても、文の途中では分けない', texts(noCut).length === 1 && texts(noCut)[0].length > 600);
  const said = en(0, ...'And then at the end of the meeting they asked "Do you really mean this?" he said.'.split(' '));
  check('引用のあとに文が続くときは分けない（英語）', texts(said).length === 1, JSON.stringify(texts(said)));
  const body = 'これは四十文字を超えるように長めに書いた発言で、会議の最後に部長が「この計画で進めたいと思います。」';
  check('引用のあとに文が続くときは分けない（日本語）', texts(chars(body + 'と言いました。', 0)).length === 1, JSON.stringify(texts(chars(body + 'と言いました。', 0))));
  const open = '来月の予算については、部長と相談してから、もう一度この会議で詳しく報告したいと思っています。';
  const opened = texts(chars(open + '「次の議題」に進みます。', 0));
  check('開きかっこは次の発言に付ける', same(opened, [open, '「次の議題」に進みます。']), JSON.stringify(opened));
  const eg = texts(en(0, ...'We should review all of the technical documents first (e.g. the portal design) before Friday.'.split(' ')));
  check('かっこの付いた略語では分けない', eg.length === 1, JSON.stringify(eg));
  check('かぎかっこの付いた文末で分ける（日本語）', same(texts(chars(body + '次の議題です。', 0)), [body, '次の議題です。']), JSON.stringify(texts(chars(body + '次の議題です。', 0))));
  const lead = groupWords([sp(3), w('。', 3.1), sp(8), w('。', 8.1)]);
  check('空白のあとの句点だけでも、時刻が 0 に戻らない', lead.every((u) => u.startSec >= 3), JSON.stringify(lead));
  check('笑い声などの印は入れない', same(texts([w('a', 0), { ...w('(laughs)', 1), type: 'audio_event' }]), ['a']));
  check('空なら 0 件', groupWords([]).length === 0);
  const nul = groupWords([{ text: 'x', type: 'word', startSec: null, endSec: null, speakerId: null }]);
  check('時刻・話者がなくても落ちない', nul.length === 1 && nul[0].startSec === 0 && nul[0].speakerId === null);
}

console.log('\n--- 応答・エラー・送る前の確かめ');
{
  const t = parseTranscript(JSON.stringify({ language_code: 'jpn', text: 'あ', audio_duration_secs: 3, words: [{ text: 'あ', start: 0, end: 1, type: 'word', speaker_id: 'speaker_0', logprob: 0 }, { bad: 1 }] }));
  check('応答を読む（形の違う単語は飛ばす）', t !== null && t.words.length === 1 && t.durationSec === 3 && t.languageCode === 'jpn');
  check('JSON でない・形の違う応答は null', parseTranscript('<html>') === null && parseTranscript('{}') === null && parseTranscript('null') === null);
  const F = S.fileImport;
  check('実測の invalid_audio', upstreamErrorMessage(400, '{"detail":{"type":"validation_error","code":"invalid_audio","message":"File is corrupted.","status":"invalid_content"}}') === F.errorInvalidAudio);
  check('枠・残高', upstreamErrorMessage(401, '{"detail":{"status":"quota_exceeded","message":"x"}}') === F.errorQuota && upstreamErrorMessage(402, '') === F.errorQuota);
  check('429 は混雑', upstreamErrorMessage(429, '{}') === F.errorBusy);
  check('ほかは番号と理由', upstreamErrorMessage(500, 'oops').includes('500') && upstreamErrorMessage(403, '{"detail":{"message":"Token not found"}}').includes('Token not found'));
  const f = (name: string, size: number, type = ''): string | null => checkFile({ name, size, type });
  check('空・大きすぎ・音声でないファイルは送らない', f('a.mp3', 0) === F.errorEmpty && f('a.mp3', 5e9) === F.errorTooLarge && f('a.pdf', 9, 'application/pdf') === F.errorNotAudio);
  check('種類が空でも拡張子で通す・動画も通す', f('録音.M4A', 9) === null && f('a.ogg', 9, 'application/ogg') === null && f('a.mp4', 9, 'video/mp4') === null);
  check('用語集: ファイル用で使えない語だけ外す', same(usableKeyterms([' 富士山 ', 'a b c d e f', 'x'.repeat(51), 'a<b', '']), ['富士山']));
}

console.log('\n--- 会議の記録');
const T0 = new Date(2026, 11, 16, 10, 0, 0).getTime();
const make = (words: FileWord[], text: string, durationSec: number | null = 3600): MeetingSession | null =>
  buildFileSession({ languageCode: 'jpn', text, words, durationSec }, { fileName: '定例 2026.12.mp3', nowMs: T0, targetLanguage: 'ja', withKeyterms: false });
const ses = make([...chars('こんにちは。', 0), ...chars('さようなら。', 3500, 'speaker_1'), ...en(3590, 'Thank', 'you.')], 'こんにちは。さようなら。Thank you.');
{
  check('作れる', ses !== null);
  if (ses) {
    check('タイトルは拡張子を除いたファイル名', ses.title === '定例 2026.12' && titleFromFileName('.mp3') === '.mp3' && titleFromFileName('memo') === 'memo', ses.title);
    const segs = ses.blocks.flatMap((b) => b.segments);
    check('時刻は読み込んだ時刻＋経過時間', same(segs.map((s) => s.timestampMs - T0), [0, 3_500_000, 3_590_000]));
    check('言語: 文字の種類が合わない発言には付けない', same(segs.map((s) => s.detectedLanguage), ['ja', 'ja', 'unknown']));
    const mixed = buildFileSession(
      { languageCode: 'eng', text: 'Hello there everyone. はい。네.', durationSec: 9, words: [...en(0, 'Hello', 'there', 'everyone.'), ...chars('はい。', 3, 'speaker_1'), ...chars('네.', 5, 'speaker_2')] },
      { fileName: 'm.mp3', nowMs: T0, targetLanguage: 'ja', withKeyterms: true }
    );
    check('言語: 全体が英語でも、かな・ハングルの発言は ja・ko', same(mixed?.blocks.map((b) => b.segments[0].detectedLanguage), ['en', 'ja', 'ko']));
    check('翻訳は OFF・モデルは scribe_v3', segs.every((s) => s.translationStatus === 'off' && s.modelsUsed?.stt === 'scribe_v3'));
    check('料金は $0.20/時間', Math.abs(ses.usage.estimatedCostUsd - 0.2) < 1e-9 && ses.usage.sttAudioSeconds === 3600);
    check('一覧の長さは音声の長さ', summarizeSession(ses).durationMs === 3_600_000);
    const md = toMarkdown(ses, DICTIONARIES.ja.exportMd);
    check('書き出し: 経過時間・ファイル名・長さ。「開始」は書かない', md.includes('[00:58:20] Speaker 2 (JA): さようなら。') && md.includes('- ファイル: 定例 2026.12.mp3') && md.includes('- 音声の長さ: 01:00:00') && !md.includes('- 開始:'), md.slice(0, 200));
    check('書き出し: 英語', toMarkdown(ses, DICTIONARIES.en.exportMd).includes('- Audio length: 01:00:00'));
    const normal = { ...ses, source: undefined };
    check('ふつうの会議の時刻は今までどおり', sessionClock(normal)(T0) === formatClock(T0) && toMarkdown(normal, DICTIONARIES.ja.exportMd).includes('- 開始:'));
  }
  check('発言がなければ作らない', make([], '') === null && make([], '  ') === null);
  const only = make([], '文だけ', null);
  check('単語がなく文だけなら 1 発言', only?.blocks[0].segments[0].originalText === '文だけ');
  check('経過時間: 10 時間を超えても桁が崩れない', formatElapsed(36_001_000) === '10:00:01' && formatElapsed(-5) === '00:00:00');
}

console.log('\n--- 保存');
if (ses) {
  const stored = new Map<string, MeetingSession>();
  let fail = true;
  let creates = 0;
  let titles = 0;
  const repo = {
    createSession: async () => { creates++; throw new Error('呼ばないはず'); },
    saveImportedSession: async (s: MeetingSession) => {
      if (fail) throw new Error('quota');
      stored.set(s.sessionId, structuredClone(s));
    },
    updateTitle: async (id: string, title: string) => { titles++; const s = stored.get(id); if (s) s.title = title; },
    getSession: async (id: string) => stored.get(id) ?? null,
  } as unknown as SessionRepository;
  const statuses: (string | null)[] = [];
  const c = new SessionController(repo, (e) => statuses.push(e?.message ?? null));
  await c.showImportedSession(structuredClone(ses));
  check('保存に失敗しても表示は残り、未保存として扱う', c.mode === 'viewing' && c.session?.title === ses.title && c.hasPendingWrites() && statuses[0] === 'quota' && c.storedSessionId === null);
  await c.renameShown('新しい名前');
  fail = false;
  await c.flush();
  check('再試行で保存され、その間のタイトルの変更も入る', stored.get(ses.sessionId)?.title === '新しい名前' && titles === 1 && !c.hasPendingWrites() && statuses.at(-1) === null);
  check('空の会議を別に作らない', creates === 0 && stored.size === 1 && c.storedSessionId === ses.sessionId);
  c.startEphemeralSession('demo', 'ja');
  let threw = false;
  try { void c.showImportedSession(structuredClone(ses)); } catch { threw = true; }
  check('記録中・デモ中は割り込まない', threw && c.isEphemeral);
}

console.log('\n--- Worker');
{
  const urls: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL | Request) => { urls.push(String(u)); return new Response('{"token":"t"}'); }) as typeof fetch;
  let limited = 0;
  const env = { ASSETS: { fetch: async () => new Response('asset') }, TOKEN_LIMITER: { limit: async () => { limited++; return { success: limited < 3 }; } } } as unknown as Parameters<typeof worker.fetch>[1];
  const call = (path: string, method = 'POST'): Promise<Response> => worker.fetch(new Request(`https://x.test${path}`, { method, headers: { 'X-ElevenLabs-Api-Key': 'sk_x' } }), env);
  const a = await call('/api/elevenlabs/batch-token');
  await call('/api/elevenlabs/token');
  const c = await call('/api/elevenlabs/batch-token');
  globalThis.fetch = real;
  check('入口ごとに決まった種類のトークンを発行する', a.status === 200 && same(urls, ['https://api.elevenlabs.io/v1/single-use-token/batch_scribe', 'https://api.elevenlabs.io/v1/single-use-token/realtime_scribe']), urls.join(' '));
  check('連打対策の枠を共用する', limited === 3 && c.status === 429);
  check('GET は受けない', (await call('/api/elevenlabs/batch-token', 'GET')).status === 405);
}

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exitCode = failed ? 1 : 0;
