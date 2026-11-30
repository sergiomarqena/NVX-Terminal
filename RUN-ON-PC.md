# Run NORDVEX on your Windows PC (temporary, until a server is ready)

1. Install Node.js LTS from https://nodejs.org (one time).
2. Download this repo as ZIP, unzip it, double-click `start-windows.bat`.
3. First run opens `.env`: set `ALERT_PIN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `COINMARKETCAP_API_KEY`, save and close. The browser opens http://localhost:8080.
4. Phone: also run `phone-link-windows.bat` and open the https://...trycloudflare.com address it prints (the address changes every time).

Alerts and Telegram work only while the PC is on and the black window stays open.

## No PC? Run it in GitHub Codespaces (works from a phone/tablet browser)
Repo > branch `local-run` > green **Code** button > **Codespaces** > **Create codespace on local-run**. Wait until it opens, then open the **Ports** tab and tap the globe icon next to port 8080. It starts the screener by itself (no keys needed; alerts stay off). The codespace sleeps after ~30 minutes without activity; reopen it to wake the site.
