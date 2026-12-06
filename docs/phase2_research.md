# Phase 2 公開前の調査メモ

2026-12-06 に調べたもの。一次情報（公式ページ）を優先し、出典を付ける。商標の調査は簡易なもので、正式な調査ではない。

---

## 1. サービス名 → **Vertalingo に決定**（2026-12-06）

### Vertalingo の確認結果
- **ドメイン（RDAP の登録情報で確認。DNS だけでは「登録済みで未使用」を見分けられないため）:** vertalingo の .com / .app / .ai / .io / .dev / .net はいずれも未登録（2026-12-06 時点）。.jp は rdap.org が対応しておらず未確認。
- **同じ名前の製品:** 検索で見つからず。
- **商標（簡易）:** 完全一致の VERTALINGO は見つからず。近いもの:
  - VERLINGO — 米国で 2025-04-10 に個人が出願（第 42 類）。製品は見つからず。つづりが近いので、正式な調査で確認する。
  - VERTALI（英国の会社、第 42 類・登録済み）、VERTALO（文書ソフト） — 先頭が同じだが語が別。
  - 出典は集計サイト（Justia・gleanmark など）で、公式の登録簿ではない。**日本（J-PlatPat）と EU（EUIPO）は未確認。**
- **ほかの名前:** GitHub のユーザー名 vertalingo は未使用。npm・PyPI のパッケージ名も未使用。X のアカウント名は未確認（ログインが必要）。
- **ドメイン取得済み（2026-12-06）:** vertalingo.com と vertalingo.app（Cloudflare Registrar・期限 2027-12-06・自動更新 OFF）。登録者情報は Cloudflare の RDAP で「DATA REDACTED」（名前・住所・郵便番号）。地域の「Tokyo」だけ表示され、電話・メールは Cloudflare の窓口のもの。
- **公開前にすること:** J-PlatPat と EUIPO で「VERTALINGO」を検索（第 9 類・第 42 類）。

### 検討した候補（2026-12-06）
- 短い英語・造語（Talklog、Hearlog、Talko、Kotoa、Uttera、Captio、Tolko など）: ほぼすべてのドメインが登録済み、または似た名前の製品あり。
- Vertia: 響きはよいが、.com・.app・.ai が登録済みで、チェコの業務ソフト「VERTIA」（vertia.io）がある。
- Transly、Verto、Voxly: 同じ分野の翻訳・音声アプリがある。Dictra: 「Dictura」（音声入力と翻訳）とほぼ同じ。
- Omnilingo: 同じ名前のオープンソースの語学プロジェクト（音声を聞いて学ぶ）がある。
- Vertelingo: 使えるが、英語では e が弱くなり、つづりを間違えやすいため、Vertalingo にした。

---

## 1-旧. サービス名「Polyscript」の確認（記録として残す）

### 結果: 同じ名前の、近い分野の製品がすでにある
- **https://polyscript.app が稼働している。** ページのタイトルは「Polyscript — Dual Subtitles for YouTube, Netflix, Disney+ & Prime」。動画配信サービスに 2 言語の字幕を表示する製品で、言語・字幕という近い分野。会社名はページから読めなかった。
- https://polyscript.io も稼働している（中身は「Polyscript」という文字だけで、何の製品かは不明）。
- https://polyscript.com はドメインの販売ページ（atom.com）に転送される。売り物の可能性が高い（価格は未確認）。
- 米国の商標（Justia の集計）では、完全一致の「POLYSCRIPT」は見つからなかった。近いもの: POLYSCRIPTING（出願中）、PYSCRIPT（Anaconda, Inc.、ソフトウェアで登録済み）。
- 日本（J-PlatPat）と EU（EUIPO）は未確認。

### 判断の材料
- 商標の登録がなくても、同じ名前で近い分野の製品が先にあると、利用者が混同しやすい。検索でも先方が先に出る。先方が商標を出願すれば、こちらが名前を変えることになりかねない。
- **名前を変えるなら、公開前の今がいちばん安い。** コード・ドメイン・SNS・記事に名前が広がる前に決めたい。

### 代わりの候補（ドメインは DNS で簡単に確認しただけ。登録できるかは登録業者で確かめる）
| 候補 | .app | .com | 同じ名前の製品 |
|---|---|---|---|
| Verbalog | 未登録の可能性 | 登録済み（ページは空） | 見つからず |
| Talkline | 登録済み（接続できず） | 未確認 | 見つからず |
| Lingualog | 未登録の可能性 | 登録済み（フランス語・ドイツ語の講座サイト） | 語学の分野で使用あり |
| Polyscribe | 登録済み（Vercel） | 未確認 | 「Scribe」を含むため、規約の面からも避ける |
| polyscript.ai / .dev / getpolyscript.com | 未登録の可能性 | — | 上の polyscript.app と混同するので、取っても解決しない |

→ **ユーザーの判断待ち。** 第一候補は Verbalog（verbalog.app が空いている可能性、同じ名前の製品なし）。

出典: https://polyscript.app 、 https://polyscript.io 、 https://polyscript.com （転送先 domains.atom.com）、 https://trademarks.justia.com/889/30/polyscripting-88930554.html 、 https://www.trademarkelite.com/trademark/trademark-detail/97385206/PYSCRIPT 、 https://lingualog.com

---

## 2. ElevenLabs の Free プランと商用利用 ⚠️ 画面の説明に影響あり

出典: https://elevenlabs.io/docs/help-center/legal/can-i-publish-the-content-i-generate-on-the-platform

- 「The free plan does **not** include a commercial license and cannot be used for any commercial purpose.」（**Free プランには商用ライセンスがなく、商用の目的には使えない**）
- 「All paid plans include a commercial license, provided you're not using Beta Services.」（有料プランはすべて商用ライセンスを含む。ベータのサービスを除く）
- 「Content created outside of a paid subscription (before or after) cannot be used commercially and always requires attribution when shared non-commercially.」
- Free プランで作ったものを公開するときは、「elevenlabs.io」か「11.ai」をタイトルに入れて出どころを示すこと。
- 文字起こし（Speech to Text）について特別な扱いは書かれていない。

### 利用規約の本文
出典: https://elevenlabs.io/terms-of-use （Terms of Service (Non-EEA)、2026-10-09 更新。EEA・スイス・英国向けは https://elevenlabs.io/terms-of-use-eu で、未確認）
- 第 1 条 (c)(i): 「if you access or use our Services free of charge (such a user, a "Free User"), you may only use the Services for non-commercial purposes」（無料で使う人は、**サービスを**非商用の目的にだけ使える）
- 同 (ii): 有料プランの人は商用の目的に使える。
- 同: 「If using the Services for non-commercial purposes, a personal e-mail address must be used.」（非商用で使う場合は個人のメールアドレスを使う）
- **「商用（commercial）」の定義はない**（読めた範囲: 第 1〜11 条と第 12 条の冒頭。Service-Specific Terms・Use Policy は未確認）。文字起こしについての特別な扱いもない。
- 制限の対象は、作ったものの公開だけでなく、サービスの利用そのもの。

### アプリへの影響
- 仕事の会議の文字起こしが「商用」にあたるかは、規約からは決められない。「商売の主体として使うこと」と読むこともできるし、個人のメールアドレスの一文から「仕事で使うこと全般」と読むこともできる。
- **アプリは解釈を決めない。** 画面には規約の事実（無料プランは非商用の利用に限る）だけを書き、規約へリンクして、あてはまるかの判断は利用者に任せる（[UX 案](https://claude.ai/artifact/QRDe8ND7co3uXTAEbzvDVw) の画面 1・2・10）。
- 報酬を目的に、有料プランが必要だと誇張しない。
- はっきりさせたい場合は、アフィリエイトの担当窓口（PartnerStack 経由）に「無料プランの人が社内の会議の文字起こしに使うのは非商用にあたるか」を聞く。答えが得られたら、画面の文言をそれに合わせる。
- 個人が Free で作った記録を公開するときの出どころの表示は、このアプリの記録の書き出し（Markdown）に関わる。Phase 2 で、書き出しに出どころの一文を入れるかを検討する。

---

## 3. ElevenLabs の API キーの権限とカード登録

出典: https://elevenlabs.io/docs/api-reference/authentication 、 https://elevenlabs.io/docs/overview/administration/workspaces/api-keys

- API キーごとに、使える API の範囲（Scope restriction）、クレジットの上限、IP の許可リスト、有効期限（15 分〜30 日、既定は無期限）を設定できる。
- **権限の名前と、単回利用トークン（`/v1/single-use-token/realtime_scribe`）に必要な権限は、公式ページに書かれていない。**
- **Free プランでキーを作るのにカードの登録が要るかも、書かれていない。**
- **実測（2026-12-06）: 文字起こしだけを許可したキーで、このアプリは動く。**
  - キーの作成画面（日本語表示）: 「キーを制限」を ON にし、エンドポイントの一覧で **「スピーチtoテキスト」だけを「アクセス」**、ほかはすべて「アクセスなし」にした。名前は `vertalingo-stt-only`。期限は無期限、IP アドレスでの制限は OFF（利用者のブラウザから接続するため、ON にしない）、「漏洩時に自動無効化」は ON（既定）。
  - `POST /v1/single-use-token/realtime_scribe` → HTTP 200、トークンが返った。
  - 実音声のテスト（tests/real/stt_edge.mjs の stopMid の 3 シナリオ。キーだけ差し替え）→ ALL PASS。接続・文字起こし・保存まで通った。
  - 権限のない API は断られる: `GET /v1/user` → 401、`{"detail":{"type":"authentication_error","code":"unauthorized","message":"The API key you used is missing the permission user_read to execute this operation.","status":"missing_permissions"}}`。`GET /v1/voices` → 401。→ 権限の内部名は `user_read` のような形。
  - キーのクレジットは、キーごとではなく**アカウントの残高（と従量課金の設定）から引かれる**。キーごとに設定できるのは権限と使用量の上限だけ。
  - 注意: トークン発行の POST は、本文が空でも `Content-Length` が要る（curl で `-d ''` を付けないと 411）。Workers の `fetch` は自動で付けるので、アプリは問題ない。
- **利用者への案内（UX 案に反映済み）:** 「このアプリ用には、権限を『スピーチtoテキスト』だけにしたキーを作ると安全です」。
- **クレジットカード:** アカウントの作成でも、API キーの作成でも、クレジットカードの入力は求められない（2026-12-06、ユーザーが確認。公式ページには記載なし）。UX 案の画面 2 に「アカウントの作成と API キーの発行は無料で、クレジットカードの登録も要りません」と書いた。公開の前に、登録の流れが変わっていないか見直す。
- **キーと「キーの ID」の取り違え（2026-12-06 に実際に起きた）:** キーの一覧に出る ID（64 文字の 16 進数）をキーとして使うと、HTTP 400・`{"detail":{"type":"authentication_error","code":"invalid_api_key","status":"api_key_id_used_as_api_key","message":"API key ID used as API key - only valid API keys can be used. API keys start with 'sk_' and are shown when the key is created or rotated."}}` が返る。本物のキーは `sk_` で始まり、作成時かローテーション時にだけ表示される。→ Phase 2 のキーの設定パネルで、貼られた値が `sk_` で始まらなければ、その場で「キーの ID ではなく、作成時に表示された sk_ で始まるキーを貼ってください」と案内する。Worker でも `api_key_id_used_as_api_key` を見分けて、分かりやすいエラーにする。
- **実測（2026-12-06）: カードを登録していない Free プランのキーで、このアプリは動く。** ユーザーが新しく作った Free アカウント（カードの登録なし）のキー（`sk_` で始まる 51 文字・権限を絞ったもの）で、トークン発行 → HTTP 200。実音声のテスト（stopMid の 3 シナリオ）→ ALL PASS。使ったのは無料分のクレジットだけ。
  - このキーには `user_read` の権限がないため、API でプラン名（tier）は読めなかった（`/v1/user/subscription` → 401 `missing_permissions`）。
  - **ElevenLabs の画面（https://elevenlabs.io/app/subscription）で Free を確認した:** 「現在はFreeプランをご利用中です。」、使用済み 28 / 10,000 クレジット（テストの後）。画面には ElevenCreative / ElevenAgents / ElevenAPI のタブがあり、この表示は ElevenCreative のタブ。
  - 参考（推測）: FAQ の「10,000 クレジットで約 2.5 時間」なら 1 分 約 67 クレジット。28 クレジットは約 25 秒分で、無音を送らない（VAD）テストの実際の発話時間と矛盾しない。正確な換算は未確認。
  - 試験用の Free アカウントは、試し終わったら削除する（ユーザーの作業）。

---

## 4. トークン中継の連打対策（Cloudflare Workers）

出典: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ 、 https://developers.cloudflare.com/workers/platform/pricing/ 、 https://developers.cloudflare.com/workers/platform/limits/ 、 https://developers.cloudflare.com/changelog/2025-09-19-ratelimit-workers-ga/

- Workers の Rate Limiting バインディングは 2025-09 に正式提供（GA）。
- 設定（wrangler.jsonc）: `"ratelimits": [{ "name": "TOKEN_LIMITER", "namespace_id": "1001", "simple": { "limit": 10, "period": 60 } }]`。`period` は 10 か 60 秒だけ。Wrangler 4.36.0 以上が必要（今は 4.169.1）。
- 使い方: `const { success } = await env.TOKEN_LIMITER.limit({ key })`。キーごと・Cloudflare の拠点ごとの**おおよその**制限。厳密にしたいなら Durable Objects。
- **Free プランで使えるか・課金されるかは、どのページにも書かれていない。** → 実際に試した（下）。
- **実測（2026-12-06）: Free プランで動いた。** 試験用の Worker（`rl-probe-tmp`、`limit: 5, period: 60`、key は固定）をデプロイし、続けて 53 回送った。デプロイはエラーなく通った。
  - 最初の約 31 回はすべて 200。そのあと 429 と 200 が混ざった（約 1/3 が 429）。
  - **効き方はかなり緩い。** 設定の「1 分 5 回」より何倍も通る。公式の「おおよそ（approximate）」「拠点ごと」のとおりで、連打をきっちり止める道具ではなく、大量の連打を減らす道具と考える。
  - 試験用の Worker は試したあとに削除した（削除後は 404）。
  - 料金の請求が出るかは、ダッシュボードの請求画面を後日確認する（利用者の作業）。
  - → Phase 2 では「1 分 10 回」程度に設定し、IP ごとに使う。厳密さが必要になったら Durable Objects か WAF のルールを検討する。
- 制限の単位（`key`）の案: 接続元の IP（`CF-Connecting-IP`）。会議 1 回でトークンの発行は 1〜20 回なので、例えば「1 分 10 回」なら普通の利用に影響しない。
- 限界: 多数の IP からの攻撃は防げない。無料枠（1 日 10 万リクエスト、アカウント全体で共有）を守る最後の手段は、Cloudflare の WAF のレート制限ルール（Free プランでも 1 ルール使えるとされるが、未確認）。Phase 2 で確認する。
- このアプリのキーは利用者のもので、トークン発行は利用者自身のキーで行う。他人に連打されても利用者のお金は減らない。守る対象は、Workers の無料枠（ほかの利用者が使えなくなること）。
