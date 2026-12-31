const { t: T } = require('../renderer/i18n.js');
// Hiệu ứng thanh tác vụ Windows (kiểu TranslucentTB): Clear / Blur / Acrylic / Opaque.
// Dùng SetWindowCompositionAttribute (user32) qua một tiến trình PowerShell chạy nền. Explorer hay vẽ lại thanh tác vụ
// nên tiến trình này áp lại hiệu ứng liên tục; thông số được đọc từ một file nhỏ nên đổi hiệu ứng không phải khởi động lại.
// Tiến trình tự trả thanh tác vụ về mặc định và tự thoát khi ứng dụng chính không còn chạy.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { AppError } = require('./errors');

const EFFECTS = ['normal', 'clear', 'blur', 'acrylic', 'opaque'];
// Giá trị AccentState của Windows: 0 tắt, 1 đục (gradient), 2 trong suốt, 3 mờ, 4 acrylic
const STATE = { normal: 0, clear: 2, blur: 3, acrylic: 4, opaque: 1 };

// → { state, abgr } : abgr là màu dạng 0xAABBGGRR mà Windows yêu cầu.
function params({ effect, color, opacity }) {
  const state = STATE[effect] ?? 0;
  if (state === 0 || effect === 'clear') return { state, abgr: 0 };
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || '') || [0, '00', '00', '00'];
  const [r, g, b] = [m[1], m[2], m[3]].map(h => parseInt(h, 16));
  let a = effect === 'opaque' ? 255 : Math.round((Math.min(100, Math.max(0, Number(opacity) || 0)) / 100) * 255);
  if (effect === 'blur' || effect === 'acrylic') a = Math.max(a, 1); // alpha 0 làm Windows bỏ qua hiệu ứng
  return { state, abgr: (((a << 24) | (b << 16) | (g << 8) | r) >>> 0) };
}

const CS = `
using System; using System.Runtime.InteropServices;
public static class TBX {
  [StructLayout(LayoutKind.Sequential)] struct ACCENT { public int State; public int Flags; public uint Color; public int Anim; }
  [StructLayout(LayoutKind.Sequential)] struct WCAD { public int Attr; public IntPtr Data; public IntPtr Size; }
  [DllImport("user32.dll")] static extern int SetWindowCompositionAttribute(IntPtr h, ref WCAD d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr after, string cls, string title);
  static bool Set(IntPtr h, int state, uint color) {
    ACCENT a = new ACCENT(); a.State = state; a.Flags = state == 0 ? 0 : 2; a.Color = color; a.Anim = 0;
    int sz = Marshal.SizeOf(typeof(ACCENT)); IntPtr p = Marshal.AllocHGlobal(sz);
    try { Marshal.StructureToPtr(a, p, false); WCAD d = new WCAD(); d.Attr = 19; d.Data = p; d.Size = (IntPtr)sz; return SetWindowCompositionAttribute(h, ref d) != 0; }
    finally { Marshal.FreeHGlobal(p); }
  }
  // Trả số cửa sổ thanh tác vụ đã áp dụng được; -1 nếu không tìm thấy thanh tác vụ nào.
  public static int Apply(int state, uint color) {
    int found = 0, ok = 0;
    IntPtr h = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Shell_TrayWnd", null);
    if (h != IntPtr.Zero) { found++; if (Set(h, state, color)) ok++; }
    h = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Shell_SecondaryTrayWnd", null);
    while (h != IntPtr.Zero) { found++; if (Set(h, state, color)) ok++; h = FindWindowEx(IntPtr.Zero, h, "Shell_SecondaryTrayWnd", null); }
    return found == 0 ? -1 : ok;
  }
}`;

const LOOP = (cfgFile, parentPid) => `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
${CS}
'@
$cfg='${cfgFile.replace(/'/g, "''")}'; $parent=${parentPid|0}; $first=$true; $zero=0
while($true){
  try{
    if(-not (Get-Process -Id $parent -ErrorAction SilentlyContinue)){ [void][TBX]::Apply(0,0); break }
    $p=[IO.File]::ReadAllText($cfg).Trim().Split(',')
    $n=[TBX]::Apply([int]$p[0],[uint32]$p[1])
    if($n -gt 0){ $zero=0; if($first){ [Console]::Out.WriteLine('READY '+$n); [Console]::Out.Flush(); $first=$false } }
    elseif($n -eq 0){ $zero++; if($first -and $zero -ge 5){ [Console]::Out.WriteLine('ERR REJECTED'); [Console]::Out.Flush(); exit 2 } }
  }catch{ if($first){ [Console]::Out.WriteLine('ERR '+$_.Exception.Message); [Console]::Out.Flush(); exit 2 } }
  Start-Sleep -Milliseconds 400
}
`;
const RESET = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
${CS}
'@
[void][TBX]::Apply(0,0)
`;

// Tự động ẩn thanh tác vụ (cài đặt của Windows). Windows 11 chỉ cho phép khi thanh tác vụ ở dưới cùng (edge = 3).
const HIDE_CS = `
using System; using System.Runtime.InteropServices; using System.Threading;
public static class TBH {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] struct APPBARDATA { public int cbSize; public IntPtr hWnd; public uint msg; public uint edge; public RECT rc; public IntPtr lParam; }
  [DllImport("shell32.dll")] static extern UIntPtr SHAppBarMessage(uint m, ref APPBARDATA d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string c, string t);
  static APPBARDATA New(IntPtr h) { APPBARDATA d = new APPBARDATA(); d.cbSize = Marshal.SizeOf(typeof(APPBARDATA)); d.hWnd = h; return d; }
  static int State(IntPtr h) { APPBARDATA d = New(h); return unchecked((int)SHAppBarMessage(4, ref d).ToUInt32()); }
  // mode: 0 đọc, 1 bật tự động ẩn, 2 tắt. Trả "trạng thái;cạnh" (cạnh: 0 trái, 1 trên, 2 phải, 3 dưới); "-1;-1" nếu không có thanh tác vụ.
  public static string Run(int mode) {
    IntPtr h = FindWindow("Shell_TrayWnd", null);
    if (h == IntPtr.Zero) return "-1;-1";
    APPBARDATA pos = New(h); SHAppBarMessage(5, ref pos); int edge = (int)pos.edge;
    int cur = State(h);
    if (mode != 0) {
      int next = mode == 1 ? (cur | 1) : (cur & ~1);
      if (next != cur) { APPBARDATA d = New(h); d.lParam = (IntPtr)next; SHAppBarMessage(10, ref d); Thread.Sleep(400); cur = State(h); }
    }
    return cur + ";" + edge;
  }
}`;
const hideScript = mode => `$ErrorActionPreference='Stop'\nAdd-Type -TypeDefinition @'\n${HIDE_CS}\n'@\n[Console]::Out.WriteLine('TBH=' + [TBH]::Run(${mode}))\n`;
const encode = s => Buffer.from(s, 'utf16le').toString('base64');
const psExe = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const PS_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'];

function parseHide(out) {
  const m = /TBH=(-?\d+);(-?\d+)/.exec(String(out || ''));
  if (!m) throw new AppError('E_TASKBAR', T('e.tbRead'));
  const state = Number(m[1]), edge = Number(m[2]);
  if (state === -1) throw new AppError('E_NOTASKBAR', T('e.tbNone'));
  return { autoHide: !!(state & 1), edge };
}

function create(opts = {}) {
  const platform = opts.platform || process.platform, log = opts.log, sp = opts.spawn || spawn, execSync = opts.execFileSync || execFileSync;
  const pid = opts.pid || process.pid, cfgFile = opts.file || path.join(opts.dir || os.tmpdir(), `nuitvibe-taskbar-${pid}.txt`);
  const sleep = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  let proc = null, starting = null;
  const need = () => { if (platform !== 'win32') throw new AppError('E_PLATFORM', T('e.winOnly')); };
  const write = p => { const tmp = cfgFile + '.tmp'; fs.writeFileSync(tmp, `${p.state},${p.abgr}`); fs.renameSync(tmp, cfgFile); };

  function startLoop(timeout) {
    return new Promise((resolve, reject) => {
      let err = '', done = false, buf = '';
      const p = sp(psExe(), [...PS_ARGS, encode(LOOP(cfgFile, pid))], { windowsHide: true });
      const finish = (fn, v) => { if (done) return; done = true; clearTimeout(t); fn(v); };
      const t = setTimeout(() => { try { p.kill(); } catch { /* đã thoát */ } proc = null; finish(reject, new AppError('E_NOTASKBAR', T('e.tbNone'))); }, timeout);
      p.stdout.setEncoding('utf8');
      p.stdout.on('data', d => {
        buf += d;
        if (/READY \d+/.test(buf)) finish(resolve, p);
        const m = /ERR ([^\r\n]*)/.exec(buf); if (m) { try { p.kill(); } catch { /* đã thoát */ } proc = null; finish(reject, new AppError('E_TASKBAR', m[1] === 'REJECTED' ? T('e.tbRejected') : m[1])); }
      });
      p.stderr.on('data', d => { err += d; });
      p.on('error', e => { proc = null; finish(reject, new AppError('E_TASKBAR', T('e.psRun', { e: e.message }))); });
      p.on('exit', code => {
        if (proc === p) proc = null;
        if (!done) { if (log) log.warn('taskbar powershell: ' + err.trim().slice(0, 400)); finish(reject, new AppError('E_TASKBAR', T('e.psRestricted'))); }
      });
      proc = p;
    });
  }

  // Chạy PowerShell một lần (đọc/đặt tự động ẩn) và trả stdout.
  const runOnce = (script, timeout = 15000) => new Promise((resolve, reject) => {
    try { need(); } catch (e) { return reject(e); }
    let out = '', err = '', done = false;
    const p = sp(psExe(), [...PS_ARGS, encode(script)], { windowsHide: true });
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(t); fn(v); };
    const t = setTimeout(() => { try { p.kill(); } catch { /* đã thoát */ } finish(reject, new AppError('E_TASKBAR', T('e.psTimeout'))); }, timeout);
    p.stdout.setEncoding('utf8'); p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('error', e => finish(reject, new AppError('E_TASKBAR', T('e.psRun', { e: e.message }))));
    p.on('exit', code => { if (code !== 0) { if (log) log.warn('taskbar hide powershell: ' + err.trim().slice(0, 400)); finish(reject, new AppError('E_TASKBAR', T('e.psRestricted'))); } else finish(resolve, out); });
  });

  return {
    params,
    // { autoHide, edge } theo trạng thái thật của Windows.
    async getAutoHide() { return parseHide(await runOnce(hideScript(0))); },
    // Đặt tự động ẩn; đọc lại để chắc chắn đã áp dụng. Ném lỗi có giải thích nếu thanh tác vụ không ở dưới cùng.
    async setAutoHide(on) {
      const before = parseHide(await runOnce(hideScript(0)));
      if (before.autoHide === !!on) return before;
      if (on && before.edge !== 3) throw new AppError('E_EDGE', T('e.tbEdge'));
      const after = parseHide(await runOnce(hideScript(on ? 1 : 2)));
      if (after.autoHide !== !!on) throw new AppError('E_TASKBAR', T('e.tbNoChange'));
      return after;
    },
    get running() { return !!proc; },
    // Áp dụng hiệu ứng. "normal": trả về mặc định rồi dừng tiến trình nền. Không đụng tới hệ thống nếu chưa từng bật hiệu ứng.
    async apply(c) {
      need();
      const p = params(c);
      if (c.effect === 'normal' || p.state === 0) {
        if (!proc) return { running: false };
        write(p); await sleep(900);
        try { proc.kill(); } catch { /* đã thoát */ } proc = null;
        return { running: false };
      }
      write(p);
      if (proc) return { running: true };
      if (!starting) starting = startLoop(c.timeout || 20000).finally(() => { starting = null; });
      await starting;
      return { running: true };
    },
    // Khi thoát ứng dụng: dừng tiến trình nền và trả thanh tác vụ về mặc định (chặn có giới hạn thời gian).
    shutdownSync() {
      if (!proc) return false;
      try { proc.kill(); } catch { /* đã thoát */ }
      proc = null;
      try { need(); execSync(psExe(), [...PS_ARGS, encode(RESET)], { windowsHide: true, timeout: 8000 }); } finally { try { fs.unlinkSync(cfgFile); } catch { /* không có */ } }
      return true;
    },
  };
}

module.exports = { create, params, parseHide, EFFECTS, STATE, LOOP, RESET };
