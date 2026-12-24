@echo off
rem VoiceDesk: cai dat mot lan tren may tinh Windows. Bam dup de chay.
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo.
echo   VoiceDesk - cai dat
echo   ----------------------------------------------------------

rem Tim Python 3.12 tro len. Thu lan luot: lenh python, py -3.13, py -3.12, py -3,
rem roi tung python.exe trong PATH. May co the co Python cu dung truoc trong PATH,
rem nen khong dung lai o ban dau tien tim thay. Bo qua loi tat Microsoft Store.
set "PY="
set "SEEN="
call :try python
call :try py -3.13
call :try py -3.12
call :try py -3
for /f "delims=" %%P in ('where python 2^>nul') do call :try "%%P"
if defined PY goto :havepython
if defined SEEN goto :oldpython
goto :nopython

:havepython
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
echo   Cai xong, dong cua so nay roi bam dup lai Setup.cmd.
echo   Neu van bao nhu cu: dang xuat Windows, dang nhap lai, roi chay lai Setup.cmd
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

:try
if defined PY exit /b 0
echo %*| findstr /i /c:"WindowsApps" >nul && exit /b 0
call %* -c "import sys" >nul 2>nul
if errorlevel 1 exit /b 0
set "SEEN=1"
call %* -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 12) else 1)" >nul 2>nul
if not errorlevel 1 set "PY=%*"
exit /b 0
