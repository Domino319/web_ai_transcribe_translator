/**
 * Phase 2 / Step 2: いつもの画面の作り直しの模擬テスト（DOM を使わない部分）
 * - 履歴パネルの一覧の項目（summarizeSession）と、日付・時間・言語の表示（historyFormat）
 * - タイトルの変更（SessionController.renameShown）: 記録中・記録後・履歴から開いた会議・デモ・失敗
 * - キーと記録をすべて消す（SessionController.deleteAllSessions）と、すべて書き出す（toAllSessionsExportJson）
 */
import type { MeetingSession, MeetingSessionSummary, RecordingPause, SessionRepository, SessionUsageMetrics, SpeakerTurnBlock, UtteranceSegment } from '../src/types/contracts';
import { SessionController } from '../src/app/sessionController';
import { toAllSessionsExportJson } from '../src/storage/exporters';
import { addPauseTo, appendSegmentToBlocks, applyTranslationPatch, normalizeSpeakerName, setSpeakerName, summarizeSession } from '../src/storage/sessionBlocks';
import { historyGroup, historyMeta, historyTime, historyWhen, languageName, normalizeForSearch } from '../src/ui/historyFormat';
import { S } from '../src/ui/strings';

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

const seg = (id: string, speakerId: string, lang: string, text: string, atMs: number, extra: Partial<UtteranceSegment> = {}): UtteranceSegment => ({
  segmentId: id,
  timestampMs: atMs,
  speakerId,
  detectedLanguage: lang,
  originalText: text,
  translationStatus: 'off',
  ...extra,
});

function sessionWith(id: string, createdAtMs: number, segments: UtteranceSegment[]): MeetingSession {
  const blocks: SpeakerTurnBlock[] = [];
  for (const s of segments) appendSegmentToBlocks(blocks, id, s);
  return { sessionId: id, title: `会議 ${id}`, createdAtMs, updatedAtMs: createdAtMs, targetLanguage: 'ja', blocks, usage: { ...emptyUsage(), estimatedCostUsd: 0.12 } };
}

// ---------------------------------------------------------------- 一覧の項目（contracts.ts の MeetingSessionSummary に足した項目）
const T0 = new Date(2026, 11, 7, 14, 2, 0).getTime();
const meeting = sessionWith('ses_a', T0, [
  seg('1', 'speaker_0', 'en', 'Hello', T0 + 5_000, { draftTranslation: 'こんにちは', translationStatus: 'draft_ready' }),
  seg('2', 'speaker_1', 'ja', 'はい', T0 + 60_000),
  seg('3', 'speaker_0', 'en', 'Next topic', T0 + 120_000),
  seg('4', 'speaker_2', 'de', 'Ja', T0 + 48 * 60_000),
  seg('5', 'speaker_2', 'unknown', '…', T0 + 30_000),
]);
const sum = summarizeSession(meeting);
check('一覧: 記録の長さは開始から最後の発言まで', sum.durationMs === 48 * 60_000, String(sum.durationMs));
check('一覧: 話者の数', sum.speakerCount === 3, String(sum.speakerCount));
check('一覧: 言語は多い順・unknown を含めない', JSON.stringify(sum.languages) === JSON.stringify(['en', 'ja', 'de']), JSON.stringify(sum.languages));
check('一覧: 訳文のある発言があれば翻訳あり', sum.hasTranslation);
check('一覧: 件数・費用・タイトルはこれまでどおり', sum.segmentCount === 5 && sum.estimatedCostUsd === 0.12 && sum.title === '会議 ses_a');
const plain = summarizeSession(sessionWith('ses_b', T0, [seg('1', 'speaker_0', 'ja', 'はい', T0 + 1000, { draftTranslation: '  ' })]));
check('一覧: 訳文が空白だけなら翻訳なし', !plain.hasTranslation);
const none = summarizeSession(sessionWith('ses_c', T0, []));
check('一覧: 発言がなければ長さ 0・話者 0・言語なし', none.durationMs === 0 && none.speakerCount === 0 && none.languages.length === 0 && !none.hasTranslation);

// ---------------------------------------------------------------- 日付のまとまり・時刻・言語の名前
const NOW = new Date(2026, 11, 7, 18, 0, 0).getTime();
check('まとまり: 今日', historyGroup(new Date(2026, 11, 7, 0, 5).getTime(), NOW) === S.history.groups.today);
check('まとまり: 昨日〜6 日前は「この 7 日」', historyGroup(new Date(2026, 11, 6, 23, 0).getTime(), NOW) === S.history.groups.week && historyGroup(new Date(2026, 11, 1, 0, 0).getTime(), NOW) === S.history.groups.week);
check('まとまり: 7 日前より前は年月', historyGroup(new Date(2026, 10, 30, 12, 0).getTime(), NOW) === '2026 年 11 月', historyGroup(new Date(2026, 10, 30, 12, 0).getTime(), NOW));
check('時刻: 今日は時刻だけ', historyTime(T0, NOW) === '14:02', historyTime(T0, NOW));
check('時刻: 今年は月日つき', historyTime(new Date(2026, 11, 4, 9, 5).getTime(), NOW) === '12/04 09:05');
check('時刻: 去年より前は年つき', historyTime(new Date(2025, 0, 2, 9, 5).getTime(), NOW) === '2025/1/02 09:05', historyTime(new Date(2025, 0, 2, 9, 5).getTime(), NOW));
check('言語の名前はその言語で', languageName('en') === 'English' && languageName('de') === 'Deutsch' && languageName('ja') === '日本語', `${languageName('en')} ${languageName('de')} ${languageName('ja')}`);
check('言語の名前: 分からないコードはそのまま', languageName('zz-invalid-') === 'zz-invalid-');
check('一覧の 1 行目: 時刻 · 分', historyWhen(sum, NOW) === '14:02 · 48 分', historyWhen(sum, NOW));
check('一覧の 1 行目: 1 分未満', historyWhen({ ...sum, durationMs: 20_000 }, NOW) === '14:02 · 1 分未満');
check('一覧の 2 行目: 話者・言語・翻訳の有無', historyMeta(sum) === '話者 3 人 · English / 日本語 / Deutsch · 翻訳あり', historyMeta(sum));
check('一覧の 2 行目: 翻訳なし', historyMeta(plain) === '話者 1 人 · 日本語 · 文字起こしのみ', historyMeta(plain));
check('一覧の 2 行目: 発言なし', historyMeta(none) === S.history.noSegments);
check('探す: 全角・半角と大文字・小文字を区別しない', normalizeForSearch('ＡＰＩ Key').includes(normalizeForSearch('api key')));

// ---------------------------------------------------------------- すべて書き出す
const all = toAllSessionsExportJson([sessionWith('old', T0 - 1000, []), sessionWith('new', T0, [])]);
check('すべて書き出す: 形式と新しい順', all.schemaVersion === '1.0' && all.sessions.map((s) => s.sessionId).join(',') === 'new,old' && typeof all.exportedAtIso === 'string');

// ---------------------------------------------------------------- メモリ上のリポジトリ（IndexedDB と同じ契約）
class MemoryRepo implements SessionRepository {
  readonly sessions = new Map<string, MeetingSession>();
  readonly calls: string[] = [];
  failUpdateTitle = false;
  /** 発言の書き込みを失敗させる */
  failAppend = false;
  /** この会議の削除を失敗させる */
  failDeleteFor: string | null = null;
  /** 入れると、会議の作成・発言の書き込みはこれが終わるまで待つ（ほかのタブに止められた IndexedDB の模擬） */
  createGate: Promise<void> | null = null;
  appendGate: Promise<void> | null = null;
  private n = 0;
  async createSession(title: string, targetLanguage: string): Promise<MeetingSession> {
    this.calls.push('createSession');
    if (this.createGate) await this.createGate;
    const now = Date.now();
    const s: MeetingSession = { sessionId: `ses_${++this.n}`, title, createdAtMs: now, updatedAtMs: now, targetLanguage, blocks: [], usage: emptyUsage() };
    this.sessions.set(s.sessionId, structuredClone(s));
    return s;
  }
  async appendCommittedSegment(sessionId: string, segment: UtteranceSegment): Promise<SpeakerTurnBlock> {
    if (this.appendGate) await this.appendGate;
    if (this.failAppend) throw new Error('模擬: 発言の書き込みに失敗');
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
    this.calls.push(`delete:${sessionId}`);
    if (this.failDeleteFor === sessionId) throw new Error('模擬: 削除に失敗');
    this.sessions.delete(sessionId);
  }
  async updateTitle(sessionId: string, title: string): Promise<void> {
    this.calls.push(`title:${sessionId}:${title}`);
    if (this.failUpdateTitle) throw new Error('模擬: 書き込みに失敗');
    this.need(sessionId).title = title;
  }
  async addPause(sessionId: string, pause: RecordingPause): Promise<void> {
    this.calls.push(`pause:${sessionId}`);
    addPauseTo(this.need(sessionId), pause);
  }
  async renameSpeaker(sessionId: string, speakerId: string, name: string): Promise<void> {
    this.calls.push(`speaker:${sessionId}`);
    setSpeakerName(this.need(sessionId), speakerId, normalizeSpeakerName(name));
  }
  private need(sessionId: string): MeetingSession {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error(`Session not found: ${sessionId}`);
    return s;
  }
}

// ---------------------------------------------------------------- タイトルの変更
{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const titles: string[] = [];
  c.subscribe((e) => {
    if (e.type === 'title') titles.push(e.title);
  });

  // 記録中の会議
  const live = await c.startLiveSession('2026-12-07 14:02 の会議', 'ja');
  c.commitSegment(seg('1', 'speaker_0', 'en', 'Hello', Date.now()));
  check('記録中: 変えられる', (await c.renameShown('  リリース計画の定例  ')) === true);
  check('記録中: 前後の空白を除いて、すぐ表示に出す', c.session?.title === 'リリース計画の定例' && titles.at(-1) === 'リリース計画の定例');
  await c.flush();
  check('記録中: IndexedDB にも保存する（ほかの書き込みと同じ順番で）', repo.sessions.get(live.sessionId)?.title === 'リリース計画の定例', repo.calls.join(' '));
  check('記録中: 発言も保存されたまま', repo.sessions.get(live.sessionId)?.blocks.length === 1);
  check('空のタイトル・同じタイトルは変えない', (await c.renameShown('   ')) === false && (await c.renameShown('リリース計画の定例')) === false);

  // 記録を止めたあと（閲覧）
  c.endLiveSession();
  check('記録後: 変えられる', (await c.renameShown('定例（12/7）')) === true && c.session?.title === '定例（12/7）');
  await c.flush();
  check('記録後: IndexedDB に保存する', repo.sessions.get(live.sessionId)?.title === '定例（12/7）');

  // 保存に失敗しても、このページで記録した会議は表示を変え、あとで保存し直す
  repo.failUpdateTitle = true;
  let storageError: Error | null = null;
  const c2repo = repo;
  const c2 = new SessionController(c2repo, (e) => (storageError = e));
  const live2 = await c2.startLiveSession('会議 2', 'ja');
  check('保存に失敗しても、記録中の会議のタイトルは変わる', (await c2.renameShown('会議 2（改）')) === true && c2.session?.title === '会議 2（改）');
  await c2.flush();
  check('保存の失敗は知らせる', storageError !== null);
  repo.failUpdateTitle = false;
  await c2.flush();
  check('あとで保存し直す', repo.sessions.get(live2.sessionId)?.title === '会議 2（改）');

  // 履歴から開いた会議（このページで記録していない）
  const other = sessionWith('ses_other', Date.now() - 86_400_000, [seg('9', 'speaker_0', 'ja', 'こんにちは', Date.now() - 86_000_000)]);
  repo.sessions.set(other.sessionId, structuredClone(other));
  const c3 = new SessionController(repo, () => undefined);
  await c3.openSession(other.sessionId);
  check('履歴から開いた会議: 変えると IndexedDB に書いてから表示を変える', (await c3.renameShown('昨日の会議')) === true && repo.sessions.get(other.sessionId)?.title === '昨日の会議' && c3.session?.title === '昨日の会議');
  repo.failUpdateTitle = true;
  let threw = false;
  try {
    await c3.renameShown('失敗する名前');
  } catch {
    threw = true;
  }
  repo.failUpdateTitle = false;
  check('履歴から開いた会議: 書き込みに失敗したら例外・表示は変えない', threw && c3.session?.title === '昨日の会議');
  check('履歴から開いた会議: 発言・日時は変えない', repo.sessions.get(other.sessionId)?.blocks.length === 1 && repo.sessions.get(other.sessionId)?.createdAtMs === other.createdAtMs);

  // デモ（保存しない会議）
  const before = repo.calls.length;
  const c4 = new SessionController(repo, () => undefined);
  c4.startEphemeralSession(S.demo.sessionTitle, 'ja');
  check('デモ: タイトルは変えない・保存しない', (await c4.renameShown('別の名前')) === false && c4.session?.title === S.demo.sessionTitle && repo.calls.length === before);
}

// ---------------------------------------------------------------- キーと記録をすべて消す（記録のほう）
{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const a = await c.startLiveSession('A', 'ja');
  c.commitSegment(seg('1', 'speaker_0', 'en', 'Hello', Date.now()));
  let threwLive = false;
  try {
    await c.deleteAllSessions();
  } catch {
    threwLive = true;
  }
  check('すべて消す: 記録中は消さない', threwLive && repo.sessions.size === 1);
  c.endLiveSession();
  await c.flush();
  await c.startLiveSession('B', 'ja');
  c.endLiveSession();
  // 翻訳が消したあとに届いても書き込まない
  c.patchTranslation(a.sessionId, '1', { draftTranslation: '遅れて届いた訳', translationStatus: 'draft_ready' });
  await c.deleteAllSessions();
  await tick(10);
  await c.flush();
  check('すべて消す: 保存した会議がなくなる', repo.sessions.size === 0, String(repo.sessions.size));
  check('すべて消す: 表示を閉じる', c.mode === 'empty' && c.session === null);
  check('すべて消す: 未保存の書き込みも捨てる（作り直さない）', !c.hasPendingWrites() && repo.sessions.size === 0);
  c.patchTranslation(a.sessionId, '1', { refinedTranslation: 'さらに遅れて届いた訳', translationStatus: 'refined' });
  await c.flush();
  check('すべて消す: 消したあとに届いた翻訳で会議を作り直さない', repo.sessions.size === 0);
}

// ---------------------------------------------------------------- Step 2 の監査の指摘（W-1・N-1・N-2）
const gate = (): { wait: Promise<void>; open: () => void } => {
  let open = (): void => undefined;
  const wait = new Promise<void>((r) => (open = r));
  return { wait, open };
};

// W-1: 会議の作成が終わらない（ほかのタブの古い版のアプリが IndexedDB の更新を止めている）
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const t0 = Date.now();
  const live = await c.startLiveSession('止められた会議', 'ja');
  const waited = Date.now() - t0;
  check('W-1: 作成が終わらなくても、待つのは CREATE_WAIT_MS だけで記録を始める', c.mode === 'live' && waited >= 1900 && waited < 4000, `${waited}ms`);
  c.commitSegment(seg('b1', 'speaker_0', 'ja', '止められている間の発言', Date.now()));
  check('W-1: 発言はすぐ表示に出る', c.session?.blocks.length === 1);
  check('W-1: 保存待ちとして残る（離脱の確認が出る）', c.hasPendingWrites());
  check('W-1: 止められている間は保存しない', repo.sessions.size === 0);
  await c.renameShown('止められた会議（改）');
  repo.createGate = null;
  blocked.open();
  await tick(10);
  await c.flush();
  const stored = [...repo.sessions.values()];
  check('W-1: 止められていた作成が終わったら、その会議に保存を続ける（二重に作らない）', stored.length === 1 && repo.calls.filter((x) => x === 'createSession').length === 1, repo.calls.join(' '));
  check('W-1: 止められている間の発言とタイトルが保存される', stored[0]?.blocks[0]?.segments[0]?.originalText === '止められている間の発言' && stored[0]?.title === '止められた会議（改）', JSON.stringify(stored[0]?.title));
  check('W-1: 画面側の ID と保存先の ID を対応づける', c.storedSessionId === stored[0]?.sessionId && live.sessionId !== stored[0]?.sessionId);
  check('W-1: すべて保存できた', !c.hasPendingWrites());
  c.endLiveSession();
}
// W-1: 作成が早く終われば、これまでどおりその会議の ID で記録する
{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const t0 = Date.now();
  const live = await c.startLiveSession('ふつうの会議', 'ja');
  check('W-1: ふつうは待たない・保存先の ID のまま', Date.now() - t0 < 500 && repo.sessions.has(live.sessionId));
  c.endLiveSession();
}

// N-1: 「すべて消す」が保存の順番を待っているあいだに記録が始まったら、何も消さない
{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const a = await c.startLiveSession('A', 'ja');
  const slow = gate();
  repo.appendGate = slow.wait;
  c.commitSegment(seg('n1', 'speaker_0', 'ja', 'はい', Date.now()));
  c.endLiveSession();
  // 保存（発言の書き込み）が止まっているあいだに「すべて消す」を呼ぶ → 順番を待つ
  const del = c.deleteAllSessions();
  let delError: unknown = null;
  del.catch((e: unknown) => (delError = e));
  const b = await c.startLiveSession('B', 'ja');
  repo.appendGate = null;
  slow.open();
  await tick(20);
  check('N-1: 待っているあいだに記録が始まったら、例外を投げる', delError instanceof Error && delError.message === S.settings.data.deleteAllLive, String(delError));
  check('N-1: 何も消さない', repo.sessions.has(a.sessionId) && repo.sessions.has(b.sessionId) && !repo.calls.some((x) => x.startsWith('delete:')), repo.calls.join(' '));
  check('N-1: 記録中の会議は表示されたまま', c.mode === 'live' && c.session?.sessionId === b.sessionId);
  await c.flush();
  check('N-1: 待っていた発言も保存される', repo.sessions.get(a.sessionId)?.blocks.length === 1);
  c.endLiveSession();
}

// N-2: 「すべて消す」が途中で失敗したら、まだ消していない会議の保存待ちの書き込みを捨てない
{
  const repo = new MemoryRepo();
  let storageError: Error | null = null;
  const c = new SessionController(repo, (e) => (storageError = e));
  repo.failAppend = true;
  const a = await c.startLiveSession('A', 'ja');
  c.commitSegment(seg('a1', 'speaker_0', 'ja', 'A の発言', Date.now()));
  c.endLiveSession();
  const b = await c.startLiveSession('B', 'ja');
  c.commitSegment(seg('b1', 'speaker_0', 'ja', 'B の発言', Date.now()));
  c.endLiveSession();
  await c.flush();
  check('N-2: 準備: どちらの発言も保存待ち', storageError !== null && c.hasPendingWrites() && repo.sessions.get(a.sessionId)?.blocks.length === 0);
  repo.failAppend = false;
  repo.failDeleteFor = b.sessionId;
  let threw = false;
  try {
    await c.deleteAllSessions();
  } catch {
    threw = true;
  }
  check('N-2: 途中で失敗したら例外を投げる', threw);
  // 消し終わった会議（A）に、遅れて翻訳が届いても書き込まない・作り直さない
  c.patchTranslation(a.sessionId, 'a1', { draftTranslation: '遅れて届いた訳', translationStatus: 'draft_ready' });
  await tick(10);
  await c.flush();
  check('N-2: 消し終わった会議は消えたまま（翻訳で作り直さない）', !repo.sessions.has(a.sessionId) && repo.sessions.size === 1, [...repo.sessions.keys()].join(','));
  check('N-2: 消せなかった会議の保存待ちの発言は、捨てずに保存する', repo.sessions.get(b.sessionId)?.blocks[0]?.segments[0]?.originalText === 'B の発言');
  check('N-2: 保存待ちは残らない', !c.hasPendingWrites());
  check('N-2: 失敗したので表示は閉じない', c.session?.sessionId === b.sessionId);
  // もう一度消すと、残った会議も消える
  repo.failDeleteFor = null;
  await c.deleteAllSessions();
  check('N-2: もう一度消すと残りも消える', repo.sessions.size === 0 && c.mode === 'empty');
}

// ---------------------------------------------------------------- Step 2 の再監査の指摘（W-A・N-β）
const creates = (repo: MemoryRepo): number => repo.calls.filter((x) => x === 'createSession').length;

// W-A 1・2・4: 作成待ちのあいだに記録の開始が失敗した（発言なし）→ 作られた会議を消す。遅れて届く書き込みで作り直さない
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const live = await c.startLiveSession('開始に失敗する会議', 'ja');
  check('W-A: 作成待ちのあいだ、storedSessionId は仮の ID を返さない', c.storedSessionId === null, String(c.storedSessionId));
  let settled = false;
  const discard = c.discardEmptyLive(live.sessionId).then(() => (settled = true));
  await tick(10);
  check('W-A: 呼んだ側はすぐ戻る（消す処理は作成を待つ）', !settled);
  check('W-A: 捨てた会議は保存待ちに数えない（離脱の確認を出さない）', !c.hasPendingWrites());
  c.endLiveSession();
  c.close();
  repo.createGate = null;
  blocked.open();
  await discard;
  check('W-A: 作成が終わったら、作られた会議を消す', repo.sessions.size === 0, [...repo.sessions.keys()].join(','));
  check('W-A: 作成は 1 回だけ・作られた ID で消す', creates(repo) === 1 && repo.calls.includes('delete:ses_1') && !repo.calls.includes(`delete:${live.sessionId}`), repo.calls.join(' '));
  // 遅れて翻訳・使用量が届いても作り直さない
  c.patchTranslation(live.sessionId, 'x', { draftTranslation: '遅れて届いた訳', translationStatus: 'draft_ready' });
  c.updateUsage(live.sessionId, { ...emptyUsage(), sttAudioSeconds: 3 });
  await tick(10);
  await c.flush();
  check('W-A: 遅れて届いた翻訳・使用量で会議を作り直さない', repo.sessions.size === 0 && creates(repo) === 1 && !c.hasPendingWrites(), repo.calls.join(' '));
}
// W-A: 保存の処理が作成を待っている最中に呼んでも同じ（作成が終わる前に保存先の印を付ける）
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const live = await c.startLiveSession('会議', 'ja');
  await c.renameShown('名前を変えた会議');
  const discard = c.discardEmptyLive(live.sessionId);
  repo.createGate = null;
  blocked.open();
  await discard;
  await c.flush();
  check('W-A: タイトルの変更があっても、会議は残らない', repo.sessions.size === 0 && creates(repo) === 1 && !repo.calls.some((x) => x.startsWith('title:')), repo.calls.join(' '));
}
// W-A 4: 作成が終わったら保存先の ID を返す（記録を続けた場合）
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  await c.startLiveSession('続ける会議', 'ja');
  check('W-A: 作成待ちのあいだは null', c.storedSessionId === null);
  repo.createGate = null;
  blocked.open();
  await tick(10);
  await c.flush();
  check('W-A: 作成が終わったら保存先の ID を返す', c.storedSessionId === 'ses_1', String(c.storedSessionId));
  c.endLiveSession();
}
// W-A 3: 作成がすぐ失敗した（catch の側）→ 再試行でも作らない
{
  const repo = new MemoryRepo();
  const realCreate = repo.createSession.bind(repo);
  let failCreate = true;
  repo.createSession = async (title, lang) => {
    if (failCreate) {
      repo.calls.push('createSession:failed');
      throw new Error('模擬: 作成に失敗');
    }
    return realCreate(title, lang);
  };
  let storageError: Error | null = null;
  const c = new SessionController(repo, (e) => (storageError = e));
  const live = await c.startLiveSession('作成に失敗した会議', 'ja');
  check('W-A: 準備: 作成の失敗を知らせる', storageError !== null);
  check('W-A: 作成に失敗したあいだ、storedSessionId は null', c.storedSessionId === null);
  failCreate = false;
  await c.discardEmptyLive(live.sessionId);
  c.patchTranslation(live.sessionId, 'x', { draftTranslation: '遅れて届いた訳', translationStatus: 'draft_ready' });
  await tick(10);
  await c.flush();
  check('W-A: 作成が失敗済みなら、再試行でも会議を作らない', repo.sessions.size === 0 && creates(repo) === 0 && !c.hasPendingWrites(), repo.calls.join(' '));
  c.endLiveSession();
}
// W-A 5: 発言がある会議には影響しない（作成待ちのあいだの発言はこれまでどおり保存する）
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const live = await c.startLiveSession('発言のある会議', 'ja');
  c.commitSegment(seg('w1', 'speaker_0', 'ja', '作成待ちのあいだの発言', Date.now()));
  await c.discardEmptyLive(live.sessionId);
  repo.createGate = null;
  blocked.open();
  await tick(10);
  await c.flush();
  const stored = [...repo.sessions.values()];
  check('W-A: 発言がある会議は消さない・発言は保存する', stored.length === 1 && stored[0]?.blocks[0]?.segments[0]?.originalText === '作成待ちのあいだの発言' && !repo.calls.some((x) => x.startsWith('delete:')), repo.calls.join(' '));
  c.endLiveSession();
}

// N-β: 「すべて消す」が途中で失敗したとき、表示中の会議を消し終わっていたら閉じる
{
  const repo = new MemoryRepo();
  const c = new SessionController(repo, () => undefined);
  const a = await c.startLiveSession('A', 'ja');
  c.endLiveSession();
  const b = await c.startLiveSession('B', 'ja');
  c.endLiveSession();
  await c.flush();
  // 表示中は A（消し終わる側）。B の削除で失敗させる
  await c.openSession(a.sessionId);
  repo.failDeleteFor = b.sessionId;
  let threw = false;
  try {
    await c.deleteAllSessions();
  } catch {
    threw = true;
  }
  check('N-β: 途中で失敗したら例外を投げる', threw);
  check('N-β: 表示中の会議を消し終わっていたら閉じる', !repo.sessions.has(a.sessionId) && c.mode === 'empty' && c.session === null, `${c.mode} ${c.session?.sessionId}`);
  // 表示中が消していない側なら閉じない（B を消し終わり、表示中の D の削除で失敗させる）
  const d = await c.startLiveSession('D', 'ja');
  c.endLiveSession();
  await c.flush();
  await c.openSession(d.sessionId);
  repo.failDeleteFor = d.sessionId;
  let threw2 = false;
  try {
    await c.deleteAllSessions();
  } catch {
    threw2 = true;
  }
  check('N-β: 表示中が消していない側なら閉じない', threw2 && !repo.sessions.has(b.sessionId) && repo.sessions.has(d.sessionId) && c.session?.sessionId === d.sessionId && c.mode === 'viewing', `${[...repo.sessions.keys()].join(',')} ${c.session?.sessionId}`);
  repo.failDeleteFor = null;
}

// N-α: 閲覧専用のタブの帯は、記録・発言に触れない
check('N-α: 閲覧専用のタブの「止められた」帯は、記録・発言に触れない', !/記録を保存|発言/.test(S.banners.storageBlockedReadOnlyTitle + S.banners.storageBlockedReadOnlyBody) && S.banners.storageBlockedReadOnlyBody.includes('そのタブを閉じると'));

// ---------------------------------------------------------------- Step 2 の再々監査（作成を待ちきれなかったら知らせる）
const stalledEvents = (c: SessionController): boolean[] => {
  const seen: boolean[] = [];
  c.subscribe((e) => {
    if (e.type === 'createStalled') seen.push(e.stalled);
  });
  return seen;
};
// 作成を待ちきれなかったら知らせ、作成が終わったら解除を知らせる
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const seen = stalledEvents(c);
  await c.startLiveSession('待ちきれない会議', 'ja');
  check('再々監査: 作成を待ちきれなかったら知らせる', JSON.stringify(seen) === '[true]', JSON.stringify(seen));
  c.commitSegment(seg('s1', 'speaker_0', 'ja', '待っているあいだの発言', Date.now()));
  check('再々監査: 知らせても記録・表示は続ける', c.mode === 'live' && c.session?.blocks.length === 1);
  repo.createGate = null;
  blocked.open();
  await tick(10);
  check('再々監査: 作成が終わったら解除を知らせる（1 回だけ）', JSON.stringify(seen) === '[true,false]', JSON.stringify(seen));
  await c.flush();
  check('再々監査: 解除のあと、待っていた発言を保存する', [...repo.sessions.values()][0]?.blocks[0]?.segments[0]?.originalText === '待っているあいだの発言');
  c.endLiveSession();
}
// 作成が失敗して終わったときも解除を知らせる（失敗は保存の失敗の帯で知らせる）
{
  const repo = new MemoryRepo();
  const blocked = gate();
  const realCreate = repo.createSession.bind(repo);
  let first = true;
  repo.createSession = async (title, lang) => {
    if (first) {
      first = false;
      await blocked.wait;
      throw new Error('模擬: 待たされたあと作成に失敗');
    }
    return realCreate(title, lang);
  };
  const errors: (Error | null)[] = [];
  const c = new SessionController(repo, (e) => errors.push(e));
  const seen = stalledEvents(c);
  await c.startLiveSession('待たされて失敗する会議', 'ja');
  blocked.open();
  await tick(10);
  check('再々監査: 作成が失敗して終わっても解除を知らせる', JSON.stringify(seen) === '[true,false]', JSON.stringify(seen));
  check('再々監査: 失敗は保存の失敗として知らせる', errors.some((e) => e !== null));
  c.endLiveSession();
  await c.flush();
}
// 待ちきれない作成が 2 つ重なったら、すべて終わってから解除を知らせる
{
  const repo = new MemoryRepo();
  const blocked = gate();
  repo.createGate = blocked.wait;
  const c = new SessionController(repo, () => undefined);
  const seen = stalledEvents(c);
  await c.startLiveSession('1 つ目', 'ja');
  c.endLiveSession();
  await c.startLiveSession('2 つ目', 'ja');
  check('再々監査の監査 Nit-1: 2 つ目の待ちきれなさでも知らせる（閉じた帯を新しい記録で出し直すため）', JSON.stringify(seen) === '[true,true]', JSON.stringify(seen));
  repo.createGate = null;
  blocked.open();
  await tick(10);
  check('再々監査: すべて終わってから解除を 1 回知らせる', JSON.stringify(seen) === '[true,true,false]', JSON.stringify(seen));
  c.endLiveSession();
  await c.flush();
}
// 2 秒以内に作成できたときは知らせない
{
  const repo = new MemoryRepo();
  const slow = gate();
  repo.createGate = slow.wait;
  setTimeout(slow.open, 300);
  const c = new SessionController(repo, () => undefined);
  const seen = stalledEvents(c);
  await c.startLiveSession('すぐ作れる会議', 'ja');
  await tick(10);
  check('再々監査: 2 秒以内に作成できたときは知らせない', seen.length === 0 && c.storedSessionId !== null, JSON.stringify(seen));
  c.endLiveSession();
  await c.flush();
}
// 文言: 待ちきれなかった理由を言い切らない・記録が続くこと・次にすることを書く（§4-C-4）
check(
  '再々監査: 待ちきれない帯の文は、ほかのタブのせいと言い切らず、文字起こしが続くことと次にすることを書く',
  !S.banners.storageStalledBody.includes('開いているため') &&
    S.banners.storageStalledBody.includes('文字起こしは止まらず') &&
    S.banners.storageStalledBody.includes('閉じてください')
);

// N-4: 保存の成否を言い切らない
check('N-4: 再接続・記録の停止の帯で「保存済み」「保存しています」と言い切らない', !/保存済み|保存しています/.test(S.banners.reconnectBody('x') + S.banners.recEndedBody('x')));
// N-3: 消さずに残るものを書く
check('N-3: 確認の文に、用語集・会議の説明は残ることを書く', S.settings.data.confirmDeleteAll.includes('用語集・会議の説明'));
// N-5: タブの音声を取れないブラウザの人への一文
check('N-5: 音声が届かないときの案内に「Chrome / Edge 以外」の一文', S.recording.noAudio.includes('Chrome / Edge 以外のブラウザでは、会議の音声を取れないことがあります'));

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
