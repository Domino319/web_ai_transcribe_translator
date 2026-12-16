/**
 * 推定コストの算出（画面の目安表示用）
 *
 * 料金は docs/api_spec_verified.md の調査日（2026-11-29）時点の値。改定されることがある（§2.8・§3.1・§3.4）。
 * - ElevenLabs Scribe v3 Live: $0.22 / 時間（1 秒単位）。keyterm prompting は +$0.050 / 時間（§2.8）。
 *   音声ファイル用の Scribe v3 は $0.20 / 時間、keyterm prompting は +$0.050 / 時間（§6.8。2026-12-16）。
 *   diarize の追加料金は未確認（§4 U6）のため含めない。
 * - Claude Haiku 5.5（プロンプト 100K トークン以下）: 入力 $0.10・出力 $0.50・キャッシュ読み込み $0.01（$/MTok）
 * - Claude Sonnet 5.5（記録のあとの翻訳。§6.9 の 2026-12-16 時点）: 入力 $2・出力 $10・キャッシュ読み込み $0.10（$/MTok）
 * - Claude Opus 5.5: 入力 $4・出力 $20・キャッシュ読み込み $0.20（$/MTok）
 * - Gemini（Phase 2 / Step 7-B。docs/api_spec_verified.md §6.6.6 の 2026-12-11 時点。有料の Standard の単価。無料枠では請求されない）:
 *   gemini-3.5-flash-lite 入力 $0.30・出力 $2.50・キャッシュ $0.03、gemini-4-hydrogen 入力 $1.50・出力 $7.50・キャッシュ $0.075。
 *   思考のトークンは出力として課金される（出力に含めて数える: geminiClient.ts）。キャッシュの保存料（時間あたり）は含めない
 *
 * 近似（目安表示のため）:
 * - キャッシュ書き込みの割増（5 分 TTL で 1.25 倍）は含めず、通常の入力として数える。
 *   書き込みはシステムプロンプトを 5 分に 1 回程度書くだけなので、差は小さい。
 * - Haiku の 100K トークン超の料金は使わない（翻訳 1 回のプロンプトは数千トークン以下）。
 * - 無音時・停止時の commit で送る無音（400ms）は、送信秒数に入らない（Step 2 再々監査 N-c。既知の制限）。
 */
import type { TranslationResult } from '../types/contracts';
import { MOCK_DRAFT_MODEL, MOCK_REFINE_MODEL } from '../mock/mockTranslation';
import { HAIKU_MODEL, OPUS_MODEL, SONNET_MODEL } from './anthropicClient';
import { GEMINI_DRAFT_MODEL, GEMINI_REFINE_MODEL } from './geminiClient';

const PER_MTOK = 1_000_000;

/** §2.8（2026-11-29） */
const STT_USD_PER_HOUR = 0.22;
const KEYTERMS_USD_PER_HOUR = 0.05;
/** 音声ファイル用（§6.8。2026-12-16） */
const STT_FILE_USD_PER_HOUR = 0.2;

interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}

/** §3.1・§3.4（2026-11-29, $/MTok） */
const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  [HAIKU_MODEL]: { input: 0.1, output: 0.5, cacheRead: 0.01 },
  [OPUS_MODEL]: { input: 4, output: 20, cacheRead: 0.2 },
  /** §6.9（2026-12-16, $/MTok） */
  [SONNET_MODEL]: { input: 2, output: 10, cacheRead: 0.1 },
  /** §6.6.6（2026-12-11, $/MTok） */
  [GEMINI_DRAFT_MODEL]: { input: 0.3, output: 2.5, cacheRead: 0.03 },
  [GEMINI_REFINE_MODEL]: { input: 1.5, output: 7.5, cacheRead: 0.075 },
};

/** 文字起こしの送信秒数 → 推定コスト（USD） */
export function sttCostUsd(seconds: number, withKeyterms: boolean): number {
  const perHour = STT_USD_PER_HOUR + (withKeyterms ? KEYTERMS_USD_PER_HOUR : 0);
  return (seconds / 3600) * perHour;
}

/** 音声ファイルの長さ（秒） → 推定コスト（USD。Phase 2 / Step 8-A） */
export function sttFileCostUsd(seconds: number, withKeyterms: boolean): number {
  return (seconds / 3600) * (STT_FILE_USD_PER_HOUR + (withKeyterms ? KEYTERMS_USD_PER_HOUR : 0));
}

/** ダミー翻訳のモデル（費用はかからないため 0） */
const DUMMY_MODELS: ReadonlySet<string> = new Set([MOCK_DRAFT_MODEL, MOCK_REFINE_MODEL]);

/**
 * 翻訳 1 回の結果 → 推定コスト（USD）。
 * 料金は要求したモデルで引く（応答の model が別の文字列で返っても 0 にならないように: Step 3 監査 N-3）。
 * ダミー翻訳の応答（r.model が mock-haiku・mock-opus）は 0。
 * @param requestedModel 要求したモデル（プロバイダーの models の draft・refine）
 * @param r inputTokens はキャッシュ読み込みを含まない入力（通常の入力＋キャッシュ書き込み）。model は応答の model
 */
export function translationCostUsd(
  requestedModel: string,
  r: Pick<TranslationResult, 'model' | 'inputTokens' | 'outputTokens' | 'cacheReadTokens'>
): number {
  if (DUMMY_MODELS.has(r.model)) return 0;
  const p = MODEL_PRICES[requestedModel];
  if (!p) return 0;
  return (r.inputTokens * p.input + r.outputTokens * p.output + (r.cacheReadTokens ?? 0) * p.cacheRead) / PER_MTOK;
}
