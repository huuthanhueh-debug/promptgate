'use strict';
// Key combos as people write them ("Ctrl+Win+Right", "Win+Shift+S", "F5") -> Windows virtual-key
// codes. Parsing lives here, in Node, so the PowerShell agent only ever receives integers.
// Each key is [vk, extended]: the extended flag matters for arrows, Home/End, Insert/Delete and Win.

const NAMED = {
  ctrl: [0x11, 0], control: [0x11, 0], shift: [0x10, 0], alt: [0x12, 0], menu: [0x12, 0],
  win: [0x5b, 1], windows: [0x5b, 1], meta: [0x5b, 1], cmd: [0x5b, 1],
  enter: [0x0d, 0], return: [0x0d, 0], esc: [0x1b, 0], escape: [0x1b, 0], tab: [0x09, 0],
  space: [0x20, 0], backspace: [0x08, 0], bksp: [0x08, 0],
  delete: [0x2e, 1], del: [0x2e, 1], insert: [0x2d, 1], ins: [0x2d, 1],
  home: [0x24, 1], end: [0x23, 1], pageup: [0x21, 1], pgup: [0x21, 1], pagedown: [0x22, 1], pgdn: [0x22, 1],
  left: [0x25, 1], up: [0x26, 1], right: [0x27, 1], down: [0x28, 1],
  printscreen: [0x2c, 0], prtsc: [0x2c, 0], capslock: [0x14, 0], apps: [0x5d, 1], contextmenu: [0x5d, 1],
  volumemute: [0xad, 0], mute: [0xad, 0], volumedown: [0xae, 0], voldown: [0xae, 0], volumeup: [0xaf, 0], volup: [0xaf, 0],
  medianext: [0xb0, 0], next: [0xb0, 0], mediaprev: [0xb1, 0], prev: [0xb1, 0], mediastop: [0xb2, 0], playpause: [0xb3, 0], play: [0xb3, 0],
  ';': [0xba, 0], '=': [0xbb, 0], ',': [0xbc, 0], '-': [0xbd, 0], '.': [0xbe, 0], '/': [0xbf, 0], '`': [0xc0, 0],
  '[': [0xdb, 0], '\\': [0xdc, 0], ']': [0xdd, 0], "'": [0xde, 0],
  plus: [0xbb, 0], minus: [0xbd, 0],
};
const MODS = new Set([0x11, 0x10, 0x12, 0x5b]);

function keyOf(token) {
  const t = String(token).trim();
  if (!t) return null;
  const low = t.toLowerCase();
  if (NAMED[low]) return NAMED[low];
  if (/^[a-z]$/.test(low)) return [low.toUpperCase().charCodeAt(0), 0];
  if (/^[0-9]$/.test(low)) return [low.charCodeAt(0), 0];
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(low);
  if (f) return [0x6f + Number(f[1]), 0];
  return null;
}

// "Ctrl+Win+Right" -> { keys: [[0x11,0],[0x5b,1],[0x27,1]], label: "Ctrl+Win+Right" }.
// "+" itself is written as "plus". Throws on an unknown key name so a typo shows up when saving.
function parseCombo(combo) {
  const raw = String(combo || '').trim();
  if (!raw) throw new Error('Tổ hợp phím trống');
  const parts = raw.split('+').map((s) => s.trim()).filter(Boolean);
  const keys = [];
  for (const p of parts) {
    const k = keyOf(p);
    if (!k) throw new Error(`Không hiểu phím "${p}" trong "${raw}"`);
    keys.push(k);
  }
  const nonMods = keys.filter((k) => !MODS.has(k[0]));
  if (nonMods.length > 2) throw new Error(`"${raw}": tối đa 2 phím thường trong một tổ hợp`);
  return { keys, label: parts.map((p) => (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join('+') };
}

module.exports = { parseCombo, keyOf };
