const { app, shell, Menu, Notification } = require('electron');
const fs = require('fs'), path = require('path');
const icon = require('./icon');
const bar = require('./bar');
const btIds = new Set();
const ORDER = ['headset', 'mouse', 'keyboard', 'gamepad', 'unknown'];
const core = './core/main/';
let save = null, bt = null, btList = [], btInfo = {}, psList = [], psReport = null, psBusy = null, psTimer = null, running = false, opts, emit, lang, generation = 0, polling = false, timer = null;
const devices = new Map(), warned = new Set();
let poller, store, system, hid, usb, detect;

function load() {
  if (poller) return;
  store = require(core + 'store');
  poller = require(core + 'poller');
  system = require(core + 'system-batteries');
  hid = require(core + 'hid/hid-client');
  usb = require(core + 'usb-watch');
  detect = require(core + 'hid/drivers').detectDriver;
}

const FRESH_MS = 15 * 60 * 1000;
// Loại thiết bị và thang pin do người dùng chọn, lưu theo tên.
function adjust(d) {
  const o = (opts.overrides || {})[d.name] || {};
  return { ...d, type: o.type || d.type, capacity: d.capacity };
}
const BT_SCAN = () => path.join(process.resourcesPath || '', 'native', 'win32-x64', 'bt-scan.exe');
// Đường đọc thứ ba: PowerShell. Chạy khi bấm quét, và định kỳ nếu bộ quét .exe không thấy gì.
function psScan() {
  if (psBusy) return psBusy;
  const script = path.join(process.resourcesPath || '', 'native', 'win32-x64', 'scan.ps1');
  psBusy = new Promise(done => require('child_process').execFile('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
    { windowsHide: true, timeout: 45000, maxBuffer: 1 << 20 }, (err, out, stderr) => {
      try { done(JSON.parse(String(out).trim().split(/\r?\n/).pop())); }
      catch { done({ ok: false, error: String((err && err.message) || stderr || 'không có kết quả').slice(0, 300) }); }
    })).then(r => {
    psBusy = null;
    if (!running) return r;
    psReport = r;
    psList = r.ok ? r.paired.filter(d => d.connected && d.capacity != null) : [];
    render(); emit(list());
    return r;
  });
  return psBusy;
}

const exeOk = () => !!(bt && btInfo.lines && !btInfo.debug?.error);
async function scan() {
  if (!running) return { error: 'off' };
  await discover();
  const fallback = exeOk() ? null : await psScan();
  const usb = await hid.enumerate().catch(() => []);
  return { source: fallback ? 'PowerShell' : 'bt-scan.exe', paired: fallback ? fallback.paired || [] : btInfo.debug.bt,
    problem: fallback ? [btInfo.error || btInfo.debug?.error || (btInfo.exe ? 'bt-scan.exe không phản hồi' : 'thiếu bt-scan.exe'), fallback.error].filter(Boolean).join('; ') : null,
    usb: usb.filter(d => !d.expanded && detect(d)).length, bar: bar.info(), shown: list() };
}

function startBt() {
  btInfo = { exe: fs.existsSync(BT_SCAN()), lines: 0 };
  if (!btInfo.exe) return;
  const p = bt = require('child_process').spawn(BT_SCAN(), [String(process.pid)], { windowsHide: true });
  let buf = '';
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', c => {
    const lines = (buf + c).split(/\r?\n/); buf = lines.pop();
    for (const l of lines) try { const o = JSON.parse(l); btList = o.devices; btInfo.debug = o.debug; btInfo.lines++; if (exeOk()) psList = []; if (running) { render(); emit(list()); } } catch (e) { console.warn('bt-scan:', e.message); }
  });
  p.stderr.on('data', c => { btInfo.stderr = String(c).slice(0, 500); });
  p.on('error', e => { btInfo.error = e.message; });
  p.on('exit', code => { btInfo.exit = code; if (bt === p) { bt = null; btList = []; } });
}
// Chỉ thiết bị đang kết nối và có số pin thật; trùng tên thì lấy một.
function collect() {
  const byName = new Map();
  for (const d of devices.values())
    if (!d.offline && d.capacity != null && Date.now() - d.readAt < FRESH_MS) byName.set(d.name, d);
  for (const d of [...btList, ...psList])
    if (!byName.has(d.name)) byName.set(d.name, { id: 'btx:' + d.mac, name: d.name, capacity: d.capacity, bt: true, charging: false });
  return [...byName.values()].map(adjust).sort((a, b) => ORDER.indexOf(icon.typeOf(a)) - ORDER.indexOf(icon.typeOf(b)));
}
const label = d => `${d.name}: ${d.capacity}%${d.charging ? (lang === 'en' ? ' (charging)' : ' (đang sạc)') : ''}`;
// Dữ liệu hiển thị, dùng cho cả thanh trên taskbar và khung xem trước.
function list() {
  if (!running) return [];
  return collect().map(d => {
    const low = !d.charging && d.capacity <= opts.threshold;
    return { id: d.id, name: d.name, kind: icon.kindOf(d), capacity: d.capacity, charging: !!d.charging, bt: !!d.bt,
      low, color: low ? opts.lowColor : opts.color, label: label(d) };
  });
}

const actions = () => [
  { label: lang === 'en' ? 'Scan again' : 'Quét lại', click: () => discover() },
  { label: lang === 'en' ? 'Save battery diagnostics' : 'Lưu chẩn đoán pin', click: () => diagnose() },
];

function render() {
  const shown = list();
  for (const d of shown) {
    if (!d.low) warned.delete(d.id);
    else if (!warned.has(d.id) && Notification.isSupported()) { warned.add(d.id); new Notification({ title: 'NuitVibe', body: d.label }).show(); }
  }
  bar.update(shown, { pos: opts.pos, size: opts.size, style: opts.style, save,
    menu: () => Menu.buildFromTemplate([...shown.map(d => ({ label: d.label, enabled: false })), { type: 'separator' }, ...actions()]) });
}

// Ghi driver, mã USB và số đọc được, để đối chiếu khi phần trăm sai.
async function diagnose() {
  const usbList = await hid.enumerate({ fresh: true }).catch(() => []);
  const file = path.join(app.getPath('desktop'), 'nuitvibe-battery.json');
  const usbReadings = [];
  for (const d of usbList) if (!d.expanded && detect(d)) usbReadings.push({ id: d.id, driver: detect(d).id,
    reading: await hid.readBattery(detect(d).id, d).catch(e => ({ error: e.message })) });
  const windowsSelfTest = await system.selfTest().catch(e => ({ ok: false, error: e.message }));
  fs.writeFileSync(file, JSON.stringify({
    saved: store.getDevices(), windows: system.list(), bluetooth: { ...btInfo, devices: btList }, windowsSelfTest, usbReadings, taskbar: bar.info(), shown: list(), powershell: psReport,
    usb: usbList.map(d => ({ vid: d.vendorId.toString(16), pid: d.productId.toString(16), product: d.product, driver: detect(d) && detect(d).id })),
  }, (k, v) => (k === 'history' || k === 'serialNumber' ? undefined : v), 2));
  shell.showItemInFolder(file);
}

function update(s) {
  if (!running || s.hidden) return;
  const r = s.lastReading;
  const d = { id: s.id, name: s.customName || s.product || 'Device', capacity: r ? r.capacity : null,
    charging: !!(r && r.charging), bt: /^(bt|ble):/.test(s.id) || btIds.has(s.id), offline: s.online === false, type: s.customIcon || s.deviceType || (s.driverId === 'kysona' ? 'mouse' : undefined), readAt: s.lastReadingAt || 0 };
  devices.set(s.id, d);
  render(); emit(list());
}

// Tự thêm thiết bị được nhận diện (Windows hoặc có driver HID).
async function discover() {
  const mine = generation;
  try {
    const [usbList, winList] = await Promise.all([hid.enumerate({ fresh: true }).catch(e => { console.warn('hid:', e.message); return []; }), system.scan()]);
    if (mine !== generation) return;
    // HID qua Bluetooth (cổ điển 1124, LE 1812) để chọn đúng icon.
    for (const d of usbList) if ((d.channels || []).some(c => /00001124-0000|00001812-0000|bthenum|bthle/i.test(c.path || ''))) btIds.add(d.id);
    const found = [
      ...winList.map(d => ({ id: d.id, driverId: 'system', product: d.name, deviceType: d.type })),
      ...usbList.filter(d => !d.expanded && detect(d)).map(d => ({ id: d.id, driverId: detect(d).id,
        product: d.product, manufacturer: d.manufacturer, deviceType: d.deviceType })),
    ].filter(d => !poller.isClaimed(d));
    for (const { id, ...info } of found) store.upsertDevice(id, { ...info, profile: null, hidden: false });
    if (found.length || !polling) { polling = true; poller.restart(update); }
  } catch (e) { console.error('battery discover:', e); }
}

function start(options, onChange, language, persist) {
  opts = options; emit = onChange; lang = language; save = persist;
  if (running) { render(); return emit(list()); }
  load(); running = true; generation++;
  render();
  poller.setCardsChangedHandler(id => { if (id && running) { devices.delete(id); render(); emit(list()); } });
  usb.start(() => poller.onUsbChange());
  startBt();
  // PowerShell chỉ chạy khi bộ quét .exe hỏng.
  psTimer = setInterval(() => { if (!exeOk()) psScan(); }, 30000);
  discover();
  timer = setInterval(() => { discover(); render(); emit(list()); }, 60000);
}

function stop() {
  if (!running) return;
  running = false; generation++; polling = false; clearInterval(timer);
  poller.stop(); system.stopWatching(); usb.stop(); hid.stop();
  if (bt) bt.kill();
  bt = null; btList = [];
  clearInterval(psTimer); psList = []; psReport = null;
  bar.destroy(); devices.clear(); warned.clear(); btIds.clear(); emit([]);
}
module.exports = { scan, start, stop, list };
