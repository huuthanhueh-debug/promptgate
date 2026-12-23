#!/usr/bin/env node
'use strict';
// PromptGate Deck: turns an Android tablet on a USB-C cable into a touch control panel for this PC.
//
//   node deck/server.js            start (or: npm run deck). Windows: deck\win\Cai-dat.cmd installs autostart.
//   node deck/server.js --url      print the tablet URL (with its pairing key) and exit
//   node deck/server.js --open     also open the deck in this PC's browser (to edit buttons with a mouse)
//
// Listens on 127.0.0.1 only; the tablet reaches it through `adb reverse` over the cable, so nothing
// is exposed on the office/hotel network. Every API call needs the pairing key from key.txt.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const C = require('./lib/config');
const agentMod = require('./lib/agent');
const actions = require('./lib/actions');
const { UsageTracker } = require('./lib/usage');
const { AdbWatcher, keepAdbCopy } = require('./lib/adb');
const { BootLog } = require('./lib/bootlog');
const lunar = require('./lib/lunar');
const png = require('./lib/png');

const VERSION = '1.3.0';
const PUBLIC = path.join(__dirname, 'public');
const log = (m) => { C.log(m); if (process.env.DECK_VERBOSE) console.log(m); };

// ------------------------------------------------------------------ state
let cfg = C.load();
const KEY = C.key();
let port = Number(process.env.DECK_PORT) || cfg.port;
const BASE_PORT = port; // another program may hold it: the server then moves up to 9 ports on, see the error handler
const PORT_FILE = path.join(C.HOME, 'port.txt'); // the port actually in use, for the checker and --url
const agent = agentMod.create(log);
const usage = new UsageTracker(cfg);
const clients = new Set();
let fg = { process: '', title: '' };
let sys = null;
let adb = null;
let boots = null;
let queue = Promise.resolve();

let TABLET_URL = `http://localhost:${port}/?k=${KEY}`;
if (process.argv.includes('--url')) {
  let p = port;
  try { const n = Number(fs.readFileSync(PORT_FILE, 'utf8').trim()); if (!process.env.DECK_PORT && n > 1023 && n < 65536) p = n; } catch (_) { /* never started */ }
  console.log(`http://localhost:${p}/?k=${KEY}`); process.exit(0);
}

function openInBrowser(url) {
  const { spawn } = require('child_process');
  const win = process.platform === 'win32';
  const cmd = win ? ['cmd', ['/c', `start "" "${url}"`]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const ch = spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: win }); ch.on('error', () => {}); ch.unref(); } catch (_) { /* no browser */ }
}

// ------------------------------------------------------------------ stats: which buttons, at what hour
const stats = (() => {
  let s = { counts: {}, last: {} };
  try { s = Object.assign(s, JSON.parse(fs.readFileSync(C.FILES.stats, 'utf8'))); } catch (_) { /* first run */ }
  let timer = null;
  const persist = () => { clearTimeout(timer); timer = setTimeout(() => { try { fs.writeFileSync(C.FILES.stats, JSON.stringify(s)); } catch (_) { /* ignore */ } }, 2000); };
  return {
    hit(id) {
      const h = new Date().getHours();
      if (!s.counts[id]) s.counts[id] = Array(24).fill(0);
      s.counts[id][h]++; s.last[id] = Date.now();
      persist();
    },
    // Buttons you tend to press around this hour (±2 h), most recent first on ties. Page tiles only.
    hot(config, limit) {
      const h = new Date().getHours();
      const w = [1, 0.6, 0.25];
      const ids = new Set();
      for (const p of config.pages) for (const t of p.tiles) if (t.action.type !== 'page') ids.add(t.id);
      const scored = [];
      for (const id of ids) {
        const c = s.counts[id];
        if (!c) continue;
        let score = 0;
        for (let d = -2; d <= 2; d++) score += c[(h + d + 24) % 24] * w[Math.abs(d)];
        const total = c.reduce((a, b) => a + b, 0);
        score += total * 0.05;
        const age = (Date.now() - (s.last[id] || 0)) / 86400000;
        score *= age > 30 ? 0.3 : 1;
        if (score >= 1.5) scored.push({ id, score });
      }
      return scored.sort((a, b) => b.score - a.score || (s.last[b.id] || 0) - (s.last[a.id] || 0)).slice(0, limit || 6).map((x) => x.id);
    },
  };
})();

// ------------------------------------------------------------------ helpers
function sysInfo() {
  const cpus = os.cpus();
  const t = cpus.reduce((a, c) => { const v = c.times; a.idle += v.idle; a.total += v.user + v.nice + v.sys + v.idle + v.irq; return a; }, { idle: 0, total: 0 });
  const prev = sysInfo.prev || t;
  sysInfo.prev = t;
  const dt = t.total - prev.total;
  const cpu = dt > 0 ? Math.round((1 - (t.idle - prev.idle) / dt) * 100) : 0;
  const mem = Math.round((1 - os.freemem() / os.totalmem()) * 100);
  return { cpu: Math.max(0, Math.min(100, cpu)), mem, memTotalGb: Math.round(os.totalmem() / 1073741824), uptimeH: Math.round(os.uptime() / 3600), host: os.hostname() };
}

function upcoming() {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return cfg.events.map((e) => {
    const d = lunar.nextOccurrence(e, now);
    if (!d) return null;
    const days = Math.round((d - today) / 86400000);
    return { name: e.name, date: d.toISOString().slice(0, 10), dateText: `${d.getDate()}/${d.getMonth() + 1}`, days, lunar: e.lunar || null, soon: days <= e.remind };
  }).filter(Boolean).sort((a, b) => a.days - b.days).slice(0, 4);
}

const BOOT = Date.now();
// What an outside check needs, and nothing private: no key, no serial number, no paths.
function health() {
  const st = adb ? adb.status() : { available: null, devices: [] };
  const now = Date.now();
  const ago = (t) => (t ? Math.round((now - t) / 1000) : null);
  const tablets = [...clients].filter((c) => c.tablet).length;
  if (boots) boots.update(st, tablets > 0, now);
  return {
    ok: true, app: 'promptgate-deck', version: VERSION, pid: process.pid, port, uptimeS: Math.round((now - BOOT) / 1000),
    agent: { kind: agent.status().kind, ready: agent.status().ready },
    adb: { available: st.available, repairs: st.repairs || 0, devices: st.devices.map((d) => ({ state: d.state, model: d.model, ready: d.ready, app: d.app, readyAgoS: ago(d.readyAt), openedAgoS: ago(d.lastOpen), appState: d.appState, lastExit: d.lastExit, reopened: d.reopened, error: d.error })) },
    tablet: { connected: tablets > 0, clients: tablets },
    pcPages: clients.size - tablets,
    boots: boots ? boots.list().slice(-5) : [],
  };
}

function status() {
  return { version: VERSION, agent: agent.status(), adb: adb ? adb.status() : { available: null, devices: [] }, platform: process.platform, host: os.hostname(), clients: clients.size };
}

function state() {
  return { config: cfg, status: status(), usage: usage.summary, sys, fg, hot: stats.hot(cfg), lunar: lunar.today(), events: upcoming() };
}

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch (_) { /* closed */ } }
}

function contextFor(w) {
  for (const x of cfg.contexts) {
    try {
      const okP = !x.match.process || new RegExp(x.match.process, 'i').test(w.process || '');
      const okT = !x.match.title || new RegExp(x.match.title, 'i').test(w.title || '');
      if (okP && okT && (w.process || w.title)) return x.id;
    } catch (_) { /* validated on save */ }
  }
  return null;
}

// One action at a time: two taps must never interleave their keystrokes.
function serial(fn) {
  const p = queue.then(fn, fn);
  queue = p.catch(() => {});
  return p;
}

let scorer;
function score(text) {
  if (scorer === undefined) {
    try {
      const compose = require(path.join(__dirname, '..', 'tray', 'lib', 'compose.js'));
      const pack = require(path.join(__dirname, '..', 'scripts', 'lib', 'packs.js')).load();
      scorer = (t) => compose.compose(t, { pack });
    } catch (e) { log('PromptGate engine unavailable: ' + e.message); scorer = null; }
  }
  if (!scorer) return { ok: false, reason: 'no_engine' };
  const r = scorer(text);
  if (!r.ok) return { ok: false, reason: r.reason, message: r.message };
  return { ok: true, score: r.score, typeLabel: r.typeLabel, depthLabel: r.depthLabel, missing: r.missingLabels, tip: r.tip, rec: r.rec, versions: (r.versions || []).map((v) => ({ id: v.id, label: v.label, text: v.text })) };
}

// ------------------------------------------------------------------ http
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const ICONS = {};
function iconPng(name) {
  if (!ICONS[name]) ICONS[name] = name === 'icon-512-maskable.png' ? png.icon(512, true) : png.icon(name === 'icon-512.png' ? 512 : 192, false);
  return ICONS[name];
}

function send(res, code, body, type, extra) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(code, Object.assign({ 'Content-Type': type || 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, extra || {}));
  res.end(buf);
}
const json = (res, code, obj) => send(res, code, obj);

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > (limit || 1 << 20)) { reject(new Error('Dữ liệu quá lớn')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(parts.length ? JSON.parse(Buffer.concat(parts).toString('utf8')) : {}); } catch (e) { reject(new Error('JSON không hợp lệ')); } });
    req.on('error', reject);
  });
}

function authorized(req, url) {
  const k = req.headers['x-deck-key'] || url.searchParams.get('k') || '';
  const a = Buffer.from(String(k)); const b = Buffer.from(KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function api(req, res, url) {
  const p = url.pathname;
  if (p === '/api/ping') return json(res, 200, { ok: true, app: 'promptgate-deck', version: VERSION, t: Date.now() });
  if (p === '/api/health') return json(res, 200, health());
  if (!authorized(req, url)) return json(res, 401, { ok: false, message: 'Sai hoặc thiếu mã ghép nối. Mở lại đường dẫn từ PC (npm run deck -- --url).' });

  if (p === '/api/events' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 800\nevent: state\ndata: ${JSON.stringify(state())}\n\n`);
    res.tablet = /Android/i.test(req.headers['user-agent'] || '');
    clients.add(res);
    if (res.tablet) noteBoot();
    log(`client connected (${clients.size})`);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (_) { /* closed */ } }, 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); if (res.tablet && adb) adb.nudge(); });
    return;
  }
  if (p === '/api/state' && req.method === 'GET') return json(res, 200, state());

  if (p === '/api/run' && req.method === 'POST') {
    const body = await readBody(req);
    const tile = C.findTile(cfg, String(body.id || ''));
    if (!tile) return json(res, 404, { ok: false, message: 'Không tìm thấy nút này, hãy tải lại trang' });
    const t0 = Date.now();
    try {
      const r = await serial(() => actions.run(tile.action, { agent, cfg, label: tile.label }));
      if (r.ok && !r.client) stats.hit(tile.id);
      r.ms = Date.now() - t0;
      if (r.ms > 400) log(`run ${tile.id} took ${r.ms} ms`);
      if (!r.client) fgSoon();
      return json(res, 200, r);
    } catch (e) {
      log(`run ${tile.id} failed: ${e.message}`);
      return json(res, 200, { ok: false, message: e.message, ms: Date.now() - t0 });
    }
  }
  if (p === '/api/send' && req.method === 'POST') {
    const body = await readBody(req);
    const text = String(body.text || '').slice(0, 50000);
    if (!text.trim()) return json(res, 400, { ok: false, message: 'Prompt đang trống' });
    if (body.tileId) stats.hit(String(body.tileId));
    try { return json(res, 200, await serial(() => actions.sendToAi(String(body.target || 'claude'), text, !!body.send, { agent, cfg }))); }
    catch (e) { return json(res, 200, { ok: false, message: e.message }); }
  }
  if (p === '/api/score' && req.method === 'POST') {
    const body = await readBody(req);
    try { return json(res, 200, score(String(body.text || '').slice(0, 20000))); } catch (e) { return json(res, 200, { ok: false, reason: 'error', message: e.message }); }
  }
  if (p === '/api/usage' && req.method === 'GET') {
    await usage.refresh(url.searchParams.get('force') === '1');
    return json(res, 200, usage.summary);
  }
  if (p === '/api/windows' && req.method === 'GET') {
    try { const r = await agent.call('windows'); return json(res, 200, { ok: true, windows: r.windows || [] }); } catch (e) { return json(res, 200, { ok: false, message: e.message, windows: [] }); }
  }
  if (p === '/api/config' && req.method === 'GET') return json(res, 200, cfg);
  if (p === '/api/config' && req.method === 'PUT') {
    const body = await readBody(req, 4 << 20);
    try {
      cfg = C.save(body.config || body);
      usage.setConfig(cfg);
      broadcast('config', cfg);
      broadcast('meta', { hot: stats.hot(cfg), events: upcoming() });
      log('config saved');
      return json(res, 200, { ok: true, config: cfg });
    } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
  }
  if (p === '/api/config/reset' && req.method === 'POST') {
    cfg = C.save(C.defaults());
    broadcast('config', cfg);
    return json(res, 200, { ok: true, config: cfg });
  }
  if (p === '/api/config/backup' && req.method === 'GET') {
    try { return json(res, 200, { ok: true, config: JSON.parse(fs.readFileSync(C.FILES.backup, 'utf8')) }); } catch (_) { return json(res, 404, { ok: false, message: 'Chưa có bản sao lưu' }); }
  }
  return json(res, 404, { ok: false, message: 'Không có API này' });
}

function serveStatic(req, res, url) {
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  if (/^\/icon-(192|512|512-maskable)\.png$/.test(p)) return send(res, 200, iconPng(p.slice(1)), 'image/png', { 'Cache-Control': 'max-age=86400' });
  p = path.normalize(p).replace(/^([/\\])+/, '');
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden', 'text/plain');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', 'text/plain');
    // fonts never change: the tablet keeps them for a month instead of asking again on every load
    const cache = p.startsWith('fonts' + path.sep) || p.startsWith('fonts/') ? 'max-age=2592000' : 'no-cache';
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream', { 'Cache-Control': cache });
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (_) { return send(res, 400, 'Bad request', 'text/plain'); }
  if (url.pathname.startsWith('/api/')) {
    api(req, res, url).catch((e) => { log('api error: ' + (e.stack || e)); if (!res.headersSent) json(res, 500, { ok: false, message: e.message }); });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', 'text/plain');
  serveStatic(req, res, url);
});

// ------------------------------------------------------------------ loops
// The window in front on the PC drives the context strip on the tablet. Polled while a tablet is
// connected, and right after each tap so the strip follows the app the tap brought forward.
let fgBusy = false;
async function pollFg() {
  if (!clients.size || fgBusy) return;
  fgBusy = true;
  try {
    const w = await agent.call('fg', {}, 3000);
    const next = { process: w.process || '', title: (w.title || '').slice(0, 200) };
    if (next.process !== fg.process || next.title !== fg.title) {
      fg = next;
      broadcast('fg', Object.assign({ context: contextFor(fg) }, fg));
    }
  } catch (_) { /* agent restarting */ } finally { fgBusy = false; }
}
function fgSoon() { setTimeout(pollFg, 120); setTimeout(pollFg, 700); }

function noteBoot() { if (boots && adb) boots.update(adb.status(), [...clients].some((c) => c.tablet)); }

// The cable first: on a PC that has just been switched on, everything else (the PowerShell agent, reading
// weeks of token logs) competes for the disk with the one thing that is being waited for.
function startLoops() {
  if (process.env.DECK_NO_ADB !== '1') {
    boots = new BootLog(path.join(C.HOME, 'boots.json'), VERSION);
    if (keepAdbCopy(C.HOME)) log('kept a copy of adb in the data folder');
    adb = new AdbWatcher({ port, home: C.HOME, key: KEY, cfg: () => cfg, log, onChange: () => { noteBoot(); broadcast('status', status()); }, tabletOnline: () => [...clients].some((c) => c.tablet) });
    adb.start();
  }
  agent.start();
  setTimeout(() => usage.refresh(true).then(() => broadcast('usage', usage.summary)).catch((e) => log('usage: ' + e.message)), Number(process.env.DECK_USAGE_DELAY_MS || 6000));
  setInterval(() => { usage.refresh().then((changed) => { if (changed) broadcast('usage', usage.summary); }).catch((e) => log('usage: ' + e.message)); }, 30000);

  // A beat the page can see (SSE comments are invisible to it): no beat for 25 s means the stream is
  // dead without saying so, and the page opens a new one.
  setInterval(() => { if (clients.size) broadcast('hb', { t: Date.now() }); }, Number(process.env.DECK_HB_MS) || 10000);

  sysInfo();
  setTimeout(() => { sys = sysInfo(); broadcast('sys', sys); }, 1000);
  // PC load for the side card. Sent only when a number moves visibly (or once a minute), so an idle
  // tablet is not woken every few seconds to redraw the same figures.
  let sysSent = null; let sysSentAt = 0;
  setInterval(() => {
    sys = sysInfo();
    if (!clients.size) return;
    const p = sysSent;
    if (p && Math.abs(p.cpu - sys.cpu) < 3 && Math.abs(p.mem - sys.mem) < 2 && p.uptimeH === sys.uptimeH && Date.now() - sysSentAt < 60000) return;
    sysSent = sys; sysSentAt = Date.now();
    broadcast('sys', sys);
  }, 5000);

  setInterval(pollFg, 600);

  setInterval(() => { if (clients.size) broadcast('meta', { hot: stats.hot(cfg), events: upcoming(), lunar: lunar.today() }); }, 5 * 60000);
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // Busy: our own deck (autostart + a manual start, or the watchdog racing the Startup shortcut) means
    // leave it alone; another program means try the next port. A holder that is silent for a moment (a
    // deck still starting, a PC busy with boot) is asked again before it is taken for a stranger, so two
    // starts at logon can never end up as two decks on two ports. The adb mapping and the address handed
    // to the tablet follow the port.
    probeDeck(port, 5, (who) => {
      if (who === 'deck') {
        if (process.argv.includes('--open')) openInBrowser(TABLET_URL);
        console.log(`PromptGate Deck đang chạy sẵn ở cổng ${port}.`);
        process.exit(0);
      }
      if (who === 'free') { log(`port ${port} was freed while checking, taking it`); server.listen(port, host, onListening); return; }
      nextPort(who === 'other' ? `port ${port} is held by another program` : `port ${port} is busy and silent`);
    });
    return;
  }
  log('server error: ' + e.message);
  throw e;
});

// Who holds this port? 'deck' (ours), 'other' (answers, but is not the deck), 'free' (nothing listens
// any more) or 'silent' (accepts or resets but never answers, after all the tries).
function probeDeck(p, tries, cb) {
  let done = false;
  const again = (why) => { if (done) return; done = true; if (why === 'free') return cb('free'); if (tries > 1) setTimeout(() => probeDeck(p, tries - 1, cb), 700); else cb('silent'); };
  const r = http.get({ host: '127.0.0.1', port: p, path: '/api/ping', timeout: 1500 }, (res) => {
    let s = ''; res.on('data', (d) => (s += d));
    res.on('end', () => { if (done) return; done = true; cb(/promptgate-deck/.test(s) ? 'deck' : 'other'); });
    res.on('error', () => again('reset'));
  });
  r.on('timeout', () => r.destroy(new Error('timeout')));
  r.on('error', (err) => again(err && err.code === 'ECONNREFUSED' ? 'free' : 'silent'));
}

function nextPort(why) {
  if (port >= BASE_PORT + 9) { log(`${why}; no free port from ${BASE_PORT} to ${port}, giving up`); console.log(`Cổng ${BASE_PORT} đến ${port} đều bận. Đổi "port" trong ${C.FILES.config}.`); process.exit(1); }
  port += 1;
  TABLET_URL = `http://localhost:${port}/?k=${KEY}`;
  log(`${why}, trying ${port}`);
  server.listen(port, host, onListening);
}

// Keep idle connections from the tablet open (the default 5 s closes them between taps, and each
// new connection has to be set up again through adb), and send small replies without delay.
server.keepAliveTimeout = 10 * 60000;
server.headersTimeout = 10 * 60000 + 5000;
server.on('connection', (sock) => sock.setNoDelay(true));

const host = cfg.lan ? '0.0.0.0' : '127.0.0.1';
function onListening() {
  const url = TABLET_URL;
  try { fs.mkdirSync(C.HOME, { recursive: true }); fs.writeFileSync(PORT_FILE, String(port)); } catch (_) { /* the checker falls back to the default port */ }
  if (process.argv.includes('--open')) openInBrowser(url);
  log(`PromptGate Deck ${VERSION} listening on ${host}:${port} (agent: ${agent.status().kind})`);
  console.log(`PromptGate Deck ${VERSION} đang chạy.`);
  console.log(`  Trên PC (để sửa nút):  ${url}`);
  console.log('  Trên máy tính bảng: cắm cáp USB-C, trang tự mở. Dữ liệu: ' + C.HOME);
  startLoops();
}
server.listen(port, host, onListening);

// A crash used to vanish without a trace. Log it, then exit so the launcher starts a clean server.
process.on('uncaughtException', (e) => { log('crash: ' + ((e && e.stack) || e)); process.exit(1); });
process.on('unhandledRejection', (e) => log('unhandled rejection: ' + ((e && e.stack) || e)));

function shutdown() { try { agent.stop(); if (adb) adb.stop(); } catch (_) { /* exiting */ } process.exit(0); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { server };
