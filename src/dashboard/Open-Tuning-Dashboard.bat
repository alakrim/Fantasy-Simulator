@echo off
setlocal
title Fantasy Simulator - Tuning Dashboard

cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js was not found on this computer.
  echo Please install Node.js 22.18 or newer from https://nodejs.org/ and try again.
  echo.
  pause
  exit /b 1
)

node -e "const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 18)) { console.error('\nYour Node.js version is ' + process.version + ', but this game needs Node.js v22.18.0 or newer.\nPlease update Node.js from https://nodejs.org/ and try again.\n'); process.exit(1); }"
if errorlevel 1 (
  pause
  exit /b 1
)

node src/dashboard/cli.mjs --open
if errorlevel 1 (
  echo.
  echo The dashboard stopped with an error. See the message above.
  pause
  exit /b 1
)
