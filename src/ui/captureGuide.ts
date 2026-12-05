/**
 * 記録開始前の案内（会議音声の選び方 a / b）と、音声トラックがなかったときの再選択ガイド
 */
import { byId } from './dom';

const SKIP_KEY = 'meeting-translator.skipCaptureGuide.v1';

export interface CaptureGuide {
  /** 案内を省略する設定か（音声が取れなかったときは設定に関係なく表示する） */
  readonly skipped: boolean;
  /**
   * 案内を表示し、「共有する画面を選ぶ」が押されたら true、キャンセルなら false で resolve する。
   * @param error 再選択を促すメッセージ（音声トラックがなかった場合など）
   */
  open(error?: string): Promise<boolean>;
}

function isMac(): boolean {
  return /Mac/i.test(navigator.platform || navigator.userAgent);
}

export function initCaptureGuide(): CaptureGuide {
  const dialog = byId('capture-dialog', HTMLDialogElement);
  const errorEl = byId('capture-error', HTMLParagraphElement);
  const macNote = byId('capture-mac-note', HTMLLIElement);
  const skip = byId('capture-skip', HTMLInputElement);
  const cancel = byId('capture-cancel', HTMLButtonElement);
  const proceed = byId('capture-proceed', HTMLButtonElement);
  macNote.hidden = !isMac();

  let resolver: ((ok: boolean) => void) | null = null;
  const finish = (ok: boolean): void => {
    const r = resolver;
    resolver = null;
    if (dialog.open) dialog.close();
    r?.(ok);
  };
  cancel.addEventListener('click', () => finish(false));
  proceed.addEventListener('click', () => {
    try {
      if (skip.checked) localStorage.setItem(SKIP_KEY, '1');
      else localStorage.removeItem(SKIP_KEY);
    } catch {
      // 保存できなくても記録は続ける
    }
    finish(true);
  });
  dialog.addEventListener('close', () => finish(false));

  return {
    get skipped() {
      try {
        return localStorage.getItem(SKIP_KEY) === '1';
      } catch {
        return false;
      }
    },
    open(error) {
      finish(false);
      errorEl.textContent = error ?? '';
      errorEl.hidden = !error;
      skip.checked = this.skipped;
      dialog.showModal();
      return new Promise<boolean>((resolve) => {
        resolver = resolve;
      });
    },
  };
}
