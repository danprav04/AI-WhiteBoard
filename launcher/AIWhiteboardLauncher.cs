using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("AI Whiteboard")]
[assembly: System.Reflection.AssemblyDescription("Starts AI Whiteboard and its Cloudflare Tunnel profile")]
[assembly: System.Reflection.AssemblyProduct("AI Whiteboard Launcher")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

namespace AIWhiteboardLauncher
{
    internal sealed class Config
    {
        public string WhiteboardDir = "";
        public string TunnelRepoDir = "";
        public string AppProfile = "ai-whiteboard";
        public string Hostname = "";
        public int Port = 8000;
        public string LogDir;

        public string LocalUrl { get { return "http://localhost:" + Port; } }
        public string LocalHealthUrl { get { return "http://127.0.0.1:" + Port + "/api/health"; } }
        public string PublicUrl { get { return string.IsNullOrEmpty(Hostname) ? "" : "https://" + Hostname; } }
        public string ProfilePath
        {
            get
            {
                if (string.IsNullOrEmpty(TunnelRepoDir)) return "";
                string yml = Path.Combine(TunnelRepoDir, "configs", AppProfile + ".yml");
                if (File.Exists(yml)) return yml;
                string yaml = Path.Combine(TunnelRepoDir, "configs", AppProfile + ".yaml");
                if (File.Exists(yaml)) return yaml;
                return yml;
            }
        }
        public string TunnelScriptPath
        {
            get { return string.IsNullOrEmpty(TunnelRepoDir) ? "" : Path.Combine(TunnelRepoDir, "tunnel.ps1"); }
        }
        public string PidFile
        {
            get { return string.IsNullOrEmpty(TunnelRepoDir) ? "" : Path.Combine(TunnelRepoDir, ".cloudflared.pid"); }
        }
        public string MetaFile
        {
            get { return string.IsNullOrEmpty(TunnelRepoDir) ? "" : Path.Combine(TunnelRepoDir, ".cloudflared.meta.json"); }
        }
        public string WhiteboardLogPath { get { return Path.Combine(LogDir, "whiteboard.log"); } }
        public string WhiteboardErrLogPath { get { return Path.Combine(LogDir, "whiteboard.err.log"); } }
        public string WhiteboardPidPath { get { return Path.Combine(LogDir, "whiteboard.pid"); } }

        public Config()
        {
            string exeDir = Path.GetDirectoryName(Application.ExecutablePath) ?? AppDomain.CurrentDomain.BaseDirectory;
            LogDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "AIWhiteboardLauncher",
                "logs");

            WhiteboardDir = FindWhiteboardDir(exeDir);
            LoadLocalOverrides(exeDir);

            if (string.IsNullOrEmpty(TunnelRepoDir) && !string.IsNullOrEmpty(WhiteboardDir))
            {
                DirectoryInfo parent = Directory.GetParent(WhiteboardDir);
                if (parent != null)
                {
                    string sibling = Path.Combine(parent.FullName, "cf-prototype-tunnel");
                    if (Directory.Exists(sibling)) TunnelRepoDir = sibling;
                }
            }

            LoadFromProfile();
        }

        private static string FindWhiteboardDir(string startDir)
        {
            try
            {
                DirectoryInfo dir = new DirectoryInfo(startDir);
                for (int i = 0; i < 4 && dir != null; i++)
                {
                    if (File.Exists(Path.Combine(dir.FullName, "server.js")))
                    {
                        return dir.FullName;
                    }
                    dir = dir.Parent;
                }
            }
            catch { }
            return startDir;
        }

        private void LoadLocalOverrides(string exeDir)
        {
            string[] candidates = new string[]
            {
                Path.Combine(exeDir, "launcher.local.ini"),
                Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "AIWhiteboardLauncher",
                    "launcher.local.ini")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                if (!File.Exists(candidates[i])) continue;
                try
                {
                    string[] lines = File.ReadAllLines(candidates[i]);
                    for (int j = 0; j < lines.Length; j++)
                    {
                        string line = lines[j].Trim();
                        if (line.Length == 0 || line.StartsWith("#") || line.StartsWith(";")) continue;
                        int eq = line.IndexOf('=');
                        if (eq <= 0) continue;
                        string key = line.Substring(0, eq).Trim().ToLowerInvariant();
                        string val = line.Substring(eq + 1).Trim().Trim('"');
                        if (val.Length == 0) continue;

                        if (key == "whiteboarddir") WhiteboardDir = val;
                        else if (key == "tunnelrepo" || key == "tunnelrepodir") TunnelRepoDir = val;
                        else if (key == "appprofile" || key == "profile") AppProfile = val;
                        else if (key == "hostname") Hostname = val;
                        else if (key == "port")
                        {
                            int parsed;
                            if (int.TryParse(val, out parsed) && parsed > 0 && parsed <= 65535) Port = parsed;
                        }
                    }
                    return;
                }
                catch { }
            }
        }

        public void LoadFromProfile()
        {
            try
            {
                if (string.IsNullOrEmpty(ProfilePath) || !File.Exists(ProfilePath)) return;
                string text = File.ReadAllText(ProfilePath);
                if (string.IsNullOrEmpty(Hostname))
                {
                    Match hm = Regex.Match(text, @"(?m)^\s*-?\s*hostname:\s*['""]?([^\s'""#]+)['""]?");
                    if (hm.Success) Hostname = hm.Groups[1].Value.Trim();
                }

                Match sm = Regex.Match(text, @"(?m)^\s*service:\s*['""]?(https?://[^\s'""#]+)['""]?");
                if (sm.Success)
                {
                    Uri uri;
                    if (Uri.TryCreate(sm.Groups[1].Value.Trim(), UriKind.Absolute, out uri))
                    {
                        if (uri.Port > 0 && uri.Port <= 65535) Port = uri.Port;
                    }
                }
            }
            catch
            {
                // Keep defaults if profile cannot be parsed here; tunnel.ps1 will report exact validation errors.
            }
        }
    }

    internal sealed class TunnelState
    {
        public bool IsRunning;
        public int Pid;
        public string ActiveApp;

        public bool IsProfileActive(string expectedProfile)
        {
            return IsRunning && string.Equals(ActiveApp, expectedProfile, StringComparison.OrdinalIgnoreCase);
        }
    }

    internal static class ServiceController
    {
        public static string FindNodeExe()
        {
            string[] candidates = new string[]
            {
                @"C:\Program Files\nodejs\node.exe",
                @"C:\Program Files (x86)\nodejs\node.exe"
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                if (File.Exists(candidates[i])) return candidates[i];
            }
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            string[] dirs = pathEnv.Split(';');
            for (int i = 0; i < dirs.Length; i++)
            {
                try
                {
                    string candidate = Path.Combine(dirs[i].Trim(), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }
            return null;
        }

        public static bool IsWhiteboardHealthy(Config cfg)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(cfg.LocalHealthUrl);
                req.Method = "GET";
                req.Timeout = 1200;
                req.ReadWriteTimeout = 1200;
                req.Proxy = null;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if ((int)resp.StatusCode != 200) return false;
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                    {
                        string body = sr.ReadToEnd();
                        return body.IndexOf("\"ok\":true", StringComparison.OrdinalIgnoreCase) >= 0
                            || body.IndexOf("\"ok\": true", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        public static bool IsWhiteboardApi(Config cfg)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + cfg.Port + "/api");
                req.Method = "GET";
                req.Timeout = 1200;
                req.Proxy = null;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream()))
                    {
                        string body = sr.ReadToEnd();
                        return body.IndexOf("AI Whiteboard API", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        public static TunnelState ReadTunnelState(Config cfg)
        {
            TunnelState st = new TunnelState();
            try
            {
                if (string.IsNullOrEmpty(cfg.PidFile) || !File.Exists(cfg.PidFile)) return st;
                string rawPid = File.ReadAllText(cfg.PidFile).Trim();
                int pid;
                if (!int.TryParse(rawPid, out pid) || pid <= 0) return st;

                Process proc;
                try
                {
                    proc = Process.GetProcessById(pid);
                }
                catch
                {
                    return st;
                }

                if (proc.HasExited) return st;
                if (proc.ProcessName.IndexOf("cloudflared", StringComparison.OrdinalIgnoreCase) < 0) return st;

                st.IsRunning = true;
                st.Pid = pid;

                if (!string.IsNullOrEmpty(cfg.MetaFile) && File.Exists(cfg.MetaFile))
                {
                    string meta = File.ReadAllText(cfg.MetaFile);
                    Match pm = Regex.Match(meta, @"""pid""\s*:\s*(\d+)");
                    Match am = Regex.Match(meta, @"""app""\s*:\s*""([^""]*)""");
                    int metaPid = 0;
                    if (pm.Success) int.TryParse(pm.Groups[1].Value, out metaPid);
                    if (metaPid == pid && am.Success)
                    {
                        st.ActiveApp = am.Groups[1].Value;
                    }
                }
            }
            catch { }
            return st;
        }

        public static bool StartWhiteboard(Config cfg, out string message, out bool startedNew)
        {
            startedNew = false;
            if (IsWhiteboardHealthy(cfg))
            {
                message = "Already running on port " + cfg.Port;
                return true;
            }

            if (string.IsNullOrEmpty(cfg.WhiteboardDir) || !Directory.Exists(cfg.WhiteboardDir))
            {
                message = "AI Whiteboard folder not found.";
                return false;
            }

            string serverJs = Path.Combine(cfg.WhiteboardDir, "server.js");
            if (!File.Exists(serverJs))
            {
                message = "server.js not found in " + cfg.WhiteboardDir;
                return false;
            }

            string nodeExe = FindNodeExe();
            if (nodeExe == null)
            {
                message = "node.exe not found on this PC.";
                return false;
            }

            Directory.CreateDirectory(cfg.LogDir);

            string psCmd = string.Format(
                "$ErrorActionPreference='Stop'; $env:PORT='{0}'; $p = Start-Process -FilePath '{1}' -ArgumentList 'server.js' -WorkingDirectory '{2}' -RedirectStandardOutput '{3}' -RedirectStandardError '{4}' -WindowStyle Hidden -PassThru; Set-Content -Path '{5}' -Value $p.Id -Encoding ASCII; Write-Output $p.Id",
                cfg.Port,
                EscapePs(nodeExe),
                EscapePs(cfg.WhiteboardDir),
                EscapePs(cfg.WhiteboardLogPath),
                EscapePs(cfg.WhiteboardErrLogPath),
                EscapePs(cfg.WhiteboardPidPath));

            string output;
            int code = RunPowerShell(psCmd, 15000, out output);
            if (code != 0)
            {
                message = "Failed to launch node server.js: " + Shorten(output, 140);
                return false;
            }

            startedNew = true;
            DateTime deadline = DateTime.UtcNow.AddSeconds(10);
            while (DateTime.UtcNow < deadline)
            {
                if (IsWhiteboardHealthy(cfg))
                {
                    int pid = ReadSavedWhiteboardPid(cfg);
                    message = pid > 0
                        ? "Running on port " + cfg.Port + " (PID " + pid + ")"
                        : "Running on port " + cfg.Port;
                    return true;
                }
                Thread.Sleep(250);
            }

            string errTail = ReadTail(cfg.WhiteboardErrLogPath, 160);
            message = string.IsNullOrEmpty(errTail)
                ? "Server did not respond on port " + cfg.Port + " in time."
                : errTail;
            return false;
        }

        public static bool StartTunnel(Config cfg, out string message)
        {
            if (string.IsNullOrEmpty(cfg.TunnelRepoDir) || !File.Exists(cfg.TunnelScriptPath))
            {
                message = "cf-prototype-tunnel not found (set tunnelRepo in launcher.local.ini).";
                return false;
            }
            if (!File.Exists(cfg.ProfilePath))
            {
                message = "Profile missing: " + cfg.ProfilePath;
                return false;
            }

            TunnelState existing = ReadTunnelState(cfg);
            if (existing.IsProfileActive(cfg.AppProfile))
            {
                message = "Active (" + cfg.AppProfile + ", PID " + existing.Pid + ")";
                return true;
            }

            string cmd = string.Format(
                "Set-Location '{0}'; & '{1}' start -App '{2}'; exit $LASTEXITCODE",
                EscapePs(cfg.TunnelRepoDir),
                EscapePs(cfg.TunnelScriptPath),
                EscapePs(cfg.AppProfile));

            string output;
            int code = RunPowerShell(cmd, 30000, out output);
            if (code != 0)
            {
                message = "Tunnel failed: " + Shorten(output, 160);
                return false;
            }

            TunnelState after = ReadTunnelState(cfg);
            if (after.IsProfileActive(cfg.AppProfile))
            {
                message = "Active (" + cfg.AppProfile + ", PID " + after.Pid + ")";
                return true;
            }

            message = "Tunnel exited or did not stay active. " + Shorten(output, 120);
            return false;
        }

        public static string StopAll(Config cfg)
        {
            StringBuilder notes = new StringBuilder();

            TunnelState ts = ReadTunnelState(cfg);
            if (ts.IsProfileActive(cfg.AppProfile))
            {
                string outTxt;
                string cmd = string.Format(
                    "Set-Location '{0}'; & '{1}' stop",
                    EscapePs(cfg.TunnelRepoDir),
                    EscapePs(cfg.TunnelScriptPath));
                RunPowerShell(cmd, 15000, out outTxt);
                notes.Append("Tunnel stopped. ");
            }
            else if (ts.IsRunning)
            {
                notes.Append("Left active tunnel '" + (ts.ActiveApp ?? "other") + "' running. ");
            }

            bool stoppedServer = false;
            int savedPid = ReadSavedWhiteboardPid(cfg);
            if (savedPid > 0)
            {
                try
                {
                    Process p = Process.GetProcessById(savedPid);
                    if (!p.HasExited && p.ProcessName.Equals("node", StringComparison.OrdinalIgnoreCase))
                    {
                        p.Kill();
                        p.WaitForExit(3000);
                        stoppedServer = true;
                    }
                }
                catch { }
                try { File.Delete(cfg.WhiteboardPidPath); } catch { }
            }

            if (!stoppedServer && IsWhiteboardApi(cfg))
            {
                string outTxt;
                string killCmd = string.Format(
                    "$conns = Get-NetTCPConnection -LocalPort {0} -State Listen -ErrorAction SilentlyContinue; " +
                    "foreach ($c in $conns) {{ " +
                    "  $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue; " +
                    "  if ($p -and $p.ProcessName -eq 'node') {{ Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue; Write-Output $p.Id }} " +
                    "}}",
                    cfg.Port);
                RunPowerShell(killCmd, 10000, out outTxt);
                if (!string.IsNullOrEmpty(outTxt.Trim())) stoppedServer = true;
            }

            if (stoppedServer) notes.Append("Server stopped.");
            return notes.ToString().Trim();
        }

        private static int ReadSavedWhiteboardPid(Config cfg)
        {
            try
            {
                if (!File.Exists(cfg.WhiteboardPidPath)) return 0;
                int pid;
                if (int.TryParse(File.ReadAllText(cfg.WhiteboardPidPath).Trim(), out pid)) return pid;
            }
            catch { }
            return 0;
        }

        private static int RunPowerShell(string script, int timeoutMs, out string combinedOutput)
        {
            string tempOut = Path.Combine(Path.GetTempPath(), "ai-wb-ps-" + Guid.NewGuid().ToString("N") + ".log");
            string wrapped =
                "$__aiWbOut = '" + EscapePs(tempOut) + "'; " +
                "$__aiWbCode = 0; " +
                "try { " +
                "  & { " + script + " } *> $__aiWbOut; " +
                "  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { $__aiWbCode = [int]$LASTEXITCODE } " +
                "} catch { " +
                "  ($_ | Out-String) | Out-File -FilePath $__aiWbOut -Append; " +
                "  $__aiWbCode = 1 " +
                "} " +
                "exit $__aiWbCode";

            string encoded = Convert.ToBase64String(Encoding.Unicode.GetBytes(wrapped));
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = "powershell.exe";
            psi.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand " + encoded;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = false;
            psi.RedirectStandardError = false;

            try
            {
                using (Process p = Process.Start(psi))
                {
                    bool exited = p.WaitForExit(timeoutMs);
                    if (!exited)
                    {
                        try { p.Kill(); } catch { }
                        combinedOutput = "Timed out.";
                        return -1;
                    }
                    combinedOutput = ReadSharedText(tempOut).Trim();
                    return p.ExitCode;
                }
            }
            finally
            {
                try { if (File.Exists(tempOut)) File.Delete(tempOut); } catch { }
            }
        }

        private static string ReadSharedText(string path)
        {
            try
            {
                if (!File.Exists(path)) return "";
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (StreamReader sr = new StreamReader(fs, Encoding.UTF8, true))
                {
                    return sr.ReadToEnd();
                }
            }
            catch
            {
                return "";
            }
        }

        private static string ReadTail(string path, int maxChars)
        {
            try
            {
                if (!File.Exists(path)) return "";
                string text = File.ReadAllText(path).Trim();
                return Shorten(text, maxChars);
            }
            catch
            {
                return "";
            }
        }

        private static string EscapePs(string s)
        {
            return (s ?? "").Replace("'", "''");
        }

        private static string Shorten(string s, int maxChars)
        {
            string clean = Regex.Replace((s ?? "").Trim(), @"\s+", " ");
            if (clean.Length <= maxChars) return clean;
            return clean.Substring(0, maxChars - 3) + "...";
        }
    }

    internal sealed class StatusDot : Control
    {
        private Color _dotColor = Color.FromArgb(120, 125, 138);
        public Color DotColor
        {
            get { return _dotColor; }
            set { _dotColor = value; Invalidate(); }
        }

        public StatusDot()
        {
            Size = new Size(12, 12);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (SolidBrush halo = new SolidBrush(Color.FromArgb(55, _dotColor)))
            {
                e.Graphics.FillEllipse(halo, 0, 0, Width - 1, Height - 1);
            }
            using (SolidBrush core = new SolidBrush(_dotColor))
            {
                e.Graphics.FillEllipse(core, 2.5f, 2.5f, Width - 6f, Height - 6f);
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private static readonly Color BgColor = Color.FromArgb(19, 20, 24);
        private static readonly Color CardColor = Color.FromArgb(29, 31, 38);
        private static readonly Color BorderColor = Color.FromArgb(46, 49, 59);
        private static readonly Color TextPrimary = Color.FromArgb(244, 244, 246);
        private static readonly Color TextMuted = Color.FromArgb(156, 161, 174);
        private static readonly Color Accent = Color.FromArgb(255, 106, 61);
        private static readonly Color Green = Color.FromArgb(34, 197, 94);
        private static readonly Color Amber = Color.FromArgb(245, 158, 11);
        private static readonly Color Red = Color.FromArgb(239, 68, 68);

        private readonly Config _cfg;
        private readonly Label _badge;
        private readonly StatusDot _serverDot;
        private readonly Label _serverDetail;
        private readonly StatusDot _tunnelDot;
        private readonly Label _tunnelDetail;
        private readonly Label _hint;
        private readonly Button _openPublicBtn;
        private readonly Button _openLocalBtn;
        private readonly Button _copyBtn;
        private readonly Button _actionBtn;
        private readonly Button _stopBtn;
        private readonly System.Windows.Forms.Timer _pollTimer;
        private bool _busy;

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        public MainForm(Config cfg)
        {
            _cfg = cfg;
            Text = "AI Whiteboard";
            ClientSize = new Size(444, 282);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = BgColor;
            ForeColor = TextPrimary;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null) Icon = exeIcon;
            }
            catch { }

            Panel header = new Panel();
            header.Location = new Point(20, 18);
            header.Size = new Size(404, 38);
            header.BackColor = BgColor;

            Label title = new Label();
            title.Text = "AI Whiteboard";
            title.Font = new Font("Segoe UI", 14f, FontStyle.Bold);
            title.ForeColor = TextPrimary;
            title.AutoSize = true;
            title.Location = new Point(0, 0);
            header.Controls.Add(title);

            Label subtitle = new Label();
            subtitle.Text = "Tunnel profile: " + _cfg.AppProfile;
            subtitle.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            subtitle.ForeColor = TextMuted;
            subtitle.AutoSize = true;
            subtitle.Location = new Point(2, 24);
            header.Controls.Add(subtitle);

            _badge = new Label();
            _badge.Text = "STARTING";
            _badge.Font = new Font("Segoe UI", 8f, FontStyle.Bold);
            _badge.ForeColor = Amber;
            _badge.BackColor = Color.FromArgb(46, 38, 22);
            _badge.TextAlign = ContentAlignment.MiddleCenter;
            _badge.Size = new Size(88, 24);
            _badge.Location = new Point(316, 4);
            header.Controls.Add(_badge);

            Controls.Add(header);

            Panel card = new Panel();
            card.Location = new Point(20, 68);
            card.Size = new Size(404, 108);
            card.BackColor = CardColor;
            card.Paint += delegate(object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(BorderColor, 1))
                {
                    e.Graphics.DrawRectangle(p, 0, 0, card.Width - 1, card.Height - 1);
                    e.Graphics.DrawLine(p, 14, 54, card.Width - 14, 54);
                }
            };

            _serverDot = new StatusDot();
            _serverDot.Location = new Point(16, 21);
            card.Controls.Add(_serverDot);

            Label serverTitle = new Label();
            serverTitle.Text = "Local Server";
            serverTitle.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            serverTitle.ForeColor = TextPrimary;
            serverTitle.AutoSize = true;
            serverTitle.Location = new Point(36, 10);
            card.Controls.Add(serverTitle);

            Label serverUrl = new Label();
            serverUrl.Text = _cfg.LocalUrl;
            serverUrl.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            serverUrl.ForeColor = TextMuted;
            serverUrl.AutoSize = true;
            serverUrl.Location = new Point(36, 28);
            card.Controls.Add(serverUrl);

            _serverDetail = new Label();
            _serverDetail.Text = "Checking...";
            _serverDetail.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _serverDetail.ForeColor = TextMuted;
            _serverDetail.TextAlign = ContentAlignment.MiddleRight;
            _serverDetail.Size = new Size(192, 20);
            _serverDetail.Location = new Point(198, 17);
            card.Controls.Add(_serverDetail);

            _tunnelDot = new StatusDot();
            _tunnelDot.Location = new Point(16, 75);
            card.Controls.Add(_tunnelDot);

            Label tunnelTitle = new Label();
            tunnelTitle.Text = "Cloudflare Tunnel";
            tunnelTitle.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            tunnelTitle.ForeColor = TextPrimary;
            tunnelTitle.AutoSize = true;
            tunnelTitle.Location = new Point(36, 64);
            card.Controls.Add(tunnelTitle);

            Label tunnelUrl = new Label();
            tunnelUrl.Text = string.IsNullOrEmpty(_cfg.PublicUrl) ? "No profile hostname found" : _cfg.PublicUrl;
            tunnelUrl.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            tunnelUrl.ForeColor = string.IsNullOrEmpty(_cfg.PublicUrl) ? TextMuted : Accent;
            tunnelUrl.AutoSize = true;
            tunnelUrl.Location = new Point(36, 82);
            card.Controls.Add(tunnelUrl);

            _tunnelDetail = new Label();
            _tunnelDetail.Text = "Checking...";
            _tunnelDetail.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            _tunnelDetail.ForeColor = TextMuted;
            _tunnelDetail.TextAlign = ContentAlignment.MiddleRight;
            _tunnelDetail.Size = new Size(190, 20);
            _tunnelDetail.Location = new Point(200, 71);
            card.Controls.Add(_tunnelDetail);

            Controls.Add(card);

            bool hasPublic = !string.IsNullOrEmpty(_cfg.PublicUrl);

            _openPublicBtn = MakeButton("Open Public", 20, 190, 130, true);
            _openPublicBtn.Enabled = hasPublic;
            _openPublicBtn.Click += delegate { if (hasPublic) OpenUrl(_cfg.PublicUrl); };
            Controls.Add(_openPublicBtn);

            _openLocalBtn = MakeButton("Open Local", 158, 190, 128, false);
            _openLocalBtn.Click += delegate { OpenUrl(_cfg.LocalUrl); };
            Controls.Add(_openLocalBtn);

            _copyBtn = MakeButton("Copy URL", 294, 190, 130, false);
            _copyBtn.Enabled = hasPublic;
            _copyBtn.Click += delegate
            {
                if (!hasPublic) return;
                try
                {
                    Clipboard.SetText(_cfg.PublicUrl);
                    SetHint("Copied " + _cfg.PublicUrl, Green);
                }
                catch
                {
                    SetHint("Could not access clipboard.", Red);
                }
            };
            Controls.Add(_copyBtn);

            _actionBtn = MakeButton("Ensure Running", 20, 228, 196, false);
            _actionBtn.Click += delegate { RunStartupAsync(); };
            Controls.Add(_actionBtn);

            _stopBtn = MakeButton("Stop All", 228, 228, 196, false);
            _stopBtn.ForeColor = Color.FromArgb(252, 165, 165);
            _stopBtn.Click += delegate { RunStopAsync(); };
            Controls.Add(_stopBtn);

            _hint = new Label();
            _hint.Text = "Starting AI Whiteboard and tunnel...";
            _hint.Font = new Font("Segoe UI", 8f, FontStyle.Regular);
            _hint.ForeColor = TextMuted;
            _hint.Size = new Size(404, 18);
            _hint.Location = new Point(20, 256);
            Controls.Add(_hint);

            _pollTimer = new System.Windows.Forms.Timer();
            _pollTimer.Interval = 2500;
            _pollTimer.Tick += delegate { if (!_busy) RefreshStatusAsync(); };

            HandleCreated += delegate { TryEnableDarkTitleBar(); };
            Shown += delegate
            {
                RunStartupAsync();
                _pollTimer.Start();
            };
            FormClosed += delegate { _pollTimer.Stop(); };
        }

        private void TryEnableDarkTitleBar()
        {
            try
            {
                int enabled = 1;
                if (DwmSetWindowAttribute(Handle, 20, ref enabled, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(Handle, 19, ref enabled, sizeof(int));
                }
            }
            catch { }
        }

        private Button MakeButton(string text, int x, int y, int w, bool primary)
        {
            Button b = new Button();
            b.Text = text;
            b.Location = new Point(x, y);
            b.Size = new Size(w, 30);
            b.FlatStyle = FlatStyle.Flat;
            b.Cursor = Cursors.Hand;
            b.Font = new Font("Segoe UI", 9f, primary ? FontStyle.Bold : FontStyle.Regular);
            b.FlatAppearance.BorderSize = primary ? 0 : 1;
            b.FlatAppearance.BorderColor = BorderColor;
            b.BackColor = primary ? Accent : CardColor;
            b.ForeColor = primary ? Color.White : TextPrimary;
            b.FlatAppearance.MouseOverBackColor = primary
                ? Color.FromArgb(235, 92, 50)
                : Color.FromArgb(40, 43, 53);
            return b;
        }

        private void OpenUrl(string url)
        {
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch (Exception ex)
            {
                SetHint("Could not open browser: " + ex.Message, Red);
            }
        }

        private void SetBusy(bool busy)
        {
            _busy = busy;
            _actionBtn.Enabled = !busy;
            _stopBtn.Enabled = !busy;
        }

        private void SetHint(string text, Color color)
        {
            if (IsDisposed) return;
            _hint.Text = text;
            _hint.ForeColor = color;
        }

        private void RunStartupAsync()
        {
            if (_busy) return;
            SetBusy(true);
            SetBadge("STARTING", Amber, Color.FromArgb(46, 38, 22));
            _serverDot.DotColor = Amber;
            _serverDetail.Text = "Starting...";
            _tunnelDot.DotColor = Amber;
            _tunnelDetail.Text = "Starting...";
            SetHint("Ensuring local server and tunnel are running...", TextMuted);

            ThreadPool.QueueUserWorkItem(delegate
            {
                string serverMsg;
                bool startedNew;
                bool serverOk = ServiceController.StartWhiteboard(_cfg, out serverMsg, out startedNew);

                SafeInvoke(delegate
                {
                    _serverDot.DotColor = serverOk ? Green : Red;
                    _serverDetail.Text = serverMsg;
                    _serverDetail.ForeColor = serverOk ? Color.FromArgb(187, 247, 208) : Color.FromArgb(254, 202, 202);
                });

                string tunnelMsg;
                bool tunnelOk = ServiceController.StartTunnel(_cfg, out tunnelMsg);

                SafeInvoke(delegate
                {
                    ApplyStatus(serverOk, serverMsg, tunnelOk, tunnelMsg);
                    if (serverOk && tunnelOk)
                    {
                        SetHint("Ready. Closing this window keeps both services running.", TextMuted);
                    }
                    else if (!serverOk)
                    {
                        SetHint(serverMsg, Red);
                    }
                    else
                    {
                        SetHint(tunnelMsg, Red);
                    }
                    SetBusy(false);
                });
            });
        }

        private void RunStopAsync()
        {
            if (_busy) return;
            SetBusy(true);
            SetBadge("STOPPING", Amber, Color.FromArgb(46, 38, 22));
            SetHint("Stopping AI Whiteboard and tunnel...", TextMuted);

            ThreadPool.QueueUserWorkItem(delegate
            {
                string note = ServiceController.StopAll(_cfg);
                bool serverUp = ServiceController.IsWhiteboardHealthy(_cfg);
                TunnelState ts = ServiceController.ReadTunnelState(_cfg);
                bool profileActive = ts.IsProfileActive(_cfg.AppProfile);

                SafeInvoke(delegate
                {
                    string sMsg = serverUp ? "Still running on port " + _cfg.Port : "Stopped";
                    string tMsg = profileActive
                        ? "Active (PID " + ts.Pid + ")"
                        : (ts.IsRunning ? "Other app: " + (ts.ActiveApp ?? "default") : "Stopped");
                    ApplyStatus(serverUp, sMsg, profileActive, tMsg);
                    SetHint(string.IsNullOrEmpty(note) ? "Stopped." : note, TextMuted);
                    SetBusy(false);
                });
            });
        }

        private void RefreshStatusAsync()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool serverUp = ServiceController.IsWhiteboardHealthy(_cfg);
                TunnelState ts = ServiceController.ReadTunnelState(_cfg);
                bool profileActive = ts.IsProfileActive(_cfg.AppProfile);
                SafeInvoke(delegate
                {
                    if (_busy) return;
                    string sMsg = serverUp ? "Running (port " + _cfg.Port + ")" : "Stopped";
                    string tMsg = profileActive
                        ? "Active (PID " + ts.Pid + ")"
                        : (ts.IsRunning ? "Other app: " + (ts.ActiveApp ?? "default") : "Stopped");
                    ApplyStatus(serverUp, sMsg, profileActive, tMsg);
                });
            });
        }

        private void ApplyStatus(bool serverOk, string serverMsg, bool tunnelOk, string tunnelMsg)
        {
            _serverDot.DotColor = serverOk ? Green : Red;
            _serverDetail.Text = serverMsg;
            _serverDetail.ForeColor = serverOk ? Color.FromArgb(187, 247, 208) : Color.FromArgb(254, 202, 202);

            _tunnelDot.DotColor = tunnelOk ? Green : Red;
            _tunnelDetail.Text = tunnelMsg;
            _tunnelDetail.ForeColor = tunnelOk ? Color.FromArgb(187, 247, 208) : Color.FromArgb(254, 202, 202);

            if (serverOk && tunnelOk)
            {
                SetBadge("LIVE", Green, Color.FromArgb(20, 44, 30));
            }
            else if (serverOk || tunnelOk)
            {
                SetBadge("PARTIAL", Amber, Color.FromArgb(46, 38, 22));
            }
            else
            {
                SetBadge("STOPPED", Red, Color.FromArgb(52, 24, 27));
            }
        }

        private void SetBadge(string text, Color fg, Color bg)
        {
            _badge.Text = text;
            _badge.ForeColor = fg;
            _badge.BackColor = bg;
        }

        private void SafeInvoke(Action action)
        {
            if (IsDisposed || !IsHandleCreated) return;
            try { BeginInvoke(action); } catch { }
        }
    }

    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [STAThread]
        private static int Main(string[] args)
        {
            Config cfg = new Config();

            if (args.Length > 0 && string.Equals(args[0], "--status", StringComparison.OrdinalIgnoreCase))
            {
                bool serverUp = ServiceController.IsWhiteboardHealthy(cfg);
                TunnelState ts = ServiceController.ReadTunnelState(cfg);
                bool profileActive = ts.IsProfileActive(cfg.AppProfile);
                string line = string.Format(
                    "profile={0} hostname={1} port={2} server={3} tunnel={4} activeApp={5} tunnelPid={6}",
                    cfg.AppProfile,
                    cfg.Hostname,
                    cfg.Port,
                    serverUp ? "UP" : "DOWN",
                    profileActive ? "UP" : "DOWN",
                    ts.ActiveApp ?? "",
                    ts.Pid);
                Console.WriteLine(line);
                return 0;
            }

            bool createdNew;
            using (Mutex mutex = new Mutex(true, @"Local\AIWhiteboardLauncher", out createdNew))
            {
                if (!createdNew)
                {
                    IntPtr existing = FindWindow(null, "AI Whiteboard");
                    if (existing != IntPtr.Zero)
                    {
                        ShowWindow(existing, 9);
                        SetForegroundWindow(existing);
                    }
                    return 0;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new MainForm(cfg));
            }
            return 0;
        }
    }
}
