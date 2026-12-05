/**
 * AudioWorkletProcessor: 会議音声（入力 0）＋マイク（入力 1）を 1 ストリームにミックスし、
 * PCM 16bit / Mono へ変換して VAD・プリロール・ハングオーバーを通し、チャンク単位でメインスレッドへ送る。
 *
 * AudioContext は 16kHz で作成するため（audioPipeline.ts）、ここに届く時点で 16kHz にリサンプリング済み。
 */
import { Chunker, dbToMeter, floatToInt16, meanSquare, meanSquareToDb, VadGate } from './vadCore';
import {
  PCM_VAD_PROCESSOR_NAME,
  type FromWorkletMessage,
  type PcmVadProcessorOptions,
  type ToWorkletMessage,
  type WorkletConfig,
} from './workletMessages';

// AudioWorkletGlobalScope の宣言（このモジュール内だけで有効。DOM 側の型には影響させない）
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor();
}
declare function registerProcessor(
  name: string,
  ctor: new (options: { processorOptions?: PcmVadProcessorOptions }) => AudioWorkletProcessor
): void;
declare const sampleRate: number;

/** メーター更新の間隔（ms） */
const MONITOR_INTERVAL_MS = 50;

function isToWorkletMessage(v: unknown): v is ToWorkletMessage {
  return typeof v === 'object' && v !== null && 'type' in v && (v.type === 'config' || v.type === 'flush');
}

/** 1 入力の全チャンネルを平均してモノラル化する（チャンネルがなければ null） */
function toMono(input: Float32Array[] | undefined, scratch: Float32Array): Float32Array | null {
  if (!input || input.length === 0) return null;
  if (input.length === 1) return input[0];
  const n = input[0].length;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < input.length; c++) s += input[c][i];
    scratch[i] = s / input.length;
  }
  return scratch.subarray(0, n);
}

class PcmVadProcessor extends AudioWorkletProcessor {
  private config: WorkletConfig;
  private readonly gate: VadGate;
  private readonly chunker: Chunker;
  private tabScratch = new Float32Array(128);
  private mix = new Float32Array(128);
  private pcm = new Int16Array(128);
  private tabPeakMs = 0;
  private micPeakMs = 0;
  private samplesSinceMonitor = 0;

  constructor(options: { processorOptions?: PcmVadProcessorOptions }) {
    super();
    const opts = options.processorOptions;
    if (!opts) throw new Error('processorOptions is required');
    this.config = { ...opts.config };
    this.chunker = new Chunker(Math.round((opts.chunkMs * sampleRate) / 1000), (chunk) =>
      this.post({ type: 'pcm', pcm: chunk }, [chunk.buffer])
    );
    this.gate = new VadGate(sampleRate, this.config, this.chunker);
    this.port.onmessage = (e: MessageEvent) => {
      const data: unknown = e.data;
      if (!isToWorkletMessage(data)) return;
      if (data.type === 'config') {
        this.config = { ...data.config };
        this.gate.setParams(this.config);
      } else {
        this.chunker.flush();
        this.post({ type: 'flushed' });
      }
    };
  }

  private post(msg: FromWorkletMessage, transfer: Transferable[] = []): void {
    this.port.postMessage(msg, transfer);
  }

  private ensureSize(n: number): void {
    if (this.mix.length >= n) return;
    this.tabScratch = new Float32Array(n);
    this.mix = new Float32Array(n);
    this.pcm = new Int16Array(n);
  }

  process(inputs: Float32Array[][]): boolean {
    const n = inputs[0]?.[0]?.length ?? inputs[1]?.[0]?.length ?? 128;
    this.ensureSize(n);
    const tab = toMono(inputs[0], this.tabScratch);
    const mic = this.config.micEnabled ? toMono(inputs[1], this.mix) : null;

    const tabMs = tab ? meanSquare(tab) : 0;
    const micMs = mic ? meanSquare(mic) : 0;

    // ミックス（加算してクリップ）。mic は this.mix を使っている場合があるため、同じ添字で上書きしても安全
    const mix = this.mix.subarray(0, n);
    for (let i = 0; i < n; i++) {
      const s = (tab ? tab[i] : 0) + (mic ? mic[i] : 0);
      mix[i] = s < -1 ? -1 : s > 1 ? 1 : s;
    }
    const frame = this.pcm.subarray(0, n);
    floatToInt16(mix, frame);
    this.gate.process(frame, meanSquare(mix));

    // メーター: 間隔内の最大値を送る
    this.tabPeakMs = Math.max(this.tabPeakMs, tabMs);
    this.micPeakMs = Math.max(this.micPeakMs, micMs);
    this.samplesSinceMonitor += n;
    if (this.samplesSinceMonitor >= (MONITOR_INTERVAL_MS * sampleRate) / 1000) {
      this.post({
        type: 'monitor',
        tabLevel: dbToMeter(meanSquareToDb(this.tabPeakMs)),
        micLevel: dbToMeter(meanSquareToDb(this.micPeakMs)),
        isSpeechActive: this.gate.isSpeechActive,
      });
      this.tabPeakMs = 0;
      this.micPeakMs = 0;
      this.samplesSinceMonitor = 0;
    }
    return true;
  }
}

registerProcessor(PCM_VAD_PROCESSOR_NAME, PcmVadProcessor);
