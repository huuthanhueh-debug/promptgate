# PromptGate Deck agent. Long-running helper that performs UI actions on Windows for deck/server.js:
# open apps and URLs, bring a window to the front, send key combos, paste text, read the clipboard,
# report the foreground window.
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
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class DeckWin {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] public static extern IntPtr GetShellWindow();
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] public static extern bool LockWorkStation();
    [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int val, int size);

    public static string Title(IntPtr h) {
        int n = GetWindowTextLength(h);
        if (n <= 0) return "";
        var sb = new StringBuilder(n + 1);
        GetWindowText(h, sb, sb.Capacity);
        return sb.ToString();
    }

    public static int Pid(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return (int)pid; }

    public static string ProcName(IntPtr h) {
        try { return Process.GetProcessById(Pid(h)).ProcessName; } catch { return ""; }
    }

    public static string ProcPath(IntPtr h) {
        try { return Process.GetProcessById(Pid(h)).MainModule.FileName; } catch { return ""; }
    }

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

    public static void Key(byte vk, bool ext, bool up) {
        uint f = (ext ? 1u : 0u) | (up ? 2u : 0u);
        keybd_event(vk, 0, f, UIntPtr.Zero);
    }

    // Windows lets only the foreground thread hand focus away. Attaching to its input queue makes the
    // switch legal; a no-op keystroke (VK 0x07 is unassigned) is the fallback when that is not enough.
    public static bool Focus(IntPtr h) {
        if (IsIconic(h)) ShowWindow(h, 9);
        IntPtr fg = GetForegroundWindow();
        if (fg == h) return true;
        uint dummy;
        uint fgThread = GetWindowThreadProcessId(fg, out dummy);
        uint me = GetCurrentThreadId();
        bool attached = fgThread != 0 && fgThread != me && AttachThreadInput(me, fgThread, true);
        try {
            BringWindowToTop(h);
            SetForegroundWindow(h);
        } finally {
            if (attached) AttachThreadInput(me, fgThread, false);
        }
        if (GetForegroundWindow() != h) {
            Key(0x07, false, false); Key(0x07, false, true);
            SetForegroundWindow(h);
        }
        return GetForegroundWindow() == h;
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

function Find-Window([string]$proc, [string]$title) {
    foreach ($h in [DeckWin]::Windows()) {
        $t = [DeckWin]::Title($h)
        if ($title -and ($t -notmatch $title)) { continue }
        if ($proc) {
            $p = [DeckWin]::ProcName($h)
            if ($p -notmatch $proc) { continue }
        }
        return $h
    }
    return [IntPtr]::Zero
}

function Invoke-Op($req) {
    switch ([string]$req.op) {
        'ping' {
            return @{ pong = $true; ps = $PSVersionTable.PSVersion.ToString() }
        }
        'open' {
            $p = @{ FilePath = (Expand ([string]$req.target)) }
            if ($req.args) { $p.ArgumentList = (Expand ([string]$req.args)) }
            if ($req.cwd) { $p.WorkingDirectory = (Expand ([string]$req.cwd)) }
            Start-Process @p
            return @{ opened = $true }
        }
        'focus' {
            $h = Find-Window ([string]$req.process) ([string]$req.title)
            if ($h -eq [IntPtr]::Zero) { return @{ found = $false } }
            $ok = [DeckWin]::Focus($h)
            return @{ found = $true; focused = $ok; title = [DeckWin]::Title($h); process = [DeckWin]::ProcName($h) }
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
            return @{ process = [DeckWin]::ProcName($h); title = [DeckWin]::Title($h) }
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
