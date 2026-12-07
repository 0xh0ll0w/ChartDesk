/* Item 20: compare mode, ratio and relative strength. The pure model (js/compare-model.js), the
   saved view fields (js/userdata.js) and the chart view's compare lines and RS pane (js/chart.js on
   the fake lightweight-charts). Expected values are worked out by hand or by a plain loop here. */
import { parseRatio, isRatio, isChartSymbol, cleanCompares, cleanCompareBase, MAX_COMPARES, stateFromDoc, writeStateToDoc,
         normalizeDoc, defaultDoc, savedView, IND_SPEC } from "../js/userdata.js";
import { alignIndex, indexAtOrBefore, alignCloses, firstValueIdx, pctFrom, pctText, ratioBars, ratioAnswer, weakerCache,
         legPrevClose, quoteApplies, barSpan, rsModel, rsBaseIdx, rsRebased, sectorEtf, SECTOR_ETF, normCompare, compareRefusal,
         RS_AVG, cacheTrim, shareClassLike, shareClassSymbol, CMP_CACHE_MAX } from "../js/compare-model.js";
import { parseCandles, mergeLive } from "../js/candles.js";
import { createChartView, drawnType, compareSeriesOptions, PANE_KEYS, IND_DEFS } from "../js/chart.js";
import { paneOf, paneSeries, fakeLwc, frames, model } from "./chart.test.js";
import { pal, useCssTokens } from "./css-tokens.js";

const DAY = 86400;
const isoDay = d => new Date(d * 1000).toISOString().slice(0, 10);
/** `n` daily bars from 2026-01-05 (a Monday): weekdays only unless `all` (every calendar day).
    close(i, d): bar i, calendar day d after the start. */
function dailyBars(n, close, { all = false, start = Date.UTC(2026, 0, 5) / 1000, hour = 14.5 } = {}){
  const out = [];
  for(let d = 0; out.length < n; d++){
    const t0 = start + d * DAY, dow = new Date(t0 * 1000).getUTCDay();
    if(!all && (dow === 0 || dow === 6)) continue;
    const c = close(out.length, d);
    out.push({ time: isoDay(t0), open: c, high: c, low: c, close: c, volume: 100, ts: t0 + hour * 3600 });
  }
  return out;
}
/** The weekday bar after `b` (its date and ts moved on). */
function nextBar(b, close){
  let ts = b.ts + DAY;
  while([0, 6].includes(new Date(ts * 1000).getUTCDay())) ts += DAY;
  return { ...b, time: isoDay(ts), ts, open: close, high: close, low: close, close };
}
/** Intraday bars every `step` s from `from` (epoch), `n` of them; time = ts shifted by `off`. */
function intraBars(from, n, step, close, off = 0){
  const out = [];
  for(let i = 0; i < n; i++){ const ts = from + i * step, c = close(i); out.push({ time: ts + off, open: c, high: c, low: c, close: c, volume: 1, ts }); }
  return out;
}

export default function(t){
  t.test("item 20 symbols: a ratio A/B is a chart symbol (upper case, spaces allowed, two different symbols); compares cleaned, at most 4", a => {
    a.eq(parseRatio("aapl/spy").symbol, "AAPL/SPY");
    a.eq(parseRatio(" BRK-B / ^GSPC ").symbol, "BRK-B/^GSPC");
    a.eq(parseRatio("GC=F/EURUSD=X").den, "EURUSD=X");
    for(const bad of ["AAPL", "AAPL/", "/SPY", "A/B/C", "AAPL/AAPL", "AAPL/S PY", "AA<b>/SPY", null, 5]) a.eq(parseRatio(bad), null, String(bad));
    a.ok(isRatio("AAPL/SPY") && !isRatio("AAPL"));
    a.ok(isChartSymbol("AAPL") && isChartSymbol("AAPL/SPY") && !isChartSymbol("AAPL/") && !isChartSymbol(""));
    a.eq(JSON.stringify(cleanCompares(["spy", "QQQ", "SPY", "bad sym", "aapl/spy", "XLK", "DIA", "IWM"])), JSON.stringify(["SPY", "QQQ", "AAPL/SPY", "XLK"]));
    a.eq(MAX_COMPARES, 4);
    a.eq(JSON.stringify(cleanCompareBase({ type: "bars", scalePct: false, scaleLog: true })), JSON.stringify({ type: "bars", scalePct: false, scaleLog: true, scaleIdx: false }));
    a.eq(JSON.stringify(cleanCompareBase({ type: "nope", scalePct: true, scaleLog: true })), JSON.stringify({ type: "candles", scalePct: false, scaleLog: true, scaleIdx: false }), "log wins over %");
    // item 38: an indexed scale, every chart type
    a.eq(JSON.stringify(cleanCompareBase({ type: "ha", scaleIdx: true })), JSON.stringify({ type: "ha", scalePct: false, scaleLog: false, scaleIdx: true }));
    a.eq(cleanCompareBase({ type: "hlc", scaleIdx: true, scalePct: true }).scaleIdx, false, "one mode at most");
    a.eq(cleanCompareBase(null), null);
    a.eq(normCompare(" qqq "), "QQQ"); a.eq(normCompare("x y"), null);
    a.eq(compareRefusal("aapl", [], "AAPL"), "AAPL is the chart's own symbol");
    a.eq(compareRefusal("SPY", ["SPY"], "AAPL"), "SPY is already compared");
    a.eq(compareRefusal("DIA", ["SPY", "QQQ", "IWM", "XLK"], "AAPL"), "Up to 4 symbols can be compared");
    a.eq(compareRefusal("QQQ", ["SPY"], "AAPL"), "");
  });

  t.test("item 20 userdata: view.compares / compareBase and a ratio view.symbol round trip; the RS toggle and pane height exist", a => {
    const d = normalizeDoc(defaultDoc());
    a.eq(JSON.stringify(d.view.compares), "[]"); a.eq(d.view.compareBase, null); a.eq(d.view.paneHeights.rs, 118);
    a.ok(IND_SPEC.some(x => x[0] === "rs" && x[4] === false), "rs off by default");
    const st = { ...stateFromDoc(d), symbol: "AAPL/SPY", compares: ["SPY", "QQQ"], compareBase: { type: "candles", scalePct: false, scaleLog: false },
                 type: "line", scalePct: true, loadSeq: 1, loadedSeq: 1, shownView: null };
    writeStateToDoc(d, st, ["view"]);
    a.eq(d.view.symbol, "AAPL/SPY"); a.eq(JSON.stringify(d.view.compares), JSON.stringify(["SPY", "QQQ"]));
    a.eq(d.view.compareBase.type, "candles");
    const back = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(d))));
    a.eq(back.symbol, "AAPL/SPY"); a.eq(back.compares.join(","), "SPY,QQQ"); a.eq(back.compareBase.type, "candles");
    a.eq(back.scalePct, true); a.eq(back.type, "line"); a.eq(back.ind.rs, false);
    // no compares: no base kept
    writeStateToDoc(d, { ...st, compares: [] }, ["view"]);
    a.eq(d.view.compareBase, null);
    // a broken symbol falls back; a state without the field leaves the document's
    a.eq(stateFromDoc(normalizeDoc({ view: { symbol: "AAPL/AAPL" } })).symbol, "SPY");
    const d2 = normalizeDoc({ view: { compares: ["DIA"] } });
    writeStateToDoc(d2, { symbol: "AAPL", interval: "1d", range: "1y", type: "candles" }, ["view"]);
    a.eq(d2.view.compares.join(","), "DIA");
    // item 45's saved view takes a ratio on screen like any symbol
    a.eq(savedView({ symbol: "MSFT", interval: "1d", range: "1y", loadSeq: 3, loadedSeq: 2,
                     shownView: { symbol: "AAPL/SPY", interval: "1d", range: "1y" } }).symbol, "AAPL/SPY");
  });

  t.test("item 20 alignment: daily by date label (crypto every day vs equity weekdays, both ways), intraday by instant; forward-filled, null before the first bar", a => {
    const eq = dailyBars(15, i => 100 + i);                   // 15 weekdays: the same three weeks
    const cr = dailyBars(21, (i, d) => 1000 + d, { all: true, hour: 0 });   // 21 days, value = day number
    // equity on the main timeline: each weekday takes crypto's same date
    const onEq = alignCloses(eq, cr, false);
    eq.forEach((b, i) => a.eq(onEq[i], 1000 + (Date.parse(b.time) / 1000 - Date.UTC(2026, 0, 5) / 1000) / DAY, b.time));
    // crypto on the main timeline: a weekend repeats Friday's equity close
    const onCr = alignCloses(cr, eq, false);
    const sat = cr.findIndex(b => b.time === "2026-01-10"), sun = sat + 1, fri = sat - 1;
    a.eq(onCr[sat], onCr[fri]); a.eq(onCr[sun], onCr[fri]); a.eq(onCr[sun + 1], 105, "Monday Jan 12 = 6th weekday");
    // a compare that starts later: null before its first bar
    const late = eq.slice(5);
    const idx = alignIndex(eq, late, false);
    a.eq(idx[4], -1); a.eq(idx[5], 0); a.eq(alignCloses(eq, late, false)[4], null);
    // binary search agrees with the two-pointer walk everywhere
    for(let i = 0; i < cr.length; i++) a.eq(indexAtOrBefore(eq, cr[i], false), alignIndex(cr, eq, false)[i], "bsearch " + i);
    // intraday: BTC every 5 min round the clock, an equity's session 14:30-21:00 UTC; times are
    // shifted by different offsets (alignment uses ts, never the shifted time)
    const day0 = Date.UTC(2026, 0, 6) / 1000;
    const btc = intraBars(day0, 288 * 2, 300, i => i, 0);
    const spy = [...intraBars(day0 + 14.5 * 3600, 78, 300, i => 500 + i, -5 * 3600), ...intraBars(day0 + DAY + 14.5 * 3600, 78, 300, i => 600 + i, -5 * 3600)];
    const v = alignCloses(btc, spy, true);
    a.eq(v[0], null, "before the first session"); a.eq(v[174], 500, "14:30 bar"); a.eq(v[175], 501);
    a.eq(v[251], 577, "the session's last bar"); a.eq(v[260], 577, "after the close: forward-filled overnight");
    a.eq(v[288 + 174], 600, "the next day's open");
    const w = alignCloses(spy, btc, true);
    a.eq(w[0], 174); a.eq(w[78], 288 + 174);
    a.eq(barSpan("5m"), 300); a.eq(barSpan("60m"), 3600); a.eq(barSpan("1d"), DAY); a.eq(barSpan("1wk"), 7 * DAY);
  });

  t.test("item 20 percent: from the first value at or after the left edge rounded down (the bar the edge cuts), as the percent scale reads it", a => {
    const vals = [null, null, 100, 110, 99, 120];
    a.eq(firstValueIdx(vals, 0), 2); a.eq(firstValueIdx(vals, 2.7), 2, "the cut bar counts"); a.eq(firstValueIdx(vals, 3.01), 3);
    a.eq(firstValueIdx(vals, -40), 2); a.eq(firstValueIdx([null], 0), -1);
    a.near(pctFrom(vals, 0, 5), 20, 1e-12); a.near(pctFrom(vals, 3.2, 5), (120 / 110 - 1) * 100, 1e-12);
    a.near(pctFrom(vals, 3, 4), -10, 1e-12);
    a.eq(pctFrom(vals, 0, 1), null, "before the base"); a.eq(pctFrom(null, 0, 1), null);
    a.eq(pctText(3.2149), "+3.21%"); a.eq(pctText(-0.004), "0.00%"); a.eq(pctText(-12.5), "-12.50%"); a.eq(pctText(null), "—");
  });

  t.test("item 20 ratio: closes divided on the numerator's timeline, factors divided, the answer's meta and errors", a => {
    const num = dailyBars(10, i => 200 + i * 2), den = dailyBars(10, i => 400 + i).slice(2);
    num[9].af = 1.02; den[7].af = 1.01;                    // the last bars' dividend factors
    num[3].ext = "post";
    const r = ratioBars(num, den, false);
    a.eq(r.length, 8, "num bars before den's first are left out");
    a.eq(r[0].time, num[2].time); a.near(r[0].close, 204 / 402, 1e-15);
    a.ok(r[0].open === r[0].close && r[0].high === r[0].close && r[0].low === r[0].close && r[0].volume === 0, "closes only");
    a.eq(r[1].ext, "post");
    a.near(r[7].af, 1.02 / 1.01, 1e-15); a.eq(r[6].af, undefined, "no factor where both are 1");
    // the answer from two legs (Yahoo's shape) and parseCandles taking its parsed bars
    const leg = (sym, closes, extra = {}) => ({ data: { chart: { result: [{ meta: { symbol: sym, gmtoffset: -18000, exchangeTimezoneName: "America/New_York",
        regularMarketPrice: closes[closes.length - 1], regularMarketTime: 1767900000 + closes.length, chartPreviousClose: closes[0] - 1, currency: "USD",
        regularMarketChangePercent: 7, ...extra },
      timestamp: closes.map((_, i) => 1767623400 + i * DAY), indicators: { quote: [{ open: closes, high: closes, low: closes, close: closes, volume: closes.map(() => 5) }] } }], error: null } } });
    const A = leg("AAPL", [100, 110, 120], { previousClose: 115 }), B = leg("SPY", [50, 50, 60], { previousClose: 55 });
    A.cache = "hit"; A.age = 2; B.cache = "miss"; B.age = 0;
    const ans = ratioAnswer([A, B], { symbol: "AAPL/SPY", interval: "1d", range: "1y" });
    const res = ans.data.chart.result[0];
    a.eq(res.meta.symbol, "AAPL/SPY"); a.eq(res.meta.instrumentType, "RATIO"); a.eq(res.meta.currency, ""); a.eq(res.meta.priceHint, 4);
    a.near(res.meta.regularMarketPrice, 2, 1e-15); a.near(res.meta.previousClose, 115 / 55, 1e-15);
    a.near(res.meta.regularMarketChangePercent, (2 / (115 / 55) - 1) * 100, 1e-12, "the ratio's own day change, not a leg's 7%");
    a.eq(res.meta.regularMarketTime, 1767900003); a.eq(res.meta.exchangeTimezoneName, "America/New_York");
    a.eq(ans.cache, "miss"); a.eq(ans.age, 2);
    const cs = parseCandles(res, "1d");
    a.eq(cs.length, 3); a.near(cs[2].close, 2, 1e-15); a.ok(cs[0] !== res.parsed[0], "copies, not the cached objects");
    // a leg Yahoo has nothing for
    const bad = ratioAnswer([A, { data: { chart: { result: null, error: { description: "No data found, symbol may be delisted" } } } }], { symbol: "AAPL/ZZZZ", interval: "1d" });
    a.eq(bad.data.chart.result, null); a.ok(/ZZZZ: No data found/.test(bad.data.chart.error.description));
    a.eq(weakerCache("hit", "stale"), "stale"); a.eq(weakerCache(null, "hit"), "hit"); a.eq(weakerCache(null, null), null);
    a.eq(legPrevClose({ regularMarketPrice: 110, regularMarketChange: 10 }), 100);
    a.near(legPrevClose({ regularMarketPrice: 110, regularMarketChangePercent: 10 }), 100, 1e-12);
    a.eq(legPrevClose({ chartPreviousClose: 90 }, "1d"), 90); a.eq(legPrevClose({ chartPreviousClose: 90 }, "1y"), null);
  });

  t.test("item 20 last point: a compare's quote applies only when newer than its bars and inside the main symbol's last bar", a => {
    const mainLast = { ts: 1000000, time: "2026-11-20" };
    a.ok(quoteApplies({ price: 5, ts: 1000000 + 3600 }, mainLast, 1000000 + 60, "1d"));
    a.ok(!quoteApplies({ price: 5, ts: 1000000 + 30 }, mainLast, 1000000 + 60, "1d"), "older than the bars");
    a.ok(!quoteApplies({ price: 5, ts: 1000000 + DAY + 1 }, mainLast, null, "1d"), "a later day (crypto's Saturday on an equity's Friday)");
    a.ok(!quoteApplies({ price: 5, ts: 999999 }, mainLast, null, "5m"), "before the bar");
    a.ok(quoteApplies({ price: 5, ts: 1000299 }, mainLast, null, "5m")); a.ok(!quoteApplies({ price: 5, ts: 1000300 }, mainLast, null, "5m"));
    a.ok(!quoteApplies({ price: 0, ts: 1000100 }, mainLast, null, "5m"), "no price"); a.ok(!quoteApplies(null, mainLast, null, "5m"));
  });

  t.test("item 20 relative strength: symbol / benchmark per bar, its n-bar average, rebased to 100 at the first bar in view", a => {
    const main = dailyBars(14, i => 10 + i), bench = dailyBars(14, i => 5 + (i % 3)).slice(1);
    const m = rsModel(main, bench, false, 3);
    a.eq(m.ratio[0], null, "no benchmark yet");
    for(let i = 1; i < main.length; i++) a.near(m.ratio[i], main[i].close / bench[i - 1].close, 1e-15, "ratio " + i);
    a.eq(m.avg[2], null); a.near(m.avg[3], (m.ratio[1] + m.ratio[2] + m.ratio[3]) / 3, 1e-12);
    for(let i = 4; i < main.length; i++) a.near(m.avg[i], (m.ratio[i - 2] + m.ratio[i - 1] + m.ratio[i]) / 3, 1e-12, "avg " + i);
    a.eq(rsBaseIdx(m.ratio, 0), 1); a.eq(rsBaseIdx(m.ratio, 5.6), 5); a.eq(rsBaseIdx(m.ratio, 99), 1, "nothing in view: the first ratio");
    const line = rsRebased(m.ratio, m.ratio, 5), avg = rsRebased(m.avg, m.ratio, 5);
    a.near(line[5], 100, 1e-12); a.near(line[9], m.ratio[9] / m.ratio[5] * 100, 1e-12); a.near(avg[9], m.avg[9] / m.ratio[5] * 100, 1e-12);
    a.eq(line[0], null); a.eq(RS_AVG, 50);
    a.eq(rsModel(main, [], false).ratio[3], null);
  });

  t.test("item 20 sector preset: every Select Sector SPDR is reachable from Yahoo's sector names", a => {
    for(const [s, etf] of [["Technology", "XLK"], ["Financial Services", "XLF"], ["Healthcare", "XLV"], ["Energy", "XLE"],
      ["Consumer Cyclical", "XLY"], ["Consumer Defensive", "XLP"], ["Industrials", "XLI"], ["Basic Materials", "XLB"],
      ["Utilities", "XLU"], ["Real Estate", "XLRE"], ["Communication Services", "XLC"]]) a.eq(sectorEtf(s), etf, s);
    a.eq(sectorEtf("technology"), "XLK"); a.eq(sectorEtf("Shell companies"), null); a.eq(sectorEtf(null), null);
    a.eq(new Set(Object.values(SECTOR_ETF)).size, 11);
  });

  t.test("item 20 chart view: compare lines on the main scale (aligned, whitespace before their first bar), live ticks forward-fill, a newer quote moves the last point, removed with their series", a => {
    useCssTokens();
    const raf = frames(), f = fakeLwc({ raf });
    const cs = dailyBars(40, i => 100 + i);
    const m = model({ candles: cs, meta: { symbol: "AAPL", chartPreviousClose: 99 }, symbol: "AAPL", type: "line", scalePct: true });
    const v = createChartView({ hosts: { main: { id: "main" } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    const spy = dailyBars(40, i => 500 + i * 2).slice(5);
    v.setCompares([{ sym: "SPY", ci: 0, bars: spy, interval: "1d", asOf: 0, last: null }]);       // before the chart exists: kept
    v.setData({ range: "fit" });
    raf.flush();
    const ch = f.charts[0];
    const s = ch.series.find(x => x.options.title === "SPY");
    a.ok(s, "a line series titled SPY"); a.eq(s.kind, "Line"); a.eq(s.options.priceScaleId, "right");
    a.eq(s.options.color, pal().cmp[0]); a.eq(compareSeriesOptions(pal(), 1, "X").color, pal().cmp[1]);
    a.eq(s.data.length, cs.length, "one point per bar"); a.ok(!("value" in s.data[4]) && s.data[5].value === 510, "whitespace before SPY's first bar");
    a.ok(ch.series.indexOf(s) > ch.series.indexOf(ch.series.find(x => x.kind === "Line" && !x.options.title)), "drawn over the main series");
    a.eq(v.compareValues("SPY")[39], 500 + 39 * 2, "the same date");
    // a live tick appends a main bar: SPY's latest bar carries it, update() only
    const sets = s.data, upd = s.updates.length;
    const nb = nextBar(cs[39], 200);
    m.candles.push(nb);
    v.tickBars([nb]);
    a.ok(s.data === sets || s.data.length === cs.length, "no setData"); a.ok(s.updates.length > upd, "update()");
    a.eq(v.compareValues("SPY")[40], 578, "forward-filled from SPY's last bar");
    // a newer quote inside the main's last bar moves only the last point
    v.setCompares([{ sym: "SPY", ci: 0, bars: spy, interval: "1d", asOf: 0, last: { price: 600, ts: nb.ts + 60 } }]);
    a.eq(v.compareValues("SPY")[40], 600); a.eq(v.compareValues("SPY")[39], 578);
    a.eq(s.data[s.data.length - 1].value, 600);
    // another interval's bars are not drawn (they wait for this interval's)
    v.setCompares([{ sym: "SPY", ci: 0, bars: spy, interval: "5m", asOf: 0, last: null }]);
    a.eq(v.compareValues("SPY"), null); a.eq(s.data.length, 0);
    // a type swap keeps the compare over the new main series
    v.setCompares([{ sym: "SPY", ci: 0, bars: spy, interval: "1d", asOf: 0, last: null }, { sym: "QQQ", ci: 1, bars: spy, interval: "1d", asOf: 0, last: null }]);
    m.type = "area"; v.setType();
    const main = ch.series.find(x => x.kind === "Area");
    for(const sym of ["SPY", "QQQ"]){ const x = ch.series.find(y => y.options.title === sym && !y.removed); a.ok(ch.series.indexOf(x) > ch.series.indexOf(main), sym + " over the area"); a.eq(x.data.length, 41); }
    // the chart's own symbol draws nothing; removal removes the series
    v.setCompares([{ sym: "AAPL", ci: 2, bars: spy, interval: "1d", asOf: 0, last: null }]);
    a.eq(v.compareValues("AAPL"), null); a.eq(ch.series.filter(x => x.options.title === "SPY").length, 0, "SPY's series removed");
    v.setCompares([]);
    a.eq(ch.series.filter(x => x.options.title).length, 0);
    v.dispose();
  });

  t.test("item 20 chart view: a ratio symbol draws candles and bars as a line (the chosen type kept); the RS pane rebases at the left edge and follows ticks", a => {
    useCssTokens();
    a.eq(drawnType("candles", "AAPL/SPY"), "line"); a.eq(drawnType("bars", "aapl/spy"), "line"); a.eq(drawnType("area", "AAPL/SPY"), "area");
    a.eq(drawnType("candles", "AAPL"), "candles");
    a.ok(PANE_KEYS.includes("rs") && IND_DEFS.some(d => d.key === "rs" && d.kind === "pane"));
    const raf = frames(), f = fakeLwc({ raf });
    const cs = dailyBars(80, i => 100 + i);
    const m = model({ candles: cs, meta: { symbol: "AAPL/SPY", chartPreviousClose: 1 }, symbol: "AAPL/SPY", type: "candles",
                      ind: { ...model().ind, rs: true } });
    const v = createChartView({ hosts: { main: { id: "main" }, rs: { id: "rs", hidden: true } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    v.setData({ range: "fit" });
    raf.flush();
    a.eq(v.drawnType(), "line", "a ratio is a line"); a.eq(m.type, "candles", "the choice is kept");
    const pane = paneOf(f.charts[0], 1);                                   // item 41 part 2: the chart's pane 1
    a.ok(pane && pane.series.length === 2, "the RS pane exists"); a.eq(v.rsInfo().drawn, false, "no benchmark yet");
    const bench = dailyBars(80, i => 50 + (i % 7));
    v.setRsBenchmark({ sym: "SPY", raw: bench, interval: "1d" });
    const [line, avg] = pane.series;
    const want = rsModel(cs, bench, false, RS_AVG);
    a.eq(line.data.length, 80); a.near(line.data[0].value, 100, 1e-12, "rebased at bar 0 (the whole range in view)");
    a.near(line.data[79].value, want.ratio[79] / want.ratio[0] * 100, 1e-12);
    a.ok(!("value" in avg.data[48]) && avg.data[49].value > 0, "the 50-bar average from bar 49");
    // a pan: the first bar in view becomes 100 (one setData, in the range frame)
    f.charts[0].userRange({ from: 20.4, to: 79 });
    raf.flush();
    a.near(v.values("rs").line[20], 100, 1e-12); a.near(line.data[20].value, 100, 1e-12);
    a.near(v.values("rs").avg[79], want.avg[79] / want.ratio[20] * 100, 1e-12);
    // a tick: the touched points by update()
    const n0 = line.updates.length, nb = nextBar(cs[79], 300);
    m.candles.push(nb); v.tickBars([nb]);
    a.ok(line.updates.length > n0, "update()"); a.eq(line.data.length, 81);
    a.near(line.data[80].value, (300 / bench[79].close) / want.ratio[20] * 100, 1e-9, "forward-filled benchmark");
    // the legend reads the pane's own values at a bar (item 41 part 2: the library's one crosshair is the pane's too)
    a.ok(Math.abs(v.values("rs").line[30] - line.data[30].value) < 1e-9, "RS's value at bar 30 as drawn");
    v.dispose();
  });

  t.test("item 20 fix round 1: the benchmark's bars arriving after the RS pane is laid out leave the main range where it was (fit, a user zoom, RS on at boot, an interval change); the pane holds a point per bar meanwhile", a => {
    useCssTokens();
    const json = o => JSON.stringify(o);
    // 251 bars: more than the fake's 80-bar first-data range, so a pane choosing its own range shows
    const mk = ({ rs = false } = {}) => {
      const raf = frames(), f = fakeLwc({ raf });
      const cs = dailyBars(251, i => 100 + i);
      const m = model({ candles: cs, meta: { symbol: "AAPL", chartPreviousClose: 99 }, symbol: "AAPL", type: "candles", ind: { ...model().ind, rs } });
      const v = createChartView({ hosts: { main: { id: "main" }, rs: { id: "rs", hidden: !rs } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
      v.setData({ range: "fit" }); raf.flush();
      return { raf, f, cs, m, v, range: () => json(f.charts[0].timeScale().getVisibleLogicalRange()) };
    };
    const bench = n => dailyBars(n, i => 50 + (i % 7));
    // (a) fitted, RS turned on (the pane waits for SPY), frames run, then SPY's bars come
    let c = mk();
    a.eq(c.range(), json({ from: 0, to: 254 }), "fitted");
    c.m.ind = { ...c.m.ind, rs: true }; c.v.syncIndicators(); c.raf.flush();
    const pane = paneOf(c.f.charts[0], 1);
    // while waiting: a point per bar; whitespace but for a value at the last bar (4.2 takes a chart's
    // base index from its last value: a whitespace-only pane has base 0 and clamps the range it is
    // given, measured -1..78.6 for 150.4..230), and the line not drawn
    const waiting = (s, n, msg) => { a.eq(s.data.length, n, msg + ": a point per bar"); a.ok(s.data.slice(0, -1).every(p => !("value" in p)), msg + ": whitespace");
      a.ok("value" in s.data[n - 1], msg + ": a value at the last bar (the base index)"); a.eq(s.options.visible, false, msg + ": not drawn"); };
    waiting(pane.series[0], 251, "RS on, SPY not there yet");
    a.ok(!pane.series[1].data.some(p => "value" in p), "the average: whitespace");
    a.eq(c.v.rsInfo().drawn, false);
    c.v.setRsBenchmark({ sym: "SPY", raw: bench(251), interval: "1d" }); c.raf.flush();
    a.eq(c.range(), json({ from: 0, to: 254 }), "the fit kept (was 171..254)"); a.eq(c.v.rsInfo().base, 0, "rebased at bar 0");
    a.ok(pane.series[0].options.visible !== false && pane.series[1].options.visible !== false, "drawn with its values");
    a.eq(json(pane.timeScale().getVisibleLogicalRange()), json({ from: 0, to: 254 }), "the pane on the main range");
    c.v.dispose();
    // (b) a user zoom, then the same steps
    c = mk();
    c.f.charts[0].userRange({ from: 150.4, to: 230 }); c.raf.flush();
    c.m.ind = { ...c.m.ind, rs: true }; c.v.syncIndicators(); c.raf.flush();
    c.v.setRsBenchmark({ sym: "SPY", raw: bench(251), interval: "1d" }); c.raf.flush();
    a.eq(c.range(), json({ from: 150.4, to: 230 }), "the zoom kept"); a.eq(c.v.rsInfo().base, 150);
    // a tick while the pane would wait again (another interval's benchmark): the appended bar gets its point
    c.v.setRsBenchmark({ sym: "SPY", raw: bench(251), interval: "1wk" }); c.raf.flush();
    waiting(paneOf(c.f.charts[0], 1).series[0], 251, "another interval's benchmark");
    const nb = nextBar(c.cs[250], 400); c.m.candles.push(nb); c.v.tickBars([nb]);
    const ln = paneOf(c.f.charts[0], 1).series[0];
    a.eq(ln.data.length, 252, "the appended bar's point"); a.ok("value" in ln.data[251], "the value moved on to the new last bar");
    a.eq(paneOf(c.f.charts[0], 1).series[1].data.length, 252, "the average's too"); a.eq(ln.options.visible, false);
    c.raf.flush(); const r0 = c.range();
    c.v.setRsBenchmark({ sym: "SPY", raw: bench(252), interval: "1d" }); c.raf.flush();
    a.eq(c.range(), r0, "values over the same times: the range stays");
    c.v.dispose();
    // (c) RS saved on: the pane comes with the chart, SPY later
    c = mk({ rs: true });
    waiting(paneOf(c.f.charts[0], 1).series[0], 251, "RS saved on");
    c.v.setRsBenchmark({ sym: "SPY", raw: bench(251), interval: "1d" }); c.raf.flush();
    a.eq(c.range(), json({ from: 0, to: 254 }), "a reload with RS on keeps the fit (was 171..254)");
    // (d) an interval change with RS on: the 1d benchmark no longer fits (null), then the 5m bars
    const intra = (n, k) => intraBars(1794000000, n, 300, i => k + i / 10, -18000);
    c.m.candles = intra(390, 100); c.m.interval = "5m";
    c.v.setData({ range: { from: 300.2, to: 389 } }); c.raf.flush();
    a.eq(c.range(), json({ from: 300.2, to: 389 }), "the new view's range"); waiting(paneOf(c.f.charts[0], 1).series[0], 390, "5m, the 1d benchmark kept out");
    c.v.setRsBenchmark(null); c.raf.flush();
    c.v.setRsBenchmark({ sym: "SPY", raw: intra(390, 50), interval: "5m" }); c.raf.flush();
    a.eq(c.range(), json({ from: 300.2, to: 389 }), "kept (was 310..393)"); a.eq(c.v.rsInfo().base, 300);
    c.v.dispose();
  });

  t.test("item 20 fix round 2: a live tick that re-sends the last bar (refreshLive's shape: mergeLive replaces it, perhaps appends one) moves the compare line and the RS pane (with values and while waiting), as traded and in total return; the fake refuses an older time as 4.2 does", a => {
    useCssTokens();
    // the fake library's update() refuses a time older than the last point (whitespace counts)
    { const f = fakeLwc({ raf: frames() }), s = f.lwc.createChart({ id: "probe" }, {}).addSeries(f.lwc.LineSeries, {});   // item 41: v5's addSeries
      s.setData([{ time: "2026-01-05", value: 1 }, { time: "2026-01-06" }]);
      let msg = ""; try{ s.update({ time: "2026-01-05", value: 2 }); }catch(e){ msg = e.message; }
      a.ok(/Cannot update oldest data/.test(msg), "an older time throws"); s.update({ time: "2026-01-06", value: 3 }); a.eq(s.data[1].value, 3, "the same time replaces"); }
    const N = 60;
    const run = (label, { cmp = false, rs = null, append = false, tr = false }) => {
      const raf = frames(), f = fakeLwc({ raf });
      // in total return the early bars carry a dividend factor (bars on screen != the raw bars)
      const cs = dailyBars(N, i => 100 + i).map((b, i) => tr && i < 20 ? { ...b, af: 0.98 } : b);
      const m = model({ candles: cs, meta: { symbol: "AAPL", chartPreviousClose: 99 }, symbol: "AAPL", type: "line", scalePct: cmp,
                        totalReturn: tr, ind: { ...model().ind, rs: !!rs } });
      const v = createChartView({ hosts: { main: { id: "main" }, rs: { id: "rs", hidden: !rs } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
      const spy = dailyBars(N, i => 500 + i * 2);
      if(cmp) v.setCompares([{ sym: "SPY", ci: 0, bars: spy, interval: "1d", asOf: 0, last: null }]);
      v.setData({ range: "fit" }); raf.flush();
      if(rs === "data") v.setRsBenchmark({ sym: "SPY", raw: spy, interval: "1d" });
      a.eq(v.totalReturnInfo().shown, tr, label + ": total return " + tr);
      const last = cs[N - 1], next = nextBar(last, 300);
      const fresh = append ? [{ ...last, close: 200, high: 200 }, next] : [{ ...last, close: 200, high: 200 }];
      const applied = mergeLive(m.candles, fresh);          // as loader.js refreshLive builds the tick
      let err = null; try{ v.tickBars(applied); }catch(e){ err = e.message; }
      a.eq(err, null, label + ": no throw");
      const n = N + (append ? 1 : 0);
      if(cmp){
        const s = f.charts[0].series.find(x => x.options.title === "SPY");
        a.eq(s.data.length, n, label + ": a compare point per bar"); a.eq(s.data[n - 1].value, spy[N - 1].close, label + ": forward-filled to the new last bar");
        a.eq(v.compareValues("SPY").length, n, label + ": compare values");
      }
      if(rs){
        const [line, avg] = paneOf(f.charts[0], 1).series;
        a.eq(line.data.length, n, label + ": an RS point per bar"); a.eq(avg.data.length, n, label + ": an average point per bar");
        a.ok("value" in line.data[n - 1], label + ": a value at the new last bar");
        if(rs === "data"){
          const want = rsModel(m.candles.map(b => tr ? { ...b, close: b.close * (b.af || 1) } : b), spy, false, RS_AVG);
          a.near(line.data[n - 1].value, want.ratio[n - 1] / want.ratio[0] * 100, 1e-9, label + ": the new last bar's RS (rebased at bar 0)");
          a.near(line.data[N - 1].value, want.ratio[N - 1] / want.ratio[0] * 100, 1e-9, label + ": the replaced bar's RS");
        } else { a.eq(line.data[n - 1].value, 100, label + ": the placeholder at the new last bar"); a.eq(line.options.visible, false, label + ": still not drawn"); }
      }
      v.dispose();
    };
    for(const tr of [false, true]) for(const append of [false, true]){
      const how = (append ? "re-sent + appended" : "re-sent") + (tr ? ", total return" : "");
      run("compare, " + how, { cmp: true, append, tr });
      run("RS with SPY, " + how, { rs: "data", append, tr });
      run("RS waiting, " + how, { rs: "wait", append, tr });
      run("compare + RS, " + how, { cmp: true, rs: "data", append, tr });
    }
  });

  t.test("#41 fix round 1 (a checker's finding: reviseRs had no test): a revision of bars after the RS pane's base bar (the first in view) replaces the relative strength's line and its 50-bar average in place (update(point, true), no setData), and the pane then holds what a fresh view of the same bars, benchmark and window holds; a revision reaching the base bar rebases the pane (set again), the same as a fresh view", a => {
    useCssTokens();
    const json = o => JSON.stringify(o);
    const bench = dailyBars(120, i => 50 + (i % 7) + i * 0.1);
    const mk = cs => {
      const raf = frames(), f = fakeLwc({ raf });
      const m = model({ candles: cs, meta: { symbol: "AAPL", chartPreviousClose: 99 }, symbol: "AAPL", type: "candles", ind: { ...model().ind, rs: true } });
      const v = createChartView({ hosts: { main: { id: "main" }, rs: { id: "rs", hidden: false } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
      v.setData({ range: "fit" }); raf.flush();
      v.setRsBenchmark({ sym: "SPY", raw: bench, interval: "1d" }); raf.flush();
      f.charts[0].userRange({ from: 20.4, to: 119 }); raf.flush();          // panned: the base bar is 20
      return { raf, f, m, v, pane: paneOf(f.charts[0], 1) };
    };
    const drawn = c => json([c.pane.series.map(s => s.data), c.v.values("rs")]);
    const fresh = cs => { const c = mk(cs.map(b => ({ ...b }))); const d = drawn(c); c.v.dispose(); return d; };
    const c = mk(dailyBars(120, i => 100 + i + (i % 5) * 0.3));
    const [line, avg] = c.pane.series;
    a.near(c.v.values("rs").line[20], 100, 1e-12, "based at bar 20, the first in view");
    a.ok(avg.data[119].value > 0, "the average drawn at the last bar");
    // Yahoo's rows of bars 110-118 settled (the last bar, 119, the forming one)
    const settle = (from, to, d) => { for(let i = from; i <= to; i++){ const b = c.m.candles[i]; c.m.candles[i] = { ...b, close: b.close + d, high: b.high + d, low: b.low + d }; } };
    let lineArr = line.data, avgArr = avg.data, lu = line.updates.length, au = avg.updates.length, st = { ...c.v.stats };
    settle(110, 118, 2.5);
    a.ok(c.v.reviseBars(110), "revised");
    a.ok(line.data === lineArr && avg.data === avgArr, "no setData: the line and the average replaced in place");
    a.eq(line.updates.length - lu, 9, "the line: bars 110-118 (the forming bar's ratio unchanged)");
    a.eq(avg.updates.length - au, 10, "the average: bars 110-119 (each reads the 50 bars before it)");
    a.eq(line.historical > 0 && avg.historical > 0, true, "as historical updates");
    a.eq(c.v.stats.reviseFull, st.reviseFull); a.eq(c.v.stats.revisedSets, st.revisedSets);
    a.eq(drawn(c), fresh(c.m.candles), "the pane and values('rs') as a fresh view of the same bars, benchmark and window");
    a.near(c.v.values("rs").line[20], 100, 1e-12, "still based at bar 20");
    // a revision reaching the base bar: the pane rebased (set again), as a fresh view
    lineArr = line.data; avgArr = avg.data;
    settle(20, 25, -1.5);
    a.ok(c.v.reviseBars(20), "revised");
    a.ok(line.data !== lineArr && avg.data !== avgArr, "the base bar changed: the line and the average set again (rebased)");
    a.eq(drawn(c), fresh(c.m.candles), "the same as a fresh view");
    a.near(c.v.values("rs").line[20], 100, 1e-12, "based at bar 20 again");
    c.v.dispose();
  });

  t.test("item 20 fix round 1: in percent mode the price-scale overlays are not drawn (the library would rebase each to its own first value); the panes, the main series and the compares are", a => {
    useCssTokens();
    const raf = frames(), f = fakeLwc({ raf });
    const cs = dailyBars(80, i => 100 + i);
    const m = model({ candles: cs, meta: { symbol: "AAPL", chartPreviousClose: 99 }, symbol: "AAPL", type: "line",
                      ind: { ...model().ind, sma20: true, sma50: true, bb: true, rsi: true } });
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true } }, model: m, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    v.setCompares([{ sym: "SPY", ci: 0, bars: dailyBars(80, i => 500 + i), interval: "1d", asOf: 0, last: null }]);
    v.setData({ range: "fit" }); raf.flush();
    const ch = f.charts[0], vis = s => s.options.visible !== false;
    const overlays = () => paneSeries(ch, 0).filter(s => s.kind === "Line" && !s.options.title && !s.removed && s.options.crosshairMarkerVisible === false);
    a.eq(overlays().length, 5, "SMA 20, SMA 50 and BB's three lines"); a.ok(overlays().every(vis), "drawn on a normal scale");
    m.scalePct = true; v.applyScaleMode();
    a.eq(ch.priceScale("right").options.mode, 2, "percent");
    a.ok(overlays().every(s => !vis(s)), "none drawn in percent");
    a.ok(vis(ch.series.find(s => s.options.title === "SPY")), "the compare line is"); a.ok(paneOf(ch, 1).series.every(vis), "the RSI pane is");
    // overlays added while in percent mode start undrawn; the eye's choice comes back with the scale
    m.ind = { ...m.ind, ema9: true }; m.indHidden = { sma20: true }; v.syncIndicators();
    a.eq(overlays().length, 6); a.ok(overlays().every(s => !vis(s)), "EMA 9 too");
    m.scalePct = false; v.applyScaleMode();
    const drawn = overlays().filter(vis).length;
    a.eq(drawn, 5, "back on a normal scale, but SMA 20 (its eye) stays hidden");
    v.dispose();
  });

  t.test("item 20 fix round 1: the compare cache is trimmed oldest first, never a busy entry nor the view on screen's; a share class typed with a slash is not taken for a ratio first", a => {
    const m = new Map();
    for(let i = 0; i < 26; i++) m.set("K" + i, { busy: i === 1 });
    const gone = cacheTrim(m, 24, new Set(["K0", "K2"]));
    a.eq(gone.join(), "K3,K4", "K0 and K2 kept (on screen), K1 busy"); a.eq(m.size, 24);
    a.eq(cacheTrim(m, 24).length, 0, "nothing over the limit: nothing removed");
    const all = new Map([["A", {}], ["B", {}]]);
    a.eq(cacheTrim(all, 1, new Set(["A", "B"])).length, 0, "everything kept: stays above the limit"); a.eq(CMP_CACHE_MAX, 24);
    a.ok(shareClassLike(parseRatio("BRK/B")) && shareClassLike(parseRatio("bf/b")) && shareClassLike(parseRatio("HEI/A")) && shareClassLike(parseRatio("GM/F")), "one letter: worth a check");
    // fix round 2: two letters are real ratios (Goldman ÷ Morgan Stanley), never a class; nor a non-letter base
    for(const r of ["GS/MS", "XOM/GE", "PEP/KO", "ABC/XY", "AAPL/SPY", "BTC-USD/ETH-USD", "SPY/^GSPC", "^GSPC/V", "BTC-USD/X"]) a.ok(!shareClassLike(parseRatio(r)), r);
    a.ok(!shareClassLike(null));
    a.eq(shareClassSymbol(parseRatio("brk/b")), "BRK-B"); a.eq(shareClassSymbol(parseRatio("BF / B")), "BF-B");
  });
}
