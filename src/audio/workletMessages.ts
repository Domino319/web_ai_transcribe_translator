/** AudioWorklet（pcmVadProcessor）とメインスレッド間のメッセージ型 */
import type { VadGateParams } from './vadCore';

export const PCM_VAD_PROCESSOR_NAME = 'pcm-vad-processor';

/** 送信チャンク長（ms）。docs/api_spec_verified.md §2.3: 推奨値は未記載のため 100〜250ms から実機確認する */
export const CHUNK_MS = 100;

export interface WorkletConfig extends VadGateParams {
  micEnabled: boolean;
}

export type ToWorkletMessage =
  | { type: 'config'; config: WorkletConfig }
  /** 端数のチャンクを送り切る（記録停止時） */
  | { type: 'flush' };

export type FromWorkletMessage =
  | { type: 'pcm'; pcm: Int16Array }
  | { type: 'monitor'; tabLevel: number; micLevel: number; isSpeechActive: boolean }
  | { type: 'flushed' };

export interface PcmVadProcessorOptions {
  config: WorkletConfig;
  chunkMs: number;
}
