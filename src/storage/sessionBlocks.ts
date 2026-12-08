/**
 * SpeakerTurnBlock の結合・更新ロジック（純粋関数）
 * IndexedDB リポジトリと画面側のインメモリ状態の両方から使い、結合ルールを 1 か所に集約する。
 */
import type {
  MeetingSession,
  MeetingSessionSummary,
  SessionRepository,
  SpeakerTurnBlock,
  UtteranceSegment,
} from '../types/contracts';
import { S } from '../ui/strings';

/** 翻訳結果パッチ（contracts.ts の SessionRepository.updateSegmentTranslation から導出） */
export type SegmentTranslationPatch = Parameters<SessionRepository['updateSegmentTranslation']>[2];

/**
 * 確定発話をブロック列へ追加する。直前ブロックと同一 speakerId なら同じブロックへ連結（CLAUDE.md §4-3）。
 * `blocks` を破壊的に更新し、追加先のブロックを返す。
 */
export function appendSegmentToBlocks(
  blocks: SpeakerTurnBlock[],
  sessionId: string,
  segment: UtteranceSegment
): SpeakerTurnBlock {
  const last = blocks.length > 0 ? blocks[blocks.length - 1] : undefined;
  if (last && last.speakerId === segment.speakerId) {
    last.segments.push(segment);
    last.updatedAtMs = segment.timestampMs;
    return last;
  }
  const block: SpeakerTurnBlock = {
    // 先頭セグメント ID から決定的に生成し、画面側のインメモリ状態と IndexedDB で ID を一致させる
    blockId: `blk_${segment.segmentId}`,
    sessionId,
    speakerId: segment.speakerId,
    startedAtMs: segment.timestampMs,
    updatedAtMs: segment.timestampMs,
    segments: [segment],
  };
  blocks.push(block);
  return block;
}

/** segmentId でセグメントを探す（新しい発話ほど更新されやすいため末尾から探索） */
export function findSegment(
  blocks: SpeakerTurnBlock[],
  segmentId: string
): { block: SpeakerTurnBlock; segment: UtteranceSegment } | null {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    for (let j = block.segments.length - 1; j >= 0; j--) {
      if (block.segments[j].segmentId === segmentId) return { block, segment: block.segments[j] };
    }
  }
  return null;
}

/** 翻訳結果パッチを適用する。見つかったブロックを返す */
export function applyTranslationPatch(
  blocks: SpeakerTurnBlock[],
  segmentId: string,
  patch: SegmentTranslationPatch
): SpeakerTurnBlock | null {
  const found = findSegment(blocks, segmentId);
  if (!found) return null;
  Object.assign(found.segment, patch);
  return found.block;
}

/** 翻訳の途中でページが閉じられ、完了しないまま保存された発話を確定状態へ直す（`blocks` を破壊的に更新） */
export function settleInterruptedTranslations(blocks: SpeakerTurnBlock[]): void {
  for (const segment of blocks.flatMap((b) => b.segments)) {
    if (segment.translationStatus === 'draft_pending') {
      segment.translationStatus = 'error';
      segment.translationError = S.translationEngine.interrupted;
    } else if (segment.translationStatus === 'refining') {
      segment.translationStatus = 'draft_ready';
    }
  }
}

export function countSegments(blocks: SpeakerTurnBlock[]): number {
  let n = 0;
  for (const b of blocks) n += b.segments.length;
  return n;
}

/** 訳文（仮訳・精製した訳）があるか */
function hasTranslationText(segment: UtteranceSegment): boolean {
  return [segment.refinedTranslation, segment.draftTranslation].some((t) => t !== undefined && t.trim() !== '');
}

/** 一覧表示用のサマリーを作る（IndexedDB の summaries と、版 2 への更新時の作り直しで使う） */
export function summarizeSession(session: MeetingSession): MeetingSessionSummary {
  const segments = session.blocks.flatMap((b) => b.segments);
  const speakers = new Set(segments.map((s) => s.speakerId));
  const langCount = new Map<string, number>();
  for (const s of segments) {
    const lang = s.detectedLanguage.trim().toLowerCase();
    if (lang === '' || lang === 'unknown') continue;
    langCount.set(lang, (langCount.get(lang) ?? 0) + 1);
  }
  const lastAt = segments.reduce((max, s) => Math.max(max, s.timestampMs), session.createdAtMs);
  return {
    sessionId: session.sessionId,
    title: session.title,
    createdAtMs: session.createdAtMs,
    updatedAtMs: session.updatedAtMs,
    segmentCount: segments.length,
    estimatedCostUsd: session.usage.estimatedCostUsd,
    durationMs: segments.length > 0 ? lastAt - session.createdAtMs : 0,
    speakerCount: speakers.size,
    // 多い順。同じ数なら先に出た順（Map は挿入順を保ち、sort は安定）
    languages: [...langCount].sort((a, b) => b[1] - a[1]).map(([lang]) => lang),
    hasTranslation: segments.some(hasTranslationText),
  };
}
