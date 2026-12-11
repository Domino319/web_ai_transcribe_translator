// 費用なしの記録テスト用（tests/e2e/record_ui.mjs が addScriptToEvaluateOnNewDocument で入れる）。
// アプリの記録の経路（main.ts の handleCommitted → IndexedDB 保存・翻訳の書き込み・使用量）はそのまま動かし、
// 外への通信だけをページの中で差し替える。本物の ElevenLabs・Anthropic には接続しない。
// - トークン発行（/api/elevenlabs/token）: 偽のトークンを返す。__fake.tokenFail を true にすると、キーの拒否（401）を返す
// - Scribe の WebSocket: __fake.say() で committed・with_timestamps・diarized を送る偽物
// - Anthropic: 呼び出しを記録し、決まった訳文と usage を返す。精製は <segment id="N"> ごとの <source> の文を訳文に入れて返す
//   （「精製: <元の文>」）。__fake.anthFail を入れると、その間はエラーを返す（翻訳の失敗の確認用）
// - 会議の音声: 発振器の音（getDisplayMedia の差し替え）
(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));

  /**
   * anthFail: null ならうまくいく。{ status, retryAfter?, only? } を入れると、その間は Anthropic がエラーを返す
   *   status: 429・401 など / retryAfter: retry-after ヘッダー（秒） / only: 'haiku' か 'opus' なら、そのモデルの呼び出しだけ失敗させる
   * anthFailures: 失敗を返した回数
   */
  const F = (window.__fake = { tokenRequests: [], anth: [], gm: [], gmChecks: [], gmBadKey: false, sockets: [], sends: 0, anthFail: null, anthFailures: 0, tokenFail: false });
  const ERROR_TYPES = { 401: 'authentication_error', 429: 'rate_limit_error' };

  const realFetch = window.fetch.bind(window);
  const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const allStrings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(allStrings) : v && typeof v === 'object' ? Object.values(v).flatMap(allStrings) : []);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith('/api/elevenlabs/token')) {
      const headers = new Headers(init?.headers);
      F.tokenRequests.push({ hasKey: (headers.get('X-ElevenLabs-Api-Key') ?? '') !== '' });
      if (F.tokenFail) return jsonResponse({ error: '模擬: キーが拒否されました', code: 'UPSTREAM_AUTH_FAILED' }, 401);
      return jsonResponse({ token: 'fake-token', expiresAtIso: new Date(Date.now() + 900_000).toISOString() });
    }
    if (url.startsWith('https://api.anthropic.com/')) {
      const headers = new Headers(init?.headers);
      const req = JSON.parse(String(init?.body ?? '{}'));
      const fail = F.anthFail;
      if (fail && (!fail.only || String(req.model ?? '').includes(fail.only))) {
        F.anthFailures++;
        F.anth.push({ model: req.model, apiKey: headers.get('x-api-key'), failed: fail.status });
        const h = { 'content-type': 'application/json' };
        if (fail.retryAfter !== undefined) h['retry-after'] = String(fail.retryAfter);
        const body = { type: 'error', error: { type: ERROR_TYPES[fail.status] ?? 'api_error', message: 'fake error for e2e' }, request_id: 'req_fake' };
        return new Response(JSON.stringify(body), { status: fail.status, headers: h });
      }
      const text = allStrings(req.messages).join('\n');
      // <segment id="N" ...> の <source>元の文</source> を読み、id ごとに元の文を訳文に入れて返す（正しい発言に入ったかを確かめるため）
      const segs = [...text.matchAll(/<segment id="(\d+)"[^>]*>\s*<source>([\s\S]*?)<\/source>/g)].map((m) => ({ id: m[1], source: m[2] }));
      const refine = segs.length > 0;
      const out = refine ? segs.map((g) => `<t id="${g.id}">精製: ${g.source}</t>`).join('\n') : '仮の訳です';
      const usage = refine ? { input_tokens: 300, output_tokens: 20 * segs.length, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } : { input_tokens: 120, output_tokens: 8 };
      F.anth.push({ model: req.model, apiKey: headers.get('x-api-key'), usage });
      return jsonResponse({ id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, stop_reason: 'end_turn', content: [{ type: 'text', text: out }], usage });
    }
    // Gemini（Phase 2 / Step 7-B）: キーの確かめ（モデルの一覧）と generateContent。__fake.gmBadKey でキーの誤り（400・API_KEY_INVALID）を返す
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      const headers = new Headers(init?.headers);
      const apiKey = headers.get('x-goog-api-key');
      if (F.gmBadKey) {
        if (url.includes('/models?')) F.gmChecks.push({ apiKey, ok: false });
        else F.gm.push({ url, apiKey, failed: 400 });
        return jsonResponse({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400);
      }
      if (url.includes('/models?')) {
        F.gmChecks.push({ apiKey, ok: true });
        return jsonResponse({ models: [{ name: 'models/fake' }] });
      }
      const req = JSON.parse(String(init?.body ?? '{}'));
      const text = allStrings(req.contents).join('\n');
      const segs = [...text.matchAll(/<segment id="(\d+)"[^>]*>\s*<source>([\s\S]*?)<\/source>/g)].map((m) => ({ id: m[1], source: m[2] }));
      const refine = segs.length > 0;
      const out = refine ? segs.map((g) => `<t id="${g.id}">精製(G): ${g.source}</t>`).join('\n') : 'Gemini の仮の訳です';
      const model = decodeURIComponent(url.split('/models/')[1].split(':')[0]);
      F.gm.push({ url, model, apiKey, thinkingLevel: req.generationConfig?.thinkingConfig?.thinkingLevel });
      return jsonResponse({
        candidates: [{ content: { role: 'model', parts: [{ text: out }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 8, thoughtsTokenCount: 0 },
        modelVersion: model,
      });
    }
    return realFetch(input, init);
  };

  class FakeWebSocket extends EventTarget {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    constructor(url) {
      super();
      this.url = url;
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      F.sockets.push(this);
      setTimeout(() => {
        this.readyState = 1;
        this.fire('open', new Event('open'));
        this.message({ message_type: 'session_started', session_id: 'fake' });
      }, 50);
    }
    fire(type, ev) {
      this.dispatchEvent(ev);
      this['on' + type]?.(ev);
    }
    message(obj) {
      if (this.readyState === 1) this.fire('message', new MessageEvent('message', { data: JSON.stringify(obj) }));
    }
    send() {
      F.sends++;
    }
    close(code = 1000) {
      if (this.readyState === 3) return;
      this.readyState = 3;
      setTimeout(() => this.fire('close', new CloseEvent('close', { code, reason: '', wasClean: true })), 10);
    }
  }
  window.WebSocket = FakeWebSocket;

  let segmentIndex = 0;
  /** 開いている接続に、確定した発言を 1 つ送る（Scribe の 3 つのメッセージ） */
  F.say = (text, languageCode, speakerId) => {
    const ws = F.sockets.findLast((s) => s.readyState === 1);
    if (!ws) return false;
    const i = segmentIndex++;
    ws.message({ message_type: 'committed_transcript', text, segment_index: i });
    ws.message({ message_type: 'committed_transcript_with_timestamps', text, language_code: languageCode, words: [] });
    ws.message({ message_type: 'diarized_transcript', segment_index: i, words: [{ text, type: 'word', speaker_id: speakerId }] });
    return true;
  };

  navigator.mediaDevices.getDisplayMedia = async () => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.2;
    const dest = ctx.createMediaStreamDestination();
    osc.connect(gain).connect(dest);
    osc.start();
    await ctx.resume();
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    canvas.getContext('2d').fillRect(0, 0, 16, 16);
    return new MediaStream([...dest.stream.getAudioTracks(), canvas.captureStream(1).getVideoTracks()[0]]);
  };
})();
