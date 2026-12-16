@echo off
rem Takes the daily rank reader task away again. (The reader's Chrome profile and the script in it are left alone.)
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install-rank-agent.ps1" -Remove
echo.
pause
