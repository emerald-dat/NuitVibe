const { t: T } = require('../renderer/i18n.js');
// Cầu nối tới NuitVibe.exe: một tiến trình sống lâu, giao thức dòng (id\tcmd\targs → JSON mỗi dòng).
const fs = require('fs');
const EventEmitter = require('events');
const { spawn, execFileSync } = require('child_process');
const { AppError, HELPER_MESSAGES } = require('./errors');

const PROTOCOL = 2;

class Native extends EventEmitter {
  constructor(exe, log, opts = {}) {
    super();
    this.exe = exe; this.log = log;
    this.spawn = opts.spawn || spawn;
    this.exists = opts.exists || fs.existsSync;
    this.platform = opts.platform || process.platform;
    this.parentPid = opts.parentPid || process.pid;
    this.proc = null; this.ready = null; this.info = null;
    this.buf = ''; this.seq = 0; this.pending = new Map();
  }

  running() { return !!this.proc; }
  async ensure() { if (!this.proc) await this.start(); else await this.ready; }

  start() {
    if (this.proc) return this.ready;
    if (this.platform !== 'win32') return Promise.reject(new AppError('E_PLATFORM', T('e.winOnly')));
    if (!this.exists(this.exe)) return Promise.reject(new AppError('E_MISSING', T('e.nativeNotFound', { path: this.exe })));
    const p = this.spawn(this.exe, ['--serve', '--parent', String(this.parentPid)], { windowsHide: true });
    this.proc = p; this.buf = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', d => this._data(d));
    p.stderr.on('data', d => this.log.warn('helper stderr: ' + String(d).trim()));
    p.on('error', e => this._died(p, new AppError('E_SPAWN', T('e.nativeSpawn', { e: e.message }))));
    p.on('exit', code => this._died(p, new AppError('E_EXIT', T('e.nativeExit', { code }))));
    this.ready = this.call('hello', [], 5000)
      .then(r => {
        if (r.protocol !== PROTOCOL) throw new AppError('E_VERSION', T('e.nativeProto', { got: r.protocol, need: PROTOCOL }));
        this.info = r; this.emit('ready', r); return r;
      })
      .catch(e => { this.stop(); throw e; });
    return this.ready;
  }

  stop() {
    const p = this.proc;
    if (!p) return;
    this.proc = null; this.ready = null;
    this._rejectAll(new AppError('E_DOWN', T('e.nativeDown')));
    try { p.stdin.end(); } catch { /* đã đóng */ } // EOF → helper tự khôi phục con trỏ rồi thoát
    const t = setTimeout(() => { try { p.kill(); } catch { /* đã thoát */ } }, 1500);
    if (t.unref) t.unref();
  }

  call(cmd, args = [], timeout = 5000) {
    const p = this.proc;
    if (!p) return Promise.reject(new AppError('E_DOWN', T('e.nativeNotRunning')));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new AppError('E_TIMEOUT', T('e.nativeTimeout', { cmd, ms: timeout })));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      p.stdin.write([id, cmd, ...args].join('\t') + '\n', err => {
        if (err && this.pending.delete(id)) { clearTimeout(timer); reject(new AppError('E_WRITE', T('e.nativeWrite', { e: err.message }))); }
      });
    });
  }

  probe() { return this.call('probe', [], 6000); }
  attach(hwnd, r) { return this.call('attach', [hwnd, r.x, r.y, r.width, r.height], 10000); }
  detach(hwnd) { return this.call('detach', [hwnd], 3000); }
  cursorSet(file, roles) { return this.call('cursor-set', [file, roles.join(',')], 5000); }
  cursorReset() { return this.call('cursor-reset', [], 3000); }

  // Lớp bảo vệ cuối: chạy helper một lần (đồng bộ) chỉ để trả con trỏ về mặc định.
  resetOneShot() {
    if (this.platform !== 'win32' || !this.exists(this.exe)) return false;
    try { execFileSync(this.exe, ['--reset-cursor'], { timeout: 3000, windowsHide: true }); return true; }
    catch (e) { this.log.error('reset-cursor one-shot thất bại', e); return false; }
  }

  _data(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { this.log.warn('helper in ra dòng không hợp lệ: ' + line); continue; }
      if (m.event) { this.emit(m.event, m); continue; }
      const w = this.pending.get(m.id);
      if (!w) continue;
      this.pending.delete(m.id); clearTimeout(w.timer);
      if (m.ok) { w.resolve(m); continue; }
      const text = (HELPER_MESSAGES[m.code] || T('e.nativeUnknown')) + (m.win32 ? ` (Win32 ${m.win32})` : '');
      w.reject(new AppError(m.code || 'E_UNKNOWN', text, m));
    }
  }

  _rejectAll(err) {
    for (const w of this.pending.values()) { clearTimeout(w.timer); w.reject(err); }
    this.pending.clear();
  }

  _died(p, err) {
    if (this.proc !== p) return; // dừng có chủ đích
    this.proc = null; this.ready = null;
    this._rejectAll(err);
    this.log.error('helper đã chết', err);
    this.emit('died', err);
  }
}

// screen-watch.exe in một dòng JSON mỗi khi trạng thái che màn hình đổi. Chết bất thường thì chạy lại tối đa 3 lần.
function watchScreen(exe, log, onState, spawnFn = spawn) {
  let proc = null, stopped = false, restarts = 0, timer = null;
  const run = () => {
    let buf = '', gone = false;
    const died = why => {
      if (gone || stopped) return;
      gone = true; proc = null; onState({ full: false, covered: false }); // mất theo dõi thì cho nền chạy lại
      log.warn('screen-watch dừng: ' + why);
      if (restarts++ < 3) timer = setTimeout(run, 3000);
    };
    try { proc = spawnFn(exe, ['--parent', String(process.pid)], { windowsHide: true }); } catch (e) { died(e.message); return; }
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', d => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        try { const m = JSON.parse(buf.slice(0, i)); onState({ full: !!m.full, covered: !!m.covered }); } catch { /* dòng lỗi: bỏ qua */ }
      }
    });
    proc.on('error', e => died(e.message));
    proc.on('exit', c => died('mã ' + c));
  };
  run();
  return { stop() { stopped = true; clearTimeout(timer); if (proc) { try { proc.kill(); } catch { /* đã thoát */ } proc = null; } } };
}

module.exports = { Native, PROTOCOL, watchScreen };
