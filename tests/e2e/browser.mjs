// ヘッドレス Chrome を DevTools Protocol で操作する共通部分（tests/e2e・tests/real から使う）。
// - アプリ: 環境変数 E2E_APP（既定 http://localhost:8789/）。先に `npm run build` と `npx wrangler dev --port 8789` を起動しておく。
// - Chrome: 環境変数 CHROME_PATH（既定は Windows の標準のインストール先）。
// - プロフィールは OS の一時フォルダーに毎回新しく作り、終了時に消す（リポジトリに作らない・前回のロックと衝突しない）。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const APP = process.env.E2E_APP ?? 'http://localhost:8789/';
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Chrome を起動して、操作用の関数を返す */
export async function openBrowser({ extraArgs = [] } = {}) {
  const port = 9300 + Math.floor(Math.random() * 600);
  const profile = mkdtempSync(join(tmpdir(), 'mt-e2e-'));
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1400,900',
    // 表示の言語はブラウザの言語で決まる（Phase 2 / Step 6）。既存の確認は日本語の画面で行うので、指定がなければ日本語にする
    ...(extraArgs.some((a) => a.startsWith('--lang=')) ? [] : ['--lang=ja-JP']),
    ...extraArgs,
    'about:blank',
  ]);
  let targets = null;
  for (let i = 0; i < 75 && !targets; i++) {
    await sleep(200);
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    } catch {}
  }
  if (!targets) throw new Error('Chrome に接続できませんでした（CHROME_PATH を確認）');
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));

  let id = 0;
  const pending = new Map();
  const requests = [];
  const exceptions = [];
  /** CDP の知らせを受け取る関数（method → 関数）。通信の差し替え（Fetch.requestPaused）などに使う */
  const listeners = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (listeners.has(m.method)) listeners.get(m.method)(m.params);
    else if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, resolve);
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => {
        if (pending.delete(i)) reject(new Error(`CDP の応答がありません: ${method}`));
      }, 60_000);
    });
  const ev = async (expression) => {
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result?.exceptionDetails) throw new Error(`評価に失敗: ${expression.slice(0, 80)}\n${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
    return r.result?.result?.value;
  };
  const waitFor = async (expression, ms, label) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await ev(expression)) return Date.now() - t0;
      await sleep(150);
    }
    throw new Error(`待ちきれませんでした: ${label}`);
  };
  /** URL を開き、新しいページの読み込みが終わるまで待つ（古いページで判定しないように） */
  const navigate = async (url = APP) => {
    const before = await ev('performance.timeOrigin').catch(() => 0);
    await cdp('Page.navigate', { url });
    await waitFor(`performance.timeOrigin !== ${before} && document.readyState === 'complete'`, 15_000, 'ページの読み込み');
  };
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');

  const close = async () => {
    try {
      ws.close();
    } catch {}
    chrome.kill();
    // Chrome がプロフィールを手放すまで少し待ってから消す（消せなくても一時フォルダーなので続ける）
    for (let i = 0; i < 10; i++) {
      await sleep(300);
      try {
        rmSync(profile, { recursive: true, force: true });
        break;
      } catch {}
    }
  };
  /**
   * もう 1 つページ（タブ）を開き、そのページで式を評価する関数を返す（ほかのタブがある場面の確認用）。
   * 読み込みが終わるまで待つ。close() でそのタブを閉じる
   */
  const openPage = async (url) => {
    const t = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURI(url)}`, { method: 'PUT' })).json();
    const ws2 = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r) => (ws2.onopen = r));
    let id2 = 0;
    const pending2 = new Map();
    ws2.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending2.has(m.id)) {
        pending2.get(m.id)(m);
        pending2.delete(m.id);
      }
    };
    const ev2 = async (expression) => {
      const i = ++id2;
      const r = await new Promise((resolve) => {
        pending2.set(i, resolve);
        ws2.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      });
      if (r.result?.exceptionDetails) throw new Error(`評価に失敗（2 つ目のタブ）: ${expression.slice(0, 80)}
${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
      return r.result?.result?.value;
    };
    // 開いた直後は about:blank のことがあるため、目的の URL の読み込みが終わるまで待つ
    const loaded = `location.href === ${JSON.stringify(new URL(url).toString())} && document.readyState === 'complete'`;
    for (let i = 0; i < 100 && !(await ev2(loaded).catch(() => false)); i++) await sleep(150);
    return {
      ev: ev2,
      close: async () => {
        try {
          ws2.close();
        } catch {}
        await fetch(`http://127.0.0.1:${port}/json/close/${t.id}`).catch(() => undefined);
      },
    };
  };
  return { cdp, ev, waitFor, navigate, close, openPage, requests, exceptions, on: (method, fn) => listeners.set(method, fn) };
}

/** PASS / FAIL を数える */
export function createChecker(log = console.log) {
  let failed = 0;
  return {
    check(name, ok, detail = '') {
      if (!ok) failed++;
      log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
    },
    fail(message) {
      failed++;
      log(`FAIL ${message}`);
    },
    /** 結果を表示し、FAIL があれば終了コード 1 にする */
    finish() {
      log(failed ? `\n${failed} FAIL` : '\nALL PASS');
      process.exitCode = failed ? 1 : 0;
    },
  };
}

/** アプリの設定（localStorage）の既定値。テストごとに上書きして使う */
export function baseSettings(overrides = {}) {
  return {
    apiKeys: { elevenLabsApiKey: '', anthropicApiKey: '' },
    translationMode: 'off',
    targetLanguage: 'ja',
    skipSameLanguage: true,
    keyterms: [],
    meetingContext: '',
    audio: { micEnabled: false, echoCancellation: true, vadEnabled: true, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
    opusRefinement: { minCharsNonSpaced: 15, minWordsSpaced: 5, maxSentencesPerBatch: 3, contextWindowBlocks: 6, enablePromptCaching: true },
    ui: { displayMode: 'dual', fontSize: 'md' },
    ...overrides,
  };
}

export const SETTINGS_KEY = 'meeting-translator.settings.v1';

/** IndexedDB の会議をすべて読む（新しい順） */
export const READ_SESSIONS = `new Promise((res) => {
  const r = indexedDB.open('meeting-translator');
  r.onupgradeneeded = () => r.transaction.abort();
  r.onerror = () => res([]);
  r.onsuccess = () => {
    const q = r.result.transaction('sessions').objectStore('sessions').getAll();
    q.onsuccess = () => { res(q.result.sort((a, b) => b.createdAtMs - a.createdAtMs)); r.result.close(); };
  };
})`;

/** CSP の違反を集める（addScriptToEvaluateOnNewDocument で入れる） */
export const CSP_COLLECTOR =
  "window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));";
