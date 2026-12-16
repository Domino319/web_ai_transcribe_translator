/**
 * 音声ファイルの文字起こし（Scribe のファイル用 API。docs/api_spec_verified.md §6.8。Phase 2 / Step 8-A）
 *
 * ファイルはブラウザから ElevenLabs に直接送る。Worker は使い捨てトークンの発行だけをする（CLAUDE.md §3-1）。
 * 失敗しても自動では送り直さない（応答の前に切れたときは、ElevenLabs では処理が済んで料金がかかっていることがあるため）。
 * @security API キー・トークン・用語集・文字起こしの中身をログに出さない。エラーの文にもトークンを入れない。
 */
import { S } from '../ui/strings';
import type { FileWord } from './groupWords';
import { fetchScribeToken } from './tokenClient';

const ENDPOINT = 'https://api.elevenlabs.io/v1/speech-to-text';
/** リアルタイムの scribe_v3_live とは別のモデル */
export const FILE_STT_MODEL = 'scribe_v3';
/** 5.0 GB 未満（§6.8） */
const MAX_BYTES = 5_000_000_000;
/** 種類が分からない・audio/ や video/ で始まらないことがある音声の拡張子 */
const AUDIO_EXTENSIONS = /\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|wma|amr|3gp|webm|mp4|mov|mkv|avi|mpe?g)$/i;

export class FileTranscribeError extends Error {
  constructor(
    message: string,
    /** 失敗したが、ElevenLabs では処理されて料金がかかっている可能性がある */
    readonly maybeCharged = false
  ) {
    super(message);
    this.name = 'FileTranscribeError';
  }
}

/** 利用者が取り消した */
export class FileTranscribeCancelled extends Error {
  constructor(
    /** ファイルを送り終わったあとに取り消した（ElevenLabs では処理が進み、料金がかかっている可能性がある） */
    readonly maybeCharged: boolean
  ) {
    super('cancelled');
    this.name = 'FileTranscribeCancelled';
  }
}

export interface FileTranscript {
  languageCode: string | null;
  text: string;
  words: FileWord[];
  /** 音声の長さ（秒）。応答になければ null */
  durationSec: number | null;
}

/** 送る前に分かる問題（なければ null） */
export function checkFile(file: { name: string; size: number; type: string }): string | null {
  const T = S.fileImport;
  if (file.size === 0) return T.errorEmpty;
  if (file.size >= MAX_BYTES) return T.errorTooLarge;
  if (!/^(audio|video)\//.test(file.type) && !AUDIO_EXTENSIONS.test(file.name)) return T.errorNotAudio;
  return null;
}

/** ファイル用の API が受け付ける用語だけにする（50 文字・5 語まで、使えない記号なし: §6.8）。1 語の誤りで全体を失敗させないため */
export function usableKeyterms(keyterms: readonly string[]): string[] {
  return keyterms
    .map((t) => t.trim())
    .filter((t) => t !== '' && t.length <= 50 && t.split(/\s+/).length <= 5 && !/[<>{}[\]\\]/.test(t));
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numberOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 応答の本文を確かめて読む。形が違えば null */
export function parseTranscript(body: string): FileTranscript | null {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(data) || typeof data.text !== 'string' || !Array.isArray(data.words)) return null;
  const words: FileWord[] = [];
  for (const w of data.words as unknown[]) {
    if (!isObject(w) || typeof w.text !== 'string') continue;
    words.push({
      text: w.text,
      type: typeof w.type === 'string' ? w.type : 'word',
      startSec: numberOrNull(w.start),
      endSec: numberOrNull(w.end),
      speakerId: typeof w.speaker_id === 'string' && w.speaker_id !== '' ? w.speaker_id : null,
    });
  }
  return {
    languageCode: typeof data.language_code === 'string' ? data.language_code : null,
    text: data.text,
    words,
    durationSec: numberOrNull(data.audio_duration_secs),
  };
}

/** ElevenLabs のエラーの応答から、画面に出す文を選ぶ */
export function upstreamErrorMessage(status: number, body: string): string {
  const T = S.fileImport;
  let code = '';
  let kind = '';
  let detailText = '';
  try {
    const data: unknown = JSON.parse(body);
    const detail = isObject(data) ? data.detail : null;
    if (isObject(detail)) {
      code = typeof detail.code === 'string' ? detail.code : '';
      kind = typeof detail.status === 'string' ? detail.status : '';
      detailText = typeof detail.message === 'string' ? detail.message.slice(0, 200) : '';
    }
  } catch {
    // 本文が読めなければ、状態の番号だけで伝える
  }
  if (code === 'invalid_audio' || kind === 'invalid_content') return T.errorInvalidAudio;
  if (status === 402 || /quota|credit|billing/i.test(`${code} ${kind}`)) return T.errorQuota;
  if (status === 429) return T.errorBusy;
  return T.errorUpstream(status, detailText);
}

/**
 * ファイルを送って文字起こしする。
 * @param onProgress 送信の進み具合（0〜1。1 は送り終わって文字起こしを待っているとき）
 * @throws FileTranscribeCancelled 取り消した / FileTranscribeError・TokenError 失敗した
 */
export async function transcribeFile(params: {
  apiKey: string;
  file: File;
  keyterms: readonly string[];
  signal: AbortSignal;
  onProgress: (sent: number) => void;
  /** スマートフォンなど、隠れたページの通信が止められることのある端末か（切れたときの理由の文に使う。Phase 2 / Step 8-B） */
  phone: boolean;
}): Promise<FileTranscript> {
  const { file, signal, onProgress } = params;
  let wasHidden = false;
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') wasHidden = true;
  };
  let token: string;
  try {
    token = await fetchScribeToken(params.apiKey, 'batch', signal);
  } catch (e) {
    // トークンを待つ間に取り消したら、通信のエラーではなく取り消しとして扱う
    if (signal.aborted) throw new FileTranscribeCancelled(false);
    throw e;
  }
  if (signal.aborted) throw new FileTranscribeCancelled(false);

  const form = new FormData();
  form.append('model_id', FILE_STT_MODEL);
  form.append('diarize', 'true');
  form.append('timestamps_granularity', 'word');
  form.append('tag_audio_events', 'false');
  for (const t of params.keyterms) form.append('keyterms', t);
  form.append('file', file, file.name);

  // fetch では送信の進み具合が分からないので XMLHttpRequest を使う
  return new Promise<FileTranscript>((resolve, reject) => {
    const T = S.fileImport;
    const xhr = new XMLHttpRequest();
    let uploaded = false;
    const abort = (): void => xhr.abort();
    signal.addEventListener('abort', abort, { once: true });
    // トークンを待つ間に隠れて、そのままのこともある
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(0.99, e.loaded / e.total));
    };
    xhr.upload.onload = () => {
      uploaded = true;
      onProgress(1);
    };
    xhr.onabort = () => reject(new FileTranscribeCancelled(uploaded));
    xhr.onerror = () => reject(new FileTranscribeError(params.phone && wasHidden ? T.errorSuspended : T.errorNetwork, uploaded));
    xhr.onload = () => {
      if (xhr.status !== 200) {
        // 5xx（時間切れなど）は、処理が済んでいるかが分からない
        reject(new FileTranscribeError(upstreamErrorMessage(xhr.status, xhr.responseText), xhr.status >= 500));
        return;
      }
      const transcript = parseTranscript(xhr.responseText);
      if (transcript) resolve(transcript);
      else reject(new FileTranscribeError(T.errorUnreadable, true));
    };
    xhr.onloadend = () => {
      signal.removeEventListener('abort', abort);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    xhr.open('POST', `${ENDPOINT}?token=${encodeURIComponent(token)}`);
    xhr.send(form);
  });
}
