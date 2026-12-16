@echo off
rem Makes Windows run the automatic rank reader once a day (at 4:00 AM by default) while you are signed in.
rem To pick another time, run this from a Command Prompt:  install-rank-reader.bat 21:30
setlocal
cd /d "%~dp0"
set "WHEN=%~1"
if "%WHEN%"=="" set "WHEN=04:00"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\install-rank-agent.ps1" -Time "%WHEN%"
echo.
pause
