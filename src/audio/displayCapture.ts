/**
 * 会議音声（getDisplayMedia）とマイク（getUserMedia）の取得
 *
 * 会議音声は次のどちらでも受け付ける（CLAUDE.md §2 / docs/meeting_translator_plan.md §3.2）。
 *   a. ブラウザ版の会議: 「タブ」＋「タブの音声も共有する」
 *   b. デスクトップアプリの会議: 「画面全体」＋「システムの音声も共有する」（Windows の Chrome / Edge のみ）
 *
 * getDisplayMedia のオプションは MDN で確認したもの（2026-12-05 確認）:
 *   https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia
 *   https://developer.mozilla.org/en-US/docs/Web/API/MediaTrackConstraints
 */
import { S } from '../ui/strings';

/** lib.dom.d.ts（TypeScript 7.0）に未収載の、MDN 記載のオプション */
interface DisplayMediaOptionsExt extends DisplayMediaStreamOptions {
  /** 画面全体の共有時にシステム音声を選択肢に出すヒント（ブラウザ・OS により無視されうる） */
  systemAudio?: 'include' | 'exclude';
  /** 画面全体を選択肢に出すか */
  monitorTypeSurfaces?: 'include' | 'exclude';
  /** このタブ自身を選択肢に出すか */
  selfBrowserSurface?: 'include' | 'exclude';
  /** 共有中のタブ切替を許可するか */
  surfaceSwitching?: 'include' | 'exclude';
}

interface AudioConstraintsExt extends MediaTrackConstraints {
  /** タブ共有時、そのタブの音を共有中もスピーカーから流すか（false＝流し続ける） */
  suppressLocalAudioPlayback?: boolean;
  /** システム音声から、キャプチャしているタブ（このアプリ）自身の音を除外する */
  restrictOwnAudio?: boolean;
}

export type CaptureErrorKind = 'cancelled' | 'no_audio' | 'unsupported' | 'failed';

export class CaptureError extends Error {
  constructor(
    readonly kind: CaptureErrorKind,
    message: string
  ) {
    super(message);
    this.name = 'CaptureError';
  }
}

export interface MeetingAudioCapture {
  /** 音声トラックのみのストリーム（映像トラックは停止・除去済み） */
  stream: MediaStream;
  /** 選択された共有対象（'browser' | 'monitor' | 'window'。取得できなければ undefined） */
  displaySurface: string | undefined;
}

/**
 * 会議音声を取得する。音声トラックがなければ取得したトラックをすべて止めて CaptureError('no_audio') を投げる。
 * ユーザー操作（クリック）の中から呼ぶこと（transient activation が必要）。
 */
export async function captureMeetingAudio(): Promise<MeetingAudioCapture> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new CaptureError('unsupported', S.captureErrors.unsupported);
  }
  const audio: AudioConstraintsExt = {
    // 会議音声は加工しない（文字起こし精度のため）。エコーキャンセル等はマイク側だけで行う
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    suppressLocalAudioPlayback: false,
    restrictOwnAudio: true,
  };
  const options: DisplayMediaOptionsExt = {
    video: true, // false は TypeError になる（MDN）。取得後すぐに停止する
    audio,
    systemAudio: 'include',
    monitorTypeSurfaces: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(options);
  } catch (e) {
    if (e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')) {
      throw new CaptureError('cancelled', S.captureErrors.cancelled);
    }
    throw new CaptureError('failed', S.captureErrors.failed(e instanceof Error ? e.name : 'unknown'));
  }

  const videoTracks = stream.getVideoTracks();
  const displaySurface = videoTracks[0]?.getSettings().displaySurface;
  // 映像は使わないのですぐ止める（音声トラックは止めない）
  for (const t of videoTracks) {
    t.stop();
    stream.removeTrack(t);
  }

  if (stream.getAudioTracks().length === 0) {
    for (const t of stream.getTracks()) t.stop();
    throw new CaptureError('no_audio', S.captureErrors.noAudio);
  }
  return { stream, displaySurface };
}

/** マイクを取得する（echoCancellation は設定値。既定 true） */
export async function captureMic(echoCancellation: boolean): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation, noiseSuppression: true, autoGainControl: true },
    video: false,
  });
}

export function stopStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const t of stream.getTracks()) t.stop();
}
