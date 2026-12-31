const { t: T } = require('../renderer/i18n.js');
// Quản lý con trỏ hệ thống: tuần tự hoá thao tác, đánh dấu "bẩn" trước khi đổi, luôn có đường khôi phục.
const fs = require('fs'), path = require('path');
const { pngToCur } = require('./cur');
const { AppError } = require('./errors');

const ROLES = ['arrow', 'hand'];
const isAlive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

class CursorManager {
  constructor({ native, log, dir, nativeImage, onState, onFail }) {
    Object.assign(this, { native, log, nativeImage, onState, onFail });
    this.marker = path.join(dir, 'cursor-dirty.flag');
    this.curFile = path.join(dir, 'cursor.cur');
    this.queue = Promise.resolve();
    this.state = 'off';
  }

  setState(state, detail = '') { this.state = state; this.onState({ state, detail }); }
  markerPid() { try { const m = JSON.parse(fs.readFileSync(this.marker, 'utf8')); return Number.isInteger(m.pid) ? m.pid : null; } catch { return null; } }
  dirty() { return fs.existsSync(this.marker); }
  mine() { return this.dirty() && this.markerPid() === process.pid; }                 // marker do chính tiến trình này tạo
  orphan() { if (!this.dirty()) return false; const pid = this.markerPid(); return !(pid && pid !== process.pid && isAlive(pid)); } // chủ marker đã chết
  clearMarker() { fs.rmSync(this.marker, { force: true }); }

  // Lần chạy trước bị kill/crash khi con trỏ còn đang bị đổi → khôi phục ngay khi khởi động.
  recoverIfDirty() {
    if (!this.orphan()) return false; // bản khác vẫn đang chạy thì KHÔNG đụng vào con trỏ của nó
    this.log.warn('Con trỏ chưa được khôi phục từ lần chạy trước → đang reset');
    if (this.native.resetOneShot()) { this.clearMarker(); return true; }
    return false;
  }

  apply(c) {
    this.queue = this.queue.then(() => this._apply(c)).catch(e => this.log.error('cursor queue', e));
    return this.queue;
  }

  async _apply(c) {
    if (!c.system) return this._reset(false);
    try {
      if (!c.path || !fs.existsSync(c.path)) throw new AppError('CURSOR_MISSING', T('e.cursorMissing'));
      const img = this.nativeImage.createFromPath(c.path);
      if (img.isEmpty()) throw new AppError('CURSOR_BAD', T('e.cursorBad'));
      const { width, height } = img.getSize(), k = c.size / Math.max(width, height); // giữ tỉ lệ, cạnh dài = size
      const w = Math.max(1, Math.round(width * k)), h = Math.max(1, Math.round(height * k));
      const png = img.resize({ width: w, height: h, quality: 'best' }).toPNG();
      fs.writeFileSync(this.curFile, pngToCur(png, (w - 1) * c.hx / 100, (h - 1) * c.hy / 100));
      fs.writeFileSync(this.marker, JSON.stringify({ pid: process.pid, t: Date.now() })); // đánh dấu TRƯỚC khi đổi
      await this.native.ensure();
      const r = await this.native.cursorSet(this.curFile, ROLES);
      this.setState('applied', (r.applied || []).join(', '));
    } catch (e) {
      await this._reset(true);
      this.setState('error', e.message);
      this.onFail(e);
    }
  }

  async _reset(quiet) {
    if (this.mine() || this.state === 'applied') {
      let ok = false;
      try { if (this.native.running()) { await this.native.cursorReset(); ok = true; } }
      catch (e) { this.log.warn('cursor-reset qua bridge lỗi: ' + e.message); }
      if (!ok) ok = this.native.resetOneShot();
      if (ok) this.clearMarker(); else this.log.error('KHÔNG khôi phục được con trỏ — marker được giữ lại để thử lại lần sau');
    }
    if (!quiet) this.setState('off');
  }

  reportLost(err) { // helper chết khi đang đổi con trỏ
    if (this.state !== 'applied') return;
    if (this.native.resetOneShot()) this.clearMarker();
    this.setState('error', T('e.nativeLost', { e: err.message }));
    this.onFail(err);
  }

  async shutdown() { await this.queue; await this._reset(true); this.exitGuard(); }
  exitGuard() { if (this.mine() && this.native.resetOneShot()) this.clearMarker(); }
}

module.exports = { CursorManager, ROLES };
