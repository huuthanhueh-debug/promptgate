'use strict';
// PromptGate model router tests: given a prompt, which Claude model and effort level is enough?
// Covers the pure router (scripts/lib/router.js), its config switches, the transcript reader,
// and (stages 2-4) the hook line, the tray popup data and the Chrome extension bundle.
// Run directly (node tests/router.js) or through tests/run.js (spawned as a child process).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'promptgate-router-'));
process.env.CLAUDE_CONFIG_DIR = TMP;
process.env.CLAUDE_PLUGIN_ROOT = ROOT;
delete process.env.PROMPTGATE_PRO;
delete process.env.CLAUDE_CODE_ENTRYPOINT;   // tests may run inside Claude Code; the desktop-app echo keys on this

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); } else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); }
}
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

const packs = require(path.join(ROOT, 'scripts/lib/packs.js'));
const E = require(path.join(ROOT, 'scripts/lib/engine.js'));
const { t } = require(path.join(ROOT, 'scripts/lib/i18n.js'));
const pack = packs.load();

console.log('router module');
let R = null;
try { R = require(path.join(ROOT, 'scripts/lib/router.js')); } catch (e) { check('scripts/lib/router.js loads', false, String(e.message).split('\n')[0]); finish(); }
check('scripts/lib/router.js loads', !!R && typeof R.recommend === 'function');
check('tiers are ordered cheapest to strongest', JSON.stringify(R.TIERS) === '["haiku","sonnet","opus","fable"]', JSON.stringify(R.TIERS));
check('effort levels match the docs', JSON.stringify(R.EFFORTS) === '["low","medium","high","xhigh","max"]');
check('every tier has an API id and a /model alias', R.TIERS.every((k) => /^claude-[a-z]+-\d/.test(R.DATA.tiers[k].id) && typeof R.DATA.tiers[k].alias === 'string'));
check('alias ids match brain-llm for the models it already uses', R.DATA.tiers.haiku.id === 'claude-haiku-5-5' && R.DATA.tiers.sonnet.id === 'claude-sonnet-5-5' && R.DATA.tiers.opus.id === 'claude-opus-5-5' && R.DATA.tiers.fable.id === 'claude-fable-5-2');

const analyze = (p, o) => E.analyze(p, Object.assign({ pack }, o || {}));
const rec = (p, cfg, o) => R.recommend(analyze(p, o), p, cfg || {});
const rank = (r) => R.TIERS.indexOf(r.tier);

const P = {
  qEn: 'What is the difference between a list and a tuple in Python?',
  qVi: 'Sự khác nhau giữa list và tuple trong Python là gì?',
  rename: 'Rename the variable userName to username in auth.js',
  script: 'Write a Python script that reads sales.csv and prints total revenue per month as a table. Keep it under 60 lines.',
  debug: 'Fix the login bug in server/auth.js: after 3 wrong passwords the user still gets in. Error: TypeError cannot read property count of undefined. Do not change the DB schema.',
  hard: 'Ultrathink. Redesign the authentication architecture across the whole app: split auth.js, session.js and middleware/rbac.js, migrate the database to the new schema, make sure refresh tokens cannot race, add tests and run them.',
  extreme: 'Work across several sessions: read GOAL.md and HANDOFF.md in D:\\WORK\\proj, then migrate the entire backend to TypeScript end-to-end, keep the public API unchanged, run the full test suite after every module and report back.',
};

console.log('difficulty → model and effort');
const r = {};
for (const k of Object.keys(P)) r[k] = rec(P[k]);
check('every sample prompt gets a recommendation', Object.values(r).every((x) => x && R.TIERS.includes(x.tier) && R.EFFORTS.includes(x.effort)), JSON.stringify(Object.keys(r).filter((k) => !r[k])));
check('easy question → Haiku', r.qEn.tier === 'haiku', JSON.stringify(r.qEn));
check('easy question uses low or medium effort', ['low', 'medium'].includes(r.qEn.effort));
check('same easy question in Vietnamese → same tier', r.qVi.tier === r.qEn.tier, r.qVi.tier + ' vs ' + r.qEn.tier);
check('rename a variable (short, local edit) → Haiku', r.rename.tier === 'haiku' && r.rename.reasons.includes('small'), JSON.stringify(r.rename));
check('a short prompt that names a hard problem is NOT treated as small', !rec('Fix the race condition in the auth refresh flow').reasons.includes('small'));
check('a short prompt with no edit verb is NOT treated as small', !rec('Build a CRM for hotels today').reasons.includes('small'));
check('one-file script → Sonnet', r.script.tier === 'sonnet', JSON.stringify(r.script));
check('bug with a file, an error and a constraint → Sonnet', r.debug.tier === 'sonnet', JSON.stringify(r.debug));
check('multi-file redesign with ultrathink → Opus or Fable', rank(r.hard) >= 2, JSON.stringify(r.hard));
check('hard task uses at least medium effort', R.EFFORTS.indexOf(r.hard.effort) >= 1);
check('multi-session whole-backend migration → Fable', r.extreme.tier === 'fable', JSON.stringify(r.extreme));
check('difficulty rises with the work: qEn < script < hard < extreme', r.qEn.difficulty < r.script.difficulty && r.script.difficulty < r.hard.difficulty && r.hard.difficulty < r.extreme.difficulty, [r.qEn, r.script, r.hard, r.extreme].map((x) => x.difficulty).join(' < '));
check('tier never drops as difficulty rises', rank(r.qEn) <= rank(r.script) && rank(r.script) <= rank(r.hard) && rank(r.hard) <= rank(r.extreme));
check('cost index rises with the recommendation', r.qEn.cost.index < r.script.cost.index && r.script.cost.index < r.hard.cost.index && r.hard.cost.index < r.extreme.cost.index, [r.qEn, r.script, r.hard, r.extreme].map((x) => x.cost.index.toFixed(3)).join(' < '));
check('cost index is 1.0 for Sonnet at high effort (the reference point)', Math.abs(R.costIndex('sonnet', 'high') - 1) < 1e-9);
check('route carries id, alias, level, confidence, reasons', ['model', 'alias', 'level', 'confidence', 'reasons', 'difficulty'].every((k) => k in r.hard) && Array.isArray(r.hard.reasons) && r.hard.reasons.length > 0);
check('route model id comes from the tier table', r.hard.model === R.DATA.tiers[r.hard.tier].id && r.hard.alias === R.DATA.tiers[r.hard.tier].alias);
check('commands are the real Claude Code slash commands', JSON.stringify(R.commands(r.script)) === `["/model sonnet","/effort ${r.script.effort}"]`, JSON.stringify(R.commands(r.script)));
check('deep build on Opus mentions /model opusplan as a cheaper path', r.hard.tier !== 'opus' || r.hard.opusplan === true);

console.log('cues and signals');
const hardFast = rec(P.hard.replace('Ultrathink. ', '') + ' Quick and rough, nhanh thôi.');
const hardPlain = rec(P.hard.replace('Ultrathink. ', ''));
check('a "quick" cue lowers the difficulty', hardFast.difficulty < hardPlain.difficulty, hardFast.difficulty + ' vs ' + hardPlain.difficulty);
check('ultrathink raises the difficulty', r.hard.difficulty > hardPlain.difficulty, r.hard.difficulty + ' vs ' + hardPlain.difficulty);
check('multi-session handoff cue shows up as a reason', r.extreme.reasons.includes('handoff') || !analyze(P.extreme).handoff.needed);
const withNames = rec('Explain the difference between Opus and Haiku models for a beginner');
const withoutNames = rec('Explain the difference between two language models for a beginner');
check('model names inside the prompt are not a pin', withNames.tier === withoutNames.tier && !withNames.pinned, withNames.tier + ' vs ' + withoutNames.tier);
const maxCue = rec('Ultrathink, full power, hết công suất: ' + P.extreme);
check('effort stays at high or below by default, even with a max cue', R.EFFORTS.indexOf(maxCue.effort) <= 2, maxCue.effort);
const xhighOk = rec('Ultrathink, full power, hết công suất: ' + P.extreme, { router: { maxEffort: 'xhigh' } });
check('maxEffort=xhigh lets an extreme task use xhigh', xhighOk.tier === 'fable' && xhighOk.effort === 'xhigh', JSON.stringify(xhighOk));
const longQ = rec('Explain ' + 'the trade-off between consistency and availability in a distributed system with several regions and failover, '.repeat(5));
check('a long, technical question climbs above the trivial tier', rank(longQ) >= 1, longQ.tier + ' ' + longQ.difficulty);

console.log('guards and config');
check('empty prompt → no recommendation', R.recommend(analyze(''), '', {}) === null);
check('one word → no recommendation', rec('ok') === null);
check('router.enabled=false → null', rec(P.hard, { router: { enabled: false } }) === null);
const pinned = rec(P.hard, { router: { pin: 'sonnet' } });
check('pin forces the tier', pinned.tier === 'sonnet' && pinned.pinned === true, JSON.stringify(pinned));
check('a pinned weaker tier still gets at least medium effort on a hard task', R.EFFORTS.indexOf(pinned.effort) >= 1);
const cap = rec(P.extreme, { router: { maxTier: 'opus' } });
check('maxTier caps the tier and says so', cap.tier === 'opus' && cap.capped === true && cap.reasons.includes('capped'), JSON.stringify(cap));
check('a capped task does not get lower effort than the uncapped one', R.EFFORTS.indexOf(cap.effort) >= R.EFFORTS.indexOf(r.extreme.effort));
const floor = rec(P.qEn, { router: { minTier: 'sonnet' } });
check('minTier raises an easy prompt to Sonnet', floor.tier === 'sonnet', floor.tier);
const noHaiku = rec(P.qEn, { router: { tiers: ['sonnet', 'opus'] } });
check('tiers list without Haiku → easy prompt goes to Sonnet', noHaiku.tier === 'sonnet', noHaiku.tier);
const noFable = rec(P.extreme, { router: { tiers: ['haiku', 'sonnet', 'opus'] } });
check('tiers list without Fable → extreme task goes to Opus and is flagged capped', noFable.tier === 'opus' && noFable.capped === true, JSON.stringify(noFable));
const bal = rec(P.script, { router: { bias: 'balanced' } });
const qual = rec(P.script, { router: { bias: 'quality' } });
check('bias balanced/quality escalate earlier than saver', rank(bal) >= rank(r.script) && rank(qual) >= rank(bal) && (bal.difficulty === r.script.difficulty), [r.script.tier, bal.tier, qual.tier].join(' → '));
check('user prices override the built-in table', R.costIndex('sonnet', 'high', { prices: { sonnet: { out: 20 } } }) === 2);
const vague = rec('làm cho tôi cái này tốt hơn đi bạn ơi nhé');
check('a vague prompt gets low confidence and a vague reason', vague && vague.confidence === 'low' && vague.reasons.includes('vague'), JSON.stringify(vague));
const fu = rec(P.script, {}, { followUp: true });
check('a follow-up turn is not scored harder than the first turn', fu.difficulty <= r.script.difficulty, fu.difficulty + ' vs ' + r.script.difficulty);

console.log('compare with the model already in use');
const cmpSame = R.compare(r.script, 'sonnet');
const cmpCheap = R.compare(r.qEn, 'opus');
const cmpWeak = R.compare(r.extreme, 'haiku');
check('same tier → relation same', cmpSame.relation === 'same');
check('cheaper tier than the current one → relation cheaper with a saving', cmpCheap.relation === 'cheaper' && cmpCheap.savingPct > 50, JSON.stringify(cmpCheap));
check('current tier too weak → relation stronger', cmpWeak.relation === 'stronger');
check('unknown current tier → null', R.compare(r.script, null) === null);
check('route key is stable and compact', R.key(r.script) === `sonnet/${r.script.effort}`);

console.log('current model from the session transcript');
const tx = path.join(TMP, 'transcript.jsonl');
fs.writeFileSync(tx, [
  JSON.stringify({ type: 'user', message: { role: 'user', content: 'hi' } }),
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [] } }),
  JSON.stringify({ type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [] } }),
].join('\n') + '\n');
check('last assistant model wins', R.currentTierFromTranscript(tx) === 'haiku');
check('missing file → null', R.currentTierFromTranscript(path.join(TMP, 'nope.jsonl')) === null);
fs.writeFileSync(tx, 'not json at all\n\u0000\u0001garbage');
check('garbage file → null, no throw', R.currentTierFromTranscript(tx) === null);
fs.writeFileSync(tx, ('{"type":"user","message":{"content":"' + 'x'.repeat(400 * 1024) + '"}}\n') + JSON.stringify({ message: { model: 'claude-sonnet-5-5' } }) + '\n');
const tBig = Date.now();
const bigTier = R.currentTierFromTranscript(tx);
check('model on the last line of a 400 KB transcript is found', bigTier === 'sonnet', String(bigTier));
check('big transcript is read in under 50 ms (tail only)', Date.now() - tBig < 50, (Date.now() - tBig) + ' ms');
fs.writeFileSync(tx, JSON.stringify({ message: { model: 'claude-opus-5-5' } }) + '\n' + ('{"type":"user","message":{"content":"' + 'x'.repeat(400 * 1024) + '"}}\n'));
check('a model older than the tail window is ignored, not guessed', R.currentTierFromTranscript(tx) === null);
check('model id → tier mapping', R.tierOfModel('claude-opus-5-5') === 'opus' && R.tierOfModel('claude-fable-5-2') === 'fable' && R.tierOfModel('sonnet') === 'sonnet' && R.tierOfModel('claude-sonnet-4-5') === 'sonnet' && R.tierOfModel('gpt-4') === null && R.tierOfModel(undefined) === null);

console.log('texts (VI + EN)');
for (const lang of ['vi', 'en']) {
  const T = t(lang);
  check(`${lang}: router strings exist`, T.router && T.router.label && T.router.tiers && T.router.levels && T.router.reasons);
  check(`${lang}: every reason code has text`, R.REASONS.every((c) => T.router && T.router.reasons[c]), R.REASONS.filter((c) => !(T.router && T.router.reasons[c])).join(','));
  check(`${lang}: every tier and level has a name`, R.TIERS.every((k) => T.router.tiers[k]) && ['trivial', 'easy', 'moderate', 'solid', 'hard', 'extreme'].every((k) => T.router.levels[k]));
  const line = R.line(r.hard, T);
  check(`${lang}: one-line summary has tier, effort and both commands`, line.includes(T.router.tiers[r.hard.tier]) && line.includes('effort ' + r.hard.effort) && line.includes('/model ') && line.includes('/effort '), line);
  check(`${lang}: summary fits on one line`, !line.includes('\n') && line.length < 260, String(line.length));
  const withCmp = R.line(r.qEn, T, R.compare(r.qEn, 'opus'));
  check(`${lang}: summary with a current model mentions the saving`, /\d+\s?%/.test(withCmp), withCmp);
}
check('line() for a null route is an empty string', R.line(null, t('en')) === '');

console.log('decide(): one standard decision for every prompt');
const NOW = Date.parse('2026-11-28T12:00:00Z');
const sessAt = (tier, ctx, minsAgo) => ({ tier, ctx, lastTs: NOW - minsAgo * 60000, warm: minsAgo < 60 });
const dec = (p, sess, cfg) => R.decide(p ? analyze(p) : null, p, cfg || {}, sess || null);
check('classify: empty, slash command, automated event and // bypass are skipped', ['', '/model opus', '<task-notification>\n<status>done</status>', '// gửi nguyên văn'].every((x) => R.classify(x) === 'skip'));
check('classify: ack, continuation and option picks are "hold"', ['ok', 'tiếp tục', 'A', 'B nhé', 'continue'].every((x) => R.classify(x) === 'hold'), ['ok', 'tiếp tục', 'A', 'B nhé', 'continue'].map(R.classify).join(','));
check('classify: 3+ words is a task', R.classify('sửa lại đi') === 'task' && R.classify(P.script) === 'task');
check('no session, no current model → pick (route only)', dec(P.script).action === 'pick' && dec(P.script).route.tier === 'sonnet');
check('"ok" → hold, names the model in use when known', dec('ok', sessAt('opus', 400000, 2)).action === 'hold' && dec('ok', sessAt('opus', 400000, 2)).current === 'opus' && dec('ok', sessAt('opus', 400000, 2)).route === null);
check('already on the recommended tier → same', dec(P.script, sessAt('sonnet', 400000, 2)).action === 'same');
check('hard prompt on Haiku → up', dec(P.hard, sessAt('haiku', 400000, 2)).action === 'up');
const dDown = dec(P.qEn, sessAt('opus', 400000, 2));
check('easy question on a warm 400k Opus session → one tier down to Sonnet (mid-session step limit), pays off within 3 prompts', dDown.action === 'down' && dDown.route.tier === 'sonnet' && dDown.route.reasons.includes('step') && dDown.econ.breakEven <= 3, JSON.stringify({ tier: dDown.route.tier, econ: dDown.econ }));
check('router.maxStepDown=0 lifts the limit → Haiku, pays off at once', (() => { const d = dec(P.qEn, sessAt('opus', 400000, 2), { router: { maxStepDown: 0 } }); return d.action === 'down' && d.route.tier === 'haiku' && d.econ.breakEven === 1; })());
check('a self-contained task (translation) may drop more than one tier mid-session', dec('Dịch đoạn sau sang tiếng Anh, giữ giọng lịch sự: Cảm ơn anh đã hỗ trợ đoàn khách tuần trước.', sessAt('opus', 400000, 2)).route.tier === 'haiku');
check('the first prompt of a session has no step limit', dec(P.qEn).route.tier === 'haiku');
check('a self-contained email may drop more than one tier, one that points at a file may not', dec('Write an email to the owner asking to approve the spa budget, polite, under 150 words', sessAt('fable', 400000, 2)).route.tier === 'haiku' && dec('Write an email summarising the changes in server/auth.js for the team, under 150 words', sessAt('fable', 400000, 2)).route.tier !== 'haiku');
const dKeep = dec(P.script, sessAt('opus', 400000, 2));
check('Sonnet-level prompt on a warm 400k Opus session → keep (reloading 400k on Sonnet pays off only after 4 prompts)', dKeep.action === 'keep' && dKeep.econ.breakEven === 4 && dKeep.econ.reloadK === 400, JSON.stringify(dKeep.econ));
check('same case with router.horizon=4 → down', dec(P.script, sessAt('opus', 400000, 2), { router: { horizon: 4 } }).action === 'down');
const dFable = dec(P.hard, sessAt('fable', 400000, 2));
check('Opus-level prompt on a warm 400k Fable session → keep (equal cache-hit price, only output is saved)', dFable.action === 'keep' && dFable.econ.breakEven > 10, JSON.stringify(dFable.econ));
const dVague = dec('sửa lỗi này đi', sessAt('opus', 400000, 2));
check('short or vague follow-up mid-session → hold, never a downgrade (its text hides the task\'s real difficulty)', dVague.action === 'hold' && dVague.why === 'unsure' && dVague.route && dVague.route.confidence === 'low', JSON.stringify({ a: dVague.action, why: dVague.why }));
check('the same vague prompt as the first prompt of a session → pick, flagged as unsure', dec('sửa lỗi này đi').action === 'pick' && /chưa chắc/.test(R.say(dec('sửa lỗi này đi'), t('vi'))));
check('a vague prompt that needs a STRONGER model still says so (quality first)', dec('thiết kế lại kiến trúc toàn bộ hệ thống', sessAt('haiku', 400000, 2)).action === 'up');
check('same prompt but the cache went cold (last turn 2 h ago) → down', dec(P.script, sessAt('opus', 400000, 120)).action === 'down');
check('early in a session (20k context) → down', dec(P.script, sessAt('opus', 20000, 2)).action === 'down');
check('context size unknown (model only) → down without cost maths', (() => { const d = dec(P.script, { tier: 'opus', ctx: null, lastTs: null, warm: null }); return d.action === 'down' && !d.econ; })());
check('transcript model wins over router.current', dec(P.qEn, sessAt('opus', 400000, 2), { router: { current: 'sonnet' } }).current === 'opus');
check('router.current used when there is no transcript', dec(P.qEn, null, { router: { current: 'opus' } }).current === 'opus');
check('router disabled → decide() returns null', dec(P.script, null, { router: { enabled: false } }) === null);
check('decide() never throws on junk input', [[null, null, null, null], [{}, 42, 'x', { tier: 'nope', ctx: -5 }], [analyze(P.script), P.script, { router: 7 }, 'junk']].every((args) => { try { R.decide(...args); return true; } catch (_) { return false; } }));
check('prices: Haiku over 100k tokens uses the long-context rates', R.priceOf('haiku', 150000).in === 0.5 && R.priceOf('haiku', 150000).hit === 0.05 && R.priceOf('haiku', 50000).in === 0.1 && R.priceOf('haiku', 50000).write === 0.2);
check('prices: cache hit and 1-hour write per model match the pricing page', R.priceOf('fable', 1).hit === 0.2 && R.priceOf('fable', 1).write === 16 && R.priceOf('opus', 1).hit === 0.2 && R.priceOf('opus', 1).write === 8 && R.priceOf('sonnet', 1).hit === 0.1 && R.priceOf('sonnet', 1).write === 4);
check('router.prices can override every price field', R.priceOf('opus', 1, R.routerConfig({ router: { prices: { opus: { hit: 0.5, write: 9 } } } })).hit === 0.5);
for (const lang of ['vi', 'en']) {
  const T = t(lang);
  const lines = {
    hold: R.say(dec('ok', sessAt('opus', 400000, 2)), T),
    pick: R.say(dec(P.script), T),
    same: R.say(dec(P.script, sessAt('sonnet', 400000, 2)), T),
    sameCold: R.say(dec(P.script, sessAt('sonnet', 400000, 120)), T),
    up: R.say(dec(P.hard, sessAt('haiku', 400000, 2)), T),
    down: R.say(dDown, T),
    keep: R.say(dKeep, T),
  };
  check(`${lang}: say() gives one labelled line for every action`, Object.values(lines).every((l) => l.startsWith(T.router.label + ':') && !l.includes('\n') && l.length < 260), JSON.stringify(lines));
  check(`${lang}: hold names the model to keep`, lines.hold.includes('Opus') && lines.hold.includes(T.router.hold('Opus').split(' ')[0]), lines.hold);
  check(`${lang}: keep explains the reload and offers a new session`, lines.keep.includes('~400k') && /\/model sonnet/.test(lines.keep) && lines.keep.includes('Opus'), lines.keep);
  check(`${lang}: same tier asks for an effort change only when the cache is cold`, !/\/effort/.test(lines.same) && /\/effort medium/.test(lines.sameCold), lines.same + ' | ' + lines.sameCold);
}
check('say() without commands (claude.ai) drops /model and /effort', !/\/model|\/effort/.test(R.say(dec(P.script), t('en'), { commands: false })));
check('say() of skip or null is empty', R.say({ action: 'skip' }, t('en')) === '' && R.say(null, t('en')) === '');

console.log('session from the transcript (model, context size, cache warm)');
const txLine = (o) => JSON.stringify(o) + '\n';
const asst = (model, ctx, minsAgo, extra) => txLine(Object.assign({ type: 'assistant', timestamp: new Date(Date.now() - minsAgo * 60000).toISOString(), message: { id: 'm' + Math.random(), model, usage: { input_tokens: 2, cache_read_input_tokens: ctx - 1002, cache_creation_input_tokens: 1000, output_tokens: 500 } } }, extra || {}));
const txFile = (name, body) => { const f = path.join(TMP, name); fs.writeFileSync(f, body); return f; };
let ss = R.sessionFromTranscript(txFile('s1.jsonl', txLine({ type: 'user', message: { role: 'user', content: 'hi' } }) + asst('claude-opus-5-5', 400000, 5)), Date.now());
check('reads model, context size and a warm cache from the last assistant usage', ss && ss.tier === 'opus' && ss.ctx === 400000 && ss.warm === true, JSON.stringify(ss));
ss = R.sessionFromTranscript(txFile('s2.jsonl', asst('claude-opus-5-5', 400000, 120)), Date.now());
check('last turn older than the 1-hour cache → warm=false', ss && ss.warm === false, JSON.stringify(ss));
ss = R.sessionFromTranscript(txFile('s3.jsonl', asst('claude-opus-5-5', 400000, 5) + asst('claude-haiku-5-5', 9000, 1, { isSidechain: true })), Date.now());
check('subagent (sidechain) lines are ignored', ss && ss.tier === 'opus' && ss.ctx === 400000, JSON.stringify(ss));
ss = R.sessionFromTranscript(txFile('s4.jsonl', txLine({ type: 'assistant', message: { model: 'claude-sonnet-5-5' } })), Date.now());
check('model without usage → tier only, context unknown', ss && ss.tier === 'sonnet' && ss.ctx === null, JSON.stringify(ss));
const bigTool = txLine({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: 'x'.repeat(300 * 1024) }] } });
ss = R.sessionFromTranscript(txFile('s5.jsonl', asst('claude-fable-5-2', 600000, 3) + bigTool), Date.now());
check('usage line buried under a 300 KB tool result is still found', ss && ss.tier === 'fable' && ss.ctx === 600000, JSON.stringify(ss));
check('missing transcript → null', R.sessionFromTranscript(path.join(TMP, 'none.jsonl'), Date.now()) === null && R.sessionFromTranscript(undefined) === null);

console.log('hook line (scripts/gate.js)');
fs.mkdirSync(path.join(TMP, 'promptgate'), { recursive: true });
const CFG = path.join(TMP, 'promptgate', 'config.json');
function hook(prompt, session, cfg, extra, envExtra) {
  if (cfg !== null) fs.writeFileSync(CFG, JSON.stringify(cfg || {}));   // cfg === null: use the file as it is
  const input = Object.assign({ session_id: session, cwd: TMP, hook_event_name: 'UserPromptSubmit', prompt }, extra || {});
  const p = spawnSync(process.execPath, [path.join(ROOT, 'scripts/gate.js')], { input: JSON.stringify(input), encoding: 'utf8', env: Object.assign({}, process.env, envExtra || {}), timeout: 15000 });
  let out = {}; try { out = JSON.parse(p.stdout || '{}'); } catch (_) { out = { parseError: p.stdout }; }
  return { out, status: p.status, sys: out.systemMessage || '', ctx: (out.hookSpecificOutput && out.hookSpecificOutput.additionalContext) || '' };
}
const weakVi = 'làm cho tôi cái này tốt hơn đi bạn ơi nhé';
const weakEn = 'fix this please thanks a lot';
const midVi = 'Xây một app Electron kiểu Kahoot cho công ty event, chạy trên laptop MC, cổng 3777';
const goodVi = 'Viết email xin nghỉ phép 2 ngày gửi sếp, giọng lịch sự, dưới 120 từ, tiếng Việt';
const asTx = (model) => { const f = path.join(TMP, 'tx-' + model + '.jsonl'); fs.writeFileSync(f, JSON.stringify({ type: 'assistant', message: { model: 'claude-' + model + '-5-5' } }) + '\n'); return f; };

let h = hook(weakVi, 'rt-weak-vi');
check('weak prompt (VI): system message carries the model suggestion', /Gợi ý model: \w+ · effort \w+/.test(h.sys) && /\/model \w+ · \/effort \w+/.test(h.sys), h.sys);
check('weak prompt: the original "3 rewrites" message is still there', /đề xuất 3 bản/.test(h.sys));
check('weak prompt: the model line is for the user, not an instruction to Claude', !/\/model /.test(h.ctx), h.ctx.slice(0, 80));
h = hook(weakEn, 'rt-weak-en');
check('weak prompt (EN): English wording', /Model suggestion: \w+ · effort \w+/.test(h.sys), h.sys);
h = hook(midVi, 'rt-mid');
check('mid-band prompt: score line plus model line', /PromptGate \d+\/100/.test(h.sys) && /Gợi ý model:/.test(h.sys), h.sys);
check('mid-band prompt: echo/inject context does not leak the model line', !/Gợi ý model/.test(h.ctx));
h = hook(midVi, 'rt-mid');
check('default (show=always): the same prompt again in the same session gets the line again', /PromptGate \d+\/100/.test(h.sys) && /Gợi ý model:/.test(h.sys), h.sys);
const AUTO = { router: { show: 'auto' } };
hook(midVi, 'rt-mid-auto', AUTO);
h = hook(midVi, 'rt-mid-auto', AUTO);
check('show=auto: same session, same recommendation → shown once, not nagged again', /PromptGate \d+\/100/.test(h.sys) && !/Gợi ý model/.test(h.sys), h.sys);
h = hook(goodVi, 'rt-good-auto', AUTO);
check('show=auto: good prompt and unknown current model → silent (old behaviour)', Object.keys(h.out).length === 0, JSON.stringify(h.out).slice(0, 120));
h = hook(goodVi, 'rt-good-haiku-auto', AUTO, { transcript_path: asTx('haiku') });
check('show=auto: good prompt already on the recommended tier → silent', Object.keys(h.out).length === 0, JSON.stringify(h.out).slice(0, 120));
h = hook(goodVi, 'rt-good');
check('default: good prompt gets only the model line (no score, no rewrite, nothing for Claude)', /^Gợi ý model: Haiku/.test(h.sys) && !/PromptGate/.test(h.sys) && !h.ctx && !h.out.decision, JSON.stringify(h.out).slice(0, 160));
h = hook(goodVi, 'rt-good-opus', {}, { transcript_path: asTx('opus') });
check('good prompt while on Opus → says a cheaper model is enough', /Gợi ý model: Haiku/.test(h.sys) && /rẻ hơn Opus/.test(h.sys), h.sys);
h = hook(goodVi, 'rt-good-haiku', {}, { transcript_path: asTx('haiku') });
check('default: good prompt already on the recommended tier → "keep Haiku"', /Gợi ý model: giữ Haiku/.test(h.sys), h.sys);
const asTxU = (name, model, ctx, minsAgo) => txFile(name, asst(model, ctx, minsAgo));
const ackTx = asTxU('ack.jsonl', 'claude-opus-5-5', 400000, 2);
hook(goodVi, 'rt-ack', {}, { transcript_path: ackTx });
h = hook('ok', 'rt-ack', {}, { transcript_path: ackTx });
check('default: "ok" gets a hold line naming the model in use, in the language of the session', /^Gợi ý model: giữ Opus/.test(h.sys) && !h.out.decision, h.sys);
h = hook('ok', 'rt-ack-fresh', {}, { transcript_path: ackTx });
check('"ok" as the first prompt of a session falls back to its own language', /^(Gợi ý model|Model suggestion): (giữ|keep) Opus/.test(h.sys), h.sys);
h = hook('ok', 'rt-ack-auto', AUTO);
check('show=auto: "ok" stays silent', Object.keys(h.out).length === 0);
h = hook('sửa lỗi này', 'rt-short');
check('default: a 3-word prompt (below minWords) still gets a model line', /^Gợi ý model:/.test(h.sys) && !/PromptGate/.test(h.sys), h.sys);
h = hook('Viết lại hàm parseDate trong utils.js cho gọn hơn, giữ nguyên chữ ký hàm, thêm 3 test', 'rt-keep', {}, { transcript_path: asTxU('keep.jsonl', 'claude-opus-5-5', 400000, 2) });
check('default: Sonnet-level task in a warm 400k Opus session → keep Opus, explains the reload', /(^|\n)Gợi ý model: giữ Opus/.test(h.sys) && /~400k/.test(h.sys) && /\/model sonnet/.test(h.sys), h.sys);
for (const [p, extra, name] of [['/promptgate:status', {}, 'slash command'], ['<task-notification>\n<status>completed</status>\n</task-notification>', {}, 'automated event'], ['// làm cho tôi cái này tốt hơn đi bạn ơi', {}, '// bypass'], [weakVi, { agent_id: 'sub-1' }, 'subagent prompt']]) {
  h = hook(p, 'rt-skip-' + name, {}, extra);
  check(`default: ${name} still gets nothing`, Object.keys(h.out).length === 0, JSON.stringify(h.out).slice(0, 120));
}
h = hook(weakVi, 'rt-mode-off', { mode: 'off' });
check('mode off silences the router too', Object.keys(h.out).length === 0);

// Claude Code inside the Claude desktop app records hook system messages but does not show them.
// There the line is echoed: Claude is asked to start its reply with it. Only for prompts the user typed.
const deskTx = (name, src, entry) => txFile(name,
  txLine({ type: 'user', entrypoint: entry, promptSource: 'sdk', timestamp: new Date(Date.now() - 300000).toISOString(), message: { role: 'user', content: 'earlier prompt' } })
  + asst('claude-fable-5-2', 300000, 3, { entrypoint: entry })
  + txLine({ type: 'user', entrypoint: entry, promptSource: src, timestamp: new Date().toISOString(), message: { role: 'user', content: 'the prompt being sent' } }));
const ECHO = /PromptGate model router/;
ss = R.sessionFromTranscript(deskTx('desk0.jsonl', 'sdk', 'claude-desktop'), Date.now());
check('transcript tells the entry point and where the current prompt came from', ss && ss.entrypoint === 'claude-desktop' && ss.promptSource === 'sdk' && ss.tier === 'fable', JSON.stringify(ss));
h = hook(goodVi, 'rt-desk-good', {}, { transcript_path: deskTx('desk1.jsonl', 'sdk', 'claude-desktop') });
check('desktop app, typed prompt: Claude is asked to print the model line first', ECHO.test(h.ctx) && h.ctx.includes(h.sys.split('\n').pop()) && /Gợi ý model:/.test(h.ctx), h.ctx.slice(0, 200));
check('desktop app: the system message is still there too', /Gợi ý model:/.test(h.sys));
h = hook('ok', 'rt-desk-ack', {}, { transcript_path: deskTx('desk2.jsonl', 'sdk', 'claude-desktop') });
check('desktop app: "ok" is echoed as a hold line', ECHO.test(h.ctx) && /giữ Fable|keep Fable/.test(h.ctx), h.ctx.slice(0, 160));
h = hook(weakVi, 'rt-desk-weak', {}, { transcript_path: deskTx('desk3.jsonl', 'sdk', 'claude-desktop') });
check('desktop app, weak prompt: A/B/C instructions and the echo both reach Claude', ECHO.test(h.ctx) && /AskUserQuestion/.test(h.ctx), h.ctx.slice(-200));
h = hook(goodVi, 'rt-desk-sched', {}, { transcript_path: deskTx('desk4.jsonl', 'system', 'claude-desktop') });
check('desktop app, scheduled/automated prompt (promptSource=system): no echo', !ECHO.test(h.ctx), h.ctx.slice(0, 120));
h = hook(goodVi, 'rt-cli', {}, { transcript_path: deskTx('desk5.jsonl', 'sdk', 'cli') });
check('terminal CLI shows system messages itself: no echo', !ECHO.test(h.ctx) && /Gợi ý model:/.test(h.sys));
h = hook(goodVi, 'rt-sdk', {}, { transcript_path: deskTx('desk6.jsonl', 'sdk', 'sdk-cli') });
check('claude -p / SDK runs: no echo (would pollute scripted output)', !ECHO.test(h.ctx));
h = hook(goodVi, 'rt-desk-env', {}, {}, { CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' });
check('entry point from the environment when there is no transcript yet', ECHO.test(h.ctx), h.ctx.slice(0, 120));
h = hook(goodVi, 'rt-desk-off', { router: { echo: 'off' } }, { transcript_path: deskTx('desk7.jsonl', 'sdk', 'claude-desktop') });
check('router.echo=off → no echo', !ECHO.test(h.ctx) && /Gợi ý model:/.test(h.sys));
h = hook(goodVi, 'rt-cli-always', { router: { echo: 'always' } }, { transcript_path: deskTx('desk8.jsonl', 'sdk', 'cli') });
check('router.echo=always → echo in the CLI too', ECHO.test(h.ctx));
h = hook('/promptgate:status', 'rt-desk-slash', {}, { transcript_path: deskTx('desk9.jsonl', 'sdk', 'claude-desktop') });
check('desktop app: slash command still gets nothing', Object.keys(h.out).length === 0);
h = hook('Thiết kế lại kiến trúc xác thực toàn bộ app: tách auth.js, session.js, middleware/rbac.js, migrate DB sang schema mới, thêm test và chạy thử', 'rt-hard-haiku', {}, { transcript_path: asTx('haiku') });
check('hard prompt while on Haiku → warns the current model may fall short', /Gợi ý model: (Opus|Fable)/.test(h.sys) && /thiếu sức/.test(h.sys), h.sys);
h = hook(goodVi, 'rt-always', { router: { show: 'always' } });
check('router.show=always → good prompt also gets the line', /Gợi ý model:/.test(h.sys), JSON.stringify(h.out).slice(0, 120));
h = hook(weakVi, 'rt-off', { router: { enabled: false } });
check('router.enabled=false → hook output has no model line', !/model/i.test(h.sys.replace(/PromptGate.*?:/, '')) && /đề xuất 3 bản/.test(h.sys), h.sys);
h = hook(weakVi, 'rt-show-off', { router: { show: 'off' } });
check('router.show=off → no model line either', !/Gợi ý model/.test(h.sys));
h = hook(goodVi, 'rt-pin', { router: { current: 'opus' } });
check('router.current tells the hook which model you use (no transcript needed)', /rẻ hơn Opus/.test(h.sys), h.sys);
h = hook(weakVi, 'rt-badtx', {}, { transcript_path: path.join(TMP, 'does-not-exist.jsonl') });
check('missing transcript → hook still answers normally (fail-open)', h.status === 0 && /đề xuất 3 bản/.test(h.sys) && /Gợi ý model/.test(h.sys));
h = hook(weakVi, 'rt-block', { action: 'block' });
check('block mode: the model line sits under the rewrite, the block is unchanged', h.out.decision === 'block' && /PromptGate ▸ \d+\/100/.test(h.out.reason || '') && /Gợi ý model:/.test(h.out.reason || ''), (h.out.reason || '').slice(-200));
const logTxt = fs.readFileSync(path.join(TMP, 'promptgate', 'log.jsonl'), 'utf8');
const lastLog = JSON.parse(logTxt.trim().split('\n').pop());
check('log keeps tier/effort/difficulty and never the prompt text', typeof lastLog.rt === 'string' && typeof lastLog.re === 'string' && typeof lastLog.rd === 'number' && !logTxt.includes('tốt hơn đi bạn'), JSON.stringify(lastLog));
fs.writeFileSync(CFG, '{}');

console.log('tray popup data (tray/lib/compose.js, tray/core.js)');
const C = require(path.join(ROOT, 'tray/lib/compose.js'));
const mailVi = 'Viết email xin nghỉ phép 2 ngày gửi sếp, giọng lịch sự, dưới 120 từ, tiếng Việt';
let c = C.compose(mailVi, { pack });
check('compose() returns route and routeText for a normal prompt', c.ok && c.route && R.TIERS.includes(c.route.tier) && /Gợi ý model: \w+ · effort \w+/.test(c.routeText) && /\/model \w+/.test(c.routeText), JSON.stringify(c.route) + ' | ' + c.routeText);
c = C.compose(mailVi, { pack, cfg: { router: { enabled: false } } });
check('router disabled → route is null and routeText is empty', c.ok && c.route === null && c.routeText === '', JSON.stringify(c.route));
c = C.compose(P.hard, { pack, language: 'en', cfg: { router: { maxTier: 'sonnet' } } });
check('tray honours the router config (maxTier) and the popup language', c.ok && c.route.tier === 'sonnet' && c.route.capped === true && /Model suggestion: Sonnet/.test(c.routeText), c.routeText);
check('toText() prints the model line', C.toText(c).includes(c.routeText));
check('popup data stays JSON-serialisable for the PowerShell host', JSON.parse(JSON.stringify(c)).routeText === c.routeText);
check('short or empty input still returns the old shapes (no route key needed)', C.compose('', { pack }).ok === false && C.compose('ok', { pack }).ok === false);
const cli = spawnSync(process.execPath, [path.join(ROOT, 'tray/core.js'), '--json', P.script], { encoding: 'utf8', env: process.env, timeout: 30000 });
let cj = {}; try { cj = JSON.parse(cli.stdout); } catch (_) {}
check('tray/core.js --json carries the route end to end', cj.ok === true && cj.route && cj.route.tier === 'sonnet' && /\/model sonnet/.test(cj.routeText || ''), String(cli.stdout).slice(0, 160));
// The tray runs BEFORE the prompt is sent, so it is where a model switch is still free. When the text comes
// from the Claude app, it reads the most recent Claude Code transcript (≤ 1 h) to know the model in use.
{
  const TH = path.join(TMP, 'tray-home');
  const proj = path.join(TH, 'projects', 'D--work');
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, 'live.jsonl'), asst('claude-opus-5-5', 400000, 2, { entrypoint: 'claude-desktop' }));
  const trayReq = (text, source, home) => {
    const rq = path.join(TMP, 'tray-req.json');
    fs.writeFileSync(rq, JSON.stringify({ text, source, origin: 'selection', noLog: true }));
    const p = spawnSync(process.execPath, [path.join(ROOT, 'tray/core.js'), '--req', rq], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: home }), timeout: 30000 });
    try { return JSON.parse(p.stdout); } catch (_) { return { raw: p.stdout + p.stderr }; }
  };
  let tr = trayReq(P.script, 'Claude', TH);
  check('tray, text from the Claude app: knows the model in use from the latest transcript → keep Opus', tr.ok && tr.routeAction === 'keep' && /giữ Opus|keep Opus/.test(tr.routeText), tr.routeText || JSON.stringify(tr).slice(0, 160));
  tr = trayReq(P.script, 'Untitled - Notepad', TH);
  check('tray, text from another app: no session assumed (pick)', tr.ok && tr.routeAction === 'pick', tr.routeAction);
  tr = trayReq(P.script, 'Claude – claude.ai - Google Chrome', TH);
  check('tray, claude.ai in a browser is not the Claude Code session', tr.ok && tr.routeAction === 'pick', tr.routeAction);
  fs.utimesSync(path.join(proj, 'live.jsonl'), new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 2 * 3600e3));
  tr = trayReq(P.script, 'Claude', TH);
  check('tray: a transcript older than the 1-hour cache is ignored', tr.ok && tr.routeAction === 'pick', tr.routeAction);
  const c2 = C.compose(P.script, { pack, sess: { tier: 'sonnet', ctx: 400000, lastTs: Date.now(), warm: true } });
  check('compose() accepts the session and returns the same decision as the hook', c2.routeAction === 'same' && /giữ Sonnet|keep Sonnet/.test(c2.routeText), c2.routeText);
}
const ps1 = path.join(ROOT, 'tray', 'PromptGate.ps1');
const ps1Src = fs.readFileSync(ps1, 'utf8');
check('popup: the model line sits right under the score, in the normal (larger) font', /\$r\.header[\s\S]{0,700}\$r\.routeText[^\n]*FontBase/.test(ps1Src));
check('after a version is chosen, a 6-second balloon repeats the model line', /routeText[\s\S]{0,300}ShowBalloonTip\(6000/.test(ps1Src.slice(ps1Src.indexOf('function Choose-Version'), ps1Src.indexOf('function Start-ProRewrite'))));
check('PromptGate.ps1 shows the model line (guarded, so an old result without it still works)', /\$r\.routeText/.test(fs.readFileSync(ps1, 'utf8')));
check('PromptGate.ps1 stays ASCII-only', /^[\x00-\x7F]*$/.test(fs.readFileSync(ps1, 'utf8')));
if (process.platform === 'win32') {
  const ps = spawnSync('powershell', ['-NoProfile', '-Command', `$e=$null;$t=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${ps1.replace(/'/g, "''")}',[ref]$t,[ref]$e);if($e -and $e.Count){$e|ForEach-Object{$_.Message};exit 1}`], { encoding: 'utf8', timeout: 60000 });
  check('PromptGate.ps1 still parses (PowerShell parser, nothing executed)', ps.status === 0, (ps.stdout || ps.stderr || '').slice(0, 200));
}

console.log('Chrome extension (extension/src/core.js bundled for the browser)');
const vm = require('vm');
const { build } = require(path.join(ROOT, 'extension/build.js'));
build({ quiet: true });
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'extension/dist/engine.js'), 'utf8'), sandbox);
const PG = sandbox.PromptGateCore;
let ev = PG.evaluate(P.script, {});
check('bundle: evaluate() returns the route (no Node, no fs)', ev.route && ev.route.tier === 'sonnet' && ev.route.effort === 'medium', JSON.stringify(ev.route));
check('bundle: same pick as the Node router', ev.route.tier === R.recommend(analyze(P.script), P.script, {}).tier);
check('bundle: model line is shown without slash commands (claude.ai has a model picker)', /Model suggestion: Sonnet · effort medium/.test(ev.routeText) && !/\/model|\/effort/.test(ev.routeText), ev.routeText);
ev = PG.evaluate(mailVi, {});
check('bundle: Vietnamese prompt gets the Vietnamese line', /^Gợi ý model: Haiku/.test(ev.routeText), ev.routeText);
ev = PG.evaluate(P.hard, { router: { maxTier: 'sonnet' } });
check('bundle: settings.router is honoured (maxTier)', ev.route.tier === 'sonnet' && ev.route.capped === true, JSON.stringify(ev.route));
ev = PG.evaluate(P.hard, { router: { enabled: false } });
check('bundle: router disabled → no route, empty line', ev.route === null && ev.routeText === '');
check('bundle: evaluate() keeps its old fields', ['a', 'T', 'lang', 'score', 'missing', 'type', 'depth', 'typeLabel', 'depthLabel', 'dims', 'max'].every((k) => k in PG.evaluate(P.script, {})));
check('command-less line() keeps the rest of the summary', !/\/model/.test(R.line(R.recommend(analyze(P.hard), P.hard, {}), t('en'), null, { commands: false })) && /Opus|Fable/.test(R.line(R.recommend(analyze(P.hard), P.hard, {}), t('en'), null, { commands: false })));
const contentSrc = fs.readFileSync(path.join(ROOT, 'extension/src/content.js'), 'utf8');
check('content.js renders the model line and passes settings.router', /routeText/.test(contentSrc) && /router/.test(contentSrc));

console.log('CLI (scripts/pg-cli.js route | router) and slash commands');
const CLI = path.join(ROOT, 'scripts/pg-cli.js');
const cli2 = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: process.env, timeout: 20000 });
fs.writeFileSync(CFG, '{}');
let o = cli2(['route', P.script]);
check('route "<prompt>" prints the recommendation with both commands', o.status === 0 && /Model suggestion: Sonnet · effort medium/.test(o.stdout) && /\/model sonnet · \/effort medium/.test(o.stdout), o.stdout + o.stderr);
o = cli2(['route', '--json', P.hard]);
let oj = {}; try { oj = JSON.parse(o.stdout); } catch (_) {}
check('route --json returns the structured route', oj.tier === 'opus' && oj.effort === 'high' && Array.isArray(oj.reasons) && oj.cost && oj.cost.estimated === true, o.stdout.slice(0, 120));
o = cli2(['route', 'ok']);
check('route with a too-short prompt says so instead of guessing', o.status === 0 && /3 (từ|words)|too short|ngắn/i.test(o.stdout), o.stdout);
o = cli2(['route']);
check('route without text prints usage', /Usage/.test(o.stdout));
o = cli2(['router', 'quality']);
let saved = JSON.parse(fs.readFileSync(CFG, 'utf8'));
check('router quality saves the bias and shows the effect', o.status === 0 && saved.router && saved.router.bias === 'quality' && /quality/.test(o.stdout), o.stdout);
fs.writeFileSync(CFG, JSON.stringify({ router: { maxTier: 'sonnet', bias: 'saver' } }));
cli2(['router', 'balanced']);
saved = JSON.parse(fs.readFileSync(CFG, 'utf8'));
check('router <bias> keeps the other router keys (maxTier survives)', saved.router.bias === 'balanced' && saved.router.maxTier === 'sonnet', JSON.stringify(saved));
cli2(['router', 'off']);
saved = JSON.parse(fs.readFileSync(CFG, 'utf8'));
h = hook(weakVi, 'rt-cli-off', null);
check('router off disables the line in the hook', saved.router.enabled === false && !/Gợi ý model/.test(h.sys) && /đề xuất 3 bản/.test(h.sys), JSON.stringify(saved));
cli2(['router', 'on']);
saved = JSON.parse(fs.readFileSync(CFG, 'utf8'));
check('router on re-enables it', saved.router.enabled === true);
o = cli2(['router', 'nonsense']);
saved = JSON.parse(fs.readFileSync(CFG, 'utf8'));
check('router with a bad argument prints usage and changes nothing', /Usage/.test(o.stdout) && saved.router.enabled === true && saved.router.bias === 'balanced', o.stdout);
fs.writeFileSync(CFG, JSON.stringify({ router: { bias: 'balanced', maxTier: 'sonnet' } }));
o = cli2(['router', 'status']);
check('router status shows bias, tier limits and the price date', /bias balanced/.test(o.stdout) && /haiku\.\.sonnet/.test(o.stdout) && /2026-11-28/.test(o.stdout), o.stdout);
fs.writeFileSync(CFG, '{}');
cli2(['router', 'quality']);
check('router <bias> writes only what the user set (defaults are not copied into config.json)', JSON.stringify(JSON.parse(fs.readFileSync(CFG, 'utf8'))) === '{"router":{"bias":"quality"}}', fs.readFileSync(CFG, 'utf8'));
fs.writeFileSync(CFG, '{}');
o = cli2(['status']);
check('status keeps working and mentions the router', o.status === 0 && /router/i.test(o.stdout), o.stdout);
for (const n of ['route', 'router']) {
  const f = path.join(ROOT, 'commands', n + '.md');
  const md = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  // route takes free text, so it goes in on stdin; router takes one keyword.
  const line = n === 'route' ? " <<'PGEOF'\\r?\\n\\$ARGUMENTS\\r?\\nPGEOF" : ' \\$ARGUMENTS';
  check(`commands/${n}.md runs pg-cli ${n} with $ARGUMENTS`, /allowed-tools: Bash\(node:\*\)/.test(md) && new RegExp('pg-cli\\.js" ' + n + line).test(md), md.slice(0, 80));
}
check('config DEFAULTS list the router', require(path.join(ROOT, 'scripts/lib/config.js')).DEFAULTS.router && require(path.join(ROOT, 'scripts/lib/config.js')).DEFAULTS.router.enabled === true);

console.log('route-eval (scripts/route-eval.js): the standard measured on local transcripts');
{
  const EH = path.join(TMP, 'eval-home');
  const proj = path.join(EH, 'projects', 'D--demo');
  fs.mkdirSync(path.join(proj, 'subagents'), { recursive: true });
  const t0 = Date.parse('2026-11-20T08:00:00Z');
  const at = (m) => new Date(t0 + m * 60000).toISOString();
  const U = (text, m, extra) => txLine(Object.assign({ type: 'user', timestamp: at(m), message: { role: 'user', content: text } }, extra || {}));
  const A = (id, model, m, read, create, out) => txLine({ type: 'assistant', timestamp: at(m), message: { id, model, usage: { input_tokens: 5, cache_read_input_tokens: read, cache_creation_input_tokens: create, output_tokens: out, cache_creation: { ephemeral_1h_input_tokens: create, ephemeral_5m_input_tokens: 0 } } } });
  fs.writeFileSync(path.join(proj, 's1.jsonl'),
    U(P.script, 0) + A('a1', 'claude-opus-5-5', 1, 0, 400000, 800) + A('a2', 'claude-opus-5-5', 2, 400000, 2000, 900)
    + U('ok', 5) + A('a3', 'claude-opus-5-5', 6, 402000, 1000, 300)
    + U('/model sonnet', 7) + U(P.qEn, 8) + A('a4', 'claude-sonnet-5-5', 9, 0, 403000, 400)
    + U('<task-notification>\n<status>completed</status>\n</task-notification>', 10)
    + U([{ type: 'tool_result', content: 'x' }], 11));
  fs.writeFileSync(path.join(proj, 'subagents', 'agent-1.jsonl'), A('s1', 'claude-haiku-5-5', 3, 0, 20000, 100).replace('"type":"assistant"', '"isSidechain":true,"type":"assistant"'));
  const ev = spawnSync(process.execPath, [path.join(ROOT, 'scripts/route-eval.js'), '--json', '--all'], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: EH }), timeout: 60000 });
  let j = {}; try { j = JSON.parse(ev.stdout); } catch (_) {}
  check('route-eval runs on a transcript folder and prints JSON', ev.status === 0 && j.corpus && j.corpus.mainFiles === 1, (ev.stdout || ev.stderr).slice(0, 200));
  check('counts typed prompts and skips commands, events and tool results', j.prompts && j.prompts.typed === 3 && j.prompts.skipped.command === 1 && j.prompts.skipped.automated === 1, JSON.stringify(j.prompts));
  check('new standard covers every typed prompt', j.coverage && j.coverage.now.covered === 3 && j.coverage.now.pct === 100, JSON.stringify(j.coverage));
  check('the 1.4 router (this morning) is measured for comparison', j.coverage && typeof j.coverage.before.covered === 'number' && j.coverage.before.covered < 3, JSON.stringify(j.coverage));
  check('decisions are tallied (the "ok" is a hold, the question in a warm Opus session is a down)', j.decisions && j.decisions.hold === 1 && j.decisions.pick === 1 && j.decisions.down === 1, JSON.stringify(j.decisions));
  check('a model switch that lost the cache is detected', j.switches && j.switches.n === 1 && j.switches.cacheLost === 1, JSON.stringify(j.switches));
  check('API-equivalent spend per tier, subagents included', j.spend && j.spend.byTier.opus > 0 && j.spend.byTier.sonnet > 0 && j.spend.byTier.haiku > 0 && j.spend.cacheWrite1hTokens > 0, JSON.stringify(j.spend));
  check('calibration: calls and output per prompt', j.calibration && j.calibration.callsPerPrompt.median >= 1 && j.calibration.outPerPrompt.median > 0, JSON.stringify(j.calibration));
  check('route-eval never prints prompt text', !ev.stdout.includes('sales.csv') && !ev.stdout.includes('tuple'));
  const md = spawnSync(process.execPath, [path.join(ROOT, 'scripts/route-eval.js'), '--all'], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: EH }), timeout: 60000 });
  check('route-eval prints a readable report by default', md.status === 0 && /route-eval/i.test(md.stdout) && /\|/.test(md.stdout) && !md.stdout.includes('sales.csv'), md.stdout.slice(0, 160));
  const empty = spawnSync(process.execPath, [path.join(ROOT, 'scripts/route-eval.js'), '--json'], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_CONFIG_DIR: path.join(TMP, 'no-home') }), timeout: 30000 });
  check('route-eval with no transcripts says so and exits 0', empty.status === 0 && /"typed":\s*0/.test(empty.stdout), empty.stdout.slice(0, 120));
}

console.log('API guard and speed');
const keys = Object.keys(analyze(P.script)).sort().join(',');
check('analyze() output keeps exactly its documented fields', keys === ['depth', 'dims', 'excess', 'flags', 'followUp', 'handoff', 'lang', 'max', 'missing', 'nWords', 'refs', 'score', 'type'].join(','), keys);
const a0 = analyze(P.hard);
const t0 = process.hrtime.bigint();
for (let i = 0; i < 2000; i++) R.recommend(a0, P.hard, {});
const ms = Number(process.hrtime.bigint() - t0) / 1e6 / 2000;
check(`recommend() < 0.2 ms avg (${ms.toFixed(3)} ms)`, ms < 0.2);
const before = JSON.stringify(a0);
R.recommend(a0, P.hard, {});
check('recommend() does not mutate the analysis', JSON.stringify(a0) === before);
check('recommend() survives a hostile config (no throw)', (() => { try { R.recommend(a0, P.hard, { router: { tiers: 'x', maxTier: 42, minTier: null, pin: {}, bias: [], prices: 5, maxEffort: 'turbo' } }); R.recommend(a0, P.hard, { router: null }); R.recommend(a0, P.hard, null); return true; } catch (e) { return false; } })());

finish();
