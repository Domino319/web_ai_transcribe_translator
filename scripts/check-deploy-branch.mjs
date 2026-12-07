// デプロイの前の確認（Phase 2 / Step 3 の監査 N-7）。npm run deploy の最初に動く。
// master 以外のブランチでは止まる（終了コード 1）。Phase 2 の作業は phase2 ブランチで行い、本番の Worker には
// master に取り込んでからデプロイする（CLAUDE.md の「ブランチの運用」）。
import { execFileSync } from 'node:child_process';

const ALLOWED_BRANCH = 'master';

let branch = '';
try {
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {
  console.error('デプロイを止めました: git のブランチを確かめられませんでした。');
  process.exit(1);
}

if (branch !== ALLOWED_BRANCH) {
  console.error(
    `デプロイを止めました: 今のブランチは「${branch}」です。本番の Worker には ${ALLOWED_BRANCH} からだけデプロイします` +
      '（CLAUDE.md の「ブランチの運用」。Phase 2 の作業は master に取り込み、人間が承認してからデプロイする）。'
  );
  process.exit(1);
}
console.log(`ブランチの確認: ${branch}（デプロイを続けます）`);
