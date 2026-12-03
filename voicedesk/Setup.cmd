@echo off
rem VoiceDesk: cai dat mot lan tren may tinh Windows. Bam dup de chay.
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo   VoiceDesk - cai dat
echo   ----------------------------------------------------------

rem Tim Python that su (bo qua loi tat Microsoft Store khong chay duoc).
set "PY="
python -c "import sys" >nul 2>nul
if not errorlevel 1 set "PY=python"
if not defined PY (
    py -3 -c "import sys" >nul 2>nul
    if not errorlevel 1 set "PY=py -3"
)
if not defined PY goto :nopython

%PY% -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)"
if errorlevel 1 goto :oldpython

if not exist ".venv\Scripts\python.exe" (
    echo   Tao moi truong rieng trong thu muc .venv ...
    %PY% -m venv .venv
    if errorlevel 1 goto :failed
)

echo   Tai thu vien, mat khoang mot phut ...
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q --upgrade pip
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 goto :failed

".venv\Scripts\python.exe" -m voicedesk --version
if errorlevel 1 goto :failed

echo.
if defined CI (
    ".venv\Scripts\python.exe" -m voicedesk --autostart status
) else (
    ".venv\Scripts\python.exe" -m voicedesk --autostart ask
)
echo.
echo   Xong. Buoc tiep theo: bam dup Start.cmd
echo   Khoa Claude API nhap luc nao cung duoc: bam dup ApiKey.cmd
echo.
goto :end

:nopython
echo.
echo   Chua co Python. Cai Python 3.13 bang mot trong hai cach:
echo     1. Mo PowerShell va chay:  winget install Python.Python.3.13
echo     2. Tai tu https://www.python.org/downloads/  (nho tich "Add python.exe to PATH")
echo   Sau do dong cua so nay va chay lai Setup.cmd
set "FAILED=1"
goto :end

:oldpython
echo.
echo   Python tren may qua cu. Can ban 3.12 tro len (khuyen dung 3.13):
echo     winget install Python.Python.3.13
set "FAILED=1"
goto :end

:failed
echo.
echo   Cai dat chua xong. Kiem tra ket noi mang roi chay lai Setup.cmd
set "FAILED=1"

:end
if not defined CI pause
if defined FAILED exit /b 1
exit /b 0
