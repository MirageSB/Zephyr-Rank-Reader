@echo off
rem Runs the rank reader now (the same run as the daily 4:00 one): opens the reader's own Chrome, reads the players that are due,
rem sends their ranks to the league site, then closes. This window shows how it went and closes by itself.
rem There is a "Run rank reader" shortcut for this on the desktop.
setlocal
cd /d "%~dp0"
title Zephyr rank reader
echo Running the rank reader. The reader's Chrome opens by itself; leave it alone until it closes.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\run-rank-agent.ps1"
echo.
echo This window closes in 30 seconds.
timeout /t 30 >nul
