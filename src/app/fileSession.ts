/**
 * 音声ファイルの文字起こしの結果から、保存する会議の記録を作る（純粋関数。Phase 2 / Step 8-A）。
 * 発言の時刻は「読み込んだ時刻＋音声の先頭からの経過時間」で持ち、表示では経過時間にする（utils/format.ts の sessionClock）。
 */
import type { MeetingSession, UtteranceSegment } from '../types/contracts';
import { FILE_STT_MODEL, type FileTranscript } from '../stt/fileTranscriber';
import { groupWords, isMostlyLatin, type FileUtterance } from '../stt/groupWords';
import { normalizeLanguageCode } from '../stt/languageCode';
import { createEmptyUsage } from '../storage/indexedDbSessionRepository';
import { appendSegmentToBlocks } from '../storage/sessionBlocks';
import { sttFileCostUsd } from '../translation/pricing';
import { newId } from '../utils/format';

/** 会議のタイトルの長さの上限（index.html の入力欄の maxlength と同じ） */
const TITLE_MAX = 100;

/** ファイル名から拡張子を除いてタイトルにする */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.\s]{1,5}$/, '').trim() || name.trim();
  return Array.from(base).slice(0, TITLE_MAX).join('');
}

/**
 * 発言の言語。API はファイル全体で 1 つの言語しか返さないので、文字から確実に分かるもの（かな → ja、ハングル → ko）を先に使う。
 * それ以外は、文字の種類がファイル全体と合うときだけ全体の言語にし、合わなければ unknown（誤った言語名を出さない）
 */
function utteranceLanguage(text: string, fileLanguage: string, fileLatin: boolean | null): string {
  const latin = isMostlyLatin(text);
  if (latin === false) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
    if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  }
  return latin === null || latin === fileLatin ? fileLanguage : 'unknown';
}

/** 発言が 1 つもなければ null（保存しない） */
export function buildFileSession(
  transcript: FileTranscript,
  opts: { fileName: string; nowMs: number; targetLanguage: string; withKeyterms: boolean }
): MeetingSession | null {
  let utterances: FileUtterance[] = groupWords(transcript.words);
  // 単語の時刻がなく文だけ返ったとき
  if (utterances.length === 0 && transcript.text.trim() !== '') {
    utterances = [{ startSec: 0, endSec: 0, speakerId: null, text: transcript.text.trim() }];
  }
  if (utterances.length === 0) return null;

  const durationSec = transcript.durationSec ?? utterances[utterances.length - 1].endSec;
  const language = normalizeLanguageCode(transcript.languageCode);
  const fileLatin = isMostlyLatin(transcript.text);
  const session: MeetingSession = {
    sessionId: newId('ses'),
    title: titleFromFileName(opts.fileName),
    createdAtMs: opts.nowMs,
    updatedAtMs: opts.nowMs,
    targetLanguage: opts.targetLanguage,
    blocks: [],
    usage: {
      ...createEmptyUsage(),
      sttAudioSeconds: durationSec,
      estimatedCostUsd: sttFileCostUsd(durationSec, opts.withKeyterms),
    },
    source: { kind: 'file', fileName: opts.fileName, durationMs: Math.round(durationSec * 1000) },
  };
  for (const u of utterances) {
    const segment: UtteranceSegment = {
      segmentId: newId('seg'),
      timestampMs: opts.nowMs + Math.round(u.startSec * 1000),
      speakerId: u.speakerId ?? 'speaker_0',
      detectedLanguage: utteranceLanguage(u.text, language, fileLatin),
      originalText: u.text,
      translationStatus: 'off',
      modelsUsed: { stt: FILE_STT_MODEL },
    };
    appendSegmentToBlocks(session.blocks, session.sessionId, segment);
  }
  return session;
}
