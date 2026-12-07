/**
 * 利用規約・プライバシーポリシーへのリンク（Phase 2 / Step 3）。ようこそ画面と設定画面の下に置く。
 * 記録中に開いても記録が止まらないよう、新しいタブで開く。
 */
import { externalLink, h } from './dom';
import { S } from './strings';

export function legalLinks(): HTMLElement {
  return h(
    'nav',
    { class: 'legal-links', attrs: { 'aria-label': S.legal.label } },
    externalLink(S.legal.terms, S.legal.termsHref),
    externalLink(S.legal.privacy, S.legal.privacyHref)
  );
}
