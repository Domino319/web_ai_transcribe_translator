/**
 * Scribe 接続の管理（再接続・無音待機・送信待ちバッファ）
 *
 * - 単回利用トークンは使い切りのため、接続のたびに Workers から新しいトークンを取得する（docs/api_spec_verified.md §1）。
 * - 切断時は ScribeSessionError.retry に従う:
 *     none      → 再接続しない（記録を止めて知らせる）
 *     immediate → すぐ再接続
 *     backoff   → 指数バックオフで再接続
 *     on_speech → 無音待機。次に音声（VAD が送信を始めたチャンク）が来た時点で再接続する（無音 PCM は送り続けない: §2.6。
 *                 ただし、未確定の発言を確定させる commit: true を載せるため、無音時と停止時に 400ms の無音を 1 回ずつ送る: §4.1）。
 *                 実機では無音約 15 秒でエラー通知なしの close 1000 になるため、それもこの扱いにする（§4.1）。
 *                 ただし session_started の後の切断だけ。開始前の切断は失敗として数えてバックオフする（W-2）
 * - 連続失敗の回数は、接続できたときではなく発言が確定したときに 0 に戻す。つないだ直後に制限エラーで切られ続けても、
 *   バックオフが広がり MAX_CONSECUTIVE_FAILURES 回で止まる（§2.4「バックオフして再接続」。再監査 W-new-2）。
 * - 接続していない間の音声は最大 BUFFER_MAX_SECONDS 秒ためておき、接続後に順番どおり送る（語頭を欠かさない）。
 * - 停止処理（beginStop → stop）の中では新しい接続を始めない。接続中で送信待ちの音声があれば上限時間つきで接続を待って送り切り、
 *   送れなかった音声は秒数を知らせる（停止時・再接続を諦めたとき。W-4）。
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
/** 停止時に再接続中だった場合、接続を待つ上限（送信待ちの音声を送るため。W-4） */
const STOP_CONNECT_WAIT_MS = 5000;

export interface ScribeConnectionCallbacks {
  onPartial: (partial: PartialUtterance) => void;
  onCommitted: (segment: UtteranceSegment) => void;
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  /** 実際に送信した音声のサンプル数（16kHz） */
  onAudioSent: (samples: number) => void;
  /** 再接続できないエラー。記録を止めること */
  onFatal: (message: string) => void;
  /** 接続できない間に古い音声を捨てた知らせ（記録の終了後も残す警告。再監査 Nit-5） */
  onNotice: (message: string) => void;
  /** 停止時・再接続を諦めたときに送れずに捨てた音声の知らせ（記録の終了後も残す警告） */
  onDiscarded: (message: string) => void;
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
  /** 停止処理が始まったか（以降は新しい接続を始めない。W-4） */
  private stopRequested = false;
  /** 進行中の connect()（停止時に接続を待つため） */
  private connecting: Promise<string | null> | null = null;
  /** 進行中の停止処理（2 回呼ばれても同じ完了を待たせる。再監査 Nit-4） */
  private stopping: Promise<void> | null = null;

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
    // 停止処理の中（音声処理の端数チャンクなど）では新しい接続を始めない（W-4）
    if (this.state === 'standby' && !this.stopRequested) {
      diag('reconnect_on_speech');
      void this.connect();
    }
  }

  /**
   * 停止処理の始まりを知らせる。以降は新しい接続（無音待機からの再接続・バックオフの再試行）を始めない。
   * 音声処理の端数チャンクを流す前に呼ぶこと（W-4）。stop() も内部で呼ぶ。
   */
  beginStop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /**
   * 最後のコミットを待ってから切断する。
   * 接続中で送信待ちの音声があれば、上限時間つきで接続を待ち、その音声を送ってから終える（音声がなければ待たない）。
   * 送れなかった音声は onDiscarded で知らせる（W-4）。
   */
  stop(): Promise<void> {
    this.stopping ??= this.runStop();
    return this.stopping;
  }

  private async runStop(): Promise<void> {
    if (this.state === 'stopped') return;
    this.beginStop();
    const connecting = this.connecting;
    // 待つのは送信待ちの音声があるときだけ（なければ接続を待たずに中止する）
    if (this.state === 'connecting' && connecting && this.bufferedSamples > 0) {
      diag('stop_wait_connect', { bufferedSamples: this.bufferedSamples });
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        connecting,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, STOP_CONNECT_WAIT_MS);
        }),
      ]);
      if (timer) clearTimeout(timer);
      // 待っている間に再接続を諦めて止まっていれば終わり（状態は await 中に変わりうるため読み直す）
      if (this.isStopped()) return;
    }
    // 接続済みなら、ためていた音声を先に送り切る
    if (this.state === 'live') this.flushBuffer();
    this.state = 'stopped';
    const adapter = this.adapter;
    this.adapter = null;
    this.discardBuffer('stop');
    // 接続待ちが上限時間を過ぎた場合、ここで接続を中止する（connect() は adapter の reject で終わる）
    if (adapter) await adapter.finish();
    this.opts.callbacks.onStatus('idle');
  }

  /**
   * 送れなかった送信待ちの音声を捨て、捨てた秒数を知らせる（W-4）。
   * @param reason stop: 停止時 / give_up: 再接続を諦めたとき / null: 知らせない
   */
  private discardBuffer(reason: 'stop' | 'give_up' | null): void {
    const discardedSamples = this.bufferedSamples;
    this.buffer = [];
    this.bufferedSamples = 0;
    if (discardedSamples === 0 || reason === null) return;
    diag('buffer_discarded', { samples: discardedSamples, reason });
    // 0.1 秒未満でも「0.0 秒」と出さないよう切り上げる
    const seconds = (Math.ceil((discardedSamples / SCRIBE_SAMPLE_RATE) * 10) / 10).toFixed(1);
    const when =
      reason === 'stop'
        ? '記録の停止時に文字起こしサーバーへ接続できていなかったため'
        : '文字起こしサーバーへの再接続を諦めたため';
    this.opts.callbacks.onDiscarded(`${when}、最後の音声 ${seconds} 秒分を文字起こしできませんでした。`);
  }

  private enqueue(pcm: Int16Array): void {
    this.buffer.push(pcm);
    this.bufferedSamples += pcm.length;
    const max = BUFFER_MAX_SECONDS * SCRIBE_SAMPLE_RATE;
    let droppedNow = 0;
    while (this.bufferedSamples > max && this.buffer.length > 1) {
      const dropped = this.buffer.shift();
      const n = dropped?.length ?? 0;
      this.bufferedSamples -= n;
      droppedNow += n;
    }
    this.droppedSamples += droppedNow;
    // 新しく破棄が起きたときだけ警告する（再接続で警告を消した後に、過去の累計でまた出さない。N-1）
    if (droppedNow > 0) {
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
  private connect(): Promise<string | null> {
    // 停止処理の中では新しい接続を始めない（W-4）
    if (this.state === 'connecting' || this.state === 'stopped' || this.stopRequested) return Promise.resolve(null);
    const p = this.connectOnce();
    this.connecting = p;
    void p.finally(() => {
      if (this.connecting === p) this.connecting = null;
    });
    return p;
  }

  private async connectOnce(): Promise<string | null> {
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
          onCommitted: (s) => {
            // 発言が確定した＝この接続は正常に動いている。連続失敗の回数はここで 0 に戻す（再監査 W-new-2）
            if (this.adapter === adapter) this.failures = 0;
            this.opts.callbacks.onCommitted(s);
          },
          onStatusChange: () => undefined, // 表示する状態はこのクラスが決める
          onError: (err) => this.handleDrop(adapter, err),
        },
      });
    } catch (e) {
      if (this.adapter === adapter) this.adapter = null;
      if (this.isStopped()) return null;
      // session_started 前の切断は、無音による切断（on_speech）とはみなさず、失敗として数えてバックオフに回す（W-2）。
      // 無音待機に入れると、送信待ちの音声があるたびにすぐ接続し直し、上限なくトークンを発行しうるため
      if (e instanceof ScribeSessionError && e.retry === 'none') return this.handleFailure(e.message, true);
      return this.handleFailure(e instanceof Error ? e.message : String(e), false);
    }
    if (this.isStopped()) {
      adapter.disconnect();
      return null;
    }
    this.state = 'live';
    // 連続失敗の回数は session_started では 0 に戻さない（最初の発言の確定で戻す）。
    // つないだ直後に rate_limited などで切られ続けた場合も、回数が増えてバックオフが広がり、上限で止まるようにする（再監査 W-new-2）
    this.everConnected = true;
    this.opts.callbacks.onStatus('connected');
    // 古い音声を捨てた警告は、再接続しても消さない（記録に欠けがあることを残す。再監査 Nit-5）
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

  /** session_started の後の無音による切断でだけ呼ぶ（W-2） */
  private enterStandby(reason: string): void {
    this.state = 'standby';
    this.opts.callbacks.onStatus('idle', `${reason}。発話を検知すると再接続します。`);
    // 待機に入る前にためていた音声があれば、すぐ接続し直す（停止処理の中では connect() が何もしない）
    if (this.buffer.length > 0) void this.connect();
  }

  private handleFailure(message: string, fatal: boolean): string | null {
    if (this.isStopped()) return null;
    if (this.stopRequested) {
      // 停止処理の中では再接続も記録停止の通知もしない（送れなかった音声は stop() が知らせる）
      diag('failure_while_stopping', { fatal });
      this.state = 'idle';
      return null;
    }
    this.failures++;
    if (fatal || this.failures >= MAX_CONSECUTIVE_FAILURES) {
      const msg = fatal ? message : `${message}（再接続に ${this.failures} 回続けて失敗しました）`;
      this.state = 'stopped';
      // この後の stop() は何もしないため、ここで送れなかった音声を知らせる
      // （最初の接続での失敗は、開始できなかったことを呼び出し側が知らせる）
      this.discardBuffer(this.starting ? null : 'give_up');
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
