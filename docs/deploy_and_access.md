# デプロイと Cloudflare Access 設定手順（Phase 1 / Step 4）

Phase 1 は自分専用のため、Cloudflare Workers の `workers.dev` に公開し、**Cloudflare Access でページ全体を自分だけが開けるようにする**（docs/meeting_translator_plan.md「Phase 1 のアクセス制御」）。

Cloudflare の画面名・設定項目は、2026-12-06 に公式ドキュメントで確かめたもの（出典は各節の末尾）。画面の名前が変わっていたら、出典のページで確かめる。

---

## 0. 前提

- Cloudflare のアカウントがある（無料プランでよい）。
- このリポジトリで `npm install` が済んでいる。
- 公開されるもの: 画面（静的ファイル）と、ElevenLabs の単回利用トークンを中継する `/api/elevenlabs/token` だけ。サーバー側に API キー・会話は保存しない（CLAUDE.md §3-1）。

## 1. デプロイ

```sh
npx wrangler login      # 初回だけ。ブラウザで Cloudflare にログインする
npm run deploy          # 型チェック・ビルド・npm test がすべて通ったときだけ wrangler deploy
```

- `npm run deploy` は、最初にブランチを確かめ、master 以外では止まる（`scripts/check-deploy-branch.mjs`。Phase 2 / Step 3 の監査 N-7）。
- `npx wrangler deploy` を直接使わない（ブランチの確認・型チェック・テストを飛ばすため）。

- 表示される `https://meeting-translator.<サブドメイン>.workers.dev` が公開 URL。
- `wrangler.jsonc` の設定:
  - `workers_dev: true`: workers.dev で公開する。
  - `preview_urls: false`: デプロイごとの Version URL を作らない（有効だと公開 URL になるため）。
  - `observability.enabled: false`: Workers Logs を使わない。
- **デプロイの直後は誰でも開ける状態なので、続けて 2 の Access を設定する。** その間に開けるのは画面とトークンの中継だけで、中継には呼び出す人自身の ElevenLabs キーが要る。そのため、他人に使われても自分の費用や情報には影響しない。それでも気になる場合は、先に 2-B（アカウントの全 Worker を守る）を設定してからデプロイする。

出典: [Version URLs](https://developers.cloudflare.com/workers/versions-and-deployments/version-urls/)、[Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)

## 2. Cloudflare Access で自分専用にする

### 2-A. この Worker だけを守る（推奨）

1. Cloudflare ダッシュボードで **Workers & Pages** → **meeting-translator** を開く。
2. **Access** タブ → **Protect this Worker behind Access**。
3. **All traffic** を選ぶ（Previews only ではない）。
4. **Authentication policy** で **Cloudflare account** を選ぶ（自分の Cloudflare アカウントでログインした人だけが開ける）。
   - **Email domain は選ばない。** `gmail.com` などを指定すると、そのドメインの全員が開けてしまう。
5. **Apply Access**。

Worker 単位の Access は、この Worker のすべての入口（workers.dev・ルート・カスタムドメイン・プレビュー）をまとめて守る。

**メールアドレス 1 つだけに絞りたい場合:** Worker 単位のダイアログでは、メールアドレスを個別に指定できない。作成後に **Zero Trust** → **Access** → **Applications** で同じアプリを開き、ポリシーを編集する。編集では、Allow ポリシーの Include に自分のメールアドレスを指定する（画面の項目名は[ポリシーの管理](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/policy-management/)で確かめる）。

- Access のアプリは、既定で全員を拒否する。Allow ポリシーに一致した人だけが入れる。
- メールの確認コードでログインする場合: **Zero Trust** → **Integrations** → **Identity providers** → **Add new identity provider** → **One-time PIN**。新しい Zero Trust の組織では自動で追加されない。コードは 10 分で切れ、1 回しか使えない。ポリシーで許可したアドレスにしか送られない。

### 2-B. アカウントの全 Worker を守る（デプロイ前に掛けたい場合）

**Workers & Pages** の一覧で **Protect all Workers** → **Enable Access**。

出典: [Cloudflare Access（Workers）](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)、[Self-hosted public application](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-public-app/)、[One-time PIN](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)

## 3. アプリへの影響（確認済みの前提）

| 項目 | 影響 | 根拠 |
|---|---|---|
| 画面から `/api/elevenlabs/token` への fetch | 同じオリジンへの送信なので、ログイン時の Cookie（`CF_Authorization`）が自動で付き、通る | Access の CORS の説明「同じオリジンの要求には CORS の確認が掛からない」 |
| ElevenLabs への WebSocket（`wss://api.elevenlabs.io`） | 影響なし。Access は**この Worker への**WebSocket を 403 にする（Worker 単位の制限）が、このアプリは Worker へ WebSocket を張らない | Cloudflare Access（Workers）の「WebSocket に対応しない」の注記 |
| Anthropic への fetch（`https://api.anthropic.com`） | 影響なし（Worker を経由しない: CLAUDE.md §3-2） | — |
| ブラウザのプライベートモード | サードパーティ Cookie を止めるブラウザでは、ログインが続かないことがある。その場合は、アプリのホスト名と `https://<チーム名>.cloudflareaccess.com` を例外に足す | [Authorization cookie](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/) |

**Worker での JWT 検証はしない（判断）:** Cloudflare は、オリジンで `Cf-Access-Jwt-Assertion` を検証することを勧めている（Access を迂回した要求を拒むため）。しかし、この Worker はサーバー側に秘密を持たない。中継は、呼び出す人自身の ElevenLabs キーを使ってトークンを発行するだけである。迂回されても、自分のキー・費用・会話には届かないため、Phase 1 では検証を入れない（入れると依存か JWT の検証コードが増える）。なお、静的アセットを持つ Worker には `ctx.access` が渡らない（Cloudflare docs）。Phase 2 でサーバー側に秘密を置く場合は、検証を入れること。

## 4. デプロイ後の確認（人間が行う）

1. ログインしていないブラウザ（シークレットウィンドウ）で公開 URL を開き、Cloudflare のログイン画面になること。`/api/health` も同様に開けないこと。
2. 自分でログインして画面が開くこと。
3. 設定で ElevenLabs キーを入れ、短い会議（またはブラウザで流した音声）で文字起こしが動くこと（トークン発行が Access を通ること）。
4. 翻訳 ON（Anthropic キー）で訳文が出ること。
5. 開発者ツールのコンソールに CSP（Content-Security-Policy）の違反が出ていないこと。

## 5. セキュリティヘッダー（Step 4 で追加）

- `public/_headers`: 静的ファイル（画面・JS・CSS・AudioWorklet）に、次のヘッダーを付ける。
  - `Content-Security-Policy`: スクリプトは自分のオリジンだけ。送信先は自分・`https://api.anthropic.com`・`wss://api.elevenlabs.io` だけ。
  - `X-Content-Type-Options`
  - `Referrer-Policy`
  - `Permissions-Policy`: マイク・画面共有は自分のオリジンだけ。
- `_headers` は Worker が返す応答（`/api/*`）には効かない。そのため `/api/*` の応答には、`src/worker/index.ts` で `nosniff` と `no-referrer` を付ける。
- 接続先を足すとき（Phase 2 で別の API を使うなど）は、CSP の `connect-src` も更新すること。更新しないと、ブラウザがその接続を止める。

出典: [Headers（Workers static assets）](https://developers.cloudflare.com/workers/static-assets/headers/)

## 6. Phase 2 の公開後のロールバック（Phase 2 / Step 2 の監査 W-2 で追加）

**Step 4（公開）のロールバックの手順は、この節を前提に作る。** 本番を Phase 1 のビルドに戻す前に、必ずこの節を読むこと。

### 6-1. 何が起きるか

- Phase 2 のアプリを一度でも開いたブラウザでは、IndexedDB（`meeting-translator`）が**版 2** に上がっている（Step 2 で履歴の一覧の項目を足したため。`src/storage/indexedDbSessionRepository.ts` の `DB_VERSION = 2`）。
- IndexedDB は、今より古い版で開くことができない。Phase 1 のビルド（`DB_VERSION = 1`）に戻すと、そのブラウザでは `indexedDB.open(…, 1)` が `VersionError` で失敗する。
- その結果、Phase 1 のアプリでは**保存も履歴も全部失敗する**（記録の表示は続くが、発言はメモリにしか残らず、ページを閉じると消える。過去の記録も開けない）。
- データ自体は消えていない（版 2 の DB がそのまま残っている）。Phase 2 に戻せば、また開ける。

### 6-2. 戻す前にすること

1. 使っている人（Phase 2 の公開前は自分だけ）は、Phase 2 のアプリの **設定 → データ → 「すべて書き出す（JSON）」** で、記録を JSON に取り出しておく。
2. 公開後に戻す場合は、使っている人にこれを頼む手段がない。戻す必要が出たときは、下の 6-3 のどれを選ぶかを先に決めてから戻す。

### 6-3. 戻したあとに記録を使うための対処の選択肢（どれを選ぶかは人間が決める）

| 選択肢 | 内容 | 長所 | 短所 |
|---|---|---|---|
| A. 版 2 の DB も開ける Phase 1 を出す | Phase 1 のコードの `DB_VERSION` を 2 にし、版 2 の `summaries` に足した項目を無視して読む版を作って出す（`sessions` の形は版 1 と同じ） | 利用者は何もしなくてよい。過去の記録もそのまま読める | Phase 1 のコードに手を入れる作業が要る。版 3 以降を作ったときも同じ配慮が要る |
| B. Phase 1 のまま戻し、DB を消してもらう | 利用者にブラウザのサイトデータ（IndexedDB）を消してもらい、版 1 で作り直す | コードの変更が要らない | 事前に書き出していない記録は失われる。利用者に操作を頼む必要がある |
| C. 戻さず、Phase 2 のまま直す | 不具合を Phase 2 の上で直して出し直す（ロールバックしない） | IndexedDB の問題が起きない | 直すまで時間が掛かる場合は、その間の不具合が残る |

- いずれを選ぶ場合も、書き出した JSON（`schemaVersion: "1.0"`）は Phase 1・Phase 2 のどちらにも読み込む機能がない（Phase 2 時点）。取り出した記録は、ファイルとして手元で読む前提になる。
- Worker（トークン発行）だけを戻す場合は、IndexedDB は関係しない（画面のビルドを Phase 1 に戻したときだけ起きる）。

## 7. Phase 2 / Step 4（公開）の手順の候補（Phase 2 / Step 3 の監査で追加）

Step 4 の手順を作るときに入れる項目。ここに書いた設定は、まだしていない。

### 7-1. リポジトリを公開する直前（監査 N-6）

1. `npm run scan:secrets` が「秘密情報は見つかりませんでした」になること。「中身を調べていないファイル」（テキストではないファイル。今は `tests/real/audio/*.wav`）は、人が中身を確かめる。
2. GitHub 側にしかない参照がないかを確かめる（スクリプトは手元の参照しか調べられないため）:
   ```sh
   git fetch --all --prune
   git ls-remote origin            # GitHub 側の参照の一覧（refs/heads/*・refs/tags/*・refs/pull/*）
   git cat-file -e <コミット>       # 一覧の各コミットが手元にあるか（なければエラー）
   ```
   - 手元にないコミットがあれば `git fetch origin '+refs/pull/*:refs/remotes/origin/pull/*'` などで取り込み、`npm run scan:secrets` をもう一度実行する。
   - 消したはずのブランチが GitHub 側に残っていたら、公開の前に消す（`git push origin --delete <ブランチ>`）。`refs/pull/*` は自分では消せないので、中身に秘密があった場合は GitHub のサポートに頼むか、リポジトリを作り直す。

### 7-2. 本番での連打対策の確認（監査 N-2）

バインディング（`TOKEN_LIMITER`）の設定が漏れていると、Worker は制限なしで黙って通す（制限の仕組みが使えないときは通す作りのため）。デプロイのあと、次を確かめる:

1. **設定されていること（回数に頼らない確認）:** `npm run deploy` の最後の `wrangler deploy` の出力で、バインディングの一覧に次の行があること（wrangler 4.169.1 の `wrangler deploy --dry-run` で表示を確かめた。2026-12-07）:
   ```
   Your Worker has access to the following bindings:
   Binding                                  Resource
   env.TOKEN_LIMITER (30 requests/60s)      Rate Limit
   ```
2. **実際に止まること:** 同じ接続元から、キーを付けずに `POST https://vertalingo.com/api/elevenlabs/token` を、**間をあけずに 300 回まで**送る。キーがないので ElevenLabs は呼ばれず、Worker のリクエストが数百件増えるだけ。
   - **1 分以内に送り切ること。** 制限の窓は 60 秒で、手で 1 回ずつ送るなど遅いと、窓が切り替わって 429 が出ない（効いているのに設定漏れに見える）。下のコマンドを使う。
   - Git Bash で実行する（Windows の curl でよい。最初の 429 で止まり、何回目か・掛かった秒数・`Retry-After` を表示する。Step 3 の監査の修正の監査の修正の監査 Nit-1）:
     ```sh
     URL=https://vertalingo.com/api/elevenlabs/token
     H=$(mktemp); SECONDS=0; result="300 回で 429 なし"
     for i in $(seq 1 300); do
       c=$(curl -s -o /dev/null -D "$H" -w '%{http_code}' -X POST "$URL")
       if [ "$c" = 429 ]; then result="429（$i 回目）: 効いている。$(grep -i '^retry-after' "$H" | tr -d '\r')"; break; fi
       if [ "$c" != 400 ]; then result="想定外の応答 $c（$i 回目）: 中止"; break; fi
     done
     echo "$result / ${SECONDS} 秒"; rm -f "$H"
     ```
   - 途中で Ctrl+C で止めたときは、最後の行が実行されず一時ファイル（応答ヘッダーだけ。キーは入らない）が残るので、`rm -f "$H"` を実行して消す（Step 3 の監査の修正の監査の修正の監査の修正の監査 Nit-A）。
   - 429 が出るまでは 400（`MISSING_API_KEY`）が返る。429（`RATE_LIMITED`・`Retry-After: 60`）が **1 回でも**出れば、効いている。
   - 「300 回で 429 なし」で、掛かった秒数が **60 秒以内**なら、設定漏れを疑う（1 を確かめ直す）。60 秒を超えていたら判定できないので、回線のよいところでやり直す。
   - 「想定外の応答」が 302・401・403 なら、まだ Cloudflare Access が掛かっている（Access を外してから確かめる）。
   - 「想定外の応答 000」なら、Worker まで届いていない（名前解決か接続の失敗）。カスタムドメインと DNS の設定が反映されているかを確かめてから、やり直す（同 Nit-B）。
   - 300 回の根拠: 本番の制限は拠点ごとのおおよそのもので、docs/phase2_research.md §4 の実測では枠 5 回でも最初の約 31 回（約 6 倍）がすべて通った。枠 30 回なら 180 回前後まで 429 が出ないことがありうるため、余裕を見て 300 回にした。
3. 1 分あけてから、アプリで記録を始められること。

### 7-3. workers.dev の URL（監査 N-8）

- 公開後も `workers_dev: true` のままだと、`https://meeting-translator.<サブドメイン>.workers.dev` が 2 つ目の公開の入口になる（Access を外したあと）。独自ドメインに掛けた WAF のルール（7-5）も、こちらには効かない見込み（docs/phase2_research.md §4 で未確認とした点）。
- 止めるかどうかを Step 4 で判断する。止める場合は `wrangler.jsonc` の `workers_dev` を `false` にしてデプロイする。
- **切り替える前に記録を取り出す:** Phase 1 の記録とキーは workers.dev のオリジンの localStorage・IndexedDB にあり、vertalingo.com からは見えない（オリジンが違うため）。workers.dev を止める前、または vertalingo.com に移る前に、workers.dev のアプリで **設定 → データ → 「すべて書き出す（JSON）」** をして取り出しておく。キーは vertalingo.com で入れ直す。

### 7-4. 公開日・リポジトリの公開

- `public/terms.html`・`public/privacy.html` の「制定: [公開日]」を埋める（docs/legal_drafts.md §4）。

### 7-5. WAF のレート制限ルール（任意。監査 W-3）

Workers の無料枠を守る手段の候補。Free プランでできることと、確かめられなかったことは docs/phase2_research.md §4 の表。入れる場合の候補:

- ゾーン vertalingo.com の **Security → WAF → Rate limiting rules** で 1 ルール（Free は 1 ルールまで）。
- 条件: URI Path が `/api/` で始まる。数える単位: IP（Free はこれだけ）。期間: 10 秒（Free はこれだけ）。止める時間: 10 秒（Free はこれだけ）。回数: 10 秒に 20 回など、Worker の枠（1 分 30 回）より緩くする（普通の利用を止めないため）。動作: Block（Free で選べるかは未確認。画面で確かめる）。
- 入れたら、本番で実際に止めて、ダッシュボードの Workers のリクエスト数が増えないかを見る（WAF が Worker より先に動くことは、公式の記載では確かめられていない）。
- 画面の名前は 2026-12-07 時点の公式ドキュメント（https://developers.cloudflare.com/waf/rate-limiting-rules/）によるもので、ダッシュボードでは確かめていない。
