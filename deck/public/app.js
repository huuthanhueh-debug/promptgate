// PromptGate Deck · ứng dụng trên máy tính bảng. Vanilla JS, không thư viện ngoài.
(() => {
  'use strict';
  const I = window.DeckIcons;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const pad = (x) => String(x).padStart(2, '0');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (_) { /* private mode */ } },
  };
  // Writes markup only when it changed, so a weak tablet skips the layout and paint work for
  // data that arrived again unchanged (status pings, the same CPU figure, the minute tick).
  function setHTML(el, html) {
    if (!el || el.__html === html) return false;
    el.innerHTML = html; el.__html = html;
    return true;
  }

  // ------------------------------------------------------------ lite mode
  // Weak tablets (4 GB of RAM or less, e.g. Galaxy Tab A7 Lite) get flat tiles, no shadows or looping
  // animations, and instant page changes. Settings → "Chế độ nhẹ" overrides the guess on each device.
  function liteGuess() {
    try {
      if (navigator.deviceMemory && navigator.deviceMemory <= 4) return true;
      if (/\bSM-[TX][2-5]\d\d\b/.test(navigator.userAgent)) return true; // Galaxy Tab A series, older UA format
      return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) { return false; }
  }
  const liteMode = () => store.get('deck.lite') || 'auto';
  function applyLite() {
    const m = liteMode();
    const on = m === 'on' || (m === 'auto' && liteGuess());
    document.documentElement.classList.toggle('lite', on);
    return on;
  }
  let LITE = applyLite();

  const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const PROVIDERS = { claude: 'var(--p-claude)', codex: 'var(--p-codex)', gemini: 'var(--p-gemini)' };
  const COLORS = ['gold', 'amber', 'coral', 'rose', 'violet', 'indigo', 'blue', 'cyan', 'teal', 'green', 'lime', 'slate'];

  // ------------------------------------------------------------ pairing key
  let KEY = null;
  (function initKey() {
    const u = new URL(location.href);
    const k = u.searchParams.get('k');
    if (k) { store.set('deck.key', k); u.searchParams.delete('k'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
    KEY = k || store.get('deck.key');
  })();

  const S = {
    cfg: null, status: null, usage: null, sys: null, fg: {}, ctx: null, hot: [], lunar: null, events: [],
    page: Number(store.get('deck.page')) || 0, edit: false, connected: false, battery: null, range: 'today',
    rtt: null, lastTap: null,
  };

  // ------------------------------------------------------------ formatting
  const vn = (x, d) => x.toFixed(d).replace('.', ',');
  function tokParts(n) {
    n = n || 0;
    if (n < 1000) return [String(Math.round(n)), ''];
    if (n < 1e6) return [vn(n / 1e3, n < 1e4 ? 1 : 0), 'k'];
    if (n < 1e9) return [vn(n / 1e6, n < 1e7 ? 2 : 1), 'tr'];
    return [vn(n / 1e9, 2), 'tỷ'];
  }
  const tok = (n) => { const [v, u] = tokParts(n); return u ? `${v} ${u}` : v; };
  const usd = (x) => (x == null ? '—' : x < 0.01 && x > 0 ? '< 0,01 USD' : vn(x, x < 100 ? 2 : 0) + ' USD');
  function minsText(m) { if (m < 1) return 'dưới 1 phút'; const h = Math.floor(m / 60); const mm = m % 60; return h ? `${h} giờ ${pad(mm)} phút` : `${mm} phút`; }
  function prettyModel(m) {
    const s = String(m || '');
    let x = /^claude-(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?/i.exec(s);
    if (x) return `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? '.' + x[3] : ''}`;
    x = /^claude-(\d)-(\d)-(sonnet|haiku|opus)/i.exec(s);
    if (x) return `${x[3][0].toUpperCase()}${x[3].slice(1)} ${x[1]}.${x[2]}`;
    x = /^gemini-([\d.]+)-(\w+)/i.exec(s);
    if (x) return `Gemini ${x[1]} ${x[2][0].toUpperCase()}${x[2].slice(1)}`;
    return s.replace(/^gpt-/i, 'GPT-');
  }
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (_) { return ''; } };

  // ------------------------------------------------------------ api
  async function api(path, opts) {
    opts = opts || {};
    const r = await fetch(path, {
      method: opts.method || 'GET',
      headers: Object.assign({ 'x-deck-key': KEY || '' }, opts.body ? { 'Content-Type': 'application/json' } : {}),
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let j = null;
    try { j = await r.json(); } catch (_) { /* not json */ }
    if (r.status === 401) { showPair(); throw new Error('Sai mã ghép nối'); }
    if (!r.ok && !(j && j.message)) throw new Error('PC trả lỗi ' + r.status);
    return j;
  }

  // ------------------------------------------------------------ connection
  let es = null;
  let failCount = 0;
  async function boot() {
    applyTheme();
    if (!KEY) return showPair();
    try {
      const d = await api('/api/state');
      takeState(d);
      connect();
    } catch (e) {
      if (/mã ghép nối/.test(e.message)) return;
      setConnected(false);
      setTimeout(boot, 1200);
    }
  }
  function takeState(d) {
    Object.assign(S, { cfg: d.config, status: d.status, usage: d.usage, sys: d.sys || S.sys, fg: d.fg || {}, hot: d.hot || [], lunar: d.lunar, events: d.events || [] });
    S.ctx = matchCtx(S.fg);
    setConnected(true);
    renderAll();
  }
  // The stream can die without a word (cable pulled while the PC slept, adb restarted): then neither
  // an error nor a close arrives. The PC sends a beat every 10 s; no beat for 25 s means start over.
  let lastBeat = Date.now();
  let reTimer = null;
  const STALE_MS = 25000;
  function reconnectSoon(ms) { if (!reTimer) reTimer = setTimeout(() => { reTimer = null; if (KEY && S.cfg) connect(); }, ms); }
  function connect() {
    if (es) es.close();
    lastBeat = Date.now();
    es = new EventSource('/api/events?k=' + encodeURIComponent(KEY));
    const on = (ev, fn) => es.addEventListener(ev, (e) => { lastBeat = Date.now(); try { fn(JSON.parse(e.data)); } catch (err) { console.error(ev, err); } });
    on('hb', () => { if (!S.connected) setConnected(true); });
    on('state', (d) => { failCount = 0; takeState(d); });
    on('config', (c) => { S.cfg = c; S.ctx = matchCtx(S.fg); draw(renderAll); });
    on('usage', (u) => { S.usage = u; draw(renderUsage); if (usageSheet) usageSheet.refresh(); });
    on('sys', (s) => { S.sys = s; draw(renderSys); });
    on('fg', (f) => { S.fg = f; const c = matchCtx(f); if (c !== S.ctx) { S.ctx = c; draw(renderStrip); } });
    on('status', (s) => { S.status = s; draw(renderConn); });
    on('meta', (m) => { if (m.hot) S.hot = m.hot; if (m.events) S.events = m.events; if (m.lunar) S.lunar = m.lunar; draw(() => { renderStrip(); renderEvents(); renderClock(); }); });
    es.onopen = () => { lastBeat = Date.now(); setConnected(true); measure(); };
    es.onerror = () => {
      setConnected(false);
      if (es && es.readyState === 2) reconnectSoon(1500); // closed for good (not a retryable error): open a new one
      if (++failCount >= 3) { // maybe the key changed; ping decides
        failCount = 0;
        fetch('/api/state', { headers: { 'x-deck-key': KEY } }).then((r) => { if (r.status === 401) { es.close(); showPair(); } }).catch(() => {});
      }
    };
  }
  // While the screen is off or another app is in front, keep the data and draw once on return.
  let dirty = false;
  function draw(fn) { if (document.hidden) dirty = true; else fn(); }
  function setConnected(ok) {
    S.connected = ok;
    renderConn();
    const b = $('#banner');
    setHTML(b, I.svg('plug') + '<span>Mất kết nối với PC. Kiểm tra cáp USB-C và PromptGate Deck trên PC.</span>');
    b.classList.toggle('show', !ok && !!S.cfg);
  }

  // Round trip over the cable, measured with a tiny request. Repeating it every 15 s also keeps
  // the HTTP connection open, so a tap never waits for a new one to be set up.
  async function measure() {
    if (!KEY || document.visibilityState !== 'visible') return null;
    const t = performance.now();
    try {
      const r = await fetch('/api/ping', { cache: 'no-store' });
      await r.json();
      const ms = performance.now() - t;
      S.rtt = S.rtt == null ? ms : S.rtt * 0.7 + ms * 0.3;
      renderConn();
      return ms;
    } catch (_) { return null; }
  }
  setInterval(measure, 15000);
  // Watchdog: runs while the page is alive; a stalled or closed stream is replaced.
  setInterval(() => {
    if (!KEY || !S.cfg || document.hidden) return;
    if (!es || es.readyState === 2 || Date.now() - lastBeat > STALE_MS) connect();
  }, 5000);

  function matchCtx(w) {
    if (!S.cfg || !w || !(w.process || w.title)) return null;
    for (const x of S.cfg.contexts) {
      try {
        const okP = !x.match.process || new RegExp(x.match.process, 'i').test(w.process || '');
        const okT = !x.match.title || new RegExp(x.match.title, 'i').test(w.title || '');
        if (okP && okT) return x.id;
      } catch (_) { /* bad pattern */ }
    }
    return null;
  }

  // ------------------------------------------------------------ theme
  function applyTheme() {
    const t = (S.cfg && S.cfg.theme) || store.get('deck.theme') || 'night';
    const day = t === 'day' || (t === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches);
    document.documentElement.dataset.theme = day ? 'day' : 'night';
    const m = $('meta[name="theme-color"]');
    if (m) m.content = day ? '#f3f0e9' : '#0a0d12';
    store.set('deck.theme', t);
  }

  // ------------------------------------------------------------ rendering
  function renderAll() {
    if (!S.cfg) return;
    applyTheme();
    document.title = S.cfg.title || 'PromptGate Deck';
    renderClock(); renderTabs(); renderPages(); renderStrip(); renderDock();
    renderUsage(); renderEvents(); renderSys(); renderConn();
    setHTML($('#btn-edit'), I.svg(S.edit ? 'check' : 'pen'));
    $('#btn-edit').classList.toggle('on', S.edit);
    setHTML($('#btn-menu'), I.svg('sliders'));
    $('#app').classList.toggle('editing', S.edit);
  }

  function greeting(h) { return h < 11 ? 'Chào buổi sáng' : h < 14 ? 'Chào buổi trưa' : h < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'; }
  function renderClock() {
    const d = new Date();
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const te = $('#time'); if (te.textContent !== hm) te.textContent = hm;
    const owner = S.cfg && S.cfg.owner ? ', ' + S.cfg.owner : '';
    const lun = S.lunar ? `Âm lịch ${S.lunar.text}` : '';
    setHTML($('#date'), `<b>${WEEKDAYS[d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1}</b><span>${esc(lun)}${lun ? ' · ' : ''}${greeting(d.getHours())}${esc(owner)}</span>`);
  }

  function renderConn() {
    const el = $('#conn');
    const devs = (S.status && S.status.adb && S.status.adb.devices) || [];
    const usb = devs.find((x) => x.state === 'device' && x.ready);
    const unauth = devs.find((x) => x.state === 'unauthorized');
    let txt, cls;
    if (!S.connected) { txt = 'Mất kết nối'; cls = 'bad'; }
    else if (S.status && S.status.agent && !S.status.agent.ready) { txt = 'PC đang khởi động…'; cls = ''; }
    else if (usb) { txt = 'USB · ' + (usb.model || 'đã nối'); cls = 'ok'; }
    else if (unauth) { txt = 'Bấm "Cho phép" trên máy tính bảng'; cls = ''; }
    else { txt = S.status && S.status.agent && S.status.agent.kind === 'dry-run' ? 'Chế độ thử' : 'Đã nối PC'; cls = 'ok'; }
    if (el.className !== 'conn ' + cls) el.className = 'conn ' + cls;
    const title = txt + (S.rtt != null ? ` · độ trễ ${Math.round(S.rtt)} ms` : '');
    if (el.title !== title) el.title = title;
    setHTML(el, `<span class="dot"></span><span class="txt">${esc(txt)}</span>`);
  }

  function renderTabs() {
    const pages = S.cfg.pages;
    if (S.page >= pages.length) S.page = 0;
    const tabs = pages.map((p, i) => `<button class="tab${i === S.page ? ' on' : ''}" data-i="${i}">${iconFor(p.icon)}<span>${esc(p.name)}</span></button>`).join('');
    setHTML($('#tabs'), `<div class="tabs-in">${tabs}${S.edit ? `<button class="tab add" data-add="1">${I.svg('plus')}<span>Trang</span></button>` : ''}</div>`);
  }
  function iconFor(name) { return I.has(name) ? I.svg(name) : `<span>${esc(name)}</span>`; }

  function tileIcon(t) {
    const ic = t.icon || 'circle';
    const letter = (t.label || '?').trim().charAt(0).toUpperCase();
    if (ic === 'auto') {
      const a = t.action || {};
      const h = hostOf(a.url || a.path || (S.cfg.targets[a.target] || {}).url || '');
      if (h) return `<img alt="" src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(h)}&sz=64" data-fb="${esc(letter)}">`;
      return `<span class="letter">${esc(letter)}</span>`;
    }
    if (ic.startsWith('letter:')) return `<span class="letter">${esc(ic.slice(7, 9) || letter)}</span>`;
    if (I.has(ic)) return I.svg(ic);
    return `<span>${esc(ic.slice(0, 4))}</span>`;
  }
  const targetLabel = (k) => (k === 'current' ? 'cửa sổ đang mở' : (S.cfg.targets[k] || {}).label || k);
  const SYS_LABEL = { lock: 'Khóa máy', monitoroff: 'Tắt màn hình', showdesktop: 'Win+D', taskview: 'Win+Tab', screenshot: 'Win+Shift+S', taskmgr: 'Ctrl+Shift+Esc', explorer: 'Win+E', settings: 'Cài đặt Windows', clipboard: 'Win+V', emoji: 'Win+.' };
  const MEDIA_LABEL = { mute: 'Tắt/bật tiếng', voldown: 'Giảm âm lượng', volup: 'Tăng âm lượng', playpause: 'Phát/Dừng', next: 'Bài sau', prev: 'Bài trước' };
  function subOf(a) {
    switch (a.type) {
      case 'url': return hostOf(a.url) || a.url;
      case 'app': return /^https?:/i.test(a.path) ? hostOf(a.path) : 'Ứng dụng';
      case 'folder': return 'Thư mục';
      case 'keys': return a.keys;
      case 'text': return a.enter ? 'Gửi câu soạn sẵn' : 'Dán câu soạn sẵn';
      case 'ai': return '1 chạm → ' + targetLabel(a.target);
      case 'prompt': return 'Mẫu prompt → ' + targetLabel(a.target);
      case 'media': return MEDIA_LABEL[a.key] || '';
      case 'system': return SYS_LABEL[a.cmd] || '';
      case 'multi': return a.steps.length + ' bước';
      case 'page': return 'Chuyển trang';
      default: return '';
    }
  }
  function tileHtml(t, loc) {
    return `<button class="tile c-${t.color}" data-id="${esc(t.id)}" data-loc="${esc(loc)}"><div class="ic">${tileIcon(t)}</div><div class="meta"><div class="lb">${esc(t.label)}</div><div class="sub">${esc(subOf(t.action))}</div></div></button>`;
  }

  function renderPages() {
    const el = $('#pages');
    const keep = el.scrollLeft;
    const html = S.cfg.pages.map((p, pi) => {
      const tiles = p.tiles.map((t, ti) => tileHtml(t, `page:${pi}:${ti}`)).join('');
      const add = S.edit ? `<button class="tile ghost" data-new="page:${pi}">${I.svg('plus')}<span>Thêm nút</span></button>` : '';
      const empty = !p.tiles.length && !S.edit ? `<div class="page-empty"><div>${I.svg('grid')}<p>Trang trống. Bấm biểu tượng bút ở góc trên để thêm nút.</p></div></div>` : '';
      return `<div class="page" data-pi="${pi}">${empty || `<div class="grid">${tiles}${add}</div>`}</div>`;
    }).join('');
    if (!setHTML(el, html)) return;
    requestAnimationFrame(() => {
      const target = S.page * el.clientWidth;
      el.scrollLeft = Math.abs(keep - target) < 4 ? keep : target;
    });
  }

  function gotoPage(i, smooth) {
    const el = $('#pages');
    S.page = Math.max(0, Math.min(S.cfg.pages.length - 1, i));
    store.set('deck.page', String(S.page));
    el.scrollTo({ left: S.page * el.clientWidth, behavior: smooth === false || LITE ? 'auto' : 'smooth' });
    $$('.tab[data-i]').forEach((b) => b.classList.toggle('on', Number(b.dataset.i) === S.page));
  }

  function findTile(id) {
    for (const p of S.cfg.pages) for (const t of p.tiles) if (t.id === id) return t;
    for (const t of S.cfg.dock) if (t.id === id) return t;
    for (const x of S.cfg.contexts) for (const t of x.tiles) if (t.id === id) return t;
    return null;
  }
  function locate(id) {
    for (let pi = 0; pi < S.cfg.pages.length; pi++) { const ti = S.cfg.pages[pi].tiles.findIndex((t) => t.id === id); if (ti >= 0) return `page:${pi}:${ti}`; }
    const di = S.cfg.dock.findIndex((t) => t.id === id); if (di >= 0) return `dock:${di}`;
    for (let ci = 0; ci < S.cfg.contexts.length; ci++) { const ti = S.cfg.contexts[ci].tiles.findIndex((t) => t.id === id); if (ti >= 0) return `ctx:${ci}:${ti}`; }
    return null;
  }

  function renderStrip() {
    const el = $('#strip');
    if (!S.cfg) return;
    const ctx = S.ctx && S.cfg.contexts.find((c) => c.id === S.ctx);
    let who = null; let tiles = []; let locBase = null;
    if (ctx && ctx.tiles.length) {
      who = { t1: 'Đang dùng', t2: ctx.name, icon: 'layers' };
      tiles = ctx.tiles; locBase = 'ctx:' + S.cfg.contexts.indexOf(ctx);
    } else if (S.hot.length) {
      tiles = S.hot.map(findTile).filter(Boolean);
      who = { t1: 'Hay dùng', t2: `quanh ${new Date().getHours()} giờ`, icon: 'clock' };
    }
    if (!tiles.length) {
      setHTML(el, `<div class="who">${I.svg('layers')}<div><div class="t1">Theo ngữ cảnh</div><div class="t2">Chờ ứng dụng</div></div></div><div class="hint">Dải này tự đổi theo ứng dụng đang mở trên PC (Excel, Word, Zoom, khi chat với AI…) và học các nút bạn hay bấm.</div>`);
      return;
    }
    const pills = tiles.map((t, i) => `<button class="pill c-${t.color}" data-id="${esc(t.id)}" data-loc="${locBase ? `${locBase}:${i}` : esc(locate(t.id) || '')}"><span class="ic">${tileIcon(t)}</span>${esc(t.label)}</button>`).join('');
    setHTML(el, `<div class="who">${I.svg(who.icon)}<div style="min-width:0"><div class="t1">${esc(who.t1)}</div><div class="t2">${esc(who.t2)}</div></div></div><div class="row">${pills}</div>`);
  }

  function renderDock() {
    const items = S.cfg.dock.map((t, i) => `<button class="dk" data-id="${esc(t.id)}" data-loc="dock:${i}" title="${esc(t.label)}">${tileIcon(t)}<span>${esc(t.label)}</span></button>`).join('');
    setHTML($('#dock'), items ? `<div class="dock-in">${items}${S.edit && S.cfg.dock.length < 10 ? `<button class="dk" data-new="dock">${I.svg('plus')}<span>Thêm</span></button>` : ''}</div>` : (S.edit ? `<div class="dock-in"><button class="dk" data-new="dock">${I.svg('plus')}<span>Thêm</span></button></div>` : ''));
  }

  // ------------------------------------------------------------ usage card
  function ringSvg(pct, hot) {
    const r = 36; const c = 2 * Math.PI * r;
    const v = Math.max(0, Math.min(1, (pct || 0) / 100));
    return `<svg viewBox="0 0 84 84"><circle class="track" cx="42" cy="42" r="${r}" fill="none" stroke-width="7"/><circle class="val${hot ? ' hot' : ''}" cx="42" cy="42" r="${r}" fill="none" stroke-width="7" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - v)).toFixed(1)}"/></svg>`;
  }
  function sparkSvg(days, color, w, h) {
    const vals = days.map((d) => d.total);
    const max = Math.max(...vals, 1);
    const n = vals.length; const gap = 2; const bw = (w - gap * (n - 1)) / n;
    return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${vals.map((v, i) => {
      const bh = v > 0 ? Math.max(2, (v / max) * h) : 1.5;
      return `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.2" fill="${v > 0 ? color : 'var(--s3)'}" ${i === n - 1 ? '' : 'opacity=".55"'}/>`;
    }).join('')}</svg>`;
  }
  function renderUsage() {
    const el = $('#usage-card');
    const u = S.usage;
    if (!u) { setHTML(el, `<h3>Token AI hôm nay</h3><div class="u-big"><div class="s">Đang đọc nhật ký trên PC…</div></div>`); return; }
    if (u.enabled === false) { setHTML(el, `<h3>Token AI</h3><div class="u-big"><div class="s">Đã tắt theo dõi token trong Cài đặt.</div></div>`); return; }
    const [v, unit] = tokParts(u.totals.today);
    const cost = u.providers.reduce((a, p) => a + (p.today.cost || 0), 0);
    const y = u.totals.yesterday;
    const delta = y > 0 ? Math.round(((u.totals.today - y) / y) * 100) : null;
    const claude = u.providers.find((p) => p.id === 'claude');
    const b = claude && claude.block;
    let ring = '', blockLine = '';
    if (b && b.active) {
      const pct = b.pct;
      ring = `<div class="ring">${ringSvg(pct == null ? 100 * (1 - b.remainingMin / 300) : pct, pct != null && pct >= 85)}<div class="in"><b class="num">${pct == null ? minsShort(b.remainingMin) : pct + '%'}</b><span>${pct == null ? 'còn lại' : 'so với đỉnh'}</span></div></div>`;
      blockLine = `<div class="u-block">${I.svg('clock')}<span>Phiên 5 giờ: còn <b>${minsText(b.remainingMin)}</b>${b.maxPrev ? ' · đỉnh trước ' + tok(b.maxPrev) : ''}</span></div>`;
    } else if (claude && claude.found) {
      ring = `<div class="ring">${ringSvg(0)}<div class="in"><b>—</b><span>phiên 5 giờ</span></div></div>`;
      blockLine = `<div class="u-block">${I.svg('clock')}<span>Chưa có phiên 5 giờ nào đang chạy</span></div>`;
    }
    const rows = u.providers.map((p) => {
      if (!p.found) return `<div class="prov off"><span class="sw" style="background:var(--s3)"></span><span class="nm">${esc(p.name)}</span><span></span><span class="vl">chưa thấy trên PC</span></div>`;
      return `<div class="prov"><span class="sw" style="background:${PROVIDERS[p.id]}"></span><span class="nm">${esc(p.name)}<small>${p.lastTs ? agoText(p.lastTs) : ''}</small></span>${sparkSvg(p.days, PROVIDERS[p.id], 70, 22)}<span class="vl num${p.today.total ? '' : ' zero'}">${tok(p.today.total)}</span></div>`;
    }).join('');
    const hours = Array(24).fill(0);
    u.providers.forEach((p) => p.hours.forEach((x, i) => { hours[i] += x; }));
    const nowH = new Date().getHours();
    setHTML(el, `<h3>Token AI hôm nay <span class="more">Chi tiết ${I.svg('chevronRight')}</span></h3>
      <div class="u-head"><div class="u-big"><div class="v num">${v}<small>${unit ? unit + ' ' : ''}token</small></div>
      <div class="s">≈ ${usd(cost)}${delta != null ? ` · <span class="delta ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}%</span> so hôm qua` : ''}</div></div>${ring}</div>
      ${blockLine}${rows}
      <div class="hours">${hourBars(hours, nowH)}<div class="lbl"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>23h</span></div></div>`);
  }
  const minsShort = (m) => `${Math.floor(m / 60)}:${pad(m % 60)}`;
  function agoText(ts) {
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 2) return 'vừa xong';
    if (m < 60) return m + ' phút trước';
    if (m < 1440) return Math.round(m / 60) + ' giờ trước';
    return Math.round(m / 1440) + ' ngày trước';
  }
  function hourBars(hours, nowH) {
    const w = 300, h = 34; const gap = 2; const bw = (w - gap * 23) / 24;
    const max = Math.max(...hours, 1);
    return `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="Token theo giờ hôm nay">${hours.map((v, i) => {
      const bh = v > 0 ? Math.max(2, (v / max) * h) : 1.5;
      const fill = v > 0 ? 'var(--accent)' : 'var(--s3)';
      return `<rect x="${(i * (bw + gap)).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="1.5" fill="${fill}" opacity="${i === nowH || v === 0 ? 1 : 0.5}"/>`;
    }).join('')}</svg>`;
  }

  function renderEvents() {
    const el = $('#events-card');
    if (!S.events || !S.events.length) { el.style.display = 'none'; return; }
    el.style.display = '';
    setHTML(el, `<h3>Sắp tới</h3>` + S.events.slice(0, 3).map((e) => {
      const [d, m] = e.dateText.split('/');
      const left = e.days === 0 ? 'Hôm nay' : e.days === 1 ? 'Ngày mai' : `còn ${e.days} ngày`;
      return `<div class="ev${e.soon ? ' soon' : ''}"><div class="d"><b>${d}</b><span>th ${m}</span></div><div class="tx"><div class="n">${esc(e.name)}</div><div class="w">${e.lunar ? 'Âm lịch ' + esc(e.lunar) : 'Dương lịch'}</div></div><div class="left">${left}</div></div>`;
    }).join(''));
  }

  function renderSys() {
    const el = $('#sys-card');
    const s = S.sys;
    const bat = S.battery;
    const rows = [];
    if (s) rows.push(['CPU', s.cpu, s.cpu > 85], ['RAM', s.mem, s.mem > 88]);
    if (bat) rows.push([bat.charging ? 'Pin tablet ⚡' : 'Pin tablet', bat.level * 100, bat.level < 0.2 && !bat.charging]);
    const head = `<h3>${esc(s ? 'PC · ' + s.host : 'PC')}${s ? `<span class="more" style="color:var(--muted)">bật ${s.uptimeH} giờ</span>` : ''}</h3>`;
    const shape = head + rows.map((r) => r[0]).join('|');
    const pct = (v) => Math.max(0, Math.min(100, Math.round(v)));
    if (el.__shape === shape) { // same card: update the figures in place, no rebuild
      const ms = el.querySelectorAll('.meter');
      rows.forEach(([, v, hot], i) => {
        const m = ms[i]; if (!m) return;
        const pv = m.querySelector('.pv'); const bar = m.querySelector('.bar i');
        const txt = pct(v) + '%';
        if (pv.textContent !== txt) pv.textContent = txt;
        const w = pct(v) + '%';
        if (bar.style.width !== w) bar.style.width = w;
        if (bar.classList.contains('hot') !== !!hot) bar.classList.toggle('hot', !!hot);
      });
      return;
    }
    el.__shape = shape;
    const meter = ([k, v, hot]) => `<div class="meter"><span>${k}</span><span class="pv num">${pct(v)}%</span><div class="bar"><i class="${hot ? 'hot' : ''}" style="width:${pct(v)}%"></i></div></div>`;
    el.innerHTML = head + '<div class="meters">' + (rows.length ? rows.map(meter).join('') : '<div class="meter"><span>Đang đo…</span></div>') + '</div>';
  }

  // ------------------------------------------------------------ actions
  function vibrate(ms) { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) { /* unsupported */ } }
  let toastTimer = null;
  function toast(msg, ok) {
    if (!msg) return;
    const el = $('#toast');
    el.className = 'toast show ' + (ok === false ? 'err' : 'ok');
    el.innerHTML = I.svg(ok === false ? 'alert' : 'check') + `<span>${esc(msg)}</span>`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ok === false ? 3600 : 1800);
  }
  function flash(el, ok) {
    if (!el) return;
    el.classList.remove('ok', 'err');
    void el.offsetWidth;
    el.classList.add(ok ? 'ok' : 'err');
    setTimeout(() => el.classList.remove('ok', 'err'), 900);
  }

  async function activate(t, el) {
    if (S.edit) { const loc = el && el.dataset.loc ? el.dataset.loc : locate(t.id); if (loc) openTileEditor(loc); return; }
    vibrate(12);
    const a = t.action;
    if (a.type === 'page') {
      const i = S.cfg.pages.findIndex((p) => p.id === a.page || p.name === a.page);
      if (i >= 0) gotoPage(i); else toast('Không tìm thấy trang "' + a.page + '"', false);
      return;
    }
    if (a.type === 'prompt') return openPrompt(t);
    if (!S.connected) { toast('Chưa nối với PC', false); flash(el, false); return; }
    el && el.classList.add('busy');
    const t0 = performance.now();
    try {
      const r = await api('/api/run', { method: 'POST', body: { id: t.id } });
      S.lastTap = { label: t.label, total: Math.round(performance.now() - t0), pc: r.ms };
      flash(el, r.ok);
      if (!r.ok) { vibrate([30, 40, 30]); toast(r.message || 'Không chạy được', false); } else if (r.message) toast(r.message, true);
    } catch (e) { flash(el, false); toast(e.message, false); }
    finally { el && el.classList.remove('busy'); }
  }

  // Tap = run, long-press = edit. Scrolling (page swipe) cancels the tap.
  function wirePress() {
    let timer = null; let longFired = false; let startX = 0; let startY = 0; let target = null;
    const sel = '.tile[data-id], .pill[data-id], .dk[data-id]';
    document.addEventListener('pointerdown', (e) => {
      const el = e.target.closest(sel);
      if (!el) return;
      target = el; longFired = false; startX = e.clientX; startY = e.clientY;
      el.classList.add('press');
      clearTimeout(timer);
      timer = setTimeout(() => {
        longFired = true; el.classList.remove('press'); vibrate(25);
        const loc = el.dataset.loc || locate(el.dataset.id);
        if (loc) openTileEditor(loc);
      }, 560);
    });
    const cancel = () => { clearTimeout(timer); if (target) target.classList.remove('press'); };
    document.addEventListener('pointermove', (e) => { if (target && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) cancel(); });
    document.addEventListener('pointerup', cancel);
    document.addEventListener('pointercancel', () => { cancel(); target = null; });
    document.addEventListener('click', (e) => {
      const el = e.target.closest(sel);
      if (el) {
        if (longFired) { longFired = false; return; }
        const t = findTile(el.dataset.id);
        if (t) activate(t, el);
        return;
      }
      const nw = e.target.closest('[data-new]');
      if (nw) { const [kind, idx] = nw.dataset.new.split(':'); openTileEditor(kind === 'dock' ? 'dock:-1' : `page:${idx}:-1`); return; }
      const tab = e.target.closest('.tab');
      if (tab) {
        if (tab.dataset.add) return openPagesEditor(true);
        const i = Number(tab.dataset.i);
        if (S.edit && i === S.page) return openPagesEditor(false);
        gotoPage(i);
        return;
      }
      if (e.target.closest('#usage-card')) return openUsage();
      if (e.target.closest('#btn-edit')) { S.edit = !S.edit; renderAll(); if (S.edit) toast('Chế độ sửa: chạm một nút để sửa, chạm tab đang chọn để sửa trang', true); return; }
      if (e.target.closest('#btn-menu')) return openSettings();
    });
    document.addEventListener('contextmenu', (e) => { if (e.target.closest(sel)) e.preventDefault(); });
    document.addEventListener('error', (e) => {
      const img = e.target;
      if (img && img.tagName === 'IMG' && img.dataset.fb) { const s = document.createElement('span'); s.className = 'letter'; s.textContent = img.dataset.fb; img.replaceWith(s); }
    }, true);
    let raf = 0;
    const pagesEl = $('#pages');
    pagesEl.addEventListener('scroll', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const el = pagesEl;
        const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
        if (i !== S.page && S.cfg && i < S.cfg.pages.length) {
          S.page = i; store.set('deck.page', String(i));
          $$('.tab[data-i]').forEach((b) => b.classList.toggle('on', Number(b.dataset.i) === i));
          const on = $('.tab.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      });
    }, { passive: true });
    window.addEventListener('resize', () => { if (S.cfg) gotoPage(S.page, false); });
  }

  // ------------------------------------------------------------ sheets
  function sheet(opts) {
    const back = document.createElement('div'); back.className = 'backdrop';
    const el = document.createElement('div'); el.className = 'sheet' + (opts.wide ? ' wide' : '');
    el.innerHTML = `<div class="grab"></div><div class="sh"><h2>${opts.title || ''}</h2>${opts.head || ''}<button class="icon-btn" data-close aria-label="Đóng">${I.svg('x')}</button></div><div class="sb"></div>${opts.foot ? '<div class="sf"></div>' : ''}`;
    document.body.append(back, el);
    requestAnimationFrame(() => { back.classList.add('show'); el.classList.add('show'); });
    const api2 = {
      el, body: $('.sb', el), foot: $('.sf', el), head: $('.sh', el),
      close() {
        back.classList.remove('show'); el.classList.remove('show');
        setTimeout(() => { back.remove(); el.remove(); }, 280);
        if (opts.onClose) opts.onClose();
      },
    };
    back.addEventListener('click', () => api2.close());
    $('[data-close]', el).addEventListener('click', () => api2.close());
    return api2;
  }

  // ------------------------------------------------------------ prompt sheet
  function openPrompt(t) {
    const a = t.action;
    const fields = [...new Set(a.template.match(/⟨[^⟩]+⟩/g) || [])];
    const st = { values: {}, target: a.target, send: !!a.send, manual: false, confirmed: false, last: null };
    const sh = sheet({ title: esc(t.label), wide: true, foot: true });
    const targets = Object.entries(S.cfg.targets).map(([k, v]) => [k, v.label]).concat([['current', 'Cửa sổ đang mở']]);
    sh.body.innerHTML = `<div class="pr-grid"><div>
        <div class="field"><label>Gửi tới</label><div class="chips" id="pr-t">${targets.map(([k, l]) => `<button class="chip${k === st.target ? ' on' : ''}" data-t="${esc(k)}">${esc(l)}</button>`).join('')}</div></div>
        ${fields.length ? fields.map((f, i) => `<div class="field"><label>${esc(cap(f.slice(1, -1)))}</label><textarea class="inp" rows="1" style="min-height:46px" data-f="${i}" placeholder="Gõ hoặc bấm micro trên bàn phím để nói"></textarea></div>`).join('') : '<p class="note">' + I.svg('info') + 'Mẫu này không có ô cần điền.</p>'}
        <label class="check"><input type="checkbox" id="pr-send" ${st.send ? 'checked' : ''}> Gửi luôn (nhấn Enter sau khi dán)</label>
        <p class="note">${I.svg('info')}<span><span class="tok">{clipboard}</span> lấy nội dung đang chép trên PC, <span class="tok">{selection}</span> lấy phần đang bôi đen trên PC.</span></p>
      </div><div>
        <div class="score" id="pr-score"><div class="sc">…</div><div class="tx">PromptGate đang chấm điểm…</div></div>
        <div class="field grow-field"><label>Nội dung sẽ gửi (sửa trực tiếp được)</label><textarea class="inp preview" id="pr-text"></textarea></div>
      </div></div>`;
    sh.foot.innerHTML = `<button class="btn ghost" data-x>Hủy</button><div class="grow"></div><button class="btn" id="pr-up" disabled>${I.svg('wand')}<span>Nâng cấp</span></button><button class="btn primary" id="pr-go">${I.svg('send')}<span></span></button>`;
    const txt = $('#pr-text', sh.el);
    const goLbl = () => { $('#pr-go span', sh.el).textContent = (st.send ? 'Gửi cho ' : 'Dán vào ') + targetLabel(st.target); };
    const compose = () => { let s = a.template; fields.forEach((f, i) => { const v = (st.values[i] || '').trim(); if (v) s = s.split(f).join(v); }); return s; };
    let scoreTimer = null;
    const rescore = () => {
      clearTimeout(scoreTimer);
      scoreTimer = setTimeout(async () => {
        try {
          const r = await api('/api/score', { method: 'POST', body: { text: txt.value } });
          st.last = r;
          const box = $('#pr-score', sh.el);
          if (!r.ok) { box.innerHTML = `<div class="sc">—</div><div class="tx">${esc(r.message || (r.reason === 'no_engine' ? 'Không tìm thấy engine PromptGate cạnh Deck.' : 'Prompt còn quá ngắn để chấm.'))}</div>`; $('#pr-up', sh.el).disabled = true; return; }
          const cls = r.score >= 75 ? 'good' : r.score >= 50 ? 'mid' : 'low';
          box.innerHTML = `<div class="sc ${cls} num">${r.score}</div><div class="tx"><b>${esc(r.typeLabel)} · chiều sâu ${esc(r.depthLabel)}</b><br>${r.missing.length ? 'Thiếu: ' + esc(r.missing.join(', ')) : 'Đủ các chiều chính.'}${r.tip && r.missing.length ? '<br>' + esc(r.tip) : ''}</div>`;
          const v = (r.versions || []).find((x) => x.id === r.rec) || (r.versions || [])[2];
          const up = $('#pr-up', sh.el);
          up.disabled = !v || v.text.trim() === txt.value.trim();
          up.querySelector('span').textContent = v ? 'Nâng cấp thành bản ' + v.id : 'Nâng cấp';
        } catch (_) { /* offline: keep the last score */ }
      }, 320);
    };
    txt.value = compose();
    goLbl(); rescore();
    $$('[data-f]', sh.el).forEach((ta) => ta.addEventListener('input', () => {
      ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight + 2) + 'px';
      st.values[ta.dataset.f] = ta.value; st.confirmed = false;
      if (!st.manual) txt.value = compose();
      rescore();
    }));
    txt.addEventListener('input', () => { st.manual = true; st.confirmed = false; rescore(); });
    $('#pr-t', sh.el).addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (!b) return; st.target = b.dataset.t; $$('#pr-t .chip', sh.el).forEach((c) => c.classList.toggle('on', c === b)); goLbl(); });
    $('#pr-send', sh.el).addEventListener('change', (e) => { st.send = e.target.checked; goLbl(); });
    $('[data-x]', sh.el).addEventListener('click', () => sh.close());
    $('#pr-up', sh.el).addEventListener('click', () => {
      const r = st.last; if (!r || !r.ok) return;
      const v = (r.versions || []).find((x) => x.id === r.rec) || r.versions[2];
      if (!v) return;
      txt.value = v.text; st.manual = true; rescore(); vibrate(10);
    });
    $('#pr-go', sh.el).addEventListener('click', async () => {
      const text = txt.value;
      const open = (text.match(/⟨[^⟩]+⟩/g) || []).length;
      if (open && !st.confirmed) { st.confirmed = true; toast(`Còn ${open} ô ⟨…⟩ chưa điền. Bấm lần nữa để vẫn gửi.`, false); return; }
      const btn = $('#pr-go', sh.el); btn.disabled = true;
      try {
        const r = await api('/api/send', { method: 'POST', body: { text, target: st.target, send: st.send, tileId: t.id } });
        toast(r.message, r.ok);
        if (r.ok) sh.close();
      } catch (e) { toast(e.message, false); } finally { btn.disabled = false; }
    });
    const first = $('[data-f]', sh.el);
    if (first) setTimeout(() => first.focus(), 300);
  }

  // ------------------------------------------------------------ usage sheet
  let usageSheet = null;
  function openUsage() {
    const sh = sheet({ title: 'Token AI', wide: true, head: `<div class="seg" id="u-range"><button data-r="today">Hôm nay</button><button data-r="week">7 ngày</button><button data-r="month">30 ngày</button></div>`, onClose: () => { usageSheet = null; } });
    const draw = () => {
      const u = S.usage;
      if (!u) { sh.body.innerHTML = '<p class="note">Đang đọc nhật ký…</p>'; return; }
      $$('#u-range button', sh.el).forEach((b) => b.classList.toggle('on', b.dataset.r === S.range));
      const R = S.range;
      const sum = (k) => u.providers.reduce((a, p) => a + (p[R][k] || 0), 0);
      const total = sum('total'); const out = sum('out'); const cache = sum('cr') + sum('cw'); const cost = sum('cost');
      const priced = u.providers.every((p) => p[R].priced || !p[R].total);
      const kp = (k, v, small) => `<div class="kpi"><div class="k">${k}</div><div class="v num">${v}${small ? ` <small>${small}</small>` : ''}</div></div>`;
      const [tv, tu] = tokParts(total); const [ov, ou] = tokParts(out); const [cv, cu] = tokParts(cache);
      const models = [];
      u.providers.forEach((p) => p.models.forEach((m) => models.push(Object.assign({ pid: p.id }, m))));
      models.sort((x, y) => y.total - x.total);
      const mMax = Math.max(1, ...models.map((m) => m.total));
      const claude = u.providers.find((p) => p.id === 'claude');
      const projects = (claude && claude.projects) || [];
      const pMax = Math.max(1, ...projects.map((m) => m.total));
      const b = claude && claude.block;
      const shown = u.providers.filter((p) => p.found);
      sh.body.innerHTML = `<div class="kpis">${kp('Tổng token', tv, tu)}${kp('Token đầu ra', ov, ou)}${kp('Cache (đọc + ghi)', cv, cu)}${kp('Giá trị quy theo giá API', usd(cost), priced ? '' : '*')}</div>
        <div class="u-cols"><div>
          <div class="panel"><h4><span>14 ngày gần nhất</span><span class="legend">${shown.map((p) => `<span><i style="background:${PROVIDERS[p.id]}"></i>${esc(p.name)}</span>`).join('')}</span></h4><div class="chart" id="u-chart"></div></div>
          <div class="panel"><h4>Theo model · 30 ngày</h4><div class="bars m">${models.length ? models.slice(0, 8).map((m) => `<div class="row"><span class="n">${esc(prettyModel(m.name))}</span><span class="b"><i style="width:${(m.total / mMax) * 100}%;background:${PROVIDERS[m.pid]}"></i></span><span class="v num">${tok(m.total)}<small>${m.priced ? usd(m.cost) : ''}</small></span></div>`).join('') : '<p class="note">Chưa có dữ liệu.</p>'}</div></div>
        </div><div>
          <div class="panel"><h4>Phiên 5 giờ của Claude</h4>${b && b.active ? `<div class="bars">
            <div class="row"><span class="n">Bắt đầu → reset</span><span></span><span class="v">${timeOf(b.start)} → ${timeOf(b.end)}</span></div>
            <div class="row"><span class="n">Đã dùng</span><span></span><span class="v num">${tok(b.total)}<small>${b.msgs} lượt</small></span></div>
            <div class="row"><span class="n">Tốc độ</span><span></span><span class="v num">${tok(b.burnPerMin)}<small>/ phút</small></span></div>
            <div class="row"><span class="n">Dự kiến đến lúc reset</span><span></span><span class="v num">${tok(b.projected)}</span></div>
            <div class="row"><span class="n">Đỉnh các phiên trước</span><span></span><span class="v num">${b.maxPrev ? tok(b.maxPrev) : '—'}</span></div></div>`
            : `<p class="note">${I.svg('clock')}<span>Không có phiên nào đang chạy. Phiên mới bắt đầu ở tin nhắn đầu tiên và reset sau 5 giờ.</span></p>`}</div>
          <div class="panel"><h4>Theo dự án Claude Code · 30 ngày</h4><div class="bars">${projects.length ? projects.slice(0, 6).map((m) => `<div class="row"><span class="n">${esc(m.name)}</span><span class="b"><i style="width:${(m.total / pMax) * 100}%;background:var(--p-claude)"></i></span><span class="v num">${tok(m.total)}</span></div>`).join('') : '<p class="note">Chưa có dữ liệu.</p>'}</div></div>
        </div></div>
        <p class="note">${I.svg('info')}<span>${esc(u.note)} Giá trị quy đổi theo bảng giá API công bố; gói thuê bao không bị tính số tiền này.${priced ? '' : ' (*) Một số model chưa có giá nên không cộng vào.'} Cập nhật ${timeOf(u.updatedAt)}.</span></p>`;
      stackedChart($('#u-chart', sh.el), shown);
    };
    $('#u-range', sh.el).addEventListener('click', (e) => { const bt = e.target.closest('[data-r]'); if (!bt) return; S.range = bt.dataset.r; draw(); });
    usageSheet = { refresh: draw };
    draw();
    api('/api/usage?force=1').then((u) => { if (u) { S.usage = u; renderUsage(); if (usageSheet) draw(); } }).catch(() => {});
  }
  const timeOf = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  // Stacked daily bars, one segment per provider in fixed order, 2px surface gap, rounded top.
  function stackedChart(box, provs) {
    if (!box) return;
    if (!provs.length) { box.innerHTML = '<p class="note">Chưa thấy công cụ AI nào ghi log trên PC này.</p>'; return; }
    const days = provs[0].days.map((d) => d.date);
    const W = Math.max(320, box.clientWidth || 600); const H = 220;
    const L = 46, Rr = 6, T = 10, B = 26;
    const iw = W - L - Rr, ih = H - T - B;
    const totals = days.map((_, i) => provs.reduce((a, p) => a + p.days[i].total, 0));
    const rawMax = Math.max(1, ...totals);
    const mag = Math.pow(10, Math.floor(Math.log10(rawMax)));
    const max = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((v) => v >= rawMax) || rawMax;
    const step = iw / days.length; const bw = Math.min(30, step * 0.62);
    const y = (v) => T + ih - (v / max) * ih;
    let g = '';
    [0, 0.5, 1].forEach((f) => { const yy = y(max * f).toFixed(1); g += `<line class="grid-l" x1="${L}" x2="${W - Rr}" y1="${yy}" y2="${yy}"/><text x="${L - 8}" y="${(+yy + 4).toFixed(1)}" text-anchor="end">${tok(max * f).replace(/,0+(?= |$)/, '')}</text>`; });
    let bars = ''; let labels = ''; let hits = '';
    const topPath = (x, yy, w, h, r) => { r = Math.min(r, h, w / 2); return `M${x},${yy + h}V${yy + r}Q${x},${yy} ${x + r},${yy}H${x + w - r}Q${x + w},${yy} ${x + w},${yy + r}V${yy + h}Z`; };
    days.forEach((d, i) => {
      const x = L + step * i + (step - bw) / 2;
      let base = T + ih;
      const segs = provs.map((p) => ({ v: p.days[i].total, color: PROVIDERS[p.id] })).filter((s) => s.v > 0);
      segs.forEach((s, k) => {
        let h = (s.v / max) * ih;
        const isTop = k === segs.length - 1;
        const gapPx = isTop ? 0 : 2;
        h = Math.max(1, h);
        const yy = base - h;
        const hh = Math.max(0.5, h - gapPx);
        bars += isTop ? `<path d="${topPath(x, yy, bw, hh, 4)}" fill="${s.color}"/>` : `<rect x="${x.toFixed(1)}" y="${(yy + gapPx).toFixed(1)}" width="${bw.toFixed(1)}" height="${hh.toFixed(1)}" fill="${s.color}"/>`;
        base = yy;
      });
      const isToday = i === days.length - 1;
      if (isToday || i % 2 === (days.length - 1) % 2) labels += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle"${isToday ? ' style="fill:var(--text);font-weight:600"' : ''}>${isToday ? 'Hôm nay' : d.slice(8, 10) + '/' + d.slice(5, 7)}</text>`;
      hits += `<rect class="hit" data-i="${i}" x="${(L + step * i).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${ih}"/>`;
    });
    box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Token theo ngày, 14 ngày">${g}${bars}${labels}${hits}</svg><div class="tip"></div>`;
    const tip = $('.tip', box);
    const show = (i) => {
      const d = days[i];
      tip.innerHTML = `<div class="h">${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}</div>` + provs.map((p) => `<div class="r"><span><i style="background:${PROVIDERS[p.id]}"></i>${esc(p.name)}</span><b class="num">${tok(p.days[i].total)}</b></div>`).join('') + `<div class="r" style="border-top:1px solid var(--line);margin-top:4px;padding-top:4px"><span>Tổng</span><b class="num">${tok(totals[i])}</b></div>`;
      const x = L + step * i + step / 2;
      tip.style.left = Math.max(0, Math.min(W - 170, x - 85)) + 'px';
      tip.style.top = Math.max(0, y(totals[i]) - 10 - 30 - 22 * provs.length) + 'px';
      tip.classList.add('show');
    };
    box.addEventListener('pointerdown', (e) => { const h = e.target.closest('.hit'); if (h) show(+h.dataset.i); else tip.classList.remove('show'); });
    box.addEventListener('pointermove', (e) => { const h = e.target.closest('.hit'); if (h) show(+h.dataset.i); });
    box.addEventListener('pointerleave', () => tip.classList.remove('show'));
  }

  // ------------------------------------------------------------ editors
  const TYPE_LABEL = {
    url: 'Mở trang web', app: 'Mở ứng dụng / web app (đã mở thì chuyển sang)', folder: 'Mở thư mục', keys: 'Phím tắt',
    text: 'Dán câu soạn sẵn', ai: 'Gửi cho AI (1 chạm)', prompt: 'Mẫu prompt có ô điền', media: 'Âm thanh / nhạc',
    system: 'Lệnh hệ thống', page: 'Chuyển trang', multi: 'Chuỗi lệnh (JSON)',
  };
  const NEW_ACTION = {
    url: { type: 'url', url: 'https://' }, app: { type: 'app', path: '' }, folder: { type: 'folder', path: '%USERPROFILE%\\Documents' },
    keys: { type: 'keys', keys: 'Ctrl+S' }, text: { type: 'text', text: '', enter: false }, ai: { type: 'ai', target: 'claude', text: '{selection}', send: true },
    prompt: { type: 'prompt', target: 'claude', template: 'Mục tiêu: ⟨việc cần làm⟩.\nĐầu ra: ⟨định dạng⟩.\nRàng buộc: ⟨điều không được đổi⟩.', send: false },
    media: { type: 'media', key: 'playpause' }, system: { type: 'system', cmd: 'showdesktop' }, page: { type: 'page', page: '' },
    multi: { type: 'multi', delay: 400, steps: [{ type: 'keys', keys: 'Win+D' }] },
  };

  function getList(cfg, loc) {
    const [kind, a] = loc.split(':');
    if (kind === 'page') return cfg.pages[+a].tiles;
    if (kind === 'dock') return cfg.dock;
    return cfg.contexts[+a].tiles;
  }

  async function saveConfig(cfg, okMsg) {
    try {
      const r = await api('/api/config', { method: 'PUT', body: { config: cfg } });
      if (!r.ok) { toast(r.message, false); return false; }
      S.cfg = r.config; S.ctx = matchCtx(S.fg); renderAll();
      if (okMsg) toast(okMsg, true);
      return true;
    } catch (e) { toast(e.message, false); return false; }
  }

  function openTileEditor(loc) {
    const parts = loc.split(':');
    const ti = +parts[parts.length - 1];
    const list = getList(S.cfg, loc);
    const isNew = ti < 0;
    const draft = isNew ? { id: '', label: '', icon: 'circle', color: 'gold', action: clone(NEW_ACTION.url) } : clone(list[ti]);
    let pos = isNew ? list.length : ti;
    const where = parts[0] === 'dock' ? 'Thanh dưới' : parts[0] === 'ctx' ? 'Ngữ cảnh "' + S.cfg.contexts[+parts[1]].name + '"' : 'Trang "' + S.cfg.pages[+parts[1]].name + '"';
    const sh = sheet({ title: (isNew ? 'Thêm nút · ' : 'Sửa nút · ') + esc(where), wide: true, foot: true });
    const iconChoices = ['auto'].concat(I.NAMES);
    const drawPreview = () => { $('#te-prev', sh.el).innerHTML = `<div class="grid" style="grid-template-columns:1fr;grid-auto-rows:128px;width:180px">${tileHtml(Object.assign({}, draft, { label: draft.label || 'Tên nút' }), '')}</div>`; };
    const pageOpts = () => S.cfg.pages.map((p) => `<option value="${esc(p.id)}"${draft.action.page === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    const targetOpts = (v) => Object.entries(S.cfg.targets).map(([k, t]) => `<option value="${esc(k)}"${v === k ? ' selected' : ''}>${esc(t.label)}</option>`).join('') + `<option value="current"${v === 'current' ? ' selected' : ''}>Cửa sổ đang mở</option>`;
    function actionFields() {
      const a = draft.action;
      const f = (label, html, help) => `<div class="field"><label>${label}</label>${html}${help ? `<div class="help">${help}</div>` : ''}</div>`;
      const inp = (k, v, ph) => `<input class="inp" data-a="${k}" value="${esc(v || '')}" placeholder="${esc(ph || '')}">`;
      switch (a.type) {
        case 'url': return f('Địa chỉ', inp('url', a.url, 'https://…'), 'Cũng nhận mailto:, ms-settings:, zalo:…');
        case 'app': return f('Đường dẫn ứng dụng hoặc địa chỉ web', inp('path', a.path, 'excel.exe hoặc https://claude.ai'), 'Biến môi trường như %LOCALAPPDATA% dùng được.')
          + `<div class="cols">${f('Tham số (tùy chọn)', inp('args', a.args))}${f('Nhận diện cửa sổ đã mở', `<div class="cols" style="gap:8px"><input class="inp" data-a="focus.process" value="${esc((a.focus || {}).process || '')}" placeholder="tên tiến trình, vd ^EXCEL$"><input class="inp" data-a="focus.title" value="${esc((a.focus || {}).title || '')}" placeholder="tiêu đề có chứa…"></div>`)}</div>`
          + `<button class="btn" id="te-pick">${I.svg('search')}<span>Chọn từ ứng dụng đang mở trên PC</span></button><div id="te-wins" style="margin-top:10px"></div>`;
        case 'folder': return f('Thư mục', inp('path', a.path, 'D:\\PERSONAL\\…'));
        case 'keys': return f('Tổ hợp phím', inp('keys', a.keys, 'Ctrl+Shift+S'), 'Viết các phím nối bằng dấu +. Ví dụ: Win+Shift+S, Ctrl+Alt+Delete không gửi được (Windows chặn).');
        case 'text': return f('Nội dung', `<textarea class="inp" data-a="text" rows="5">${esc(a.text)}</textarea>`, 'Dùng được {clipboard} {selection} {date} {time}.') + `<label class="check"><input type="checkbox" data-a="enter" ${a.enter ? 'checked' : ''}> Nhấn Enter sau khi dán</label>`;
        case 'ai': return f('Gửi tới', `<select class="inp" data-a="target">${targetOpts(a.target)}</select>`) + f('Nội dung prompt', `<textarea class="inp" data-a="text" rows="5">${esc(a.text)}</textarea>`, '{selection} = phần đang bôi đen trên PC, {clipboard} = nội dung đang chép.') + `<label class="check"><input type="checkbox" data-a="send" ${a.send ? 'checked' : ''}> Gửi luôn</label>`;
        case 'prompt': return f('Gửi tới', `<select class="inp" data-a="target">${targetOpts(a.target)}</select>`) + f('Mẫu prompt', `<textarea class="inp" data-a="template" rows="7">${esc(a.template)}</textarea>`, 'Mỗi ⟨tên ô⟩ thành một ô điền khi bấm nút. Dùng được {clipboard} {selection}.') + `<label class="check"><input type="checkbox" data-a="send" ${a.send ? 'checked' : ''}> Gửi luôn sau khi dán</label>`;
        case 'media': return f('Phím', `<select class="inp" data-a="key">${Object.entries(MEDIA_LABEL).map(([k, l]) => `<option value="${k}"${a.key === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`);
        case 'system': return f('Lệnh', `<select class="inp" data-a="cmd">${Object.entries(SYS_LABEL).map(([k, l]) => `<option value="${k}"${a.cmd === k ? ' selected' : ''}>${k === 'settings' || k === 'lock' || k === 'monitoroff' ? l : k + ' · ' + l}</option>`).join('')}</select>`);
        case 'page': return f('Trang', `<select class="inp" data-a="page"><option value="">Chọn trang…</option>${pageOpts()}</select>`);
        case 'multi': return f('Các bước (JSON)', `<textarea class="inp" data-a="steps" rows="8" style="font-family:monospace;font-size:13px">${esc(JSON.stringify(a.steps, null, 2))}</textarea>`, 'Mỗi bước là một hành động như trên, ví dụ {"type":"keys","keys":"Win+D"}.') + f('Nghỉ giữa các bước (ms)', inp('delay', a.delay));
        default: return '';
      }
    }
    sh.body.innerHTML = `<div style="display:grid;grid-template-columns:200px minmax(0,1fr);gap:22px">
      <div><div id="te-prev"></div><p class="note" style="margin-top:12px">${I.svg('eye')}<span>Xem trước</span></p></div>
      <div>
        <div class="cols"><div class="field"><label>Tên nút</label><input class="inp" id="te-label" value="${esc(draft.label)}" placeholder="Ví dụ: Báo cáo ngày"></div>
        <div class="field"><label>Loại hành động</label><select class="inp" id="te-type">${Object.entries(TYPE_LABEL).map(([k, l]) => `<option value="${k}"${draft.action.type === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <div id="te-action"></div>
        <div class="field"><label>Màu</label><div class="swatches" id="te-colors">${COLORS.map((c) => `<button class="swatch c-${c}${draft.color === c ? ' on' : ''}" data-c="${c}" aria-label="${c}"></button>`).join('')}</div></div>
        <div class="field"><label>Biểu tượng <span style="color:var(--faint)">· hoặc gõ một emoji:</span> <input class="inp" id="te-emoji" style="display:inline-block;width:90px;min-height:36px;padding:4px 10px" value="${I.has(draft.icon) || draft.icon === 'auto' || draft.icon.startsWith('letter:') ? '' : esc(draft.icon)}"></label>
          <div class="icon-grid" id="te-icons">${iconChoices.map((n) => `<button data-ic="${n}" class="${draft.icon === n ? 'on' : ''}" title="${n}">${n === 'auto' ? '<span style="font-size:11px;font-weight:600">LOGO</span>' : I.svg(n)}</button>`).join('')}<button data-ic="letter" class="${draft.icon.startsWith('letter:') ? 'on' : ''}" title="Chữ cái đầu"><span style="font-weight:700">Aa</span></button></div></div>
      </div></div>`;
    sh.foot.innerHTML = `${isNew ? '' : `<button class="btn danger" id="te-del">${I.svg('trash')}<span>Xóa</span></button>`}<button class="btn" id="te-left" aria-label="Lên trước">${I.svg('chevronLeft')}</button><button class="btn" id="te-right" aria-label="Ra sau">${I.svg('chevronRight')}</button><span class="note" id="te-pos"></span><div class="grow"></div><button class="btn ghost" data-x>Hủy</button><button class="btn primary" id="te-save">${I.svg('check')}<span>Lưu</span></button>`;
    const posTxt = () => { $('#te-pos', sh.el).textContent = `Vị trí ${pos + 1}/${list.length + (isNew ? 1 : 0)}`; };
    const drawAction = () => { $('#te-action', sh.el).innerHTML = actionFields(); wirePick(); };
    function wirePick() {
      const b = $('#te-pick', sh.el);
      if (!b) return;
      b.addEventListener('click', async () => {
        const box = $('#te-wins', sh.el);
        box.innerHTML = '<p class="note">Đang hỏi PC…</p>';
        try {
          const r = await api('/api/windows');
          if (!r.windows.length) { box.innerHTML = `<p class="note">${esc(r.message || 'Không thấy cửa sổ nào (hoặc đang ở chế độ thử).')}</p>`; return; }
          box.innerHTML = `<div class="list-pick">${r.windows.map((w, i) => `<button data-w="${i}"><b>${esc(w.process)}</b><small>${esc(w.title)}</small></button>`).join('')}</div>`;
          box.addEventListener('click', (e) => {
            const x = e.target.closest('[data-w]'); if (!x) return;
            const w = r.windows[+x.dataset.w];
            draft.action.path = w.path || (w.process + '.exe');
            draft.action.focus = { process: '^' + w.process.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' };
            if (!draft.label) { draft.label = w.process; $('#te-label', sh.el).value = w.process; }
            drawAction(); drawPreview();
          });
        } catch (e) { box.innerHTML = `<p class="note">${esc(e.message)}</p>`; }
      });
    }
    drawAction(); drawPreview(); posTxt();
    $('#te-label', sh.el).addEventListener('input', (e) => { draft.label = e.target.value; drawPreview(); });
    $('#te-type', sh.el).addEventListener('change', (e) => { draft.action = clone(NEW_ACTION[e.target.value]); if (e.target.value === 'page' && S.cfg.pages[0]) draft.action.page = S.cfg.pages[0].id; drawAction(); drawPreview(); });
    $('#te-action', sh.el).addEventListener('input', (e) => {
      const k = e.target.dataset.a; if (!k) return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (k.startsWith('focus.')) { draft.action.focus = draft.action.focus || {}; draft.action.focus[k.slice(6)] = v; }
      else if (k === 'steps') { try { draft.action.steps = JSON.parse(v); e.target.style.borderColor = ''; } catch (_) { e.target.style.borderColor = 'var(--bad)'; } }
      else if (k === 'delay') draft.action.delay = Number(v) || 0;
      else draft.action[k] = v;
      drawPreview();
    });
    $('#te-action', sh.el).addEventListener('change', (e) => { if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    $('#te-colors', sh.el).addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; draft.color = b.dataset.c; $$('#te-colors .swatch', sh.el).forEach((x) => x.classList.toggle('on', x === b)); drawPreview(); });
    $('#te-icons', sh.el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-ic]'); if (!b) return;
      draft.icon = b.dataset.ic === 'letter' ? 'letter:' + ((draft.label || '?').trim().charAt(0).toUpperCase() || '?') : b.dataset.ic;
      $$('#te-icons button', sh.el).forEach((x) => x.classList.toggle('on', x === b));
      $('#te-emoji', sh.el).value = ''; drawPreview();
    });
    $('#te-emoji', sh.el).addEventListener('input', (e) => { const v = e.target.value.trim(); if (v) { draft.icon = v; $$('#te-icons button', sh.el).forEach((x) => x.classList.remove('on')); drawPreview(); } });
    $('#te-left', sh.el).addEventListener('click', () => { pos = Math.max(0, pos - 1); posTxt(); });
    $('#te-right', sh.el).addEventListener('click', () => { pos = Math.min(list.length - (isNew ? 0 : 1), pos + 1); posTxt(); });
    $('[data-x]', sh.el).addEventListener('click', () => sh.close());
    const del = $('#te-del', sh.el);
    if (del) {
      let armed = false;
      del.addEventListener('click', async () => {
        if (!armed) { armed = true; del.querySelector('span').textContent = 'Bấm lần nữa để xóa'; return; }
        const cfg = clone(S.cfg); getList(cfg, loc).splice(ti, 1);
        if (await saveConfig(cfg, 'Đã xóa nút')) sh.close();
      });
    }
    $('#te-save', sh.el).addEventListener('click', async () => {
      if (!draft.label.trim()) { toast('Hãy đặt tên cho nút', false); $('#te-label', sh.el).focus(); return; }
      const cfg = clone(S.cfg);
      const l = getList(cfg, loc);
      if (!isNew) l.splice(ti, 1);
      l.splice(Math.min(pos, l.length), 0, draft);
      if (await saveConfig(cfg, isNew ? 'Đã thêm nút' : 'Đã lưu')) sh.close();
    });
  }

  function openPagesEditor(addNew) {
    const cfg = clone(S.cfg);
    if (addNew) cfg.pages.push({ id: '', name: 'Trang mới', icon: 'grid', tiles: [] });
    const icons = ['briefcase', 'sparkles', 'trending', 'monitor', 'home', 'hotel', 'utensils', 'chart', 'users', 'heart', 'star', 'youtube', 'shopping', 'book', 'grid', 'layers'];
    const sh = sheet({ title: 'Các trang', foot: true });
    const draw = () => {
      sh.body.innerHTML = cfg.pages.map((p, i) => `<div class="page-row"><div style="display:flex;gap:8px"><select class="inp" data-pi="${i}" data-k="icon" style="width:76px">${icons.concat(icons.includes(p.icon) ? [] : [p.icon]).map((n) => `<option value="${n}"${p.icon === n ? ' selected' : ''}>${n}</option>`).join('')}</select><input class="inp" data-pi="${i}" data-k="name" value="${esc(p.name)}"></div>
        <button class="btn" data-up="${i}" ${i === 0 ? 'disabled' : ''}>${I.svg('arrowUp')}</button><span class="note">${p.tiles.length} nút</span><button class="btn danger" data-del="${i}" ${cfg.pages.length < 2 ? 'disabled' : ''}>${I.svg('trash')}</button></div>`).join('')
        + `<button class="btn" data-add>${I.svg('plus')}<span>Thêm trang</span></button>`;
    };
    draw();
    sh.body.addEventListener('input', (e) => { const i = e.target.dataset.pi; if (i == null) return; cfg.pages[+i][e.target.dataset.k] = e.target.value; });
    sh.body.addEventListener('change', (e) => { const i = e.target.dataset.pi; if (i == null) return; cfg.pages[+i][e.target.dataset.k] = e.target.value; });
    sh.body.addEventListener('click', (e) => {
      const up = e.target.closest('[data-up]'); const del = e.target.closest('[data-del]'); const add = e.target.closest('[data-add]');
      if (up) { const i = +up.dataset.up; [cfg.pages[i - 1], cfg.pages[i]] = [cfg.pages[i], cfg.pages[i - 1]]; draw(); }
      if (del) {
        const i = +del.dataset.del;
        if (cfg.pages[i].tiles.length && del.dataset.armed !== '1') { del.dataset.armed = '1'; toast(`Trang có ${cfg.pages[i].tiles.length} nút. Bấm lần nữa để xóa cả trang.`, false); return; }
        cfg.pages.splice(i, 1); draw();
      }
      if (add) { cfg.pages.push({ id: '', name: 'Trang mới', icon: 'grid', tiles: [] }); draw(); }
    });
    sh.foot.innerHTML = `<div class="grow"></div><button class="btn ghost" data-x>Hủy</button><button class="btn primary" data-ok>${I.svg('check')}<span>Lưu</span></button>`;
    $('[data-x]', sh.el).addEventListener('click', () => sh.close());
    $('[data-ok]', sh.el).addEventListener('click', async () => { if (await saveConfig(cfg, 'Đã lưu các trang')) { sh.close(); if (addNew) gotoPage(S.cfg.pages.length - 1); } });
  }

  function eventsToText(evs) { return evs.map((e) => `${e.name} | ${e.lunar ? 'âm ' + e.lunar : 'dương ' + e.solar} | ${e.remind}`).join('\n'); }
  function textToEvents(s) {
    return s.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const [name, when, remind] = l.split('|').map((x) => (x || '').trim());
      const m = /^(âm|am|dương|duong)?\s*(\d{1,2}[/.-]\d{1,2})$/i.exec(when || '');
      if (!name || !m) return null;
      const solar = /^d/i.test(m[1] || '');
      return Object.assign({ name, remind: Number(remind) || 7 }, solar ? { solar: m[2] } : { lunar: m[2] });
    }).filter(Boolean);
  }

  function liteNote() {
    const mem = navigator.deviceMemory;
    const why = liteGuess() ? (mem && mem <= 4 ? `máy này báo ${mem} GB RAM` : 'máy này thuộc dòng phổ thông') : 'máy này đủ mạnh';
    return (LITE ? 'Đang bật: nút phẳng, không bóng đổ, không hiệu ứng lặp, chuyển trang tức thì.' : 'Đang tắt: đầy đủ hiệu ứng.') + (liteMode() === 'auto' ? ` Tự động vì ${why}.` : '');
  }
  function openSettings() {
    const c = clone(S.cfg);
    const st = S.status || {};
    const devs = (st.adb && st.adb.devices) || [];
    const sh = sheet({ title: 'Cài đặt', wide: true, foot: true });
    const tgl = (k, label, v) => `<label class="check"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}> ${label}</label>`;
    sh.body.innerHTML = `<div class="cols" style="gap:0 28px"><div>
        <div class="field"><label>Giao diện</label><div class="chips" id="st-theme">${[['night', 'Tối'], ['day', 'Sáng'], ['auto', 'Theo máy']].map(([k, l]) => `<button class="chip${c.theme === k ? ' on' : ''}" data-th="${k}">${l}</button>`).join('')}</div></div>
        <div class="cols"><div class="field"><label>Tên hiển thị (lời chào)</label><input class="inp" data-k="owner" value="${esc(c.owner)}" placeholder="Ví dụ: Minh"></div>
        <div class="field"><label>Tiêu đề</label><input class="inp" data-k="title" value="${esc(c.title)}"></div></div>
        ${tgl('keepAwake', 'Giữ màn hình máy tính bảng sáng khi cắm cáp', c.keepAwake)}
        ${tgl('autoOpenOnConnect', 'Tự mở bảng điều khiển khi cắm cáp', c.autoOpenOnConnect)}
        ${tgl('restoreClipboard', 'Trả lại nội dung clipboard sau khi dán', c.restoreClipboard)}
        <div class="field" style="margin-top:10px"><label>Theo dõi token</label>
          <div class="checks2">${tgl('usage.enabled', 'Hiện bảng token AI', c.usage.enabled !== false)}
          ${tgl('usage.claude', 'Claude Code', c.usage.claude !== false)}${tgl('usage.codex', 'Codex CLI', c.usage.codex !== false)}${tgl('usage.gemini', 'Gemini CLI', c.usage.gemini !== false)}</div></div>
        <div class="field"><label>Ngày đáng nhớ · mỗi dòng: Tên | âm 1/12 hoặc dương 20/11 | báo trước (ngày)</label><textarea class="inp" id="st-events" rows="6">${esc(eventsToText(c.events))}</textarea></div>
      </div><div>
        <div class="field"><label>Chế độ nhẹ cho máy tính bảng yếu (lưu riêng trên máy này)</label><div class="chips" id="st-lite">${[['auto', 'Tự động'], ['on', 'Bật'], ['off', 'Tắt']].map(([k, l]) => `<button class="chip${liteMode() === k ? ' on' : ''}" data-lite="${k}">${l}</button>`).join('')}</div>
          <p class="note" id="st-lite-note">${I.svg('info')}<span>${liteNote()}</span></p></div>
        <div class="field"><label>Máy tính bảng</label><div class="chips"><button class="chip" id="st-fs">${I.svg('maximize')}Toàn màn hình</button><button class="chip" id="st-install" style="display:none">${I.svg('download')}Cài lên màn hình chính</button><button class="chip" id="st-reload">${I.svg('refresh')}Tải lại</button></div></div>
        <div class="panel"><h4>Trạng thái</h4><div class="bars">
          <div class="row"><span class="n">PromptGate Deck</span><span></span><span class="v">${esc(st.version || '')}</span></div>
          <div class="row"><span class="n">Trình điều khiển Windows</span><span></span><span class="v">${st.agent ? (st.agent.kind === 'dry-run' ? 'chế độ thử' : st.agent.ready ? 'sẵn sàng' : 'đang khởi động') : '—'}</span></div>
          <div class="row"><span class="n">adb (cáp USB)</span><span></span><span class="v">${st.adb && st.adb.available ? 'có' : st.adb && st.adb.available === false ? 'chưa cài' : '—'}</span></div>
          ${devs.map((d) => `<div class="row"><span class="n">${esc(d.model || d.serial)}</span><span></span><span class="v">${d.state === 'device' ? (d.ready ? 'đã nối' : 'đang nối') : d.state === 'unauthorized' ? 'chờ bấm Cho phép' : esc(d.state)}</span></div>`).join('')}
          <div class="row"><span class="n">Độ trễ qua cáp (đi và về)</span><span></span><span class="v" id="st-rtt">${S.rtt != null ? Math.round(S.rtt) + ' ms' : '—'}</span></div>
          <div class="row"><span class="n">Lần bấm gần nhất${S.lastTap ? ' · ' + esc(S.lastTap.label) : ''}</span><span></span><span class="v">${S.lastTap ? S.lastTap.total + ' ms' + (S.lastTap.pc != null ? ` <small>PC ${S.lastTap.pc} ms</small>` : '') : '—'}</span></div>
        </div>
        <div class="chips" style="margin-top:10px"><button class="chip" id="st-speed">${I.svg('gauge')}Đo độ nhạy</button></div></div>
        <div class="field"><label>Nâng cao · toàn bộ cấu hình (JSON)</label><textarea class="inp" id="st-json" rows="7" style="font-family:monospace;font-size:12.5px">${esc(JSON.stringify(S.cfg, null, 2))}</textarea>
          <div class="chips"><button class="chip" id="st-json-save">${I.svg('save')}Lưu JSON</button><button class="chip" id="st-undo">${I.svg('undo')}Khôi phục bản trước</button><button class="chip" id="st-reset">${I.svg('refresh')}Về mặc định</button></div></div>
      </div></div>`;
    sh.foot.innerHTML = `<div class="grow"></div><button class="btn ghost" data-x>Đóng</button><button class="btn primary" data-ok>${I.svg('check')}<span>Lưu cài đặt</span></button>`;
    sh.body.addEventListener('input', (e) => {
      const k = e.target.dataset.k; if (!k) return;
      const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (k.startsWith('usage.')) c.usage[k.slice(6)] = v; else c[k] = v;
    });
    sh.body.addEventListener('change', (e) => { if (e.target.type === 'checkbox') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
    $('#st-theme', sh.el).addEventListener('click', (e) => { const b = e.target.closest('[data-th]'); if (!b) return; c.theme = b.dataset.th; $$('#st-theme .chip', sh.el).forEach((x) => x.classList.toggle('on', x === b)); S.cfg.theme = c.theme; applyTheme(); });
    $('#st-lite', sh.el).addEventListener('click', (e) => {
      const b = e.target.closest('[data-lite]'); if (!b) return;
      store.set('deck.lite', b.dataset.lite);
      LITE = applyLite();
      $$('#st-lite .chip', sh.el).forEach((x) => x.classList.toggle('on', x === b));
      $('#st-lite-note span', sh.el).textContent = liteNote();
    });
    $('#st-fs', sh.el).addEventListener('click', () => { const d = document.documentElement; (d.requestFullscreen ? d.requestFullscreen() : Promise.reject()).catch(() => toast('Trình duyệt không cho toàn màn hình', false)); });
    $('#st-reload', sh.el).addEventListener('click', () => location.reload());
    $('#st-speed', sh.el).addEventListener('click', async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const xs = [];
      for (let i = 0; i < 20; i++) { const ms = await measure(); if (ms != null) xs.push(ms); }
      b.disabled = false;
      if (!xs.length) return toast('Chưa đo được: kiểm tra cáp', false);
      xs.sort((a, c) => a - c);
      const med = Math.round(xs[xs.length >> 1]); const max = Math.round(xs[xs.length - 1]);
      $('#st-rtt', sh.el).textContent = med + ' ms';
      toast(`Độ trễ qua cáp: ${med} ms (chậm nhất ${max} ms). ${med <= 15 ? 'Rất nhạy.' : med <= 40 ? 'Ổn.' : 'Chậm: thử cáp khác hoặc cổng USB khác.'}`, med <= 40);
    });
    if (deferredInstall) { const b = $('#st-install', sh.el); b.style.display = ''; b.addEventListener('click', () => { deferredInstall.prompt(); deferredInstall = null; b.style.display = 'none'; }); }
    $('[data-x]', sh.el).addEventListener('click', () => { applyTheme(); sh.close(); });
    $('[data-ok]', sh.el).addEventListener('click', async () => {
      c.events = textToEvents($('#st-events', sh.el).value);
      if (await saveConfig(c, 'Đã lưu cài đặt')) sh.close();
    });
    $('#st-json-save', sh.el).addEventListener('click', async () => {
      let parsed; try { parsed = JSON.parse($('#st-json', sh.el).value); } catch (e) { toast('JSON lỗi: ' + e.message, false); return; }
      if (await saveConfig(parsed, 'Đã lưu cấu hình')) sh.close();
    });
    $('#st-undo', sh.el).addEventListener('click', async () => {
      try { const r = await api('/api/config/backup'); if (!r.ok) return toast(r.message, false); if (await saveConfig(r.config, 'Đã khôi phục bản trước')) sh.close(); } catch (e) { toast(e.message, false); }
    });
    let armed = false;
    $('#st-reset', sh.el).addEventListener('click', async (e) => {
      if (!armed) { armed = true; e.currentTarget.lastChild.textContent = 'Bấm lần nữa: về mặc định'; return; }
      try { const r = await api('/api/config/reset', { method: 'POST' }); if (r.ok) { S.cfg = r.config; renderAll(); toast('Đã về cấu hình mặc định', true); sh.close(); } } catch (err) { toast(err.message, false); }
    });
  }

  // ------------------------------------------------------------ pairing screen
  function showPair() {
    if ($('.pair')) return;
    const el = document.createElement('div');
    el.className = 'pair';
    el.innerHTML = `<div class="box"><img src="/icon-192.png" alt=""><h1>Ghép nối với PC</h1><p>Cắm cáp USB-C vào PC đang chạy PromptGate Deck: trang sẽ tự mở kèm mã ghép nối.<br>Hoặc trên PC chạy <b>npm run deck -- --url</b> rồi dán mã (phần sau <b>?k=</b>) vào đây.</p>
      <div class="field" style="margin-top:18px"><input class="inp" id="pair-k" placeholder="Mã ghép nối" autocomplete="off"></div><button class="btn primary" id="pair-go" style="width:100%">Kết nối</button></div>`;
    document.body.append(el);
    $('#pair-go').addEventListener('click', () => {
      let k = $('#pair-k').value.trim();
      const m = /[?&]k=([^&\s]+)/.exec(k); if (m) k = decodeURIComponent(m[1]);
      if (!k) return;
      KEY = k; store.set('deck.key', k); el.remove(); boot();
    });
  }

  // ------------------------------------------------------------ tablet niceties
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
  async function wake() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch (_) { /* not allowed */ } }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    wake(); renderClock();
    if (dirty) { dirty = false; renderAll(); }
    if (KEY && S.cfg && (!es || es.readyState === 2 || Date.now() - lastBeat > STALE_MS)) connect(); // 2 = closed for good
    measure();
  });
  if (navigator.getBattery) {
    navigator.getBattery().then((b) => {
      const upd = () => { S.battery = { level: b.level, charging: b.charging }; draw(renderSys); };
      upd(); b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd);
    }).catch(() => {});
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('/sw.js').catch(() => {});
  // The clock changes once a minute, so it wakes just after each minute starts and not more often.
  (function minuteTick() {
    if (!document.hidden) { renderClock(); if (S.usage) renderUsage(); }
    setTimeout(minuteTick, 60000 - (Date.now() % 60000) + 250);
  })();

  wirePress();
  wake();
  boot();
})();
