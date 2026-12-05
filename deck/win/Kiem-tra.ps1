# PromptGate Deck: check every link between the tablet and the PC, repair what can be repaired,
# and write one report you can paste into a chat.  Run through Kiem-tra.cmd (double-click).
#
# ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files in the ANSI code page.
#Requires -Version 5.1
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'

$WinDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$DeckDir = Split-Path -Parent $WinDir
$Home_   = Join-Path $env:USERPROFILE '.promptgate-deck'
. (Join-Path $WinDir 'common.ps1')   # Install-Watchdog, Set-UsbNoSuspend
$Port    = 7790   # the deck's own port; 7788 belongs to the TQC office widget
# The server writes the port it really uses; fall back to config.json, then the default.
try { $n = [int](Get-Content -LiteralPath (Join-Path $Home_ 'port.txt') -TotalCount 1 -ErrorAction Stop); if ($n -gt 1023 -and $n -lt 65536) { $Port = $n } } catch { }
$AppId   = 'com.promptgate.deck'
$oldPort = $null
$isDeck  = $false
# Talk to 127.0.0.1 directly, never through a Windows or VPN proxy.
[System.Net.WebRequest]::DefaultWebProxy = $null
$Report  = New-Object System.Collections.ArrayList
$Problems = New-Object System.Collections.ArrayList

function Line($text, $color) {
    [void]$Report.Add([string]$text)
    if ($color) { Write-Host $text -ForegroundColor $color } else { Write-Host $text }
}
function Ok($text)   { Line ('  [ok]   ' + $text) 'Green' }
function Warn($text) { Line ('  [!]    ' + $text) 'Yellow' }
function Bad($text, $fix) {
    Line ('  [FAIL] ' + $text) 'Red'
    if ($fix) { Line ('         -> ' + $fix) 'Red' }
    [void]$Problems.Add($text)
}
function Head($text) { Line ''; Line $text 'Cyan' }

# Run a program and return its output as one string, never throwing.
function Run-Native($exe, $argList) {
    try {
        $out = & $exe @argList 2>&1 | Out-String
        return $out.Trim()
    } catch { return 'ERROR: ' + $_.Exception.Message }
}

$script:PingErr = ''
function Ping-Deck {
    try {
        $r = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $Port + '/api/ping') -TimeoutSec 3
        if ($r -and $r.app -eq 'promptgate-deck') { return $r }
        $script:PingErr = 'something answered, but it is not PromptGate Deck: ' + (([string]$r) -replace '\s+', ' ').Substring(0, [Math]::Min(120, ([string]$r).Length))
        return $null
    } catch { $script:PingErr = $_.Exception.Message; return $null }
}

Line ''
Line '  PromptGate Deck: connection check' 'Yellow'
Line ('  ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '   Windows ' + [Environment]::OSVersion.Version.ToString() + '   PowerShell ' + $PSVersionTable.PSVersion.ToString())

# ---------------------------------------------------------------- 1. files
Head '1. Folder and files'
Line ('  Deck folder : ' + $DeckDir)
$serverJs = Join-Path $DeckDir 'server.js'
if (Test-Path -LiteralPath $serverJs) { Ok 'server.js found' } else { Bad 'server.js is missing' 'Re-extract the whole PromptGate-Deck folder; do not move single files.' }
if (Test-Path -LiteralPath (Join-Path $DeckDir 'public\index.html')) { Ok 'public\index.html found' } else { Bad 'public\index.html is missing' 'Re-extract the whole folder.' }
$apk = Get-ChildItem -LiteralPath $DeckDir -Filter '*.apk' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if ($DeckDir -match '[^\x00-\x7F]') { Warn 'The folder path has non-English characters. If anything fails, move the folder to a simple path such as C:\PromptGate-Deck.' }
if ($DeckDir -match ' ') { Line '  (the path has spaces: supported, quoted everywhere)' }

# ---------------------------------------------------------------- 2. node
Head '2. Node.js'
$node = Get-Command node -ErrorAction SilentlyContinue
$nodePath = $null
if ($node) { $nodePath = $node.Source }
$pathFile = Join-Path $WinDir 'node-path.txt'
if (-not $nodePath -and (Test-Path -LiteralPath $pathFile)) {
    $p = (Get-Content -LiteralPath $pathFile -TotalCount 1)
    if ($p -and (Test-Path -LiteralPath $p)) { $nodePath = $p }
}
if (-not $nodePath) {
    Bad 'Node.js is not installed' 'Install the LTS version from https://nodejs.org, then run Kiem-tra.cmd again.'
} else {
    $ver = (Run-Native $nodePath @('-v'))
    $major = 0
    try { $major = [int]($ver.TrimStart('v').Split('.')[0]) } catch { }
    if ($major -ge 18) { Ok ('Node.js ' + $ver + '  (' + $nodePath + ')') }
    else { Bad ('Node.js ' + $ver + ' is too old (need 18 or newer)') 'Install the LTS version from https://nodejs.org.' }
    Set-Content -LiteralPath $pathFile -Value $nodePath -Encoding ASCII
}

# ---------------------------------------------------------------- 3. server
Head '3. Deck server on this PC'
$vbs = Join-Path $WinDir 'Start-Deck.vbs'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

function Start-DeckServer {
    Start-Process -FilePath $wscript -ArgumentList ('"' + $vbs + '"')
    $r = $null
    for ($i = 0; $i -lt 10 -and -not $r; $i++) { Start-Sleep -Milliseconds 700; $r = Ping-Deck }
    return $r
}

# Who is listening on a port: @{ Pid; Name; Path; Cmd } or $null
function Get-PortHolder($port) {
    $net = Run-Native 'netstat' @('-ano')
    foreach ($l in ($net -split "`n")) {
        if ($l -match ('127\.0\.0\.1:' + $port + '\s.*LISTENING\s+(\d+)') -or $l -match ('0\.0\.0\.0:' + $port + '\s.*LISTENING\s+(\d+)') -or $l -match ('\[::\]:' + $port + '\s.*LISTENING\s+(\d+)')) {
            $procId = [int]$Matches[1]
            $h = @{ Pid = $procId; Name = '?'; Path = ''; Cmd = '' }
            $gp = Get-Process -Id $procId -ErrorAction SilentlyContinue
            if ($gp) { $h.Name = $gp.ProcessName; try { $h.Path = $gp.Path } catch { } }
            try {
                $ci = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $procId) -ErrorAction Stop
                if ($ci -and $ci.CommandLine) { $h.Cmd = $ci.CommandLine }
            } catch { }
            return $h
        }
    }
    return $null
}

$ping = Ping-Deck
if (-not $ping -and $nodePath -and (Test-Path -LiteralPath $serverJs)) {
    Line '  Server is not answering. Starting it now ...'
    $ping = Start-DeckServer
}

if (-not $ping) {
    Line ('  Port ' + $Port + ' did not give a deck answer. Reason: ' + $script:PingErr) 'Yellow'
    $holder = Get-PortHolder $Port
    if ($holder) {
        Line ('  Port ' + $Port + ' is held by: ' + $holder.Name + ' (PID ' + $holder.Pid + ') ' + $holder.Path) 'Yellow'
        if ($holder.Cmd) { Line ('  Its command line: ' + $holder.Cmd) 'Yellow' }

        # Our own deck, stuck or from an older copy of the folder: stop it and start the right one.
        $isDeck = ($holder.Name -eq 'node') -and ($holder.Cmd -match 'server\.js') -and ($holder.Cmd -match '(?i)deck')
        if ($isDeck) {
            Warn 'That looks like an old or stuck PromptGate Deck. Stopping it and starting the current one.'
            try { Stop-Process -Id $holder.Pid -Force -ErrorAction Stop } catch { Line ('  Could not stop it: ' + $_.Exception.Message) }
            Start-Sleep -Seconds 1
            $ping = Start-DeckServer
        }
    }

    if (-not $ping -and $holder -and -not $isDeck) {
        # Someone else's program owns this port. Do not kill it: move the deck to a free port instead.
        $alt = $null
        foreach ($cand in 7791..7799) { if (-not (Get-PortHolder $cand)) { $alt = $cand; break } }
        if ($alt) {
            Warn ('Another program uses port ' + $Port + '. Moving the deck to port ' + $alt + ' (saved in config.json).')
            $cfgFile = Join-Path $Home_ 'config.json'
            $tmpJs = Join-Path $env:TEMP 'deck-setport.js'
            $js = "const fs=require('fs');const f=process.argv[2];let c={};try{c=JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){}c.port=Number(process.argv[3]);fs.writeFileSync(f,JSON.stringify(c,null,2));console.log('port set to '+c.port);"
            Set-Content -LiteralPath $tmpJs -Value $js -Encoding ASCII
            if (-not (Test-Path -LiteralPath $Home_)) { New-Item -ItemType Directory -Force -Path $Home_ | Out-Null }
            $setOut = Run-Native $nodePath @($tmpJs, $cfgFile, [string]$alt)
            Line ('  ' + $setOut)
            $oldPort = $Port
            $Port = $alt
            $ping = Start-DeckServer
        } else {
            Bad 'Ports 7790 to 7799 are all taken' 'Tell me which programs hold them (see above).'
        }
    }
}

if ($ping) {
    Ok ('Server answers on 127.0.0.1:' + $Port + ' (version ' + $ping.version + ')')
    if ($Port -ne 7790) { Warn ('The deck runs on port ' + $Port + ' (7790 was busy). The tablet is told the right address below.') }
} else {
    Bad ('Deck server does not answer on port ' + $Port) 'See the lines above and the log in section 7.'
    if ($nodePath -and (Test-Path -LiteralPath $serverJs)) {
        Line '  Trying the server directly to see its error (5 seconds):'
        $err = Join-Path $env:TEMP 'deck-direct.txt'
        $proc = Start-Process -FilePath $nodePath -ArgumentList ('"' + $serverJs + '"') -WorkingDirectory $DeckDir -PassThru -WindowStyle Hidden -RedirectStandardError $err -RedirectStandardOutput (Join-Path $env:TEMP 'deck-direct-out.txt')
        Start-Sleep -Seconds 5
        $ping = Ping-Deck
        if ($ping) { Ok 'It started when run directly. The Start-Deck.vbs launcher is the problem; run Cai-dat.cmd again.' }
        else {
            foreach ($f in @((Join-Path $env:TEMP 'deck-direct-out.txt'), $err)) {
                if (Test-Path -LiteralPath $f) { foreach ($t in (Get-Content -LiteralPath $f -TotalCount 12)) { Line ('    ' + $t) } }
            }
            try { if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force } } catch { }
        }
    }
}

# ---------------------------------------------------------------- 3b. start with Windows
Head '3b. Start with Windows (so you only have to switch the PC on)'
$sh = New-Object -ComObject WScript.Shell
$startupLnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'PromptGate Deck.lnk'
$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'PromptGate Deck.lnk'
function Ensure-Shortcut($path, $extraArg, $icon, $desc) {
    $want = '"' + $vbs + '"' + $extraArg
    $have = $null
    if (Test-Path -LiteralPath $path) { try { $have = $sh.CreateShortcut($path).Arguments } catch { } }
    if ($have -eq $want) { return 'ok' }
    try {
        $lnk = $sh.CreateShortcut($path)
        $lnk.TargetPath = $wscript
        $lnk.Arguments = $want
        $lnk.WorkingDirectory = $DeckDir
        $lnk.Description = $desc
        if ($icon) { $lnk.IconLocation = $icon }
        $lnk.Save()
        if ($have) { return 'updated' } else { return 'created' }
    } catch { return ('failed: ' + $_.Exception.Message) }
}
$r1 = Ensure-Shortcut $startupLnk '' $null 'PromptGate Deck: runs hidden when Windows starts'
if ($r1 -like 'failed*') { Bad ('Could not set up start with Windows: ' + $r1) 'Run Cai-dat.cmd instead.' }
elseif ($r1 -eq 'ok') { Ok 'Starts with Windows (already set up)' }
else { Ok ('Starts with Windows (' + $r1 + '): next time you switch the PC on, the deck is ready and keeps itself running') }
$r2 = Ensure-Shortcut $desktopLnk ' --open' ($env:WINDIR + '\System32\imageres.dll,109') 'PromptGate Deck: open on the PC to edit buttons'
# A task every 5 minutes that restarts the launcher if it was ever killed, and no power-saving on USB
# ports (Windows otherwise cuts power to the tablet's cable).
if (Test-Watchdog) { Ok 'Watchdog task is registered (every 5 minutes)' }
else {
    $wd = Install-Watchdog $wscript $vbs
    if ($wd -eq 'ok') { Ok 'Watchdog task registered (every 5 minutes)' } else { Warn ('Watchdog task not registered: ' + $wd) }
}
$us = Set-UsbNoSuspend
if ($us -eq 'ok') { Ok 'USB selective suspend is off (Windows will not cut power to the tablet cable)' } else { Warn ('USB selective suspend not changed: ' + $us) }
if ($r2 -like 'failed*') { Warn ('Desktop icon: ' + $r2) } elseif ($r2 -ne 'ok') { Ok ('Desktop icon ' + $r2) }

# ---------------------------------------------------------------- 4. adb
Head '4. USB link (adb)'
$adb = $null
$local = Join-Path $DeckDir 'tools\platform-tools\adb.exe'
if (Test-Path -LiteralPath $local) { $adb = $local }
elseif (Get-Command adb -ErrorAction SilentlyContinue) { $adb = (Get-Command adb).Source }
if (-not $adb) {
    Bad 'adb is not installed (this is the tool that talks to the tablet over the cable)' 'Run Cai-dat.cmd while online; it downloads Android platform-tools into deck\tools.'
} else {
    Ok ('adb: ' + $adb)
    [void](Run-Native $adb @('start-server'))
    $devText = Run-Native $adb @('devices', '-l')
    Line '  adb devices -l:'
    foreach ($l in ($devText -split "`n")) { Line ('    ' + $l.TrimEnd()) }
    $serial = $null
    $sawAny = $false
    foreach ($l in ($devText -split "`n")) {
        if ($l -match '^(\S+)\s+(device|unauthorized|offline|no permissions\S*)\b') {
            $sawAny = $true
            if ($Matches[2] -eq 'device' -and -not $serial) { $serial = $Matches[1] }
            elseif ($Matches[2] -eq 'unauthorized') { Bad ('Tablet ' + $Matches[1] + ' has not allowed this PC') 'Look at the tablet: tap "Allow" on the USB debugging box (tick "Always allow"). Unplug and replug if the box is gone.' }
            elseif ($Matches[2] -eq 'offline') { Bad ('Tablet ' + $Matches[1] + ' is offline') 'Unplug the cable, turn USB debugging off and on, plug in again.' }
            else { Bad ('Tablet ' + $Matches[1] + ': ' + $Matches[2]) 'Install the Samsung USB driver on this PC, then replug.' }
        }
    }
    if (-not $sawAny) {
        Bad 'No tablet is visible over USB' 'Use a data cable (many USB-C cables only charge), plug it straight into the PC (no hub), set the tablet USB mode to "File transfer", and enable Developer options > USB debugging. If Windows Device Manager shows an unknown device, install the Samsung USB driver.'
    }

    # ------------------------------------------------------------ 5. tablet side
    if ($serial) {
        Head '5. Tablet'
        Ok ('Tablet connected: ' + $serial)
        $model = (Run-Native $adb @('-s', $serial, 'shell', 'getprop', 'ro.product.model'))
        $andr  = (Run-Native $adb @('-s', $serial, 'shell', 'getprop', 'ro.build.version.release'))
        Line ('  Model ' + $model + ', Android ' + $andr)

        if ($oldPort -and $oldPort -ne $Port) { [void](Run-Native $adb @('-s', $serial, 'reverse', '--remove', ('tcp:' + $oldPort))) }
        $rev = Run-Native $adb @('-s', $serial, 'reverse', ('tcp:' + $Port), ('tcp:' + $Port))
        $revList = Run-Native $adb @('-s', $serial, 'reverse', '--list')
        if ($revList -match ('tcp:' + $Port)) { Ok ('Port mapping tablet:' + $Port + ' -> PC:' + $Port + ' is active') }
        else { Bad 'Port mapping could not be created' ('adb said: ' + $rev) }

        $pm = Run-Native $adb @('-s', $serial, 'shell', 'pm', 'path', $AppId)
        $appInstalled = $pm -match 'package:'
        if ($appInstalled) { Ok 'PromptGate Deck app is installed on the tablet' }
        else {
            if ($apk) {
                Warn ('The app is not installed. Installing ' + $apk.FullName + ' ...')
                $inst = Run-Native $adb @('-s', $serial, 'install', '-r', $apk.FullName)
                Line ('  ' + $inst)
                $appInstalled = $inst -match 'Success'
            } else {
                Warn 'The app is not installed and no .apk file was found in this folder; the deck will open in Chrome instead.'
            }
        }

        $keyFile = Join-Path $Home_ 'key.txt'
        $key = ''
        if (Test-Path -LiteralPath $keyFile) { $key = (Get-Content -LiteralPath $keyFile -TotalCount 1).Trim() }
        if (-not $key) { Warn 'No pairing key yet (the server creates it on first start).' }
        $url = 'http://localhost:' + $Port + '/?k=' + $key

        # Can the tablet itself reach the deck through the cable?
        $probe = Run-Native $adb @('-s', $serial, 'shell', "printf 'GET /api/ping HTTP/1.0\r\n\r\n' | nc -w 3 127.0.0.1 $Port")
        if ($probe -match 'HTTP/1\.[01] 200') { Ok 'The tablet can reach the deck through the cable' }
        elseif ($probe -match 'not found|inaccessible') { Line '  (this tablet has no nc command, probe skipped)' }
        else { Warn ('The tablet could not reach the deck. Probe said: ' + ($probe -replace "`r|`n", ' ')) }

        if ($ping) {
            if ($appInstalled) {
                $r = Run-Native $adb @('-s', $serial, 'shell', 'am', 'start', '-n', ($AppId + '/.MainActivity'), '-a', 'android.intent.action.VIEW', '-d', ("'" + $url + "'"))
            } else {
                $r = Run-Native $adb @('-s', $serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', ("'" + $url + "'"))
            }
            Line ('  Opening the deck on the tablet: ' + (($r -split "`n" | Select-Object -Last 1)))
            Ok 'Sent. The tablet should now show the deck.'
        }
    }
}

# ---------------------------------------------------------------- 6. result
Head '6. Result'
if ($Problems.Count -eq 0) { Line '  No problem found. If the tablet still shows "waiting for PC", replug the cable once.' 'Green' }
else { Line ('  ' + $Problems.Count + ' problem(s) found, listed in red above.') 'Red' }

# ---------------------------------------------------------------- 7. log
Head '7. Deck log (last 15 lines)'
$logFile = Join-Path $Home_ 'deck.log'
if (Test-Path -LiteralPath $logFile) { foreach ($l in (Get-Content -LiteralPath $logFile -Tail 15)) { Line ('  ' + $l) } }
else { Line '  (no log yet: the server has never started on this PC)' }

# ---------------------------------------------------------------- report
$out = Join-Path $Home_ 'kiem-tra.txt'
try {
    if (-not (Test-Path -LiteralPath $Home_)) { New-Item -ItemType Directory -Force -Path $Home_ | Out-Null }
    # Never put the pairing key in a report that gets pasted somewhere.
    $safe = $Report | ForEach-Object { $_ -replace '\?k=[0-9A-Fa-f]+', '?k=***' }
    Set-Content -LiteralPath $out -Value $safe -Encoding UTF8
    try { Set-Clipboard -Value ($safe -join "`r`n") } catch { }
    Line ''
    Line ('  Report saved: ' + $out + '  (also copied to the clipboard; paste it into the chat)') 'Yellow'
} catch { }
