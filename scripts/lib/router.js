'use strict';
// PromptGate model router: which Claude model and effort level is enough for THIS prompt?
//
// Pure and dependency-free (lexicon only), safe to bundle into the Chrome extension. It reads the
// result of engine.analyze() plus the raw text and answers with the cheapest model/effort pair that
// should still do the job, so easy prompts stop burning Opus/Fable tokens and hard ones are not
// starved. It only RECOMMENDS: a hook cannot switch the model of a running Claude Code session, so
// the output is the pair of slash commands the user can type (/model <alias>, /effort <level>).
//
// Method: a transparent additive score (0-100), not a black box. Each signal that moved the score
// is returned as a reason code, so the user (and the tests) can see why. Anything that changes with
// time (prices, model ids, effort multipliers) lives in DATA and can be overridden from config.
//
// Sources and assumptions: docs/model-router.md.
const L = require('./lexicon');

const TIERS = ['haiku', 'sonnet', 'opus', 'fable'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MIN_WORDS = 3;

const DATA = {
  asOf: '2026-11-28',
  source: 'https://platform.claude.com/docs/en/about-claude/pricing',
  // USD per million tokens, read on the date above.
  // hit = cache read, write = 1-hour cache write (2x input). Claude Code writes 1-hour entries: the owner's
  // transcripts show 200.9M tokens written with ttl 1h and 0 with ttl 5m (route-eval, 2026-05-19..11-28).
  // Haiku has a second price band for requests over 100k input tokens (cache reads and writes count).
  tiers: {
    haiku: { alias: 'haiku', id: 'claude-haiku-5-5', in: 0.10, out: 0.50, hit: 0.01, write: 0.20, defaultEffort: 'medium',
      long: { over: 100000, in: 0.50, out: 2.50, hit: 0.05, write: 1 } },
    sonnet: { alias: 'sonnet', id: 'claude-sonnet-5-5', in: 2, out: 10, hit: 0.10, write: 4, defaultEffort: 'high' },
    opus: { alias: 'opus', id: 'claude-opus-5-5', in: 4, out: 20, hit: 0.20, write: 8, defaultEffort: 'medium' },
    fable: { alias: 'fable', id: 'claude-fable-5-2', in: 8, out: 40, hit: 0.20, write: 16, defaultEffort: 'high' },
  },
  // One typed prompt in Claude Code = several API calls (tool loop), each re-reading the cached context.
  // Medians of the owner's history (route-eval, 766 prompt cycles): 10 calls and 11,186 output tokens per
  // prompt. Override per user with router.callsPerPrompt / router.outPerPrompt (npm run route:eval prints yours).
  // horizon 3 = the 25th percentile of prompts still to come in a session (median 11): a switch must pay off
  // within 3 prompts. cacheTtlMs: Claude Code writes 1-hour cache entries.
  session: { callsPerPrompt: 10, outPerPrompt: 11186, horizon: 3, cacheTtlMs: 3600 * 1000 },
  // Output-token multiplier per effort level, high = 1. NOT published by Anthropic (the docs only say
  // effort changes all output tokens); these are a third-party estimate. Override with router.effortCost.
  effortMult: { low: 0.23, medium: 0.57, high: 1, xhigh: 1.25, max: 1.5 },
  reference: { tier: 'sonnet', effort: 'high' }, // cost index 1.0
};

const REASONS = ['type', 'refs', 'error', 'code', 'long', 'hard_kw', 'multi_step', 'easy_kw', 'small', 'cue_max', 'cue_depth', 'cue_fast', 'handoff', 'follow_up', 'vague', 'short', 'capped', 'floor', 'pinned', 'step'];

// Starting difficulty by task type (pack ids). The pack's own `depth` says how much structure the PROMPT
// needs, not how strong the MODEL must be, so it is only a fallback for types not listed here.
const TYPE_BASE = {
  question: 8, edit: 12, translate: 12, email: 14, social: 14, write: 22, general: 25, guest: 22, sales: 25,
  sop: 28, training: 28, report: 32, test: 35, review: 38, ui: 38, longform: 40, market: 40, preopening: 40,
  decision: 40, analyze: 42, data: 42, finance: 42, ops: 40, compliance: 42, build: 36, plan: 45, api: 45,
  debug: 36, refactor: 48,
};
const DEPTH_BASE = { light: 12, standard: 30, deep: 42 };
const LIGHT_TYPES = new Set(['question', 'edit', 'translate', 'email', 'social']);

// Lookarounds instead of \b: JS \b is ASCII-only and breaks next to Vietnamese letters.
const kw = (src) => new RegExp('(?<![\\p{L}\\p{N}_])(?:' + src + ')(?![\\p{L}\\p{N}_])', 'giu');
const HARD_KW = kw('architecture|kiến trúc|redesign|re-design|thiết kế lại|migrat\\w*|race(?: condition)?s?|concurren\\w*|deadlock|distributed|security|bảo mật|performance|hiệu năng|scalab\\w*|toàn bộ|whole app|entire|across (?:the )?(?:whole|entire|all|every)|end[- ]to[- ]end|full test|all modules|every module|backward[- ]compatib\\w*|tương thích ngược|schema|trade-?offs?|root cause|nguyên nhân gốc|algorithm\\w*|thuật toán|zero[- ]downtime|production');
const EASY_KW = kw('typos?|chính tả|rename|đổi tên|translate|dịch|summari[sz]e|tóm tắt|one[- ]liner|một dòng|liệt kê|what is|là gì|difference|khác nhau|giải thích|explain|format|định dạng');
const CODE_KW = kw('script|function|class|api|endpoint|component|module|query|sql|regex|cli|tests?|bug|code|app|website|trang web|ứng dụng|hàm|mã nguồn|database|backend|frontend');
const STEP_KW = kw('then|sau đó|after that|next|finally|cuối cùng|rồi');
// Verbs of a local, mechanical change. Only counts together with a very short prompt (see score()).
const SMALL_KW = kw('rename|đổi tên|typos?|chính tả|change|đổi|sửa|fix|thêm|add|xoá|xóa|remove|delete|bỏ|update|cập nhật|bật|tắt|set|replace|thay');
// "max" alone is too common ("max 60 lines"); the engine accepts it as a depth cue, the router does not.
const MAX_STRICT = /ultrathink|hết công suất|kỹ nhất|tối đa công suất|full power|go all out|max(?:imum)? effort/i;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const rankOf = (tier) => TIERS.indexOf(tier);
const validTier = (x) => (typeof x === 'string' && TIERS.includes(x) ? x : null);
const distinct = (text, re) => new Set((text.match(re) || []).map((s) => s.toLowerCase())).size;
const lineCount = (text, re) => (text.match(re) || []).length;

function routerConfig(cfg) {
  const raw = cfg && typeof cfg === 'object' && cfg.router && typeof cfg.router === 'object' ? cfg.router : {};
  const tiers = Array.isArray(raw.tiers) ? TIERS.filter((k) => raw.tiers.includes(k)) : [];
  return {
    enabled: raw.enabled !== false,
    bias: ['saver', 'balanced', 'quality'].includes(raw.bias) ? raw.bias : 'saver',
    tiers: tiers.length ? tiers : TIERS.slice(),
    minTier: validTier(raw.minTier) || TIERS[0],
    maxTier: validTier(raw.maxTier) || TIERS[TIERS.length - 1],
    pin: validTier(raw.pin),
    maxEffort: EFFORTS.includes(raw.maxEffort) ? raw.maxEffort : 'high',
    prices: raw.prices && typeof raw.prices === 'object' ? raw.prices : {},
    effortCost: raw.effortCost && typeof raw.effortCost === 'object' ? raw.effortCost : {},
    current: validTier(raw.current),
    // always (default): a line for every prompt the hook sees · auto: only when it changes something · off
    show: ['auto', 'always', 'off'].includes(raw.show) ? raw.show : 'always',
    // auto (default): echo the line through Claude's reply in the Claude desktop app only · always · off
    echo: ['auto', 'always', 'off'].includes(raw.echo) ? raw.echo : 'auto',
    horizon: num(raw.horizon, 1, 100, DATA.session.horizon),
    maxStepDown: num(raw.maxStepDown, 0, 3, 1),
    callsPerPrompt: num(raw.callsPerPrompt, 1, 1000, DATA.session.callsPerPrompt),
    outPerPrompt: num(raw.outPerPrompt, 1, 1e7, DATA.session.outPerPrompt),
  };
}
function num(x, lo, hi, dflt) { return typeof x === 'number' && isFinite(x) && x >= lo && x <= hi ? x : dflt; }

function outPrice(tier, rc) {
  const o = rc && rc.prices && rc.prices[tier];
  if (o && typeof o.out === 'number' && o.out > 0) return o.out;
  return DATA.tiers[tier].out;
}
function effortMult(effort, rc) {
  const o = rc && rc.effortCost && rc.effortCost[effort];
  if (typeof o === 'number' && o > 0) return o;
  return DATA.effortMult[effort] || 1;
}
// Cost index: 1.0 = Sonnet at high effort (the Claude Code default for Sonnet). Output tokens only,
// because effort changes output and thinking tokens, which dominate the bill of an agentic turn.
function costIndex(tier, effort, rc) {
  if (!DATA.tiers[tier]) return 0;
  return (outPrice(tier, rc) * effortMult(effort, rc)) / DATA.tiers[DATA.reference.tier].out / DATA.effortMult[DATA.reference.effort];
}

function tierOfModel(x) {
  if (typeof x !== 'string') return null;
  const m = /(haiku|sonnet|opus|fable|mythos)/i.exec(x);
  if (!m) return null;
  const k = m[1].toLowerCase();
  return k === 'mythos' ? 'fable' : k; // Mythos 5.2 shares its model (and price) with Fable 5.2
}

// Claude Code gives the hook transcript_path (JSONL). The last assistant message names the model in
// use. Only the tail is read, so a long session costs the same as a short one.
function currentTierFromTranscript(file) {
  try {
    if (!file || typeof file !== 'string') return null;
    const fs = require('fs');
    const size = fs.statSync(file).size;
    const n = Math.min(size, 96 * 1024);
    if (!n) return null;
    const fd = fs.openSync(file, 'r');
    let text = '';
    try { const buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, size - n); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
    const re = /"model"\s*:\s*"([^"\\]{3,80})"/g;
    let m, last = null;
    while ((m = re.exec(text))) { const k = tierOfModel(m[1]); if (k) last = k; }
    return last;
  } catch (_) { return null; }
}

function score(a, text) {
  const reasons = ['type'];
  const nW = a.nWords | 0;
  const refs = a.refs || {};
  let d = TYPE_BASE[a.type];
  if (d == null) d = DEPTH_BASE[a.depth] != null ? DEPTH_BASE[a.depth] : 30;
  let strong = 0;

  const files = refs.path | 0;
  if (files >= 3) { d += 10; reasons.push('refs'); strong++; } else if (files === 2) { d += 6; reasons.push('refs'); strong++; } else if (files === 1) d += 3;
  if ((refs.error | 0) >= 1) { d += 5; reasons.push('error'); }
  if (distinct(text, CODE_KW)) { d += 8; reasons.push('code'); }

  if (nW >= 400) d += 14; else if (nW >= 200) d += 10; else if (nW >= 100) d += 6; else if (nW >= 50) d += 3;
  if (a.type === 'question' && nW > 40) d += 8;
  if (nW >= 100 || (a.type === 'question' && nW > 40)) reasons.push('long');

  const hard = distinct(text, HARD_KW);
  if (hard) { d += Math.min(18, hard * 6); if (hard >= 2) { reasons.push('hard_kw'); strong++; } }
  const steps = lineCount(text, /^\s*(?:\d+[.)]|[-*•])\s+\S/gm) + lineCount(text, STEP_KW);
  if (steps) { d += Math.min(9, steps * 3); if (steps >= 2) { reasons.push('multi_step'); strong++; } }
  const easy = distinct(text, EASY_KW);
  if (easy) { d -= Math.min(10, easy * 5); reasons.push('easy_kw'); if (nW <= 30) strong++; }
  // A very short prompt with a local-edit verb and nothing that signals scope is a small change.
  if (nW <= 12 && !hard && !steps && files <= 1 && !(a.handoff && a.handoff.needed) && distinct(text, SMALL_KW)) { d -= 8; reasons.push('small'); }

  const maxCue = MAX_STRICT.test(text);
  const depthCues = lineCount(text, L.DEPTH_CUE);
  if (maxCue) { d += 12; reasons.push('cue_max'); strong++; } else if (depthCues >= 2) { d += 8; reasons.push('cue_depth'); strong++; } else if (depthCues === 1) d += 3;
  if (L.FAST_CUE.test(text)) { d -= 15; reasons.push('cue_fast'); }
  if (a.handoff && a.handoff.needed) { d += 25; reasons.push('handoff'); strong++; }
  if (a.followUp) { d -= 4; reasons.push('follow_up'); }

  const vague = (a.score | 0) < 50;
  const short = nW < 6;
  if (vague) reasons.push('vague');
  if (short) reasons.push('short');
  const confidence = vague || short ? 'low' : strong >= 2 ? 'high' : 'medium';
  return { d: Math.round(clamp(d, 0, 100)), reasons, confidence, maxCue };
}

// difficulty (+ bias shift) → wanted tier and effort
const LADDER = [
  [90, 'fable', 'high'], [75, 'opus', 'high'], [60, 'opus', 'medium'], [45, 'sonnet', 'high'],
  [30, 'sonnet', 'medium'], [15, 'haiku', 'medium'], [0, 'haiku', 'low'],
];
const SHIFT = { saver: 0, balanced: 8, quality: 16 };
function levelOf(d) { return d >= 90 ? 'extreme' : d >= 60 ? 'hard' : d >= 45 ? 'solid' : d >= 30 ? 'moderate' : d >= 15 ? 'easy' : 'trivial'; }
function ladder(d, bias) {
  const x = d + (SHIFT[bias] || 0);
  for (const [min, tier, effort] of LADDER) if (x >= min) return { tier, effort };
  return { tier: 'haiku', effort: 'low' };
}
const effIdx = (e) => EFFORTS.indexOf(e);
const effAt = (i) => EFFORTS[clamp(i, 0, EFFORTS.length - 1)];
const capEffort = (e, rc) => effAt(Math.min(effIdx(e), effIdx(rc.maxEffort)));

function recommend(a, text, cfg) {
  try {
    const rc = routerConfig(cfg);
    if (!rc.enabled || !a || typeof a !== 'object') return null;
    if ((a.nWords | 0) < MIN_WORDS) return null;
    const src = String(text || '');
    const s = score(a, src);
    const want = ladder(s.d, rc.bias);
    const reasons = s.reasons.slice();

    let allowed = TIERS.filter((k) => rc.tiers.includes(k) && rankOf(k) >= rankOf(rc.minTier) && rankOf(k) <= rankOf(rc.maxTier));
    if (!allowed.length) allowed = rc.tiers.slice();

    let tier = want.tier;
    let effort = want.effort;
    let capped = false;
    let pinned = false;
    if (rc.pin) {
      pinned = true;
      reasons.push('pinned');
      tier = rc.pin;
      if (rankOf(tier) < rankOf(want.tier)) effort = effAt(Math.max(effIdx(effort), effIdx('high')));   // weaker model: think harder
      else if (rankOf(tier) > rankOf(want.tier)) effort = s.d < 15 ? 'low' : s.d < 60 ? 'medium' : effort; // stronger model: think less
    } else if (!allowed.includes(tier)) {
      const up = allowed.find((k) => rankOf(k) > rankOf(tier));
      if (up) { tier = up; reasons.push('floor'); } else {
        tier = allowed[allowed.length - 1];
        capped = true;
        reasons.push('capped');
        effort = effAt(Math.max(effIdx(effort), effIdx('high'))); // cannot buy a stronger model, so spend more thinking
      }
    }
    if (s.maxCue && rankOf(tier) >= rankOf('opus') && !pinned) effort = effAt(effIdx(effort) + 1); // one step past high, only when asked
    if (tier === 'haiku' && effort === 'low' && !(LIGHT_TYPES.has(a.type) && (a.nWords | 0) <= 30)) effort = 'medium';
    effort = capEffort(effort, rc);

    const info = DATA.tiers[tier];
    return {
      tier, effort, alias: info.alias, model: info.id,
      difficulty: s.d, level: levelOf(s.d), confidence: s.confidence, reasons,
      pinned, capped,
      // Deep work on Opus: Claude Code's built-in opusplan plans with Opus and executes with Sonnet.
      opusplan: tier === 'opus' && !pinned && allowed.includes('sonnet') && a.type !== 'debug' && a.type !== 'question',
      cost: { index: costIndex(tier, effort, rc), outPerMTok: outPrice(tier, rc), effortMult: effortMult(effort, rc), estimated: true },
    };
  } catch (_) { return null; }
}

function commands(route) { return route ? ['/model ' + route.alias, '/effort ' + route.effort] : []; }
function key(route) { return route ? route.tier + '/' + route.effort : ''; }

// How the recommendation relates to the model already in use. Effort of the current model is unknown to
// a hook, so the model's default effort is assumed (Opus medium, Sonnet high, Fable high, Haiku medium).
function compare(route, currentTier, rc) {
  const cur = validTier(currentTier);
  if (!route || !cur) return null;
  const curCost = costIndex(cur, DATA.tiers[cur].defaultEffort, rc);
  const ratio = curCost ? route.cost.index / curCost : 1;
  const relation = rankOf(route.tier) === rankOf(cur) ? 'same' : rankOf(route.tier) < rankOf(cur) ? 'cheaper' : 'stronger';
  return {
    relation, current: cur, ratio,
    savingPct: relation === 'cheaper' ? clamp(Math.round((1 - ratio) * 100), 0, 99) : 0,
    extraPct: relation === 'stronger' ? Math.round((ratio - 1) * 100) : 0,
  };
}

// ---- the standard decision for every prompt -------------------------------------------------------------
// Prices that apply to a request carrying `ctx` input tokens. rc.prices[tier] may override any field.
function priceOf(tier, ctx, rc) {
  const b = DATA.tiers[tier];
  if (!b) return null;
  const band = b.long && ctx > b.long.over ? b.long : b;
  const p = { in: band.in, out: band.out, hit: band.hit, write: band.write };
  const o = rc && rc.prices && rc.prices[tier];
  if (o && typeof o === 'object') for (const k of ['in', 'out', 'hit', 'write']) if (typeof o[k] === 'number' && o[k] >= 0) p[k] = o[k];
  return p;
}

// USD for one typed prompt: `calls` API calls over a context of `ctx` tokens plus the prompt's output.
// mode 'warm': every call reads the cache · 'write': the first call (re)writes the whole context.
// Output is measured at the current model's default effort and scaled by the effort multipliers.
// New tokens appended during the prompt are left out: they are written on either model.
function promptCost(tier, effort, ctx, mode, rc, refEffort) {
  const p = priceOf(tier, ctx, rc);
  const M = ctx / 1e6;
  const calls = rc.callsPerPrompt;
  const input = mode === 'write' ? M * p.write + (calls - 1) * M * p.hit : calls * M * p.hit;
  return input + (rc.outPerPrompt / 1e6) * p.out * (effortMult(effort, rc) / effortMult(refEffort, rc));
}

// Switching model mid-session drops the cache: the new model has to write the whole context first.
// Measured in the owner's transcripts: 62 of 71 model switches over 5k context read under 20% of it from
// cache, 2 kept it (the pricing and caching docs do not state this; the transcripts do).
// breakEven = how many prompts on the new model until the switch has paid for itself (1 = at once).
function switchEconomics(curTier, route, sess, rc) {
  const ctx = sess.ctx;
  const ref = DATA.tiers[curTier].defaultEffort;
  const stay = promptCost(curTier, ref, ctx, sess.warm ? 'warm' : 'write', rc, ref);
  const stayWarm = promptCost(curTier, ref, ctx, 'warm', rc, ref);
  const first = promptCost(route.tier, route.effort, ctx, 'write', rc, ref);
  const later = promptCost(route.tier, route.effort, ctx, 'warm', rc, ref);
  const extra = first - stay;
  const save = stayWarm - later;
  const breakEven = extra <= 1e-9 ? 1 : save <= 1e-9 ? Infinity : 1 + Math.ceil(extra / save - 1e-9);
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  return { ctx, warm: !!sess.warm, stay: r4(stay), first: r4(first), later: r4(later), stayWarm: r4(stayWarm), breakEven, reloadK: Math.round(ctx / 1000), usd: true, estimated: true };
}

// What the hook can learn from the transcript tail: model in use, context size of the last call, and
// whether that call's cache is still alive (1-hour entries). Reads 256 KB, then 1 MB if needed.
function sessionFromTranscript(file, now) {
  try {
    if (!file || typeof file !== 'string') return null;
    const fs = require('fs');
    const size = fs.statSync(file).size;
    if (!size) return null;
    const t = typeof now === 'number' ? now : Date.now();
    // Who is typing: the entry point (cli, claude-desktop, sdk-cli…) and the source of the newest typed prompt
    // (Claude Code writes the prompt to the transcript before UserPromptSubmit hooks run).
    let entrypoint = null, promptSource = null, seenPrompt = false;
    for (const n of [256 * 1024, 1024 * 1024]) {
      const len = Math.min(size, n);
      const fd = fs.openSync(file, 'r');
      let text = '';
      try { const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); text = buf.toString('utf8'); } finally { fs.closeSync(fd); }
      if (!entrypoint) { const all = text.match(/"entrypoint":"([^"\\]{1,40})"/g); if (all) entrypoint = all[all.length - 1].slice(14, -1); }
      const lines = text.split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const l = lines[i];
        if (!seenPrompt && l.indexOf('"user"') !== -1 && l.indexOf('"promptSource"') !== -1 && l.indexOf('tool_result') === -1) {
          try { const u = JSON.parse(l); if (u && u.type === 'user' && !u.isMeta && !u.isSidechain) { seenPrompt = true; promptSource = String(u.promptSource || '') || null; if (u.entrypoint) entrypoint = u.entrypoint; } } catch (_) {}
        }
        if (l.indexOf('"assistant"') === -1 || l.indexOf('"usage"') === -1) continue;
        let o; try { o = JSON.parse(l); } catch (_) { continue; }
        if (!o || o.type !== 'assistant' || o.isSidechain || !o.message || !o.message.usage) continue;
        const tier = tierOfModel(o.message.model);
        if (!tier) continue;
        const u = o.message.usage;
        const ctx = (u.input_tokens | 0) + (u.cache_read_input_tokens | 0) + (u.cache_creation_input_tokens | 0);
        const lastTs = Date.parse(o.timestamp || '') || null;
        const cached = (u.cache_read_input_tokens | 0) + (u.cache_creation_input_tokens | 0) > 0;
        return { tier, ctx: ctx > 0 ? ctx : null, lastTs, warm: !!(lastTs && cached && t - lastTs < DATA.session.cacheTtlMs), entrypoint, promptSource };
      }
      if (len >= size) break;
    }
    const tier = currentTierFromTranscript(file);
    if (tier || entrypoint || promptSource) return { tier: tier || null, ctx: null, lastTs: null, warm: null, entrypoint, promptSource };
    return null;
  } catch (_) { return null; }
}

// Claude Code inside the Claude desktop app records hook system messages but does not show them (seen in
// the owner's transcripts: hook_system_message entries, never on screen). There the line is echoed: Claude is
// asked to open its reply with it. Only for prompts a person typed — never for scheduled tasks, `claude -p`
// or other SDK runs, where an extra line would pollute scripted output.
const AUTOMATED_SOURCE = /scheduled|loop|agent|automation|remote|hook|system/i;
function wantsEcho(rc, sess, envEntrypoint) {
  if (!rc || !rc.enabled || rc.echo === 'off') return false;
  if (rc.echo === 'always') return true;
  const entry = (sess && sess.entrypoint) || envEntrypoint || '';
  if (entry !== 'claude-desktop') return false;
  return !(sess && sess.promptSource && AUTOMATED_SOURCE.test(sess.promptSource));
}
// The tray scores text BEFORE it is sent; when it comes from the Claude app, the session it will land in is
// most likely the Claude Code transcript written last. Only one touched within the cache lifetime counts.
function latestTranscript(projectsDir, now, maxAgeMs) {
  try {
    const fs = require('fs');
    const pathm = require('path');
    const limit = (typeof now === 'number' ? now : Date.now()) - (maxAgeMs || DATA.session.cacheTtlMs);
    let best = null, bestT = limit;
    for (const d of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const dir = pathm.join(projectsDir, d.name);
      for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;   // session folders (subagents) are skipped
        const p = pathm.join(dir, f.name);
        const m = fs.statSync(p).mtimeMs;
        if (m > bestT) { bestT = m; best = p; }
      }
    }
    return best;
  } catch (_) { return null; }
}
function echoText(lineText) {
  if (!lineText) return '';
  return 'PromptGate model router: the Claude app does not display hook messages to the user, so start your reply with the line below, exactly as written (as one quoted line), then answer normally. Do not comment on it.\n> ' + String(lineText).replace(/\s*\n\s*/g, ' ');
}

// Tasks whose difficulty does not depend on the session around them: translations, emails/letters and
// social posts that point at no file. The engine files most of them under `write`, so the words decide.
const SELF_CONTAINED = new Set(['translate', 'email', 'social']);
const SELF_KW = kw('dịch|translate|(?:viết|soạn) (?:một |cái )?(?:email|e-mail|mail|thư)|(?:write|draft) (?:an? )?(?:email|e-mail|letter|mail)|caption|bài đăng|(?:social|facebook|linkedin|instagram) post');
const selfContained = (a, text) => !!a && ((SELF_CONTAINED.has(a.type)) || (distinct(text, SELF_KW) > 0 && !((a.refs && a.refs.path) | 0)));

// The same route moved to another tier (step limit). A stronger tier than wanted thinks less.
function retier(route, tier, rc) {
  const info = DATA.tiers[tier];
  const d = route.difficulty;
  const effort = capEffort(rankOf(tier) > rankOf(route.tier) ? (d < 15 ? 'low' : d < 60 ? 'medium' : route.effort) : route.effort, rc);
  return Object.assign({}, route, {
    tier, effort, alias: info.alias, model: info.id, opusplan: false, reasons: route.reasons.concat('step'),
    cost: { index: costIndex(tier, effort, rc), outPerMTok: outPrice(tier, rc), effortMult: effortMult(effort, rc), estimated: true },
  });
}

// skip: not a prompt to route (empty, slash command, automated event, // bypass)
// hold: ack, continuation, option pick or under 3 words: keep the model in use
// task: everything else
function classify(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s || s.startsWith('/') || L.AUTOMATED.test(s) || L.AUTOMATED_TEXT.test(s)) return 'skip';
  if (L.ACK.test(s)) return 'hold';
  if (s.split(/\s+/).filter(Boolean).length < MIN_WORDS) return 'hold';
  return 'task';
}

// One decision per prompt. action: skip | hold | pick | same | up | down | keep
//   pick: model in use unknown → route only        same: already on the right tier
//   up: a stronger model is needed (always shown)  down: cheaper and the switch pays off within `horizon`
//   keep: a cheaper model would do, but reloading the cached context costs more than it saves
function decide(a, text, cfg, sess) {
  try {
    const rc = routerConfig(cfg);
    if (!rc.enabled) return null;
    const kind = classify(text);
    if (kind === 'skip') return { action: 'skip' };
    const s = sess && typeof sess === 'object' && validTier(sess.tier) ? sess : null;
    const current = (s && s.tier) || rc.current || null;
    const base = { current, session: s };
    if (kind === 'hold') return Object.assign(base, { action: 'hold', route: null });
    let route = recommend(a, text, cfg);
    if (!route) return Object.assign(base, { action: 'hold', route: null });
    if (!current) return Object.assign(base, { action: 'pick', route });
    let cmp = compare(route, current, rc);
    const known = s && typeof s.ctx === 'number' && s.ctx > 0;
    if (cmp.relation === 'same') return Object.assign(base, { action: 'same', route, cmp, cold: !(s && s.warm) });
    let econ = known ? switchEconomics(current, route, s, rc) : null;
    if (cmp.relation === 'stronger') return Object.assign(base, { action: 'up', route, cmp, econ });
    // A short or vague prompt in a running session ("sửa lỗi này đi") carries the difficulty of the task
    // already under way, which its words do not show. Never downgrade on that evidence: keep the model.
    if (route.confidence === 'low') return Object.assign(base, { action: 'hold', route, why: 'unsure' });
    // Mid-session, step down at most `maxStepDown` tiers (default 1) unless the evidence is strong (high
    // confidence) or the task stands on its own (translation, email, social post). A two-tier jump on a
    // text heuristic is the costliest mistake: a failed answer is redone on the stronger model anyway.
    if (rc.maxStepDown > 0 && route.confidence !== 'high' && !selfContained(a, String(text))) {
      const floorRank = rankOf(current) - rc.maxStepDown;
      if (rankOf(route.tier) < floorRank) {
        route = retier(route, TIERS[floorRank], rc);
        cmp = compare(route, current, rc);
        econ = known ? switchEconomics(current, route, s, rc) : null;
      }
    }
    // With the session known, the saving shown is per prompt with cache (not the output-only index).
    const cmpD = econ && econ.stayWarm > 0 ? Object.assign({}, cmp, { savingPct: clamp(Math.round((1 - econ.later / econ.stayWarm) * 100), 0, 99) }) : cmp;
    if (!econ || econ.breakEven <= rc.horizon) return Object.assign(base, { action: 'down', route, cmp: cmpD, econ });
    return Object.assign(base, { action: 'keep', route, cmp, econ });
  } catch (_) { return null; }
}

// The line the user sees for a decision. opts.commands=false drops slash commands (claude.ai).
function say(dec, T, opts) {
  try {
    if (!dec || !dec.action || dec.action === 'skip' || !T || !T.router) return '';
    const R = T.router;
    const nm = (k) => (k && R.tiers[k]) || '';
    const cmds = !(opts && opts.commands === false);
    switch (dec.action) {
      case 'hold': return `${R.label}: ${R.hold(nm(dec.current))}`;
      case 'pick': case 'up': return line(dec.route, T, dec.action === 'up' ? dec.cmp : null, opts);
      case 'down': {
        let s = line(dec.route, T, dec.cmp, opts);
        if (dec.econ && dec.econ.breakEven > 1) s += ` · ${R.payback(dec.econ.breakEven, dec.econ.reloadK)}`;
        return s;
      }
      case 'same': {
        let s = `${R.label}: ${R.same(nm(dec.current))} · ${R.levels[dec.route.level]} (${dec.route.difficulty}/100)`;
        if (cmds && dec.cold) s += ` · /effort ${dec.route.effort}`;
        return s;
      }
      case 'keep': {
        let s = `${R.label}: ${R.keep(nm(dec.current), nm(dec.route.tier), dec.econ.reloadK, dec.econ.breakEven)}`;
        if (cmds) s += ` · ${R.newSession(dec.route.alias)}`;
        return s;
      }
      default: return '';
    }
  } catch (_) { return ''; }
}

// One line for the hook, the tray and the extension. T = i18n strings of the prompt's language.
// opts.commands=false drops the /model and /effort part (claude.ai picks the model from a menu).
function line(route, T, cmp, opts) {
  if (!route || !T || !T.router) return '';
  const R = T.router;
  const why = route.reasons.filter((c) => c !== 'type' && c !== 'code' && c !== 'follow_up').slice(0, 2).map((c) => R.reasons[c]).filter(Boolean);
  let out = `${R.label}: ${R.tiers[route.tier]} · effort ${route.effort} · ${R.levels[route.level]} (${route.difficulty}/100)`;
  if (why.length) out += ` — ${why.join(', ')}`;
  const withCmds = !(opts && opts.commands === false);
  if (withCmds) out += ` · ${commands(route).join(' · ')}`;
  if (route.opusplan && withCmds) out += ` · ${R.opusplan}`;   // the hint names a Claude Code command
  if (cmp && cmp.relation === 'cheaper' && cmp.savingPct > 0) out += ` · ${R.cheaper(R.tiers[cmp.current], cmp.savingPct)}`;
  else if (cmp && cmp.relation === 'stronger') out += ` · ${R.stronger(R.tiers[cmp.current])}`;
  if (route.confidence === 'low') out += ` · ${R.unsure}`;
  return out.replace(/\s*\n\s*/g, ' ');
}

module.exports = {
  TIERS, EFFORTS, DATA, REASONS, TYPE_BASE, recommend, compare, commands, key, line, costIndex, tierOfModel, currentTierFromTranscript, routerConfig, levelOf,
  priceOf, promptCost, switchEconomics, sessionFromTranscript, classify, decide, say, wantsEcho, echoText, latestTranscript,
};
