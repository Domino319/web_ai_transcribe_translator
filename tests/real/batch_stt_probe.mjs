// 音声ファイルの文字起こし（Scribe のファイル用 API）が、使い捨てトークンでブラウザから直接使えるかの実験。費用がかかる（$0.20/時間）。
// キーは Node の側だけで使い、ページにはトークンだけを渡す。キー・トークンは出力しない。
// 実行: node tests/real/batch_stt_probe.mjs <音声ファイル> [キーのファイル名（既定 el_key_restricted.txt）] [結果の JSON の保存先]
import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrowser, sleep } from '../e2e/browser.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const [file, keyName = 'el_key_restricted.txt', out] = process.argv.slice(2);
const key = readFileSync(join(HERE, 'keys', keyName), 'utf8').trim();
const size = statSync(file).size;
console.log(`${basename(file)} ${(size / 1e6).toFixed(1)} MB / key file: ${keyName}`);

const tk = await fetch('https://api.elevenlabs.io/v1/single-use-token/batch_scribe', { method: 'POST', headers: { 'xi-api-key': key } });
const tkBody = await tk.json();
console.log(`token: HTTP ${tk.status}`, tk.ok ? '' : JSON.stringify(tkBody).slice(0, 300));
if (!tk.ok) process.exit(1);

const server = createServer((req, res) => {
  if (req.url === '/audio') return void createReadStream(file).pipe(res);
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><title>probe</title>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://localhost:${server.address().port}/`;
const b = await openBrowser();
try {
  await b.navigate(origin);
  await b.ev(`(() => {
    window.__r = { done: false };
    (async () => {
      const blob = await (await fetch('/audio')).blob();
      const send = () => new Promise((resolve) => {
        const f = new FormData();
        f.append('model_id', 'scribe_v3');
        f.append('diarize', 'true');
        f.append('timestamps_granularity', 'word');
        f.append('tag_audio_events', 'false');
        f.append('file', blob, ${JSON.stringify(basename(file))});
        const x = new XMLHttpRequest();
        const t0 = performance.now();
        let up = null, progress = 0;
        x.upload.onprogress = () => progress++;
        x.upload.onload = () => (up = Math.round(performance.now() - t0));
        x.onloadend = () => resolve({ status: x.status, uploadMs: up, totalMs: Math.round(performance.now() - t0), progress, body: x.responseText });
        x.open('POST', 'https://api.elevenlabs.io/v1/speech-to-text?token=' + encodeURIComponent(${JSON.stringify(tkBody.token)}));
        x.send(f);
      });
      window.__r = { done: true, first: await send() };
      if (${size} < 3e6) window.__r.reuse = await send();
      window.__r.all = true;
    })().catch((e) => (window.__r = { done: true, all: true, error: String(e) }));
    return true; })()`);
  while (!(await b.ev('window.__r.all === true'))) await sleep(1000);
  const r = await b.ev('window.__r');
  if (r.error) console.log('error:', r.error);
  for (const [name, x] of [['first', r.first], ['same token again', r.reuse]]) {
    if (!x) continue;
    console.log(`${name}: HTTP ${x.status} upload ${x.uploadMs}ms total ${x.totalMs}ms progress events ${x.progress} body ${x.body.length} chars`);
    if (x.status !== 200) { console.log(x.body.replaceAll(tkBody.token, '***').slice(0, 400)); continue; }
    const j = JSON.parse(x.body);
    console.log('keys:', Object.keys(j).join(','), '| lang', j.language_code, '| duration', j.audio_duration_secs, '| words', j.words.length, '| types', [...new Set(j.words.map((w) => w.type))].join(','), '| speakers', [...new Set(j.words.map((w) => w.speaker_id))].join(','));
    console.log('word keys:', Object.keys(j.words[0] ?? {}).join(','), '| last end', j.words.at(-1)?.end);
    console.log('text:', j.text.slice(0, 300));
    if (out) writeFileSync(out, x.body);
  }
} finally {
  await b.close();
  server.close();
}
