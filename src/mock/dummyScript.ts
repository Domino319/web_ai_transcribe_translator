/**
 * デモの会話スクリプト（実 API 接続なし）
 * 話者交代・同一話者の連続発話・短い相槌・多言語混在を含む。
 * 翻訳の失敗の例は入れない（初めての人が見るデモで警告を出さないため。2026-12-06 決定。
 * 失敗しても文字起こしと保存が続くことは、模擬テストと実 API のテストで確かめる）。
 * 訳文は翻訳先 'ja'（英中→日）と 'en'（日→英）のみ用意している。翻訳先が 'en' のデモは下の DUMMY_SCRIPT_EN を使う（Phase 2 / Step 6）。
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

/**
 * 翻訳先が英語のデモの台本（Phase 2 / Step 6。英語の画面では翻訳先の初期値が 'en' になるため）。
 * 上の台本は英語の発言が多く、翻訳先が英語だとほとんどが「同じ言語なので翻訳しない」になるので、
 * 同じ会議を日本語・スペイン語・ドイツ語・中国語・フランス語の話者で組み直し、英語の訳文（仮訳・精製訳）を付ける。
 * 英語の発言を 1 つだけ入れる（同じ言語の発言は翻訳しないことを見せる）。
 */
export const DUMMY_SCRIPT_EN: DummyLine[] = [
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: 'それでは始めましょう。本日はスプリントプランニングにお集まりいただきありがとうございます。',
    translations: {
      en: {
        draft: "Then let's start. Thank you for gathering for the sprint planning today.",
        refined: "Let's get started. Thank you all for joining today's sprint planning.",
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: '開発に着手する前にスコープを確定させる必要があります。来週の火曜日までに認識を合わせられますか？',
    translations: {
      en: {
        draft: 'We need to fix the scope before starting development. Can we match our understanding by next Tuesday?',
        refined: 'We need to lock down the scope before development begins. Can we get aligned by next Tuesday?',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'es',
    text: 'Claro, compartiré el borrador el viernes por la mañana para que todos puedan revisarlo.',
    translations: {
      en: {
        draft: 'Of course, I will share the draft on Friday in the morning so that everyone can review it.',
        refined: "Sure. I'll share the draft on Friday morning so everyone can review it.",
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: 'はい、お願いします。',
    translations: { en: { draft: 'Yes, please.', refined: 'Yes, please do.' } },
  },
  {
    speakerId: 'speaker_2',
    language: 'de',
    text: 'Entschuldigung, ich möchte auch prüfen, ob das API-Ratenlimit ausreicht.',
    translations: {
      en: {
        draft: 'Sorry, I would also like to check if the API rate limit is enough.',
        refined: "Sorry, I'd also like to check whether the API rate limit will be enough.",
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'de',
    text: 'Vor allem, weil die Anfragen in Spitzenzeiten etwa dreimal so hoch sein könnten wie geschätzt.',
    translations: {
      en: {
        draft: 'Above all, because the requests at peak times could be about three times as high as estimated.',
        refined: 'Especially since peak-time requests could reach roughly three times our current estimate.',
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'es',
    text: 'Buena observación. El límite actual es de unas dos mil solicitudes por minuto, y no hemos hecho pruebas de carga por encima de eso.',
    translations: {
      en: {
        draft: 'Good observation. The current limit is about two thousand requests per minute, and we have not done load tests above that.',
        refined: "Good point. The current limit is around 2,000 requests per minute, and we haven't load-tested beyond that.",
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'es',
    text: 'Si ayuda, puedo preparar un entorno de pruebas de carga esta semana.',
    translations: {
      en: {
        draft: 'If it helps, I can prepare a load test environment this week.',
        refined: 'If it helps, I can set up a load-testing environment this week.',
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'de',
    text: 'Verstehe.',
    translations: { en: { draft: 'I understand.', refined: 'I see.' } },
  },
  {
    speakerId: 'speaker_3',
    language: 'zh',
    text: '我这边可以帮忙准备测试数据，大概需要两天时间。',
    translations: {
      en: {
        draft: 'On my side I can help prepare test data, it needs about two days.',
        refined: 'I can help prepare the test data on my end; it should take about two days.',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: 'それは助かります。負荷テストの完了をリリース判断の前提条件にしましょう。',
    translations: {
      en: {
        draft: "That helps. Let's make the completion of the load test the precondition of the release decision.",
        refined: "That would be great. Let's make finishing the load test a prerequisite for the release decision.",
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: '次の議題はオンボーディングです。API キーの設定が分かりにくいという声が多く寄せられています。',
    translations: {
      en: {
        draft: 'The next agenda is onboarding. Many voices say that the API key setting is hard to understand.',
        refined: "Next up is onboarding. We've had a lot of feedback that setting up the API key is confusing.",
      },
    },
  },
  {
    speakerId: 'speaker_4',
    language: 'fr',
    text: "Côté design, on pourrait ajouter un guide pas à pas avec des captures d'écran directement dans la fenêtre des paramètres.",
    translations: {
      en: {
        draft: 'On the design side, we could add a step by step guide with screenshots directly in the window of the settings.',
        refined: 'From the design side, we could add a step-by-step guide with screenshots right inside the settings dialog.',
      },
    },
  },
  {
    speakerId: 'speaker_4',
    language: 'en',
    text: 'I already have some mockups. I can walk you through them tomorrow.',
    translations: {
      en: {
        draft: 'I already have some mockups. I can walk you through them tomorrow.',
        refined: 'I already have some mockups. I can walk you through them tomorrow.',
      },
    },
  },
  {
    speakerId: 'speaker_2',
    language: 'de',
    text: 'Gut. Übrigens sollten wir gleich am Anfang sagen, dass die App auch ohne Übersetzung nur zum Transkribieren funktioniert.',
    translations: {
      en: {
        draft: 'Good. By the way, we should say right at the beginning that the app also works without translation only for transcribing.',
        refined: 'Nice. By the way, we should make it clear up front that the app works for transcription alone, even without translation.',
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: '賛成です。',
    translations: { en: { draft: 'I agree.', refined: 'Agreed.' } },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: 'それを最初の画面に追加しましょう。締めくくる前に、ほかに懸念点はありますか？',
    translations: {
      en: {
        draft: "Let's add it to the first screen. Before closing, are there other concerns?",
        refined: "Let's add that to the first screen. Any other concerns before we wrap up?",
      },
    },
  },
  {
    speakerId: 'speaker_1',
    language: 'es',
    text: 'Solo una: deberíamos revisar el comportamiento del tiempo de espera de la sesión cuando se cae la red durante una reunión larga.',
    translations: {
      en: {
        draft: 'Only one: we should review the behavior of the session waiting time when the network falls during a long meeting.',
        refined: 'Just one: we should double-check the session timeout behavior when the network drops during a long meeting.',
      },
    },
  },
  {
    speakerId: 'speaker_3',
    language: 'zh',
    text: '好的，我会把这个加到测试用例里。',
    translations: { en: { draft: 'OK, I will add this into the test cases.', refined: "Sure, I'll add this to the test cases." } },
  },
  {
    speakerId: 'speaker_2',
    language: 'de',
    text: 'Also: Entwurf am Freitag, Umfang bis nächsten Dienstag festlegen.',
    translations: {
      en: {
        draft: 'So: draft on Friday, fix the scope until next Tuesday.',
        refined: "So, to recap: the draft on Friday, and the scope finalized by next Tuesday.",
      },
    },
  },
  {
    speakerId: 'speaker_0',
    language: 'ja',
    text: '完璧です。皆さんありがとうございました。また来週お会いしましょう。',
    translations: {
      en: {
        draft: 'Perfect. Thank you everyone. See you again next week.',
        refined: 'Perfect. Thanks, everyone. See you next week.',
      },
    },
  },
];

/** デモの翻訳先に合わせた台本（訳文が翻訳先の言語で用意されている方） */
export function demoScript(target: 'ja' | 'en'): DummyLine[] {
  return target === 'en' ? DUMMY_SCRIPT_EN : DUMMY_SCRIPT;
}
