@echo off
rem PromptGate Deck: cai dat tren Windows. Them -Uninstall de go.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
