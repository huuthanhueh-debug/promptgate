/* VoiceDesk phone app: shows the PC screen, turns touches into mouse input, and sends spoken commands. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const app = $('app'), stage = $('stage'), view = $('view'), canvas = $('screen'), cursorEl = $('cursor');
  const logEl = $('log'), heardEl = $('heard'), micBtn = $('btn-mic');
  const ctx = canvas.getContext('2d', { alpha: false });
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  const store = {
    get(k, d) { try { const v = localStorage.getItem('vd.' + k); return v === null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('vd.' + k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem('vd.' + k); } catch { /* private mode */ } },
  };

  const S = {
    token: store.get('token', ''), ws: null, state: 'boot', tries: 0, retryTimer: 0, lockTick: 0, pongs: 0,
    mode: store.get('mode', 'touch'), quality: store.get('quality', 'auto'),
    lang: store.get('lang', 'vi-VN'), tts: store.get('tts', '0'),
    monitor: 1, monitors: [], ai: false, busy: false, version: '',
    zoom: { s: 1, x: 0, y: 0 }, bw: 16, bh: 9, cur: [0.5, 0.5],
    rec: null, confirmId: null, rtt: 0, frames: 0, fps: 0,
  };

  // ---- pairing secret: arrives once in the link fragment, then lives on this device only ------------

  const fromLink = /[#&]k=([\w-]{32,})/.exec(location.hash);
  if (fromLink) {
    S.token = fromLink[1];
    store.set('token', S.token);
    history.replaceState(null, '', location.pathname);
  }

  // ---- connection -------------------------------------------------------------------------------

  const TEXT = {
    boot: ['VoiceDesk', 'Đang khởi động.'],
    connecting: ['Đang kết nối', 'Đang tìm máy tính.'],
    offline: ['Chưa thấy máy tính', 'Máy đang tắt, đang ngủ, hoặc VoiceDesk chưa chạy. Kiểm tra Tailscale trên điện thoại đã bật chưa. Ghép nối vẫn được giữ, ứng dụng tự thử lại.'],
    pair: ['Chưa ghép nối', 'Trên máy tính, chạy Start.cmd rồi quét mã QR hiện ra. Cũng có thể dán mã ghép nối vào đây.'],
    denied: ['Mã ghép nối không đúng', 'Mã đã được đổi trên máy tính, hoặc nhập sai. Quét lại mã QR mới.'],
    locked: ['Máy tính tạm khóa cửa', 'Có nhiều lần nhập sai mã ghép nối, nên máy tính tạm ngừng nhận kết nối. Ghép nối của điện thoại này vẫn được giữ.'],
  };
  const WAITING = ['offline', 'locked'];        // still paired: the app keeps trying by itself

  function setState(state, extra) {
    S.state = state;
    app.dataset.state = state;
    const live = state === 'live';
    $('status').textContent = live ? statusLine() : (TEXT[state] || TEXT.boot)[0];
    if (live) return;
    const [title, text] = TEXT[state] || TEXT.boot;
    $('veil-title').textContent = title;
    $('veil-text').textContent = extra ? `${text} ${extra}` : text;
    $('veil-spin').hidden = !(state === 'connecting' || state === 'boot');
    $('veil-input').hidden = !(state === 'pair' || state === 'denied');
    const btn = $('veil-btn');
    btn.hidden = state === 'connecting' || state === 'boot';
    btn.textContent = WAITING.includes(state) ? 'Thử lại ngay' : 'Kết nối';
  }

  function statusLine() {
    if (S.busy) return 'AI đang thao tác';
    const bits = ['Trực tiếp'];
    if (S.rtt) bits.push(`${Math.round(S.rtt)} ms`);
    if (!S.ai) bits.push('chưa bật AI');
    return bits.join(' · ');
  }

  function send(msg) {
    if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(msg));
  }

  function connect() {
    clearTimeout(S.retryTimer);
    clearInterval(S.lockTick);
    if (!S.token) return setState('pair');
    if (S.ws) { const old = S.ws; S.ws = null; old.close(); }
    setState('connecting');
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.binaryType = 'arraybuffer';
    S.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: 'auth', token: S.token }));
    ws.onmessage = (e) => (typeof e.data === 'string' ? onJson(JSON.parse(e.data)) : onFrame(e.data));
    ws.onclose = () => {
      if (S.ws !== ws) return;
      S.ws = null;
      setBusy(false);
      hideConfirm();
      if (S.state === 'denied' || S.state === 'pair' || S.state === 'locked') return;
      const wait = [1, 2, 3, 5, 8, 10][Math.min(S.tries++, 5)];
      setState('offline');
      // In the background nothing is retried (saves battery); coming back to the app reconnects at once.
      if (!document.hidden) S.retryTimer = setTimeout(connect, wait * 1000);
    };
  }

  /** The PC refuses everyone for a while after several wrong codes. Wait it out; the pairing is kept. */
  function waitOutLock(seconds) {
    clearInterval(S.lockTick);
    let left = Math.ceil(seconds) + 1;
    const show = () => setState('locked', `Tự thử lại sau ${left} giây.`);
    show();
    S.lockTick = setInterval(() => {
      left -= 1;
      if (left > 0) return show();
      connect();
    }, 1000);
  }

  /** Ask the browser not to clear this device's pairing when the phone runs low on storage. */
  function keepPairing() {
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => { /* optional */ });
    } catch { /* not supported */ }
  }

  function onJson(m) {
    switch (m.t) {
      case 'auth':
        if (m.ok) break;
        if (m.wait > 0) waitOutLock(m.wait); else setState('denied');
        break;
      case 'hello':
        S.tries = 0;
        Object.assign(S, { monitor: m.monitor, monitors: m.monitors || [], ai: !!m.ai, version: m.version || '' });
        setBusy(!!m.busy);
        setState('live');
        send({ t: 'set', mode: S.quality, paused: document.hidden });
        renderSettings();
        keepAwake();
        keepPairing();
        break;
      case 'ai':            // a Claude key was entered (or removed) on the PC while this app was open
        S.ai = !!m.on;
        if (S.state === 'live') $('status').textContent = statusLine();
        renderSettings();
        break;
      case 'cur': setCursor(m.x / 65535, m.y / 65535); break;
      case 'log': addLine(m.who, m.text, m.speak); break;
      case 'state': setBusy(!!m.busy); break;
      case 'confirm': showConfirm(m); break;
      case 'confirm_done': if (m.id === S.confirmId) hideConfirm(); break;
      case 'pong': S.pongs++; S.rtt = performance.now() - m.id; if (S.state === 'live') $('status').textContent = statusLine(); break;
    }
  }

  function setBusy(busy) {
    S.busy = busy;
    app.dataset.busy = busy ? '1' : '0';
    if (S.state === 'live') $('status').textContent = statusLine();
  }

  // ---- the live picture -------------------------------------------------------------------------

  function onFrame(buf) {
    const dv = new DataView(buf);
    if (buf.byteLength < 17 || dv.getUint8(0) !== 0x56 || dv.getUint8(1) !== 0x44) return;
    const seq = dv.getUint32(4, true), w = dv.getUint16(8, true), h = dv.getUint16(10, true);
    const cx = dv.getUint16(12, true) / 65535, cy = dv.getUint16(14, true) / 65535;
    createImageBitmap(new Blob([new Uint8Array(buf, 16)], { type: 'image/jpeg' })).then((bmp) => {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        stage.style.setProperty('--ar', `${w} / ${h}`);
        fit();
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      S.frames++;
      setCursor(cx, cy);
    }).catch(() => { /* a damaged frame is skipped; the next one replaces it */ })
      .finally(() => send({ t: 'ack', seq }));     // tells the PC we are ready for the next frame
  }

  function fit() {
    const W = stage.clientWidth, H = stage.clientHeight, a = canvas.width / canvas.height;
    S.bw = Math.min(W, H * a);
    S.bh = S.bw / a;
    view.style.width = `${S.bw}px`;
    view.style.height = `${S.bh}px`;
    applyZoom();
  }

  function applyZoom() {
    const W = stage.clientWidth, H = stage.clientHeight, z = S.zoom;
    z.s = clamp(z.s, 1, 6);
    const sw = S.bw * z.s, sh = S.bh * z.s;
    z.x = sw <= W ? (W - sw) / 2 : clamp(z.x, W - sw, 0);
    z.y = sh <= H ? (H - sh) / 2 : clamp(z.y, H - sh, 0);
    view.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
    cursorEl.style.transform = `scale(${1 / z.s})`;
    $('btn-fit').hidden = z.s <= 1.01;
  }

  function setCursor(x, y) {
    S.cur = [x, y];
    cursorEl.hidden = false;
    cursorEl.style.left = `${x * 100}%`;
    cursorEl.style.top = `${y * 100}%`;
    if (S.mode !== 'trackpad' || S.zoom.s <= 1.01) return;
    // Trackpad mode, zoomed in: keep the pointer in sight.
    const z = S.zoom, W = stage.clientWidth, H = stage.clientHeight, pad = 36;
    const px = z.x + x * S.bw * z.s, py = z.y + y * S.bh * z.s;
    const nx = px < pad ? z.x + pad - px : px > W - pad ? z.x - (px - (W - pad)) : z.x;
    const ny = py < pad ? z.y + pad - py : py > H - pad ? z.y - (py - (H - pad)) : z.y;
    if (nx !== z.x || ny !== z.y) { z.x = nx; z.y = ny; applyZoom(); }
  }

  /** Screen position -> 0..1 on the PC screen. Null when outside the picture, unless `edge` clamps it. */
  function norm(x, y, edge) {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const nx = (x - r.left) / r.width, ny = (y - r.top) / r.height;
    if (!edge && (nx < 0 || nx > 1 || ny < 0 || ny > 1)) return null;
    return [clamp(nx, 0, 1), clamp(ny, 0, 1)];
  }

  function mark(x, y, cls) {
    const r = stage.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = `ripple ${cls || ''}`;
    el.style.left = `${x - r.left}px`;
    el.style.top = `${y - r.top}px`;
    stage.appendChild(el);
    if (cls !== 'hold') setTimeout(() => el.remove(), 450);
    return el;
  }

  const buzz = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch { /* not supported */ } };

  // ---- pointer movement is coalesced to one message per animation frame ----------------------------

  let pendAbs = null, pendRel = null, raf = 0;
  function flushMove() {
    if (pendAbs) { send({ t: 'm', a: 'move', x: pendAbs[0], y: pendAbs[1] }); pendAbs = null; }
    if (pendRel) { send({ t: 'm', a: 'rel', dx: pendRel[0], dy: pendRel[1] }); pendRel = null; }
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; flushMove(); }); }
  function moveTo(p) { if (p) { pendAbs = p; schedule(); } }
  function moveBy(dx, dy) {
    const gain = (remoteWidth() / (S.bw * S.zoom.s)) * 1.25;       // finger travel -> PC pixels
    pendRel = pendRel ? [pendRel[0] + dx * gain, pendRel[1] + dy * gain] : [dx * gain, dy * gain];
    schedule();
  }
  function remoteWidth() {
    const m = S.monitors.find((x) => x.i === S.monitor);
    return m ? m.w : canvas.width;
  }
  function button(action, b, p, n) {
    flushMove();
    const msg = { t: 'm', a: action, b };
    if (p) { msg.x = p[0]; msg.y = p[1]; }
    if (n) msg.n = n;
    send(msg);
  }

  // ---- mouse (desktop browsers, DeX, a paired mouse) ---------------------------------------------

  const BTN = ['left', 'middle', 'right'];
  let mouseHeld = null;
  function mouseDown(e) {
    const p = norm(e.clientX, e.clientY);
    if (!p) return;
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    mouseHeld = BTN[e.button] || 'left';
    button('down', mouseHeld, p);
  }
  function mouseMove(e) { moveTo(norm(e.clientX, e.clientY, !!mouseHeld)); }
  function mouseUp(e) {
    if (!mouseHeld) return;
    button('up', mouseHeld, norm(e.clientX, e.clientY, true));
    mouseHeld = null;
  }

  // ---- touch gestures ----------------------------------------------------------------------------

  const HOLD_MS = 450, TAP_MS = 320, SLOP = 9, WHEEL_STEP = 22;
  const fingers = new Map();
  let g = null, holdTimer = 0, holdMark = null, lastTap = null;

  function clearHold() {
    clearTimeout(holdTimer);
    if (holdMark) { holdMark.remove(); holdMark = null; }
  }

  function touchDown(e) {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    if (fingers.size === 1) {
      g = { kind: 'pending', id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now() };
      clearHold();
      holdTimer = setTimeout(() => {
        if (!g || g.kind !== 'pending') return;
        g.kind = 'held';
        buzz(18);
        holdMark = mark(g.x0, g.y0, 'hold');
      }, HOLD_MS);
    } else if (fingers.size === 2) {
      clearHold();
      if (g && g.kind === 'drag') button('up', 'left');
      const [a, b] = [...fingers.values()];
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      g = { kind: 'two', mode: null, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx0: cx, cy0: cy, cx, cy,
            z0: { ...S.zoom }, t0: performance.now(), acc: [0, 0], at: norm(cx, cy) };
    } else {
      g = { kind: 'done' };
    }
  }

  function touchMove(e) {
    const f = fingers.get(e.pointerId);
    if (!f || !g) return;
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX; f.y = e.clientY;
    if (g.kind === 'two') return twoFingers();
    if (e.pointerId !== g.id) return;
    const far = Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > SLOP;

    if (g.kind === 'pending' && far) {
      clearHold();
      g.kind = S.mode === 'trackpad' ? 'rel' : (S.zoom.s > 1.01 ? 'pan' : 'hover');
    } else if (g.kind === 'held' && far) {
      clearHold();
      const p = S.mode === 'trackpad' ? null : norm(g.x0, g.y0);
      if (S.mode !== 'trackpad' && !p) { g.kind = 'done'; return; }
      g.kind = 'drag';
      button('down', 'left', p);
    }
    const absolute = S.mode !== 'trackpad';
    if (g.kind === 'pan') { S.zoom.x += dx; S.zoom.y += dy; applyZoom(); }
    else if (g.kind === 'hover') moveTo(norm(e.clientX, e.clientY, true));
    else if (g.kind === 'rel') moveBy(dx, dy);
    else if (g.kind === 'drag') absolute ? moveTo(norm(e.clientX, e.clientY, true)) : moveBy(dx, dy);
  }

  function twoFingers() {
    const [a, b] = [...fingers.values()];
    if (!b) return;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    if (!g.mode) {
      if (Math.abs(d / g.d0 - 1) > 0.1) g.mode = 'zoom';
      else if (Math.hypot(cx - g.cx0, cy - g.cy0) > 12) g.mode = 'scroll';
      else return;
      Object.assign(g, { d0: d, cx0: cx, cy0: cy, cx, cy });      // start from here: no jump
    }
    if (g.mode === 'zoom') {
      const r = stage.getBoundingClientRect(), z0 = g.z0;
      const s = clamp(z0.s * d / g.d0, 1, 6);
      // The point of the picture under the fingers stays under the fingers.
      const ux = (g.cx0 - r.left - z0.x) / z0.s, uy = (g.cy0 - r.top - z0.y) / z0.s;
      S.zoom = { s, x: cx - r.left - ux * s, y: cy - r.top - uy * s };
      applyZoom();
    } else {
      g.acc[0] += cx - g.cx; g.acc[1] += cy - g.cy;
      g.cx = cx; g.cy = cy;
      const sx = Math.trunc(g.acc[0] / WHEEL_STEP), sy = Math.trunc(g.acc[1] / WHEEL_STEP);
      if (!sx && !sy) return;
      g.acc[0] -= sx * WHEEL_STEP; g.acc[1] -= sy * WHEEL_STEP;
      const msg = { t: 'm', a: 'scroll', dx: -sx, dy: sy };          // content follows the fingers
      if (S.mode !== 'trackpad' && g.at) { msg.x = g.at[0]; msg.y = g.at[1]; }
      flushMove();
      send(msg);
    }
  }

  function touchUp(e) {
    if (!fingers.delete(e.pointerId) || !g) return;
    const cancelled = e.type === 'pointercancel', was = g;
    clearHold();
    if (fingers.size === 0) g = null; else g = { kind: 'done' };
    if (was.kind === 'drag') return button('up', 'left');
    if (cancelled) return;

    if (was.kind === 'two') {
      // Two fingers down and up without moving: right click.
      if (!was.mode && performance.now() - was.t0 < TAP_MS) rightClick(was.cx0, was.cy0);
    } else if (was.kind === 'pending') {
      tap(e.clientX, e.clientY);
    } else if (was.kind === 'held') {
      rightClick(was.x0, was.y0);
    }
  }

  function tap(x, y) {
    if (S.mode === 'trackpad') {
      button('click', 'left', null, 1);
      return;
    }
    let p = norm(x, y);
    if (!p) return;
    const now = performance.now();
    // A second tap close by lands on exactly the same pixel, so the PC sees a double-click.
    if (lastTap && now - lastTap.t < 380 && Math.hypot(x - lastTap.x, y - lastTap.y) < 30) p = lastTap.p;
    lastTap = { t: now, x, y, p };
    button('click', 'left', p, 1);
    mark(x, y);
  }

  function rightClick(x, y) {
    if (S.mode === 'trackpad') return button('click', 'right', null, 1);
    const p = norm(x, y);
    if (!p) return;
    button('click', 'right', p, 1);
    mark(x, y, 'alt');
  }

  stage.addEventListener('pointerdown', (e) => {
    if (S.state !== 'live') return;
    e.preventDefault();
    e.pointerType === 'mouse' ? mouseDown(e) : touchDown(e);
  });
  stage.addEventListener('pointermove', (e) => {
    if (S.state !== 'live') return;
    e.pointerType === 'mouse' ? mouseMove(e) : touchMove(e);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    stage.addEventListener(type, (e) => (e.pointerType === 'mouse' ? mouseUp(e) : touchUp(e)));
  }
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (S.state !== 'live') return;
    if (e.ctrlKey) {       // pinch on a laptop trackpad zooms the picture
      const r = stage.getBoundingClientRect(), z = S.zoom, s = clamp(z.s * (e.deltaY < 0 ? 1.12 : 0.89), 1, 6);
      const ux = (e.clientX - r.left - z.x) / z.s, uy = (e.clientY - r.top - z.y) / z.s;
      S.zoom = { s, x: e.clientX - r.left - ux * s, y: e.clientY - r.top - uy * s };
      return applyZoom();
    }
    const p = norm(e.clientX, e.clientY);
    if (!p) return;
    const step = (v) => (v ? Math.sign(v) * Math.max(1, Math.round(Math.abs(v) / 100)) : 0);
    flushMove();
    send({ t: 'm', a: 'scroll', x: p[0], y: p[1], dx: step(e.deltaX), dy: -step(e.deltaY) });
  }, { passive: false });

  $('btn-fit').addEventListener('click', () => { S.zoom = { s: 1, x: 0, y: 0 }; applyZoom(); });
  new ResizeObserver(fit).observe(stage);

  // ---- conversation ------------------------------------------------------------------------------

  let freshTimer = 0;
  function addLine(who, text, speak) {
    if (!text) return;
    $('intro').hidden = true;
    const el = document.createElement('div');
    el.className = `line ${['you', 'pc', 'step', 'err'].includes(who) ? who : 'pc'}`;
    el.textContent = text;
    logEl.appendChild(el);
    while (logEl.children.length > 201) logEl.children[1].remove();
    logEl.scrollTop = logEl.scrollHeight;
    logEl.classList.add('fresh');           // sideways layout shows the newest line for a moment
    clearTimeout(freshTimer);
    freshTimer = setTimeout(() => logEl.classList.remove('fresh'), 6000);
    if (speak && who !== 'you') say(text);
  }

  function command(text) {
    text = (text || '').trim();
    if (!text) return;
    if (S.state !== 'live') return addLine('err', 'Chưa kết nối với máy tính.');
    send({ t: 'cmd', text });
  }

  $('samples').addEventListener('click', (e) => {
    if (e.target.classList.contains('sample')) command(e.target.textContent);
  });
  $('btn-stop').addEventListener('click', () => { stopListening(); send({ t: 'stop' }); });

  // ---- voice -------------------------------------------------------------------------------------

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const MIC_ERR = {
    'not-allowed': 'Chrome chưa được phép dùng micro. Bấm biểu tượng ổ khóa trên thanh địa chỉ và cho phép Micro.',
    'service-not-allowed': 'Nhận dạng giọng nói đang bị tắt trên điện thoại này.',
    'audio-capture': 'Không tìm thấy micro.',
    'network': 'Nhận dạng giọng nói cần Internet. Kiểm tra mạng rồi thử lại.',
    'language-not-supported': 'Điện thoại chưa có gói giọng nói cho ngôn ngữ này.',
  };

  function showHeard(text) {
    heardEl.hidden = !text;
    heardEl.textContent = text;
  }

  function stopListening() { if (S.rec) S.rec.stop(); }
  function micLit(on) {
    for (const b of [micBtn, $('confirm-mic')]) b.setAttribute('aria-pressed', String(on));
  }

  function toggleMic() {
    if (S.rec) return stopListening();
    if (!SR) {
      openSheet('sheet-keys');
      addLine('err', 'Trình duyệt này không nhận giọng nói. Hãy mở bằng Chrome, hoặc bấm phím micro trên bàn phím rồi chọn Ra lệnh.');
      return;
    }
    const rec = new SR();
    let finalText = '', error = '';
    rec.lang = S.lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      S.rec = rec;
      micLit(true);
      showHeard('Đang nghe...');
      if (window.speechSynthesis) speechSynthesis.cancel();
      buzz(12);
    };
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      showHeard((finalText + interim).trim() || 'Đang nghe...');
    };
    rec.onerror = (e) => { error = e.error; };
    rec.onend = () => {
      S.rec = null;
      micLit(false);
      showHeard('');
      if (finalText.trim()) command(finalText);
      else if (MIC_ERR[error]) addLine('err', MIC_ERR[error]);
    };
    try { rec.start(); } catch { addLine('err', 'Không bật được micro. Thử lại.'); }
  }
  micBtn.addEventListener('click', toggleMic);
  $('confirm-mic').addEventListener('click', toggleMic);      // the dialog covers the main mic button

  function say(text) {
    if (S.tts !== '1' || !window.speechSynthesis || S.rec) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = S.lang;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  // ---- sheets ------------------------------------------------------------------------------------

  function openSheet(id) {
    closeSheets();
    $(id).hidden = false;
    $('scrim').hidden = false;
    if (id === 'sheet-keys') setTimeout(() => $('keys-text').focus(), 60);
  }
  function closeSheets() {
    for (const id of ['sheet-keys', 'sheet-settings']) $(id).hidden = true;
    $('scrim').hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }
  $('scrim').addEventListener('click', closeSheets);
  $('btn-keys').addEventListener('click', () => openSheet('sheet-keys'));
  $('btn-settings').addEventListener('click', () => { renderSettings(); openSheet('sheet-settings'); });

  function typed(enter) {
    const box = $('keys-text');
    if (!box.value && !enter) return;
    send({ t: 'text', text: box.value, enter });
    box.value = '';
    box.focus();
  }
  $('keys-type').addEventListener('click', () => typed(false));
  $('keys-enter').addEventListener('click', () => typed(true));
  $('keys-cmd').addEventListener('click', () => {
    const box = $('keys-text');
    if (!box.value.trim()) return;
    command(box.value);
    box.value = '';
    closeSheets();
  });
  $('keys').addEventListener('click', (e) => {
    const k = e.target.dataset && e.target.dataset.k;
    if (k) { send({ t: 'k', combo: k }); buzz(8); }
  });

  // ---- settings ----------------------------------------------------------------------------------

  function renderSettings() {
    const seg = $('seg-monitor');
    seg.replaceChildren(...S.monitors.map((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.v = String(m.i);
      b.textContent = `${m.i} · ${m.w}×${m.h}`;
      return b;
    }));
    $('field-monitor').hidden = S.monitors.length < 2;
    const now = { mode: S.mode, quality: S.quality, lang: S.lang, tts: S.tts, monitor: String(S.monitor) };
    for (const group of document.querySelectorAll('.seg')) {
      for (const b of group.children) b.classList.toggle('on', b.dataset.v === now[group.dataset.set]);
    }
    const voice = SR ? 'có nhận giọng nói' : 'trình duyệt không nhận giọng nói';
    $('meta').textContent = `VoiceDesk ${S.version} · ${S.fps} khung/giây · ${S.ai ? 'AI sẵn sàng' : 'chưa bật AI'} · ${voice}`;
  }

  $('sheet-settings').addEventListener('click', (e) => {
    const b = e.target.closest('.seg button');
    if (!b) return;
    const key = b.parentElement.dataset.set, v = b.dataset.v;
    if (key === 'monitor') { S.monitor = Number(v); send({ t: 'set', monitor: S.monitor }); S.zoom = { s: 1, x: 0, y: 0 }; }
    else { S[key] = v; store.set(key, v); }
    if (key === 'quality') send({ t: 'set', mode: v });
    if (key === 'mode') { S.zoom = { s: 1, x: 0, y: 0 }; applyZoom(); }
    renderSettings();
  });

  $('btn-forget').addEventListener('click', () => {
    store.del('token');
    S.token = '';
    closeSheets();
    if (S.ws) { const ws = S.ws; S.ws = null; ws.close(); }
    setState('pair');
  });

  // ---- confirmations -----------------------------------------------------------------------------

  function showConfirm(m) {
    S.confirmId = m.id;
    $('confirm-title').textContent = m.action;
    $('confirm-details').textContent = m.details;
    $('confirm').hidden = false;
    closeSheets();
    buzz([30, 60, 30]);
    say(`Cần xác nhận: ${m.action}`);
  }
  function hideConfirm() {
    S.confirmId = null;
    $('confirm').hidden = true;
  }
  function answer(ok) {
    if (S.confirmId) send({ t: 'confirm', id: S.confirmId, ok });
    hideConfirm();
  }
  $('confirm-yes').addEventListener('click', () => answer(true));
  $('confirm-no').addEventListener('click', () => answer(false));

  // ---- pairing and reconnect screen --------------------------------------------------------------

  function veilAction() {
    if (WAITING.includes(S.state)) { S.tries = 0; return connect(); }
    const raw = $('veil-input').value.trim();
    if (!raw && S.token) return connect();        // nothing new typed: try the saved pairing again
    const m = /[#&]k=([\w-]{32,})/.exec(raw) || /^([\w-]{32,})$/.exec(raw);
    if (!m) { $('veil-text').textContent = 'Mã chưa đúng định dạng. Hãy quét mã QR trên máy tính.'; return; }
    S.token = m[1];
    store.set('token', S.token);
    $('veil-input').value = '';
    connect();
  }
  $('veil-btn').addEventListener('click', veilAction);
  $('veil-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') veilAction(); });

  // ---- housekeeping ------------------------------------------------------------------------------

  let wake = null;
  async function keepAwake() {
    try {
      if (!wake && navigator.wakeLock && !document.hidden) {
        wake = await navigator.wakeLock.request('screen');
        wake.addEventListener('release', () => { wake = null; });
      }
    } catch { /* the phone may refuse on low battery */ }
  }

  document.addEventListener('visibilitychange', () => {
    send({ t: 'set', paused: document.hidden });       // no picture is sent while the app is in the background
    if (document.hidden) return stopListening();
    if (S.state === 'live') { keepAwake(); checkAlive(); }
    else if (WAITING.includes(S.state)) { S.tries = 0; connect(); }
  });

  /** After the phone has slept, the connection can be dead before the browser notices. Find out now. */
  let probe = 0;
  function checkAlive() {
    const before = S.pongs;
    send({ t: 'ping', id: performance.now() });
    clearTimeout(probe);
    probe = setTimeout(() => { if (S.state === 'live' && S.pongs === before) connect(); }, 3000);
  }

  setInterval(() => {
    S.fps = Math.round(S.frames / 5);
    S.frames = 0;
    if (S.state === 'live') send({ t: 'ping', id: performance.now() });
  }, 5000);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* optional */ });

  fit();
  connect();
})();
