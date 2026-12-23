#!/usr/bin/env node
'use strict';
// PromptGate Deck: put Claude Desktop, Chrome and Outlook at the front of the first page.
// Run by deck\win\Them-man-hinh-chinh.cmd. For each program, the user's own tile (from any
// normal page) is copied to the front of the first page; a default tile is added when there
// is none. Nothing is moved or deleted, and a second run does nothing.
// It saves through the running server (which keeps the previous save in config.bak.json),
// or straight to config.json (also with a backup) when the server is not running.
const fs = require('fs');
const path = require('path');
const http = require('http');
const C = require(path.join(__dirname, '..', 'lib', 'config.js'));

// The three programs, in the order they lead the first page. `exe` and `process` recognise
// a tile the user already has for the program; `tile` is the default when there is none.
const PROGRAMS = [
  {
    exe: 'claude.exe', process: 'claude',
    tile: { id: 'home-claude-desktop', label: 'Claude Desktop', icon: 'letter:C', color: 'coral', action: { type: 'app', path: 'claude://claude.ai/new', focus: { process: '^claude$' } } },
  },
  {
    exe: 'chrome.exe', process: 'chrome',
    tile: { id: 'home-chrome', label: 'Chrome', icon: 'globe', color: 'amber', action: { type: 'app', path: 'chrome.exe', focus: { process: '^chrome$' } } },
  },
  {
    exe: 'outlook.exe', process: 'outlook',
    tile: { id: 'home-outlook', label: 'Outlook', icon: 'mail', color: 'blue', action: { type: 'app', path: 'outlook.exe', focus: { process: '^OUTLOOK$' } } },
  },
];

const clone = (o) => JSON.parse(JSON.stringify(o));
const base = (p) => String(p || '').split(/[\\/]/).pop().toLowerCase();
const bareProcess = (re) => String(re || '').replace(/^\^/, '').replace(/\$$/, '').toLowerCase();

// Does this tile open the program? Only program tiles count, by the file they start or the
// process they bring forward.
function opens(tile, prog) {
  const a = tile && tile.action;
  if (!a || a.type !== 'app') return false;
  if (base(a.path) === prog.exe) return true;
  return !!(a.focus && bareProcess(a.focus.process) === prog.process);
}

// A contextual page (it has a `match`) shows only while a program is in front: not a source.
const isContext = (page) => !!(page && page.match && (page.match.process || page.match.title));

function uniqueId(want, used) {
  let id = want; let n = 2;
  while (used.has(id)) id = `${want}-${n++}`;
  used.add(id);
  return id;
}

// Pure: returns { cfg, added } where added lists the labels put on the first page.
function addHomeTiles(input) {
  const cfg = clone(input || {});
  const pages = Array.isArray(cfg.pages) ? cfg.pages : [];
  const home = pages.find((p) => !isContext(p));
  if (!home) return { cfg, added: [] };
  if (!Array.isArray(home.tiles)) home.tiles = [];
  const used = new Set();
  for (const p of pages) for (const t of (p.tiles || [])) if (t && t.id) used.add(t.id);
  for (const t of (Array.isArray(cfg.dock) ? cfg.dock : [])) if (t && t.id) used.add(t.id);
  for (const x of (Array.isArray(cfg.contexts) ? cfg.contexts : [])) for (const t of (x.tiles || [])) if (t && t.id) used.add(t.id);

  const front = [];
  const added = [];
  for (const prog of PROGRAMS) {
    if (home.tiles.some((t) => opens(t, prog))) continue; // already on the first page: leave it where it is
    let own = null;
    for (const p of pages) {
      if (p === home || isContext(p)) continue;
      own = (p.tiles || []).find((t) => opens(t, prog));
      if (own) break;
    }
    const tile = clone(own || prog.tile);
    tile.id = uniqueId(own ? `home-${own.id}` : prog.tile.id, used);
    front.push(tile);
    added.push(tile.label);
  }
  home.tiles = front.concat(home.tiles);
  return { cfg, added };
}

// ------------------------------------------------------------------ command line
function readPort(cfg) {
  try { const n = Number(fs.readFileSync(path.join(C.HOME, 'port.txt'), 'utf8').trim()); if (n > 1023 && n < 65536) return n; } catch (_) { /* never started */ }
  return Number(process.env.DECK_PORT) || cfg.port;
}

function call(port, method, p, key, body) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = { 'x-deck-key': key };
    if (data) { headers['content-type'] = 'application/json'; headers['content-length'] = data.length; }
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers, timeout: 5000 }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (x) => { s += x; });
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(s) }); } catch (e) { reject(new Error(`bad answer from the deck (${res.statusCode})`)); } });
    });
    r.on('timeout', () => r.destroy(new Error('the deck did not answer')));
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

// Runs one change on the saved buttons. change(cfg) returns { cfg, added }; words(added) says what happened.
async function applyChange(change, nothing, words) {
  const local = C.load();
  const port = readPort(local);
  const key = C.key();
  let cfg = null;
  try {
    const got = await call(port, 'GET', '/api/config', key);
    if (got.status === 200 && got.json && Array.isArray(got.json.pages)) cfg = got.json;
  } catch (_) { /* server not running: edit the file */ }

  const r = change(cfg || local);
  if (!r.added.length) { console.log(r.why || nothing); return r.why ? 1 : 0; }

  if (cfg) {
    const put = await call(port, 'PUT', '/api/config', key, { config: r.cfg });
    if (put.status !== 200 || !put.json || !put.json.ok) { console.log('The deck refused the change: ' + ((put.json && put.json.message) || put.status)); return 1; }
    console.log(`${words(r.added)} The tablet shows it now.`);
  } else {
    C.save(r.cfg);
    console.log(`${words(r.added)} The deck is not running; it shows them at its next start.`);
  }
  console.log('Undo on the tablet: Settings, "Khoi phuc ban truoc".');
  return 0;
}

const main = () => applyChange(addHomeTiles, 'Nothing to do: Claude Desktop, Chrome and Outlook are already on the first page.', (a) => `Added to the front of the first page: ${a.join(', ')}.`);

module.exports = { addHomeTiles, applyChange, PROGRAMS };

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }, (e) => { console.log('Could not update the deck: ' + e.message); process.exitCode = 1; });
}
