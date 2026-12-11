# Phase 2 / Step 7: 話者名の変更・翻訳の追加方式の計画

2026-12-11 作成。人間の承認済み（2026-12-11。決めたことは §2）。OpenAI は、アカウントがないため後回し（2026-12-11 に人間が決定）。翻訳の契約は、あとで OpenAI を 1 つ足すだけで済む形にする。

## 1. ゴールと範囲

- **7-A 話者名の変更:** `Speaker 1` などを、会議ごとに任意の名前へ一括で変える。記録（IndexedDB）と書き出しに残す。
- **7-B 翻訳の方式を選べるようにする＋Gemini:** 翻訳の方式に Claude（今のもの）と Gemini を選べるようにする。翻訳層の契約を方式に依存しない形に広げる。
- **7-C ブラウザ内蔵翻訳:** Chrome の Translator API。キーも費用も要らない方式。対応しない環境では選べない。
- 3 回に分け、それぞれ型チェック・模擬テスト・e2e・（7-B は実 API）を通し、Gemini の監査を受けてから次へ進む。7-A → 7-B → 7-C の順（7-A は翻訳と独立で小さい。7-C は 7-B で広げた契約に乗せる）。

**変えないもの:** 文字起こし・音声・保存の流れ、partial で翻訳しないこと（§4-A-5）、翻訳が失敗しても文字起こしと保存が続くこと（§3-3）、UI の不変条件（§4 の A〜C）。Claude の翻訳の動き（2 段階・プロンプト・キャッシュ）。

## 2. 決めたこと（2026-12-11）

1. **話者名の変更の操作:** 記録の画面で話者名（`Speaker 1`）を押すと、その場で名前を入力できる。Enter で確定、Esc で取り消し、空にすると元の名前に戻る。その会議のその話者の全部の発言に効く。記録中も、履歴から開いた会議でも変えられる。デモでも変えられるが保存しない（§4-C-3）。
2. **話者名を翻訳の LLM に送らない:** 翻訳の文脈には今と同じく `speakerId` だけを送る（人の名前を外部に送る範囲を増やさない）。
3. **翻訳の方式の選び方:** 設定画面の「翻訳」に「方式: Claude / Gemini / ブラウザ内蔵（Chrome）」を足す。キーの設定パネルにも Gemini のキーの欄を足す（任意）。方式ごとに「速さ重視（仮訳のみ）／仕上げあり（2 段階）」を選ぶ。ブラウザ内蔵は仮訳のみ。
4. **Gemini のモデル（仮）:** 仮訳 `gemini-3.5-flash-lite`、仕上げ `gemini-3.8-flash`。どちらも「Stable」で無料枠がある（`gemini-4-carbon` は無料枠がない）。`gemini-3.8-flash` は 2027-01-01 に値上げ。**実装の直前に公式ページでモデル ID と料金を読み直す**（api_spec §6 の注意）。 → **2026-12-11 に変更（人間の承認済み）:** 仕上げは `gemini-4-hydrogen`（思考 LOW）。`gemini-3.8-flash` は実測 20〜41 秒で会議に使えないため（api_spec §6.6.6）。
5. **Gemini の入口:** generateContent（Interactions は 1 回の実測で 3.2 秒、generateContent は 0.55 秒。実装の前に、無料枠の上限に気をつけて 3 回ずつ測って決める）。
6. **Gemini の無料枠の注意:** 無料枠では送った内容が Google の製品の改善に使われる（公式ページの記載）。キーの設定パネルと設定画面の Gemini の欄に、時点とページへのリンクを付けて書く。プライバシーポリシー（日本語・英語）の送信先に Google（Gemini）とブラウザ内蔵翻訳を足す。
7. **CSP:** `connect-src` に `https://generativelanguage.googleapis.com` を足す（§3-8: ポリシーと同時に直す）。
8. **ブラウザ内蔵翻訳の準備:** 言語の組み合わせのモデルが未ダウンロードのとき、`Translator.create()` は利用者のクリックの中でしか呼べない。記録中に新しい言語が出てきてモデルがないときは、黄色の帯に「翻訳の準備」ボタンを出し、押したらダウンロードする（自動で何かを開かない。記録を妨げない）。
9. **OpenAI:** この Step では作らない。方式の選択肢にも出さない。2026-12-11 に、アカウントのキー（残高 $0）でキーの確かめと残高切れのエラーの形は確かめた（api_spec §6.6.7）。翻訳の成功の形は前払い（最低 $5）が要るため未了。開発者の利用は多いが、Claude・Gemini・ブラウザ内蔵で代わりが利くので、使う人から求められるまで後回しにすると人間が決めた（2026-12-11）。

## 3. 作業

### 3-1. 7-A 話者名の変更
- `contracts.ts`: `MeetingSession.speakerNames?: Record<string, string>`（speakerId → 名前）と `SessionRepository.renameSpeaker(sessionId, speakerId, name)` を足す（監査の対象）。名前は前後の空白を除き、長さに上限（例: 40 文字）。空なら消す。
- 表示: 時系列の話者名・partial の話者名・履歴の詳細・書き出し（MD）を、名前があれば名前で出す。JSON は `speakerNames` をそのまま含む（形の追加だけ）。
- 記録中の変更は、保存の書き込みの列（PendingWrite）に載せて順番を守る（Step 6.5 の addPause と同じ形）。
- 色（`speakerColorIndex`）は speakerId のまま変えない。
- 文言は `src/ui/strings.ts`（日本語・英語）。

### 3-2. 7-B 翻訳の方式と Gemini
- `contracts.ts`:
  - `TranslationProviderId = 'anthropic' | 'gemini' | 'browser'`（あとで `'openai'` を足す）。`AppSettings.translationProvider` と `ApiKeyConfig.geminiApiKey` を足す。読み込みで不正な値は `'anthropic'`（今の動き）に戻す。
  - `TranslationMode` の値（`haiku_only`・`haiku_opus`）は保存済みの設定と互換を保つため名前を変えず、意味を「仮訳のみ／仮訳→仕上げ」に広げる（コメントで明記）。
  - `SessionUsageMetrics` の `haiku*`・`opus*` も保存済みの記録と互換を保つため名前を変えず、「仮訳／仕上げの段」として数える（コメントで明記）。`estimatedCostUsd` は方式ごとの単価で足す。
  - `TranslationProviderAdapter` のコメントを方式に依存しない書き方にする。キーは呼び出しごとに渡すまま。
- 翻訳エンジン: 方式ごとにアダプターを選ぶ（記録の途中で方式を変えたら次の発言から新しい方式）。キーの有無・同じキーで直らないエラーの一時停止は、選んだ方式のキーで判定する。エラーの分類（再試行する 429・503／しない 400・403）を方式ごとに合わせる。
- `src/translation/geminiClient.ts`・`geminiTranslationProvider.ts`: fetch で直接呼ぶ（§3-2。Worker を通さない）。プロンプトは Claude と同じ内容を使い回す。エラーは `reason`（`API_KEY_INVALID` など）で分ける（400 で返るため。api_spec §6.6.1）。
- 料金: `pricing.ts` に Gemini の単価（読み直した値）。
- キーの確認: Gemini のキーの欄に「確認」（`GET /v1beta/models` など、課金されない呼び出しを実装前に確かめる）。
- 画面: ヘッダーの翻訳の表示に方式名を出す。設定画面・キーの設定パネルの変更。

### 3-3. 7-C ブラウザ内蔵翻訳
- `src/translation/browserTranslationProvider.ts`: `'Translator' in self` で有無を確かめる。言語の組み合わせごとに Translator を作って使い回す。`translateDraft` だけ（仕上げなし。用語集・文脈は使えない）。
- 原文の言語は Scribe の判定（`detectedLanguage`）を使う。`unknown` や対応外の言語は訳さず、発言に理由を付ける。
- 準備（ダウンロード）は §2 の 8。
- 費用は 0。使用量の表示は「ブラウザ内蔵（費用なし）」。
- 対応しない環境（Safari・Firefox・スマートフォン）では、方式の選択肢を disabled にして理由を示す。

## 4. 確かめること（Builder が行う）
- 型チェック・模擬テスト（新しいテストを足す）・ビルド・既存の e2e 全部。
- 7-A: 名前の変更が時系列・書き出し・再読み込み後に残る e2e。記録中に変えても発言の保存が崩れない。
- 7-B: 本物の Gemini（無料枠。呼ぶ回数を最小にする）で記録の翻訳が出る。キーが違う・上限に当たったときの帯。翻訳が失敗しても文字起こしと保存が続く（既存のテストを Gemini でも）。
- 7-C: ヘッドレス Chrome で Translator API が使えるかを確かめ、使えなければ模擬で動きを確かめて、実物の確認を人間に頼む。
- 監査: 各回の差分を Gemini（neon-medium）に、CLAUDE.md §5 のチェックリストとともに渡す。
