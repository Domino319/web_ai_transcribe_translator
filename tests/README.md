# テスト

| 種類 | 場所 | 費用 | 実行 |
|---|---|---|---|
| 模擬テスト | `tests/*.test.ts` | なし | `npm test`（`npm run deploy` の前にも自動で走る） |
| 画面の確認（ヘッドレス Chrome） | `tests/e2e/` | なし | 下の「準備」のあと `npm run test:e2e` |
| 本物の API での確認 | `tests/real/` | **あり** | 下の「準備」のあと、手で実行する |

## 準備（e2e・real）

```sh
npm run build
npx wrangler dev --port 8789    # 別のターミナルで起動したままにする
```

- Chrome の場所が標準と違う場合は、環境変数 `CHROME_PATH` で指定する。
- アプリの URL を変える場合は、環境変数 `E2E_APP` で指定する（既定 `http://localhost:8789/`）。
- Chrome のプロフィールは、OS の一時フォルダーに毎回作って消す。

## tests/e2e（費用なし）

- `demo_ui.mjs`: ようこそ画面・キーの設定パネル・デモ（Phase 2 / Step 1）で、次の動きを確かめる。
  - キー未設定ならようこそ画面、設定済みならいつもの画面。帰属表示・非商用の記載・紹介でないリンクの表記
  - キーの設定パネル: `sk_` で始まらない値の案内、無効なキーの確認（自分の Worker 経由で 1 回。課金されない）、保存
  - デモ: 2 カラム表示・翻訳エンジン（ダミーのプロバイダー）。IndexedDB に保存しないこと、外部へ通信しないこと、費用を出さないこと
  - 本番のセキュリティヘッダー（CSP・Permissions-Policy）
  - CSP の確認では、Anthropic と ElevenLabs に、無効なキー・トークンで 1 回ずつ送る（課金されない）。
  - 記録の IndexedDB 保存と使用量は、`tests/real/session_e2e.mjs` と模擬テストで確かめる（デモは保存しないため）。
- `error_ui.mjs`: 想定外の失敗をバナーで知らせ、画面が固まらないこと。

## tests/real（課金あり）

キーは `tests/real/keys/` に置く。**このフォルダーは Git に入らない**（`.gitignore`）。

| ファイル | 中身 |
|---|---|
| `tests/real/keys/el_key.txt` | ElevenLabs の API キー（1 行） |
| `tests/real/keys/an_key.txt` | Anthropic の API キー（1 行。任意） |

- `session_e2e.mjs`: 記録 → 文字起こし → 翻訳（Haiku → Opus）→ 保存を通しで確かめる。1 回約 $0.01。
  - 保存された使用量が API の応答の合計と一致すること、CSP の違反がないこと、キーが画面・コンソールに出ないことも確かめる。
  - `an_key.txt` がなければ、翻訳 OFF で文字起こしだけを確かめる。
- `stt_edge.mjs`: 文字起こしの境界の動きを確かめる（話の途中で停止・黙ってから停止・確定済みでの commit・無音での切断と再接続）。ElevenLabs のみ課金。
  - `node tests/real/stt_edge.mjs stopMid` のように、シナリオ名で絞れる。
  - `idle` は約 40 秒かかるため、名前を指定したときだけ実行する。
- 会議の音声は `tests/real/audio/s00〜s09.wav` の再生に差し替える。テスト用に合成した日本語の短い文（会議風の 10 文）。
- `inject.js`: ページに入れるテスト用のスクリプト。次のことをする。
  - 画面共有の音声を、音声ファイルの再生に差し替える。
  - コンソールと WebSocket の開閉を記録する。トークンを含む URL は記録しない。
  - Anthropic の応答の usage を記録する。キーと本文は記録しない。
