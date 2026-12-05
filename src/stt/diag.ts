/**
 * 実機確認用の診断ログ（URL に ?diag=1 を付けたときだけ console に出す）
 *
 * @security 出してよいのはイベント種別・設定値・言語コード・エラー文字列・チャンク長などのメタデータだけ。
 *   発話の本文、トークン、API キー、用語集（keyterms）の中身は絶対に渡さないこと（CLAUDE.md §3-1）。
 */
const enabled = typeof location !== 'undefined' && new URLSearchParams(location.search).has('diag');

export function isDiagEnabled(): boolean {
  return enabled;
}

export function diag(event: string, data?: Record<string, unknown>): void {
  if (!enabled) return;
  console.info(`[diag] ${new Date().toISOString().slice(11, 23)} ${event}`, data ?? '');
}

/** 実機確認で注目すべき食い違い（Console の警告として出す）。渡してよい内容は diag と同じ */
export function diagWarn(event: string, data?: Record<string, unknown>): void {
  if (!enabled) return;
  console.warn(`[diag] ${new Date().toISOString().slice(11, 23)} ${event}`, data ?? '');
}
