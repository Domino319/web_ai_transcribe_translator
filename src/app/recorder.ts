/**
 * 記録（実音声 → 文字起こし）の統括
 *
 * 会議音声＋マイク → AudioPipeline（1 ストリーム合成・PCM・VAD）→ ScribeConnection → コールバック
 * 2 ストリームに分けて送ることはしない（CLAUDE.md §2 OUT OF SCOPE）。
 */
import type { AudioMonitorState, AudioVadConfig, ConnectionStatus, PartialUtterance, UtteranceSegment } from '../types/contracts';
import { AudioPipeline, PCM_SAMPLE_RATE } from '../audio/audioPipeline';
import { captureMeetingAudio, captureMic, stopStream, type MeetingAudioCapture } from '../audio/displayCapture';
import { diag } from '../stt/diag';
import { ScribeConnection } from '../stt/scribeConnection';
import { S } from '../ui/strings';

/** 送信音声の秒数をまとめて通知する間隔 */
const USAGE_REPORT_INTERVAL_MS = 1000;

export interface AcquiredSources {
  meeting: MeetingAudioCapture;
  mic: MediaStream | null;
  /** マイクを取得できなかった理由（取得しなかった・成功した場合は null） */
  micError: string | null;
}

export interface RecorderCallbacks {
  onPartial: (partial: PartialUtterance) => void;
  onCommitted: (segment: UtteranceSegment) => void;
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  onMonitor: (state: AudioMonitorState) => void;
  /** 送信済み音声の増分（秒） */
  onAudioSeconds: (seconds: number) => void;
  /** 警告バナー（null で解除） */
  onWarning: (key: string, message: string | null) => void;
  /** 記録が予期せず終了した（共有の停止・再接続できないエラー）。停止処理は完了済み */
  onEnded: (reason: string) => void;
}

function micErrorMessage(e: unknown): string {
  if (e instanceof DOMException && e.name === 'NotAllowedError') return S.recording.micNotAllowed;
  if (e instanceof DOMException && e.name === 'NotFoundError') return S.recording.micNotFound;
  return S.recording.micFailed(e instanceof Error ? e.name : 'unknown');
}

/**
 * 会議音声とマイクを取得する。ユーザー操作（クリック）の中から呼ぶこと。
 * 会議音声に音声トラックがない場合は CaptureError('no_audio') を投げる。マイクの失敗では止めない。
 */
export async function acquireSources(audio: AudioVadConfig): Promise<AcquiredSources> {
  const meeting = await captureMeetingAudio();
  let mic: MediaStream | null = null;
  let micError: string | null = null;
  if (audio.micEnabled) {
    try {
      mic = await captureMic(audio.echoCancellation);
    } catch (e) {
      micError = micErrorMessage(e);
    }
  }
  diag('sources_acquired', {
    displaySurface: meeting.displaySurface,
    meetingAudioTracks: meeting.stream.getAudioTracks().length,
    mic: mic !== null,
  });
  return { meeting, mic, micError };
}

export function releaseSources(sources: AcquiredSources): void {
  stopStream(sources.meeting.stream);
  stopStream(sources.mic);
}

export class Recorder {
  private pipeline: AudioPipeline | null = null;
  private connection: ScribeConnection | null = null;
  private mic: MediaStream | null;
  private audio: AudioVadConfig;
  private pendingSamples = 0;
  private usageTimer: ReturnType<typeof setInterval> | null = null;
  private stopping: Promise<void> | null = null;
  private micAcquiring = false;
  private readonly onMeetingEnded = (): void => {
    void this.end(S.recording.meetingEnded);
  };
  private readonly onMicEnded = (): void => {
    this.callbacks.onWarning('mic', S.recording.micEnded);
  };

  constructor(
    private readonly sources: AcquiredSources,
    private readonly opts: { getApiKey: () => string; keyterms: string[]; audio: AudioVadConfig },
    private readonly callbacks: RecorderCallbacks
  ) {
    this.mic = sources.mic;
    this.audio = { ...opts.audio };
  }

  get displaySurface(): string | undefined {
    return this.sources.meeting.displaySurface;
  }

  /** 音声処理と文字起こし接続を開始する。最初の接続で再試行しても解決しないエラーなら reject（停止処理は済ませる） */
  async start(): Promise<void> {
    for (const t of this.sources.meeting.stream.getAudioTracks()) t.addEventListener('ended', this.onMeetingEnded);
    this.watchMic(this.mic);
    if (this.sources.micError) this.callbacks.onWarning('mic', S.recording.micFallback(this.sources.micError));

    const connection = new ScribeConnection({
      getApiKey: this.opts.getApiKey,
      keyterms: this.opts.keyterms,
      callbacks: {
        onPartial: this.callbacks.onPartial,
        onCommitted: this.callbacks.onCommitted,
        onStatus: this.callbacks.onStatus,
        onAudioSent: (samples) => {
          this.pendingSamples += samples;
        },
        onFatal: (message) => void this.end(S.recording.sttFatal(message)),
        // どちらも記録の終了後も残す（次の記録開始で消す）。W-4・再監査 Nit-5
        onNotice: (message) => this.callbacks.onWarning('stt-buffer', message),
        onDiscarded: (message) => this.callbacks.onWarning('stt-discarded', message),
      },
    });
    this.connection = connection;
    this.usageTimer = setInterval(() => this.reportUsage(), USAGE_REPORT_INTERVAL_MS);

    try {
      const pipeline = await AudioPipeline.create({
        meeting: this.sources.meeting.stream,
        mic: this.mic,
        config: this.audio,
        onPcm: (pcm) => connection.sendPcm(pcm),
        onMonitor: this.callbacks.onMonitor,
      });
      // 音声処理の準備中に停止された場合は、作った音声処理をすぐ閉じる（W-1: 開始途中の停止）
      if (this.stopping) {
        await pipeline.close().catch(() => undefined);
        return;
      }
      this.pipeline = pipeline;
      // 接続を待つ間の音声は ScribeConnection がためておく
      await connection.start();
    } catch (e) {
      await this.stop();
      throw e;
    }
  }

  /** 音声設定の変更を反映する（エコーキャンセルの変更は次の記録から） */
  updateAudioConfig(audio: AudioVadConfig): void {
    this.audio = { ...audio };
    this.pipeline?.updateConfig(audio);
    if (!audio.micEnabled && this.mic) {
      // マイク OFF: 入力を切り離してデバイスも解放する（ON に戻したら取得し直す）
      for (const t of this.mic.getAudioTracks()) t.removeEventListener('ended', this.onMicEnded);
      this.pipeline?.setMic(null);
      stopStream(this.mic);
      this.mic = null;
      this.callbacks.onWarning('mic', null);
    }
    if (audio.micEnabled && !this.mic && !this.micAcquiring && !this.stopping) void this.acquireMicLater(audio.echoCancellation);
  }

  private async acquireMicLater(echoCancellation: boolean): Promise<void> {
    this.micAcquiring = true;
    try {
      const mic = await captureMic(echoCancellation);
      if (this.stopping || !this.audio.micEnabled) {
        stopStream(mic);
        return;
      }
      this.mic = mic;
      this.watchMic(mic);
      this.pipeline?.setMic(mic);
      this.callbacks.onWarning('mic', null);
    } catch (e) {
      this.callbacks.onWarning('mic', S.recording.micFallback(micErrorMessage(e)));
    } finally {
      this.micAcquiring = false;
    }
  }

  private watchMic(mic: MediaStream | null): void {
    for (const t of mic?.getAudioTracks() ?? []) t.addEventListener('ended', this.onMicEnded);
  }

  private reportUsage(): void {
    if (this.pendingSamples === 0) return;
    const seconds = this.pendingSamples / PCM_SAMPLE_RATE;
    this.pendingSamples = 0;
    this.callbacks.onAudioSeconds(seconds);
  }

  private async end(reason: string): Promise<void> {
    if (this.stopping) return;
    await this.stop();
    this.callbacks.onEnded(reason);
  }

  /** 端数の音声を送り切り、最後の確定を待ってから、すべての音声トラックを止める */
  stop(): Promise<void> {
    this.stopping ??= (async () => {
      for (const t of this.sources.meeting.stream.getAudioTracks()) t.removeEventListener('ended', this.onMeetingEnded);
      for (const t of this.mic?.getAudioTracks() ?? []) t.removeEventListener('ended', this.onMicEnded);
      // 端数チャンクを流す前に知らせ、停止処理の中で新しい接続（トークン発行）を始めないようにする（W-4）
      this.connection?.beginStop();
      try {
        await this.pipeline?.close();
      } catch {
        // 音声処理の停止に失敗しても接続とトラックの停止は続ける
      }
      this.pipeline = null;
      await this.connection?.stop();
      this.connection = null;
      if (this.usageTimer) clearInterval(this.usageTimer);
      this.usageTimer = null;
      this.reportUsage();
      stopStream(this.sources.meeting.stream);
      stopStream(this.mic);
      this.mic = null;
      this.callbacks.onMonitor({ tabLevel: 0, micLevel: 0, isSpeechActive: false, hasTabAudioTrack: false });
    })();
    return this.stopping;
  }
}
