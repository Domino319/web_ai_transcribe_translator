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

- 表示される `https://meeting-translator.<サブドメイン>.workers.dev` が公開 URL。（Phase 1 の時点。Phase 2 / Step 4 で `workers_dev: false` にしたので、公開 URL は vertalingo.com: §7-3・§8）
- `wrangler.jsonc` の設定:
  - `workers_dev: true`: workers.dev で公開する。（Phase 1 の時点の設定。Phase 2 / Step 4 で `workers_dev: false` にした。公開の入口は vertalingo.com: §7-3・§8）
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

Step 4 の手順を作るときに入れる項目。ここに書いた設定は、まだしていない。公開の手順そのものは §8。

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
   - 「300 回で 429 なし」で、掛かった秒数が **60 秒以内**なら、設定漏れを疑う。8-4 で wrangler の出力から写して保存したもの（例: `~/vertalingo-deploy-output.txt`）で、§7-2 の 1 の行を見直す。見当たらなければ `wrangler.jsonc` の `ratelimits` を確かめて直し、§8-10 の 2 の手順で出し直す（`npx wrangler deploy --dry-run` でもバインディングの一覧は出るが、これは設定ファイルの確認で、デプロイ済みの Worker の確認ではない。Step 4 の修正の監査 W-b）。60 秒を超えていたら判定できないので、回線のよいところでやり直す。
   - 「想定外の応答」が 302・401・403 なら、まだ Cloudflare Access が掛かっている（Access を外してから確かめる）。
   - 「想定外の応答 000」なら、応答を受け取れていない見込み（名前解決・接続・TLS の失敗など。タイムアウトでも出る。独自ドメインを作った直後で、証明書がまだできていない場合など）。原因を見るには `curl -sS -o /dev/null -X POST "$URL"` を 1 回実行する（エラーの内容が出る。上のスクリプトと同じ窓で実行する。別の窓では `$URL` が空になる。Step 4 の修正の監査 N-a）。カスタムドメインと DNS・証明書の設定が反映されているかを確かめてから、やり直す（同 Nit-B・Step 4 の監査 N-4）。
   - 300 回の根拠: 本番の制限は拠点ごとのおおよそのもので、docs/phase2_research.md §4 の実測では枠 5 回でも最初の約 31 回（約 6 倍）がすべて通った。枠 30 回なら 180 回前後まで 429 が出ないことがありうるため、余裕を見て 300 回にした。
3. 1 分あけてから、アプリで記録を始められること。

結果（2026-12-08、8-7 のあと。Claude が実行）: 上のコマンドは 1 回 約 0.45 秒で、300 回に 137 秒かかり判定できなかった。同じ接続元から 10 本並べて送り直した（`seq 1 300 | xargs -P 10 -I{} curl -s -o /dev/null -w '%{http_code}
' -X POST "$URL" | sort | uniq -c`）。17 秒で 400 が 237 回、429 が 63 回。続く 1 回も 429・`Retry-After: 60`。連打対策は効いている。回線が遅いときは、この並べて送る形を使う。

### 7-3. workers.dev の URL（監査 N-8）

- 公開後も `workers_dev: true` のままだと、`https://meeting-translator.<サブドメイン>.workers.dev` が 2 つ目の公開の入口になる（Access を外したあと）。独自ドメインに掛けた WAF のルール（7-5）も、こちらには効かない見込み（docs/phase2_research.md §4 で未確認とした点）。
- **止めると決めた（2026-12-07）。** `wrangler.jsonc` の `workers_dev` を `false` にした（効くのは次のデプロイから）。手順は §8。
- **切り替える前に記録を取り出す:** Phase 1 の記録とキーは workers.dev のオリジンの localStorage・IndexedDB にあり、vertalingo.com からは見えない（オリジンが違うため）。workers.dev を止める前に取り出しておく。Phase 1 の画面には「すべて書き出す」がないので、履歴から会議を 1 つずつ JSON で書き出す（§8-2）。キーは vertalingo.com で入れ直す。

### 7-4. 公開日・リポジトリの公開

- `public/terms.html`・`public/privacy.html` の「制定: [公開日]」を埋める（docs/legal_drafts.md §4）。手順は §8-3。リポジトリはアプリと同じ日に公開する（§8-6）。

### 7-5. WAF のレート制限ルール（任意。監査 W-3）

**今は入れないと決めた（2026-12-07）。** 乱用が見えたら、ここの手順で足す。Workers の無料枠を守る手段の候補。Free プランでできることと、確かめられなかったことは docs/phase2_research.md §4 の表。入れる場合の候補:

- ゾーン vertalingo.com の **Security → WAF → Rate limiting rules** で 1 ルール（Free は 1 ルールまで）。
- 条件: URI Path が `/api/` で始まる。数える単位: IP（Free はこれだけ）。期間: 10 秒（Free はこれだけ）。止める時間: 10 秒（Free はこれだけ）。回数: 10 秒に 20 回など、Worker の枠（1 分 30 回）より緩くする（普通の利用を止めないため）。動作: Block（Free で選べるかは未確認。画面で確かめる）。
- 入れたら、本番で実際に止めて、ダッシュボードの Workers のリクエスト数が増えないかを見る（WAF が Worker より先に動くことは、公式の記載では確かめられていない）。
- 画面の名前は 2026-12-07 時点の公式ドキュメント（https://developers.cloudflare.com/waf/rate-limiting-rules/）によるもので、ダッシュボードでは確かめていない。

## 8. Phase 2 / Step 4: 公開の手順（2026-12-07 作成。まだ実行していない）

上から順に進める。各手順の「確かめる」が通らなければ、先に進まない（戻し方は 8-10）。

### 8-0. 決めたこと（2026-12-07）

| 項目 | 決定 |
|---|---|
| workers.dev の URL | **止める**（`wrangler.jsonc` の `workers_dev: false`。公開の入口を vertalingo.com の 1 つにする）。§7-3 |
| WAF のレート制限ルール | **今は入れない**。乱用が見えたら §7-5 の手順で足す |
| リポジトリの公開 | **アプリと同じ日**。リポジトリを先に公開し、そのあと Access を外す（規約・ポリシーの問い合わせ先の Issues が、公開の時点で開けるようにする） |
| Worker | 今の `meeting-translator` をそのまま使う（新しい Worker は作らない） |

### 8-1. 始める前の条件（すべて満たすこと）

1. Phase 1 の本番での確認（§4）: 1〜3 は確認済み（2026-12-08）。4（翻訳）と 5（CSP の違反）は、Phase 2 のコードに対して 8-5 の 3・4 で確かめる。
2. 商標の確認（J-PlatPat・USPTO・EUIPO）が済み、Vertalingo の名前で問題がない（2026-12-08 に済み: J-PlatPat・EUIPO は 0 件、USPTO はウェブ検索での簡易確認。結果は docs/phase2_research.md §1）。
3. docs/legal_drafts.md §4 の専門家（または雛形サービス）の確認（利用規約の第 8 条と第 11 条）: 2026-12-08 に、確認せずに公開すると決めた（理由は docs/legal_drafts.md §4）。
4. Phase 2 の Step 1〜4 の監査が通り、人間が master への取り込みと公開の日を承認している。公開の日は 8-3〜8-8 を実行する日にする（規約の「制定」の日付になる）。

### 8-2. Phase 1 の記録を書き出す（人間）

2026-12-08: 残したい記録はないので、書き出さないと人間が決めた（この節は飛ばす）。

8-4 のデプロイで workers.dev の URL が止まると、そこに残っている記録（IndexedDB）とキー（localStorage）は開けなくなる（vertalingo.com とはオリジンが違うため、移らない）。データは消えないが、workers.dev を再び有効にしない限り読めない。

1. 今の workers.dev のアプリ（Access でログイン）で **履歴** を開き、残したい会議を 1 つずつ **JSON**（必要なら **MD** も）で書き出す。Phase 1 の画面には、まとめて書き出す機能はない。
2. ElevenLabs・Anthropic のキーは、vertalingo.com で入れ直す（キーの値は手元のパスワード管理などから。画面からは読み出せない）。

### 8-3. 公開日を入れて master に取り込む（Builder）

1. phase2 で `public/terms.html`・`public/privacy.html` の「制定: [公開日]」を公開の日（例: 2026年12月20日）にする。docs/legal_drafts.md §4 のチェックを付ける。
2. `npm run typecheck`・`npm test`・`npm run build`・`npm run scan:secrets` を通してコミットする。
3. `git checkout master && git merge --ff-only phase2 && git push origin master`（リポジトリはまだ非公開）。

確かめる: `git grep -n "\[公開日\]" master -- public` が何も出さない。

### 8-4. デプロイする（Access は掛けたまま）

```sh
npm run deploy      # master でだけ動く（§1）
```

- `| tee` やリダイレクト（`>`）を付けない。標準出力が端末でないと、wrangler は対話できないと判断し、独自ドメインの DNS のレコードの上書きなどの確認を出さずに「はい」で進む（wrangler 4.169.1 の cli.js 60518〜60520 行。Step 4 の修正の修正の監査 W-α、修正の修正の修正の修正の修正の監査 Nit-β）。出力は下の「確かめる」の 3 つ目の形で残す。
- 環境変数 `CI` などを入れずに実行する。入っていると、端末で実行しても確認を出さずに「はい」になる（cli.js の `confirm()` は `isNonInteractiveOrCI()`＝`!isInteractive() || isCI` が真なら fallbackValue の true を返す。wrangler 4.169.1 の cli.js 18375・35919〜35923 行。Step 4 の修正の修正の修正の監査 Nit-c、修正の修正の修正の修正の監査 Nit-2）。

確かめる:
- wrangler の出力に `vertalingo.com (custom domain)` が出て、`workers.dev` の URL が出ない。
  - 独自ドメインは、デプロイのときに Cloudflare が DNS のレコードと証明書を作る。wrangler は次の 2 つのときに、この順で、上書きしてよいかを尋ねる（wrangler 4.169.1 の cli.js 60522〜60538 行。Step 4 の修正の修正の修正の監査 Nit-b、修正の修正の修正の修正の監査 Nit-1・Nit-4、修正の修正の修正の修正の修正の監査 Nit-α）。
    - ほかの Worker がそのドメインを使っている: 「Custom Domains already exist for these domains: …」
    - 同じ名前にほかのレコード（CNAME など）がある: 「You already have DNS records that conflict …」
  - どちらも **n（いいえ）** と答えて止める。ほかの Worker なら **Workers & Pages** で、レコードならゾーン vertalingo.com の **DNS** で、何が衝突しているかを確かめる。要らなければ外してからやり直す。
  - n で止めても、Worker の新しいコードと workers.dev の停止はもう反映されている。wrangler はコードを上げてから、workers.dev の設定→独自ドメインの順に進み、n では独自ドメインだけが飛ばされる（wrangler 4.169.1 の cli.js 70784・60898・60956 行、飛ばすのは 60528・60536 行から 60511〜60517 行。Step 4 の修正の修正の修正の監査 Nit-a、修正の修正の修正の修正の監査 Nit-2）。vertalingo.com はまだつながっていないので、片付けたらすぐ `npm run deploy` をやり直す。
- ログインしていないブラウザ（シークレットウィンドウ）で `https://vertalingo.com` を開くと、Cloudflare Access のログイン画面になる。Worker 単位の Access は、Worker の独自ドメイン・workers.dev・プレビューをまとめて守る（Cloudflare docs）。
  - ログインなしで開けた場合: 開けるのは公開予定の画面とトークンの中継だけで、自分の費用や情報には届かない（§1 と同じ理由）。そのまま 8-5〜8-7 を同じ日に済ませる。
- wrangler の出力のバインディングの一覧に `env.TOKEN_LIMITER (30 requests/60s)` の行がある（§7-2 の 1。ここで見る）。
  - デプロイが終わったら、画面に出たバインディングの一覧（`Your Worker has access to the following bindings:` から一覧の終わりまで。`env.TOKEN_LIMITER …` の次の `env.ASSETS` の行も含める。Step 4 の修正の修正の修正の監査 Nit-d）と、`vertalingo.com (custom domain)` の行をコピーし、リポジトリの外のテキストファイル（例: ホームフォルダの `vertalingo-deploy-output.txt`。Git に入らない）に貼って保存する。8-7 で連打対策が効かないときに見直すため。中身はバインディングの一覧と URL で、この Worker にはシークレットがないためキーは入らない（念のため貼ったものを見て確かめる）。（Step 4 の修正の監査 W-b・修正の修正の監査 W-α）
- workers.dev の URL でアプリが開かない（`workers_dev: false` で再デプロイすると無効になる。返る応答はドキュメントに書かれていないので、アプリが出ないことだけを確かめる）。

出典: [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)、[workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)、[Cloudflare Access（Workers）](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

### 8-5. Access 越しに本番を確かめる（人間）

`https://vertalingo.com` にログインして:
1. キーが未設定なので、ようこそ画面が出る。デモが再生できる。
2. キーの設定パネルで ElevenLabs のキーを入れ、短い会議（またはブラウザで流した音声）で文字起こしが動く。
3. 翻訳 ON（Anthropic のキー）で訳文が出る（§4-4 を兼ねる）。
4. 開発者ツールのコンソールに CSP の違反が出ていない（§4-5 を兼ねる）。
5. 利用規約・プライバシーポリシーが開き、「制定」の日付が入っている。

注（2026-12-08、8-5 の 4 で見つけた）: Cloudflare は、プロキシするゾーンに Web Analytics の自動設定で `static.cloudflareinsights.com/beacon.min.js` を差し込む（新しいゾーンでは最初から有効。Speed の RUM が Disabled でも、Web Analytics のサイトの一覧になくても差し込まれる）。CSP が止めるので送信はされないが、コンソールに CSP の違反が出る。止め方: アカウントの **Observability → Web Analytics → Add a site** でゾーンを足し、**Manage site** の RUM を **Disable** にして **Update**。vertalingo.com と vertalingo.app の両方で行う。出典: [Web Analytics FAQ](https://developers.cloudflare.com/web-analytics/faq/)（自動設定はゾーンの全ページに差し込む。`Cache-Control: no-transform` を付けた応答は書き換えない）。

### 8-6. リポジトリを公開する（人間）

2026-12-08 に済み: §7-1 の点検（秘密情報なし・GitHub 側だけの参照なし）。master に取り込み済みの古いブランチ 2 つを GitHub から消し、`gh repo edit --visibility public` で公開（ユーザーの承認のうえで Claude が実行）。Issues は有効、リポジトリと Issues はログインなしで 200。

1. §7-1 の点検をする（`npm run scan:secrets`・GitHub 側にしかない参照）。
2. GitHub のリポジトリの **Settings → General → Danger Zone → Change repository visibility** で Public にする。
3. **Settings → General → Features** で **Issues** が有効になっている。

確かめる: ログインしていないブラウザで、README と、規約・ポリシー・README の Issues のリンク先（`https://github.com/Domino319/web_ai_transcribe_translator/issues`）が開ける。

- 公開すると、非公開に戻しても、その間に作られた複製（fork・クローン・検索エンジンのキャッシュ）は消せない。実質的に取り消せない操作として扱う。

出典: [Setting repository visibility](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/managing-repository-settings/setting-repository-visibility)（画面の名前は出典で確かめる）

### 8-7. Access を外す（人間。ここで一般公開になる）

2026-12-08 に済み: 1 は Worker の Access の編集画面の **Remove Worker-specific Access**。2 は、そのあと Zero Trust → Access → Applications にアプリは残っていなかった。確かめる: ログインなしで 200・タイトル Vertalingo・`/api/health` が `{"ok":true}`・解析のスクリプトなし・§7-2 の 2（下の結果）。

1. **Workers & Pages** → `meeting-translator` → **Access** タブで、この Worker の Access のルールを無効にする。
2. **Zero Trust → Access → Applications** で、この Worker を守っていたアプリを消す（ルールの無効化とアプリの削除は別の操作として書かれている）。出典（Cloudflare Access（Workers）の Disable Access）は、Worker を守るアプリを消すことは書いているが、どの画面で消すかは書いていない（Zero Trust → Access → Applications の道筋は、ホスト名単位のアプリを作る説明にしか出てこない）。そのため、Worker 単位のアプリがこの一覧に出るかは画面で確かめる（Step 4 の修正の監査 N-b）。
3. **Workers & Pages** の一覧で **Protect all Workers**（アカウント全体の Access）が有効になっていない。Worker 単位の Access を外すと、アカウント全体の Access が下から現れることがある（Cloudflare docs）。

確かめる（エージェントにもできる）:
- ログインしていないブラウザで `https://vertalingo.com` が開き、ようこそ画面が出る。
- `curl -s https://vertalingo.com/api/health` が `{"ok":true}` を返す。
- §7-2 の 2 の連打対策の確認（§7-2 の 1 は 8-4 で確かめた）。

出典: [Cloudflare Access（Workers）の Disable Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

### 8-8. vertalingo.app を vertalingo.com へ転送する（人間）

2026-12-08 に済み: DNS（AAAA `@`・`www` → `100::`、Proxied）と Redirect Rules 2 つ（`app-to-com`・`www-app-to-com`）。保存のとき「This rule may not apply to your traffic（http が proxied でない）」と出るが、`http*://` の「http」をホスト名と取り違えた警告なので **Ignore and deploy rule anyway** で進める（Create a new proxied DNS record は選ばない）。確かめる: 4 通り（https・www とクエリ・http・パスと複数のクエリ）とも 301 で vertalingo.com の同じパスとクエリへ。

ゾーン vertalingo.app で:
1. **DNS** に、行き先のないプロキシ用のレコードを 2 つ作る: 名前 `@` と `www`、種類 `AAAA`、内容 `100::`、**Proxied**（オレンジの雲）。転送のルールは、プロキシされたレコードがないと動かない。
2. **Rules → Redirect Rules（Single Redirects）** でルールを 2 つ作る（Free は 1 ゾーン 10 ルールまで）:

   | 受ける URL（ワイルドカード） | 転送先 | 状態コード | クエリ文字列 |
   |---|---|---|---|
   | `http*://vertalingo.app/*` | `https://vertalingo.com/${2}` | 301 | 保持する（Preserve query string） |
   | `http*://www.vertalingo.app/*` | `https://vertalingo.com/${2}` | 301 | 保持する |

   `${1}` は 1 つ目の `*`（`s` か空）、`${2}` は 2 つ目の `*`（パス）。

確かめる（エージェントにもできる。301 はブラウザに記憶されるので、先に curl で見る）:
```sh
curl -sI https://vertalingo.app/terms.html | grep -i '^location'       # https://vertalingo.com/terms.html
curl -sI "https://www.vertalingo.app/?a=1" | grep -i '^location'       # https://vertalingo.com/?a=1
```

- 何も出ないときは、grep を付けずに `curl -sSI https://vertalingo.app/terms.html` を 1 回実行する（上のコマンドは `-s` でエラーの文が消えるため。`-S` を足すとエラーの文が出る。Step 4 の監査 N-4・Step 4 の修正の監査 W-a）。
  - curl のエラーが出たら、番号で見分ける（意味は [curl の man page の EXIT CODES](https://curl.se/docs/manpage.html)。Step 4 の修正の修正の監査 Nit-2）:
    - `curl: (35)`（SSL connect error）・`curl: (60)`（証明書を確かめられない）: vertalingo.app の証明書がまだできていない見込み。時間をおいてやり直す。
    - `curl: (6)`（Could not resolve host）: DNS のレコードがない見込み。8-8 の 1 のレコードを見直す。
    - `curl: (7)`（Failed to connect to host）・`curl: (28)`（Operation timeout）: 回線か、8-8 の 1 のプロキシ用のレコード（Proxied になっているか）を見直す。
  - 応答（`HTTP/…` の行）が出て `location` がなければ、Redirect Rules の設定（受ける URL・転送先・状態コード）とプロキシ用の DNS のレコードを見直す。

- `www.vertalingo.com` は作らない（今は開けない。必要になったら同じ形で転送を足す）。

出典: [Redirect all requests to a different hostname](https://developers.cloudflare.com/rules/url-forwarding/examples/redirect-all-different-hostname/)、[Redirects](https://developers.cloudflare.com/rules/url-forwarding/)、プロキシ用のレコードの内容は [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)

### 8-9. 公開のあとの確認

2026-12-08（エージェントの分は済み）: セキュリティヘッダーは `public/_headers` の 5 つがすべて付いている（`/terms.html` は `/terms` への 307）。`E2E_APP=https://vertalingo.com/` で tests/e2e の 6 本がすべて ALL PASS。人間の分（ログインなしでの自分のマイク・会議アプリ、スマートフォン）は未。

エージェントがする（curl・ヘッドレスブラウザ。キーは使わない）:
- `https://vertalingo.com` の応答に CSP などのセキュリティヘッダー（§5）が付いている。
- ヘッドレスブラウザで、ようこそ画面・デモの再生・キーの設定パネル（紹介リンク・PR 表記・帰属表示）・規約・ポリシーが表示され、コンソールにエラーがない。
- 8-7 と 8-8 の「確かめる」。

人間がする:
- 自分のマイクと実際の会議アプリの音声で記録できる（8-5 と同じ確認を、ログインなしで）。
- スマートフォンで開き、記録できない旨の表示と、閲覧・書き出しだけになっている。

### 8-10. 問題が起きたとき（ロールバック）

上から順に検討する。

1. **閉じる（いちばん早い）:** §2-A の手順で Access を掛け直す。新しい人は開けなくなり、すでに使っている人のデータ（そのブラウザの IndexedDB）はそのまま残る。リポジトリの公開と .app の転送は、そのままでよい。
2. **Phase 2 の上で直す:** 直したものを phase2 → master に取り込み、`npm run deploy` する（§6-3 の C）。8-4 の 2 つの注意（`| tee` などを付けない、`CI` などを入れない）を守る（Step 4 の修正の修正の修正の修正の監査 Nit-3）。出し直したら、その出力でも §7-2 の 1 の行（`env.TOKEN_LIMITER (30 requests/60s)`）を確かめ、8-4 の形で保存し直す（保存したものが古いままにならないように。§7-2 の 2 からここに来たときも同じ。Step 4 の修正の修正の監査 Nit-3）。
3. **前の版に戻す:** ダッシュボードの **Workers & Pages → meeting-translator → Deployments** で戻したい版の **⋯ → Rollback**、または `npx wrangler rollback`。戻せるのは直近 100 版まで。バインディングの先のリソースは変わらない（Cloudflare docs）。
   - **戻す先は Phase 2 の版に限る。** Phase 1 の版に戻すと、Phase 2 を開いたブラウザで保存と履歴が全部失敗する（§6）。Phase 1 に戻す必要があるときは、先に §6-3 のどれにするかを決める。
   - 戻しても、独自ドメインや `workers_dev` の設定がどうなるかはドキュメントに書かれていない。戻したあと、8-4 と 8-7 の「確かめる」をやり直す。
4. **.app の転送を止める:** ゾーン vertalingo.app の Redirect Rules で 2 つのルールを無効にする。
5. **独自ドメインを外す:** **Workers & Pages → meeting-translator → Settings → Domains & Routes** で vertalingo.com を消す。証明書は残るので、**SSL/TLS → Edge Certificates** で消す。`wrangler.jsonc` の `routes` も消さないと、次のデプロイでまた作られる見込み（ドキュメントには書かれていない）。

出典: [Rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)、[Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
