'use strict';
// Config, secret key and usage stats of PromptGate Deck. Everything lives in DECK_HOME
// (default ~/.promptgate-deck): config.json (buttons), config.bak.json (previous save),
// key.txt (the pairing key the tablet sends), stats.json (which buttons you press, when), deck.log.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { parseCombo } = require('./keys');
const DEFAULTS = require('./defaults');

const HOME = process.env.DECK_HOME || path.join(os.homedir(), '.promptgate-deck');
const FILES = {
  config: path.join(HOME, 'config.json'),
  backup: path.join(HOME, 'config.bak.json'),
  key: path.join(HOME, 'key.txt'),
  stats: path.join(HOME, 'stats.json'),
  log: path.join(HOME, 'deck.log'),
};
const SEED = path.join(__dirname, '..', 'my-config.json'); // personal preset shipped next to the code, optional

const COLORS = ['gold', 'amber', 'coral', 'rose', 'violet', 'indigo', 'blue', 'cyan', 'teal', 'green', 'lime', 'slate'];
const MEDIA = ['mute', 'voldown', 'volup', 'playpause', 'next', 'prev'];
const SYSTEM = ['lock', 'monitoroff', 'showdesktop', 'taskview', 'screenshot', 'taskmgr', 'explorer', 'settings', 'clipboard', 'emoji'];
const TYPES = ['url', 'app', 'folder', 'keys', 'text', 'ai', 'prompt', 'media', 'system', 'multi', 'page'];

function ensureHome() { fs.mkdirSync(HOME, { recursive: true }); }
const clone = (o) => JSON.parse(JSON.stringify(o));
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max || 4000);

function log(msg) {
  try {
    ensureHome();
    try { if (fs.statSync(FILES.log).size > 1 << 20) fs.renameSync(FILES.log, FILES.log + '.1'); } catch (_) { /* no log yet */ }
    const d = new Date();
    fs.appendFileSync(FILES.log, `${d.toISOString()} ${msg}\n`);
  } catch (_) { /* logging must never break the server */ }
}

function key() {
  ensureHome();
  try { const k = fs.readFileSync(FILES.key, 'utf8').trim(); if (/^[A-Za-z0-9_-]{16,}$/.test(k)) return k; } catch (_) { /* create */ }
  const k = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(FILES.key, k + '\n', { mode: 0o600 });
  return k;
}

function isSafeUrl(u) {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(u || '');
  return !!m && !/^(javascript|data|vbscript|file)$/i.test(m[1]);
}
function validRegex(s) { if (!s) return true; try { new RegExp(s, 'i'); return true; } catch (_) { return false; } }

// Validate one action. Returns a clean copy or throws an Error with a Vietnamese message.
function cleanAction(a, where, depth) {
  if (!a || typeof a !== 'object') throw new Error(`${where}: thiếu hành động`);
  const type = str(a.type, 20);
  if (!TYPES.includes(type)) throw new Error(`${where}: loại hành động "${type}" không hỗ trợ`);
  const o = { type };
  switch (type) {
    case 'url':
      o.url = str(a.url, 2000).trim();
      if (!isSafeUrl(o.url)) throw new Error(`${where}: địa chỉ "${o.url}" không hợp lệ`);
      break;
    case 'app':
    case 'folder':
      o.path = str(a.path, 1000).trim();
      if (!o.path) throw new Error(`${where}: thiếu đường dẫn`);
      if (/^(javascript|data|vbscript):/i.test(o.path)) throw new Error(`${where}: đường dẫn không hợp lệ`);
      if (type === 'app') {
        if (a.args) o.args = str(a.args, 1000);
        if (a.cwd) o.cwd = str(a.cwd, 1000);
        if (a.focus && (a.focus.process || a.focus.title)) {
          o.focus = {};
          for (const k of ['process', 'title']) if (a.focus[k]) {
            if (!validRegex(a.focus[k])) throw new Error(`${where}: mẫu "${a.focus[k]}" không hợp lệ`);
            o.focus[k] = str(a.focus[k], 200);
          }
        }
      }
      break;
    case 'keys':
      o.keys = str(a.keys, 100).trim();
      parseCombo(o.keys); // throws on a typo
      break;
    case 'text':
      o.text = str(a.text, 20000);
      if (!o.text) throw new Error(`${where}: thiếu nội dung`);
      o.enter = !!a.enter;
      break;
    case 'ai':
    case 'prompt':
      o.target = str(a.target || 'claude', 40);
      o[type === 'ai' ? 'text' : 'template'] = str(type === 'ai' ? a.text : a.template, 20000);
      if (!o[type === 'ai' ? 'text' : 'template']) throw new Error(`${where}: thiếu nội dung prompt`);
      o.send = !!a.send;
      break;
    case 'media':
      o.key = str(a.key, 20);
      if (!MEDIA.includes(o.key)) throw new Error(`${where}: phím media "${o.key}" không hỗ trợ`);
      break;
    case 'system':
      o.cmd = str(a.cmd, 20);
      if (!SYSTEM.includes(o.cmd)) throw new Error(`${where}: lệnh hệ thống "${o.cmd}" không hỗ trợ`);
      break;
    case 'multi':
      if ((depth || 0) > 0) throw new Error(`${where}: chuỗi lệnh không được lồng nhau`);
      if (!Array.isArray(a.steps) || !a.steps.length) throw new Error(`${where}: chuỗi lệnh trống`);
      if (a.steps.length > 12) throw new Error(`${where}: tối đa 12 bước`);
      o.steps = a.steps.map((s, i) => cleanAction(s, `${where} bước ${i + 1}`, 1));
      o.delay = Math.max(0, Math.min(5000, Number(a.delay) || 300));
      break;
    case 'page':
      o.page = str(a.page, 60);
      break;
    default: break;
  }
  return o;
}

function cleanTile(t, where, ids) {
  if (!t || typeof t !== 'object') throw new Error(`${where}: ô trống`);
  let id = str(t.id, 60).replace(/[^\w.-]/g, '') || 't-' + crypto.randomBytes(4).toString('hex');
  while (ids.has(id)) id = id + '-' + crypto.randomBytes(2).toString('hex');
  ids.add(id);
  const label = str(t.label, 60).trim() || 'Nút';
  return {
    id, label,
    icon: str(t.icon, 40) || 'circle',
    color: COLORS.includes(t.color) ? t.color : 'slate',
    action: cleanAction(t.action, `"${label}"`),
  };
}

// Merge defaults, validate every button and return a config the server can trust.
function normalize(input) {
  const c = Object.assign(clone(DEFAULTS), input || {});
  const ids = new Set();
  const out = {
    version: 1,
    title: str(c.title, 60) || DEFAULTS.title,
    owner: str(c.owner, 40),
    theme: ['night', 'day', 'auto'].includes(c.theme) ? c.theme : 'night',
    accent: COLORS.includes(c.accent) ? c.accent : 'gold',
    port: Number.isInteger(c.port) && c.port > 1023 && c.port < 65536 && c.port !== 7788 ? c.port : 7790, // 7788 belongs to the office widget: older configs move to 7790
    keepAwake: c.keepAwake !== false,
    autoOpenOnConnect: c.autoOpenOnConnect !== false,
    keepOpen: c.keepOpen !== false,         // open the deck again if the tablet lost it while the cable stays in
    keepAuthorized: c.keepAuthorized !== false, // stop Android from revoking this PC's USB debugging approval after a week
    keepAlive: c.keepAlive !== false,       // ask Android not to put the tablet app to sleep (battery, standby bucket)
    wakeTablet: c.wakeTablet !== false,     // light up a dark tablet when it connects
    selfReplug: c.selfReplug !== false,     // the tablet app may reset its own USB link when the PC never reaches it
    installApp: c.installApp !== false, // let the PC install or update the bundled tablet app by itself
    browserPackage: str(c.browserPackage, 100).replace(/[^\w.]/g, ''),
    adbPath: str(c.adbPath, 500),
    lan: !!c.lan,
    restoreClipboard: c.restoreClipboard !== false,
    usage: Object.assign(clone(DEFAULTS.usage), c.usage || {}),
    targets: {},
    pages: [], dock: [], contexts: [], events: [],
  };
  const targets = Object.assign({}, c.targets || {});
  for (const [k, v] of Object.entries(targets)) {
    if (!/^[\w-]{1,40}$/.test(k) || !v || typeof v !== 'object') continue;
    const u = str(v.url, 2000);
    if (u && !isSafeUrl(u)) throw new Error(`AI "${k}": địa chỉ không hợp lệ`);
    const m = v.match || {};
    if (!validRegex(m.title) || !validRegex(m.process)) throw new Error(`AI "${k}": mẫu nhận diện cửa sổ không hợp lệ`);
    out.targets[k] = { label: str(v.label, 40) || k, url: u, match: { title: str(m.title, 200), process: str(m.process, 200) }, openWait: Math.max(500, Math.min(15000, Number(v.openWait) || 3500)) };
  }
  const pages = Array.isArray(c.pages) && c.pages.length ? c.pages : DEFAULTS.pages;
  const pageIds = new Set();
  for (const p of pages.slice(0, 12)) {
    let pid = str(p.id, 40).replace(/[^\w-]/g, '') || 'p-' + crypto.randomBytes(3).toString('hex');
    while (pageIds.has(pid)) pid += '-2';
    pageIds.add(pid);
    const name = str(p.name, 30).trim() || 'Trang';
    out.pages.push({ id: pid, name, icon: str(p.icon, 40) || 'grid', tiles: (Array.isArray(p.tiles) ? p.tiles : []).slice(0, 40).map((t, i) => cleanTile(t, `Trang "${name}" ô ${i + 1}`, ids)) });
  }
  out.dock = (Array.isArray(c.dock) ? c.dock : []).slice(0, 10).map((t, i) => cleanTile(t, `Thanh dưới ô ${i + 1}`, ids));
  for (const x of (Array.isArray(c.contexts) ? c.contexts : []).slice(0, 20)) {
    const m = x.match || {};
    if (!m.process && !m.title) continue;
    if (!validRegex(m.process) || !validRegex(m.title)) throw new Error(`Ngữ cảnh "${x.name}": mẫu nhận diện không hợp lệ`);
    out.contexts.push({ id: str(x.id, 40) || 'ctx-' + crypto.randomBytes(3).toString('hex'), name: str(x.name, 40) || 'Ngữ cảnh', match: { process: str(m.process, 200), title: str(m.title, 200) }, tiles: (Array.isArray(x.tiles) ? x.tiles : []).slice(0, 10).map((t, i) => cleanTile(t, `Ngữ cảnh "${x.name}" ô ${i + 1}`, ids)) });
  }
  for (const e of (Array.isArray(c.events) ? c.events : []).slice(0, 40)) {
    const name = str(e && e.name, 60).trim();
    if (!name || !(e.lunar || e.solar)) continue;
    out.events.push(Object.assign({ name, remind: Math.max(0, Math.min(90, Number(e.remind) || 7)) }, e.lunar ? { lunar: str(e.lunar, 10) } : { solar: str(e.solar, 10) }));
  }
  return out;
}

function load() {
  ensureHome();
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(FILES.config, 'utf8')); } catch (e) {
    if (fs.existsSync(FILES.config)) {
      log('config.json unreadable, keeping a copy and starting from defaults: ' + e.message);
      try { fs.copyFileSync(FILES.config, FILES.config + '.broken'); } catch (_) { /* ignore */ }
    } else {
      try { raw = JSON.parse(fs.readFileSync(SEED, 'utf8')); log('first run: seeded from my-config.json'); } catch (_) { raw = null; }
    }
  }
  let cfg;
  try { cfg = normalize(raw || DEFAULTS); } catch (e) { log('config invalid (' + e.message + '), using defaults'); cfg = normalize(DEFAULTS); }
  if (!fs.existsSync(FILES.config)) save(cfg, true);
  return cfg;
}

function save(cfg, noBackup) {
  ensureHome();
  const clean = normalize(cfg);
  if (!noBackup && fs.existsSync(FILES.config)) { try { fs.copyFileSync(FILES.config, FILES.backup); } catch (_) { /* ignore */ } }
  const tmp = FILES.config + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), 'utf8');
  fs.renameSync(tmp, FILES.config);
  return clean;
}

function findTile(cfg, id) {
  for (const p of cfg.pages) for (const t of p.tiles) if (t.id === id) return t;
  for (const t of cfg.dock) if (t.id === id) return t;
  for (const x of cfg.contexts) for (const t of x.tiles) if (t.id === id) return t;
  return null;
}

module.exports = { HOME, FILES, COLORS, MEDIA, SYSTEM, TYPES, load, save, normalize, cleanAction, findTile, key, log, defaults: () => normalize(DEFAULTS) };
