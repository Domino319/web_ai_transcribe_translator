/**
 * 記録と設定の保存ができる「主タブ」を 1 つに限る（Web Locks API）
 *
 * 2 つ目以降のタブは閲覧専用（履歴の閲覧・エクスポートのみ）とし、設定や会議データを書き込むタブを 1 つにする。
 * 主タブが閉じられたら、待機中のタブのうち 1 つが主タブに切り替わる。
 */
const LOCK_NAME = 'meeting-translator.primary-tab';

/** ロックを保持し続ける（タブが閉じられるとブラウザが解放する） */
const holdForever = (): Promise<never> => new Promise<never>(() => {});

/**
 * 主タブになれたら true を返す。なれなかった場合は待機し、主タブになった時点で onPromoted を呼ぶ。
 * Web Locks API が使えない環境（非セキュアコンテキスト等）では、制限せず主タブとして扱う。
 */
export async function claimPrimaryTab(onPromoted: () => void): Promise<boolean> {
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return true;
  const granted = await new Promise<boolean>((resolve) => {
    void locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? holdForever() : undefined;
    });
  });
  if (!granted) {
    void locks.request(LOCK_NAME, () => {
      onPromoted();
      return holdForever();
    });
  }
  return granted;
}
