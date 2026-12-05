/**
 * ElevenLabs Scribe v3 Live アダプター（SttProviderAdapter 実装）
 *
 * URL・クエリ・イベント名・JSON 構造は docs/api_spec_verified.md §2 に記載のものだけを使う（CLAUDE.md §3-4）。
 * 公式 SDK は multilingual mode 等に未対応のため、素の WebSocket で接続する（§2.1）。
 *
 * 【committed と話者・言語の組み立て】（§2.4「話者分離の扱い」「言語検出の扱い」）
 * - committed_transcript には話者 ID も言語もない。
 *   話者は diarized_transcript（segment_index で照合）、言語は committed_transcript_with_timestamps
 *   （segment_index がないため、n 番目の with_timestamps を n 番目の committed に対応させる）で決まる。
 * - 仕様書（§2.4）では両者とも committed の後に届くが、実機では with_timestamps が committed より先に届くことがあった
 *   （docs/api_spec_verified.md §4.1）。そのため、どちらも先着した場合は保持しておき、committed の到着時に対応付ける。
 * - そろうまで committed を保持し、そろった時点で onCommitted を 1 回だけ呼ぶ（保存済み発話の話者を後から書き換えない）。
 *   ASSEMBLY_TIMEOUT_MS 経過または切断時は、partial／直前の話者で確定させる（発話は失わない）。
 * - 確定順は committed の受信順を守る。
 * - partial は表示専用（onPartial）。空 text の keepalive partial は通知しない（§2.6）。
 *
 * @security 発話本文・トークン・keyterms をログに出さない（diag にはメタデータのみ渡す）。
 */
import type { PartialUtterance, SttCallbacks, SttProviderAdapter, UtteranceSegment } from '../types/contracts';
import { newId } from '../utils/format';
import { diag, diagWarn, isDiagEnabled } from './diag';
import { normalizeLanguageCode } from './languageCode';

/** §2.1 */
export const SCRIBE_WS_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
/** §2.1: 既定は scribe_v2_realtime のため必ず明示する */
export const SCRIBE_MODEL_ID = 'scribe_v3_live';
export const SCRIBE_SAMPLE_RATE = 16000;
/** §2.2: 500〜10000。無音時の切断を防げるかは実機確認（U3） */
const KEEPALIVE_INTERVAL_MS = 5000;
/** committed に話者・言語がそろうのを待つ上限 */
const ASSEMBLY_TIMEOUT_MS = 3000;
/** 記録停止時、最後のコミット結果を待つ上限 */
const FINISH_TIMEOUT_MS = 3000;
/**
 * 記録停止時、停止時に送った commit から最低限待つ時間（再々監査 W-a）。
 * 停止の直前に turn_prediction の確定が届いた後、言いかけの部分の partial がまだ来ていなくても、
 * 自分の commit への committed（実機で 0.2〜0.7 秒）を取りこぼさないため
 */
const FINISH_MIN_WAIT_MS = 800;
/**
 * 停止より前に送った commit（無音時の commit）への応答を待つのは、送ってからこの時間まで（再々監査 N-a）。
 * 確定済みの状態で送った無音時の commit にはサーバーが何も返さないことがあり、待ち続けると停止が毎回上限まで延びる
 */
const COMMIT_RESPONSE_WAIT_MS = 1500;
/**
 * 最後に音声を送ってからこの時間たっても確定していなければ、commit: true を送る。
 * クライアント側 VAD が無音を送らないため、turn_prediction は話し終わりを判断できず、
 * 無音約 15 秒の切断で未確定の発言が捨てられる（docs/api_spec_verified.md §4.1。実機で再現）
 */
const SILENCE_COMMIT_MS = 2000;
/** commit 用の無音チャンク 1 つの長さ（100ms。実機で確認済みの大きさ: §4.1 U4） */
const COMMIT_CHUNK_SAMPLES = SCRIBE_SAMPLE_RATE / 10;
/**
 * commit 用に送る無音チャンクの数（計 400ms。最後の 1 つに commit: true を載せる）。
 * 未確定の音声が 0.3 秒未満で commit すると、サーバーが commit_throttled でセッションを閉じる（§4.1 実機確認）。
 * 確定するものがない状態（turn_prediction で確定済みなど）でも閉じられないよう、0.3 秒を余裕をもって超える無音を送る
 */
const COMMIT_CHUNKS = 4;
/** 診断用に committed の文字数を覚えておく件数（W-5） */
const DIAG_CHARS_HISTORY = 50;
/** 話者が決まらなかった場合の ID */
export const UNKNOWN_SPEAKER_ID = 'unknown';

/** 切断後の再接続方針 */
export type ScribeRetry = 'none' | 'backoff' | 'immediate' | 'on_speech';

/** 切断・エラーの通知に使う（SttCallbacks.onError に渡す） */
export class ScribeSessionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retry: ScribeRetry
  ) {
    super(message);
    this.name = 'ScribeSessionError';
  }
}

/** §2.4 エラーイベント → 再接続方針と表示文 */
const ERROR_EVENTS: Readonly<Record<string, { retry: ScribeRetry; label: string }>> = {
  auth_error: { retry: 'none', label: '認証に失敗しました（API キー・トークンを確認してください）' },
  quota_exceeded: { retry: 'none', label: 'ElevenLabs の利用枠を超えました' },
  unaccepted_terms: { retry: 'none', label: 'ElevenLabs で Scribe の利用規約に同意してください' },
  invalid_request: { retry: 'none', label: '接続パラメータが拒否されました' },
  input_error: { retry: 'none', label: '音声データの形式が拒否されました' },
  chunk_size_exceeded: { retry: 'none', label: '音声チャンクが大きすぎます' },
  commit_throttled: { retry: 'backoff', label: 'コミットが多すぎます' },
  rate_limited: { retry: 'backoff', label: 'レート制限されました' },
  queue_overflow: { retry: 'backoff', label: 'サーバーが混雑しています' },
  resource_exhausted: { retry: 'backoff', label: 'サーバーのリソースが不足しています' },
  session_time_limit_exceeded: { retry: 'immediate', label: 'セッションの最大時間に達しました' },
  insufficient_audio_activity: { retry: 'on_speech', label: '音声のない状態が続いたため切断されました' },
  transcriber_error: { retry: 'backoff', label: '文字起こしサーバーでエラーが発生しました' },
  error: { retry: 'backoff', label: 'エラーが発生しました' },
};

// ------------------------------------------------------------------ JSON 読み取り（any を使わない）

type JsonObject = Record<string, unknown>;

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function getString(o: JsonObject, key: string): string | null {
  const v = o[key];
  return typeof v === 'string' ? v : null;
}
function getNumber(o: JsonObject, key: string): number | null {
  const v = o[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

interface Word {
  type: string | null;
  speakerId: string | null;
}

function getWords(o: JsonObject): Word[] {
  const v = o.words;
  if (!Array.isArray(v)) return [];
  const out: Word[] = [];
  for (const w of v) {
    if (!isObject(w)) continue;
    out.push({ type: getString(w, 'type'), speakerId: getString(w, 'speaker_id') });
  }
  return out;
}

// ------------------------------------------------------------------ PCM → base64

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** 16bit PCM（リトルエンディアン）を base64 にする */
export function pcmToBase64(pcm: Int16Array): string {
  let bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  if (!LITTLE_ENDIAN) {
    const dv = new DataView(new ArrayBuffer(pcm.byteLength));
    for (let i = 0; i < pcm.length; i++) dv.setInt16(i * 2, pcm[i], true);
    bytes = new Uint8Array(dv.buffer);
  }
  let bin = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    bin += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(bin);
}

// ------------------------------------------------------------------ 接続 URL（§2.2 推奨構成）

export function buildScribeUrl(token: string, keyterms: string[]): string {
  const params: Array<[string, string]> = [
    ['model_id', SCRIBE_MODEL_ID],
    ['token', token],
    ['audio_format', 'pcm_16000'],
    ['commit_strategy', 'turn_prediction'],
    ['diarize', 'true'],
    ['multilang_mode', 'true'],
    ['include_language_detection', 'true'],
    ['keepalive_interval_ms', String(KEEPALIVE_INTERVAL_MS)],
  ];
  // §2.7: 用語集が空なら送らない（追加料金がかかるため）
  for (const t of keyterms) params.push(['keyterms', t]);
  // URLSearchParams は空白を "+" にするため、%20 になる encodeURIComponent で組み立てる
  return `${SCRIBE_WS_URL}?${params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

// ------------------------------------------------------------------ アダプター

interface PendingCommit {
  /** committed_transcript の受信番号（0 始まり）。committed_transcript_with_timestamps と受信順で照合する */
  seq: number;
  /** diarize=true のとき付く（§2.4） */
  segmentIndex: number | null;
  text: string;
  receivedAtMs: number;
  /** undefined: 未着 / null: 届いたが判定なし */
  language: string | null | undefined;
  speakerId: string | null | undefined;
  deadline: number;
}

export class ElevenLabsScribeAdapter implements SttProviderAdapter {
  private ws: WebSocket | null = null;
  private callbacks: SttCallbacks | null = null;
  private started = false;
  private closedByUs = false;
  private lastError: ScribeSessionError | null = null;
  private readonly pending: PendingCommit[] = [];
  /** committed より先に届いた with_timestamps（受信番号 → 言語コード） */
  private readonly earlyTimestamps = new Map<number, string | null>();
  /** committed より先に届いた diarized（segment_index → 話者） */
  private readonly earlyDiarized = new Map<number, string | null>();
  /** speakers_merged の付け替え（from → to） */
  private readonly alias = new Map<string, string>();
  private lastPartialSpeaker: string | null = null;
  private lastPartialLanguage: string | null = null;
  private lastSpeaker: string | null = null;
  private assemblyTimer: ReturnType<typeof setTimeout> | null = null;
  /** 無音が続いたときに commit: true を送るタイマー */
  private silenceCommitTimer: ReturnType<typeof setTimeout> | null = null;
  /** 最後のコミット後に音声を送ったか */
  private audioSinceCommit = false;
  /**
   * 送った commit: true のうち、まだ committed_transcript が届いていない数（どの committed でも 1 減らす。0 未満にしない）。
   * 400ms の commit には、確定するものがなくても空の committed が 1 つ返る（§4.1 実機確認）。turn_prediction の確定でも
   * 減るため実際より少なく数えることはあるが、多く数えることはない（再々監査対応の監査 W-1）
   */
  private pendingCommits = 0;
  /** 最後に commit: true を送った時刻 */
  private lastCommitSentAtMs = 0;
  /** 最後の committed_transcript の後に、中身のある partial が届いたか（まだ確定していない発言がある。W-a） */
  private partialSinceCommitted = false;
  private onDrained: (() => void) | null = null;
  private sentChunks = 0;
  /** 受信した committed_transcript の数 */
  private committedCount = 0;
  /** 受信した committed_transcript_with_timestamps の数 */
  private timestampsCount = 0;
  /** connect() の Promise を session_started 前に終わらせる（自分から切断した場合。W-1） */
  private abortConnect: (() => void) | null = null;
  /** 診断用: 最近の committed の文字数（受信番号 → 文字数）。with_timestamps との照合ずれの検出に使う（W-5） */
  private readonly diagCommittedChars = new Map<number, number>();
  /** 診断用: committed より先に届いた with_timestamps の文字数（受信番号 → 文字数） */
  private readonly diagEarlyTimestampChars = new Map<number, number>();

  /** 送信可能（session_started 受信済みで接続中）か */
  get isReady(): boolean {
    return this.started && this.ws?.readyState === WebSocket.OPEN;
  }

  /**
   * session_started を受信したら resolve。開始前に切断・エラーになったら ScribeSessionError で reject。
   * 開始前に disconnect()／finish() を呼んだ場合も、code 'aborted'（retry: 'none'）で必ず reject する（W-1）。
   */
  connect(params: Parameters<SttProviderAdapter['connect']>[0]): Promise<void> {
    this.callbacks = params.callbacks;
    params.callbacks.onStatusChange('connecting');
    diag('ws_connect', { keytermCount: params.keyterms.length });

    return new Promise<void>((resolve, reject) => {
      this.abortConnect = () => {
        this.abortConnect = null;
        reject(new ScribeSessionError('aborted', '接続を中止しました', 'none'));
      };
      let ws: WebSocket;
      try {
        ws = new WebSocket(buildScribeUrl(params.singleUseToken, params.keyterms));
      } catch {
        this.abortConnect = null;
        reject(new ScribeSessionError('ws_create_failed', 'WebSocket を作成できませんでした', 'backoff'));
        return;
      }
      this.ws = ws;

      ws.onmessage = (e: MessageEvent) => {
        const raw: unknown = e.data;
        if (typeof raw !== 'string') return;
        let msg: unknown;
        try {
          msg = JSON.parse(raw);
        } catch {
          diag('ws_unparsable_message');
          return;
        }
        if (!isObject(msg)) return;
        const type = getString(msg, 'message_type');
        if (type === 'session_started') {
          this.started = true;
          this.abortConnect = null;
          diag('session_started', { session_id: getString(msg, 'session_id'), config: redactConfig(msg.config) });
          this.callbacks?.onStatusChange('connected');
          resolve();
          return;
        }
        this.handleMessage(type, msg);
      };

      ws.onclose = (e: CloseEvent) => {
        diag('ws_close', { code: e.code, reason: e.reason, wasClean: e.wasClean, started: this.started, sentChunks: this.sentChunks });
        this.ws = null;
        this.clearSilenceCommit();
        // 切断時点で組み立て途中の発話は、わかっている情報で確定させる
        this.emitReady(true);
        this.onDrained?.();
        if (this.closedByUs) {
          // 開始前に自分から切断した場合も connect() を終わらせる（通常は disconnect() で reject 済み）
          this.abortConnect?.();
          return;
        }
        // 実機では、無音が約 15 秒続くとエラー通知なしに close code 1000 で切断された（keepalive_interval_ms でも防げない。
        // docs/api_spec_verified.md §4.1 U3）。無音による切断とみなすのは、session_started の後のエラー通知のない 1000 だけ。
        // 開始前の close は（1000 でも）失敗として扱い、バックオフで再接続する（W-2）
        const err =
          this.lastError ??
          (e.code === 1000 && this.started
            ? new ScribeSessionError('idle_close', '無音が続いたため切断されました', 'on_speech')
            : new ScribeSessionError('closed', `接続が切断されました（code ${e.code}）`, 'backoff'));
        if (!this.started) {
          this.abortConnect = null;
          reject(err);
          return;
        }
        this.started = false;
        this.callbacks?.onError(err);
      };
      // エラーの詳細は onclose で扱う
      ws.onerror = () => diag('ws_error_event');
    });
  }

  sendPcmChunk(pcmInt16: Int16Array): void {
    if (!this.isReady || !this.ws || pcmInt16.length === 0) return;
    this.sendAudio(pcmInt16, false);
    this.clearSilenceCommit();
    this.silenceCommitTimer = setTimeout(() => this.commitAfterSilence(), SILENCE_COMMIT_MS);
  }

  /** 無音が続いたので、まだ確定していない音声を確定させる（§2.3 の commit: true） */
  private commitAfterSilence(): void {
    this.silenceCommitTimer = null;
    if (!this.isReady || !this.audioSinceCommit) return;
    diag('silence_commit', { afterMs: SILENCE_COMMIT_MS });
    this.sendCommit();
  }

  /** 無音チャンクを COMMIT_CHUNKS 個送り、最後の 1 つに commit: true を載せる */
  private sendCommit(): void {
    for (let i = 0; i < COMMIT_CHUNKS; i++) this.sendAudio(new Int16Array(COMMIT_CHUNK_SAMPLES), i === COMMIT_CHUNKS - 1);
  }

  private clearSilenceCommit(): void {
    if (this.silenceCommitTimer) clearTimeout(this.silenceCommitTimer);
    this.silenceCommitTimer = null;
  }

  private sendAudio(pcm: Int16Array, commit: boolean): void {
    if (!this.ws) return;
    this.ws.send(
      JSON.stringify({
        message_type: 'input_audio_chunk',
        audio_base_64: pcmToBase64(pcm),
        commit,
        sample_rate: SCRIBE_SAMPLE_RATE,
      })
    );
    this.sentChunks++;
    if (this.sentChunks <= 3 || this.sentChunks % 100 === 0) diag('chunk_sent', { n: this.sentChunks, bytes: pcm.byteLength, commit });
    this.audioSinceCommit = !commit;
    if (commit) {
      this.pendingCommits++;
      this.lastCommitSentAtMs = Date.now();
    }
  }

  /**
   * 記録停止時: 未コミットの音声があれば短い無音チャンクで commit: true を送り（§2.3）、
   * 最後の committed（話者・言語の組み立てを含む）を待ってから切断する。全体の上限は FINISH_TIMEOUT_MS。
   *
   * 待つ理由（どれもなくなった時点ですぐ終える。切断されたらすぐ終える）:
   * - 組み立て途中の committed がある
   * - 最後の committed の後に中身のある partial が届いている（まだ確定していない発言がある。W-a）
   * - 送った commit の数だけ committed が来ていない（停止時に commit を送ったなら上限まで、送っていなければ
   *   最後の commit から COMMIT_RESPONSE_WAIT_MS まで。N-a）
   * - 停止時に commit を送ってから FINISH_MIN_WAIT_MS たっていない（W-a）
   *
   * 応答待ちの commit は数で持つ。無音時の commit の応答を待つ間に話して停止すると commit が 2 つ並ぶが、
   * 先の応答だけで待ちを解かない（再々監査対応の監査 W-1）。
   * ただし commit: true を送った直後に届いた committed は、それより前に turn_prediction が区切った発言のこともあり、
   * どの commit への応答か区別できずに数を減らす。その後に自分の commit への committed（言いかけの部分）がまだ来るため、
   * partial と最低待ち時間で取りこぼしを防ぐ（再監査 W-new-1・再々監査 W-a）
   */
  async finish(): Promise<void> {
    this.clearSilenceCommit();
    const startedAt = Date.now();
    // 送ってから COMMIT_RESPONSE_WAIT_MS たっても応答のない commit は、もう待たない（N-a）。
    // 数えたまま停止時の commit を足すと、停止が毎回上限まで延びるため
    if (this.pendingCommits > 0 && startedAt - this.lastCommitSentAtMs >= COMMIT_RESPONSE_WAIT_MS) this.pendingCommits = 0;
    const shouldWait = this.isReady && (this.audioSinceCommit || this.partialSinceCommitted || this.pendingCommits > 0);
    if (shouldWait) {
      let stopCommitAtMs: number | null = null;
      if (this.audioSinceCommit) {
        // 400ms の無音（最後のチャンクに commit: true）
        this.sendCommit();
        stopCommitAtMs = this.lastCommitSentAtMs;
      }
      const reason = await new Promise<string>((resolve) => {
        let checkTimer: ReturnType<typeof setTimeout> | null = null;
        const done = (why: string): void => {
          clearTimeout(timer);
          if (checkTimer) clearTimeout(checkTimer);
          checkTimer = null;
          resolve(why);
        };
        const timer = setTimeout(() => done('timeout'), FINISH_TIMEOUT_MS);
        const check = (): void => {
          if (checkTimer) clearTimeout(checkTimer);
          checkTimer = null;
          // 切断済みなら、これ以上届かない（組み立て途中の発話は onclose で確定済み）
          if (!this.ws) return done('closed');
          // 次の committed（emitReady → onDrained）で見直す
          if (this.pending.length > 0 || this.partialSinceCommitted) return;
          const now = Date.now();
          let until = 0;
          if (stopCommitAtMs !== null) {
            until = stopCommitAtMs + FINISH_MIN_WAIT_MS;
            // 停止時の commit が最後の commit なので、応答待ちが残る間は上限まで待つ（emitReady で見直す）
            if (this.pendingCommits > 0) return;
          }
          if (this.pendingCommits > 0) until = Math.max(until, this.lastCommitSentAtMs + COMMIT_RESPONSE_WAIT_MS);
          if (now >= until) return done('drained');
          checkTimer = setTimeout(check, until - now);
        };
        this.onDrained = check;
        check();
      });
      this.onDrained = null;
      diag('finish_wait', { reason, ms: Date.now() - startedAt, stopCommit: stopCommitAtMs !== null, pendingCommits: this.pendingCommits });
    }
    this.disconnect();
  }

  disconnect(): void {
    this.closedByUs = true;
    this.clearSilenceCommit();
    if (this.assemblyTimer) clearTimeout(this.assemblyTimer);
    this.assemblyTimer = null;
    this.emitReady(true);
    const ws = this.ws;
    this.ws = null;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) ws.close(1000);
    // session_started 前なら connect() の Promise を終わらせる（close イベントを待たない。W-1）
    this.abortConnect?.();
    const cb = this.callbacks;
    this.callbacks = null;
    cb?.onStatusChange('idle');
  }

  // ---------------------------------------------------------------- 受信処理

  private handleMessage(type: string | null, msg: JsonObject): void {
    switch (type) {
      case 'partial_transcript':
        this.handlePartial(msg);
        return;
      case 'committed_transcript': {
        const segmentIndex = getNumber(msg, 'segment_index');
        const chars = (getString(msg, 'text') ?? '').length;
        // W-5: 空の committed も含めて受信番号と文字数を出す（with_timestamps との対応のずれを確かめるため）
        diag('committed_transcript', { seq: this.committedCount, segment_index: segmentIndex, chars });
        this.diagCheckChars(this.committedCount, chars, this.diagEarlyTimestampChars.get(this.committedCount));
        this.diagEarlyTimestampChars.delete(this.committedCount);
        if (isDiagEnabled()) {
          this.diagCommittedChars.set(this.committedCount, chars);
          this.diagCommittedChars.delete(this.committedCount - DIAG_CHARS_HISTORY);
        }
        if (this.pendingCommits > 0) this.pendingCommits--;
        this.partialSinceCommitted = false;
        let speakerId: string | null | undefined = undefined;
        if (segmentIndex === null) speakerId = null; // 照合できないため話者は推定で確定
        else if (this.earlyDiarized.has(segmentIndex)) {
          speakerId = this.earlyDiarized.get(segmentIndex) ?? null;
          this.earlyDiarized.delete(segmentIndex);
        }
        const seq = this.committedCount++;
        let language: string | null | undefined = undefined;
        if (this.earlyTimestamps.has(seq)) {
          language = this.earlyTimestamps.get(seq) ?? null;
          this.earlyTimestamps.delete(seq);
        }
        this.pending.push({
          seq,
          segmentIndex,
          text: getString(msg, 'text') ?? '',
          receivedAtMs: Date.now(),
          language,
          speakerId,
          deadline: Date.now() + ASSEMBLY_TIMEOUT_MS,
        });
        this.emitReady(false);
        return;
      }
      case 'committed_transcript_with_timestamps': {
        const raw = getString(msg, 'language_code');
        const seq = this.timestampsCount++;
        const chars = (getString(msg, 'text') ?? '').length;
        diag('committed_transcript_with_timestamps', { seq, chars, language_code: raw });
        // W-5: 同じ受信番号の committed の文字数と比べる（committed が後なら、その到着時に比べる）
        if (seq < this.committedCount) this.diagCheckChars(seq, this.diagCommittedChars.get(seq), chars);
        else if (isDiagEnabled()) this.diagEarlyTimestampChars.set(seq, chars);
        // n 番目の with_timestamps は n 番目の committed に対応する。
        // committed より先に届いたら保持し、対応する発言がタイムアウトで確定済みなら捨てる（後続の発言に誤って割り当てない）
        const target = this.pending.find((p) => p.seq === seq);
        if (target) target.language = raw;
        else if (seq >= this.committedCount) {
          this.earlyTimestamps.set(seq, raw);
          diag('timestamps_before_committed', { seq });
        } else diag('timestamps_unmatched', { seq });
        this.emitReady(false);
        return;
      }
      case 'diarized_transcript': {
        const segmentIndex = getNumber(msg, 'segment_index');
        const speaker = this.majoritySpeaker(getWords(msg), segmentIndex);
        const target = segmentIndex === null ? undefined : this.pending.find((p) => p.segmentIndex === segmentIndex);
        if (target) target.speakerId = speaker;
        else if (segmentIndex !== null) this.earlyDiarized.set(segmentIndex, speaker);
        this.emitReady(false);
        return;
      }
      case 'speakers_merged': {
        const from = getString(msg, 'from_speaker_id');
        const to = getString(msg, 'to_speaker_id');
        diag('speakers_merged', { from, to });
        // 受信順に適用（連鎖は resolveSpeaker でたどる）。確定済みの発話は書き換えない（既知の制限）
        if (from && to && from !== to) this.alias.set(from, to);
        return;
      }
      case 'warning':
        diag('warning', { warning: getString(msg, 'warning') });
        return;
      default:
        break;
    }
    const def = type && Object.hasOwn(ERROR_EVENTS, type) ? ERROR_EVENTS[type] : undefined;
    if (type && def) {
      const detail = getString(msg, 'error');
      diag('error_event', { message_type: type, error: detail });
      this.lastError = new ScribeSessionError(type, `${def.label}${detail ? `: ${detail}` : ''}`, def.retry);
      return;
    }
    diag('unknown_message', { message_type: type });
  }

  private handlePartial(msg: JsonObject): void {
    const text = getString(msg, 'text') ?? '';
    // keepalive の空 partial は表示しない（§2.6）
    if (text.trim() === '') return;
    this.partialSinceCommitted = true;
    const words = getWords(msg);
    let speaker: string | null = null;
    for (let i = words.length - 1; i >= 0; i--) {
      if (words[i].speakerId) {
        speaker = this.resolveSpeaker(words[i].speakerId ?? '');
        break;
      }
    }
    if (speaker) this.lastPartialSpeaker = speaker;
    const rawLang = getString(msg, 'language_code');
    if (rawLang) this.lastPartialLanguage = rawLang;
    const partial: PartialUtterance = {
      speakerId: speaker ?? this.lastPartialSpeaker ?? this.lastSpeaker ?? UNKNOWN_SPEAKER_ID,
      detectedLanguage: rawLang ? normalizeLanguageCode(rawLang) : undefined,
      text,
      updatedAtMs: Date.now(),
    };
    this.callbacks?.onPartial(partial);
  }

  private resolveSpeaker(id: string): string {
    let cur = id;
    // 付け替えの連鎖をたどる（循環に備えて回数を制限）
    for (let i = 0; i < 32; i++) {
      const next = this.alias.get(cur);
      if (!next) break;
      cur = next;
    }
    return cur;
  }

  /** 単語数の最も多い話者（同数なら先に現れた方）。話者が付いていなければ null */
  private majoritySpeaker(words: Word[], segmentIndex: number | null): string | null {
    const counts = new Map<string, number>();
    for (const w of words) {
      if (!w.speakerId || (w.type !== null && w.type !== 'word')) continue;
      const id = this.resolveSpeaker(w.speakerId);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    let best: string | null = null;
    let bestCount = 0;
    for (const [id, n] of counts) {
      if (n > bestCount) {
        best = id;
        bestCount = n;
      }
    }
    diag('diarized_transcript', {
      segment_index: segmentIndex,
      speakers: Object.fromEntries(counts),
      mixed: counts.size > 1,
    });
    return best;
  }

  /** W-5: 同じ受信番号の committed と with_timestamps の文字数が食い違えば警告ログを出す（どちらかが不明なら何もしない） */
  private diagCheckChars(seq: number, committedChars: number | undefined, timestampChars: number | undefined): void {
    if (committedChars === undefined || timestampChars === undefined || committedChars === timestampChars) return;
    diagWarn('seq_chars_mismatch', { seq, committed_chars: committedChars, timestamps_chars: timestampChars });
  }

  /** 先頭から、そろったもの（force または期限切れなら未着のままでも）を順に確定させる */
  private emitReady(force: boolean): void {
    if (this.assemblyTimer) clearTimeout(this.assemblyTimer);
    this.assemblyTimer = null;
    const now = Date.now();
    while (this.pending.length > 0) {
      const head = this.pending[0];
      const complete = head.speakerId !== undefined && head.language !== undefined;
      if (!complete && !force && now < head.deadline) break;
      if (!complete) diag('assembly_timeout', { segment_index: head.segmentIndex, speaker: head.speakerId !== undefined, language: head.language !== undefined });
      this.pending.shift();
      this.emitCommitted(head, force ? 'disconnect' : 'timeout');
    }
    if (this.pending.length > 0 && !this.closedByUs) {
      this.assemblyTimer = setTimeout(() => this.emitReady(false), Math.max(0, this.pending[0].deadline - now));
    }
    this.onDrained?.();
  }

  /** @param missingReason 未着のまま確定させた場合の理由（期限切れ／切断） */
  private emitCommitted(p: PendingCommit, missingReason: 'timeout' | 'disconnect'): void {
    const text = p.text.trim();
    if (!text) return; // 空の committed は表示・保存しない（§2.4: 空文字の場合あり）
    const speakerId = p.speakerId
      ? this.resolveSpeaker(p.speakerId)
      : (this.lastPartialSpeaker ?? this.lastSpeaker ?? UNKNOWN_SPEAKER_ID);
    // W-6: 代わりの値で確定したときは、理由と、話者・言語のどちらに何を使ったかを出す
    // （代わりの partial は、保留の間に次の発言の partial で上書きされている可能性がある）
    const speakerMissing = !p.speakerId;
    const languageMissing = p.language === null || p.language === undefined;
    if (speakerMissing || languageMissing) {
      const reasonOf = (missing: boolean, v: string | null | undefined): string | null =>
        !missing ? null : v === undefined ? missingReason : 'null';
      diag('assembly_fallback', {
        seq: p.seq,
        segment_index: p.segmentIndex,
        speaker_reason: reasonOf(speakerMissing, p.speakerId),
        speaker_source: p.speakerId
          ? null
          : this.lastPartialSpeaker
            ? 'last_partial'
            : this.lastSpeaker
              ? 'last_committed'
              : 'unknown',
        language_reason: reasonOf(languageMissing, p.language),
        language_source: !languageMissing ? null : this.lastPartialLanguage ? 'last_partial' : 'none',
      });
    }
    this.lastSpeaker = speakerId;
    const language = normalizeLanguageCode(p.language ?? this.lastPartialLanguage);
    this.lastPartialSpeaker = null;
    this.lastPartialLanguage = null;
    const segment: UtteranceSegment = {
      segmentId: newId('seg'),
      timestampMs: p.receivedAtMs,
      speakerId,
      detectedLanguage: language,
      originalText: text,
      translationStatus: 'off',
      modelsUsed: { stt: SCRIBE_MODEL_ID },
    };
    this.callbacks?.onCommitted(segment);
  }
}

/** session_started.config を診断ログ用に整える（keyterms は件数だけにする） */
function redactConfig(config: unknown): string {
  if (!isObject(config)) return JSON.stringify(config);
  const out: JsonObject = { ...config };
  if (Array.isArray(out.keyterms)) out.keyterms = `[${out.keyterms.length} terms]`;
  // Console で折りたたまれずに読めるよう文字列にする
  return JSON.stringify(out);
}
