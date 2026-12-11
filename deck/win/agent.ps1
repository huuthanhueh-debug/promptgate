# PromptGate Deck agent. Long-running helper that performs UI actions on Windows for deck/server.js:
# open apps and URLs and bring their window to the front, send key combos, paste text, read the
# clipboard, report the foreground window.
#
# Protocol: one request per stdin line, one response per stdout line. Both are base64 of UTF-8 JSON
# so Vietnamese text never meets a console code page. Responses start with "@@" so any stray output
# from PowerShell itself is ignored by the server. Requests: { id, op, ...args }.
#
# ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files in the ANSI code page.
#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms

Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Threading;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using Microsoft.Win32;

public static class DeckWin {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
    [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int x; public int y; }

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(uint pid);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr h, bool altTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] public static extern bool PeekMessage(out MSG m, IntPtr h, uint min, uint max, uint remove);
    [DllImport("user32.dll")] public static extern bool LockWorkStation();
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
    [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll")] public static extern uint GetCurrentProcessId();
    [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr h, uint flags, StringBuilder name, ref uint size);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

    public static string Title(IntPtr h) {
        int n = GetWindowTextLength(h);
        if (n <= 0) return "";
        var sb = new StringBuilder(n + 1);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }

    public static int Pid(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return (int)pid; }

    // Full image path of a process. PROCESS_QUERY_LIMITED_INFORMATION is granted for almost every
    // process, elevated ones included, and costs microseconds (Process.GetProcessById enumerates
    // every process on the machine each time, which made window lookups slow).
    public static string PathOfPid(int pid) {
        if (pid <= 4) return "";
        IntPtr hp = OpenProcess(0x1000, false, (uint)pid);
        if (hp == IntPtr.Zero) return "";
        try {
            var sb = new StringBuilder(1024);
            uint n = (uint)sb.Capacity;
            return QueryFullProcessImageName(hp, 0, sb, ref n) ? sb.ToString() : "";
        } finally { CloseHandle(hp); }
    }

    public static string NameOfPid(int pid) {
        string p = PathOfPid(pid);
        if (p.Length > 0) { try { return System.IO.Path.GetFileNameWithoutExtension(p); } catch { } }
        try { return Process.GetProcessById(pid).ProcessName; } catch { return ""; }
    }

    // Store apps (Calculator, Settings...) draw inside an ApplicationFrameHost frame; the app's own
    // process owns a child window of that frame.
    static int FramedPid(IntPtr h, int framePid) {
        int found = framePid;
        EnumProc cb = delegate (IntPtr c, IntPtr l) {
            int cp = Pid(c);
            if (cp != framePid && cp != 0) { found = cp; return false; }
            return true;
        };
        EnumChildWindows(h, cb, IntPtr.Zero);
        GC.KeepAlive(cb);
        return found;
    }

    public static int RealPid(IntPtr h) {
        int pid = Pid(h);
        if (string.Equals(NameOfPid(pid), "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return FramedPid(h, pid);
        return pid;
    }

    public static string ProcName(IntPtr h) { return NameOfPid(RealPid(h)); }
    public static string ProcPath(IntPtr h) { return PathOfPid(RealPid(h)); }

    static bool Cloaked(IntPtr h) {
        int v = 0;
        try { DwmGetWindowAttribute(h, 14, out v, 4); } catch { }
        return v != 0;
    }

    // Top-level windows a person can switch to, front to back: visible, titled, unowned, not cloaked.
    public static List<IntPtr> Windows() {
        var list = new List<IntPtr>();
        IntPtr shell = GetShellWindow();
        EnumProc cb = delegate (IntPtr h, IntPtr l) {
            if (h != shell && IsWindowVisible(h) && GetWindowTextLength(h) > 0 && GetWindow(h, 4) == IntPtr.Zero && !Cloaked(h)) list.Add(h);
            return true;
        };
        EnumWindows(cb, IntPtr.Zero);
        GC.KeepAlive(cb);
        return list;
    }

    // Front-most window whose process name and title match (case-insensitive regexes, either optional).
    public static IntPtr Find(string proc, string title) {
        Regex rp = string.IsNullOrEmpty(proc) ? null : new Regex(proc, RegexOptions.IgnoreCase);
        Regex rt = string.IsNullOrEmpty(title) ? null : new Regex(title, RegexOptions.IgnoreCase);
        if (rp == null && rt == null) return IntPtr.Zero;
        foreach (IntPtr h in Windows()) {
            if (rt != null && !rt.IsMatch(Title(h))) continue;
            if (rp != null && !rp.IsMatch(ProcName(h))) continue;
            return h;
        }
        return IntPtr.Zero;
    }

    public static void Key(byte vk, bool ext, bool up) {
        uint f = (ext ? 1u : 0u) | (up ? 2u : 0u);
        keybd_event(vk, 0, f, UIntPtr.Zero);
    }

    // A zero-length mouse move: turns a sleeping display back on, resets the idle timer, and makes
    // this process the last one to send input, which Windows requires before it allows a focus change.
    public static void Wake() {
        try { SetThreadExecutionState(0x3); } catch { }
        var inp = new INPUT[1];
        inp[0].type = 0;
        inp[0].mi.dwFlags = 0x0001;
        try { SendInput(1, inp, Marshal.SizeOf(typeof(INPUT))); } catch { }
    }

    static bool IsFgNow(IntPtr h) {
        IntPtr f = GetForegroundWindow();
        if (f == h) return true;
        return f != IntPtr.Zero && GetAncestor(f, 3) == h; // its own dialog is in front: fine
    }

    static bool WaitFg(IntPtr h, int ms) {
        var sw = Stopwatch.StartNew();
        while (true) {
            if (IsFgNow(h)) return true;
            if (sw.ElapsedMilliseconds >= ms) return false;
            Thread.Sleep(8);
        }
    }

    public static string LastFocus = "";

    // Bring a window to the front, escalating only as far as needed: plain request after fresh
    // input; then sharing the input queue of the window in front; then the Alt key, which Windows
    // documents as unlocking focus changes; then the Alt+Tab call.
    public static bool Focus(IntPtr h) {
        if (h == IntPtr.Zero) return false;
        MSG m;
        PeekMessage(out m, IntPtr.Zero, 0, 0, 0); // AttachThreadInput needs this thread to have a message queue
        if (IsIconic(h)) ShowWindow(h, 9);
        if (IsFgNow(h)) { LastFocus = "already"; return true; }
        Wake();
        SetForegroundWindow(h);
        if (WaitFg(h, 50)) { LastFocus = "direct"; return true; }

        IntPtr fg = GetForegroundWindow();
        uint d;
        uint fgT = (fg == IntPtr.Zero || IsHungAppWindow(fg)) ? 0 : GetWindowThreadProcessId(fg, out d);
        uint tgT = IsHungAppWindow(h) ? 0 : GetWindowThreadProcessId(h, out d);
        uint me = GetCurrentThreadId();
        bool a1 = fgT != 0 && fgT != me && AttachThreadInput(me, fgT, true);
        bool a2 = fgT != 0 && tgT != 0 && tgT != fgT && tgT != me && AttachThreadInput(fgT, tgT, true);
        try {
            BringWindowToTop(h);
            SetForegroundWindow(h);
        } finally {
            if (a2) AttachThreadInput(fgT, tgT, false);
            if (a1) AttachThreadInput(me, fgT, false);
        }
        if (WaitFg(h, 60)) { LastFocus = "attach"; return true; }

        Key(0x12, false, false); Key(0x12, false, true);
        SetForegroundWindow(h);
        if (WaitFg(h, 60)) { LastFocus = "alt"; return true; }

        SwitchToThisWindow(h, true);
        bool ok = WaitFg(h, 150);
        LastFocus = ok ? "switch" : "failed";
        return ok;
    }

    // ---- launching: start the program, then make sure its window ends up in front ----
    static int gen;
    public static string LastWatch = "";
    public static void Cancel() { Interlocked.Increment(ref gen); }

    static Dictionary<IntPtr, string> Snapshot() {
        var d = new Dictionary<IntPtr, string>();
        foreach (IntPtr h in Windows()) d[h] = Title(h);
        return d;
    }

    public static void Launch(string target, string args, string cwd, string hint, int timeoutMs, int existingAfterMs) {
        int g = Interlocked.Increment(ref gen);
        Dictionary<IntPtr, string> before = Snapshot();
        IntPtr fg0 = GetForegroundWindow();
        Wake();
        AllowSetForegroundWindow(0xFFFFFFFF); // let the program we start take the foreground itself
        var psi = new ProcessStartInfo(target);
        psi.UseShellExecute = true;
        if (!string.IsNullOrEmpty(args)) psi.Arguments = args;
        if (!string.IsNullOrEmpty(cwd)) psi.WorkingDirectory = cwd;
        Process p = Process.Start(psi);
        if (p != null) p.Dispose();
        Regex re = string.IsNullOrEmpty(hint) ? null : new Regex(hint, RegexOptions.IgnoreCase);
        LastWatch = "watching";
        var t = new Thread(new ThreadStart(delegate () {
            try { Watch(g, re, before, fg0, timeoutMs, existingAfterMs); }
            catch (Exception e) { LastWatch = "error: " + e.Message; }
        }));
        t.IsBackground = true;
        t.Start();
    }

    // Runs on a background thread for a few seconds after a launch. Stops as soon as the program's
    // window is in front (by itself or by Focus), when a newer launch or focus starts, or when the
    // person switches to some other window on the PC.
    static void Watch(int g, Regex hint, Dictionary<IntPtr, string> before, IntPtr fg0, int timeoutMs, int existingAfterMs) {
        int me = (int)GetCurrentProcessId();
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs) {
            Thread.Sleep(35);
            if (Thread.VolatileRead(ref gen) != g) { LastWatch = "cancelled"; return; }
            IntPtr f = GetForegroundWindow();
            if (f != IntPtr.Zero && f != fg0) {
                bool mine = hint != null ? hint.IsMatch(ProcName(f)) : (!before.ContainsKey(f) && Pid(f) != me);
                if (mine) { LastWatch = "came forward by itself after " + sw.ElapsedMilliseconds + " ms"; return; }
                if (before.ContainsKey(f)) { LastWatch = "stopped: another window was chosen"; return; }
            }
            IntPtr pick = IntPtr.Zero, top = IntPtr.Zero, changedOther = IntPtr.Zero;
            foreach (IntPtr h in Windows()) {
                if (hint == null) {
                    if (!before.ContainsKey(h) && Pid(h) != me) { pick = h; break; }
                    continue;
                }
                if (!hint.IsMatch(ProcName(h))) continue;
                string old;
                if (!before.TryGetValue(h, out old)) { pick = h; break; }       // a new window
                bool changed = old != Title(h);                                  // e.g. a browser that just got the new tab
                if (top == IntPtr.Zero) { top = h; if (changed) { pick = h; break; } }
                else if (changed && changedOther == IntPtr.Zero) changedOther = h;
            }
            if (pick == IntPtr.Zero && sw.ElapsedMilliseconds >= existingAfterMs) pick = changedOther != IntPtr.Zero ? changedOther : top;
            if (pick == IntPtr.Zero) continue;
            if (Thread.VolatileRead(ref gen) != g) { LastWatch = "cancelled"; return; }
            bool ok = Focus(pick);
            if (!ok) { Thread.Sleep(150); ok = Focus(pick); } // a brand-new window may not accept focus yet
            LastWatch = (ok ? "focused " : "could not focus ") + ProcName(pick) + " after " + sw.ElapsedMilliseconds + " ms (" + LastFocus + ")";
            return;
        }
        LastWatch = "no window within " + timeoutMs + " ms";
    }

    // Process name of the default web browser, as a regex, from the https association.
    const string Known = "chrome|msedge|firefox|brave|opera|vivaldi|browser|chromium|arc|zen|floorp|librewolf|waterfox|thorium|whale";
    static string browserRe, browserName;
    static DateTime browserAt;
    public static string BrowserRe() {
        if (browserRe != null && (DateTime.UtcNow - browserAt).TotalSeconds < 120) return browserRe;
        string name = null;
        try {
            string prog = null;
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice")) {
                if (k != null) prog = k.GetValue("ProgId") as string;
            }
            if (!string.IsNullOrEmpty(prog)) {
                using (RegistryKey c = Registry.ClassesRoot.OpenSubKey(prog + @"\shell\open\command")) {
                    string cmd = c == null ? null : c.GetValue("") as string;
                    if (!string.IsNullOrEmpty(cmd)) {
                        cmd = cmd.Trim();
                        string exe;
                        if (cmd.StartsWith("\"")) { int e = cmd.IndexOf('"', 1); exe = e > 1 ? cmd.Substring(1, e - 1) : cmd.Trim('"'); }
                        else { int e = cmd.IndexOf(".exe", StringComparison.OrdinalIgnoreCase); exe = e > 0 ? cmd.Substring(0, e + 4) : cmd.Split(' ')[0]; }
                        name = System.IO.Path.GetFileNameWithoutExtension(exe);
                    }
                }
            }
        } catch { name = null; }
        browserName = name;
        browserRe = string.IsNullOrEmpty(name) ? "^(" + Known + ")$" : "^(" + Regex.Escape(name) + ")$";
        browserAt = DateTime.UtcNow;
        return browserRe;
    }

    // Any common browser plus the default one: where an already-open web page may be.
    public static string AnyBrowserRe() {
        BrowserRe();
        return "^(" + Known + (string.IsNullOrEmpty(browserName) ? "" : "|" + Regex.Escape(browserName)) + ")$";
    }

    // True on the lock screen (LockApp in front, or the secure desktop has the input).
    public static bool Locked() {
        IntPtr f = GetForegroundWindow();
        if (f != IntPtr.Zero) return string.Equals(ProcName(f), "LockApp", StringComparison.OrdinalIgnoreCase);
        IntPtr d = OpenInputDesktop(0, false, 0x0100);
        if (d == IntPtr.Zero) return true;
        CloseDesktop(d);
        return false;
    }
}
'@

$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Write-Response($obj) {
    $json = ConvertTo-Json -InputObject $obj -Compress -Depth 6
    [Console]::Out.WriteLine('@@' + [Convert]::ToBase64String($Utf8.GetBytes($json)))
    [Console]::Out.Flush()
}

function Expand([string]$s) { if ($s) { return [Environment]::ExpandEnvironmentVariables($s) } return $s }

function Send-Keys($keys) {
    $list = @($keys)
    foreach ($k in $list) { [DeckWin]::Key([byte]$k[0], [bool]$k[1], $false); Start-Sleep -Milliseconds 12 }
    [array]::Reverse($list)
    foreach ($k in $list) { [DeckWin]::Key([byte]$k[0], [bool]$k[1], $true) }
}

function Get-ClipText {
    for ($i = 0; $i -lt 5; $i++) {
        try {
            if ([System.Windows.Forms.Clipboard]::ContainsText()) { return [System.Windows.Forms.Clipboard]::GetText() }
            return $null
        } catch { Start-Sleep -Milliseconds 60 }
    }
    return $null
}

function Set-ClipText([string]$s) {
    for ($i = 0; $i -lt 6; $i++) {
        try {
            if ([string]::IsNullOrEmpty($s)) { [System.Windows.Forms.Clipboard]::Clear() }
            else { [System.Windows.Forms.Clipboard]::SetText($s) }
            return
        } catch { Start-Sleep -Milliseconds 60 }
    }
    throw 'Clipboard is busy (another app holds it)'
}

$Shell = $null
# Which process will own the window of what we launch, as a regex. Lets the launch watcher pick
# the right window: an explicit hint, the tile's focus pattern, the default browser for web
# addresses, or the program's own name.
function Get-Hint($req, [string]$target) {
    if ($req.hint) { return [string]$req.hint }
    if ($req.focus -and $req.focus.process) { return [string]$req.focus.process }
    if ($target -match '^https?:') { return [DeckWin]::BrowserRe() }
    if ($target -match '^[a-z][a-z0-9+.-]+:(?!\\)') { return '' }
    $exe = $target
    if ($exe -like '*.lnk') {
        try {
            if (-not $script:Shell) { $script:Shell = New-Object -ComObject WScript.Shell }
            $exe = [string]$script:Shell.CreateShortcut($exe).TargetPath
        } catch { $exe = '' }
    }
    if ($exe -like '*.exe') { return '^' + [regex]::Escape([IO.Path]::GetFileNameWithoutExtension($exe)) + '$' }
    return ''
}

function Window-Info($h) { return @{ title = [DeckWin]::Title($h); process = [DeckWin]::ProcName($h) } }

# Focus the program's window when one is open (the tile's focus pattern), otherwise start it and
# let the watcher bring its window forward.
function Invoke-Launch($req) {
    $target = Expand ([string]$req.target)
    if (-not $target) { throw 'Missing target' }
    [DeckWin]::Cancel()
    [DeckWin]::Wake()
    if ($req.focus -and ($req.focus.process -or $req.focus.title)) {
        $fp = [string]$req.focus.process
        # A web address with only a title pattern: look in browser windows only, so a terminal or
        # desktop app whose title happens to match (say "Claude") is never picked.
        if (-not $fp -and $target -match '^https?:') { $fp = [DeckWin]::AnyBrowserRe() }
        $h = [DeckWin]::Find($fp, [string]$req.focus.title)
        if ($h -ne [IntPtr]::Zero) {
            $ok = [DeckWin]::Focus($h)
            $r = Window-Info $h
            $r.found = $true; $r.focused = $ok; $r.how = [DeckWin]::LastFocus; $r.locked = [DeckWin]::Locked()
            return $r
        }
    }
    $hint = Get-Hint $req $target
    $web = $target -match '^https?:'
    $timeout = 5000
    if ($web) { $timeout = 6000 } elseif ($hint) { $timeout = 15000 }
    $after = 2000
    if ($web) { $after = 400 }
    try {
        [DeckWin]::Launch($target, (Expand ([string]$req.args)), (Expand ([string]$req.cwd)), $hint, $timeout, $after)
    } catch {
        $e = $_.Exception
        while ($e.InnerException) { $e = $e.InnerException }
        if ($e -is [System.ComponentModel.Win32Exception] -and ($e.NativeErrorCode -eq 2 -or $e.NativeErrorCode -eq 3)) { throw ('NOT_FOUND: ' + $target) }
        throw $e.Message
    }
    return @{ found = $false; opened = $true; hint = $hint; locked = [DeckWin]::Locked() }
}

function Invoke-Op($req) {
    switch ([string]$req.op) {
        'ping' {
            return @{ pong = $true; ps = $PSVersionTable.PSVersion.ToString() }
        }
        'launch' { return Invoke-Launch $req }
        'open' { return Invoke-Launch $req }
        'focus' {
            [DeckWin]::Cancel()
            [DeckWin]::Wake()
            $h = [DeckWin]::Find([string]$req.process, [string]$req.title)
            if ($h -eq [IntPtr]::Zero) { return @{ found = $false } }
            $ok = [DeckWin]::Focus($h)
            $r = Window-Info $h
            $r.found = $true; $r.focused = $ok; $r.how = [DeckWin]::LastFocus
            return $r
        }
        'watch' {
            return @{ watch = [DeckWin]::LastWatch; focus = [DeckWin]::LastFocus; browser = [DeckWin]::BrowserRe(); locked = [DeckWin]::Locked() }
        }
        'keys' {
            Send-Keys $req.keys
            return @{ sent = $true }
        }
        'paste' {
            $old = $null
            if ($req.restore) { $old = Get-ClipText }
            Set-ClipText ([string]$req.text)
            Start-Sleep -Milliseconds 60
            Send-Keys @(@(0x11, 0), @(0x56, 0))
            if ($req.enter) { Start-Sleep -Milliseconds 180; Send-Keys @(, @(0x0D, 0)) }
            if ($null -ne $old) { Start-Sleep -Milliseconds 600; Set-ClipText $old }
            return @{ pasted = $true }
        }
        'clip' {
            $t = Get-ClipText
            if ($null -eq $t) { $t = '' }
            return @{ text = $t }
        }
        'copySel' {
            $old = Get-ClipText
            try { [System.Windows.Forms.Clipboard]::Clear() } catch { }
            Send-Keys @(@(0x11, 0), @(0x43, 0))
            $t = $null
            for ($i = 0; $i -lt 10; $i++) {
                Start-Sleep -Milliseconds 50
                $t = Get-ClipText
                if ($t) { break }
            }
            if ($null -ne $old) { Set-ClipText $old }
            if ($null -eq $t) { $t = '' }
            return @{ text = $t }
        }
        'fg' {
            $h = [DeckWin]::GetForegroundWindow()
            if ($h -eq [IntPtr]::Zero) { return @{ process = ''; title = '' } }
            return (Window-Info $h)
        }
        'windows' {
            $out = @()
            foreach ($h in [DeckWin]::Windows()) {
                $out += @{ process = [DeckWin]::ProcName($h); title = [DeckWin]::Title($h); path = [DeckWin]::ProcPath($h) }
                if ($out.Count -ge 40) { break }
            }
            return @{ windows = $out }
        }
        'lock' {
            [void][DeckWin]::LockWorkStation()
            return @{ locked = $true }
        }
        'monitorOff' {
            # WM_SYSCOMMAND / SC_MONITORPOWER / 2 = off. Posted, so a hung window cannot block the agent.
            [void][DeckWin]::PostMessage([IntPtr]0xFFFF, 0x0112, [IntPtr]0xF170, [IntPtr]2)
            return @{ off = $true }
        }
        default { throw ('Unknown op: ' + [string]$req.op) }
    }
}

Write-Response @{ id = 0; ok = $true; ready = $true; ps = $PSVersionTable.PSVersion.ToString() }

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if (-not $line) { continue }
    $id = $null
    try {
        $req = $Utf8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
        $id = $req.id
        $res = Invoke-Op $req
        $res['id'] = $id
        $res['ok'] = $true
        Write-Response $res
    } catch {
        Write-Response @{ id = $id; ok = $false; error = $_.Exception.Message }
    }
}
