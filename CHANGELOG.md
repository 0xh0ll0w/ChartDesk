# ChartDesk changelog

## 2.1.0 · Release candidate

Changes since 2.0.0 (`6aa3d66`). See the [illustrated guide](docs/Whats-new-2.1.md) for a walkthrough and [upgrade steps](docs/Whats-new-2.1.md#upgrade-from-20).

### Watchlists and screening

- Added a daily breadth bar to the active watchlist. It counts advances, unchanged symbols and declines separately, with missing data identified in the description.
- Added a shared screener for the table and heatmap. Combine symbol or company text, one preset and one numeric range. Switch views and periods without losing the selection. Changing watchlists clears the filters.
- Added presets for gainers, losers, positive week and month, above both 50-day and 200-day averages, within 5% of a 52-week high, RSI below 30, RSI above 70 and missing prices.
- Added inclusive minimum and maximum filters for price, day change, 1W, 1M, YTD, 1Y, RSI, distance from the 50-day and 200-day averages and 52-week high, P/E, yield and market cap. Percentage inputs use percentage points and cap inputs use billions.
- Added a match count, Reset, Escape handling and messages for invalid ranges and empty results. Missing values stay distinct from zero. Save and export are disabled for empty or invalid selections.
- Added **Save list** and **Open list**. Saving copies the matching symbols and flags in table order to a new, static watchlist. The original stays active until you switch.
- Added a sorted, 16-column CSV of matching rows with names, full market caps, earnings dates where available and blank cells for missing values. The action uses the rows last displayed, even while a refresh is pending.
- Reused the existing daily history across filters and views. Improved handling of stale or missing closes and wrapped history responses. Added retry feedback and stopped closed panels from continuing to repaint or poll.

### Data explorer

- Added **Data** beneath the chart, an entry in the chart export menu and palette commands to open the explorer, browse saved history and choose a local file.
- Added a snapshot of the active chart that stays fixed as the chart changes. **Chart** recaptures the series, available indicators, visible bar range, time zone, feed status and capture time.
- Added exact **In view** selection, **All** loaded rows and inclusive calendar dates. Intraday views can cover part of a day. Date inputs cover entire days in the source time convention.
- Added high, low, change and missing counts, with bar highs and lows for close series and original-unit changes for other numeric data. Empty and reversed ranges explain how to recover.
- Added a 50-row paged table, reversible preview order and a plot of any numeric column. The plot retains local peaks, troughs and missing-value gaps, spaces observations equally and supports pointer, touch, arrow keys, Home and End. An accessible readout reports the observation and value.
- Added date-range CSV and JSON downloads and TSV copy with file fallback. Exports cover every selected row in chronological order, independent of the preview. JSON includes ordered columns, source metadata, numeric cells and explicit nulls.
- Added a searchable browser history inventory with symbol, interval, extended-hours status, approximate size and raw FRED observations. Reading a copy uses local storage. Unavailable or evicted entries show a recovery message.
- Added CSV and TSV previews through a file picker and drag-and-drop. Files stay in the drawer and leave the portfolio, watchlists and history cache unchanged. Local export metadata omits the original filename and path.
- Added UTF-8 parsing with optional byte order mark, quoted fields, comma, tab and semicolon delimiters, numeric series, ISO dates, intraday times and UTC timestamps. Rows are sorted chronologically. Missing values and zero volume remain distinct.
- Added checks for malformed quoting, inconsistent widths, duplicate headers or timestamps, invalid dates, mixed time conventions, nonnumeric fields, nonfinite numbers, inconsistent OHLC bars and negative volume. Size and complexity limits are documented in the guide. Fixed final-field and trailing-newline boundary checks.
- Shared CSV parsing with the portfolio importer while preserving the existing forgiving behavior for broker files.

### Search, onboarding and layout

- **Change symbol** suggests up to eight entries from the active watchlist when empty. A leading `@` searches that list and saved history locally, returning up to 30 deduplicated results. It matches tickers, available names and known FRED titles, with exact and prefix matches first.
- Added result source labels, keyboard navigation, screen-reader announcements and a watchlist-only fallback when saved history is unavailable. Cancelled searches cannot repaint a newer query. Opening a symbol can still request new prices.
- Added first-run shortcuts for **Find a symbol**, **Screen your watchlist** and **Explore data**, plus revised explanations of optional connections and data sources.
- Improved default drawer heights for narrow screens and wrapped controls. Resizing the window preserves a manually chosen height. Aligned keyboard focus order with the visible controls and kept tooltips clear of plot and paging controls.
- Made the sidebar navigation scroll independently on short screens and kept collapse and toolbar controls reachable, including around the 900-pixel breakpoint.
- Adjusted touch dropdown sizes and contrast, preserved clock labels and corrected small chart shifts when folding indicators in WebKit. Updated responsive styles for all four themes.

### Market data, cache and reliability

- Connected optional saved FRED keys to chart and Macro requests from an unlocked local app. The local server handles the key and disallows redirects on the keyed request. Public CSV remains available without a key and as a fallback.
- Separated API and CSV cache entries and reported the selected route through `X-CD-FRED` and feed details. Improved handling of source failures, preferring usable fresh data and then the newer cached copy.
- Validated FRED dates, series headers and finite values, preserved missing observations and ordered results. Increased the public CSV timeout to 16 seconds and allowed 35 seconds for the browser’s FRED request, including fallback. Other providers retain their prior timeouts.
- Reused cached FRED observations after transient chart failures, including a change of interval. Older results show a stale status. Aborts and unknown series keep their distinct handling.
- Shared pending history reads, guarded against late responses and serialized local writes and cache clearing to prevent dropped completions or old writes restoring cleared records.
- Overlapped independent 20-symbol sparkline batches for requests of up to 100 symbols, with one extra worker shared across the app. Preserved input order, per-batch cache reuse and failure reporting. Failed requests stop further scheduling.
- Added structural checks for Yahoo chart, sparkline and quote responses. Malformed success responses can no longer replace a valid cached copy just because the HTTP status is 200.
- Increased the minimum local server connection backlog to 64 to handle simultaneous browser starts on Python versions with small default queues.

### Local files, launchers and maintenance

- Strengthened static-file checks for custom data folders, including case variants, aliases, resolved ancestor directories and directory index files.
- Corrected Windows shortcut path construction across host systems. Restored executable permissions for the macOS and Linux starter scripts.
- Isolated launcher test processes and simulated desktop alerts, compared macOS launcher arguments after shell parsing, and made browser checks more robust to locale and stored access state.
- Expanded regression coverage for the screener, data selection, export, file parsing, plot gaps, local search, history inventory, cache ordering, FRED sources, upstream validation, parallel batches, directory handling and responsive layouts.
- Set the server version to 2.1.0. Updated both READMEs, added this changelog, an [illustrated guide](docs/Whats-new-2.1.md) and an [example CSV](docs/example-series.csv). The original PDF manual and showcase remain the 2.0 reference. No new runtime dependency or required API key was added.
