/**
 * Step 1 専用: ダミー STT アダプター（実際の ElevenLabs 接続は行わない）
 *
 * SttProviderAdapter 契約に従い、スクリプトを partial（逐次）→ committed の順に SttCallbacks へ流す。
 * Step 2 で ElevenLabs Scribe v3 Live の実アダプターに差し替える。
 */
import type { SttCallbacks, SttProviderAdapter, UtteranceSegment } from '../types/contracts';
import { newId } from '../utils/format';
import { S } from '../ui/strings';
import { DUMMY_SCRIPT, type DummyLine } from './dummyScript';

const PARTIAL_INTERVAL_MS = 140;
const COMMIT_DELAY_MS = 350;
const DEFAULT_GAP_MS = 900;
/** 分かち書きしない言語（partial を文字単位で伸ばす） */
const NON_SPACED = new Set(['ja', 'zh', 'th']);

export const DUMMY_STT_MODEL = 'dummy-stt';

interface PlayedSegmentInfo {
  line: DummyLine;
  /** 等倍換算の発話秒数（使用量メトリクスのダミー値） */
  audioSeconds: number;
}

function splitIntoChunks(line: DummyLine): string[] {
  if (NON_SPACED.has(line.language)) {
    const chars = Array.from(line.text);
    const chunks: string[] = [];
    for (let i = 0; i < chars.length; i += 3) chunks.push(chars.slice(i, i + 3).join(''));
    return chunks;
  }
  return line.text.split(/(?<=\s)/);
}

export class DummySttAdapter implements SttProviderAdapter {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private callbacks: SttCallbacks | null = null;
  private readonly played = new Map<string, PlayedSegmentInfo>();

  constructor(
    private readonly options: {
      /** 再生速度（呼ぶたびに今の値を読む。再生中に変えてもよい） */
      speed: () => number;
      onFinished: () => void;
      script?: DummyLine[];
    }
  ) {}

  /** singleUseToken / keyterms はダミーでは使用しない */
  async connect(params: Parameters<SttProviderAdapter['connect']>[0]): Promise<void> {
    this.callbacks = params.callbacks;
    params.callbacks.onStatusChange('connecting');
    await new Promise((r) => setTimeout(r, 250));
    if (!this.callbacks) return; // connect 中に disconnect された
    params.callbacks.onStatusChange('connected', S.demo.statusDetail);
    this.playLine(0);
  }

  /** ダミーでは音声を受け付けない */
  sendPcmChunk(_pcmInt16: Int16Array): void {}

  disconnect(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const cb = this.callbacks;
    this.callbacks = null;
    cb?.onStatusChange('idle');
  }

  getPlayedInfo(segmentId: string): PlayedSegmentInfo | undefined {
    return this.played.get(segmentId);
  }

  private schedule(fn: () => void, ms: number): void {
    this.timer = setTimeout(fn, ms / this.options.speed());
  }

  private playLine(index: number): void {
    const script = this.options.script ?? DUMMY_SCRIPT;
    const line = script[index];
    if (!line) {
      this.options.onFinished();
      return;
    }
    const chunks = splitIntoChunks(line);
    let shown = '';
    let step = 0;

    const tick = (): void => {
      const cb = this.callbacks;
      if (!cb) return;
      if (step < chunks.length) {
        shown += chunks[step++];
        cb.onPartial({
          speakerId: line.speakerId,
          detectedLanguage: step >= 4 ? line.language : undefined,
          text: shown,
          updatedAtMs: Date.now(),
        });
        this.schedule(tick, PARTIAL_INTERVAL_MS);
        return;
      }
      const segment: UtteranceSegment = {
        segmentId: newId('seg'),
        timestampMs: Date.now(),
        speakerId: line.speakerId,
        detectedLanguage: line.language,
        originalText: line.text,
        translationStatus: 'off',
        modelsUsed: { stt: DUMMY_STT_MODEL },
      };
      this.played.set(segment.segmentId, {
        line,
        audioSeconds: (chunks.length * PARTIAL_INTERVAL_MS + COMMIT_DELAY_MS) / 1000,
      });
      cb.onCommitted(segment);
      this.schedule(() => this.playLine(index + 1), script[index + 1]?.gapMs ?? DEFAULT_GAP_MS);
    };

    this.schedule(tick, COMMIT_DELAY_MS);
  }
}
