/**
 * デモの会話スクリプト（実 API 接続なし）
 * 話者交代・同一話者の連続発話・短い相槌・多言語混在を含む。
 * 翻訳の失敗の例は入れない（初めての人が見るデモで警告を出さないため。2026-12-06 決定。
 * 失敗しても文字起こしと保存が続くことは、模擬テストと実 API のテストで確かめる）。
 * 訳文は翻訳先 'ja'（英中→日）と 'en'（日→英）のみ用意している。
 */

export interface DummyLine {
  speakerId: string;
  language: string;
  text: string;
  /** 翻訳先言語ごとのダミー訳: draft = Haiku 仮訳想定, refined = Opus 精製訳想定 */
  translations?: Partial<Record<'ja' | 'en', { draft: string; refined: string }>>;
  /** 前の発話からの間（ms, 等倍時） */
  gapMs?: number;
}

export const DUMMY_SCRIPT: DummyLine[] = [
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: "Okay, let's get started. Thanks everyone for joining today's sprint planning.",
    translations: {
      ja: {
        draft: 'では始めましょう。今日のスプリント計画に参加してくれてありがとう。',
        refined: 'それでは始めましょう。本日はスプリントプランニングにお集まりいただきありがとうございます。',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: 'We need to finalize the scope before kicking off development. Can we align by next Tuesday?',
    translations: {
      ja: {
        draft: '開発開始前に範囲を確定する必要があります。来週火曜までに合わせられますか？',
        refined: '開発着手前にスコープを確定させる必要があります。来週の火曜日までに認識を合わせられますか？',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'en',
    text: "Sure, I'll share the draft by Friday morning so everyone can review it.",
    translations: {
      ja: {
        draft: 'はい、金曜の朝までにドラフトを共有して皆がレビューできるようにします。',
        refined: '承知しました。皆さんにレビューしていただけるよう、金曜の朝までにドラフトを共有します。',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: 'Yeah, sure.',
    translations: { ja: { draft: 'ええ、もちろん。', refined: 'ええ、もちろん。' } },
  },
  {
    speakerId: 'speaker_2',
    language: 'ja',
    text: 'すみません、API のレート制限が足りるかどうかも確認しておきたいです。',
    translations: {
      en: {
        draft: "Sorry, I'd also like to check if the API rate limit is enough.",
        refined: "Sorry, I'd also like to confirm whether the API rate limit will be sufficient.",
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'ja',
    text: '特にピーク時のリクエスト数が今の想定の三倍くらいになりそうなので。',
    translations: {
      en: {
        draft: 'Especially since the peak request count may be about three times the current estimate.',
        refined: 'Especially because peak-time request volume looks likely to reach roughly three times our current estimate.',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'en',
    text: "Good point. The current limit is around two thousand requests per minute, and we haven't load tested beyond that.",
    translations: {
      ja: {
        draft: '良い指摘です。現在の制限は毎分約二千リクエストで、それ以上の負荷テストはしていません。',
        refined: 'ご指摘のとおりです。現在の上限は毎分約 2,000 リクエストで、それを超える負荷試験はまだ実施していません。',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'en',
    text: 'I can set up a load test environment this week if that helps.',
    translations: {
      ja: {
        draft: '役立つなら今週負荷テスト環境をセットアップできます。',
        refined: '必要であれば、今週中に負荷試験環境を構築できます。',
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'ja',
    text: 'なるほど。',
    translations: { en: { draft: 'I see.', refined: 'I see.' } },
  },
  {
    speakerId: 'speaker_3',
    language: 'zh',
    text: '我这边可以帮忙准备测试数据，大概需要两天时间。',
    translations: {
      ja: {
        draft: '私の方でテストデータの準備を手伝えます、だいたい二日かかります。',
        refined: 'こちらでテストデータの準備をお手伝いできます。おおよそ 2 日ほどかかる見込みです。',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: "That would be great. Let's make the load test a blocker for the release decision.",
    translations: {
      ja: {
        draft: 'それは助かります。負荷テストをリリース判断の条件にしましょう。',
        refined: 'それは助かります。負荷テストの完了をリリース判断の前提条件にしましょう。',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: 'Next topic: the onboarding flow. We got a lot of feedback that the API key setup is confusing.',
    translations: {
      ja: {
        draft: '次の話題：オンボーディングフロー。API キー設定が分かりにくいというフィードバックが多くありました。',
        refined: '次の議題はオンボーディングフローです。API キーの設定が分かりにくいというフィードバックが多数寄せられています。',
      },
    },
  },
  {
    speakerId: 'speaker_4',
    language: 'en',
    text: 'From the design side, we could add a step-by-step guide with screenshots right inside the settings dialog.',
    translations: {
      ja: {
        draft: 'デザイン側からは、設定ダイアログ内にスクリーンショット付きのステップガイドを追加できます。',
        refined: 'デザインの観点では、設定ダイアログ内にスクリーンショット付きのステップバイステップガイドを追加できると思います。',
      },
    },
  },
  {
    speakerId: 'speaker_4',
    language: 'en',
    text: 'I already have some mockups. I can walk you through them tomorrow.',
    translations: {
      ja: {
        draft: 'すでにいくつかモックアップがあります。明日説明できます。',
        refined: 'モックアップはすでにいくつか用意してあります。明日ご説明します。',
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'ja',
    text: 'いいですね。ちなみに、翻訳オフのときでも文字起こしだけで使えることを最初に伝えたほうが離脱が減ると思います。',
    translations: {
      en: {
        draft: "Nice. By the way, I think telling them first that it works with just transcription even when translation is off would reduce churn.",
        refined: 'Sounds good. Also, I think we would see less drop-off if we made it clear up front that the tool works for transcription alone, even with translation turned off.',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: 'Agreed.',
    translations: { ja: { draft: '同意します。', refined: '賛成です。' } },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: "Let's add that to the first screen. Any other concerns before we wrap up?",
    translations: {
      ja: {
        draft: 'それを最初の画面に追加しましょう。終わる前に他の懸念はありますか？',
        refined: 'それを最初の画面に追加しましょう。締めくくる前に、ほかに懸念点はありますか？',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'en',
    text: 'Just one: we should double check the session timeout behavior when the network drops during a long meeting.',
    translations: {
      ja: {
        draft: '一つだけ：長い会議中にネットワークが切れたときのセッションタイムアウトの挙動を再確認すべきです。',
        refined: '1 点だけあります。長時間の会議中にネットワークが切断された場合のセッションタイムアウトの挙動を、改めて確認しておくべきです。',
      },
    },
  },
  {
    speakerId: 'speaker_3',
    language: 'zh',
    text: '好的，我会把这个加到测试用例里。',
    translations: {
      ja: {
        draft: '分かりました、これをテストケースに追加します。',
        refined: '承知しました。これをテストケースに追加しておきます。',
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'ja',
    text: 'では、金曜にドラフト共有、来週火曜にスコープ確定ということでお願いします。',
    translations: {
      en: {
        draft: "Then, draft sharing on Friday, and scope finalized next Tuesday, please.",
        refined: "So, to confirm: we'll share the draft on Friday and finalize the scope next Tuesday.",
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'en',
    text: 'Perfect. Thanks everyone, see you next week.',
    translations: {
      ja: {
        draft: '完璧です。皆さんありがとう、また来週。',
        refined: '完璧です。皆さんありがとうございました。また来週お会いしましょう。',
      },
    },
  },
];
