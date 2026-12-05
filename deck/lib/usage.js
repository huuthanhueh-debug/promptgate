'use strict';
// Token usage of the AI tools on this PC, read from their own local logs. Nothing leaves the machine.
//
//   Claude Code  ~/.claude/projects/**/*.jsonl          message.usage per assistant reply (exact)
//   Codex CLI    ~/.codex/sessions/**/*.jsonl           token_count events (running totals)
//   Gemini CLI   ~/.gemini/tmp/*/chats/session-*.json   tokens per gemini message
//
// Web chats (claude.ai, chatgpt.com, gemini.google.com) expose no token counts to anyone but the
// provider, so they are not measured. Files are read incrementally: only bytes appended since the
// last pass are parsed, so a refresh every 30 s costs almost nothing after the first scan.
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const pricing = require('./pricing');

const DAY = 86400000;
const HOUR = 3600000;
const BLOCK = 5 * HOUR;
const yieldLoop = () => new Promise((r) => setImmediate(r));
const n = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);

function existingDirs(list) {
  const out = [];
  for (const d of list) {
    if (!d) continue;
    try { if (fs.statSync(d).isDirectory() && !out.includes(d)) out.push(d); } catch (_) { /* absent */ }
  }
  return out;
}

async function walk(dir, test, cutoff, depth, out) {
  if (depth < 0) return out;
  let ents;
  try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p, test, cutoff, depth - 1, out);
    else if (e.isFile() && test(e.name)) {
      try { const st = await fsp.stat(p); if (st.mtimeMs >= cutoff) out.push({ file: p, size: st.size, mtime: st.mtimeMs }); } catch (_) { /* raced */ }
    }
  }
  return out;
}

// Read the bytes appended to `file` since state.offset and hand every complete line to onLine.
// Returns false when the file shrank (rewritten), so the caller can reset its state for it.
async function readAppended(file, state, onLine) {
  const fh = await fsp.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    if (size < state.offset) return false;
    const CH = 1 << 20;
    const buf = Buffer.alloc(CH);
    let pos = state.offset;
    while (pos < size) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(CH, size - pos), pos);
      if (!bytesRead) break;
      pos += bytesRead;
      let chunk = buf.subarray(0, bytesRead);
      if (state.rest && state.rest.length) chunk = Buffer.concat([state.rest, chunk]);
      let start = 0;
      let nl;
      while ((nl = chunk.indexOf(10, start)) !== -1) {
        if (nl > start) onLine(chunk.toString('utf8', start, nl));
        start = nl + 1;
      }
      state.rest = Buffer.from(chunk.subarray(start));
      await yieldLoop();
    }
    state.offset = pos;
    return true;
  } finally { await fh.close(); }
}

// ---------------------------------------------------------------- sources

class JsonlSource {
  constructor(id, name, dirs, opts) {
    this.id = id; this.name = name; this.dirs = dirs; this.opts = opts || {};
    this.files = new Map(); // file -> { offset, rest, mtime, entries: Map, extra }
    this.found = false; this.error = null;
  }
  newState() { return { offset: 0, rest: null, mtime: 0, entries: new Map(), extra: {}, seq: 0 }; }
  async refresh(cutoff) {
    const dirs = existingDirs(this.dirs());
    this.found = dirs.length > 0;
    let changed = false;
    const seen = new Set();
    for (const dir of dirs) {
      const list = await walk(dir, (f) => f.endsWith('.jsonl'), cutoff, 6, []);
      for (const f of list) {
        seen.add(f.file);
        let st = this.files.get(f.file);
        if (st && st.mtime === f.mtime && st.offset === f.size) continue;
        if (!st) { st = this.newState(); this.files.set(f.file, st); }
        try {
          const ok = await readAppended(f.file, st, (line) => this.onLine(line, st, f.file, cutoff));
          if (!ok) { const fresh = this.newState(); this.files.set(f.file, fresh); await readAppended(f.file, fresh, (line) => this.onLine(line, fresh, f.file, cutoff)); st = fresh; }
          st.mtime = f.mtime;
          changed = true;
        } catch (e) { this.error = String(e.message || e); }
      }
    }
    for (const k of [...this.files.keys()]) if (!seen.has(k)) { this.files.delete(k); changed = true; }
    return changed;
  }
  *entries() { for (const st of this.files.values()) yield* st.entries.values(); }
}

class ClaudeSource extends JsonlSource {
  onLine(line, st, file, cutoff) {
    if (line.indexOf('"usage"') === -1) return;
    let o; try { o = JSON.parse(line); } catch (_) { return; }
    const m = o && o.message;
    if (!m || !m.usage || (o.type && o.type !== 'assistant')) return;
    if (!m.model || m.model === '<synthetic>') return;
    const ts = Date.parse(o.timestamp || '');
    if (!ts || ts < cutoff) return;
    const u = m.usage;
    const e = { ts, model: m.model, in: n(u.input_tokens), out: n(u.output_tokens), cw: n(u.cache_creation_input_tokens), cr: n(u.cache_read_input_tokens), project: o.cwd ? String(o.cwd).split(/[\\/]+/).filter(Boolean).pop() || '' : '' };
    // One reply is written as several lines (one per content block) carrying the same id:
    // keep a single entry per message id + request id, the one with the most output.
    const key = m.id ? m.id + ':' + (o.requestId || '') : file + '#' + st.seq++;
    e.key = key;
    const prev = st.entries.get(key);
    if (!prev || e.out >= prev.out) st.entries.set(key, e);
  }
}

class CodexSource extends JsonlSource {
  onLine(line, st, file, cutoff) {
    if (line.indexOf('token_count') === -1 && line.indexOf('turn_context') === -1) return;
    let o; try { o = JSON.parse(line); } catch (_) { return; }
    const p = (o && o.payload) || o || {};
    if ((o.type === 'turn_context' || p.type === 'turn_context') && p.model) { st.extra.model = p.model; return; }
    const isCount = (o.type === 'event_msg' && p.type === 'token_count') || o.type === 'token_count';
    if (!isCount) return;
    const info = p.info || o.info;
    if (!info) return;
    const tot = info.total_token_usage;
    let d = null;
    if (tot) {
      const prev = st.extra.prev || {};
      d = {};
      for (const k of ['input_tokens', 'cached_input_tokens', 'output_tokens']) d[k] = n(tot[k]) - n(prev[k]);
      st.extra.prev = tot;
      if (d.input_tokens <= 0 && d.output_tokens <= 0) return; // repeated event, nothing new
    } else if (info.last_token_usage) d = info.last_token_usage;
    if (!d) return;
    const ts = Date.parse(o.timestamp || '') || Date.now();
    if (ts < cutoff) return;
    const cached = n(d.cached_input_tokens);
    const key = file + '#' + st.seq++;
    st.entries.set(key, { key, ts, model: st.extra.model || 'codex', in: Math.max(0, n(d.input_tokens) - cached), out: n(d.output_tokens), cw: 0, cr: cached, project: '' });
  }
}

class GeminiSource {
  constructor(id, name, dirs) { this.id = id; this.name = name; this.dirs = dirs; this.files = new Map(); this.found = false; this.error = null; }
  async refresh(cutoff) {
    const roots = existingDirs(this.dirs());
    this.found = roots.length > 0;
    let changed = false;
    const seen = new Set();
    for (const root of roots) {
      const list = await walk(root, (f) => /^session-.*\.json$/i.test(f) || f === 'logs.json', cutoff, 3, []);
      for (const f of list) {
        seen.add(f.file);
        const old = this.files.get(f.file);
        if (old && old.mtime === f.mtime) continue;
        const entries = new Map();
        try {
          const j = JSON.parse(await fsp.readFile(f.file, 'utf8'));
          const sid = (j && j.sessionId) || f.file;
          const msgs = Array.isArray(j) ? j : (j && Array.isArray(j.messages) ? j.messages : []);
          for (const m of msgs) {
            const t = m && m.tokens;
            if (!t) continue;
            const ts = Date.parse(m.timestamp || '') || f.mtime;
            if (ts < cutoff) continue;
            const cached = n(t.cached);
            const key = sid + ':' + (m.id || entries.size);
            entries.set(key, { key, ts, model: m.model || 'gemini', in: Math.max(0, n(t.input) - cached), out: n(t.output) + n(t.thoughts), cw: 0, cr: cached, project: '' });
          }
        } catch (e) { this.error = String(e.message || e); }
        this.files.set(f.file, { mtime: f.mtime, entries });
        changed = true;
        await yieldLoop();
      }
    }
    for (const k of [...this.files.keys()]) if (!seen.has(k)) { this.files.delete(k); changed = true; }
    return changed;
  }
  *entries() { for (const st of this.files.values()) yield* st.entries.values(); }
}

// ---------------------------------------------------------------- aggregation

const pad = (x) => String(x).padStart(2, '0');
const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const zero = () => ({ in: 0, out: 0, cw: 0, cr: 0, total: 0, cost: 0, priced: true, msgs: 0 });
function add(acc, e, c) {
  acc.in += e.in; acc.out += e.out; acc.cw += e.cw; acc.cr += e.cr;
  acc.total += e.in + e.out + e.cw + e.cr; acc.msgs++;
  if (c == null) acc.priced = false; else acc.cost += c;
}
const round = (acc) => Object.assign(acc, { cost: Math.round(acc.cost * 10000) / 10000 });

// Claude subscription limits reset in 5-hour windows that start at the hour of the first message.
function blocks(list, now) {
  const out = [];
  let cur = null;
  for (const e of list) {
    if (!cur || e.ts >= cur.end || e.ts - cur.last >= BLOCK) {
      const start = Math.floor(e.ts / HOUR) * HOUR;
      cur = { start, end: start + BLOCK, total: 0, out: 0, cost: 0, msgs: 0, last: e.ts };
      out.push(cur);
    }
    const t = e.in + e.out + e.cw + e.cr;
    cur.total += t; cur.out += e.out; cur.msgs++; cur.last = e.ts;
    if (e.c != null) cur.cost += e.c;
  }
  const last = out[out.length - 1];
  const active = last && now < last.end ? last : null;
  const prev = out.filter((b) => b !== active);
  const maxPrev = prev.reduce((m, b) => Math.max(m, b.total), 0);
  if (!active) return { active: false, maxPrev, count: out.length };
  const elapsedMin = Math.max(1, (now - active.start) / 60000);
  const remainingMin = Math.max(0, Math.round((active.end - now) / 60000));
  const burn = active.total / elapsedMin;
  return {
    active: true, start: active.start, end: active.end, total: active.total, out: active.out, msgs: active.msgs,
    cost: Math.round(active.cost * 10000) / 10000, remainingMin, burnPerMin: Math.round(burn),
    projected: Math.round(active.total + burn * remainingMin), maxPrev,
    pct: maxPrev > 0 ? Math.min(999, Math.round((active.total / maxPrev) * 100)) : null, count: out.length,
  };
}

function summarize(src, tbl, now, opts) {
  const tStart = startOfDay(now);
  const yStart = tStart - DAY;
  const wStart = tStart - 6 * DAY;
  const mStart = tStart - 29 * DAY;
  const nDays = (opts && opts.days) || 14;
  const s = { today: zero(), yesterday: zero(), week: zero(), month: zero() };
  const days = new Map();
  for (let i = nDays - 1; i >= 0; i--) days.set(dayKey(tStart - i * DAY + 12 * HOUR), zero());
  const hours = Array.from({ length: 24 }, () => 0);
  const models = new Map();
  const projects = new Map();
  const seen = new Set();
  const list = [];
  const priceCache = new Map();
  for (const e of src.entries()) {
    if (seen.has(e.key)) continue; // the same reply can sit in a resumed session's file too
    seen.add(e.key);
    if (e.ts < mStart || e.ts > now + HOUR) continue;
    if (!priceCache.has(e.model)) priceCache.set(e.model, pricing.priceFor(e.model, tbl));
    const c = pricing.cost(e, priceCache.get(e.model));
    const t = e.in + e.out + e.cw + e.cr;
    add(s.month, e, c);
    if (e.ts >= wStart) add(s.week, e, c);
    if (e.ts >= tStart) { add(s.today, e, c); hours[new Date(e.ts).getHours()] += t; }
    else if (e.ts >= yStart) add(s.yesterday, e, c);
    const dk = dayKey(e.ts);
    if (days.has(dk)) add(days.get(dk), e, c);
    const mk = e.model;
    if (!models.has(mk)) models.set(mk, zero());
    add(models.get(mk), e, c);
    if (e.project) { if (!projects.has(e.project)) projects.set(e.project, zero()); add(projects.get(e.project), e, c); }
    list.push({ ts: e.ts, in: e.in, out: e.out, cw: e.cw, cr: e.cr, c });
  }
  list.sort((a, b) => a.ts - b.ts);
  const top = (m, k) => [...m.entries()].map(([name, v]) => Object.assign({ name }, round(v))).sort((a, b) => b.total - a.total).slice(0, k);
  const lastTs = list.length ? list[list.length - 1].ts : null;
  return {
    id: src.id, name: src.name, found: !!src.found, error: src.error || null,
    today: round(s.today), yesterday: round(s.yesterday), week: round(s.week), month: round(s.month),
    days: [...days.entries()].map(([date, v]) => Object.assign({ date }, round(v))),
    hours, models: top(models, 8), projects: top(projects, 8), lastTs,
    block: src.id === 'claude' ? blocks(list, now) : null,
  };
}

// ---------------------------------------------------------------- tracker

class UsageTracker {
  constructor(cfg) {
    this.setConfig(cfg);
    this.summary = null; this.busy = null; this.updatedAt = 0;
  }
  setConfig(cfg) {
    const u = Object.assign({ enabled: true, claude: true, codex: true, gemini: true, keepDays: 35, pricing: {}, claudeDirs: [], codexDirs: [], geminiDirs: [] }, (cfg && cfg.usage) || {});
    this.cfg = u;
    this.tbl = pricing.table(u.pricing);
    const home = os.homedir();
    const env = process.env;
    const claudeDirs = () => u.claudeDirs.concat(
      env.CLAUDE_CONFIG_DIR ? env.CLAUDE_CONFIG_DIR.split(/[,;]/).map((d) => path.join(d.trim(), 'projects')) : [],
      [path.join(home, '.claude', 'projects'), path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'claude', 'projects')]);
    const codexDirs = () => u.codexDirs.concat([path.join(env.CODEX_HOME || path.join(home, '.codex'), 'sessions')]);
    const geminiDirs = () => u.geminiDirs.concat([path.join(home, '.gemini', 'tmp')]);
    const keep = this.sources || {};
    this.sources = {
      claude: keep.claude || new ClaudeSource('claude', 'Claude Code', claudeDirs),
      codex: keep.codex || new CodexSource('codex', 'Codex CLI', codexDirs),
      gemini: keep.gemini || new GeminiSource('gemini', 'Gemini CLI', geminiDirs),
    };
    this.sources.claude.dirs = claudeDirs; this.sources.codex.dirs = codexDirs; this.sources.gemini.dirs = geminiDirs;
  }
  refresh(force) {
    if (this.busy) return this.busy;
    this.busy = (async () => {
      const now = Date.now();
      const cutoff = startOfDay(now) - Math.max(31, this.cfg.keepDays) * DAY;
      let changed = !!force || !this.summary;
      for (const id of ['claude', 'codex', 'gemini']) {
        if (this.cfg[id] === false) continue;
        try { if (await this.sources[id].refresh(cutoff)) changed = true; } catch (e) { this.sources[id].error = String(e.message || e); }
      }
      // Recompute at least once a minute even without new data: "today" and the 5 h window move with the clock.
      if (changed || now - this.updatedAt > 60000) {
        this.summary = this.build(now);
        this.updatedAt = now;
        return true;
      }
      return false;
    })().finally(() => { this.busy = null; });
    return this.busy;
  }
  build(now) {
    const providers = [];
    for (const id of ['claude', 'codex', 'gemini']) {
      if (this.cfg[id] === false) continue;
      providers.push(summarize(this.sources[id], this.tbl, now));
    }
    const sum = (k) => providers.reduce((a, p) => a + p[k].total, 0);
    return {
      updatedAt: now, enabled: this.cfg.enabled !== false,
      totals: { today: sum('today'), yesterday: sum('yesterday'), week: sum('week'), month: sum('month') },
      providers,
      note: 'Web chat (claude.ai, ChatGPT, Gemini) không công bố số token; chỉ đo được các công cụ ghi log trên máy.',
    };
  }
}

module.exports = { UsageTracker, summarize, blocks, ClaudeSource, CodexSource, GeminiSource, readAppended };
