#!/usr/bin/env node
'use strict';
// npm run route:eval — measure the model router on this machine's Claude Code transcripts.
// Runs the same R.decide() the hook runs, prompt by prompt, with the session state the hook would have
// seen (model in use, context size, cache warm). Prints aggregates only: never prompt text.
//
//   node scripts/route-eval.js [--all | --days=N] [--json] [--lang=vi|en]
const fs = require('fs');
const path = require('path');
const os = require('os');
const readline = require('readline');
const cfgm = require('./lib/config');
const packs = require('./lib/packs');
const E = require('./lib/engine');
const L = require('./lib/lexicon');
const R = require('./lib/router');
const { t } = require('./lib/i18n');

const HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS = path.join(HOME, 'projects');
const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const daysArg = args.find((a) => /^--days=\d+$/.test(a));
const SINCE = daysArg && !args.includes('--all') ? Date.now() - +daysArg.split('=')[1] * 86400e3 : 0;
const LANG = (args.find((a) => /^--lang=(vi|en)$/.test(a)) || '--lang=vi').split('=')[1];

function walk(d, out) {
  let list = [];
  try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of list) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f, out); else if (e.name.endsWith('.jsonl')) out.push(f); }
  return out;
}
function textOf(m) {
  const c = m && m.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) { if (c.some((x) => x && x.type === 'tool_result')) return null; return c.filter((x) => x && x.type === 'text').map((x) => x.text).join('\n'); }
  return null;
}
function skipKind(s) {
  if (s.startsWith('//')) return 'bypass';
  if (s.startsWith('/')) return 'command';
  return 'automated';
}
const q = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const usd = (x) => Math.round(x * 1e4) / 1e4;   // JSON keeps 4 decimals; the report shows 2
const f2 = (x) => Number(x).toFixed(2);

async function readEvents(file) {
  const ev = [];
  const seen = new Set();
  const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const isU = line.includes('"type":"user"'), isA = line.includes('"type":"assistant"');
    if (!isU && !isA) continue;
    let o; try { o = JSON.parse(line); } catch (_) { continue; }
    const ts = Date.parse(o.timestamp || '') || 0;
    if (o.type === 'assistant' && o.message && o.message.usage) {
      const tier = R.tierOfModel(o.message.model);
      const id = o.message.id || (ts + ':' + line.length);
      if (!tier || seen.has(id)) continue;
      seen.add(id);
      ev.push({ k: 'a', ts, tier, side: !!o.isSidechain, u: o.message.usage });
    } else if (o.type === 'user' && o.message && o.message.role === 'user' && !o.isMeta && !o.isSidechain) {
      const s = (textOf(o.message) || '').trim();
      if (!s) continue;
      const auto = o.promptSource && /scheduled|loop|agent|automation|remote|hook|system/i.test(String(o.promptSource));
      ev.push({ k: 'p', ts, text: s, auto });
    }
  }
  return ev;
}

function spendOf(u, tier) {
  const ctx = (u.input_tokens | 0) + (u.cache_read_input_tokens | 0) + (u.cache_creation_input_tokens | 0);
  const p = R.priceOf(tier, ctx);
  const cc = u.cache_creation || null;
  const w1h = cc ? cc.ephemeral_1h_input_tokens | 0 : u.cache_creation_input_tokens | 0; // Claude Code writes 1h
  const w5m = cc ? cc.ephemeral_5m_input_tokens | 0 : 0;
  return {
    input: ((u.input_tokens | 0) * p.in) / 1e6, read: ((u.cache_read_input_tokens | 0) * p.hit) / 1e6,
    write: (w1h * p.write + w5m * p.in * 1.25) / 1e6, output: ((u.output_tokens | 0) * p.out) / 1e6, w1h, w5m,
  };
}

(async () => {
  const cfg = cfgm.loadConfig(process.cwd());
  const rc = R.routerConfig(cfg);
  const pack = packs.load();
  const files = walk(PROJECTS, []);
  const mainFiles = files.filter((f) => !/[\\/]subagents[\\/]/.test(f));
  const res = {
    corpus: { projects: PROJECTS.replace(os.homedir(), '~'), files: files.length, mainFiles: mainFiles.length, sessions: 0, from: null, to: null },
    config: { bias: rc.bias, horizon: rc.horizon, minWords: cfg.minWords, callsPerPrompt: rc.callsPerPrompt, outPerPrompt: rc.outPerPrompt },
    prompts: { typed: 0, hold: 0, task: 0, skipped: { command: 0, automated: 0, bypass: 0 } },
    coverage: { before: { covered: 0, pct: 0 }, now: { covered: 0, pct: 0 } },
    decisions: { hold: 0, holdUnsure: 0, pick: 0, same: 0, up: 0, down: 0, keep: 0 },
    downs: {}, recVsActual: {}, breakEven: { n: 0, p25: null, median: null, p75: null, never: 0 },
    switches: { n: 0, cacheLost: 0, cacheKept: 0, medianPrevCtx: null },
    spend: { totalUsd: 0, byTier: {}, byPart: { input: 0, read: 0, write: 0, output: 0 }, cacheWrite1hTokens: 0, cacheWrite5mTokens: 0 },
    calibration: { callsPerPrompt: {}, outPerPrompt: {}, ctxAtPrompt: {}, remainingPrompts: {} },
  };
  const be = [], sw = [], calls = [], outs = [], ctxs = [], remaining = [], cycUsd = [], ratios = [];
  let minTs = Infinity, maxTs = 0;

  for (const f of files) {
    const ev = await readEvents(f);
    for (const e of ev) if (e.k === 'a') {
      const s = spendOf(e.u, e.tier);
      const tot = s.input + s.read + s.write + s.output;
      res.spend.totalUsd += tot;
      res.spend.byTier[e.tier] = (res.spend.byTier[e.tier] || 0) + tot;
      for (const k of ['input', 'read', 'write', 'output']) res.spend.byPart[k] += s[k];
      res.spend.cacheWrite1hTokens += s.w1h; res.spend.cacheWrite5mTokens += s.w5m;
    }
    if (/[\\/]subagents[\\/]/.test(f)) continue;

    const main = ev.filter((e) => !(e.k === 'a' && e.side) && (!SINCE || e.ts >= SINCE));
    const typedIdx = main.map((e, i) => (e.k === 'p' && !e.auto && R.classify(e.text) !== 'skip' ? i : -1)).filter((i) => i >= 0);
    if (typedIdx.length) res.corpus.sessions++;
    let lastA = null, prevA = null, turn = 0, lastKey = null, cyc = null, nTyped = 0;
    for (let i = 0; i < main.length; i++) {
      const e = main[i];
      if (e.ts) { minTs = Math.min(minTs, e.ts); maxTs = Math.max(maxTs, e.ts); }
      if (e.k === 'a') {
        const u = e.u;
        const ctx = (u.input_tokens | 0) + (u.cache_read_input_tokens | 0) + (u.cache_creation_input_tokens | 0);
        if (prevA && prevA.tier !== e.tier && prevA.ctx > 5000) {
          sw.push(prevA.ctx);
          const read = u.cache_read_input_tokens | 0;
          if (read < 0.2 * prevA.ctx) res.switches.cacheLost++; else if (read >= 0.8 * prevA.ctx) res.switches.cacheKept++;
        }
        prevA = lastA = { tier: e.tier, ctx, ts: e.ts, cached: (u.cache_read_input_tokens | 0) + (u.cache_creation_input_tokens | 0) > 0 };
        if (cyc) { cyc.calls++; cyc.out += u.output_tokens | 0; const s = spendOf(u, e.tier); cyc.usd += s.input + s.read + s.write + s.output; if (cyc.tier && cyc.tier !== e.tier) cyc.mixed = true; }
        continue;
      }
      if (e.auto) { res.prompts.skipped.automated++; continue; }
      const kind = R.classify(e.text);
      if (kind === 'skip') { res.prompts.skipped[skipKind(e.text)]++; continue; }
      // a typed prompt
      closeCycle(cyc);
      cyc = { calls: 0, out: 0, usd: 0, predicted: null, tier: lastA ? lastA.tier : null, mixed: false };
      nTyped++;
      remaining.push(typedIdx.length - nTyped);
      res.prompts.typed++; res.prompts[kind]++;
      const sess = lastA ? { tier: lastA.tier, ctx: lastA.ctx || null, lastTs: lastA.ts, warm: !!(lastA.cached && e.ts - lastA.ts < R.DATA.session.cacheTtlMs) } : null;
      if (sess && sess.ctx) {
        ctxs.push(sess.ctx);
        // What the router's cost model predicts for this prompt on the model in use (checked against usage).
        const ref = R.DATA.tiers[sess.tier].defaultEffort;
        cyc.predicted = R.promptCost(sess.tier, ref, sess.ctx, sess.warm ? 'warm' : 'write', rc, ref);
      }
      const nW = E.words(e.text).length;
      const a = nW >= 3 ? E.analyze(e.text, { pack, language: cfg.language, followUp: turn >= 2 }) : null;

      // now: the standard decision (same code as the hook)
      const d = R.decide(a, e.text, cfg, sess);
      if (d && d.action !== 'skip' && R.say(d, t(a ? a.lang : 'vi'))) res.coverage.now.covered++;
      if (d && res.decisions[d.action] != null) res.decisions[d.action]++;
      if (d && d.econ && (d.action === 'down' || d.action === 'keep')) { if (d.econ.breakEven === Infinity) res.breakEven.never++; else be.push(d.econ.breakEven); }
      if (d && d.action === 'hold' && d.why === 'unsure') res.decisions.holdUnsure++;
      if (d && d.action === 'down') { const k = d.current + '>' + d.route.tier + ':' + d.route.confidence; res.downs[k] = (res.downs[k] || 0) + 1; }
      if (d && d.route) {
        const nxt = main.slice(i + 1).find((x) => x.k === 'a');
        if (nxt) { const m = (res.recVsActual[d.route.tier] = res.recVsActual[d.route.tier] || {}); m[nxt.tier] = (m[nxt.tier] || 0) + 1; }
      }

      // before: the router as first shipped this morning (show=auto, no cache maths, scored prompts only)
      if (!L.ACK.test(e.text) && nW >= cfg.minWords && a) {
        turn++;
        const fu = turn > 2;
        const a2 = fu === a.followUp ? a : E.analyze(e.text, { pack, language: cfg.language, followUp: fu });
        const route = R.recommend(a2, e.text, cfg);
        if (route) {
          const cmp = sess ? R.compare(route, sess.tier, rc) : null;
          const blockAt = fu ? cfg.blockBelow - 10 : cfg.blockBelow;
          const band = a2.score < blockAt ? 'weak' : a2.score < cfg.showBelow ? 'mid' : 'pass';
          const key = R.key(route) + '|' + (sess ? sess.tier : '');
          const show = cmp ? cmp.relation !== 'same' && lastKey !== key : band !== 'pass' && lastKey !== key;
          if (show) { lastKey = key; res.coverage.before.covered++; }
        }
      }
    }
    closeCycle(cyc);
  }
  function closeCycle(c) {
    if (!c || !c.calls) return;
    calls.push(c.calls); outs.push(c.out); cycUsd.push(c.usd);
    if (c.predicted && !c.mixed) ratios.push(c.usd / c.predicted);
  }

  const typed = res.prompts.typed;
  res.coverage.before.pct = pct(res.coverage.before.covered, typed);
  res.coverage.now.pct = pct(res.coverage.now.covered, typed);
  res.corpus.from = typed ? new Date(minTs).toISOString().slice(0, 10) : null;
  res.corpus.to = typed ? new Date(maxTs).toISOString().slice(0, 10) : null;
  Object.assign(res.breakEven, { n: be.length + res.breakEven.never, p25: q(be, 0.25), median: q(be, 0.5), p75: q(be, 0.75) });
  Object.assign(res.switches, { n: sw.length, medianPrevCtx: q(sw, 0.5) });
  res.spend.totalUsd = usd(res.spend.totalUsd);
  for (const k of Object.keys(res.spend.byTier)) res.spend.byTier[k] = usd(res.spend.byTier[k]);
  for (const k of Object.keys(res.spend.byPart)) res.spend.byPart[k] = usd(res.spend.byPart[k]);
  const dist = (xs) => ({ n: xs.length, p25: q(xs, 0.25), median: q(xs, 0.5), p75: q(xs, 0.75) });
  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
  res.calibration = {
    callsPerPrompt: dist(calls), outPerPrompt: dist(outs), ctxAtPrompt: dist(ctxs), remainingPrompts: dist(remaining),
    usdPerPrompt: { n: cycUsd.length, p25: r2(q(cycUsd, 0.25)), median: r2(q(cycUsd, 0.5)), p75: r2(q(cycUsd, 0.75)) },
    // actual USD of a prompt (from usage) divided by what promptCost() predicted for it: 1.0 = exact
    actualOverPredicted: { n: ratios.length, p25: r2(q(ratios, 0.25)), median: r2(q(ratios, 0.5)), p75: r2(q(ratios, 0.75)) },
  };

  if (JSON_OUT) { process.stdout.write(JSON.stringify(res, null, 2) + '\n'); return; }
  process.stdout.write(render(res) + '\n');
})().catch((e) => { console.error('route-eval: ' + (e && e.message)); process.exit(1); });

function render(r) {
  const vi = LANG === 'vi';
  const L2 = vi
    ? { title: 'PromptGate route-eval · bộ chọn model đo trên lịch sử Claude Code của máy này', none: 'Không có transcript nào trong ', cov: 'Độ phủ', before: 'Router bản đầu (show=auto)', now: 'Chuẩn mới (mọi prompt)', dec: 'Quyết định', spend: 'Chi phí quy đổi theo giá API (USD, ước tính từ usage)', cal: 'Hiệu chỉnh cho máy này', sw: 'Đổi model giữa phiên', note: 'Chỉ số tổng hợp, không có nội dung prompt.' }
    : { title: 'PromptGate route-eval · the model router measured on this machine\'s Claude Code history', none: 'No transcripts in ', cov: 'Coverage', before: 'First router (show=auto)', now: 'New standard (every prompt)', dec: 'Decisions', spend: 'API-equivalent spend (USD, estimated from usage)', cal: 'Calibration for this machine', sw: 'Model switches mid-session', note: 'Aggregates only, no prompt text.' };
  if (!r.prompts.typed) return `${L2.title}\n${L2.none}${r.corpus.projects}`;
  const out = [`# ${L2.title}`, '', `${r.corpus.from} → ${r.corpus.to} · ${r.corpus.mainFiles} transcripts · ${r.corpus.sessions} sessions · ${r.prompts.typed} typed prompts (hold ${r.prompts.hold}, task ${r.prompts.task}) · skipped: command ${r.prompts.skipped.command}, automated ${r.prompts.skipped.automated}, // ${r.prompts.skipped.bypass}`, ''];
  out.push(`## ${L2.cov}`, '', '| | prompts | % |', '|---|---:|---:|', `| ${L2.before} | ${r.coverage.before.covered} | ${r.coverage.before.pct} |`, `| ${L2.now} | ${r.coverage.now.covered} | ${r.coverage.now.pct} |`, '');
  out.push(`## ${L2.dec}`, '', '| hold | pick | same | up | down | keep |', '|---:|---:|---:|---:|---:|---:|', `| ${['hold', 'pick', 'same', 'up', 'down', 'keep'].map((k) => r.decisions[k]).join(' | ')} |`, '');
  out.push(`break-even (prompts): p25 ${r.breakEven.p25} · median ${r.breakEven.median} · p75 ${r.breakEven.p75} · never ${r.breakEven.never} (n=${r.breakEven.n}, horizon ${r.config.horizon})`, '');
  const tiers = R.TIERS;
  out.push('| recommended ↓ / actual → | ' + tiers.join(' | ') + ' |', '|---|' + tiers.map(() => '---:').join('|') + '|');
  for (const a of tiers) out.push(`| ${a} | ${tiers.map((b) => (r.recVsActual[a] && r.recVsActual[a][b]) || 0).join(' | ')} |`);
  out.push('', `## ${L2.sw}`, '', `${r.switches.n} switches (context > 5k) · cache lost ${r.switches.cacheLost} · kept ${r.switches.cacheKept} · median context before ${r.switches.medianPrevCtx}`, '');
  out.push(`## ${L2.spend}`, '', '| tier | USD |', '|---|---:|');
  for (const k of tiers) if (r.spend.byTier[k] != null) out.push(`| ${k} | ${f2(r.spend.byTier[k])} |`);
  out.push(`| **total** | **${f2(r.spend.totalUsd)}** |`, '', `input ${f2(r.spend.byPart.input)} · cache read ${f2(r.spend.byPart.read)} · cache write ${f2(r.spend.byPart.write)} · output ${f2(r.spend.byPart.output)} · 1h writes ${r.spend.cacheWrite1hTokens} tok · 5m writes ${r.spend.cacheWrite5mTokens} tok`, '');
  const c = r.calibration;
  out.push(`## ${L2.cal}`, '', `calls/prompt median ${c.callsPerPrompt.median} (config ${r.config.callsPerPrompt}) · output/prompt median ${c.outPerPrompt.median} (config ${r.config.outPerPrompt}) · context at prompt median ${c.ctxAtPrompt.median} · prompts left in session median ${c.remainingPrompts.median}`, '', `USD/prompt p25 ${c.usdPerPrompt.p25} · median ${c.usdPerPrompt.median} · p75 ${c.usdPerPrompt.p75} · actual ÷ predicted (cost model check) p25 ${c.actualOverPredicted.p25} · median ${c.actualOverPredicted.median} · p75 ${c.actualOverPredicted.p75} (n=${c.actualOverPredicted.n})`, '', `_${L2.note}_`);
  return out.join('\n');
}
