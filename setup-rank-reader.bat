@echo off
rem Opens the rank reader's own Chrome (a separate profile, so your everyday Chrome is untouched) on its extensions page, so you can
rem load the reader's extension once: turn on Developer mode, press Load unpacked, choose the tools\rank-reader-extension folder.
rem See "The automatic rank reader" in README.md.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\run-rank-agent.ps1" -Setup
echo.
echo The reader's Chrome should be opening on its extensions page.
echo Load this folder with Load unpacked:  %~dp0tools\rank-reader-extension
pause
