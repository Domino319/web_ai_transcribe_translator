/**
 * SpeakerTurnBlock の結合・更新ロジック（純粋関数）
 * IndexedDB リポジトリと画面側のインメモリ状態の両方から使い、結合ルールを 1 か所に集約する。
 */
import type {
  MeetingSession,
  MeetingSessionSummary,
  RecordingPause,
  SessionRepository,
  SpeakerTurnBlock,
  TranslationBatch,
  UtteranceSegment,
} from '../types/contracts';
import { S } from '../ui/strings';

/** 翻訳結果パッチ（contracts.ts の SessionRepository.updateSegmentTranslation から導出） */
export type SegmentTranslationPatch = Parameters<SessionRepository['updateSegmentTranslation']>[2];

/** 一時停止の区間が、ある時刻から別の時刻までのあいだに入っているか（Phase 2 / Step 6.5） */
function pauseBetween(pauses: readonly RecordingPause[], fromMs: number, toMs: number): boolean {
  return pauses.some((p) => p.startedAtMs >= fromMs && p.endedAtMs <= toMs);
}

/**
 * 確定発話をブロック列へ追加する。直前ブロックと同一 speakerId なら同じブロックへ連結（CLAUDE.md §4-3）。
 * ただし、直前ブロックとのあいだに一時停止の区間があれば結合せず、新しいブロックにする（Phase 2 / Step 6.5。
 * 区切りの行をブロックのあいだに出すため。再開のあとは話者の番号が振り直されることもある）。
 * `blocks` を破壊的に更新し、追加先のブロックを返す。
 */
export function appendSegmentToBlocks(
  blocks: SpeakerTurnBlock[],
  sessionId: string,
  segment: UtteranceSegment,
  pauses: readonly RecordingPause[] = []
): SpeakerTurnBlock {
  const last = blocks.length > 0 ? blocks[blocks.length - 1] : undefined;
  if (last && last.speakerId === segment.speakerId && !pauseBetween(pauses, last.updatedAtMs, segment.timestampMs)) {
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

/** 一時停止の区間を足す（同じ startedAtMs の区間がすでにあれば足さない）。足したら true（Phase 2 / Step 6.5） */
export function addPauseTo(session: MeetingSession, pause: RecordingPause): boolean {
  const pauses = (session.pauses ??= []);
  if (pauses.some((p) => p.startedAtMs === pause.startedAtMs)) return false;
  pauses.push({ startedAtMs: pause.startedAtMs, endedAtMs: pause.endedAtMs });
  pauses.sort((a, b) => a.startedAtMs - b.startedAtMs);
  return true;
}

/** 話者の名前の長さの上限（文字数。Phase 2 / Step 7-A） */
export const SPEAKER_NAME_MAX = 40;

/** 話者の名前を整える（前後の空白・改行などの制御文字を除き、上限の長さで切る） */
export function normalizeSpeakerName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return Array.from(cleaned).slice(0, SPEAKER_NAME_MAX).join('').trim();
}

/**
 * 話者の名前を付ける・消す（Phase 2 / Step 7-A）。name は normalizeSpeakerName で整えた値。空なら消す。
 * @returns 変わったら true
 */
export function setSpeakerName(session: MeetingSession, speakerId: string, name: string): boolean {
  const current = session.speakerNames?.[speakerId] ?? '';
  if (current === name) return false;
  const names = { ...(session.speakerNames ?? {}) };
  if (name === '') delete names[speakerId];
  else names[speakerId] = name;
  if (Object.keys(names).length === 0) delete session.speakerNames;
  else session.speakerNames = names;
  return true;
}

export type BlockOrPause = { type: 'block'; block: SpeakerTurnBlock } | { type: 'pause'; pause: RecordingPause };

/**
 * ブロックと一時停止の区間を、表示・書き出しの順に並べる（Phase 2 / Step 6.5）。
 * 区間は、区間の始まりより後に始まった最初のブロックの前に置く。そのあとにブロックがなければ末尾に置く。
 * ブロックは区間をまたがない（appendSegmentToBlocks）ので、区間の始まりと同じ時刻に始まったブロックは区間の前のもの
 * （区間の始まりは、直前の発言の確定を待ってから決める。同じミリ秒になりうる。Gemini の監査 W-4）
 */
export function interleavePauses(blocks: readonly SpeakerTurnBlock[], pauses: readonly RecordingPause[] = []): BlockOrPause[] {
  const rest = [...pauses].sort((a, b) => a.startedAtMs - b.startedAtMs);
  const out: BlockOrPause[] = [];
  for (const block of blocks) {
    while (rest.length > 0 && (rest[0]?.startedAtMs ?? Infinity) < block.startedAtMs) {
      const pause = rest.shift();
      if (pause) out.push({ type: 'pause', pause });
    }
    out.push({ type: 'block', block });
  }
  for (const pause of rest) out.push({ type: 'pause', pause });
  return out;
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

/**
 * 記録のあとの翻訳の 1 回分を会議に反映する（`session` を破壊的に更新。Phase 2 / Step 8-C）。見つからない発言は飛ばす。
 * @returns 変わったブロック
 */
export function applyTranslationBatch(session: MeetingSession, batch: TranslationBatch): SpeakerTurnBlock[] {
  const results = new Map(batch.segments.map((s) => [s.segmentId, s.result]));
  const changed: SpeakerTurnBlock[] = [];
  for (const block of session.blocks) {
    let touched = batch.clearExisting;
    for (const s of block.segments) {
      const r = results.get(s.segmentId);
      if (!r && !batch.clearExisting) continue;
      touched = true;
      delete s.draftTranslation;
      delete s.refinedTranslation;
      delete s.translationError;
      s.translationStatus = 'off';
      if (s.modelsUsed) s.modelsUsed = { stt: s.modelsUsed.stt };
      if (r?.kind === 'translated') {
        s.refinedTranslation = r.text;
        s.translationStatus = 'refined';
        s.modelsUsed = { stt: s.modelsUsed?.stt ?? '', refine: r.model };
      } else if (r?.kind === 'skipped') {
        s.translationStatus = 'skipped';
      } else if (r?.kind === 'failed') {
        s.translationStatus = 'error';
        s.translationError = r.message;
      }
    }
    if (touched) changed.push(block);
  }
  // 訳が 1 件も入らない回（失敗の印だけなど）では、今ある訳の言語を変えない
  if (batch.clearExisting || batch.segments.some((s) => s.result.kind === 'translated')) session.targetLanguage = batch.targetLanguage;
  return changed;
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
export function hasTranslationText(segment: UtteranceSegment): boolean {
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
    // 音声ファイルから作った会議は、音声の長さが分かっている（Phase 2 / Step 8-A）
    durationMs: session.source ? session.source.durationMs : segments.length > 0 ? lastAt - session.createdAtMs : 0,
    speakerCount: speakers.size,
    // 多い順。同じ数なら先に出た順（Map は挿入順を保ち、sort は安定）
    languages: [...langCount].sort((a, b) => b[1] - a[1]).map(([lang]) => lang),
    hasTranslation: segments.some(hasTranslationText),
  };
}
