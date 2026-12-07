// 秘密情報の点検（scripts/scan-secrets.mjs）のパターンと判定。模擬テスト（tests/scan_secrets.test.ts）からも読む。
// 履歴の走査・出力・終了コードは scan-secrets.mjs の側にある。

/** URL として除いてよい値か（Step 3 の監査の修正の監査 N-a）。
 * 次をすべて満たすときだけ除く: クエリ・フラグメントがない / `@` を含まない（ユーザー名・パスワード入りでない）/
 * `/` で区切った各部分に、数字を含む 16 文字以上の部分がない（パスに秘密が入った URL でない） */
export function isBenignUrl(value) {
  const m = /^(?:https?|wss?):\/\/([^?#]*)$/i.exec(value);
  if (!m) return false;
  if (value.includes('@')) return false;
  return !m[1].split('/').some((part) => part.length >= 16 && /\d/.test(part));
}

/** 数字のない英単語を - _ . / でつないだだけの値（ヘッダー名 'X-ElevenLabs-Api-Key' など） */
const isWordsOnly = (value) => /^[A-Za-z]+(?:[-_./][A-Za-z]+)+$/.test(value);

/** テスト用の偽の値（'sk-ant-e2e-fake-anthropic-key' など）に含まれる語 */
const FAKE_WORD = /fake|dummy|example/i;

/** 形で見分ける秘密情報。value があるパターンは、値（m[1]）を取り出して判定する */
export const PATTERNS = [
  { kind: 'ElevenLabs の API キー', re: /\bsk_[A-Za-z0-9]{24,}/g },
  { kind: 'Anthropic の API キー', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'OpenAI の API キー', re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g },
  { kind: 'Google の API キー', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'GitHub のトークン', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { kind: 'Cloudflare の API トークン（ヘッダー）', re: /Authorization:\s*Bearer\s+[A-Za-z0-9_-]{30,}/gi },
  { kind: 'Cloudflare の API トークン（環境変数）', re: /\b(?:CLOUDFLARE|CF)_API_(?:TOKEN|KEY)\s*[=:]\s*["']?[A-Za-z0-9_-]{20,}/g },
  // xi-api-key ヘッダーの値（'xi-api-key': '…' や curl の -H "xi-api-key: …"）。変数を渡している形（'xi-api-key': apiKey）は除く
  { kind: 'ElevenLabs の API キー（xi-api-key ヘッダー）', re: /xi-api-key["']?\s*[:=]\s*["']?[A-Za-z0-9_-]{20,}/gi },
  // api_key・apiKey・token・secret などに、引用符で囲んだ 20 文字以上の値を代入している形。
  // 除くのは、isBenignUrl の条件をすべて満たす URL と、数字のない英単語をつないだだけの値
  {
    kind: 'キー・トークン・秘密の値の代入',
    re: /(?:api[_-]?key|token|secret)\w*["']?\s*[:=]\s*["']([^"'\s]{20,})["']/gi,
    value: (v) => isBenignUrl(v) || isWordsOnly(v),
  },
  { kind: '秘密鍵', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
];

/** 公開してよいメールアドレス（GitHub の noreply と、コミットの共同作者の表記） */
export const ALLOWED_EMAIL = [/@users\.noreply\.github\.com$/i, /^noreply@anthropic\.com$/i];
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** テキストの中に見つかった秘密情報の種類（見つかった数だけ並ぶ）。値そのものは返さない */
export function detectSecrets(text) {
  const kinds = [];
  for (const { kind, re, value } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      if (value) {
        // 値を取り出すパターンでは、偽の値の判定は値にだけ掛ける（監査 N-b）。
        // ただし `@` を含む URL（ユーザー名・パスワード入り）は、example などを含んでも除かない
        const v = m[1] ?? '';
        const credUrl = /^(?:https?|wss?):\/\//i.test(v) && v.includes('@');
        if (FAKE_WORD.test(v) && !credUrl) continue;
        if (value(v)) continue;
      } else if (FAKE_WORD.test(m[0])) {
        continue;
      }
      kinds.push(kind);
    }
  }
  for (const m of text.matchAll(EMAIL)) {
    const e = m[0];
    // パッケージ名（@scope/name）や例の値は除く
    if (ALLOWED_EMAIL.some((r) => r.test(e)) || /@(example\.(com|org)|[\w-]+\.(js|ts|mjs|css))$/i.test(e)) continue;
    kinds.push('メールアドレス');
  }
  return kinds;
}
