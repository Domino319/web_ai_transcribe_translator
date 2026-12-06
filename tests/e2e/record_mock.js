// 費用なしの記録テスト用（tests/e2e/record_ui.mjs が addScriptToEvaluateOnNewDocument で入れる）。
// アプリの記録の経路（main.ts の handleCommitted → IndexedDB 保存・翻訳の書き込み・使用量）はそのまま動かし、
// 外への通信だけをページの中で差し替える。本物の ElevenLabs・Anthropic には接続しない。
// - トークン発行（/api/elevenlabs/token）: 偽のトークンを返す
// - Scribe の WebSocket: __fake.say() で committed・with_timestamps・diarized を送る偽物
// - Anthropic: 呼び出しを記録し、決まった訳文と usage を返す
// - 会議の音声: 発振器の音（getDisplayMedia の差し替え）
(() => {
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));

  const F = (window.__fake = { tokenRequests: [], anth: [], sockets: [], sends: 0 });

  const realFetch = window.fetch.bind(window);
  const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const allStrings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(allStrings) : v && typeof v === 'object' ? Object.values(v).flatMap(allStrings) : []);
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.endsWith('/api/elevenlabs/token')) {
      const headers = new Headers(init?.headers);
      F.tokenRequests.push({ hasKey: (headers.get('X-ElevenLabs-Api-Key') ?? '') !== '' });
      return jsonResponse({ token: 'fake-token', expiresAtIso: new Date(Date.now() + 900_000).toISOString() });
    }
    if (url.startsWith('https://api.anthropic.com/')) {
      const headers = new Headers(init?.headers);
      const req = JSON.parse(String(init?.body ?? '{}'));
      const text = allStrings(req.messages).join('\n');
      const ids = [...text.matchAll(/<segment id="(\d+)"/g)].map((m) => m[1]);
      const refine = ids.length > 0;
      const out = refine ? ids.map((id) => `<t id="${id}">精製した訳 ${id}</t>`).join('\n') : '仮の訳です';
      const usage = refine ? { input_tokens: 300, output_tokens: 20 * ids.length, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } : { input_tokens: 120, output_tokens: 8 };
      F.anth.push({ model: req.model, apiKey: headers.get('x-api-key'), usage });
      return jsonResponse({ id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, stop_reason: 'end_turn', content: [{ type: 'text', text: out }], usage });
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
