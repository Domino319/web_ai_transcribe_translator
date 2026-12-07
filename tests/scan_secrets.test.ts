// 秘密情報の点検（npm run scan:secrets）の判定の模擬テスト（Phase 2 / Step 3 の監査の修正の監査 N-a・N-b）。
// 値はここで組み立てる。本物に見える文字列をそのまま書くと、このファイル自身が履歴の点検で検出されるため。
import { detectSecrets } from '../scripts/secret-patterns.mjs';

let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) console.log(`PASS ${name}`);
  else {
    failed += 1;
    console.log(`FAIL ${name}${detail ? `  (${detail})` : ''}`);
  }
}

const ASSIGN = 'キー・トークン・秘密の値の代入';
const q = (s: string): string => `"${s}"`;
/** 数字入りのランダムに見える部分（len 文字） */
const rnd = (len: number): string => 'aB3dE5gH7jK9mN1pQ'.repeat(4).slice(0, len);
const host = (name: string, tld: string): string => [name, tld].join('.');
const scheme = (s: string): string => `${s}:/` + '/';

const detected = (text: string): string[] => detectSecrets(text) as string[];
const hasAssign = (text: string): boolean => detected(text).includes(ASSIGN);

// ---------------------------------------------------------------- 検出する
check(
  'パスに数字入りの長い部分がある URL を検出する',
  hasAssign(`token = ${q(`${scheme('https')}${host('hooks.chat', 'com')}/services/T0AB12CD/${rnd(24)}`)}`),
);
check('wss の URL（パスに秘密）を検出する', hasAssign(`token: ${q(`${scheme('wss')}${host('relay.host', 'io')}/session/${rnd(22)}`)}`));
check(
  '`@` を含む URL を検出する',
  hasAssign(`apiKey: ${q(`${scheme('https')}admin:${rnd(14)}@${host('api.host', 'org')}/v1`)}`),
);
check(
  '`@` を含む URL は example.org でも検出する',
  hasAssign(`apiKey: ${q(`${scheme('https')}admin:${rnd(14)}@${host('api.' + 'exam' + 'ple', 'org')}/v1`)}`),
);
check('数字入りのランダムな値を検出する', hasAssign(`secret = ${q(rnd(32))}`));
// 監査 N-b の中心: 偽の値の判定は値にだけ掛ける。変数名にだけ example・fake があっても、値がランダムなら検出する
// （Step 3 の監査の修正の監査の修正の監査 Nit-2）
check('変数名にだけ example を含んでも検出する', hasAssign(`token_${'exam' + 'ple'} = ${q(rnd(30))}`));
check('変数名にだけ fake を含んでも検出する', hasAssign(`apiKey${'Fa' + 'ke'}: ${q(rnd(30))}`));
check('クエリ付きの URL を検出する', hasAssign(`token: ${q(`${scheme('https')}${host('api.host', 'org')}/v1?token=${rnd(20)}`)}`));

// ---------------------------------------------------------------- 検出しない
check("ヘッダー名 'X-ElevenLabs-Api-Key' は検出しない", detected(`apiKeyHeader: 'X-ElevenLabs-Api-Key'`).length === 0);
check(
  '数字のないパスの URL は検出しない',
  detected(`apiKeyUrl: '${scheme('https')}${host('elevenlabs', 'io')}/app/settings/api-keys'`).length === 0,
);
check("変数を渡す形（'xi-api-key': apiKey）は検出しない", detected(`headers: { 'xi-api-key': apiKey }`).length === 0);
check('値に fake を含む偽の値は検出しない（今までどおり）', detected(`token = ${q('fake-' + rnd(24))}`).length === 0);

console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exitCode = failed ? 1 : 0;
