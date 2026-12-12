@echo off
title GTA VI (VODKA) 100% Auto-Tracker
cd /d "%~dp0"

set "NODE_BIN=%~dp0node.exe"
if not exist "%NODE_BIN%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js is not installed. Please install Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
  )
  set "NODE_BIN=node"
)

if not exist "server\node_modules\ws" (
  echo Installing server dependencies...
  pushd server
  call npm install --no-audit --no-fund
  popd
)

echo Starting GTA VI (VODKA) 100%% Auto-Tracker...
echo Your browser will open automatically at http://127.0.0.1:8080/
echo Close this window to stop the tracker.
echo.
"%NODE_BIN%" server\index.js
pause
