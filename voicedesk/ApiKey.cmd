@echo off
rem VoiceDesk: nhap khoa Claude API mot lan, luu tren may nay. Bam dup de chay.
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

".venv\Scripts\python.exe" -m voicedesk --set-key
set "CODE=%ERRORLEVEL%"
echo.
if not defined CI pause
exit /b %CODE%
