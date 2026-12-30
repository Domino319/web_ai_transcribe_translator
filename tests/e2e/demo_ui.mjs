// Phase 2 / Step 1: ようこそ画面・キーの設定パネル・デモと、本番のセキュリティヘッダー（CSP など）を確かめる。
// 費用なし: デモは API を呼ばない。キーの確認は無効なキー・キーの ID の形の値で自分の Worker に 1 回ずつ送る（ElevenLabs が拒否するだけ）。
// CSP の確認で、Anthropic・ElevenLabs に無効なキー・トークンを 1 回ずつ送る。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/demo_ui.mjs
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP, CSP_COLLECTOR, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const DIST_ASSETS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist', 'assets');
const WORKLET = '/assets/' + readdirSync(DIST_ASSETS).find((f) => f.startsWith('pcmVadProcessor.worklet'));

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;
const visible = (id) => `(() => { const e = document.getElementById('${id}'); return !!e && !e.closest('[hidden]') && e.getClientRects().length > 0; })()`;
const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '')`;
const setInput = (id, value) =>
  `(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input')); return true; })()`;
try {
  // 応答ヘッダー（public/_headers・src/worker/index.ts）
  const page = await fetch(APP);
  const csp = page.headers.get('content-security-policy') ?? '';
  check('画面の応答に CSP が付いている', csp.includes("script-src 'self'") && csp.includes("connect-src 'self' https://api.anthropic.com https://generativelanguage.googleapis.com https://api.elevenlabs.io wss://api.elevenlabs.io"), csp);
  const api = await fetch(new URL('/api/health', APP));
  check('/api/* の応答に nosniff が付いている', api.headers.get('x-content-type-options') === 'nosniff');

  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CSP_COLLECTOR });

  // ---- 1. 初めての人（キー未設定）: ようこそ画面
  // 翻訳先は、デモの訳文を用意していない言語（ドイツ語）にしておく（Step 1 監査 N-2）
  await navigate();
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ targetLanguage: 'de' })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('welcome-demo').disabled`, 15_000, '主タブ');
  check('タイトル: アプリ名と何のツールか', (await ev('document.title')) === 'Vertalingo — Web会議のリアルタイム文字起こし・翻訳');
  check('ヘッダーにアプリ名', (await ev(text('.brand'))) === 'Vertalingo');
  check('ようこそ画面が出る', await ev(visible('welcome')));
  check('ようこそ画面の間は記録の表示を隠す', !(await ev(visible('timeline'))) && !(await ev(visible('session-bar'))));
  const welcomeText = await ev(text('#welcome'));
  check('ようこそ: 無料の記載に非商用の事実と規約へのリンク', welcomeText.includes('非商用') && (await ev(`!!document.querySelector('#welcome a[href="https://elevenlabs.io/terms-of-use"]')`)));
  check('ようこそ: 帰属表示がある', welcomeText.includes('ElevenLabs and the ElevenLabs logo are registered trademarks'));
  check('ようこそ: 外部リンクは新しいタブ・noopener noreferrer', await ev(`[...document.querySelectorAll('#welcome a:not(#entry-shop)')].every((a) => a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer'))`));
  check('「公式」「提携」「認定」を使わない', !/公式|提携|認定/.test(await ev('document.body.innerText')));
  check('ようこそ: 無料枠の記載に時点と料金ページへのリンク（W-1）', welcomeText.includes('2026 年 12 月時点') && (await ev(`!!document.querySelector('.welcome-step a[href="https://elevenlabs.io/pricing/api"]')`)));
  check('ようこそ: 保存の約束は「運営者のサーバーに保存しない」まで（W-2）', !welcomeText.includes('ブラウザの外') && welcomeText.includes('運営者のサーバーには保存しません'));
  check('説明文（meta description）も同じ基準（W-2）', await ev(`(() => { const d = document.querySelector('meta[name=description]').content; return !d.includes('ブラウザの外') && d.includes('運営者のサーバーには保存しません'); })()`));

  // ヘッダーは、ようこそ画面の間だけアプリ名・履歴・設定に絞る（2026-12-30）
  const headerButtons = `[...document.querySelectorAll('.app-header button')].filter((e) => e.getClientRects().length > 0).map((e) => e.id).join(',')`;
  check('ようこそ: ヘッダーのボタンは履歴と設定だけ', (await ev(headerButtons)) === 'btn-history,btn-settings', await ev(headerButtons));
  // サービスの入口（2026-12-30）: 一番上に会議版と店頭版。店頭版は同じタブで talk.vertalingo.com へ
  check('入口: 最初は「会議で使う」「お店で使う」だけで、会議版の説明は出さない', (await ev(visible('entry-meeting'))) && (await ev(visible('entry-shop'))) && !(await ev(visible('welcome-meeting'))));
  check('入口: お店のほうは talk.vertalingo.com（同じタブ）', await ev(`(() => { const a = document.getElementById('entry-shop'); return a.href === 'https://talk.vertalingo.com/' && a.target === '' && a.rel.includes('noreferrer'); })()`));
  await ev(`document.getElementById('entry-meeting').click(); true`);
  check('入口: 会議のほうはページを移らず、会議版の見出しへ', (await ev('document.activeElement.className')) === 'welcome-title' && (await ev('location.href')) === APP && (await ev(visible('welcome-set-key'))) && !(await ev(visible('welcome-top'))));
  await ev(`document.getElementById('entry-back').click(); true`);
  check('入口: 戻るボタンで最初の画面へ', (await ev(visible('welcome-top'))) && !(await ev(visible('welcome-meeting'))) && (await ev('document.activeElement.id')) === 'entry-meeting');

  // ---- 1b. 閲覧専用のタブ: ようこそ画面のボタンは押せず、理由を title に出す（N-4）
  // 決め打ちの sleep で待たない（再監査 W-a）。待つ条件を順に書く:
  // ① もう 1 つのタブが読み込まれ、主タブのロックを待つ列に並ぶ（このタブがロックを持っている間）
  // ② このタブを読み込み直すとロックが手放され、待っていたタブが主タブになる。読み込み直したこのタブは閲覧専用になり、
  //    claimPrimaryTab のあとの applyTabRole で理由の文（title）が入る
  const LOCK = 'meeting-translator.primary-tab';
  const targetId = (await cdp('Target.createTarget', { url: APP })).result.targetId;
  await waitFor(`navigator.locks.query().then((q) => q.held.some((l) => l.name === '${LOCK}') && q.pending.some((l) => l.name === '${LOCK}'))`, 15_000, 'もう 1 つのタブがロックを待つ');
  await navigate();
  await waitFor(`document.getElementById('welcome-set-key').title.includes('閲覧専用')`, 15_000, '閲覧専用の理由の文');
  await ev(`document.getElementById('entry-meeting').click(); true`);
  check('入口: 閲覧専用のタブでも、会議版の見出しへ移る', (await ev('document.activeElement.className')) === 'welcome-title');
  const ro = await ev(`(() => { const k = document.getElementById('welcome-set-key'), d = document.getElementById('welcome-demo');
    return { key: k.disabled, keyTitle: k.title, demo: d.disabled }; })()`);
  check('閲覧専用: 「キーを設定する」は押せない・理由を title に出す', ro.key && ro.keyTitle.includes('閲覧専用') && ro.demo, JSON.stringify(ro));
  await cdp('Target.closeTarget', { targetId });
  await waitFor(`!document.getElementById('welcome-set-key').disabled && !document.getElementById('welcome-demo').disabled`, 15_000, '主タブへの切り替え');
  check('主タブになると「キーを設定する」を押せる', (await ev(`document.getElementById('welcome-set-key').title`)) === '');

  // ---- 2. デモ（キーも録音も使わない・保存しない）
  await ev(`document.getElementById('dummy-speed').value = '4'; document.getElementById('dummy-speed').dispatchEvent(new Event('change')); true`);
  const reqBefore = requests.length;
  await ev(`document.getElementById('welcome-demo').click(); true`);
  await waitFor(`!document.getElementById('demo-stop').hidden`, 15_000, 'デモの開始');
  check('デモ: ようこそ画面を閉じて記録の画面を出す', !(await ev(visible('welcome'))) && (await ev(visible('timeline'))));
  check('デモ: 隠していたヘッダーのボタンが戻る', await ev(`['btn-record', 'btn-translation', 'btn-follow', 'btn-view-menu'].every((id) => document.getElementById(id).getClientRects().length > 0)`));
  check('デモ: デモの帯が出る', await ev(visible('demo-bar')));
  check('デモ: 翻訳は ON（デモ）でボタンは押せない', await ev(`document.getElementById('btn-translation').textContent === '翻訳: ON（デモ）' && document.getElementById('btn-translation').disabled`));
  check('デモ: 「原文+翻訳」で始まる', await ev(`document.querySelector('[data-display=dual]').classList.contains('active')`));
  await waitFor(`document.getElementById('demo-stop').hidden`, 180_000, 'デモの終了');
  await sleep(4000); // 停止後の精製の完了を待つ

  const statuses = await ev(`[...document.querySelectorAll('#timeline-list .seg.tr')].map((s) => [...s.classList].find((c) => c.startsWith('st-')))`);
  const count = {};
  for (const s of statuses) count[s] = (count[s] ?? 0) + 1;
  console.log('状態の内訳', JSON.stringify(count));
  check('デモ: 翻訳中のまま残った発言がない', !count['st-draft_pending'] && !count['st-refining']);
  check('デモ: 精製された訳・短文の仮訳・同一言語のスキップが出る', (count['st-refined'] ?? 0) > 0 && (count['st-draft_ready'] ?? 0) > 0 && (count['st-skipped'] ?? 0) > 0);
  check('デモ: 翻訳の失敗を出さない', !count['st-error']);
  const trTexts = await ev(`[...document.querySelectorAll('#timeline-list .cell-trans .turn-text')].map((x) => x.textContent).join(' ')`);
  check('デモ: 翻訳先がドイツ語でも、用意した訳文を出す（N-2）', trTexts.length > 0 && !trTexts.includes('[ダミー訳'), trTexts.slice(0, 80));
  check('デモ: 保存済みの翻訳先は変えない', JSON.parse(await ev(`localStorage.getItem('${SETTINGS_KEY}')`)).targetLanguage === 'de');
  check('デモ: 警告の帯を出さない', (await ev(`document.querySelectorAll('#banners .banner').length`)) === 0, await ev(`document.getElementById('banners').textContent`));
  check('デモ: 終わったことと保存しないことを帯で示す', (await ev(text('#demo-text'))).includes('保存していません'));
  check('デモ: 費用の表示を出さない', !(await ev(text('#session-stats'))).includes('推定費用'));
  check('デモ: 書き出しは押せない', await ev(`['btn-export-menu', 'btn-export-json', 'btn-export-md', 'btn-copy-md'].every((id) => document.getElementById(id).disabled)`));
  const sessions = await ev(READ_SESSIONS);
  check('デモ: IndexedDB に保存しない', sessions.length === 0, String(sessions.length));
  const demoReqs = requests.slice(reqBefore).filter((u) => !u.startsWith(APP) && !u.startsWith('data:'));
  check('デモ: 外部へ通信しない', demoReqs.length === 0, demoReqs.join(' '));
  check('デモ: 自分の API（トークン発行）も呼ばない', !requests.slice(reqBefore).some((u) => u.includes('/api/')));

  // 2 カラム表示: 原文と訳文が同じ行・同じ高さで左右に並ぶ（CLAUDE.md §4-A-2）
  const layout = await ev(`(() => {
    const turns = [...document.querySelectorAll('#timeline-list article.turn')];
    const rows = turns.map((t) => { const o = t.querySelector('.cell-orig'), r = t.querySelector('.cell-trans'); if (!o || !r) return null;
      const a = o.getBoundingClientRect(), c = r.getBoundingClientRect(); return { sameRow: Math.abs(a.top - c.top) < 2 && Math.abs(a.height - c.height) < 2, rightOf: c.left >= a.right - 1, trLen: r.querySelector('.turn-text').textContent.trim().length }; }).filter(Boolean);
    return { n: rows.length, allRow: rows.every((x) => x.sameRow && x.rightOf), withTr: rows.filter((x) => x.trLen > 0).length };
  })()`);
  check('2 カラム: 原文と訳文が同じ行・同じ高さで左右に並ぶ', layout.n > 0 && layout.allRow, JSON.stringify(layout));
  check('2 カラム: 右カラムに訳文が描画されている', layout.withTr > 0);
  await ev(`document.querySelector('[data-display=translation_only]').click(); true`);
  await sleep(300);
  check('デモ: 翻訳のみ表示に切り替えられる', await ev(`document.querySelector('[data-display=translation_only]').classList.contains('active')`));
  check('デモ: 表示の切り替えは保存済みの設定を変えない', !(await ev(`localStorage.getItem('${SETTINGS_KEY}') ?? ''`)).includes('translation_only'));

  await ev(`document.getElementById('btn-close-view').click(); true`);
  await sleep(200);
  check('デモを閉じると、ようこそ画面に戻る', (await ev(visible('welcome'))) && !(await ev(visible('demo-bar'))));

  // ---- 3. キーの設定パネル
  await ev(`document.getElementById('welcome-set-key').click(); true`);
  check('キーの設定パネルが開く（ページを移動しない）', await ev(`document.getElementById('key-dialog').open`));
  const panel = await ev(text('#key-dialog'));
  check('パネル: 権限を「スピーチtoテキスト」だけにする案内', panel.includes('スピーチtoテキスト'));
  check('パネル: クレジットカード不要・約 2.5 時間・非商用・時点', ['クレジットカード', '約 2.5 時間', '非商用', '2026 年 12 月時点'].every((s) => panel.includes(s)));
  check('パネル: 帰属表示がある', panel.includes('ElevenLabs and the ElevenLabs logo are registered trademarks'));
  check('パネル: API キーのページは紹介でないことを書く', (await ev(`!!document.querySelector('#key-dialog a[href="https://elevenlabs.io/app/developers/api-keys"]')`)) && panel.includes('こちらは紹介リンクではありません'));
  // 紹介リンクは押さない（クリック数に入るため）。位置と表記だけを確かめる
  const pr = await ev(`(() => { const r = document.querySelectorAll('#key-dialog a[href^="https://try.elevenlabs.io/"]'); if (r.length !== 1) return 'links=' + r.length;
    const n = document.querySelector('#key-dialog .pr-note'); if (!n) return 'pr-missing';
    if (!(n.compareDocumentPosition(r[0]) & Node.DOCUMENT_POSITION_FOLLOWING)) return 'pr-after-link';
    const gap = r[0].getBoundingClientRect().top - n.getBoundingClientRect().bottom;
    return gap >= 0 && gap < 40 && r[0].target === '_blank' && n.textContent.startsWith('PR') && n.textContent.includes('紹介リンクです') ? 'ok' : 'gap=' + gap; })()`);
  check('パネル: 紹介リンクは 1 か所・PR 表記がすぐ上（日本語）・新しいタブ', pr === 'ok', pr);
  check('紹介リンクはパネルの外に出さない', (await ev(`document.querySelectorAll('a[href^="https://try.elevenlabs.io/"]').length`)) === 1);
  check('紹介リンクは自動で開かない（パネルを開いても通信しない）', !requests.some((u) => u.includes('try.elevenlabs.io')));

  await ev(setInput('key-el', 'abcd1234keyid'));
  check('sk_ で始まらない値には案内を出す', (await ev(text('#key-status'))).includes('「sk_」で始まります'));
  await ev(setInput('key-el', 'sk_invalid_for_e2e'));
  check('sk_ で始まる値では案内を消す', (await ev(text('#key-status'))) === '');
  await ev(`document.getElementById('key-check').click(); true`);
  await waitFor(`!${text('#key-status')}.includes('確かめています')`, 20_000, 'キーの確認');
  const checked = await ev(text('#key-status'));
  check('無効なキーは「始められませんでした」と示す', checked.includes('始められませんでした'), checked);
  // キーの一覧に出る ID（64 文字の 16 進数・sk_ で始まらない）を貼った場合（N-4）。ElevenLabs が拒否するだけで費用なし
  const KEY_ID = 'b'.repeat(64);
  const idRes = await fetch(new URL('/api/elevenlabs/token', APP), { method: 'POST', headers: { 'X-ElevenLabs-Api-Key': KEY_ID } });
  const idBody = await idRes.text();
  // Phase 2 / Step 6: Worker は文を作らず種類（detail）だけを返す。文は画面の側が辞書から選ぶ
  check('Worker: キーの ID を送ると、キーの ID だと分かるエラー（本物の ElevenLabs の応答で）', idRes.status === 401 && idBody.includes('"detail":"KEY_ID_USED_AS_KEY"') && !idBody.includes(KEY_ID), `${idRes.status} ${idBody}`);
  check('キーの確認は自分の Worker 経由（ElevenLabs に直接送らない）', requests.some((u) => u.endsWith('/api/elevenlabs/token')) && !requests.some((u) => u.startsWith('https://api.elevenlabs.io')));

  await ev(`document.getElementById('key-save').click(); true`);
  await sleep(200);
  check('保存するとパネルを閉じる', !(await ev(`document.getElementById('key-dialog').open`)));
  check('閉じたら入力欄にキーを残さない', (await ev(`document.getElementById('key-el').value`)) === '');
  check('キーを保存したら、いつもの画面（記録の前の画面）になる', !(await ev(visible('welcome'))) && (await ev(visible('ready'))));
  check('キーは localStorage に保存', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).apiKeys.elevenLabsApiKey`)) === 'sk_invalid_for_e2e');

  // ---- 4. いつもの人（キー設定済み）: 開いてすぐいつもの画面
  await navigate();
  await waitFor(`!document.getElementById('btn-record').disabled`, 15_000, '主タブ');
  check('キー設定済みなら、ようこそ画面を出さず、すぐ記録できる画面', !(await ev(visible('welcome'))) && (await ev(visible('ready'))) && (await ev(visible('btn-record'))));
  check('ページの例外なし', exceptions.length === 0, exceptions.join(' | '));

  // ---- 5. CSP・Permissions-Policy（Phase 1 / Step 4）
  check('CSP: ここまでの違反なし', (await ev('JSON.stringify(window.__csp)')) === '[]', await ev('JSON.stringify(window.__csp)'));
  const addMod = await ev(`(async () => { try { const c = new AudioContext(); await c.audioWorklet.addModule('${WORKLET}'); await c.close(); return 'ok'; } catch (e) { return String(e); } })()`);
  check('CSP: AudioWorklet を読み込める', addMod === 'ok', addMod);
  const anth = await ev(`fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'x-api-key': 'sk-invalid', 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' }, body: '{}' }).then((r) => String(r.status)).catch((e) => 'ERR ' + e)`);
  check('CSP: Anthropic へ送れる（無効なキーで 401）', anth === '401', anth);
  const wsr = await ev(`new Promise((res) => { const w = new WebSocket('wss://api.elevenlabs.io/v1/speech-to-text/realtime?token=invalid'); w.onclose = (e) => res('closed ' + e.code); setTimeout(() => res('timeout'), 8000); })`);
  check('CSP: ElevenLabs の WebSocket が止められない', (await ev('JSON.stringify(window.__csp)')) === '[]', `${wsr} ${await ev('JSON.stringify(window.__csp)')}`);
  const bad = await ev(`fetch('https://example.com/').then(() => 'sent').catch(() => 'blocked')`);
  await sleep(300);
  const v = await ev('JSON.stringify(window.__csp)');
  check('CSP: 許可していない送信先は止まる（効いていることの確認）', bad === 'blocked' && v.includes('connect-src') && v.includes('example.com'), `${bad} ${v}`);
  const pp = await ev(`['microphone', 'display-capture', 'camera'].map((f) => f + '=' + document.featurePolicy.allowsFeature(f)).join(' ')`);
  check('Permissions-Policy: マイク・画面共有は許可、カメラは不許可', pp === 'microphone=true display-capture=true camera=false', pp);
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
