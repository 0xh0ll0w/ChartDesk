/* Item 27: the chart's bars as a table (js/export-model.js): the columns, ISO dates in the exchange's time zone, the
   numbers, the indicators shown, CSV for Excel (BOM, CRLF, quoting) and TSV for the clipboard. Fixed data, no clock. */
import { indicatorColumn, barStamp, cellNum, cellPrice, exportSpan, exportTable, delimited, csvText, tsvText, exportFileName, OHLC_COLS } from "../js/export-model.js";
import { parseCandles } from "../js/candles.js";
import { track } from "../js/indicators.js";

const json = JSON.stringify;
const utc = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;

export default function(t){
  t.test("item 27: dates in the exchange's time zone: D/W/M as the bar's day, intraday with hours and minutes (Excel reads both)", a => {
    a.eq(barStamp({ time: "2026-11-25" }, "1d"), "2026-11-25");
    a.eq(barStamp({ time: "2026-11-24" }, "1wk"), "2026-11-24", "a week by its Monday");
    // AAPL 5m: 09:30 New York (14:30 UTC in winter) -> the bar's exchange-local time
    const ts = utc(2026, 11, 25, 14, 30);
    const bars = parseCandles({ meta: { gmtoffset: -18000, exchangeTimezoneName: "America/New_York" }, timestamp: [ts],
                                indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1], volume: [5] }] } }, "5m");
    a.eq(barStamp(bars[0], "5m"), "2026-11-25 09:30", "exchange time, not UTC or the PC's");
    const summer = utc(2026, 7, 1, 13, 30);
    const b2 = parseCandles({ meta: { gmtoffset: -14400, exchangeTimezoneName: "America/New_York" }, timestamp: [summer],
                              indicators: { quote: [{ open: [1], high: [1], low: [1], close: [1], volume: [5] }] } }, "5m");
    a.eq(barStamp(b2[0], "5m"), "2026-07-01 09:30", "daylight time too (item 2)");
    // BTC-USD is quoted in UTC: midnight
    a.eq(barStamp({ time: utc(2026, 11, 25) }, "60m"), "2026-11-25 00:00");
  });

  t.test("item 27: numbers: rounded to the price's decimals, no trailing zeros, no exponent, empty when missing", a => {
    a.eq(cellNum(271.4900054931641, 4), "271.49");
    a.eq(cellNum(1.0543200001, 6), "1.05432");
    a.eq(cellNum(0.0000123456, 8), "0.00001235");
    a.eq(cellNum(1e21 / 1e21, 4), "1");
    a.eq(cellNum(-0.00001, 2), "0", "never -0");
    a.eq(cellNum(-12.5, 2), "-12.5");
    a.eq(cellNum(null), ""); a.eq(cellNum(NaN), ""); a.eq(cellNum(undefined), "");
  });

  t.test("item 27 fix round 1: prices to the digits they have: Yahoo's float32 noise dropped, never fewer decimals than the chart shows", a => {
    const f = Math.fround;                                     // Yahoo's prices are float32 values widened to double
    a.eq(cellPrice(f(7182.78), 2), "7182.78", "^GSPC (7182.77978515625), not 7182.7798");
    a.eq(cellPrice(f(7060.33), 2), "7060.33");
    a.eq(cellPrice(f(60463.89), 2), "60463.89", "BTC-USD (60463.890625), not 60463.8906");
    a.eq(cellPrice(f(104523.45), 2), "104523.45", "above 100,000: still the chart's two decimals");
    a.eq(cellPrice(f(275.27), 2), "275.27");
    a.eq(cellPrice(f(1.0976), 4), "1.0976", "EURUSD=X at its four");
    a.eq(cellPrice(f(4.94), 4), "4.94", "^TNX");
    a.eq(cellPrice(f(0.099528), 2), "0.099528", "AAPL in 1980, split-adjusted: its digits kept");
    a.eq(cellPrice(f(0.00001234), 8), "0.00001234");
    a.eq(cellPrice(0, 2), "0"); a.eq(cellPrice(-12.5, 2), "-12.5"); a.eq(cellPrice(NaN, 2), ""); a.eq(cellPrice(null, 2), "");
    // the table: prices by cellPrice, indicators at the price's decimals plus two
    const bars = [{ time: "2026-11-25", open: f(7060.33), high: f(7199.31), low: f(6970.11), close: f(7182.78), volume: 3.1e9, ts: 1 }];
    const t1 = exportTable({ bars, interval: "1d", prec: 2, indicators: [{ key: "sma20", part: "", points: [{ time: "2026-11-25", value: 7001.123456 }] }] });
    a.eq(json(t1.rows[0]), json(["2026-11-25", "7060.33", "7199.31", "6970.11", "7182.78", "7182.78", "3100000000", "7001.1235"]));
    const btc = exportTable({ bars: [{ time: utc(2026, 11, 25, 15), open: f(60463.89), high: f(60500.12), low: f(60400.5), close: f(60463.89), volume: 0, ts: 2 }], interval: "5m", prec: 2 });
    a.eq(json(btc.rows[0].slice(1, 5)), json(["60463.89", "60500.12", "60400.5", "60463.89"]));
  });

  t.test("item 27: which bars: every one loaded, or those in the visible range (a bar partly in view counts)", a => {
    a.eq(json(exportSpan(100, "all", { from: 10, to: 20 })), json({ from: 0, to: 99 }));
    a.eq(json(exportSpan(100, "view", { from: 10.4, to: 20.6 })), json({ from: 10, to: 21 }));
    a.eq(json(exportSpan(100, "view", { from: -5, to: 103 })), json({ from: 0, to: 99 }), "the right offset's empty bars are no bars");
    a.eq(exportSpan(100, "view", { from: 150, to: 160 }), null, "nothing in view");
    a.eq(exportSpan(0, "all"), null);
  });

  t.test("item 27: the table: date, open, high, low, close, adj_close, volume, then each indicator shown, aligned by bar", a => {
    const bars = [
      { time: "2026-11-20", open: 10, high: 11, low: 9, close: 10.5, volume: 1000.4, ts: 1, af: 0.98 },
      { time: "2026-11-23", open: 10.5, high: 12, low: 10, close: 11.5, volume: 2000, ts: 2 },
      { time: "2026-11-24", open: 11.5, high: 13, low: 11, close: 12.5, volume: 0, ts: 3 },
    ];
    const sma = [{ time: "2026-11-23", value: 11 }, { time: "2026-11-24", value: 12 }];
    const t1 = exportTable({ bars, interval: "1d", indicators: [{ key: "sma20", part: "", points: sma },
                                                              { key: "bb", part: "up", points: [{ time: "2026-11-24", value: 13.123456 }] }], decimals: 4 });
    a.eq(json(t1.header), json([...OHLC_COLS, "sma_20", "bb_upper"]));
    a.eq(json(t1.rows[0]), json(["2026-11-20", "10", "11", "9", "10.5", "10.29", "1000", "", ""]), "adj_close = close x factor; an indicator still warming up: empty");
    a.eq(json(t1.rows[2]), json(["2026-11-24", "11.5", "13", "11", "12.5", "12.5", "0", "12", "13.1235"]));
    const tr = exportTable({ bars, interval: "1d", indicators: [{ key: "ema9", part: "", points: [] }], tr: true });
    a.eq(tr.header.at(-1), "ema_9_tr", "computed on total-return prices: said in the name");
    // intraday: no adjusted close
    const m = exportTable({ bars: [{ time: utc(2026, 11, 25, 9, 30), open: 1, high: 2, low: 0.5, close: 1.5, volume: 7, ts: 9 }], interval: "5m" });
    a.eq(json(m.rows[0]), json(["2026-11-25 09:30", "1", "2", "0.5", "1.5", "", "7"]));
    // FRED and ratio charts: one value
    const f = exportTable({ bars: [{ time: "2026-11-20", open: 4.1, high: 4.1, low: 4.1, close: 4.1, volume: 0, ts: 1 }], interval: "1d", oneValue: true,
                            indicators: [{ key: "sma50", part: "", points: [] }] });
    a.eq(json(f.header), json(["date", "value", "sma_50"])); a.eq(json(f.rows[0]), json(["2026-11-20", "4.1", ""]));
    // the bars in view only
    const v = exportTable({ bars, interval: "1d", scope: "view", range: { from: 1, to: 1.2 } });
    a.eq(v.rows.length, 1); a.eq(v.rows[0][0], "2026-11-23"); a.eq(v.from, 1); a.eq(v.to, 1);
  });

  t.test("item 27: indicator column names: one per line, the bands and MACD by part, RS by its benchmark", a => {
    const names = [["sma20", ""], ["sma200", ""], ["ema21", ""], ["vwap", ""], ["rsi", ""], ["bb", "mid"], ["bb", "lo"], ["macd", "line"], ["macd", "signal"], ["macd", "hist"]]
      .map(([key, part]) => indicatorColumn({ key, part }));
    a.eq(names.join(), "sma_20,sma_200,ema_21,vwap,rsi_14,bb_middle,bb_lower,macd,macd_signal,macd_hist");
    a.eq(indicatorColumn({ key: "rs", part: "ratio", bench: "SPY" }), "rs_SPY");
    a.eq(indicatorColumn({ key: "rs", part: "avg", bench: "^GSPC" }), "rs_GSPC_avg_50", "a symbol's caret left out of the name");
  });

  t.test("item 27: CSV for Excel: UTF-8 mark, commas, CRLF, quoting where needed, no formula; TSV for the clipboard", a => {
    const tb = { header: ["date", "close", "note"], rows: [["2026-11-20", "-1.5", 'a,"b"'], ["2026-11-23", "2", "=SUM(A1)"]] };
    const csv = csvText(tb);
    a.eq(csv, '﻿date,close,note\r\n2026-11-20,-1.5,"a,""b"""\r\n2026-11-23,2,\'=SUM(A1)\r\n');
    a.ok(csv.charCodeAt(0) === 0xFEFF, "the byte order mark first");
    const tsv = tsvText({ header: ["date", "close"], rows: [["2026-11-20", "1"], ["2026-11-23", "a\tb"]] });
    a.eq(tsv, "date\tclose\r\n2026-11-20\t1\r\n2026-11-23\ta b\r\n", "no mark; a tab in a cell becomes a space");
    a.eq(delimited({ header: ["x"], rows: [] }, { sep: ";", eol: "\n" }), "x\n");
    // final audit NEWS fix round 1: only a whole plain number is exempt from the guard (what cellNum / cellPrice write);
    // text that starts with "-" and a digit is guarded (Excel reads "-5% losers" as a formula)
    const g = { header: ["v"], rows: [["-1.5"], ["-0.0005"], ["-12"], ["-1e+21"], ["-5% losers"], ["-2+3+cmd|' /C calc'!A0"], ["-1.5.2"], ["- 3"], ["-.5"]] };
    a.eq(tsvText(g).split("\r\n").slice(1, -1).join("|"), "-1.5|-0.0005|-12|-1e+21|'-5% losers|'-2+3+cmd|' /C calc'!A0|'-1.5.2|'- 3|'-.5");
    const g2 = { header: ["v"], rows: [[" =SUM(A1)"], ["\t+2+2"], ["\u0001@SUM(A1)"], ["|calc"], ["%1"], ["  -5% losers"], [" -1.5"], ["hello"]] };
    a.eq(tsvText(g2).split("\r\n").slice(1, -1).join("|"), "' =SUM(A1)|' +2+2|'\u0001@SUM(A1)|'|calc|'%1|'  -5% losers| -1.5|hello",
         "a formula start after leading space/control, and | / %, are guarded; a plain number is not");
    a.eq(cellNum(-0.00049, 4), "-0.0005"); a.eq(cellPrice(-1234.5678, 2), "-1234.568", "the number cells keep the plain form the guard lets through");
  });

  t.test("item 27: the file name follows the chart image's (symbol, interval, the local day)", a => {
    const d = new Date(2026, 10, 26, 9, 5);
    a.eq(exportFileName("AAPL", "D", "csv", d), "AAPL_D_2026-11-26.csv");
    a.eq(exportFileName("AAPL/SPY", "1h", "tsv", d), "AAPL_SPY_1h_2026-11-26.tsv");
    a.eq(exportFileName("FRED:DGS10", "W", "csv", d), "FRED_DGS10_W_2026-11-26.csv");
    a.eq(exportFileName("^GSPC", "5m", "csv", d), "GSPC_5m_2026-11-26.csv");
  });

  t.test("item 27: a whole table from real indicator output (SMA 20, Bollinger, RSI and MACD from indicators.js) lines up bar by bar", a => {
    const bars = Array.from({ length: 60 }, (_, i) => ({ time: `2026-${String(Math.floor(i / 28) + 9).padStart(2, "0")}-${String(i % 28 + 1).padStart(2, "0")}`,
      open: 100 + i, high: 102 + i, low: 99 + i, close: 101 + i + (i % 3), volume: 1000 + i, ts: i }));
    const sma = track("sma", bars, { n: 20 }).out, bb = track("bb", bars, { n: 20, mult: 2 }).out, rsi = track("rsi", bars, { n: 14 }).out, macd = track("macd", bars, {}).out;
    const t1 = exportTable({ bars, interval: "1d", decimals: 4, indicators: [
      { key: "sma20", part: "", points: sma }, { key: "bb", part: "up", points: bb.up }, { key: "bb", part: "mid", points: bb.mid }, { key: "bb", part: "lo", points: bb.lo },
      { key: "rsi", part: "", points: rsi }, { key: "macd", part: "line", points: macd.line }, { key: "macd", part: "signal", points: macd.signal }, { key: "macd", part: "hist", points: macd.hist }] });
    a.eq(t1.rows.length, 60); a.eq(t1.header.length, 7 + 8);
    const col = n => t1.header.indexOf(n);
    a.eq(t1.rows[18][col("sma_20")], "", "SMA 20 from the 20th bar"); a.eq(t1.rows[19][col("sma_20")], cellNum(sma[0].value, 4));
    a.eq(t1.rows[59][col("bb_middle")], t1.rows[59][col("sma_20")], "the bands' middle is the SMA");
    a.eq(t1.rows[59][col("rsi_14")], cellNum(rsi[rsi.length - 1].value, 4));
    a.eq(t1.rows[59][col("macd_hist")], cellNum(macd.hist[macd.hist.length - 1].value, 4));
    a.ok(t1.rows.every(r => r.length === t1.header.length), "every row as wide as the header");
  });
}
