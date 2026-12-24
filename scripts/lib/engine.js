'use strict';
// PromptGate scoring + rewrite engine. Deterministic, dependency-free, well under 1 ms per prompt.
const L = require('./lexicon');
const { fixSpelling } = require('./spell');

// JS \b is ASCII-only, which breaks on Vietnamese letters (đ, ư, ơ...). Rewrite \b into
// Unicode-aware lookarounds and force the u flag.
function fixB(re) {
  const src = re.source.replace(/\\b/g, '(?:(?<![\\p{L}\\p{N}_])|(?![\\p{L}\\p{N}_]))');
  const flags = re.flags.includes('u') ? re.flags : re.flags + 'u';
  return new RegExp(src, flags);
}
const R = {
  ACK: fixB(L.ACK), AUTOMATED: L.AUTOMATED, AUTOMATED_TEXT: L.AUTOMATED_TEXT,
  VAGUE_VERBS: fixB(L.VAGUE_VERBS), VAGUE_REFS: fixB(L.VAGUE_REFS), QUESTION: fixB(L.QUESTION),
  OUTPUT: fixB(L.OUTPUT), CONSTRAINT: fixB(L.CONSTRAINT), ACCEPTANCE: fixB(L.ACCEPTANCE),
  DEPTH_CUE: fixB(L.DEPTH_CUE), FAST_CUE: fixB(L.FAST_CUE), MAX_CUE: fixB(L.MAX_CUE),
  FILLER: L.FILLER.map(fixB),
  LEAD_FILLER: (L.LEAD_FILLER || []).map(fixB),
  REFS: Object.fromEntries(Object.entries(L.REFS).map(([k, v]) => [k, fixB(v)])),
  VI_WORDS: new RegExp(fixB(L.VI_WORDS).source, 'giu'),
};
const MAX = { goal: 25, context: 15, output: 15, constraints: 15, acceptance: 10, economy: 10, depth: 10 };

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const kwRe = (kw) => new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRe(kw).replace(/\s+/g, '\\s+') + '(?![\\p{L}\\p{N}_])', 'iu');
const VERB_RE = new RegExp('(?<![\\p{L}\\p{N}_])(?:' + [...L.VERBS.vi, ...L.VERBS.en].map(escapeRe).join('|') + ')(?![\\p{L}\\p{N}_])', 'iu');
const PROPER_RE = /(?<=[\s(,:;])[A-Z][a-z]{2,}(?:[A-Z][a-z]+)*(?![\p{L}])/gu;

// Multi-session cues (SPEC-handoff-structure §1). Phrases match whole words, case-insensitive.
const HANDOFF_CUE_RES = ['tiếp tục', 'làm tiếp', 'phiên trước', 'hôm qua', 'lần trước', 'dở dang', 'dự án', 'hằng ngày', 'mỗi sáng', 'hẹn giờ', 'xuyên đêm', 'scheduled', 'overnight', 'continue', 'resume', 'pick up', 'where we left off', 'long-running'].map(kwRe);
const HANDOFF_NAMED = /(?<![\p{L}\p{N}_])(?:HANDOFF|GOAL)\.md(?![\p{L}\p{N}_])/iu;
// A folder path: a Windows drive path (to a comma, semicolon or end of line), or ~/ or ./ at a word start.
function handoffPath(text) {
  const drive = text.match(/[A-Za-z]:\\[^\n,;"<>|]+/);
  if (drive) return drive[0].replace(/[\s.!?]+$/, '');
  const rel = text.match(/(?:^|\s)((?:~|\.)\/\S+)/);
  return rel ? rel[1].replace(/[.,;:!?)]+$/, '') : '';
}
const count = (text, re) => { const m = text.match(re); return m ? m.length : 0; };
const words = (text) => text.trim().split(/\s+/).filter(Boolean);
const sentences = (text) => text.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const normalize = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

function detectLang(text, pref) {
  if (pref && pref !== 'auto') return pref;
  if (L.VI_CHARS.test(text)) return 'vi';
  return count(text, R.VI_WORDS) >= 2 ? 'vi' : 'en';
}

function refs(text) {
  const out = { total: 0 };
  for (const [k, re] of Object.entries(R.REFS)) { const n = count(text, re); out[k] = n; out.total += n; }
  // Proper nouns mid-sentence (Electron, Kahoot, Render, Neon…) ground the request too.
  out.proper = Math.min(2, count(text, PROPER_RE));
  out.total += out.proper;
  return out;
}

// Cache compiled keyword regexes per pack object.
const kwCache = new WeakMap();
function compiled(pack) {
  let c = kwCache.get(pack);
  if (c) return c;
  c = {};
  for (const [type, def] of Object.entries(pack.types || {})) {
    const kws = [...((def.keywords && def.keywords.vi) || []), ...((def.keywords && def.keywords.en) || [])];
    c[type] = kws.map(kwRe);
  }
  kwCache.set(pack, c);
  return c;
}

function classify(text, pack) {
  const trimmed = text.trim();
  const isQ = R.QUESTION.test(trimmed) || /\?\s*$/.test(trimmed);
  const nW = words(trimmed).length;
  const comp = compiled(pack);
  const scores = {};
  for (const [type, res] of Object.entries(comp)) {
    let n = 0;
    for (const re of res) if (re.test(trimmed)) n += 1;
    scores[type] = n * ((pack.types[type] && pack.types[type].weight) || 1);
  }
  if (isQ && nW <= 30 && !(scores.build > 0) && !(scores.debug > 0) && !(scores.ops > 0)) return { type: 'question', isQ, scores };
  const order = pack.priority || ['debug', 'ops', 'build', 'analyze', 'review', 'write', 'edit'];
  let best = 'general', bestN = 0;
  for (const t of order) if ((scores[t] || 0) > bestN) { best = t; bestN = scores[t]; }
  for (const t of Object.keys(scores)) if (!order.includes(t) && t !== 'question' && t !== 'general' && scores[t] > bestN) { best = t; bestN = scores[t]; }
  if (bestN === 0) return { type: isQ ? 'question' : 'general', isQ, scores };
  return { type: best, isQ, scores };
}

function analyze(text, opts) {
  opts = opts || {};
  const pack = opts.pack;
  if (!pack || !pack.types) throw new Error('analyze() needs a loaded pack');
  const trimmed = text.trim();
  const lang = detectLang(trimmed, opts.language);
  const nW = words(trimmed).length;
  const cls = classify(trimmed, pack);
  const type = cls.type;
  const tdef = pack.types[type] || pack.types.general || {};
  let depth = tdef.depth || 'standard';
  if (R.FAST_CUE.test(trimmed)) depth = 'light';
  else if (R.MAX_CUE.test(trimmed)) depth = 'deep';
  // A how-to question ("làm sao để deploy…?") is answered, not built: no deep plan without an explicit cue.
  if (L.HOWTO.test(trimmed) && depth === 'deep' && !R.MAX_CUE.test(trimmed) && count(trimmed, R.DEPTH_CUE) === 0) depth = 'standard';
  const refc = refs(trimmed);
  const base = Object.assign({ output: 3, constraints: 3, acceptance: 3 }, tdef.baseline || {});
  // Follow-up turns (3rd+ prompt in a session) lean on earlier context: relax grounding demands.
  const followUp = !!opts.followUp;
  if (followUp) { base.output = Math.max(base.output, 6); base.constraints = Math.max(base.constraints, 6); base.acceptance = Math.max(base.acceptance, 4); }
  const dims = {};

  // Goal (25)
  const head = sentences(trimmed).slice(0, 2).join('. ');
  const hasVerb = VERB_RE.test(head) || VERB_RE.test(trimmed);
  const specificity = refc.total + Math.floor(count(trimmed, /\b\d+\b/g) / 2);
  let goal = 0;
  if (hasVerb || cls.isQ) goal += 10;
  goal += specificity >= 2 ? 10 : specificity >= 1 ? 6 : nW >= 12 ? 3 : 0;
  goal += nW >= 6 ? 5 : 2;
  const vagueRefs = refc.total === 0 ? Math.min(2, count(trimmed, R.VAGUE_REFS)) : 0;
  const vagueVerbs = specificity === 0 ? Math.min(2, count(trimmed, R.VAGUE_VERBS)) : 0;
  goal -= Math.min(15, Math.round((vagueRefs * 6 + vagueVerbs * 4) * (followUp ? 0.5 : 1)));
  dims.goal = clamp(Math.round(goal), 0, MAX.goal);

  // Context (15)
  const need = followUp ? 'low' : (tdef.needsContext || 'medium');
  const table = { high: [3, 10, 15], medium: [7, 12, 15], low: [10, 15, 15] };
  dims.context = (table[need] || table.medium)[Math.min(2, refc.total)];

  // Output (15)
  const o = count(trimmed, R.OUTPUT);
  dims.output = o >= 2 ? 15 : o === 1 ? 9 : clamp(base.output, 0, 15);

  // Constraints (15)
  const c = count(trimmed, R.CONSTRAINT);
  dims.constraints = c >= 2 ? 15 : c === 1 ? 9 : clamp(base.constraints, 0, 15);

  // Acceptance (10)
  const a = count(trimmed, R.ACCEPTANCE);
  dims.acceptance = a >= 2 ? 10 : a === 1 ? 6 : clamp(base.acceptance, 0, 10);

  // Economy (10)
  let filler = 0;
  for (const re of R.FILLER) filler += count(trimmed, re);
  let eco = 10 - 3 * filler;
  const long = nW > 250 && refc.total < 2;
  if (long) eco -= 3;
  const freq = {};
  for (const w of words(normalize(trimmed))) { if (w.length < 4 || L.STOPWORDS.has(w)) continue; freq[w] = (freq[w] || 0) + 1; }
  const repeated = Object.values(freq).some((n) => n >= 5);
  if (repeated) eco -= 2;
  dims.economy = clamp(eco, 0, MAX.economy);

  // Depth fit (10)
  const cue = count(trimmed, R.DEPTH_CUE) > 0;
  dims.depth = depth === 'deep' ? (cue ? 10 : followUp ? 7 : 3) : depth === 'standard' ? (cue ? 10 : 7) : (cue ? 7 : 10);

  // Multi-session handoff (SPEC §1): a cue or a folder path means the work spans sessions.
  const hpath = handoffPath(trimmed);
  const hcue = hpath !== '' || HANDOFF_CUE_RES.some((re) => re.test(trimmed));
  const handoff = { needed: opts.handoff !== false && hcue, present: HANDOFF_NAMED.test(trimmed), path: hpath };
  const score = Object.values(dims).reduce((s, v) => s + v, 0);
  const missing = [];
  for (const k of ['goal', 'context', 'output', 'constraints', 'acceptance', 'depth']) {
    if (dims[k] < MAX[k] * 0.5) missing.push(k);
  }
  missing.sort((x, y) => dims[x] / MAX[x] - dims[y] / MAX[y]);
  return {
    lang, type, depth, followUp, nWords: nW, refs: refc, dims, max: MAX, score,
    missing, excess: { filler, long, repeated },
    flags: { hasVerb, isQ: cls.isQ, cue },
    handoff,
  };
}

// The lookbehinds only skip starts that cannot match, so a long run of blanks or dots stays linear.
function tidyPunct(t) {
  return t
    .replace(/(?<!\s)\s+([,.!?;:])/g, '$1')           // "word ," → "word,"
    .replace(/([,.!?;:])[\s,.!?;:]+(?=\S)/g, '$1 ')  // ",  !?" clusters inside → single mark + space
    .replace(/(?<![\s,.!?;:])[\s,.!?;:]*([.!?])[\s,;:]*$/, '$1') // trailing cluster → one terminal mark
    .replace(/[,;:]+$/, '')                           // dangling comma/semicolon at the end
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s*[,.;:!?]+\s*/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Politeness is cut from the rewrite only where it frames the request: a run of filler at the very
// start or the very end of the prompt. Anywhere else it is usually the request itself ("viết email
// xin lỗi khách", "a thank you note", "a sign saying please wait"), so it stays.
const EDGE_PHRASES = [...L.FILLER_PHRASES, ...L.FILLER_EDGE].map(fixB);
const PARTICLES = fixB(L.FILLER_PARTICLES);
const GAP = /^[\s,;.!?…]*$/;                        // all that may lie between filler and the edge, or more filler
const SET_OFF_BEFORE = /(?:^|[,;.!?…])\s*$/;
const SET_OFF_AFTER = /^\s*(?:[,;!?…]|\.+(?:\s|$)|$)/;
const HANDED_OVER = /(?::\s|["“‘«])[^.!?…\n]*$/;    // after "label: " or a quote mark comes text to work on, not filler
const GLUE = '\\/.@#-';                             // thanks.js, say-thanks, @please: a name, not a courtesy

function fillerSpans(t) {
  const found = [];
  const scan = (re, phrase) => {
    for (const m of t.matchAll(re)) {
      const s = m.index, e = s + m[0].length;
      const glued = (s > 0 && GLUE.includes(t[s - 1])) || (e < t.length && GLUE.includes(t[e]) && /[\p{L}\p{N}_]/u.test(t[e + 1] || ''));
      if (!glued) found.push({ s, e, text: m[0], phrase });
    }
  };
  for (const re of EDGE_PHRASES) scan(re, true);
  scan(PARTICLES, false);
  found.sort((x, y) => x.s - y.s || y.e - x.e);
  const spans = [];
  for (const sp of found) if (!spans.length || sp.s >= spans[spans.length - 1].e) spans.push(sp);
  return spans;
}

function cutEdgeFiller(t) {
  const spans = fillerSpans(t);
  const cut = new Set();
  // In from the start, as long as nothing but gaps and filler has been met.
  let i = 0;
  for (let pos = 0; i < spans.length; i++) {
    const sp = spans[i], next = spans[i + 1];
    if (!GAP.test(t.slice(pos, sp.s))) break;
    const apart = SET_OFF_AFTER.test(t.slice(sp.e)) || (next && !t.slice(sp.e, next.s).trim());
    if (sp.phrase && L.FILLER_DETACHED.test(sp.text) && !apart) break;
    cut.add(sp);
    pos = sp.e;
  }
  // In from the end, the same way.
  const tail = [];
  let end = t.length;
  for (let j = spans.length - 1; j >= i; j--) {
    const sp = spans[j], prev = spans[j - 1];
    if (!GAP.test(t.slice(sp.e, end))) break;
    if (sp.phrase && L.FILLER_OPENERS.test(sp.text)) break;
    const apart = SET_OFF_BEFORE.test(t.slice(0, sp.s)) || (prev && !t.slice(prev.e, sp.s).trim());
    if (sp.phrase && L.FILLER_DETACHED.test(sp.text) && !apart) break;
    tail.push(sp);
    end = sp.s;
  }
  if (!HANDED_OVER.test(t.slice(0, end))) for (const sp of tail) cut.add(sp);
  let out = '', at = 0;
  for (const sp of spans) if (cut.has(sp)) { out += t.slice(at, sp.s) + ' '; at = sp.e; }
  // Particles sit at the end of a clause by definition ("…cho khách sạn nhé, đẹp chút"): cut wherever they are.
  return (out + t.slice(at)).replace(PARTICLES, ' ');
}

function cleanFiller(text) {
  let t = tidyPunct(cutEdgeFiller(fixSpelling(text.trim())));
  for (let i = 0; i < 2; i++) {
    for (const re of R.LEAD_FILLER) t = t.replace(re, (m, off) => (off === 0 ? '' : ' '));
    t = tidyPunct(cutEdgeFiller(t)); // a lead-in just removed may have uncovered filler: "Ok, làm ơn sửa…"
  }
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function rewrite(text, a, pack, T) {
  const tdef = pack.types[a.type] || pack.types.general || {};
  const lines = [];
  const core = cleanFiller(text);
  lines.push(`${T.labels.goal}: ${core}`);
  const needCtx = (tdef.needsContext || 'medium') !== 'low';
  if (a.type !== 'question') {
    if (a.dims.context < 10 && needCtx) {
      const ph = (tdef.ph && tdef.ph.context && tdef.ph.context[a.lang]) || T.ph.context;
      lines.push(`${T.labels.context}: ⟨${ph}⟩`);
    }
    if (a.dims.output < 9) {
      const d = tdef.defaults && tdef.defaults.output && tdef.defaults.output[a.lang];
      lines.push(`${T.labels.output}: ${d || '⟨' + T.ph.output + '⟩'}`);
    }
    if (a.dims.constraints < 9 && tdef.askConstraints !== false) lines.push(`${T.labels.constraints}: ⟨${T.ph.constraints}⟩`);
    if (a.dims.acceptance < 6) {
      const d = tdef.defaults && tdef.defaults.done && tdef.defaults.done[a.lang];
      if (d) lines.push(`${T.labels.done}: ${d}`);
    }
  }
  if (!a.flags.cue) {
    if (a.depth === 'deep') lines.push(T.deepLine);
    else if (a.depth === 'standard' && a.type !== 'question') lines.push(T.standardLine);
  }
  return lines.join('\n');
}

function describeExcess(a, T) {
  const parts = [];
  if (a.excess.filler) parts.push(T.excessFiller(a.excess.filler));
  if (a.excess.long) parts.push(T.excessLong);
  return parts.join(', ');
}
function tipFor(a, T) {
  const k = a.missing[0] || (a.excess.filler ? 'economy' : null);
  const dim = k ? T.tips[k] : '';
  const hb = a.handoff && a.handoff.needed && !a.handoff.present ? T.tips.handoff : '';
  return [dim, hb].filter(Boolean).join(' ');
}

// The handoff block (01_MASTER-PROMPT.md, mục B) in the prompt's language. No folder → placeholder.
function handoffBlock(T, folder) { return T.handoff.block(folder || T.handoff.folderPh); }
// Lines for version C when the prompt is multi-session and does not name the handoff files yet.
function handoffLines(a, T) {
  return a.handoff && a.handoff.needed && !a.handoff.present ? handoffBlock(T, a.handoff.path).split('\n') : [];
}

function formatBlock(a, suggestion, T, viaLlm) {
  const miss = a.missing.map((k) => T.dims[k]).join(', ');
  const ex = describeExcess(a, T);
  const out = [T.block.header(a.score, T.types[a.type] || a.type, T.depth[a.depth])];
  const line2 = [];
  if (miss) line2.push(`${T.block.missing}: ${miss}`);
  if (ex) line2.push(`${T.block.excess}: ${ex}`);
  if (line2.length) out.push(line2.join(' · '));
  const tip = tipFor(a, T);
  if (tip) out.push(`${T.block.tip}: ${tip}`);
  out.push(T.block.sugHeader + (viaLlm ? ' ' + T.block.llm : ''));
  out.push(suggestion.length > 6000 ? suggestion.slice(0, 6000) + '…' : suggestion);
  out.push(T.block.sugFooter);
  out.push(T.block.bypass);
  return out.join('\n');
}
function formatSystem(a, T) {
  const miss = a.missing.slice(0, 2).map((k) => T.dims[k]).join(', ');
  return T.sys(a.score, T.types[a.type] || a.type, miss, tipFor(a, T));
}
function formatDims(a, T) {
  return Object.keys(MAX).map((k) => `${T.dims[k]} ${a.dims[k]}/${MAX[k]}`).join(' · ');
}

module.exports = { R, MAX, words, normalize, detectLang, classify, analyze, rewrite, cleanFiller, tidyPunct, formatBlock, formatSystem, formatDims, tipFor, describeExcess, handoffPath, handoffBlock, handoffLines };