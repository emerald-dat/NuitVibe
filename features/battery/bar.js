// Thanh "icon + % pin" phủ trên taskbar, nằm ngay bên trái khay hệ thống (màn hình chính).
const { BrowserWindow, ipcMain, screen } = require('electron');
const { spawn } = require('child_process');
const path = require('path'), fs = require('fs');
const place = require('./bar-place');
const PROBE = process.resourcesPath && path.join(process.resourcesPath, 'native', 'win32-x64', 'taskbar-probe.exe');
let win = null, probe = null, state = null, items = [], view = {}, pos = 100, save = null, drag = null, area = null, width = 0, menu = null, timer = null;

const mine = e => win && !win.isDestroyed() && e.sender === win.webContents;
ipcMain.on('bar:ready', e => { if (mine(e)) push(); });
ipcMain.on('bar:size', (e, w) => { if (mine(e) && w >= 0 && w < 2000) { width = Math.ceil(w); layout(); } });
ipcMain.on('bar:menu', e => { if (mine(e) && menu) menu().popup({ window: win }); });

ipcMain.on('bar:drag', (e, phase) => {
  if (!mine(e) || !area) return;
  const cx = screen.getCursorScreenPoint().x, b = win.getBounds();
  if (phase === 'start') drag = { cx, x: b.x };
  else if (drag && phase === 'move') win.setBounds({ ...b, x: Math.round(Math.min(area.tray - width, Math.max(area.left, drag.x + cx - drag.cx))) });
  else if (drag) {
    const moved = b.x !== drag.x, span = area.tray - width - area.left;
    drag = null;
    if (moved && span > 0 && save) save({ pos: Math.round((b.x - area.left) / span * 100) }); else layout();
  }
});
const push = () => { if (win && !win.isDestroyed()) win.webContents.send('bar:items', { items, view }); };

function layout() {
  if (!win || win.isDestroyed() || drag) return;
  if (!items.length || !width || (state && !state.show)) return win.hide();
  let r, busy = [];
  if (state) {
    const dip = (x, w) => screen.screenToDipRect(null, { x, y: state.t, width: w, height: state.b - state.t });
    r = dip(state.l, 1);
    area = { left: dip(state.x, 1).x, tray: r.x - 4 };
    busy = state.busy.map(([a, b]) => { const d = dip(a, b - a); return [d.x, d.x + d.width]; });
    // Không đọc được nút trên taskbar: chừa vùng giữa, nơi Windows 11 đặt Start và ứng dụng.
    const screenMid = screen.getPrimaryDisplay().bounds.width / 2;
    if (!busy.length && area.tray > screenMid + 260) busy = [[screenMid - 260, screenMid + 260]];
  } else { // không dò được khay: ước lượng theo vùng làm việc
    const { bounds: b, workArea: a } = screen.getPrimaryDisplay();
    const h = b.y + b.height - (a.y + a.height) || 48;
    r = { y: b.y + b.height - h, height: h };
    area = { left: b.x, tray: b.x + b.width - 300 };
  }
  win.setBounds({ x: Math.round(place(width, area.left, area.tray, busy, pos)), y: Math.round(r.y), width, height: Math.round(r.height) });
  if (!win.isVisible()) win.showInactive();
}

function startProbe() {
  if (!PROBE || !fs.existsSync(PROBE)) return;
  const hwnd = win.getNativeWindowHandle().readUInt32LE(0);
  const p = spawn(PROBE, [String(process.pid), String(hwnd)], { windowsHide: true });
  probe = p;
  let buf = '';
  p.stdout.on('data', c => {
    const lines = (buf + c).split(/\r?\n/); buf = lines.pop();
    for (const l of lines) try { state = JSON.parse(l); layout(); } catch {}
  });
  const gone = () => { if (probe === p) { probe = null; state = null; layout(); } };
  p.on('error', gone); p.on('exit', gone);
}

function create() {
  win = new BrowserWindow({ width: 10, height: 48, show: false, frame: false, transparent: true, resizable: false,
    movable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, thickFrame: false,
    webPreferences: { preload: path.join(__dirname, 'bar-preload.js'), sandbox: true, contextIsolation: true } });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'bar.html'));
  startProbe();
  // Dự phòng khi không có probe: tự đưa thanh lên trên taskbar.
  timer = setInterval(() => { if (!probe && win && win.isVisible()) win.moveTop(); }, 1000);
}

function update(list, opts) {
  items = list; view = { size: opts.size, style: opts.style }; pos = opts.pos ?? 100; save = opts.save; menu = opts.menu;
  if (!win || win.isDestroyed()) { if (!list.length) return; create(); }
  push(); layout();
}

function destroy() {
  clearInterval(timer);
  if (probe) { const p = probe; probe = null; p.kill(); }
  if (win && !win.isDestroyed()) win.destroy();
  win = null; state = null; width = 0; items = []; drag = null;
}
const info = () => ({ probe: !!probe, uia: state ? state.uia : null, buttons: state ? state.busy.length : 0 });
module.exports = { update, destroy, info };
