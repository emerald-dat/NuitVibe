// Báo vị trí khay hệ thống và giữ thanh pin nằm trên taskbar. Tham số: <pid app> <hwnd thanh pin>.
using System; using System.Collections.Generic; using System.Reflection; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
static class Probe {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public int Flags; }
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string w);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, int f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MONITORINFO i);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  static string busy = "[]", uia = "";
  static object Get(object o, string p) { return o.GetType().GetProperty(p).GetValue(o, null); }
  // Vùng đã có nút trên taskbar (UI Automation, nạp bằng reflection). Lỗi thì giữ danh sách cũ.
  static void Scan(IntPtr tb, int left, int limit) {
    try {
      const string tail = ", Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35";
      var client = Assembly.Load("UIAutomationClient" + tail); var types = Assembly.Load("UIAutomationTypes" + tail);
      var ae = client.GetType("System.Windows.Automation.AutomationElement");
      var all = client.GetType("System.Windows.Automation.Condition").GetField("TrueCondition").GetValue(null);
      var scope = Enum.Parse(types.GetType("System.Windows.Automation.TreeScope"), "Descendants");
      var list = new List<string>(); var roots = new List<IntPtr> { tb };
      for (var h0 = FindWindowEx(tb, IntPtr.Zero, "Windows.UI.Composition.DesktopWindowContentBridge", null); h0 != IntPtr.Zero; h0 = FindWindowEx(tb, h0, "Windows.UI.Composition.DesktopWindowContentBridge", null)) roots.Add(h0);
      foreach (var hwnd in roots)
      foreach (var e in (System.Collections.IEnumerable)ae.GetMethod("FindAll").Invoke(ae.GetMethod("FromHandle").Invoke(null, new object[] { hwnd }), new[] { scope, all })) {
        var r = Get(Get(e, "Current"), "BoundingRectangle");
        double x = (double)Get(r, "X"), w = (double)Get(r, "Width"), h = (double)Get(r, "Height");
        if (w > 0 && h > 0 && w < (limit - left) / 2 && x >= left && x + w <= limit + 1) list.Add("[" + (int)x + "," + (int)(x + w) + "]");
      }
      busy = "[" + string.Join(",", list.ToArray()) + "]"; uia = "ok " + list.Count;
    } catch (Exception ex) { var m = (ex.InnerException ?? ex).Message; uia = m.Replace("\\", "/").Replace("\"", " ").Replace("\r", " ").Replace("\n", " "); }
  }
  static void Main(string[] args) {
    SetProcessDPIAware();
    var parent = Process.GetProcessById(int.Parse(args[0]));
    var bar = new IntPtr((long)uint.Parse(args[1]));
    string last = ""; int tick = 0;
    while (!parent.HasExited) {
      var tb = FindWindowEx(IntPtr.Zero, IntPtr.Zero, "Shell_TrayWnd", null);
      var tray = FindWindowEx(tb, IntPtr.Zero, "TrayNotifyWnd", null);
      RECT t, n;
      if (tb != IntPtr.Zero && tray != IntPtr.Zero && GetWindowRect(tb, out t) && GetWindowRect(tray, out n)) {
        var mi = new MONITORINFO(); mi.Size = Marshal.SizeOf(typeof(MONITORINFO));
        var mon = MonitorFromWindow(tb, 2); GetMonitorInfo(mon, ref mi);
        bool show = IsWindowVisible(tb) && Math.Min(t.B, mi.Monitor.B) - t.T >= (t.B - t.T) / 2; // tự ẩn
        var fg = GetForegroundWindow(); var name = new StringBuilder(128); GetClassName(fg, name, 128);
        var c = name.ToString(); RECT f;
        if (c != "Progman" && c != "WorkerW" && c != "Shell_TrayWnd" && c != "Windows.UI.Core.CoreWindow" && c != "XamlExplorerHostIslandWindow"
            && MonitorFromWindow(fg, 2) == mon && GetWindowRect(fg, out f)
            && f.L <= mi.Monitor.L && f.T <= mi.Monitor.T && f.R >= mi.Monitor.R && f.B >= mi.Monitor.B) show = false; // toàn màn hình
        if (show) // chỉ nâng lên khi taskbar đang đè thanh pin
          for (var w = GetWindow(bar, 3); w != IntPtr.Zero; w = GetWindow(w, 3))
            if (w == tb) { SetWindowPos(bar, new IntPtr(-1), 0, 0, 0, 0, 0x13); break; }
        if (show && tick++ % 7 == 0) Scan(tb, t.L, n.L);
        var line = "{\"x\":" + t.L + ",\"uia\":\"" + uia + "\",\"busy\":" + busy + ",\"l\":" + n.L + ",\"t\":" + t.T + ",\"b\":" + t.B + ",\"show\":" + (show ? "true" : "false") + "}";
        if (line != last) { Console.WriteLine(line); Console.Out.Flush(); last = line; }
      }
      Thread.Sleep(300);
    }
  }
}
