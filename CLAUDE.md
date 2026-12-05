# CLAUDE.md / AGENTS.md — 開発ガードレール（Phase 1 憲法）

> **運用メモ:** Claude Code は本ファイル（`CLAUDE.md`）を自動読み込みします。Antigravity を併用する場合は、同内容で `AGENTS.md`（または `Agent.md`）をシンボリックリンク／コピーして参照させてください。

---

## 1. プロジェクト概要と唯一の正（Single Source of Truth）

- **プロダクト:** Cloudflare 上で動作する BYOK 型 Web 会議リアルタイム文字起こし・翻訳ツール
- **現在の対象フェーズ:** **Phase 1（自分専用プロトタイプ / MVP）のみ**
- **参照ドキュメント:**
  1. `docs/meeting_translator_plan.md` — 確定済み仕様書（背景・詳細要件）
  2. `src/types/contracts.ts` — 共通データ型・モジュール間インターフェース契約（**必ず準拠**）
  3. `docs/api_spec_verified.md` — Role 1（Researcher）が作成する一次情報ベースの最新 API 仕様メモ（実装前に必ず確認）

---

## 2. 厳格なスコープ境界（Phase 1 Boundary）

### IN SCOPE（Phase 1 で実装するもの）
- **音声入力:** 会議音声（`getDisplayMedia`。ブラウザ版の会議は「タブ＋タブの音声」、Zoom / Teams 等のデスクトップアプリの会議は「画面全体＋システムの音声」（Windows の Chrome / Edge のみ。macOS は非対応）のどちらでも可）＋自分のマイク音声（`getUserMedia`, `echoCancellation: true`）を **1 ストリームに合成**し、`AudioWorklet` で PCM（16kHz / 16bit / Mono）変換
- **無音カット:** クライアント側 VAD ＋ **300〜500ms プリロールバッファ**（語頭欠け防止）＋ **500〜1000ms ハングオーバー**（語尾欠け防止）、UI からの ON/OFF と感度調整
- **文字起こし（必須コア）:** Cloudflare Workers 経由で ElevenLabs 単回利用トークンを取得し、ブラウザから Scribe v3 Live（WebSocket / `diarize=true` / 多言語自動検出）へ直接接続
- **翻訳（任意アドオン）:** 翻訳 OFF / Claude Haiku 単段 / Claude Haiku → Opus 2 段階精製（短文フィルタ・ターン集約・Prompt Caching・同一言語スキップ）
- **高密度 UI:** 広画面で左右 2 カラム並列（768px 未満で 1 カラム自動切替）、3 モード表示切替、同一話者の連続発言結合、文字サイズ切替、自動スクロールロック＆新着バッジ
- **ログ永続化:** IndexedDB への会議セッション履歴の自動保存（一覧・復元・個別削除）＋ ローカルエクスポート（JSON / Markdown）
- **BYOK 設定:** API キー（ElevenLabs 必須 / Anthropic 任意）、ターゲット言語、用語集（Keyterms）・会議コンテキストを `localStorage` に保存

### OUT OF SCOPE（絶対禁止：勝手に実装しないこと）
- Phase 2 以降の機能（Chrome Built-in Translator API、OpenAI / Gemini 対応、アフィリエイト導線・LP、話者手動リネーム、多言語 UI 切替、課金機能、クラウド同期）
- Chrome 拡張機能としての構成（ElevenLabs アフィリエイト規約上、Web アプリ形態を厳守）
- タブ音声とマイク音声の 2 ストリーム分離 WebSocket 送信
- サーバー側データベース（D1 / KV / R2 等）への会話ログ・API キー保存

---

## 3. アーキテクチャ ＆ セキュリティ不変条件（Invariants）

以下の原則に 1 つでも違反する実装は **即リジェクト** とする。

1. **Zero-Knowledge（サーバー非保存）の徹底**
   - API キーはブラウザの `localStorage` のみに保存する。
   - Cloudflare Workers は ElevenLabs 単回利用トークン発行の中継のみを担当し、ステートレスに処理する。**API キーやユーザー入力を `console.log` を含む一切のログ・ストレージに出力・保存してはならない。**
2. **Anthropic API のブラウザ直接通信**
   - Claude へのリクエストは Workers を経由させず、ブラウザから `anthropic-dangerous-direct-browser-access: true` ヘッダー付きで直接送信する。
3. **文字起こし層と翻訳層の完全疎結合**
   - Anthropic API キーが未設定、または翻訳 OFF でも、ElevenLabs 単体で文字起こし・表示・IndexedDB 保存・エクスポートが完全に動作しなければならない。
   - 翻訳 API の通信エラー・レート制限・残高不足が発生しても、**文字起こしストリームと IndexedDB 保存を絶対に停止させてはならない**（UI 上部の警告バナー表示のみで継続）。
4. **API 仕様の推測・捏造禁止（No Hallucination）**
   - ElevenLabs Scribe v3 Live の WebSocket URL・クエリパラメータ・イベント JSON 構造・トークン発行エンドポイント、および Anthropic の最新 Haiku / Opus モデル ID・Prompt Caching 構文は、記憶や推測で書かず、必ず `docs/api_spec_verified.md` に基づいて実装する。
5. **型契約の厳守**
   - モジュール境界の受け渡しには必ず `src/types/contracts.ts` を使用する。`any` 型の使用を禁止する。

---

## 4. UI / UX 不変条件（UI Invariants）

エージェントの独自判断で以下を変更・簡略化してはならない。

1. **吹き出しチャット UI の禁止**
   - 余白を浪費するチャットバブル型 UI は禁止。議事録型の高密度グリッド／リストレイアウトにする。
2. **広画面 2 カラム並列 ＆ 狭画面自動切替**
   - 画面幅 `>= 768px` かつ `原文+翻訳` モード時は、左カラム＝原文・右カラム＝翻訳を**発言ブロックごとに行の高さを揃えて横並び**にする。
   - 画面幅 `< 768px` のときのみ上下 1 カラムへ自動切替する。
3. **同一話者の連続発言結合**
   - 同一の `speakerId` が連続して発話した場合、都度新しいヘッダーやブロックを作らず、同一の `SpeakerTurnBlock` 内に文章を連結表示する。
4. **「翻訳 ON/OFF」と「3 モード表示切替」の連動**
   - ヘッダーに `[翻訳: ON/OFF]` と `[表示: 原文+翻訳 | 翻訳のみ | 原文のみ]` を配置する。
   - **翻訳 OFF（または Anthropic キー未設定）時:** 強制的に `原文のみ` の 1 カラム・フル幅表示とし、`原文+翻訳` と `翻訳のみ` ボタンは非活性（disabled）にする（空の翻訳カラムを表示しない）。
   - **翻訳 ON 時に `原文のみ` を選んだ場合:** 表示のみフル幅原文とし、裏側の翻訳処理と DB 保存は継続する。
   - **`翻訳のみ` モード時:** 翻訳文をフル幅表示し、各発言ブロックをクリックすると該当の原文をその場でアコーディオン展開できること。
5. **発話中（`partial`）の翻訳呼び出し禁止**
   - `partial` イベントは原文エリアのリアルタイム表示のみに使用する。翻訳 API（Haiku）は **`committed` イベント発火時のみ** 呼び出す。
6. **自動スクロールロック ＆ 書き換え時のガタつき防止**
   - ユーザーが上方向へ少しでもスクロールした瞬間、または `[追従停止]` ボタン押下時に自動追従を即時停止し、画面下部に `[ ↓ 新着の発言が N 件あります ]` バッジを表示する。
   - Haiku 仮訳（薄字＋精製中インジケータ）から Opus 確定訳（通常文字）へ更新する際、ユーザーが上方を閲覧中であればスクロール位置がズレないよう補正する。

---

## 5. 直列 3 役開発ワークフロー（Researcher → Builder → Reviewer）

本プロジェクトでは、複数エージェントを並列実行せず、以下の **直列 3 役** でコンテキストを分離して進める。

### Role 1: Researcher（調査役）
- **責務:** 実装着手前に一次情報（公式ドキュメント）のみを確認し、`docs/api_spec_verified.md` を作成する。
- **制約:** アプリケーションコードは一切書かない。
- **必須調査項目:**
  1. ElevenLabs 単回利用トークン発行エンドポイントの最新仕様（URL、HTTP メソッド、ヘッダー、レスポンス形式）
  2. ElevenLabs Scribe v3 Live WebSocket の最新仕様（URL、PCM フォーマット指定、`diarize`・多言語自動検出・`keyterms`・`commit` 関連パラメータ、送受信 JSON スキーマ、Keep-Alive 仕様）
  3. Anthropic Messages API の最新 Haiku / Opus モデル ID、ブラウザ直接呼び出しヘッダー、Prompt Caching（`cache_control`）の正確な記述形式

### Role 2: Builder（実装役）
- **責務:** 本ファイル・`src/types/contracts.ts`・`docs/api_spec_verified.md` に従い、以下の **4 ステップを 1 ステップずつ順番に実装**する。
- **制約:** 1 つのステップが完了したら必ずビルド・型チェック（`tsc --noEmit`）を通し、手動確認手順を提示して人間の承認を待つ。次のステップへ先走りしてはならない。
- **確認の分担:** 人間にしかできない確認以外は、すべてエージェントが自分で行い、結果を示す。型チェック、模擬テスト、ヘッドレスブラウザでの動作確認、実 API への接続確認（ローカルに置かれたキーを使い、会議音声は音声ファイルで代用）などがこれにあたる。人間に頼むのは、人間にしかできない確認だけに絞る。例: 自分の声のマイク入力、実際の会議アプリ（Zoom / Teams 等）の音声、画面の見た目の最終判断。その手順を示し、承認を待つ。
  - **Step 1（土台 ＋ 高密度 UI モック ＋ IndexedDB 永続化）:**
    Vite + TypeScript + Cloudflare Workers（Wrangler）の最小構成を作成。ダミー発話ストリームを流すテストボタンを用意し、2 カラム並列・3 モード切替・連続発言結合・スクロールロック・IndexedDB 履歴保存・JSON/Markdown エクスポートを完全動作させる。
  - **Step 2（音声処理 ＋ ElevenLabs Scribe 接続）:**
    `getDisplayMedia`（タブ音声／システム音声の両対応、音声トラック有無の検証・再選択ガイド付き）＋ `getUserMedia` の 1 ストリーム合成、`AudioWorklet`（PCM 変換・VAD・プリロールバッファ・ハングオーバー）、音量メーター、Workers トークン発行、Scribe v3 Live 接続を実装。翻訳 OFF の状態で実音声の文字起こし・保存を確認する。
  - **Step 3（疎結合 2 段階翻訳エンジン）:**
    翻訳 OFF / Haiku 単段 / Haiku → Opus 2 段階（短文フィルタ・ターン集約・Prompt Caching・同一言語スキップ・障害時フォールバック・推定コスト算出）を実装。
  - **Step 4（デプロイ仕上げ）:**
    `wrangler deploy` 用の本番設定確認、エラーハンドリングの最終点検、Cloudflare Access 設定手順書の出力。

### Role 3: Reviewer（監査役）
- **責務:** 各 Step の完了後、Builder とは**完全に新規の別セッション**で起動し、実装差分を監査する。
- **制約:** コードを直接修正せず、指摘リスト（Critical / Warning / Pass）のみを出力する。
- **必須監査チェックリスト:**
  - [ ] Phase 1 スコープ外の機能・不要な依存ライブラリが混入していないか
  - [ ] `src/types/contracts.ts` との型不整合や `any` 型の使用がないか
  - [ ] Workers やフロントエンドで API キーをログ出力・外部送信・ストレージ保存していないか
  - [ ] UI 不変条件（吹き出し禁止・2 カラム並列・翻訳 OFF 時の強制 1 カラム・スクロールロック）が守られているか
  - [ ] `partial` イベントで翻訳 API を呼んでいないか
  - [ ] 翻訳 API が失敗しても文字起こしと IndexedDB 保存が継続するか
  - [ ] プリロールバッファのリング処理にオフバイワンや音声破損バグがないか

---

## 6. コーディング・検証ルール

- TypeScript strict モード（`"strict": true`）を有効にし、`npm run typecheck`（`tsc --noEmit`）がエラー 0 で通ること。
- CSS は読みやすさと高密度レイアウトを優先し、レスポンシブブレークポイント（`768px`）を厳守すること。
- 変更範囲を各 Step の責務に限定し、無関係なリファクタリングを行わないこと。