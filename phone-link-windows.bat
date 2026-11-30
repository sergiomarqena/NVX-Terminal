@echo off
title NORDVEX phone link
where cloudflared >nul 2>nul
if errorlevel 1 (
  echo Installing Cloudflare Tunnel one time...
  winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements
  echo Close this window and run phone-link-windows.bat again.
  pause & exit /b 0
)
echo Start start-windows.bat first. Look for the https://....trycloudflare.com address below and open it on your phone.
cloudflared tunnel --url http://localhost:8080
pause
