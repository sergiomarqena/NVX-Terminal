@echo off
setlocal
cd /d "%~dp0"
title NORDVEX RSI Screener
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org then run this file again.
  pause & exit /b 1
)
if not exist .env (
  copy .env.example .env >nul
  echo First run: opening .env - put your PIN, Telegram token/chat id and API keys, save, close Notepad.
  notepad .env
)
if not exist node_modules (
  echo Installing packages, one time only...
  call npm install --omit=dev
)
echo.
echo Starting NORDVEX at http://localhost:8080  (keep this window open - closing it stops the screener and alerts)
start "" http://localhost:8080
node --env-file=.env server.js
pause
