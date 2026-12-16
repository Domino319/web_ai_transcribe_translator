/** ローカルエクスポート（JSON / Markdown）。ファイルはブラウザ内で生成し、外部送信しない。 */
import type { AllSessionsExportJson, MeetingSession, SessionExportJson, UtteranceSegment } from '../types/contracts';
import { formatDateTime, formatElapsed, formatFileStamp, languageBadge, sessionClock, speakerDisplayName } from '../utils/format';
import { S, type Strings } from '../ui/strings';
import { interleavePauses } from './sessionBlocks';

/** ダウンロードの中身を捨てるまでの時間。iPhone の Safari は保存の確認を出すので、すぐに捨てると確認の間に中身がなくなる（Phase 2 / Step 8-B） */
const REVOKE_AFTER_MS = 60_000;

export function toExportJson(session: MeetingSession): SessionExportJson {
  return {
    schemaVersion: '1.0',
    exportedAtIso: new Date().toISOString(),
    session,
  };
}

/** すべての会議を 1 つの JSON にまとめる（新しい順。設定の「すべて書き出す」） */
export function toAllSessionsExportJson(sessions: MeetingSession[]): AllSessionsExportJson {
  return {
    schemaVersion: '1.0',
    exportedAtIso: new Date().toISOString(),
    sessions: [...sessions].sort((a, b) => b.createdAtMs - a.createdAtMs),
  };
}

/** 確定訳（Opus）を優先し、なければ仮訳（Haiku） */
function bestTranslation(seg: UtteranceSegment): string | undefined {
  const t = seg.refinedTranslation ?? seg.draftTranslation;
  return t && t.trim() !== '' ? t : undefined;
}

/** Markdown 内で 1 行に収めるため改行を空白に畳む */
function oneLine(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, ' ').trim();
}

/**
 * `[HH:MM:SS] Speaker 1 (EN): 原文 / 確定訳` 形式（docs/meeting_translator_plan.md §3.6）。
 * セッション内に訳文が 1 件もなければ原文のみの形式にする。
 * 見出し・項目名は書き出すときの表示の言語（T。既定は今の画面の辞書。Phase 2 / Step 6）。JSON の形は変えない。
 */
export function toMarkdown(session: MeetingSession, T: Strings['exportMd'] = S.exportMd): string {
  const segments = session.blocks.flatMap((b) => b.segments);
  const hasAnyTranslation = segments.some((s) => bestTranslation(s) !== undefined);
  const clock = sessionClock(session);
  const lines: string[] = [
    `# ${session.title}`,
    '',
    // 音声ファイルから作った会議は、録音した時刻が分からないので「開始」とは書かない（Phase 2 / Step 8-A）
    ...(session.source
      ? [
          `- ${T.file}: ${oneLine(session.source.fileName)}`,
          `- ${T.fileDuration}: ${formatElapsed(session.source.durationMs)}`,
          `- ${T.imported}: ${formatDateTime(session.createdAtMs)}`,
        ]
      : [`- ${T.started}: ${formatDateTime(session.createdAtMs)}`]),
    `- ${T.updated}: ${formatDateTime(session.updatedAtMs)}`,
    `- ${T.segments}: ${segments.length}`,
  ];
  if (hasAnyTranslation) lines.push(`- ${T.target}: ${session.targetLanguage}`);
  lines.push('');

  // 一時停止した区間は、再開のあとの最初の発言の前に 1 行で書く（Phase 2 / Step 6.5）
  for (const item of interleavePauses(session.blocks, session.pauses)) {
    if (item.type === 'pause') {
      lines.push(T.pause(clock(item.pause.startedAtMs), clock(item.pause.endedAtMs)));
      lines.push('');
      continue;
    }
    for (const seg of item.block.segments) {
      const head = `[${clock(seg.timestampMs)}] ${speakerDisplayName(seg.speakerId, session.speakerNames)} (${languageBadge(seg.detectedLanguage)})`;
      const original = oneLine(seg.originalText);
      const translation = hasAnyTranslation ? bestTranslation(seg) : undefined;
      lines.push(translation ? `${head}: ${original} / ${oneLine(translation)}` : `${head}: ${original}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

function safeFileBase(session: MeetingSession): string {
  const title = session.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
  return `${formatFileStamp(session.createdAtMs)}_${title || 'session'}`;
}

function downloadText(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}

export function downloadSessionJson(session: MeetingSession): void {
  downloadText(
    `${safeFileBase(session)}.json`,
    JSON.stringify(toExportJson(session), null, 2),
    'application/json'
  );
}

export function downloadSessionMarkdown(session: MeetingSession): void {
  downloadText(`${safeFileBase(session)}.md`, toMarkdown(session), 'text/markdown');
}

export async function copySessionMarkdown(session: MeetingSession): Promise<void> {
  await navigator.clipboard.writeText(toMarkdown(session));
}

export function downloadAllSessionsJson(sessions: MeetingSession[]): void {
  downloadText(
    `vertalingo_all_${formatFileStamp(Date.now())}.json`,
    JSON.stringify(toAllSessionsExportJson(sessions), null, 2),
    'application/json'
  );
}
