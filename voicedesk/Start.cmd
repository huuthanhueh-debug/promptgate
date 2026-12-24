@echo off
rem VoiceDesk: bat may chu tren may tinh. Giu cua so nay mo khi can dieu khien tu dien thoai.
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title VoiceDesk

if not exist ".venv\Scripts\python.exe" (
    echo.
    echo   Chua cai dat. Bam dup Setup.cmd truoc.
    echo.
    if not defined CI pause
    exit /b 1
)

".venv\Scripts\python.exe" -m voicedesk %*
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" if not defined CI pause
exit /b %CODE%
