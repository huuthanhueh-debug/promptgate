@echo off
rem PromptGate Deck: read-only status check (changes nothing). Add -Wait 60 to keep checking for a minute.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Trang-thai.ps1" %*
echo.
pause
