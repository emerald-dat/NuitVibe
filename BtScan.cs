// Đọc pin Bluetooth: duyệt mọi thiết bị đang có, ghép nút có pin với nút BTH*\DEV_ qua ContainerId hoặc MAC. Tham số: <pid app>.
using System; using System.Collections.Generic; using System.Diagnostics; using System.IO; using System.Runtime.InteropServices; using System.Text; using System.Text.RegularExpressions; using System.Threading;
static class BtScan {
  [StructLayout(LayoutKind.Sequential)] struct Key { public Guid F; public uint P; public Key(string g, uint p) { F = new Guid(g); P = p; } }
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Get_Device_ID_List_SizeW(out int n, string f, uint flags);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Get_Device_ID_ListW(string f, char[] b, int n, uint flags);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Locate_DevNodeW(out uint node, string id, uint flags);
  [DllImport("cfgmgr32.dll", CharSet=CharSet.Unicode)] static extern int CM_Get_DevNode_PropertyW(uint node, ref Key k, out uint type, byte[] b, ref int size, uint flags);
  static byte[] Read(uint node, Key k) { uint t; int s = 512; var b = new byte[s]; if (CM_Get_DevNode_PropertyW(node, ref k, out t, b, ref s, 0) != 0) return null; Array.Resize(ref b, s); return b; }
  static readonly Key Battery = new Key("104EA319-6EE2-4701-BD47-8DDBF425BBE5", 2), Connected = new Key("83DA6326-97A6-4088-9453-A1923F573B29", 15),
    Name = new Key("b725f130-47ef-101a-a5f1-02608c9eebac", 10), Container = new Key("8c7ed206-3f8a-4827-b3ab-ae9e1faefc6c", 2);
  class Dev { public string Id, Name, Box, Mac; public bool On; }
  class Bat { public string Id, Box, Mac; public int Level; }
  static string Q(string s) { return "\"" + Regex.Replace(s ?? "", "[\\x00-\\x1f]", " ").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }
  static string B(bool b) { return b ? "true" : "false"; }
  static string Level(List<Bat> bats, Dev d) { var b = bats.Find(x => (x.Mac != "" && x.Mac == d.Mac) || (x.Box != "" && x.Box == d.Box)); return b == null ? "null" : b.Level.ToString(); }
  static string Scan() {
    int n; if (CM_Get_Device_ID_List_SizeW(out n, null, 0x100) != 0) throw new Exception("khong liet ke duoc thiet bi");
    var buf = new char[n]; if (CM_Get_Device_ID_ListW(null, buf, n, 0x100) != 0) throw new Exception("khong doc duoc danh sach");
    var ids = new string(buf).Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries);
    var devs = new List<Dev>(); var bats = new List<Bat>();
    var mac = new Regex(@"(?:DEV_|&|_)([0-9A-F]{12})(?:\\|_C[0-9A-F]+$)", RegexOptions.IgnoreCase);
    foreach (var id in ids) {
      uint node; if (CM_Locate_DevNodeW(out node, id, 0) != 0) continue;
      bool isDev = Regex.IsMatch(id, @"^BTH(ENUM|LE)\\DEV_", RegexOptions.IgnoreCase);
      var v = Read(node, Battery); bool has = v != null && v.Length > 0 && v[0] <= 100;
      if (!isDev && !has) continue;
      var c = Read(node, Container); var box = c != null && c.Length == 16 ? new Guid(c).ToString() : "";
      var m = mac.Match(id); var a = m.Success ? m.Groups[1].Value.ToUpperInvariant() : "";
      if (isDev) {
        var nm = Read(node, Name); var on = Read(node, Connected);
        devs.Add(new Dev { Id = id, Box = box, Mac = a, On = on == null || on.Length == 0 || on[0] != 0,
          Name = nm == null ? "Bluetooth device" : Encoding.Unicode.GetString(nm).TrimEnd(new[] { '\0' }) });
      }
      if (has) bats.Add(new Bat { Id = id, Box = box, Mac = a, Level = v[0] });
    }
    var found = new List<string>(); var seen = new HashSet<string>(); var dbgB = new List<string>(); var dbgD = new List<string>();
    foreach (var b in bats) {
      var d = devs.Find(x => b.Mac != "" && x.Mac == b.Mac) ?? devs.Find(x => b.Box != "" && x.Box == b.Box);
      dbgB.Add("{\"id\":" + Q(b.Id) + ",\"level\":" + b.Level + ",\"matched\":" + B(d != null) + "}");
      if (d != null && d.On && seen.Add(d.Mac)) found.Add("{\"mac\":" + Q(d.Mac) + ",\"name\":" + Q(d.Name) + ",\"capacity\":" + b.Level + "}");
    }
    foreach (var d in devs) dbgD.Add("{\"id\":" + Q(d.Id) + ",\"name\":" + Q(d.Name) + ",\"connected\":" + B(d.On) + ",\"capacity\":" + Level(bats, d) + "}");
    return "{\"devices\":[" + string.Join(",", found.ToArray()) + "],\"debug\":{\"total\":" + ids.Length + ",\"battery\":[" + string.Join(",", dbgB.ToArray()) + "],\"bt\":[" + string.Join(",", dbgD.ToArray()) + "]}}";
  }
  static void Main(string[] args) {
    var parent = Process.GetProcessById(int.Parse(args[0])); var stdout = Console.OpenStandardOutput();
    while (!parent.HasExited) {
      string line;
      try { line = Scan(); } catch (Exception e) { line = "{\"devices\":[],\"debug\":{\"error\":" + Q(e.Message) + "}}"; }
      var bytes = Encoding.UTF8.GetBytes(line + "\n"); stdout.Write(bytes, 0, bytes.Length); stdout.Flush();
      Thread.Sleep(10000);
    }
  }
}
