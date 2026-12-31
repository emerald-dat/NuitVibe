const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, dialog, screen, shell, nativeImage, powerMonitor, nativeTheme } = require('electron');
const path = require('path'), fs = require('fs');
const { pathToFileURL } = require('url');
const createLogger = require('./lib/logger');
const config = require('./lib/config');
const { Native, watchScreen } = require('./lib/native');
const { Wallpaper } = require('./lib/wallpaper');
const { CursorManager } = require('./lib/cursor');
const { buildTemplate, tooltip, RUNNING } = require('./lib/trayMenu');
const I18N = require('./renderer/i18n.js'), { t: T } = I18N;
const mediaLib = require('./lib/media');
let battery = null; // nạp muộn: chỉ sau khi userData đã đặt và người dùng bật tính năng
function applyBattery() {
  try {
    if (cfg.taskbar.battery.enabled) {
      battery = battery || require('./features/battery');
      battery.start(cfg.taskbar.battery, list => send('battery', list), cfg.app.language, patch => update({ taskbar: { battery: patch } }));
    } else if (battery) battery.stop();
  } catch (e) { toast('error', 'Battery: ' + e.message); }
}

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // giữ video chạy khi nằm sau icon
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setAppUserModelId('vn.nuitvibe.app');
// Electron Builder portable sets this before app readiness. Keep portable data beside
// the executable and leave the normal installed userData location untouched.
if (process.env.PORTABLE_EXECUTABLE_DIR) {
  app.setPath('userData', path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'NuitVibeData'));
}
// ---------- chuyển dữ liệu từ tên cũ (Wallpaper Helper / WallpaperStudioData) sang NuitVibe ----------
// Đổi productName làm đổi thư mục userData, nên sao chép (KHÔNG xoá bản cũ) cấu hình, media, nhật ký sang thư mục mới ở lần chạy đầu.
let legacyMigration = null;
(function migrateLegacyData() {
  try {
    const target = app.getPath('userData');
    if (fs.existsSync(path.join(target, 'settings.json'))) return; // đã có dữ liệu mới
    const candidates = [
      ...(process.env.PORTABLE_EXECUTABLE_DIR ? [path.join(process.env.PORTABLE_EXECUTABLE_DIR, 'WallpaperStudioData')] : []),
      path.join(app.getPath('appData'), 'Wallpaper Helper'),
    ];
    const from = candidates.find(d => d !== target && fs.existsSync(path.join(d, 'settings.json')));
    if (!from) return;
    fs.mkdirSync(target, { recursive: true });
    fs.cpSync(from, target, { recursive: true, force: false, errorOnExist: false,
      filter: src => !/^(Singleton|lockfile|cursor-dirty\.flag)/i.test(path.basename(src)) });
    legacyMigration = { ok: true, from, to: target };
  } catch (e) { legacyMigration = { ok: false, error: e.message }; }
})();
// Chọn đường dẫn dữ liệu trước khi lấy lock để các bản portable ở thư mục khác không dùng chung lock.
// Bản thứ hai cùng thư mục phải thoát NGAY, không reset con trỏ hay ghi đè cấu hình bản đầu.
if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
const startedHidden = process.argv.includes('--hidden'); // do mục khởi động cùng Windows truyền vào
const dataDir = app.getPath('userData');
const titlesFile = path.join(dataDir, 'library.json');
const mediaDir = path.join(dataDir, 'media');
const cfgFile = path.join(dataDir, 'settings.json');
const preload = path.join(__dirname, 'preload.js');
const helperArch = ({ x64: 'win32-x64', arm64: 'win32-arm64' })[process.arch];
const exe = helperArch && (app.isPackaged
  ? path.join(process.resourcesPath, 'native', helperArch, 'NuitVibe.exe')
  : path.join(__dirname, 'native', 'bin', helperArch, 'NuitVibe.exe'));
fs.mkdirSync(mediaDir, { recursive: true });
const log = createLogger(path.join(dataDir, 'logs'));
if (legacyMigration) (legacyMigration.ok ? log.info : log.warn)('Chuyển dữ liệu từ bản cũ (Wallpaper Helper)', legacyMigration);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const loaded = config.load(cfgFile);
let cfg = mediaLib.fromStored(loaded.cfg, mediaDir); I18N.setLang(cfg.app.language); // trên đĩa chỉ lưu tên file; trong bộ nhớ dùng đường dẫn đầy đủ
// Đường dẫn media chỉ hợp lệ khi nằm trong thư mục media của app (chặn settings.json bị sửa tay trỏ ra ngoài).
const inMedia = p => !p || (path.resolve(p).toLowerCase().startsWith(path.resolve(mediaDir).toLowerCase() + path.sep));
if (!inMedia(cfg.wallpaper.path) || !inMedia(cfg.cursor.path)) cfg = config.merge(cfg, { wallpaper: { path: '', enabled: false }, cursor: { path: '', system: false } });
let studio, tray, quitting = false, cleaned = false, saveTimer;
let watcher = null, screenState = { full: false, covered: false }, rotatedAt = Date.now();
let sysPaused = false, userPaused = false; // tạm dừng do hệ thống (khoá/ngủ máy) và do người dùng (menu khay)
const status = { wallpaper: { state: 'off', detail: '' }, cursor: { state: 'off', detail: '' }, native: { ok: false, detail: T('m.notStarted') },
  power: { onBattery: false, hold: false } }; // hold: video đang bị dừng vì dùng pin (công tắc bật + đang chạy pin)

// ---------- thông báo & trạng thái ----------
const send = (ch, payload) => { if (studio && !studio.isDestroyed()) studio.webContents.send(ch, payload); };
const pushStatus = () => send('status', status);
function toast(level, text) {
  (level === 'error' ? log.error : log.warn)(text);
  send('toast', { level, text });
  const watching = studio && !studio.isDestroyed() && studio.isVisible() && studio.isFocused();
  if (app.isReady() && !watching && Notification.isSupported()) new Notification({ title: 'NuitVibe', body: text }).show();
}

// ---------- cấu hình ----------
const fileUrl = p => (p && fs.existsSync(p) ? pathToFileURL(p).href : '');
function view() {
  const d = screen.getPrimaryDisplay();
  return { ...cfg, version: app.getVersion(), mediaUrl: fileUrl(cfg.wallpaper.path), cursorUrl: fileUrl(cfg.cursor.path),
    app: { ...cfg.app, themeUrl: fileUrl(cfg.app.themePath) },
    screen: { w: Math.round(d.size.width * d.scaleFactor), h: Math.round(d.size.height * d.scaleFactor), scale: d.scaleFactor } };
}
const broadcast = () => BrowserWindow.getAllWindows().forEach(w => w.webContents.send('cfg', view()));
function flush() { clearTimeout(saveTimer); try { config.save(cfgFile, mediaLib.toStored(cfg, mediaDir)); } catch (e) { toast('error', T('m.saveFail', { e: e.message })); } }
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(flush, 200); };

// Tính năng thất bại → tắt hẳn ở cấu hình để giao diện không bao giờ hiện "đang bật" khi thực tế không chạy.
function turnOff(kind, e) {
  cfg = config.merge(cfg, kind === 'wallpaper' ? { wallpaper: { enabled: false } } : { cursor: { system: false } });
  persist(); broadcast();
  toast('error', T(kind === 'wallpaper' ? 'm.wpFail' : 'm.cursorFail') + e.message);
}

// ---------- khởi động cùng Windows ----------
// Chỉ ghi registry khi đã đóng gói (bản dev sẽ ghi nhầm electron.exe). Gọi lại mỗi lần khởi động để cập nhật đường dẫn nếu thư mục app bị di chuyển.
// Xoá mục khởi động cùng Windows do bản đặt tên cũ để lại (trỏ tới "Wallpaper Helper.exe" không còn tồn tại).
function removeLegacyLogin() {
  const flag = path.join(dataDir, 'legacy-login-cleaned.flag'); // chỉ dọn một lần
  if (fs.existsSync(flag)) return;
  const { spawnSync } = require('child_process');
  for (const key of ['Software\\Microsoft\\Windows\\CurrentVersion\\Run', 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'])
    for (const name of ['Wallpaper Helper', 'vn.wallpaperhelper.app'])
      try { spawnSync('reg.exe', ['delete', 'HKCU\\' + key, '/v', name, '/f'], { windowsHide: true, timeout: 5000 }); } catch { /* không có thì thôi */ }
  try { fs.writeFileSync(flag, String(Date.now())); } catch { /* bỏ qua */ }
}
function syncLogin(announce) {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  removeLegacyLogin();
  const opts = { path: process.execPath, args: cfg.app.startHidden ? ['--hidden'] : [] };
  try {
    app.setLoginItemSettings({ ...opts, openAtLogin: cfg.app.startWithWindows });
    const st = app.getLoginItemSettings(opts);
    log.info('mục khởi động', { want: cfg.app.startWithWindows, openAtLogin: st.openAtLogin, willLaunch: st.executableWillLaunchAtLogin });
    if (announce && cfg.app.startWithWindows && st.executableWillLaunchAtLogin === false)
      toast('warn', T('m.loginBlocked'));
  } catch (e) { toast('error', T('m.loginFail', { e: e.message })); }
}

// Lúc đăng nhập Explorer có thể chưa dựng xong desktop. Đợi thay vì để lỗi làm nền bị tắt hẳn trong cấu hình.
async function startWallpaperWhenShellReady() {
  for (let i = 0; i < 30; i++) {
    try { await native.ensure(); await native.probe(); break; }
    catch (e) { if (e.code !== 'E_SHELL_NOT_FOUND' || i === 29) break; await sleep(2000); }
  }
  if (cfg.wallpaper.enabled) wp.start();
}

// ---------- thành phần ----------
const native = new Native(exe, log);
if (!exe || !fs.existsSync(exe)) {
  status.native = { ok: false, detail: T('m.nativeMissing', { arch: process.arch, path: exe || T('m.unsupportedArch') }) };
  log.error(status.native.detail);
}
const wp = new Wallpaper({ native, log, preload, root: __dirname, getConfig: () => cfg,
  onState: s => {
    status.wallpaper = s;
    if (s.state === 'off' && userPaused) { userPaused = false; applyPause(); } // tắt nền thì bỏ trạng thái tạm dừng thủ công
    pushStatus(); refreshTray();
  }, onFail: e => turnOff('wallpaper', e) });
const cursor = new CursorManager({ native, log, dir: dataDir, nativeImage,
  onState: s => { status.cursor = s; pushStatus(); }, onFail: e => turnOff('cursor', e) });

native.on('ready', i => { status.native = { ok: true, detail: `helper ${i.version} · Windows build ${i.build}` }; pushStatus(); });
native.on('explorer-restarted', () => { log.warn('Explorer khởi động lại'); wp.recover(T('e.explorerRestart')); if (cfg.taskbar.effect !== 'normal') applyTaskbar(); });
native.on('died', e => {
  status.native = { ok: false, detail: e.message }; pushStatus();
  toast('error', e.message);
  cursor.reportLost(e);
  wp.recover(T('e.nativeCrashed'));
});

let curTimer;
const scheduleCursor = () => { clearTimeout(curTimer); curTimer = setTimeout(() => cursor.apply(cfg.cursor), 300); };

// Hiệu ứng thanh tác vụ Windows thật (Clear/Blur/Acrylic/Opaque). Tiến trình nền được dừng và thanh tác vụ trả về mặc định khi thoát.
const taskbar = require('./lib/taskbar').create({ log, dir: app.getPath('temp') });
const tbKey = t => JSON.stringify([t.effect, t.color, t.opacity, t.blurRadius]);
const winBuild = Number(require('os').release().split('.')[2]) || 0;
let warnedXaml = false, hideChain = Promise.resolve();
// Tự động ẩn thanh tác vụ: công tắc luôn phản ánh trạng thái thật của Windows; thất bại thì trả công tắc về trạng thái cũ.
function applyAutoHide(retry = 0) {
  hideChain = hideChain.then(async () => {
    const want = cfg.taskbar.autoHide;
    try { await taskbar.setAutoHide(want); }
    catch (e) {
      if (e.code === 'E_NOTASKBAR' && retry < 5) { await sleep(3000); return applyAutoHide(retry + 1); }
      log.error('taskbar-hide', e);
      cfg = config.merge(cfg, { taskbar: { autoHide: !want } }); persist(); broadcast(); setTimeout(broadcast, 250);
      toast('error', T('m.autoHideFail', { e: e.message }));
    }
  });
}
function syncAutoHide() {   // lúc khởi động: lấy trạng thái thật của Windows làm chuẩn
  hideChain = hideChain.then(async () => {
    try { const s = await taskbar.getAutoHide(); if (s.autoHide !== cfg.taskbar.autoHide) { cfg = config.merge(cfg, { taskbar: { autoHide: s.autoHide } }); persist(); broadcast(); } }
    catch (e) { if (e.code !== 'E_PLATFORM') log.warn('taskbar-sync: ' + e.message); }
  });
}
let tbTimer;
function applyTaskbar(retry = 0) {
  clearTimeout(tbTimer);
  tbTimer = setTimeout(async () => {   // gom các thay đổi liên tiếp (kéo thanh trượt) thành một lần áp dụng
    try { await taskbar.apply(cfg.taskbar); }
    catch (e) {
      if (e.code === 'E_NOTASKBAR' && cfg.taskbar.effect !== 'normal' && retry < 5) { await sleep(3000); return applyTaskbar(retry + 1); } // vừa đăng nhập: Explorer chưa sẵn sàng
      log.error('taskbar', e);
      if (cfg.taskbar.effect !== 'normal') { cfg = config.merge(cfg, { taskbar: { effect: 'normal' } }); persist(); broadcast(); setTimeout(broadcast, 250); } // phát lại: bản cũ gửi trước đó có thể tới giao diện muộn hơn
      toast('error', T('m.taskbarFail', { e: e.message }));
    }
  }, 350);
}

function update(patch) {
  const prev = cfg;
  cfg = config.merge(cfg, patch);
  if (cfg.app.language !== prev.app.language) { I18N.setLang(cfg.app.language); refreshTray(); }
  persist();
  const a = prev.wallpaper, b = cfg.wallpaper;
  if (b.enabled !== a.enabled) b.enabled ? wp.start() : wp.stop();
  else if (b.enabled && (b.path !== a.path || b.type !== a.type)) wp.restart();
  if (JSON.stringify(cfg.cursor) !== JSON.stringify(prev.cursor)) scheduleCursor();
  if (JSON.stringify(cfg.app) !== JSON.stringify(prev.app)) syncLogin(true);
  if (tbKey(prev.taskbar) !== tbKey(cfg.taskbar)) applyTaskbar();
  if (prev.taskbar.autoHide !== cfg.taskbar.autoHide) applyAutoHide();
  if (a.path !== b.path || a.rotateMinutes !== b.rotateMinutes || a.enabled !== b.enabled) rotatedAt = Date.now();
  syncWatch();
  if (['pauseOnFullscreen', 'pauseOnCovered', 'freeMemory'].some(k => a[k] !== b[k]) || a.enabled !== b.enabled || a.type !== b.type) applyPause();
  if (a.pauseOnBattery !== b.pauseOnBattery) applyPause(); // đổi công tắc pin: áp dụng ngay, không khởi động lại nền
  if (JSON.stringify(cfg.taskbar.battery) !== JSON.stringify(prev.taskbar.battery) || cfg.app.language !== prev.app.language) applyBattery();
  broadcast(); refreshTray();
}

// ---------- cửa sổ ----------
const lock = w => { w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); w.webContents.on('will-navigate', e => e.preventDefault()); };
// Màu nền cửa sổ khớp theme để không loé dải trắng/đen trước khi giao diện tải xong.
const windowBg = () => { const t = cfg.app.theme; return t === 'light' || (t === 'system' && !nativeTheme.shouldUseDarkColors) ? '#f3f4f6' : '#15171c'; };
function openStudio() {
  if (studio && !studio.isDestroyed()) { if (studio.isMinimized()) studio.restore(); studio.show(); studio.focus(); return; }
  studio = new BrowserWindow({ width: 1180, height: 760, minWidth: 900, minHeight: 600, title: 'NuitVibe', backgroundColor: windowBg(), autoHideMenuBar: true,
    icon: path.join(__dirname, 'assets', 'app.png'), frame: false,
    webPreferences: { preload, sandbox: true, contextIsolation: true } });
  lock(studio);
  studio.loadFile(path.join(__dirname, 'renderer', 'studio.html'));
  studio.on('maximize', () => studio.webContents.send('win:max', true));
  studio.on('unmaximize', () => studio.webContents.send('win:max', false));
  studio.on('close', e => { if (tray && !quitting) { e.preventDefault(); studio.hide(); } });
  studio.on('closed', () => { if (!tray) app.quit(); });
}
// ---------- menu khay ----------
const isOn = () => RUNNING.includes(status.wallpaper.state);
// Hợp nhất mọi lý do tạm dừng: khoá/ngủ máy, người dùng bấm ở khay, và dùng pin (nếu người dùng bật công tắc).
// Máy bàn không có pin hoặc không đọc được trạng thái pin → coi như đang cắm điện.
const onBattery = () => { try { return !!powerMonitor.isOnBatteryPower(); } catch { return false; } };
function applyPause() {
  const bat = onBattery(), hold = !!cfg.wallpaper.pauseOnBattery && bat;
  const w = cfg.wallpaper;
  const hidden = (w.pauseOnFullscreen && screenState.full) || (w.pauseOnCovered && screenState.covered);
  wp.setPaused(sysPaused || userPaused || hold || hidden, w.freeMemory);
  status.power = { onBattery: bat, hold };
  pushStatus(); refreshTray();
}
// Chỉ chạy tiến trình theo dõi khi thật sự cần: nền động đang bật và có công tắc liên quan.
function syncWatch() {
  const w = cfg.wallpaper, want = !!exe && w.enabled && w.type === 'video' && (w.pauseOnFullscreen || w.pauseOnCovered);
  if (want && !watcher) watcher = watchScreen(path.join(path.dirname(exe), 'screen-watch.exe'), log, s => { screenState = s; applyPause(); });
  else if (!want && watcher) { watcher.stop(); watcher = null; screenState = { full: false, covered: false }; }
}
// Tự đổi hình nền theo chu kỳ (chỉ khi nền đang bật và không bị tạm dừng).
function rotate() {
  const m = cfg.wallpaper.rotateMinutes;
  if (!m || !cfg.wallpaper.enabled || wp.paused || Date.now() - rotatedAt < m * 60000) return;
  const all = fs.readdirSync(mediaDir).filter(mediaLib.isMediaName).sort();
  rotatedAt = Date.now();
  if (all.length < 2) return;
  const next = all[(all.indexOf(path.basename(cfg.wallpaper.path)) + 1) % all.length];
  update({ wallpaper: { path: path.join(mediaDir, next), type: /\.(mp4|webm)$/i.test(next) ? 'video' : 'image' } });
}
function toggleWallpaper() {
  if (isOn()) { if (cfg.wallpaper.enabled) update({ wallpaper: { enabled: false } }); else wp.stop(); }
  else if (cfg.wallpaper.enabled) wp.start(); // cấu hình nói "bật" nhưng thực tế chưa chạy
  else update({ wallpaper: { enabled: true } });
  refreshTray();
}
function togglePause() { userPaused = !userPaused; applyPause(); }
const menuIcon = () => { try { const i = nativeImage.createFromPath(path.join(__dirname, 'assets', 'app.png')); return i.isEmpty() ? undefined : i.resize({ width: 16, height: 16, quality: 'best' }); } catch { return undefined; } };
const trayActions = { openStudio, toggleWallpaper, togglePause, openLog: () => shell.showItemInFolder(log.file), quit: () => app.quit(), menuIcon: menuIcon() };
const trayState = () => ({ wallpaperState: status.wallpaper.state, mediaType: cfg.wallpaper.type, hasMedia: !!fileUrl(cfg.wallpaper.path), userPaused, batteryHold: status.power.hold });
function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  const s = trayState();
  tray.setContextMenu(Menu.buildFromTemplate(buildTemplate(s, trayActions)));
  tray.setToolTip(tooltip(s));
}
function createTray() {
  const icon = path.join(__dirname, 'assets', 'tray.png');
  if (!fs.existsSync(icon)) return;
  tray = new Tray(icon);
  tray.on('click', openStudio);
  refreshTray();
  // Đưa icon vào khay ẩn (một lần); tạo lại icon để Explorer áp dụng.
  setTimeout(() => require('./lib/tray-overflow').hide().then(n => { if (n && tray) { tray.destroy(); createTray(); } })
    .catch(e => log.warn('tray: ' + e.message)), 3000);
}

// ---------- IPC (chỉ cửa sổ Studio được đổi trạng thái) ----------
const fromStudio = e => studio && !studio.isDestroyed() && e.sender === studio.webContents;
ipcMain.on('window:control', (e, action) => {
  if (!fromStudio(e) || !studio) return;
  if (action === 'minimize') studio.minimize();
  else if (action === 'maximize') studio.isMaximized() ? studio.unmaximize() : studio.maximize();
  else if (action === 'close') studio.close();
});
ipcMain.handle('window:state', e => fromStudio(e) && studio.isMaximized());
ipcMain.handle('cfg:get', () => view());
ipcMain.handle('status:get', () => status);
ipcMain.handle('battery:scan', e => (fromStudio(e) && battery ? battery.scan() : { error: 'off' }));
ipcMain.handle('battery:list', e => (fromStudio(e) && battery ? battery.list() : []));
// Renderer KHÔNG được đặt đường dẫn: chỉ main đặt sau hộp thoại chọn file.
const noPaths = p => { const q = JSON.parse(JSON.stringify(p && typeof p === 'object' ? p : {})); if (q.wallpaper) { delete q.wallpaper.path; delete q.wallpaper.type; } if (q.cursor) delete q.cursor.path; if(q.app) delete q.app.themePath; return q; };
ipcMain.handle('cfg:set', (e, patch) => { if (fromStudio(e)) update(noPaths(patch)); return view(); });
ipcMain.on('wp:report', (e, msg) => wp.onRenderer(e.sender.id, msg));
ipcMain.on('diag:openLog', e => { if (fromStudio(e)) shell.showItemInFolder(log.file); });
ipcMain.handle('media:list', e => {
  if (!fromStudio(e)) return [];
  try { return fs.readdirSync(mediaDir,{withFileTypes:true}).filter(x=>x.isFile()&&mediaLib.isMediaName(x.name)).map(x=>({name:x.name,title:mediaLib.readTitles(titlesFile)[x.name]||'',path:path.join(mediaDir,x.name),url:fileUrl(path.join(mediaDir,x.name)),type:/\.(mp4|webm)$/i.test(x.name)?'video':'image'})); } catch { return []; }
});
ipcMain.handle('media:select', (e,name)=>{
  if(!fromStudio(e)||typeof name!=='string'||path.basename(name)!==name||!/^bg-\d+\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(name)) return view();
  const file=path.join(mediaDir,name); if(!fs.existsSync(file)) return view();
  // Chọn một thẻ trong thư viện đồng nghĩa áp dụng ngay; nếu nền đang bật thì update sẽ dựng lại nền mới.
  update({wallpaper:{path:file,type:/\.(mp4|webm)$/i.test(name)?'video':'image',enabled:true}}); return view();
});
const mediaPath = (e, name) => {
  if (!fromStudio(e) || !mediaLib.isMediaName(name)) return null;
  const file = path.join(mediaDir, name);
  return fs.existsSync(file) ? file : null;
};
ipcMain.handle('media:rename', (e, name, title) => {
  if (!mediaPath(e, name)) return false;
  try { mediaLib.setTitle(titlesFile, name, title); return true; }
  catch (err) { toast('error', T('m.renameFail', { e: err.message })); return false; }
});
ipcMain.handle('media:reveal', (e, name) => { const f = mediaPath(e, name); if (f) shell.showItemInFolder(f); return !!f; });
ipcMain.handle('media:confirmDelete', async (e, name) => {
  if (!mediaPath(e, name)) return false;
  const label = mediaLib.readTitles(titlesFile)[name] || name;
  const r = await dialog.showMessageBox(studio, { type: 'warning', buttons: [T('lib.delete'), T('lib.cancel')], defaultId: 1, cancelId: 1,
    noLink: true, message: T('m.deleteAsk', { n: label }), detail: T('m.deleteDetail') });
  return r.response === 0;
});
ipcMain.handle('media:delete', async (e, name) => {
  const file = mediaPath(e, name);
  if (!file) return false;
  // Đang dùng: tắt nền và nhả file trước khi xoá.
  if (path.resolve(cfg.wallpaper.path || '.').toLowerCase() === path.resolve(file).toLowerCase()) {
    update({ wallpaper: { enabled: false, path: '' } });
    await wp.stop();
  }
  try { await shell.trashItem(file); } // vào Thùng rác để còn khôi phục được
  catch (err) { toast('error', T('m.deleteFail', { e: err.message })); return false; }
  try { mediaLib.setTitle(titlesFile, name, ''); } catch { /* tên thừa không gây hại */ }
  return true;
});

ipcMain.handle('theme:pick',async e=>{
  if(!fromStudio(e)) return view();
  const r=await dialog.showOpenDialog(studio,{title:T('m.pickTheme'),properties:['openFile'],filters:[{name:T('m.filterImages'),extensions:['png','jpg','jpeg','webp']} ]});
  if(r.canceled||!r.filePaths[0]) return view();
  try {const src=r.filePaths[0],dest=path.join(mediaDir,`theme-${Date.now()}${path.extname(src).toLowerCase()}`);await fs.promises.copyFile(src,dest);update({app:{theme:'custom',themePath:dest}})} catch(err){toast('error',T('m.themeImportFail',{e:err.message}))}
  return view();
});

async function pickAndImport(title, filters, prefix) {
  const r = await dialog.showOpenDialog(studio, { title, properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths[0]) return null;
  try {
    const src = r.filePaths[0], dest = path.join(mediaDir, `${prefix}-${Date.now()}${path.extname(src).toLowerCase()}`);
    const { size } = await fs.promises.stat(src);
    if (size > 2 * 1024 ** 3) throw new Error(T('m.fileTooBig'));
    await fs.promises.copyFile(src, dest); // bất đồng bộ: không làm đơ giao diện với video lớn
    return dest;
  } catch (e) { toast('error', T('m.importFail', { e: e.message })); return null; }
}
const dropLater = old => old && old.startsWith(mediaDir) && setTimeout(() => {
  try { if (old !== cfg.wallpaper.path && old !== cfg.cursor.path) fs.unlinkSync(old); } catch { /* đang được dùng */ }
}, 3000);

let picking = false; // chặn mở hai hộp thoại / nhập chồng nhau khi bấm liên tiếp
const stem = p => path.basename(p, path.extname(p));
async function importWallpaper(src) {
  const { size } = await fs.promises.stat(src);
  if (size > 2 * 1024 ** 3) throw new Error(T('m.fileTooBig'));
  let file = await mediaLib.findDuplicate(mediaDir, src);
  const dup = !!file;
  if (!dup) {
    let stamp = Date.now();
    const ext = path.extname(src).toLowerCase();
    while (fs.existsSync(path.join(mediaDir, `bg-${stamp}${ext}`))) stamp++;
    file = path.join(mediaDir, `bg-${stamp}${ext}`);
    await fs.promises.copyFile(src, file);
  }
  // Giữ tên gốc để hiển thị. File trùng chưa có tên (nhập từ bản cũ) cũng được điền lại.
  const name = path.basename(file);
  if (!mediaLib.readTitles(titlesFile)[name]) mediaLib.setTitle(titlesFile, name, stem(src));
  return { file, dup };
}
ipcMain.handle('media:pick', async e => {
  if (!fromStudio(e) || picking) return view();
  picking = true;
  try {
    const r = await dialog.showOpenDialog(studio, { title: T('m.pickMedia'), properties: ['openFile', 'multiSelections'],
      filters: [{ name: T('m.filterMedia'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm'] }] });
    if (r.canceled || !r.filePaths.length) return view();
    const done = [];
    let dups = 0;
    for (const src of r.filePaths) {
      try { const x = await importWallpaper(src); done.push(x.file); if (x.dup) dups++; }
      catch (err) { toast('error', T('m.importFail', { e: err.message })); }
    }
    if (dups) toast('warn', T('m.duplicate'));
    // Chọn 1 file thì dùng ngay; chọn nhiều file thì chỉ thêm vào thư viện, không đổi nền đang dùng.
    const use = r.filePaths.length === 1 ? done[0] : !cfg.wallpaper.path && done[0];
    if (use) update({ wallpaper: { path: use, type: ['.mp4', '.webm'].includes(path.extname(use)) ? 'video' : 'image' } });
    return view();
  } finally { picking = false; }
});
ipcMain.handle('cursor:pick', async e => {
  if (!fromStudio(e)) return view();
  const dest = await pickAndImport(T('m.pickCursor'), [{ name: 'PNG', extensions: ['png'] }], 'cursor');
  if (dest) update({ cursor: { path: dest } });
  return view();
});

// ---------- vòng đời ----------
const crashes = [];
process.on('uncaughtException', e => {
  log.error('uncaughtException', e); cursor.exitGuard();
  const now = Date.now(); crashes.push(now); while (crashes.length && now - crashes[0] > 60000) crashes.shift();
  if (crashes.length >= 3) { log.error('Quá nhiều lỗi liên tiếp → thoát để tránh trạng thái không xác định'); app.exit(1); return; }
  toast('error', T('m.unexpected', { e: e.message }));
});
process.on('unhandledRejection', e => { log.error('unhandledRejection', e instanceof Error ? e : { reason: String(e) }); toast('error', T('m.unexpected', { e: e && e.message ? e.message : e })); });
process.on('exit', () => cursor.exitGuard());

app.whenReady().then(async () => {
  log.info('khởi động', { version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, platform: process.platform });
  cursor.recoverIfDirty();
  // Dọn file media mồ côi (sót lại khi app sập giữa chừng hoặc file đang bị khoá lúc đổi nền). Bỏ qua nếu cấu hình không đáng tin.
  const swept = mediaLib.sweepOrphans({ dir: mediaDir, cfg, log, skip: loaded.note ? 'cấu hình không đọc được / bị hỏng' : null });
  if (swept.skipped) log.warn('Bỏ qua dọn media: ' + swept.skipped); else if (swept.removed) log.info('Đã dọn media mồ côi', swept);
  if (!loaded.note) persist(); // ghi lại cấu hình dạng mới (tên file) ngay lần chạy đầu sau khi nâng cấp
  createTray();
  if (!(startedHidden && tray)) openStudio(); // chỉ ẩn khi chắc chắn có icon khay để mở lại
  if (loaded.note) {
    toast('warn', loaded.note.kind === 'corrupt'
      ? T('m.cfgCorrupt', { p: loaded.note.backup })
      : T('m.cfgUnreadable', { e: loaded.note.error }));
  }
  native.start().catch(e => { status.native = { ok: false, detail: e.message }; pushStatus(); log.warn('helper chưa sẵn sàng: ' + e.message); });
  if (cfg.app.startWithWindows) syncLogin(false);
  if (startedHidden) startWallpaperWhenShellReady(); else if (cfg.wallpaper.enabled) wp.start();
  if (cfg.cursor.system) cursor.apply(cfg.cursor);
  if (cfg.taskbar.effect !== 'normal') applyTaskbar();
  syncAutoHide();
  if (cfg.taskbar.battery.enabled) applyBattery();
  ['lock-screen', 'suspend'].forEach(ev => powerMonitor.on(ev, () => { sysPaused = true; applyPause(); }));   // khoá máy / ngủ → dừng giải mã video
  ['unlock-screen', 'resume'].forEach(ev => powerMonitor.on(ev, () => { sysPaused = false; applyPause(); }));
  ['on-battery', 'on-ac'].forEach(ev => powerMonitor.on(ev, () => applyPause()));   // rút/cắm sạc
  syncWatch();
  setInterval(rotate, 15000);
  applyPause(); // áp dụng ngay từ đầu (đang dùng pin lúc khởi động thì nền mở ra đã ở trạng thái dừng)
  let t;
  ['display-added', 'display-removed', 'display-metrics-changed'].forEach(ev =>
    screen.on(ev, () => { clearTimeout(t); t = setTimeout(() => wp.reconcile(), 800); }));
});
app.on('second-instance', (_e, argv) => { if (!argv.includes('--hidden')) openStudio(); }); // bản chạy ẩn thứ hai không được bật cửa sổ
app.on('window-all-closed', () => {});
app.on('before-quit', e => {
  quitting = true;
  if (cleaned) return;
  e.preventDefault(); cleaned = true;
  flush();
  if (watcher) watcher.stop();
  try { if (battery) battery.stop(); } catch (err) { log.warn('battery: ' + err.message); }
  try { taskbar.shutdownSync(); } catch (err) { log.warn('Không trả lại được thanh tác vụ: ' + err.message); }
  Promise.race([wp.stop().then(() => cursor.shutdown()), sleep(4000)])
    .catch(err => log.error('shutdown', err))
    .finally(() => { native.stop(); cursor.exitGuard(); app.quit(); });
});
