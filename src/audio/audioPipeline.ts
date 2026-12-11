/**
 * Web Audio の配線: 会議音声 ＋ マイク → AudioWorklet（ミックス・PCM 変換・VAD）→ PCM チャンク
 *
 * AudioContext を 16kHz で作り、各ソースのサンプルレート変換はブラウザに任せる。
 * Worklet はチャンクとメーター値を port で返すだけで、音は鳴らさない（出力は無音）。
 */
import type { AudioMonitorState, AudioVadConfig } from '../types/contracts';
import workletUrl from './pcmVadProcessor.worklet.ts?worker&url';
import {
  CHUNK_MS,
  PCM_VAD_PROCESSOR_NAME,
  type FromWorkletMessage,
  type PcmVadProcessorOptions,
  type ToWorkletMessage,
  type WorkletConfig,
} from './workletMessages';

export const PCM_SAMPLE_RATE = 16000;

/**
 * 音声処理のファイル（AudioWorklet のモジュール）を読み込めなかった。
 * 会社のネットワーク・VPN・Cloudflare WARP などで止められたときに起きる（docs/phase2_research.md §6）
 */
export class WorkletLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkletLoadError';
  }
}
/** 記録停止時、端数のチャンクが返るのを待つ上限 */
const FLUSH_TIMEOUT_MS = 500;

export function toWorkletConfig(c: AudioVadConfig): WorkletConfig {
  return {
    micEnabled: c.micEnabled,
    vadEnabled: c.vadEnabled,
    thresholdDb: c.thresholdDb,
    preRollMs: c.preRollMs,
    hangoverMs: c.hangoverMs,
  };
}

function isFromWorkletMessage(v: unknown): v is FromWorkletMessage {
  if (typeof v !== 'object' || v === null || !('type' in v)) return false;
  switch (v.type) {
    case 'pcm':
      return 'pcm' in v && v.pcm instanceof Int16Array;
    case 'monitor':
      return 'tabLevel' in v && typeof v.tabLevel === 'number';
    case 'flushed':
      return true;
    default:
      return false;
  }
}

export interface AudioPipelineOptions {
  meeting: MediaStream;
  mic: MediaStream | null;
  config: AudioVadConfig;
  onPcm: (pcm: Int16Array) => void;
  onMonitor: (state: AudioMonitorState) => void;
}

export class AudioPipeline {
  private micSource: MediaStreamAudioSourceNode | null = null;
  private flushWaiter: (() => void) | null = null;
  private closed = false;

  private constructor(
    private readonly ctx: AudioContext,
    private readonly node: AudioWorkletNode,
    private readonly meetingSource: MediaStreamAudioSourceNode,
    private readonly opts: AudioPipelineOptions
  ) {}

  static async create(opts: AudioPipelineOptions): Promise<AudioPipeline> {
    const ctx = new AudioContext({ sampleRate: PCM_SAMPLE_RATE, latencyHint: 'interactive' });
    try {
      try {
        await ctx.audioWorklet.addModule(workletUrl);
      } catch (e) {
        throw new WorkletLoadError(e instanceof Error ? e.message : String(e));
      }
      const processorOptions: PcmVadProcessorOptions = { config: toWorkletConfig(opts.config), chunkMs: CHUNK_MS };
      const node = new AudioWorkletNode(ctx, PCM_VAD_PROCESSOR_NAME, {
        numberOfInputs: 2,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions,
      });
      const meetingSource = ctx.createMediaStreamSource(opts.meeting);
      meetingSource.connect(node, 0, 0);
      // 出力は常に無音。destination へつなぎ、レンダリングで確実に process() が呼ばれるようにする
      node.connect(ctx.destination);
      const pipeline = new AudioPipeline(ctx, node, meetingSource, opts);
      node.port.onmessage = (e: MessageEvent) => pipeline.handleMessage(e.data);
      pipeline.setMic(opts.mic);
      await ctx.resume();
      return pipeline;
    } catch (e) {
      void ctx.close();
      throw e;
    }
  }

  private handleMessage(data: unknown): void {
    if (!isFromWorkletMessage(data)) return;
    if (data.type === 'pcm') {
      if (!this.closed || this.flushWaiter) this.opts.onPcm(data.pcm);
    } else if (data.type === 'monitor') {
      this.opts.onMonitor({
        tabLevel: data.tabLevel,
        micLevel: data.micLevel,
        isSpeechActive: data.isSpeechActive,
        hasTabAudioTrack: this.opts.meeting.getAudioTracks().some((t) => t.readyState === 'live'),
      });
    } else {
      this.flushWaiter?.();
    }
  }

  private post(msg: ToWorkletMessage): void {
    this.node.port.postMessage(msg);
  }

  updateConfig(config: AudioVadConfig): void {
    this.post({ type: 'config', config: toWorkletConfig(config) });
  }

  /** マイクの入力を差し替える（null で切り離す） */
  setMic(stream: MediaStream | null): void {
    this.micSource?.disconnect();
    this.micSource = null;
    if (!stream || stream.getAudioTracks().length === 0) return;
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.node, 0, 1);
  }

  /** 端数のチャンクを送り切ってから停止する */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
      this.flushWaiter = () => {
        clearTimeout(timer);
        resolve();
      };
      this.post({ type: 'flush' });
    });
    this.flushWaiter = null;
    this.meetingSource.disconnect();
    this.micSource?.disconnect();
    this.node.port.onmessage = null;
    this.node.disconnect();
    await this.ctx.close().catch(() => undefined);
  }
}
