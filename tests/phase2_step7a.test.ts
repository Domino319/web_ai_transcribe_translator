/**
 * Phase 2 / Step 7-A: 話者名の変更の模擬テスト（DOM を使わない部分）
 * - 名前の整え方（normalizeSpeakerName）・付け方と消し方（setSpeakerName）・表示名（speakerDisplayName）
 * - 書き出し（Markdown）に名前が出る。名前のない会議は今までどおり
 * - SessionController.renameSpeaker: 記録中（書き込みの列で順番どおり）・履歴から開いた会議（書いてから表示）・
 *   書き込みの失敗（表示を変えない）・デモ（保存しない）・保存待ちの反映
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
import {
  addPauseTo,
  appendSegmentToBlocks,
  applyTranslationPatch,
  normalizeSpeakerName,
  setSpeakerName,
  SPEAKER_NAME_MAX,
  summarizeSession,
} from '../src/storage/sessionBlocks';
import { DICTIONARIES } from '../src/ui/strings';
import { speakerDisplayName } from '../src/utils/format';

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

let n = 0;
const seg = (atMs: number, speakerId: string, text: string): UtteranceSegment => ({
  segmentId: `seg_${++n}`,
  timestampMs: atMs,
  speakerId,
  detectedLanguage: 'ja',
  originalText: text,
  translationStatus: 'off',
});
const blank = (): MeetingSession => ({
  sessionId: 'ses',
  title: 't',
  createdAtMs: 0,
  updatedAtMs: 0,
  targetLanguage: 'en',
  blocks: [],
  usage: emptyUsage(),
});

// ---------------------------------------------------------------- 名前の整え方・付け方
{
  check('normalize: 前後の空白を除く', normalizeSpeakerName('  田中  ') === '田中');
  check('normalize: 改行・タブは空白 1 つにする', normalizeSpeakerName('田中\n\t太郎') === '田中 太郎', JSON.stringify(normalizeSpeakerName('田中\n\t太郎')));
  const long = 'あ'.repeat(SPEAKER_NAME_MAX + 10);
  check('normalize: 上限の文字数で切る', Array.from(normalizeSpeakerName(long)).length === SPEAKER_NAME_MAX);
  const emoji = '😀'.repeat(SPEAKER_NAME_MAX + 1);
  check('normalize: サロゲートペアを途中で切らない', normalizeSpeakerName(emoji) === '😀'.repeat(SPEAKER_NAME_MAX));
  check('normalize: 空白だけなら空', normalizeSpeakerName('   ') === '');

  const s = blank();
  check('set: 名前を付けると true', setSpeakerName(s, 'speaker_0', '田中') && s.speakerNames?.speaker_0 === '田中');
  check('set: 同じ名前なら false', !setSpeakerName(s, 'speaker_0', '田中'));
  setSpeakerName(s, 'speaker_1', '佐藤');
  check('set: 空にするとその話者の名前を消す', setSpeakerName(s, 'speaker_0', '') && s.speakerNames?.speaker_0 === undefined && s.speakerNames?.speaker_1 === '佐藤');
  setSpeakerName(s, 'speaker_1', '');
  check('set: 名前がなくなったら speakerNames を消す（古い記録と同じ形）', s.speakerNames === undefined);
  check('set: 名前のない話者を空にしても false', !setSpeakerName(s, 'speaker_2', ''));

  check('表示名: 名前があれば名前', speakerDisplayName('speaker_0', { speaker_0: '田中' }) === '田中');
  check('表示名: なければ Speaker 1', speakerDisplayName('speaker_0', {}) === 'Speaker 1' && speakerDisplayName('speaker_0') === 'Speaker 1');
}

// ---------------------------------------------------------------- 書き出し（Markdown）
{
  const session = blank();
  appendSegmentToBlocks(session.blocks, 'ses', seg(1000, 'speaker_0', 'こんにちは'));
  appendSegmentToBlocks(session.blocks, 'ses', seg(2000, 'speaker_1', 'はい'));
  const before = toMarkdown(session, DICTIONARIES.ja.exportMd);
  check('書き出し: 名前のない会議は Speaker 1・Speaker 2', before.includes('Speaker 1 (') && before.includes('Speaker 2 ('));
  setSpeakerName(session, 'speaker_0', '田中');
  for (const lang of ['ja', 'en'] as const) {
    const md = toMarkdown(session, DICTIONARIES[lang].exportMd);
    check(`書き出し（${lang}）: 名前を付けた話者は名前、ほかは Speaker 2`, md.includes('田中 (') && !md.includes('Speaker 1 (') && md.includes('Speaker 2 ('));
  }
}

// ---------------------------------------------------------------- SessionController.renameSpeaker
class MemoryRepo implements SessionRepository {
  readonly sessions = new Map<string, MeetingSession>();
  readonly calls: string[] = [];
  failAppend = false;
  failRename = false;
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
    addPauseTo(this.need(sessionId), pause);
  }
  async renameSpeaker(sessionId: string, speakerId: string, name: string): Promise<void> {
    if (this.failRename) throw new Error('模擬: 名前の書き込みに失敗');
    this.calls.push(`speaker:${speakerId}=${name}`);
    setSpeakerName(this.need(sessionId), speakerId, normalizeSpeakerName(name));
  }
  private need(sessionId: string): MeetingSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Session not found: ${sessionId}`);
    return s;
  }
}

{
  // 記録中: 表示はすぐ変わり、保存は発言と同じ書き込みの列で順番どおり
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const events: SessionEvent[] = [];
  c.subscribe((e) => events.push(e));
  const live = await c.startLiveSession('話者名の会議', 'en');
  const t = Date.now();
  c.commitSegment(seg(t, 'speaker_0', '最初'));
  const changed = await c.renameSpeaker('speaker_0', '  田中  ');
  c.commitSegment(seg(t + 10, 'speaker_0', '続き'));
  const ev = events.filter((e): e is Extract<SessionEvent, { type: 'speakerNames' }> => e.type === 'speakerNames');
  check('記録中: 変えたら true・画面の会議に名前（前後の空白は除く）', changed && c.session?.speakerNames?.speaker_0 === '田中');
  check('記録中: speakerNames の知らせを 1 回出す（全部の名前）', ev.length === 1 && ev[0]?.names.speaker_0 === '田中');
  check('記録中: 同じ名前なら false・知らせない', !(await c.renameSpeaker('speaker_0', '田中')) && events.filter((e) => e.type === 'speakerNames').length === 1);
  await c.flush();
  const stored = await repo.getSession(live.sessionId);
  check('記録中: 保存される', stored?.speakerNames?.speaker_0 === '田中', JSON.stringify(stored?.speakerNames));
  check('記録中: 書き込みは発言 → 名前 → 発言の順', repo.calls.join(',') === 'segment,speaker:speaker_0=田中,segment', repo.calls.join(','));
  check('記録中: 同じ話者の発言は 1 ブロックのまま（名前の変更でブロックを分けない）', stored?.blocks.length === 1 && stored.blocks[0]?.segments.length === 2);
  c.endLiveSession();
}

{
  // 保存に失敗しているあいだに履歴から開いても、保存待ちの名前が反映される
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const live = await c.startLiveSession('保存待ちの会議', 'en');
  repo.failAppend = true;
  c.commitSegment(seg(Date.now(), 'speaker_1', '前'));
  await c.renameSpeaker('speaker_1', '佐藤');
  await tick(10);
  c.endLiveSession();
  const loaded = await c.loadSession(live.sessionId, false);
  check('保存待ち: 読み込んだ会議に名前が反映される', loaded?.speakerNames?.speaker_1 === '佐藤', JSON.stringify(loaded?.speakerNames));
  repo.failAppend = false;
  await c.flush();
  const stored = await repo.getSession(live.sessionId);
  check('保存待ち: 保存が進んだあとに名前が保存される', stored?.speakerNames?.speaker_1 === '佐藤');
}

{
  // 履歴から開いた会議（このページで記録していない）: 書き込んでから表示を変える
  const repo = new MemoryRepo();
  const old = await repo.createSession('前の会議', 'en');
  await repo.appendCommittedSegment(old.sessionId, seg(1000, 'speaker_0', 'こんにちは'));
  const c = new SessionController(repo, () => undefined);
  await c.openSession(old.sessionId);
  repo.failRename = true;
  let threw = false;
  try {
    await c.renameSpeaker('speaker_0', '鈴木');
  } catch {
    threw = true;
  }
  check('履歴: 書き込みに失敗したら例外・表示は変えない', threw && c.session?.speakerNames === undefined);
  repo.failRename = false;
  check('履歴: 変えたら true', await c.renameSpeaker('speaker_0', '鈴木'));
  check('履歴: 表示と保存の両方に名前', c.session?.speakerNames?.speaker_0 === '鈴木' && (await repo.getSession(old.sessionId))?.speakerNames?.speaker_0 === '鈴木');
  check('履歴: 空にすると名前を消す（表示と保存）', (await c.renameSpeaker('speaker_0', '  ')) && c.session?.speakerNames === undefined && (await repo.getSession(old.sessionId))?.speakerNames === undefined);
}

{
  // デモ: 表示だけ変え、保存しない（CLAUDE.md §4-C-3）
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  c.startEphemeralSession('デモ', 'en');
  c.commitSegment(seg(Date.now(), 'speaker_0', 'デモの発言'));
  const changed = await c.renameSpeaker('speaker_0', 'デモの人');
  await c.flush();
  check('デモ: 表示は変わる', changed && c.session?.speakerNames?.speaker_0 === 'デモの人');
  check('デモ: 保存しない（リポジトリを呼ばない・会議を作らない）', repo.calls.length === 0 && repo.sessions.size === 0 && !c.hasPendingWrites());
}

{
  // 会議を開いていなければ何もしない
  const c = new SessionController(new MemoryRepo(), () => undefined);
  check('会議なし: false', !(await c.renameSpeaker('speaker_0', '名前')));
}

if (failed > 0) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
