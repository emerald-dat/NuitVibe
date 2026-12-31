// NuitVibe screen watch: báo khi desktop bị che kín hoặc có ứng dụng/game toàn màn hình.
// In một dòng JSON mỗi khi trạng thái đổi: {"full":false,"covered":true}. Tự thoát khi tiến trình cha thoát.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public struct Box {
  public int L, T, R, B;
  public Box(int l, int t, int r, int b) { L = l; T = t; R = r; B = b; }
  public bool Covers(Box m) { return L <= m.L && T <= m.T && R >= m.R && B >= m.B; }
}
public class Win { public Box Rect; public int Monitor; public bool Zoomed, Foreground; }

public static class Rules {
  // full: game/ứng dụng toàn màn hình đang ở trước. covered: MỌI màn hình đều bị cửa sổ phóng to hoặc toàn màn hình che.
  public static void Decide(List<Win> wins, List<Box> monitors, int quns, out bool full, out bool covered) {
    full = quns == 3 || quns == 4; // D3D toàn màn hình, chế độ trình chiếu
    var hit = new bool[monitors.Count];
    foreach (var w in wins) {
      if (w.Monitor < 0 || w.Monitor >= monitors.Count) continue;
      bool all = w.Rect.Covers(monitors[w.Monitor]);
      if (all && w.Foreground) full = true;
      if (all || w.Zoomed) hit[w.Monitor] = true;
    }
    covered = monitors.Count > 0 && Array.TrueForAll(hit, x => x);
  }
}

static class ScreenWatch {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
  delegate bool EnumWin(IntPtr h, IntPtr p);
  delegate bool EnumMon(IntPtr m, IntPtr dc, IntPtr r, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWin f, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc, IntPtr clip, EnumMon f, IntPtr p);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);

  static void Sample(out bool full, out bool covered) {
    var handles = new List<IntPtr>(); var monitors = new List<Box>();
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (m, dc, r, p) => {
      var i = new MONITORINFO(); i.Size = Marshal.SizeOf(typeof(MONITORINFO));
      if (GetMonitorInfo(m, ref i)) { handles.Add(m); monitors.Add(new Box(i.Monitor.L, i.Monitor.T, i.Monitor.R, i.Monitor.B)); }
      return true;
    }, IntPtr.Zero);
    var wins = new List<Win>(); var fg = GetForegroundWindow(); var cls = new StringBuilder(64);
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      // bỏ qua lớp phủ trong suốt, tool window, cửa sổ không nhận focus
      if ((GetWindowLong(h, -20) & (0x20 | 0x80 | 0x08000000)) != 0) return true;
      int cloaked; if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true; // ở desktop ảo khác / UWP ẩn
      cls.Length = 0; GetClassName(h, cls, cls.Capacity); var c = cls.ToString();
      if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      wins.Add(new Win { Rect = new Box(r.L, r.T, r.R, r.B), Monitor = handles.IndexOf(MonitorFromWindow(h, 2)), Zoomed = IsZoomed(h), Foreground = h == fg });
      return true;
    }, IntPtr.Zero);
    int quns; if (SHQueryUserNotificationState(out quns) != 0) quns = 0;
    Rules.Decide(wins, monitors, quns, out full, out covered);
  }

  static int Main(string[] args) {
    Process parent = null;
    for (int i = 0; i + 1 < args.Length; i++) if (args[i] == "--parent") { try { parent = Process.GetProcessById(int.Parse(args[i + 1])); } catch { return 0; } }
    SetProcessDPIAware();
    string sent = null, seen = null;
    while (parent == null || !parent.HasExited) {
      bool full, covered; Sample(out full, out covered);
      string now = "{\"full\":" + (full ? "true" : "false") + ",\"covered\":" + (covered ? "true" : "false") + "}";
      if (now == seen && now != sent) { Console.WriteLine(now); Console.Out.Flush(); sent = now; } // 2 lần giống nhau mới báo (chống nhấp nháy khi Alt+Tab)
      seen = now;
      Thread.Sleep(1000);
    }
    return 0;
  }
}
