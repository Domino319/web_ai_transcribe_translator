/**
 * Scribe 接続の管理（再接続・無音待機・送信待ちバッファ）
 *
 * - 単回利用トークンは使い切りのため、接続のたびに Workers から新しいトークンを取得する（docs/api_spec_verified.md §1）。
 * - 切断時は ScribeSessionError.retry に従う:
 *     none      → 再接続しない（記録を止めて知らせる）
 *     immediate → すぐ再接続
 *     backoff   → 指数バックオフで再接続
 *     on_speech → 無音待機。次に音声（VAD が送信を始めたチャンク）が来た時点で再接続する（無音 PCM は送らない: §2.6）。
 *                 実機では無音約 15 秒でエラー通知なしの close 1000 になるため、それもこの扱いにする（§4.1）
 * - 接続していない間の音声は最大 BUFFER_MAX_SECONDS 秒ためておき、接続後に順番どおり送る（語頭を欠かさない）。
 */
import type { ConnectionStatus, PartialUtterance, UtteranceSegment } from '../types/contracts';
import { diag } from './diag';
import { ElevenLabsScribeAdapter, SCRIBE_SAMPLE_RATE, ScribeSessionError } from './elevenLabsScribeAdapter';
import { fetchScribeToken, TokenError } from './tokenClient';

const BUFFER_MAX_SECONDS = 30;
const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 30000;
/** 連続でこの回数失敗したら諦める */
const MAX_CONSECUTIVE_FAILURES = 8;

export interface ScribeConnectionCallbacks {
  onPartial: (partial: PartialUtterance) => void;
  onCommitted: (segment: UtteranceSegment) => void;
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  /** 実際に送信した音声のサンプル数（16kHz） */
  onAudioSent: (samples: number) => void;
  /** 再接続できないエラー。記録を止めること */
  onFatal: (message: string) => void;
  /** 一時的な警告（null で解除） */
  onNotice: (message: string | null) => void;
}

type State = 'idle' | 'connecting' | 'live' | 'standby' | 'waiting_retry' | 'stopped';

export class ScribeConnection {
  private state: State = 'idle';
  private adapter: ElevenLabsScribeAdapter | null = null;
  private buffer: Int16Array[] = [];
  private bufferedSamples = 0;
  private droppedSamples = 0;
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private everConnected = false;
  /** start() の最初の接続を待っている間か（その間の致命的エラーは reject で返す） */
  private starting = false;

  constructor(
    private readonly opts: {
      getApiKey: () => string;
      keyterms: string[];
      callbacks: ScribeConnectionCallbacks;
    }
  ) {}

  /**
   * 最初の接続。再接続しても解決しないエラー（キー未設定・キー拒否・パラメータ拒否など）なら reject する。
   * 一時的な失敗なら再接続を予約して resolve する。
   */
  async start(): Promise<void> {
    this.starting = true;
    try {
      const fatal = await this.connect();
      if (fatal) throw new Error(fatal);
    } finally {
      this.starting = false;
    }
  }

  /** VAD を通過した PCM チャンク。接続中なら送り、そうでなければためる */
  sendPcm(pcm: Int16Array): void {
    if (this.state === 'stopped') return;
    if (this.state === 'live' && this.adapter?.isReady) {
      this.adapter.sendPcmChunk(pcm);
      this.opts.callbacks.onAudioSent(pcm.length);
      return;
    }
    this.enqueue(pcm);
    if (this.state === 'standby') {
      diag('reconnect_on_speech');
      void this.connect();
    }
  }

  /** 最後のコミットを待ってから切断する */
  async stop(): Promise<void> {
    if (this.state === 'stopped') return;
    // 接続済みなら、ためていた音声を先に送り切る
    if (this.state === 'live') this.flushBuffer();
    this.state = 'stopped';
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const adapter = this.adapter;
    this.adapter = null;
    this.buffer = [];
    this.bufferedSamples = 0;
    if (adapter) await adapter.finish();
    this.opts.callbacks.onStatus('idle');
  }

  private enqueue(pcm: Int16Array): void {
    this.buffer.push(pcm);
    this.bufferedSamples += pcm.length;
    const max = BUFFER_MAX_SECONDS * SCRIBE_SAMPLE_RATE;
    while (this.bufferedSamples > max && this.buffer.length > 1) {
      const dropped = this.buffer.shift();
      const n = dropped?.length ?? 0;
      this.bufferedSamples -= n;
      this.droppedSamples += n;
    }
    if (this.droppedSamples > 0) {
      this.opts.callbacks.onNotice(
        `文字起こしサーバーに接続できない間の音声が ${BUFFER_MAX_SECONDS} 秒を超えたため、古い音声 ${(this.droppedSamples / SCRIBE_SAMPLE_RATE).toFixed(1)} 秒分を破棄しました。`
      );
    }
  }

  private flushBuffer(): void {
    const adapter = this.adapter;
    if (!adapter?.isReady) return;
    const chunks = this.buffer;
    this.buffer = [];
    this.bufferedSamples = 0;
    for (const c of chunks) {
      adapter.sendPcmChunk(c);
      this.opts.callbacks.onAudioSent(c.length);
    }
    if (chunks.length > 0) diag('buffer_flushed', { chunks: chunks.length });
  }

  /** 接続を試みる。再接続しても解決しないエラーならそのメッセージを返す（記録停止は呼び出し側の判断） */
  private async connect(): Promise<string | null> {
    if (this.state === 'connecting' || this.state === 'stopped') return null;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.state = 'connecting';
    this.opts.callbacks.onStatus(this.everConnected ? 'reconnecting' : 'connecting');

    let token: string;
    try {
      token = await fetchScribeToken(this.opts.getApiKey());
    } catch (e) {
      const fatal = e instanceof TokenError && e.fatal;
      return this.handleFailure(e instanceof Error ? e.message : String(e), fatal);
    }
    if (this.isStopped()) return null;

    const adapter = new ElevenLabsScribeAdapter();
    this.adapter = adapter;
    try {
      await adapter.connect({
        singleUseToken: token,
        keyterms: this.opts.keyterms,
        callbacks: {
          onPartial: (p) => {
            if (this.adapter === adapter) this.opts.callbacks.onPartial(p);
          },
          // 停止処理中（finish）の最後の確定も届けるため、アダプターの一致は見ない
          onCommitted: (s) => this.opts.callbacks.onCommitted(s),
          onStatusChange: () => undefined, // 表示する状態はこのクラスが決める
          onError: (err) => this.handleDrop(adapter, err),
        },
      });
    } catch (e) {
      if (this.adapter === adapter) this.adapter = null;
      if (this.isStopped()) return null;
      if (e instanceof ScribeSessionError) {
        if (e.retry === 'none') return this.handleFailure(e.message, true);
        if (e.retry === 'on_speech') return this.enterStandby(e.message);
      }
      return this.handleFailure(e instanceof Error ? e.message : String(e), false);
    }
    if (this.isStopped()) {
      adapter.disconnect();
      return null;
    }
    this.state = 'live';
    this.failures = 0;
    this.everConnected = true;
    this.opts.callbacks.onStatus('connected');
    this.opts.callbacks.onNotice(null);
    this.flushBuffer();
    return null;
  }

  /** stop() は非同期の待機中にも呼ばれうるため、状態を読み直して判定する */
  private isStopped(): boolean {
    return this.state === 'stopped';
  }

  private handleDrop(adapter: ElevenLabsScribeAdapter, err: Error): void {
    if (adapter !== this.adapter || this.isStopped()) return;
    this.adapter = null;
    const retry = err instanceof ScribeSessionError ? err.retry : 'backoff';
    diag('session_dropped', { code: err instanceof ScribeSessionError ? err.code : 'unknown', retry });
    if (retry === 'none') {
      this.handleFailure(err.message, true);
      return;
    }
    if (retry === 'on_speech') {
      this.enterStandby(err.message);
      return;
    }
    if (retry === 'immediate') {
      this.state = 'idle';
      void this.connect();
      return;
    }
    this.handleFailure(err.message, false);
  }

  private enterStandby(reason: string): null {
    this.state = 'standby';
    this.opts.callbacks.onStatus('idle', `${reason}。発話を検知すると再接続します。`);
    // 待機に入る前にためていた音声があれば、すぐ接続し直す
    if (this.buffer.length > 0) void this.connect();
    return null;
  }

  private handleFailure(message: string, fatal: boolean): string | null {
    if (this.isStopped()) return null;
    this.failures++;
    if (fatal || this.failures >= MAX_CONSECUTIVE_FAILURES) {
      const msg = fatal ? message : `${message}（再接続に ${this.failures} 回続けて失敗しました）`;
      this.state = 'stopped';
      this.opts.callbacks.onStatus('error', msg);
      // start() の最初の接続では呼び出し側が reject として受け取るため、それ以外のときだけ onFatal を呼ぶ
      if (!this.starting) this.opts.callbacks.onFatal(msg);
      return msg;
    }
    const delay = Math.min(BACKOFF_MIN_MS * 2 ** (this.failures - 1), BACKOFF_MAX_MS);
    this.state = 'waiting_retry';
    this.opts.callbacks.onStatus('reconnecting', `${message}。${Math.round(delay / 1000)} 秒後に再接続します。`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.state = 'idle';
      void this.connect();
    }, delay);
    return null;
  }
}
