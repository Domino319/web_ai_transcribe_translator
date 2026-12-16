/**
 * 記録のあとの翻訳で、どの発言を訳すかを決める（純粋関数。Phase 2 / Step 8-C）。
 * すでにある訳は残し、ない分だけを訳す。翻訳先が違う訳がすでにあれば、全部を訳し直す（1 つの会議に 2 つの言語の訳は持たない）。
 */
import type { MeetingSession, UtteranceSegment } from '../types/contracts';
import { hasTranslationText } from '../storage/sessionBlocks';
import type { BatchItem } from '../translation/batchTranslator';

export interface TranslationPlan {
  /** 会議の全部の発言（古い順） */
  all: BatchItem[];
  /** 訳す発言 */
  items: BatchItem[];
  /** もともと翻訳先の言語なので訳さない発言（'skipped' の印を付ける） */
  skipIds: string[];
  /** 別の言語の訳を置き換えるか */
  replace: boolean;
  /** 訳のある発言が 1 件でもあるか */
  hasTranslation: boolean;
  /** 記録を止めた直後で、リアルタイムの翻訳を待っている発言があるか */
  pending: boolean;
}

export function planTranslation(session: MeetingSession, targetLanguage: string, skipSameLanguage: boolean): TranslationPlan {
  const segments = session.blocks.flatMap((b) => b.segments);
  const hasTranslation = segments.some(hasTranslationText);
  const replace = hasTranslation && session.targetLanguage !== targetLanguage;
  const toItem = (s: UtteranceSegment): BatchItem => ({
    segmentId: s.segmentId,
    speakerId: s.speakerId,
    sourceLanguage: s.detectedLanguage,
    originalText: s.originalText,
    // 置き換えるときは、前の言語の訳を文脈に使わない
    translation: replace ? undefined : (s.refinedTranslation ?? s.draftTranslation),
  });
  const isPending = (s: UtteranceSegment): boolean => s.translationStatus === 'draft_pending' || s.translationStatus === 'refining';
  const items: BatchItem[] = [];
  const skipIds: string[] = [];
  for (const s of segments) {
    if (s.originalText.trim() === '') continue;
    // 記録を止めた直後の、リアルタイムの翻訳を待っている発言は二重に訳さない
    if (isPending(s)) continue;
    if (!replace && hasTranslationText(s)) continue;
    if (skipSameLanguage && s.detectedLanguage === targetLanguage) {
      if (replace || s.translationStatus !== 'skipped') skipIds.push(s.segmentId);
      continue;
    }
    items.push(toItem(s));
  }
  return { all: segments.map(toItem), items, skipIds, replace, hasTranslation, pending: segments.some(isPending) };
}
