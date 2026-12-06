/**
 * 履歴パネルの表示の整形（DOM を使わない。模擬テストから確かめる）。UX 案の画面 6。
 */
import type { MeetingSessionSummary } from '../types/contracts';
import { S } from './strings';

const T = S.history;
const pad2 = (n: number): string => String(n).padStart(2, '0');
const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** まとまりの見出し（今日・この 7 日・年月）。同じ見出しの会議は続けて並べる */
export function historyGroup(createdAtMs: number, nowMs: number): string {
  const today = startOfDay(nowMs);
  if (createdAtMs >= today) return T.groups.today;
  if (createdAtMs >= today - 6 * DAY_MS) return T.groups.week;
  const d = new Date(createdAtMs);
  return T.groups.older(d.getFullYear(), d.getMonth() + 1);
}

/** 開始の時刻（今日は 14:02、今年は 12/04 14:02、それより前は 2025/12/04 14:02） */
export function historyTime(createdAtMs: number, nowMs: number): string {
  const d = new Date(createdAtMs);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (createdAtMs >= startOfDay(nowMs)) return time;
  const md = `${d.getMonth() + 1}/${pad2(d.getDate())}`;
  return d.getFullYear() === new Date(nowMs).getFullYear() ? `${md} ${time}` : `${d.getFullYear()}/${md} ${time}`;
}

/** 言語コードを、その言語での名前にする（en → English、de → Deutsch）。分からなければコードのまま */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

/** 一覧の 1 行目の右（「14:02 · 48 分」） */
export function historyWhen(s: MeetingSessionSummary, nowMs: number): string {
  return `${historyTime(s.createdAtMs, nowMs)} · ${T.minutes(Math.floor(s.durationMs / 60000))}`;
}

/** 一覧の 2 行目（「話者 4 人 · 日本語 / English · 翻訳あり」） */
export function historyMeta(s: MeetingSessionSummary): string {
  if (s.segmentCount === 0) return T.noSegments;
  const parts = [T.speakers(s.speakerCount)];
  if (s.languages.length > 0) parts.push(s.languages.map(languageName).join(' / '));
  parts.push(s.hasTranslation ? T.translated : T.transcriptOnly);
  return parts.join(' · ');
}

/** 言葉で探すときの比べ方（大文字・小文字と全角・半角の違いを無視する） */
export function normalizeForSearch(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}
