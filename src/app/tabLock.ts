/**
 * 記録と設定の保存ができる「主タブ」を 1 つに限る（Web Locks API）
 *
 * 2 つ目以降のタブは閲覧専用（履歴の閲覧・エクスポートのみ）とし、設定や会議データを書き込むタブを 1 つにする。
 * 主タブが閉じられたら、待機中のタブのうち 1 つが主タブに切り替わる。
 *
 * 制限: Web Locks API が使えない、またはロックの要求が拒否される環境（非セキュアコンテキスト等）では、
 * すべてのタブが主タブとして動作する。その場合はタブ間で設定を合わせないため、複数のタブで設定を保存すると、
 * 後から保存したタブの古い設定で他のタブの変更（API キーを含む）が上書きされうる。
 * Step 2 以降の音声取得はセキュアコンテキストが前提のため、この制限は受け入れる。
 */
const LOCK_NAME = 'meeting-translator.primary-tab';

/** ロックを保持し続ける（タブが閉じられるとブラウザが解放する） */
const holdForever = (): Promise<never> => new Promise<never>(() => {});

/**
 * 主タブになれたら true を返す。なれなかった場合は待機し、主タブになった時点で onPromoted を呼ぶ。
 * Web Locks API が使えない、またはロックの要求が拒否される環境では、制限せず主タブとして扱う。
 */
export async function claimPrimaryTab(onPromoted: () => void): Promise<boolean> {
  const locks = navigator.locks as LockManager | undefined;
  if (!locks) return true;
  const granted = await new Promise<boolean>((resolve) => {
    locks
      .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        return lock ? holdForever() : undefined;
      })
      // 要求が拒否された（不透明なオリジン等）場合は、ロックが使えない環境として主タブ扱いにする
      .catch(() => resolve(true));
  });
  if (!granted) {
    locks
      .request(LOCK_NAME, () => {
        onPromoted();
        return holdForever();
      })
      // 待機中の要求が拒否された場合は、主タブが 2 つにならないよう閲覧専用のままにする
      .catch(() => undefined);
  }
  return granted;
}
