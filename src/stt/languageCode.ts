/**
 * Scribe の language_code を ISO 639-1 に正規化する。
 * docs/api_spec_verified.md §2.4: 639-1 / 639-3 のどちらで返るかは未記載（U2・実機確認対象）。
 * contracts.ts は 639-1 前提のため、3 文字コードは ISO 639-3（および 639-2/B）→ 639-1 の対応表で変換する。
 * 対応表にない 3 文字コードはそのまま返す。null / 空は 'unknown'。
 */
const ISO639_3_TO_1: Readonly<Record<string, string>> = {
  jpn: 'ja', eng: 'en', zho: 'zh', chi: 'zh', cmn: 'zh', yue: 'zh', kor: 'ko', spa: 'es', fra: 'fr', fre: 'fr',
  deu: 'de', ger: 'de', por: 'pt', ita: 'it', vie: 'vi', tha: 'th', ind: 'id', msa: 'ms', may: 'ms', rus: 'ru',
  ukr: 'uk', pol: 'pl', nld: 'nl', dut: 'nl', swe: 'sv', nor: 'no', nob: 'nb', dan: 'da', fin: 'fi', tur: 'tr',
  ara: 'ar', heb: 'he', hin: 'hi', ben: 'bn', urd: 'ur', tam: 'ta', tel: 'te', fil: 'tl', tgl: 'tl', ell: 'el',
  gre: 'el', ces: 'cs', cze: 'cs', slk: 'sk', slo: 'sk', hun: 'hu', ron: 'ro', rum: 'ro', bul: 'bg', hrv: 'hr',
  srp: 'sr', slv: 'sl', cat: 'ca', fas: 'fa', per: 'fa', mar: 'mr', guj: 'gu', kan: 'kn', mal: 'ml', pan: 'pa',
};

export function normalizeLanguageCode(code: string | null | undefined): string {
  if (!code) return 'unknown';
  // "en-US" のような地域付きは言語部分だけを使う
  const base = code.trim().toLowerCase().split(/[-_]/)[0];
  if (!base) return 'unknown';
  if (base.length === 3) return ISO639_3_TO_1[base] ?? base;
  return base;
}
