(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); })();
// 実機テスト用: 会議音声だけを音声ファイルの再生に差し替える（トークン発行・Scribe 接続は本物）
(() => {
  const M = (window.__rt = { console: [], clips: {}, ws: [] });
  for (const level of ['info', 'warn', 'error', 'log', 'debug']) {
    const orig = console[level].bind(console);
    console[level] = (...args) => {
      try {
        M.console.push(level + ' ' + args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
      } catch {
        M.console.push(level + ' [unserializable]');
      }
      orig(...args);
    };
  }
  let ctx = null;
  let dest = null;
  const ensureCtx = async () => {
    if (!ctx) {
      ctx = new AudioContext({ sampleRate: 48000 });
      dest = ctx.createMediaStreamDestination();
    }
    await ctx.resume();
  };
  /** base64 の wav を読み込む */
  M.load = async (name, b64) => {
    await ensureCtx();
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    M.clips[name] = await ctx.decodeAudioData(bin.buffer);
    return M.clips[name].duration;
  };
  /** クリップを順に再生（間に gapMs の無音）。終わったら resolve */
  M.play = (names, gapMs = 300) =>
    new Promise((resolve) => {
      let t = ctx.currentTime + 0.05;
      let last = null;
      for (const n of names) {
        const src = ctx.createBufferSource();
        src.buffer = M.clips[n];
        src.connect(dest);
        src.start(t);
        t += M.clips[n].duration + gapMs / 1000;
        last = src;
      }
      last.onended = () => resolve(true);
    });
  navigator.mediaDevices.getDisplayMedia = async () => {
    await ensureCtx();
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    canvas.getContext('2d').fillRect(0, 0, 16, 16);
    const video = canvas.captureStream(1).getVideoTracks()[0];
    return new MediaStream([...dest.stream.getAudioTracks(), video]);
  };
  // 接続の開閉時刻だけ記録する（URL にはトークンが入るので保存しない）
  const RealWS = window.WebSocket;
  window.WebSocket = class extends RealWS {
    constructor(url, protocols) {
      super(url, protocols);
      const rec = { openedAt: performance.now(), startedAt: null, closedAt: null, code: null, lastSendAt: null, sends: 0 };
      this.__rec = rec;
      M.ws.push(rec);
      (M.socks = M.socks || []).push(this);
      this.addEventListener('message', (e) => {
        if (rec.startedAt === null && typeof e.data === 'string' && e.data.includes('"session_started"')) rec.startedAt = performance.now();
        try {
          const o = JSON.parse(e.data);
          const ty = o.message_type;
          const chars = typeof o.text === 'string' ? o.text.length : null;
          // keepalive の空 partial は数えるだけ
          if (ty === 'partial_transcript' && !chars) rec.emptyPartials = (rec.emptyPartials || 0) + 1;
          else (rec.msgs = rec.msgs || []).push({ t: Math.round(performance.now() - rec.openedAt), ty, chars });
        } catch {}
      });
      this.addEventListener('close', (e) => {
        rec.closedAt = performance.now();
        rec.code = e.code;
      });
    }
    send(data) {
      this.__rec.lastSendAt = performance.now();
      this.__rec.sends++;
      super.send(data);
    }
  };
})();
// Anthropic の応答ごとの model・usage・stop_reason だけを記録する（キー・本文は記録しない）
(() => {
  const realFetch = window.fetch.bind(window);
  window.__anth = [];
  window.fetch = async (input, init) => {
    const res = await realFetch(input, init);
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('api.anthropic.com')) {
      res.clone().json().then((j) => window.__anth.push({ status: res.status, model: j.model, stop: j.stop_reason, usage: j.usage })).catch(() => window.__anth.push({ status: res.status }));
    }
    return res;
  };
})();
