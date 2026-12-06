/** ローカルエクスポート（JSON / Markdown）。ファイルはブラウザ内で生成し、外部送信しない。 */
import type { AllSessionsExportJson, MeetingSession, SessionExportJson, UtteranceSegment } from '../types/contracts';
import { formatClock, formatDateTime, formatFileStamp, languageBadge, speakerLabel } from '../utils/format';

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
 */
export function toMarkdown(session: MeetingSession): string {
  const segments = session.blocks.flatMap((b) => b.segments);
  const hasAnyTranslation = segments.some((s) => bestTranslation(s) !== undefined);
  const lines: string[] = [
    `# ${session.title}`,
    '',
    `- 開始: ${formatDateTime(session.createdAtMs)}`,
    `- 最終更新: ${formatDateTime(session.updatedAtMs)}`,
    `- 発言数: ${segments.length}`,
  ];
  if (hasAnyTranslation) lines.push(`- 翻訳先言語: ${session.targetLanguage}`);
  lines.push('');

  for (const block of session.blocks) {
    for (const seg of block.segments) {
      const head = `[${formatClock(seg.timestampMs)}] ${speakerLabel(seg.speakerId)} (${languageBadge(seg.detectedLanguage)})`;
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
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
