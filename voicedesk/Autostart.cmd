@echo off
rem VoiceDesk: bat hoac tat tu chay khi dang nhap Windows. Bam dup de doi. Tham so: on, off, status.
setlocal
chcp 65001 >nul
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo.
    echo   Chua cai dat. Bam dup Setup.cmd truoc.
    echo.
    if not defined CI pause
    exit /b 1
)

set "MODE=%~1"
if not defined MODE set "MODE=toggle"
".venv\Scripts\python.exe" -m voicedesk --autostart %MODE%
set "CODE=%ERRORLEVEL%"
echo.
if not defined CI pause
exit /b %CODE%
