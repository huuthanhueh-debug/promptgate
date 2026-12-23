# Shared helpers for Cai-dat.cmd (install.ps1) and Kiem-tra.cmd (Kiem-tra.ps1).
# ASCII-only on purpose: Windows PowerShell 5.1 reads .ps1 files in the ANSI code page.

$script:WatchdogName = 'PromptGate Deck watchdog'

# A task that runs every 5 minutes while you are signed in and starts the launcher. If the launcher
# and the server are already running it changes nothing (a second server notices the first and exits).
# It is the safety net for the case where the launcher itself has been killed.
function Install-Watchdog($wscript, $vbs) {
    try {
        $action   = New-ScheduledTaskAction -Execute $wscript -Argument ('//B "' + $vbs + '"')
        $trigger  = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
        $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0)
        $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
        $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive
        # Also at sign-in: Windows holds Startup shortcuts back for a while after sign-in, a task runs at once.
        # Some PCs let only an administrator add a sign-in trigger; the 5-minute one then stands alone.
        try {
            $logon = New-ScheduledTaskTrigger -AtLogOn -User $me
            Register-ScheduledTask -TaskName $script:WatchdogName -Action $action -Trigger @($logon, $trigger) -Settings $settings -Principal $principal -Force -ErrorAction Stop | Out-Null
        } catch {
            Register-ScheduledTask -TaskName $script:WatchdogName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force -ErrorAction Stop | Out-Null
        }
        return 'ok'
    } catch { return ('failed: ' + $_.Exception.Message) }
}

function Test-Watchdog {
    try { return [bool](Get-ScheduledTask -TaskName $script:WatchdogName -ErrorAction Stop) } catch { return $false }
}

# Startup shortcuts can be switched off in Task Manager > Startup apps; the file stays, Windows skips it.
# Windows notes that in the first byte of a registry value: odd means switched off.
function Test-StartupSwitchedOff {
    try {
        $v = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder' -ErrorAction Stop).'PromptGate Deck.lnk'
        return [bool]($v -and (($v[0] -band 1) -eq 1))
    } catch { return $false }
}

function Remove-Watchdog {
    try { Unregister-ScheduledTask -TaskName $script:WatchdogName -Confirm:$false -ErrorAction Stop; return 'removed' } catch { return 'none' }
}

# Windows cuts power to idle USB ports ("USB selective suspend"), which drops the tablet. Off for the
# active power plan, on mains and on battery. To undo: run the same two lines with 1 instead of 0.
function Set-UsbNoSuspend {
    try {
        $sub = '2a737441-1930-4402-8d77-b2bebba308a3'
        $set = '48e6b7a6-50f5-4782-a5d4-53bb8f07e226'
        & powercfg /SETACVALUEINDEX SCHEME_CURRENT $sub $set 0 | Out-Null
        $c1 = $LASTEXITCODE
        & powercfg /SETDCVALUEINDEX SCHEME_CURRENT $sub $set 0 | Out-Null
        $c2 = $LASTEXITCODE
        & powercfg /SETACTIVE SCHEME_CURRENT | Out-Null
        if ($c1 -eq 0 -and $c2 -eq 0) { return 'ok' }
        return ('failed: powercfg exit ' + $c1 + '/' + $c2)
    } catch { return ('failed: ' + $_.Exception.Message) }
}
