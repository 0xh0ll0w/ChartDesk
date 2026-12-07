/* Formatting, time and parser helpers (current behaviour). Items 1 and 2 add bucket and
   DST tests in tests/time.test.js. */
import { precFor, fmtPrice, fmtVol, fmtChg, fmtTime, escapeHtml } from "../js/format.js";
import { dateStr } from "../js/time.js";
import { parseCandles } from "../js/candles.js";

export default function(t){
  t.test("item 49: fmtPrice with cached formatters prints exactly what toLocaleString printed", a => {
    const old = (p, prec) => p.toLocaleString("en-US", { minimumFractionDigits: prec ?? precFor(p), maximumFractionDigits: prec ?? precFor(p) });
    for(const v of [0, -0, 1, 1234567.891, -42.5, 0.000123, 0.01234, 99999.995, 1e21, 123.456789, 0.5, 754.37, 65430.86, 1.10278])
      for(const pr of [undefined, 0, 2, 3, 4, 6]) a.eq(fmtPrice(v, pr), old(v, pr), `${v} at ${pr}`);
    a.eq(fmtPrice(NaN), "—"); a.eq(fmtPrice(null, 2), "—"); a.eq(fmtPrice(Infinity), "—");
    a.eq(fmtPrice(1234.5, 2), "1,234.50");
  });
  t.test("escapeHtml neutralises markup, quotes and ampersands (item 6)", a => {
    a.eq(escapeHtml("<b>Bold</b> & Co"), "&lt;b&gt;Bold&lt;/b&gt; &amp; Co");
    a.eq(escapeHtml(`"x" 'y'`), "&quot;x&quot; &#39;y&#39;");
    a.eq(escapeHtml('<img src=x onerror="alert(1)">'), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    a.eq(escapeHtml("&amp;"), "&amp;amp;");               // no double-decoding: escaped once more
    a.eq(escapeHtml(null), ""); a.eq(escapeHtml(undefined), ""); a.eq(escapeHtml(0), "0");
    a.eq(escapeHtml("M&M.NS"), "M&amp;M.NS"); a.eq(escapeHtml("^GSPC"), "^GSPC");
  });
  t.test("precFor picks 2 / 4 / 6 decimals by magnitude", a => {
    a.eq(precFor(754.37), 2); a.eq(precFor(1), 2); a.eq(precFor(0.5), 4); a.eq(precFor(0.001), 6); a.eq(precFor(null), 6);
  });
  t.test("fmtPrice groups thousands and handles missing values", a => {
    a.eq(fmtPrice(65400.98), "65,400.98"); a.eq(fmtPrice(1.5, 4), "1.5000"); a.eq(fmtPrice(null), "—"); a.eq(fmtPrice(NaN), "—");
  });
  t.test("fmtVol abbreviates K / M / B", a => {
    a.eq(fmtVol(38390000), "38.39M"); a.eq(fmtVol(1234), "1.2K"); a.eq(fmtVol(2.5e9), "2.50B"); a.eq(fmtVol(0), "—"); a.eq(fmtVol(999), "999");
  });
  t.test("fmtChg signs both parts", a => {
    a.eq(fmtChg(-2.75, -0.3632, 2), "-2.75 (-0.36%)"); a.eq(fmtChg(1, 0.5, 2), "+1.00 (+0.50%)"); a.eq(fmtChg(null, 1), "");
  });
  t.test("fmtTime passes date strings through and prints epoch as UTC", a => {
    a.eq(fmtTime("2026-11-13"), "2026-11-13"); a.eq(fmtTime(1794000000), "2026-11-06 21:20"); // 1793505600 = Nov 1 04:00 UTC (plan item 2) + 5d 17h20m
  });
  t.test("dateStr reads epoch seconds in UTC", a => {
    a.eq(dateStr(0), "1970-01-01"); a.eq(dateStr(86399), "1970-01-01"); a.eq(dateStr(86400), "1970-01-02");
  });
  t.test("parseCandles skips rows with a missing price and shifts by gmtoffset", a => {
    const r = { meta: { gmtoffset: -18000 }, timestamp: [1000000, 1000060, 1000120],
      indicators: { quote: [{ open: [1, null, 3], high: [2, 2, 4], low: [0.5, 1, 2], close: [1.5, 1.5, 3.5], volume: [10, 20, null] }] } };
    const cs = parseCandles(r, "1m");
    a.eq(cs.length, 2);
    a.eq(cs[0].time, 1000000 - 18000); a.eq(cs[1].time, 1000120 - 18000); a.eq(cs[1].volume, 0);
  });
  t.test("parseCandles labels daily bars with the shifted date and merges equal times", a => {
    const r = { meta: { gmtoffset: 0 }, timestamp: [86400 * 3, 86400 * 3 + 60],
      indicators: { quote: [{ open: [1, 2], high: [1, 2], low: [1, 2], close: [1, 2], volume: [1, 2] }] } };
    const cs = parseCandles(r, "1d");
    a.eq(cs.length, 1); a.eq(cs[0].time, "1970-01-04"); a.eq(cs[0].close, 2);
  });
}
