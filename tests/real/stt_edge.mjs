// 本物の ElevenLabs Scribe で、文字起こしの境界の動き（停止・無音・再接続）を確かめる（Step 2 の実機テスト）。**課金あり（ElevenLabs のみ）**。
// 会議の音声だけを音声ファイル（tests/real/audio。テスト用に合成した日本語の文）の再生に差し替える。トークン発行・接続は本物。
// キー: tests/real/keys/el_key.txt。Git には入らない。
// 実行: npm run build → npx wrangler dev --port 8789 → node tests/real/stt_edge.mjs [シナリオ名…]（省略で idle 以外の全部。idle は約 40 秒かかるため名前を指定したときだけ）
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP as BASE, createChecker, openBrowser, sleep } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = new URL('?diag=1', BASE).href;
const KEY = readFileSync(join(HERE, 'keys', 'el_key.txt'), 'utf8').trim();
const only = process.argv.slice(2);
const log = (s) => console.log(s);
const checker = createChecker(log);
const check = checker.check;
const b = await openBrowser({ extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
const { cdp, ev, waitFor } = b;
await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(join(HERE, 'inject.js'), 'utf8') });

const SETTINGS = {
  apiKeys: { elevenLabsApiKey: KEY, anthropicApiKey: '' },
  translationMode: 'off',
  targetLanguage: 'en',
  skipSameLanguage: true,
  keyterms: [],
  meetingContext: '',
  audio: { micEnabled: false, echoCancellation: true, vadEnabled: true, thresholdDb: -45, preRollMs: 400, hangoverMs: 800 },
  opusRefinement: { minCharsNonSpaced: 15, minWordsSpaced: 5, maxSentencesPerBatch: 3, contextWindowBlocks: 6, enablePromptCaching: true },
  ui: { displayMode: 'dual', fontSize: 'md' },
};

const allConsole = [];
async function collectConsole() {
  try {
    const c = await ev('window.__rt ? window.__rt.console.splice(0) : []');
    if (c) allConsole.push(...c);
    return c ?? [];
  } catch {
    return [];
  }
}

const CLIPS = Array.from({ length: 10 }, (_, i) => `s${String(i).padStart(2, '0')}`);
const durations = {};
async function load() {
  await collectConsole();
  await cdp('Page.navigate', { url: APP });
  await sleep(300);
  await waitFor(`document.readyState === 'complete' && !!document.getElementById('btn-record')`, 15000, 'page');
  await waitFor(`!document.getElementById('btn-settings').disabled`, 10000, 'primary tab');
  for (const c of CLIPS) {
    const b64 = readFileSync(join(HERE, 'audio', `${c}.wav`)).toString('base64');
    durations[c] = await ev(`__rt.load(${JSON.stringify(c)}, ${JSON.stringify(b64)})`);
  }
}
const IDB = `new Promise((res) => {
  const r = indexedDB.open('meeting-translator');
  r.onupgradeneeded = () => r.transaction.abort();
  r.onerror = () => res([]);
  r.onsuccess = () => {
    const q = r.result.transaction('sessions').objectStore('sessions').getAll();
    q.onsuccess = () => { res(q.result); r.result.close(); };
  };
})`;
async function latestSegments() {
  await sleep(1500); // IndexedDB への保存を待つ
  const all = await ev(IDB);
  const s = all.sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
  return s ? s.blocks.flatMap((b) => b.segments ?? []) : [];
}
const click = (id) => ev(`document.getElementById('${id}').click()`);
const idleState = `document.getElementById('btn-record').textContent === '● 記録開始' && !document.getElementById('btn-record').disabled`;
async function startRec() {
  await click('btn-record');
  await waitFor(`document.getElementById('conn-status').textContent === '● 文字起こし中'`, 15000, 'live');
}
async function stopRec() {
  const t0 = Date.now();
  await click('btn-record');
  await waitFor(idleState, 30000, 'stopped');
  return Date.now() - t0;
}
const banners = () => ev(`[...document.querySelectorAll('#banners .banner-text')].map((b) => b.textContent)`);
const wsRecs = () => ev('__rt.ws');

/** 文ごとの目印（表記ゆれを許す） */
const MARK = [/企画/, /りんご|リンゴ|林檎/, /東京タワー/, /月曜/, /富士山/, /新幹線/, /図書館/, /夏休み/, /自転車|駐輪/, /誕生日/];
const has = (text, i) => MARK[i].test(text);

async function diagLines(filter) {
  const c = await collectConsole();
  return c.filter((l) => l.includes('[diag]') && filter.some((f) => l.includes(f)));
}

const scenarios = {
  /** 話している途中で停止: 停止の直前に言い終えた文まで保存されるか（W-new-1） */
  async stopMid(label, sentences, gapMs, stopAfterIdx, intoNextMs) {
    await load();
    await startRec();
    await sleep(500);
    const t0 = Date.now();
    void ev(`__rt.play(${JSON.stringify(sentences)}, ${gapMs})`);
    // stopAfterIdx 番目（sentences 内の位置）を言い終え、次の文に intoNextMs 入った時点で停止
    let t = 50;
    for (let i = 0; i <= stopAfterIdx; i++) t += durations[sentences[i]] * 1000 + gapMs;
    t += intoNextMs;
    await sleep(Math.max(0, t - (Date.now() - t0)));
    const stopMs = await stopRec();
    const segs = await latestSegments();
    const text = segs.map((s) => s.originalText).join(' / ');
    const lastIdx = Number(sentences[stopAfterIdx].slice(1));
    const firstIdx = Number(sentences[0].slice(1));
    const missing = [];
    for (let i = firstIdx; i <= lastIdx; i++) if (!has(text, i)) missing.push(i);
    log(`--- ${label}: 停止までの所要 ${stopMs}ms / 発言 ${segs.length} 件`);
    for (const s of segs) log(`    [${s.speakerId} ${s.detectedLanguage}] ${s.originalText}`);
    const dl = await diagLines(['committed_transcript ', 'silence_commit', 'assembly_fallback', 'ws_close', 'buffer_discarded', 'seq_chars_mismatch', 'finish_wait']);
    for (const l of dl) log('    ' + l.slice(5, 230));
    const fw = dl.find((l) => l.includes('finish_wait'));
    check(`${label}: 停止の待ちは drained で終わる`, !!fw && fw.includes('"reason":"drained"'), fw ? fw.slice(5, 200) : 'finish_wait なし');
    check(`${label}: 停止前に言い終えた文（${firstIdx}〜${lastIdx}）がすべて保存される`, missing.length === 0, missing.length ? `欠け: ${missing.join(',')}` : '');
    check(`${label}: 破棄の知らせなし`, !(await banners()).some((b) => b.includes('文字起こしできませんでした')));
  },

  /** 1 文を話して黙り、無音時の commit の後 waitAfterMs で停止（N-a: 無音時の commit への応答と停止の待ち） */
  async silenceStop(label, waitAfterMs) {
    await load();
    await startRec();
    await sleep(500);
    await ev(`__rt.play(['s00'], 300)`);
    await waitFor(`__rt.console.some((l) => l.includes('silence_commit'))`, 15000, 'silence_commit');
    await sleep(waitAfterMs);
    const stopMs = await stopRec();
    const segs = await latestSegments();
    const recs = await wsRecs();
    const r = recs[recs.length - 1];
    const msgs = (r.msgs || []).filter((m, i, arr) => m.ty !== 'partial_transcript' || arr[i + 1]?.ty !== 'partial_transcript');
    log(`--- ${label}: 停止までの所要 ${stopMs}ms / 発言 ${segs.length} 件`);
    for (const x of segs) log(`    [${x.speakerId} ${x.detectedLanguage}] ${x.originalText}`);
    log(`    受信（連続する partial は最後だけ。空 partial ${r.emptyPartials || 0} 件）: ` + msgs.map((m) => `${m.t}ms ${m.ty}${m.chars !== null ? '(' + m.chars + ')' : ''}`).join(' | '));
    const dl = await diagLines(['committed_transcript ', 'silence_commit', 'ws_close', 'finish_wait', 'assembly_fallback']);
    for (const l of dl) log('    ' + l.slice(5, 230));
    const iSc = dl.findIndex((l) => l.includes('silence_commit'));
    const afterSc = dl.slice(iSc + 1).filter((l) => l.includes('committed_transcript '));
    log(`    無音時の commit の後の committed: ${afterSc.length ? afterSc.map((l) => l.slice(l.indexOf('{'))).join(' ') : 'なし'}`);
    check(`${label}: 文 0 が保存される`, has(segs.map((x) => x.originalText).join(' '), 0));
    check(`${label}: 停止は 3 秒待たない`, stopMs < 2500, `${stopMs}ms`);
  },

  /** 確定済みの状態で commit: true（100ms の無音）を送ると何が返るか（N-a の前提の確認） */
  async emptyCommit(waitMs = 500) {
    await load();
    await startRec();
    await sleep(500);
    await ev(`__rt.play(['s00'], 300)`);
    await waitFor(`__rt.console.some((l) => l.includes('committed_transcript {'))`, 15000, 'committed');
    await sleep(waitMs);
    const before = (await wsRecs()).at(-1).msgs.length;
    await ev(`(() => { const s = __rt.socks.at(-1); const a = btoa(String.fromCharCode(...new Uint8Array(3200))); for (let i = 0; i < 4; i++) s.send(JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: a, commit: i === 3, sample_rate: 16000 })); return true; })()`);
    await sleep(2500);
    const r = (await wsRecs()).at(-1);
    const after = (r.msgs || []).slice(before);
    log(`--- F（確定から ${waitMs}ms 後）確定済みでアプリと同じ commit（400ms の無音）を送った後 2.5 秒の受信: ${after.length ? after.map((m) => `${m.t}ms ${m.ty}${m.chars !== null ? '(' + m.chars + ')' : ''}`).join(' | ') : 'なし'}`);
    // 切断の後に話す: 次の発話で接続し直し、続きも保存されるか
    await ev(`__rt.play(['s01','s02'], 300)`);
    await sleep(3500);
    const conn = await ev(`document.getElementById('conn-status').textContent`);
    const stopMs = await stopRec();
    const segs = await latestSegments();
    for (const x of segs) log(`    [${x.speakerId} ${x.detectedLanguage}] ${x.originalText}`);
    const text = segs.map((x) => x.originalText).join(' ');
    check('F: 切断後の発話で接続し直し、文 0〜2 がすべて保存される', [0, 1, 2].every((i) => has(text, i)), `状態 ${conn} / 接続 ${(await wsRecs()).length} 回`);
    check('F: エラーの知らせなし', !(await banners()).some((b) => /停止しました|文字起こしできませんでした/.test(b)));
    const dl = await diagLines(['committed_transcript ', 'error_event', 'finish_wait', 'ws_close', 'session_dropped', 'reconnect_on_speech', 'buffer_flushed']);
    for (const l of dl) log('    ' + l.slice(5, 230));
    log(`    停止までの所要 ${stopMs}ms`);
    check('F: 停止は 3 秒待たない', stopMs < 2500, `${stopMs}ms`);
    check('F: commit_throttled で切断されない', !dl.some((l) => l.includes('commit_throttled')));
    check('F: 無音から文字を作らない（保存は 3 件以下で、文 0〜2 の目印を含む）', segs.length <= 3);
  },

  /** 無音で切断 → 次の発話で再接続。両方の発言が保存され、切断までの時間を測る */
  async idle() {
    await load();
    await startRec();
    await sleep(500);
    await ev(`__rt.play(['s06','s07'], 300)`);
    const silenceStart = Date.now();
    log('--- 無音 25 秒…');
    await waitFor(`document.getElementById('conn-status').textContent === '○ 無音待機中'`, 30000, 'standby');
    const recs1 = await wsRecs();
    const r1 = recs1[recs1.length - 1];
    await sleep(Math.max(0, 25000 - (Date.now() - silenceStart)));
    await ev(`__rt.play(['s08','s09'], 300)`);
    await sleep(4000);
    const conn = await ev(`document.getElementById('conn-status').textContent`);
    await stopRec();
    const segs = await latestSegments();
    const text = segs.map((s) => s.originalText).join(' / ');
    const recs = await wsRecs();
    log(`--- 無音切断: 発言 ${segs.length} 件、接続 ${recs.length} 回`);
    for (const s of segs) log(`    [${s.speakerId} ${s.detectedLanguage}] ${s.originalText}`);
    for (const r of recs) {
      const msgs = (r.msgs || []).filter((m, i, arr) => m.ty !== 'partial_transcript' || arr[i + 1]?.ty !== 'partial_transcript');
      log(`    受信（連続する partial は最後だけ。空 partial ${r.emptyPartials || 0} 件）: ` + msgs.map((m) => `${m.t}ms ${m.ty}${m.chars !== null ? '(' + m.chars + ')' : ''}`).join(' | '));
      log(`    接続: session_started まで ${r.startedAt ? Math.round(r.startedAt - r.openedAt) : '-'}ms / 接続時間 ${r.startedAt && r.closedAt ? Math.round(r.closedAt - r.startedAt) : '-'}ms / 最後の送信から切断まで ${r.lastSendAt && r.closedAt ? Math.round(r.closedAt - r.lastSendAt) : '-'}ms / code ${r.code}`);
    }
    for (const l of await diagLines(['committed_transcript ', 'silence_commit', 'ws_close', 'session_dropped', 'reconnect_on_speech', 'buffer_flushed', 'buffer_discarded', 'assembly_fallback'])) log('    ' + l.slice(5, 230));
    check('無音切断: 1 本目は無音で close 1000', r1 && r1.code === 1000, `code=${r1?.code}`);
    check('無音切断: 次の発話で再接続して文字起こしを続けた', recs.length >= 2 && conn === '● 文字起こし中', `接続 ${recs.length} 回 / 状態 ${conn}`);
    const missing = [6, 7, 8, 9].filter((i) => !has(text, i));
    check('無音切断: 前後の 4 文がすべて保存される', missing.length === 0, missing.length ? `欠け: ${missing.join(',')}` : '');
    check('無音切断: エラー・バックオフなし', !(await banners()).some((b) => /停止しました|文字起こしできませんでした/.test(b)));
  },
};

await cdp('Page.navigate', { url: APP });
await waitFor(`document.readyState === 'complete'`, 15000, 'first load');
await ev(`localStorage.setItem('meeting-translator.settings.v1', ${JSON.stringify(JSON.stringify(SETTINGS))});
  localStorage.setItem('meeting-translator.skipCaptureGuide.v1', '1'); true`);

const plan = [
  ['emptyCommit', 500],
  ['emptyCommit', 4000],
  ['stopMid', 'A 文の途中で停止（間 300ms）', ['s00', 's01', 's02', 's03'], 300, 2, 800],
  ['stopMid', 'B 文の途中で停止（間 1200ms）', ['s01', 's02', 's03', 's04'], 1200, 2, 600],
  ['stopMid', 'C 文の途中で停止（間 1500ms・言い終えてすぐ）', ['s03', 's04', 's05', 's06'], 1500, 2, 1700],
  ['silenceStop', 'D 黙って無音時の commit の 0.3 秒後に停止', 300],
  ['silenceStop', 'E 黙って無音時の commit の 3 秒後に停止', 3000],
];
if (only.includes('idle')) plan.push(['idle']);
try {
  for (const [name, ...args] of plan) {
    if (only.length && !only.includes(name)) continue;
    try {
      await scenarios[name](...args);
    } catch (e) {
      checker.fail(`${name} ${args[0] ?? ''}: ${e.message}`);
    }
  }
  await collectConsole();
  const leaked = allConsole.some((l) => l.includes(KEY));
  check('API キーがコンソールに出ていない', !leaked);
} finally {
  await b.close();
  checker.finish();
}
