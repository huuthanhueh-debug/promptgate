'use strict';
// Synthetic AI-tool logs for PromptGate Deck tests and screenshots: the same file shapes that
// Claude Code, Codex CLI and Gemini CLI write, filled with deterministic made-up numbers.
const fs = require('fs');
const path = require('path');

const HOUR = 3600000;
const DAY = 24 * HOUR;

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const iso = (ts) => new Date(ts).toISOString();
const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

// Small, exact fixture for unit tests. Returns the numbers the parser must find.
function writeSmall(home, now) {
  const today = Math.max(startOfDay(now), now - 30 * 60000); // today, and inside the current 5-hour window
  const dir = path.join(home, '.claude', 'projects', '-work-promptgate');
  fs.mkdirSync(dir, { recursive: true });
  const msg = (id, req, ts, u, model) => JSON.stringify({ type: 'assistant', timestamp: iso(ts), requestId: req, cwd: '/work/promptgate', message: { id, model: model || 'claude-opus-5-5', usage: u } });
  const u1 = { input_tokens: 10, output_tokens: 100, cache_creation_input_tokens: 1000, cache_read_input_tokens: 5000 };
  const u1b = Object.assign({}, u1, { output_tokens: 250 }); // same reply, later content block: keep this one
  const u2 = { input_tokens: 20, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 8000 };
  fs.writeFileSync(path.join(dir, 'a.jsonl'), [
    msg('msg_1', 'req_1', today, u1),
    msg('msg_1', 'req_1', today + 1000, u1b),
    JSON.stringify({ type: 'user', timestamp: iso(today), message: { role: 'user', content: 'hi' } }),
    msg('msg_2', 'req_2', today + 60000, u2, 'claude-sonnet-5-5'),
    msg('msg_s', 'req_s', today + 70000, u2, '<synthetic>'),
    '{broken json',
    '',
  ].join('\n'));

  const cdir = path.join(home, '.codex', 'sessions', '2026', '12', '01');
  fs.mkdirSync(cdir, { recursive: true });
  const ev = (ts, tot) => JSON.stringify({ timestamp: iso(ts), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: tot, last_token_usage: {} } } });
  fs.writeFileSync(path.join(cdir, 'rollout-1.jsonl'), [
    JSON.stringify({ timestamp: iso(today), type: 'turn_context', payload: { model: 'gpt-5.2-codex' } }),
    ev(today + 1000, { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50 }),
    ev(today + 2000, { input_tokens: 1000, cached_input_tokens: 400, output_tokens: 50 }), // repeated: ignored
    ev(today + 3000, { input_tokens: 3000, cached_input_tokens: 1400, output_tokens: 170 }),
    '',
  ].join('\n'));

  const gdir = path.join(home, '.gemini', 'tmp', 'abc123', 'chats');
  fs.mkdirSync(gdir, { recursive: true });
  fs.writeFileSync(path.join(gdir, 'session-1.json'), JSON.stringify({ sessionId: 's1', messages: [
    { id: 'u1', type: 'user', timestamp: iso(today), content: 'x' },
    { id: 'g1', type: 'gemini', timestamp: iso(today + 5000), model: 'gemini-3-pro', tokens: { input: 900, output: 80, cached: 300, thoughts: 20, tool: 0, total: 1000 } },
  ] }));

  return {
    today,
    claude: { msgs: 2, in: 30, out: 550, cw: 1000, cr: 13000, total: 14580 },
    codex: { msgs: 2, in: 1600, out: 170, cr: 1400, total: 3170 },
    gemini: { msgs: 1, in: 600, out: 100, cr: 300, total: 1000 },
  };
}

// Two busy weeks for screenshots: work hours, a quieter weekend, an active 5-hour window right now.
function writeRich(home, now) {
  const r = rng(20261203);
  const projects = ['promptgate', 'hotel-ops', 'website', 'crm-sync', 'notes-app'];
  const t0 = startOfDay(now);
  const claudeLines = new Map();
  const codexFiles = [];
  const geminiFiles = [];
  for (let d = 13; d >= 0; d--) {
    const day = t0 - d * DAY;
    const wd = new Date(day).getDay();
    const weekend = wd === 0 || wd === 6;
    const intensity = weekend ? 0.25 + r() * 0.3 : 0.6 + r() * 0.8;
    // Claude Code: two sessions on work days, the second ending near "now" for today.
    const sessions = d === 0 ? [[9.2, 11.4], [Math.max(12, (now - day) / HOUR - 2.3), (now - day) / HOUR - 0.05]] : weekend ? [[20, 22]] : [[9, 12], [13.5, 17]];
    for (const [a, b] of sessions) {
      if (b <= a) continue;
      const proj = projects[Math.floor(r() * projects.length)];
      const file = path.join(home, '.claude', 'projects', '-home-me-' + proj, `${day}-${a}.jsonl`);
      if (!claudeLines.has(file)) claudeLines.set(file, []);
      const n = Math.round((b - a) * 44 * intensity);
      for (let i = 0; i < n; i++) {
        const ts = day + (a + (b - a) * (i / Math.max(1, n))) * HOUR + r() * 60000;
        if (ts > now - 60000) break;
        const model = r() < 0.78 ? 'claude-opus-5-5' : r() < 0.7 ? 'claude-sonnet-5-5' : 'claude-haiku-5-5';
        claudeLines.get(file).push(JSON.stringify({
          type: 'assistant', timestamp: iso(ts), requestId: `req_${d}_${a}_${i}`, cwd: '/home/me/' + proj,
          message: { id: `msg_${d}_${a}_${i}`, model, usage: { input_tokens: 3 + Math.round(r() * 12), output_tokens: 180 + Math.round(r() * 1900), cache_creation_input_tokens: Math.round(r() * r() * 24000), cache_read_input_tokens: 30000 + Math.round(r() * 110000) } },
        }));
      }
    }
    // Codex CLI: work days only, one session.
    if (!weekend && r() < 0.8) {
      const lines = [JSON.stringify({ timestamp: iso(day + 14 * HOUR), type: 'turn_context', payload: { model: 'gpt-5.2-codex' } })];
      const tot = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 };
      const turns = Math.round(10 + r() * 30 * intensity);
      for (let i = 0; i < turns; i++) {
        const ts = day + (14 + i * 0.06) * HOUR;
        if (ts > now - 60000) break;
        const inp = 15000 + Math.round(r() * 60000);
        tot.input_tokens += inp; tot.cached_input_tokens += Math.round(inp * (0.5 + r() * 0.4)); tot.output_tokens += 400 + Math.round(r() * 2600);
        lines.push(JSON.stringify({ timestamp: iso(ts), type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: Object.assign({}, tot) } } }));
      }
      const dd = new Date(day);
      codexFiles.push([path.join(home, '.codex', 'sessions', String(dd.getFullYear()), String(dd.getMonth() + 1).padStart(2, '0'), String(dd.getDate()).padStart(2, '0'), `rollout-${day}.jsonl`), lines.join('\n') + '\n']);
    }
    // Gemini CLI: occasional.
    if (r() < 0.55) {
      const msgs = [];
      const k = Math.round(6 + r() * 20);
      for (let i = 0; i < k; i++) {
        const ts = day + (16 + i * 0.08) * HOUR;
        if (ts > now - 60000) break;
        const inp = 8000 + Math.round(r() * 30000);
        msgs.push({ id: `g${d}_${i}`, type: 'gemini', timestamp: iso(ts), model: 'gemini-3-pro', tokens: { input: inp, output: 300 + Math.round(r() * 1500), cached: Math.round(inp * r() * 0.6), thoughts: Math.round(r() * 800), tool: 0 } });
      }
      geminiFiles.push([path.join(home, '.gemini', 'tmp', 'h' + (d % 3), 'chats', `session-${day}.json`), JSON.stringify({ sessionId: 'gs' + d, messages: msgs })]);
    }
  }
  for (const [file, lines] of claudeLines) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join('\n') + '\n'); }
  for (const [file, body] of codexFiles.concat(geminiFiles)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); }
}

module.exports = { writeSmall, writeRich, rng };
