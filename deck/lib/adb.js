'use strict';
// USB link to the Android tablet. adb reports plug and unplug the moment they happen
// (track-devices), with a slow poll as a safety net. For each newly authorised tablet: map its
// localhost:PORT to this PC (adb reverse), keep its screen on while plugged in, and open the deck
// unless the page already on the tablet reconnects by itself. Nothing goes over Wi-Fi.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const TOOLS = path.join(__dirname, '..', 'tools', 'platform-tools');

function findAdb(custom) {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const candidates = [custom, path.join(TOOLS, exe)];
  if (process.env.ANDROID_HOME) candidates.push(path.join(process.env.ANDROID_HOME, 'platform-tools', exe));
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', exe));
  for (const c of candidates) { if (c) { try { if (fs.statSync(c).isFile()) return c; } catch (_) { /* next */ } } }
  return exe; // rely on PATH; a failing spawn is reported as "adb not found"
}

function run(adb, args, timeout) {
  return new Promise((resolve) => {
    execFile(adb, args, { timeout: timeout || 8000, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err && err.code, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}

class AdbWatcher {
  constructor(opts) {
    this.opts = opts; // { port, key, cfg: () => config, log, onChange }
    this.adb = findAdb(opts.cfg().adbPath);
    this.devices = new Map(); // serial -> { state, model, ready, error }
    this.available = null; this.timer = null; this.busy = false; this.again = false;
    this.tracker = null; this.stopped = false; this.lastVerify = Date.now();
    this.lastSeenOnline = Date.now(); // last moment a tablet had the deck page open
    this.pollMs = opts.pollMs || 5000;
    this.keepGraceMs = opts.keepGraceMs || 8000;  // a tablet that just reconnects by itself needs no help
    this.keepEveryMs = opts.keepEveryMs || 20000; // never reopen more often than this
  }
  start() {
    this.tick();
    this.timer = setInterval(() => this.tick(), this.pollMs);
    this.track();
  }
  stop() {
    this.stopped = true; clearInterval(this.timer);
    if (this.tracker) { try { this.tracker.kill(); } catch (_) { /* gone */ } }
  }
  // `adb track-devices` prints the device list every time it changes. Any output means "look now".
  track() {
    if (this.stopped || this.tracker) return;
    let p;
    try { p = spawn(this.adb, ['track-devices'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { return; }
    this.tracker = p;
    let soon = null;
    p.stdout.on('data', () => { clearTimeout(soon); soon = setTimeout(() => this.tick(), 60); });
    const ended = (failed) => {
      if (this.tracker !== p) return;
      this.tracker = null;
      // The adb server went away (restart, another tool): its port mappings went with it.
      for (const d of this.devices.values()) d.ready = false;
      if (!this.stopped) setTimeout(() => this.track(), failed || this.available === false ? 15000 : 1500);
    };
    p.on('error', () => ended(true)); // adb missing: the poll reports it
    p.on('exit', () => ended(false));
  }
  status() {
    return { available: this.available, adb: this.adb, devices: [...this.devices.entries()].map(([serial, d]) => ({ serial, state: d.state, model: d.model, ready: d.ready, error: d.error })) };
  }
  async tick() {
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.again = false;
    try {
      const r = await run(this.adb, ['devices', '-l'], 6000);
      if (!r.ok) {
        const missing = /ENOENT|not found|not recognized/i.test(r.err) || r.code === 'ENOENT';
        if (this.available !== false) { this.available = false; this.opts.log('adb unavailable: ' + r.err.trim().slice(0, 200)); this.changed(); }
        this.missing = missing;
        if (this.devices.size) { this.devices.clear(); this.changed(); }
        return;
      }
      if (this.available !== true) { this.available = true; this.changed(); }
      const seen = new Set();
      for (const line of r.out.split(/\r?\n/).slice(1)) {
        const m = /^(\S+)\s+(device|unauthorized|offline|recovery|sideload|no permissions.*?)\b(.*)$/.exec(line.trim());
        if (!m) continue;
        const serial = m[1];
        const state = m[2].startsWith('no permissions') ? 'no-permissions' : m[2];
        const model = (/model:(\S+)/.exec(m[3]) || [])[1] || '';
        seen.add(serial);
        let d = this.devices.get(serial);
        if (!d) { d = { state, model: model.replace(/_/g, ' '), ready: false, error: null }; this.devices.set(serial, d); this.changed(); }
        if (d.state !== state) { d.state = state; d.ready = false; this.changed(); }
        if (state === 'device' && !d.ready) await this.prepare(serial, d);
      }
      for (const s of [...this.devices.keys()]) if (!seen.has(s)) { this.devices.delete(s); this.opts.log('tablet disconnected: ' + s); this.changed(); }
      if (Date.now() - this.lastVerify > 30000) { this.lastVerify = Date.now(); await this.verify(); }
      this.keep();
    } finally {
      this.busy = false;
      if (this.again) setTimeout(() => this.tick(), 0);
    }
  }
  // The tablet is plugged in and mapped but shows no deck page: the app was closed or swiped away,
  // the tablet restarted, or the page was lost while the PC slept. Open it again, at most every
  // few seconds. `keepOpen: false` in config.json turns this off.
  keep() {
    const cfg = this.opts.cfg();
    if (!cfg.keepOpen || !cfg.autoOpenOnConnect) return;
    const online = this.opts.tabletOnline || (() => false);
    const now = Date.now();
    if (online()) { this.lastSeenOnline = now; return; }
    if (now - this.lastSeenOnline < this.keepGraceMs) return;
    for (const [serial, d] of this.devices) {
      if (d.state !== 'device' || !d.ready) continue;
      if (now - (d.lastOpen || 0) < this.keepEveryMs) continue;
      d.lastOpen = now;
      this.opts.log('tablet has no deck page, opening it again: ' + serial);
      this.openDeck(serial, cfg, String(this.opts.port));
    }
  }
  // Another tool (Android Studio, scrcpy, `adb reverse --remove-all`) can drop the port mapping
  // while the cable stays in. Check now and then, and map it again.
  async verify() {
    for (const [serial, d] of this.devices) {
      if (d.state !== 'device' || !d.ready) continue;
      const r = await run(this.adb, ['-s', serial, 'reverse', '--list'], 4000);
      if (r.ok && !r.out.includes(`tcp:${this.opts.port}`)) {
        this.opts.log('port mapping lost, restoring: ' + serial);
        d.ready = false;
        await this.prepare(serial, d, true);
      }
    }
  }
  async prepare(serial, d, quiet) {
    const cfg = this.opts.cfg();
    const port = String(this.opts.port);
    const rev = await run(this.adb, ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);
    if (!rev.ok) { d.error = 'adb reverse: ' + rev.err.trim().slice(0, 160); this.changed(); return; }
    d.ready = true; d.error = null;
    this.opts.log(`tablet ready: ${serial} ${d.model}`);
    this.changed();
    if (cfg.keepAwake) await run(this.adb, ['-s', serial, 'shell', 'svc', 'power', 'stayon', 'usb']);
    // Android drops a PC's USB debugging approval after 7 days without use; 0 switches that timeout off
    // (the "Disable adb authorization timeout" switch in Developer options).
    if (cfg.keepAuthorized && !d.authSet) { d.authSet = true; await run(this.adb, ['-s', serial, 'shell', 'settings', 'put', 'global', 'adb_allowed_connection_time', '0']); }
    if (cfg.autoOpenOnConnect && !quiet) { d.lastOpen = Date.now(); this.openDeck(serial, cfg, port); }
  }
  // A deck page left open on the tablet reconnects by itself within a second of the mapping coming
  // back; opening it again would only stack another browser tab. Wait briefly, open if nothing came.
  async openDeck(serial, cfg, port) {
    const online = this.opts.tabletOnline || (() => false);
    for (let i = 0; i < 16 && !online() && !this.stopped; i++) await new Promise((r) => setTimeout(r, 100));
    if (online() || this.stopped) return;
    const url = `http://localhost:${port}/?k=${encodeURIComponent(this.opts.key)}`;
    // The PromptGate Deck app, when installed on the tablet, is the better window: full screen, no
    // address bar, and it reconnects on its own. Otherwise use the browser.
    const pm = await run(this.adb, ['-s', serial, 'shell', 'pm', 'path', APP_ID], 4000);
    if (pm.ok && pm.out.includes('package:')) {
      await run(this.adb, ['-s', serial, 'shell', 'am', 'start', '-n', `${APP_ID}/.MainActivity`, '-a', 'android.intent.action.VIEW', '-d', `'${url}'`]);
      return;
    }
    // application_id makes Chrome reuse the tab it opened last time instead of adding a new one.
    const args = ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`, '--es', 'com.android.browser.application_id', 'promptgate-deck'];
    if (cfg.browserPackage) args.push('-p', cfg.browserPackage);
    await run(this.adb, args);
  }
  changed() { try { this.opts.onChange && this.opts.onChange(this.status()); } catch (_) { /* listener errors are not ours */ } }
}

const APP_ID = 'com.promptgate.deck';

module.exports = { AdbWatcher, findAdb };
