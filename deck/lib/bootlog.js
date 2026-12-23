'use strict';
// How each start went, in seconds from the start of the server: when adb answered, when the tablet was in
// the list, when its port was mapped, when its page was open, and how many repairs that took. The last 20
// starts stay in boots.json, so "it did not connect this morning" can be looked up instead of guessed.
// Holds no key, no serial number and no path.
const fs = require('fs');

const KEEP = 20;

class BootLog {
  constructor(file, version, now) {
    this.file = file; this.t0 = now || Date.now();
    this.cur = { at: new Date(this.t0).toISOString(), version, adbS: null, tabletS: null, readyS: null, pageS: null, repairs: 0, state: 'no tablet' };
    this.old = [];
    try { const a = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(a)) this.old = a.slice(-(KEEP - 1)); } catch (_) { /* first start */ }
    this.write();
  }
  // adb: AdbWatcher.status(). page: a tablet has the deck open. The entry is closed once the page is open.
  update(adb, page, now) {
    const c = this.cur;
    if (c.pageS !== null) return;
    const before = JSON.stringify(c);
    const s = Math.round(((now || Date.now()) - this.t0) / 100) / 10;
    const d = (adb.devices || [])[0];
    if (adb.available && c.adbS === null) c.adbS = s;
    if (d && c.tabletS === null) c.tabletS = s;
    if (d && d.ready && c.readyS === null) c.readyS = s;
    c.repairs = adb.repairs || 0;
    c.state = page ? 'connected' : adb.available === false ? 'adb not available' : !d ? 'no tablet' : d.ready ? 'waiting for the page' : d.state === 'device' ? 'not mapped' : d.state;
    if (page) c.pageS = s;
    if (JSON.stringify(c) !== before) this.write();
  }
  write() { try { fs.writeFileSync(this.file, JSON.stringify(this.list(), null, 1)); } catch (_) { /* a record must never break the server */ } }
  list() { return this.old.concat([this.cur]); }
}

module.exports = { BootLog };
