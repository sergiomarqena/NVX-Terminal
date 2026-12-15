# NORDVEX RSI Screener

A real-time, read-only crypto spot-market RSI dashboard.

## Runtime
- Node.js 20+
- Express static/API server and browser WebSocket gateway
- MEXC public Spot REST market data; no exchange API key or account connection
- Wilder RSI-14 on 1m, 5m, 15m, 1h, 4h, 1d and 1w candles; 12h, 2d and 3d are aggregated from 4h/daily candles
- Universe: **every enabled MEXC USDT spot pair with 24h volume** (~1,300 coins), not just the top 100
- Market cap: MEXC has none, so it comes from CoinGecko (CoinPaprika fallback), matched by ticker with a price sanity check, shown as supply × live MEXC price. UI: **MCAP** filter tiers (plus 24h volume and 24h change filters), MCAP column, **X axis → Market Cap**, MCAP min/max on alerts. Optional env: `COINMARKETCAP_API_KEY` (preferred: whole list in one call, refreshed hourly), `COINGECKO_API_KEY`, `MCAP_PAGES` (250 coins per page, default 8), `MCAP_REFRESH_MIN` (default 30)
- Refresh timeline (chip above the chart → window): last/next refresh of coin list, prices, open interest, market cap, and every coin added to / delisted from MEXC (`/api/timeline`; yellow-ringed dots = added in the last 24h)
- Auto-save: timeframe, market, X axis, filters, zone chips, table chips and sorting are remembered per device. Futures only is one server-side switch (toolbar button) for the screener and all alerts
- Every deploy gets a build id; `index.html` is never cached and scripts carry `?v=BUILD`, so the website and the installed app always match (open pages reload themselves after a deploy)
- Open interest (USD) from MEXC USDT-margined futures: `holdVol × contractSize × fairPrice`, matched to spot by base coin. Coins without a perpetual show no OI. UI: **Market → OI Top 50/100/200**, **X axis → Open Interest**, OI column in the table
- Scatter background: procedural canvas "tunnel" animation (`public/bg.js`); respects `prefers-reduced-motion`, pauses when hidden
- How it stays inside MEXC's limits (300 weight / 10s per IP, 429s risk an IP ban):
  - one shared pacer for all spot REST calls (`MEXC_RATE`, default 15 weight/s) and a hard back-off on any 429/418
  - the 24h ticker (every 15s) updates each coin's latest candle, so RSI moves live for all coins and timeframes without re-downloading candles
  - candles are re-fetched only when a period closes; first load fills 4h → 1h → 1d → 15m → 1w → 5m → 1m (about 10 min for everything, the default 4H view is ready in ~2 min)
  - every coin has every timeframe: exact 1m/5m candles are re-downloaded on each close for the most liquid coins (`SCREENER_1M_COINS`=150, `SCREENER_5M_COINS`=500); the rest are seeded once, built from the 15s ticker and fully re-synced every `SCREENER_1M_RESYNC_MIN`=15 / `SCREENER_5M_RESYNC_MIN`=30 minutes
- External alerts are sent only when a candle closes across the configured RSI threshold

## Run
```bash
npm install
npm start
```

## Screener controls
- **Scatter zoom / pan**: mouse wheel, pinch, double-click or the +/−/⤢ buttons zoom; drag to move. Zoom is semantic, so coin names appear as you zoom into a cluster. Tap/click a dot to open the coin. *Reset view* restores everything.
- **Sortable table**: click any column header (Price, 1h %, 24h %, OI and every RSI timeframe 1m → 1W). First click = highest first, second = lowest first, third = clear. Coins with no data for that timeframe always sort last.
- **Coin drawer chart**: candlesticks + volume + RSI(14) pane, live every 5s, intervals 1m–1W. Opens on the timeframe you are sorting by. Data comes from `/api/klines` (cached 4s, coalesced, per-IP limited, shares the MEXC request pacer). Chart library: TradingView Lightweight Charts (Apache-2.0, vendored in `public/vendor`).
- **New-coin sound**: the server re-reads the MEXC listing every `UNIVERSE_REFRESH_MS` (default 120000) and pushes a `newcoin` event when a symbol appears that it has not seen before; the page plays a chime and shows a toast. Toggle with the 🔊 button. Browsers only allow audio after the first tap on the page.

## Optional tuning variables
`SCREENER_MAX_COINS` (`all` by default; the old `SCREENER_COINS` cap is ignored), `SCREENER_MIN_VOLUME` (24h USDT volume floor, default 0), `MEXC_RATE`, `SCREENER_1M_COINS`, `SCREENER_5M_COINS`, `UNIVERSE_REFRESH_MS`, `MEXC_REST_URL`, `MEXC_FUTURES_URL`.

## Alerts and the installable web app
Alerts are rules you create in the **Alerts** panel (PIN protected) and are evaluated on the server, so they fire while your phone is locked:
timeframe + "RSI crosses above/below N" (live, or confirmed on bar close), coin scope (all / OI top 50-200 / top 60 / your own list), minimum 24h volume,
cooldown per coin, and an optional **volume filter**: the last *closed* bar of a chosen timeframe must have volume >= x times its SMA(n) (same maths as the MA line on the chart).
Delivery: Telegram, Web Push notifications (works with the app closed) and a toast + sound when the page is open. Many hits in one cycle are sent as one digest message.

Railway variables:
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` - Telegram delivery (press Start on your bot first; the chat id must be yours, not the bot's)
- `ALERT_PIN` - required: the PIN that unlocks the Alerts panel (the site itself is public)
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` - Web Push identity (generate once with `npx web-push generate-vapid-keys`; changing them invalidates existing subscriptions)
- `DATA_DIR` - optional folder (a Railway Volume mount) for `alerts.json`; without it alerts live on the container disk and the browser re-sends its backup copy after a redeploy
- `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_TO` - optional WhatsApp Cloud API channel

Install: Android/desktop Chrome show an **Install** button; on iPhone use Share > Add to Home Screen, open the app from the home screen, then tap *Enable* in the Alerts panel (iOS only allows push for installed web apps).

## Golden Watchlist, hover card, Day / Night theme
- **Golden Watchlist** - every coin one of your alerts fires on is saved on the server at that moment (alert option "Add to Golden Watchlist", on by default), with the time, alert name, RSI and price. The panel under the chart shows the move since then, peak and dip. Reading is public; removing coins, clearing, the auto-remove setting and manual adds need `ALERT_PIN`. Stored in `DATA_DIR/alerts.json` (mount a volume there to keep it across restarts). API: `GET/DELETE /api/golden`, `POST/DELETE /api/golden/:symbol`.
- **Golden tab (Buy Zone)** - a separate tab (`Golden ✦`) with its own engine in `buyzone.js` and its own settings (`DATA_DIR/buyzone.json`); it only reads the Golden Watchlist and market data, so alerts and the screener are unaffected. Each coin gets a status (BEST BUY / WATCH / WAIT / EXTENDED / AVOID), a 0-100 score (pullback depth, short-timeframe RSI cooled, 1h/4h trend, turning up, holding the alert price, liquidity), an entry zone, stop, target and R:R. Optional Telegram message the first time a coin reaches BEST BUY. It also records the move 1h / 4h / 24h after each alert and after reaching the zone (win rates per alert). API: `GET /api/buyzone`, `PUT /api/buyzone/settings`, `POST /api/buyzone/settings/reset`, `DELETE /api/buyzone/stats` (PIN for changes). A decision aid, not financial advice.
- **Hover card** - point at a dot on the heatmap (mouse): price, change of the running candle, market cap, open interest, RSI change and every timeframe's RSI. Data from `GET /api/coin/:symbol/extra?tf=`.
- **Day / Night** - toolbar button, remembered per device. `public/theme-light.css` is generated from `styles.css` by `tools/gen-light-theme.mjs` (`npm i --no-save postcss && node tools/gen-light-theme.mjs`); hand-written Day rules go in `tools/light-extra.css`. Run the generator again after changing `styles.css`.

## Endpoints
- GET /api/health
- GET /api/config
- GET /api/market/universe
- GET /api/market/snapshot
- GET /api/market/scan
- GET /api/backtest?symbol=BTCUSDT
- WebSocket /ws

## Notes
- Market data is read-only. No order placement, wallet access, or account API keys.
- RSI threshold notifications describe indicator conditions; they are not buy/sell recommendations.
- Historical RSI illustration excludes fees and slippage. It is not a prediction.
- Watchlist and alert preferences are stored in the user's browser.


## Golden tab extras
- **Sub-tabs** inside Golden ✦ (one section at a time, no long scroll, sticky and swipeable on a phone): Buy zone (settings + your alert coins), Early Pump (radar), Pump Lab, Scorecard (daily gainers + past alerts), Why not caught?. The chosen tab is remembered (`nvx-gztab`); small badges show the radar count and BUY coins.
- **Hunt report** (Golden ✦ → 🔬 Hunt report, `hunt.js`, `/api/hunt`): measures every alert the server remembers (sent and held back by the quality gate) against the real 5m candles - what the coin looked like just before the alert (move, candle size, volume, RSI, how often it had alerted, coin size) and what it did in the next 4 hours. Sorts alerts into good (default +8% in 4h) / middle / fizool (under +2%), shows what the gate did to each group, per-alert-type results, which single measurement separates good from fizool best, and the simplest 1-3 filters that would drop the most fizool while keeping at least 70% of the good ones. Results are kept per alert (`hunt.json`), so a re-run only downloads new alerts. Read-only: it never changes alerts or settings.
- **Alert Learner** (same tab, `hunt.js`): trains a small logistic-regression model on the 13 before-the-alert measurements of your own measured alerts (good vs fizool; the middle group is left out). It is only trusted if, on the newest 30% of alerts it never trained on, it ranks better than chance (AUC >= 0.60) and the alerts it lets through are at least the target % good (default 60). If so it replaces the hand-set quality gate: every new alert gets a learned chance (shown as "AI N%" on Golden rows and "Learned ✓" in Telegram) and is held back below the cut-off. No daily alert limit - only the score decides. If it stops proving itself it switches itself off and the normal gate takes over. Retrains every 30 min and when the settings are saved (PIN needed). The tab also shows how FAST (+8% in 1h) / SLOW (later within 4h) / FIZOOL alerts looked just before firing.
- **Momentum conditions** (alert editor): optional per-alert checks that the coin is already moving - candle size (average high-low of the last hour, % of price), price move over the last 60 min, and distance above the 3-hour low. Same measurements as the Hunt report, taken from the latest closed 5m bars when the alert triggers. Coins with too little history are not blocked. Also: coins with an unknown market cap (new listings) are never blocked by the alert's min/max MCAP limits.
- **Self-learn tools** (Hunt report tab): the learner can be told which measurements it may look at (tick / untick), a **recipe** turns the data into real alert settings (candle size, 60-min move, distance from the 3h low, min volume, volume-flow bars) with a "Make this alert" button, and an optional **auto-pilot** keeps one managed alert ("AUTO self-learned") in line with the latest recipe (only when the recipe is clearly better than the base rate, at most every 12 h; your own alerts are never touched). The **Timing study** looks at the 90 min before every alert: how long the move had already been running, and which early sign (5m volume spike, 5m green bar 1%+, 3 volume bars, +2% in 30 min, 5m RSI cross 60 / 70, 15m RSI cross 60) came first, how often it was a real pump, and how many minutes earlier than the alert it fired. Older alerts are re-measured once for it.
- **NEXTRA v2 (precise)** (⚡ tab, `nextra.js`, `public/nextra.js`, `/api/nextra`): LONG (BUY) / SHORT (SELL) scalp signals on every MEXC USDT perpetual (BTC and ETH too), as **paper trades** (never a real order). One futures ticker call every ~2 s keeps a rolling 15-minute price + turnover history per coin. Three stages: (1) a *candidate* - a 60-second move well above that coin's own normal wiggle (z-score) on a volume jump, still accelerating, at its 5-minute extreme, not already run; (2) a **16-second confirmation** - the move must still be holding (continuation) and must not have pulled back more than a set share of the spike, on a liquid coin (default turnover >= $1M); only then the entry is made, at the confirmation price (this removes spike-and-fade traps); (3) the paper trade closes on target (1.5 %), stop (0.7 %), trailing give-back, no follow-through or time (max 8 min); net result is after an estimated fee+slippage cost. **Self-learning:** every candidate - traded or rejected - is tracked for ~8 minutes (`nextra-cands.json`); about every 25 minutes (or with "Learn now") the learner replays them with thousands of filter + exit combinations, picks the best on the older 65 % and reports it on the newer 35 % it never saw. It is called *proven* only if that unseen part is profitable (>= 12 spikes, avg > +0.05 % after costs) and better than the current settings; then it can apply it by itself (Auto, max once per 3 h) or with the Apply button. If nothing is profitable it says so. The terminal shows one big coin with BUY / SELL, a heartbeat while the trade runs, golden lights and PROFIT BOOKED when it closes in profit, then WAITING FOR NEW COIN. History shows trades, stats, the learner and the latest spikes that were *not* traded and why. Off by default; settings and ON/OFF need the PIN. Telegram on entry and on close (capped per hour). Needs about 5 minutes of history after a restart.
- **Chart tab** (`tvchart.js`, third tab next to Screener and Golden): a full-size TradingView-style chart for any coin. Search a coin or pick from the list (Golden / Gainers / Volume / All), timeframes 1m-1w, chart types (candles, hollow, Heikin Ashi, bars, line, area), volume + volume MA, RSI pane you can resize, your alert marks (green sent / grey held back) and first-alert line, drawing tools (horizontal line, trend line, saved per coin), log / % price scale, magnet crosshair, local or UTC time, countdown to the candle close, full screen and PNG export. **Theme is fully customisable**: 7 presets (Follow site, Night, TradingView Dark/Light, Midnight blue, Terminal green, Mono, Gold on black), every colour editable, grid / watermark / text size, copy-paste a theme to another device. Everything is saved in the browser (`nvx-tv`); candles come from `/api/klines` (up to 500 per request). The detail drawer has a `↗ Full chart` button that opens the coin here.
- **2nd Leg**: a coin that already pumped, paused about 8 h on the 15m chart, and is now breaking above the pause high with RSI rising. Shows an entry area just above that high (no chasing), a stop under the pause low and a measured-move target. Stays on the board for 3 h while it holds the breakout.
- **BTC guard**: if BTC falls by the chosen % within about an hour, BEST BUY / 2nd Leg are shown as WATCH and no Telegram is sent (45 min cool-off).
- **Early Pump Radar** (`radar.js`, `/api/radar`): samples price and 24h volume of every coin about every 30 s and flags a quiet coin that rises ≥ 2 % in 10 min while volume per minute is ≥ 3× its normal rate. Needs about 20 minutes of history after a restart. Hits are stored in `radar.json` with the result 15 min / 1 h / 4 h later.
All of these are decision aids, not financial advice.

## Voice, mood colour, GL theme, HD view
- **Voice** (toolbar button): says the coin name when a coin is listed or delisted, and when BEST BUY / 2nd Leg / an Early Pump hit appears. Browser speech, needs one tap on the page first.
- **Good coin**: golden light in the animations + a chime. **Mood colour**: animations turn red when the market is bearish (average 1h/4h RSI low, or BTC guard on), green when bullish, teal when neutral.
- **GL theme** (theme button cycles Night, Day, GL): pure black, the animation runs behind the whole site, panels are clear frosted glass.
- **HD** (button next to Export SVG): full-screen vortex of all coins. Colour = price move on the chosen timeframe (green = pump, white = flat, red = dump), dot size = how big the move is, distance from the centre = momentum (hot coins sit near the middle). Mouse wheel zooms at the cursor, drag pans, double-click resets, two-finger pinch on phones. Hover for the coin card, click to open the chart. The old RSI layout / RSI-zone colours / volume size are still in the ⚙ Filters panel.
- **Early Pump Radar settings** live in the radar panel: skip big coins (BTC, ETH, TRX, DOGE, PEPE ... and stablecoins), your own skip list, and a Telegram messages-per-hour cap.
- **Pump Lab** (`pumplab.js`, `/api/pumplab`): learns from public MEXC 15m candles (no API key, paced through the shared REST helper) what coins looked like before they pumped (+15% within 4 h, +30% = big) and compares that with normal moments. Signals are plain price/volume/RSI facts (volume build-up and burst, tight range, RSI 15m level and turn, flush and recovery, strength vs BTC, 24 h move, position in range; no moving averages). It gives every coin a Pump Potential score (0-100) shown in the Golden table and radar, a market-wide "Highest Pump Potential right now" board (rotating batches, about 45 candle requests every 2.5 min) and a report that validates the score on the newest 30% of pumps it did not learn from. First run starts a few minutes after boot, then every 6 h (or the Run backfill button). State: `pumplab.json`.
- **BEST BUY follow-up**: the Golden table has no stop/target/R:R any more; it shows how far a coin ran since it first became BEST BUY / 2nd Leg (and its high). At +5/10/20/40/80% there is a voice line, a toast and (if Telegram is on) a message such as "STRK is up 10% since best buy".
- **DIP / AVOID**: a flush below the alert price is DIP (wait for recovery); AVOID is only for a broken structure (gave back most of the pump, under the pre-pump base, or 1h and 4h both dead). BTC only shows a warning banner and never blocks anything.
- **Radar** skips big coins by market cap (default above $1.5B; unknown market cap falls back to the fixed list), samples every ~14 s and saves its history (`radar-hist.json`), so a redeploy does not cost the 15 min warm-up.
- **HD view** has its own filters (Futures / Spot only / All, RSI zones, minimum volume, Golden only, hide big coins, search, label density, colour and size options), saved in the browser (`nvx-hd`).
- **Volume + delta + OI (Pump Lab v2)**: the score now also uses volume vs its 20-bar average (burst, candles in a row above it, trend) and an estimated buy/sell delta from candle closes. Real delta (taker flow from public MEXC trades) and open-interest history (`oi-hist.json`, 48 h) are collected into a live log; a forward test on that log shows whether they really precede pumps before they are given any weight. Pump Lab learns from futures coins only by default.
- **Radar volume burst**: besides "+2% in 10 min", a huge volume candle with +1.5% in 5 min after a quiet base is caught too (marked ⚡ burst).
- **Why wasn't this coin caught?** (`/api/diag?symbol=`): shows every gate of the alert rules and the radar for one coin with the live numbers.
- **Alert editor: "Volume flow & OI"** box: an alert can also require volume above its own average for N bars in a row, estimated buy/sell delta of the last 6 bars, and futures OI up X% in 1 h (all checked on closed bars when the alert triggers; shown in the Telegram text and in the "why wasn't this coin caught?" checker).
- **Futures data source (default)**: candles, prices, 24h change (the same figure MEXC's gainers list shows), turnover and funding come from MEXC USDT perpetuals (`/api/v1/contract/*`), so RSI and charts match the futures charts you trade. A toolbar button (`Data: Futures / Spot`, needs the alert PIN) switches the whole screener back to spot; the RSI history reloads. If the futures candle API never delivers, the server falls back to spot by itself. 1000-prefixed contracts (1000PEPE) keep their contract name; their market cap uses the unscaled price.
- **Funding rate**: tracked from the contract ticker; shown as tags (shorts paying = squeeze fuel, longs crowded = dump risk), counted as a confirmation, and logged in the Pump Lab forward test.
- **Quality gate** (Golden tab): an alert only goes to Telegram, push and the Golden list when the coin's live Pump Lab score is at least the set value (default 85) and it has at least N confirmations (default 2) from: volume, delta, OI, funding, strength vs BTC. Held-back alerts are still logged and drawn on the chart as grey circles. Per-alert switch in the alert editor. If Pump Lab has no model yet, everything passes.
- **Golden list**: a coin that alerts again jumps back to the top (NEW / RE-ALERT badges), the first alert time stays visible with the last alert under it.
- **Daily gainers scorecard** (`gainers.js`, `/api/gainers`): records the day's top futures gainers (day resets 9 PM Pakistan time) and compares them with the alerts: EARLY / MID / LATE / HELD BACK / MISSED, with how much of the move was already done at the first alert. "Why?" opens the checker for that coin.
- **Stocks / forex excluded**: MEXC lists tokenized stock perpetuals (…STOCK) and forex contracts next to crypto; they are left out of the screener, Pump Lab and alerts (match by name ending in STOCK or an exact fiat code). Real coins and brand-new listings are untouched. `SCREENER_EXCLUDE=NAME1,NAME2` adds more; `/api/health` lists what is excluded. New futures listings are picked up within one universe refresh.
