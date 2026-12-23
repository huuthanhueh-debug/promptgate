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

// The quick checks always run. `--part=adb` `--part=adb-link` (or adb-heal, adb-boot, adb-app, server, tiles, restart, agent, winscripts) runs one of the slow parts, so
// they can run side by side; without it everything runs.
const PART = (process.argv.find((a) => a.startsWith('--part=')) || '').slice(7);
const part = (name) => !PART || PART === name;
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
  check('Opus 5.6 and Sonnet 5.6 have their own prices, not those of Opus 5 and Sonnet 5', pricing.priceFor('claude-opus-5-6', tbl).in === 4 && pricing.priceFor('claude-opus-5-6', tbl).cr === 0.2 && pricing.priceFor('claude-sonnet-5-6', tbl).cr === 0.1);
  const ph = pricing.priceFor('claude-haiku-5-5', tbl);
  check('Haiku 5.5: a prompt over 100,000 tokens costs five times as much', Math.abs(pricing.cost({ in: 1e5, out: 0, cw: 0, cr: 0 }, ph) - 0.01) < 1e-9 && Math.abs(pricing.cost({ in: 2e5, out: 1e5, cw: 0, cr: 0 }, ph) - 0.35) < 1e-9);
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
  check('defaults are valid and have 5 pages', def.pages.length === 5 && def.dock.length === 8);
  const ids = new Set(); let dup = false;
  for (const p of def.pages) for (const tl of p.tiles) { if (ids.has(tl.id)) dup = true; ids.add(tl.id); }
  check('default tile ids are unique', !dup);
  const bad = (mut) => { const c = JSON.parse(JSON.stringify(def)); mut(c); return c; };
  check('own port 7790; 7788 is left to the office widget, older configs move off it', def.port === 7790 && C.normalize(bad((c) => { c.port = 7788; })).port === 7790 && C.normalize(bad((c) => { c.port = 7791; })).port === 7791 && C.normalize(bad((c) => { c.port = 80; })).port === 7790);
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
  check('save + key: files written, key stable', fs.existsSync(C.FILES.config) && k === C.key() && /^[A-Za-z0-9_-]{16,}$/.test(k) && saved.pages.length === 5);
  C.save(Object.assign({}, def, { title: 'X' }));
  check('save keeps the previous version as backup', JSON.parse(fs.readFileSync(C.FILES.backup, 'utf8')).title === def.title);

  console.log('actions (dry run)');
  const ag = new DryAgent();
  const cfg = JSON.parse(JSON.stringify(def));
  for (const n of Object.keys(cfg.targets)) cfg.targets[n].openWait = 0;
  const ctx = { agent: ag, cfg };
  const last = () => ag.calls[ag.calls.length - 1];
  let r = await actions.run({ type: 'url', url: 'https://mail.google.com' }, ctx);
  check('url → launch', r.ok && last().op === 'launch' && last().target === 'https://mail.google.com');
  r = await actions.run({ type: 'app', path: 'excel.exe', focus: { process: '^EXCEL$' } }, Object.assign({ label: 'Excel' }, ctx));
  check('app → one launch call carrying its focus pattern', r.ok && last().op === 'launch' && last().focus.process === '^EXCEL$' && /Excel/.test(r.message), r);
  r = await actions.run({ type: 'folder', path: 'D:\\Work' }, ctx);
  check('folder → explorer, watched as explorer', r.ok && last().op === 'launch' && last().target === 'explorer.exe' && last().hint === '^explorer$');
  const af = actions.appFocus;
  check('a program tile with only a title also matches its process (not Chrome or Outlook)', af('%LOCALAPPDATA%\\AnthropicClaude\\claude.exe', { title: 'Claude' }).process === '^claude$' && af('%LOCALAPPDATA%\\AnthropicClaude\\claude.exe', { title: 'Claude' }).title === 'Claude');
  check('web tile and explicit process patterns are left as set', af('https://claude.ai/new', { title: 'Claude' }).process === undefined && af('excel.exe', { process: '^EXCEL$' }).process === '^EXCEL$');
  check('file names with regex characters are escaped', af('C:\\a+b\\x.exe', { title: 'x' }).process === '^x$');
  check('launch message: focused window', actions.launchMessage({ found: true, focused: true, process: 'EXCEL' }, 'Excel').message === 'Đã chuyển sang Excel');
  check('launch message: Windows refused focus → not ok', actions.launchMessage({ found: true, focused: false }, 'Excel').ok === false);
  check('launch message: PC locked', /khóa/.test(actions.launchMessage({ found: false, opened: true, locked: true }, 'Zalo').message));
  const nf = { calls: [], async call() { throw new Error('NOT_FOUND: C:\\x.exe'); } };
  r = await actions.run({ type: 'app', path: 'C:\\x.exe' }, { agent: nf, cfg }).catch((e) => ({ ok: false, message: e.message }));
  check('missing program → Vietnamese hint to fix the path', !r.ok && /Không tìm thấy/.test(r.message), r);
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
  check('ai: expands vars, opens the target, pastes and sends', r.ok && pasted && /^Tóm tắt: Doanh thu tháng 11 \(\d\d\/\d\d\/\d{4}\)$/.test(pasted.text) && pasted.enter === true && ag.calls.some((c) => c.op === 'launch' && /claude\.ai/.test(c.target) && c.focus && c.focus.title), pasted);
  const nPaste = () => ag.calls.filter((c) => c.op === 'paste').length;
  let before = nPaste();
  r = await actions.run({ type: 'ai', target: 'claude-cowork', text: 'Tóm tắt: {clipboard} & 100%', send: false }, ctx);
  check('Cowork: the prompt travels in the address, nothing is typed', r.ok && last().op === 'launch' && last().target === 'claude://cowork/new?q=' + encodeURIComponent('Tóm tắt: Doanh thu tháng 11 & 100%') && nPaste() === before, last());
  const shortWait = JSON.parse(JSON.stringify(cfg)); shortWait.targets['claude-code'].openWait = 1;
  r = await actions.sendToAi('claude-code', 'ă'.repeat(1500), false, { agent: ag, cfg: shortWait });
  check('a prompt too long for an address is pasted instead', r.ok && last().op === 'paste' && last().text.length === 1500 && nPaste() === before + 1);
  const moved = { calls: [], async call(op, a) { this.calls.push(a); if (/AnthropicClaude/.test(a.target)) throw new Error('NOT_FOUND: ' + a.target); return { ok: true, found: false, opened: true }; } };
  r = await actions.run({ type: 'app', path: '%LOCALAPPDATA%\\AnthropicClaude\\claude.exe', focus: { process: '^claude$' } }, { agent: moved, cfg, label: 'Claude Desktop' });
  check('a saved button with the old Claude Desktop path opens the new app', r.ok && moved.calls.length === 2 && moved.calls[1].target === 'claude://claude.ai/new', moved.calls);
  r = await actions.run({ type: 'multi', delay: 0, steps: [{ type: 'keys', keys: 'Win+D' }, { type: 'media', key: 'mute' }] }, ctx);
  check('multi: runs every step', r.ok && /2 bước/.test(r.message));
  r = await actions.run({ type: 'prompt', target: 'claude', template: 'x' }, ctx);
  check('prompt/page actions are handled on the tablet', r.ok && r.client === true);

  console.log('icon');
  const ic = png.icon(64, false);
  check('icon is a PNG', ic.slice(1, 4).toString() === 'PNG' && ic.readUInt32BE(16) === 64);

  if (process.platform !== 'win32' && (!PART || PART.startsWith('adb'))) {
    console.log('usb link (fake adb)');
    await adbTests();
  }

  if (part('server')) {
    console.log('server end to end');
    await serverTests(home);
    await busyPortTest(home);
    await logonRaceTest(home);
  }
  if (part('tiles')) { console.log('home screen tiles'); await homeTilesTest(home); }
  if (process.platform !== 'win32' && part('restart')) { console.log('restart: PC comes back, tablet still plugged in'); await restartTest(home); }

  if (process.platform === 'win32' && part('agent')) {
    console.log('windows agent');
    await agentTest();
  }
  if (process.platform === 'win32' && part('winscripts')) { console.log('windows scripts'); await winScriptsTest(home); }

  console.log(`\n${pass} passed, ${fail} failed`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

function req(port, method, p, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const body = opts.body ? Buffer.from(JSON.stringify(opts.body)) : null;
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({}, opts.headers || {}, opts.key ? { 'x-deck-key': opts.key } : {}, body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}) }, (res) => {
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

// Another program already holds the port: the deck must move up to the next free one, say where it
// is (port.txt) and leave the other program alone. A second deck start must not start a third.
async function busyPortTest(home) {
  const dh = path.join(TMP, 'busy-home');
  const base = 19000 + Math.floor(Math.random() * 800);
  const other = require('http').createServer((q, r) => { r.writeHead(404); r.end('not the deck'); });
  await new Promise((r) => other.listen(base, '127.0.0.1', r));
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_NO_ADB: '1', DECK_PORT: String(base) });
  const run = () => { const c = spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] }); c.out = ''; c.stdout.on('data', (d) => { c.out += d; }); c.stderr.on('data', (d) => { c.out += d; }); return c; };
  const a = run();
  let b = null;
  try {
    const portFile = path.join(dh, 'port.txt');
    for (let i = 0; i < 60 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
    const used = fs.existsSync(portFile) ? Number(fs.readFileSync(portFile, 'utf8')) : 0;
    const ping = used ? await req(used, 'GET', '/api/ping') : { status: 0, json: null };
    check('port held by another program → deck moves to the next free port', used === base + 1 && ping.status === 200 && ping.json.app === 'promptgate-deck', { used, base });
    const log = fs.existsSync(path.join(dh, 'deck.log')) ? fs.readFileSync(path.join(dh, 'deck.log'), 'utf8') : '';
    check('the move is logged', /held by another program, trying/.test(log), log);
    check('--url prints the port really in use', /localhost:(\d+)\//.exec(require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'deck', 'server.js'), '--url'], { env: Object.assign({}, env, { DECK_PORT: '' }) }).toString())[1] == String(used));
    b = run(); // a second start while ours runs: it must see the first deck and exit
    const code = await new Promise((r) => { const t = setTimeout(() => r('still running'), 5000); b.on('exit', (c) => { clearTimeout(t); r(c); }); });
    check('second start finds the running deck and exits quietly', code === 0 && /đang chạy sẵn/.test(b.out), { code, out: b.out });
  } finally {
    a.kill(); if (b) b.kill(); other.close();
  }
}

async function serverTests(home) {
  const dh = path.join(TMP, 'server-home');
  const port = 17000 + Math.floor(Math.random() * 2000);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_NO_ADB: '1', DECK_PORT: String(port), DECK_HB_MS: '300' });
  const srv = spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  srv.stdout.on('data', (d) => { out += d; });
  srv.stderr.on('data', (d) => { out += d; });
  try {
    for (let i = 0; i < 50 && !/127|localhost/.test(out); i++) await new Promise((r) => setTimeout(r, 100));
    const key = fs.readFileSync(path.join(dh, 'key.txt'), 'utf8').trim();
    const ping = await req(port, 'GET', '/api/ping', { headers: { Connection: 'keep-alive' } }); // Node 18's client says "close" by default
    check('ping needs no key', ping.status === 200 && ping.json.app === 'promptgate-deck' && ping.json.t > 0);
    const hz = await req(port, 'GET', '/api/health');
    check('/api/health answers without a key and shows nothing private', hz.status === 200 && hz.json.app === 'promptgate-deck' && typeof hz.json.uptimeS === 'number' && hz.json.tablet && hz.json.tablet.connected === false && !/serial|key|[A-Z]:\\\\|\/home\//i.test(JSON.stringify(hz.json)), hz.json);
    const sseHb = await new Promise((resolve) => {
      const r = require('http').get({ host: '127.0.0.1', port, path: '/api/events?k=' + key, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; SM-T220) AppleWebKit wv' } }, (res) => {
        let buf = ''; res.on('data', (d) => { buf += d; });
        setTimeout(async () => { const mid = (await req(port, 'GET', '/api/health')).json; r.destroy(); resolve({ buf, mid }); }, 1500);
      });
    });
    check('the stream carries a heartbeat the page can watch', (sseHb.buf.match(/event: hb/g) || []).length >= 2, sseHb.buf.slice(0, 160));
    check('health shows the tablet while its page streams', sseHb.mid.tablet.connected === true && sseHb.mid.tablet.clients === 1, sseHb.mid);
    await new Promise((r) => setTimeout(r, 400));
    check('health shows it gone when the page leaves', (await req(port, 'GET', '/api/health')).json.tablet.connected === false);
    check('idle connections stay open for the tablet (keep-alive)', /timeout=(\d+)/.test(ping.headers['keep-alive'] || '') && Number(/timeout=(\d+)/.exec(ping.headers['keep-alive'])[1]) >= 300, ping.headers['keep-alive']);
    check('state without key → 401', (await req(port, 'GET', '/api/state')).status === 401);
    check('state with a wrong key → 401', (await req(port, 'GET', '/api/state', { key: 'x'.repeat(key.length) })).status === 401);
    const st = await req(port, 'GET', '/api/state', { key });
    check('state with key → config + usage', st.status === 200 && st.json.config.pages.length >= 1 && st.json.status.agent.kind === 'dry-run');
    const run = await req(port, 'POST', '/api/run', { key, body: { id: 'gmail' } });
    check('run a tile, reports how long the PC took', run.status === 200 && run.json.ok === true && typeof run.json.ms === 'number', run.json);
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
    // Light on a weak tablet: the first screen never waits for another site, fonts come from the PC.
    const html = page.buf.toString();
    check('tablet page loads nothing from other sites', !/(?:href|src)="https?:\/\//i.test(html), (html.match(/(?:href|src)="https?:[^"]+/gi) || []).join(' '));
    const css = (await req(port, 'GET', '/app.css')).buf.toString();
    const fonts = [...css.matchAll(/url\((\/fonts\/[^)]+\.woff2)\)/g)].map((m) => m[1]);
    const swJs = (await req(port, 'GET', '/sw.js')).buf.toString();
    let fontsOk = fonts.length >= 4;
    for (const f of fonts) {
      const r = await req(port, 'GET', f);
      if (r.status !== 200 || r.headers['content-type'] !== 'font/woff2' || !/max-age=\d{6,}/.test(r.headers['cache-control'] || '')) fontsOk = false;
      if (!swJs.includes(f.replace(/^\/fonts\/be-vietnam-pro-|\.woff2$/g, ''))) fontsOk = false;
    }
    check('fonts served from the PC, cached, and kept offline by the service worker', fontsOk, fonts);
    check('font licence shipped with the fonts', (await req(port, 'GET', '/fonts/OFL.txt')).status === 200);
    const appJs = (await req(port, 'GET', '/app.js')).buf.toString();
    check('lite mode for weak tablets (auto, on, off)', /deviceMemory/.test(appJs) && /deck\.lite/.test(appJs) && /\.lite \.tile::before \{ display: none; \}/.test(css));
    check('page replaces a silent or closed stream (heartbeat watchdog), cache bumped', /STALE_MS/.test(appJs) && /on\('hb'/.test(appJs) && /readyState === 2/.test(appJs) && /deck-shell-v4/.test(swJs));
    const dc = fs.readFileSync(path.join(ROOT, 'deck', 'android', 'src', 'com', 'promptgate', 'deck', 'DeckClient.java'), 'utf8');
    check('app waits on HTTP errors and recovers from a killed web view', /onReceivedHttpError/.test(dc) && /onRenderProcessGone/.test(dc) && !/new Runnable/.test(dc));
    const AND = path.join(ROOT, 'deck', 'android');
    const ma = fs.readFileSync(path.join(AND, 'src', 'com', 'promptgate', 'deck', 'MainActivity.java'), 'utf8');
    const mf = fs.readFileSync(path.join(AND, 'AndroidManifest.xml'), 'utf8');
    const jsrc = [ma, dc, fs.readFileSync(path.join(AND, 'src', 'com', 'promptgate', 'deck', 'Guard.java'), 'utf8')];
    check('Back no longer leaves on one press (twice within 2 s does)', /Guard\.leaveOnBack/.test(ma) && !/onBackPressed\(\)\s*\{\s*moveTaskToBack/.test(ma));
    check('a killed web view is swapped in place, the activity is never recreated', /renderGone\(\)/.test(dc) && !jsrc.some((x) => /recreate\(\)/.test(x.replace(/\/\/.*$/gm, ''))) && /rebuildWeb\(\)/.test(ma));
    check('web view keeps foreground importance and the page pauses only when stopped', /setRendererPriorityPolicy\(WebView\.RENDERER_PRIORITY_IMPORTANT, false\)/.test(ma) && /onStop\(\)[^\n]*web\.onPause/.test(ma) && !/onPause\(\)\s*\{[^}]*web\.onPause/.test(ma));
    check('edge swipes are left to the deck where Android allows', /setSystemGestureExclusionRects/.test(ma) && /SDK_INT < 29/.test(ma));
    check('manifest: Safe Browsing off, dark window, more config changes handled, task state kept', /EnableSafeBrowsing"[^>]*value="false"/.test(mf) && /@style\/DeckTheme/.test(mf) && /navigation\|touchscreen/.test(mf) && /alwaysRetainTaskState="true"/.test(mf) && /windowBackground/.test(fs.readFileSync(path.join(AND, 'res', 'values', 'styles.xml'), 'utf8')));
    check('no inner, anonymous or lambda classes in the app (d8 cannot take them)', !jsrc.some((x) => /new\s+[\w.]+(<[^>]*>)?\([^)]*\)\s*\{/.test(x) || /->/.test(x.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''))));
    const code = Number(/versionCode="(\d+)"/.exec(mf)[1]);
    check('the version the PC installs matches the manifest', Number(fs.readFileSync(path.join(ROOT, 'deck', 'app', 'version.txt'), 'utf8').trim()) === code && code >= 3, code);
    check('the PC tells the watcher when the last tablet page leaves', /res\.tablet && adb\) adb\.nudge\(\)/.test(fs.readFileSync(path.join(ROOT, 'deck', 'server.js'), 'utf8')));
    const lk = fs.readFileSync(path.join(AND, 'src', 'com', 'promptgate', 'deck', 'Link.java'), 'utf8');
    check('the app notes "debugging is off" on disk before switching it off, and undoes it at its next start', lk.indexOf('putBoolean(FLAG, true).commit()') > 0 && lk.indexOf('putBoolean(FLAG, true).commit()') < lk.indexOf('ADB, 0)') && /while \(!stop\) \{\s*\/\/[^\n]*\n\s*if \(prefs\.getBoolean\(FLAG, false\)\) on\(\);/.test(lk));
    jsrc.push(lk);
    check('no inner, anonymous or lambda classes in Link.java either', !/new\s+[\w.]+(<[^>]*>)?\([^)]*\)\s*\{/.test(lk) && !/->/.test(lk));
    javaChecks(AND);
    check('no looping animation in lite mode', /\.lite \.editing \.tile:not\(\.ghost\) \{ animation: none;/.test(css) && /\.lite \.conn\.bad \.dot \{ animation: none; \}/.test(css));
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
    check('events stream asks for a quick reconnect', /^retry: (\d+)/.test(sse.s) && Number(/^retry: (\d+)/.exec(sse.s)[1]) <= 1000);
  } finally {
    srv.kill();
  }
}

// A stand-in adb that logs its arguments and reports one plugged-in tablet. POSIX only (shebang).
async function adbTests() {
  const { AdbWatcher } = require(path.join(ROOT, 'deck', 'lib', 'adb.js'));
  const dir = path.join(TMP, 'fake-adb');
  fs.mkdirSync(dir, { recursive: true });
  const fake = path.join(dir, 'adb');
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs');
const a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_ADB_LOG, a.join(' ') + '\\n');
const stateFile = process.env.FAKE_ADB_STATE;
const state = () => { try { return fs.readFileSync(stateFile, 'utf8').trim() || 'device'; } catch (_) { return 'device'; } };
const setState = (s) => { if (stateFile) fs.writeFileSync(stateFile, s); };
if (a[0] === 'devices' && state() === 'absent') console.log('List of devices attached\\n');
else if (a[0] === 'devices' && state() === 'hung') { console.error('error: cannot connect to daemon'); process.exitCode = 1; }
else if (a[0] === 'devices') console.log('List of devices attached\\nR9TAB123 ' + state() + ' usb:1-1 product:gta7lite model:SM_T225 device:gta7lite transport_id:3\\n');
else if (a[0] === 'reconnect') { if (process.env.FAKE_ADB_HEAL === 'reconnect') setState('device'); }
else if (a[0] === 'kill-server') { if (process.env.FAKE_ADB_HEAL === 'kill') setState('device'); }
else if (a.includes('pidof')) { if (process.env.FAKE_ADB_PID) console.log(process.env.FAKE_ADB_PID); else process.exit(1); }
else if (a.some((x) => x.includes('ResumedActivity'))) console.log('  mResumedActivity: ActivityRecord{1a2b u0 ' + (process.env.FAKE_ADB_TOP || 'com.sec.android.app.launcher/.Home') + ' t7}');
else if (a.includes('exit-info')) { if (process.env.FAKE_ADB_EXIT) console.log('  ApplicationExitInfo #0:\\n    timestamp=2026-12-09 10:01:02.345 pid=4321 realUid=10234\\n    process=com.promptgate.deck reason=' + process.env.FAKE_ADB_EXIT + ' (X) subreason=0 status=0'); }
else if (a.includes('dumpsys')) console.log('    versionCode=' + (process.env.FAKE_ADB_VERSION || '1') + ' minSdk=24 targetSdk=34');
else if (a.includes('install')) console.log('Success');
else if (a[0] === 'track-devices') { process.stdout.write('0000'); setInterval(() => {}, 1000); }
else if (a.includes('pm') && a.includes('path')) { if (process.env.FAKE_ADB_APP) console.log('package:/data/app/com.promptgate.deck/base.apk'); else process.exit(1); }
else if (a.includes('--list')) console.log('UsbFfs tcp:' + process.env.FAKE_ADB_PORT + ' tcp:' + process.env.FAKE_ADB_PORT);
`);
  fs.chmodSync(fake, 0o755);
  const cfg = () => ({ adbPath: fake, keepAwake: true, autoOpenOnConnect: true, keepOpen: true, keepAuthorized: true, browserPackage: 'com.android.chrome' });
  const runOne = async (name, online) => {
    const logFile = path.join(dir, name + '.log');
    fs.writeFileSync(logFile, '');
    process.env.FAKE_ADB_LOG = logFile; process.env.FAKE_ADB_PORT = '7788';
    const w = new AdbWatcher({ port: 7788, key: 'k123', cfg, log: () => {}, tabletOnline: () => online });
    w.start();
    await new Promise((r) => setTimeout(r, 2600));
    w.stop();
    return { log: fs.readFileSync(logFile, 'utf8'), status: w.status() };
  };
  if (part('adb-link')) {
  const a = await runOne('fresh', false);
  check('tablet found, port mapped, screen kept on', /reverse tcp:7788 tcp:7788/.test(a.log) && /svc power stayon usb/.test(a.log) && a.status.devices[0] && a.status.devices[0].ready && a.status.devices[0].model === 'SM T225', a);
  check('no deck page on the tablet → opened once in Chrome, reusing its tab', (a.log.match(/am start/g) || []).length === 1 && /application_id promptgate-deck/.test(a.log) && /-p com\.android\.chrome/.test(a.log), a.log);
  check('plug and unplug are watched live (track-devices)', /^track-devices$/m.test(a.log), a.log);
  process.env.FAKE_ADB_APP = '1';
  const app = await runOne('app', false);
  delete process.env.FAKE_ADB_APP;
  check('Deck app installed on the tablet → started instead of the browser', /am start -n com\.promptgate\.deck\/\.MainActivity -a android\.intent\.action\.VIEW -d 'http:\/\/localhost:7788\/\?k=k123'/.test(app.log) && !/com\.android\.chrome/.test(app.log), app.log);
  const b = await runOne('reconnect', true);
  check('deck page reconnects by itself → no extra browser tab', /reverse tcp:7788/.test(b.log) && !/am start/.test(b.log), b.log);
  check('USB debugging approval kept from expiring (adb authorization timeout off)', /settings put global adb_allowed_connection_time 0/.test(a.log), a.log);

  // Cable stays in but the tablet lost the page (app closed, tablet restarted): open it again.
  const runKeep = async (name, over) => {
    const logFile = path.join(dir, name + '.log');
    fs.writeFileSync(logFile, '');
    process.env.FAKE_ADB_LOG = logFile; process.env.FAKE_ADB_PORT = '7788';
    const w = new AdbWatcher({ port: 7788, key: 'k123', cfg: () => Object.assign(cfg(), over), log: () => {}, tabletOnline: () => false, pollMs: 400, keepGraceMs: 300, keepEveryMs: 600 });
    w.start();
    await new Promise((r) => setTimeout(r, 3800));
    w.stop();
    return fs.readFileSync(logFile, 'utf8');
  };
  const kept = await runKeep('keep', {});
  check('no deck page on the tablet while the cable is in → opened again', (kept.match(/am start/g) || []).length >= 2, kept);
  const notKept = await runKeep('nokeep', { keepOpen: false, keepAuthorized: false });
  check('keepOpen off → opened only on plug-in; keepAuthorized off → setting untouched', (notKept.match(/am start/g) || []).length === 1 && !/adb_allowed_connection_time/.test(notKept), notKept);

  }

  // Zero-touch recovery: the things that used to need a re-plug or a restart.
  const scenario = async (name, { env = {}, over = {}, opts = {}, ms = 3500, online = false, hook } = {}) => {
    const logFile = path.join(dir, name + '.log');
    fs.writeFileSync(logFile, '');
    const stateFile = path.join(dir, name + '.state');
    try { fs.unlinkSync(stateFile); } catch (_) { /* none yet */ }
    const saved = {};
    const set = Object.assign({ FAKE_ADB_LOG: logFile, FAKE_ADB_PORT: '7788', FAKE_ADB_STATE: stateFile }, env);
    for (const k of Object.keys(set)) { saved[k] = process.env[k]; process.env[k] = set[k]; }
    if (env.INITIAL_STATE) fs.writeFileSync(stateFile, env.INITIAL_STATE);
    const logs = [];
    const w = new AdbWatcher(Object.assign({ port: 7788, key: 'k123', cfg: () => Object.assign(cfg(), over), log: (m) => logs.push(m), tabletOnline: () => online, pollMs: 300, healAfterMs: 300 }, opts));
    w.start();
    if (hook) await hook(w);
    await new Promise((r) => setTimeout(r, ms));
    w.stop();
    for (const k of Object.keys(set)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    await new Promise((r) => setTimeout(r, 150)); // let calls already in flight finish before the next scenario
    return { log: fs.readFileSync(logFile, 'utf8'), logs, status: w.status() };
  };
  if (part('adb-heal')) {
  const off1 = await scenario('offline1', { env: { INITIAL_STATE: 'offline', FAKE_ADB_HEAL: 'reconnect' } });
  check('tablet offline (after PC sleep) → `adb reconnect`, then mapped and opened, no re-plug', /^reconnect offline$/m.test(off1.log) && /reverse tcp:7788/.test(off1.log) && /am start/.test(off1.log) && off1.status.devices[0].ready === true, off1.log);
  const off2 = await scenario('offline2', { env: { INITIAL_STATE: 'offline', FAKE_ADB_HEAL: 'kill' }, ms: 4500 });
  check('reconnect not enough → adb server restarted, tablet comes back', /^kill-server$/m.test(off2.log) && /^start-server$/m.test(off2.log) && off2.status.devices[0].ready === true, off2.log);
  const unauth = await scenario('unauth', { env: { INITIAL_STATE: 'unauthorized' }, ms: 1800 });
  check('unauthorized tablet → nothing forced, reported once for the person to tap Allow', !/kill-server|reconnect/.test(unauth.log) && unauth.logs.filter((m) => /not allowed this PC/.test(m)).length === 1 && unauth.status.devices[0].state === 'unauthorized', unauth);
  const slept = await scenario('slept', { ms: 2600, hook: async (w) => { await new Promise((r) => setTimeout(r, 900)); w.lastTick = Date.now() - 120000; } });
  check('PC slept (timer gap) → port mapped again and deck reopened', (slept.log.match(/reverse tcp:7788 tcp:7788/g) || []).length >= 2 && slept.logs.some((m) => /resumed after/.test(m)), slept);

  }

  if (part('adb-boot')) {
  // The case that used to need the plug pulled: adb runs, the cable is in, the list is empty.
  const mkHome = (name, seen) => { const h = path.join(dir, name); fs.mkdirSync(h, { recursive: true }); if (seen) fs.writeFileSync(path.join(h, 'tablet-seen.txt'), 'yes'); return h; };
  const quick = { absentMs: [500, 700, 900] };
  const abs1 = await scenario('absent', { env: { INITIAL_STATE: 'absent', FAKE_ADB_HEAL: 'kill' }, opts: Object.assign({ home: mkHome('h1', true) }, quick), ms: 4500 });
  check('tablet missing from the list → fresh adb server, tablet found, deck opened, no re-plug', /^kill-server$/m.test(abs1.log) && /reverse tcp:7788/.test(abs1.log) && /am start/.test(abs1.log) && abs1.status.devices[0] && abs1.status.devices[0].ready === true && abs1.status.repairs === 1, abs1);
  const abs2 = await scenario('absent-stays', { env: { INITIAL_STATE: 'absent' }, opts: Object.assign({ home: mkHome('h2', true) }, quick), ms: 4500 });
  const tries = (abs2.log.match(/^kill-server$/gm) || []).length;
  check('tablet really not there → tried again with growing waits, not constantly', tries >= 2 && tries <= 5, tries);
  const h3 = mkHome('h3', false);
  const abs3 = await scenario('absent-new', { env: { INITIAL_STATE: 'absent' }, opts: Object.assign({ home: h3 }, quick), ms: 2000 });
  check('a PC that never had a tablet → adb left alone', !/kill-server/.test(abs3.log), abs3.log);
  await scenario('seen-once', { opts: { home: h3 }, ms: 900 });
  check('a tablet seen once is remembered for the next start of the PC', fs.existsSync(path.join(h3, 'tablet-seen.txt')));
  const hung = await scenario('hung', { env: { INITIAL_STATE: 'hung', FAKE_ADB_HEAL: 'kill' }, ms: 3500 });
  check('adb server that answers nothing → replaced, tablet connected', /^kill-server$/m.test(hung.log) && hung.status.available === true && hung.status.devices[0].ready === true, hung);
  // A cold start whose first adb command keeps the output pipe open (the server it starts inherits it).
  const lingering = path.join(dir, 'adb-linger');
  fs.writeFileSync(lingering, `#!/bin/sh\nif [ "$1" = start-server ]; then (sleep 6) & exit 0; fi\nexec "${fake}" "$@"\n`); fs.chmodSync(lingering, 0o755);
  const ling = await scenario('linger', { over: { adbPath: lingering }, ms: 2000 });
  check('adb server started by the deck does not hold the deck up', ling.status.devices[0] && ling.status.devices[0].ready === true, ling);
  const late = path.join(dir, 'late-adb');
  const lateRun = await scenario('late', { env: { ANDROID_HOME: '' }, over: { adbPath: late }, ms: 2500, hook: async () => { await new Promise((r) => setTimeout(r, 700)); fs.copyFileSync(fake, late); fs.chmodSync(late, 0o755); } });
  check('adb installed while the deck runs → picked up without a restart', lateRun.status.available === true && lateRun.status.devices.length === 1, lateRun);
  const { keepAdbCopy, findAdb } = require(path.join(ROOT, 'deck', 'lib', 'adb.js'));
  const h4 = mkHome('h4', false);
  check('a copy of adb is kept in the data folder and found from there', keepAdbCopy(h4, dir) === true && findAdb('', h4) === path.join(h4, 'platform-tools', 'adb') && keepAdbCopy(h4, dir) === false);

  const wake = await scenario('wake', { ms: 1500 });
  check('connecting lights up a dark tablet, once', (wake.log.match(/KEYCODE_WAKEUP/g) || []).length === 1, wake.log);
  check('the app is allowed to reset its own USB link, after it was installed', /pm grant com\.promptgate\.deck android\.permission\.WRITE_SECURE_SETTINGS/.test(wake.log), wake.log);
  const wakeOff = await scenario('wake-off', { over: { wakeTablet: false, selfReplug: false }, ms: 1500 });
  check('wakeTablet and selfReplug off → screen untouched, permission taken back', !/KEYCODE_WAKEUP|pm grant/.test(wakeOff.log) && /pm revoke/.test(wakeOff.log), wakeOff.log);

  }

  if (part('adb-app')) {
  // The deck app ships in deck/app; the PC puts it on the tablet itself.
  const appDir = path.join(dir, 'app'); fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(appDir, 'PromptGate-Deck.apk'), 'apk'); fs.writeFileSync(path.join(appDir, 'version.txt'), '2\n');
  const inst1 = await scenario('inst-missing', { opts: { appDir }, ms: 1800 });
  check('app missing on the tablet → installed over the cable, then started', /install -r .*PromptGate-Deck\.apk/.test(inst1.log) && inst1.status.devices[0].app === 'installed', inst1.log);
  const inst2 = await scenario('inst-old', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '1' }, opts: { appDir }, ms: 1800 });
  check('older app on the tablet → updated', /install -r/.test(inst2.log), inst2.log);
  const inst3 = await scenario('inst-current', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '2' }, opts: { appDir }, ms: 1800 });
  check('current app on the tablet → left alone', !/ install /.test(inst3.log) && inst3.status.devices[0].app === 'installed', inst3.log);
  const inst4 = await scenario('inst-off', { over: { installApp: false }, opts: { appDir }, ms: 1500 });
  check('installApp off → never installs', !/ install /.test(inst4.log), inst4.log);

  // The app keeps leaving or dying: keep it awake, notice quickly, and record why.
  const alive = await scenario('alive', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '3' }, ms: 1500 });
  check('plug-in asks Android not to sleep the app (battery whitelist, background allowed, active bucket)', /cmd deviceidle whitelist \+com\.promptgate\.deck/.test(alive.log) && /cmd appops set com\.promptgate\.deck RUN_ANY_IN_BACKGROUND allow/.test(alive.log) && /cmd appops set com\.promptgate\.deck RUN_IN_BACKGROUND allow/.test(alive.log) && /am set-standby-bucket com\.promptgate\.deck active/.test(alive.log), alive.log);
  check('keep-awake is applied once and reported once', (alive.log.match(/deviceidle whitelist/g) || []).length === 1 && alive.logs.filter((m) => /keep the deck app awake: 4\/4/.test(m)).length === 1, alive.logs);
  const aliveOff = await scenario('alive-off', { over: { keepAlive: false }, ms: 1500 });
  check('keepAlive off → no battery or standby settings touched', !/deviceidle|appops|set-standby-bucket/.test(aliveOff.log), aliveOff.log);
  const again = await scenario('alive-again', { opts: { aliveEveryMs: 500 }, ms: 2600 });
  check('keep-awake settings are applied again from time to time (standby buckets decay)', (again.log.match(/deviceidle whitelist/g) || []).length >= 2, again.log);
  const gone = await scenario('gone-dead', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '3', FAKE_ADB_EXIT: '3' }, opts: { keepGraceMs: 300, keepEveryMs: 600 }, ms: 2600 });
  check('app process dead → reopened, and the log names the cause (Android recorded LOW_MEMORY)', gone.logs.some((m) => /app: dead, last exit: LOW_MEMORY at 2026-12-09 10:01:02/.test(m)) && gone.status.devices[0].appState === 'dead' && /^LOW_MEMORY/.test(gone.status.devices[0].lastExit) && gone.status.devices[0].reopened >= 1, gone);
  const bg = await scenario('gone-bg', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '3', FAKE_ADB_PID: '4321' }, opts: { keepGraceMs: 300, keepEveryMs: 600 }, ms: 2600 });
  check('app running but not in front (Back, Home, another app) → reported as background and brought back', bg.logs.some((m) => /app: background/.test(m)) && bg.status.devices[0].appState === 'background' && (bg.log.match(/am start -n/g) || []).length >= 2, bg);
  const fg = await scenario('gone-fg', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '3', FAKE_ADB_PID: '4321', FAKE_ADB_TOP: 'com.promptgate.deck/.MainActivity' }, opts: { keepGraceMs: 300, keepEveryMs: 600 }, ms: 2600 });
  check('app in front but its page is silent → reported as foreground', fg.logs.some((m) => /app: foreground/.test(m)) && fg.status.devices[0].appState === 'foreground', fg.logs);
  const nud = await scenario('nudge', { env: { FAKE_ADB_APP: '1', FAKE_ADB_VERSION: '3' }, opts: { pollMs: 60000, keepGraceMs: 400, keepEveryMs: 300 }, ms: 400, hook: async (w) => {
    await new Promise((r) => setTimeout(r, 900));
    w.lastSeenOnline = Date.now() - 10000; for (const d of w.devices.values()) d.lastOpen = Date.now() - 10000;
    w.nudge();
    await new Promise((r) => setTimeout(r, 1500));
  } });
  check('last page leaves → looked at once the grace is over, without waiting for the next poll', nud.logs.some((m) => /has no deck page/.test(m)) && (nud.log.match(/am start -n/g) || []).length >= 2, nud.logs);
  const { exitReason } = require(path.join(ROOT, 'deck', 'lib', 'adb.js'));
  check('exit reasons are read from the Android dump', exitReason('x reason=10 (USER REQUESTED) y timestamp=2026-01-02 03:04:05.6') === 'USER_REQUESTED at 2026-01-02 03:04:05' && exitReason('reason=4') === 'CRASH' && exitReason('reason=99') === 'reason 99' && exitReason('') === '');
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

    // Speed: one request through the agent (what every tap and the context strip pay).
    const t0 = Date.now();
    for (let i = 0; i < 20; i++) await ag.call('fg', {}, 5000);
    const per = (Date.now() - t0) / 20;
    console.log(`  info agent round trip: ${per.toFixed(1)} ms`);
    check('agent answers fast (under 150 ms per request)', per < 150, per);

    // Launch a program, then find and focus its window the way a tile does.
    const L = await ag.call('launch', { target: 'notepad.exe' }, 15000);
    check('launch starts a program and knows which window to wait for', L.ok && L.opened && /notepad/i.test(L.hint), L);
    let found = null;
    for (let i = 0; i < 40 && !found; i++) {
      await new Promise((r) => setTimeout(r, 250));
      found = ((await ag.call('windows', {}, 5000)).windows || []).find((x) => /notepad/i.test(x.process));
    }
    const watch = await ag.call('watch', {}, 5000);
    console.log(`  info launch watcher: ${watch.watch} | focus: ${watch.focus} | browser: ${watch.browser} | locked: ${watch.locked}`);
    if (!found && !(w.windows || []).length) {
      console.log('  skip launch window checks: this machine has no desktop session');
    } else {
      check('launched program\'s window appears', !!found, found);
      const f = await ag.call('launch', { target: 'notepad.exe', focus: { process: '^notepad$' } }, 10000);
      console.log(`  info focus existing window: found=${f.found} focused=${f.focused} how=${f.how}`);
      check('second tap finds the open window instead of starting another copy', f.found === true, f);
    }
  } catch (e) {
    check('PowerShell agent compiles and answers', false, e.message);
  } finally {
    ag.stop();
    try { require('child_process').spawnSync('taskkill', ['/IM', 'notepad.exe', '/F'], { stdio: 'ignore' }); } catch (_) { /* none */ }
  }
}

// The scripts people double-click, on a real Windows: they parse, the launcher starts the server, adb comes up
// from cold, the status check reads it all. The scheduled task is only touched on a throw-away CI machine.
async function winScriptsTest(home) {
  const { spawnSync } = require('child_process');
  const W = path.join(ROOT, 'deck', 'win');
  const ps = (args, env) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', ...args], { encoding: 'utf8', env: env || process.env, timeout: 60000 });
  const files = fs.readdirSync(W).filter((f) => f.endsWith('.ps1'));
  const parsed = ps(['-Command', files.map((f) => `$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(W, f)}',[ref]$null,[ref]$e); foreach($x in $e){ '${f}: ' + $x.Extent.StartLineNumber + ' ' + $x.Message }`).join('; ')]);
  check('every PowerShell script parses (' + files.length + ')', files.length >= 5 && parsed.status === 0 && !parsed.stdout.trim(), parsed.stdout + parsed.stderr);

  fs.mkdirSync(path.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), { recursive: true }); // every real profile has one
  const dh = path.join(home, '.promptgate-deck');
  const port = 19300 + Math.floor(Math.random() * 90);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_PORT: String(port) });
  if (env.ANDROID_HOME) spawnSync(path.join(env.ANDROID_HOME, 'platform-tools', 'adb.exe'), ['kill-server'], { stdio: 'ignore', timeout: 10000 });
  const launcher = spawn('wscript.exe', ['//B', path.join(W, 'Start-Deck.vbs')], { env, stdio: 'ignore' });
  const health = async () => { try { return (await req(port, 'GET', '/api/health')).json; } catch (_) { return null; } };
  const until = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const h = await health(); if (h && f(h)) return h; await new Promise((r) => setTimeout(r, 250)); } return null; };
  let pid = 0;
  try {
    let h = await until(() => true, 20000);
    check('Start-Deck.vbs starts the server with no window', !!h);
    if (h && env.ANDROID_HOME) {
      const up = await until((x) => x.adb.available === true, 30000);
      check('real adb.exe comes up from cold and answers', !!up, await health());
      if (up) console.log(`  info adb answered ${up.boots[up.boots.length - 1].adbS} s after the server started`);
    }
    if (h) {
      const first = h.pid;
      try { process.kill(first); } catch (_) { /* gone */ }
      h = await until((x) => x.pid !== first, 20000);
      check('the launcher starts the server again when it is killed', !!h);
    }
    if (h) {
      pid = h.pid;
      const st = ps(['-File', path.join(W, 'Trang-thai.ps1')], env);
      check('Trang-thai.ps1 reads the running deck and lists the last starts', /PromptGate Deck 1\.\d+\.\d+ on port/.test(st.stdout) && /Last starts/.test(st.stdout) && !/Exception|CategoryInfo/.test(st.stdout + st.stderr), st.stdout + st.stderr);
    }
    if (process.env.CI) {
      const t = ps(['-Command', `. '${path.join(W, 'common.ps1')}'; Install-Watchdog "$env:WINDIR\\System32\\wscript.exe" 'C:\\none\\Start-Deck.vbs'; (Get-ScheduledTask -TaskName 'PromptGate Deck watchdog').Triggers.Count; Test-Watchdog; Test-StartupSwitchedOff; Remove-Watchdog`]);
      check('watchdog task registers with a sign-in trigger and a 5-minute one, and can be removed', t.stdout.trim().split(/\r?\n/).join() === 'ok,2,True,False,removed', t.stdout + t.stderr);
    }
  } finally {
    try { launcher.kill(); } catch (_) { /* gone */ }
    if (pid) { try { process.kill(pid); } catch (_) { /* gone */ } }
    if (env.ANDROID_HOME) spawnSync(path.join(env.ANDROID_HOME, 'platform-tools', 'adb.exe'), ['kill-server'], { stdio: 'ignore', timeout: 10000 });
  }
}

async function homeTilesTest(home) {
  const { addHomeTiles } = require(path.join(ROOT, 'deck', 'tools', 'home-tiles.js'));
  const C = require(path.join(ROOT, 'deck', 'lib', 'config.js'));
  const mk = (pages) => ({ pages });
  const t = (id, action, label) => ({ id, label: label || id, icon: 'globe', color: 'blue', action });
  // empty home: three new tiles at the front
  let r = addHomeTiles(mk([{ id: 'a', name: 'Home', tiles: [t('x', { type: 'url', url: 'https://a' })] }]));
  check('three default tiles go first on the home page', r.cfg.pages[0].tiles.slice(0, 3).map((x) => x.label).join() === 'Claude Desktop,Chrome,Outlook' && r.cfg.pages[0].tiles.length === 4, r.added);
  // the user's own tile on another page is copied, not moved
  const mine = t('my-chrome', { type: 'app', path: 'C:\\Chrome\\chrome.exe', focus: { process: '^chrome$' } }, 'Chrome của tôi');
  r = addHomeTiles(mk([{ id: 'a', name: 'Home', tiles: [] }, { id: 'b', name: 'Other', tiles: [mine] }, { id: 'ctx', name: 'ctx', match: { process: 'x' }, tiles: [t('ctx-outlook', { type: 'app', path: 'outlook.exe' })] }]));
  const home1 = r.cfg.pages[0].tiles;
  check('own tile is copied to home and kept where it was', home1.some((x) => x.label === 'Chrome của tôi' && x.id !== 'my-chrome') && r.cfg.pages[1].tiles.length === 1);
  check('a contextual page does not count as a source', home1.some((x) => x.label === 'Outlook' && x.id.startsWith('home-outlook')));
  // already there: nothing added, and a second run changes nothing
  const again = addHomeTiles(JSON.parse(JSON.stringify(r.cfg)));
  check('running twice adds nothing', again.added.length === 0 && again.cfg.pages[0].tiles.length === home1.length, again.added);
  check('ids stay unique', new Set(r.cfg.pages.flatMap((p) => p.tiles.map((x) => x.id))).size === r.cfg.pages.flatMap((p) => p.tiles).length);
  // the shipped defaults already carry them, and survive validation
  const d = C.defaults();
  check('defaults put the three programs on the home page', ['Claude Desktop', 'Chrome', 'Outlook'].every((l) => d.pages[0].tiles.some((x) => x.label === l)));
  check('defaults need nothing more from the helper', addHomeTiles(JSON.parse(JSON.stringify(d))).added.length === 0);
  // the Claude page for buttons saved by an older version
  const { addClaudePage } = require(path.join(ROOT, 'deck', 'tools', 'claude-page.js'));
  const oldCfg = C.defaults(); oldCfg.pages = oldCfg.pages.filter((p) => p.id !== 'claude-apps'); oldCfg.contexts = oldCfg.contexts.filter((x) => x.id !== 'ctx-claude-code'); for (const k of ['claude-desktop', 'claude-cowork', 'claude-code']) delete oldCfg.targets[k];
  const cp = addClaudePage(oldCfg);
  check('Claude page: added last, everything saved before is unchanged', cp.cfg.pages.length === oldCfg.pages.length + 1 && JSON.stringify(cp.cfg.pages.slice(0, -1)) === JSON.stringify(oldCfg.pages) && JSON.stringify(cp.cfg.dock) === JSON.stringify(oldCfg.dock) && !!C.normalize(cp.cfg).targets['claude-cowork'], cp.added);
  check('Claude page: Duet, Cowork and Code are on it', ['Claude Duet', 'Cowork: việc mới', 'Code: phiên mới'].every((l) => cp.cfg.pages[cp.cfg.pages.length - 1].tiles.some((x) => x.label === l)));
  check('Claude page: a second run adds nothing', addClaudePage(cp.cfg).added.length === 0);
  const full = JSON.parse(JSON.stringify(oldCfg)); while (full.pages.length < 12) full.pages.push({ id: 'p' + full.pages.length, name: 'x', icon: 'grid', tiles: [] });
  check('Claude page: with 12 pages it says so and changes nothing', addClaudePage(full).added.length === 0 && /12 pages/.test(addClaudePage(full).why));
  // end to end against a real server: the helper saves through the API and the server keeps a backup
  const dh = path.join(TMP, 'home-tiles-home');
  const port = 19900 + Math.floor(Math.random() * 90);
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_NO_ADB: '1', DECK_PORT: String(port) });
  fs.mkdirSync(dh, { recursive: true });
  const seed = C.defaults(); seed.pages[0].tiles = seed.pages[0].tiles.filter((x) => !/^home-/.test(x.id));
  fs.writeFileSync(path.join(dh, 'config.json'), JSON.stringify(seed));
  const srv = spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env, stdio: 'ignore' });
  try {
    const portFile = path.join(dh, 'port.txt');
    for (let i = 0; i < 60 && !fs.existsSync(portFile); i++) await new Promise((r2) => setTimeout(r2, 100));
    const out = await new Promise((resolve) => { const c = spawn(process.execPath, [path.join(ROOT, 'deck', 'tools', 'home-tiles.js')], { env }); let o = ''; c.stdout.on('data', (x) => { o += x; }); c.on('close', (code) => resolve({ o, code })); });
    const key = fs.readFileSync(path.join(dh, 'key.txt'), 'utf8').trim();
    const cfg = (await req(port, 'GET', '/api/config', { headers: { 'x-deck-key': key } })).json;
    check('helper run: Claude Desktop, Chrome and Outlook now lead the first page', out.code === 0 && cfg.pages[0].tiles.slice(0, 3).map((x) => x.label).join() === 'Claude Desktop,Chrome,Outlook', out.o);
    check('helper run keeps a backup of the previous save', fs.existsSync(path.join(dh, 'config.bak.json')));
    const out2 = await new Promise((resolve) => { const c = spawn(process.execPath, [path.join(ROOT, 'deck', 'tools', 'home-tiles.js')], { env }); let o = ''; c.stdout.on('data', (x) => { o += x; }); c.on('close', (code) => resolve({ o, code })); });
    check('second helper run says nothing to do', out2.code === 0 && /Nothing to do/.test(out2.o), out2.o);
  } finally { srv.kill(); }
}

// The pure decisions of the app run on a plain JVM; the whole app is compiled when an Android SDK is around.
function javaChecks(AND) {
  const { spawnSync } = require('child_process');
  if (spawnSync('javac', ['-version'], { encoding: 'utf8' }).error) { console.log('  skip java checks (no JDK)'); return; }
  const dir = fs.mkdtempSync(path.join(TMP, 'java-'));
  const pkg = path.join(dir, 'src', 'com', 'promptgate', 'deck'); fs.mkdirSync(pkg, { recursive: true });
  fs.copyFileSync(path.join(AND, 'src', 'com', 'promptgate', 'deck', 'Guard.java'), path.join(pkg, 'Guard.java'));
  fs.writeFileSync(path.join(pkg, 'GuardTest.java'), `package com.promptgate.deck;
public class GuardTest {
  static int bad = 0;
  static void eq(String n, Object a, Object b) { if (!a.equals(b)) { bad++; System.out.println("BAD " + n + ": " + a + " != " + b); } }
  public static void main(String[] x) {
    eq("first back stays", Guard.leaveOnBack(1000, 0, 2000), false);
    eq("second back inside the window leaves", Guard.leaveOnBack(2500, 1000, 2000), true);
    eq("second back too late stays", Guard.leaveOnBack(4000, 1000, 2000), false);
    eq("clock going backwards stays", Guard.leaveOnBack(500, 1000, 2000), false);
    eq("first death rebuilds now", Guard.rebuildDelay(5000, 0, 30000, 3000), 0L);
    eq("quick second death waits", Guard.rebuildDelay(8000, 5000, 30000, 3000), 3000L);
    eq("old death does not matter", Guard.rebuildDelay(50000, 5000, 30000, 3000), 0L);
    eq("PC there but silent: first reset after 45 s", Guard.replugWait(0, true), 45000L);
    eq("then less often", Guard.replugWait(2, true), 405000L);
    eq("never more than every 30 min", Guard.replugWait(50, true), 1800000L);
    eq("power only: no hurry", Guard.replugWait(0, false), 300000L);
    System.out.println(bad == 0 ? "OK" : "FAILED");
    System.exit(bad == 0 ? 0 : 1);
  }
}`);
  const out = path.join(dir, 'out'); fs.mkdirSync(out);
  const c = spawnSync('javac', ['-nowarn', '-encoding', 'UTF-8', '-d', out, path.join(pkg, 'Guard.java'), path.join(pkg, 'GuardTest.java')], { encoding: 'utf8' });
  const r = c.status === 0 ? spawnSync('java', ['-cp', out, 'com.promptgate.deck.GuardTest'], { encoding: 'utf8' }) : c;
  check('Back and web-view-restart rules behave (run on a plain JVM)', c.status === 0 && r.status === 0 && /OK/.test(r.stdout), (c.stdout || '') + (r.stdout || '') + (r.stderr || ''));
  const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, '/root/android-sdk'].find((p) => p && fs.existsSync(path.join(p, 'platforms', 'android-34', 'android.jar')));
  if (!sdk) { console.log('  skip full app compile (no Android SDK)'); return; }
  const files = []; (function walk(d) { for (const f of fs.readdirSync(d)) { const q = path.join(d, f); if (fs.statSync(q).isDirectory()) walk(q); else if (q.endsWith('.java')) files.push(q); } })(path.join(AND, 'src'));
  const all = spawnSync('javac', ['-nowarn', '-encoding', 'UTF-8', '--release', '8', '-classpath', path.join(sdk, 'platforms', 'android-34', 'android.jar'), '-d', path.join(dir, 'all'), ...files], { encoding: 'utf8' });
  check('the whole Android app compiles against Android 14', all.status === 0, all.stderr);
}

// A whole PC restart with the tablet left plugged in: a new server process, a new adb server (the old port
// mappings are gone), and the tablet page asking again. Real server.js, stand-in adb.
async function restartTest(home) {
  const dh = path.join(TMP, 'restart-home'); fs.mkdirSync(dh, { recursive: true });
  const fake = path.join(dh, 'adb'); const logf = path.join(dh, 'adb.log'); const revf = path.join(dh, 'reverse.txt');
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logf)}, a.join(' ') + '\\n');
const rev = () => { try { return fs.readFileSync(${JSON.stringify(revf)}, 'utf8').split('\\n').filter(Boolean); } catch (_) { return []; } };
const slow = (ms, f) => setTimeout(f, ms);
if (a[0] === 'devices') console.log('List of devices attached\\nR9TAB123 device usb:1-1 model:SM_T225 transport_id:3\\n');
else if (a.includes('reverse') && a.includes('--list')) rev().forEach((l) => console.log('UsbFfs ' + l));
else if (a.includes('reverse')) fs.appendFileSync(${JSON.stringify(revf)}, a.filter((x) => /^tcp:/.test(x)).join(' ') + '\\n');
else if (a[0] === 'track-devices') { process.stdout.write('0000'); setInterval(() => {}, 1000); }
else if (a.includes('dumpsys') && process.env.FAKE_ADB_SLOW) slow(Number(process.env.FAKE_ADB_SLOW), () => console.log('    versionCode=3'));
else if (a.includes('dumpsys')) console.log('    versionCode=3');
else if (a.includes('pm') && a.includes('path')) console.log('package:/data/app/com.promptgate.deck/base.apk');
`);
  fs.chmodSync(fake, 0o755);
  const C = require(path.join(ROOT, 'deck', 'lib', 'config.js'));
  const c = C.defaults(); c.adbPath = fake;
  fs.writeFileSync(path.join(dh, 'config.json'), JSON.stringify(c));
  const port = 19700 + Math.floor(Math.random() * 90);
  const boot = (extra) => spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env: Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_PORT: String(port), DECK_HB_MS: '300' }, extra || {}), stdio: 'ignore' });
  const waitFor = async (f, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = await f(); if (v) return Date.now() - t0; } catch (_) { /* not yet */ } await new Promise((r) => setTimeout(r, 100)); } return -1; };
  const adbLog = () => { try { return fs.readFileSync(logf, 'utf8'); } catch (_) { return ''; } };
  const opened = () => (adbLog().match(/am start/g) || []).length;
  const pageUp = () => new Promise((resolve) => { // what the tablet page does: open the stream with the key, keep it open
    const key = fs.readFileSync(path.join(dh, 'key.txt'), 'utf8').trim();
    const r = require('http').get({ host: '127.0.0.1', port, path: '/api/events?k=' + key, headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14; SM-T220) wv' } }, (res) => { pageUp.res = r; res.on('data', () => {}); resolve(true); });
    r.on('error', () => resolve(false));
  });
  const health = async () => (await req(port, 'GET', '/api/health')).json;
  let srv = boot();
  try {
    let t = await waitFor(async () => (await health()).adb.devices.some((d) => d.ready) && opened() >= 1, 8000);
    check('cold start: tablet mapped and the deck opened on it', t >= 0 && /reverse tcp:\d+ tcp:\d+/.test(adbLog()), adbLog());
    check('cold start: connected within 5 s', t >= 0 && t < 5000, t);
    check('the tablet page connects and the PC sees it', (await pageUp()) && (await waitFor(async () => (await health()).tablet.connected, 3000)) >= 0);
    // PC restarts: server killed, adb server gone (mappings lost), tablet page still open and retrying
    pageUp.res.destroy(); srv.kill('SIGKILL'); await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(revf, ''); fs.writeFileSync(logf, '');
    srv = boot();
    t = await waitFor(async () => (await health()).adb.devices.some((d) => d.ready) && opened() >= 1, 8000);
    { const b = (await health()).boots; check('each start is on record: the one before reached the page, this one is under way', b.length === 2 && b[0].state === 'connected' && b[0].pageS !== null && b[1].readyS !== null && !/R9TAB|\/tmp/.test(JSON.stringify(b)), b); }
    check('after a restart: mapped again and the deck opened again, nobody touches the cable', t >= 0 && /reverse tcp:\d+ tcp:\d+/.test(adbLog()) && fs.readFileSync(revf, 'utf8').includes('tcp:' + port), adbLog());
    check('after a restart: same port, same key, so the tablet page reconnects by itself', (await pageUp()) && (await waitFor(async () => (await health()).tablet.connected, 3000)) >= 0);
    // housekeeping that hangs must not hold the connection back
    pageUp.res.destroy(); srv.kill('SIGKILL'); await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(revf, ''); fs.writeFileSync(logf, '');
    srv = boot({ FAKE_ADB_SLOW: '6000' });
    t = await waitFor(async () => opened() >= 1, 8000);
    check('slow app check on the tablet (6 s) does not delay opening the deck', t >= 0 && t < 3500, t);
  } finally { try { pageUp.res && pageUp.res.destroy(); } catch (_) { /* gone */ } srv.kill('SIGKILL'); }
}

// Two starts at logon (Startup shortcut and the watchdog task): the second must never become a second deck.
async function logonRaceTest(home) {
  const base = 19500 + Math.floor(Math.random() * 90);
  const dh = path.join(TMP, 'race-home'); fs.mkdirSync(dh, { recursive: true });
  let pings = 0;
  // A holder that hangs up on the first asks, then answers like a deck that has finished starting.
  const holder = require('http').createServer((q, r) => {
    pings += 1;
    if (pings <= 2) { q.socket.destroy(); return; }
    r.writeHead(200, { 'Content-Type': 'application/json' }); r.end('{"ok":true,"app":"promptgate-deck","version":"x"}');
  });
  await new Promise((r) => holder.listen(base, '127.0.0.1', r));
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home, DECK_HOME: dh, DECK_DRY_RUN: '1', DECK_NO_ADB: '1', DECK_PORT: String(base) });
  const c = spawn(process.execPath, [path.join(ROOT, 'deck', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((resolve) => { const t = setTimeout(() => { c.kill(); resolve('hung'); }, 12000); c.on('close', (x) => { clearTimeout(t); resolve(x); }); });
  const next = await new Promise((resolve) => { const s = require('net').connect(base + 1, '127.0.0.1'); s.on('connect', () => { s.destroy(); resolve(true); }); s.on('error', () => resolve(false)); });
  holder.close();
  check('a holder that resets the first checks is asked again, found to be the deck, and the new start leaves it alone', code === 0 && /đang chạy sẵn/.test(out) && pings >= 3 && !next, { code, out, pings, next });
}
