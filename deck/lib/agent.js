'use strict';
// Bridge to deck/win/agent.ps1, one long-running PowerShell process (Windows only). Requests and
// replies are base64 UTF-8 JSON lines, see the header of agent.ps1. Off Windows (or with
// DECK_DRY_RUN=1) a dry-run agent answers instead, so the UI and tests run anywhere.
const { spawn } = require('child_process');
const path = require('path');

const SCRIPT = path.join(__dirname, '..', 'win', 'agent.ps1');

class WinAgent {
  constructor(log) {
    this.log = log || (() => {});
    this.proc = null; this.buf = ''; this.seq = 0; this.pending = new Map();
    this.ready = false; this.restarts = 0; this.lastError = null; this.stopped = false;
    this.readyWaiters = [];
  }
  start() {
    if (this.proc || this.stopped) return;
    const ps = process.env.DECK_POWERSHELL || 'powershell.exe';
    const p = spawn(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', SCRIPT], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = p; this.buf = ''; this.ready = false;
    p.stdout.setEncoding('ascii');
    p.stdout.on('data', (d) => this.onData(d));
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { this.lastError = String(d).trim().slice(0, 500); this.log('agent stderr: ' + this.lastError); });
    p.on('error', (e) => { this.lastError = e.message; this.log('agent spawn error: ' + e.message); });
    p.on('exit', (code) => {
      this.log('agent exited with code ' + code);
      this.proc = null; this.ready = false;
      for (const [, w] of this.pending) { clearTimeout(w.timer); w.reject(new Error('Trình điều khiển Windows vừa dừng, thử lại')); }
      this.pending.clear();
      if (!this.stopped) {
        this.restarts++;
        setTimeout(() => this.start(), Math.min(30000, 1000 * this.restarts));
      }
    });
  }
  onData(d) {
    this.buf += d;
    let i;
    while ((i = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith('@@')) continue;
      let msg;
      try { msg = JSON.parse(Buffer.from(line.slice(2), 'base64').toString('utf8')); } catch (_) { continue; }
      if (msg.ready) {
        this.ready = true; this.restarts = 0;
        this.log('agent ready (PowerShell ' + msg.ps + ')');
        this.readyWaiters.splice(0).forEach((f) => f());
        continue;
      }
      const w = this.pending.get(msg.id);
      if (!w) continue;
      this.pending.delete(msg.id);
      clearTimeout(w.timer);
      if (msg.ok) w.resolve(msg); else w.reject(new Error(msg.error || 'Lỗi không rõ'));
    }
  }
  waitReady(ms) {
    if (this.ready) return Promise.resolve();
    this.start();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Trình điều khiển Windows chưa sẵn sàng')), ms);
      this.readyWaiters.push(() => { clearTimeout(t); resolve(); });
    });
  }
  async call(op, args, timeout) {
    await this.waitReady(15000);
    const id = ++this.seq;
    const line = Buffer.from(JSON.stringify(Object.assign({ id, op }, args || {})), 'utf8').toString('base64') + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Hết thời gian chờ (${op})`)); }, timeout || 10000);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(line);
    });
  }
  status() { return { kind: 'windows', ready: this.ready, restarts: this.restarts, error: this.ready ? null : this.lastError }; }
  stop() { this.stopped = true; if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch (_) { /* gone */ } } }
}

class DryAgent {
  constructor(log) {
    this.log = log || (() => {}); this.calls = []; this.clip = '';
    // DECK_DRY_FG="EXCEL|Doanh thu.xlsx - Excel" pretends that window is in front (demo, screenshots).
    const f = String(process.env.DECK_DRY_FG || '').split('|');
    this.fg = { process: f[0] || '', title: f.slice(1).join('|') };
  }
  start() {}
  async call(op, args) {
    this.calls.push(Object.assign({ op }, args || {}));
    if (this.calls.length > 200) this.calls.shift();
    this.log('dry-run ' + op + ' ' + JSON.stringify(args || {}).slice(0, 200));
    switch (op) {
      case 'fg': return Object.assign({ ok: true }, this.fg);
      case 'clip': case 'copySel': return { ok: true, text: this.clip };
      case 'focus': return { ok: true, found: false };
      case 'launch': case 'open': return { ok: true, found: false, opened: true, dry: true };
      case 'watch': return { ok: true, watch: 'dry-run', focus: '' };
      case 'windows': return { ok: true, windows: [] };
      default: return { ok: true, dry: true };
    }
  }
  status() { return { kind: 'dry-run', ready: true, restarts: 0, error: null }; }
  stop() {}
}

function create(log) {
  const dry = process.env.DECK_DRY_RUN === '1' || process.platform !== 'win32';
  return dry ? new DryAgent(log) : new WinAgent(log);
}

module.exports = { create, WinAgent, DryAgent };
