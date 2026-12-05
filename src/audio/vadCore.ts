/**
 * 音声処理の純粋ロジック（AudioWorklet から使う。ブラウザ API に依存しない）
 *
 * - Float32 → Int16 PCM 変換
 * - プリロールバッファ（リングバッファ / 語頭欠け防止）
 * - VAD ゲート（発話検知 → 送信、ハングオーバー経過で停止 / 語尾欠け防止）
 * - 送信チャンクへの分割
 *
 * 【サンプルの流れ（欠け・重複がないことの説明）】
 * 入力フレームの各サンプルは、次のどちらか一方を「ちょうど 1 回」だけ通る。
 *   (a) 無音中: リングバッファへ書き込む（送信しない）。容量を超えた最古のサンプルは上書きされて捨てられる（＝無音カット）。
 *   (b) 発話中: チャンカーへ直接渡す（送信する）。リングには入れない。
 * 発話開始を検知したフレームでは、先にリングの中身を古い順に `filled` 個だけ送り、`filled = 0` にしてから、
 * そのフレーム自体を (b) として送る。リングから送ったサンプルはその時点で空にするため二重送信されず、
 * リングに残っていたサンプルは時系列順（検知フレームの直前まで連続）なので途中の欠けも生じない。
 */

/** Float32（-1〜1）→ Int16。公式例と同じく負値は ×32768、正値は ×32767（docs/api_spec_verified.md §2.3） */
export function floatToInt16(src: Float32Array, dst: Int16Array, dstOffset = 0): void {
  for (let i = 0; i < src.length; i++) {
    const s = src[i] < -1 ? -1 : src[i] > 1 ? 1 : src[i];
    dst[dstOffset + i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
  }
}

/** 平均二乗 → dBFS（無音は -Infinity ではなく -100 に丸める） */
export function meanSquareToDb(meanSquare: number): number {
  return meanSquare > 1e-10 ? 10 * Math.log10(meanSquare) : -100;
}

/** dBFS → メーター用の 0.0〜1.0（-60dB 以下を 0、0dB を 1 とする） */
export function dbToMeter(db: number): number {
  const v = (db + 60) / 60;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function meanSquare(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return sum / samples.length;
}

/**
 * 固定長のリングバッファ（Int16）。
 * - `write` は書き込み位置（次に書く場所）、`filled` は保持中のサンプル数（0〜capacity）。
 * - 最古のサンプルの位置は `(write - filled + capacity) % capacity`。
 */
export class PreRollRing {
  private buf: Int16Array;
  private write = 0;
  private filled = 0;

  constructor(capacity: number) {
    this.buf = new Int16Array(Math.max(1, Math.floor(capacity)));
  }

  get capacity(): number {
    return this.buf.length;
  }
  get size(): number {
    return this.filled;
  }

  push(samples: Int16Array): void {
    const cap = this.buf.length;
    // 容量以上をまとめて書く場合は末尾の capacity 個だけが残る
    const start = samples.length > cap ? samples.length - cap : 0;
    for (let i = start; i < samples.length; i++) {
      this.buf[this.write] = samples[i];
      this.write = this.write + 1 === cap ? 0 : this.write + 1;
    }
    this.filled = Math.min(cap, this.filled + (samples.length - start));
  }

  /** 保持中のサンプルを古い順に返して空にする（返した配列は新規に確保したもの） */
  drain(): Int16Array {
    const cap = this.buf.length;
    const out = new Int16Array(this.filled);
    let r = (this.write - this.filled + cap) % cap;
    for (let i = 0; i < out.length; i++) {
      out[i] = this.buf[r];
      r = r + 1 === cap ? 0 : r + 1;
    }
    this.filled = 0;
    return out;
  }

  clear(): void {
    this.filled = 0;
  }

  /** 容量を変える。保持中のうち新しい側から新容量分だけ残す */
  resize(capacity: number): void {
    const next = Math.max(1, Math.floor(capacity));
    if (next === this.buf.length) return;
    const kept = this.drain();
    this.buf = new Int16Array(next);
    this.write = 0;
    this.filled = 0;
    this.push(kept);
  }
}

/** 指定サンプル数ごとにチャンクを切り出す。発話終了時は `flush` で端数も送る */
export class Chunker {
  private buf: Int16Array;
  private len = 0;

  constructor(
    chunkSamples: number,
    private readonly emit: (chunk: Int16Array) => void
  ) {
    this.buf = new Int16Array(Math.max(1, Math.floor(chunkSamples)));
  }

  push(samples: Int16Array): void {
    let offset = 0;
    while (offset < samples.length) {
      const n = Math.min(this.buf.length - this.len, samples.length - offset);
      this.buf.set(samples.subarray(offset, offset + n), this.len);
      this.len += n;
      offset += n;
      if (this.len === this.buf.length) this.flush();
    }
  }

  flush(): void {
    if (this.len === 0) return;
    // 送信側へ所有権を渡す（transfer される）ため複製する
    this.emit(this.buf.slice(0, this.len));
    this.len = 0;
  }
}

export interface VadGateParams {
  vadEnabled: boolean;
  thresholdDb: number;
  preRollMs: number;
  hangoverMs: number;
}

/**
 * VAD ゲート: フレームごとに発話判定し、送信するサンプルを Chunker へ渡す。
 * 判定は短時間平滑化したエネルギー（立ち上がりは即時、減衰は約 30ms）で行い、単発のクリック音で反応しにくくする。
 */
export class VadGate {
  private readonly ring: PreRollRing;
  private speaking = false;
  /** 閾値を下回ってから停止するまでの残りサンプル数 */
  private hangoverLeft = 0;
  private smoothed = 0;
  private params: VadGateParams;

  constructor(
    private readonly sampleRate: number,
    params: VadGateParams,
    private readonly chunker: Chunker
  ) {
    this.params = { ...params };
    this.ring = new PreRollRing(this.msToSamples(params.preRollMs));
  }

  get isSpeechActive(): boolean {
    return !this.params.vadEnabled || this.speaking;
  }

  private msToSamples(ms: number): number {
    return Math.round((ms * this.sampleRate) / 1000);
  }

  setParams(params: VadGateParams): void {
    const wasEnabled = this.params.vadEnabled;
    this.params = { ...params };
    this.ring.resize(this.msToSamples(params.preRollMs));
    if (wasEnabled && !params.vadEnabled && !this.speaking) {
      // 無音カット OFF へ切り替え: リングに残る直前の音声も送ってから全量送信へ移る
      this.chunker.push(this.ring.drain());
    } else if (!wasEnabled && params.vadEnabled) {
      // 無音カット ON へ切り替え: 送信中の状態からハングオーバーを経て自然に止める
      this.speaking = true;
      this.hangoverLeft = this.msToSamples(params.hangoverMs);
    }
  }

  /** 1 フレーム分の PCM と、そのフレームの平均二乗（ミックス後）を処理する */
  process(frame: Int16Array, frameMeanSquare: number): void {
    // 平滑化（立ち上がり即時・減衰 30ms 程度）
    const decay = Math.exp(-frame.length / (0.03 * this.sampleRate));
    this.smoothed = frameMeanSquare > this.smoothed ? frameMeanSquare : this.smoothed * decay + frameMeanSquare * (1 - decay);

    if (!this.params.vadEnabled) {
      this.chunker.push(frame);
      return;
    }
    const loud = meanSquareToDb(this.smoothed) >= this.params.thresholdDb;

    if (!this.speaking) {
      if (!loud) {
        this.ring.push(frame); // (a) 無音中はリングへ
        return;
      }
      // 発話開始: リング（直前 preRollMs 分）→ 検知フレームの順で送る
      this.speaking = true;
      this.hangoverLeft = this.msToSamples(this.params.hangoverMs);
      this.chunker.push(this.ring.drain());
      this.chunker.push(frame);
      return;
    }

    // (b) 発話中（ハングオーバー中を含む）は直接送る
    this.chunker.push(frame);
    if (loud) {
      this.hangoverLeft = this.msToSamples(this.params.hangoverMs);
      return;
    }
    this.hangoverLeft -= frame.length;
    if (this.hangoverLeft <= 0) {
      // ハングオーバー経過: 送信を止め、端数のチャンクも送り切る
      this.speaking = false;
      this.chunker.flush();
    }
  }
}
