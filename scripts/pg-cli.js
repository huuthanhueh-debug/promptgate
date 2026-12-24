#!/usr/bin/env node
'use strict';
// /promptgate:* control commands: status | config <mode|suggest|block> | brain <rules|llm> | packs | activate (legacy, prints a note)
const cfgm = require('./lib/config');
const packs = require('./lib/packs');
const PRODUCT = require('./lib/product');

const [cmd, ...rest] = process.argv.slice(2);

function status() {
  const cfg = cfgm.loadConfig(process.cwd());
  const pack = packs.load();
  const log = cfgm.readLog(7);
  const scored = log.filter((e) => e.action !== 'skip');
  const n = (a) => log.filter((e) => e.action === a).length;
  const avg = scored.length ? Math.round(scored.reduce((s, e) => s + (e.score || 0), 0) / scored.length) : null;
  const lines = [
    `PromptGate ${PRODUCT.version}`,
    `mode: ${cfg.mode} (weak < ${cfg.blockBelow}, show < ${cfg.showBelow >= 101 ? 'always' : cfg.showBelow}) · on weak: ${cfg.action} · brain: ${cfg.brain} · language: ${cfg.language}`,
    `router: ${routerSummary(cfg)}`,
    `tier: free, all packs and tier 2 included (since 1.3.0)`,
    `packs: ${pack.ids.join(', ')}${pack.customIds && pack.customIds.length ? ' (custom: ' + pack.customIds.join(', ') + ')' : ''}`,
    `last 7 days: ${scored.length} scored · ${n('suggest')} suggested · ${n('block')} blocked · ${n('show')} shown · ${n('pass')} passed · ${n('skip')} skipped${avg != null ? ' · avg ' + avg + '/100' : ''}`,
    `data: ${cfgm.HOME}`,
  ];
  console.log(lines.join('\n'));
}

// ---- model router: `route "<prompt>"` shows the pick, `router <on|off|saver|balanced|quality|status>` sets it ----
function routerSummary(cfg) {
  const R = require('./lib/router');
  const rc = R.routerConfig(cfg);
  if (!rc.enabled) return 'off';
  const limit = rc.pin ? `pinned to ${rc.pin}` : `${rc.minTier}..${rc.maxTier}${rc.tiers.length < R.TIERS.length ? ' (only ' + rc.tiers.join(', ') + ')' : ''}`;
  return `on · bias ${rc.bias} · ${limit} · max effort ${rc.maxEffort} · show ${rc.show}${rc.current ? ' · current ' + rc.current : ''}`;
}

// The text comes from the arguments, or from stdin so the slash command never puts it on a shell line.
function route(args) {
  let raw = args.join(' ').trim();
  if (!raw.replace('--json', '').trim() && !process.stdin.isTTY) { try { raw = (raw + ' ' + require('fs').readFileSync(0, 'utf8')).trim(); } catch (_) {} }
  const FLAG = /(?:^|\s)--json(?=\s|$)/;
  const json = FLAG.test(raw);
  const text = raw.replace(FLAG, ' ').trim();
  if (!text) { console.log('Usage: pg-cli.js route "<prompt>" [--json]   (which Claude model + effort is enough for this prompt)'); return; }
  const R = require('./lib/router');
  const E = require('./lib/engine');
  const { t } = require('./lib/i18n');
  const cfg = cfgm.loadConfig(process.cwd());
  const rc = R.routerConfig(cfg);
  if (!rc.enabled) { console.log('Router is off. Turn it on with: pg-cli.js router on'); return; }
  const a = E.analyze(text, { pack: packs.load(), language: cfg.language });
  // Same decision as the hook. No transcript here, so the model in use is router.current (if set).
  const d = R.decide(a, text, cfg, null);
  if (!d || !d.route) { console.log('Prompt quá ngắn để gợi ý (cần từ 3 từ) · too short to route (3+ words needed).'); return; }
  if (json) { console.log(JSON.stringify(Object.assign({}, d.route, { action: d.action, current: d.current }), null, 2)); return; }
  console.log(R.say(d, t(a.lang)));
}

function router(arg) {
  const cfg = cfgm.loadConfig();
  const BIAS = ['saver', 'balanced', 'quality'];
  const usage = 'Usage: router <on|off|saver|balanced|quality|status>   saver = cheapest that is enough (default) · balanced = one step safer · quality = favour stronger models';
  if (!arg || arg === 'status') {
    const R = require('./lib/router');
    console.log(`router: ${routerSummary(cfg)}\nprices as of ${R.DATA.asOf} (${R.DATA.source}); effort multipliers are an estimate. Other keys (tiers, minTier, maxTier, pin, maxEffort, current, show, prices): docs/model-router.md\n${arg ? '' : usage}`.trim());
    return;
  }
  // Merge into what the user's own file holds, not the effective config, so DEFAULTS are never frozen into it.
  const own = cfgm.readJson(cfgm.FILES.config, {});
  const cur = Object.assign({}, own.router && typeof own.router === 'object' ? own.router : {});
  if (arg === 'on' || arg === 'off') cur.enabled = arg === 'on';
  else if (BIAS.includes(arg)) cur.bias = arg;
  else { console.log(usage); return; }
  cfgm.saveConfig({ router: cur });
  console.log(arg === 'on' || arg === 'off'
    ? `PromptGate router → ${arg}. ${arg === 'on' ? 'Each prompt now gets a model + effort suggestion.' : 'No model suggestion is shown any more.'}`
    : `PromptGate router bias → ${arg}. ${arg === 'saver' ? 'Cheapest model that is enough.' : arg === 'balanced' ? 'Leans one step stronger when a prompt is borderline.' : 'Favours stronger models and higher effort.'} Takes effect on your next prompt.`);
}

function config(mode) {
  if (mode === 'suggest' || mode === 'block') {
    cfgm.saveConfig({ action: mode });
    console.log(mode === 'suggest'
      ? 'PromptGate → suggest: weak prompts are never blocked; Claude proposes 3 filled-in rewrites (Lean / Standard / Deep) as buttons. Nothing to retype.'
      : 'PromptGate → block: weak prompts are stopped with a rule-based rewrite in the message; you resend.');
    return;
  }
  if (!cfgm.MODES[mode]) { const c = cfgm.loadConfig(); console.log(`Usage: config <strict|balanced|gentle|off> or config <suggest|block>. Current: mode=${c.mode}, action=${c.action}`); return; }
  cfgm.saveConfig({ mode });
  const m = cfgm.MODES[mode];
  console.log(`PromptGate mode → ${mode} (weak < ${m.blockBelow}, show < ${m.showBelow >= 101 ? 'always' : m.showBelow}). Takes effect on your next prompt.`);
}

function brain(which) {
  if (!['rules', 'llm'].includes(which)) { console.log(`Usage: brain <rules|llm>. Current: ${cfgm.loadConfig().brain}`); return; }
  cfgm.saveConfig({ brain: which });
  console.log(`PromptGate brain → ${which}${which === 'llm' ? ' (uses `claude -p --model haiku` with your own login; falls back to ANTHROPIC_API_KEY)' : ''}.`);
}

const FREE_NOTE = 'PromptGate is fully free since 1.3.0: the coding, writing, business and hospitality packs ship with the plugin and tier 2 (/promptgate:brain llm) needs no key. Nothing to activate. Update with: claude plugin update promptgate@promptgate';
async function activate() { console.log(FREE_NOTE); }
function deactivate() { try { require('fs').unlinkSync(cfgm.FILES.license); } catch (_) {} console.log(FREE_NOTE); }

function listPacks() {
  const pack = packs.load();
  console.log(`built-in: ${pack.freeIds.join(', ')}\ncustom: ${pack.customIds.join(', ') || '-'}\ncustom dir (drop extra *.json here): ${cfgm.FILES.packs}`);
}

(async () => {
  switch (cmd) {
    case 'status': return status();
    case 'config': return config(rest[0]);
    case 'brain': return brain(rest[0]);
    case 'activate': return activate();
    case 'deactivate': return deactivate();
    case 'packs': return listPacks();
    case 'route': return route(rest);
    case 'router': return router(rest[0]);
    case 'skills': return require('./skills-cli')(rest);
    default: console.log('Usage: pg-cli.js <status|config <mode|suggest|block>|brain <rules|llm>|route "<prompt>"|router <on|off|saver|balanced|quality|status>|skills <"<prompt>"|on|off|status|index|catalog|install|uninstall>|packs|activate|deactivate>');
  }
})();