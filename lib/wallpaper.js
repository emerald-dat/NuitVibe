const { t: T } = require('../renderer/i18n.js');
// Quản lý nền động: máy trạng thái off → starting → running | error.
// Mọi thao tác (start/stop/restart/recover/reconcile) chạy TUẦN TỰ qua một hàng đợi để không giẫm lên nhau.
// "running" chỉ được đặt khi MỌI màn hình đã gắn thành công và media đã tải xong.
const fs = require('fs'), path = require('path');
const { BrowserWindow, screen } = require('electron');
const { AppError } = require('./errors');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hwnd = w => { const b = w.getNativeWindowHandle(); return (b.length === 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0))).toString(); };

class Wallpaper {
  constructor(o) {
    Object.assign(this, o); // native, log, preload, root, getConfig, onState, onFail
    this.wins = new Map(); this.state = 'off'; this.gen = 0; this.closing = false; this.recovering = false;
    this.paused = false; this.release = false; this.q = Promise.resolve();
    this.pendingRecover = null;  // lý do gián đoạn khi đang bật dở (starting); _start dựa vào đây để khôi phục thay vì báo lỗi
    this.epoch = 0;              // tăng mỗi khi stop()/restart(): yêu cầu khôi phục cũ không được dựng lại nền đã bị tắt
    this.recoverPromise = null; this.recoverEpoch = -1; // yêu cầu khôi phục đang chờ tới lượt (để gộp)
  }

  setState(state, detail = '') { this.state = state; this.onState({ state, detail }); }
  _run(fn) { const r = this.q.then(fn); this.q = r.catch(() => {}); return r; }
  _cancelPending() { for (const e of this.wins.values()) if (e.rej) e.rej(new AppError('CANCELLED', T('e.cancelled'))); }

  start() { return this._run(() => this._start()); }
  stop() { ++this.gen; ++this.epoch; this.pendingRecover = null; this._cancelPending(); return this._run(() => this._stop()); }
  restart() { ++this.gen; ++this.epoch; this.pendingRecover = null; this._cancelPending(); return this._run(async () => { await this._stop(); await this._start(); }); }
  recover(reason) {
    // Đang bật dở (starting): đánh dấu để _start chuyển sang khôi phục thay vì báo lỗi, và dừng chờ media ngay (khỏi đợi 15 giây).
    if (this.state === 'starting' && !this.recovering) { this.pendingRecover = reason; this._cancelPending(); }
    // Nhiều sự kiện dồn dập (Explorer + helper + cửa sổ đóng) chỉ cần MỘT lần dựng lại.
    if (this.recoverPromise && this.recoverEpoch === this.epoch) return this.recoverPromise;
    const epoch = this.recoverEpoch = this.epoch;
    const p = this.recoverPromise = this._run(() => { if (this.recoverPromise === p) this.recoverPromise = null; return this._recover(reason, epoch); });
    return p;
  }
  reconcile() { return this._run(() => this._reconcile()); }
  setPaused(p, release = false) {
    this.paused = !!p; this.release = !!release;
    for (const { win } of this.wins.values()) if (!win.isDestroyed()) win.webContents.send('wp:pause', { paused: this.paused, release: this.release });
  }

  async _start() {
    if (this.state === 'starting' || this.state === 'running') return;
    const gen = ++this.gen;
    this.pendingRecover = null;
    this.setState('starting');
    try { await this._startCore(gen); }
    catch (e) {
      if (gen !== this.gen) return; // đã bị stop/restart chen vào → _stop sẽ dọn
      if (this.pendingRecover) { // bị Explorer/helper làm gián đoạn: lần khôi phục đã nằm sẵn trong hàng đợi, KHÔNG báo lỗi (báo lỗi sẽ làm tắt nền trong cấu hình)
        this.log.warn(`Bật nền bị gián đoạn (${this.pendingRecover}): ${e.message}`);
        this.setState('starting', T('e.recovering')); return;
      }
      this.log.error('Bật nền thất bại', e);
      await this._teardown(); this.setState('error', e.message); this.onFail(e);
    }
  }

  async _stop() { ++this.gen; this.pendingRecover = null; await this._teardown(); this.setState('off'); }

  async _startCore(gen) {
    const c = this.getConfig().wallpaper;
    if (!c.path || !fs.existsSync(c.path)) throw new AppError('NO_MEDIA', T('e.noMedia'));
    await this._teardown();
    await this.native.ensure();
    const probe = await this.native.probe();
    await Promise.all(screen.getAllDisplays().map(d => this._open(d)));
    if (gen !== this.gen) { await this._teardown(); return; }
    this.setState('running', probe.mode === 'progman-child' ? 'Windows 11 24H2+' : T('e.modeClassic'));
  }

  async _open(d) {
    const win = new BrowserWindow({
      ...d.bounds, frame: false, thickFrame: false, hasShadow: false, roundedCorners: false, transparent: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      show: false, skipTaskbar: true, focusable: false, resizable: false, movable: false, backgroundColor: '#000000',
      webPreferences: { preload: this.preload, sandbox: true, contextIsolation: true, backgroundThrottling: false },
    });
    const e = { win, display: d };
    e.ready = new Promise((res, rej) => { e.res = res; e.rej = rej; });
    e.ready.catch(() => {});
    this.wins.set(d.id, e);
    win.on('closed', () => this._closed(d.id, win));
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', ev => ev.preventDefault());
    await win.loadFile(path.join(this.root, 'renderer', 'wallpaper.html'));
    if (this.paused) win.webContents.send('wp:pause', { paused: true, release: this.release });
    win.showInactive();
    await this._attach(e);
    this.log.info('nền đã gắn', { id: d.id, scale: d.scaleFactor, dip: d.bounds, win: win.getBounds(), content: win.getContentBounds() });
    let timer;
    await Promise.race([e.ready, new Promise((_, rej) => { timer = setTimeout(() => rej(new AppError('MEDIA_TIMEOUT', T('e.mediaTimeout'))), 15000); })])
      .finally(() => clearTimeout(timer));
  }

  _attach(e) {
    const r = screen.dipToScreenRect(null, e.display.bounds); // DIP → pixel vật lý; helper còn "snap" vào đúng monitor
    return this.native.attach(hwnd(e.win), r);
  }

  async _teardown() {
    this.closing = true;
    for (const { win } of this.wins.values()) {
      if (win.isDestroyed()) continue;
      try { await this.native.detach(hwnd(win)); } catch { /* helper có thể đã chết */ }
      win.destroy();
    }
    this.wins.clear(); this.closing = false;
  }

  _closed(id, win) {
    const e = this.wins.get(id);
    if (!e || e.win !== win) return;
    this.wins.delete(id);
    if (this.closing || this.recovering) return;
    if (e.rej) e.rej(new AppError('E_CLOSED', T('e.winClosed'))); // đang chờ media thì dừng chờ ngay
    if (this.state === 'running' || this.state === 'starting') this.recover(T('e.closedUnexpected'));
  }

  onRenderer(wcId, msg) {
    const e = [...this.wins.values()].find(x => !x.win.isDestroyed() && x.win.webContents.id === wcId);
    if (!e || !msg) return;
    if (msg.type === 'ready') e.res();
    else if (msg.type === 'error') {
      const err = new AppError('MEDIA_ERROR', String(msg.message || T('e.mediaUnknown')));
      e.rej(err);
      if (this.state === 'running') this._fail(err);
    }
  }

  _fail(err) {
    return this._run(async () => { ++this.gen; await this._teardown(); this.setState('error', err.message); this.onFail(err); });
  }

  // Explorer khởi động lại / helper chết / cửa sổ nền biến mất — kể cả khi đang bật dở (starting): dựng lại tối đa 3 lần rồi báo lỗi thật.
  async _recover(reason, epoch = this.epoch) {
    if (epoch !== this.epoch) return; // stop()/restart() đã chen vào sau yêu cầu này → để chúng quyết định
    if (this.recovering || (this.state !== 'running' && this.state !== 'starting')) return; // 'starting' = bật dở bị gián đoạn
    this.pendingRecover = null;
    this.recovering = true;
    const gen = ++this.gen;
    this.log.warn('Khôi phục nền: ' + reason);
    this.setState('starting', T('e.recovering'));
    let last;
    for (let i = 0; i < 3 && gen === this.gen; i++) {
      await sleep(1000 * 2 ** i);
      if (gen !== this.gen) break;
      try { await this._startCore(gen); this.recovering = false; return; }
      catch (e) { last = e; this.log.warn(`Khôi phục lần ${i + 1} thất bại: ${e.message}`); }
    }
    this.recovering = false;
    if (gen !== this.gen) return;
    await this._teardown();
    const err = last || new AppError('E_RECOVER', reason);
    this.setState('error', T('e.recoverFail', { e: err.message })); this.onFail(err);
  }

  // Cắm/rút màn hình hoặc đổi DPI: gắn lại cửa sổ sẵn có, thêm/bớt cửa sổ cho đủ màn hình.
  async _reconcile() {
    if (this.state !== 'running') return;
    try {
      const ds = screen.getAllDisplays(), ids = new Set(ds.map(d => d.id));
      for (const [id, e] of [...this.wins]) if (!ids.has(id)) { this.wins.delete(id); try { await this.native.detach(hwnd(e.win)); } catch { /* bỏ qua */ } e.win.destroy(); }
      for (const d of ds) {
        const e = this.wins.get(d.id);
        if (e) { e.display = d; await this._attach(e); } else await this._open(d);
      }
    } catch (err) { await this._recover(T('e.reconcileFail', { e: err.message })); }
  }
}

module.exports = { Wallpaper };
