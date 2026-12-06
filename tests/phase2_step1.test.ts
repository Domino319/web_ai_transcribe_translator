/** Phase 2 / Step 1: デモの会話を保存しないこと（CLAUDE.md §4-C-3）と、キーの形の案内の模擬テスト */
import type { MeetingSession, SessionRepository, UtteranceSegment } from '../src/types/contracts';
import { SessionController } from '../src/app/sessionController';
import { looksLikeElevenLabsKey } from '../src/ui/keyPanel';
import { ATTRIBUTION, ELEVENLABS_REFERRAL_URL, S } from '../src/ui/strings';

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
check('料金・無料枠に時点を添える', all.includes('2026 年 12 月時点'));
check('帰属表示は規約の文', ATTRIBUTION.startsWith('ElevenLabs and the ElevenLabs logo are registered trademarks'));
check('PR 表記は日本語で紹介リンクであることを書く', S.keyPanel.prText.includes('紹介リンク') && S.keyPanel.prLabel === 'PR');
check('紹介でないリンクに紹介リンクでないことを書く', S.keyPanel.apiKeysNote.includes('紹介リンクではありません') && S.keyPanel.homeLinkNote.includes('紹介リンクではありません'));
check('紹介リンクは PartnerStack のカスタムリンクで、使う人ごとの値を付けない', ELEVENLABS_REFERRAL_URL === 'https://try.elevenlabs.io/vertalingo-app');

if (failed) {
  console.log(`\n${failed} FAILED`);
  process.exitCode = 1;
} else {
  console.log('\nALL PASS');
}
