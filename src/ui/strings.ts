/**
 * 画面の文言の辞書（日本語・英語。Phase 2 / Step 6 で 2 つにした。docs/phase2_step6_plan.md §3-1）。
 * - 日本語の辞書（JA）から型（Strings）を作り、英語の辞書（EN）をその型で宣言する。英語に抜け・型の違いがあれば typecheck で止まる。
 * - 起動時に表示の言語を 1 回決め（UI_LANG）、その言語の辞書を S として返す。切り替えはページの読み込み直しなので、実行中に S は変わらない。
 * - LINKS・ELEVENLABS_REFERRAL_URL・ATTRIBUTION（英文のまま）は言語で変えない。
 * 料金・無料枠の記載には時点を添え、公式ページへリンクする（CLAUDE.md §4-B-5・6）。
 * 根拠: docs/affiliate_terms_notes.md「ElevenLabs の料金」、docs/phase2_research.md §2・§3。
 */
import type { UiLanguage } from '../types/contracts';
import { loadSettings } from '../settings/settingsStore';
import { browserLanguages, resolveUiLanguage } from '../settings/uiLanguage';

/** 文中のリンク。紹介リンク（affiliate）は使わない（紹介リンクは keyPanel の 1 か所だけ） */
export interface RichLink {
  text: string;
  href: string;
}
export type RichText = readonly (string | RichLink)[];

export const LINKS = {
  /** 店頭版（Vertalingo 店頭通訳）。別のアプリで、紹介リンクではない（2026-12-30: サービスの入口） */
  shopApp: 'https://talk.vertalingo.com/',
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
  /** Gemini の API キーの作成のページ（Google AI Studio。紹介リンクではない。Phase 2 / Step 7-B） */
  geminiApiKeys: 'https://aistudio.google.com/apikey',
  /** Gemini の料金と無料枠のページ（無料枠のデータの扱いの出典: docs/api_spec_verified.md §6.6.6） */
  /** Gemini API の追加利用規約（無料枠のデータの扱い。Phase 2 / Step 7-B） */
  geminiTerms: 'https://ai.google.dev/gemini-api/terms',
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

/** 言語の名前（各言語での名前。表示の言語の選択肢に使う。どちらの画面でも同じ文字にする） */
export const LANGUAGE_ENDONYMS: Readonly<Record<UiLanguage, string>> = { ja: '日本語', en: 'English' };

// ============================================================================
// 日本語の辞書（型の元）
// ============================================================================

/** 料金・無料枠を確かめた時点 */
const AS_OF = '2026 年 12 月時点';

const FREE_PLAN_CONDITION: RichText = [
  'ElevenLabs の利用規約では、無料プランは非商用の目的での利用に限られています。ご自分の使い方があてはまるかは、',
  { text: 'ElevenLabs の利用規約', href: LINKS.elevenLabsTerms },
  ' で確かめてください。',
];

/** 一時停止の時間など（60000 → 「1 分」、30000 → 「30 秒」） */
const jaDuration = (ms: number): string => (ms >= 60_000 && ms % 60_000 === 0 ? `${ms / 60_000} 分` : `${Math.ceil(ms / 1000)} 秒`);

const JA = {
  appName: 'Vertalingo',
  /** ページの題名（タブ・検索結果）。先頭はアプリ名にする（CLAUDE.md §4-B-3）。index.html の <title> と揃える */
  pageTitle: 'Vertalingo — Web会議のリアルタイム文字起こし・翻訳',

  /** 利用規約・プライバシーポリシーへのリンク（別の URL。記録を止めないよう新しいタブで開く。Phase 2 / Step 3。英語版は /en/terms・/en/privacy: Step 6-B） */
  legal: {
    label: '規約とポリシー',
    terms: '利用規約',
    termsHref: '/terms',
    privacy: 'プライバシーポリシー',
    privacyHref: '/privacy',
  },

  /** サービスの入口（会議版と店頭版。キー未設定の人の最初の画面と、設定画面の下。2026-12-30） */
  entry: {
    label: 'どこで使いますか？',
    lead: 'Vertalingo は、話した言葉をその場で文字にして、翻訳するサービスです。',
    note: '自分の API キーで動きます。キーも、話した内容の記録も、運営者のサーバーには保存しません。',
    back: '← 最初の画面に戻る',
    meetingTitle: '会議で使う',
    meetingBody: 'Web 会議の声を、話者ごとに文字起こし。翻訳も足せます。',
    /** 記録できない端末（スマートフォンなど） */
    meetingBodyNoRecord: '会議中のその場の文字起こしは、パソコンの Chrome / Edge で。このブラウザでは、録音した音声ファイルを文字起こしできます。',
    shopTitle: 'お店で使う',
    shopBody: '店員と海外のお客さまの会話を、1 台の端末で通訳します。「Vertalingo 店頭通訳」に移ります。',
    /** キーを設定した人の、記録の前の画面の一番下（広い画面ではヘッダーのボタンの説明）に出す */
    readyShopShort: 'お店で通訳',
    readyShop: 'お店で使うときは「Vertalingo 店頭通訳」へ',
    settingsLead: 'お店での接客に使うときは ',
    settingsLink: 'Vertalingo 店頭通訳',
    settingsTail: ' をどうぞ（別のアプリです。紹介リンクではありません）',
  },

  /** 表示の言語の切り替え（Phase 2 / Step 6。設定画面とようこそ画面の下） */
  uiLanguage: {
    label: '表示の言語',
    /** ようこそ画面の下の切り替え（日本語が読めない人にも分かるよう、英語を並べる） */
    welcomeLabel: '表示の言語 / Language',
    auto: 'ブラウザに合わせる',
    note: '変えると、設定を保存してページを読み込み直します。',
    recordingDisabled: '記録中は変えられません（読み込み直すと記録が止まるため）',
    saveFailed: '表示の言語を保存できませんでした。',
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
        body: ['文字起こしした発言を翻訳します。Claude（Anthropic）か Gemini（Google）のキーを足すと、発言の横に訳文が並びます。あとからでも設定できます。'] satisfies RichText,
      },
    ],
    /** 記録できない端末（スマートフォン）で、2 番目の手順の代わりに出す（Phase 2 / Step 8-B） */
    fileStep: {
      title: '録音した音声ファイルを選んで、文字起こしする',
      body: ['録音アプリなどで録音したファイルを読み込みます。会議をその場で記録するには、パソコンの Chrome / Edge が必要です。'] satisfies RichText,
    },
    /** 記録できない端末（スマートフォンなど）で、見出しと説明の代わりに出す（2026-12-30） */
    noRecord: {
      title: '録音した会議を、話者ごとに文字に。必要なら翻訳も。',
      lead: '録音した音声ファイルを読み込んで文字にします。自分の API キーで動き、キーも会議の記録も、運営者のサーバーには保存しません（音声は、ブラウザから ElevenLabs に直接送ります）。',
      canTitle: 'このブラウザでできること',
      can: ['録音した音声ファイルの文字起こし', '文字起こしした内容の翻訳（翻訳のキーがあるとき）', 'このブラウザに保存した記録を見る・書き出す'],
      cannotTitle: 'できないこと',
      cannot: 'Zoom・Google Meet・Teams などの会議の声を、その場で文字起こし・翻訳すること。スマートフォンや一部のブラウザは、会議の音声を受け取れないためです。パソコンの Chrome か Edge で vertalingo.com を開くとできます。',
    },
    setKey: 'キーを設定する',
    /** 閲覧専用のタブでは、キーの設定とデモのボタンを押せなくし、理由をこの文で示す */
    readOnlyNote: 'このアプリは別のタブで開かれているため、このタブは閲覧専用です',
    demoLead: '先に見た目を確かめたい人は、デモを再生できます。キーも録音も使わず、この画面に用意された会話が流れます。',
    demo: '▶ デモを再生',
    facts: [
      {
        title: 'キーと記録の置き場所',
        body: [
          'どちらもこのブラウザの中に保存し、運営者のサーバーには保存しません。運営者のサーバーは、文字起こしの接続用の一時トークンを発行するだけです（そのときキーが一度通りますが、記録しません）。音声は ElevenLabs に、翻訳する発言は選んだ翻訳の会社（Anthropic か Google）に、ブラウザから直接送ります（そこでの扱いは各社のポリシーに従います）。',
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
        body: ['パソコンの Chrome / Edge。ブラウザ版の会議はどの OS でも。デスクトップアプリの会議は Windows のみ。録音した音声ファイルの文字起こしは、スマートフォンのブラウザでもできます。'] satisfies RichText,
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
    translationBody: '翻訳は、文字起こしした発言に対して行います。そのため、先に上の文字起こしのキーが必要です。Claude（Anthropic）か Gemini（Google）の API キーを入れると、発言の横に訳文が並びます。両方入れたときの方式は、設定の「翻訳」で選べます。キーなしで使えるブラウザ内蔵翻訳（Chrome など）も、設定の「翻訳」で選べます。',
    anthropicLabel: 'Anthropic（Claude）の API キー（任意）',
    /** Phase 2 / Step 7-B */
    geminiLabel: 'Google の Gemini の API キー（任意）',
    later: 'あとで',
    save: '保存して記録の準備へ',
    saveFailed: 'キーを localStorage に保存できませんでした。',
  },

  /**
   * トークン発行のエラー（画面の側の文。Phase 2 / Step 6 で Worker から移した: Step 1 の再監査 N-a）。
   * Worker は種類（code・detail・upstreamStatus）だけを返し、src/stt/tokenClient.ts がここから文を選ぶ。キーの値は決して入れない（CLAUDE.md §3-1）
   */
  token: {
    /** 画面の側でキーが空だった（Worker に送らない） */
    noKey: 'ElevenLabs API キーが設定されていません。',
    /**
     * Worker に届かなかった（通信のエラー）。会社の Cloudflare WARP の下では、ページは開くのにキーを送るこの通信だけが止まり、
     * WARP を一時停止すると動いた（2026-12-10。docs/phase2_research.md §6）。次の一手として、ネットワークを疑う案内を添える
     */
    unreachable: 'トークン発行 API に接続できませんでした。会社のネットワーク・VPN・Cloudflare WARP などで通信が止められていることがあります。切るか、別のネットワークで試してください。',
    /** Worker の応答が読めない・種類が分からない（途中の機器が別の応答を返したときもここ。unreachable と同じ案内を添える） */
    failed: (status: number): string =>
      `トークン発行に失敗しました（HTTP ${status}）。会社のネットワーク・VPN・Cloudflare WARP などで通信が止められていることがあります。切るか、別のネットワークで試してください。`,
    missingKey: 'ElevenLabs API キーが指定されていません。',
    /** キーの一覧に出る ID を貼り付けた（ElevenLabs の api_key_id_used_as_api_key。docs/phase2_research.md §3） */
    keyIdUsedAsKey:
      'ElevenLabs が値を拒否しました: これは API キーではなく、キーの ID です。キーを作ったときに一度だけ表示される「sk_」で始まる値を設定してください。',
    authFailed: (status: number | null): string => `ElevenLabs が API キーを拒否しました${status === null ? '' : `（HTTP ${status}）`}。`,
    upstreamUnreachable: 'ElevenLabs に接続できませんでした。',
    upstreamFailed: (status: number | null): string => `ElevenLabs のトークン発行に失敗しました${status === null ? '' : `（HTTP ${status}）`}。`,
    upstreamUnreadable: 'ElevenLabs の応答を読み取れませんでした。',
    upstreamNoToken: 'ElevenLabs の応答にトークンがありませんでした。',
    /** 同じ接続元からのトークン発行が多すぎる（連打対策。Phase 2 / Step 3） */
    rateLimited: '接続の要求が短い時間に多すぎます。少し待ってから、もう一度試してください。',
  },

  /** ヘッダー（UX 案の画面 3・4。Phase 2 / Step 2） */
  header: {
    record: '● 記録開始',
    stop: '■ 停止',
    stopping: '■ 停止中…',
    /** 文字起こしの一時停止（Phase 2 / Step 6.5。記録中だけ出す） */
    pauseRec: '⏸ 一時停止',
    resumeRec: '▶ 再開',
    pausingRec: '⏸ 止めています…',
    resumingRec: '▶ 再開しています…',
    pauseTitle: '文字起こしを一時停止する（音声を送りません。画面共有はそのままで、再開すると同じ会議の続きに記録します）',
    resumeTitle: '文字起こしを再開する（同じ会議の続きに記録します）',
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
    metersTitle: '音量（会議音声／マイク）',
    meterMeeting: '会議',
    meterMic: 'マイク',
    vadLampTitle: '発話検知（送信中に点灯）',
    vadActive: '発話検知: 送信中',
    vadIdle: '発話検知: 無音（送信していません）',
    mic: (on: boolean): string => `マイク: ${on ? 'ON' : 'OFF'}`,
    micTitle: '自分のマイク音声を記録に含める',
    translation: (on: boolean): string => `翻訳: ${on ? 'ON' : 'OFF'}`,
    translationDemo: '翻訳: ON（デモ）',
    translationDemoTitle: 'デモではダミーの翻訳を表示しています',
    /** 翻訳の方式と段（Phase 2 / Step 7-B で方式の名前を入れた） */
    translationModeTitle: (provider: string, mode: 'haiku_only' | 'haiku_opus' | 'off'): string =>
      mode === 'off' ? `翻訳: OFF（方式: ${provider}）` : `翻訳の方式: ${provider}・${mode === 'haiku_opus' ? '仮訳 → 仕上げの 2 段階' : '仮訳のみ'}`,
    translationNoKeyTitle: (provider: string): string => `${provider} の API キー未設定（クリックで設定を開く）`,
    translationUnsupportedTitle: 'このブラウザではブラウザ内蔵翻訳を使えません（クリックで設定を開く）',
    /** 翻訳の方式の短い名前（Phase 2 / Step 7-B） */
    translationFileTitle: '音声ファイルの会議では、リアルタイムの翻訳は使いません。翻訳は「この会議を翻訳」で追加します',
    providerNames: { anthropic: 'Claude', gemini: 'Gemini', browser: 'ブラウザ内蔵翻訳' },
    displayModeGroup: '表示モード',
    displayModes: { dual: '原文+翻訳', translation_only: '翻訳のみ', original_only: '原文のみ' },
    originalOnlyTitle: '翻訳も OFF になります（「翻訳: OFF」を押すと元の表示に戻ります）',
    follow: '⏸ 追従停止',
    resume: '▶ 追従再開',
    followTitle: '自動スクロール追従の停止／再開',
  },

  /** 接続の状態（ヘッダーの左） */
  status: {
    title: '接続ステータス',
    idle: '○ 待機中',
    connecting: '◌ 接続中…',
    connected: '● 文字起こし中',
    reconnecting: '◌ 再接続中…',
    error: '× エラー',
    demoPlaying: '● 再生中（デモ）',
    /** 記録中の idle は、無音が続いて切断され、次の発話を待っている状態 */
    standby: '○ 無音待機中',
    /** 一時停止中（Phase 2 / Step 6.5） */
    paused: '⏸ 一時停止中（音声は送っていません）',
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
    /** 音声処理のファイルを読み込めなかった（会社のネットワーク・VPN・WARP などで止められたとき。docs/phase2_research.md §6） */
    workletLoadFailed:
      '音声処理のファイルを読み込めませんでした。会社のネットワーク・VPN・Cloudflare WARP などで通信が止められていることがあります。切るか、別のネットワークで、ページを読み込み直してから試してください。',
    startFailed: (message: string): string => `記録を開始できませんでした: ${message}`,
    /** 再開に失敗した（一時停止のまま。画面共有は保っている。Phase 2 / Step 6.5） */
    resumeFailedTitle: '再開できませんでした',
    resumeFailed: (message: string): string =>
      `文字起こしを再開できませんでした: ${message}。一時停止のままです。もう一度「再開」を押すか、「停止」で記録を終えてください。`,
    /** 音声を捨てた警告に、どの記録についてかを付ける（記録の終了後も残るため。再々監査 N-e） */
    warningFor: (title: string, message: string): string => `「${title}」: ${message}`,
    meetingEnded: '会議音声の共有が終了したため、記録を停止しました。',
    sttFatal: (message: string): string => `文字起こしを続けられないため、記録を停止しました: ${message}`,
    micNotAllowed: 'マイクの使用が許可されませんでした',
    micNotFound: 'マイクが見つかりませんでした',
    micFailed: (errorName: string): string => `マイクを取得できませんでした（${errorName}）`,
    micEnded: 'マイクが切断されました。会議音声の記録は続けています。',
    /** マイクが使えないので会議の音声だけで続ける（reason は上の mic* の文） */
    micFallback: (reason: string): string => `${reason}。会議音声だけで記録します。`,
  },

  /** 会議の音声の取得（src/audio/displayCapture.ts の CaptureError の文） */
  captureErrors: {
    unsupported: 'このブラウザは画面共有（getDisplayMedia）に対応していません。Chrome または Edge を使ってください。',
    cancelled: '共有がキャンセルされました。',
    failed: (errorName: string): string => `画面共有を開始できませんでした（${errorName}）。`,
    noAudio: '共有に音声が含まれていません。',
  },

  /** 文字起こし（ElevenLabs Scribe）の接続の文（src/stt/。再接続の方針は層の中のまま、文だけをここから選ぶ） */
  stt: {
    /** サーバーからのエラーの種類ごとの文（docs/api_spec_verified.md §2.4。種類は elevenLabsScribeAdapter の表と同じ） */
    events: {
      auth_error: '認証に失敗しました（API キー・トークンを確認してください）',
      quota_exceeded: 'ElevenLabs の利用枠を超えました',
      unaccepted_terms: 'ElevenLabs で Scribe の利用規約に同意してください',
      invalid_request: '接続パラメータが拒否されました',
      input_error: '音声データの形式が拒否されました',
      chunk_size_exceeded: '音声チャンクが大きすぎます',
      commit_throttled: 'コミットが多すぎます',
      rate_limited: 'レート制限されました',
      queue_overflow: 'サーバーが混雑しています',
      resource_exhausted: 'サーバーのリソースが不足しています',
      session_time_limit_exceeded: 'セッションの最大時間に達しました',
      insufficient_audio_activity: '音声のない状態が続いたため切断されました',
      transcriber_error: '文字起こしサーバーでエラーが発生しました',
      error: 'エラーが発生しました',
    },
    aborted: '接続を中止しました',
    wsCreateFailed: 'WebSocket を作成できませんでした',
    idleClose: '無音が続いたため切断されました',
    closed: (code: number): string => `接続が切断されました（code ${code}）`,
    /** 送れなかった音声を捨てた（stop: 停止時に接続できていなかった / give_up: 再接続を諦めた） */
    discarded: (reason: 'stop' | 'give_up', seconds: string): string =>
      `${reason === 'stop' ? '記録の停止時に文字起こしサーバーへ接続できていなかったため' : '文字起こしサーバーへの再接続を諦めたため'}、最後の音声 ${seconds} 秒分を文字起こしできませんでした。`,
    bufferDropped: (maxSeconds: number, seconds: string): string =>
      `文字起こしサーバーに接続できない間の音声が ${maxSeconds} 秒を超えたため、古い音声 ${seconds} 秒分を破棄しました。`,
    standby: (reason: string): string => `${reason}。発話を検知すると再接続します。`,
    giveUp: (message: string, failures: number): string => `${message}（再接続に ${failures} 回続けて失敗しました）`,
    retryIn: (message: string, seconds: number): string => `${message}。${seconds} 秒後に再接続します。`,
  },

  /** 翻訳（Anthropic）のエラーの文（src/translation/。止める・再試行するの判断は層の中のまま、文だけをここから選ぶ） */
  anthropic: {
    /** 区切り（サーバーの文を後ろに付ける） */
    detail: (serverMessage: string): string => `: ${serverMessage}`,
    corsOrg: 'この Anthropic の組織はブラウザからの利用が許可されていません（ゼロデータ保持の組織など）。キーは有効でも翻訳できません',
    http400: (detail: string): string => `リクエストが拒否されました${detail}。支出上限に達した可能性があります。Anthropic のコンソールで確認できます`,
    http401: (detail: string): string => `Anthropic API キーが無効です${detail}。API キーを確認してください`,
    http402: (detail: string): string => `Anthropic の支払い情報に問題があります（残高不足など）${detail}。Anthropic のコンソールで残高を確認してください`,
    http403: (detail: string): string => `Anthropic API の権限がありません${detail}。API キーを確認してください`,
    http404: (detail: string): string => `Anthropic API の対象が見つかりません${detail}`,
    http413: (detail: string): string => `翻訳リクエストが大きすぎます${detail}`,
    http429: (detail: string): string => `Anthropic API のレート制限です${detail}`,
    http529: (detail: string): string => `Anthropic API が過負荷です${detail}`,
    httpOther: (status: number, errorType: string | null, detail: string): string =>
      `Anthropic API エラー（HTTP ${status}${errorType ? ` ${errorType}` : ''}）${detail}`,
    timeout: (seconds: number): string => `Anthropic API の応答が ${seconds} 秒以内にありませんでした`,
    network: 'Anthropic API に接続できませんでした（ネットワークエラー）',
    unreadable: 'Anthropic API の応答を読めませんでした',
    refusal: 'Claude が翻訳を拒否しました（refusal）',
    maxTokens: '訳文が出力の上限（max_tokens）で途切れました',
    noDraft: 'Haiku の応答に訳文がありませんでした',
  },

  /** Gemini の API の失敗（src/translation/geminiClient.ts。Phase 2 / Step 7-B） */
  gemini: {
    detail: (serverMessage: string): string => `: ${serverMessage}`,
    keyInvalid: (detail: string): string => `Gemini の API キーが無効です${detail}。API キーを確認してください`,
    http400: (detail: string): string => `Gemini へのリクエストが拒否されました${detail}`,
    http403: (detail: string): string => `Gemini API の権限がありません${detail}。API キーとプロジェクトを Google AI Studio で確認してください`,
    http404: (detail: string): string => `Gemini のモデルが見つかりません${detail}`,
    http429: (detail: string): string => `Gemini API の利用の上限です${detail}`,
    http5xx: (status: number, detail: string): string => `Gemini API が一時的に使えません（HTTP ${status}）${detail}`,
    httpOther: (status: number, errorStatus: string | null, detail: string): string =>
      `Gemini API エラー（HTTP ${status}${errorStatus ? ` ${errorStatus}` : ''}）${detail}`,
    timeout: (seconds: number): string => `Gemini API の応答が ${seconds} 秒以内にありませんでした`,
    network: 'Gemini API に接続できませんでした（ネットワークエラー）',
    unreadable: 'Gemini API の応答を読めませんでした',
    blocked: 'Gemini が訳文を返しませんでした（安全のための制限など）',
    maxTokens: '訳文が出力の上限（maxOutputTokens）で途切れました',
    noDraft: 'Gemini の応答に訳文がありませんでした',
  },

  /** ブラウザ内蔵翻訳（Chrome の Translator API。Phase 2 / Step 7-C） */
  browserTranslation: {
    unsupported: 'このブラウザではブラウザ内蔵翻訳を使えません',
    unknownLanguage: '発言の言語が判定できなかったため、ブラウザ内蔵翻訳では訳しません',
    unsupportedPair: (source: string, target: string): string => `ブラウザ内蔵翻訳はこの言語の組み合わせ（${source} → ${target}）に対応していません`,
    needsPreparation: (source: string, target: string): string =>
      `ブラウザ内蔵翻訳の準備（${source} → ${target} の言語のデータのダウンロード）がまだです`,
    tooLong: '発言が長すぎて、ブラウザ内蔵翻訳で一度に訳せませんでした',
    failed: (message: string): string => `ブラウザ内蔵翻訳に失敗しました: ${message}`,
    empty: 'ブラウザ内蔵翻訳が訳文を返しませんでした',
    noRefine: 'ブラウザ内蔵翻訳には仕上げの段がありません',
    /** 準備の帯（黄。押すまで何もしない: docs/phase2_step7_plan.md §2 の 8） */
    prepareTitle: '翻訳の準備が要ります',
    preparingTitle: 'ブラウザ内蔵翻訳の準備',
    prepareBody: (pairs: string): string =>
      `ブラウザ内蔵翻訳で ${pairs} を訳すには、言語のデータのダウンロードが要ります。文字起こしと記録は続いています。`,
    prepareAction: '翻訳の準備（ダウンロード）',
    preparing: (percent: number | null): string => `ブラウザ内蔵翻訳の準備中です${percent === null ? '' : `（${percent}%）`}。文字起こしと記録は続いています。`,
    prepared: 'ブラウザ内蔵翻訳の準備ができました。次の発言から訳します。',
    prepareFailed: (message: string): string => `ブラウザ内蔵翻訳の準備に失敗しました: ${message}。ネットワークを確かめて、もう一度押してください。文字起こしと記録は続いています。`,
  },

  /** 翻訳エンジンの文（src/translation/translationEngine.ts。一時停止・再開の動きは変えない） */
  translationEngine: {
    refineFailed: (message: string): string => `精製に失敗したため仮訳を表示しています: ${message}`,
    missingInRefine: '精製の結果にこの発言が含まれていなかったため、仮訳を表示しています',
    paused: (message: string, note: string): string => `翻訳を一時停止中（${message}）。${note}`,
    /** キーなどの問題で止めた（同じキーでは直らない）。every は「1 分ごとに確認」 */
    every: (pauseMs: number): string => `${jaDuration(pauseMs)}ごとに確認`,
    checking: (every: string): string => `${every}しています`,
    stopped: (message: string, every: string): string => `${message}。翻訳を止めています（${every}）`,
    resumeAfter: (retryAfterMs: number): string => `${jaDuration(retryAfterMs)}後に自動で再開します`,
    spendLimit: (pauseMs: number): string =>
      `支出上限に達した可能性があります。解除されるまで翻訳は止まります（${jaDuration(pauseMs)}ごとに確認）。上限は Anthropic のコンソールで確認できます`,
    /** Gemini の 429 で待つ時間がわからない（1 日の上限など。Phase 2 / Step 7-B） */
    quotaLimit: (pauseMs: number): string =>
      `利用の上限（無料枠の 1 日の上限など）に達した可能性があります。解除されるまで翻訳は止まります（${jaDuration(pauseMs)}ごとに確認）。上限は Google AI Studio で確認できます`,
    withNote: (message: string, note: string): string => `${message}。${note}`,
    /** 翻訳の途中でページが閉じられた発言（保存した記録に残る） */
    interrupted: '翻訳が完了する前にページが閉じられました',
  },

  /** 会議の情報の行（UX 案の画面 4） */
  sessionBar: {
    live: '記録中',
    paused: '一時停止中',
    viewing: '閲覧中',
    segments: (n: number): string => `発言 ${n} 件`,
    cost: (usd: number): string => (usd === 0 ? '推定費用 $0' : usd < 0.01 ? '推定費用 $0.01 未満' : `推定費用 $${usd.toFixed(2)}`),
    costTitle: (sttTime: string, usd: number): string => `文字起こし ${sttTime}・推定費用 ${usd.toFixed(4)}（各サービスの料金から計算した目安）`,
    /** Phase 2 / Step 7-C */
    browserFree: '翻訳: ブラウザ内蔵（費用なし）',
    /** 発言数・費用などを並べる区切り */
    separator: ' ・ ',
    translationOn: (lang: string, mode: string): string => `翻訳: ${lang}へ（${mode}）`,
    modeShort: { haiku_only: '仮訳のみ', haiku_opus: '仮訳 → 仕上げ' },
    /** 方式の名前と段（「Claude・仮訳 → 仕上げ」。Phase 2 / Step 7-B） */
    providerMode: (provider: string, mode: string): string => `${provider}・${mode}`,
    translationOff: '翻訳: OFF（文字起こしのみ）',
    translationNoKey: '翻訳: キー未設定（原文のみ）',
    /** 音声ファイルから作った会議を表示している（Phase 2 / Step 8-A。訳があれば Step 8-C の文） */
    fileSession: '音声ファイルの文字起こし（翻訳なし・時刻は音声の先頭から）',
    fileSessionTranslated: (lang: string): string => `音声ファイルの文字起こし（${lang}の訳あり・時刻は音声の先頭から）`,
    /** 翻訳が OFF のまま、保存した訳を見ている（Phase 2 / Step 8-C） */
    savedTranslation: (lang: string): string => `保存した訳を表示できます（${lang}）`,
    /** 記録のあとの翻訳のボタン（Phase 2 / Step 8-C） */
    translateSession: 'この会議を翻訳',
    translateRest: (n: number): string => `残りを翻訳（${n}）`,
    translateAgain: (lang: string): string => `${lang}に訳し直す`,
    translateTitle: '文字起こしした発言を、あとからまとめて翻訳します。押すと料金の目安を出します（まだ送りません）',
    /** ブラウザ内蔵翻訳を選んだが、このブラウザで使えない（Phase 2 / Step 7-C） */
    translationUnsupported: '翻訳: このブラウザではブラウザ内蔵翻訳を使えません（原文のみ）',
    renameTitle: 'クリックでタイトルを変える',
    renameLabel: '会議のタイトル',
    renameFailed: (message: string): string => `タイトルを変えられませんでした: ${message}`,
    speakerRenameFailed: (message: string): string => `話者の名前を変えられませんでした: ${message}`,
    closeView: 'この会議を閉じる',
  },

  /** 記録の表示 */
  timeline: {
    waiting: '会議の音声を待っています。話し始めると、ここに文字が出ます。',
    /** 一時停止した区間の区切りの行（Phase 2 / Step 6.5） */
    pauseMark: (from: string, to: string): string => `⏸ 一時停止 ${from}〜${to}（この間は記録していません）`,
    /** 話者名の変更（Phase 2 / Step 7-A） */
    renameSpeakerTitle: '押すと名前を変えられます（この会議のこの話者の発言すべてに効きます）',
    renameSpeakerLabel: (speaker: string): string => `${speaker} の名前`,
    renameSpeakerHint: 'Enter で決定・Esc で取り消し。空にすると元の名前に戻ります',
    colOriginal: '原文 (Original)',
    colTranslation: '翻訳 (Translation)',
    newBadge: '↓ 新着の発言があります',
    newCount: (n: number): string => `↓ 新着の発言が ${n} 件あります`,
    backToLatest: '↓ 最新の発言へ戻る（追従再開）',
    speaking: '発話中…',
    afterCommit: '（確定後に翻訳）',
    originalCollapsed: '原文 ▸',
    originalExpanded: '原文 ▾',
    sameLanguage: '＝原文（同一言語）',
    translating: '翻訳中…',
    refining: '精製中',
    refiningTitle: '仕上げ中（仮訳を表示中）',
    failed: '⚠ 翻訳失敗',
    modelDraft: (model: string): string => `仮訳: ${model}`,
    /** ブラウザ内蔵翻訳の訳文（モデル名の代わり。Phase 2 / Step 7-C） */
    browserModel: 'ブラウザ内蔵（費用なし）',
    modelRefine: (model: string): string => `精製: ${model}`,
  },

  /** 記録の前（キー設定済み・会議を表示していない。UX 案の画面 3） */
  ready: {
    title: '準備ができました',
    lead: '会議を開いてから「記録開始」を押してください。次に開く画面で、会議のタブを音声つきで共有します。',
    record: '● 記録開始',
    /** 音声ファイルの文字起こし（Phase 2 / Step 8-A） */
    file: '音声ファイルを文字起こし',
    fileNote: '録音した MP3 などを読み込みます',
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
    /** 記録できない端末（スマートフォン）の画面（Phase 2 / Step 8-B） */
    phoneTitle: '録音した音声ファイルを文字起こしできます',
    phoneLead:
      '録音アプリなどで録音したファイルを選んでください。iPhone のボイスメモは、先に共有から「“ファイル”に保存」をすると選べます。',
    phoneStorage:
      'iPhone の Safari では、このページを操作しないまま Safari を 7 日分使うと、保存した記録とキーが消えることがあります。大事な記録は早めに「書き出し」で取り出してください。',
    // 記録は端末ごとで同期しないので、パソコンの記録は見られない。「過去の記録を見る」とは書かない（2026-12-08 の決定）
    cannotRecord: 'スマートフォンでは記録できません（会議の音声を取れないため）。記録はパソコンの Chrome / Edge で行ってください。',
    openHistory: '履歴を開く',
  },

  /** 音声ファイルの文字起こし（Phase 2 / Step 8-A） */
  fileImport: {
    title: '音声ファイルの文字起こし',
    size: (mb: number): string => `（${mb < 0.1 ? '0.1 MB 未満' : `${mb.toFixed(1)} MB`}）`,
    readingDuration: '音声の長さを調べています…',
    estimate: (duration: string, usd: number, withKeyterms: boolean): string =>
      `長さ ${duration} · 文字起こしの料金の目安: ${usd < 0.001 ? '$0.001 未満' : `約 $${usd.toFixed(usd < 0.1 ? 3 : 2)}`}${withKeyterms ? '（用語集の追加料金を含む）' : ''}`,
    estimateUnknown: (usdPerHour: number, withKeyterms: boolean): string =>
      `音声の長さを読み取れませんでした。文字起こしの料金の目安: 1 時間あたり約 $${usdPerHour.toFixed(2)}${withKeyterms ? '（用語集の追加料金を含む）' : ''}`,
    notes: [
      'ファイルはこのブラウザから ElevenLabs に直接送ります。運営者のサーバーは通りません。料金は自分の ElevenLabs のアカウントにかかります（目安は 2026 年 12 月時点の単価）。',
      '録音されている人の同意と、ファイルを使う権利を確かめてから始めてください。翻訳が必要なら、文字起こしのあとに「この会議を翻訳」で追加できます。',
    ],
    start: '文字起こしを始める',
    retry: 'もう一度始める',
    chooseOther: '別のファイルを選ぶ',
    close: '閉じる',
    abort: '取り消す',
    uploading: (percent: number): string => `ファイルを送っています… ${percent}%`,
    transcribing: '文字起こしをしています…（送り終わったので、ここで取り消しても料金がかかることがあります）',
    keepOpen: '終わるまで、このページを閉じないでください。',
    /** スマートフォン（Phase 2 / Step 8-B） */
    keepOpenPhone: '終わるまで、画面を消したり、別のアプリやタブに移ったりしないでください。通信が切れて、料金だけかかることがあります。',
    cancelled: '取り消しました。',
    maybeCharged: 'ElevenLabs では処理が済んでいて、料金がかかっていることがあります。やり直すと、もう一度料金がかかることがあります。',
    errorEmpty: 'このファイルは空です。別のファイルを選んでください。',
    errorTooLarge: 'ファイルが大きすぎます（5 GB 未満にしてください）。',
    errorNotAudio: '音声・動画のファイルではないようです。MP3・M4A・WAV などを選んでください。',
    errorInvalidAudio: '音声として読み取れませんでした。ファイルが壊れていないか、再生できるかを確かめてください。',
    errorQuota: 'ElevenLabs の利用枠か残高が足りません。ElevenLabs のサイトで確かめてください。',
    errorBusy: 'ElevenLabs が混み合っているか、同時に使える数を超えています。少し待ってから、もう一度試してください。',
    errorUpstream: (status: number, detail: string): string => `文字起こしに失敗しました（HTTP ${status}${detail ? `: ${detail}` : ''}）。`,
    errorNetwork:
      'ElevenLabs との通信が切れました。会社のネットワーク・VPN・Cloudflare WARP などで、ファイルの送信が止められていることもあります。',
    errorSuspended: 'ElevenLabs との通信が切れました。画面が消えたか、別のアプリやタブに移ったためかもしれません。やり直すときは、終わるまでこのページを開いたままにしてください。',
    errorUnreadable: 'ElevenLabs の応答を読み取れませんでした。',
    errorBusyHere: '記録またはデモの途中です。終わってから始めてください。',
    errorNoSpeech: '話し声が見つかりませんでした。記録は保存していません。',
  },

  /** 記録のあとの翻訳のパネル（Phase 2 / Step 8-C） */
  sessionTranslate: {
    title: 'この会議を翻訳',
    summary: (n: number, lang: string): string => `${n} 件の発言を${lang}に翻訳します。翻訳先は設定で変えられます。`,
    nothing: (lang: string): string => `${lang}に翻訳する発言はありません。ほかの言語に翻訳するときは、設定で翻訳先を変えてください。`,
    replace: (lang: string): string => `この会議には${lang}の訳があります。始めると${lang}の訳は消え、新しい訳に置き換わります。`,
    noKey: '翻訳には Claude（Anthropic）か Gemini（Google）の API キーが必要です。設定で追加してください。',
    openSettings: '設定を開く',
    model: '翻訳に使うモデル',
    estimate: (usd: number): string => `翻訳の料金の目安: ${usd < 0.01 ? '$0.01 未満' : `約 $${usd.toFixed(2)}`}（2026 年 12 月時点の有料の単価で計算）`,
    notes: [
      '発言の文と話者の番号を、このブラウザから翻訳の会社に直接送ります。運営者のサーバーは通りません。料金は自分の API キーのアカウントにかかります。',
      '記録中の翻訳の設定は変わりません。',
    ],
    contextNote: '設定の「会議の説明」も一緒に送ります。この会議と関係のない説明が入っていたら、先に直してください。',
    start: '翻訳を始める',
    resume: '残りを翻訳する',
    close: '閉じる',
    abort: '取り消す',
    progress: (done: number, total: number): string => `翻訳しています… ${done} / ${total} 件`,
    keepOpen: '終わるまで、このページを閉じないでください。訳せた分から順に保存します。',
    keepOpenPhone: '終わるまで、画面を消したり、別のアプリやタブに移ったりしないでください。訳せた分から順に保存します。',
    cancelled: '取り消しました。訳せた分は残っています。送信済みの分は料金がかかることがあります。',
    failed: (message: string): string => `途中で止まりました: ${message}。訳せた分は残っています。`,
    missing: (n: number): string => `${n} 件は訳が返ってきませんでした。もう一度試せます（その分の料金がかかります）。`,
    /** 訳が返らなかった発言に付ける印の説明 */
    missingSegment: '翻訳モデルから訳が返ってきませんでした',
  },

  /** 困ったときの帯（UX 案の画面 8）。黄: 翻訳だけの問題、赤: 文字起こし・音声の問題、灰: お知らせ（CLAUDE.md §4-C-4） */
  banners: {
    more: (n: number): string => `ほか ${n} 件`,
    collapse: 'たたむ',
    close: '閉じる',
    translationTitle: '翻訳のエラー',
    translationBody: (label: string, message: string): string =>
      `${label}: ${message} — 文字起こしと保存は継続しています（失敗した発言は原文のみ、または仮訳のまま保存されます）。`,
    draftLabel: '翻訳（仮訳）のエラー',
    refineLabel: '翻訳の仕上げのエラー',
    openSettings: '設定を開く',
    sttError: (message: string): string => `文字起こしエラー: ${message}`,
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
    // パソコンの記録は見られないので、「過去の記録を見る」とは書かない（2026-12-08 の決定）
    unsupported: '会議の音声を取るには、パソコンの Chrome か Edge が必要です。録音した音声ファイルの文字起こしはできます。',
    unexpectedTitle: '予期しないエラー',
    unexpectedBody: (message: string): string => `予期しないエラーが発生しました: ${message}`,
    historyTitle: '履歴の操作に失敗しました',
    settingsTitle: '設定',
    settleFailed: (message: string): string =>
      `翻訳状態の表示の更新に失敗しました。「この会議を閉じる」を押してから、履歴でこの会議を開き直してください: ${message}`,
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

  /** 設定（UX 案の画面 5。表示の言語は Step 6 で足した） */
  settings: {
    title: '設定',
    close: '閉じる',
    nav: '設定の項目',
    keys: {
      title: 'API キー',
      lead: 'キーはこのブラウザの中だけに保存します。運営者のサーバーには保存しません。',
      elLabel: '文字起こし（ElevenLabs）',
      required: '必須',
      anLabel: '翻訳（Claude・Anthropic）',
      /** Phase 2 / Step 7-B */
      gmLabel: '翻訳（Gemini・Google）',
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
      anUnset: '未設定（Claude の翻訳は使えません）',
      gmSet: '設定済み',
      gmUnset: '未設定（Gemini の翻訳は使えません）',
      gmCheckOk: '● キーを確かめました',
      gmCheckFailed: (message: string): string => `このキーは使えませんでした: ${message}`,
      gmCheckUnavailable: (message: string): string => `今はキーを確かめられませんでした: ${message}`,
      gmApiKeysBefore: 'キーは ',
      gmApiKeysLink: 'Google AI Studio の API キーのページ',
      gmApiKeysAfter: ' で作れます（紹介リンクではありません）。',
      /** 無料枠のデータの扱い（時点と公式ページへのリンクを添える: CLAUDE.md §4-B-5） */
      gmFreeBefore: '2026 年 12 月時点の ',
      gmFreeLink: 'Gemini API の利用規約',
      gmFreeAfter: ' では、無料枠で送った会議の文と訳文は Google の製品の改善に使われ、人が読むこともあります。規約は、無料枠に機密情報や個人情報を送らないよう求めています（有料の枠では改善に使われません）。',
      apiKeysLink: 'API キーのページ',
      apiKeysBefore: 'キーの作り直しは ',
      apiKeysAfter: ' で（紹介リンクではありません）。',
      anNote: '翻訳は、文字起こしした発言に対して行います。どちらの方式を使うかは「翻訳」で選びます。',
    },
    translation: {
      title: '翻訳',
      /** Phase 2 / Step 7-B */
      provider: '翻訳の方式',
      providerOptions: { anthropic: 'Claude（Anthropic）', gemini: 'Gemini（Google）', browser: 'ブラウザ内蔵（Chrome など・キー不要）' },
      providerModels: {
        anthropic: '仮訳は Claude Haiku 5.5、仕上げは Claude Opus 5.5 を使います。',
        gemini: '仮訳は Gemini 3.5 Flash-Lite、仕上げは Gemini 4 Hydrogen を使います。',
        browser:
          'ブラウザ（Chrome など）の翻訳の機能を使います。キーも費用も要りません。仮訳だけで、用語集と会議の説明は使いません。言語の組み合わせを初めて使うときは、言語のデータのダウンロードが要ります（帯のボタンから）。',
      },
      providerNoKey: 'この方式の API キーがまだありません。上の「API キー」で入れてください。',
      /** Phase 2 / Step 7-C */
      providerUnsupported: 'このブラウザではブラウザ内蔵翻訳を使えません（2026 年 12 月時点で、パソコンの Chrome 138 以降・Edge 148 以降で使えます）。',
      providerUnsupportedSuffix: '（このブラウザでは使えません）',
      qualityBrowser: 'ブラウザ内蔵翻訳は仮訳だけです（翻訳の質の設定は Claude・Gemini のときに使います）。',
      quality: '翻訳の質',
      qualityOptions: { haiku_only: '速さ重視（仮訳のみ）', haiku_opus: '質重視（仮訳 → 仕上げ）' },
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
    display: {
      title: '表示',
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

  /** 書き出し（Markdown）の見出し・項目名（書き出すときの表示の言語。JSON の形は変えない） */
  exportMd: {
    started: '開始',
    /** 音声ファイルから作った会議（Phase 2 / Step 8-A） */
    file: 'ファイル',
    fileDuration: '音声の長さ',
    imported: '文字起こしした日時',
    updated: '最終更新',
    segments: '発言数',
    target: '翻訳先言語',
    /** 一時停止した区間（Phase 2 / Step 6.5） */
    pause: (from: string, to: string): string => `— 一時停止 ${from}〜${to}（この間は記録していません） —`,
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
    /** 接続の状態に添える説明 */
    statusDetail: 'ダミー会話を再生中',
  },
} as const;

// ============================================================================
// 辞書の型（日本語の辞書から作る。英語の辞書はこの型で宣言する）
// ============================================================================

/**
 * 文字列の値を string に広げた型（関数はそのままの引数で戻り値を広げる）。
 * - 文字列だけの並び（手順など）は readonly string[]（英語で項目の数が変わってもよい）
 * - リンクを含む文（RichText）は RichText（英語で文とリンクの並びが変わってもよい）
 */
type Widen<T> = T extends string
  ? string
  : T extends number | boolean
    ? T
    : T extends (...args: infer A) => infer R
      ? (...args: A) => Widen<R>
      : T extends readonly string[]
        ? readonly string[]
        : T extends RichText
          ? RichText
          : T extends readonly (infer E)[]
            ? readonly Widen<E>[]
            : T extends object
              ? { readonly [K in keyof T]: Widen<T[K]> }
              : T;

export type Strings = Widen<typeof JA>;

// ============================================================================
// 英語の辞書（Phase 2 / Step 6）。CLAUDE.md §4-B を英語の画面でも守る:
// PR 表記は docs/legal_drafts.md §3.1 の英文、紹介でないリンクにはそう書く、料金・無料枠には時点・非商用の条件・
// 規約と料金ページへのリンクを付ける、「公式」「提携」と読める語（official・partner など）を使わない
// ============================================================================

const EN_AS_OF = 'as of December 2026';

const enDuration = (ms: number): string => {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    const min = ms / 60_000;
    return `${min} ${min === 1 ? 'minute' : 'minutes'}`;
  }
  const sec = Math.ceil(ms / 1000);
  return `${sec} ${sec === 1 ? 'second' : 'seconds'}`;
};
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const EN: Strings = {
  appName: 'Vertalingo',
  pageTitle: 'Vertalingo — Real-time meeting transcription & translation',

  // 英語版のページ（日本語版の英訳。日本語版が正本: Phase 2 / Step 6-B）
  legal: {
    label: 'Terms and policies',
    terms: 'Terms of Use',
    termsHref: '/en/terms',
    privacy: 'Privacy Policy',
    privacyHref: '/en/privacy',
  },

  entry: {
    label: 'Where will you use it?',
    lead: 'Vertalingo turns speech into text as you talk, and translates it.',
    note: 'It runs on your own API keys. Neither your keys nor the text of what you say is stored on the operator’s servers.',
    back: '← Back to the first screen',
    meetingTitle: 'In meetings',
    meetingBody: 'Transcribes web meetings by speaker, with optional translation.',
    meetingBodyNoRecord: 'To transcribe meetings live, use Chrome or Edge on a computer. In this browser, you can transcribe recorded audio files.',
    shopTitle: 'In a shop in Japan',
    shopBody: 'Interprets conversations between staff and visitors from abroad on one device. Opens Vertalingo for Shops (the staff screens are in Japanese).',
    readyShopShort: 'Shop interpreting',
    readyShop: 'Using it in a shop in Japan? Go to Vertalingo for Shops',
    settingsLead: 'For serving customers in a shop in Japan, see ',
    settingsLink: 'Vertalingo for Shops',
    settingsTail: ' (a separate app with staff screens in Japanese; not a referral link).',
  },

  uiLanguage: {
    label: 'Display language',
    welcomeLabel: 'Language / 表示の言語',
    auto: 'Match the browser',
    note: 'Changing it saves your settings and reloads the page.',
    recordingDisabled: 'You cannot change this while recording (reloading would stop the recording).',
    saveFailed: 'Could not save the display language.',
  },

  welcome: {
    title: 'Turn meeting speech into text as it happens, in any language. Add translation if you need it.',
    lead: 'Transcribes your own voice and the other participants’ voices in web meetings, separated by speaker. It runs on your own API keys, and neither your keys nor your meeting transcripts are stored on the operator’s servers (the audio for transcription goes straight from your browser to ElevenLabs).',
    steps: [
      {
        title: 'Set your transcription key',
        body: [
          `This app uses an ElevenLabs API key. Creating a key is free, and the free plan includes about 2.5 hours of real-time transcription per month (${EN_AS_OF}; see the `,
          { text: 'pricing page', href: LINKS.elevenLabsPricing },
          '). The next screen shows how to get an API key. The free plan is limited to non-commercial use (see the ',
          { text: 'terms of use', href: LINKS.elevenLabsTerms },
          ').',
        ],
      },
      {
        title: 'Choose the meeting audio and start recording',
        body: ['You share the meeting tab with its audio. We will show you how when you start recording.'],
      },
      {
        title: 'Add translation (optional)',
        body: ['Translates the transcribed speech. Add a Claude (Anthropic) or Gemini (Google) key and translations appear next to each line. You can set this up later.'],
      },
    ],
    fileStep: {
      title: 'Choose a recorded audio file and transcribe it',
      body: ['Load a file recorded with a voice recorder app. Transcribing a meeting live requires Chrome or Edge on a computer.'],
    },
    noRecord: {
      title: 'Turn recorded meetings into text, separated by speaker. Add translation if you need it.',
      lead: 'Load a recorded audio file to transcribe it. It runs on your own API keys, and neither your keys nor your meeting transcripts are stored on the operator’s servers (the audio goes straight from your browser to ElevenLabs).',
      canTitle: 'What you can do in this browser',
      can: ['Transcribe recorded audio files', 'Translate the transcripts (with a translation key)', 'View and export transcripts saved in this browser'],
      cannotTitle: 'What you can’t do',
      cannot: 'Transcribe or translate Zoom, Google Meet, Teams and other meetings live. Browsers on phones, and some others, cannot receive the meeting audio. Open vertalingo.com in Chrome or Edge on a computer to do this.',
    },
    setKey: 'Set your key',
    readOnlyNote: 'This app is open in another tab, so this tab is view-only',
    demoLead: 'Want to see how it looks first? Play the demo. It uses no key and no recording; a prepared conversation plays on this screen.',
    demo: '▶ Play the demo',
    facts: [
      {
        title: 'Where your keys and transcripts are kept',
        body: [
          'Both are stored in this browser, not on the operator’s servers. The operator’s server only issues a temporary token for the transcription connection (your key passes through it once for this, but it is not recorded). Audio goes to ElevenLabs and the speech to be translated goes to the translation provider you chose (Anthropic or Google), directly from your browser (how they handle it follows each company’s policy).',
        ],
      },
      {
        title: 'Cost',
        body: [
          `The app is free. You pay each service directly for transcription and translation. Beyond the free allowance, transcription costs about $0.22 per hour (pay-as-you-go, ${EN_AS_OF}; see the `,
          { text: 'pricing page', href: LINKS.elevenLabsPricing },
          '). An estimate is shown while recording.',
        ],
      },
      {
        title: 'Where it works',
        body: ['Chrome or Edge on a computer. Meetings in a browser work on any OS; meetings in a desktop app work on Windows only. Recorded audio files can also be transcribed in a smartphone browser.'],
      },
    ],
  },

  keyPanel: {
    title: 'Set your transcription key',
    close: 'Close',
    intro: 'Transcription uses an ElevenLabs API key. The key is stored only in this browser.',
    noAccount: 'I don’t have an ElevenLabs account',
    noAccountSteps: [
      'Create an account',
      'Create a key on the API keys page (for safety, turn on “Restrict Key” and give access only to “Speech to Text”)',
      'Paste it into the field below',
    ],
    freeTitle: 'You can start for free',
    freeFacts: [
      ['Creating an account and an API key is free, and no credit card is required'],
      [
        `Even on the free plan, you get about 2.5 hours of real-time transcription per month (${EN_AS_OF}; see the `,
        { text: 'pricing page', href: LINKS.elevenLabsPricing },
        ')',
      ],
      ['The free allowance resets with each monthly billing cycle (unused time does not carry over)'],
      ['If it is not enough, you can switch to a paid plan'],
    ],
    freeConditionLabel: 'Free plan condition: ',
    freeCondition: [
      'Under the ElevenLabs terms of use, the free plan is limited to non-commercial purposes. Please check the ',
      { text: 'ElevenLabs terms of use', href: LINKS.elevenLabsTerms },
      ' to see whether your use qualifies.',
    ],
    asOf: [
      `Based on the ElevenLabs pricing page ${EN_AS_OF}. Check the `,
      { text: 'pricing page', href: LINKS.elevenLabsPricing },
      ' for the latest details.',
    ],
    // docs/legal_drafts.md §3.1 の英文
    prLabel: 'Ad',
    prText: 'The next button is a referral link. The author of this app is an independent ElevenLabs affiliate and may earn a commission if you sign up or make a purchase through it.',
    referralButton: 'Create an ElevenLabs account (referral link, new tab)',
    homeLink: 'Open the ElevenLabs website (new tab)',
    homeLinkNote: ' and create an account there. This is not a referral link.',
    hasAccount: 'I have an account',
    apiKeysLink: 'Open the API keys page (new tab)',
    apiKeysNote: ', create a key, and paste it into the field below. This is not a referral link.',
    keyLabel: 'ElevenLabs API key',
    reveal: 'Show',
    hide: 'Hide',
    check: 'Check',
    checking: 'Checking…',
    checkOk: 'Key checked (it can be used to connect for transcription).',
    checkFailed: (message: string): string => `Transcription could not be started with this key: ${message}`,
    checkUnavailable: (message: string): string => `The key could not be checked right now: ${message}`,
    empty: 'Please paste your key.',
    notSk: 'ElevenLabs API keys start with “sk_”. Paste the value that was shown only once when you created the key, not the key’s name or ID.',
    translationTitle: 'Add translation (optional; you can do this later)',
    translationBody: 'Translation works on the transcribed speech, so the transcription key above is needed first. Enter a Claude (Anthropic) or Gemini (Google) API key and translations appear next to each line. If you enter both, choose which one to use under “Translation” in Settings. Browser translation (Chrome etc.), which needs no key, can also be chosen there.',
    anthropicLabel: 'Anthropic (Claude) API key (optional)',
    geminiLabel: 'Google Gemini API key (optional)',
    later: 'Later',
    save: 'Save and get ready to record',
    saveFailed: 'Could not save the keys to localStorage.',
  },

  token: {
    noKey: 'No ElevenLabs API key is set.',
    unreachable:
      'Could not reach the token service. A company network, VPN, or Cloudflare WARP may be blocking the connection. Turn it off or try another network.',
    failed: (status: number): string =>
      `Could not get a token (HTTP ${status}). A company network, VPN, or Cloudflare WARP may be blocking the connection. Turn it off or try another network.`,
    missingKey: 'No ElevenLabs API key was provided.',
    keyIdUsedAsKey:
      'ElevenLabs rejected the value: this is a key ID, not an API key. Set the value starting with “sk_” that was shown only once when you created the key.',
    authFailed: (status: number | null): string => `ElevenLabs rejected the API key${status === null ? '' : ` (HTTP ${status})`}.`,
    upstreamUnreachable: 'Could not connect to ElevenLabs.',
    upstreamFailed: (status: number | null): string => `ElevenLabs could not issue a token${status === null ? '' : ` (HTTP ${status})`}.`,
    upstreamUnreadable: 'Could not read the response from ElevenLabs.',
    upstreamNoToken: 'The response from ElevenLabs contained no token.',
    rateLimited: 'Too many connection requests in a short time. Please wait a moment and try again.',
  },

  header: {
    record: '● Record',
    stop: '■ Stop',
    stopping: '■ Stopping…',
    pauseRec: '⏸ Pause',
    resumeRec: '▶ Resume',
    pausingRec: '⏸ Pausing…',
    resumingRec: '▶ Resuming…',
    pauseTitle: 'Pause transcription (no audio is sent; screen sharing stays on, and resuming continues the same meeting)',
    resumeTitle: 'Resume transcription (continues the same meeting)',
    recordTitle: 'Transcribe and record the meeting audio and your microphone',
    cannotRecordTitle: 'Recording is not possible on this device or browser (the meeting audio cannot be captured)',
    elapsedTitle: 'Recording time',
    exportMenu: 'Export ▾',
    exportMd: 'Download Markdown',
    copyMd: 'Copy Markdown',
    copied: 'Copied',
    copyFailed: 'Could not copy to the clipboard.',
    exportJson: 'Download JSON',
    viewMenu: 'View ▾',
    fontSize: 'Text size',
    fontLabels: { sm: 'S', md: 'M', lg: 'L' },
    history: 'History',
    settings: 'Settings',
    audioGroup: 'Audio levels',
    metersTitle: 'Audio levels (meeting audio / microphone)',
    meterMeeting: 'Meeting',
    meterMic: 'Mic',
    vadLampTitle: 'Speech detection (lit while sending)',
    vadActive: 'Speech detection: sending',
    vadIdle: 'Speech detection: silent (not sending)',
    mic: (on: boolean): string => `Mic: ${on ? 'ON' : 'OFF'}`,
    micTitle: 'Include your microphone in the recording',
    translation: (on: boolean): string => `Translation: ${on ? 'ON' : 'OFF'}`,
    translationDemo: 'Translation: ON (demo)',
    translationDemoTitle: 'The demo shows sample translations',
    translationModeTitle: (provider: string, mode: 'haiku_only' | 'haiku_opus' | 'off'): string =>
      mode === 'off' ? `Translation: OFF (provider: ${provider})` : `Translation provider: ${provider}, ${mode === 'haiku_opus' ? 'draft → final, two passes' : 'draft only'}`,
    translationNoKeyTitle: (provider: string): string => `No ${provider} API key set (click to open settings)`,
    translationUnsupportedTitle: 'Browser translation is not available in this browser (click to open settings)',
    /** 翻訳の方式の短い名前（Phase 2 / Step 7-B） */
    translationFileTitle: 'Live translation is not used for audio files. Use “Translate this meeting” to add a translation',
    providerNames: { anthropic: 'Claude', gemini: 'Gemini', browser: 'Browser translation' },
    displayModeGroup: 'Display mode',
    displayModes: { dual: 'Original + translation', translation_only: 'Translation only', original_only: 'Original only' },
    originalOnlyTitle: 'Also turns translation off (click "Translation: OFF" to go back)',
    follow: '⏸ Stop following',
    resume: '▶ Follow',
    followTitle: 'Stop or resume auto-scrolling',
  },

  status: {
    title: 'Connection status',
    idle: '○ Idle',
    connecting: '◌ Connecting…',
    connected: '● Transcribing',
    reconnecting: '◌ Reconnecting…',
    error: '× Error',
    demoPlaying: '● Playing (demo)',
    standby: '○ Waiting for speech',
    paused: '⏸ Paused (no audio is being sent)',
  },

  recording: {
    sessionTitle: (dateTime: string): string => `Meeting ${dateTime}`,
    noAudio:
      'The share did not include audio. For a meeting in a browser, choose “Tab” and turn on “Also share tab audio”. For a meeting in a desktop app, choose “Entire screen” and turn on “Also share system audio” (choosing “Window” may not share audio). Browsers other than Chrome or Edge may not be able to capture meeting audio.',
    sttStartFailed: (message: string): string => `Could not start transcription: ${message}`,
    workletLoadFailed:
      'Could not load the audio processing file. A company network, VPN, or Cloudflare WARP may be blocking the connection. Turn it off or use another network, reload the page, and try again.',
    startFailed: (message: string): string => `Could not start recording: ${message}`,
    resumeFailedTitle: 'Could not resume',
    resumeFailed: (message: string): string =>
      `Could not resume transcription: ${message}. Recording is still paused. Press “Resume” again, or “Stop” to end the recording.`,
    warningFor: (title: string, message: string): string => `“${title}”: ${message}`,
    meetingEnded: 'Recording stopped because sharing of the meeting audio ended.',
    sttFatal: (message: string): string => `Recording stopped because transcription could not continue: ${message}`,
    micNotAllowed: 'Permission to use the microphone was not granted',
    micNotFound: 'No microphone was found',
    micFailed: (errorName: string): string => `Could not access the microphone (${errorName})`,
    micEnded: 'The microphone was disconnected. Recording of the meeting audio continues.',
    micFallback: (reason: string): string => `${reason}. Recording the meeting audio only.`,
  },

  captureErrors: {
    unsupported: 'This browser does not support screen sharing (getDisplayMedia). Please use Chrome or Edge.',
    cancelled: 'Sharing was cancelled.',
    failed: (errorName: string): string => `Could not start screen sharing (${errorName}).`,
    noAudio: 'The share does not include audio.',
  },

  stt: {
    events: {
      auth_error: 'Authentication failed (check your API key or token)',
      quota_exceeded: 'Your ElevenLabs quota has been exceeded',
      unaccepted_terms: 'Please accept the Scribe terms of use on ElevenLabs',
      invalid_request: 'The connection parameters were rejected',
      input_error: 'The audio data format was rejected',
      chunk_size_exceeded: 'The audio chunk is too large',
      commit_throttled: 'Too many commits',
      rate_limited: 'Rate limited',
      queue_overflow: 'The server is busy',
      resource_exhausted: 'The server is out of resources',
      session_time_limit_exceeded: 'The session reached its maximum length',
      insufficient_audio_activity: 'Disconnected after a long period without audio',
      transcriber_error: 'An error occurred on the transcription server',
      error: 'An error occurred',
    },
    aborted: 'The connection was cancelled',
    wsCreateFailed: 'Could not create the WebSocket',
    idleClose: 'Disconnected after a long silence',
    closed: (code: number): string => `The connection was closed (code ${code})`,
    discarded: (reason: 'stop' | 'give_up', seconds: string): string =>
      `${reason === 'stop' ? 'The transcription server was not connected when recording stopped' : 'Reconnecting to the transcription server was given up'}, so the last ${seconds} seconds of audio could not be transcribed.`,
    bufferDropped: (maxSeconds: number, seconds: string): string =>
      `Audio waiting while the transcription server was unreachable exceeded ${maxSeconds} seconds, so ${seconds} seconds of the oldest audio were discarded.`,
    standby: (reason: string): string => `${reason}. Will reconnect when speech is detected.`,
    giveUp: (message: string, failures: number): string => `${message} (reconnecting failed ${failures} times in a row)`,
    retryIn: (message: string, seconds: number): string => `${message}. Reconnecting in ${plural(seconds, 'second', 'seconds')}.`,
  },

  anthropic: {
    detail: (serverMessage: string): string => `: ${serverMessage}`,
    corsOrg:
      'This Anthropic organization does not allow use from a browser (for example, a zero data retention organization). Translation will not work even though the key is valid',
    http400: (detail: string): string => `The request was rejected${detail}. You may have reached your spend limit. You can check this in the Anthropic Console`,
    http401: (detail: string): string => `The Anthropic API key is invalid${detail}. Please check your API key`,
    http402: (detail: string): string => `There is a problem with your Anthropic billing (such as insufficient credit)${detail}. Please check your balance in the Anthropic Console`,
    http403: (detail: string): string => `No permission for the Anthropic API${detail}. Please check your API key`,
    http404: (detail: string): string => `The Anthropic API resource was not found${detail}`,
    http413: (detail: string): string => `The translation request is too large${detail}`,
    http429: (detail: string): string => `Anthropic API rate limit${detail}`,
    http529: (detail: string): string => `The Anthropic API is overloaded${detail}`,
    httpOther: (status: number, errorType: string | null, detail: string): string =>
      `Anthropic API error (HTTP ${status}${errorType ? ` ${errorType}` : ''})${detail}`,
    timeout: (seconds: number): string => `The Anthropic API did not respond within ${seconds} seconds`,
    network: 'Could not connect to the Anthropic API (network error)',
    unreadable: 'Could not read the response from the Anthropic API',
    refusal: 'Claude declined to translate (refusal)',
    maxTokens: 'The translation was cut off at the output limit (max_tokens)',
    noDraft: 'The Haiku response contained no translation',
  },

  gemini: {
    detail: (serverMessage: string): string => `: ${serverMessage}`,
    keyInvalid: (detail: string): string => `The Gemini API key is invalid${detail}. Please check your API key`,
    http400: (detail: string): string => `The request to Gemini was rejected${detail}`,
    http403: (detail: string): string => `No permission for the Gemini API${detail}. Please check your API key and project in Google AI Studio`,
    http404: (detail: string): string => `The Gemini model was not found${detail}`,
    http429: (detail: string): string => `Gemini API usage limit reached${detail}`,
    http5xx: (status: number, detail: string): string => `The Gemini API is temporarily unavailable (HTTP ${status})${detail}`,
    httpOther: (status: number, errorStatus: string | null, detail: string): string =>
      `Gemini API error (HTTP ${status}${errorStatus ? ` ${errorStatus}` : ''})${detail}`,
    timeout: (seconds: number): string => `The Gemini API did not respond within ${seconds} seconds`,
    network: 'Could not connect to the Gemini API (network error)',
    unreadable: 'Could not read the response from the Gemini API',
    blocked: 'Gemini did not return a translation (for example, because of a safety filter)',
    maxTokens: 'The translation was cut off at the output limit (maxOutputTokens)',
    noDraft: 'The Gemini response contained no translation',
  },

  browserTranslation: {
    unsupported: 'Browser translation is not available in this browser',
    unknownLanguage: 'The language of this line could not be detected, so browser translation skipped it',
    unsupportedPair: (source: string, target: string): string => `Browser translation does not support this language pair (${source} → ${target})`,
    needsPreparation: (source: string, target: string): string =>
      `Browser translation is not ready yet (the language data for ${source} → ${target} has not been downloaded)`,
    tooLong: 'This line was too long for browser translation to translate at once',
    failed: (message: string): string => `Browser translation failed: ${message}`,
    empty: 'Browser translation returned no translation',
    noRefine: 'Browser translation has no final stage',
    prepareTitle: 'Translation needs setting up',
    preparingTitle: 'Built-in translation setup',
    prepareBody: (pairs: string): string =>
      `To translate ${pairs} with browser translation, the language data must be downloaded. Transcription and recording continue.`,
    prepareAction: 'Set up translation (download)',
    preparing: (percent: number | null): string => `Setting up browser translation${percent === null ? '' : ` (${percent}%)`}. Transcription and recording continue.`,
    prepared: 'Browser translation is ready. It will translate from the next line.',
    prepareFailed: (message: string): string => `Could not set up browser translation: ${message}. Check your network and press the button again. Transcription and recording continue.`,
  },

  translationEngine: {
    refineFailed: (message: string): string => `Refinement failed, so the draft translation is shown: ${message}`,
    missingInRefine: 'This line was missing from the refinement result, so the draft translation is shown',
    paused: (message: string, note: string): string => `Translation is paused (${message}). ${note}`,
    every: (pauseMs: number): string => `checking every ${enDuration(pauseMs)}`,
    checking: (every: string): string => `It is ${every}.`,
    stopped: (message: string, every: string): string => `${message}. Translation is stopped (${every})`,
    resumeAfter: (retryAfterMs: number): string => `It will resume automatically in ${enDuration(retryAfterMs)}`,
    spendLimit: (pauseMs: number): string =>
      `You may have reached your spend limit. Translation stays stopped until it is lifted (checking every ${enDuration(pauseMs)}). You can check the limit in the Anthropic Console`,
    quotaLimit: (pauseMs: number): string =>
      `You may have reached a usage limit (such as the free tier's daily limit). Translation stays stopped until it is lifted (checking every ${enDuration(pauseMs)}). You can check your limits in Google AI Studio`,
    withNote: (message: string, note: string): string => `${message}. ${note}`,
    interrupted: 'The page was closed before the translation finished',
  },

  sessionBar: {
    live: 'Recording',
    paused: 'Paused',
    viewing: 'Viewing',
    segments: (n: number): string => plural(n, 'line', 'lines'),
    cost: (usd: number): string => (usd === 0 ? 'Est. cost $0' : usd < 0.01 ? 'Est. cost under $0.01' : `Est. cost $${usd.toFixed(2)}`),
    costTitle: (sttTime: string, usd: number): string =>
      `Transcription ${sttTime} · estimated cost ${usd.toFixed(4)} (a rough figure calculated from each service’s prices)`,
    browserFree: 'Translation: built into the browser (no cost)',
    separator: ' · ',
    translationOn: (lang: string, mode: string): string => `Translation: to ${lang} (${mode})`,
    modeShort: { haiku_only: 'draft only', haiku_opus: 'draft → final' },
    providerMode: (provider: string, mode: string): string => `${provider}, ${mode}`,
    translationOff: 'Translation: OFF (transcription only)',
    translationNoKey: 'Translation: no key set (original only)',
    fileSession: 'Transcribed audio file (no translation; times count from the start of the audio)',
    fileSessionTranslated: (lang: string): string => `Transcribed audio file (translated into ${lang}; times count from the start of the audio)`,
    savedTranslation: (lang: string): string => `Saved translation available (${lang})`,
    translateSession: 'Translate this meeting',
    translateRest: (n: number): string => `Translate the rest (${n})`,
    translateAgain: (lang: string): string => `Retranslate into ${lang}`,
    translateTitle: 'Translate the transcribed lines afterwards. You will see an estimated cost first; nothing is sent yet',
    translationUnsupported: 'Translation: browser translation is not available in this browser (original only)',
    renameTitle: 'Click to rename',
    renameLabel: 'Meeting title',
    renameFailed: (message: string): string => `Could not rename: ${message}`,
    speakerRenameFailed: (message: string): string => `Could not rename the speaker: ${message}`,
    closeView: 'Close this meeting',
  },

  timeline: {
    waiting: 'Waiting for the meeting audio. Text will appear here when people start talking.',
    pauseMark: (from: string, to: string): string => `⏸ Paused ${from}–${to} (not recorded)`,
    renameSpeakerTitle: 'Click to rename (applies to everything this speaker said in this meeting)',
    renameSpeakerLabel: (speaker: string): string => `Name for ${speaker}`,
    renameSpeakerHint: 'Enter to save, Esc to cancel. Leave empty to restore the original name.',
    colOriginal: 'Original',
    colTranslation: 'Translation',
    newBadge: '↓ New lines',
    newCount: (n: number): string => `↓ ${plural(n, 'new line', 'new lines')}`,
    backToLatest: '↓ Back to the latest (resume following)',
    speaking: 'Speaking…',
    afterCommit: '(translated once final)',
    originalCollapsed: 'Original ▸',
    originalExpanded: 'Original ▾',
    sameLanguage: '= original (same language)',
    translating: 'Translating…',
    refining: 'Refining',
    refiningTitle: 'Refining (showing the draft)',
    failed: '⚠ Translation failed',
    modelDraft: (model: string): string => `Draft: ${model}`,
    browserModel: 'built into the browser (no cost)',
    modelRefine: (model: string): string => `Refined: ${model}`,
  },

  ready: {
    title: 'You’re all set',
    lead: 'Open your meeting, then press “Record”. On the next screen, share the meeting tab with its audio.',
    record: '● Record',
    file: 'Transcribe an audio file',
    fileNote: 'Use a recording such as an MP3',
    captureHelp: 'How to choose the meeting audio',
    tipsTitle: 'Tips for good recordings',
    tips: [
      'Use a headset (earphones). With speakers, the other participants’ voices also reach your microphone and are recorded twice',
      'During the meeting, avoid playing other sounds such as notifications or videos',
      'Add technical terms to the “Glossary” in settings to help recognition',
    ],
    demo: '▶ Play the demo',
    addTranslationKey: 'Add a translation key',
    note: 'Recordings are saved automatically in this browser. When you are done, export them as Markdown from “Export”.',
    phoneTitle: 'You can transcribe recorded audio files',
    phoneLead:
      'Choose a file recorded with a voice recorder app. For iPhone Voice Memos, first use Share, then “Save to Files”, so that you can choose it here.',
    phoneStorage:
      'In Safari on iPhone, your saved transcripts and key may be deleted after seven days of Safari use without interacting with this page. Save important ones soon using “Export”.',
    cannotRecord: 'Recording is not possible on a smartphone (the meeting audio cannot be captured). Please record with Chrome or Edge on a computer.',
    openHistory: 'Open history',
  },

  fileImport: {
    title: 'Transcribe an audio file',
    size: (mb: number): string => `(${mb < 0.1 ? 'under 0.1 MB' : `${mb.toFixed(1)} MB`})`,
    readingDuration: 'Checking the audio length…',
    estimate: (duration: string, usd: number, withKeyterms: boolean): string =>
      `Length ${duration} · estimated transcription cost: ${usd < 0.001 ? 'under $0.001' : `about $${usd.toFixed(usd < 0.1 ? 3 : 2)}`}${withKeyterms ? ' (including the glossary surcharge)' : ''}`,
    estimateUnknown: (usdPerHour: number, withKeyterms: boolean): string =>
      `Could not read the audio length. Estimated transcription cost: about $${usdPerHour.toFixed(2)} per hour${withKeyterms ? ' (including the glossary surcharge)' : ''}`,
    notes: [
      'The file goes directly from this browser to ElevenLabs, not through the operator’s servers. The cost is charged to your own ElevenLabs account (estimate based on prices as of December 2026).',
      'Before you start, make sure the people recorded have consented and that you have the right to use the file. If you need a translation, you can add it afterwards with “Translate this meeting”.',
    ],
    start: 'Start transcription',
    retry: 'Start again',
    chooseOther: 'Choose another file',
    close: 'Close',
    abort: 'Cancel',
    uploading: (percent: number): string => `Uploading the file… ${percent}%`,
    transcribing: 'Transcribing… (the file has been sent, so you may be charged even if you cancel now)',
    keepOpen: 'Keep this page open until it finishes.',
    keepOpenPhone: 'Until it finishes, keep the screen on and do not switch to another app or tab. The connection may be lost and you may still be charged.',
    cancelled: 'Cancelled.',
    maybeCharged: 'ElevenLabs may already have processed the file and charged for it. Starting again may be charged again.',
    errorEmpty: 'This file is empty. Please choose another file.',
    errorTooLarge: 'The file is too large (it must be under 5 GB).',
    errorNotAudio: 'This does not seem to be an audio or video file. Please choose an MP3, M4A, WAV or similar file.',
    errorInvalidAudio: 'The file could not be read as audio. Check that it is not damaged and that it plays.',
    errorQuota: 'Your ElevenLabs allowance or balance is not sufficient. Please check it on the ElevenLabs site.',
    errorBusy: 'ElevenLabs is busy, or you have reached the number of requests allowed at once. Please wait a moment and try again.',
    errorUpstream: (status: number, detail: string): string => `Transcription failed (HTTP ${status}${detail ? `: ${detail}` : ''}).`,
    errorNetwork: 'The connection to ElevenLabs was lost. A company network, VPN, or Cloudflare WARP may also be blocking the upload.',
    errorSuspended: 'The connection to ElevenLabs was lost, possibly because the screen turned off or you switched to another app or tab. If you start again, keep this page open until it finishes.',
    errorUnreadable: 'Could not read the response from ElevenLabs.',
    errorBusyHere: 'A recording or the demo is in progress. Please start after it ends.',
    errorNoSpeech: 'No speech was found. Nothing was saved.',
  },

  sessionTranslate: {
    title: 'Translate this meeting',
    summary: (n: number, lang: string): string => `${plural(n, 'line', 'lines')} will be translated into ${lang}. You can change the target language in settings.`,
    nothing: (lang: string): string => `There are no lines to translate into ${lang}. To translate into another language, change the target language in settings.`,
    replace: (lang: string): string => `This meeting already has a translation in ${lang}. If you start, it will be deleted and replaced with the new one.`,
    noKey: 'Translation needs a Claude (Anthropic) or Gemini (Google) API key. Please add one in settings.',
    openSettings: 'Open settings',
    model: 'Model',
    estimate: (usd: number): string => `Estimated translation cost: ${usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`} (based on paid prices as of December 2026)`,
    notes: [
      'The text of each line and its speaker number go directly from this browser to the translation company, not through the operator’s servers. The cost is charged to the account of your own API key.',
      'Your settings for translation during recording do not change.',
    ],
    contextNote: 'The “About the meeting” text in settings is sent too. If it describes a different meeting, please edit it first.',
    start: 'Start translation',
    resume: 'Translate the rest',
    close: 'Close',
    abort: 'Cancel',
    progress: (done: number, total: number): string => `Translating… ${done} / ${total} lines`,
    keepOpen: 'Please keep this page open until it finishes. Translated lines are saved as they arrive.',
    keepOpenPhone: 'Until it finishes, keep the screen on and do not switch to another app or tab. Translated lines are saved as they arrive.',
    cancelled: 'Cancelled. The lines already translated are kept. You may be charged for the part already sent.',
    failed: (message: string): string => `Stopped partway: ${message}. The lines already translated are kept.`,
    missing: (n: number): string => `No translation came back for ${plural(n, 'line', 'lines')}. You can try again (you will be charged for those lines).`,
    missingSegment: 'The translation model returned no translation',
  },

  banners: {
    more: (n: number): string => `${n} more`,
    collapse: 'Collapse',
    close: 'Close',
    translationTitle: 'Translation error',
    translationBody: (label: string, message: string): string =>
      `${label}: ${message} — Transcription and saving continue (lines that failed are saved with the original only, or with the draft translation).`,
    draftLabel: 'Translation (draft) error',
    refineLabel: 'Translation refinement error',
    openSettings: 'Open settings',
    sttError: (message: string): string => `Transcription error: ${message}`,
    reconnectTitle: 'Transcription was disconnected',
    reconnectBody: (detail: string): string =>
      `The connection dropped, so it is reconnecting. The recording so far is still being saved in this browser.${detail ? ` (${detail})` : ''}`,
    recEndedTitle: 'Recording stopped',
    recEndedBody: (reason: string): string => `${reason} The recording so far is still being saved in this browser.`,
    recordAgain: 'Record again',
    recStartTitle: 'Could not start recording',
    checkKey: 'Check your key',
    captureTitle: 'Could not capture the meeting audio',
    micTitle: 'The microphone is not available',
    sttWarnTitle: 'Some audio could not be sent',
    storageTitle: 'Saving in the browser failed',
    storageBody: (message: string): string =>
      `Saving in the browser (IndexedDB) failed: ${message}. The display continues, and unsaved content will be retried later (please do not close this tab).`,
    storageBlockedTitle: 'The recording cannot be saved',
    storageBlockedBody:
      'An older version of the app is open in another tab, so saving in this browser cannot start. Close that tab and saving will continue (until then, nothing is lost as long as you keep this tab open).',
    storageStalledTitle: 'The recording has not been saved yet',
    storageStalledBody:
      'Saving in this browser has not started. Transcription does not stop even while recording, and the lines stay in this tab. If an older version of the app is open in another tab, close it (once saving starts, earlier lines are saved too; please do not close this tab).',
    storageBlockedReadOnlyTitle: 'History cannot be loaded',
    storageBlockedReadOnlyBody:
      'An older version of the app is open in another tab, so the recordings saved in this browser cannot be loaded. Close that tab to load your history.',
    readOnlyTitle: 'This tab is view-only',
    readOnlyBody:
      'This app is open in another tab, so this tab is view-only (you can only view and export history). A meeting being recorded in the other tab shows its content as of when you opened it (lines being translated are not updated). Close the other tab to record and change settings in this tab.',
    unsupportedTitle: 'Recording is not possible in this browser',
    unsupported: 'Capturing meeting audio requires Chrome or Edge on a computer. You can still transcribe recorded audio files.',
    unexpectedTitle: 'Unexpected error',
    unexpectedBody: (message: string): string => `An unexpected error occurred: ${message}`,
    historyTitle: 'The history action failed',
    settingsTitle: 'Settings',
    settleFailed: (message: string): string =>
      `Could not update how the translation status is shown. Press “Close this meeting”, then open it again from History: ${message}`,
    discardedTitle: 'Some lines could not be saved',
    discardedBody: (title: string, count: number): string =>
      `The storage for “${title}” had disappeared from IndexedDB, so ${plural(count, 'unsaved line', 'unsaved lines')} could not be saved. If this meeting is on screen, you can still get it out from “Export”.`,
  },

  history: {
    title: 'Meeting history',
    count: (n: number): string => plural(n, 'meeting', 'meetings'),
    close: 'Close',
    search: 'Search (titles and lines)',
    lead: 'Recordings saved in this browser.',
    loading: 'Loading…',
    loadFailed: 'Could not load the history.',
    empty: 'No saved meetings yet.',
    noMatch: 'No matching recordings.',
    groups: { today: 'Today', week: 'Last 7 days', older: (y: number, m: number): string => `${MONTHS_EN[m - 1] ?? m} ${y}` },
    minutes: (min: number): string => (min < 1 ? 'under 1 min' : `${min} min`),
    speakers: (n: number): string => plural(n, 'speaker', 'speakers'),
    translated: 'Translated',
    transcriptOnly: 'Transcript only',
    noSegments: 'No lines',
    live: ' (recording)',
    shown: ' (shown)',
    open: 'Open',
    markdown: 'Markdown',
    json: 'JSON',
    delete: 'Delete',
    confirmDelete: (title: string): string => `Delete “${title}”? (This cannot be undone.)`,
    liveNoDelete: 'A meeting being recorded cannot be deleted',
    readOnlyNoDelete: 'You cannot delete in a view-only tab',
    footer: 'Clearing your browser data also deletes your recordings. Export important ones and keep them safe. To rename a meeting, open it and click the title in the info bar (also while recording).',
    confirmOpenWhileRecording: 'Stop recording and open this meeting?',
    confirmOpenWhileDemo: 'Stop the demo and open this meeting?',
    notFound: 'The meeting data was not found.',
  },

  // Chrome の英語の画面の文言に合わせる（Chrome tab / Window / Entire screen、Also share tab audio・system audio、Share）
  capture: {
    title: 'Choose the meeting audio',
    close: 'Close',
    lead: 'Where is your meeting open? In the browser screen that appears next, choose as follows. Video is not used (it is stopped as soon as it is captured).',
    browser: {
      title: 'In a browser',
      sub: 'Google Meet, Zoom or Teams in a browser, etc.',
      steps: ['Choose “Chrome tab” (or “Tab”)', 'Choose the meeting tab', 'Turn on “Also share tab audio”', 'Press “Share”'],
    },
    app: {
      title: 'In an app',
      sub: 'The Zoom or Teams desktop app, etc.',
      steps: ['Choose “Entire screen”', 'Turn on “Also share system audio”', 'Press “Share”'],
      note: 'Works only with Chrome or Edge on Windows. On a Mac, open the meeting in a browser.',
    },
    figure: {
      label: 'Example of the browser’s share screen (turn on the marked switch)',
      tabs: ['Chrome tab', 'Window', 'Entire screen'],
      item: 'Meeting tab',
      toggle: 'Also share tab audio',
      share: 'Share',
    },
    macNote: 'Your computer looks like a Mac. Open the meeting in a browser and follow the “In a browser” steps.',
    mic: 'Also record my own microphone',
    cancel: 'Cancel',
    proceed: 'Open the share screen',
    retry: 'Choose again',
    noAudioTitle: 'No audio is coming through',
    remember: 'From the second time on, this guide is skipped and the share screen opens right away (it is shown again if no audio comes through).',
    noise: 'Sounds other than the meeting (notifications, videos, etc.) are transcribed too. If you listen through speakers, the other participants’ voices may reach your microphone and be recorded twice.',
  },

  settings: {
    title: 'Settings',
    close: 'Close',
    nav: 'Settings sections',
    keys: {
      title: 'API keys',
      lead: 'Keys are stored only in this browser, not on the operator’s servers.',
      elLabel: 'Transcription (ElevenLabs)',
      required: 'Required',
      anLabel: 'Translation (Claude, Anthropic)',
      gmLabel: 'Translation (Gemini, Google)',
      optional: 'Optional',
      reveal: 'Show',
      hide: 'Hide',
      clear: 'Clear',
      check: 'Check',
      checking: 'Checking…',
      checkOk: '● Connection checked',
      checkFailed: (message: string): string => `Transcription could not be started with this key: ${message}`,
      checkUnavailable: (message: string): string => `The key could not be checked right now: ${message}`,
      elSet: 'Set',
      elUnset: 'Not set (recording is not possible)',
      anSet: 'Set',
      anUnset: 'Not set (Claude translation is not available)',
      gmSet: 'Set',
      gmUnset: 'Not set (Gemini translation is not available)',
      gmCheckOk: '● Key checked',
      gmCheckFailed: (message: string): string => `This key could not be used: ${message}`,
      gmCheckUnavailable: (message: string): string => `Could not check the key right now: ${message}`,
      gmApiKeysBefore: 'Create a key on ',
      gmApiKeysLink: 'the API keys page in Google AI Studio',
      gmApiKeysAfter: ' (not a referral link).',
      gmFreeBefore: 'As of December 2026, under the ',
      gmFreeLink: 'Gemini API terms',
      gmFreeAfter: ', meeting text and translations sent on the free tier are used to improve Google’s products and may be read by human reviewers. The terms ask you not to send confidential or personal information on the free tier (the paid tier is not used for improvement).',
      apiKeysLink: 'API keys page',
      apiKeysBefore: 'To create a new key, go to the ',
      apiKeysAfter: ' (not a referral link).',
      anNote: 'Translation works on the transcribed speech. Choose which provider to use under “Translation”.',
    },
    translation: {
      title: 'Translation',
      provider: 'Translation provider',
      providerOptions: { anthropic: 'Claude (Anthropic)', gemini: 'Gemini (Google)', browser: 'Built into the browser (Chrome etc., no key)' },
      providerModels: {
        anthropic: 'Drafts use Claude Haiku 5.5 and final translations use Claude Opus 5.5.',
        gemini: 'Drafts use Gemini 3.5 Flash-Lite and final translations use Gemini 4 Hydrogen.',
        browser:
          'Uses the browser’s (for example Chrome’s) translation feature. No key and no cost. Drafts only; the glossary and meeting notes are not used. The first time a language pair is used, its language data must be downloaded (from the button in the banner).',
      },
      providerNoKey: 'There is no API key for this provider yet. Enter one under “API keys” above.',
      providerUnsupported: 'Browser translation is not available in this browser (as of December 2026, it works in desktop Chrome 138+ and Edge 148+).',
      providerUnsupportedSuffix: ' (not available in this browser)',
      qualityBrowser: 'Browser translation gives drafts only (the quality setting applies to Claude and Gemini).',
      quality: 'Translation quality',
      qualityOptions: { haiku_only: 'Faster (draft only)', haiku_opus: 'Better quality (draft → final)' },
      qualityNote: 'Turn translation on or off with “Translation” at the top of the screen.',
      target: 'Translate into',
      skipSame: 'Do not translate lines already in the target language (saves cost)',
    },
    terms: {
      title: 'Glossary and meeting notes',
      lead: 'Adding names of people and companies and technical terms improves transcription and translation accuracy.',
      keyterms: 'Glossary (one term per line)',
      counter: (words: number, maxWords: number, chars: number, maxChars: number, over: boolean): string =>
        `${words} / ${maxWords} terms · ${chars} / ${maxChars} characters${over ? ' (anything over the limit is cut off when saved)' : ''}`,
      context: 'About the meeting (agenda, project name, etc.)',
    },
    audio: {
      title: 'Audio',
      mic: 'Also record my own microphone',
      echo: 'Remove microphone echo (recommended; changes apply from the next recording)',
      vad: 'Do not send during silence (reduces cost and misrecognition)',
      details: 'Advanced (sensitivity, start and end of speech)',
      detailsLead: 'Adjust the volume treated as speech, and how long to keep before and after speech so the start and end are not cut off. Usually you do not need to change these.',
      threshold: 'Volume treated as speech (dBFS, -50 to -20; lower reacts to quieter voices)',
      preRoll: 'Kept before speech, so the start is not cut off (ms, 300 to 500)',
      hangover: 'Kept after speech, so the end is not cut off (ms, 500 to 1000)',
    },
    display: {
      title: 'Display',
    },
    data: {
      title: 'Data',
      lead: (n: number | null): string =>
        `Meeting recordings are stored in this browser${n === null ? '' : ` (${plural(n, 'meeting', 'meetings')})`}. Clearing your browser data also deletes them. Export important recordings and keep them safe.`,
      exportAll: 'Export everything (JSON)',
      deleteAll: 'Delete all keys and recordings',
      confirmDeleteAll:
        'This deletes the API keys saved in this browser and all meeting recordings. It cannot be undone. Your glossary, meeting notes, and translation and display settings are kept. Delete?',
      deleteAllLive: 'Cannot delete while recording or playing the demo',
      exportFailed: (message: string): string => `Could not export: ${message}`,
      deleteFailed: (message: string): string => `Could not delete: ${message}`,
    },
    cancel: 'Cancel',
    save: 'Save',
    saveFailed: 'Could not save the settings to localStorage.',
  },

  exportMd: {
    started: 'Started',
    file: 'File',
    fileDuration: 'Audio length',
    imported: 'Transcribed at',
    updated: 'Last updated',
    segments: 'Lines',
    target: 'Translated into',
    pause: (from: string, to: string): string => `— Paused ${from}–${to} (not recorded) —`,
  },

  demo: {
    label: 'Demo',
    text: 'Playing a prepared conversation. No recording and no API key are used. You can try the display options. The demo conversation is not saved.',
    ended: 'The demo has ended. The demo conversation was not saved.',
    stop: '■ Stop the demo',
    setKey: 'End the demo and set your key',
    sessionTitle: 'Demo (not saved)',
    speed: 'Demo playback speed',
    startFailed: (message: string): string => `Could not start the demo: ${message}`,
    statusDetail: 'Playing a sample conversation',
  },
};

// ============================================================================
// 表示の言語を決めて、その言語の辞書を返す
// ============================================================================

/**
 * 起動時に 1 回だけ決める表示の言語（保存された設定 → なければブラウザの言語）。
 * ブラウザの外（Node の模擬テスト）では日本語（browserLanguages が ['ja'] を返し、localStorage も読まない）
 */
function detectUiLanguage(): UiLanguage {
  if (typeof window === 'undefined') return 'ja';
  return resolveUiLanguage(loadSettings().ui.language, browserLanguages());
}

export const UI_LANG: UiLanguage = detectUiLanguage();

/** 言語ごとの辞書（模擬テストで英語の辞書を点検するために出す。画面は S を使う） */
export const DICTIONARIES: Readonly<Record<UiLanguage, Strings>> = { ja: JA, en: EN };

export const S: Strings = DICTIONARIES[UI_LANG];
