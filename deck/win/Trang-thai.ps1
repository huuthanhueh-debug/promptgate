# PromptGate Deck: read-only status check, run from OUTSIDE the server. It changes nothing.
# It asks the running server (/api/health) and Windows, and prints one PASS / FAIL line per link of
#   PC -> launcher -> server -> cable -> tablet -> deck page on the tablet.
#   Trang-thai.cmd              check once
#   Trang-thai.cmd -Wait 60     keep checking up to 60 seconds until everything passes
#   Trang-thai.cmd -Json        machine-readable result
# Exit code: 0 when nothing failed, 1 otherwise.
#
# ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files in the ANSI code page.
param([int]$Wait = 0, [switch]$Json)
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[System.Net.WebRequest]::DefaultWebProxy = $null   # 127.0.0.1 is never sent through a proxy

$WinDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$DeckDir = Split-Path -Parent $WinDir
$Home_   = Join-Path $env:USERPROFILE '.promptgate-deck'
. (Join-Path $WinDir 'common.ps1')

function Read-Port {
    $p = 7790
    try { $n = [int](Get-Content -LiteralPath (Join-Path $Home_ 'port.txt') -TotalCount 1 -ErrorAction Stop); if ($n -gt 1023 -and $n -lt 65536) { $p = $n } } catch { }
    return $p
}

function Get-Health($port) {
    try { return Invoke-RestMethod -Uri ('http://127.0.0.1:' + $port + '/api/health') -TimeoutSec 3 } catch { return $null }
}

function New-Row($name, $state, $detail, $fix) {
    return New-Object PSObject -Property @{ Name = $name; State = $state; Detail = $detail; Fix = $fix }
}

function Get-Rows {
    $rows = New-Object System.Collections.ArrayList
    $vbs = Join-Path $WinDir 'Start-Deck.vbs'
    $port = Read-Port
    $h = Get-Health $port
    $srvOk = ($h -and $h.app -eq 'promptgate-deck')

    # 1. server
    if ($srvOk) { [void]$rows.Add((New-Row 'Server on this PC' 'ok' ('PromptGate Deck ' + $h.version + ' on port ' + $h.port + ', up ' + $h.uptimeS + ' s') '')) }
    else { [void]$rows.Add((New-Row 'Server on this PC' 'fail' ('nothing answers on port ' + $port) 'Wait a minute (the launcher restarts it), or double-click Kiem-tra.cmd.')) }

    # 2. launcher keeps the server alive
    $launcher = $null
    try { $launcher = Get-CimInstance Win32_Process -Filter "Name = 'wscript.exe'" -ErrorAction Stop | Where-Object { $_.CommandLine -and $_.CommandLine -like '*Start-Deck.vbs*' } | Select-Object -First 1 } catch { }
    if ($launcher) { [void]$rows.Add((New-Row 'Launcher (restarts the server)' 'ok' ('running, pid ' + $launcher.ProcessId) '')) }
    else { [void]$rows.Add((New-Row 'Launcher (restarts the server)' 'warn' 'not running: the server is not supervised right now' 'The watchdog task starts it within 5 minutes, or double-click Kiem-tra.cmd.')) }

    # 3. start with Windows
    $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'PromptGate Deck.lnk'
    $startupOk = $false
    if (Test-Path -LiteralPath $lnk) { try { $startupOk = ((New-Object -ComObject WScript.Shell).CreateShortcut($lnk).Arguments -like ('*' + $vbs + '*')) } catch { } }
    if ($startupOk -and (Test-StartupSwitchedOff)) { [void]$rows.Add((New-Row 'Starts with Windows' 'fail' 'switched off in Task Manager > Startup apps' 'Task Manager > Startup apps > PromptGate Deck > Enable.')) }
    elseif ($startupOk) { [void]$rows.Add((New-Row 'Starts with Windows' 'ok' 'Startup shortcut points at this folder' '')) }
    else { [void]$rows.Add((New-Row 'Starts with Windows' 'fail' 'Startup shortcut missing or points elsewhere' 'Double-click Kiem-tra.cmd once.')) }

    # 4. watchdog task
    if (Test-Watchdog) { [void]$rows.Add((New-Row 'Watchdog task (every 5 min)' 'ok' 'registered in Task Scheduler' '')) }
    else { [void]$rows.Add((New-Row 'Watchdog task (every 5 min)' 'warn' 'not registered (optional safety net)' 'Double-click Cai-dat.cmd or Kiem-tra.cmd.')) }

    # 5-8. adb, tablet, app, deck page: only what the server reports
    if (-not $srvOk) {
        [void]$rows.Add((New-Row 'USB link and tablet' 'fail' 'cannot be checked while the server is down' 'Fix the server first.'))
        return $rows
    }
    $adbOk = $false
    try { $adbOk = ($h.adb.available -eq $true) } catch { }
    if ($adbOk) { [void]$rows.Add((New-Row 'adb (USB tool)' 'ok' 'answering' '')) }
    else { [void]$rows.Add((New-Row 'adb (USB tool)' 'fail' 'not available' 'Double-click Cai-dat.cmd while online: it downloads adb.')) }

    $devs = @($h.adb.devices)
    if ($devs.Count -eq 0 -or -not $devs[0]) {
        [void]$rows.Add((New-Row 'Tablet on the cable' 'fail' ('no tablet seen, adb restarted ' + [string]$h.adb.repairs + ' time(s) so far') 'It keeps looking. Check the cable: data cable, straight into the PC, USB debugging on.'))
        return $rows
    }
    $d = $devs[0]
    switch ([string]$d.state) {
        'device'       { [void]$rows.Add((New-Row 'Tablet on the cable' 'ok' ([string]$d.model + ' connected') '')) }
        'unauthorized' { [void]$rows.Add((New-Row 'Tablet on the cable' 'fail' 'tablet has not allowed this PC' 'On the tablet tap Allow on "Allow USB debugging?" (tick Always allow).')) }
        'offline'      { [void]$rows.Add((New-Row 'Tablet on the cable' 'fail' 'tablet shows offline: the PC is repairing it' 'If it stays so for a minute, unplug and replug the cable once.')) }
        default        { [void]$rows.Add((New-Row 'Tablet on the cable' 'fail' ('state: ' + [string]$d.state) 'Replug the cable.')) }
    }
    if ([string]$d.state -ne 'device') { return $rows }

    if ($d.ready) { [void]$rows.Add((New-Row 'Cable port mapping' 'ok' 'tablet reaches the PC' '')) }
    else { [void]$rows.Add((New-Row 'Cable port mapping' 'fail' ('not ready yet ' + [string]$d.error) 'It is retried every few seconds.')) }

    if ([string]$d.app -eq 'installed') { [void]$rows.Add((New-Row 'Deck app on the tablet' 'ok' 'installed' '')) }
    elseif ([string]$d.app -eq 'install-failed') { [void]$rows.Add((New-Row 'Deck app on the tablet' 'warn' 'automatic install failed; the deck opens in Chrome instead' 'Install PromptGate-Deck.apk by hand (see the guide).')) }
    else { [void]$rows.Add((New-Row 'Deck app on the tablet' 'warn' 'not installed or not checked yet' '')) }

    if ([string]$d.lastExit -ne '') { [void]$rows.Add((New-Row 'Why the app last stopped' 'warn' ([string]$d.lastExit + ', reopened ' + [string]$d.reopened + ' time(s) this run') 'LOW_MEMORY or USER_REQUESTED: see "Samsung settings" in the guide.')) }

    if ($h.tablet.connected) { [void]$rows.Add((New-Row 'Deck page open on the tablet' 'ok' 'the tablet is showing the deck' '')) }
    else { [void]$rows.Add((New-Row 'Deck page open on the tablet' 'fail' 'tablet is not showing the deck yet' 'The PC opens it by itself within about 30 seconds.')) }
    return $rows
}

# The last starts, oldest first: seconds after the server started until each link was there.
function Show-Boots {
    $h = Get-Health (Read-Port)
    if (-not $h -or -not $h.boots) { return }
    Write-Host '  Last starts (seconds until: adb / tablet seen / cable mapped / page open; repairs)' -ForegroundColor Yellow
    foreach ($b in @($h.boots)) {
        $t = @($b.adbS, $b.tabletS, $b.readyS, $b.pageS) | ForEach-Object { if ($null -eq $_) { '-' } else { [string]$_ } }
        $at = [string]$b.at
        try { $at = ([datetime]$b.at).ToLocalTime().ToString('yyyy-MM-dd HH:mm') } catch { }
        Write-Host ('    ' + $at + '  ' + ($t -join ' / ') + '; ' + [string]$b.repairs + '  ' + [string]$b.state)
    }
    Write-Host ''
}

$deadline = (Get-Date).AddSeconds($Wait)
$rows = $null
while ($true) {
    $rows = Get-Rows
    $failN = @($rows | Where-Object { $_.State -eq 'fail' }).Count
    if ($failN -eq 0 -or (Get-Date) -ge $deadline) { break }
    Start-Sleep -Seconds 3
}

if ($Json) {
    $rows | Select-Object Name, State, Detail, Fix | ConvertTo-Json
} else {
    Write-Host ''
    Write-Host '  PromptGate Deck: status' -ForegroundColor Yellow
    Write-Host ('  ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) 
    Write-Host ''
    foreach ($r in $rows) {
        $tag = '[ ok ]'; $col = 'Green'
        if ($r.State -eq 'warn') { $tag = '[warn]'; $col = 'Yellow' }
        if ($r.State -eq 'fail') { $tag = '[FAIL]'; $col = 'Red' }
        Write-Host ('  ' + $tag + ' ' + $r.Name.PadRight(32) + ' ' + $r.Detail) -ForegroundColor $col
        if ($r.State -ne 'ok' -and $r.Fix) { Write-Host ('         -> ' + $r.Fix) -ForegroundColor $col }
    }
    Write-Host ''
    Show-Boots
    if ($failN -eq 0) { Write-Host '  Everything is connected. Nothing to do.' -ForegroundColor Green }
    else { Write-Host ('  ' + $failN + ' link(s) not working yet, see the lines marked FAIL.') -ForegroundColor Red }
}
if ($failN -eq 0) { exit 0 } else { exit 1 }
