# Vertalingo

Web 会議の声を、話者ごとに、どの言語でもその場で文字起こしするブラウザのツールです。翻訳は任意で足せます。

- アプリ: https://vertalingo.com
- お店での接客に使う「Vertalingo 店頭通訳」（別のアプリ）: https://talk.vertalingo.com
- 文字起こしには自分の ElevenLabs の API キー（必須）を、翻訳には Anthropic の API キー（任意）を使います（BYOK）。
- 記録はブラウザの中にだけ保存し、Markdown・JSON で書き出せます。

> English summary: Vertalingo is a browser-based tool for live, multilingual meeting transcription with speaker labels, using your own ElevenLabs API key (translation via your own Anthropic key is optional). Your keys and meeting records stay in your browser; the server only relays a single-use token request and stores nothing. The source code is published for transparency only — **no license is granted (All rights reserved).**

## ゼロ知識設計（運営者のサーバーに何も残さない）

このリポジトリは、次のことを利用者が自分で確かめられるように公開しています。

| データ | 置き場所・送り先 | 確かめる場所 |
|---|---|---|
| API キー | ブラウザの localStorage にだけ保存 | `src/settings/` |
| 会議の記録 | ブラウザの IndexedDB にだけ保存 | `src/storage/indexedDbSessionRepository.ts` |
| 会議の音声 | ブラウザから ElevenLabs に直接（WebSocket） | `src/stt/elevenLabsScribeAdapter.ts` |
| 文字起こしした文（翻訳を使うとき） | ブラウザから Anthropic か Google（選んだほう）に直接 | `src/translation/anthropicClient.ts`・`geminiClient.ts` |
| ElevenLabs のキー（一時トークンの発行のときだけ） | 運営者の Cloudflare Worker を通って ElevenLabs へ。保存・ログ出力はしない | `src/worker/index.ts` |

- サーバー（Cloudflare Workers）がするのは、ElevenLabs の単回利用トークンの発行の中継だけです。データベース（D1・KV・R2・Durable Objects）は使っていません（`wrangler.jsonc`）。
- Workers Logs は切っています（`wrangler.jsonc` の `observability`）。
- この中継を使って ElevenLabs に要求を大量に送られないよう、トークンの発行の回数を接続元の IP ごとに制限しています。キーは制限に使いません。
- ブラウザが送れる先は、CSP で自分のサーバー・ElevenLabs・Anthropic だけに絞っています（`public/_headers`）。
- アクセス解析・広告の Cookie・トラッキングは使っていません。
- 詳しくは[プライバシーポリシー](https://vertalingo.com/privacy)を見てください。

## ライセンス

**ライセンスは付与していません（All rights reserved）。** ソースコードは、上のことを確かめられるように公開しているだけです。複製・改変・再配布・同じ種類のサービスとしての提供には、運営者の許可が必要です。

## 開発（運営者向けのメモ）

```sh
npm install
npm run typecheck      # 型チェック
npm test               # 模擬テスト
npm run build          # 画面のビルド（dist/）
npx wrangler dev       # ローカルで Worker と画面を動かす
npm run test:e2e       # ヘッドレスの Chrome での確認（wrangler dev を起動してから。E2E_APP で URL を指定できる）
npm run scan:secrets   # すべてのコミットにキー・個人のメールアドレスがないかを調べる
```

設計の決まりは `CLAUDE.md`、API の仕様は `docs/api_spec_verified.md` にあります。

## アフィリエイトについて

作者は ElevenLabs の独立したアフィリエイトです。アプリの中の、PR 表記のある紹介リンクから登録・購入があると、作者が報酬を受け取ることがあります。

ElevenLabs and the ElevenLabs logo are registered trademarks or trademarks of ElevenLabs, Inc. Used with permission. Vertalingo is not sponsored by, endorsed by, or affiliated with ElevenLabs except as an independent participant in the ElevenLabs Creator Affiliate Program.

## お問い合わせ

[Issues](https://github.com/Domino319/web_ai_transcribe_translator/issues) へどうぞ。Issues は誰でも読めるため、API キーや会議の内容は書かないでください。
