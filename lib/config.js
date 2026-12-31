// Cấu hình có phiên bản, được kiểm tra/chuẩn hoá khi đọc; ghi nguyên tử; file hỏng được sao lưu.
const fs = require('fs');

const VERSION = 2;
const DEFAULTS = () => ({
  version: VERSION,
  wallpaper: { enabled: false, fit: 'cover', path: '', type: 'image', pauseOnBattery: false, pauseOnFullscreen: true, pauseOnCovered: true, freeMemory: true, speed: 1, rotateMinutes: 0 },
  clock: { enabled: true, h24: true, seconds: false, date: true, pos: 'c', size: 12, color: '#ffffff' },
  cursor: { path: '', size: 32, hx: 0, hy: 0, system: false },
  // effect/color/opacity: hiệu ứng thanh tác vụ Windows thật. enabled/label/pos: thanh nhãn vẽ trong hình nền.
  taskbar: { autoHide: false, effect: 'normal', color: '#000000', opacity: 50, blurRadius: 9, enabled: false, label: '', pos: 'top', battery: { enabled: false, threshold: 20, pos: 100, size: 'medium', style: 'both', color: '#ffffff', lowColor: '#ff6b6b', overrides: {} } },
  app: { startWithWindows: false, startHidden: true, theme: 'dark', themePath: '', language: 'vi' },
});

const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const str = (v, d) => (typeof v === 'string' ? v : d);
const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

const overrides = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).slice(0, 50)
  .map(([k, v]) => [k, { type: oneOf(v && v.type, ['', 'mouse', 'keyboard', 'headset', 'gamepad'], '') }]));
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);

function sanitize(raw) {
  const d = DEFAULTS(), r = raw && typeof raw === 'object' ? raw : {};
  const w = r.wallpaper || {}, c = r.clock || {}, k = r.cursor || {}, a = r.app || {}, t = r.taskbar || r.tagbar || {}, b = t.battery || r.battery || {}; // r.battery: thiết lập của bản trước // tagbar: tên cũ (sai chính tả) của bản trước, vẫn đọc được
  return {
    version: VERSION,
    wallpaper: {
      enabled: bool(w.enabled, d.wallpaper.enabled), fit: oneOf(w.fit, ['cover', 'contain'], 'cover'),
      path: str(w.path, ''), type: oneOf(w.type, ['image', 'video'], 'image'),
      pauseOnBattery: bool(w.pauseOnBattery, false),
      pauseOnFullscreen: bool(w.pauseOnFullscreen, true), pauseOnCovered: bool(w.pauseOnCovered, true), freeMemory: bool(w.freeMemory, true),
      speed: oneOf(Number(w.speed), [0.5, 0.75, 1, 1.25, 1.5], 1), rotateMinutes: oneOf(Number(w.rotateMinutes), [0, 10, 30, 60], 0),
    },
    clock: {
      enabled: bool(c.enabled, true), h24: bool(c.h24, true), seconds: bool(c.seconds, false), date: bool(c.date, true),
      pos: oneOf(c.pos, ['c', 'tl', 'tr', 'bl', 'br'], 'c'), size: num(c.size, 12, 4, 24),
      color: typeof c.color === 'string' && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : '#ffffff',
    },
    cursor: {
      path: str(k.path, ''), size: oneOf(k.size, [32, 48, 64, 96], 32),
      hx: num(k.hx, 0, 0, 100), hy: num(k.hy, 0, 0, 100), system: bool(k.system, false),
    },
    taskbar: { autoHide: bool(t.autoHide, false), effect: oneOf(t.effect, ['normal', 'clear', 'blur', 'acrylic', 'opaque'], 'normal'), color: typeof t.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#000000', opacity: num(t.opacity, 50, 0, 100), blurRadius: num(t.blurRadius, 9, 0, 750), enabled: bool(t.enabled, false), label: typeof t.label === 'string' && t.label !== 'MY DESKTOP' ? t.label.slice(0, 24) : '', pos: oneOf(t.pos, ['top', 'bottom', 'left', 'right'], 'top'),
      battery: { enabled: bool(b.enabled, false), threshold: num(b.threshold, 20, 5, 50), pos: num(b.pos, 100, 0, 100), size: oneOf(b.size, ['small', 'medium', 'large'], 'medium'),
        style: oneOf(b.style, ['both', 'icon', 'percent'], 'both'), color: hex(b.color, '#ffffff'), lowColor: hex(b.lowColor, '#ff6b6b'), overrides: overrides(b.overrides) } },
    app: { startWithWindows: bool(a.startWithWindows, false), startHidden: bool(a.startHidden, true),
      theme: oneOf(a.theme, ['system', 'dark', 'light', 'custom'], 'dark'), themePath: str(a.themePath, ''), language: oneOf(a.language, ['vi', 'en'], 'vi') },
  };
}

// v1 (không có "version") cùng hình dạng với v2 → sanitize là đủ để migrate.
const migrate = sanitize;

function merge(cfg, patch) {
  const n = { ...cfg };
  for (const k of ['wallpaper', 'clock', 'cursor', 'app', 'taskbar']) if (patch && patch[k]) n[k] = { ...cfg[k], ...patch[k] };
  if (patch?.taskbar?.battery) n.taskbar.battery = { ...cfg.taskbar.battery, ...patch.taskbar.battery };
  return sanitize(n);
}

function load(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); }
  catch (e) { return { cfg: DEFAULTS(), note: e.code === 'ENOENT' ? null : { kind: 'read', error: e.message } }; }
  try { return { cfg: migrate(JSON.parse(text)), note: null }; }
  catch (e) {
    const backup = `${file}.corrupt-${Date.now()}`;
    try { fs.renameSync(file, backup); } catch { /* bỏ qua */ }
    return { cfg: DEFAULTS(), note: { kind: 'corrupt', backup, error: e.message } };
  }
}

function save(file, cfg) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, file); // ghi nguyên tử: mất điện giữa chừng không làm hỏng file cũ
}

module.exports = { VERSION, DEFAULTS, sanitize, merge, load, save };
