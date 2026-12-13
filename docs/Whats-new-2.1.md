# A hands-on guide to ChartDesk 2.1

[Screen a list](#screen-a-list) · [Inspect a chart](#inspect-a-chart) · [Open a file](#open-a-file) · [Revisit saved data](#revisit-saved-data) · [Upgrade](#upgrade-from-20)

The screenshots and [example series](example-series.csv) use synthetic data. The screenshots show the controls and sample results. Your watchlist, values and dates will differ.

## Screen a list

Select a watchlist, then choose **Screener** above its symbols. The bar counts advances, unchanged symbols and declines across the entire list. A symbol with no daily change stays out of those three counts.

1. Choose **Gainers today**. Select **Range**, choose **RSI 14** and set a maximum of `70`. You can add a symbol or company name to narrow the result.
2. Sort the table by **Day**. Switch to **Heatmap** to see the same matches. Changing the heatmap period changes the tile colours while the screening rules stay in place.
3. Choose **Save list** to copy the current matches into a new list in table order, including their flags. **Open list** in the confirmation takes you there. The original list stays intact. The saved list is a snapshot and its membership will stay fixed as prices change.
4. Choose **CSV** to export the current matches in table order. **Reset** clears all filters. If a field has focus in the filter bar, Escape also clears an active filter.

![Light theme screener with eight matches for a minimum price of 200](screener.png)

*In this example the minimum price is 200 and eight of thirteen symbols match. The breadth bar above the watchlist continues to describe the full list.*

A preset and a single inclusive range can work together. Enter percentage points, for example `2` for 2%. Enter market caps in billions. The CSV reports full market caps. Missing fields stay blank and cannot satisfy a numeric range. The **Missing price** preset finds symbols that still need data. Historical metrics may take a moment to populate. Daily returns in the table over periods of a week or longer exclude dividends.

## Inspect a chart

Open a chart, zoom to a period of interest and select **Data** under the chart. You can also open the command palette and choose **Open data explorer**.

- **Chart** captures a snapshot of the active chart, including the available indicator columns. Changing symbols or panning the chart leaves that snapshot in place. Select **Chart** again to refresh it.
- **In view** selects the bars visible at capture, even if only part of a trading day was visible. **All** selects the loaded history. To go farther back, load older bars on the chart and capture it again.
- Editing the dates selects full days, including both endpoints. For exchange data, dates and times follow the exchange. Check the source line for the relevant time zone and the age of a saved copy.
- **Plot** graphs one numeric column. Select a different column below the plot to inspect an indicator, volume or another series. Move the pointer, drag, or focus the plot and use the arrow keys. Home and End jump to the first and last rows. Each observation gets the same horizontal space. Empty observations leave gaps.
- **Table** shows up to 50 rows per page. Choose **Newest first** or **Oldest first** to change the preview order. Drag the drawer handle or focus it and use the arrow keys to resize. Double-click it or press Enter to restore automatic sizing.

![Dark theme data explorer showing a year of daily closing values and a date readout](data-explorer.png)

*The plot shows 262 synthetic daily observations. Its summary measures the selected period.*

For a close series, the low and high use the available low and high columns. Change compares the first and last available close, excluding dividends. For a positive first close, change is a percentage. Other numeric series use their own minimum, maximum and change in original units. The missing count refers to the selected column.

### Export the selection

All export formats include **every selected row and column, oldest first**, across all preview pages. Plotting just one column keeps the other columns in the export.

| Action | What you get |
| --- | --- |
| **Copy** | Tab-separated values for a spreadsheet. If the clipboard is unavailable, ChartDesk downloads a TSV file. |
| **CSV** | A UTF-8 file with a header. Missing cells are blank. |
| **JSON** | An ordered `columns` array and matching `rows` arrays. Dates are strings, numbers are numeric and missing cells are `null`. Metadata includes source type, symbol, interval, zone, extended-hours flag, capture time and feed status when available. |

Price snapshots include date, open, high, low, close, adjusted close where available, volume and displayed indicator columns. Ratio and FRED charts use a single value plus applicable indicators. Saved history contains the underlying data. To include your current indicator settings in the calculated columns, capture the chart itself.

## Open a file

Choose **Data → File** and select or drop [example-series.csv](example-series.csv) from the `docs` folder. Choose **Plot**. Check the gap on March 5, then switch to **baseline** to see a complete series. The first column of your own file must hold dates or timestamps and every remaining column must hold numeric data.

```csv
date,value,baseline
2026-03-02,100,100
2026-03-03,103,101
2026-03-04,102,101
2026-03-05,,102
2026-03-06,107,103
```

- Use UTF-8 with comma, tab or semicolon delimiters and distinct headers. The first header can be `date`, `datetime`, `timestamp` or `observation_date`.
- Choose one time convention per file. Examples include `2026-03-02`, `2026-03-02 09:30` and `2026-03-02T17:30:00Z`. Seconds are optional. A trailing `Z` identifies UTC. Times without a zone stay as written. Keep one row per timestamp. ChartDesk sorts the rows.
- Use a decimal point and omit thousands separators. A blank, `.`, `NA`, `N/A` or `null` marks a missing observation. All four OHLC columns together trigger checks for complete and consistent bars. Volume must be zero or positive.
- Limits are 8 MiB, 100,000 data rows, 64 columns, 1,000,000 parsed cells including headers and 256 characters per field. The first limit reached applies.

ChartDesk handles the file in the panel on this device. Switching sources or closing the panel discards the preview. It does not upload the file, add it to the chart cache or change your portfolio. For trades, keep using the portfolio importer.

## Revisit saved data

In **Change symbol**, clear the field for up to eight suggestions from your active list. Type `@` to include saved history, or try `@SPY` or `@treasury`. The lookup runs on this device. Choosing a chart can trigger its usual market refresh. Remove the prefix for a normal market search.

**Data → Saved history** lets you read a local copy without requesting a new quote. Filter by symbol and choose an interval, an extended-hours copy or raw FRED observations. Cached history belongs to this browser profile and local server address. It can be cleared or evicted. Export a copy of anything you need to keep.

For macro data, try `FRED:DGS10` in the regular symbol box. The public CSV feed works without setup. You can connect an optional key under **Settings → Keys & connections** to use the [FRED observations API](https://fred.stlouisfed.org/docs/api/fred/series_observations.html). The local server can fall back to public CSV. If a refresh fails and saved observations are available, the chart can show an older copy marked **STALE**. Check the date and source before relying on a value.

## Upgrade from 2.0

1. In the running copy, use **Settings → Data & backup → Export backup**. Keys are excluded by default. Protect any backup that includes keys.
2. Choose **Settings → About → Stop ChartDesk**. Keep the old folder intact while you check the new version.
3. Extract 2.1 into a separate folder. If you use the default data location, copy the old `userdata` folder into the new ChartDesk folder before starting it. If you supply `--userdata`, keep using the same location. Never run two servers against the same data folder.
4. Start the new copy with the [usual starter for your platform](../README.md#quick-start). Use the same port and browser profile to reuse cached history. Check the version in About and verify your lists. Recreate a desktop shortcut if it points to the old folder.

See the [complete changelog](../CHANGELOG.md) for technical changes and the [2.0 manual](../ChartDesk%20User%20Manual.pdf) for the original features.
