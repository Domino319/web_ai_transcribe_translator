/** 表示・エクスポート共通の整形ユーティリティ */

const pad2 = (n: number): string => String(n).padStart(2, '0');

/** epoch ms → "HH:MM:SS"（ローカル時刻） */
export function formatClock(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** epoch ms → "YYYY-MM-DD HH:MM"（ローカル時刻） */
export function formatDateTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** ファイル名用 "YYYYMMDD-HHMM" */
export function formatFileStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/** 秒 → "M:SS" */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** "speaker_0" → "Speaker 1"。形式外の ID はそのまま表示する。 */
export function speakerLabel(speakerId: string): string {
  const m = /^speaker_(\d+)$/.exec(speakerId);
  return m ? `Speaker ${Number(m[1]) + 1}` : speakerId;
}

/** 話者の表示名（名前を付けていればその名前、なければ Speaker 1 など。Phase 2 / Step 7-A） */
export function speakerDisplayName(speakerId: string, names?: Readonly<Record<string, string>>): string {
  const name = names?.[speakerId];
  return name ? name : speakerLabel(speakerId);
}

/** 話者ごとの色分けインデックス（0〜7） */
export function speakerColorIndex(speakerId: string): number {
  const m = /^speaker_(\d+)$/.exec(speakerId);
  if (m) return Number(m[1]) % 8;
  let h = 0;
  for (const ch of speakerId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 8;
}

export function languageBadge(code: string): string {
  return code && code !== 'unknown' ? code.toUpperCase() : '??';
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}
