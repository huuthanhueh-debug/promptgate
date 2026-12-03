#!/usr/bin/env node
'use strict';
// PromptGate Deck tests: calendar, key combos, token parsing, config validation, actions in
// dry-run, and the HTTP server end to end. Uses temp folders only; never touches ~/.claude or
// ~/.promptgate-deck. On Windows it also starts the real PowerShell agent and pings it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-test-'));
process.env.DECK_HOME = path.join(TMP, 'deckhome');
process.env.DECK_DRY_RUN = '1';

const D = (f) => require(path.join(ROOT, 'deck', 'lib', f));
const lunar = D('lunar');
const keys = D('keys');
const pricing = D('pricing');
const usage = D('usage');
const C = D('config');
const actions = D('actions');
const { DryAgent } = D('agent');
const png = D('png');
const fx = require('./fixtures/deck-usage');

let pass = 0, fail = 0;
function check(name, cond, extra) { if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  → ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); } }
function throws(fn, re) { try { fn(); return false; } catch (e) { return re ? re.test(e.message) : true; } }

(async () => {
  console.log('lunar calendar');
  const l1 = lunar.solarToLunar(17, 2, 2026);
  check('Tết 2026 = 17/02/2026', l1.day === 1 && l1.month === 1 && l1.year === 2026, l1);
  const l2 = lunar.solarToLunar(6, 2, 2027);
  check('Tết 2027 = 06/02/2027', l2.day === 1 && l2.month === 1 && l2.year === 2027, l2);
  const l3 = lunar.solarToLunar(25, 7, 2025);
  check('leap month 6/2025', l3.day === 1 && l3.month === 6 && l3.leap === true, l3);
  const back = lunar.lunarToSolar(1, 1, 2026, false);
  check('lunar → solar round trip', back && back[0] === 17 && back[1] === 2 && back[2] === 2026, back);
  check('year name 2026 = Bính Ngọ', lunar.yearName(2026) === 'Bính Ngọ', lunar.yearName(2026));
  const t = lunar.today(new Date(2026, 11, 3));
  check('today() text 3/12/2026 = 25/10 Bính Ngọ', /^25\/10 Bính Ngọ/.test(t.text), t.text);
  const nx = lunar.nextOccurrence({ lunar: '1/12' }, new Date(2026, 11, 3));
  check('next lunar 1/12 after 3/12/2026 = 08/01/2027', nx && nx.getFullYear() === 2027 && nx.getMonth() === 0 && nx.getDate() === 8, nx && nx.toDateString());
  const ns = lunar.nextOccurrence({ solar: '20/11' }, new Date(2026, 11, 3));
  check('next solar 20/11 rolls to 2027', ns && ns.getFullYear() === 2027 && ns.getMonth() === 10 && ns.getDate() === 20, ns && ns.toDateString());

  console.log('key combos');
  const k1 = keys.parseCombo('Ctrl+Win+Right');
  check('Ctrl+Win+Right → 3 keys', k1.keys.length === 3 && k1.keys[0][0] === 0x11 && k1.keys[1][0] === 0x5b && k1.keys[2][0] === 0x27, k1);
  check('extended flag on arrows', k1.keys[2][1] === 1 || k1.keys[2][1] === true, k1.keys[2]);
  check('case and spaces tolerated', keys.parseCombo(' ctrl + shift + s ').keys.length === 3);
  check('media key', keys.parseCombo('VolumeUp').keys[0][0] === 0xaf);
  check('unknown key rejected', throws(() => keys.parseCombo('Ctrl+Banana')));
  check('three plain keys rejected', throws(() => keys.parseCombo('A+B+C')));

  console.log('pricing');
  const tbl = pricing.table();
  const po = pricing.priceFor('claude-opus-5-5-20260101[1m]', tbl);
  check('opus 5.5 price with date + [1m] suffix', po && po.in === 4 && po.out === 20 && po.cr === 0.2, po);
  const ps = pricing.priceFor('us.anthropic.claude-sonnet-4-5-20250929-v1:0', tbl);
  check('bedrock id → sonnet 4.5', ps && ps.in === 3 && Math.abs(ps.cw - 3.75) < 1e-9, ps);
  check('unknown model → null', pricing.priceFor('gpt-5.2-codex', tbl) === null);
  check('override table adds a model', pricing.priceFor('gpt-5.2-codex', pricing.table({ 'gpt-5.2-codex': { in: 1, out: 8 } })).out === 8);
  check('cost()', Math.abs(pricing.cost({ in: 1e6, out: 1e6, cw: 0, cr: 1e6 }, po) - 24.2) < 1e-9);

  console.log('token usage from local logs');
  const home = path.join(TMP, 'home');
  const now = Date.now();
  const exp = fx.writeSmall(home, now);
  const tbl2 = pricing.table();
  const mk = (Src, id, dir) => { const s = new Src(id, id, () => [dir]); return s; };
  const cutoff = now - 40 * 86400000;
  const cs = mk(usage.ClaudeSource, 'claude', path.join(home, '.claude', 'projects'));
  await cs.refresh(cutoff);
  const csum = usage.summarize(cs, tbl2, now);
  check('claude: dedupe by message id + request id, skip <synthetic> and junk', csum.today.msgs === exp.claude.msgs, csum.today);
  check('claude: token totals', csum.today.in === exp.claude.in && csum.today.out === exp.claude.out && csum.today.cw === exp.claude.cw && csum.today.cr === exp.claude.cr && csum.today.total === exp.claude.total, csum.today);
  const expectCost = (10 * 4 + 250 * 20 + 1000 * 5 + 5000 * 0.2 + 20 * 2 + 300 * 10 + 8000 * 0.1) / 1e6;
  check('claude: API-equivalent cost', Math.abs(csum.today.cost - expectCost) < 1e-4, [csum.today.cost, expectCost]);
  check('claude: project from cwd', csum.projects[0] && csum.projects[0].name === 'promptgate', csum.projects);
  check('claude: 5-hour block active', csum.block && csum.block.active === true && csum.block.total === exp.claude.total, csum.block);
  check('claude: 14 day buckets', csum.days.length === 14 && csum.days[13].total === exp.claude.total);
  const again = await cs.refresh(cutoff);
  check('claude: unchanged files are not re-read', again === false);
  fs.appendFileSync(path.join(home, '.claude', 'projects', '-work-promptgate', 'a.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date(exp.today + 120000).toISOString(), requestId: 'req_3', message: { id: 'msg_3', model: 'claude-haiku-5-5', usage: { input_tokens: 5, output_tokens: 5 } } }) + '\n');
  check('claude: appended line picked up', (await cs.refresh(cutoff)) === true && usage.summarize(cs, tbl2, now + 1000).today.msgs === 3);

  const xs = mk(usage.CodexSource, 'codex', path.join(home, '.codex', 'sessions'));
  await xs.refresh(cutoff);
  const xsum = usage.summarize(xs, tbl2, now);
  check('codex: deltas of running totals, repeats ignored', xsum.today.msgs === exp.codex.msgs && xsum.today.in === exp.codex.in && xsum.today.out === exp.codex.out && xsum.today.cr === exp.codex.cr, xsum.today);
  check('codex: model from turn_context, unpriced', xsum.models[0].name === 'gpt-5.2-codex' && xsum.today.priced === false, xsum.models);

  const gs = new usage.GeminiSource('gemini', 'Gemini', () => [path.join(home, '.gemini', 'tmp')]);
  await gs.refresh(cutoff);
  const gsum = usage.summarize(gs, tbl2, now);
  check('gemini: tokens per message (thoughts count as output)', gsum.today.msgs === exp.gemini.msgs && gsum.today.in === exp.gemini.in && gsum.today.out === exp.gemini.out && gsum.today.cr === exp.gemini.cr, gsum.today);

  const H = 3600000;
  const base = Math.floor(now / H) * H - 20 * H;
  const ev = (ts, tok) => ({ ts, in: 0, out: tok, cw: 0, cr: 0, c: 0 });
  const b = usage.blocks([ev(base, 100), ev(base + H, 100), ev(base + 7 * H, 50), ev(now - 60000, 30)], now);
  check('blocks: new window after 5 h, peak of earlier windows', b.active && b.total === 30 && b.maxPrev === 200 && b.count === 3 && b.pct === 15, b);
  check('blocks: none active when the last message is old', usage.blocks([ev(base, 10)], now).active === false);

  const tr = new usage.UsageTracker({ usage: { claudeDirs: [path.join(home, '.claude', 'projects')], codexDirs: [path.join(home, '.codex', 'sessions')], geminiDirs: [path.join(home, '.gemini', 'tmp')] } });
  await tr.refresh(true);
  check('tracker: three providers, totals add up', tr.summary.providers.length === 3 && tr.summary.totals.today === tr.summary.providers.reduce((a, p) => a + p.today.total, 0), tr.summary.totals);
  check('tracker: says web chats are not measured', /Web chat/.test(tr.summary.note));

  console.log('config validation');
  const def = C.defaults();
  check('defaults are valid and have 4 pages', def.pages.length === 4 && def.dock.length === 8);
  const ids = new Set(); let dup = false;
  for (const p of def.pages) for (const tl of p.tiles) { if (ids.has(tl.id)) dup = true; ids.add(tl.id); }
  check('default tile ids are unique', !dup);
  const bad = (mut) => { const c = JSON.parse(JSON.stringify(def)); mut(c); return c; };
  check('javascript: URL rejected', throws(() => C.normalize(bad((c) => { c.pages[0].tiles[0].action = { type: 'url', url: 'javascript:alert(1)' }; }))));
  check('unknown action type rejected', throws(() => C.normalize(bad((c) => { c.pages[0].tiles[0].action = { type: 'shell', cmd: 'rm' }; }))));
  check('invalid key combo rejected', throws(() => C.normalize(bad((c) => { c.pages[0].tiles[0].action = { type: 'keys', keys: 'Ctrl+Nope' }; }))));
  check('invalid context regex rejected', throws(() => C.normalize(bad((c) => { c.contexts[0].match.process = '(('; }))));
  const fixed = C.normalize(bad((c) => { c.pages[0].tiles[0].color = 'neon'; c.pages[0].tiles[1].id = ''; c.pages[0].tiles[2].id = c.pages[0].tiles[3].id; }));
  check('unknown colour falls back, missing/duplicate ids regenerated', C.COLORS.includes(fixed.pages[0].tiles[0].color) && fixed.pages[0].tiles[1].id && fixed.pages[0].tiles[2].id !== fixed.pages[0].tiles[3].id, fixed.pages[0].tiles.slice(0, 4).map((x) => x.id + ':' + x.color));
  const seed = path.join(ROOT, 'deck', 'my-config.json');
  if (fs.existsSync(seed)) check('personal my-config.json is valid', !throws(() => C.normalize(JSON.parse(fs.readFileSync(seed, 'utf8')))));
  const saved = C.save(def);
  const k = C.key();
  check('save + key: files written, key stable', fs.existsSync(C.FILES.config) && k === C.key() && /^[A-Za-z0-9_-]{16,}$/.test(k) && saved.pages.length === 4);
  C.save(Object.assign({}, def, { title: 'X' }));
  check('save keeps the previous version as backup', JSON.parse(fs.readFileSync(C.FILES.backup, 'utf8')).title === def.title);

  console.log('actions (dry run)');
  const ag = new DryAgent();
  const cfg = JSON.parse(JSON.stringify(def));
  for (const n of Object.keys(cfg.targets)) cfg.targets[n].openWait = 0;
  const ctx = { agent: ag, cfg };
  const last = () => ag.calls[ag.calls.length - 1];
  let r = await actions.run({ type: 'url', url: 'https://mail.google.com' }, ctx);
  check('url → open', r.ok && last().op === 'open' && last().target === 'https://mail.google.com');
  r = await actions.run({ type: 'keys', keys: 'Win+Shift+S' }, ctx);
  check('keys → keys op with 3 virtual keys', r.ok && last().op === 'keys' && last().keys.length === 3);
  r = await actions.run({ type: 'system', cmd: 'lock' }, ctx);
  check('system lock → lock op', r.ok && last().op === 'lock');
  ag.clip = '';
  r = await actions.run({ type: 'text', text: 'Tóm tắt: {clipboard}' }, ctx);
  check('empty clipboard → friendly error, nothing pasted', !r.ok && /Clipboard/.test(r.message) && last().op === 'clip');
  ag.clip = 'Doanh thu tháng 11';
  r = await actions.run({ type: 'ai', target: 'claude', text: 'Tóm tắt: {clipboard} ({date})', send: true }, ctx);
  const pasted = ag.calls.filter((c) => c.op === 'paste').pop();
  check('ai: expands vars, opens the target, pastes and sends', r.ok && pasted && /^Tóm tắt: Doanh thu tháng 11 \(\d\d\/\d\d\/\d{4}\)$/.test(pasted.text) && pasted.enter === true && ag.calls.some((c) => c.op === 'open' && /claude\.ai/.test(c.target)), pasted);
  r = await actions.run({ type: 'multi', delay: 0, steps: [{ type: 'keys', keys: 'Win+D' }, { type: 'media', key: 'mute' }] }, ctx);
  check('multi: runs every step', r.ok && /2 bước/.test(r.message));
  r = await actions.run({ type: 'prompt', target: 'claude', template: 'x' }, ctx);
  check('prompt/page actions are handled on the tablet', r.ok && r.client === true);

  console.log('icon');
  const ic = png.icon(64, false);
  check('icon is a PNG', ic.slice(1, 4).toString() === 'PNG' && ic.readUInt32BE(16) === 64);

  console.log('server end to end');
  await serverTests(home);

  if (process.platform === 'win32') {
    console.log('windows agent');
    await agentTest();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

function req(port, method, p, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const body = opts.body ? Buffer.from(JSON.stringify(opts.body)) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({}, opts.key ? { 'x-deck-key': opts.key } : {}, body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}) }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch (_) { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, json: j, buf });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

async function serverTests(home) {
  const dh = path.join(TMP, 'server-home');
  const port = 17000 + Math.floor(Math.random() * 2000);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_NO_ADB: '1', DECK_PORT: String(port) });
  const srv = spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { out += d; });
  try {
    for (let i = 0; i < 50 && !/127|localhost/.test(out); i++) await new Promise((r) => setTimeout(r, 100));
    const key = fs.readFileSync(path.join(dh, 'key.txt'), 'utf8').trim();
    const ping = await req(port, 'GET', '/api/ping');
    check('ping needs no key', ping.status === 200 && ping.json.app === 'promptgate-deck');
    check('state without key → 401', (await req(port, 'GET', '/api/state')).status === 401);
    check('state with a wrong key → 401', (await req(port, 'GET', '/api/state', { key: 'x'.repeat(key.length) })).status === 401);
    const st = await req(port, 'GET', '/api/state', { key });
    check('state with key → config + usage', st.status === 200 && st.json.config.pages.length >= 1 && st.json.status.agent.kind === 'dry-run');
    const run = await req(port, 'POST', '/api/run', { key, body: { id: 'gmail' } });
    check('run a tile', run.status === 200 && run.json.ok === true, run.json);
    check('run an unknown tile → 404', (await req(port, 'POST', '/api/run', { key, body: { id: 'nope' } })).status === 404);
    const c = st.json.config;
    c.pages[0].tiles[0].action = { type: 'url', url: 'javascript:alert(1)' };
    const badPut = await req(port, 'PUT', '/api/config', { key, body: { config: c } });
    check('unsafe config rejected with a message', badPut.status === 400 && /an toàn|không hợp lệ|không hỗ trợ|địa chỉ/i.test(badPut.json.message), badPut.json);
    c.pages[0].tiles[0].action = { type: 'url', url: 'https://example.com' };
    c.title = 'Bàn test';
    const okPut = await req(port, 'PUT', '/api/config', { key, body: { config: c } });
    check('valid config saved', okPut.status === 200 && okPut.json.config.title === 'Bàn test');
    const bk = await req(port, 'GET', '/api/config/backup', { key });
    check('backup holds the previous config', bk.status === 200 && bk.json.config.title !== 'Bàn test');
    const sc = await req(port, 'POST', '/api/score', { key, body: { text: 'Viết email xin nghỉ phép 2 ngày gửi sếp, giọng lịch sự, dưới 120 từ, tiếng Việt' } });
    check('prompt score from the PromptGate engine', sc.status === 200 && sc.json.ok === true && sc.json.score >= 75 && Array.isArray(sc.json.versions), sc.json);
    const us = await req(port, 'GET', '/api/usage?force=1', { key });
    check('usage endpoint reads the fixture logs', us.status === 200 && us.json.totals.today > 0, us.json && us.json.totals);
    const page = await req(port, 'GET', '/');
    check('tablet page served', page.status === 200 && /PromptGate Deck/.test(page.buf.toString()));
    const icon = await req(port, 'GET', '/icon-192.png');
    check('generated icon served', icon.status === 200 && icon.headers['content-type'] === 'image/png');
    const trav = await req(port, 'GET', '/..%2f..%2fserver.js');
    check('path traversal blocked', trav.status === 403 || trav.status === 404);
    const sse = await new Promise((resolve) => {
      const r = http.get({ host: '127.0.0.1', port, path: '/api/events?k=' + key }, (res) => {
        let s = '';
        res.on('data', (d) => { s += d; if (/event: state/.test(s)) { r.destroy(); resolve({ status: res.statusCode, s }); } });
      });
      r.on('error', () => resolve({ status: 0, s: '' }));
      setTimeout(() => { r.destroy(); resolve({ status: -1, s: '' }); }, 4000);
    });
    check('live events stream starts with the state', sse.status === 200 && /"config"/.test(sse.s));
  } finally {
    srv.kill();
  }
}

async function agentTest() {
  const { WinAgent } = require(path.join(ROOT, 'deck', 'lib', 'agent.js'));
  const ag = new WinAgent(() => {});
  try {
    ag.start();
    const r = await ag.call('ping', {}, 30000);
    check('PowerShell agent compiles and answers', r && r.ok === true, r);
    const fg = await ag.call('fg', {}, 10000);
    check('agent reports the foreground window', fg && fg.ok === true && typeof fg.process === 'string', fg);
    const w = await ag.call('windows', {}, 10000);
    check('agent lists windows', w && w.ok === true && Array.isArray(w.windows), w);
  } catch (e) {
    check('PowerShell agent compiles and answers', false, e.message);
  } finally { ag.stop(); }
}
