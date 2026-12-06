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
