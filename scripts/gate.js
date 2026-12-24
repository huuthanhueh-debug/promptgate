#!/usr/bin/env node
'use strict';
// PromptGate UserPromptSubmit hook. Reads the hook payload on stdin, writes JSON on stdout.
// Fail-open by design: any internal error → empty JSON → the prompt goes through untouched.
//
// Weak prompt (score < blockBelow):
//   action=suggest (default): never blocks. Injects an instruction so Claude writes 3 expert
//     rewrites (Lean / Standard / Deep) with the gaps filled from conversation context and offers
//     them as clickable choices (AskUserQuestion). Nothing to retype.
//   action=block: classic gate — block + rule-based rewrite in the message, user resends.
const cfgm = require('./lib/config');
const packs = require('./lib/packs');
const E = require('./lib/engine');
const R = require('./lib/router');
const L = require('./lib/lexicon');
const { t } = require('./lib/i18n');

function out(o) { process.stdout.write(JSON.stringify(o || {})); process.exit(0); }

async function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    const timer = setTimeout(() => resolve(raw), 1500);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (d) => { raw += d; });
    process.stdin.on('end', () => { clearTimeout(timer); resolve(raw); });
    process.stdin.on('error', () => { clearTimeout(timer); resolve(raw); });
  });
}

async function main() {
  const raw = await readStdin();
  let input = {};
  try { input = JSON.parse(raw); } catch (_) { return out({}); }
  const prompt = String(input.prompt || '');
  const trimmed = prompt.trim();
  const cfg = cfgm.loadConfig(input.cwd);
  const session = input.session_id || 'unknown';
  const pass = (why) => { cfgm.appendLog({ session, action: 'skip', why }); return out({}); };

  if (cfg.mode === 'off') return out({});
  if (input.agent_id || input.agent_type) return out({});
  if (!trimmed) return out({});
  if (trimmed.startsWith('//')) return pass('bypass');
  if (trimmed.startsWith('/')) return out({});
  if (L.AUTOMATED.test(trimmed) || L.AUTOMATED_TEXT.test(trimmed)) return out({});

  // Model router (scripts/lib/router.js, docs/model-router.md): one decision for every prompt that gets
  // this far — switch down, switch up, keep, or hold (ack / continuation / under 3 words). It knows the
  // model in use, the context size and whether the cache is warm from the transcript tail, so it never
  // tells you to drop a 400k cached context for a saving that only pays off many prompts later.
  // show=always (default): a line on every prompt · auto: only when the model should change · off.
  // Fail-open: any error means no line.
  let rc = null, sess = null;
  try { rc = R.routerConfig(cfg); if (rc.enabled && rc.show !== 'off') sess = R.sessionFromTranscript(input.transcript_path, Date.now()); } catch (_) { rc = null; }
  // The Claude desktop app does not show hook system messages: there Claude repeats the line atop its reply.
  let echoOn = false;
  try { echoOn = !!rc && R.wantsEcho(rc, sess, process.env.CLAUDE_CODE_ENTRYPOINT); } catch (_) { echoOn = false; }
  const echoFor = (l) => (echoOn && l ? R.echoText(l) : '');
  const pack = packs.load();
  // "ok" or "tiếp" says nothing about the language: use the language of the session's last scored prompt.
  const langOf = (s) => {
    if (cfg.language === 'vi' || cfg.language === 'en') return cfg.language;
    try { const last = (cfgm.loadState()[session] || {}).lastLang; if (last && E.words(s).length < cfg.minWords) return last; } catch (_) {}
    return E.detectLang(s);
  };
  const routeLine = (analysis) => {
    if (!rc || !rc.enabled || rc.show !== 'always') return '';
    try {
      const a0 = analysis || (E.words(trimmed).length >= 3 ? E.analyze(trimmed, { pack, language: cfg.language }) : null);
      const d0 = R.decide(a0, trimmed, cfg, sess);
      return R.say(d0, t(d0 && d0.action === 'hold' ? langOf(trimmed) : a0 ? a0.lang : langOf(trimmed)));
    } catch (_) { return ''; }
  };
  // Prompts the scorer does not touch still get their model line, and nothing else.
  const onlyRoute = (analysis) => {
    const l = routeLine(analysis);
    if (!l) return out({});
    const o = { systemMessage: l };
    if (echoFor(l)) o.hookSpecificOutput = { hookEventName: 'UserPromptSubmit', additionalContext: echoFor(l) };
    return out(o);
  };

  if (E.R.ACK.test(trimmed)) return onlyRoute(null);
  if (E.words(trimmed).length < cfg.minWords) return onlyRoute(null);

  const state = cfgm.loadState();
  const st = state[session] || {};
  const now = Date.now();
  st.lastSeen = new Date(now).toISOString();
  st.turns = (st.turns || 0) + 1;
  const followUp = st.turns > 2;
  if (st.lastBlockTs && now - Date.parse(st.lastBlockTs) < cfg.cooldownSec * 1000) {
    delete st.lastBlockTs; state[session] = st; cfgm.saveState(state);
    cfgm.appendLog({ session, action: 'skip', why: 'cooldown' });
    return onlyRoute(null);
  }
  if (st.lastSuggestionHead && E.normalize(trimmed).includes(st.lastSuggestionHead)) {
    delete st.lastSuggestionHead; state[session] = st; cfgm.saveState(state);
    cfgm.appendLog({ session, action: 'skip', why: 'accepted' });
    return onlyRoute(null);   // the rewrite you picked is exactly the prompt worth routing
  }

  const a = E.analyze(trimmed, { pack, language: cfg.language, followUp, handoff: !(cfg.handoff && cfg.handoff.enabled === false) });
  const blockAt = followUp ? cfg.blockBelow - 10 : cfg.blockBelow;
  const T = t(a.lang);
  const typeLabel = T.types[a.type] || a.type;
  const depthLabel = T.depth[a.depth] || a.depth;
  const base = { session, score: a.score, type: a.type, depth: a.depth, lang: a.lang, words: a.nWords, missing: a.missing, followUp };
  st.lastLang = a.lang;

  let dec = null;
  try {
    dec = rc && rc.enabled ? R.decide(a, trimmed, cfg, sess) : null;
    if (dec && dec.route) Object.assign(base, { rt: dec.route.tier, re: dec.route.effort, rd: dec.route.difficulty, ra: dec.action });
  } catch (_) { dec = null; }
  const takeRoute = (passBranch) => {
    if (!dec || !rc || rc.show === 'off' || dec.action === 'skip') return '';
    if (rc.show === 'always') return R.say(dec, T);
    // show=auto: the quieter behaviour of 1.4 — only when the model should change, once per session.
    if (dec.action === 'hold' || dec.action === 'same' || dec.action === 'keep') return '';
    const k = dec.action + '|' + R.key(dec.route) + '|' + (dec.current || '');
    if (st.lastRoute === k || (passBranch && dec.action === 'pick')) return '';
    st.lastRoute = k;
    return R.say(dec, T);
  };

  if (a.score < blockAt) {
    const skeleton = E.rewrite(trimmed, a, pack, T);
    if (cfg.action !== 'block') {
      // suggest mode: Claude fills the gaps and offers A/B/C as buttons. No block, no retyping.
      const rec = a.depth === 'deep' ? 'C' : a.depth === 'light' ? 'A' : 'B';
      const missing = a.missing.map((k) => T.dims[k]).join(', ');
      const spellNote = '\nSpelling: in all 3 versions, silently fix every spelling, typo, Vietnamese tone-mark (hỏi/ngã) and teen-code shorthand error in the user\'s words (both English and Vietnamese); keep code, paths, URLs and names exactly as written.';
      const ctx = T.suggest({ score: a.score, typeLabel, depthLabel }, missing, rec, skeleton, E.handoffLines(a, T).join('\n')) + spellNote;
      const rl = takeRoute(false);
      state[session] = st; cfgm.saveState(state);
      cfgm.appendLog(Object.assign(base, { action: 'suggest' }));
      const ec = echoFor(rl) ? '\n\n' + echoFor(rl) : '';
      return out({ systemMessage: T.suggestSys(a.score, typeLabel) + (rl ? '\n' + rl : ''), hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: ctx.slice(0, 9500 - ec.length) + ec } });
    }
    let suggestion = skeleton;
    let viaLlm = false;
    if (cfg.brain === 'llm') {
      try {
        const brain = require('./lib/brain-llm');
        const s = await brain.rewrite(trimmed, a, cfg, T);
        if (s) { suggestion = s; viaLlm = true; }
      } catch (_) {}
    }
    const rlb = takeRoute(false);
    const reason = E.formatBlock(a, suggestion, T, viaLlm) + (rlb ? '\n' + rlb : '');
    const head = E.normalize(suggestion.split('\n')[0].replace(/^[^:]{1,20}:\s*/, '')).slice(0, 60);
    st.lastBlockTs = new Date(now).toISOString();
    if (head.length >= 12) st.lastSuggestionHead = head;
    state[session] = st; cfgm.saveState(state);
    cfgm.appendLog(Object.assign(base, { action: 'block', llm: viaLlm }));
    return out({
      decision: 'block',
      reason,
      hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: cfg.showOriginal ? false : true },
    });
  }

  const showBand = a.score < cfg.showBelow;
  const rlm = takeRoute(!showBand);
  state[session] = st; cfgm.saveState(state);

  if (showBand) {
    const sys = E.formatSystem(a, T);
    const o = { systemMessage: sys + (rlm ? '\n' + rlm : ''), hookSpecificOutput: { hookEventName: 'UserPromptSubmit' } };
    const ctx = [];
    if (cfg.echo !== false) ctx.push(T.echo(sys));
    if (cfg.inject !== false && a.depth === 'deep' && !a.flags.cue) ctx.push(T.inject(typeLabel));
    if (echoFor(rlm)) ctx.push(echoFor(rlm));
    if (ctx.length) o.hookSpecificOutput.additionalContext = ctx.join('\n');
    cfgm.appendLog(Object.assign(base, { action: 'show' }));
    return out(o);
  }

  cfgm.appendLog(Object.assign(base, { action: 'pass' }));
  if (rlm) return out(echoFor(rlm) ? { systemMessage: rlm, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: echoFor(rlm) } } : { systemMessage: rlm });
  return out({});
}

main().catch(() => out({}));