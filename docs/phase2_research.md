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
- **再確認（2026-12-08、ウェブ検索での簡易確認）:** 「Vertalingo」「ヴェルタリンゴ」で、同じ名前の製品・商標は見つからず。VERLINGO（米国 99131267）は、集計サイトの 1 つ（trademarkdir.com）では 2025-12-02 に登録（No. 8048123）、対象は AI の音声応答エージェントの SaaS（電話・ウェブ）。Justia は出願中のままで、内容も食い違う。公式の登録簿では未確認。違いは「ta」の 1 音節で、「-lingo」はほかの商標にも多い語尾。J-PlatPat と EUIPO は検索画面が動的で、ウェブ検索からは引けないため、未確認のまま。
- **J-PlatPat（2026-12-08、人間が確認）:** 出願・登録情報で、商標(検索用)「VERTALINGO」が 0 件、称呼(類似検索)「ベルタリンゴ」も 0 件。日本では問題なし。
- **EUIPO（2026-12-08、人間が確認）:** eSearch plus で「VERTALINGO」が Trade marks 0 件。EU でも問題なし。**商標の確認はこれで済みとする**（米国の VERLINGO は上のとおり、混同のおそれは低いと判断して受け入れる）。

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
  - 試験用の Free アカウントは、ほかのテスト（Free プランでの動作確認など）に使うため残す（2026-12-06、ユーザーの判断）。キーのファイル（tests/real/keys/el_key_free.txt）は削除済み。使うときはキーを作り直すかローテーションする。このアカウントで自分の紹介リンクを使わないこと（アフィリエイト規約の自己紹介の禁止）。

---

## 4. トークン中継の連打対策（Cloudflare Workers）

出典: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ 、 https://developers.cloudflare.com/workers/platform/pricing/ 、 https://developers.cloudflare.com/workers/platform/limits/ 、 https://developers.cloudflare.com/changelog/2025-09-19-ratelimit-workers-ga/

- Workers の Rate Limiting バインディングは 2025-09 に正式提供（GA）。
- 設定（wrangler.jsonc）: `"ratelimits": [{ "name": "TOKEN_LIMITER", "namespace_id": "1001", "simple": { "limit": 30, "period": 60 } }]`（Step 3 の監査 W-1 で 10 → 30 に変更。理由は下の「既知の制限」）。`period` は 10 か 60 秒だけ。Wrangler 4.36.0 以上が必要（今は 4.169.1）。
- 使い方: `const { success } = await env.TOKEN_LIMITER.limit({ key })`。キーごと・Cloudflare の拠点ごとの**おおよその**制限。厳密にしたいなら Durable Objects。
- **Free プランで使えるか・課金されるかは、どのページにも書かれていない。** → 実際に試した（下）。
- **実測（2026-12-06）: Free プランで動いた。** 試験用の Worker（`rl-probe-tmp`、`limit: 5, period: 60`、key は固定）をデプロイし、続けて 53 回送った。デプロイはエラーなく通った。
  - 最初の約 31 回はすべて 200。そのあと 429 と 200 が混ざった（約 1/3 が 429）。
  - **効き方はかなり緩い。** 設定の「1 分 5 回」より何倍も通る。公式の「おおよそ（approximate）」「拠点ごと」のとおりで、連打をきっちり止める道具ではなく、大量の連打を減らす道具と考える。
  - 試験用の Worker は試したあとに削除した（削除後は 404）。
  - 料金の請求が出るかは、ダッシュボードの請求画面を後日確認する（利用者の作業）。
  - → Phase 2 では IP ごとに使う。当初は「1 分 10 回」にしたが、Step 3 の監査（W-1）で「1 分 30 回」に変えた（下の「既知の制限」）。厳密さが必要になったら Durable Objects か WAF のルールを検討する。
- 制限の単位（`key`）: 接続元の IP（`CF-Connecting-IP`）。

### 目的（Step 3 の監査 W-1 で直した）
- **この制限で減らせるのは、中継を使って上流（ElevenLabs）に要求を大量に送ること**（他人のキーが使えるかを総当たりで試す、など）。制限に当たった要求は ElevenLabs に届かない。
- **Workers の無料枠（1 日 10 万リクエスト、アカウント全体で共有）は、この制限では守れない。** 429 を返した要求も Worker が動いた 1 リクエストとして数えられる（公式: "Only requests that hit a Worker will count against your limits and your bill."。429 を返すのは Worker 自身）。また `/api/health` や静的ファイルは制限していない。
- このアプリのキーは利用者のもので、トークン発行は利用者自身のキーで行う。他人に連打されても利用者のお金は減らない。

### 既知の制限（Step 3 の監査 W-1・N-3）
- **共有 IP では止まりうる。** 会社の NAT・VPN・学校・携帯回線の CGNAT では、同じ IP の全員で 1 分 30 回の枠を分け合う。1 人でも、無音で切れるたびに接続し直すので、1 分に最大 4 回ほど発行する。つまり同じ IP から同時に 8 人ほどが記録すると当たりうる。
  - 当たると画面は待って再試行する（RATE_LIMITED は致命的にしない）。ただし 8 回続けて失敗すると記録が止まる（`src/stt/scribeConnection.ts` の `MAX_CONSECUTIVE_FAILURES`）。
  - Cloudflare の制限は拠点ごとのおおよそのもので、実測でも設定より多く通った（上）。そのため実際に当たる人数はもっと多い見込みだが、確かめてはいない。
  - 問い合わせ（Issues）で報告があったら、枠を広げるか、制限の単位を見直す。
- **IPv6 では、割り当てられた範囲（/64 など）の中でアドレスを変えると、別の枠として数えられ、回避できる。** 今は IP をそのまま key にしている（範囲でまとめていない）。
- 多数の IP からの要求は防げない。

### WAF のレート制限ルール（Step 3 の監査 W-3 で調査。確認日 2026-12-07）
Workers の無料枠を守る手段の候補として、Cloudflare の WAF のレート制限ルール（ゾーン＝vertalingo.com に掛けるルール）を公式ドキュメントで調べた。**ダッシュボードの設定はしていない**（Step 4 の手順の候補として docs/deploy_and_access.md §7 に書いた）。

出典: https://developers.cloudflare.com/waf/rate-limiting-rules/ （プランごとの表）、 https://developers.cloudflare.com/waf/rate-limiting-rules/parameters/ 、 https://developers.cloudflare.com/workers/platform/pricing/ 、 https://developers.cloudflare.com/workers/platform/limits/ 、 https://developers.cloudflare.com/waf/feature-interoperability/ 、 https://developers.cloudflare.com/ruleset-engine/reference/phases-list/

| 項目 | Free プラン | 確かめられたか |
|---|---|---|
| 使えるか・ルールの数 | 使える。**1 ルール**（Pro 2・Business 5） | 公式の表で確認 |
| 条件に使える項目 | **Path と Verified Bot だけ**（Host・URI・Query は Pro から、Method・Source IP・User Agent は Business から） | 公式の表で確認 |
| 数える単位 | **IP だけ**（NAT を考えた数え方は Business から）。自分で数え方の式を書くことはできない | 公式の表で確認 |
| 期間（数える窓） | **10 秒だけ** | 公式の表で確認 |
| 止める時間（mitigation timeout） | **10 秒だけ** | 公式の表で確認 |
| 回数 | 設定で決める（表に Free の上限の記載はない） | 上限は未確認 |
| 動作 | Block・各種 Challenge・Log が API の値として挙がっている。プランごとの動作の一覧はない。Block の応答は状態コード 400〜499（既定 429）と本文を決められる | **Free で Block が使えるかは、表に行がなく未確認** |
| 止めた要求が Worker のリクエストに数えられるか | 「Worker に届いた要求だけが数えられる」とは書かれている。**WAF で止めた要求が Worker に届かないこと（WAF が Worker より先に動くこと）は、どのページにも書かれていない** | **未確認**（WAF の各段階の順は書かれているが、Workers がどこに入るかの記載はない） |
| workers.dev の URL にも効くか | ルールはゾーンに掛ける。workers.dev について書いたページはない | **未確認**（ゾーンの外なので効かないと思われるが、推測） |

- 所見: Free の 1 ルールで「パス `/api/` で始まるもの・IP ごと・10 秒に N 回・10 秒止める」は作れる見込み。ただし「無料枠を守れるか」は、WAF が Worker より先に動き、止めた要求が数えられないことが確かめられないと言えない。Step 4 で入れる場合は、本番で実際に止めて、ダッシュボードの Workers のリクエスト数が増えないかを見て確かめる。
- workers.dev の URL を止めない場合は、そちらからの要求は WAF を通らない見込み（上の未確認の点）。docs/deploy_and_access.md §7 の workers_dev の判断と合わせて決める。→ 止めると決めた（2026-12-07。docs/deploy_and_access.md §7-3・§8）。

---

## 5. 音声を 2 系統（会議の音声とマイクを別々に送る）にする価値の実験（2026-12-06）

### 目的
今は会議の音声とマイクを 1 本に混ぜて送っている。別々の 2 本で送ると、(1) 文字起こしの精度が上がるか、(2) 要約で使える「相手側／こちら側」の区別がつくか、(3) 会議室（ヘッドホンなし）でスピーカーの音をマイクが拾い、同じ発言が二重に記録されないか、を確かめる。

### 方法
- 音声: Windows の音声合成で作った。相手側は英語の男性の声（David）5 文、こちら側は日本語の女性の声（Haruka）4 文。交互に話し、3 か所で重ねた。全体 46 秒。
- マイクの音: こちら側の声を -6dB にして、部屋の響き（0.35 秒）と小さな雑音を足した。会議室の場合は、さらに相手側の声の回り込み（40ms の遅れ・響き 0.45 秒・-9dB）を足した。
- 接続: 本物の Scribe v3 Live。設定はアプリと同じ（`diarize=true`・`multilang_mode=true`・`include_language_detection=true`・`commit_strategy=turn_prediction`）。実時間の速さで 100ms ずつ送った。キーは文字起こしだけを許可したキー。
- 採点: 正解の文と文字起こしの一致度（句読点と空白を除き、文ごとに最もよく合う部分との類似度。1.00 が完全一致）。相手側の文がマイク側にも出た数（類似度 0.6 以上）を二重記録とした。
- 「止める」方式: 相手側の音量が -45 dBFS を超えている 20ms ごとの区間と、その後 300ms は、マイク側を送らない（ほかの音で埋める）。

### 結果
| 条件 | 相手側（英語） | こちら側（日本語） | 二重記録（5 文中） |
|---|---|---|---|
| ヘッドホン・混ぜた 1 本（今の方式） | 1.00 | 0.93 | — |
| ヘッドホン・2 系統 | 1.00 | 0.94 | 0 |
| 会議室・混ぜた 1 本（今の方式） | 1.00 | 0.94 | — |
| 会議室・2 系統（対策なし） | 1.00 | 0.76 | 5（全部） |
| 会議室・2 系統＋止める（完全な無音で埋める） | 1.00 | 0.75 | 0 |
| 会議室・2 系統＋止める（-60dB の雑音で埋める） | 1.00 | 0.93 | 0 |

- **精度:** 差はなかった。こちら側の 0.93 前後は、どの条件でも「田中さん→タナカさん」「わかりました→分かりました」程度の違い。
- **相手側／こちら側の区別:** 混ぜた 1 本でも、話者の推定（speaker_0 = 相手側、speaker_1 = こちら側）が完全に分かれた。ただし今回は声も言語も違う、推定しやすい条件だった。
- **言語の判定（2 系統のはっきりした利点）:** 混ぜた 1 本では、英語と日本語が 1 つの区切り（committed transcript）にまとめられることが 3 回あり、区切り全体に 1 つの言語が付いた（英語の文を含む区切りが `ja`。「That sounds good」は `zh`）。2 系統では、どの区切りも 1 つの言語で、判定もすべて正しかった。→ 翻訳の「同じ言語なら訳さない」判定と翻訳先の選び方に効く。
- **会議室の二重記録:** 対策なしでは、相手側の 5 文すべてがマイク側にも出て、こちら側の 1 文（相手側と重なったもの）が消えた。「止める」方式で二重記録は 0 になった。
- ⚠️ **止めた区間を完全な無音（デジタルの 0）で埋めると、こちら側の最初の発言（約 6 秒の無音のあと）が丸ごと消えた。** -60dB の小さな雑音で埋めると消えなかった。実装するときは、無音を 0 で埋めず、小さな雑音（comfort noise）で埋める。
- 話者分離の話者番号は `committed_transcript_with_timestamps` の `words[].speaker_id` には入っておらず、別のメッセージ `diarized_transcript`（`segment_index`・`text`・`words[].speaker_id`）で届いた。

### 限界
- 合成音声は本物の声よりきれいで、部屋の響きも計算で作ったもの。
- 合成音声の前後に無音があるため、発言の重なりは計画より短かった。
- 各条件 1 回ずつ。**同じ言語どうし・似た声どうしの会議は試していない**（混ぜた 1 本で話者の区別を間違えやすいのはこの場合で、2 系統の価値がいちばん出るはず）。
- 費用は約 8 分ぶんの文字起こし。
- 実験のスクリプトは一時フォルダに置いた（リポジトリには入れていない）。

### 結論
- 2 系統は**対応する価値がある**。ただし理由は精度ではなく、(1) 多言語の会議で言語の判定が区切りごとに正しくなり、翻訳が正しく動くこと、(2) 相手側／こちら側が推定でなく確実に分かり、要約で使えること。
- 会議室の二重記録は「相手側が鳴っているあいだはマイクを止める（雑音で埋める）」で防げる見込みが立った。
- 優先度: Phase 2 の公開に必要な部分（名前・UX・キーの設定と紹介リンク・規約・連打対策）の次。オン・オフできる選択肢として入れ、今の 1 本の方式も残す。
- **連打対策の枠を見直す（Step 3 の監査 N-4）:** 2 系統では WebSocket が 2 本になり、トークンの発行回数が約 2 倍（1 人で 1 分に最大 8 回ほど）になる。Step 5 で、wrangler.jsonc の TOKEN_LIMITER の枠（今は 1 分 30 回）を見直す（§4 の「既知の制限」）。

## 6. 会社の Cloudflare WARP の下で動かなかった（2026-12-10・利用者の報告）

### 起きたこと
- 会社の Mac（会社の管理下の Cloudflare WARP がオン）で、本番（vertalingo.com）の**ページは開いた**が、**キーの確認も記録の開始も失敗した**。
- WARP を**一時停止すると動いた**。
- 会社の Mac なので、それ以上は試せない。帯の文言・HTTP の状態は控えていない。

### 分かること・分からないこと
- キーの確認と記録の開始は、どちらも `POST /api/elevenlabs/token`（キーを `X-ElevenLabs-Api-Key` ヘッダーで Worker に送る）を使う。ページを読み込む GET は通ったので、ドメインごとのブロックではなく、**キーを送るこの通信が止められた**と見られる。
- 原因は確かめていない。候補（どちらも会社の Zero Trust の設定で、運営者には直せない）:
  1. Gateway の情報漏えい対策（DLP）が、API キーに見える値を外へ送る通信を止めた（キーを送る瞬間だけ止まる症状と合う）。
  2. ブラウザの分離（Browser Isolation）で、新しいドメインの入力・送信が制限された。
- 連打対策（IP ごとに 1 分 30 回）は考えにくい（数えるのは vertalingo.com への要求だけ）。Worker → ElevenLabs の区間は WARP を通らない。
- 翻訳（ブラウザから Anthropic へキーを直接送る）や、記録中の ElevenLabs への WebSocket も、同じ設定で止まる見込み（未確認）。

### 対処
- トークンの発行で「接続できない」「応答が読めない」ときの文（`src/ui/strings.ts` の `token.unreachable`・`token.failed`。日本語・英語）に、会社のネットワーク・VPN・Cloudflare WARP などで止められていることがあり、切るか別のネットワークで試すよう案内を足した（CLAUDE.md §4-C-4: 次に何をするか）。
- 会社で使うには、会社の IT の担当者に vertalingo.com（と api.elevenlabs.io・api.anthropic.com）を許可してもらうしかない。
- 次に起きたら、帯の文言（HTTP の状態）を控える。どこで止められたかの手がかりになる。

### 追記（2026-12-11・利用者の報告）
- 会社の WARP の下で記録を始めると「Failed to load worklet module script: https://vertalingo.com/assets/pcmVadProcessor.worklet-….js」で失敗した。キーを送る前の、音声処理のファイル（自分のドメインの静的なファイル）の読み込みが止められている。
- 同じファイルは普通のネットワークでは 200（text/javascript）で返る。キーを含まない通信も止められているので、DLP だけでなく、ドメインの分類（新しいドメイン・未分類）やブラウザの分離による制限の可能性もある（確かめていない）。
- 対処: この失敗のときは、キーの確認への案内ではなく、ネットワークの案内を出す（src/audio/audioPipeline.ts の WorkletLoadError）。
