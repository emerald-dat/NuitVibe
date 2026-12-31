// Chọn hoành độ cho thanh: trong [left, tray], không đè nút trên taskbar; pos 0 = trái, 100 = sát khay.
(typeof module === 'object' ? f => { module.exports = f; } : f => { window.placeBar = f; })(function place(width, left, tray, busy, pos) {
  const max = Math.max(left, tray - width), want = left + (max - left) * pos / 100;
  const gaps = []; let from = left;
  for (const [a, b] of [...busy].sort((p, q) => p[0] - q[0])) { if (a - from >= width) gaps.push([from, a - width]); from = Math.max(from, b); }
  if (tray - from >= width) gaps.push([from, max]);
  let best = max, dist = Infinity;
  for (const [a, b] of gaps) { const x = Math.min(b, Math.max(a, want)); if (Math.abs(x - want) < dist) { best = x; dist = Math.abs(x - want); } }
  return best;
});
