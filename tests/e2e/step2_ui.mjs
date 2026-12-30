// Phase 2 / Step 2: いつもの画面の作り直しを確かめる（UX 案の画面 3〜8・11）。費用なし（外部の API を呼ばない）。
// - IndexedDB の版 1 → 2 の更新（履歴の一覧の項目を作り直す）
// - ヘッダー（無音カットの操作は設定へ移した・書き出し ▾・表示の調整 ▾）
// - 履歴パネル（件数・日付のまとまり・時間・話者数・言語・翻訳の有無・言葉で探す・開く）
// - タイトルの変更（履歴から開いた会議）
// - 設定（項目・帰属表示・紹介リンクを置かない・翻訳の質・すべて書き出す・キーと記録をすべて消す）
// - 会議の音声の選び方（2 つの方法・マイク・音声が届かなかったときの選び直し）
// - 困ったときの帯（1 段だけ見せ、ほかは「ほか N 件」）
// - 記録できない端末（スマートフォンの幅・getDisplayMedia なし）: 閲覧と書き出しだけ
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/e2e/step2_ui.mjs
import { APP, READ_SESSIONS, SETTINGS_KEY, baseSettings, createChecker, openBrowser, sleep } from './browser.mjs';

const { check, fail, finish } = createChecker();
const b = await openBrowser();
const { cdp, ev, waitFor, navigate, requests, exceptions } = b;
const visible = (id) => `(() => { const e = document.getElementById('${id}'); return !!e && !e.closest('[hidden]') && e.getClientRects().length > 0; })()`;
const text = (sel) => `(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '')`;
const click = (id) => ev(`document.getElementById('${id}').click(); true`);
const setInput = (id, value, event = 'input') =>
  `(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('${event}')); return true; })()`;
const EL_KEY = 'sk_e2e_step2_key';

// 書き出し（ダウンロード）を横取りして、ファイル名と中身を確かめる
const DOWNLOAD_HOOK = `window.__downloads = [];
const __blobs = new Map();
const __create = URL.createObjectURL;
URL.createObjectURL = (blob) => { const u = __create.call(URL, blob); __blobs.set(u, blob); return u; };
const __click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = function () {
  // CSP（connect-src）で blob: を fetch できないため、作った Blob から直接読む
  const blob = __blobs.get(this.href);
  if (this.download && blob) { const d = { name: this.download, text: null }; window.__downloads.push(d); blob.text().then((t) => (d.text = t)); return; }
  return __click.call(this);
};`;

// ---------------------------------------------------------------- 版 1 の IndexedDB に入れておく会議
const now = Date.now();
const DAY = 86_400_000;
const seg = (id, speakerId, lang, textValue, at, extra = {}) => ({ segmentId: id, timestampMs: at, speakerId, detectedLanguage: lang, originalText: textValue, translationStatus: 'off', ...extra });
const usage = { sttAudioSeconds: 60, haikuInputTokens: 0, haikuOutputTokens: 0, opusInputTokens: 0, opusCacheReadTokens: 0, opusOutputTokens: 0, estimatedCostUsd: 0.02 };
function meeting(id, title, createdAtMs, segments) {
  const blocks = [];
  for (const s of segments) {
    const last = blocks.at(-1);
    if (last && last.speakerId === s.speakerId) last.segments.push(s);
    else blocks.push({ blockId: `blk_${s.segmentId}`, sessionId: id, speakerId: s.speakerId, startedAtMs: s.timestampMs, updatedAtMs: s.timestampMs, segments: [s] });
  }
  return { sessionId: id, title, createdAtMs, updatedAtMs: createdAtMs + 60_000, targetLanguage: 'ja', blocks, usage };
}
// 今日の会議は、日付が変わる直前に実行しても「今日」になるよう、今の 2 分前に始めた会議にする
const todayStart = now - 2 * 60_000;
const SEEDED = [
  meeting('ses_today', 'リリース計画の定例', todayStart, [
    seg('t1', 'speaker_0', 'en', 'Let us review the launch timeline.', todayStart + 10_000, { draftTranslation: 'リリースの日程を見直しましょう。', translationStatus: 'draft_ready' }),
    seg('t2', 'speaker_1', 'ja', '決済の件は審査待ちです。', todayStart + 60_000),
    seg('t3', 'speaker_0', 'en', 'Okay, then we wait.', todayStart + 90_000),
  ]),
  meeting('ses_week', 'Weekly sync', now - 3 * DAY, [
    seg('w1', 'speaker_0', 'en', 'We need to check the vendor contracts.', now - 3 * DAY + 5_000),
    seg('w2', 'speaker_1', 'de', 'Ja, das machen wir.', now - 3 * DAY + 31 * 60_000),
  ]),
  meeting('ses_old', '採用面談', now - 40 * DAY, [seg('o1', 'speaker_0', 'ja', 'よろしくお願いします。', now - 40 * DAY + 3_000)]),
];
const SEED_V1 = `new Promise((res, rej) => {
  const r = indexedDB.open('meeting-translator', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('sessions', { keyPath: 'sessionId' }); r.result.createObjectStore('summaries', { keyPath: 'sessionId' }); };
  r.onerror = () => rej(r.error);
  r.onsuccess = () => {
    const db = r.result;
    const tx = db.transaction(['sessions', 'summaries'], 'readwrite');
    for (const s of ${JSON.stringify(SEEDED)}) {
      tx.objectStore('sessions').put(s);
      // 版 1 の一覧の項目（時間・話者数・言語・翻訳の有無がない）
      tx.objectStore('summaries').put({ sessionId: s.sessionId, title: s.title, createdAtMs: s.createdAtMs, updatedAtMs: s.updatedAtMs, segmentCount: s.blocks.reduce((n, x) => n + x.segments.length, 0), estimatedCostUsd: s.usage.estimatedCostUsd });
    }
    tx.oncomplete = () => { db.close(); res(db.version); };
    tx.onerror = () => rej(tx.error);
  };
})`;
const READ_SUMMARIES = `new Promise((res) => {
  const r = indexedDB.open('meeting-translator');
  r.onsuccess = () => { const db = r.result; const q = db.transaction('summaries').objectStore('summaries').getAll(); q.onsuccess = () => { res({ version: db.version, list: q.result }); db.close(); }; };
  r.onerror = () => res(null);
})`;

try {
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: DOWNLOAD_HOOK });

  // アプリを読み込まない同じオリジンのページ（/api/health）で、版 1 の IndexedDB を作っておく
  await navigate(new URL('/api/health', APP).toString());
  check('準備: 版 1 の IndexedDB に会議を 3 件入れる', (await ev(SEED_V1)) === 1);
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '' } })))}); true`);
  // Phase 1 の「次回から表示しない」の印（v1）。Phase 2 では読まない（Step 2 監査 N-7）
  await ev(`localStorage.setItem('meeting-translator.skipCaptureGuide.v1', '1'); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ');
  check('N-7: Phase 1 の案内を省く印（v1）は消す', (await ev(`localStorage.getItem('meeting-translator.skipCaptureGuide.v1')`)) === null);
  check('W-4: 音量のまとまりの名前とマイクのボタンの文言は strings.ts から入れる', (await ev(`document.getElementById('audio-group').getAttribute('aria-label')`)) === '音量' && (await ev(`document.getElementById('btn-mic').title`)) === '自分のマイク音声を記録に含める' && (await ev(`document.getElementById('btn-mic').textContent`)) === 'マイク: OFF');

  // ---- 1. ヘッダー（UX 案の画面 3）
  // 店頭版への入口: 広い画面はヘッダーの空き、狭い画面は記録の前の画面の一番下。どちらか 1 つだけ
  check('店頭版への入口: 広い画面はヘッダーの空き（表示の切り替えの右）だけ', (await ev(visible('hdr-shop'))) && (await ev(`document.getElementById('hdr-shop').textContent`)) === 'お店で通訳' && !(await ev(visible('ready-shop'))) && (await ev(`document.getElementById('hdr-shop').href`)) === 'https://talk.vertalingo.com/' && (await ev(`document.getElementById('hdr-shop').getBoundingClientRect().left >= document.getElementById('display-group').getBoundingClientRect().right`)));
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  check('店頭版への入口: 狭い画面は画面の一番下だけ', !(await ev(visible('hdr-shop'))) && (await ev(visible('ready-shop'))) && (await ev(`document.getElementById('ready-shop').href`)) === 'https://talk.vertalingo.com/' && (await ev(`(() => { const a = document.getElementById('ready-shop'); return a === a.parentElement.lastElementChild; })()`)));
  await cdp('Emulation.clearDeviceMetricsOverride');
  check('記録の前の画面が出る（開いてすぐ記録を始められる）', (await ev(visible('ready'))) && (await ev(visible('ready-record'))) && (await ev(visible('btn-record'))));
  check('ヘッダー: 無音カットのボタンと感度は設定へ移した', (await ev(`!document.getElementById('btn-vad') && !document.getElementById('vad-sensitivity')`)));
  check('ヘッダー: デモのボタンはヘッダーに置かない', await ev(`!document.querySelector('.app-header #btn-dummy')`));
  check('ヘッダー: 記録の前は音量・経過時間・接続の状態を出さない', !(await ev(visible('audio-group'))) && !(await ev(visible('rec-elapsed'))) && !(await ev(visible('conn-status'))));
  check('ヘッダー: 会議を表示していないので書き出しは押せない', await ev(`document.getElementById('btn-export-menu').disabled`));
  check('翻訳のキーがないので「翻訳のキーを追加する」を出す', await ev(visible('ready-add-translation')));

  // 表示の調整 ▾（文字の大きさ）。項目を押しても閉じず、Esc で閉じる
  await click('btn-view-menu');
  check('表示の調整: メニューが開く', await ev(visible('view-menu')));
  await ev(`document.querySelector('[data-font=lg]').click(); true`);
  check('表示の調整: 文字を大にすると保存し、表示に反映する', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).ui.fontSize`)) === 'lg' && (await ev(`document.getElementById('timeline').classList.contains('fs-lg')`)));
  check('表示の調整: 文字の大きさを選んでもメニューは開いたまま', await ev(visible('view-menu')));
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`);
  check('表示の調整: Esc で閉じる', !(await ev(visible('view-menu'))));

  // ---- 2. IndexedDB の版 2 への更新と履歴パネル（UX 案の画面 6）
  await click('btn-history');
  await waitFor(`${text('#history-count')} !== ''`, 10_000, '履歴の読み込み');
  check('履歴: 件数', (await ev(text('#history-count'))) === '3 件', await ev(text('#history-count')));
  const sums = await ev(READ_SUMMARIES);
  const today = sums.list.find((s) => s.sessionId === 'ses_today');
  check('IndexedDB を版 2 に更新し、一覧の項目を会議から作り直す', sums.version === 2 && sums.list.length === 3 && sums.list.every((s) => typeof s.durationMs === 'number' && Array.isArray(s.languages)), JSON.stringify(sums.list.map((s) => [s.sessionId, s.speakerCount, s.languages])));
  check('版 2: 今日の会議は話者 2 人・英語と日本語・翻訳あり', today.speakerCount === 2 && today.languages.join(',') === 'en,ja' && today.hasTranslation === true && today.durationMs === 90_000);
  const groups = await ev(`[...document.querySelectorAll('#history-list .history-group')].map((g) => g.textContent)`);
  const oldMonth = new Date(now - 40 * DAY);
  check('履歴: 日付のまとまり（今日・この 7 日・年月）', JSON.stringify(groups) === JSON.stringify(['今日', 'この 7 日', `${oldMonth.getFullYear()} 年 ${oldMonth.getMonth() + 1} 月`]), JSON.stringify(groups));
  const firstMeta = await ev(`document.querySelector('#history-list [data-session-id=ses_today] .history-meta').textContent`);
  check('履歴: 話者数・言語・翻訳の有無', firstMeta === '話者 2 人 · English / 日本語 · 翻訳あり', firstMeta);
  const weekWhen = await ev(`document.querySelector('#history-list [data-session-id=ses_week] .history-when').textContent`);
  check('履歴: 開始の月日と時間（31 分）', /^\d{1,2}\/\d{2} \d{2}:\d{2} · 31 分$/.test(weekWhen), weekWhen);
  check('履歴: 開く・Markdown・JSON・消す', (await ev(`[...document.querySelectorAll('[data-session-id=ses_week] .history-actions button')].map((x) => x.textContent).join(',')`)) === '開く,Markdown,JSON,消す');

  // 言葉で探す: タイトルにない発言の言葉でも見つかる
  await ev(setInput('history-search', 'VENDOR'));
  await waitFor(`document.querySelectorAll('#history-list .history-item').length === 1`, 5_000, '発言で探す');
  check('履歴: 発言の言葉で探せる（大文字・小文字を区別しない）', (await ev(`document.querySelector('#history-list .history-item').dataset.sessionId`)) === 'ses_week');
  await ev(setInput('history-search', '定例'));
  await waitFor(`document.querySelectorAll('#history-list .history-item').length === 1 && document.querySelector('#history-list .history-item').dataset.sessionId === 'ses_today'`, 5_000, 'タイトルで探す');
  check('履歴: タイトルで探せる', true);
  await ev(setInput('history-search', 'みつからない言葉'));
  await waitFor(`${text('#history-list')}.includes('該当する記録はありません')`, 5_000, '見つからない');
  check('履歴: 見つからなければそう示す', true);

  // 履歴の Markdown（書き出し）
  await ev(setInput('history-search', ''));
  await waitFor(`document.querySelectorAll('#history-list .history-item').length === 3`, 5_000, '探す言葉を消す');
  await ev(`document.querySelector('[data-session-id=ses_week] .history-actions button:nth-child(2)').click(); true`);
  await waitFor(`window.__downloads.length === 1 && window.__downloads[0].text !== null`, 5_000, 'Markdown の書き出し');
  const md = await ev(`window.__downloads[0]`);
  check('履歴: Markdown を書き出せる', md.name.endsWith('.md') && md.text.includes('# Weekly sync') && md.text.includes('vendor contracts'), md.name);

  // 開く → 会議の情報の行
  await ev(`document.querySelector('[data-session-id=ses_today] .history-actions button').click(); true`);
  await waitFor(`!document.getElementById('history-dialog').open`, 5_000, '履歴から開く');
  check('開く: 記録の表示に切り替わる', (await ev(visible('timeline'))) && !(await ev(visible('ready'))));
  check('開く: 会議の情報の行に印・タイトル・発言数・推定費用', (await ev(text('#session-badge'))) === '閲覧中' && (await ev(text('#session-title'))) === 'リリース計画の定例' && (await ev(text('#session-stats'))).includes('発言 3 件') && (await ev(text('#session-stats'))).includes('推定費用 $0.02'), await ev(text('#session-stats')));
  check('開く: 書き出しを押せる', !(await ev(`document.getElementById('btn-export-menu').disabled`)));

  // ---- 3. タイトルの変更（UX 案の画面 6 の注記。記録後・履歴から開いた会議）
  await click('session-title');
  check('タイトル: 押すと入力欄になる', (await ev(visible('session-title-input'))) && (await ev(`document.activeElement.id`)) === 'session-title-input');
  await ev(setInput('session-title-input', '  リリース計画（12 月）  '));
  await ev(`document.getElementById('session-title-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); true`);
  await waitFor(`${text('#session-title')} === 'リリース計画（12 月）'`, 5_000, 'タイトルの変更');
  const renamed = (await ev(READ_SESSIONS)).find((s) => s.sessionId === 'ses_today');
  check('タイトル: IndexedDB に保存する（発言と日時は変えない）', renamed.title === 'リリース計画（12 月）' && renamed.blocks.length === 3 && renamed.createdAtMs === todayStart);
  await click('session-title');
  await ev(setInput('session-title-input', '取り消す名前'));
  await ev(`document.getElementById('session-title-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true`);
  await sleep(200);
  check('タイトル: Esc で取り消す', (await ev(text('#session-title'))) === 'リリース計画（12 月）' && (await ev(READ_SESSIONS)).find((s) => s.sessionId === 'ses_today').title === 'リリース計画（12 月）');
  await click('btn-history');
  await waitFor(`!!document.querySelector('[data-session-id=ses_today] .history-title')`, 5_000, '履歴の読み込み');
  check('タイトル: 履歴にも出る（表示中の印つき）', (await ev(`document.querySelector('[data-session-id=ses_today] .history-title').textContent`)) === 'リリース計画（12 月）（表示中）');
  await click('history-close');

  // 書き出し ▾（Markdown をダウンロード）
  await click('btn-export-menu');
  check('書き出し: メニューに Markdown・コピー・JSON', (await ev(visible('export-menu'))) && (await ev(`[...document.querySelectorAll('#export-menu button')].map((x) => x.textContent).join(',')`)) === 'Markdown をダウンロード,Markdown をコピー,JSON をダウンロード');
  await click('btn-export-json');
  await waitFor(`window.__downloads.length === 2 && window.__downloads[1].text !== null`, 5_000, 'JSON の書き出し');
  const js = JSON.parse(await ev(`window.__downloads[1].text`));
  check('書き出し: 表示中の会議の JSON（変えたタイトル）', js.session.sessionId === 'ses_today' && js.session.title === 'リリース計画（12 月）');
  check('書き出し: 項目を選ぶとメニューを閉じる', !(await ev(visible('export-menu'))));
  await click('btn-close-view');
  check('閲覧を閉じると記録の前の画面に戻る', await ev(visible('ready')));

  // ---- 4. 会議の音声の選び方（UX 案の画面 7）
  await click('ready-capture-help');
  check('音声の選び方: パネルが開く', await ev(`document.getElementById('capture-dialog').open`));
  const cap = await ev(text('#capture-dialog'));
  check('音声の選び方: ブラウザで開いている / アプリで開いている、の 2 つ', cap.includes('ブラウザで開いている') && cap.includes('アプリで開いている') && cap.includes('タブの音声も共有する') && cap.includes('システムの音声も共有する'));
  check('音声の選び方: Mac では使えない方法の注意', cap.includes('Mac では、会議をブラウザで開いてください'));
  check('音声の選び方: 図にスイッチの印', await ev(`!!document.querySelector('#capture-dialog .cap-fig-toggle')`));
  check('音声の選び方: マイクの設定を映す（OFF）', !(await ev(`document.getElementById('capture-mic').checked`)));
  await ev(`document.getElementById('capture-mic').checked = true; true`);
  await click('capture-cancel');
  await sleep(200);
  check('音声の選び方: キャンセルしたらマイクの設定は変えない', (await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}')).audio.micEnabled`)) === false);
  check('音声の選び方: キャンセルしたら記録を始めない', (await ev(visible('ready'))) && (await ev(READ_SESSIONS)).length === 3);
  // 音声のない共有（映像だけ）を返す: 選び直しの案内が出る
  await ev(`navigator.mediaDevices.getDisplayMedia = async () => { const c = document.createElement('canvas'); c.width = 16; c.height = 16; c.getContext('2d').fillRect(0, 0, 1, 1); return c.captureStream(1); }; true`);
  await click('ready-record');
  await waitFor(`document.getElementById('capture-dialog').open`, 5_000, '案内');
  check('N-7: Phase 1 の印があっても、一度も音声を取れていなければ案内を出す', true);
  await click('capture-proceed');
  await waitFor(`document.getElementById('capture-dialog').open && !document.getElementById('capture-error').hidden`, 10_000, '選び直しの案内');
  check('音声が届かない: 選び直しの案内（見出しと理由）', (await ev(text('#capture-error'))).includes('音声が届いていません') && (await ev(text('#capture-error'))).includes('タブの音声も共有する'));
  check('N-5: Chrome / Edge 以外では会議の音声を取れないことがある、と書く', (await ev(text('#capture-error'))).includes('Chrome / Edge 以外のブラウザでは、会議の音声を取れないことがあります'));
  check('音声が届かない: ボタンは「もう一度選ぶ」', (await ev(text('#capture-proceed'))) === 'もう一度選ぶ');
  await click('capture-cancel');
  await waitFor(`!document.getElementById('btn-record').disabled`, 5_000, '記録のボタンが戻る');
  check('音声が届かない: キャンセルすると記録の前の画面のまま（会議を作らない）', (await ev(visible('ready'))) && (await ev(READ_SESSIONS)).length === 3);

  // ---- 5. 設定（UX 案の画面 5）
  await click('btn-settings');
  check('設定: パネルが開く（ページを移動しない）', await ev(`document.getElementById('settings-dialog').open`));
  const setText = await ev(text('#settings-dialog'));
  check('設定: API キー・翻訳・用語集と会議の説明・音声・データ', (await ev(`['set-sec-keys', 'set-sec-translation', 'set-sec-terms', 'set-sec-audio', 'set-sec-data'].every((id) => !!document.getElementById(id))`)));
  check('設定: 商標の帰属表示がある（Step 1 監査 W-4）', setText.includes('ElevenLabs and the ElevenLabs logo are registered trademarks'));
  check('設定: API キーのページは紹介リンクでないことを書く', (await ev(`!!document.querySelector('#settings-dialog a[href="https://elevenlabs.io/app/developers/api-keys"]')`)) && setText.includes('紹介リンクではありません'));
  check('設定: 店頭版へのリンクがあり、紹介リンクでないことを書く', await ev(`(() => { const p = document.getElementById('set-shop-app'); return p.querySelector('a').href === 'https://talk.vertalingo.com/' && p.textContent.includes('紹介リンクではありません'); })()`));
  check('設定: 紹介リンクは置かない', (await ev(`document.querySelectorAll('#settings-dialog a[href^="https://try.elevenlabs.io/"]').length`)) === 0);
  check('設定: 無音カットと感度は「音声」の中', (await ev(`!!document.querySelector('#set-sec-audio #set-vad') && !!document.querySelector('#set-sec-audio #set-threshold')`)));
  check('設定: 「公式」「提携」「認定」を使わない', !/公式|提携|認定/.test(setText));
  await waitFor(`${text('#set-data-lead')}.includes('会議 3 件')`, 5_000, 'データの件数');
  check('設定: データの件数', true);
  check('設定: キーは伏せて表示', (await ev(`document.getElementById('set-el-key').classList.contains('masked')`)) && (await ev(`document.getElementById('set-el-key').value`)) === EL_KEY);
  await ev(setInput('set-el-key', 'abcd1234'));
  check('設定: sk_ で始まらない値には案内', (await ev(text('#set-el-hint'))).includes('「sk_」で始まります'));
  await ev(setInput('set-el-key', EL_KEY));
  check('設定: sk_ で始まる値では案内を消す', (await ev(text('#set-el-hint'))) === '');
  // 翻訳 OFF のまま「翻訳の質」を変える → OFF は保ち、次に ON にしたときの方式を変える
  await ev(setInput('set-quality', 'haiku_only', 'change'));
  await ev(setInput('set-target', 'en', 'change'));
  // 設定の保存は 1 回だけ（Step 2 監査 N-6）
  await ev(`window.__settingsWrites = 0; window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === '${SETTINGS_KEY}') window.__settingsWrites++; return window.__setItem.call(this, k, v); }; true`);
  await click('settings-save');
  await sleep(200);
  check('N-6: 設定の保存で localStorage に書くのは 1 回', (await ev(`window.__settingsWrites`)) === 1, String(await ev(`window.__settingsWrites`)));
  await ev(`Storage.prototype.setItem = window.__setItem; true`);
  const saved = await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}'))`);
  // キーを消すのは close イベントの中（閉じたあと、少し遅れて届く）
  await waitFor(`document.getElementById('set-el-key').value === ''`, 5_000, 'キーの消去');
  check('設定: 保存すると閉じる・入力欄にキーを残さない', !(await ev(`document.getElementById('settings-dialog').open`)) && (await ev(`document.getElementById('set-el-key').value`)) === '', JSON.stringify(await ev(`({ open: document.getElementById('settings-dialog').open, keyLeft: document.getElementById('set-el-key').value !== '', hidden: document.hidden })`)));
  check('設定: 翻訳 OFF のまま・翻訳先を保存', saved.translationMode === 'off' && saved.targetLanguage === 'en', JSON.stringify([saved.translationMode, saved.targetLanguage]));
  check('設定: 翻訳の質は次に ON にしたときの方式として残す', (await ev(`localStorage.getItem('meeting-translator.lastTranslationOnMode.v1')`)) === 'haiku_only');
  // 翻訳のキーを新しく入れたら ON にする
  await click('btn-settings');
  await ev(setInput('set-an-key', 'sk-ant-e2e-step2'));
  await click('settings-save');
  await sleep(200);
  const saved2 = await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}'))`);
  check('設定: 翻訳のキーを新しく入れたら翻訳 ON（翻訳の質の方式）', saved2.translationMode === 'haiku_only' && saved2.apiKeys.anthropicApiKey === 'sk-ant-e2e-step2');
  check('翻訳のキーがあれば「翻訳のキーを追加する」を出さない', !(await ev(visible('ready-add-translation'))));

  // すべて書き出す（JSON）
  await click('btn-settings');
  await click('set-export-all');
  await waitFor(`window.__downloads.length === 3 && window.__downloads[2].text !== null`, 10_000, 'すべて書き出す');
  const allExport = await ev(`window.__downloads[2]`);
  const allJson = JSON.parse(allExport.text);
  check('すべて書き出す: 全会議を 1 つの JSON に（新しい順）', /^vertalingo_all_\d{8}-\d{4}\.json$/.test(allExport.name) && allJson.schemaVersion === '1.0' && allJson.sessions.map((s) => s.sessionId).join(',') === 'ses_today,ses_week,ses_old', allExport.name);

  // ---- 6. 困ったときの帯（UX 案の画面 8）: 1 段だけ見せ、ほかは「ほか N 件」
  await click('settings-cancel');
  await ev(`Promise.reject(new Error('模擬の取りこぼし')); true`);
  await sleep(200);
  check('帯: 赤い帯に見出しと内容', (await ev(text('#banners .banner-error .banner-title'))) === '予期しないエラー' && (await ev(text('#banners .banner-error .banner-text'))).includes('模擬の取りこぼし'));

  // ---- 7. キーと記録をすべて消す（確認のあと）
  await click('btn-settings');
  await ev(`window.confirm = (m) => { window.__confirmMessage = m; return false; }; true`);
  await click('set-delete-all');
  check('N-3: 確認の文に、用語集・会議の説明は残ることを書く', (await ev(`window.__confirmMessage ?? ''`)).includes('用語集・会議の説明・翻訳や表示の設定は消さずに残します'));
  await sleep(300);
  check('すべて消す: 確認で「いいえ」なら消さない', (await ev(READ_SESSIONS)).length === 3 && (await ev(`document.getElementById('settings-dialog').open`)));
  await ev(`window.confirm = () => true; true`);
  await click('set-delete-all');
  await waitFor(`!document.getElementById('settings-dialog').open`, 10_000, 'すべて消す');
  check('すべて消す: 会議がなくなる', (await ev(READ_SESSIONS)).length === 0);
  const afterDelete = await ev(`JSON.parse(localStorage.getItem('${SETTINGS_KEY}'))`);
  check('すべて消す: キーがなくなる（ほかの設定は残す）', afterDelete.apiKeys.elevenLabsApiKey === '' && afterDelete.apiKeys.anthropicApiKey === '' && afterDelete.targetLanguage === 'en');
  check('すべて消す: ようこそ画面に戻る', (await ev(visible('welcome'))) && !(await ev(visible('ready'))));

  // ---- 全体
  check('外部へ通信しない（自分のオリジンだけ）', requests.filter((u) => !u.startsWith(APP) && !u.startsWith('data:') && !u.startsWith('blob:')).length === 0, requests.filter((u) => !u.startsWith(APP)).join(' '));
  // 帯の確認のためにわざと起こした取りこぼし（模擬の取りこぼし）は除く
  const unexpected = exceptions.filter((x) => !String(x).includes('模擬の取りこぼし'));
  check('ページの例外なし（わざと起こしたもの以外）', unexpected.length === 0, unexpected.join(' | '));

  // ---- 8. 記録できない端末（スマートフォンの幅・getDisplayMedia なし。UX 案の画面 11）
  // 同じページで続ける（別のタブを開くと主タブのロックを取り合うため）
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'delete MediaDevices.prototype.getDisplayMedia;' });
  await ev(`localStorage.setItem('${SETTINGS_KEY}', ${JSON.stringify(JSON.stringify(baseSettings({ apiKeys: { elevenLabsApiKey: EL_KEY, anthropicApiKey: '' } })))}); true`);
  await navigate();
  await waitFor(`!document.getElementById('btn-settings').disabled`, 15_000, '主タブ（狭い画面）');
  check('狭い画面: 記録のボタンを出さない', !(await ev(visible('btn-record'))) && !(await ev(visible('btn-mic'))));
  check('狭い画面: 記録できないことと、履歴への案内', (await ev(text('#ready'))).includes('スマートフォンでは記録できません') && (await ev(visible('ready-open-history'))) && !(await ev(visible('ready-record'))));
  check('狭い画面: 灰色の帯（お知らせ）で理由を示す', (await ev(text('#banners .banner-info .banner-title'))) === 'このブラウザでは記録できません');
  check('狭い画面: 横にはみ出さない', (await ev(`document.documentElement.scrollWidth`)) <= 390, String(await ev(`document.documentElement.scrollWidth`)));
  await ev(`Promise.reject(new Error('模擬の取りこぼし 2')); true`);
  await sleep(200);
  const stack = await ev(`[...document.querySelectorAll('#banners .banner')].map((x) => [x.className.includes('banner-collapsed') ? 'hidden' : 'shown', x.className.match(/banner-(error|warn|info)/)[1]].join(':'))`);
  check('帯: 重いもの（赤）を 1 段だけ見せ、ほかはたたむ', JSON.stringify(stack) === JSON.stringify(['shown:error', 'hidden:info']), JSON.stringify(stack));
  check('帯: 「ほか 1 件」を出す', (await ev(text('#banner-more'))) === 'ほか 1 件');
  await click('banner-more');
  check('帯: 押すと広げる', (await ev(`document.querySelectorAll('#banners .banner-collapsed').length`)) === 0 && (await ev(text('#banner-more'))) === 'たたむ');
  await ev(`document.querySelector('#banners .banner-error .banner-close').click(); true`);
  check('帯: 閉じると残りの 1 段だけになり、数の表示を消す', (await ev(`document.querySelectorAll('#banners .banner').length`)) === 1 && !(await ev(`!!document.getElementById('banner-more')`)));
  await click('ready-open-history');
  check('狭い画面: 履歴を開ける', await ev(`document.getElementById('history-dialog').open`));
} catch (e) {
  fail(e instanceof Error ? e.message : String(e));
} finally {
  await b.close();
  finish();
}
