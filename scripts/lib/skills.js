'use strict';
// Skill router: which installed skill or plugin fits this prompt? Local rules, no model call, no network.
//
// Why it exists: with about a thousand skills installed, Claude Code drops their descriptions from the list it
// gives Claude, so Claude has to guess from names. This file keeps the descriptions in an index and hands
// Claude the one to three that fit. See docs/skill-router.md; the task families are in skill-intents.js.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { INTENTS, COMMON } = require('./skill-intents');
const E = require('./engine');
const L = require('./lexicon');

const VERSION = 1;
const MAX_AGE_MS = 12 * 3600e3;
const MAX_TEXT = 4000;               // the goal of a prompt is at its start; the rest is material
const configDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const homeDir = () => path.join(configDir(), 'promptgate');
const indexFile = () => path.join(homeDir(), 'skills-index.json');
const desktopDir = () => process.env.PROMPTGATE_DESKTOP_DIR || (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Claude-Data') : '');

// Skills that ship inside Claude Code: not on disk, so the scan cannot see them.
const BUILTIN = ['claude-api', 'code-review', 'dataviz', 'init', 'keybindings-help', 'loop', 'run', 'schedule', 'security-review', 'simplify', 'update-config'];

function skillsConfig(cfg) {
  const own = cfg && cfg.skills && typeof cfg.skills === 'object' ? cfg.skills : {};
  const sc = Object.assign({ enabled: true, max: 3, echo: 'auto', exclude: [], headless: false }, own);
  sc.exclude = [].concat(sc.exclude || []).filter((x) => typeof x === 'string');   // one string is fine too
  return sc;
}

// ---------------------------------------------------------------- index
const dirs = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory() || d.isSymbolicLink()).map((d) => d.name); } catch (_) { return []; } };
const files = (p) => { try { return fs.readdirSync(p); } catch (_) { return []; } };
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch (_) { return null; } };

function readHead(p, n) {
  let fd;
  try { fd = fs.openSync(p, 'r'); const b = Buffer.alloc(n); const len = fs.readSync(fd, b, 0, n, 0); return b.toString('utf8', 0, len); } catch (_) { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {} }
}

// Only `description` and `disable-model-invocation` are needed, so no YAML library.
function frontmatter(txt) {
  const m = /^\uFEFF?\s*---[ \t]*\r?\n([\s\S]*?)(?:\r?\n---|$)/.exec(txt || '');
  if (!m) return { desc: '', userOnly: false };
  const lines = m[1].split(/\r?\n/);
  let desc = '';
  const i = lines.findIndex((l) => /^description\s*:/.test(l));
  if (i >= 0) {
    const parts = [lines[i].replace(/^description\s*:\s*/, '').replace(/^[>|][+-]?\s*$/, '')];
    for (let k = i + 1; k < lines.length && !/^[A-Za-z_][\w-]*\s*:/.test(lines[k]); k++) parts.push(lines[k].trim());
    desc = parts.join(' ').replace(/\s+/g, ' ').trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
  }
  return { desc: desc.slice(0, 400), userOnly: /^disable-model-invocation\s*:\s*true/m.test(m[1]) };
}

// SKILL.md folders under root, at most 3 levels down; a skill's own subfolders are not looked into.
function skillFiles(root, depth) {
  const out = [];
  for (const d of dirs(root)) {
    if (d === 'node_modules' || d.startsWith('.')) continue;
    const p = path.join(root, d);
    const f = path.join(p, 'SKILL.md');
    if (fs.existsSync(f)) out.push([d, f]);
    else if (depth > 1) out.push(...skillFiles(p, depth - 1));
  }
  return out;
}

function scan(opts) {
  opts = opts || {};
  const home = configDir();
  const found = new Map();
  const add = (id, plugin, file) => {
    if (found.has(id)) return;
    const txt = readHead(file, 8192);
    if (txt === null) return;
    found.set(id, Object.assign({ id, plugin }, frontmatter(txt)));
  };
  const plugin = (root, fallback) => {
    const meta = json(path.join(root, '.claude-plugin', 'plugin.json'));
    const name = (meta && meta.name) || fallback;
    if (!name) return;
    const roots = [path.join(root, 'skills')];
    if (meta && meta.skills) for (const s of [].concat(meta.skills)) if (typeof s === 'string') roots.push(path.resolve(root, s));
    for (const r of new Set(roots)) for (const [d, f] of skillFiles(r, 3)) add(`${name}:${d}`, name, f);
    for (const f of files(path.join(root, 'commands'))) if (f.endsWith('.md')) add(`${name}:${f.slice(0, -3)}`, name, path.join(root, 'commands', f));
  };
  const loose = (base) => {
    for (const [d, f] of skillFiles(path.join(base, 'skills'), 1)) add(d, '', f);
    for (const f of files(path.join(base, 'commands'))) if (f.endsWith('.md')) add(f.slice(0, -3), '', path.join(base, 'commands', f));
  };

  if (opts.cwd) loose(path.join(opts.cwd, '.claude'));
  loose(home);
  for (const b of dirs(path.join(home, 'skills', 'synced'))) for (const [d, f] of skillFiles(path.join(home, 'skills', 'synced', b), 1)) add(`anthropic-skills:${d}`, 'anthropic-skills', f);

  // Plugins of the desktop app, then those synced for the CLI. The CLI keeps old copies: the live one has a .meta.json.
  const desk = desktopDir();
  if (desk) for (const a of dirs(desk)) for (const b of dirs(path.join(desk, a, 'rpm'))) for (const c of dirs(path.join(desk, a, 'rpm', b))) for (const d of dirs(path.join(desk, a, 'rpm', b, c))) if (d.startsWith('plugin_')) plugin(path.join(desk, a, 'rpm', b, c, d));
  const synced = path.join(home, 'plugins', 'synced');
  for (const b of dirs(synced)) {
    const gen = (d) => +(/~g(\d+)$/.exec(d) || [0, 1])[1];
    for (const d of dirs(path.join(synced, b)).sort((x, y) => gen(y) - gen(x))) if (fs.existsSync(path.join(synced, b, d + '.meta.json'))) plugin(path.join(synced, b, d));
  }
  // Plugins installed from a marketplace, unless switched off.
  const enabled = (json(path.join(home, 'settings.json')) || {}).enabledPlugins || {};
  for (const [key, v] of Object.entries((json(path.join(home, 'plugins', 'installed_plugins.json')) || {}).plugins || {})) {
    if (enabled[key] === false) continue;
    for (const e of [].concat(v)) if (e && e.installPath) plugin(e.installPath, key.split('@')[0]);
  }
  return [...found.values()];
}

function buildIndex(opts) {
  const idx = { v: VERSION, builtAt: new Date().toISOString(), skills: scan(opts) };
  fs.mkdirSync(homeDir(), { recursive: true });
  const tmp = indexFile() + '.' + process.pid + '.tmp';    // two sessions may rebuild at once: write aside, then swap
  fs.writeFileSync(tmp, JSON.stringify(idx));
  fs.renameSync(tmp, indexFile());
  return idx;
}
function loadIndex() { const i = json(indexFile()); return i && i.v === VERSION && Array.isArray(i.skills) ? i : null; }
function isStale(idx) { return !idx || !(Date.now() - Date.parse(idx.builtAt) < MAX_AGE_MS); }

// Rebuild without making the prompt wait. A lock file younger than 2 minutes means someone is on it.
function refreshInBackground(cwd) {
  try {
    const lock = path.join(homeDir(), 'skills-index.lock');
    try { if (Date.now() - fs.statSync(lock).mtimeMs < 120e3) return; } catch (_) {}
    fs.mkdirSync(homeDir(), { recursive: true });
    fs.writeFileSync(lock, String(process.pid));
    require('child_process').spawn(process.execPath, [path.join(__dirname, '..', 'skills-cli.js'), 'index', '--quiet', '--cwd', cwd || ''], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch (_) {}
}

// The skills this very session has: Claude Code writes the list near the start of the transcript.
function namesFromTranscript(file) {
  if (!file || typeof file !== 'string') return null;
  const txt = readHead(file, 4 * 1024 * 1024);
  if (!txt) return null;
  let names = null;
  for (const line of txt.split('\n')) {
    if (line.indexOf('"skill_listing"') === -1) continue;
    try {
      const a = JSON.parse(line).attachment;
      if (a && a.type === 'skill_listing' && Array.isArray(a.names)) names = new Set([...(a.isInitial ? [] : names || []), ...a.names]);
    } catch (_) {}
  }
  return names && names.size ? names : null;
}

// ---------------------------------------------------------------- text
const LETTER = '[\\p{L}\\p{N}_]';
const word = (src) => new RegExp(`(?<!${LETTER})(?:${src})(?!${LETTER})`, 'giu');
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
function compile(it) {
  // "làm … ảnh" must not match the end of "cảnh": after a gap, start at a new word.
  const gap = (src) => src.replace(/(\[\^\.\\n\]\{0,\d+\})/g, `$1(?<!${LETTER})`);
  const both = (src) => (src ? { full: word(gap(src.normalize('NFC'))), bare: word(gap(fold(src))) } : null);
  return { it, strong: both(it.strong), weak: both(it.weak), need: both(it.need), not: both(it.not) };
}

// The built-in task families, with yours merged over them by id (~/.claude/promptgate/skill-intents.json).
// A bad entry is skipped and a bad file is ignored: the router must never break a prompt.
const intentsFile = () => path.join(homeDir(), 'skill-intents.json');
let TABLES = null;
function tables() {
  let stamp = '';
  try { const st = fs.statSync(intentsFile()); stamp = st.mtimeMs + ':' + st.size; } catch (_) {}
  const key = intentsFile() + '|' + stamp;
  if (TABLES && TABLES.key === key) return TABLES;
  const byId = new Map(INTENTS.map((it) => [it.id, compile(it)]));
  const own = stamp ? (json(intentsFile()) || {}).intents : null;
  for (const o of Array.isArray(own) ? own : []) {
    try {
      const it = Object.assign({ p: 1 }, byId.has(o.id) ? byId.get(o.id).it : {}, o);
      if (!it.id || !it.strong || !Array.isArray(it.use) || !it.use.length) continue;
      it.vi = it.vi || it.en || it.id;
      it.en = it.en || it.vi;
      byId.set(it.id, compile(it));
    } catch (_) {}
  }
  const compiled = [...byId.values()];
  const preferred = new Map();
  compiled.forEach(({ it }) => [].concat(it.use, it.more || []).forEach((id, i) => { if (!preferred.has(id)) preferred.set(id, i); }));
  TABLES = { key, compiled, preferred };
  return TABLES;
}
const intents = () => tables().compiled.map((c) => c.it);
const NO_ASK = word('đừng hỏi|không (?:cần )?hỏi lại|khỏi hỏi|tự quyết|don\'t ask|do not ask|without asking');
// A command pasted on its own is not a task: every word in it is a parameter.
const COMMAND = /^(?:claude (?:plugin|mcp|update|config)|npx|npm (?:i|install|run|ci)|pnpm|pip3? install|git clone|cd [~./\\A-Z]|curl|winget|choco)\s[\x20-\x7e\s]{0,400}$/;
// "Không cần quảng cáo", "don't write tests": what the user refuses is not the task. Dropped up to the end of the
// clause, or to "mà / nhưng / chỉ / but / just". "Đừng để…" and "don't forget…" ask for something, so they stay.
const REFUSED = new RegExp('(^|[,;!?\\n]|[.:](?=\\s))\\s*(?:(?:thôi|à|ừ|ok|oke|okay|dạ|mà|nhưng|và|tôi|mình|em|anh|please|you)\\s+){0,2}' +
  "(?:(?:không|chưa|khỏi|khong|chua) (?:cần|can)|khỏi|đừng(?! (?:để|cho|quên))|no need (?:to|for)|(?:don['’]t|do not)(?! (?:know|understand|let|forget)))" +
  '(?=\\s)(?:[^,;!?\\n.:]|[.:](?!\\s|$))*?(?=\\s(?:mà|nhưng|chỉ|but|just|only)\\s|[,;!?\\n]|[.:](?:\\s|$)|$)', 'giu');
const wanted = (s) => s.replace(REFUSED, '$1');
const SKILL_LINE = /^Skill: .*`[^`]+`.*$/m;     // written by the tray (promptLine)

// PromptGate's own template sentences ("code chạy được + test cho phần mới…") say nothing about the task.
let BOILER = null;
function boilerplate() {
  if (BOILER) return BOILER;
  const out = new Set();
  try {
    const C = require('../../tray/lib/compose');
    const types = require('./packs').load().types;
    const { t } = require('./i18n');
    for (const l of ['vi', 'en']) {
      for (const s of [...Object.values(C.CONSTRAINTS[l]), ...C.DEEP[l].task, ...C.DEEP[l].question, t(l).standardLine]) out.add(s);
      for (const d of Object.values(types)) for (const k of ['output', 'done']) if (d.defaults && d.defaults[k] && d.defaults[k][l]) out.add(d.defaults[k][l]);
    }
  } catch (_) {}
  // Templates carry ⟨slots⟩ the user may have filled in: match the text between them.
  BOILER = [...out].flatMap((s) => s.normalize('NFC').split(/⟨[^⟩]*⟩/)).map((s) => s.trim()).filter((s) => s.length >= 10).sort((a, b) => b.length - a.length);
  return BOILER;
}
function taskText(raw) {
  let s = raw.slice(0, 20000).normalize('NFC').replace(/<\/?pasted_content[^>]*>/g, ' ');
  for (const b of boilerplate()) if (s.includes(b)) s = s.split(b).join(' ');
  return s.replace(/⟨[^⟩]*⟩/g, ' ').slice(0, MAX_TEXT);
}

// ---------------------------------------------------------------- choice
const matches = (re, s) => { const m = new Map(); re.lastIndex = 0; for (let x; (x = re.exec(s));) { const k = x[0].toLowerCase(); if (!m.has(k)) m.set(k, x.index); if (!x[0]) re.lastIndex++; } return m; };
const tail = (id) => id.slice(id.indexOf(':') + 1);

// Task families that fit, best first.
function families(text) {
  const bare = fold(text) === text;                    // typed without accents: compare without accents
  const hits = [];
  for (const c of tables().compiled) {
    const re = (x) => (bare ? x.bare : x.full);
    const strong = matches(re(c.strong), text);
    if (!strong.size) continue;
    if (c.need && !matches(re(c.need), text).size) continue;
    if (c.not && matches(re(c.not), text).size) continue;
    const first = Math.min(...strong.values());
    if (first >= 600 && strong.size < 2) continue;     // one word deep inside pasted material is not the task
    const weak = c.weak ? Math.min(2, matches(re(c.weak), text).size) : 0;
    hits.push({ it: c.it, score: 3 + Math.min(2, strong.size - 1) * 0.5 + weak * 0.5 + (c.it.p || 0) + (first < 160 ? 1.5 : first < 600 ? 0.5 : 0) });
  }
  return hits.sort((a, b) => b.score - a.score);
}

// One-word skill names that mean nothing else, so they count without the word "skill" next to them.
const UNIQUE = new Set(['hallmark', 'hyperframes', 'humanizer', 'remotion', 'postiz']);

// Skills the user wrote down by name. Returns { list, plugin } — plugin when only a plugin was named.
function named(raw, pool, byId) {
  const out = [];
  const take = (s) => { if (s && !out.includes(s)) out.push(s); };
  const byTail = (t) => { t = t.toLowerCase(); return pool.filter((s) => tail(s.id).toLowerCase() === t).sort((a, b) => rank(a) - rank(b))[0]; };
  for (const m of raw.matchAll(/`([\w.-]+(?::[\w.-]+)?)`|(?<![\p{L}\p{N}:/\\.])\/?([\w-]+:[\w-]+)(?![\p{L}\p{N}:\\])|(?<![\p{L}\p{N}:/\\.<])\/([a-z][\w-]{2,})(?![\p{L}\p{N}/\\.:])/gu)) {
    const x = m[1] || m[2] || m[3];
    take(byId.get(x) || (x.includes(':') || m[3] ? byTail(tail(x)) : null));
  }
  const low = ' ' + raw.toLowerCase() + ' ';
  const said = (n, cue) => new RegExp((cue ? '(?<!claude )(?:skills?|plugins?|kỹ năng|kĩ năng)\\s+["“\'/]?' : `(?<!${LETTER}|[/\\\\.:-])`) + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + `(?!${LETTER}|[/\\\\:-]|\\.\\w)`, 'iu').test(low);
  const plugins = new Set();
  for (const s of pool) {
    const n = tail(s.id).toLowerCase();
    if (n.length < 4 || !low.includes(n)) { if (s.plugin) plugins.add(s.plugin); continue; }
    const alone = !COMMON.has(n) && (n.includes('-') || UNIQUE.has(n)) && !s.plugin.toLowerCase().startsWith('zoom');   // else "skill X" is needed
    if (said(n, !alone)) take(byTail(n));
    if (s.plugin) plugins.add(s.plugin);
  }
  if (out.length) return { list: out, plugin: null };
  for (const p of plugins) if (low.includes(p.toLowerCase()) && said(p.toLowerCase(), COMMON.has(p.toLowerCase()) || p.length < 3)) return { list: [], plugin: p };
  return { list: [], plugin: null };
}
// Same name in several plugins: the one an intent prefers, then personal, then the rest; bd-based copies last.
const rank = (s) => (TABLES.preferred.has(s.id) ? 0 : !s.plugin ? 1 : s.plugin.startsWith('beads-') ? 3 : 2);

// Long tail: a product or framework name in the prompt that is also in a skill's name (Laravel, Cloudinary…).
// Only names that mean nothing else in daily speech: matching any shared word ("usage", "demo", "việc") was wrong
// more often than right on real prompts. `<name>-patterns` and the like count too, so a new framework skill needs no edit.
const TOKEN = /[a-z][a-z0-9+#]{3,}/g;
const TECH = new Set(('apify apollo brightdata celery cisco clickhouse cloudinary csharp daloopa defi django docker dotnet esign falco fastapi fastly figjam figma flutter fsharp genomics golang gradle hipaa homelab hyperframes ' +
  'jira keccak256 kotlin ktor kubernetes langsmith laravel mailtrap manim molecule mysql nestjs netmiko nextjs nodejs nuxt4 openclaw perl pihole planetscale postgres postiz prisma protein pubmed pytorch quarkus rails rancher ' +
  'redis remotion rust shaders springboot steampipe swiftui tinystruct turbopack typesafe uspto videodb vite vitess vlan vn100 wireguard zoominfo').split(' '));
const FRAMEWORK = /:([a-z][a-z0-9+#]{3,})-(?:patterns|testing|tdd|security|verification)$/;
function longTail(text, pool, only) {
  const tech = new Set(TECH);
  if (!only) for (const s of pool) { const m = FRAMEWORK.exec(s.id); if (m && !COMMON.has(m[1]) && !GENERIC.has(m[1])) tech.add(m[1]); }
  const toks = new Set((fold(text).toLowerCase().match(TOKEN) || []).filter((t) => only || tech.has(t)));
  if (!toks.size) return [];
  const inName = new Map();
  for (const s of pool) for (const t of new Set((s.id.toLowerCase().match(TOKEN) || []))) if (toks.has(t)) inName.set(t, (inName.get(t) || 0) + 1);
  const out = [];
  for (const s of pool) {
    const names = new Set(s.id.toLowerCase().match(TOKEN) || []);
    let n = 0, d = 0;
    for (const t of toks) if (names.has(t)) n += Math.log(1 + pool.length / inName.get(t));
    if (!n) continue;
    const desc = new Set((s.desc || '').toLowerCase().match(TOKEN) || []);
    for (const t of toks) if (desc.has(t)) d++;
    out.push({ s, score: n + d * 0.6 - rank(s) * 0.2 });
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.s);
}
// First words of "<word>-patterns" skills that are not a framework.
const GENERIC = new Set('agent backend browser code data deployment docs error frontend integration interface layout mobile motion server service'.split(' '));

// Main entry. → { action: skip | none | named | match, picks: [{ id, desc, vi, en }] }
//   opts.skills     index entries          opts.available  Set of ids this session has (null = trust the index)
//   opts.max        at most this many      opts.exclude    ids to leave out; "plugin:*" drops a whole plugin
function pick(rawText, opts) {
  opts = opts || {};
  const raw = String(rawText || '');
  const trimmed = raw.trim();
  const none = (action) => ({ action, picks: [] });
  if (!trimmed || trimmed.startsWith('//') || /^\/[\w:-]+(?:\s|$)/.test(trimmed) || COMMAND.test(trimmed)) return none('skip');
  if (L.AUTOMATED.test(trimmed) || L.AUTOMATED_TEXT.test(trimmed.slice(0, 5000)) || E.R.ACK.test(trimmed.slice(0, 500))) return none('skip');

  tables();
  const max = Math.max(1, Math.min(5, opts.max || 3));
  const drop = (id) => (opts.exclude || []).some((x) => x === id || (x.endsWith(':*') && id.startsWith(x.slice(0, -1))));
  const byId = new Map();
  for (const s of opts.skills || []) if (!s.userOnly && !drop(s.id) && (!opts.available || opts.available.has(s.id))) byId.set(s.id, s);
  if (opts.available) { for (const id of opts.available) if (!byId.has(id) && !drop(id) && !(opts.skills || []).some((s) => s.id === id && s.userOnly)) byId.set(id, { id, plugin: id.includes(':') ? id.split(':')[0] : '', desc: '' }); }
  else if ((opts.skills || []).length) for (const id of BUILTIN) if (!byId.has(id) && !drop(id)) byId.set(id, { id, plugin: '', desc: '' });
  if (!byId.size) return none('none');
  const pool = [...byId.values()];

  const picks = [];
  const put = (s, vi, en) => { if (s && picks.length < max && !picks.some((p) => p.id === s.id)) picks.push({ id: s.id, desc: s.desc || '', vi, en }); };
  const asked = named(wanted(trimmed.slice(0, 20000)), pool, byId);
  for (const s of asked.list) put(s, 'bạn đã gọi tên', 'you named it');
  if (picks.length) return { action: 'named', picks };

  const all = taskText(trimmed), text = wanted(all);
  const fam = families(text);
  if (asked.plugin) {
    const inside = pool.filter((s) => s.plugin === asked.plugin);
    const want = fam.flatMap((f) => [].concat(f.it.use, f.it.more || [])).map((id) => byId.get(id)).find((s) => s && s.plugin === asked.plugin);
    const byWords = longTail(text.replace(word(asked.plugin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ' '), inside, true);
    const exact = byWords.find((s) => matches(word(tail(s.id)), text).size);
    put(exact || want || byWords[0], `bạn đã gọi plugin ${asked.plugin}`, `you named the ${asked.plugin} plugin`);
    if (picks.length) return { action: 'named', picks };
  }

  const noAsk = NO_ASK.test(all); NO_ASK.lastIndex = 0;
  const first = (it) => it.use.filter((id) => !(noAsk && id === 'superpowers:brainstorming')).map((id) => byId.get(id)).find(Boolean);
  for (const f of fam) put(first(f.it), f.it.vi, f.it.en);
  const rare = longTail(text, pool, false)[0];
  if (rare && !picks.some((p) => p.id === rare.id)) {
    const item = { id: rare.id, desc: rare.desc || '', vi: 'khớp tên trong prompt', en: 'name found in the prompt' };
    if (picks.length >= max) picks.pop();
    picks.splice(fam.length && fam[0].score >= 6 ? 1 : 0, 0, item);
  }
  if (picks.length === 1 && fam.length) for (const id of fam[0].it.more || []) if (byId.has(id)) { put(byId.get(id), '', ''); break; }
  return { action: picks.length ? 'match' : 'none', picks };
}

// ---------------------------------------------------------------- texts
function lineFor(res, lang) {
  if (!res || !res.picks.length) return '';
  const [a, ...rest] = res.picks;
  const why = lang === 'en' ? a.en : a.vi;
  if (res.action === 'named') return `Skill: ${res.picks.map((p) => p.id).join(', ')} (${why})`;
  return `Skill: ${a.id} (${why})` + (rest.length ? ` · ${lang === 'en' ? 'if needed' : 'nếu cần'}: ${rest.map((p) => p.id).join(', ')}` : '');
}
// Appended to the prompt by the tray; the hook reads the back-ticked names back as "named".
function promptLine(res, lang) {
  if (!res || !res.picks.length) return '';
  const [a, ...rest] = res.picks.map((p) => '`' + p.id + '`');
  const more = rest.join(', ');
  return lang === 'en' ? `Skill: load ${a} before starting${more ? `; if needed also ${more}` : ''}.` : `Skill: nạp ${a} trước khi làm${more ? `; cần thêm thì ${more}` : ''}.`;
}
function contextFor(res, o) {
  if (!res || !res.picks.length) return '';
  o = o || {};
  const item = (p, i) => `${i + 1}. ${p.id}${p.en ? ` (${p.en})` : ''}${p.desc ? ': ' + p.desc.slice(0, 160).replace(/\s+\S*$/, '') : ''}`;
  const [a, ...rest] = res.picks;
  const lines = [`PromptGate skill router: chosen for this prompt from the ${o.total || 'installed'} skills on this machine. Most of them appear in your skill list by name only, so go by this instead of guessing from names.`];
  lines.push('Load this one with the Skill tool before you start working:', item(a, 0));
  if (rest.length) lines.push(res.action === 'named' ? 'The user also named:' : 'Load these only if the work turns out to need them:', ...rest.map((p, i) => item(p, i + 1)));
  lines.push('What the user wrote always wins over this. Do not reload a skill already loaded in this session, and do not load another skill for the same purpose. If one is missing or does not fit, skip it and carry on without comment.');
  if (o.echo) lines.push('The Claude app does not show hook messages, so let the user see this choice: put the line below in your reply as one quoted line, under the model suggestion line if there is one, otherwise at the very top.\n> ' + o.echo);
  return lines.join('\n');
}

module.exports = { VERSION, BUILTIN, skillsConfig, configDir, homeDir, scan, buildIndex, loadIndex, isStale, refreshInBackground, namesFromTranscript, taskText, intents, families, pick, lineFor, promptLine, contextFor, SKILL_LINE };
