/**
 * ヘッダーの小さなメニュー（「書き出し ▾」「表示の調整 ▾」。UX 案の画面 3・4）。
 * ボタンで開き、外を押す・Esc・項目を選ぶと閉じる。ページは移動しない。
 */
export interface Menu {
  close(): void;
}

export function initMenu(button: HTMLButtonElement, menu: HTMLElement, opts: { closeOnItem?: boolean } = {}): Menu {
  const closeOnItem = opts.closeOnItem ?? true;
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  const isOpen = (): boolean => menu.hidden === false;
  const setOpen = (open: boolean): void => {
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };
  setOpen(false);
  button.addEventListener('click', () => setOpen(!isOpen()));
  menu.addEventListener('click', (e) => {
    if (closeOnItem && e.target instanceof Element && e.target.closest('button')) setOpen(false);
  });
  // メニューとボタンの外を押したら閉じる（ほかのメニューを開いたときも）
  document.addEventListener('click', (e) => {
    if (e.target instanceof Node && (menu.contains(e.target) || button.contains(e.target))) return;
    setOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) {
      setOpen(false);
      button.focus();
    }
  });
  return { close: () => setOpen(false) };
}
