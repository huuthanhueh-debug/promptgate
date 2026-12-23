'use strict';
// Runs one button action through the agent. Every action returns { ok, message } where message is a
// short Vietnamese line for the toast on the tablet.
const { parseCombo } = require('./keys');

const MEDIA_KEYS = { mute: 'VolumeMute', voldown: 'VolumeDown', volup: 'VolumeUp', playpause: 'PlayPause', next: 'MediaNext', prev: 'MediaPrev' };
const SYSTEM_KEYS = { showdesktop: 'Win+D', taskview: 'Win+Tab', screenshot: 'Win+Shift+S', taskmgr: 'Ctrl+Shift+Esc', explorer: 'Win+E', clipboard: 'Win+V', emoji: 'Win+.' };
const OLD_CLAUDE = /AnthropicClaude\\(?:app-[^\\]*\\)?claude\.exe$/i;
const CLAUDE_LINK = /^claude:/i;
const LINK_MAX = 2000; // Windows cuts or refuses longer addresses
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
  if (!t.url) {
    if (!t.match || !(t.match.title || t.match.process)) throw new Error(`"${t.label}" chưa có địa chỉ để mở`);
    const r = await agent.call('focus', { title: t.match.title, process: t.match.process });
    if (!r.found) throw new Error(`Chưa thấy cửa sổ ${t.label} trên PC`);
    await sleep(150);
    return { label: t.label, opened: false };
  }
  const r = await launch(agent, { target: t.url, focus: t.match });
  if (r.found) { await sleep(150); return { label: t.label, opened: false }; }
  await sleep(t.openWait);
  return { label: t.label, opened: true };
}

// Start a program or address and bring its window to the front. With focus, an open window that
// matches is brought forward instead of starting a second copy. The agent keeps watching for a
// few seconds after a start, so a slow program still lands in front once its window appears.
async function launch(agent, args) {
  try {
    return await agent.call('launch', args, 12000);
  } catch (e) {
    // Claude Desktop moved: newer installs are a Windows app package with no fixed path, and the old
    // claude.exe is gone. The claude:// address opens it wherever it is, so older buttons keep working.
    if (/^NOT_FOUND/.test(e.message) && OLD_CLAUDE.test(String(args.target || ''))) return agent.call('launch', { target: 'claude://claude.ai/new', hint: '^claude$' }, 12000);
    if (/^NOT_FOUND/.test(e.message)) throw new Error(`Không tìm thấy "${args.target}" trên PC. Nhấn giữ nút để sửa đường dẫn.`);
    throw e;
  }
}

function launchMessage(r, label, openedText) {
  const name = label || (r && r.process) || 'cửa sổ';
  if (r && r.locked) return { ok: true, message: 'PC đang khóa: mở khóa để thấy ' + name };
  if (r && r.found) {
    return r.focused === false
      ? { ok: false, message: `${name} đang mở nhưng Windows không cho đưa lên trước. Bấm lại một lần nữa.` }
      : { ok: true, message: 'Đã chuyển sang ' + name, focused: true };
  }
  return { ok: true, message: openedText || 'Đang mở ' + name };
}

async function paste(text, opts, cfg, agent) {
  await agent.call('paste', { text, enter: !!opts.enter, restore: cfg.restoreClipboard !== false }, 15000);
}

// A program's tile that names only a window title (say "Claude") would also match any other window
// with that word in its title: a Chrome tab, an Outlook mail. For a program (an .exe), the process
// name comes from the file name, so the title is only looked for in that program's windows.
function appFocus(target, focus) {
  if (!focus || focus.process || !focus.title) return focus;
  const m = /([^\\/]+)\.exe$/i.exec(String(target || '').trim());
  if (!m) return focus; // a web address or a store app: keep the pattern as set
  return Object.assign({}, focus, { process: '^' + m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$' });
}

async function run(action, ctx) {
  const { agent, cfg } = ctx;
  switch (action.type) {
    case 'url':
      return launchMessage(await launch(agent, Object.assign({ target: action.url }, CLAUDE_LINK.test(action.url) ? { hint: '^claude$' } : {})), ctx.label, 'Đã mở ' + (ctx.label || 'trang'));
    case 'app':
      return launchMessage(await launch(agent, { target: action.path, args: action.args, cwd: action.cwd, focus: appFocus(action.path, action.focus) }), ctx.label);
    case 'folder':
      return launchMessage(await launch(agent, { target: 'explorer.exe', args: `"${action.path}"`, hint: '^explorer$' }), ctx.label, 'Đã mở thư mục');
    case 'keys':
      await agent.call('keys', { keys: parseCombo(action.keys).keys });
      return { ok: true, message: parseCombo(action.keys).label };
    case 'media':
      await agent.call('keys', { keys: parseCombo(MEDIA_KEYS[action.key]).keys });
      return { ok: true, message: '' };
    case 'system': {
      if (action.cmd === 'lock') { await agent.call('lock'); return { ok: true, message: 'Đã khóa máy' }; }
      if (action.cmd === 'monitoroff') { await agent.call('monitorOff'); return { ok: true, message: 'Đã tắt màn hình' }; }
      if (action.cmd === 'settings') return launchMessage(await launch(agent, { target: 'ms-settings:', hint: '^(SystemSettings|ApplicationFrameHost)$' }), 'Cài đặt', 'Đã mở Cài đặt');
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
  const link = cfg.targets[target];
  if (link && CLAUDE_LINK.test(link.url)) return sendByLink(link, ex.text, send, ctx);
  const t = await ensureTarget(target, cfg, agent);
  await paste(ex.text, { enter: send }, cfg, agent);
  return { ok: true, message: `${send ? 'Đã gửi' : 'Đã dán'} vào ${t.label}` };
}

// Claude Desktop, Cowork and Code take the prompt in the address itself: nothing has to be typed into the
// right box at the right moment. Claude only fills it in, the person presses send. A prompt too long for
// an address is pasted into the newly opened box instead.
async function sendByLink(t, text, send, { agent, cfg }) {
  const url = `${t.url}${t.url.includes('?') ? '&' : '?'}q=${encodeURIComponent(text)}`;
  if (url.length <= LINK_MAX) {
    await launch(agent, { target: url, hint: '^claude$' });
    return { ok: true, message: `Đã điền vào ${t.label}. Xem lại rồi bấm Gửi.` };
  }
  await launch(agent, { target: t.url, hint: '^claude$' });
  await sleep(t.openWait);
  await paste(text, { enter: send }, cfg, agent);
  return { ok: true, message: `${send ? 'Đã gửi' : 'Đã dán'} vào ${t.label}` };
}

module.exports = { run, appFocus, expand, ensureTarget, sendToAi, launch, launchMessage, MEDIA_KEYS, SYSTEM_KEYS };
