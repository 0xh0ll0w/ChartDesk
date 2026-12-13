/* Item 25: FRED series on the chart (js/fred-model.js, userdata.js parseFred, the chart view on the fake library) and
   the Macro tab's figures (js/macro-model.js), all on hand-made series and fixed clocks. js/macro.js, js/loader.js and
   the search are driven by tests/hotpath-dom.test.js. */
import { parseFred, isFred, isRatio, isQuoteless, isChartSymbol, chartSymbol, cleanCompares, normalizeDoc, defaultDoc, stateFromDoc, savedView, writeStateToDoc } from "../js/userdata.js";
import { logOnFred } from "../js/state.js";
import { cleanRows, lastValue, lastTwo, addDays, addMonths, fredFrequency, fredView, fredRange, fredDecimals, fredBars, rangeStart, fredAnswer, fredTitle, fredUnits,
         inPercent, fredKind, fredPage, obsWords, dayWords, barWords, fredResults, createFredStore, FRED_SERIES, FRED_OFF, FRED_SUGGEST_MAX, HOLD_MS, RETRY_MS } from "../js/fred-model.js";
import { CURVE, MACRO_CHARTS, MACRO_IDS, MACRO_RANGES, valueOn, lastDayWithValue, curveModel, curveView, yearOverYear, cutRange, chartPoints, chartModel, figure, stepText,
         stateOf, nextAsk, noneHere, GAP_MS, FAIL_MAX } from "../js/macro-model.js";
import { parseCandles, mergeLive, liveRangeFor } from "../js/candles.js";
import { quoteFigures, pricePrec, fmtStep, fredChange, figuresChange, changeTone } from "../js/format.js";
import { legendReadout, legendTitle, legendLayout } from "../js/legend-model.js";
import { symbolBadges, sessionBadge } from "../js/topbar-model.js";
import { stripChips, detailsModel, instrumentKind, summaryWanted } from "../js/keystats-model.js";
import { classifySession, kindOf, chartCadence, closedCurrent } from "../js/market.js";
import { feedView, feedAnnouncement, createFeedHealth } from "../js/staleness.js";
import { loadFailReason, failPane } from "../js/load-model.js";
import { shotHeader, shotFooter, shotFileName, FRED_CREDITS, SHOT_CREDIT } from "../js/shot-layout.js";
import { compareRefusal, normCompare } from "../js/compare-model.js";
import { newsQuery, newsSymbols, newsModel } from "../js/news-model.js";
import { alertErrors, ALERT_SYMBOL_RE } from "../js/alerts-model.js";
import { sizingUnit } from "../js/risk-model.js";
import { chartLines, lineWhy } from "../js/price-lines.js";
import { fredReq } from "../js/api-routes.js";
import { emptyStateModel } from "../js/empty-state.js";
import { offsetFnFor, localDateStr } from "../js/time.js";
import { normPrefs, PREF_DEFAULTS, MACRO_RANGE_IDS, withPref } from "../js/prefs.js";
import { createChartView, drawnType, createMacroChart, createCurveChart, macroData, macroSeriesSpec, curveSeriesSpecs, lonePoints, DOTS_MAX, CURVE_LINES } from "../js/chart.js";
import { paneSeries, fakeLwc, frames, model } from "./chart.test.js";
import { pal, APP_CSS } from "./css-tokens.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";

const json = JSON.stringify;
const R = (...pairs) => pairs.map(([date, value]) => ({ date, value }));
/** Monthly rows from `from` ("2024-01"): the values in order (null: FRED's "."). */
export function monthly(from, values){
  return values.map((value, i) => ({ date: addMonths(from + "-01", i), value }));
}
/** Business days from `from` to `to`, value(day, i); null on the days in `gaps`. */
export function business(from, to, value, gaps = []){
  const out = [];
  for(let d = from, i = 0; d <= to; d = addDays(d, 1)){
    const w = new Date(d + "T00:00:00Z").getUTCDay();
    if(w === 0 || w === 6) continue;
    out.push({ date: d, value: gaps.includes(d) ? null : value(d, i++) });
  }
  return out;
}
const answer = (rows, over = {}) => ({ data: rows, cache: "hit", age: 60, source: "local server", ...over });
const view = (id, interval = "1d", range = "1y") => ({ symbol: "FRED:" + id, interval, range });
const result = (rows, v) => fredAnswer(answer(rows), v).data.chart;

export default function(t){
  t.test("item 25 symbols: FRED:ID is a chart symbol in any case and spacing, never a ratio, a watchlist row, a compare or a server symbol; the saved view takes it", a => {
    for(const s of ["FRED:DGS10", "fred:dgs10", " Fred : dgs10 ", "FRED:T10Y2Y"]) a.ok(isFred(s) && isChartSymbol(s) && isQuoteless(s) && !isRatio(s), s);
    a.eq(json(parseFred(" fred: t10y2y")), '{"id":"T10Y2Y","symbol":"FRED:T10Y2Y"}');
    for(const s of ["FRED:", "FRED", "FRED:DGS-10", "FRED:A B", "FRED:" + "A".repeat(41), "XFRED:DGS10", "FRED:DGS10/SPY", "AAPL", null, 5, ""]) a.eq(parseFred(s), null, String(s));
    a.eq(chartSymbol("fred:dgs10"), "FRED:DGS10"); a.eq(chartSymbol("aapl/spy"), "AAPL/SPY"); a.eq(chartSymbol("AAPL"), "AAPL");
    a.eq(json(cleanCompares(["SPY", "FRED:DGS10", "qqq"])), '["SPY","QQQ"]', "never a compare");
    const doc = defaultDoc(); doc.view = { ...doc.view, symbol: "fred:dgs10", interval: "1wk", range: "5y" };
    a.eq(json([stateFromDoc(normalizeDoc(doc)).symbol, stateFromDoc(normalizeDoc(doc)).interval]), '["FRED:DGS10","1wk"]');
    a.eq(savedView({ symbol: "FRED:DGS10", interval: "1d", range: "1y", shownView: null, loadSeq: 1, loadedSeq: 1 }).symbol, "FRED:DGS10");
    a.ok(!ALERT_SYMBOL_RE.test("FRED:DGS10"));
    a.eq(fredReq("DGS10").api, "fred?id=DGS10"); a.eq(fredReq("DGS10").yahoo, null, "no other way to ask it");
  });

  t.test("item 25 rows: /api/fred's answer: ascending, one per date, '.' is null and never zero; anything else is not an answer", a => {
    const rows = cleanRows([{ date: "2026-01-02", value: 4 }, { date: "2026-01-05", value: null }, { date: "2026-01-06", value: "4.1" }, { date: "2026-01-07", value: 0 }, { date: "bad", value: 1 }, null, { date: "2026-01-08" }]);
    a.eq(json(rows), json(R(["2026-01-02", 4], ["2026-01-05", null], ["2026-01-06", null], ["2026-01-07", 0], ["2026-01-08", null])));
    a.eq(json(cleanRows([{ date: "2026-01-06", value: 2 }, { date: "2026-01-02", value: 1 }, { date: "2026-01-06", value: 3 }])), json(R(["2026-01-02", 1], ["2026-01-06", 3])), "sorted, the later of two");
    for(const bad of [null, {}, "x", { chart: {} }]) a.eq(cleanRows(bad), null);
    a.eq(json(cleanRows([])), "[]");
    a.eq(lastValue(rows).value, 0, "zero is a value"); a.eq(lastValue(R(["2026-01-02", null])), null); a.eq(lastValue(null), null);
    a.eq(json(lastTwo(rows)), json({ last: { date: "2026-01-07", value: 0 }, prev: { date: "2026-01-02", value: 4 } }), "the one before it, over the gap");
  });

  t.test("item 25 dates: months of other lengths, leap years, days; a range counts back from the last observation", a => {
    a.eq(addMonths("2026-03-31", -1), "2026-02-28"); a.eq(addMonths("2024-03-31", -1), "2024-02-29"); a.eq(addMonths("2026-01-15", -1), "2025-12-15");
    a.eq(addMonths("2026-01-31", 1), "2026-02-28"); a.eq(addMonths("2026-11-01", -12), "2025-11-01"); a.eq(addMonths("2024-02-29", -12), "2023-02-28");
    a.eq(addDays("2026-03-01", -1), "2026-02-28"); a.eq(addDays("2026-12-31", 1), "2027-01-01"); a.eq(addDays("2026-03-08", 1), "2026-03-09", "no clock change in a date");
    a.eq(rangeStart("1y", "2026-11-23"), "2025-11-23"); a.eq(rangeStart("ytd", "2026-11-23"), "2026-01-01"); a.eq(rangeStart("5d", "2026-11-23"), "2026-11-16"); a.eq(rangeStart("1d", "2026-11-23"), "2026-11-23");
    a.eq(rangeStart("max", "2026-11-23"), ""); a.eq(rangeStart("10y", "2016-12-01"), "2006-12-01");
  });

  t.test("item 25 bars: one value per observation (no bar for a missing day), weekly and monthly the last value of the bucket, no volume", a => {
    const rows = R(["2026-11-02", 5], ["2026-11-03", 5.1], ["2026-11-04", null], ["2026-11-05", 5.2], ["2026-11-09", 5.3], ["2026-11-30", -0.4], ["2026-12-01", 0]);
    const d = fredBars(rows, "1d");
    a.eq(d.map(b => b.time).join(), "2026-11-02,2026-11-03,2026-11-05,2026-11-09,2026-11-30,2026-12-01", "the missing day has no bar");
    a.ok(d.every(b => b.open === b.close && b.high === b.close && b.low === b.close && b.volume === 0));
    a.eq(json(fredBars(rows, "1wk").map(b => [b.time, b.close])), json([["2026-11-02", 5.2], ["2026-11-09", 5.3], ["2026-11-30", 0]]));
    a.eq(json(fredBars(rows, "1mo").map(b => [b.time, b.close])), json([["2026-11-01", -0.4], ["2026-12-01", 0]]));
    // a bar's instant is that date in New York, in summer and in winter
    const off = offsetFnFor({ exchangeTimezoneName: "America/New_York", gmtoffset: -18000 }, d.map(b => b.ts));
    for(const b of d) a.eq(localDateStr(b.ts, off), b.time);
    a.eq(localDateStr(fredBars(R(["2026-07-01", 1]), "1d")[0].ts, off), "2026-07-01");
  });

  t.test("item 25 the chart answer: parsed bars cut to the range, a meta of its own, no events; parseCandles passes them through; a range that starts after the last value of a dead series still shows it", a => {
    const rows = business("2024-01-02", "2026-11-23", (d, i) => 4 + (i % 50) / 100, ["2025-11-27", "2026-11-11"]);
    const res = result(rows, view("DGS10")).result[0], m = res.meta;
    a.eq(json([m.symbol, m.instrumentType, m.exchangeName, m.currency, m.shortName, m.hasPrePostMarketData]), '["FRED:DGS10","FRED","FRED","","10-year Treasury yield",false]');
    a.eq(json(m.fred), json({ id: "DGS10", title: "10-year Treasury yield", units: "Percent", freq: "daily", pct: true, date: "2026-11-23", prevDate: "2026-11-20", first: "2024-01-02" }));
    a.eq(res.parsed[0].time, "2025-11-24", "a year before the last observation (a Sunday: the day after)"); a.eq(res.parsed[res.parsed.length - 1].time, "2026-11-23");
    a.ok(!res.parsed.some(b => b.time === "2025-11-27" || b.time === "2026-11-11"));
    a.eq(m.chartPreviousClose, rows.find(r => r.date === "2025-11-21").value, "the value before the range");
    a.eq(m.regularMarketPrice, rows[rows.length - 1].value); a.eq(m.previousClose, rows[rows.length - 2].value); a.eq(m.regularMarketChangePercent, null, "a percentage of a rate says nothing");
    a.eq(json(res.events), "{}");
    const cs = parseCandles(res, "1d"); a.eq(cs.length, res.parsed.length); a.ok(cs[0] !== res.parsed[0], "copies");
    // a live tick (the short range) brings nothing new
    const live = parseCandles(result(rows, { ...view("DGS10"), range: liveRangeFor("1d") }).result[0], "1d"), n = cs.length; mergeLive(cs, live); a.eq(cs.length, n);
    // weekly and monthly
    a.eq(result(rows, view("DGS10", "1mo", "1y")).result[0].parsed.length, 13); a.eq(result(rows, view("DGS10", "1wk", "3mo")).result[0].parsed[0].time, "2026-08-24");
    a.eq(result(rows, { symbol: "FRED:DGS10", interval: "1d", period1: Date.UTC(2026, 10, 2) / 1000, period2: Date.UTC(2026, 10, 6) / 1000 }).result[0].parsed.map(b => b.time).join(), "2026-11-02,2026-11-03,2026-11-04,2026-11-05,2026-11-06");
    a.eq(result(rows, { symbol: "FRED:DGS10", interval: "1d", period1: 0, period2: 9999999999 }).result[0].parsed.length, rows.filter(r => r.value != null).length);
    // item 18 fix round 1: the chart's "max" window (a FRED view's span) is the whole series, before 1970 too (DGS10 from
    // 1962, UNRATE 1948: period1=0 cut them at 1970-01-01)
    const sixties = monthly("1962-01", Array.from({ length: 120 }, (_, i) => 4 + i / 100));
    for(const p1 of [-2208988800, 0]){
      const all = result(sixties, { symbol: "FRED:DGS10", interval: "1mo", period1: p1, period2: 9999999999 }).result[0];
      a.eq(all.parsed.length, 120, `period1 ${p1}: every row`); a.eq(all.parsed[0].time, "1962-01-01"); a.eq(all.meta.chartPreviousClose, null, "nothing before the first row");
    }
    a.eq(result(sixties, { symbol: "FRED:DGS10", interval: "1mo", period1: Date.UTC(1970, 0, 1) / 1000 + 86400, period2: 9999999999 }).result[0].parsed[0].time, "1970-02-01", "a window from a date still cuts there");
    // a series that ended years ago
    const old = result(monthly("2010-01", [1, 2, 3, 4]), view("DEAD", "1mo", "1y")).result[0];
    a.eq(old.parsed.map(b => b.time).join(), "2010-01-01,2010-02-01,2010-03-01,2010-04-01"); a.eq(old.meta.fred.title, "FRED series DEAD"); a.eq(old.meta.fred.units, ""); a.eq(old.meta.fred.freq, "monthly"); a.eq(old.meta.chartPreviousClose, null);
    // an index has its percentage
    const cpi = result(monthly("2026-01", [200, 202]), view("CPIAUCSL", "1mo", "10y")).result[0].meta; a.near(cpi.regularMarketChangePercent, 1, 1e-9); a.eq(cpi.fred.pct, false);
    // the cache label and age go with it
    const f = fredAnswer(answer(rows, { cache: "stale", age: 7 }), view("DGS10")); a.eq(json([f.cache, f.age, f.source]), '["stale",7,"local server"]');
  });

  t.test("item 25 the chart answer: no intraday bars, no values, no such window, not a FRED symbol: an error in FRED's name, never a throw", a => {
    const err = (rows, v) => result(rows, v).error?.description;
    a.eq(err(R(["2026-01-02", 1]), view("DGS10", "5m", "5d")), "FRED series have daily, weekly and monthly bars only");
    for(const rows of [[], R(["2026-01-02", null]), null]) a.eq(err(rows, view("DGS10")), "FRED has no values for DGS10");
    a.eq(err(R(["2026-01-02", 1]), { symbol: "FRED:DGS10", interval: "1d", period1: 0, period2: 1000 }), "FRED has no values for DGS10 in this window");
    a.eq(err(R(["2026-01-02", 1]), { symbol: "SPY", interval: "1d", range: "1y" }), "not a FRED series");
    a.eq(result(R(["2026-01-02", 1]), view("ONE")).result[0].parsed.length, 1, "a single value");
    a.eq(loadFailReason("nodata", { noData: true, description: "FRED has no values for X" }, { fred: true }), "FRED has no values for X", "its own words");
    a.eq(loadFailReason("nodata", { status: 404 }, { fred: true }), "FRED has no series with this id");
    a.eq(loadFailReason("upstream", { status: 502, code: "upstream_unreachable" }, { fred: true }), "the ChartDesk server cannot reach FRED (is this computer online?)");
    a.eq(loadFailReason("upstream", { status: 500 }, { fred: true }), "FRED answered with an error (HTTP 500)"); a.eq(loadFailReason("upstream", { timeout: true }, { fred: true }), "FRED did not answer in time");
    a.eq(loadFailReason("nodata", { status: 404 }), "Yahoo Finance has no data for this symbol", "Yahoo's own as before");
    const p = failPane("upstream", { fred: true, e: { code: "upstream_unreachable" } }); a.eq(p.title, "ChartDesk can't reach FRED"); a.ok(!json(p).includes("Yahoo"));
    a.ok(failPane("upstream", { e: { status: 500 } }).title.startsWith("Yahoo"));
  });

  t.test("item 25 views: an intraday interval becomes D over a year, a monthly or slower series opens on M over ten years, anything else stays; the range row's month is of daily bars", a => {
    a.eq(json(fredView({ interval: "5m", range: "5d" }, "daily")), '{"interval":"1d","range":"1y"}'); a.eq(json(fredView({ interval: "5m", range: "5d" })), '{"interval":"1d","range":"1y"}');
    a.eq(json(fredView({ interval: "1wk", range: "5y" }, "daily")), '{"interval":"1wk","range":"5y"}'); a.eq(json(fredView({ interval: "1d", range: "3mo" }, "weekly")), '{"interval":"1d","range":"3mo"}');
    for(const q of ["monthly", "quarterly", "yearly"]) a.eq(json(fredView({ interval: "1d", range: "1y" }, q)), '{"interval":"1mo","range":"10y"}', q);
    a.eq(json(fredView({ interval: "1mo", range: "5y" }, "monthly")), '{"interval":"1mo","range":"5y"}');
    a.eq(json([fredRange("1d", "1m"), fredRange("5d", "5m"), fredRange("1mo", "30m"), fredRange("1y", "1d")]), '[null,null,{"range":"1mo","interval":"1d"},{"range":"1y","interval":"1d"}]');
    a.eq(fredFrequency("CPIAUCSL"), "monthly"); a.eq(fredFrequency("nope"), null); a.eq(fredFrequency("X1", R(["2026-01-01", 1])), null);
    a.eq(fredFrequency("X1", business("2026-01-01", "2026-03-01", () => 1)), "daily"); a.eq(fredFrequency("X1", monthly("2024-01", Array(20).fill(1))), "monthly");
    a.eq(fredFrequency("X1", [0, 1, 2, 3, 4].map(i => ({ date: addMonths("2024-01-01", 3 * i), value: 1 }))), "quarterly"); a.eq(fredFrequency("X1", [0, 1, 2].map(i => ({ date: addMonths("2020-01-01", 12 * i), value: 1 }))), "yearly");
    a.eq(fredFrequency("X1", [0, 1, 2, 3].map(i => ({ date: addDays("2026-01-07", 7 * i), value: 1 }))), "weekly");
    a.eq(fredFrequency("X1", business("2026-06-01", "2026-06-12", () => null)), "daily", "by the dates, values or not");
  });

  t.test("item 25 figures: the series' own decimals, the change in percentage points for a rate (a percentage only where it means one), the header and the legend in one value", a => {
    a.eq(fredDecimals(R(["2026-01-01", 4.1], ["2026-02-01", 4.2])), 2, "two at least under 100"); a.eq(fredDecimals(R(["2026-01-01", 337.476])), 3); a.eq(fredDecimals(R(["2026-01-01", 6532123])), 0);
    a.eq(fredDecimals(R(["2026-01-01", 0.123456])), 4); a.eq(fredDecimals(R(["2026-01-01", 1e-7])), 2); a.eq(fredDecimals([]), 0);
    a.eq(pricePrec(0.28, { exact: 2 }), 2); a.eq(pricePrec(0.28, null), 4); a.eq(pricePrec(0.28, { exact: -1 }), 4); a.eq(pricePrec(5, 4), 4);
    a.eq(fmtStep(-0.124, 2, "pp"), "-0.12 pp"); a.eq(fmtStep(12, 0), "+12"); a.eq(fmtStep(null, 2), "");
    const m = result(R(["2026-11-20", 0.25], ["2026-11-23", -0.28]), view("T10Y2Y")).result[0].meta;
    const q = quoteFigures(m, [], "1y", { symbol: "FRED:T10Y2Y", regularMarketPrice: 9 });
    a.eq(json([q.price, q.prec, q.pct]), "[-0.28,2,null]", "never another quote's"); a.near(q.abs, -0.53, 1e-9); a.eq(figuresChange(m, q), "-0.53 pp");
    const cpi = result(monthly("2026-01", [200, 202]), view("CPIAUCSL", "1mo", "10y")).result[0].meta; a.eq(figuresChange(cpi, quoteFigures(cpi, [], "10y")), "+2 (+1.00%)");
    const neg = result(monthly("2026-01", [-5, -4]), view("XNEG", "1mo", "10y")).result[0].meta; a.eq(figuresChange(neg, quoteFigures(neg, [], "10y")), "+1.00", "no percentage from a base below zero");
    a.eq(figuresChange({}, { abs: 1, pct: 2, prec: 2 }), "+1.00 (+2.00%)", "everything else as before");
    const bars = fredBars(R(["2026-11-20", 0.25], ["2026-11-23", -0.28]), "1d"), L = legendLayout({ overlays: [], panes: [], vol: false }, []);
    const r = legendReadout(bars[1], bars[0], 1, m, L, () => null);
    a.eq(json([r.one, r.c, r.chg]), '[true,"-0.28","-0.53 pp"]'); a.eq(legendReadout(bars[0], null, 0, { ...m, chartPreviousClose: null }, L, () => null).chg, "0.00 pp");
    a.eq(legendReadout({ time: "2026-01-02", open: 1, high: 2, low: 1, close: 2, volume: 3 }, null, 0, {}, L, () => null).one, false);
    a.eq(legendTitle("FRED:DGS10", result(R(["2026-11-23", 5]), view("DGS10", "1wk", "5y")).result[0].meta, "W").detail, "W · FRED · Percent · the last value of each week");
    a.eq(legendTitle("FRED:XY", result(R(["2026-11-23", 5]), view("XY")).result[0].meta, "D").detail, "D · FRED");
    a.eq(legendTitle("AAPL", { fullExchangeName: "NasdaqGS", currency: "USD" }, "D").detail, "D · NasdaqGS · USD");
  });

  t.test("item 25 fix round 1: a FRED series that stayed where it was is on neither side: no sign, no up or down in the header, the legend and the image; a price's unchanged change reads as before", a => {
    const of = (id, ...v) => result(R(...v.map((x, i) => [`2026-11-${20 + i}`, x])), view(id)).result[0].meta, fig = m => quoteFigures(m, [], "1y");
    const same = of("DGS10", 4.92, 4.92), up = of("DGS10", 4.9, 4.92), down = of("DGS10", 4.92, 4.9), first = of("DGS10", 4.92), tone = m => { const q = fig(m); return changeTone(m, q.abs, q.prec); };
    a.eq([same, up, down, first].map(tone).join(), "flat,up,down,flat"); a.eq([same, up, down, first].map(m => figuresChange(m, fig(m))).join("|"), "0.00 pp|+0.02 pp|-0.02 pp|");
    a.eq(fmtStep(0, 2, "pp") + fmtStep(-0.004, 2) + fmtStep(0.4, 0) + fmtStep(0.6, 0), "0.00 pp0.000+1", "what shows as zero has no sign");
    const cpi = result(monthly("2026-01", [200, 200]), view("CPIAUCSL", "1mo", "10y")).result[0].meta; a.eq(figuresChange(cpi, fig(cpi)), "0 (0.00%)"); a.eq(tone(cpi), "flat"); a.eq(fredChange(cpi, -1, -0.5, 0), "-1 (-0.50%)");
    a.eq([changeTone({}, 0, 2), changeTone({}, null, 2), changeTone(null, -0.001, 2)].join(), "up,up,down", "any other symbol: as everywhere"); a.eq(figuresChange({}, { abs: 0, pct: 0, prec: 2 }), "+0.00 (+0.00%)");
    const bs = fredBars(R(["2026-11-20", 4.92], ["2026-11-21", 4.92], ["2026-11-22", 4.5]), "1d"), L = legendLayout({ overlays: [], panes: [], vol: false }, []), at = i => legendReadout(bs[i], bs[i - 1], i, same, L, () => null);
    a.eq(json([at(1).cls, at(1).chg, at(2).cls, at(2).chg]), '["flat","0.00 pp","down","-0.42 pp"]');
    const head = m => shotHeader({ symbol: "FRED:DGS10", meta: m, candles: bs, range: "1y", intervalLabel: "D", interval: "1d" }); a.eq(json([head(same).flat, head(up).flat, head(up).up, head(down).up]), "[true,false,true,false]");
    a.eq(shotHeader({ symbol: "A", meta: { symbol: "A", regularMarketPrice: 5, previousClose: 5 }, candles: bs, range: "1y", intervalLabel: "D", interval: "1d" }).flat, false); a.ok(/\.chg-pill\.flat\{color:var\(--text-2\)\}/.test(APP_CSS));
  });

  t.test("item 25 fix round 1: the view a FRED series was opened with goes with the view on screen into the saved view and back (view.fredFrom), only for a FRED series and only while the view is that one; Log chosen there beside percent (view.fredLog)", a => {
    const d = defaultDoc(); a.eq(json([d.view.fredFrom, d.view.fredLog]), "[null,false]"); const s0 = stateFromDoc(d); a.eq(json([s0.fredFrom, s0.fredLog]), "[null,false]");
    const from = { interval: "5m", range: "5d" }, to = { interval: "1mo", range: "10y" }, save = st => { const x = defaultDoc(); writeStateToDoc(x, { ...s0, loadSeq: 1, loadedSeq: 1, ...st }, ["view"]); return x; };
    const x = save({ symbol: "FRED:UNRATE", ...to, fredFrom: { from, to }, scalePct: true, fredLog: true }); a.eq(json(x.view.fredFrom), json(from));
    const back = stateFromDoc(x); a.eq(json([back.symbol, back.interval, back.range, back.fredFrom, back.scalePct, back.scaleLog, back.fredLog]), json(["FRED:UNRATE", "1mo", "10y", { from, to }, true, false, true]));
    a.eq(save({ symbol: "FRED:UNRATE", interval: "1wk", range: "5y", fredFrom: { from, to } }).view.fredFrom, null, "another view was chosen on it"); a.eq(save({ symbol: "AAPL", ...to, fredFrom: { from, to } }).view.fredFrom, null, "not a FRED series"); a.eq(save({ symbol: "FRED:UNRATE", ...to, fredFrom: null }).view.fredFrom, null);
    // a load out, or one that failed: the view on screen
    const shownView = { symbol: "FRED:UNRATE", ...to, prepost: false, fredFrom: { from, to } };
    a.eq(json(save({ symbol: "AAPL", ...from, fredFrom: null, shownView, loadSeq: 2 }).view.fredFrom), json(from)); a.eq(save({ symbol: "FRED:UNRATE", ...to, fredFrom: { from, to }, shownView: { symbol: "AAPL", ...from, prepost: false }, loadSeq: 2 }).view.fredFrom, null);
    // nothing on screen yet: what was saved last stays
    const y = defaultDoc(); Object.assign(y.view, { symbol: "FRED:UNRATE", ...to, fredFrom: from }); writeStateToDoc(y, { ...s0, symbol: "AAPL", loadSeq: 1, loadedSeq: 0, shownView: null }, ["view"]); a.eq(json([y.view.symbol, y.view.fredFrom]), json(["FRED:UNRATE", from]));
    // a document's own nonsense; a state without the field leaves it
    for(const bad of [{ interval: "7m", range: "5d" }, { interval: "5m", range: "x" }, { interval: "5m" }, "5m", [], 1]){ const z = defaultDoc(); Object.assign(z.view, { symbol: "FRED:UNRATE", ...to, fredFrom: bad }); a.eq(stateFromDoc(z).fredFrom, null, json(bad)); }
    const z = defaultDoc(); Object.assign(z.view, { symbol: "AAPL", fredFrom: from, fredLog: 1 }); a.eq(json([stateFromDoc(z).fredFrom, stateFromDoc(z).fredLog]), "[null,false]"); const { fredFrom: _f, fredLog: _l, ...old } = s0; Object.assign(z.view, { fredLog: true }); writeStateToDoc(z, { ...old, loadSeq: 1, loadedSeq: 1 }, ["view"]); a.eq(json([z.view.fredFrom, z.view.fredLog]), json([from, true]));
    a.eq([logOnFred({ scaleLog: true }), logOnFred({ scaleLog: false, fredLog: true }), logOnFred({ scalePct: true, fredLog: true }), logOnFred({ scaleIdx: true, fredLog: false, scaleLog: true })].join(), "true,false,true,false");
  });

  t.test("item 25 words: an observation is dated as its series means it; units, titles and FRED's page; unknown series by their id", a => {
    a.eq(obsWords("2026-11-23", "daily"), "Nov 23, 2026"); a.eq(obsWords("2026-10-01", "monthly"), "Oct 2026"); a.eq(obsWords("2026-07-01", "quarterly"), "Q3 2026"); a.eq(obsWords("2026-01-01", "quarterly"), "Q1 2026"); a.eq(obsWords("2025-01-01", "yearly"), "2025");
    a.eq(obsWords("2026-11-18", null), "Nov 18, 2026"); a.eq(obsWords(null, "monthly"), "—"); a.eq(dayWords("x"), "—");
    a.eq(fredTitle("dgs10"), "10-year Treasury yield"); a.eq(fredTitle("ZZZ9"), "FRED series ZZZ9"); a.eq(fredUnits("ZZZ9"), ""); a.ok(inPercent("DGS10") && inPercent("T10Y2Y") && !inPercent("CPIAUCSL") && !inPercent("ZZZ9"));
    a.eq(fredKind({ units: "Percent", freq: "daily" }), "Percent, daily"); a.eq(fredKind({ units: "", freq: "daily" }), "daily"); a.eq(fredKind(null), "");
    a.eq(fredPage("dgs10"), "https://fred.stlouisfed.org/series/DGS10"); a.eq(barWords("1d"), ""); a.eq(barWords("1mo"), "the last value of each month");
    for(const [id, [title, units, freq]] of Object.entries(FRED_SERIES)) a.ok(parseFred("FRED:" + id)?.id === id && title && title.length <= 42 && units && ["daily", "weekly", "monthly", "quarterly"].includes(freq), id);
    for(const id of MACRO_IDS) a.ok(FRED_SERIES[id], id + " has its title and units");
  });

  t.test("item 25 typing: 'FRED:…' gives the id as typed first, then the usual series by id or title, at most twelve; nothing else does", a => {
    const ids = q => fredResults(q)?.map(x => x.symbol.slice(5)).join();
    a.eq(ids("fred:dgs10"), "DGS10"); a.eq(ids("FRED:DGS1"), "DGS1,DGS1MO,DGS10"); a.eq(ids("FRED:zzz9"), "ZZZ9", "a series that is not in the list");
    a.ok(ids("FRED:CPI").startsWith("CPI,CPIAUCSL,CPILFESL")); a.ok(ids("FRED:mortgage").includes("MORTGAGE30US")); a.ok(ids("FRED:unemploy").includes("UNRATE"), "by a word of its title");
    a.eq(fredResults("FRED:").length, FRED_SUGGEST_MAX); a.eq(fredResults(" fred: ").length, FRED_SUGGEST_MAX); a.eq(ids("FRED:bad-id"), "", "no series' id");
    for(const q of ["FRED", "FRE:D", "AAPL", "AAPL/SPY", "", null]) a.eq(fredResults(q), null, String(q));
    a.eq(json(fredResults("fred:dgs10")[0]), json({ symbol: "FRED:DGS10", shortname: "10-year Treasury yield", quoteType: "FRED", exchDisp: "FRED" }));
  });

  t.test("a chart can open saved observations on temporary failure, even after an eviction", async a => {
    let reads = 0, calls = 0, status = 502;
    const disk = { get:async () => { reads++; return { rows:[{date:"2026-01-05",value:4}], at:10000 }; } };
    const s = createFredStore({disk, max:1, now:()=>30000, request:async () => {
      calls++; throw Object.assign(Error("no data"), { status });
    }});
    const open = () => s.get("dgs10",null,{allowStale:true});
    const [first] = await Promise.all([open(),s.warm(["DGS10"])]);
    a.eq(reads,1); a.eq(first.age,20); a.eq(first.cache,"stale"); a.eq(first.source,"FRED saved copy");
    a.eq(first.data[0].value,4); a.ok(!s.fresh("DGS10"));
    await s.warm(["DGS2"]); a.eq(s.peek("DGS10"),null);
    await open(); a.eq(reads,3); a.eq(calls,2);
    status = 404;
    a.eq(await open().catch(e=>e.status),404,"preserve explicit not found");
    status = 503;
    a.eq(await s.get("DGS10").catch(e=>e.status),503,"dashboard still handles failure directly");
  });
  t.test("clears and cancellations invalidate outstanding FRED reads before cache writes", async a => {
    let writes = 0, done;
    const disk = { get:async()=>null, put:()=>{writes++;} };
    const request = () => new Promise(resolve => { done = resolve; });
    const s = createFredStore({disk,request});
    for(const clear of [true,false]){
      const ab = new AbortController();
      const pending = s.get("GDP",ab.signal,{allowStale:true}).catch(e=>e.name);
      for(let i=0; i<20 && !done; i++) await Promise.resolve();
      if(clear) s.clear(); else ab.abort();
      done({data:[{date:"2026-01-01",value:1}]}); done = null;
      a.eq(await pending,"AbortError"); a.eq(writes,0); a.eq(s.size(),0);
    }
  });
  t.test("item 25 the store: one request per series, held six hours from when FRED sent it; a stale copy, a failure and an unreadable answer are asked again; trimmed", async a => {
    let now = 1e12, n = 0, next = () => ({ data: [{ date: "2026-01-02", value: 4 }], cache: "miss", age: 0, source: "local server" });
    const s = createFredStore({ request: async id => { n++; return next(id); }, now: () => now, max: 3 });
    const one = await s.get("dgs10"); a.eq(n, 1); a.eq(json(one.data), '[{"date":"2026-01-02","value":4}]'); a.eq(one.at, now); a.ok(s.fresh("DGS10") && !s.fresh("DGS2"));
    now += HOLD_MS - 1; const two = await s.get("DGS10"); a.eq(n, 1, "held"); a.eq(two.cache, "hit"); a.eq(two.age, Math.round((HOLD_MS - 1) / 1000)); a.ok(two.data === one.data, "shared rows");
    now += 1; a.ok(!s.fresh("DGS10")); await s.get("DGS10"); a.eq(n, 2, "six hours later");
    // the server's own copy counts from when FRED sent it, but is never asked again within a minute
    next = () => ({ data: [{ date: "2026-01-02", value: 4 }], cache: "hit", age: HOLD_MS / 1000 - 3600, source: "x" }); await s.get("B"); now += 3599e3; a.ok(s.fresh("B")); now += 1e3; a.ok(!s.fresh("B"), "an hour left of its six");
    next = () => ({ data: [{ date: "2026-01-02", value: 4 }], cache: "hit", age: HOLD_MS / 1000 - 1, source: "x" }); await s.get("C"); now += RETRY_MS - 1; a.ok(s.fresh("C")); now += 1; a.ok(!s.fresh("C"));
    // a stale copy is shown, not held; never over a newer one
    n = 0; next = () => ({ data: [{ date: "2025-01-02", value: 1 }], cache: "stale", age: 90000 }); const st = await s.get("D"); a.eq(json([st.cache, st.data.length, s.fresh("D")]), '["stale",1,false]'); await s.get("D"); a.eq(n, 2);
    next = () => ({ data: [{ date: "2026-01-02", value: 4 }], cache: "miss", age: 0 }); await s.get("E"); now += HOLD_MS; next = () => ({ data: [{ date: "2020-01-02", value: 1 }], cache: "stale", age: 900000 });
    const kept = await s.get("E"); a.eq(kept.data[0].date, "2026-01-02", "the newer copy"); a.eq(kept.cache, "stale"); a.ok(!s.fresh("E"));
    // a failure keeps what there was
    next = () => { throw Object.assign(new Error("HTTP 502"), { status: 502 }); };
    let err = null; try{ await s.get("E"); }catch(e){ err = e; } a.eq(err?.status, 502); a.eq(s.peek("E").rows[0].date, "2026-01-02"); a.eq(s.peek("nope"), null);
    next = () => ({ data: { error: "x" }, cache: "miss", age: 0 }); err = null; try{ await s.get("F"); }catch(e){ err = e; } a.ok(/cannot read/.test(err?.message)); a.eq(s.peek("F"), null);
    a.ok(s.size() <= 3);
    const ab = new AbortController(); ab.abort(); err = null; try{ await s.get("G", ab.signal); }catch(e){ err = e; } a.eq(err?.name, "AbortError");
    // a clock set back does not hold a series for days
    next = () => ({ data: [{ date: "2026-01-02", value: 4 }], cache: "miss", age: 0 }); await s.get("H"); now -= 86400e3; a.ok(!s.fresh("H"));
  });

  t.test("item 25 what a FRED series is not: no session, never polled, no quote-fed tab, alert, compare, price line, sizing or news; the words say FRED", a => {
    a.eq(kindOf("FRED", "FRED:DGS10"), "fred"); a.eq(kindOf(null, "FRED:DGS10"), "fred"); a.eq(kindOf("EQUITY", "AAPL"), "exchange");
    const s = classifySession({ type: "FRED" }, 1.8e12, "FRED:DGS10"); a.eq(json([s.state, s.kind, s.since, s.until]), '["closed","fred",null,null]'); a.eq(chartCadence(s, { now: 1.8e12 }), null);
    a.eq(instrumentKind({ instrumentType: "FRED" }, null, "FRED:DGS10"), "fred"); a.eq(instrumentKind(null, null, "FRED:DGS10"), "fred"); a.eq(summaryWanted("fred", true), false);
    a.eq(compareRefusal("SPY", [], "FRED:DGS10"), "Not with a FRED series on the chart: its values are not prices"); a.ok(/cannot be compared/.test(compareRefusal("FRED:DGS10", [], "SPY"))); a.eq(normCompare("FRED:DGS10"), null); a.eq(compareRefusal("QQQ", [], "SPY"), "");
    a.eq(newsQuery("FRED:DGS10"), null); a.eq(newsSymbols("symbol", "FRED:DGS10", []).length, 0); a.eq(newsModel({ scope: "symbol", sym: "FRED:DGS10" }).empty.id, "newsFred");
    a.ok(/FRED/.test(emptyStateModel("newsFred", { sym: "FRED:DGS10" }).title)); a.ok(emptyStateModel("macro").action); a.ok(emptyStateModel("perfFred", { sym: "FRED:DGS10" }).text.includes("FRED:DGS10"));
    a.ok(/live quote/.test(alertErrors({ symbol: "FRED:DGS10", kind: "price", dir: "up", value: 5 }).symbol));
    a.eq(json([sizingUnit("FRED:DGS10").kind, sizingUnit("FRED:DGS10").tradable]), '["series",false]');
    const meta = result(business("2026-01-02", "2026-11-23", () => 4), view("DGS10")).result[0].meta;
    const some = fredBars(business("2026-11-02", "2026-11-23", (d, i) => i), "1d"), at = m => chartLines({ on: { prev: true, day: true, year: true }, sym: "X", meta: m, bars: some, interval: "1d", now: 1.8e12 }).length;
    a.eq(at({ ...meta, fred: null }), 1, "a price's previous close"); a.eq(at(meta), 0); a.eq(lineWhy("prev", { isRatio: true, isFred: true }), "Not for a FRED series"); a.eq(lineWhy("prev", { isRatio: true }), "Not for a ratio");
    a.eq(json([drawnType("candles", "FRED:DGS10"), drawnType("ha", "FRED:DGS10"), drawnType("area", "FRED:DGS10"), drawnType("candles", "AAPL")]), '["line","line","area","candles"]');
    a.eq(Object.keys(FRED_OFF).join(), "vol,vwap,rs,events,earnings,news,levels,targets");
  });

  t.test("item 25 the header, the strip, Details and the image: the units, the date of the latest observation and the source, in words", a => {
    const meta = result(R(["2026-11-20", 5.04], ["2026-11-23", 4.92]), view("DGS10")).result[0].meta;
    const b = symbolBadges(meta, "FRED:DGS10"); a.eq(json([b.exch, b.type]), '["Macro",""]'); a.eq(b.title, "10-year Treasury yield · Percent, daily · FRED, Federal Reserve Bank of St. Louis"); a.eq(symbolBadges(meta, "AAPL").exch, "");
    const badge = sessionBadge({ label: "Latest observation: Nov 23, 2026", short: "Nov 23, 2026", cls: "closed" }); a.eq(json([badge.text, badge.title]), '["Nov 23, 2026","Latest observation: Nov 23, 2026"]');
    const src = { sym: "FRED:DGS10", meta, quote: null, summary: null, now: 1.8e12, quoteStatus: "failed", summaryStatus: "none" };
    a.eq(stripChips(src).map(c => `${c.label}=${c.parts.map(p => p.text).join(" ")}`).join("|"), "Latest=Nov 23, 2026|Before=5.04 Nov 20, 2026|Units=Percent|Published=daily");
    const d = detailsModel(src); a.eq(d.note, "", "not 'Fundamentals unavailable'"); a.eq(d.title, "10-year Treasury yield"); a.eq(d.sub, "FRED:DGS10 · Percent");
    a.eq(d.groups[0].rows.map(r => `${r.id}=${r.value}`).join("|"), "last=4.92|date=Nov 23, 2026|prev=5.04|chg=-0.12 pp|units=Percent|freq=daily|first=Nov 20, 2026");
    a.eq(d.profile.website, "https://fred.stlouisfed.org/series/DGS10");
    const spread = result(R(["2026-11-20", 0.25], ["2026-11-23", 0.28]), view("T10Y2Y")).result[0].meta; a.eq(detailsModel({ ...src, sym: "FRED:T10Y2Y", meta: spread }).groups[0].rows[0].value, "0.28", "its own decimals");
    a.eq(detailsModel({ ...src, meta: null, stuck: true }).note, "Not available right now", "its load failed: nothing will come"); a.eq(detailsModel({ ...src, stuck: true }).note, "", "what is on screen");
    a.eq(detailsModel({ ...src, meta: null }).note, "Loading…"); a.eq(stripChips({ ...src, meta: null }).length, 0);
    a.eq(stripChips({ ...src, sym: "FRED:XY", meta: result(R(["2026-11-23", 5]), view("XY")).result[0].meta }).map(c => c.id).join(), "fredDate,fredUnits", "an unknown series with one value");
    const h = shotHeader({ symbol: "FRED:DGS10", meta, candles: fredBars(R(["2026-11-23", 4.92]), "1d"), range: "1y", intervalLabel: "D", interval: "1d" });
    a.eq(json([h.name, h.detail, h.price, h.change]), '["10-year Treasury yield","D · FRED · Percent · as of 2026-11-23","4.92","-0.12 pp"]');
    a.eq(shotHeader({ symbol: "FRED:DGS10", meta, candles: fredBars(R(["2026-11-23", 4.92]), "1mo"), range: "10y", intervalLabel: "M", interval: "1mo" }).detail, "M · FRED · Percent · as of 2026-11-23");
    a.eq(shotFileName("FRED:DGS10", "D", new Date(2026, 10, 25)), "FRED_DGS10_D_2026-11-25.png");
    a.eq(shotFooter(2000, "x", s => s.length, 12, 12, FRED_CREDITS).left, FRED_CREDITS[0]); a.ok(!FRED_CREDITS.join().includes("Yahoo")); a.eq(shotFooter(2000, "x", s => s.length).left, SHOT_CREDIT);
  });

  t.test("item 25 the pill: a FRED series reads its date, never CLOSED or MANUAL; a failing one is STALE as any", a => {
    const H = createFeedHealth(), now = 1.8e12; H.ok("chart", now - 60000, { source: "local server" });
    const opts = { now, periods: { chart: Infinity }, active: { watch: false }, closed: { chart: true }, dated: { chart: { text: "FRED · Nov 23, 2026", line: "FRED series, latest observation Nov 23, 2026, kept 6 hours", say: "The chart shows a FRED series up to Nov 23, 2026." } } };
    let v = feedView(H, opts); a.eq(json([v.kind, v.cls, v.text]), '["closed","closed","FRED · Nov 23, 2026"]'); a.ok(v.title.includes("Chart: FRED series, latest observation Nov 23, 2026, kept 6 hours · last update")); a.ok(!/market closed/.test(v.title));
    a.eq(feedAnnouncement(v), "The chart shows a FRED series up to Nov 23, 2026.");
    v = feedView(H, { ...opts, manual: true }); a.eq(json([v.kind, v.text]), '["manual","FRED · Nov 23, 2026"]');
    v = feedView(H, { ...opts, dated: {} }); a.ok(v.text.startsWith("CLOSED")); a.eq(feedAnnouncement(v), "Market closed; the chart shows data as of the close.");
    H.fail("chart", now, Object.assign(new Error("HTTP 502"), { status: 502 }), () => false);
    v = feedView(H, opts); a.eq(v.kind, "stale"); a.ok(v.text.startsWith("STALE")); a.ok(closedCurrent(now, { state: "closed", since: null }));
  });

  t.test("item 25 the yield curve: one date for every maturity, a month and a year back at the latest date with values, a missing value stays missing, a series left behind is left out", a => {
    const D = "2026-11-23";
    const make = (base, o = {}) => business("2025-06-02", o.last ?? D, d => base + (d >= "2026-10-01" ? 1 : 0), ["2025-11-24", "2025-11-27", ...(o.gaps || [])]);
    const rows = new Map(CURVE.map(([id], i) => [id, make(i)]));
    let m = curveModel(rows);
    a.eq(json(m.dates), json({ now: D, m1: "2026-10-23", y1: "2025-11-21" }), "a year back is a Sunday: the Friday");
    a.eq(m.points.map(p => p.label).join(), "1M,3M,6M,1Y,2Y,5Y,10Y,30Y"); a.eq(json(m.points[6]), json({ id: "DGS10", label: "10Y", words: "10 years", now: 7, m1: 7, y1: 6 }));
    // one of them not yet out for the latest date: the day before, for all
    rows.set("DGS30", make(9, { last: "2026-11-20" })); m = curveModel(rows); a.eq(m.date, "2026-11-20"); a.eq(m.dates.m1, "2026-10-20");
    // a value missing on that very date is a gap, not the one before it
    rows.set("DGS30", make(9)); rows.set("DGS5", make(5, { gaps: ["2026-10-23"] })); m = curveModel(rows); a.eq(m.points[5].m1, null); a.eq(m.points[5].now, 6); a.eq(m.points[4].m1, 5);
    // one that stopped months ago does not hold the others back
    rows.set("DGS1", make(3, { last: "2026-03-02" })); m = curveModel(rows); a.eq(m.date, D); a.eq(json([m.points[3].now, m.points[3].m1]), "[null,null]");
    // some not here yet
    m = curveModel(new Map([["DGS2", make(4)], ["DGS10", make(7)]])); a.eq(m.have, 2); a.eq(m.points.filter(p => p.now != null).map(p => p.id).join(), "DGS2,DGS10"); a.eq(curveModel(new Map()), null); a.eq(curveModel({ DGS10: R(["2026-01-02", null]) }), null);
    // a series shorter than a year has no line a year back
    m = curveModel({ DGS10: business("2026-11-02", D, () => 5) }); a.eq(json(m.dates), json({ now: D, m1: null, y1: null })); a.eq(m.points[6].y1, null);
    // the month end: one month before Mar 31 is Feb 28
    a.eq(curveModel({ DGS10: business("2025-01-02", "2026-03-31", () => 5) }).dates.m1, "2026-02-27", "Feb 28 2026 is a Saturday");
    a.eq(valueOn(R(["2026-01-02", 0]), "2026-01-02"), 0); a.eq(valueOn(R(["2026-01-02", 1]), "2026-01-03"), null); a.eq(valueOn(null, "2026-01-03"), null);
    a.eq(lastDayWithValue(R(["2026-01-02", 1], ["2026-01-05", null]), "2026-01-06"), "2026-01-02"); a.eq(lastDayWithValue(R(["2026-01-02", 1]), "2026-01-30"), null, "ten days at most");
  });

  t.test("item 25 CPI year over year: each month against the same month a year earlier; a missing month or base has no figure (never the neighbour's)", a => {
    // 2024-10 … 2026-10, 2025-10 missing as BLS left it
    const v = Array.from({ length: 25 }, (_, i) => 300 + i); v[12] = null;
    const y = yearOverYear(monthly("2024-10", v));
    a.eq(y[0].date, "2025-10-01", "from the first month with a base"); a.eq(y.length, 13); a.eq(y[0].value, null, "that month itself is missing");
    a.near(y[1].value, (313 / 301 - 1) * 100, 1e-12); a.eq(y[12].date, "2026-10-01"); a.eq(y[12].value, null, "its base is missing"); a.near(y[11].value, (323 / 311 - 1) * 100, 1e-12);
    a.near(yearOverYear(monthly("2024-01", [...Array(12).fill(250), 257.5]))[0].value, 3, 1e-9); a.near(yearOverYear(monthly("2024-01", [...Array(12).fill(250), 245]))[0].value, -2, 1e-9);
    a.eq(yearOverYear(monthly("2024-01", [0, ...Array(11).fill(1), 5]))[0].value, null, "no percentage from zero"); a.eq(yearOverYear(monthly("2024-01", [1, 2])).length, 0); a.eq(yearOverYear(null).length, 0);
    // February 29 is its own month's first: months are dated the 1st
    a.eq(yearOverYear(monthly("2023-02", Array(14).fill(1))).map(r => r.date).join(), "2024-02-01,2024-03-01");
  });

  t.test("item 25 the lines: a missing date is a gap (its point without a value, the one before it ends the line), never zero or the value before; lone values are dots; ranges count back from the last value", a => {
    const rows = R(["2026-01-01", null], ["2026-02-01", 1], ["2026-03-01", null], ["2026-04-01", 2], ["2026-05-01", 3], ["2026-06-01", null], ["2026-07-01", 0], ["2026-08-01", null]);
    const p = chartPoints(rows);
    a.eq(json(p), json([{ time: "2026-02-01", value: 1, gap: true }, { time: "2026-03-01" }, { time: "2026-04-01", value: 2 }, { time: "2026-05-01", value: 3, gap: true }, { time: "2026-06-01" }, { time: "2026-07-01", value: 0 }]));
    a.eq(chartPoints(R(["2026-01-01", null])).length, 0); a.eq(chartPoints(null).length, 0); a.eq(chartPoints([]).length, 0);
    a.eq(json(macroData("line", p).slice(0, 3)), json([{ time: "2026-02-01", value: 1, color: "rgba(0,0,0,0)" }, { time: "2026-03-01" }, { time: "2026-04-01", value: 2 }]));
    a.ok(Object.keys(macroData("zero", p)[0]).join().includes("bottomLineColor"));
    a.eq(lonePoints(p).map(x => x.time).join(), "2026-02-01,2026-07-01", "nothing drawn on either side"); a.eq(lonePoints([{ time: "2026-01-01", value: 1 }]).length, 1, "a single value"); a.eq(lonePoints(Array.from({ length: DOTS_MAX + 1 }, (_, i) => ({ time: addDays("2020-01-01", i), value: 1, gap: true }))).length, 0, "not on a long line"); a.eq(lonePoints(chartPoints(R(["2026-01-01", 1], ["2026-02-01", 2]))).length, 0);
    const all = monthly("2010-01", Array(200).fill(1)); a.eq(cutRange(all, "max").length, 200); a.eq(cutRange(all, "1y").length, 13); a.eq(cutRange(all, "5y").length, 61); a.eq(cutRange(all, "10y").length, 121); a.eq(cutRange([], "1y").length, 0); a.eq(cutRange(null, "1y").length, 0);
    a.eq(cutRange([...all, { date: "2026-09-01", value: null }], "1y")[0].date, cutRange(all, "1y")[0].date, "from the last value");
    a.eq(MACRO_RANGES.map(r => r.id).join(), MACRO_RANGE_IDS.join());
  });

  t.test("item 25 the sections' words: value, units, date, the step in percentage points, what is missing and why; loading, failed and unknown", a => {
    const C = id => MACRO_CHARTS.find(c => c.id === id), E = rows => ({ rows, status: "ok" });
    let m = chartModel(C("spread"), E(R(["2026-11-23", 0.29], ["2026-11-24", 0.28])), "5y");
    a.eq(json([m.value, m.date, m.change, m.changeTip, m.note]), '["0.28 pp","Nov 24, 2026","-0.01 pp","From 0.29 pp (Nov 23, 2026)",""]'); a.eq(m.aria, "10Y–2Y spread: 0.28 pp (Nov 24, 2026); from Nov 23, 2026, low 0.28 pp, high 0.29 pp");
    m = chartModel(C("spread"), E(R(["2026-11-23", -0.004], ["2026-11-24", -0.3])), "5y"); a.eq(json([m.value, m.note]), '["-0.30 pp","Inverted: the 2-year yields more than the 10-year."]'); a.eq(m.changeTip, "From 0.00 pp (Nov 23, 2026)");
    a.eq(chartModel(C("spread"), E(R(["2026-11-24", -0.004])), "5y").note, "", "0.00 is not inverted"); a.eq(chartModel(C("spread"), E(R(["2026-11-24", -0.004])), "5y").change, "", "no value before it");
    const v = Array.from({ length: 25 }, (_, i) => 300 + i); v[12] = null;
    m = chartModel(C("cpi"), E(monthly("2024-10", v)), "5y"); a.eq(json([m.value, m.date, m.note]), '["3.9%","Sep 2026","Oct 2026 has no year-over-year figure: FRED has no value for Oct 2025."]');
    m = chartModel(C("cpi"), E(monthly("2024-10", v.map(x => x ?? 312))), "5y"); a.eq(json([m.date, m.note]), '["Oct 2026",""]');
    a.eq(chartModel(C("cpi"), E(monthly("2026-01", [1, 2])), "5y").note, "FRED has no values for it.", "too short for a year over year");
    m = chartModel(C("unrate"), E(monthly("2026-09", [4.2, 4.1])), "5y"); a.eq(json([m.value, m.date, m.change]), '["4.1%","Oct 2026","-0.1 pp"]');
    a.eq(json([chartModel(C("ff"), null, "5y").note, chartModel(C("ff"), { status: "failed" }, "5y").note, chartModel(C("ff"), { status: "nodata" }, "5y").note]), '["Loading…","Not available right now; tries again in a minute.","FRED has no such series."]');
    a.eq(chartModel(C("ff"), { status: "failed", rows: R(["2026-11-23", 3.88]) }, "5y").value, "3.88%", "what is held stays");
    a.eq(json([figure(4.9), figure(-0.004), figure(-1.256), figure(null), figure(NaN), figure(3.14159, 1)]), '["4.90","0.00","-1.26","—","—","3.1"]'); a.eq(json([stepText(0.02, 2), stepText(-0.02, 2), stepText(0.001, 2)]), '["+0.02 pp","-0.02 pp","0.00 pp"]');
    a.eq(json([stateOf(null), stateOf({ status: null }), stateOf({ status: "failed" }), stateOf({ status: "failed", rows: [] })]), '["loading","loading","failed","ok"]');
  });

  t.test("item 25 the curve's words: the three dates, every maturity's values, which are missing; the table and the lines from one model", a => {
    const rows = i => business("2025-06-02", "2026-11-23", d => i + (d >= "2026-10-24" ? 0.5 : 0));
    const entries = new Map(CURVE.map(([id], i) => [id, { rows: rows(i), status: "ok" }]));
    let m = curveView(entries); a.eq(json([m.status, m.date, m.note]), '["ok","Nov 23, 2026",""]'); a.eq(m.legend.map(l => `${l.label} ${l.text}`).join("|"), "Latest Nov 23, 2026|1M ago Oct 23, 2026|1Y ago Nov 21, 2025");
    a.eq(json(m.rows[6]), json({ id: "DGS10", label: "10Y", words: "10 years", now: "6.50", m1: "6.00", y1: "6.00" })); a.eq(json(m.lines.now), json([0, 1, 2, 3, 4, 5, 6, 7].map(x => x + 0.5))); a.eq(m.labels.length, 8);
    a.eq(m.aria, "Treasury yield curve on Nov 23, 2026: 2 years 4.50%, 10 years 6.50%, against Oct 23, 2026 and Nov 21, 2025");
    entries.set("DGS3MO", { status: "failed" }); m = curveView(entries); a.eq(m.note, "No 3M yield right now; tries again in a minute."); a.eq(json([m.rows[1].now, m.lines.now[1]]), '["—",null]');
    entries.delete("DGS30"); m = curveView(entries); a.eq(m.status, "ok", "the ones that are here"); a.eq(m.rows[7].now, "—");
    a.eq(curveView(new Map()).note, "Loading…"); a.eq(curveView(new Map(CURVE.map(([id]) => [id, { status: "failed" }]))).status, "failed");
  });

  t.test("item 25 the round: one series at a time in order; a failure is due again a minute later, what is held not before six hours, an unknown series six hours later; all failed is said once", a => {
    const E = new Map(), fresh = new Set(), next = now => nextAsk(["A", "B", "C"], id => E.get(id) || null, id => fresh.has(id), now);
    a.eq(json(next(1000)), '{"id":"A","wake":1000}');
    E.set("A", { tried: 1000, inflight: true }); a.eq(next(1000).id, "B", "one in flight is not asked again");
    E.set("A", { tried: 1000, at: 1000, status: "ok" }); fresh.add("A"); E.set("B", { tried: 2000, status: "failed" }); E.set("C", { tried: 3000, status: "nodata" });
    a.eq(json(next(4000)), json({ id: null, wake: 2000 + RETRY_MS })); a.eq(next(2000 + RETRY_MS).id, "B");
    E.set("B", { tried: 5000, at: 5000, status: "ok" }); fresh.add("B"); a.eq(next(9000).wake, 1000 + HOLD_MS); a.eq(next(1000 + HOLD_MS).id, "A", "due, whatever the store says");
    fresh.clear(); a.eq(next(1000 + HOLD_MS - 5).id, "A", "not held any more (dropped from memory)");
    E.set("A", { tried: 1000 + HOLD_MS, status: "ok", at: 1000 }); a.eq(nextAsk(["A"], () => E.get("A"), () => false, 1000 + HOLD_MS + 10).wake, 1000 + HOLD_MS + RETRY_MS, "never twice within a minute");
    a.eq(next(4000 + HOLD_MS).id != null, true);
    // in an outage the few requests go round: the one asked longest ago
    E.set("A", { tried: 3000, status: "failed" }); E.set("B", { tried: 2000, status: "failed" }); E.set("C", { tried: 2500, status: "failed" }); a.eq(next(3000 + RETRY_MS).id, "B"); E.set("B", { tried: 3000 + RETRY_MS, status: "failed" }); a.eq(next(3000 + RETRY_MS).id, "C"); E.delete("A"); a.eq(next(3000 + RETRY_MS).id, "A", "never asked: first");
    const all = s => new Map(MACRO_IDS.map(id => [id, { status: s }])); a.ok(noneHere(all("failed"))); a.ok(!noneHere(all(null))); const one = all("failed"); one.set("DFF", { status: "failed", rows: [] }); a.ok(!noneHere(one), "one is here");
    const few = n => new Map(MACRO_IDS.slice(0, n).map(id => [id, { status: "failed" }])); a.ok(!noneHere(few(FAIL_MAX - 1))); a.ok(noneHere(few(FAIL_MAX)), "the round has ended with nothing");
    a.eq(MACRO_IDS.join(), "DGS1MO,DGS3MO,DGS6MO,DGS1,DGS2,DGS5,DGS10,DGS30,T10Y2Y,DFF,CPIAUCSL,UNRATE", "the plan's series"); a.ok(GAP_MS > 0 && FAIL_MAX >= 1);
    a.eq(PREF_DEFAULTS.macroRange, "5y"); a.eq(normPrefs({ macroRange: "9y" }).macroRange, "5y"); a.eq(withPref(null, "macroRange", "max").macroRange, "max"); a.eq(defaultDoc().settings.macroRange, "5y");
  });

  t.test("item 25 the chart view: a FRED series is a line on its own scale: no volume, no relative strength, no compare, no percent or indexed scale, no total return, each back with the next symbol; a value below zero included", a => {
    const raf = frames(), f = fakeLwc({ raf }), host = () => ({ hidden: true, dataset: {} });
    const rows = business("2026-06-01", "2026-11-23", (d, i) => Math.round((0.5 - i * 0.01) * 100) / 100), res = result(rows, view("T10Y2Y")).result[0];
    const bars = n => Array.from({ length: n }, (_, i) => { const c = 100 + i; return { time: addDays("2026-06-01", i), open: c - 1, high: c + 1, low: c - 2, close: c, volume: 1000, ts: 1780000000 + i * 86400, af: 0.9 }; });
    const M = model({ symbol: "SPY", candles: bars(120), meta: { symbol: "SPY", chartPreviousClose: 99 }, interval: "1d", type: "candles", scalePct: true, scaleLog: false, totalReturn: true,
                      ind: { vol: true, sma20: true, rsi: true, rs: true, events: true, earnings: true, news: true, levels: true, targets: true } });
    const v = createChartView({ hosts: { main: {}, rsi: host(), macd: host(), rs: host(), col: { dataset: {} } }, model: M, lwc: f.lwc, raf, palette: () => pal() });
    v.setData({ prec: 2 }); v.setCompares([{ sym: "QQQ", ci: 0, bars: bars(120), interval: "1d", asOf: 1 }]); v.setRsBenchmark({ sym: "QQQ", raw: bars(120), interval: "1d" }); raf.flush();
    a.eq(json([v.drawnType(), v.scaleInfo().mode, v.shownIndicators().vol, v.hasPane("rs"), v.compareInfo()[0].drawn, v.totalReturnInfo().shown]), '["candles","pct",true,true,true,true]');
    const main = f.charts[0], mode = () => main.priceScale("right").options.mode, sma = () => paneSeries(main, 0).filter(s => s.kind === "Line" && s.options.color === pal().ind.sma20 && s.options.lineWidth !== 2).at(-1);   // item 41 part 2: the main pane's
    a.eq(mode(), 2); a.eq(sma().options.visible, false, "an overlay is not drawn in percent");
    // the FRED series
    M.symbol = "FRED:T10Y2Y"; M.candles = parseCandles(res, "1d"); M.meta = res.meta; v.setData({ prec: 2 }); raf.flush();
    a.eq(json([v.drawnType(), v.scaleInfo().mode, v.shownIndicators().vol, v.hasPane("rs"), v.hasPane("rsi"), v.compareInfo()[0].drawn, v.totalReturnInfo().shown]), '["line","normal",false,false,true,false,false]');
    a.eq(mode(), 0); a.ok(sma().options.visible !== false, "the averages are drawn"); a.ok(v.values("sma20").some(x => x != null && x < 0), "below zero too");
    a.eq(main.series.find(s => s.kind === "Histogram").data.length, 0, "no volume bars");
    M.scalePct = false; M.scaleIdx = true; v.applyScaleMode(); a.eq(mode(), 0, "nor indexed"); M.scaleIdx = false; M.scaleLog = true; v.applyScaleMode(); a.eq(mode(), 1, "a log scale is its own choice"); M.scaleLog = false; M.scalePct = true;
    M.fredLog = true; v.applyScaleMode(); a.eq(mode(), 1, "Log beside the percent it hides"); M.fredLog = false; v.applyScaleMode(); a.eq(mode(), 0); M.fredLog = true; v.applyScaleMode();
    M.totalReturn = false; a.eq(v.applyTotalReturn(), false); M.totalReturn = true; a.eq(v.applyTotalReturn(), false, "no total return either way");
    v.syncIndicators(); a.ok(!v.hasPane("rs"), "the Indicators menu does not bring it");
    v.tickBars([{ ...M.candles[M.candles.length - 1] }]); a.eq(main.series.find(s => s.kind === "Histogram").data.length, 0);
    v.setType("hollow"); a.eq(v.drawnType(), "line"); v.setType("area"); a.eq(v.drawnType(), "area");
    // and back
    M.symbol = "SPY"; M.type = "candles"; M.candles = bars(120); M.meta = { symbol: "SPY", chartPreviousClose: 99 }; v.setData({ prec: 2 }); raf.flush();
    a.eq(json([v.drawnType(), v.scaleInfo().mode, v.shownIndicators().vol, v.hasPane("rs"), v.compareInfo()[0].drawn, v.totalReturnInfo().shown]), '["candles","pct",true,true,true,true]'); a.eq(mode(), 2); a.eq(sma().options.visible, false);
    v.dispose();
  });

  t.test("item 25 fix round 1: a FRED series' (and a ratio's) columns and their last-price label rise or fall against the value before, whatever the candles' basis; a price's by its own open again", a => {
    const raf = frames(), f = fakeLwc({ raf }), host = () => ({ hidden: true, dataset: {} }), p = pal();
    const res = result(R(["2026-11-18", 0.1], ["2026-11-19", 0.3], ["2026-11-20", -0.2], ["2026-11-23", -0.1], ["2026-11-24", -0.4]), view("T10Y2Y")).result[0];
    const M = model({ symbol: "FRED:T10Y2Y", candles: parseCandles(res, "1d"), meta: res.meta, interval: "1d", type: "columns", ind: { vol: false, sma20: false }, prefs: {} });
    const v = createChartView({ hosts: { main: {}, rsi: host(), macd: host(), rs: host(), col: { dataset: {} } }, model: M, lwc: f.lwc, raf, palette: () => p });
    v.setData({ prec: 2 }); raf.flush();
    const main = () => f.charts[0].series.filter(s => s.kind === "Histogram").find(s => s.data.length && s.data[0].color), cols = () => main().data.map(x => x.color === p.histUp ? "u" : x.color === p.histDn ? "d" : x.color).join(""), label = () => main().options.priceLineColor;
    a.eq(cols(), "uudud", "the first has none before it"); a.eq(label(), p.down);
    v.tickBars(mergeLive(M.candles, [{ ...M.candles[4], close: 0, open: 0, high: 0, low: 0 }])); a.eq(cols(), "uuduu", "a tick too"); a.eq(label(), p.up);
    // a ratio's bars are the same; a price's follow the setting
    const px = (sym, meta) => { M.symbol = sym; M.meta = { symbol: sym, chartPreviousClose: 1, ...meta }; };
    const one = [5, 4, 6, 3].map((c, i) => ({ time: addDays("2026-11-16", i), open: c, high: c, low: c, close: c, volume: 0, ts: 1794000000 + i * 86400 }));
    px("AAPL/SPY"); M.candles = one; v.setData({ prec: 2 }); raf.flush(); a.eq(cols(), "udud");
    px("AAPL"); M.candles = [[4, 5], [6, 4], [3, 6], [6, 7]].map(([o, c], i) => ({ ...one[i], open: o, close: c })); v.setData({ prec: 2 }); raf.flush(); a.eq(cols(), "uduu"); a.eq(label(), p.up);
    M.prefs = { candleBasis: "prev" }; v.applyLook(["candleBasis"]); raf.flush(); a.eq(cols(), "uduu"); M.candles = M.candles.map((b, i) => i === 3 ? { ...b, close: 5, open: 4 } : b); v.setData({ prec: 2 }); raf.flush(); a.eq(cols(), "udud"); M.prefs = {}; v.dispose();
  });

  t.test("item 25 the small charts: made at the first points, the theme's colours in every theme and scheme, gaps, dots, recoloured in place; the curve by maturity with three lines told apart by dash as well", a => {
    const raf = frames(), f = fakeLwc({ raf }), given = [];       // given: the options as they are (the fake keeps a copy without functions)
    const lwc = { ...f.lwc, createChart: (el, o) => { given.push(o); return f.lwc.createChart(el, o); } };
    let p = pal("dark", "green-red");
    const c = createMacroChart({}, { kind: "zero", lwc, raf, palette: () => p, fmt: v => v.toFixed(1) + "%", day: d => "on " + d });
    c.setData([]); a.eq(f.charts.length, 0, "nothing to draw"); c.fit(); c.applyTheme();
    const pts = chartPoints(R(["2026-01-01", 1], ["2026-02-01", null], ["2026-03-01", -1], ["2026-04-01", -2]));
    c.setData(pts); const ch = f.charts[0]; a.eq(ch.series.map(s => s.kind).join(), "Baseline,Line"); a.eq(ch.series[0].data.length, 4); a.eq(ch.series[1].data.length, 1, "the lone value");
    a.eq(ch.options.handleScroll, false); a.eq(ch.options.layout.attributionLogo, false); a.eq(ch.options.crosshair.mode, 1, "snaps to the values"); a.eq(given[0].localization.timeFormatter("2026-03-01"), "on 2026-03-01"); a.eq(macroSeriesSpec("zero", p, v => v.toFixed(1) + "%").options.priceFormat.formatter(2), "2.0%");
    a.eq(ch.fits, 0, "never synchronously"); raf.flush(); raf.flush(); a.eq(ch.fits, 1);
    p = pal("light", "blue-orange"); c.applyTheme(); a.eq(ch.series[0].options.topLineColor, p.line); a.eq(ch.series[0].options.bottomLineColor, p.down); a.eq(ch.series[1].options.color, p.line); a.eq(ch.options.layout.background.color, p.bg);
    const n = ch.applied.length; c.applyTheme(); a.eq(ch.applied.length, n, "the same palette: nothing"); c.dispose(); a.ok(ch.removed && c.chart === null);
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS){
      const t2 = pal(th, sc), line = macroSeriesSpec("line", t2, String).options, z = macroSeriesSpec("zero", t2, String).options, cs = curveSeriesSpecs(t2, f.lwc);
      a.eq(line.color, t2.line); a.ok(z.topLineColor === t2.line && z.bottomLineColor === t2.down && z.baseValue.price === 0);
      a.ok(new Set([cs.now.color, cs.m1.color, cs.y1.color]).size === 3, `${th} ${sc}: three colours`); a.eq(json([cs.now.lineStyle ?? 0, cs.m1.lineStyle, cs.y1.lineStyle]), "[0,2,1]", "and three dashes");
    }
    const k = createCurveChart({}, { lwc, raf, palette: () => p }); k.setData([], null); a.eq(k.chart, null);
    const labels = CURVE.map(x => x[1]), now = [4.2, null, 4.4, 4.5, 4.6, 4.7, 4.9, 5.2];
    k.setData(labels, { now, m1: now.map(x => x && x - 0.1), y1: now.map(() => null) });
    const kc = f.charts[1]; a.eq(kc.series.length, 6, "three lines and their dots"); a.eq(Object.keys(k.series).join(), CURVE_LINES.join());
    a.eq(k.series.now.data.length, 8, "a place for every maturity"); a.eq(k.series.now.data[1].value, undefined); a.eq(k.series.now.data[0].color, "rgba(0,0,0,0)", "the line stops at the gap"); a.eq(k.dots.now.data.length, 7); a.eq(k.dots.y1.data.length, 0);
    const days = k.series.now.data.map(x => x.time); a.eq(json(days), json([...days].sort())); a.eq(new Set(days.map(d => d.slice(0, 7))).size, 1, "days of one month: ticks of one weight");
    const tick = given[1].timeScale.tickMarkFormatter; a.eq(days.map(d => tick(d)).join(), labels.join()); a.eq(tick({ year: 2001, month: 1, day: 14 }), "10Y", "4.2 hands the day over as an object"); a.eq(given[1].localization.timeFormatter(days[7]), "30Y"); a.eq(tick("2001-01-30"), "");
    p = pal("gold", "mono"); k.applyTheme(); a.eq(k.series.now.options.color, p.line); a.eq(k.dots.y1.options.color, p.level); k.dispose(); a.eq(k.chart, null);
  });

  t.test("item 25 the page: the swatches repeat the lines' colours and dashes, hidden means hidden, every series button is 24 px (40 under a finger)", a => {
    for(const rule of [".mc-sw{", '.mc-sw[data-l="m1"]{border-top-color:var(--cmp-4); border-top-style:dashed}', '.mc-sw[data-l="y1"]{border-top-color:var(--level-line); border-top-style:dotted}', ".mc-tab [hidden]{display:none !important}"]) a.ok(APP_CSS.includes(rule), rule);
    a.ok(/\.mc-open\{min-height:24px; min-width:24px/.test(APP_CSS)); a.ok(/pointer: coarse[\s\S]*\.mc-open\{min-height:40px; min-width:40px\}/.test(APP_CSS));
    a.ok(/\.iv-btn\.dis, \.rg-btn\.dis\{opacity/.test(APP_CSS));
  });
}
