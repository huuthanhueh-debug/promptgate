'use strict';
// USB link to the Android tablet. Every few seconds: list devices with adb; for each newly
// authorised one, map the tablet's localhost:PORT to this PC (adb reverse), keep its screen on
// while plugged in, and open the deck in the tablet's browser. Nothing goes over Wi-Fi.
const { execFile } = require('child_process');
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
    this.available = null; this.timer = null; this.busy = false;
  }
  start() { this.tick(); this.timer = setInterval(() => this.tick(), 3000); }
  stop() { clearInterval(this.timer); }
  status() {
    return { available: this.available, adb: this.adb, devices: [...this.devices.entries()].map(([serial, d]) => ({ serial, state: d.state, model: d.model, ready: d.ready, error: d.error })) };
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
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
    } finally { this.busy = false; }
  }
  async prepare(serial, d) {
    const cfg = this.opts.cfg();
    const port = String(this.opts.port);
    const rev = await run(this.adb, ['-s', serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);
    if (!rev.ok) { d.error = 'adb reverse: ' + rev.err.trim().slice(0, 160); this.changed(); return; }
    if (cfg.keepAwake) await run(this.adb, ['-s', serial, 'shell', 'svc', 'power', 'stayon', 'usb']);
    if (cfg.autoOpenOnConnect) {
      const url = `http://localhost:${port}/?k=${encodeURIComponent(this.opts.key)}`;
      const args = ['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `'${url}'`];
      if (cfg.browserPackage) args.push('-p', cfg.browserPackage);
      await run(this.adb, args);
    }
    d.ready = true; d.error = null;
    this.opts.log(`tablet ready: ${serial} ${d.model}`);
    this.changed();
  }
  changed() { try { this.opts.onChange && this.opts.onChange(this.status()); } catch (_) { /* listener errors are not ours */ } }
}

module.exports = { AdbWatcher, findAdb };
