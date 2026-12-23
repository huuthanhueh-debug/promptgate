#!/usr/bin/env node
'use strict';
// PromptGate Deck: add the "Claude" page (Desktop, Cowork, Code, Duet...) to buttons saved by an older
// version. Run by deck\win\Them-trang-Claude.cmd. It only adds: a page after the last one, the strip for
// Claude Code in a terminal, and three places a prompt can be sent to. Every existing button stays as it
// is, and a second run does nothing. The previous save is kept.
const path = require('path');
const C = require(path.join(__dirname, '..', 'lib', 'config.js'));
const { applyChange } = require('./home-tiles.js');

const PAGE = 'claude-apps';
const CTX = 'ctx-claude-code';

// Pure: returns { cfg, added } where added lists what is new.
function addClaudePage(input) {
  const cfg = JSON.parse(JSON.stringify(input || {}));
  const D = C.defaults();
  const added = [];
  cfg.pages = Array.isArray(cfg.pages) ? cfg.pages : [];
  cfg.contexts = Array.isArray(cfg.contexts) ? cfg.contexts : [];
  if (!cfg.pages.some((p) => p.id === PAGE)) {
    if (cfg.pages.length >= 12) return { cfg: input, added: [], why: 'There are already 12 pages, the most the deck takes. Remove one on the tablet, then run this again.' };
    cfg.pages.push(D.pages.find((p) => p.id === PAGE));
    added.push('page "Claude"');
  }
  if (cfg.contexts.length < 20 && !cfg.contexts.some((x) => x.id === CTX)) {
    cfg.contexts.push(D.contexts.find((x) => x.id === CTX));
    added.push('strip for Claude Code');
  }
  cfg.targets = Object.assign({}, cfg.targets);
  for (const k of ['claude-desktop', 'claude-cowork', 'claude-code']) if (!cfg.targets[k]) { cfg.targets[k] = D.targets[k]; added.push(D.targets[k].label + ' as a place to send prompts'); }
  return { cfg, added };
}

module.exports = { addClaudePage };

if (require.main === module) {
  applyChange(addClaudePage, 'Nothing to do: the Claude page is already there.', (a) => `Added: ${a.join(', ')}.`)
    .then((code) => { process.exitCode = code; }, (e) => { console.log('Could not update the deck: ' + e.message); process.exitCode = 1; });
}
