/**
 * Phase 2 で足す UI の文言（CLAUDE.md §6: Step 6 の英語対応で移しやすいよう 1 か所にまとめる）。
 * 料金・無料枠の記載には時点を添え、公式ページへリンクする（CLAUDE.md §4-B-5・6）。
 * 根拠: docs/affiliate_terms_notes.md「ElevenLabs の料金」、docs/phase2_research.md §2・§3。
 */

/** 文中のリンク。紹介リンク（affiliate）は使わない（紹介リンクは keyPanel の 1 か所だけ） */
export interface RichLink {
  text: string;
  href: string;
}
export type RichText = readonly (string | RichLink)[];

export const LINKS = {
  /** ElevenLabs の利用規約（Non-EEA）。Free プランの非商用の条件（1(c)）の出典 */
  elevenLabsTerms: 'https://elevenlabs.io/terms-of-use',
  /** ElevenLabs の API の料金ページ */
  elevenLabsPricing: 'https://elevenlabs.io/pricing/api',
  /**
   * API キーの作成・管理のページ。docs のリンク先は /app/settings/api-keys だが、
   * 2026-12-06 にログインした状態で開くと、どちらもデベロッパーの API キー作成画面だった。今の場所に合わせる
   */
  elevenLabsApiKeys: 'https://elevenlabs.io/app/developers/api-keys',
  /** 紹介リンクではない、ElevenLabs のトップページ */
  elevenLabsHome: 'https://elevenlabs.io/',
} as const;

/**
 * ElevenLabs Creator Affiliate Program の紹介リンク（PartnerStack のカスタムリンク「Vertalingo app - key setup」。
 * 着地先は https://elevenlabs.io/app/developers/api-keys で、未ログインなら登録・ログインの画面を経てそこへ戻る）。
 * 空にすると紹介リンクと PR 表記を出さず、紹介でないトップページへのリンクにする。
 * 使う人ごとの値（ID など）をサブ ID やクエリーに付けない（トラッキングをしない: CLAUDE.md §2 OUT OF SCOPE）。
 */
export const ELEVENLABS_REFERRAL_URL = 'https://try.elevenlabs.io/vertalingo-app';

/** 商標の帰属表示（英文・規約の指定どおり。docs/legal_drafts.md §3.2。公開前に規約の写しと一字一句を照合する） */
export const ATTRIBUTION =
  'ElevenLabs and the ElevenLabs logo are registered trademarks or trademarks of ElevenLabs, Inc. Used with permission. Vertalingo is not sponsored by, endorsed by, or affiliated with ElevenLabs except as an independent participant in the ElevenLabs Creator Affiliate Program.';

/** 料金・無料枠を確かめた時点 */
const AS_OF = '2026 年 12 月時点';

const FREE_PLAN_CONDITION: RichText = [
  'ElevenLabs の利用規約では、無料プランは非商用の目的での利用に限られています。ご自分の使い方があてはまるかは、',
  { text: 'ElevenLabs の利用規約', href: LINKS.elevenLabsTerms },
  ' で確かめてください。',
];

export const S = {
  appName: 'Vertalingo',

  welcome: {
    title: '会議の声を、どの言語でもその場で文字に。必要なら翻訳も。',
    lead: 'Web 会議の相手の声と自分の声を、話者ごとに文字起こしします。自分の API キーで動き、キーも会議の記録も、運営者のサーバーには保存しません（文字起こしの音声は、ブラウザから ElevenLabs に直接送ります）。',
    steps: [
      {
        title: '文字起こしのキーを設定する',
        body: [
          `ElevenLabs の API キーを使います。キーの発行は無料で、無料プランでも毎月 約 2.5 時間分のリアルタイム文字起こしが使えます（${AS_OF}。`,
          { text: '料金ページ', href: LINKS.elevenLabsPricing },
          '）。無料プランは非商用の利用に限られます（',
          { text: '利用規約', href: LINKS.elevenLabsTerms },
          '）。API キーの取得方法は次の画面でご案内します。',
        ] satisfies RichText,
      },
      {
        title: '会議の音声を選んで、記録を始める',
        body: ['会議のタブを音声つきで共有します。選び方は記録を始めるときに案内します。'] satisfies RichText,
      },
      {
        title: '翻訳も使う（任意）',
        body: ['文字起こしした発言を翻訳します。Anthropic（Claude）のキーを足すと、発言の横に訳文が並びます。あとからでも設定できます。'] satisfies RichText,
      },
    ],
    setKey: 'キーを設定する',
    /** 閲覧専用のタブでは、キーの設定とデモのボタンを押せなくし、理由をこの文で示す */
    readOnlyNote: 'このアプリは別のタブで開かれているため、このタブは閲覧専用です',
    demoLead: '先に見た目を確かめたい人は、デモを再生できます。キーも録音も使わず、この画面に用意された会話が流れます。',
    demo: '▶ デモを再生',
    facts: [
      {
        title: 'キーと記録の置き場所',
        body: [
          'どちらもこのブラウザの中に保存し、運営者のサーバーには保存しません。運営者のサーバーは、文字起こしの接続用の一時トークンを発行するだけです（そのときキーが一度通りますが、記録しません）。音声は ElevenLabs に、翻訳する発言は Anthropic に、ブラウザから直接送ります（そこでの扱いは各社のポリシーに従います）。',
        ] satisfies RichText,
      },
      {
        title: '費用',
        body: [
          `アプリは無料。文字起こしと翻訳の料金は各サービスに直接支払います。文字起こしは無料枠を超えると 1 時間あたり 約 $0.22（従量の場合、${AS_OF}。`,
          { text: '料金ページ', href: LINKS.elevenLabsPricing },
          '）。記録中は推定額を表示します。',
        ] satisfies RichText,
      },
      {
        title: '使える環境',
        body: ['パソコンの Chrome / Edge。ブラウザ版の会議はどの OS でも。デスクトップアプリの会議は Windows のみ。'] satisfies RichText,
      },
    ],
  },

  keyPanel: {
    title: '文字起こしのキーを設定',
    close: '閉じる',
    intro: '文字起こしには ElevenLabs の API キーを使います。キーはこのブラウザの中だけに保存します。',
    noAccount: 'ElevenLabs のアカウントを持っていない',
    noAccountSteps: [
      'アカウントを作る',
      'API キーのページでキーを作る（「キーを制限」を ON にして、「スピーチtoテキスト」だけを「アクセス」にすると安全です）',
      '下の欄に貼り付ける',
    ],
    freeTitle: '無料で始められます',
    freeFacts: [
      ['アカウントの作成と API キーの発行は無料で、クレジットカードの登録も要りません'],
      [
        `無料プランでも、リアルタイムの文字起こしを毎月 約 2.5 時間分 使えます（${AS_OF}。`,
        { text: '料金ページ', href: LINKS.elevenLabsPricing },
        '）',
      ],
      ['無料分は毎月の請求周期で戻ります（余った分の繰り越しはありません）'],
      ['足りなくなったら、有料プランに切り替えられます'],
    ] satisfies readonly RichText[],
    freeConditionLabel: '無料プランの条件: ',
    freeCondition: FREE_PLAN_CONDITION,
    asOf: [
      `${AS_OF}の ElevenLabs の料金ページによる。最新の内容は `,
      { text: '料金ページ', href: LINKS.elevenLabsPricing },
      ' で確かめてください。',
    ] satisfies RichText,
    prLabel: 'PR',
    prText: '次のボタンは紹介リンクです。このアプリの作者は ElevenLabs の独立したアフィリエイトで、このリンクから登録・購入があると報酬を受け取ることがあります。',
    referralButton: 'ElevenLabs のアカウントを作る（紹介リンク・新しいタブ）',
    homeLink: 'ElevenLabs のサイトを開く（新しいタブ）',
    homeLinkNote: ' でアカウントを作ってください。こちらは紹介リンクではありません。',
    hasAccount: 'アカウントを持っている',
    apiKeysLink: 'API キーのページを開く（新しいタブ）',
    apiKeysNote: ' でキーを作り、下の欄に貼り付けてください。こちらは紹介リンクではありません。',
    keyLabel: 'ElevenLabs の API キー',
    reveal: '表示',
    hide: '隠す',
    check: '確かめる',
    checking: '確かめています…',
    /** 根拠はトークンを 1 つ発行できたことだけ（クレジットの残高は確かめていない） */
    checkOk: 'キーを確かめました（文字起こしの接続に使えます）。',
    checkFailed: (message: string): string => `このキーでは文字起こしを始められませんでした: ${message}`,
    empty: 'キーを貼り付けてください。',
    notSk: 'ElevenLabs の API キーは「sk_」で始まります。キーの名前や ID ではなく、キーを作ったときに一度だけ表示される値を貼り付けてください。',
    translationTitle: '翻訳も使う（任意・あとからでも可）',
    translationBody: '翻訳は、文字起こしした発言に対して行います。そのため、先に上の文字起こしのキーが必要です。Anthropic（Claude）の API キーを入れると、発言の横に訳文が並びます。',
    anthropicLabel: 'Anthropic の API キー（任意）',
    later: 'あとで',
    save: '保存して記録の準備へ',
    saveFailed: 'キーを localStorage に保存できませんでした。',
  },

  /** トークン発行の Worker が返すエラー（src/worker/index.ts。キーの値は決して入れない: CLAUDE.md §3-1） */
  worker: {
    /** キーの一覧に出る ID を貼り付けた（ElevenLabs の api_key_id_used_as_api_key。docs/phase2_research.md §3） */
    keyIdUsedAsKey:
      'ElevenLabs が値を拒否しました: これは API キーではなく、キーの ID です。キーを作ったときに一度だけ表示される「sk_」で始まる値を設定してください。',
  },

  demo: {
    label: 'デモ',
    text: '用意された会話を再生しています。録音も API キーも使っていません。表示の切り替えは試せます。デモの会話は保存しません。',
    ended: 'デモが終わりました。デモの会話は保存していません。',
    stop: '■ デモを止める',
    setKey: 'デモを終えてキーを設定する',
    sessionTitle: 'デモ（保存しません）',
    buttonIdle: '▶ デモを再生',
    buttonPlaying: '■ 停止',
    buttonTitle: '用意された会話を再生して、画面の見え方を確かめる（録音・API キーは使わず、保存もしません）',
  },
} as const;
