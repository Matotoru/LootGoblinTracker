@echo off
setlocal
title LootGoblin Tracker - Uninstaller
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\uninstall.ps1"
set "uninstallExit=%errorlevel%"
echo.
pause
exit /b %uninstallExit%
