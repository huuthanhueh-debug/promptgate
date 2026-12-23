'use strict';
// Giá API công bố (USD / 1 triệu token) để quy đổi "giá trị API" của token đã dùng.
// Người dùng gói thuê bao (Claude Pro/Max, ChatGPT Plus...) không trả số này; nó chỉ cho biết
// lượng dùng tương đương bao nhiêu nếu gọi API. Ghi đè hoặc thêm model trong deck.json → usage.pricing.
// cw = ghi cache (mặc định 1,25 × input), cr = đọc cache (mặc định 0,1 × input).
// over = câu hỏi dài hơn `tokens` thì mọi giá nhân `times` (Haiku 5.5). Bảng giá xem ngày 23/12/2026:
// platform.claude.com/docs/en/about-claude/pricing
const CLAUDE = {
  'claude-fable-5-2': { in: 8, out: 40, cr: 0.2 },
  'claude-mythos-5-2': { in: 8, out: 40, cr: 0.2 },
  'claude-fable-5-1': { in: 10, out: 50, cr: 0.25 },
  'claude-mythos-5-1': { in: 10, out: 50, cr: 0.25 },
  'claude-fable-5': { in: 10, out: 50 },
  'claude-mythos-5': { in: 10, out: 50 },
  'claude-opus-5-6': { in: 4, out: 20, cr: 0.2 },
  'claude-opus-5-5': { in: 4, out: 20, cr: 0.2 },
  'claude-opus-5': { in: 5, out: 25 },
  'claude-opus-4-8': { in: 5, out: 25 },
  'claude-opus-4-7': { in: 5, out: 25 },
  'claude-opus-4-6': { in: 5, out: 25 },
  'claude-opus-4-5': { in: 5, out: 25 },
  'claude-opus-4-1': { in: 15, out: 75 },
  'claude-opus-4': { in: 15, out: 75 },
  'claude-sonnet-5-6': { in: 2, out: 10, cr: 0.1 },
  'claude-sonnet-5-5': { in: 2, out: 10, cr: 0.1 },
  'claude-sonnet-5': { in: 2, out: 10 },
  'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-sonnet-4-5': { in: 3, out: 15 },
  'claude-sonnet-4': { in: 3, out: 15 },
  'claude-3-7-sonnet': { in: 3, out: 15 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, over: { tokens: 100000, times: 5 } },
  'claude-haiku-4-5': { in: 1, out: 5 },
  'claude-3-5-haiku': { in: 0.8, out: 4 },
};

function table(overrides) {
  const t = Object.assign({}, CLAUDE, overrides || {});
  const keys = Object.keys(t).sort((a, b) => b.length - a.length); // longest prefix wins
  return { t, keys };
}

// "claude-opus-5-5-20260101[1m]" → giá của "claude-opus-5-5". null khi không biết giá.
function priceFor(model, tbl) {
  const id = String(model || '').toLowerCase().replace(/\[.*?\]$/, '').replace(/^(us|eu|global|apac)\.anthropic\.|^anthropic\./, '');
  for (const k of tbl.keys) if (id === k || id.startsWith(k + '-') || id.startsWith(k + '@')) {
    const p = tbl.t[k];
    if (!p || typeof p.in !== 'number' || typeof p.out !== 'number') return null;
    return { over: p.over, in: p.in, out: p.out, cw: typeof p.cw === 'number' ? p.cw : p.in * 1.25, cr: typeof p.cr === 'number' ? p.cr : p.in * 0.1 };
  }
  return null;
}

// e = { in, out, cw, cr } token counts → USD, or null when the model has no known price.
function cost(e, p) {
  if (!p) return null;
  const times = p.over && e.in + e.cw + e.cr > p.over.tokens ? p.over.times : 1;
  return times * (e.in * p.in + e.out * p.out + e.cw * p.cw + e.cr * p.cr) / 1e6;
}

module.exports = { table, priceFor, cost };
