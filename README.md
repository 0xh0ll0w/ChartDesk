<div align="center">

<img src="images/logo.png" width="96" alt="ChartDesk logo">

# ChartDesk

**A complete market desk in one free, open-source app: charts, alerts, portfolio, options, macro, fundamentals, news and a trading journal.**
**It runs entirely on your own computer. No account, no ads, no tiers.**

29 indicators and 18 drawing tools, four synced charts, 200 alerts, a portfolio with proper lot accounting,
an options snapshot, a macro dashboard and company financials. One folder, no install step, and your data stays on your disk.

![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-3776AB?logo=python&logoColor=white)
![No install step](https://img.shields.io/badge/pip%20%2F%20npm%20install-not%20needed-success)
![Lightweight Charts 5.3.0](https://img.shields.io/badge/charts-Lightweight%20Charts%205.3.0-2962FF)
<!-- Tests badge: replace with a GitHub Actions status badge once CI runs `node tests/run.mjs` -->
![Platforms](https://img.shields.io/badge/starters-Windows%20%7C%20macOS%20%7C%20Linux-informational)
![Privacy](https://img.shields.io/badge/telemetry-none-blueviolet)

![Licence: AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-blue)

</div>

> ChartDesk is an independent project and is not affiliated with or endorsed by TradingView. It draws its charts with TradingView's open-source Lightweight Charts™ library under Apache-2.0.

![ChartDesk main window: AAPL daily candles with moving averages, Bollinger Bands, RSI and MACD, and the watchlist](images/main-window.jpeg)

---

## New in 2.1

Screen the current watchlist, save a shortlist and inspect the numbers behind any loaded chart. Open **Data** for a table, a plot or an export of the dates you choose. You can also drop in a local CSV or TSV file. Type `@` in **Change symbol** to search the active list and saved history on this device.

[Try the new features with a sample file](docs/Whats-new-2.1.md) · [Upgrade from 2.0](docs/Whats-new-2.1.md#upgrade-from-20) · [Complete changelog](CHANGELOG.md)

## Why ChartDesk?

Most charting platforms hold back their best tools. The free plan limits how many indicators you can add, how many charts you can see, how many alerts you can set and how many layouts you can save. To get past those limits you pay a subscription, and your layouts, watchlists and alerts live on the provider's servers.

ChartDesk ships everything in one build, with the same features for everyone:

- 🆓 **Nothing behind a paywall.** Stack as many indicators as you want on a chart, run up to four synced charts in a window, keep up to 200 alerts and save up to 30 layouts. Export any chart to CSV. There are no tiers: everyone gets the same app.
- 🏠 **Local-first and private.** A small Python server runs on `127.0.0.1` and keeps your data in one JSON file (`userdata.json`; optional keys go in a separate `keys.json`) in a folder you own. There is no sign-in, no telemetry, no analytics and no ads. Only requests for market data leave your computer, plus your alert messages if you turn on Telegram.
- 🧮 **Glass-box math.** Indicators follow the definitions TradingView publishes for its built-in indicators, so on the same bars the numbers should match TradingView's. Rolling volatility and drawdown use ChartDesk's own documented definitions. The 2.0 manual documents formulas for RSI, Supertrend, max pain, XIRR, Sortino and the rest.
- 🪶 **Zero install friction.** You need Python 3.9+ and a recent browser (Chrome/Edge 111+, Firefox 113+, Safari 16.2+). There is no `pip install`, no `npm install`, no build step, no Docker and no database. The server needs only the Python standard library.
- 🔋 **A whole desk in one window.** Charting is the centre, not the whole product. The same window holds watchlists and heatmaps, news, alerts, a portfolio tracker, an options snapshot, a macro dashboard, fundamentals and financials, an earnings and dividend calendar, a risk report, a position-size calculator and a trading journal. They share one symbol, one command palette and one data file, and none of them is an add-on.
- 🔓 **Open source and verifiable.** The code is in this repository under the AGPL-3.0, the manual explains the original calculations, and more than 1,300 automated tests run without a browser. You can read exactly what it does with your data, and change it.

> **Not financial advice.** ChartDesk shows data and does arithmetic on it. It never connects to a broker and never places an order.

---

## One app instead of a stack of tabs and subscriptions

A typical research routine spans a charting site, a portfolio tracker, an options page, a macro site, a news feed, a calendar and a notes app, each with its own login and limits, and often its own subscription. ChartDesk covers the same ground in one app, all reachable from one command palette (**Ctrl+K**):

| The job | What ChartDesk includes |
|---|---|
| **Charting platform** | 11 chart types, 29 indicators with no per-chart cap, 18 drawing tools, four synced charts, 30 saved layouts, daily history as far back as 1927 |
| **Alert service** | 200 alerts on price, % change, moving averages, RSI, 52-week highs and lows, volume and your own drawn lines, with Telegram to your phone |
| **Portfolio tracker** | Multiple accounts, broker CSV import, FIFO lots, short- and long-term realised P/L, time-weighted and money-weighted (XIRR) returns, dividend forecast |
| **Options snapshot** | ATM straddle, implied move drawn on the chart, implied volatility, put/call ratios, max pain and the chain |
| **Fundamentals and financials** | Valuation, financial statements with growth, P/E history, earnings surprises, analyst targets and ratings |
| **Macro dashboard** | The Treasury yield curve, spreads, fed funds, CPI, unemployment, and any FRED series as a chart |
| **News and markets** | Headlines per symbol or across your watchlist, news markers on the bars, sector heatmap, movers |
| **Calendar** | Earnings, ex-dividend and pay dates for everything you watch or hold, with the cash each dividend pays you |
| **Risk analytics** | Sharpe, Sortino, beta, correlation, drawdowns, up and down capture against your benchmark |
| **Trading journal** | A thesis per symbol, dated notes stamped with the price, notes pinned to bars, a position-size calculator |

All of it is in the release download. There is no paid edition, no trial period and no feature held back for later.

---

## Quick start

**Download:** get the zip from the [latest release](https://github.com/0xh0ll0w/ChartDesk/releases/latest) and unzip it somewhere **short and writable** — for example `Documents\ChartDesk` or `C:\ChartDesk` on Windows, `~/ChartDesk` on macOS/Linux — then use the starter for your system below. Avoid very deep folder paths, read-only locations such as `Program Files`, and running it from inside the zip preview: ChartDesk writes its data into its own folder. You need Python 3.9 or newer and a recent browser (Chrome or Edge 111+, Firefox 113+, or Safari 16.2+ on macOS); nothing else is installed.

> **Don't share a ChartDesk folder you have used.** Once you run it, the folder holds a `userdata` folder with your watchlists, portfolio and notes — and, if you added them, your API keys (`keys.json`) and the secret `access-token` that guards your data. To give ChartDesk to someone else, send them a fresh download (or a copy with `userdata` removed), never your used folder. The same goes for an exported backup that includes keys.

| Platform | Start |
|---|---|
| **Windows** | Double-click `Start ChartDesk (Windows).vbs`. It starts the server if it isn't running and opens ChartDesk in its own app window (Edge or Chrome app mode), with no console. `launch\ChartDesk.bat` does the same in a console window that shows the server's messages. |
| **macOS** | Open Terminal, type `sh ` (with a space), drag `Start ChartDesk (Mac).command` into the window and press Return (*How to start on Mac.txt* shows the same). With python.org's Mac installer, run *Install Certificates.command* once first. |
| **Linux** | `sh start.sh` in the ChartDesk folder (it works on a Mac too). |
| **Desktop app** | Click **Get the desktop app** in the top bar (also in *Settings > About*). It creates a Windows Desktop/Start-menu shortcut, a `ChartDesk.app` on macOS or a `.desktop` launcher on Linux, each of which starts the server by itself. On this same computer, from an ordinary **desktop Chrome or Edge** tab, you can also install ChartDesk as a PWA (its own window and taskbar icon). PWA install is a desktop-Chromium feature here: Firefox and Safari run ChartDesk in a normal tab, and there is no phone/tablet install, because the server only listens on this computer (`127.0.0.1`). |

Or from source, by hand:

```bash
git clone https://github.com/0xh0ll0w/ChartDesk.git
cd ChartDesk
python start-server.py      # use python3 on macOS / Linux
# then open the address it prints (the first time in a browser: the longer one ending in #cd-ticket=...,
# which works once and unlocks that browser; afterwards http://127.0.0.1:8086/ is enough)
```

Running from source, you will see an `edition.txt` file containing the single word `guest`. That is the edition marker shipped with this copy of ChartDesk — it is not your data and not a setting to edit, so leave it in place; deleting or changing it is not a supported way to change editions. (Your own data goes in the separate `userdata` folder, created on first run.)

> **Platform coverage.** ChartDesk was originally tested on Windows. The 2.1 automated checks ran on macOS with Chrome and WebKit. Native Windows and Linux checks and desktop installation still need verification for this version.

Options: `--port N` · `--userdata DIR` · `--verbose` work with `start-server.py` and with every starter. The starters also take `--console` (keep the server in the terminal window), `--server-only` (don't open a window) and `--dry-run`. You don't need any keys. Telegram (for alerts on your phone) and a FRED key are both optional.

---

## Feature tour

### 📈 Charts that feel like a terminal

- **11 chart types:** candles, hollow candles, Heikin-Ashi, bars, HLC bars, line, line with markers, step line, area, baseline and columns.
- **Intervals:** 1m, 5m, 15m, 30m, 1h, D, W and M. **Ranges:** 1D, 5D, 1M, 3M, 6M, YTD, 1Y, 2Y, 3Y, 5Y, 10Y and Max. Scroll left and older bars load by themselves, back as far as Yahoo has data (daily and weekly bars of the S&P 500 go back to **1927**; monthly bars start in 1985 at the earliest).
- **Scales:** auto, log, percent and indexed-to-100, plus invert and lock price-to-bar ratio.
- **Extended hours** (pre-market and after-hours on a shaded background) and a **total-return** mode that adjusts daily, weekly and monthly bars for dividends.
- **Chart extras:** dividend and split markers, earnings beats and misses (green or red **E**), a countdown to the next report, **N** markers for news on the bars where it broke, analyst price targets and **Auto levels** (Trading Central's support and resistance).
- **Price-scale lines:** previous close, day high and low, pre-market high and low, 52-week high and low, bid/ask and a bar-close countdown.
- **Export:** PNG (one chart or the whole layout), CSV or TSV of the bars *with every indicator column*. The CSV is RFC 4180 and safe against formula injection.
- **Time zones:** exchange, local or UTC.

### 🧪 29 indicators, all with documented formulas

| Trend (10) | Momentum (7) | Volatility (6) | Volume (6) |
|---|---|---|---|
| SMA · EMA · WMA | RSI (Wilder) | Bollinger Bands | Volume with average (high-volume bars highlighted) |
| Ichimoku Cloud | MACD | Keltner Channels | VWAP with ±1σ/±2σ bands |
| Parabolic SAR | Stochastic | Donchian Channels | Anchored VWAP |
| Supertrend | Stochastic RSI | ATR | On-balance volume |
| Previous day H/L/C | CCI | Rolling volatility (annualised) | Money flow index |
| 52-week high/low | Williams %R | Drawdown from peak | Volume profile (visible range, POC + value area) |
| Pivot points (classic, auto period) | Rate of change | | |
| ADX / ±DI | | | |

You can add the same indicator as many times as you like with different settings, for example 20, 50 and 200 SMAs. Each line has its own colour, and each indicator its own line width and style. **Show on** limits an indicator to chosen interval groups (minutes, hours, days, weeks, months), so a 200-day average can appear on daily charts only. Save indicator sets as **templates** (Trend, Momentum and Clean are built in). Live ticks update only each indicator's newest value, without recomputing the history, and the result matches a full recompute exactly.

### ✏️ 18 drawing tools

Trend line, ray, extended line, horizontal ray, vertical line, price line, **Fibonacci retracement**, parallel channel, rectangle, arrow, text, pinned text note, measure, price range, date range, **anchored VWAP** and **long / short position** tools that show risk/reward, shares and dollars at risk.

Drawings belong to the *symbol*, so a trend line drawn on AAPL daily also shows on its hourly chart. You get a magnet that snaps to OHLC, lock, duplicate, show-on-every-timeframe or only on the one it was drawn on, 50-step undo/redo per symbol, an object list, and **alerts on trend lines, rays, extended lines, horizontal rays and price lines**, including sloping ones.

![Drawing tools on NVDA: Fibonacci retracement, trend line, price line, rectangle, text and a long position](images/drawing-tools.jpeg)

### 🪟 Up to four charts, synced

There are five layouts (1, 2 side-by-side, 2 stacked, 1+2, 2×2). Each chart has its own symbol, interval, indicators and compares. **Sync** symbol, interval, crosshair, time range and drawings across charts. Crosshair and time sync line up different timeframes, so a 5-minute bar finds its daily bar. The built-in **Multi-timeframe** layout shows one symbol on W / D / 1h / 5m at once. You can save up to 30 named layouts.

![Four charts in one window: SPY on weekly, daily, hourly and 5-minute bars](images/multi-timeframe.jpeg)

### ⚖️ Compare, ratio and relative strength

- Overlay up to **4 symbols** in percent terms. Each line rebases to 0% at the left edge as you pan.
- One-click presets **vs SPY**, **vs QQQ** and **vs the stock's own sector ETF** (from the 11 SPDR sectors).
- **Ratio charts** as a symbol of their own: type `AAPL/SPY`, then add indicators and even live updates.
- A **relative-strength pane** against your benchmark, with its 50-bar average.

![AAPL compared with MSFT, NVDA and QQQ, with relative strength against SPY](images/compare-relative-strength.jpeg)

### 📋 Watchlists that work for a living

- **Screener.** See the daily up, flat and down counts, then combine a preset with a name search and a numeric range. Save matching symbols and flags as a new watchlist or export sorted results to CSV. The same filters apply to the table and heatmap.
- Multiple lists with **sections**, colour **flags**, drag-to-reorder, sparklines, pre/post-market change and a configurable fourth column (relative volume, 52-week position, market cap and more).
- **Table view:** 1W / 1M / YTD / 1Y performance, RSI 14, distance from the 50D and 200D averages, % off the 52-week high, P/E, yield, market cap and next earnings, sortable by any column.
- **Heatmap view:** day / 1W / 1M / YTD / 1Y tiles, equal-sized or sized by market cap.
- **TradingView-friendly:** paste a TradingView watchlist export straight in (`NASDAQ:AAPL`, `COMEX:GC1!`, `TVC:VIX`…), or export a list in TradingView's plain-text watchlist format, using TradingView's spelling for every symbol ChartDesk has a TradingView name for (any others are written as-is, and the export says which). CSV export is also available.

![The watchlist as a table: performance, RSI, distance from averages and fundamentals](images/watchlist-table.jpeg)

### Data explorer

- **Chart** captures the loaded bars and indicator values. Select the visible bars, all loaded rows or an inclusive date range. Plot a column, copy the selected rows to a spreadsheet or download CSV and JSON.
- **Saved history** lists locally cached data by symbol and interval, including raw FRED observations. Open a copy without requesting more data.
- **File** opens a numeric time series on this device. The preview leaves your workspace and portfolio unchanged. [Open the sample](docs/Whats-new-2.1.md#open-a-file).

### 🔔 Alerts that respect your attention

- Conditions: **price crosses a level** · **day change beyond ±x%** · **price crosses an SMA/EMA** · **RSI crosses a level** · **new 52-week high/low** · **volume above x× average** · **price near a drawn line** (sloping lines track their level over time) · **date reminders**.
- Indicator conditions use live intraday prices, so they react during the session and not only at the close.
- Alerts fire on *crossings*, not states. You choose once, once per session, or every time with a cooldown.
- Notifications: in-app toast, desktop notification, a two-tone beep, a flashing tab title, a screen-reader announcement and, **optionally, Telegram to your phone**.
- Up to **200 alerts**. Exactly one browser tab checks them, so nothing fires twice.

![Price, day-change, moving-average and RSI alerts with their history](images/alerts.jpeg)

### 💼 A portfolio tracker with real accounting

- Record buys, sells, dividends, splits, deposits and withdrawals across multiple accounts, or **import your broker's CSV**. The column mapping is detected automatically and duplicates are skipped.
- **FIFO lots**, realised P/L split into short-term and long-term, live day P/L and unrealised P/L, and allocation by position, type or sector.
- **Time-weighted *and* money-weighted (XIRR) returns**, and a value-over-time chart against a benchmark *bought with exactly the same cash flows*.
- **Dividend income:** projected annual income, yield on cost, a 12-month payment forecast, upcoming ex-dates, and a "Not recorded" list that finds dividends you forgot to log.
- Your average-cost line and buy/sell arrows appear on the chart. One click hides them before you share a screenshot.

![A portfolio of made-up accounts: live P/L, allocation, and the average-cost line on the chart](images/portfolio.jpeg)

### 🎯 Options snapshot

For any optionable stock or ETF, pick from the next four expirations and see the **ATM straddle**, **implied move and range** (drawn on the chart as a hatched band if you like), **ATM implied volatility** (back-solved with Black-Scholes when Yahoo's figure is unusable), **put/call ratios** by open interest and volume, **max pain** and a ±10-strike chain.

### 🏦 Fundamentals, financials and the macro picture

- **Key-stats strip** tailored to each instrument type (stock, ETF, fund, index, crypto, future, currency or FRED series).
- **Details:** valuation, profitability, growth, balance sheet, dividend, ownership, short interest and profile, plus Trading Central's short/mid/long-term technical outlook and Argus ratings (clearly labelled as third-party opinion).
- **Financials:** revenue, net income, diluted EPS (when Yahoo supplies it) and free cash flow (quarterly or annual) with YoY growth, the P/E history with its median, earnings surprises, analyst rating trends and the price-target range.
- **Macro (FRED):** the Treasury yield curve (now, a month ago and a year ago), the 10Y–2Y spread, fed funds, CPI YoY and unemployment. Use the public CSV feed or add an optional FRED API key under **Settings → Keys & connections**. **Chart any FRED series** as a symbol: `FRED:DGS10`, `FRED:M2SL`, and so on.

![The Financials tab: quarterly results with year-over-year growth, and the trailing P/E history](images/financials.jpeg)

### 📊 Performance and risk, done properly

Total return and CAGR from 1D to Max against your benchmark. You also get annualised volatility, max drawdown with its peak, trough and recovery, **Sharpe**, **Sortino**, beta, correlation, **up and down capture**, golden/death-cross state and a drawdown chart. A figure that can't be computed shows as *n/a*, never as a misleading zero.

![Total returns by period against SPY, and the risk figures](images/performance-risk.jpeg)

### 🗞️ News, markets and calendar

- **News:** the latest 50 headlines for a symbol, or up to 150 merged from the first 15 symbols of your active watchlist, with ticker chips and on-chart **N** markers. Headlines are rendered as plain text only, and links open with `noopener noreferrer`.
- **Markets:** an 11-sector SPDR heatmap plus gainers, losers, most active and trending.
- **Market strip:** up to 20 indices, rates, commodities and coins across the top.
- **Calendar:** earnings, ex-dividend and pay dates for the next 45 days across all your lists and holdings, with the cash each dividend will pay on your holdings.

![The sector map and the day's movers](images/markets-sectors-movers.jpeg)

### 📝 Journal, thesis and position sizing

- **Notes:** a thesis per symbol (why you own it, the target, exit conditions) and a dated journal that stamps the price at the moment you wrote each entry. Pin notes to bars as speech bubbles.
- **Position-size calculator:** account (or your live portfolio value) × risk %, entry, stop (including an **ATR stop**), target, shares rounded *down* so you never exceed your risk, reward-to-risk and break-even win rate. It knows futures contract sizes (ES, MES, GC, CL and others).

### ⌨️ Keyboard-first, with a command palette

**Ctrl+K** reaches every action, indicator, tool, theme, layout, setting and symbol. Start typing a ticker anywhere to search. Press `,` and `.` to step through the watchlist, `G` to go to a date, `?` to open the full shortcut overlay, which is generated from the live command registry so it is always complete.

![The command palette](images/command-palette.jpeg)

### 🎨 Four themes, accessible by default

Dark, Light, **Midnight** (true black for OLED) and **Gold**. Three up/down schemes work with every theme: green/red, **blue/orange (colour-blind safe)** and monochrome. A move is never shown by colour alone. Every button has a tooltip, almost everything can be done from the keyboard, and alerts are announced to screen readers.

<p>
<img src="images/theme-light-ichimoku-volume-profile.jpeg" width="32%" alt="Light theme with Ichimoku Cloud and volume profile">
<img src="images/theme-gold-supertrend-keltner.jpeg" width="32%" alt="Gold theme with Supertrend, Keltner Channels and ADX">
<img src="images/theme-midnight-btc-vwap.jpeg" width="32%" alt="Midnight theme: Bitcoin with VWAP bands and Stochastic RSI">
</p>

### 📱 Narrow windows and touch, on the same computer

Under 700 px wide, ChartDesk becomes a one-column app with a bottom tab bar and touch targets of at least 40 px for nearly every control. Long-press for the crosshair and fly-out tools. That layout is for a narrow or split-screen window, or a touchscreen, **on the computer ChartDesk is running on**: the server listens only on that computer (`127.0.0.1`), so ChartDesk is not a phone or tablet app and a phone on your Wi-Fi cannot open it. (Telegram is the way alerts reach your phone.) Please don't work around this by exposing the local server to your network — it is built to be reachable only from your own computer.

<p>
<img src="images/phone-chart.jpeg" width="24%" alt="ChartDesk in a narrow window: the chart">
<img src="images/phone-watchlist.jpeg" width="24%" alt="ChartDesk in a narrow window: the watchlist">
<img src="images/phone-more.jpeg" width="24%" alt="ChartDesk in a narrow window: the More view">
</p>

### 🔴 Live where it counts

- Session-aware polling: every 10 s on an intraday chart in session. A chart stops asking once its market has closed and the official close is in (the watchlist checks every 5 minutes). It backs off politely on errors.
- **Crypto streams tick by tick** from Coinbase's public WebSocket feed. This is **on by default**: when a crypto chart is on screen, your browser connects directly to Coinbase (no account or key) and tells it which pair to stream. Turn it off any time in *Settings > Data > "Real-time crypto (Coinbase)"* and crypto falls back to the same polling as everything else.
- A feed pill always tells you the truth: `LIVE`, `DELAYED 15m`, `CLOSED`, `STALE` or `OFFLINE`.
- An IndexedDB history cache for your 60 most recent symbols means charts you've seen paint instantly and still open when you're offline.

---

## 🔒 Privacy and security

ChartDesk was built on the assumption that your watchlist is nobody's business.

- The server binds to **`127.0.0.1` only** and **rejects DNS-rebinding** and cross-site requests. Reading or changing your data requires a custom header that only ChartDesk's page sends, and no other site can frame the app (no clickjacking).
- **Other programs and other user accounts on the same computer are kept out too.** Your data, keys, shortcuts and the stop button sit behind a random **access token** stored in the data folder. The launcher hands your browser a single-use ticket for it; the token never appears in a URL, a shortcut or a log. The launcher also makes the server prove it holds that token before opening it, so a program squatting on the port can't pose as ChartDesk.
- A tight **Content-Security-Policy** (no inline or third-party scripts): scripts, fonts and data come from ChartDesk itself. The only outside connection allowed is Coinbase's public feed, and the only outside image host is Yahoo's thumbnail server (used only if you turn thumbnails on).
- **Data requests.** Yahoo receives symbols for market data and ordinary search text. In **Change symbol**, a leading `@` keeps the lookup on this device. Opening a result may refresh its chart. FRED receives series requests. The Coinbase crypto stream is **on by default** (see *Live where it counts*): while a crypto chart is on screen, Coinbase receives the selected crypto pair; *Settings > Data > "Real-time crypto (Coinbase)"* turns it off. Yahoo serves headline thumbnails only if you turn them on, and Telegram delivers alerts to your own chat only if you set it up.
- **Local data.** File previews stay on this device. ChartDesk keeps watchlists, drawings, notes, portfolio records and alert rules local.
- Optional keys live in a separate `keys.json`. A saved key is never stored in the browser and never sent back to the page (its value passes through the page only while you type it or export/import a backup with keys), keys never appear in logs, and they're left out of backups unless you tick *Include keys* when you export one.
- **Saving you can trust:** atomic writes, daily automatic backups (the last 30 are kept), a backup before every import or reset, and conflict-safe merging when two windows edit at once. You can export or import everything as one JSON file.

---

## How ChartDesk compares

> Competitor details were checked on **4 December 2026** (OpenMarket on 7 December 2026) against official pricing pages, docs, published terms and the GitHub API. Plans and projects change often, so check the source before relying on a number.

### ChartDesk vs TradingView

TradingView is the industry standard, and its charts are excellent. Its everyday features, though, are metered by plan: indicators per chart, charts per window, alerts, saved layouts, even exporting your own chart data. ChartDesk has one build with fixed, generous limits and no plans.

**In summary:**

- **Against the free plan, ChartDesk is ahead on every row of the table below:** no indicator cap against 2, four synced charts against 1, 200 alerts against 3, 30 layouts against 1, and no ads.
- **Against the Plus plan ($359.40 a year) it is level or ahead on every row:** 200 alerts against 100, 30 layouts against 10, no indicator cap against 10, and deeper daily history.
- **Against the Premium plan ($719.40 a year)** it still has no indicator cap (against 25), needs no account and keeps your data on your own disk. Premium allows more charts per window, more alerts and unlimited layouts.
- **It also covers ground outside charting:** a portfolio with FIFO lots, short- and long-term realised P/L and XIRR, an options snapshot with max pain, a FRED macro dashboard, a per-symbol thesis and journal, a position-size calculator and a risk report, in the same window as the chart.
- **Your research stays local.** Watchlists, drawings, alerts and positions are files on your computer, not records on a provider's servers.

Here is what you get in ChartDesk for free, next to each TradingView plan (prices are per month, billed annually):

| | **ChartDesk** | TradingView **Basic** ($0) | **Essential** ($12.95) | **Plus** ($29.95) | **Premium** ($59.95) |
|---|---|---|---|---|---|
| Indicators per chart | **No cap** | 2 | 5 | 10 | 25 |
| Charts per window | **4, synced** | 1 | 2 | 4 | 8 |
| Saved chart layouts | **30** | 1 | 5 | 10 | Unlimited |
| Drawings | **No per-chart cap** | 30 per chart | Unlimited | Unlimited | Unlimited |
| Active price alerts | **200** | 3 | 20 | 100 | 400 |
| Indicator alerts (MA, RSI, 52-week, volume) | **✓ (within the 200)** | — | 20 | 100 | 400 |
| Volume profile | **✓** | — | ✓ | ✓ | ✓ |
| Export chart data (CSV) | **✓ with indicator columns** | — | — | ✓ | ✓ |
| Watchlists | **Unlimited lists, sections, heatmap, table** | 1 list, 30 symbols | 1,000 symbols per list | 1,000 symbols per list | 1,000 symbols per list |
| Portfolio | **Multi-account, FIFO lots, TWR + XIRR, dividend forecast** | 1 portfolio, 10 holdings | 3 × 50 | 4 × 75 | 5 × 100 |
| Daily history | **Everything Yahoo has** (S&P 500 daily bars from 1927) | 5K bars | 10K bars | 10K bars | 20K bars |
| Ads | **None, ever** | Ad-supported¹ | No ads | No ads | No ads |
| Account / sign-in | **None** | Free account (needed to save layouts and alerts) | Required | Required | Required |
| Where your data lives | **Your disk** | TradingView's cloud | Cloud | Cloud | Cloud |

¹ TradingView's pricing table marks ad-free charts as a paid-plan feature.

**In dollars:** four synced charts and up to 100 price alerts put you on TradingView **Plus**, listed at **$359.40 a year** billed annually (US pricing, 4 December 2026), before any real-time exchange data add-ons. Matching ChartDesk's 200 alerts would take **Premium** ($719.40 a year). ChartDesk costs nothing.

**Where TradingView is ahead:**

- **Pine Script** and 150,000+ community scripts. ChartDesk has 29 built-in indicators and no scripting language.
- **Server-side alerts** that fire while your computer is off. ChartDesk's alerts run while it's open on your own computer.
- **Licensed exchange data** covering 150+ exchanges (real-time through paid add-ons), **bar replay**, tick charts and second intervals.
- **Broker trading** from the chart, market-wide stock screens, published ideas, native mobile apps and cloud sync.

If you need those, TradingView earns its price. If you want a fast, private desk for charting, research and planning, with your portfolio, options, macro data and notes in the same window, ChartDesk covers it at no cost.

### ChartDesk vs OpenMarket

[OpenMarket](https://openmarket.xyz/) is a newer hosted platform that offers free charting in the browser, with desktop and mobile apps, across crypto, US stocks, futures, options, forex and prediction markets. It is a capable product with a different design: a cloud service you sign in to, with order entry. ChartDesk is a local, open-source research desk. The entries below reflect what OpenMarket's own site, terms and privacy policy stated on **7 December 2026**; "not described" means its public pages did not mention the feature, not that it cannot exist.

| | **ChartDesk** | **OpenMarket** |
|---|---|---|
| Source code | **Open source (AGPL-3.0)**: read it, change it, build on it | No source repository or licence published; the terms prohibit reverse engineering the platform's code |
| Where it runs | **On your computer** (`127.0.0.1`); charts you have seen still open offline | Hosted service: browser, desktop app (beta) and mobile apps |
| Account | **None** | An OpenMarket account for the desktop app; the privacy policy lists e-mail and username as account data |
| Where your layouts, watchlists and alerts live | **One JSON file on your disk** | Collected and stored by the service (privacy policy) |
| Usage analytics | **None**: no telemetry, no analytics, no error reporting | Records markets viewed, search queries and interactions; uses third-party analytics and error monitoring |
| Windows desktop app | **Yes** (built and tested on Windows) | "Coming soon"; macOS and Linux builds available |
| Portfolio accounting | **Multi-account, broker CSV import, FIFO lots, TWR and XIRR, dividend forecast** | Balances and positions of connected trading accounts; no standalone tracker described |
| Company fundamentals and financial statements | **Yes**, with P/E history, earnings surprises and analyst targets | Not described |
| News, and an earnings and dividend calendar | **Yes** | Not described |
| Trading journal, thesis per symbol, position-size calculator | **Yes** | Not described |
| CSV export of chart data with indicator columns | **Yes** | Not described |
| Documented formulas | **91-page manual plus the 2.1 guide** | Scripting reference for its wrun language |
| Order entry | **None, by design**: a research tool with no trading surface | Yes (wallet, futures and forex connections) |

**Where OpenMarket is ahead:**

- **Scale of the charting toolkit:** 80+ built-in indicators (its desktop page lists more), up to 16 charts in a workspace, and **wrun**, a TypeScript-based scripting language with backtesting. ChartDesk has 29 built-in indicators, four charts and no scripting.
- **Market coverage:** thousands of crypto pairs across 29 venues, CME futures, options from seven venues, 1,200+ forex pairs and prediction markets. ChartDesk relies on Yahoo Finance, FRED and Coinbase.
- **Alert delivery** to Discord, e-mail and webhooks as well as Telegram, plus **mobile apps** and **order entry**.

Choose OpenMarket if you want a hosted, multi-venue trading front end with scripting. Choose ChartDesk if you want software you can audit, that keeps your research on your own machine, and that pairs the chart with portfolio accounting, fundamentals and a journal.

### ChartDesk vs charting libraries

Many GitHub projects that come up as TradingView alternatives are **libraries**: rendering engines that leave the data feed, indicators, storage and UI to you. ChartDesk is a **finished application** built on one of them, TradingView Lightweight Charts.

| Project | What it is | Built-in indicators | Drawing tools | Market data included |
|---|---|---|---|---|
| **ChartDesk** | **Complete app** (charts, watchlists, alerts, portfolio, news, fundamentals, options, macro) | **29** | **18** | **✓** Yahoo, FRED, Coinbase (no keys) |
| [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache-2.0) | Rendering library, *ChartDesk's engine* | 0 built in | 0 built in (official plugin packages available) | — |
| TradingView Advanced Charts | Proprietary library, free for companies' public sites only, **not for personal use** | 100+ | 110+ | — (you write the datafeed) |
| [KLineChart](https://github.com/klinecharts/KLineChart) (Apache-2.0) | Library | 27 | 16 | — |
| [KLineChart Pro](https://github.com/klinecharts/pro) (Apache-2.0) | Prebuilt chart component on KLineChart (last release 2023) | Not documented | Not documented | Default feed uses Polygon.io (your key), or bring your own |
| [react-financial-charts](https://github.com/react-financial/react-financial-charts) (MIT) | React components (no release since 2023) | ~13 | 5 | — |
| [lightweight-charts-python](https://github.com/louisnw01/lightweight-charts-python) (MIT) | Python wrapper (no release since 2024) | — | 4 | Polygon.io with your key |
| [finplot](https://github.com/highfestiva/finplot) (MIT) / [mplfinance](https://github.com/matplotlib/mplfinance) (BSD-style) | Python plotting: finplot is a desktop (pyqtgraph) window for backtests, mplfinance makes static matplotlib images | — / MA & EMA | Line drawing only / lines from code | — |
| Highcharts Stock | Commercial, source-available library (free for personal and educational use; any business use needs a licence, from $366 per seat plus $366 per seat for Stock, as of Dec 2026) | 40+ | Stock Tools | — |

### ChartDesk vs other free apps

A few complete open-source apps now exist too. Each one has strengths of its own:

| App | Focus | Stocks data | Charting | Alerts | Portfolio | Fundamentals / options / macro |
|---|---|---|---|---|---|---|
| **ChartDesk** | **Charting workstation + research desk** | **✓ Yahoo (no key)** | **29 indicators · 18 drawings · 4 synced charts** | **8 condition types, Telegram** | **✓ FIFO, TWR, XIRR, dividends** | **✓ / ✓ / ✓** |
| [OpenWick](https://github.com/openwickhq/OpenWick) (MIT) | Local charting app on Lightweight Charts | ✓ free public data | 92 indicators, 25 drawings, JS custom indicators | Price / indicator / line; pop-up, Telegram, Discord, Slack (while open) | Holdings page | Company financials and an economic calendar; options not described |
| [OpenBar](https://github.com/margbug01/OpenBar) (MIT) | Native Go desktop charting | ✓ Yahoo, China A-shares | 36 incl. Pine scripts, 17 drawings, bar replay | Desktop, background | Not described | Not described |
| [DegenView](https://github.com/degenview/degenview) (GPL-3.0) | Rust desktop app, crypto-first, Pine Script v6 | ✓ Yahoo or Alpaca | 25+ indicators, 80+ drawings | In-app, webhooks | ✓ ledger, P&L | Not described |
| [OpenCharts](https://github.com/dylanpersonguy/OpenCharts) (MIT) | In-browser trading terminal with paper trading | ✗ (bundled crypto history) | 8 indicators, ~16 drawings | Session-only | Paper trading | Not described |
| [Ghostfolio](https://github.com/ghostfolio/ghostfolio) (AGPL-3.0) | Wealth tracker (Docker + PostgreSQL + Redis) | ✓ Yahoo | Portfolio charts only | Not listed | ✓ | Not described |
| [Wealthfolio](https://github.com/wealthfolio/wealthfolio) (AGPL-3.0) | Local-first finance tracker | ✓ | Portfolio charts only | Not listed | ✓ (rich) | Not described |
| [Portfolio Performance](https://github.com/portfolio-performance/portfolio) (EPL-1.0) | Desktop portfolio accounting | ✓ | Portfolio charts only | Not listed | ✓ (rich) | Not described |
| [OpenBB](https://github.com/openbq-org/OpenBB) (Apache-2.0 from V5) | Python data platform for analysts and AI agents | ✓ many providers | Not an interactive charting UI | Not a core feature | Not a core feature | ✓ (as data) |

**ChartDesk's edge** is breadth in one zero-install package. You get serious charting *and* a portfolio with real accounting, *and* fundamentals, financials, an options snapshot, a FRED macro dashboard, a news feed, an earnings and dividend calendar and a trading journal. Most other projects focus on either charting or portfolio tracking. The few that do both, such as OpenWick and DegenView, don't describe an options snapshot or a FRED-style macro dashboard alongside them. Everything is documented formula by formula and covered by more than a thousand tests.

### And the free web tools?

| | Free tier | What the free tier holds back |
|---|---|---|
| **Finviz** | Ads, quotes ~1 min delayed | No intraday charts, no alerts, 1 watchlist of 10 tickers (Elite: $299.50/yr) |
| **StockCharts** | BATS real-time for US | 3 indicators + 3 overlays per chart; price alerts start on the paid plans ($19.95–$49.95/mo) |
| **Koyfin** | Free sign-up | 2 watchlists, 2 screens, 2 dashboards, limited news (Plus: $39/mo, less billed annually) |
| **Yahoo Finance** | Ads | Ad-free viewing and research tools in paid Bronze/Silver/Gold plans ($7.95–$39.95/mo billed yearly) |
| **thinkorswim** | Free with a Schwab account (Schwab also offers a 30-day paper-trading guest pass) | Full-featured, but tied to a broker relationship |

ChartDesk uses Yahoo's free, unofficial public endpoints but gives you a full desk on top of them, with no account, no ads and no tiers.

---

## What ChartDesk is *not*

The limits, stated plainly:

- **Not a broker or a trading terminal.** It never places orders.
- **Not a scripting platform.** There's no Pine-Script-style language for custom indicators or strategy backtesting.
- **Not an official data feed.** Prices come from Yahoo Finance's free, *unofficial* endpoints. They are real-time for many US stocks in session, delayed for some exchanges (often 10–20 minutes for futures and many foreign markets), and could change or stop without notice. Intraday history is limited to what Yahoo keeps: 30 days of 1-minute bars, 60 days of 5/15/30-minute bars and about 2 years of hourly bars.
- **Screening scope.** The screener filters the current watchlist. Yahoo’s movers lists provide wider discovery. ChartDesk does not host published ideas.
- **Not in the cloud.** That's the point, but it also means there's no automatic sync between computers. You copy the data folder or use export/import instead.

---

## Under the hood

```
index.html + js/        plain ES modules, one per feature; *-model.js files are pure logic
css/                    tokens.css (4 themes × 3 colour schemes as variables) + app.css
vendor/                 TradingView Lightweight Charts™ 5.3.0, unchanged (Apache-2.0)
start-server.py         entry point: binds 127.0.0.1, picks the data folder
LICENSE.txt             GNU AGPL, version 3; THIRD-PARTY.txt names the bundled chart library
server/                 standard-library HTTP server (uses `requests` only if installed): guards (host check, CSP),
                        API routes, Yahoo cookie/crumb client, cache, atomic storage + backups, key store,
                        desktop-shortcut helper
Start ChartDesk (…)     the one file to start with on Windows (.vbs) and on a Mac (.command)
launch/                 the launcher (launch.py: finds Python, starts the server, opens the window)
                        and its Windows wrappers (.vbs / .bat)
sw.js + offline.html    the "server isn't running" page for the desktop app; manifest.webmanifest, icons/
start.sh                the starter for Linux (and a Mac)
tests/                  JS + Python test suites
```

- **No framework and no bundler.** About 150 hand-written JS modules, plus a Python server that needs only the standard library.
- **Every line indicator is a streaming "tracker":** a whole-series compute plus an incremental live tick, tested to match a full recompute exactly. The visible-range volume profile is recomputed from the bars in view.
- **More than 1,300 JavaScript tests** run in Node with no browser needed (`node tests/run.mjs`, or `npm test`; Node 18 or newer — see `engines` in `package.json`), covering both the pure models and the page modules (through fakes), alongside Python suites for the server, launchers and desktop shortcuts. A browser self-test checks the indicators against the real chart library. Node is only for the tests: running ChartDesk itself needs just Python 3.9+ and a browser (Chrome/Edge 111+, Firefox 113+, Safari 16.2+).

```bash
node tests/run.mjs              # JavaScript suites
python tests/server_test.py     # server
python tests/launch_test.py     # launchers
python tests/desktop_test.py    # desktop shortcuts and the offline page
```

---

## Documentation

- [What’s new in 2.1](docs/Whats-new-2.1.md) includes illustrated workflows, sample data and upgrade instructions.
- [Changelog](CHANGELOG.md) lists the features, fixes and technical changes in 2.1.0.
- 📘 [User Manual (PDF, 91 pages)](ChartDesk%20User%20Manual.pdf) covers the original 2.0 features, settings and formulas.
- 🖼️ **[Screenshot Showcase (PDF)](docs/ChartDesk-Showcase.pdf)**

---

## Contributing and support

Bug reports and feature requests are welcome in GitHub Issues. Please include your OS, Python version and browser. Before opening a pull request, run `node tests/run.mjs` and the Python suites under `tests/`.

## Credits and disclaimers

- Charts are drawn with **[TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts)** 5.3.0, © TradingView, Inc. ([tradingview.com](https://www.tradingview.com/)), under the Apache License 2.0. See `THIRD-PARTY.txt` and `vendor/`.
- Market data: Yahoo Finance (unofficial public endpoints), FRED® (Federal Reserve Bank of St. Louis) and Coinbase Exchange's public market-data feed.
- ChartDesk is an independent project. It is **not affiliated with, endorsed by or sponsored by** TradingView, OpenMarket, Yahoo, Coinbase, Telegram or the Federal Reserve Bank of St. Louis, or by any other product it is compared with. Product names are trademarks of their owners and are used only to describe data sources and comparisons.
- Screenshots show sample data and made-up accounts. Nothing here is investment advice.

## License

ChartDesk is free software: Copyright (C) 2026 0xh0ll0w, licensed under the **GNU Affero General Public License, version 3** (AGPL-3.0). The full text is in [`LICENSE.txt`](LICENSE.txt). You may use, study, share and change it under that licence; if you distribute a changed version, or let other people use one over a network, you must offer them its source under the same licence. It comes with no warranty.

Bundled third-party code keeps its own licence: Lightweight Charts™ is Apache-2.0 (see `THIRD-PARTY.txt` and `vendor/`), which the AGPL-3.0 allows alongside it.
