/**
 * 音声ファイルの文字起こし（Scribe のファイル用 API）の単語の列を、読みやすい発言にまとめる（純粋関数。Phase 2 / Step 8-A）。
 * ユーザーの Android アプリ（airecorder の ElevenLabsStt.group）の処理を移したもの。
 *
 * 次のどれかで区切る:
 * - 話者が変わった
 * - 文末のあとに 1.5 秒を超える間があいた、または文の途中でも 4 秒を超える間があいた（言いよどみでは区切らない）
 * - 文末で、40 文字を超えている、または文字の種類（日本語と英語など）が変わった
 * - 2,000 文字を超えた（句読点の付かない音声のための保険。airecorder の 400 文字は文の途中で切れるのでやめた。2026-12-16）
 */

/** 応答の words の 1 つ（docs/api_spec_verified.md §6.8） */
export interface FileWord {
  text: string;
  /** 'word' | 'spacing' | 'audio_event' */
  type: string;
  startSec: number | null;
  endSec: number | null;
  speakerId: string | null;
}

/** まとめた発言 */
export interface FileUtterance {
  startSec: number;
  endSec: number;
  speakerId: string | null;
  text: string;
}

const SENTENCE_END = '。.!?！？';
/** 次の単語の頭にくっつくことがある文末の記号（「.NET」を壊さないよう、全角だけ） */
const LEADING_MARKS = '。！？';
const ABBREVIATIONS: ReadonlySet<string> = new Set([
  'mr.', 'mrs.', 'ms.', 'dr.', 'st.', 'vs.', 'etc.', 'e.g.', 'i.e.', 'no.', 'jr.', 'sr.', 'inc.', 'co.',
]);
const PAUSE_AFTER_SENTENCE_S = 1.5;
const PAUSE_ANYWHERE_S = 4;
const SENTENCE_MIN_CHARS = 40;
const MAX_CHARS = 2000;
/** 文末の記号のあとに付く、閉じる引用符・かっこ（「that's it.'"」「です。」」） */
const CLOSERS = '"\'”’»)]」』）】';
/** 引用のあとに文が続く印: 小文字（he said）、「と」「っ」（と言った・って） */
const CONTINUES = /^[\p{Ll}\u3068\u3063]/u;

/**
 * 文末で終わっているか（「Mr.」などの略語は文末とみなさない）。
 * 引用の直後に文が続くとき（「"Really?" he said」「『はい。』と言った」）は、文末とみなさない
 * @param next 次の単語
 */
function endsSentence(buf: string, next: string): boolean {
  let s = buf.trimEnd();
  const closed = s !== '' && CLOSERS.includes(s[s.length - 1]);
  while (s !== '' && CLOSERS.includes(s[s.length - 1])) s = s.slice(0, -1);
  if (closed && CONTINUES.test(next.trimStart())) return false;
  if (s === '' || !SENTENCE_END.includes(s[s.length - 1])) return false;
  // 「(e.g.」のように、略語の前にかっこ・引用符が付くこともある
  return !ABBREVIATIONS.has(s.slice(s.lastIndexOf(' ') + 1).replace(/^[\p{Ps}\p{Pi}\x22\x27]+/u, '').toLowerCase());
}

/** 文字の多くがラテン文字（英語など）か。文字がなければ null（数字・記号だけ） */
export function isMostlyLatin(s: string): boolean | null {
  let latin = 0;
  let other = 0;
  for (const c of s) {
    if (!/\p{L}/u.test(c)) continue;
    if (/\p{Script=Latin}/u.test(c)) latin++;
    else other++;
  }
  return latin + other === 0 ? null : latin > other;
}

export function groupWords(words: readonly FileWord[]): FileUtterance[] {
  const out: FileUtterance[] = [];
  let buf = '';
  let start = -1;
  let end = 0;
  let speaker: string | null = null;
  const flush = (): void => {
    const text = buf.trim();
    if (text !== '') out.push({ startSec: Math.max(0, start), endSec: end, speakerId: speaker, text });
    buf = '';
    start = -1;
  };
  for (const w of words) {
    // 笑い声などの印は入れない（要求でも tag_audio_events を切っている）
    if (w.type === 'audio_event') continue;
    let text = w.text;
    if (w.type === 'word') {
      const at = w.startSec ?? end;
      // 日本語から英語に変わる所で、前の文の「。」が次の単語の頭に付くことがある（「。Hello,」）。前の発言に戻す
      let lead = 0;
      while (lead < text.length && LEADING_MARKS.includes(text[lead])) lead++;
      if (lead > 0 && lead < text.length) {
        buf += text.slice(0, lead);
        text = text.slice(lead);
      }
      // 句読点だけの単語（日本語の「。」は 1 つの単語で来る）は、いつも前の発言に付ける。開きかっこは次の発言のもの
      if (start >= 0 && /^[\p{P}\s]+$/u.test(text) && !/[\p{Ps}\p{Pi}]/u.test(text)) {
        // end は動かさない（遅れて来た句点が、そのあとの長い間を隠さないように）
        buf += text;
        continue;
      }
      const ended = endsSentence(buf, text);
      const gap = at - end;
      const speakerChanged = w.speakerId !== null && speaker !== null && w.speakerId !== speaker;
      const longPause = start >= 0 && ((ended && gap > PAUSE_AFTER_SENTENCE_S) || gap > PAUSE_ANYWHERE_S);
      let sentenceDone = false;
      if (ended) {
        const script = isMostlyLatin(text);
        sentenceDone = buf.length > SENTENCE_MIN_CHARS || (script !== null && script !== isMostlyLatin(buf));
      }
      if (speakerChanged || longPause || sentenceDone || buf.length > MAX_CHARS) flush();
      if (start < 0) start = at;
      speaker = w.speakerId ?? speaker;
      end = w.endSec ?? at;
    }
    buf += text;
  }
  flush();
  return out;
}
