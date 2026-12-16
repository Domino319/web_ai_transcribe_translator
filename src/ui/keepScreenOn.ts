/**
 * 処理中に画面が自動で消えないようにする（消えると通信が切れるおそれがある。Phase 2 / Step 8-B）。
 * 使えない・断られたときは何もしない。別のアプリに移ると外れるので、戻ったときに取り直す。
 * @returns やめるときに呼ぶ関数
 */
export function keepScreenOn(): () => void {
  if (!('wakeLock' in navigator)) return () => undefined;
  let stopped = false;
  let lock: WakeLockSentinel | null = null;
  const request = (): void => {
    if (stopped || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    navigator.wakeLock.request('screen').then(
      (l) => {
        if (stopped || (lock && !lock.released)) void l.release().catch(() => undefined);
        else lock = l;
      },
      () => undefined
    );
  };
  document.addEventListener('visibilitychange', request);
  request();
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', request);
    void lock?.release().catch(() => undefined);
  };
}
