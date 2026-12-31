const { t: T } = require('../renderer/i18n.js');
// Đóng gói PNG thành .cur (Windows hỗ trợ PNG nhúng trong CUR từ Vista).
function pngSize(png) {
  if (!Buffer.isBuffer(png) || png.length < 24 || png.readUInt32BE(0) !== 0x89504e47) throw new Error(T('e.notPng'));
  return { w: png.readUInt32BE(16), h: png.readUInt32BE(20) };
}

function pngToCur(png, hx, hy) {
  const { w, h } = pngSize(png);
  if (!w || !h || w > 256 || h > 256) throw new Error(T('e.cursorSize'));
  const clamp = (v, max) => Math.min(max, Math.max(0, Math.round(v) || 0));
  const b = Buffer.alloc(22);
  b.writeUInt16LE(2, 2);                  // type = cursor
  b.writeUInt16LE(1, 4);                  // 1 ảnh
  b[6] = w === 256 ? 0 : w;               // 0 nghĩa là 256
  b[7] = h === 256 ? 0 : h;
  b.writeUInt16LE(clamp(hx, w - 1), 10);  // hotspot X
  b.writeUInt16LE(clamp(hy, h - 1), 12);  // hotspot Y
  b.writeUInt32LE(png.length, 14);
  b.writeUInt32LE(22, 18);
  return Buffer.concat([b, png]);
}

module.exports = { pngSize, pngToCur };
