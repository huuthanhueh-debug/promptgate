# PromptGate Deck installer for Windows 10/11.
#   deck\win\Cai-dat.cmd              install: check Node.js, get adb, autostart with Windows, start now
#   deck\win\Cai-dat.cmd -Uninstall   remove the shortcuts and stop the server (keeps your buttons)
#   -NoAdbDownload                    do not download Android platform-tools (use an adb already on PATH)
#
# ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files in the ANSI code page.
#Requires -Version 5.1
param([switch]$Uninstall, [switch]$NoAdbDownload)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$WinDir  = Split-Path -Parent $MyInvocation.MyCommand.Path
$DeckDir = Split-Path -Parent $WinDir
. (Join-Path $WinDir 'common.ps1')   # Install-Watchdog, Set-UsbNoSuspend
$Server  = Join-Path $DeckDir 'server.js'
$Vbs     = Join-Path $WinDir 'Start-Deck.vbs'
$Tools   = Join-Path $DeckDir 'tools'
$Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'PromptGate Deck.lnk'
$Desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'PromptGate Deck.lnk'

function Say($msg, $color) { if ($color) { Write-Host $msg -ForegroundColor $color } else { Write-Host $msg } }

function Stop-Deck {
    # The launcher starts the server again whenever it dies, so stop the launcher first.
    $launchers = Get-CimInstance Win32_Process -Filter "Name = 'wscript.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like '*Start-Deck.vbs*' }
    foreach ($l in $launchers) { try { Stop-Process -Id $l.ProcessId -Force -ErrorAction Stop } catch { } }
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine -like '*deck*server.js*' }
    foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; Say "  Da dung tien trinh $($p.ProcessId)" } catch { } }
}

function New-Shortcut($path, $target, $arguments, $icon, $desc) {
    $sh = New-Object -ComObject WScript.Shell
    $lnk = $sh.CreateShortcut($path)
    $lnk.TargetPath = $target
    $lnk.Arguments = $arguments
    $lnk.WorkingDirectory = $DeckDir
    $lnk.Description = $desc
    if ($icon) { $lnk.IconLocation = $icon }
    $lnk.Save()
}

Say ''
Say '  PromptGate Deck' Yellow
Say '  ---------------'

if ($Uninstall) {
    Stop-Deck
    foreach ($f in @($Startup, $Desktop)) { if (Test-Path $f) { Remove-Item $f -Force; Say "  Da xoa $f" } }
    $rw = Remove-Watchdog
    if ($rw -eq 'removed') { Say '  Da xoa tac vu giam sat (Task Scheduler)' }
    Say ''
    Say '  Da go. Cac nut ban da tao van con trong %USERPROFILE%\.promptgate-deck (xoa tay neu muon).' Green
    exit 0
}

# 1. Node.js 18+
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Say '  Chua co Node.js. Cai ban LTS tai https://nodejs.org roi chay lai Cai-dat.cmd.' Red
    exit 1
}
$ver = (& $node.Source -v).Trim()
$major = [int]($ver.TrimStart('v').Split('.')[0])
if ($major -lt 18) { Say "  Node.js $ver qua cu, can 18 tro len (https://nodejs.org)." Red; exit 1 }
Set-Content -Path (Join-Path $WinDir 'node-path.txt') -Value $node.Source -Encoding ASCII
Say "  [ok] Node.js $ver"

# 2. adb (Android platform-tools): talks to the tablet over the USB cable
$adbLocal = Join-Path $Tools 'platform-tools\adb.exe'
$adbPath = $null
if (Test-Path $adbLocal) { $adbPath = $adbLocal }
elseif (Get-Command adb -ErrorAction SilentlyContinue) { $adbPath = (Get-Command adb).Source }
elseif (-not $NoAdbDownload) {
    Say '  Dang tai Android platform-tools (khoang 7 MB) tu dl.google.com ...'
    New-Item -ItemType Directory -Force -Path $Tools | Out-Null
    $zip = Join-Path $Tools 'platform-tools.zip'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zip
    Expand-Archive -Path $zip -DestinationPath $Tools -Force
    Remove-Item $zip -Force
    if (Test-Path $adbLocal) { $adbPath = $adbLocal }
}
if ($adbPath) { Say "  [ok] adb: $adbPath" } else { Say '  [!] Chua co adb: may tinh bang se khong tu ket noi qua cap. Chay lai khong kem -NoAdbDownload.' Yellow }

# 3. Shortcuts: start with Windows (hidden) + desktop icon that opens the deck on the PC to edit buttons
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'
New-Shortcut $Startup $wscript ('"' + $Vbs + '"') $null 'PromptGate Deck: chay ngam khi mo may'
New-Shortcut $Desktop $wscript ('"' + $Vbs + '" --open') "$env:WINDIR\System32\imageres.dll,109" 'PromptGate Deck: mo tren PC de sua nut'
Say '  [ok] Tu chay khi mo Windows + bieu tuong tren Desktop'

# 3b. Safety nets so nothing has to be started by hand: a task that restarts the launcher if it is ever
#     killed, and no power-saving on USB ports (Windows otherwise cuts power to the tablet's cable).
$wd = Install-Watchdog $wscript $Vbs
if ($wd -eq 'ok') { Say '  [ok] Tac vu giam sat moi 5 phut (Task Scheduler)' } else { Say ('  [!] Khong tao duoc tac vu giam sat: ' + $wd) Yellow }
$us = Set-UsbNoSuspend
if ($us -eq 'ok') { Say '  [ok] Da tat tiet kiem dien cho cong USB (USB selective suspend)' } else { Say ('  [!] Khong tat duoc USB selective suspend: ' + $us) Yellow }

# 4. Start now
Stop-Deck
Start-Process -FilePath $wscript -ArgumentList ('"' + $Vbs + '"')
Start-Sleep -Seconds 2
try {
    $usedPort = 7790
    $pf = Join-Path $env:USERPROFILE '.promptgate-deck\port.txt'
    if (Test-Path $pf) { try { $usedPort = [int](Get-Content $pf -TotalCount 1) } catch { } }
    $ping = Invoke-RestMethod -Uri ('http://127.0.0.1:' + $usedPort + '/api/ping') -TimeoutSec 5
    if ($ping.ok) { Say "  [ok] Deck dang chay (phien ban $($ping.version))" Green }
} catch { Say '  [!] Chua thay Deck tra loi o cong 7790. Xem %USERPROFILE%\.promptgate-deck\deck.log' Yellow }

# 5. Check from outside: asks the running server and Windows, prints one line per link.
Say ''
Say '  Dang kiem tra ket noi (toi da 45 giay) ...' Yellow
try { & (Join-Path $WinDir 'Trang-thai.ps1') -Wait 45 } catch { Say ('  [!] Khong chay duoc Trang-thai: ' + $_.Exception.Message) Yellow }

Say ''
Say '  Viec con lai tren may tinh bang (lam 1 lan):' Yellow
Say '   1. Cai dat > Thong tin may > Thong tin phan mem: cham 7 lan vao "So hieu ban tao" de bat Tuy chon nha phat trien.'
Say '   2. Cai dat > Tuy chon nha phat trien: bat "Go loi USB" (USB debugging).'
Say '   3. Cam cap USB-C vao PC, bam "Cho phep" (tick "Luon cho phep may tinh nay").'
Say '   4. Trang dieu khien tu mo. Trong Chrome: menu > "Them vao man hinh chinh" de mo toan man hinh.'
Say ''
Say '  Sua nut bang chuot: bam bieu tuong "PromptGate Deck" tren Desktop.'
Say ''
