using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;
using System.Web.Script.Serialization;

internal static class NuitVibeTaskbar
{
    private static readonly string SettingsDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "NuitVibeTaskbar");
    private static readonly string SettingsPath = Path.Combine(SettingsDirectory, "settings.json");
    private static readonly string LegacySettingsPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "TaskbarStudio", "settings.json");
    private static Dictionary<string, object> config;
    private static Form form;
    private static TextBox jsonBox;
    private static ComboBox styleBox;
    private static TextBox colorBox;
    private static NumericUpDown radiusBox;
    private static CheckBox peekBox;
    private static CheckBox lineBox;
    private static Label statusLabel;
    private static NotifyIcon trayIcon;
    private static Timer timer;
    private static string lastApplied = "";
    private static bool exiting;
    private static bool syncing;

    private sealed class ModeItem
    {
        public string Accent;
        public string Label;
        public ModeItem(string accent, string label) { Accent = accent; Label = label; }
        public override string ToString() { return Label; }
    }

    [STAThread]
    private static void Main(string[] args)
    {
        if (args.Length > 0 && String.Equals(args[0], "--engine", StringComparison.OrdinalIgnoreCase))
        {
            RunEngine(args);
            return;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        config = LoadConfig();
        BuildWindow();
        timer = new Timer();
        timer.Interval = 650;
        timer.Tick += delegate { ApplyCurrent(false); };
        form.Shown += delegate { timer.Start(); ApplyCurrent(true); };
        Application.Run(form);
    }

    private static void RunEngine(string[] args)
    {
        if (args.Length < 4) return;
        string settingsFile = args[1];
        string statusFile = args[2];
        int parentProcessId;
        if (!Int32.TryParse(args[3], out parentProcessId)) return;
        bool created;
        using (new System.Threading.Mutex(true, "Local\\NuitVibeTaskbarEngine-" + parentProcessId, out created))
        {
            if (!created) return;
            while (true)
            {
                try
                {
                    System.Diagnostics.Process parent;
                    try { parent = System.Diagnostics.Process.GetProcessById(parentProcessId); }
                    catch { Native.RestoreAll(); break; }
                    if (parent.HasExited) { Native.RestoreAll(); break; }
                    if (File.Exists(settingsFile))
                    {
                        JavaScriptSerializer serializer = new JavaScriptSerializer();
                        Dictionary<string, object> root = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(settingsFile, Encoding.UTF8));
                        Dictionary<string, object> appearance = GetObject(root, "desktop_appearance");
                        if (appearance != null)
                        {
                            string accentName = GetString(appearance, "accent", "normal").ToLowerInvariant();
                            int accent = AccentNumber(accentName);
                            uint color = Native.ParseColor(GetString(appearance, "color", "#00000000"));
                            int radius = Math.Max(0, Math.Min(750, GetInt(appearance, "blur_radius", 9)));
                            string detail;
                            int applied = Native.ApplyXaml(accent, accentName == "clear" ? 0 : color, radius, false, out detail);
                            Dictionary<string, object> status = new Dictionary<string, object>();
                            status["ok"] = applied > 0;
                            status["applied"] = applied;
                            status["detail"] = detail;
                            File.WriteAllText(statusFile, serializer.Serialize(status), new UTF8Encoding(false));
                        }
                    }
                }
                catch (Exception ex)
                {
                    try
                    {
                        Dictionary<string, object> status = new Dictionary<string, object>();
                        status["ok"] = false;
                        status["error"] = ex.Message;
                        File.WriteAllText(statusFile, new JavaScriptSerializer().Serialize(status), new UTF8Encoding(false));
                    }
                    catch { }
                }
                System.Threading.Thread.Sleep(700);
            }
        }
    }

    private static Dictionary<string, object> DefaultConfig()
    {
        Dictionary<string, object> root = new Dictionary<string, object>();
        root["desktop_appearance"] = Appearance("acrylic", "#990D1420", true);
        Dictionary<string, object> visible = Appearance("clear", "#CC0D1420", true);
        visible["enabled"] = true;
        root["visible_window_appearance"] = visible;
        Dictionary<string, object> maximized = Appearance("opaque", "#FF0D1420", true);
        maximized["enabled"] = true;
        root["maximized_window_appearance"] = maximized;
        root["start_opened_appearance"] = OptionalAppearance(false);
        root["search_opened_appearance"] = OptionalAppearance(false);
        root["task_view_opened_appearance"] = OptionalAppearance(false);
        root["battery_saver_appearance"] = OptionalAppearance(false);
        return root;
    }

    private static Dictionary<string, object> Appearance(string accent, string color, bool enabled)
    {
        Dictionary<string, object> item = new Dictionary<string, object>();
        item["accent"] = accent;
        item["color"] = color;
        item["show_peek"] = true;
        item["show_line"] = true;
        item["blur_radius"] = 9;
        return item;
    }

    private static Dictionary<string, object> OptionalAppearance(bool enabled)
    {
        Dictionary<string, object> item = Appearance("normal", "#00000000", enabled);
        item["enabled"] = enabled;
        return item;
    }

    private static Dictionary<string, object> LoadConfig()
    {
        string configPath = File.Exists(SettingsPath) ? SettingsPath : LegacySettingsPath;
        if (!File.Exists(configPath)) return DefaultConfig();
        try
        {
            JavaScriptSerializer serializer = new JavaScriptSerializer();
            Dictionary<string, object> loaded = serializer.Deserialize<Dictionary<string, object>>(
                File.ReadAllText(configPath, Encoding.UTF8));
            if (loaded != null && GetObject(loaded, "desktop_appearance") != null) return loaded;
        }
        catch { }
        return DefaultConfig();
    }

    private static Dictionary<string, object> GetObject(Dictionary<string, object> root, string key)
    {
        object value;
        if (root != null && root.TryGetValue(key, out value)) return value as Dictionary<string, object>;
        return null;
    }

    private static object GetValue(Dictionary<string, object> obj, string key, object fallback)
    {
        object value;
        if (obj != null && obj.TryGetValue(key, out value) && value != null) return value;
        return fallback;
    }

    private static string GetString(Dictionary<string, object> obj, string key, string fallback)
    {
        return Convert.ToString(GetValue(obj, key, fallback));
    }

    private static bool GetBool(Dictionary<string, object> obj, string key, bool fallback)
    {
        try { return Convert.ToBoolean(GetValue(obj, key, fallback)); }
        catch { return fallback; }
    }

    private static int GetInt(Dictionary<string, object> obj, string key, int fallback)
    {
        try { return Convert.ToInt32(GetValue(obj, key, fallback)); }
        catch { return fallback; }
    }

    private static Dictionary<string, object> RequireAppearance(string name)
    {
        Dictionary<string, object> appearance = GetObject(config, name);
        if (appearance == null)
        {
            appearance = Appearance("normal", "#00000000", true);
            if (name != "desktop_appearance") appearance["enabled"] = false;
            config[name] = appearance;
        }
        return appearance;
    }

    private static void BuildWindow()
    {
        form = new Form();
        form.Text = "NuitVibe Taskbar";
        form.StartPosition = FormStartPosition.CenterScreen;
        form.Size = new Size(620, 650);
        form.MinimumSize = new Size(560, 610);
        form.BackColor = Color.FromArgb(245, 247, 251);
        form.Font = new Font("Segoe UI", 9F);

        Panel header = new Panel();
        header.Dock = DockStyle.Top;
        header.Height = 82;
        header.BackColor = Color.FromArgb(20, 29, 44);
        Label title = new Label();
        title.Text = "NuitVibe Taskbar";
        title.Font = new Font("Segoe UI Semibold", 18F, FontStyle.Bold);
        title.ForeColor = Color.White;
        title.Location = new Point(22, 12);
        title.AutoSize = true;
        header.Controls.Add(title);
        Label subtitle = new Label();
        subtitle.Text = "Tùy chỉnh độ trong suốt và màu taskbar Windows";
        subtitle.ForeColor = Color.FromArgb(193, 204, 219);
        subtitle.Location = new Point(24, 48);
        subtitle.AutoSize = true;
        header.Controls.Add(subtitle);

        statusLabel = new Label();
        statusLabel.Dock = DockStyle.Bottom;
        statusLabel.Height = 30;
        statusLabel.TextAlign = ContentAlignment.MiddleLeft;
        statusLabel.Padding = new Padding(14, 0, 0, 0);
        statusLabel.BackColor = Color.FromArgb(235, 239, 245);
        statusLabel.Text = "Chưa áp dụng";

        TabControl tabs = new TabControl();
        tabs.Dock = DockStyle.Fill;
        TabPage mainTab = new TabPage("Giao diện");
        mainTab.BackColor = form.BackColor;
        TabPage apiTab = new TabPage("JSON API");
        apiTab.BackColor = form.BackColor;
        tabs.TabPages.Add(mainTab);
        tabs.TabPages.Add(apiTab);
        form.Controls.Add(tabs);
        form.Controls.Add(statusLabel);
        form.Controls.Add(header);

        Panel card = new Panel();
        card.Location = new Point(18, 18);
        card.Size = new Size(548, 402);
        card.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
        card.BackColor = Color.White;
        mainTab.Controls.Add(card);

        AddLabel(card, "Kiểu hiển thị", 22, 22);
        styleBox = new ComboBox();
        styleBox.DropDownStyle = ComboBoxStyle.DropDownList;
        styleBox.Items.AddRange(new object[] {
            new ModeItem("normal", "Mặc định (Windows)"),
            new ModeItem("clear", "Clear: trong suốt hoàn toàn"),
            new ModeItem("blur", "Blur: trong suốt, làm mờ"),
            new ModeItem("acrylic", "Acrylic: kính mờ"),
            new ModeItem("opaque", "Opaque: đục hoàn toàn")
        });
        styleBox.Location = new Point(22, 46);
        styleBox.Size = new Size(500, 28);
        card.Controls.Add(styleBox);

        AddLabel(card, "Màu (không áp dụng cho Clear)", 22, 94);
        colorBox = new TextBox();
        colorBox.Location = new Point(22, 118);
        colorBox.Size = new Size(230, 27);
        colorBox.Text = "#990D1420";
        card.Controls.Add(colorBox);

        AddLabel(card, "Blur radius (chỉ dùng cho Blur)", 286, 94);
        radiusBox = new NumericUpDown();
        radiusBox.Minimum = 0;
        radiusBox.Maximum = 750;
        radiusBox.Value = 9;
        radiusBox.Location = new Point(286, 118);
        radiusBox.Size = new Size(110, 27);
        card.Controls.Add(radiusBox);

        AddLabel(card, "Thông số tương thích trong JSON", 22, 174);
        peekBox = new CheckBox();
        peekBox.Text = "show_peek";
        peekBox.Location = new Point(22, 202);
        peekBox.AutoSize = true;
        card.Controls.Add(peekBox);
        lineBox = new CheckBox();
        lineBox.Text = "show_line";
        lineBox.Location = new Point(150, 202);
        lineBox.AutoSize = true;
        card.Controls.Add(lineBox);

        Label hint = new Label();
        hint.Text = "Profile Desktop / Visible / Maximized có thể chỉnh trong tab JSON API.";
        hint.Location = new Point(22, 246);
        hint.Size = new Size(500, 38);
        hint.ForeColor = Color.FromArgb(90, 101, 117);
        card.Controls.Add(hint);

        Button apply = MakeButton("Áp dụng", 22, 315, true);
        apply.Click += delegate
        {
            try { UpdateFromControls(); SaveConfig(); ApplyCurrent(true); }
            catch (Exception ex) { ShowError(ex.Message); }
        };
        card.Controls.Add(apply);
        Button off = MakeButton("Tắt hiệu ứng", 166, 315, false);
        off.Click += delegate
        {
            try
            {
                RequireAppearance("desktop_appearance")["accent"] = "normal";
                string[] profiles = { "visible_window_appearance", "maximized_window_appearance" };
                foreach (string profile in profiles) RequireAppearance(profile)["enabled"] = false;
                SyncControls(); SaveConfig(); lastApplied = ""; ApplyCurrent(true);
            }
            catch (Exception ex) { ShowError(ex.Message); }
        };
        card.Controls.Add(off);
        Button quit = MakeButton("Thoát", 310, 315, false);
        quit.Click += delegate { ExitApplication(); };
        card.Controls.Add(quit);

        Label note = new Label();
        note.Text = "Đóng cửa sổ để thu nhỏ ứng dụng vào khay. Chọn Thoát ở menu khay để khôi phục taskbar.";
        note.Location = new Point(22, 438);
        note.Size = new Size(530, 44);
        note.ForeColor = Color.FromArgb(90, 101, 117);
        mainTab.Controls.Add(note);

        jsonBox = new TextBox();
        jsonBox.Multiline = true;
        jsonBox.AcceptsTab = true;
        jsonBox.ScrollBars = ScrollBars.Both;
        jsonBox.WordWrap = false;
        jsonBox.Font = new Font("Consolas", 9F);
        jsonBox.Location = new Point(16, 16);
        jsonBox.Size = new Size(548, 446);
        jsonBox.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
        apiTab.Controls.Add(jsonBox);
        Button apiApply = MakeButton("Lưu JSON và áp dụng", 16, 475, true);
        apiApply.Size = new Size(170, 38);
        apiApply.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;
        apiApply.Click += delegate
        {
            try { ParseEditor(); SaveConfig(); SyncControls(); ApplyCurrent(true); }
            catch (Exception ex) { ShowError(ex.Message); }
        };
        apiTab.Controls.Add(apiApply);
        Button apiOpen = MakeButton("Mở file cấu hình", 198, 475, false);
        apiOpen.Size = new Size(140, 38);
        apiOpen.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;
        apiOpen.Click += OpenConfig;
        apiTab.Controls.Add(apiOpen);
        Button apiSave = MakeButton("Lưu JSON", 350, 475, false);
        apiSave.Size = new Size(110, 38);
        apiSave.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;
        apiSave.Click += delegate
        {
            try { ParseEditor(); SaveConfig(); }
            catch (Exception ex) { ShowError(ex.Message); }
        };
        apiTab.Controls.Add(apiSave);

        styleBox.SelectedIndexChanged += delegate
        {
            if (!syncing && styleBox.SelectedItem != null) { TryUpdateControls(); UpdateModeAvailability(); }
        };
        colorBox.Leave += delegate
        {
            try { colorBox.Text = NormalizeColor(colorBox.Text); TryUpdateControls(); }
            catch { }
        };
        radiusBox.ValueChanged += delegate { if (!syncing) TryUpdateControls(); };
        peekBox.CheckedChanged += delegate { if (!syncing) TryUpdateControls(); };
        lineBox.CheckedChanged += delegate { if (!syncing) TryUpdateControls(); };

        BuildTray();
        form.FormClosing += delegate(object sender, FormClosingEventArgs args)
        {
            if (!exiting) { args.Cancel = true; form.Hide(); }
        };
        SyncControls();
    }

    private static Label AddLabel(Control parent, string text, int x, int y)
    {
        Label label = new Label();
        label.Text = text;
        label.Location = new Point(x, y);
        label.AutoSize = true;
        parent.Controls.Add(label);
        return label;
    }

    private static Button MakeButton(string text, int x, int y, bool primary)
    {
        Button button = new Button();
        button.Text = text;
        button.Location = new Point(x, y);
        button.Size = new Size(130, 42);
        button.FlatStyle = FlatStyle.Flat;
        if (primary)
        {
            button.FlatAppearance.BorderSize = 0;
            button.BackColor = Color.FromArgb(36, 105, 205);
            button.ForeColor = Color.White;
        }
        else
        {
            button.BackColor = Color.White;
            button.ForeColor = Color.FromArgb(39, 52, 68);
        }
        return button;
    }

    private static void BuildTray()
    {
        ContextMenuStrip menu = new ContextMenuStrip();
        ToolStripMenuItem open = new ToolStripMenuItem("Mở NuitVibe Taskbar");
        open.Click += delegate { form.Show(); form.WindowState = FormWindowState.Normal; form.Activate(); };
        menu.Items.Add(open);
        ToolStripMenuItem restore = new ToolStripMenuItem("Khôi phục taskbar Windows");
        restore.Click += delegate { Native.RestoreAll(); lastApplied = ""; statusLabel.Text = "Đã gửi yêu cầu khôi phục taskbar Windows"; };
        menu.Items.Add(restore);
        menu.Items.Add(new ToolStripSeparator());
        ToolStripMenuItem exit = new ToolStripMenuItem("Thoát");
        exit.Click += delegate { ExitApplication(); };
        menu.Items.Add(exit);
        trayIcon = new NotifyIcon();
        trayIcon.Icon = SystemIcons.Application;
        trayIcon.Text = "NuitVibe Taskbar";
        trayIcon.ContextMenuStrip = menu;
        trayIcon.Visible = true;
        trayIcon.DoubleClick += delegate { form.Show(); form.WindowState = FormWindowState.Normal; form.Activate(); };
    }

    private static void ExitApplication()
    {
        Native.RestoreAll();
        exiting = true;
        if (timer != null) timer.Stop();
        if (trayIcon != null)
        {
            trayIcon.Visible = false;
            trayIcon.Dispose();
        }
        if (form != null && !form.IsDisposed) form.Close();
        Application.ExitThread();
    }

    private static void SyncControls()
    {
        Dictionary<string, object> appearance = RequireAppearance("desktop_appearance");
        string accent = GetString(appearance, "accent", "acrylic").ToLowerInvariant();
        string color = NormalizeColor(GetString(appearance, "color", "#990D1420"));
        syncing = true;
        styleBox.SelectedItem = FindMode(accent);
        if (styleBox.SelectedItem == null) styleBox.SelectedItem = FindMode("acrylic");
        colorBox.Text = accent == "clear" ? "#00000000" : color;
        radiusBox.Value = Math.Max(0, Math.Min(750, GetInt(appearance, "blur_radius", 9)));
        peekBox.Checked = GetBool(appearance, "show_peek", true);
        lineBox.Checked = GetBool(appearance, "show_line", true);
        UpdateModeAvailability();
        jsonBox.Text = Serialize(config);
        syncing = false;
    }

    private static void TryUpdateControls()
    {
        try { UpdateFromControls(); }
        catch { }
    }

    private static void UpdateFromControls()
    {
        string accent = GetSelectedAccent();
        Dictionary<string, object> appearance = RequireAppearance("desktop_appearance");
        string color = accent == "clear" ? "#00000000" : NormalizeColor(colorBox.Text);
        if (accent == "opaque") color = "#FF" + color.Substring(3);
        appearance["accent"] = accent;
        appearance["color"] = color;
        colorBox.Text = color;
        appearance["blur_radius"] = Decimal.ToInt32(radiusBox.Value);
        appearance["show_peek"] = peekBox.Checked;
        appearance["show_line"] = lineBox.Checked;
        jsonBox.Text = Serialize(config);
        UpdateModeAvailability();
    }

    private static ModeItem FindMode(string accent)
    {
        foreach (object item in styleBox.Items)
        {
            ModeItem mode = item as ModeItem;
            if (mode != null && mode.Accent == accent) return mode;
        }
        return null;
    }

    private static string GetSelectedAccent()
    {
        ModeItem mode = styleBox.SelectedItem as ModeItem;
        if (mode == null) throw new InvalidOperationException("Hãy chọn kiểu taskbar.");
        return mode.Accent;
    }

    private static void UpdateModeAvailability()
    {
        if (styleBox == null || styleBox.SelectedItem == null) return;
        string accent = GetSelectedAccent();
        colorBox.Enabled = accent != "clear" && accent != "normal";
        radiusBox.Enabled = accent == "blur";
        if (accent == "clear") colorBox.Text = "#00000000";
    }

    private static void ParseEditor()
    {
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        Dictionary<string, object> parsed = serializer.Deserialize<Dictionary<string, object>>(jsonBox.Text);
        if (parsed == null || GetObject(parsed, "desktop_appearance") == null)
            throw new InvalidOperationException("Thiếu mục desktop_appearance trong JSON.");
        Dictionary<string, object> desktop = GetObject(parsed, "desktop_appearance");
        AccentNumber(GetString(desktop, "accent", "normal"));
        Native.ParseColor(GetString(desktop, "color", "#990D1420"));
        config = parsed;
    }

    private static void SaveConfig()
    {
        Directory.CreateDirectory(SettingsDirectory);
        File.WriteAllText(SettingsPath, Serialize(config), new UTF8Encoding(false));
        jsonBox.Text = Serialize(config);
    }

    private static string Serialize(Dictionary<string, object> value)
    {
        return new JavaScriptSerializer().Serialize(value);
    }

    private static void OpenConfig(object sender, EventArgs args)
    {
        using (OpenFileDialog dialog = new OpenFileDialog())
        {
            dialog.Filter = "JSON settings (*.json)|*.json|All files (*.*)|*.*";
            dialog.InitialDirectory = Directory.Exists(SettingsDirectory) ? SettingsDirectory : Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
            if (dialog.ShowDialog(form) != DialogResult.OK) return;
            string old = jsonBox.Text;
            try
            {
                jsonBox.Text = File.ReadAllText(dialog.FileName, Encoding.UTF8);
                ParseEditor();
                SyncControls();
            }
            catch (Exception ex) { jsonBox.Text = old; ShowError(ex.Message); }
        }
    }

    private static void ApplyCurrent(bool force)
    {
        try
        {
            if (jsonBox == null) return;
            Dictionary<string, object> appearanceRoot = config;
            Dictionary<string, object> desktop = GetObject(appearanceRoot, "desktop_appearance");
            if (desktop == null) desktop = RequireAppearance("desktop_appearance");
            string state = Native.GetForegroundState();
            string profileName = state == "visible" ? "visible_window_appearance" :
                state == "maximized" ? "maximized_window_appearance" : "";
            Dictionary<string, object> profile = desktop;
            if (profileName.Length != 0)
            {
                Dictionary<string, object> candidate = GetObject(appearanceRoot, profileName);
                if (candidate != null && GetBool(candidate, "enabled", false)) profile = candidate;
            }
            string accentName = GetString(profile, "accent", "normal").ToLowerInvariant();
            int accent = AccentNumber(accentName);
            uint color = Native.ParseColor(accentName == "clear" ? "#00000000" : GetString(profile, "color", "#990D1420"));
            int radius = Math.Max(0, Math.Min(750, GetInt(profile, "blur_radius", 9)));
            bool showLine = GetBool(profile, "show_line", true);
            string key = state + "|" + accent + "|" + color + "|" + radius + "|" + showLine + "|" + Native.GetTaskbarProcessId();
            if (!force && key == lastApplied) return;
            int found = Native.FindTaskbars().Length;
            if (Native.HasXamlTaskbar())
            {
                string detail;
                int appliedXaml = Native.ApplyXaml(accent, color, radius, showLine, out detail);
                lastApplied = appliedXaml > 0 ? key : "";
                statusLabel.Text = "Trạng thái: " + state + " · " + accentName + " · " + appliedXaml + "/" + found + " taskbar · " + detail;
                statusLabel.ForeColor = appliedXaml > 0 ? Color.FromArgb(30, 142, 103) : Color.FromArgb(188, 71, 66);
                return;
            }
            int applied = Native.ApplyAll(accent, color);
            lastApplied = key;
            statusLabel.Text = "Trạng thái: " + state + " · " + accentName + " · " + applied + "/" + found + " taskbar";
            statusLabel.ForeColor = applied > 0 ? Color.FromArgb(30, 142, 103) : Color.FromArgb(188, 71, 66);
            if (found > 0 && applied == 0) statusLabel.Text += " · API error " + Native.LastError;
        }
        catch (Exception ex)
        {
            if (statusLabel != null)
            {
                statusLabel.Text = "JSON chưa hợp lệ: " + ex.Message;
                statusLabel.ForeColor = Color.FromArgb(188, 71, 66);
            }
        }
    }

    private static int AccentNumber(string accent)
    {
        switch (accent.ToLowerInvariant())
        {
            case "normal": return 0;
            case "opaque": return 1;
            case "clear": return 2;
            case "blur": return 3;
            case "acrylic": return 4;
            default: throw new InvalidOperationException("Kiểu hiệu ứng không hợp lệ: " + accent);
        }
    }

    private static string NormalizeColor(string value)
    {
        uint unused = Native.ParseColor(value);
        string hex = value.Trim().TrimStart('#').ToUpperInvariant();
        return hex.Length == 6 ? "#FF" + hex : "#" + hex;
    }

    private static void ShowError(string message)
    {
        MessageBox.Show(form, message, "NuitVibe Taskbar", MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    private static class Native
    {
        [ComImport, Guid("5bcf9150-c28a-4ef2-913c-4c3ea2f5ead0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface ITaskbarAppearanceService
        {
            [PreserveSig] int SetTaskbarAppearance(IntPtr taskbar, int brush, uint color);
            [PreserveSig] int SetTaskbarBlur(IntPtr taskbar, uint color, float blurAmount);
            [PreserveSig] int ReturnTaskbarToDefaultAppearance(IntPtr taskbar);
            [PreserveSig] int SetTaskbarBorderVisibility(IntPtr taskbar, int visible);
            [PreserveSig] int RestoreAllTaskbarsToDefault();
            [PreserveSig] int RestoreAllTaskbarsToDefaultWhenProcessDies(uint processId);
            [PreserveSig] int KillExplorerWhenPackageUninstalls([MarshalAs(UnmanagedType.LPWStr)] string packageFullName);
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct AccentPolicy
        {
            public int State;
            public int Flags;
            public uint Color;
            public int AnimationId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct CompositionData
        {
            public int Attribute;
            public IntPtr Pointer;
            public int Size;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct Point { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        private struct Rect { public int Left; public int Top; public int Right; public int Bottom; }

        [StructLayout(LayoutKind.Sequential)]
        private struct WindowPlacement
        {
            public int Length;
            public int Flags;
            public int ShowCommand;
            public Point MinPosition;
            public Point MaxPosition;
            public Rect NormalPosition;
        }

        private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr parameter);
        private static readonly EnumWindowsProc EnumCallback = CollectTaskbar;
        private static readonly List<IntPtr> Taskbars = new List<IntPtr>();
        private static ITaskbarAppearanceService appearanceService;
        private static uint serviceExplorerProcessId;
        public static int LastError { get; private set; }

        [DllImport("ExplorerTAP.dll", EntryPoint = "InjectExplorerTAP", CallingConvention = CallingConvention.Cdecl)]
        private static extern int InjectExplorerTAP(IntPtr window, ref Guid interfaceId, out IntPtr instance);

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);

        [DllImport("user32.dll")]
        private static extern bool EnumChildWindows(IntPtr parent, EnumWindowsProc callback, IntPtr parameter);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hwnd, StringBuilder className, int maxCount);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool SetWindowCompositionAttribute(IntPtr hwnd, ref CompositionData data);

        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);

        [DllImport("user32.dll")]
        private static extern bool GetWindowPlacement(IntPtr hwnd, ref WindowPlacement placement);

        private static bool CollectTaskbar(IntPtr hwnd, IntPtr parameter)
        {
            StringBuilder name = new StringBuilder(128);
            GetClassName(hwnd, name, name.Capacity);
            string value = name.ToString();
            if (value == "Shell_TrayWnd" || value == "Shell_SecondaryTrayWnd") Taskbars.Add(hwnd);
            return true;
        }

        public static IntPtr[] FindTaskbars()
        {
            Taskbars.Clear();
            EnumWindows(EnumCallback, IntPtr.Zero);
            return Taskbars.ToArray();
        }

        public static uint GetTaskbarProcessId()
        {
            IntPtr[] windows = FindTaskbars();
            uint processId = 0;
            if (windows.Length > 0) GetWindowThreadProcessId(windows[0], out processId);
            return processId;
        }

        private static ITaskbarAppearanceService GetAppearanceService(IntPtr[] windows, out uint processId)
        {
            processId = 0;
            if (windows.Length == 0) return null;
            GetWindowThreadProcessId(windows[0], out processId);
            if (processId == 0) return null;
            if (appearanceService != null && serviceExplorerProcessId == processId) return appearanceService;
            if (appearanceService != null && Marshal.IsComObject(appearanceService))
            {
                try { Marshal.ReleaseComObject(appearanceService); }
                catch { }
            }
            appearanceService = null;
            serviceExplorerProcessId = 0;

            Guid serviceId = new Guid("5bcf9150-c28a-4ef2-913c-4c3ea2f5ead0");
            IntPtr instance = IntPtr.Zero;
            int hr = InjectExplorerTAP(windows[0], ref serviceId, out instance);
            if (hr < 0) Marshal.ThrowExceptionForHR(hr);
            if (instance == IntPtr.Zero) throw new COMException("ExplorerTAP returned an empty interface pointer.", unchecked((int)0x80004003));
            ITaskbarAppearanceService service;
            try
            {
                service = (ITaskbarAppearanceService)Marshal.GetObjectForIUnknown(instance);
            }
            finally { Marshal.Release(instance); }

            int watchHr = service.RestoreAllTaskbarsToDefaultWhenProcessDies((uint)System.Diagnostics.Process.GetCurrentProcess().Id);
            if (watchHr < 0)
            {
                if (Marshal.IsComObject(service)) Marshal.ReleaseComObject(service);
                Marshal.ThrowExceptionForHR(watchHr);
            }
            appearanceService = service;
            serviceExplorerProcessId = processId;
            return appearanceService;
        }

        public static int ApplyXaml(int accent, uint color, int radius, bool showLine, out string detail)
        {
            IntPtr[] windows = FindTaskbars();
            detail = "Không tìm thấy taskbar.";
            if (windows.Length == 0) return 0;
            try
            {
                uint processId;
                ITaskbarAppearanceService service = GetAppearanceService(windows, out processId);
                if (service == null) return 0;
                int applied = 0;
                foreach (IntPtr hwnd in windows)
                {
                    int hr;
                    if (accent == 0) hr = service.ReturnTaskbarToDefaultAppearance(hwnd);
                    else if (accent == 3) hr = service.SetTaskbarBlur(hwnd, color, (float)radius);
                    else hr = service.SetTaskbarAppearance(hwnd, accent == 4 ? 0 : 1, color);
                    if (hr < 0) Marshal.ThrowExceptionForHR(hr);
                    hr = service.SetTaskbarBorderVisibility(hwnd, showLine ? 1 : 0);
                    if (hr < 0) Marshal.ThrowExceptionForHR(hr);
                    applied++;
                }
                detail = "ExplorerTAP · Explorer PID " + processId;
                return applied;
            }
            catch (DllNotFoundException ex) { detail = "Thiếu ExplorerTAP.dll: " + ex.Message; }
            catch (EntryPointNotFoundException ex) { detail = "ExplorerTAP không có API cần thiết: " + ex.Message; }
            catch (COMException ex) { detail = "ExplorerTAP lỗi HRESULT 0x" + ex.ErrorCode.ToString("X8") + ": " + ex.Message; }
            catch (Exception ex) { detail = "ExplorerTAP lỗi: " + ex.Message; }
            return 0;
        }

        public static void RestoreAll()
        {
            IntPtr[] windows = FindTaskbars();
            if (appearanceService == null && windows.Length > 0 && HasXamlTaskbar())
            {
                try
                {
                    uint processId;
                    GetAppearanceService(windows, out processId);
                }
                catch { }
            }
            if (appearanceService != null)
            {
                try { appearanceService.RestoreAllTaskbarsToDefault(); }
                catch { }
            }
            ApplyAll(0, 0);
        }

        public static bool HasXamlTaskbar()
        {
            foreach (IntPtr taskbar in FindTaskbars())
            {
                bool found = false;
                EnumChildWindows(taskbar, delegate(IntPtr hwnd, IntPtr parameter)
                {
                    StringBuilder className = new StringBuilder(128);
                    StringBuilder title = new StringBuilder(128);
                    GetClassName(hwnd, className, className.Capacity);
                    GetWindowText(hwnd, title, title.Capacity);
                    if (className.ToString() == "Windows.UI.Composition.DesktopWindowContentBridge" &&
                        title.ToString() == "DesktopWindowXamlSource") found = true;
                    return !found;
                }, IntPtr.Zero);
                if (found) return true;
            }
            return false;
        }

        public static uint ParseColor(string value)
        {
            if (String.IsNullOrWhiteSpace(value)) throw new ArgumentException("Color is empty.");
            string hex = value.Trim().TrimStart('#');
            byte a = 255, r, g, b;
            if (hex.Length == 6)
            {
                r = Byte.Parse(hex.Substring(0, 2), System.Globalization.NumberStyles.HexNumber);
                g = Byte.Parse(hex.Substring(2, 2), System.Globalization.NumberStyles.HexNumber);
                b = Byte.Parse(hex.Substring(4, 2), System.Globalization.NumberStyles.HexNumber);
            }
            else if (hex.Length == 8)
            {
                a = Byte.Parse(hex.Substring(0, 2), System.Globalization.NumberStyles.HexNumber);
                r = Byte.Parse(hex.Substring(2, 2), System.Globalization.NumberStyles.HexNumber);
                g = Byte.Parse(hex.Substring(4, 2), System.Globalization.NumberStyles.HexNumber);
                b = Byte.Parse(hex.Substring(6, 2), System.Globalization.NumberStyles.HexNumber);
            }
            else throw new ArgumentException("Use #RRGGBB or #AARRGGBB.");
            return ((uint)a << 24) | ((uint)b << 16) | ((uint)g << 8) | r;
        }

        public static int ApplyAll(int accent, uint color)
        {
            IntPtr[] windows = FindTaskbars();
            int applied = 0;
            foreach (IntPtr hwnd in windows)
            {
                if (accent == 0)
                {
                    SendMessage(hwnd, 0x031E, new IntPtr(1), IntPtr.Zero);
                    applied++;
                    continue;
                }
                AccentPolicy policy = new AccentPolicy();
                policy.State = accent;
                policy.Flags = accent == 4 ? 0 : 2;
                policy.Color = color;
                policy.AnimationId = 0;
                IntPtr memory = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(AccentPolicy)));
                try
                {
                    Marshal.StructureToPtr(policy, memory, false);
                    CompositionData data = new CompositionData();
                    data.Attribute = 0x13;
                    data.Pointer = memory;
                    data.Size = Marshal.SizeOf(typeof(AccentPolicy));
                    if (SetWindowCompositionAttribute(hwnd, ref data)) applied++;
                    else LastError = Marshal.GetLastWin32Error();
                }
                finally { Marshal.FreeHGlobal(memory); }
            }
            return applied;
        }

        public static string GetForegroundState()
        {
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return "desktop";
            uint processId;
            GetWindowThreadProcessId(hwnd, out processId);
            if (processId == (uint)System.Diagnostics.Process.GetCurrentProcess().Id) return "desktop";
            StringBuilder name = new StringBuilder(128);
            GetClassName(hwnd, name, name.Capacity);
            string className = name.ToString();
            if (className == "Progman" || className == "WorkerW" || className == "Shell_TrayWnd" ||
                className == "Shell_SecondaryTrayWnd" || className == "Windows.UI.Core.CoreWindow") return "desktop";
            WindowPlacement placement = new WindowPlacement();
            placement.Length = Marshal.SizeOf(typeof(WindowPlacement));
            if (GetWindowPlacement(hwnd, ref placement) && placement.ShowCommand == 3) return "maximized";
            return "visible";
        }
    }
}
