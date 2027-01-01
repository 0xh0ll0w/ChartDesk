ChartDesk
=========

ChartDesk shows stock, ETF, index, crypto, futures and currency charts, with a watchlist,
indicators, drawings, alerts, a portfolio and notes. It runs on your own computer: a small local
server (Python) and the app in your browser or in its own window.

New in 2.1
----------
Choose Screener above the watchlist to filter and save matches. Choose Data under a chart
to inspect values, browse saved history or plot a file. In Change symbol, type @ to search
on this device. See docs/Whats-new-2.1.md and docs/example-series.csv for a walkthrough.

Upgrading from 2.0? Export a backup first and use Settings > About > Stop ChartDesk.
Keep the old folder. Extract 2.1 separately, then copy the old userdata folder into the new
ChartDesk folder before starting it. For a custom data path, keep using --userdata.
See CHANGELOG.md for the complete list of changes.

Quick start
-----------
1. Install Python 3.9 or newer from https://www.python.org/downloads/ (Windows: tick "Add python.exe to PATH").
   You also need a recent browser: Chrome or Edge 111+, Firefox 113+, or Safari 16.2+ on a Mac.
2. Unzip this ChartDesk folder somewhere short and writable, for example Documents\ChartDesk or
   C:\ChartDesk on Windows, ~/ChartDesk on a Mac or Linux. Avoid very deep folder paths, read-only
   places such as Program Files, and running it from inside the zip preview: ChartDesk writes its
   data into its own folder.
3. Windows: double-click "Start ChartDesk (Windows).vbs".
   Mac: 1. Open Terminal. 2. Type  sh  (with a space). 3. Drag the starter file
   "Start ChartDesk (Mac).command" into the window and press Return.
   Linux: in Terminal, in this folder, run   sh start.sh
   That one file is all: there is nothing else to run.

ChartDesk then opens in its own window (Microsoft Edge or Google Chrome with no address bar, or
your default browser) at http://127.0.0.1:8086/. A short welcome in the corner explains the rest
(keys are optional: "Skip, I'll do this later"). Close it with Done or its X; Settings > About >
"Show the welcome again" brings it back.

Next time, start it the same way, or use "Get the desktop app" (the screen-with-an-arrow button in
the top bar): it makes a desktop shortcut on Windows and Linux, or adds ChartDesk to the
Applications folder on a Mac. The shortcut or app starts the server by itself when it is not
running. Once it is made, the button leaves the top bar of ChartDesk's own window; Settings (the
gear) > About > "Get the desktop app" opens the same dialog, which is also where you remove it.
(Opened in an ordinary desktop Chrome or Edge tab on this same computer, the dialog can also
install ChartDesk as a PWA from the browser. That install is desktop Chrome/Edge only: Firefox
and Safari use a normal tab, and there is no phone or tablet install, because ChartDesk's server
listens only on this computer, at 127.0.0.1. The narrow, one-column layout you may see in
screenshots is for a narrow or split-screen window, or a touchscreen, on this computer; a phone
on your Wi-Fi cannot open ChartDesk, and the server should not be exposed to your network.)

On a Mac
--------
- Use Python from python.org (the "macOS 64-bit universal2 installer"). When the installer has
  finished, open Applications > Python 3.x and double-click "Install Certificates.command" once.
  Without that step this Python cannot open secure web addresses and ChartDesk shows no prices.
  ("Start ChartDesk (Mac).command" says so when it notices.)
- To start ChartDesk ("How to start on Mac.txt" in this folder shows the same):
    1. Open Terminal (Cmd+Space, type Terminal, Return).
    2. Type  sh  (with a space).
    3. Drag the starter file "Start ChartDesk (Mac).command" into the window and press Return.
  ChartDesk opens in its own window; Terminal says when you can close it. This works however the
  folder got to the Mac (Google Drive, email, USB). (Double-clicking the starter works only while
  it keeps its "runnable" mark, which Google Drive and email often remove.)
- Then, in ChartDesk, "Get the desktop app" > "Add to Applications". macOS may ask once whether to
  open it: choose Open.

On Windows
----------
- "Start ChartDesk (Windows).vbs" may show as "Start ChartDesk (Windows)" (a script file). It is the only file to click.
  If nothing seems to happen, use launch\ChartDesk.bat instead: it does the same in a console window
  and shows the server's messages.

What data ChartDesk uses
------------------------
- Prices, charts, quotes, news and company figures come from Yahoo Finance's public web pages.
  This is not an official Yahoo service: data can be delayed (some exchanges by 10-20 minutes),
  incomplete or wrong. Macro series come from FRED (Federal Reserve Bank of St. Louis), live crypto
  prices from Coinbase's public feed. None of them needs an account or a key.
- The Coinbase crypto stream is ON by default: while a crypto chart is on screen, your browser
  connects directly to Coinbase and tells it which pair to stream. Turn it off in
  Settings > Data > "Real-time crypto (Coinbase)"; crypto then uses ordinary polling.
- Ordinary search terms and symbols used for quotes can reach Yahoo. In Change symbol, an
  @ lookup stays local. Opening a result can refresh its chart. File previews stay on this device.
  ChartDesk has no account, analytics or advertising and never places orders.
- Nothing in ChartDesk is financial advice.
- Keys are optional: Settings > Keys & connections. A Telegram bot of your own lets alerts reach
  your phone. A FRED key enables the optional API with public CSV fallback. A saved key lives here and
  is sent only to the service it belongs to.

What is stored, and where
-------------------------
Do not share, email or upload this ChartDesk folder after you have used it: its userdata folder
(below) holds your watchlists, portfolio and notes, and any keys you added (keys.json) plus the
secret access-token. To give ChartDesk to someone else, send a fresh download, or a copy with
the userdata folder removed. The same goes for an exported backup that includes keys.
Everything stays on this computer:
- In this folder, userdata\ (created when you first use ChartDesk):
    userdata.json   your watchlists, settings, drawings, indicators, layouts, alerts, portfolio
                    and notes
    backups\        automatic copies (one a day, before an import or a reset, and when two
                    windows changed the same data)
    keys.json       only if you add a key (Settings > Keys & connections)
    access-token    the secret that lets your own browser, and no other program or user of this
                    computer, read and save this data; ChartDesk makes it, do not share it
    server.log      the server's messages, when it was started without a console window
  Settings > Data & backup > Export backup saves it all as one file (your keys only if you tick
  "Include keys"); Import backup reads such a file, on this computer or another one.
- In your browser, for the address http://127.0.0.1:8086: a copy of the same data and a cache of
  price history, so charts open quickly. (Started on another port, the browser keeps a separate
  copy for that address.)
- Only if you used "Get the desktop app": the ChartDesk shortcut on the Desktop (and in the Start
  menu if you ticked it) on Windows; ~/Applications/ChartDesk.app, its link on the Desktop and its
  log folder ~/Library/Logs/ChartDesk on a Mac; ChartDesk.desktop on the Desktop (and in
  ~/.local/share/applications) on Linux; or the app your browser installed.

Stopping ChartDesk
------------------
Closing the window leaves the small server running in the background (it uses almost nothing).
To stop it, in ChartDesk: Settings (the gear) > About > "Stop ChartDesk", or the command palette
(Ctrl+K) > "Stop ChartDesk (shut down its local server)". It asks once, saves your changes and
stops the server; every open ChartDesk window then says how to start it again (Windows: the
desktop shortcut or "Start ChartDesk (Windows).vbs"; Mac: ChartDesk in Applications if you added it, or
"Start ChartDesk (Mac).command"; Linux: the desktop shortcut or sh start.sh) and reloads by itself once it is back.
Without the app: if you started it with launch\ChartDesk.bat or "sh start.sh --console", closing
that window stops it; otherwise Windows, Task Manager > end "Python" / "pythonw.exe" (the one
running start-server.py), or restart Windows; Mac or Linux, in Terminal: pkill -f start-server.py
(or restart).

Removing everything
-------------------
1. If you used "Get the desktop app": open ChartDesk, Settings (the gear) > About > "Get the
   desktop app" > "Remove shortcut" ("Remove from Applications" on a Mac). If your browser
   installed ChartDesk, uninstall it there (Edge: edge://apps, Chrome: chrome://apps, right-click
   ChartDesk).
2. Stop the server (above).
3. Delete this ChartDesk folder. That deletes userdata\ with everything you saved and your keys.
4. Optional: in your browser's settings, delete the site data of 127.0.0.1 (the cached copy), and on
   a Mac the folder ~/Library/Logs/ChartDesk.
ChartDesk installs nothing else and changes no system settings.

More
----
ChartDesk User Manual.pdf covers the 2.0 features, indicator formulas, settings,
backups, privacy and troubleshooting.
launch\README.txt   the launchers' options (another port, another data folder, starting with
                    Windows); the Mac starter and start.sh take the same options
LICENSE.txt         ChartDesk's licence: the GNU Affero General Public License, version 3
                    (free software; no warranty)
THIRD-PARTY.txt     the chart library ChartDesk uses (TradingView Lightweight Charts, Apache
                    License 2.0) and the data sources
