#!/usr/bin/env node
'use strict';
// Skill router hook (UserPromptSubmit). Reads the hook payload on stdin, writes JSON on stdout.
// Separate from gate.js so it can be switched on and off alone: `node scripts/pg-cli.js skills install|uninstall`.
// Fail-open: any error → {} → the prompt goes through untouched. It keeps its own log and never writes
// PromptGate's state.json or log.jsonl, because both hooks run at the same time.
const fs = require('fs');
const path = require('path');

function out(o) { process.stdout.write(JSON.stringify(o || {}), () => process.exit(0)); }

function main(raw) {
  let input;
  try { input = JSON.parse(raw); } catch (_) { return out({}); }
  if (!input || typeof input !== 'object' || input.agent_id || input.agent_type) return out({});
  const S = require('./lib/skills');
  const cfg = require('./lib/config').loadConfig(input.cwd);
  const sc = S.skillsConfig(cfg);
  if (cfg.mode === 'off' || !sc.enabled) return out({});
  // Another program calling `claude -p` (sdk-cli, sdk-ts, sdk-py) expects plain output and often has no Skill tool.
  // Started from inside a desktop session it inherits that entry point, but nobody attends it.
  if (!sc.headless && (/^sdk-/.test(process.env.CLAUDE_CODE_ENTRYPOINT || '') || process.env.CLAUDE_CODE_SESSION_ATTENDED === '0')) return out({});

  const index = S.loadIndex();
  if (S.isStale(index)) S.refreshInBackground(input.cwd);
  const available = S.namesFromTranscript(input.transcript_path);
  const res = S.pick(input.prompt, { skills: index ? index.skills : [], available, max: sc.max, exclude: sc.exclude });
  if (!res.picks.length) return out({});

  const E = require('./lib/engine');
  const lang = cfg.language === 'vi' || cfg.language === 'en' ? cfg.language : E.detectLang(String(input.prompt));
  const line = S.lineFor(res, lang);
  let echo = sc.echo === 'always' || (sc.echo !== 'off' && process.env.CLAUDE_CODE_ENTRYPOINT === 'claude-desktop');
  try { const R = require('./lib/router'); echo = R.wantsEcho({ enabled: true, echo: sc.echo }, R.sessionFromTranscript(input.transcript_path, Date.now()), process.env.CLAUDE_CODE_ENTRYPOINT); } catch (_) {}
  try { fs.appendFileSync(path.join(S.homeDir(), 'skills-log.jsonl'), JSON.stringify({ ts: new Date().toISOString(), session: input.session_id, action: res.action, picks: res.picks.map((p) => p.id) }) + '\n'); } catch (_) {}
  return out({
    systemMessage: line,
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: S.contextFor(res, { total: available ? available.size : index ? index.skills.length : 0, echo: echo ? line : '' }) },
  });
}

let raw = '';
const run = () => { clearTimeout(timer); process.stdin.removeAllListeners(); try { main(raw); } catch (_) { out({}); } };
const timer = setTimeout(run, 1500);
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', run);
process.stdin.on('error', run);
