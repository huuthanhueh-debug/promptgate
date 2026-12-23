'use strict';
// USB link to the Android tablet. adb reports plug and unplug the moment they happen
// (track-devices), with a slow poll as a safety net. For each newly authorised tablet: map its
// localhost:PORT to this PC (adb reverse), keep its screen on while plugged in, and open the deck
// unless the page already on the tablet reconnects by itself. Nothing goes over Wi-Fi.
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const TOOLS = path.join(__dirname, '..', 'tools', 'platform-tools');
const EXE = process.platform === 'win32' ? 'adb.exe' : 'adb';
const APP_ID = 'com.promptgate.deck';

// home: the deck's data folder. It keeps a copy of adb (see keepAdbCopy), so a new version of the deck
// unzipped somewhere else still finds the tool that talks to the tablet.
function findAdb(custom, home) {
  const exe = EXE;
  const candidates = [custom, path.join(TOOLS, exe)];
  if (home) candidates.push(path.join(home, 'platform-tools', exe));
  if (process.env.ANDROID_HOME) candidates.push(path.join(process.env.ANDROID_HOME, 'platform-tools', exe));
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', exe));
  for (const c of candidates) { if (c) { try { if (fs.statSync(c).isFile()) return c; } catch (_) { /* next */ } } }
  return exe; // rely on PATH; a failing spawn is reported as "adb not found"
}

// Copies adb out of the deck folder into the data folder, once. Best effort: a file in use or a full disk
// only means there is no spare copy.
function keepAdbCopy(home, from) {
  const src = from || TOOLS;
  const files = process.platform === 'win32' ? [EXE, 'AdbWinApi.dll', 'AdbWinUsbApi.dll'] : [EXE];
  try {
    const dst = path.join(home, 'platform-tools');
    if (!fs.existsSync(path.join(src, EXE)) || fs.existsSync(path.join(dst, EXE))) return false;
    fs.mkdirSync(dst, { recursive: true });
    for (const f of files.slice().reverse()) if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(dst, f)); // the .exe last: its presence means the copy is complete
    return true;
  } catch (_) { return false; }
}

// Always answers, even when the command never ends: a call that hangs must not stop the watcher.
function run(adb, args, timeout) {
  const ms = timeout || 8000;
  return new Promise((resolve) => {
    let done = false;
    const end = (r) => { if (done) return; done = true; clearTimeout(guard); resolve(r); };
    const guard = setTimeout(() => end({ ok: false, code: 'HUNG', hung: true, out: '', err: `adb ${args[0]} did not answer` }), ms + 2000);
    execFile(adb, args, { timeout: ms, windowsHide: true }, (err, stdout, stderr) => {
      end({ ok: !err, code: err && err.code, hung: !!(err && err.killed), out: String(stdout || ''), err: String(stderr || (err && err.message) || '') });
    });
  });
}

// For commands whose output nobody reads. Without pipes: the adb server that `start-server` leaves behind
// inherits them, and the caller then waits for a pipe that only closes when that server ends.
function runQuiet(cmd, args, timeout) {
  return new Promise((resolve) => {
    let p; let done = false;
    const end = (ok) => { if (done) return; done = true; clearTimeout(guard); resolve(ok); };
    const guard = setTimeout(() => { try { p.kill(); } catch (_) { /* gone */ } end(false); }, timeout || 8000);
    try { p = spawn(cmd, args, { windowsHide: true, stdio: 'ignore' }); } catch (_) { end(false); return; }
    p.on('error', () => end(false));
    p.on('exit', (code) => end(code === 0));
  });
}

class AdbWatcher {
  constructor(opts) {
    this.opts = opts; // { port, key, cfg: () => config, log, onChange }
    this.adb = findAdb(opts.cfg().adbPath, opts.home);
    this.devices = new Map(); // serial -> { state, model, ready, error }
    this.available = null; this.timer = null; this.busy = false; this.again = false;
    this.tracker = null; this.stopped = false; this.lastVerify = Date.now();
    this.lastSeenOnline = Date.now(); // last moment a tablet had the deck page open
    this.pollMs = opts.pollMs || 5000;
    this.verifyMs = opts.verifyMs || 10000;       // is the port mapping still there?
    this.healAfterMs = opts.healAfterMs || 4000;    // a device stuck offline this long gets nudged
    this.lastTick = Date.now();                    // a big gap between ticks means the PC slept
    this.keepGraceMs = opts.keepGraceMs || 5000;  // a tablet that just reconnects by itself needs no help
    this.aliveEveryMs = opts.aliveEveryMs || 30 * 60000; // how often the "never put this app to sleep" settings are applied again
    this.keepEveryMs = opts.keepEveryMs || 20000; // never reopen more often than this
    // No tablet in the list although one belongs to this PC: how long to wait before each repair.
    this.absentMs = opts.absentMs || [12000, 30000, 60000, 120000, 300000, 600000];
    this.noneSince = 0; this.absentStep = 0; this.hung = 0; this.hungStep = 0; this.hungAt = 0;
    this.repairs = 0;
  }
  async start() {
    this.busy = true; // the first look waits until the adb server is up
    this.timer = setInterval(() => this.tick(), this.pollMs);
    await runQuiet(this.adb, ['start-server'], 20000);
    this.busy = false; this.lastTick = Date.now();
    if (this.stopped) return;
    this.track();
    this.tick();
  }
  stop() {
    this.stopped = true; clearInterval(this.timer); clearTimeout(this.nudgeT);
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
      if (this.stopped) return;
      // The adb server went away (restart, another tool): its port mappings went with it.
      for (const d of this.devices.values()) d.ready = false;
      if (!this.stopped) setTimeout(() => this.track(), failed || this.available === false ? 15000 : 1500);
    };
    p.on('error', () => ended(true)); // adb missing: the poll reports it
    p.on('exit', () => ended(false));
  }
  status() {
    return { available: this.available, adb: this.adb, repairs: this.repairs, devices: [...this.devices.entries()].map(([serial, d]) => ({ serial, state: d.state, model: d.model, ready: d.ready, error: d.error, app: d.app || null, readyAt: d.readyAt || null, lastOpen: d.lastOpen || null, appState: d.appState || null, lastExit: d.lastExit || null, reopened: d.reopened || 0 })) };
  }
  async tick() {
    if (this.busy) { this.again = true; return; }
    this.busy = true; this.again = false;
    try {
      // The timer did not run for a while: the PC slept. Sockets and mappings from before are not
      // to be trusted, so map everything again and let the tablet page reconnect.
      const gap = Date.now() - this.lastTick; this.lastTick = Date.now();
      if (gap > this.pollMs * 4 + 8000) {
        this.opts.log(`PC resumed after ${Math.round(gap / 1000)} s: mapping the tablet again`);
        for (const d of this.devices.values()) { d.ready = false; d.badSince = 0; }
        this.noneSince = 0; this.absentStep = 0; // the quick repairs are worth trying again
      }
      // slower on the first call: a PC that has just booted is busy
      const r = await run(this.adb, ['devices', '-l'], this.available === null ? 15000 : 6000);
      if (this.stopped) return;
      if (!r.ok) {
        const missing = r.code === 'ENOENT' || (!r.hung && /ENOENT|not recognized/i.test(r.err));
        if (this.available !== false) { this.available = false; this.opts.log('adb unavailable: ' + r.err.trim().slice(0, 200)); this.changed(); }
        this.missing = missing;
        if (this.devices.size) { this.devices.clear(); this.changed(); }
        if (missing) this.lookForAdb(); else await this.unhang();
        return;
      }
      this.hung = 0; this.hungStep = 0; this.missing = false;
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
        if (d.state !== state) { d.state = state; d.ready = false; d.badSince = 0; this.changed(); }
        if (state === 'device' && !d.ready) await this.prepare(serial, d);
        else if (state !== 'device') await this.heal(serial, d, state);
      }
      for (const s of [...this.devices.keys()]) if (!seen.has(s)) { this.devices.delete(s); this.opts.log('tablet disconnected: ' + s); this.changed(); }
      if (seen.size) { this.noneSince = 0; this.absentStep = 0; this.sawTablet(); } else await this.findAbsent();
      if (Date.now() - this.lastVerify > this.verifyMs) { this.lastVerify = Date.now(); await this.verify(); }
      for (const [serial, d] of this.devices) if (d.state === 'device' && d.ready && Date.now() - (d.aliveAt || 0) > this.aliveEveryMs) await this.keepAlive(serial, d, this.opts.cfg());
      this.keep();
    } finally {
      this.busy = false;
      if (this.again) setTimeout(() => this.tick(), 0);
    }
  }
  // adb was not there (not downloaded yet, folder moved): look again, so installing it is enough.
  lookForAdb() {
    const next = findAdb(this.opts.cfg().adbPath, this.opts.home);
    if (next === this.adb) return;
    this.opts.log('adb found: ' + next);
    this.adb = next; this.available = null;
    if (!this.tracker) this.track();
  }
  // The adb server accepts nothing or answers nothing. Every adb command then fails, for good, until the
  // server is replaced; that used to take a run of the installer.
  async unhang() {
    this.hung += 1;
    const wait = Math.min(300000, this.pollMs * 2 ** this.hungStep);
    if (this.hung < 2 || Date.now() - this.hungAt < wait) return;
    this.hungAt = Date.now(); this.hungStep += 1;
    this.opts.log(`adb does not answer: restarting it (try ${this.hungStep})`);
    await this.restartServer(true);
  }
  // Remembers, across restarts of the PC, that a tablet belongs here: only then is an empty list a fault.
  sawTablet() {
    if (this.known || !this.opts.home) return;
    this.known = true;
    try { fs.writeFileSync(path.join(this.opts.home, 'tablet-seen.txt'), 'yes\n'); } catch (_) { /* repaired only within this run */ }
  }
  expectsTablet() {
    if (this.known === undefined) this.known = !!this.opts.home && fs.existsSync(path.join(this.opts.home, 'tablet-seen.txt'));
    return this.known;
  }
  // The tablet is not in the list at all: usual after a cold start with the cable already in, when the adb
  // server looked at the USB ports before Windows had them ready. A fresh server looks again, which is what
  // pulling the cable out and in used to do. The waits grow, so a tablet left at home costs next to nothing.
  async findAbsent() {
    const now = Date.now();
    if (!this.expectsTablet()) return;
    if (!this.noneSince) { this.noneSince = now; return; }
    const wait = this.absentMs[Math.min(this.absentStep, this.absentMs.length - 1)];
    if (now - this.noneSince < wait) return;
    this.noneSince = now; this.absentStep += 1;
    this.opts.log(`no tablet in the list: looking again with a fresh adb server (try ${this.absentStep})`);
    await this.restartServer();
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
      this.reopen(serial, d, cfg);
    }
  }
  // The last deck page just left: look again once the page has had its own chance to reconnect,
  // instead of waiting for the next poll.
  nudge() {
    if (this.stopped) return;
    clearTimeout(this.nudgeT);
    this.nudgeT = setTimeout(() => this.keep(), this.keepGraceMs + 300);
  }
  // Opens the deck again and records why it was gone, so a tablet that keeps losing the app says why
  // (killed for memory, swiped away, crashed) in the log and in /api/health.
  async reopen(serial, d, cfg) {
    const state = await this.probeApp(serial, d);
    d.reopened = (d.reopened || 0) + 1;
    this.opts.log(`tablet has no deck page (app: ${state}${d.lastExit ? ', last exit: ' + d.lastExit : ''}), opening it again: ${serial}`);
    this.changed();
    await this.openDeck(serial, cfg, String(this.opts.port), 0); // keep() already waited out the grace: no second wait
    if (state === 'dead') this.keepAlive(serial, d, cfg);
  }
  // 'foreground' (shown), 'background' (running, not shown: left by Back, Home or another app), 'dead'
  // (no process: killed or crashed), 'missing' (not installed). For a dead process the reason Android
  // recorded for the last exit is read as well (ApplicationExitInfo, Android 11 and later).
  async probeApp(serial, d) {
    const pm = await run(this.adb, ['-s', serial, 'shell', 'pm', 'path', APP_ID], 4000);
    if (!(pm.ok && pm.out.includes('package:'))) return (d.appState = 'missing');
    const pid = await run(this.adb, ['-s', serial, 'shell', 'pidof', APP_ID], 4000);
    if (!(pid.ok && /\d/.test(pid.out))) {
      d.appState = 'dead';
      const x = await run(this.adb, ['-s', serial, 'shell', 'dumpsys', 'activity', 'exit-info', APP_ID], 8000);
      const why = exitReason(x.out);
      if (why) d.lastExit = why;
      return d.appState;
    }
    const top = await run(this.adb, ['-s', serial, 'shell', 'dumpsys activity activities | grep -E "ResumedActivity"'], 8000);
    d.appState = top.out.includes(APP_ID + '/') ? 'foreground' : 'background';
    return d.appState;
  }
  // Keep Android from putting the deck app to sleep: out of the battery optimisations, allowed to run
  // in the background, in the "active" standby bucket. Each step is allowed to fail (older Android,
  // a vendor that refuses); nothing here is needed for the deck to work. `keepAlive: false` turns it off.
  async keepAlive(serial, d, cfg) {
    d.aliveAt = Date.now();
    if (cfg.keepAlive === false || this.stopped) return;
    const sh = (...a) => run(this.adb, ['-s', serial, 'shell', ...a], 6000);
    const steps = [
      sh('cmd', 'deviceidle', 'whitelist', '+' + APP_ID),
      sh('cmd', 'appops', 'set', APP_ID, 'RUN_IN_BACKGROUND', 'allow'),
      sh('cmd', 'appops', 'set', APP_ID, 'RUN_ANY_IN_BACKGROUND', 'allow'),
      sh('am', 'set-standby-bucket', APP_ID, 'active'),
    ];
    const res = await Promise.all(steps);
    if (!d.aliveLogged) { d.aliveLogged = true; this.opts.log(`keep the deck app awake: ${res.filter((r) => r.ok).length}/${res.length} settings applied`); }
  }
  // Lets the tablet app switch USB debugging off and on by itself when the cable is in but the PC never
  // reaches it: the same effect as pulling the plug, for the case where nothing on the PC can help. Android
  // guards that switch with WRITE_SECURE_SETTINGS, which only a PC can grant. `selfReplug: false` takes the
  // permission away again.
  async selfReplug(serial, d, cfg) {
    const want = cfg.selfReplug !== false;
    if (d.replugSet === want || this.stopped) return;
    const r = await run(this.adb, ['-s', serial, 'shell', 'pm', want ? 'grant' : 'revoke', APP_ID, 'android.permission.WRITE_SECURE_SETTINGS'], 6000);
    const ok = r.ok && !/exception|error|unknown|has not requested/i.test(r.out + r.err);
    if (ok) d.replugSet = want;
    if (ok && want) this.opts.log('the tablet app may now reset its own USB link');
  }
  // A tablet that shows up as offline (the usual state after the PC sleeps) or that stops answering
  // is brought back without anyone touching the cable: first `adb reconnect offline`, then a fresh
  // adb server. Only an unauthorized tablet needs a person (one tap on "Allow").
  async heal(serial, d, state) {
    const now = Date.now();
    if (state === 'unauthorized') {
      if (!d.notified) { d.notified = true; this.opts.log('tablet ' + serial + ' has not allowed this PC: tap "Allow" on the tablet'); }
      return;
    }
    d.notified = false;
    if (!d.badSince) d.badSince = now;
    const bad = now - d.badSince;
    if (bad < this.healAfterMs) return;
    d.healStep = d.healStep || 0;
    if (now - (d.healAt || 0) < this.healAfterMs) return;
    d.healAt = now;
    if (d.healStep === 0) {
      d.healStep = 1; this.opts.log(`tablet ${serial} is ${state}: adb reconnect`);
      await run(this.adb, ['reconnect', 'offline'], 8000);
    } else if (d.healStep === 1) {
      d.healStep = 2; this.opts.log(`tablet ${serial} still ${state}: restarting the adb server`);
      await this.restartServer();
      d.healAt = Date.now() + 26000; // give it 30 s before anything more drastic
    } else if (d.healStep === 2) {
      d.healStep = 3; this.opts.log(`tablet ${serial} still ${state}: trying again from the start`);
      await run(this.adb, ['reconnect'], 8000);
      d.healStep = 0; // keep cycling, slowly: a cable that comes back is picked up either way
    }
  }
  // hard: the server is stuck and may ignore kill-server, so on Windows its process is ended as well.
  async restartServer(hard) {
    this.repairs += 1;
    await runQuiet(this.adb, ['kill-server'], hard ? 4000 : 8000);
    if (hard && process.platform === 'win32') await runQuiet('taskkill', ['/F', '/IM', 'adb.exe'], 5000);
    await runQuiet(this.adb, ['start-server'], 15000);
    if (this.tracker) { try { this.tracker.kill(); } catch (_) { /* gone */ } }
  }
  // Another tool (Android Studio, scrcpy, `adb reverse --remove-all`) can drop the port mapping
  // while the cable stays in, and a tablet can stop answering without leaving the list. Check
  // often; a missing mapping is restored, and a tablet that fails twice in a row is nudged.
  async verify() {
    for (const [serial, d] of this.devices) {
      if (d.state !== 'device' || !d.ready) continue;
      const r = await run(this.adb, ['-s', serial, 'reverse', '--list'], 4000);
      if (!r.ok) {
        d.failed = (d.failed || 0) + 1;
        if (d.failed >= 2) {
          this.opts.log('tablet ' + serial + ' does not answer: ' + r.err.trim().slice(0, 120));
          d.failed = 0; d.ready = false; d.badSince = Date.now() - this.healAfterMs; d.healStep = 0;
          await this.heal(serial, d, 'unresponsive');
        }
        continue;
      }
      d.failed = 0;
      if (!r.out.includes(`tcp:${this.opts.port}`)) {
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
    if (!rev.ok) {
      d.error = 'adb reverse: ' + rev.err.trim().slice(0, 160); this.changed();
      d.prepFail = (d.prepFail || 0) + 1;
      if (d.prepFail >= 3) { d.prepFail = 0; d.badSince = d.badSince || Date.now() - this.healAfterMs; await this.heal(serial, d, 'unresponsive'); }
      return;
    }
    d.prepFail = 0;
    d.ready = true; d.error = null; d.badSince = 0; d.healStep = 0; d.failed = 0; d.readyAt = Date.now();
    this.opts.log(`tablet ready: ${serial} ${d.model}`);
    this.changed();
    if (cfg.keepAwake) await run(this.adb, ['-s', serial, 'shell', 'svc', 'power', 'stayon', 'usb']);
    // Connect first, housekeeping after: nothing below may hold the deck back (a slow `dumpsys`, a hanging
    // install). Only an app that is not on the tablet at all is put there before the first open.
    // Connecting is the moment someone sits down at the PC: a dark tablet lights up. A PIN or pattern still asks.
    if (!quiet && cfg.wakeTablet !== false) await run(this.adb, ['-s', serial, 'shell', 'input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard'], 5000);
    if (!quiet) await this.ensureApp(serial, d, cfg, true);
    if (cfg.autoOpenOnConnect && !quiet) { d.lastOpen = Date.now(); this.openDeck(serial, cfg, port); }
    // Android drops a PC's USB debugging approval after 7 days without use; 0 switches that timeout off
    // (the "Disable adb authorization timeout" switch in Developer options).
    if (cfg.keepAuthorized && !d.authSet) { d.authSet = true; await run(this.adb, ['-s', serial, 'shell', 'settings', 'put', 'global', 'adb_allowed_connection_time', '0']); }
    // An older app is updated now; the update stops the running app, so the deck is opened once more.
    if (!quiet && await this.ensureApp(serial, d, cfg, false) && cfg.autoOpenOnConnect && !this.stopped) { d.lastOpen = Date.now(); await this.openDeck(serial, cfg, port, 0); }
    await this.selfReplug(serial, d, cfg); // after the update: the older app does not ask for this permission
    await this.keepAlive(serial, d, cfg);
  }
  // The deck app ships next to the server (deck/app). When the tablet has none, or an older one,
  // install it over the cable, once per run, so nobody has to copy an APK by hand.
  // Returns true when it installed or updated the app. With onlyMissing it looks no further than "is it there".
  async ensureApp(serial, d, cfg, onlyMissing) {
    if (cfg.installApp === false || d.installTried) return false;
    const bundled = bundledApp(this.opts.appDir);
    if (!bundled) return false;
    const pm = await run(this.adb, ['-s', serial, 'shell', 'pm', 'path', APP_ID], 5000);
    let have = 0;
    if (pm.ok && pm.out.includes('package:')) {
      d.app = 'installed';
      if (onlyMissing) return false;
      const dump = await run(this.adb, ['-s', serial, 'shell', 'dumpsys', 'package', APP_ID], 8000);
      have = Number((/versionCode=(\d+)/.exec(dump.out) || [])[1]) || 1;
    } else d.app = 'missing';
    if (have >= bundled.version) return false;
    d.installTried = true;
    this.opts.log(`installing the deck app on ${serial} (${have ? 'version ' + have + ' → ' + bundled.version : 'not installed'})`);
    const r = await run(this.adb, ['-s', serial, 'install', '-r', bundled.apk], 90000);
    const ok = r.ok && /Success/i.test(r.out);
    this.opts.log(ok ? 'deck app installed' : 'deck app install failed: ' + (r.out + r.err).trim().replace(/\s+/g, ' ').slice(0, 200));
    d.app = ok ? 'installed' : 'install-failed';
    return ok;
  }
  // A deck page left open on the tablet reconnects by itself within a second of the mapping coming
  // back; opening it again would only stack another browser tab. Wait briefly, open if nothing came.
  async openDeck(serial, cfg, port, waitMs) {
    const online = this.opts.tabletOnline || (() => false);
    const tries = Math.round((waitMs === undefined ? 1600 : waitMs) / 100);
    for (let i = 0; i < tries && !online() && !this.stopped; i++) await new Promise((r) => setTimeout(r, 100));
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

// The reason of the newest entry in `dumpsys activity exit-info <package>`: "LOW_MEMORY at 2026-12-09 10:01:02".
const EXIT_NAMES = { 1: 'SELF', 2: 'SIGNALED', 3: 'LOW_MEMORY', 4: 'CRASH', 5: 'CRASH_NATIVE', 6: 'ANR', 7: 'INITIALIZATION_FAILURE', 8: 'PERMISSION_CHANGE', 9: 'EXCESSIVE_RESOURCE_USAGE', 10: 'USER_REQUESTED', 11: 'USER_STOPPED', 12: 'DEPENDENCY_DIED', 13: 'OTHER', 14: 'FREEZER', 15: 'PACKAGE_STATE_CHANGE', 16: 'PACKAGE_UPDATED' };
function exitReason(text) {
  const m = /reason=(\d+)/.exec(text || '');
  if (!m) return '';
  const at = (/timestamp=(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(text) || [])[1];
  return (EXIT_NAMES[Number(m[1])] || 'reason ' + m[1]) + (at ? ' at ' + at : '');
}

// deck/app/PromptGate-Deck.apk plus version.txt (its versionCode), when the package carries them.
function bundledApp(dir) {
  const base = dir || path.join(__dirname, '..', 'app');
  try {
    const apk = path.join(base, 'PromptGate-Deck.apk');
    if (!fs.statSync(apk).isFile()) return null;
    const version = Number(fs.readFileSync(path.join(base, 'version.txt'), 'utf8').trim());
    return version > 0 ? { apk, version } : null;
  } catch (_) { return null; }
}

module.exports = { AdbWatcher, findAdb, keepAdbCopy, bundledApp, exitReason };
