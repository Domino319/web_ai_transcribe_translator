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
  /** 一時停止中（画面共有とマイクはつないだまま、音声処理と文字起こしの接続だけを閉じている。Phase 2 / Step 6.5） */
  private paused = false;
  /** 一時停止の処理中（停止はこれを待ってから進める。音声処理を二重に閉じないため） */
  private pausing: Promise<void> | null = null;
  /** 再開の処理中 */
  private resuming: Promise<void> | null = null;
  /** 接続と音声処理を閉じている途中（重なった呼び出しは同じ処理の終わりを待つ。二重に閉じない） */
  private closing: Promise<void> | null = null;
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

  /** 一時停止中か（Phase 2 / Step 6.5） */
  get isPaused(): boolean {
    return this.paused;
  }

  /** 音声処理と文字起こし接続を開始する。最初の接続で再試行しても解決しないエラーなら reject（停止処理は済ませる） */
  async start(): Promise<void> {
    for (const t of this.sources.meeting.stream.getAudioTracks()) t.addEventListener('ended', this.onMeetingEnded);
    this.watchMic(this.mic);
    if (this.sources.micError) this.callbacks.onWarning('mic', S.recording.micFallback(this.sources.micError));
    try {
      await this.openStream();
    } catch (e) {
      await this.stop();
      throw e;
    }
  }

  /**
   * 一時停止する（Phase 2 / Step 6.5）。話している途中の音声を送り切り、最後の確定を待ってから、文字起こしの接続と音声処理を閉じる。
   * 画面共有とマイクはつないだまま（再開でタブを選び直さなくてよい）。音声は送らない。一時停止にしたら true
   */
  async pause(): Promise<boolean> {
    if (this.stopping || this.paused || this.pausing || this.resuming) return false;
    this.pausing = (async () => {
      await this.closeStream();
      if (!this.stopping) this.paused = true;
    })();
    try {
      await this.pausing;
    } finally {
      this.pausing = null;
    }
    return this.paused;
  }

  /**
   * 再開する（Phase 2 / Step 6.5）。新しいトークンで接続し直す（記録の開始と同じ）。
   * 再試行しても解決しないエラー（キーの拒否など）なら、一時停止のまま reject する（画面共有は保つ。停止は呼び出し側が選ぶ）
   */
  async resume(): Promise<void> {
    if (this.stopping || !this.paused || this.pausing || this.resuming) return;
    this.paused = false;
    this.resuming = (async () => {
      try {
        await this.openStream();
      } catch (e) {
        if (!this.stopping) {
          await this.closeStream();
          // 閉じているあいだに停止されたら、一時停止に戻さない（Gemini の監査 W-1）
          if (!this.stopping) this.paused = true;
        }
        throw e;
      }
    })();
    try {
      await this.resuming;
    } finally {
      this.resuming = null;
    }
  }

  /** 文字起こしの接続と音声処理を作る（開始と再開） */
  private async openStream(): Promise<void> {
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

    const micAtCreate = this.mic;
    const pipeline = await AudioPipeline.create({
      meeting: this.sources.meeting.stream,
      mic: micAtCreate,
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
    // 音声処理の準備中にマイクを取り直した・切った場合は、今のマイクにつなぎ直す（Gemini の監査 W-3）
    if (this.mic !== micAtCreate) pipeline.setMic(this.mic);
    // 接続を待つ間の音声は ScribeConnection がためておく
    await connection.start();
  }

  /** 端数の音声を送り切り、最後の確定を待ってから、文字起こしの接続と音声処理を閉じる（一時停止と停止。トラックは止めない） */
  private closeStream(): Promise<void> {
    // 閉じている途中なら、その終わりを待つ（再開の失敗の後始末と停止が重なったとき。Gemini の監査 W-1）
    this.closing ??= (async () => {
      // 先にフィールドから外し、ほかの呼び出しが同じものを閉じないようにする
      const connection = this.connection;
      const pipeline = this.pipeline;
      const usageTimer = this.usageTimer;
      this.connection = null;
      this.pipeline = null;
      this.usageTimer = null;
      // 端数チャンクを流す前に知らせ、停止処理の中で新しい接続（トークン発行）を始めないようにする（W-4）
      connection?.beginStop();
      try {
        await pipeline?.close();
      } catch {
        // 音声処理の停止に失敗しても接続とトラックの停止は続ける
      }
      await connection?.stop();
      if (usageTimer) clearInterval(usageTimer);
      this.reportUsage();
      this.callbacks.onMonitor({ tabLevel: 0, micLevel: 0, isSpeechActive: false, hasTabAudioTrack: false });
    })().finally(() => {
      this.closing = null;
    });
    return this.closing;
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
      // 一時停止の処理中なら、その終わりを待つ（音声処理を二重に閉じない）。再開の処理中は待たない（接続を待つと止まらないため。
      // 再開の途中で作られた接続・音声処理は、下の closeStream と openStream の stopping の確認で閉じる）
      await this.pausing?.catch(() => undefined);
      await this.closeStream();
      this.paused = false;
      stopStream(this.sources.meeting.stream);
      stopStream(this.mic);
      this.mic = null;
    })();
    return this.stopping;
  }
}
