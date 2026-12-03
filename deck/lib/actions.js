'use strict';
// Runs one button action through the agent. Every action returns { ok, message } where message is a
// short Vietnamese line for the toast on the tablet.
const { parseCombo } = require('./keys');

const MEDIA_KEYS = { mute: 'VolumeMute', voldown: 'VolumeDown', volup: 'VolumeUp', playpause: 'PlayPause', next: 'MediaNext', prev: 'MediaPrev' };
const SYSTEM_KEYS = { showdesktop: 'Win+D', taskview: 'Win+Tab', screenshot: 'Win+Shift+S', taskmgr: 'Ctrl+Shift+Esc', explorer: 'Win+E', clipboard: 'Win+V', emoji: 'Win+.' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (x) => String(x).padStart(2, '0');
const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

// Fill {clipboard} {selection} {date} {time} {weekday}. {selection} copies whatever is selected in
// the window that is in front on the PC, so it must run before any other window is focused.
async function expand(text, agent) {
  let s = String(text || '');
  const d = new Date();
  const vars = { date: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, weekday: WEEKDAYS[d.getDay()] };
  const info = { usedSelection: false, emptySource: null };
  if (s.includes('{selection}')) {
    const r = await agent.call('copySel', {}, 6000);
    info.usedSelection = true;
    if (!r.text || !r.text.trim()) info.emptySource = 'selection';
    s = s.split('{selection}').join(r.text || '');
  }
  if (s.includes('{clipboard}')) {
    const r = await agent.call('clip', {}, 5000);
    if (!r.text || !r.text.trim()) info.emptySource = info.emptySource || 'clipboard';
    s = s.split('{clipboard}').join(r.text || '');
  }
  s = s.replace(/\{(date|time|weekday)\}/g, (_, k) => vars[k]);
  return { text: s, info };
}

// Bring an AI (or any configured target) to the front: focus its window if one is open, otherwise
// open its URL and give the page time to load. "current" means the window already in front.
async function ensureTarget(name, cfg, agent) {
  if (!name || name === 'current') return { label: 'cửa sổ đang mở', opened: false };
  const t = cfg.targets[name];
  if (!t) throw new Error(`Chưa cấu hình AI "${name}"`);
  if (t.match && (t.match.title || t.match.process)) {
    const r = await agent.call('focus', { title: t.match.title, process: t.match.process });
    if (r.found) { await sleep(250); return { label: t.label, opened: false }; }
  }
  if (!t.url) throw new Error(`"${t.label}" chưa có địa chỉ để mở`);
  await agent.call('open', { target: t.url });
  await sleep(t.openWait);
  return { label: t.label, opened: true };
}

async function paste(text, opts, cfg, agent) {
  await agent.call('paste', { text, enter: !!opts.enter, restore: cfg.restoreClipboard !== false }, 15000);
}

async function run(action, ctx) {
  const { agent, cfg } = ctx;
  switch (action.type) {
    case 'url':
      await agent.call('open', { target: action.url });
      return { ok: true, message: 'Đã mở trang' };
    case 'app': {
      if (action.focus) {
        const r = await agent.call('focus', action.focus);
        if (r.found) return { ok: true, message: 'Đã chuyển sang ' + (r.process || 'cửa sổ'), focused: true };
      }
      await agent.call('open', { target: action.path, args: action.args, cwd: action.cwd });
      return { ok: true, message: 'Đang mở' };
    }
    case 'folder':
      await agent.call('open', { target: 'explorer.exe', args: `"${action.path}"` });
      return { ok: true, message: 'Đã mở thư mục' };
    case 'keys':
      await agent.call('keys', { keys: parseCombo(action.keys).keys });
      return { ok: true, message: parseCombo(action.keys).label };
    case 'media':
      await agent.call('keys', { keys: parseCombo(MEDIA_KEYS[action.key]).keys });
      return { ok: true, message: '' };
    case 'system': {
      if (action.cmd === 'lock') { await agent.call('lock'); return { ok: true, message: 'Đã khóa máy' }; }
      if (action.cmd === 'monitoroff') { await agent.call('monitorOff'); return { ok: true, message: 'Đã tắt màn hình' }; }
      if (action.cmd === 'settings') { await agent.call('open', { target: 'ms-settings:' }); return { ok: true, message: 'Đã mở Cài đặt' }; }
      const combo = SYSTEM_KEYS[action.cmd];
      if (!combo) throw new Error('Lệnh không hỗ trợ');
      await agent.call('keys', { keys: parseCombo(combo).keys });
      return { ok: true, message: '' };
    }
    case 'text': {
      const ex = await expand(action.text, agent);
      if (ex.info.emptySource) return { ok: false, message: ex.info.emptySource === 'selection' ? 'Chưa bôi đen nội dung nào trên PC' : 'Clipboard đang trống' };
      await paste(ex.text, { enter: action.enter }, cfg, agent);
      return { ok: true, message: action.enter ? 'Đã gửi' : 'Đã dán' };
    }
    case 'ai':
      return sendToAi(action.target, action.text, action.send, ctx);
    case 'multi': {
      for (let i = 0; i < action.steps.length; i++) {
        const r = await run(action.steps[i], ctx);
        if (!r.ok) return { ok: false, message: `Bước ${i + 1}: ${r.message}` };
        if (i < action.steps.length - 1) await sleep(action.delay);
      }
      return { ok: true, message: `Xong ${action.steps.length} bước` };
    }
    case 'prompt':
    case 'page':
      return { ok: true, message: '', client: true }; // handled on the tablet
    default:
      throw new Error('Loại hành động không hỗ trợ');
  }
}

// Expand the text (selection first, while the source window is still in front), bring the AI
// forward, paste, and press Enter when send is on.
async function sendToAi(target, text, send, ctx) {
  const { agent, cfg } = ctx;
  const ex = await expand(text, agent);
  if (ex.info.emptySource) return { ok: false, message: ex.info.emptySource === 'selection' ? 'Hãy bôi đen nội dung trên PC trước' : 'Clipboard đang trống: hãy chép nội dung trước' };
  const t = await ensureTarget(target, cfg, agent);
  await paste(ex.text, { enter: send }, cfg, agent);
  return { ok: true, message: `${send ? 'Đã gửi' : 'Đã dán'} vào ${t.label}` };
}

module.exports = { run, expand, ensureTarget, sendToAi, MEDIA_KEYS, SYSTEM_KEYS };
