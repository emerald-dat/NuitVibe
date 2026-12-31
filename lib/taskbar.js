const legacy = require('./taskbar-legacy');
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const { AppError } = require('./errors');

function settings(c) {
  const effect = ['clear', 'blur', 'acrylic', 'opaque'].includes(c.effect) ? c.effect : 'normal';
  const rgb = /^#[0-9a-f]{6}$/i.test(c.color || '') ? c.color.slice(1) : '000000';
  const alpha = effect === 'clear' || effect === 'normal' ? 0 : effect === 'opaque' ? 255 :
    Math.max(1, Math.round(Math.min(100, Math.max(0, Number(c.opacity) || 0)) * 255 / 100));
  const radius = Number(c.blurRadius);
  const appearance = { accent: effect, color: '#' + alpha.toString(16).padStart(2, '0') + rgb,
    show_line: false, show_peek: true, blur_radius: Number.isFinite(radius) ? Math.max(0, Math.min(750, radius)) : 9 };
  return {
    desktop_appearance: appearance,
    visible_window_appearance: { ...appearance, enabled: false },
    maximized_window_appearance: { ...appearance, enabled: false },
    start_opened_appearance: { ...appearance, enabled: false },
    search_opened_appearance: { ...appearance, enabled: false },
    task_view_opened_appearance: { ...appearance, enabled: false },
    battery_saver_appearance: { ...appearance, enabled: false },
  };
}

function create(opts = {}) {
  const old = legacy.create(opts);
  const build = Number(os.release().split('.')[2]) || 0;
  if ((opts.platform || process.platform) !== 'win32' || build < 22000) return old;
  let child = null, queue = Promise.resolve(), stopped = false;
  const userData = opts.userData || require('electron').app.getPath('userData');
  const resourcesPath = opts.resourcesPath || process.resourcesPath;
  const dir = path.join(userData, 'nuitvibe-taskbar-engine');
  const configFile = path.join(dir, 'settings.json'), statusFile = path.join(dir, 'status.json');
  function write(c) { fs.writeFileSync(configFile, JSON.stringify(settings(c), null, 2), 'utf8'); }
  function prepare() {
    const src = path.join(resourcesPath, 'taskbar-engine');
    const exe = path.join(src, 'NuitVibe Taskbar.exe'), dll = path.join(src, 'ExplorerTAP.dll');
    if (!fs.existsSync(exe) || !fs.existsSync(dll)) throw new AppError('E_TASKBAR', 'NuitVibe Taskbar engine files are missing.');
    fs.mkdirSync(dir, { recursive: true });
    const stamp = 'nuitvibe-engine-2026.12.22-1', stampFile = path.join(dir, '.engine-stamp');
    if (!fs.existsSync(stampFile) || fs.readFileSync(stampFile, 'utf8').trim() !== stamp ||
        !fs.existsSync(path.join(dir, 'NuitVibe Taskbar.exe')) || !fs.existsSync(path.join(dir, 'ExplorerTAP.dll'))) {
      fs.copyFileSync(exe, path.join(dir, 'NuitVibe Taskbar.exe'));
      fs.copyFileSync(dll, path.join(dir, 'ExplorerTAP.dll'));
      fs.writeFileSync(stampFile, stamp, 'utf8');
    }
  }
  function stop() {
    if (!child) return false;
    const p = child; child = null;
    try { write({ effect: 'normal' }); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900); } catch {}
    try { p.kill(); } catch {}
    return true;
  }
  async function apply(c) {
    if (stopped) throw new AppError('E_TASKBAR', 'NuitVibe is quitting.');
    if (c.effect === 'normal') { stop(); return { running: false }; }
    if (child && child.exitCode === null && !child.killed) { write(c); return { running: true }; }
    prepare(); write(c);
    try { fs.unlinkSync(statusFile); } catch {}
    let failure = null;
    const p = spawn(path.join(dir, 'NuitVibe Taskbar.exe'), ['--engine', configFile, statusFile, String(process.pid)],
      { cwd: dir, windowsHide: true, stdio: 'ignore' });
    child = p;
    p.on('error', e => { failure = e; if (child === p) child = null; });
    p.on('exit', code => { if (child === p) child = null; if (opts.log) opts.log.warn('NuitVibe Taskbar exited: ' + code); });
    const startedAt = Date.now();
    while (Date.now() - startedAt < 45000) {
      if (failure || child !== p || p.exitCode !== null) break;
      try {
        const status = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
        if (status.ok) return { running: true };
        if (status.error || status.detail) throw new AppError('E_TASKBAR', status.error || status.detail);
      } catch (e) { if (e instanceof AppError) { try { p.kill(); } catch {} child = null; throw e; } }
      await new Promise(r => setTimeout(r, 200));
    }
    if (failure || child !== p || p.exitCode !== null) throw new AppError('E_TASKBAR', failure ? failure.message : 'NuitVibe Taskbar engine exited before applying the effect.');
    try { p.kill(); } catch {} child = null;
    throw new AppError('E_TASKBAR', 'NuitVibe Taskbar engine timed out.');
  }
  return {
    ...old,
    get running() { return !!child; },
    apply(c) { const next = queue.then(() => apply({ ...c })); queue = next.catch(() => {}); return next; },
    shutdownSync() { stopped = true; return stop(); },
  };
}
module.exports = { create, settings, params: legacy.params, parseHide: legacy.parseHide, EFFECTS: legacy.EFFECTS, STATE: legacy.STATE };
