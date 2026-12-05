'use strict';
// App icon for the tablet's home screen, drawn at startup so no binary lives in the repo:
// a deep ink rounded square with four champagne-gold keys (a deck). Tiny PNG encoder, no deps.
const zlib = require('zlib');

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function roundRect(px, py, x, y, w, h, r) {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

// maskable: full-bleed background (Android crops it to a circle/squircle), glyph kept in the safe zone.
function icon(size, maskable) {
  const S = size;
  const bgR = maskable ? 0 : S * 0.22;
  const g = maskable ? 0.2 : 0.24; // glyph inset
  const gap = S * 0.05;
  const cell = (S * (1 - 2 * g) - gap) / 2;
  const rows = [];
  for (let y = 0; y < S; y++) {
    const row = Buffer.alloc(1 + S * 4);
    for (let x = 0; x < S; x++) {
      let r = 0, gg = 0, b = 0, a = 0;
      const SS = 4;
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
        if (!roundRect(px, py, 0, 0, S, S, bgR)) continue;
        const t = py / S; // vertical gradient #151A24 -> #0B0E14
        let cr = 21 - 10 * t, cg = 26 - 12 * t, cb = 36 - 16 * t;
        for (let i = 0; i < 4; i++) {
          const kx = S * g + (i % 2) * (cell + gap), ky = S * g + Math.floor(i / 2) * (cell + gap);
          if (roundRect(px, py, kx, ky, cell, cell, cell * 0.24)) {
            const k = (py - ky) / cell; // gold gradient, one key brighter
            const lift = i === 1 ? 1 : 0.82;
            cr = (232 - 40 * k) * lift; cg = (200 - 44 * k) * lift; cb = (132 - 40 * k) * lift;
          }
        }
        r += cr; gg += cg; b += cb; a += 255;
      }
      const cov = a / (255 * SS * SS);
      const o = 1 + x * 4;
      if (cov > 0) { row[o] = Math.round(r / (cov * SS * SS)); row[o + 1] = Math.round(gg / (cov * SS * SS)); row[o + 2] = Math.round(b / (cov * SS * SS)); }
      row[o + 3] = Math.round(cov * 255);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

module.exports = { icon };
