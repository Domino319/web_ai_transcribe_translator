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

  /** 利用規約・プライバシーポリシーへのリンク（別の URL。記録を止めないよう新しいタブで開く。Phase 2 / Step 3） */
  legal: {
    label: '規約とポリシー',
    terms: '利用規約',
    termsHref: '/terms',
    privacy: 'プライバシーポリシー',
    privacyHref: '/privacy',
  },

  welcome: {
    title: '会議の声を、どの言語でもその場で文字に。必要なら翻訳も。',
    lead: 'Web 会議の相手の声と自分の声を、話者ごとに文字起こしします。自分の API キーで動き、キーも会議の記録も、運営者のサーバーには保存しません（文字起こしの音声は、ブラウザから ElevenLabs に直接送ります）。',
    steps: [
      {
        title: '文字起こしのキーを設定する',
        body: [
          `ElevenLabs の API キーを使います。キーの発行は無料で、無料プランでも毎月 約 2.5 時間分のリアルタイム文字起こしが使えます（${AS_OF}。`,
          { text: '料金ページ', href: LINKS.elevenLabsPricing },
          '）。API キーの取得方法は次の画面でご案内します。無料プランは非商用の利用に限られます（',
          { text: '利用規約', href: LINKS.elevenLabsTerms },
          '）。',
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
    /** キーのせいとは限らない失敗（通信・ElevenLabs の障害・連打対策）。キーを疑わせない（Phase 2 / Step 3） */
    checkUnavailable: (message: string): string => `今はキーを確かめられませんでした: ${message}`,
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
    /** 同じ接続元からのトークン発行が多すぎる（連打対策。Phase 2 / Step 3） */
    rateLimited: '接続の要求が短い時間に多すぎます。少し待ってから、もう一度試してください。',
  },

  /** ヘッダー（UX 案の画面 3・4。Phase 2 / Step 2） */
  header: {
    record: '● 記録開始',
    stop: '■ 停止',
    stopping: '■ 停止中…',
    recordTitle: '会議の音声とマイクを文字起こしして記録する',
    cannotRecordTitle: 'この端末・ブラウザでは記録できません（会議の音声を取れないため）',
    elapsedTitle: '記録の経過時間',
    exportMenu: '書き出し ▾',
    exportMd: 'Markdown をダウンロード',
    copyMd: 'Markdown をコピー',
    copied: 'コピーしました',
    copyFailed: 'クリップボードへのコピーに失敗しました。',
    exportJson: 'JSON をダウンロード',
    viewMenu: '表示の調整 ▾',
    fontSize: '文字の大きさ',
    fontLabels: { sm: '小', md: '中', lg: '大' },
    history: '履歴',
    settings: '設定',
    /** 記録中に出る音量の表示のまとまり（読み上げ用の名前） */
    audioGroup: '音量',
    mic: (on: boolean): string => `マイク: ${on ? 'ON' : 'OFF'}`,
    micTitle: '自分のマイク音声を記録に含める',
  },

  /** 記録 */
  recording: {
    /** 新しい会議のタイトル（日時は formatDateTime の形） */
    sessionTitle: (dateTime: string): string => `${dateTime} の会議`,
    /**
     * 会議の音声のトラックがなかったときの選び直しの案内（音声の選び方の案内の中に出す）。
     * 最後の一文は、タブ・システムの音声を共有できないブラウザ（デスクトップの Firefox・Safari など）の人向け（Step 2 監査 N-5）
     */
    noAudio:
      '共有に音声が含まれていませんでした。ブラウザ版の会議は「タブ」を選んで「タブの音声も共有する」を、デスクトップアプリの会議は「画面全体」を選んで「システムの音声も共有する」をオンにしてください（「ウィンドウ」を選ぶと音声を共有できない場合があります）。Chrome / Edge 以外のブラウザでは、会議の音声を取れないことがあります。',
    sttStartFailed: (message: string): string => `文字起こしを開始できませんでした: ${message}`,
    startFailed: (message: string): string => `記録を開始できませんでした: ${message}`,
  },

  /** 会議の情報の行（UX 案の画面 4） */
  sessionBar: {
    live: '記録中',
    viewing: '閲覧中',
    segments: (n: number): string => `発言 ${n} 件`,
    cost: (usd: number): string => (usd === 0 ? '推定費用 $0' : usd < 0.01 ? '推定費用 $0.01 未満' : `推定費用 $${usd.toFixed(2)}`),
    costTitle: (sttTime: string, usd: number): string => `文字起こし ${sttTime}・推定費用 $${usd.toFixed(4)}（各サービスの料金から計算した目安）`,
    translationOn: (lang: string, mode: string): string => `翻訳: ${lang}へ（${mode}）`,
    modeShort: { haiku_only: 'Haiku のみ', haiku_opus: 'Haiku → Opus' },
    translationOff: '翻訳: OFF（文字起こしのみ）',
    translationNoKey: '翻訳: キー未設定（原文のみ）',
    translationHidden: '・表示は原文のみ（翻訳と保存は続けています）',
    renameTitle: 'クリックでタイトルを変える',
    renameLabel: '会議のタイトル',
    renameFailed: (message: string): string => `タイトルを変えられませんでした: ${message}`,
    closeView: '閲覧を閉じる',
  },

  /** 記録の表示 */
  timeline: {
    waiting: '会議の音声を待っています。話し始めると、ここに文字が出ます。',
  },

  /** 記録の前（キー設定済み・会議を表示していない。UX 案の画面 3） */
  ready: {
    title: '準備ができました',
    lead: '会議を開いてから「記録開始」を押してください。次に開く画面で、会議のタブを音声つきで共有します。',
    record: '● 記録開始',
    captureHelp: '会議の音声の選び方を見る',
    tipsTitle: 'うまく記録するためのコツ',
    tips: [
      'ヘッドセット（イヤホン）を使う。スピーカーだと相手の声がマイクにも入り、二重に記録されます',
      '会議中は、通知音や動画など会議以外の音を鳴らさない',
      '専門用語は、設定の「用語集」に入れておくと聞き取りやすくなります',
    ],
    demo: '▶ デモを再生',
    addTranslationKey: '翻訳のキーを追加する',
    note: '記録は自動でこのブラウザに保存されます。終わったら「書き出し」から Markdown で取り出せます。',
    cannotRecordTitle: 'この端末では記録できません',
    cannotRecord: 'スマートフォンでは記録できません（会議の音声を取れないため）。過去の記録を見る・書き出すことはできます。',
    openHistory: '履歴を開く',
  },

  /** 困ったときの帯（UX 案の画面 8）。黄: 翻訳だけの問題、赤: 文字起こし・音声の問題、灰: お知らせ（CLAUDE.md §4-C-4） */
  banners: {
    more: (n: number): string => `ほか ${n} 件`,
    collapse: 'たたむ',
    close: '閉じる',
    translationTitle: '翻訳のエラー',
    translationBody: (label: string, message: string): string =>
      `${label}: ${message} — 文字起こしと保存は継続しています（失敗した発言は原文のみ、または仮訳のまま保存されます）。`,
    draftLabel: '仮訳（Haiku）',
    refineLabel: '精製（Opus）',
    openSettings: '設定を開く',
    reconnectTitle: '文字起こしが切れました',
    // 保存の成否は言い切らない（保存が失敗中・待ち中でも出るため。Step 2 監査 N-4）
    reconnectBody: (detail: string): string =>
      `接続が切れたため、つなぎ直しています。ここまでの記録は、このブラウザへの保存を続けています。${detail ? `（${detail}）` : ''}`,
    recEndedTitle: '記録が止まりました',
    recEndedBody: (reason: string): string => `${reason} ここまでの記録は、このブラウザへの保存を続けています。`,
    recordAgain: 'もう一度記録する',
    recStartTitle: '記録を始められませんでした',
    checkKey: 'キーを確かめる',
    captureTitle: '会議の音声を取れませんでした',
    micTitle: 'マイクが使えません',
    sttWarnTitle: '音声の一部を送れませんでした',
    storageTitle: 'ブラウザ内の保存に失敗しました',
    storageBody: (message: string): string =>
      `ブラウザ内保存（IndexedDB）に失敗しました: ${message}。表示は継続し、未保存の内容は後で再試行します（このタブを閉じないでください）。`,
    /** 古い版のアプリ（版 1 の IndexedDB を開いたまま）が別のタブにあり、保存先の更新が止まっている（Step 2 監査 W-1） */
    storageBlockedTitle: '記録を保存できません',
    storageBlockedBody:
      'ほかのタブで古い版のアプリが開いているため、このブラウザへの保存を始められません。そのタブを閉じると、保存を続けます（それまでの発言は、このタブを閉じなければ失われません）。',
    /**
     * 記録の開始で会議の作成を待ちきれなかった（onblocked は届いていない）。理由はほかのタブに止められたことだけとは
     * 限らない（単に遅い場合もある）ので、言い切らない（Step 2 再々監査）。
     * 記録を止めたあとも帯は残るので、記録中かどうかに関係なく正しい言い方にする（再々監査の監査 Nit-2）
     */
    storageStalledTitle: '記録をまだ保存できていません',
    storageStalledBody:
      'このブラウザへの保存が始まりません。記録中でも文字起こしは止まらず、発言はこのタブに残っています。ほかのタブで古い版のアプリが開いていたら、閉じてください（保存が始まれば、それまでの発言も保存します。このタブは閉じないでください）。',
    /** 閲覧専用のタブで同じことが起きた（記録しないので、履歴を読み込めないことを書く。Step 2 再監査 N-α） */
    storageBlockedReadOnlyTitle: '履歴を読み込めません',
    storageBlockedReadOnlyBody:
      'ほかのタブで古い版のアプリが開いているため、このブラウザに保存した記録を読み込めません。そのタブを閉じると、履歴を読み込めます。',
    readOnlyTitle: '閲覧専用のタブです',
    readOnlyBody:
      'このアプリは別のタブで開かれています。このタブは閲覧専用です（履歴の閲覧・エクスポートのみ）。別のタブで記録中の会議は、開いた時点の内容です（翻訳中の発言は更新されません）。別のタブを閉じると、このタブで記録・設定ができるようになります。',
    unsupportedTitle: 'このブラウザでは記録できません',
    unsupported:
      '会議の音声を取るには、パソコンの Chrome か Edge が必要です。スマートフォンでは、過去の記録を見ること・書き出すことだけできます。',
    unexpectedTitle: '予期しないエラー',
    unexpectedBody: (message: string): string => `予期しないエラーが発生しました: ${message}`,
    historyTitle: '履歴の操作に失敗しました',
    settingsTitle: '設定',
    discardedTitle: '保存できなかった発言があります',
    discardedBody: (title: string, count: number): string =>
      `「${title}」の保存先が IndexedDB から消えていたため、未保存の発言 ${count} 件を保存できませんでした。この会議を表示中であれば、「書き出し」から取り出せます。`,
  },

  /** 履歴パネル（UX 案の画面 6） */
  history: {
    title: '会議の履歴',
    count: (n: number): string => `${n} 件`,
    close: '閉じる',
    search: '言葉で探す（タイトル・発言）',
    lead: 'このブラウザの中に保存されている記録です。',
    loading: '読み込み中…',
    loadFailed: '履歴を読み込めませんでした。',
    empty: '保存された会議はまだありません。',
    noMatch: '該当する記録はありません。',
    groups: { today: '今日', week: 'この 7 日', older: (y: number, m: number): string => `${y} 年 ${m} 月` },
    minutes: (min: number): string => (min < 1 ? '1 分未満' : `${min} 分`),
    speakers: (n: number): string => `話者 ${n} 人`,
    translated: '翻訳あり',
    transcriptOnly: '文字起こしのみ',
    noSegments: '発言なし',
    live: '（記録中）',
    shown: '（表示中）',
    open: '開く',
    markdown: 'Markdown',
    json: 'JSON',
    delete: '消す',
    confirmDelete: (title: string): string => `「${title}」を消しますか？（元に戻せません）`,
    liveNoDelete: '記録中の会議は消せません',
    readOnlyNoDelete: '閲覧専用のタブでは消せません',
    footer: 'ブラウザのデータを消すと記録も消えます。大事な記録は書き出して保管してください。タイトルは、会議を開いて情報の行のタイトルを押すと変えられます（記録中も）。',
    confirmOpenWhileRecording: '記録を停止して、この会議を開きますか？',
    confirmOpenWhileDemo: 'デモを止めて、この会議を開きますか？',
    notFound: '会議データが見つかりませんでした。',
  },

  /** 会議の音声を選ぶ（UX 案の画面 7） */
  capture: {
    title: '会議の音声を選ぶ',
    close: '閉じる',
    lead: '会議はどこで開いていますか？ 次に出るブラウザの画面で、次のとおりに選んでください。映像は使いません（取ったらすぐに止めます）。',
    browser: {
      title: 'ブラウザで開いている',
      sub: 'Google Meet、ブラウザ版の Zoom / Teams など',
      steps: ['「Chrome タブ」（または「タブ」）を選ぶ', '会議のタブを選ぶ', '「タブの音声も共有する」を ON にする', '「共有」を押す'],
    },
    app: {
      title: 'アプリで開いている',
      sub: 'Zoom / Teams のデスクトップアプリなど',
      steps: ['「画面全体」を選ぶ', '「システムの音声も共有する」を ON にする', '「共有」を押す'],
      note: 'Windows の Chrome / Edge だけで使えます。Mac では、会議をブラウザで開いてください。',
    },
    figure: {
      label: 'ブラウザの共有画面の例（印のスイッチを ON にする）',
      tabs: ['Chrome タブ', 'ウィンドウ', '画面全体'],
      item: '会議のタブ',
      toggle: 'タブの音声も共有する',
      share: '共有',
    },
    macNote: 'お使いのパソコンは Mac のようです。会議をブラウザで開いて、「ブラウザで開いている」の手順で選んでください。',
    mic: '自分のマイクの声も一緒に記録する',
    cancel: 'キャンセル',
    proceed: '共有の画面を開く',
    retry: 'もう一度選ぶ',
    noAudioTitle: '音声が届いていません',
    remember: '2 回目からは、この案内を省いてすぐに共有の画面を開きます（音声が届かなかったときは、また表示します）。',
    noise: '会議以外の音（通知音・動画など）も文字起こしされます。スピーカーで聞くと相手の声がマイクにも入り、二重に記録されることがあります。',
  },

  /** 設定（UX 案の画面 5。表示の言語は Step 6 で足す） */
  settings: {
    title: '設定',
    close: '閉じる',
    nav: '設定の項目',
    keys: {
      title: 'API キー',
      lead: 'キーはこのブラウザの中だけに保存します。運営者のサーバーには保存しません。',
      elLabel: '文字起こし（ElevenLabs）',
      required: '必須',
      anLabel: '翻訳（Anthropic）',
      optional: '任意',
      reveal: '表示',
      hide: '隠す',
      clear: '消す',
      check: '確かめる',
      checking: '確かめています…',
      checkOk: '● 接続を確かめました',
      checkFailed: (message: string): string => `このキーでは文字起こしを始められませんでした: ${message}`,
      /** キーのせいとは限らない失敗（通信・ElevenLabs の障害・連打対策）。キーを疑わせない（Phase 2 / Step 3） */
      checkUnavailable: (message: string): string => `今はキーを確かめられませんでした: ${message}`,
      elSet: '設定済み',
      elUnset: '未設定（記録できません）',
      anSet: '設定済み',
      anUnset: '未設定（翻訳は使えません）',
      apiKeysLink: 'API キーのページ',
      apiKeysBefore: 'キーの作り直しは ',
      apiKeysAfter: ' で（紹介リンクではありません）。',
      anNote: '翻訳は、文字起こしした発言に対して行います。',
    },
    translation: {
      title: '翻訳',
      quality: '翻訳の質',
      qualityOptions: { haiku_only: '速さ重視（Haiku のみ）', haiku_opus: '質重視（Haiku で仮訳 → Opus で仕上げ）' },
      qualityNote: '翻訳の ON / OFF は、画面の上の「翻訳」で切り替えます。',
      target: '翻訳先の言語',
      skipSame: '翻訳先と同じ言語の発言は翻訳しない（費用の節約）',
    },
    terms: {
      title: '用語集・会議の説明',
      lead: '人名・社名・専門用語を入れておくと、文字起こしと翻訳の精度が上がります。',
      keyterms: '用語集（1 行に 1 語）',
      counter: (words: number, maxWords: number, chars: number, maxChars: number, over: boolean): string =>
        `${words} / ${maxWords} 語・${chars} / ${maxChars} 文字${over ? '（上限を超えた分は保存のときに切り捨てます）' : ''}`,
      context: '会議の説明（議題・プロジェクト名など）',
    },
    audio: {
      title: '音声',
      mic: '自分のマイクの声も記録する',
      echo: 'マイクのエコーを消す（おすすめ。変えると次の記録から）',
      vad: '無音のあいだは送らない（費用と誤認識を減らす）',
      details: '詳しい調整（感度・語頭・語尾）',
      detailsLead: '発話と判定する音量、語頭の欠けを防ぐ長さ、語尾の欠けを防ぐ長さを調整できます。ふつうは変える必要はありません。',
      threshold: '発話と判定する音量（dBFS、-50〜-20。小さいほど小さな声にも反応）',
      preRoll: '語頭の欠けを防ぐ長さ（ミリ秒、300〜500）',
      hangover: '語尾の欠けを防ぐ長さ（ミリ秒、500〜1000）',
    },
    data: {
      title: 'データ',
      lead: (n: number | null): string =>
        `会議の記録は、このブラウザの中に保存されています${n === null ? '' : `（会議 ${n} 件）`}。ブラウザのデータを消すと、記録も消えます。大事な記録は書き出して保管してください。`,
      exportAll: 'すべて書き出す（JSON）',
      deleteAll: 'キーと記録をすべて消す',
      // 消すのはキーと会議の記録だけ（Step 2 監査 N-3）。用語集・会議の説明などの設定は残ることを書く
      confirmDeleteAll:
        'このブラウザに保存した API キーと、すべての会議の記録を消します。元に戻せません。用語集・会議の説明・翻訳や表示の設定は消さずに残します。消しますか？',
      deleteAllLive: '記録中・デモの再生中は消せません',
      exportFailed: (message: string): string => `書き出せませんでした: ${message}`,
      deleteFailed: (message: string): string => `消せませんでした: ${message}`,
    },
    cancel: 'キャンセル',
    save: '保存',
    saveFailed: '設定を localStorage に保存できませんでした。',
  },

  demo: {
    label: 'デモ',
    text: '用意された会話を再生しています。録音も API キーも使っていません。表示の切り替えは試せます。デモの会話は保存しません。',
    ended: 'デモが終わりました。デモの会話は保存していません。',
    stop: '■ デモを止める',
    setKey: 'デモを終えてキーを設定する',
    sessionTitle: 'デモ（保存しません）',
    speed: 'デモの再生速度',
    startFailed: (message: string): string => `デモを開始できませんでした: ${message}`,
  },
} as const;
