/**
 * Phase 2 / Step 6.5: 文字起こしの一時停止の模擬テスト（DOM・音声を使わない部分）
 * - 区間をまたいで同じ話者の発言を 1 ブロックに結合しない（appendSegmentToBlocks）
 * - 区間の並べ方（interleavePauses）・重複の防止（addPauseTo）
 * - 書き出し（Markdown）の区切りの行（日本語・英語）。一時停止のない会議は今までどおり
 * - SessionController.addPause: 画面の状態・保存（発言と同じ書き込みの列で順番どおり）・保存待ちの反映
 */
import type {
  MeetingSession,
  MeetingSessionSummary,
  RecordingPause,
  SessionRepository,
  SessionUsageMetrics,
  SpeakerTurnBlock,
  UtteranceSegment,
} from '../src/types/contracts';
import { SessionController, type SessionEvent } from '../src/app/sessionController';
import { toMarkdown } from '../src/storage/exporters';
import { addPauseTo, appendSegmentToBlocks, applyTranslationPatch, interleavePauses, summarizeSession } from '../src/storage/sessionBlocks';
import { DICTIONARIES } from '../src/ui/strings';
import { formatClock } from '../src/utils/format';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}
const tick = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms));

const emptyUsage = (): SessionUsageMetrics => ({
  sttAudioSeconds: 0,
  haikuInputTokens: 0,
  haikuOutputTokens: 0,
  opusInputTokens: 0,
  opusCacheReadTokens: 0,
  opusOutputTokens: 0,
  estimatedCostUsd: 0,
});

const T0 = new Date(2026, 11, 10, 10, 0, 0).getTime();
const MIN = 60_000;
let n = 0;
const seg = (atMs: number, speakerId: string, text: string): UtteranceSegment => ({
  segmentId: `seg_${++n}`,
  timestampMs: atMs,
  speakerId,
  detectedLanguage: 'ja',
  originalText: text,
  translationStatus: 'off',
});

// ---------------------------------------------------------------- ブロックの結合
{
  const pauses: RecordingPause[] = [{ startedAtMs: T0 + 2 * MIN, endedAtMs: T0 + 5 * MIN }];
  const blocks: SpeakerTurnBlock[] = [];
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + 1 * MIN, 'speaker_0', '前の発言'), pauses);
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + 6 * MIN, 'speaker_0', '再開のあとの発言'), pauses);
  check('結合: 区間をまたぐ同じ話者の発言は別のブロック', blocks.length === 2, `${blocks.length} ブロック`);
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + 7 * MIN, 'speaker_0', '続けて'), pauses);
  check('結合: 区間のあとは、同じ話者の続きを今までどおり 1 ブロックに結合', blocks.length === 2 && blocks[1]?.segments.length === 2);

  const plain: SpeakerTurnBlock[] = [];
  appendSegmentToBlocks(plain, 'ses', seg(T0, 'speaker_0', 'a'));
  appendSegmentToBlocks(plain, 'ses', seg(T0 + MIN, 'speaker_0', 'b'));
  check('結合: 一時停止がなければ今までどおり（引数を省いてもよい）', plain.length === 1 && plain[0]?.segments.length === 2);

  const before: SpeakerTurnBlock[] = [];
  const old: RecordingPause[] = [{ startedAtMs: T0 - 10 * MIN, endedAtMs: T0 - 5 * MIN }];
  appendSegmentToBlocks(before, 'ses', seg(T0, 'speaker_0', 'a'), old);
  appendSegmentToBlocks(before, 'ses', seg(T0 + MIN, 'speaker_0', 'b'), old);
  check('結合: 直前のブロックより前の区間は結合を妨げない', before.length === 1);
}

// ---------------------------------------------------------------- 区間の追加・並べ方
{
  const s: MeetingSession = { sessionId: 'ses', title: 't', createdAtMs: T0, updatedAtMs: T0, targetLanguage: 'ja', blocks: [], usage: emptyUsage() };
  check('addPauseTo: 足すと true', addPauseTo(s, { startedAtMs: T0 + 5 * MIN, endedAtMs: T0 + 6 * MIN }));
  check('addPauseTo: 同じ始まりの区間は足さない', !addPauseTo(s, { startedAtMs: T0 + 5 * MIN, endedAtMs: T0 + 9 * MIN }) && s.pauses?.length === 1);
  addPauseTo(s, { startedAtMs: T0 + 1 * MIN, endedAtMs: T0 + 2 * MIN });
  check('addPauseTo: 古い順に並べる', s.pauses?.map((p) => p.startedAtMs).join(',') === [T0 + MIN, T0 + 5 * MIN].join(','));

  const blocks: SpeakerTurnBlock[] = [];
  const pauses = s.pauses ?? [];
  appendSegmentToBlocks(blocks, 'ses', seg(T0, 'speaker_0', 'a'), pauses);
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + 3 * MIN, 'speaker_0', 'b'), pauses);
  const order = interleavePauses(blocks, [...pauses, { startedAtMs: T0 + 8 * MIN, endedAtMs: T0 + 9 * MIN }])
    .map((x) => (x.type === 'pause' ? `P${(x.pause.startedAtMs - T0) / MIN}` : `B${x.block.segments[0]?.originalText}`))
    .join(' ');
  check('並べ方: 区間は再開のあとの最初のブロックの前。あとにブロックのない区間は末尾', order === 'Ba P1 Bb P5 P8', order);
  const same: SpeakerTurnBlock[] = [];
  const edge: RecordingPause[] = [{ startedAtMs: T0, endedAtMs: T0 }];
  appendSegmentToBlocks(same, 'ses', seg(T0, 'speaker_0', 'x'), edge);
  appendSegmentToBlocks(same, 'ses', seg(T0 + MIN, 'speaker_0', 'y'), edge);
  const sameOrder = interleavePauses(same, edge).map((x) => (x.type === 'pause' ? 'P' : 'B')).join('');
  check('並べ方: 区間の始まりと同じミリ秒に始まった 1 発言のブロックは区間の前（分け方と食い違わない）', same.length === 2 && sameOrder === 'BPB', `${same.length} ブロック ${sameOrder}`);
  check('並べ方: 一時停止がない（古い会議）ときはブロックだけ', interleavePauses(blocks).every((x) => x.type === 'block') && interleavePauses(blocks, undefined).length === 2);
}

// ---------------------------------------------------------------- 書き出し（Markdown）
{
  const pause: RecordingPause = { startedAtMs: T0 + 2 * MIN, endedAtMs: T0 + 5 * MIN };
  const blocks: SpeakerTurnBlock[] = [];
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + MIN, 'speaker_0', '休憩の前'), [pause]);
  appendSegmentToBlocks(blocks, 'ses', seg(T0 + 6 * MIN, 'speaker_0', '休憩のあと'), [pause]);
  const session: MeetingSession = { sessionId: 'ses', title: '会議', createdAtMs: T0, updatedAtMs: T0 + 6 * MIN, targetLanguage: 'ja', blocks, usage: emptyUsage(), pauses: [pause] };
  const ja = toMarkdown(session, DICTIONARIES.ja.exportMd);
  const lineJa = DICTIONARIES.ja.exportMd.pause(formatClock(pause.startedAtMs), formatClock(pause.endedAtMs));
  check('MD（日本語）: 区切りの行が、休憩の前と後の発言のあいだにある', ja.indexOf('休憩の前') < ja.indexOf(lineJa) && ja.indexOf(lineJa) < ja.indexOf('休憩のあと'), lineJa);
  const en = toMarkdown(session, DICTIONARIES.en.exportMd);
  check('MD（英語）: 区切りの行は英語', en.includes(DICTIONARIES.en.exportMd.pause(formatClock(pause.startedAtMs), formatClock(pause.endedAtMs))) && en.includes('Paused'));
  const noPause = toMarkdown({ ...session, pauses: undefined, blocks: [blocks[0] as SpeakerTurnBlock] }, DICTIONARIES.ja.exportMd);
  check('MD: 一時停止のない会議には区切りの行を書かない', !noPause.includes('一時停止'));
  check('一覧の項目: 区間があっても発言の数は変わらない', summarizeSession(session).segmentCount === 2);
}

// ---------------------------------------------------------------- SessionController.addPause と保存
class MemoryRepo implements SessionRepository {
  readonly sessions = new Map<string, MeetingSession>();
  readonly calls: string[] = [];
  /** 発言の書き込みを失敗させる（保存待ちとして残る） */
  failAppend = false;
  private n = 0;
  async createSession(title: string, targetLanguage: string): Promise<MeetingSession> {
    const now = Date.now();
    const s: MeetingSession = { sessionId: `ses_${++this.n}`, title, createdAtMs: now, updatedAtMs: now, targetLanguage, blocks: [], usage: emptyUsage() };
    this.sessions.set(s.sessionId, structuredClone(s));
    return s;
  }
  async appendCommittedSegment(sessionId: string, segment: UtteranceSegment): Promise<SpeakerTurnBlock> {
    if (this.failAppend) throw new Error('模擬: 発言の書き込みに失敗');
    this.calls.push('segment');
    const s = this.need(sessionId);
    return structuredClone(appendSegmentToBlocks(s.blocks, sessionId, structuredClone(segment), s.pauses));
  }
  async updateSegmentTranslation(sessionId: string, segmentId: string, patch: Parameters<SessionRepository['updateSegmentTranslation']>[2]): Promise<void> {
    applyTranslationPatch(this.need(sessionId).blocks, segmentId, patch);
  }
  async updateUsage(sessionId: string, usage: SessionUsageMetrics): Promise<void> {
    this.need(sessionId).usage = { ...usage };
  }
  async getSession(sessionId: string): Promise<MeetingSession | null> {
    const s = this.sessions.get(sessionId);
    return s ? structuredClone(s) : null;
  }
  async listSessions(): Promise<MeetingSessionSummary[]> {
    return [...this.sessions.values()].map(summarizeSession);
  }
  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }
  async updateTitle(sessionId: string, title: string): Promise<void> {
    this.need(sessionId).title = title;
  }
  async addPause(sessionId: string, pause: RecordingPause): Promise<void> {
    this.calls.push('pause');
    addPauseTo(this.need(sessionId), pause);
  }
  async renameSpeaker(): Promise<void> {
    this.calls.push('speaker');
  }
  private need(sessionId: string): MeetingSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Session not found: ${sessionId}`);
    return s;
  }
}

{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const events: SessionEvent[] = [];
  c.subscribe((e) => events.push(e));

  const now = Date.now();
  c.addPause({ startedAtMs: now - 1000, endedAtMs: now });
  check('addPause: 記録中でなければ何もしない', !events.some((e) => e.type === 'pause'));

  const live = await c.startLiveSession('一時停止の会議', 'en');
  const t = Date.now();
  c.commitSegment(seg(t, 'speaker_0', '一時停止の前'));
  const pause: RecordingPause = { startedAtMs: t + 10, endedAtMs: t + 20 };
  c.addPause(pause);
  c.addPause({ ...pause });
  c.commitSegment(seg(t + 30, 'speaker_0', '再開のあと'));
  check('addPause: 画面の会議で、区間のあとの同じ話者の発言は別のブロック', c.session?.blocks.length === 2, `${c.session?.blocks.length} ブロック`);
  check('addPause: 区切りの行のための pause の知らせを 1 回だけ出す（同じ区間は足さない）', events.filter((e) => e.type === 'pause').length === 1 && c.session?.pauses?.length === 1);
  await c.flush();
  const stored = await repo.getSession(live.sessionId);
  check('保存: 区間が保存される', stored?.pauses?.length === 1 && stored.pauses[0]?.startedAtMs === pause.startedAtMs && stored.pauses[0]?.endedAtMs === pause.endedAtMs, JSON.stringify(stored?.pauses));
  check('保存: 保存された会議でも、区間のあとの発言は別のブロック', stored?.blocks.length === 2, `${stored?.blocks.length} ブロック`);
  check('保存: 書き込みは発言 → 区間 → 発言の順（区間を足す前に再開のあとの発言を書かない）', repo.calls.join(',') === 'segment,pause,segment', repo.calls.join(','));
  c.endLiveSession();
}

{
  // 保存に失敗しているあいだに履歴から開いても、保存待ちの区間と発言が反映される
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const live = await c.startLiveSession('保存待ちの会議', 'en');
  repo.failAppend = true;
  const t = Date.now();
  c.commitSegment(seg(t, 'speaker_1', '前'));
  c.addPause({ startedAtMs: t + 10, endedAtMs: t + 20 });
  c.commitSegment(seg(t + 30, 'speaker_1', '後'));
  await tick(10);
  c.endLiveSession();
  const loaded = await c.loadSession(live.sessionId, false);
  check('保存待ち: 読み込んだ会議に区間と 2 つのブロックが反映される', loaded?.pauses?.length === 1 && loaded.blocks.length === 2, `${loaded?.pauses?.length} 区間・${loaded?.blocks.length} ブロック`);
  repo.failAppend = false;
  await c.flush();
  const stored = await repo.getSession(live.sessionId);
  check('保存待ち: 保存が進んだあとも区間 1 つ・2 ブロック（二重に足さない）', stored?.pauses?.length === 1 && stored.blocks.length === 2);
}

if (failed > 0) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
