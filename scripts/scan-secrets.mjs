// 公開前の秘密情報の点検（CLAUDE.md §3-7。Phase 2 / Step 3）。
// すべてのブランチ・すべてのコミットの差分とコミットメッセージ・作者を調べ、キー・トークン・個人のメールアドレスがないことを確かめる。
// - 見つけた値そのものは表示しない（コミット・ファイル・種類だけを出す）。
// - tests/real/keys/ にあるローカルのキー（gitignore 済み）の値そのものが履歴にないかも調べる。
// - テキストではないファイル（Binary files differ）は中身を調べられないので、ファイル名を「中身を調べていないファイル」として
//   一覧に出す（検出扱いにはしない。人が中身を確かめる）。
// 実行: npm run scan:secrets（見つかったら終了コード 1）
//
// このスクリプトが調べるのは、手元のリポジトリにある参照（rev-list --all）だけ。GitHub 側にしかない参照
// （手元で消したブランチ・タグ、プルリクエストの refs/pull/*）は調べられない。Step 4 でリポジトリを公開する直前に、次も行う:
//   1. git fetch --all --prune のあと、git ls-remote origin で GitHub 側の参照の一覧を出す
//   2. 一覧のコミットが、すべて手元にあることを確かめる（git cat-file -e <コミット>）。手元にないもの（refs/pull/* など）が
//      あれば、git fetch origin '+refs/pull/*:refs/remotes/origin/pull/*' などで取り込んでから、このスクリプトをもう一度実行する
//   3. 要らない参照（消したはずのブランチなど）が GitHub 側に残っていたら、公開の前に消す（docs/deploy_and_access.md §7）
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

/** 形で見分ける秘密情報 */
const PATTERNS = [
  ['ElevenLabs の API キー', /\bsk_[A-Za-z0-9]{24,}/g],
  ['Anthropic の API キー', /\bsk-ant-[A-Za-z0-9_-]{20,}/g],
  ['OpenAI の API キー', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g],
  ['Google の API キー', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['GitHub のトークン', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g],
  ['Cloudflare の API トークン（ヘッダー）', /Authorization:\s*Bearer\s+[A-Za-z0-9_-]{30,}/gi],
  ['Cloudflare の API トークン（環境変数）', /\b(?:CLOUDFLARE|CF)_API_(?:TOKEN|KEY)\s*[=:]\s*["']?[A-Za-z0-9_-]{20,}/g],
  // xi-api-key ヘッダーの値（'xi-api-key': '…' や curl の -H "xi-api-key: …"）。変数を渡している形（'xi-api-key': apiKey）は除く
  ['ElevenLabs の API キー（xi-api-key ヘッダー）', /xi-api-key["']?\s*[:=]\s*["']?[A-Za-z0-9_-]{20,}/gi],
  // api_key・apiKey・token・secret などに、引用符で囲んだ 20 文字以上の値を代入している形
  // 誤検出を除く: クエリのない URL（'https://…/api-keys' など）と、数字のない英単語を - _ . / でつないだだけの値
  // （ヘッダー名 'X-ElevenLabs-Api-Key' など）。数字を含む値・クエリ付きの URL（?token=…）は除かない
  [
    'キー・トークン・秘密の値の代入',
    /(?:api[_-]?key|token|secret)\w*["']?\s*[:=]\s*["']([^"'\s]{20,})["']/gi,
    (value) => /^(?:https?|wss?):\/\/[^?#]*$/i.test(value) || /^[A-Za-z]+(?:[-_./][A-Za-z]+)+$/.test(value),
  ],
  ['秘密鍵', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];
/** 公開してよいメールアドレス（GitHub の noreply と、コミットの共同作者の表記） */
const ALLOWED_EMAIL = [/@users\.noreply\.github\.com$/i, /^noreply@anthropic\.com$/i];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** 履歴に入ってはいけないファイル */
const FORBIDDEN_PATH = [/^tests\/real\/keys\//, /(^|\/)\.env(\.|$)/, /(^|\/)\.dev\.vars$/];

/** ローカルのキーの値（ファイル名だけを表示に使う） */
const localSecrets = [];
const keysDir = join(ROOT, 'tests', 'real', 'keys');
if (existsSync(keysDir)) {
  for (const name of readdirSync(keysDir)) {
    const v = readFileSync(join(keysDir, name), 'utf8').trim();
    if (v.length >= 16) localSecrets.push([name, v]);
  }
}

const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1024 * 1024 * 512 });
const commits = git(['rev-list', '--all']).split('\n').filter(Boolean);
const findings = [];
const report = (commit, where, kind) => findings.push(`${commit.slice(0, 7)}  ${where}  ${kind}`);
/** 中身を調べていないファイル（テキストではないもの）。検出扱いにはしない */
const unscanned = new Set();

for (const c of commits) {
  // 作者・コミッターのメールアドレスとメッセージ
  const meta = git(['show', '-s', '--format=%ae%n%ce%n%B', c]);
  const [ae, ce, ...body] = meta.split('\n');
  for (const e of [ae, ce]) if (!ALLOWED_EMAIL.some((r) => r.test(e))) report(c, '(作者・コミッター)', '個人のメールアドレス');
  scanText(c, '(コミットメッセージ)', body.join('\n'));

  // このコミットで足された行（最初のコミットは全体）。ファイル名ごとに分けて調べる
  const diff = git(['show', '--format=', '--no-color', '--unified=0', '--no-renames', c]);
  let file = '';
  for (const line of diff.split('\n')) {
    const bin = /^Binary files (.+) and (.+) differ$/.exec(line);
    if (bin) {
      // 消したファイルは b の側が /dev/null になる
      const name = (bin[2] === '/dev/null' ? bin[1] : bin[2]).replace(/^[ab]\//, '');
      if (FORBIDDEN_PATH.some((r) => r.test(name))) report(c, name, '入れてはいけないファイル');
      unscanned.add(name);
      continue;
    }
    if (line.startsWith('+++ ')) {
      file = line.slice(4).replace(/^b\//, '');
      if (FORBIDDEN_PATH.some((r) => r.test(file))) report(c, file, '入れてはいけないファイル');
      continue;
    }
    if (line.startsWith('+')) scanText(c, file, line.slice(1));
  }
}

function scanText(commit, where, text) {
  for (const [kind, re, isBenign] of PATTERNS) {
    // テスト用の偽の値（'sk-ant-e2e-fake-anthropic-key' など。値そのものに fake・dummy・example を含む）は除く
    for (const m of text.matchAll(re)) {
      if (/fake|dummy|example/i.test(m[0])) continue;
      if (isBenign && isBenign(m[1] ?? '')) continue;
      report(commit, where, kind);
    }
  }
  for (const m of text.matchAll(EMAIL)) {
    const e = m[0];
    // パッケージ名（@scope/name）や例の値は除く
    if (ALLOWED_EMAIL.some((r) => r.test(e)) || /@(example\.(com|org)|[\w-]+\.(js|ts|mjs|css))$/i.test(e)) continue;
    report(commit, where, 'メールアドレス');
  }
  for (const [name, v] of localSecrets) if (text.includes(v)) report(commit, where, `ローカルのキーの値（${name}）`);
}

const unique = [...new Set(findings)];
console.log(`調べたコミット: ${commits.length}（すべてのブランチ）/ ローカルのキーの照合: ${localSecrets.length} 件`);
if (unscanned.size > 0) {
  console.log(`中身を調べていないファイル（テキストではない。検出扱いにはしないが、人が中身を確かめる）: ${unscanned.size} 件`);
  for (const f of [...unscanned].sort()) console.log(`  ${f}`);
}
if (unique.length === 0) {
  console.log('秘密情報は見つかりませんでした');
} else {
  console.log(`見つかったもの（値は表示しない）: ${unique.length} 件`);
  for (const f of unique) console.log(`  ${f}`);
  process.exitCode = 1;
}
