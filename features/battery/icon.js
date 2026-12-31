// Chọn icon theo loại thiết bị và kiểu kết nối.
const path = require('path');
function typeOf(d) {
  const t = String(d.type || '').toLowerCase();
  for (const s of [t, String(d.name || '').toLowerCase()]) {
    if (/controller|gamepad|xbox|dualsense|dualshock|joy-?con/.test(s)) return 'gamepad';
    if (/head|bud|pods|earphone|audio|speaker|tai nghe|\bw[hf]-\d|jbl|\bbt\d/.test(s)) return 'headset';
    if (/keyboard|bàn phím|\bkeys\b|keychron|\bk[34]80\b|mx mechanical/.test(s)) return 'keyboard';
    if (/mouse|chuột|mx (master|anywhere|vertical)|\bm\d{3}\b|trackball/.test(s)) return 'mouse';
  }
  return 'unknown';
}
function kindOf(d) {
  const t = typeOf(d);
  return t === 'mouse' || t === 'keyboard' ? `${t}-${d.bt ? 'bt' : '24g'}` : t;
}
const file = (kind, tray) => path.join(__dirname, 'icons', `${kind}${tray ? '-tray' : ''}.png`);
module.exports = { typeOf, kindOf, file };
