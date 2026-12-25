@echo off
REM Daily sync: last 7 days, headless, separate log per run in logs\
REM Exit code comes from sync.js: 0 ok, 1 fatal, 2 some sources failed, 3 all failed
setlocal
cd /d "%~dp0" || exit /b 1

if not exist logs mkdir logs
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm-ss"') do set "STAMP=%%i"
if not defined STAMP set "STAMP=unknown_%RANDOM%"
set "LOG=logs\sync_%STAMP%.log"

echo Run at %STAMP% > "%LOG%"
node sync.js --days 7 --headless >> "%LOG%" 2>&1
set "RC=%ERRORLEVEL%"
echo Exit code: %RC% >> "%LOG%"

echo Done with exit code %RC%. Log: %LOG%
exit /b %RC%
