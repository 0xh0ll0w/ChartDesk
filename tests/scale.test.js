/* Item 38: the chart types (js/chart-types.js), the bar countdown (js/bar-clock.js), the optional price
   lines and the axis labels (js/price-lines.js), Yahoo's live row on the interval's grid (js/candles.js),
   the saved view, and the chart view's part of all that (js/chart.js) on the fake library. Every clock is
   fixed. js/scale.js itself is driven by tests/hotpath-dom.test.js. */
import { TYPES, TYPE_IDS, isOhlc, isCandle, haBar, haBars, barUp, perBar, barColors, volOpacity, fade, lastColorOf, columnsInfo, markerRadius,
         typeById, VOL_OP_MIN } from "../js/chart-types.js";
import { barCloseAt, countdownText, nextTick, feedDelay, noteTrade, LATE_KEEP, barsMoment } from "../js/bar-clock.js";
import { noteClock, sourceNow } from "../js/clock.js";
import { chartLines, prevDayClose, preMarketRange, lineWhy, libAligned, layoutLabels, countdownAt, axisText, LINE_SETS, LIB_LABEL_H, OWN_LABEL_H, LABEL_H } from "../js/price-lines.js";
import { classifySession, createSessionBook } from "../js/market.js";
import { parseCandles, liveRowStart, mergeLive, sameLiveTick, liveTrade } from "../js/candles.js";
import { CHART_TYPES, defaultDoc, normalizeDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { normPrefs, normLook } from "../js/prefs.js";
import { createChartView, createAxisPrimitive, mainSeriesSpec, pointFor, drawnType, lastPriceColor, refLineOptions } from "../js/chart.js";
import { legendReadout, legendLayout } from "../js/legend-model.js";
import { parseColor } from "../js/color.js";
import { fakeLwc, frames, bars, model, watermarkOf } from "./chart.test.js";
import { pal } from "./css-tokens.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";

const json = JSON.stringify;
const UTC = (y, mo, d, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s);
const B = (time, open, high, low, close, volume = 100) => ({ time, open, high, low, close, volume, ts: 0 });

/* Tuesday 2026-11-24, New York (UTC-5): pre 04:00-09:30, regular 09:30-16:00, post 16:00-20:00 */
const P = (a, b) => ({ start: a / 1000, end: b / 1000 });
const NY = { instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York", gmtoffset: -18000,
             currentTradingPeriod: { pre: P(UTC(2026, 11, 24, 9), UTC(2026, 11, 24, 14, 30)), regular: P(UTC(2026, 11, 24, 14, 30), UTC(2026, 11, 24, 21)), post: P(UTC(2026, 11, 24, 21), UTC(2026, 11, 25, 1)) } };
const session = (meta, now, sym = "AAPL") => classifySession({ type: meta.instrumentType, tz: meta.exchangeTimezoneName, ctp: meta.currentTradingPeriod || null, lastDataTs: now / 1000, checkedAt: now / 1000 }, now, sym);
const left = (meta, interval, now, { ext = false, sym = "AAPL", real = now, since = null } = {}) => {
  const at = barCloseAt({ interval, ext, session: session(meta, now, sym), meta, now, real, since });
  return at == null ? null : (at - now) / 1000;
};

function setup(over = {}, { plot = null } = {}){
  const raf = frames(), f = fakeLwc({ raf }), m = model({ prefs: { watermark: "off" }, ...over });
  const calls = { range: 0, scale: 0 };
  const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf,
                              handlers: { rangeChange(){ calls.range++; }, scaleChanged(){ calls.scale++; } } });
  v.setData({ prec: 2 }); raf.flush();
  const main = f.charts[0];
  main.plot = plot;
  const KIND = { candles: "Candlestick", hollow: "Candlestick", ha: "Candlestick", bars: "Bar", hlc: "Bar", line: "Line", markers: "Line", step: "Line", area: "Area", baseline: "Baseline", columns: "Histogram" };
  const ms = () => main.series.filter(s => !s.removed && s.kind === KIND[v.drawnType()] && s.options.priceFormat?.type === "price" && s.options.autoscaleInfoProvider)[0];
  return { raf, f, m, v, main, ms, calls, vol: () => main.series.find(s => !s.removed && s.options.priceScaleId === "vol") };
}

export default function(t){
  t.test("item 38 types: the list, which need open / high / low, a ratio draws them as a line, saved and read back (an unknown one: candles)", a => {
    a.eq(TYPE_IDS.join(), "candles,hollow,ha,bars,hlc,line,markers,step,area,baseline,columns");
    a.ok(CHART_TYPES === TYPE_IDS, "userdata.js uses the same list");
    a.eq(TYPES.filter(x => x.ohlc).map(x => x.id).join(), "candles,hollow,ha,bars,hlc");
    a.eq(TYPE_IDS.filter(isCandle).join(), "candles,hollow,ha"); a.ok(!isOhlc("nope"));
    a.ok(TYPES.every(x => x.short.length <= 8), "the top bar's names stay short: " + TYPES.map(x => x.short).join());
    a.eq(typeById("x").id, "candles");
    for(const x of TYPE_IDS) a.eq(drawnType(x, "AAPL/SPY"), isOhlc(x) ? "line" : x, x + " of a ratio");
    for(const x of TYPE_IDS){ const d = writeStateToDoc(defaultDoc(), { ...stateFromDoc(defaultDoc()), type: x }, ["view"]); a.eq(stateFromDoc(normalizeDoc(d)).type, x, x + " round trip"); }
    const odd = defaultDoc(); odd.view.type = "renko"; a.eq(stateFromDoc(odd).type, "candles");
    const t0 = pal("dark"), kind = x => mainSeriesSpec(x, t0);
    a.eq(TYPE_IDS.map(x => kind(x).kind).join(), "Candlestick,Candlestick,Candlestick,Bar,Bar,Line,Line,Line,Area,Baseline,Histogram");
    a.eq(kind("hlc").options.openVisible, false); a.eq("openVisible" in kind("bars").options, false);
    a.eq(kind("step").options.lineType, 1); a.ok(kind("markers").options.pointMarkersVisible && kind("markers").options.lineWidth === 1);
    a.ok(kind("ha").options.lastValueVisible === false && kind("ha").options.priceLineVisible === false, "Heikin-Ashi: its last close is no price");
    a.ok(!("lastValueVisible" in kind("hollow").options) && kind("hollow").options.borderVisible === true);
    a.eq(mainSeriesSpec("hollow", t0, 0, normLook({ candleBorders: false })).options.borderVisible, true, "a hollow body is its border");
    a.eq(mainSeriesSpec("candles", t0, 0, normLook({ candleBorders: false })).options.borderVisible, false);
    a.eq(kind("columns").options.base, 0);
    const b = B("2026-11-24", 1, 4, 0.5, 2);
    for(const x of TYPE_IDS) a.eq(json(Object.keys(pointFor(x, b))), json(isOhlc(x) ? ["time", "open", "high", "low", "close"] : ["time", "value"]), x + "'s point");
    a.eq(pointFor("candles", b, { color: "x" }).color, "x");
  });

  t.test("item 38 Heikin-Ashi: worked by hand, the first bar's open is the middle of its body, the wicks reach the body, the bars are left alone", a => {
    const bs = [B(1, 10, 14, 8, 12), B(2, 12, 13, 11, 11.5), B(3, 20, 21, 19, 20.5)];
    const keep = json(bs), h = haBars(bs);
    a.eq(json(h[0]), json({ time: 1, open: 11, high: 14, low: 8, close: 11 }));
    a.eq(json(h[1]), json({ time: 2, open: 11, high: 13, low: 11, close: 11.875 }), "open (11 + 11) / 2, close (12 + 13 + 11 + 11.5) / 4");
    a.eq(h[2].open, (11 + 11.875) / 2); a.eq(h[2].close, 20.125);
    a.eq(h[2].low, h[2].open, "its low reaches its own open under the bar's 19"); a.eq(h[2].high, 21);
    a.eq(haBar(B(4, 5, 6, 4, 5), h[2]).high, (h[2].open + h[2].close) / 2, "a gap down: its open is over the bar's high");
    a.eq(json(haBar(bs[2], h[1])), json(h[2])); a.eq(json(bs), keep); a.eq(haBars([]).length, 0);
  });

  t.test("item 38 colours: by the open or the previous close; hollow candles show both; columns; the last price's colour in every type", a => {
    const t0 = pal("dark"), up = B(2, 10, 12, 9, 11), prev = B(1, 12, 13, 11, 12), dn = B(2, 11, 12, 9, 10);
    a.eq(barUp(up, prev), true); a.eq(barUp(up, prev, "prev"), false, "above its open, under the previous close"); a.eq(barUp(up, null, "prev"), true, "the first bar: its open");
    a.ok(barUp(B(1, 5, 5, 5, 5), null) && barUp(B(2, 1, 1, 1, 12), prev, "prev"), "equal is up");
    const none = normLook({}), byPrev = normLook({ candleBasis: "prev" }), vol = normLook({ candleVolume: true });
    a.eq(TYPE_IDS.filter(x => perBar(x, none)).join(), "hollow,columns");
    a.eq(TYPE_IDS.filter(x => perBar(x, byPrev)).join(), "candles,hollow,ha,bars,hlc,columns");
    a.eq(TYPE_IDS.filter(x => perBar(x, vol)).join(), "candles,hollow,ha,columns", "only bodies fade");
    a.eq(json(barColors("candles", up, prev, t0, none)), "{}", "the default look: the series colours them, as before");
    a.eq(json(barColors("candles", up, prev, t0, byPrev)), json({ color: t0.down, borderColor: t0.down, wickColor: t0.down }));
    a.eq(json(barColors("bars", dn, prev, t0, byPrev)), json({ color: t0.down })); a.eq(json(barColors("hlc", up, B(1, 1, 1, 1, 1), t0, byPrev)), json({ color: t0.up }));
    // hollow: the colour is the previous close's, the body the open's
    a.eq(json(barColors("hollow", up, prev, t0, none)), json({ color: "rgba(0, 0, 0, 0)", borderColor: t0.down, wickColor: t0.down }), "up on the day, down on yesterday: a red outline");
    a.eq(barColors("hollow", dn, B(1, 1, 1, 1, 9), t0, none).color, t0.up, "down on the day, up on yesterday: filled green");
    a.eq(json(barColors("columns", up, prev, t0, none)), json({ color: t0.histUp })); a.eq(barColors("columns", up, prev, t0, byPrev).color, t0.histDn);
    const mono = pal("dark", "mono");
    a.eq(barColors("candles", up, null, mono, byPrev).color, "rgba(0, 0, 0, 0)", "Monochrome's hollow up body stays hollow, also by volume");
    a.eq(barColors("candles", up, null, mono, vol, 0.2).color, "rgba(0, 0, 0, 0)");
    a.eq(parseColor(barColors("candles", dn, null, t0, vol, 0.3).color).a, 0.3); a.eq(barColors("candles", dn, null, t0, vol, 0.3).borderColor, t0.down, "the border keeps its colour");
    // the last price: always a solid colour
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS) for(const x of TYPE_IDS){
      const p = pal(th, sc), c = lastColorOf(x, p, dn, up, none, 5);
      a.eq(parseColor(c).a, 1, `${th}/${sc}/${x}: solid`);
      a.eq(c, isOhlc(x) || x === "columns" ? p.down : x === "baseline" ? p.up : p.line, `${th}/${sc}/${x}`);
    }
    a.eq(lastColorOf("hollow", t0, dn, B(1, 1, 1, 1, 9), none), t0.up); a.eq(lastColorOf("candles", t0, dn, B(1, 1, 1, 1, 9), byPrev), t0.up); a.eq(lastColorOf("baseline", t0, dn, null, none, 11), t0.down);
    a.eq(lastColorOf("candles", t0, null, null, none), t0.up, "no bar yet");
    // "" = the library's own choice, where that is right
    a.eq(TYPE_IDS.filter(x => lastPriceColor(x, t0, dn, up, none)).join(), "hollow,columns"); a.eq(lastPriceColor("candles", t0, dn, up, vol), t0.down);
    a.eq(lastPriceColor("bars", t0, up, prev, byPrev), "", "bars: the library takes the bar's own solid colour");
  });

  t.test("item 38 volume-weighted bodies: 0.2 without volume, 0.6 at the 20-bar average, 1 from twice it on; none for an instrument without volume", a => {
    const bs = Array.from({ length: 30 }, (_, i) => B(i, 1, 1, 1, 1, 100));
    a.near(volOpacity(bs, 29), 0.6, 1e-12); a.near(volOpacity(bs, 0), 0.6, 1e-12, "the first bar: its own average");
    bs[29] = B(29, 1, 1, 1, 1, 100 * 40); a.eq(volOpacity(bs, 29), 1);
    bs[29] = B(29, 1, 1, 1, 1, 0); a.near(volOpacity(bs, 29), VOL_OP_MIN, 1e-12);
    bs[5] = B(5, 1, 1, 1, 1, 1e9); a.ok(volOpacity(bs, 26) > 0.5, "a bar 21 back has no part"); a.ok(volOpacity(bs, 24) < 0.21, "19 back has");
    a.eq(volOpacity([B(0, 1, 1, 1, 1, 0), B(1, 1, 1, 1, 1, undefined)], 1), 1);
    a.eq(fade("rgb(1, 2, 3)", 1), "rgb(1, 2, 3)"); a.eq(fade("rgb(1, 2, 3)", 0.61), "rgba(1, 2, 3, 0.6)", "5% steps"); a.eq(fade("rgb(1, 2, 3)", 0.001), "rgba(1, 2, 3, 0.05)");
  });

  t.test("item 38 columns: the auto-scale is the closes in view (not down to 0), the markers' margins kept; the markers' size follows the spacing", a => {
    const bs = [10, 20, 30, 40, 50].map((c, i) => B(i, c, c, c, c)), info = { priceRange: { minValue: 0, maxValue: 50 }, margins: { above: 4, below: 9 } };
    a.eq(json(columnsInfo(info, bs, { from: 1.2, to: 3.4 })), json({ priceRange: { minValue: 20, maxValue: 50 }, margins: { above: 4, below: 9 } }), "bars 1 to 4");
    a.eq(json(columnsInfo(info, bs, { from: -9, to: 99 }).priceRange), json({ minValue: 10, maxValue: 50 }));
    a.ok(columnsInfo(info, bs, null) === info && columnsInfo(info, [], { from: 0, to: 1 }) === info && columnsInfo(info, bs, { from: 9, to: 12 }) === info);
    a.eq([null, 1, 4, 6, 8, 40].map(markerRadius).join(), "3,1.5,1.5,2.5,3.25,4");
  });

  t.test("item 38 countdown, stocks: each interval from its part of the day, 60m bars from the open with a half one at the close, the pre-market and after hours only with extended hours, a daily bar to the bell", a => {
    const at = (h, m, s = 0) => UTC(2026, 11, 24, h + 5, m, s);             // New York clock
    a.eq(left(NY, "5m", at(10, 2, 30)), 150); a.eq(left(NY, "1m", at(10, 2, 30)), 30); a.eq(left(NY, "15m", at(9, 30)), 900, "the bell: a whole bar"); a.eq(left(NY, "30m", at(15, 59, 59)), 1);
    a.eq(left(NY, "60m", at(10, 29, 59)), 1, "9:30 + 60 min"); a.eq(left(NY, "60m", at(15, 30)), 1800, "the last one closes with the session"); a.eq(left(NY, "60m", at(15, 15)), 900);
    a.eq(left(NY, "5m", at(16, 0)), null, "after the bell"); a.eq(left(NY, "5m", at(9, 29, 59)), null); a.eq(left(NY, "5m", at(22, 0)), null, "closed");
    a.eq(left(NY, "5m", at(8, 1), { ext: true }), 240); a.eq(left(NY, "60m", at(9, 10), { ext: true }), 1200, "a pre-market bar ends with the pre-market"); a.eq(left(NY, "60m", at(16, 10), { ext: true }), 3000);
    a.eq(left(NY, "5m", at(19, 59, 59), { ext: true }), 1); a.eq(left(NY, "5m", at(20, 0), { ext: true }), null);
    a.eq(left(NY, "1d", at(10, 0)), 6 * 3600); a.eq(left(NY, "1d", at(16, 0)), null); a.eq(left(NY, "1d", at(8, 0), { ext: true }), null, "during the session only");
    a.eq(left(NY, "1wk", at(10, 0)), null); a.eq(left(NY, "1mo", at(10, 0)), null);
    // a half day: the meta's own periods
    const half = { ...NY, currentTradingPeriod: { ...NY.currentTradingPeriod, regular: P(UTC(2026, 11, 27, 14, 30), UTC(2026, 11, 27, 18)), pre: P(UTC(2026, 11, 27, 9), UTC(2026, 11, 27, 14, 30)), post: P(UTC(2026, 11, 27, 18), UTC(2026, 11, 27, 22)) } };
    a.eq(left(half, "1d", UTC(2026, 11, 27, 17)), 3600); a.eq(left(half, "60m", UTC(2026, 11, 27, 17, 45)), 900);
    // the next day, projected from these periods
    a.eq(left(NY, "5m", UTC(2026, 11, 25, 15, 1)), 240, "Wednesday 10:01");
    // a symbol whose periods are not known has no part to count from
    a.eq(barCloseAt({ interval: "5m", session: { state: "regular", kind: "exchange", until: null, fromMarketState: true }, meta: NY, now: at(10, 0) }), null);
    a.eq(barCloseAt({ interval: "5m", session: null, meta: NY, now: at(10, 0) }), null); a.eq(barCloseAt({ interval: "2d", session: session(NY, at(10, 0)), meta: NY, now: at(10, 0) }), null);
  });

  t.test("item 38 countdown, crypto, FX, futures: the exchange's clock, the week's end, the futures' daily break, clock changes", a => {
    const BTC = { instrumentType: "CRYPTOCURRENCY", exchangeTimezoneName: "UTC", gmtoffset: 0 }, EUR = { instrumentType: "CURRENCY", exchangeTimezoneName: "Europe/London", gmtoffset: 0 },
          GC = { instrumentType: "FUTURE", exchangeTimezoneName: "America/New_York", gmtoffset: -18000 };
    const L = (m, iv, now, sym) => left(m, iv, now, { sym });
    a.eq(L(BTC, "1m", UTC(2026, 11, 28, 3, 4, 59), "BTC-USD"), 1, "a Saturday"); a.eq(L(BTC, "60m", UTC(2026, 11, 28, 3, 15), "BTC-USD"), 2700); a.eq(L(BTC, "1d", UTC(2026, 11, 28, 22), "BTC-USD"), 7200); a.eq(L(BTC, "1wk", UTC(2026, 11, 28), "BTC-USD"), null);
    a.eq(L(EUR, "1d", UTC(2026, 11, 24, 21), "EURUSD=X"), 3 * 3600, "London midnight"); a.eq(L(EUR, "1d", UTC(2026, 7, 14, 21), "EURUSD=X"), 2 * 3600, "in summer an hour earlier");
    a.eq(L(EUR, "1d", UTC(2026, 11, 27, 21), "EURUSD=X"), 3600, "Friday: New York's 17:00"); a.eq(L(EUR, "60m", UTC(2026, 11, 27, 21, 30), "EURUSD=X"), 1800); a.eq(L(EUR, "5m", UTC(2026, 11, 28, 12), "EURUSD=X"), null, "the weekend");
    a.eq(L(GC, "5m", UTC(2026, 11, 24, 21, 58), "GC=F"), 120, "16:58 New York"); a.eq(L(GC, "5m", UTC(2026, 11, 24, 22, 0), "GC=F"), null, "17:00, the break"); a.eq(L(GC, "5m", UTC(2026, 11, 24, 22, 59, 59), "GC=F"), null); a.eq(L(GC, "5m", UTC(2026, 11, 24, 23, 0), "GC=F"), 300);
    a.eq(L(GC, "1d", UTC(2026, 11, 24, 20), "GC=F"), 7200, "its daily bar closes at 17:00"); a.eq(L(GC, "1d", UTC(2026, 11, 25, 0), "GC=F"), 22 * 3600, "the evening belongs to the next close"); a.eq(L(GC, "5m", UTC(2026, 11, 28, 15), "GC=F"), null);
    // Sunday 2026-11-01, New York's clocks go back at 02:00: the future's daily bar of Monday still ends at 17:00
    a.eq(L(GC, "1d", UTC(2026, 11, 2, 0), "GC=F"), 22 * 3600);
    // a zone the runtime does not know: the meta's offset
    a.eq(barCloseAt({ interval: "1d", session: { state: "regular", kind: "crypto" }, meta: { exchangeTimezoneName: "Mars/Olympus", gmtoffset: 3600 }, now: UTC(2026, 11, 24, 22) }), UTC(2026, 11, 24, 23));
  });

  t.test("item 38 fix round 1 countdown: an index has a pre and a post part in its meta but no bars in them: none there whatever EXT says; the regular session as before", a => {
    const IDX = { ...NY, instrumentType: "INDEX", hasPrePostMarketData: false }, at = (h, m, s = 0) => UTC(2026, 11, 24, h + 5, m, s);
    for(const [h, m] of [[4, 0], [8, 0], [9, 29], [16, 0], [16, 30], [18, 30], [19, 54]]) a.eq(left(IDX, "5m", at(h, m), { ext: true, sym: "^GSPC" }), null, `${h}:${m}`);
    for(const ext of [true, false]){ a.eq(left(IDX, "5m", at(10, 2, 30), { ext, sym: "^GSPC" }), 150); a.eq(left(IDX, "1d", at(10, 0), { ext, sym: "^GSPC" }), 6 * 3600); }
    a.eq(left({ ...NY, hasPrePostMarketData: true }, "5m", at(8, 1), { ext: true }), 240, "a stock");
  });

  t.test("item 38 fix round 1 countdown: a late feed is counted in its own time (the delay its quote declares, less what the trades seen contradict), so it reaches 00:00 as the bar closes on the chart", a => {
    const M = 60000;
    a.eq([feedDelay(0, 0), feedDelay(undefined, 0), feedDelay(10 * M, undefined), feedDelay(10 * M, null), feedDelay(10 * M, NaN), feedDelay(10 * M, 10.2 * M), feedDelay(10 * M, 600 * M)].join(), [0, 0, 10 * M, 10 * M, 10 * M, 10 * M, 10 * M].join());
    a.eq([feedDelay(20 * M, 0.1 * M), feedDelay(20 * M, 15.2 * M), feedDelay(20 * M, -1 * M), feedDelay(20 * M, 4.4 * M), feedDelay(20 * M, 19.4 * M)].join(), [0, 15 * M, 0, 0, 15 * M].join(), "real time after all; fifteen minutes; a trade ahead of the clock");
    // fix round 2: never more than the age itself, so that the moment is never before the trade it was taken from
    a.eq([feedDelay(10 * M, 9.6 * M), feedDelay(20 * M, 14.9 * M), feedDelay(20 * M, 4.75 * M), feedDelay(20 * M, 5 * M)].join(), [9.6 * M, 14.9 * M, 4.75 * M, 5 * M].join());
    for(let age = 0; age <= 30 * M; age += 1000) a.ok(feedDelay(20 * M, age) <= age, age / 1000 + " s");
    // GC=F, ten minutes late: the 18:30 bar of a 15-minute chart closes at 18:55, the first bar after the break opens at 18:10
    const GC = { instrumentType: "FUTURE", exchangeTimezoneName: "America/New_York", gmtoffset: -18000 };
    const L = (iv, h, m, sec = 0) => { const n = UTC(2026, 11, 24, h + 5, m, sec), t = n - feedDelay(10 * M, 612000); return left(GC, iv, t, { sym: "GC=F", real: n, since: n - 3600000 }); };
    a.eq([L("15m", 18, 45, 28), L("15m", 18, 54, 59), L("15m", 18, 55), L("60m", 19, 9, 59), L("5m", 18, 45, 28), L("1m", 18, 45, 28)].join(), [572, 1, 900, 1, 272, 32].join());
    a.eq([L("5m", 17, 9, 59), L("5m", 17, 10), L("5m", 18, 9, 59), L("5m", 18, 10), L("1d", 17, 9, 59)].join(), [1, null, null, 300, 1].join(), "the break too");
  });

  t.test("item 38 fix round 2 the trades tell how late a feed is: the age each was first seen at, the least of the newest twenty, of one part of the day; never one that is no newer, or ahead of the clock", a => {
    const M = 60000, T = UTC(2026, 11, 24, 20), s = ms => ms / 1000;
    const a1 = noteTrade(null, s(T - 18 * M), "regular", T); a.eq(json(a1), json({ ts: s(T - 18 * M), part: "regular", ages: [18 * M], age: 18 * M, since: T }));
    a.ok(noteTrade(a1, s(T - 18 * M), "regular", T + 9 * M) === a1, "the same trade, older by now: nothing"); a.ok(noteTrade(a1, s(T - 19 * M), "regular", T) === a1);
    const a2 = noteTrade(a1, s(T - 14.9 * M), "regular", T + 10000); a.near(a2.age, 14.9 * M + 10000, 1e-6); a.eq(a2.since, T); a.eq(a2.ages.length, 2); a.eq(a1.ages.length, 1, "the one before is as it was");
    // another part of the day: from the start
    const a3 = noteTrade(a2, s(T), "post", T + 20 * M); a.eq(json([a3.age, a3.since, a3.ages.length, a3.part]), json([20 * M, T + 20 * M, 1, "post"]));
    // twenty trades on, the feed is as late as it is now
    let l = noteTrade(null, s(T - 3000), "regular", T); a.eq(LATE_KEEP, 20);
    for(let k = 1; k < 20; k++) l = noteTrade(l, s(T + k * M), "regular", T + k * M + 15 * M); a.eq(l.age, 3000); l = noteTrade(l, s(T + 20 * M), "regular", T + 35 * M); a.eq(l.age, 15 * M); a.eq(l.ages.length, 20); a.eq(l.since, T);
    const N = T + 40 * M; for(const bad of [[undefined, N], [NaN, N], ["x", N], [s(N), undefined], [s(N), null], [s(N), NaN], [s(N + 61000), N]]) a.ok(noteTrade(l, bad[0], "regular", bad[1]) === l, String(bad)); a.eq(noteTrade(l, s(N + 59000), "regular", N).ts, s(N + 59000));
    a.eq(noteTrade(null, undefined, "regular", T), null); a.eq(noteTrade(undefined, s(T + 61000), "regular", T), null); a.eq(noteTrade(null, s(T + 2000), "regular", T).age, -2000, "a second ahead: the clocks differ");
  });

  t.test("item 38 fix round 2 Yahoo's live row tells the last trade: its second and the part of the day; not a bar on the grid, a traded row, a daily answer, or a ratio's", a => {
    const t0 = UTC(2026, 11, 24, 23, 40) / 1000, part = (x, y) => [[{ start: x / 1000, end: y / 1000 }]];
    const meta = { ...NY, tradingPeriods: { pre: part(UTC(2026, 11, 24, 9), UTC(2026, 11, 24, 14, 30)), regular: part(UTC(2026, 11, 24, 14, 30), UTC(2026, 11, 24, 21)), post: part(UTC(2026, 11, 24, 21), UTC(2026, 11, 25, 1)) } };
    const ans = (last, over = {}, m = meta) => ({ meta: m, timestamp: [t0, t0 + 300, last], indicators: { quote: [{ open: [1, 1, 5], high: [2, 2, 5], low: [1, 1, 5], close: [2, 2, 5], volume: [9, 9, 0], ...over }] } });
    a.eq(json(liveTrade(ans(t0 + 479), "5m")), json({ ts: t0 + 479, part: "post" })); a.eq(json(liveTrade(ans(t0 + 712), "5m")), json({ ts: t0 + 712, part: "post" }), "in the next bar");
    a.eq(json(liveTrade({ ...ans(t0 + 479), meta: { ...NY, tradingPeriods: meta.tradingPeriods.regular } }, "5m")), json({ ts: t0 + 479, part: "regular" }), "without extended hours");
    const at = (h, mi, sec) => { const x = UTC(2026, 11, 24, h + 5, mi, sec) / 1000; return liveTrade({ ...ans(x), timestamp: [x - 700 - (x % 300), x - 400 - (x % 300), x] }, "5m"); };
    a.eq([at(8, 1, 7).part, at(9, 29, 59).part, at(9, 30, 1).part, at(15, 59, 59).part, at(16, 0, 1).part].join(), "pre,pre,regular,regular,post");
    a.eq(liveTrade(ans(t0 + 600), "5m"), null, "on the grid"); a.eq(liveTrade(ans(t0 + 479, { volume: [9, 9, 3] }), "5m"), null); a.eq(liveTrade(ans(t0 + 479, { high: [2, 2, 6] }), "5m"), null); a.eq(liveTrade(ans(t0 + 479, { low: [1, 1, 4] }), "5m"), null); a.eq(liveTrade(ans(t0 + 479, { open: [1, 1, 4] }), "5m"), null);
    a.eq(liveTrade(ans(t0 + 479, { close: [2, 2, null] }), "5m"), null); a.eq(liveTrade(ans(t0 + 479, { open: [1, 1, null], high: [2, 2, null], low: [1, 1, null], close: [2, 2, null], volume: [9, 9, null] }), "5m"), null, "a row without a price"); const h60 = (h, mi, sec = 0) => { const x = UTC(2026, 11, 24, h + 5, mi, sec) / 1000; return liveTrade({ ...ans(x), timestamp: [UTC(2026, 11, 24, 13) / 1000, UTC(2026, 11, 24, 14) / 1000, x] }, "60m"); }; a.eq([h60(10, 30), h60(10, 30, 1)?.part, h60(9, 30, 5)?.part].join(), ",regular,regular", "the 09:00 bar ends at 09:30: 10:30 is on the grid"); a.eq(liveTrade(ans(t0 + 479), "1d"), null); a.eq(liveTrade(ans(t0 + 479), "7m"), null); a.eq(liveTrade({ parsed: [] }, "5m"), null); a.eq(liveTrade(null, "5m"), null);
    a.eq(liveTrade({ meta, timestamp: [t0 + 479], indicators: { quote: [{ open: [5], high: [5], low: [5], close: [5], volume: [0] }] } }, "5m"), null, "no bar before it");
    a.eq(liveTrade(ans(t0 + 479, { close: [2, null, 5] }), "5m").ts, t0 + 479, "a row without a price between"); a.eq(liveTrade(ans(t0 + 479, { close: [null, null, 5] }), "5m"), null);
  });

  /* The book as the app fills it: UBER on 2026-11-24 (real answers: the quote declares 20 minutes, the feed is 15
     late, regularMarketTime stops at 16:00:02). `feed(real, seen)` = the trades in hand at a moment. */
  function lateStock({ declared = 20, meta = {}, sym = "UBER" } = {}){
    const b = createSessionBook(), M = { ...NY, symbol: sym, hasPrePostMarketData: true, ...meta };
    b.noteMeta(sym, M);                                                        // the day's periods, no trade yet
    const quote = (now, over = {}, at = now) => b.noteQuote({ symbol: sym, quoteType: "EQUITY", exchangeDataDelayedBy: declared, quoteSourceName: "Delayed Quote", ...over }, now, at);
    const chart = (now, rmt, at = now) => b.noteMeta(sym, { ...M, regularMarketTime: rmt / 1000 }, at);
    // (as scale.js countdownTarget: final audit A3's barsMoment gives the moment and its session)
    const cd = (iv, real, ext = false) => { const l = b.late(sym), m = barsMoment({ real, declared: b.delayMs(sym), late: l, sessionAt: t => classifySession(b.info(sym), t, sym) });
      if(!m) return null;
      const x = barCloseAt({ interval: iv, ext, session: m.session, meta: M, now: m.t, real, since: l?.since ?? null }); return x == null ? null : countdownText(x - m.t); };
    return { b, M, sym, quote, chart, cd };
  }
  const et = (h, m, s = 0) => UTC(2026, 11, 24, h + 5, m, s);

  t.test("item 38 fix round 2 countdown: after hours a late feed is judged by its newest trade, not by regularMarketTime (which stops at the close): the quote's post-market time, or the chart's live row", a => {
    const S = lateStock(); S.chart(et(19, 0), et(16, 0, 2)); S.quote(et(19, 0), { marketState: "POST", regularMarketTime: et(16, 0, 2) / 1000, postMarketTime: et(18, 44, 57) / 1000 });
    a.eq(["15m", "30m", "60m", "5m"].map(iv => S.cd(iv, et(19, 0), true)).join(), "15:00,15:00,15:00,05:00", "19:00: the 18:45 bar opens on the chart");
    a.eq([S.cd("15m", et(19, 14, 59), true), S.cd("15m", et(19, 15), true)].join(), "00:01,15:00"); a.eq(S.cd("5m", et(19, 0)), null, "regular bars only");
    // the last trade of the day, seen 15:06 late; the feed's last quarter of an hour after the close is counted to its end
    S.quote(et(20, 14, 16), { marketState: "POSTPOST", regularMarketTime: et(16, 0, 2) / 1000, postMarketTime: et(19, 59, 10) / 1000 });
    a.eq([S.cd("15m", et(20, 14, 16), true), S.cd("15m", et(20, 14, 59), true), S.cd("15m", et(20, 15), true), S.cd("15m", et(20, 19), true)].join(), "00:44,00:01,,");
    // the same from the chart's own live row, with no quote but the one that declared the delay
    const R = lateStock(); R.quote(et(17, 0), {}, null); R.chart(et(19, 0), et(16, 0, 2)); R.b.noteTrade("UBER", { ts: et(18, 44, 55) / 1000, part: "post" }, et(19, 0)); R.b.noteTrade("UBER", null, et(19, 0)); R.b.noteTrade("UBER", { ts: et(18, 59) / 1000, part: "post" }, null);
    a.eq(R.cd("30m", et(19, 0), true), "15:00"); a.eq(R.b.late("uber").part, "post"); a.eq(R.b.late("ZZZ"), null);
    // nobody trades for a while: the delay is the feed's, not the last trade's age; a first trade that was old already corrects itself
    a.eq(R.cd("30m", et(19, 12), true), "03:00"); const O = lateStock(); O.quote(et(18, 0), { postMarketTime: et(17, 20) / 1000 }); a.eq(O.cd("5m", et(18, 0), true), "05:00", "20 minutes, as declared"); O.quote(et(18, 1), { postMarketTime: et(17, 45, 30) / 1000 }); a.eq(O.cd("15m", et(18, 1), true), "14:00");
    // no trade after hours known: the declared delay, with the extended hours shown only
    const N = lateStock(); N.chart(et(17, 0), et(16, 0, 2)); N.quote(et(17, 0), { regularMarketTime: et(16, 0, 2) / 1000 }); a.eq(N.cd("15m", et(17, 0), true), "05:00"); a.eq(N.cd("15m", et(17, 0)), null);
    // the pre-market: yesterday's last trade says nothing, the first one does
    const E = lateStock(); E.quote(et(4, 10), { regularMarketTime: et(16, 0, 2) / 1000 - 86400, postMarketTime: et(19, 59) / 1000 - 86400 }); a.eq(E.cd("15m", et(4, 10), true), null); E.quote(et(4, 16), { preMarketTime: et(4, 0, 40) / 1000, postMarketTime: et(19, 59) / 1000 - 86400 }); a.eq(E.cd("15m", et(4, 16), true), "14:00");
  });

  t.test("item 38 fix round 2 countdown: no countdown comes back after the close: a chart of the regular session (D too), whatever the quote declares and however old the last trade grows", a => {
    const walk = (S, from, to, ext = false) => { const on = []; for(let x = from; x <= to; x += 1000) for(const iv of ["1m", "5m", "60m", "1d"]) if(S.cd(iv, x, ext) != null) on.push(iv + new Date(x).toISOString().slice(11, 19)); return on.join(); };
    // the last trade at the bell + 2 s, in hand at once / when the page is opened after hours / flagged only then
    for(const at of [et(16, 0, 5), et(16, 4, 32), et(16, 10), et(16, 14, 40), et(16, 22)]) for(const rmt of [et(16, 0, 2), et(16, 2, 48), et(15, 59, 59), et(15, 59, 40), et(15, 50)]){
      const S = lateStock(); S.quote(at, { regularMarketTime: rmt / 1000 }); S.chart(at, rmt); if(rmt > at) continue; a.eq(walk(S, at, et(16, 25)), "", new Date(at).toISOString() + " " + new Date(rmt).toISOString());
    }
    // a delay declared, no trade in hand
    const U = lateStock(); U.quote(et(16, 1), {}); a.eq(walk(U, et(16, 1), et(16, 25)), ""); a.eq(U.cd("5m", et(16, 10), true), "05:00", "with extended hours: as declared");
    a.eq([left(NY, "5m", et(15, 50), { real: et(16, 5), since: et(16, 0) }), left(NY, "5m", et(15, 50), { real: et(16, 5), since: et(16, 0) - 1 }), left(NY, "1d", et(15, 50), { real: et(16, 5), since: et(16, 0), ext: true }), left(NY, "5m", et(15, 50), { real: et(16, 0) })].join(), ",300,,", "since the bell; since just before it");
    // real time all day, flagged as delayed at the close; or declared late all day, its trades seconds old
    const F = lateStock({ declared: 0 }); for(let x = et(15, 50); x <= et(16, 0); x += 10000) F.chart(x, x - 2000); a.eq(F.cd("5m", et(15, 59, 59)), "00:01"); F.quote(et(16, 0, 10), {}); F.b.noteQuote({ symbol: "UBER", exchangeDataDelayedBy: 20, quoteSourceName: "Delayed Quote", regularMarketTime: et(15, 59, 58) / 1000 }, et(16, 4, 30)); a.eq(F.b.delayMs("UBER"), 20 * 60000); a.eq(walk(F, et(16, 4, 30), et(16, 25)), "");
    const D = lateStock(); for(let x = et(15, 50); x <= et(16, 0); x += 10000){ D.quote(x, { regularMarketTime: (x - 3000) / 1000 }); } a.eq([D.cd("5m", et(15, 59, 59)), D.cd("1d", et(15, 0))].join(), "00:01,1:00:00", "real time after all"); a.eq(walk(D, et(16, 0), et(16, 25)), "");
    // a feed that is late (seen so while the session was on): its bars come for 15 minutes more, then nothing
    const L = lateStock(); L.quote(et(15, 30), {}); for(let x = et(15, 30); x <= et(16, 30); x += 30000) if(x - 903000 <= et(16, 0, 2)) L.chart(x, x - 903000); else L.chart(x, et(16, 0, 2));
    a.eq([L.cd("5m", et(16, 0)), L.cd("5m", et(16, 14, 59)), L.cd("5m", et(16, 15)), L.cd("1d", et(16, 14)), L.cd("5m", et(16, 20))].join(), "05:00,00:01,,01:00,"); a.eq(walk(L, et(16, 15), et(16, 40)), "");
    // the same feed with extended hours shown: the day's last regular bars are followed by the after-hours ones, whenever the page was opened
    const W = lateStock(); W.quote(et(16, 5), { regularMarketTime: et(15, 49, 57) / 1000 }); a.eq([W.cd("5m", et(16, 5), true), W.cd("5m", et(16, 14, 59), true), W.cd("5m", et(16, 15), true), W.cd("5m", et(16, 5))].join(), "05:00,00:01,05:00,");
    // extended hours: what a late feed still brings is counted, also on a page opened after 20:00 (LLY's 19:59:10 trade came at 20:14:16); at most as long as it declares
    const X = lateStock({ sym: "LLY" }); X.quote(et(20, 14, 16), { regularMarketTime: et(16, 2, 48) / 1000, postMarketTime: et(19, 59, 10) / 1000 }); a.eq([X.cd("15m", et(20, 14, 16), true), X.cd("15m", et(20, 14, 16)), X.cd("1d", et(20, 14, 16))].join(), "00:44,,"); a.eq(walk(X, et(20, 15), et(20, 40), true), "");
    const Y = lateStock(); Y.quote(et(20, 5), { postMarketTime: et(19, 30) / 1000 }); a.eq(Y.cd("5m", et(20, 12), true), "03:00"); a.eq(walk(Y, et(20, 20), et(20, 40), true), "");
    // an index, 15 minutes late, with EXT on (it has no extended hours): the same rule as without
    const I = lateStock({ declared: 15, sym: "^RUT", meta: { instrumentType: "INDEX", hasPrePostMarketData: false } }); I.quote(et(16, 3), {}); I.chart(et(16, 3), et(15, 47, 58)); a.eq(I.cd("5m", et(16, 3), true), null, "first seen after the close"); const J = lateStock({ declared: 15, sym: "^RUT", meta: { instrumentType: "INDEX", hasPrePostMarketData: false } }); J.quote(et(15, 0), {}); J.chart(et(15, 0), et(14, 44, 58)); J.chart(et(16, 3), et(15, 47, 58)); a.eq(J.cd("5m", et(16, 3), true), "02:00"); a.eq(J.cd("5m", et(16, 20), true), null);
    // a future's daily break comes as late as its bars, whenever the page was opened
    const G = lateStock({ declared: 10, sym: "GC=F", meta: { instrumentType: "FUTURE", currentTradingPeriod: null } }); G.b.noteQuote({ symbol: "GC=F", quoteType: "FUTURE", exchangeDataDelayedBy: 10, regularMarketTime: et(16, 54, 57) / 1000 }, et(17, 5)); a.eq([G.cd("5m", et(17, 5)), G.cd("5m", et(17, 9, 59)), G.cd("5m", et(17, 10)), G.cd("5m", et(18, 10))].join(), "05:00,00:01,,05:00");
  });

  t.test("final audit A3 countdown with EXT: a feed seen in real time until the bell whose quote declares 15 minutes has no countdown for an after-hours bar not on the chart (16:00-16:15); the part's own trade, or the declared delay, starts it", a => {
    const walk = (S, from, to) => { const on = []; for(let x = from; x <= to; x += 5000) if(S.cd("5m", x, true) != null) on.push(new Date(x).toISOString().slice(11, 19)); return on; };
    const realTime = (declared = 15) => { const S = lateStock({ declared }); for(let x = et(15, 50); x <= et(16, 0, 5); x += 10000) S.chart(x, Math.min(x - 2000, et(16, 0, 2))); S.quote(et(15, 59), { regularMarketTime: et(15, 58, 58) / 1000 }); return S; };
    const S = realTime();
    a.eq(S.b.late("UBER").part, "regular"); a.ok(S.b.late("UBER").age < 5000, "real time until the bell");
    a.eq(S.cd("5m", et(15, 59, 30), true), "00:30", "the regular session's last bar");
    a.eq([S.cd("5m", et(16, 0, 30), true), S.cd("5m", et(16, 10), true), S.cd("5m", et(16, 14, 59), true)].join(), ",,", "no countdown for the after-hours bars that come 15 minutes late");
    a.eq(walk(S, et(16, 0), et(16, 14, 55)).join(), "", "none from 16:00 to 16:15");
    a.eq(S.cd("5m", et(16, 15), true), "05:00", "the declared delay: the 16:00 bar from 16:15");
    a.eq(S.cd("5m", et(16, 0, 30)), null, "without EXT: none, as before");
    // the after-hours trade, seen 15 minutes late: its own age from then on
    const L = realTime(); L.b.noteTrade("UBER", { ts: et(16, 0, 15) / 1000, part: "post" }, et(16, 15, 20)); a.eq(L.cd("5m", et(16, 15, 20), true), "04:40");
    // an after-hours feed that is real time after all: its first trade starts the countdown at once
    const R = realTime(); a.eq(R.cd("5m", et(16, 0, 40), true), null); R.b.noteTrade("UBER", { ts: et(16, 0, 38) / 1000, part: "post" }, et(16, 0, 40)); a.eq(R.cd("5m", et(16, 0, 40), true), "04:20");
    // a quote that declares real time: the countdown from 16:00, as before
    const Z = realTime(0); a.eq(Z.cd("5m", et(16, 0), true), "05:00"); a.eq(walk(Z, et(16, 0), et(16, 14, 55)).length, 180);
    // the open: a pre-market seen in real time does not speak for the regular session's feed either
    const P = lateStock({ declared: 15 }); P.quote(et(9, 29, 50), { preMarketTime: et(9, 29, 48) / 1000, regularMarketTime: et(16, 0, 2) / 1000 - 86400 });
    a.eq(P.b.late("UBER").part, "pre"); a.eq(P.cd("5m", et(9, 29, 50), true), "00:10"); a.eq(P.cd("5m", et(9, 30, 20), true), null);
    P.chart(et(9, 30, 30), et(9, 30, 28)); a.eq(P.cd("5m", et(9, 30, 30), true), "04:30", "its first regular trade");
    // barsMoment alone: futures, crypto and a closed market are left alone
    const fut = barsMoment({ real: 1000, declared: 600000, late: { part: "post", age: 0 }, sessionAt: () => ({ state: "regular", kind: "future" }) });
    a.eq(fut.t, 1000); a.eq(barsMoment({ real: 1000, late: null, sessionAt: () => null }).session, null);
  });

  t.test("item 38 fix round 2 the session book: a quote of another delay starts the trades anew, the first quote does not; a stale copy tells nothing; another symbol's are its own; the data source's clock", a => {
    const S = lateStock({ declared: 15 }), z = () => S.b.late("UBER");
    S.chart(et(10, 0), et(9, 59, 57)); a.eq(z().age, 3000); S.quote(et(10, 0, 1), {}); a.eq(z().age, 3000, "its first quote"); S.quote(et(10, 0, 2), {}); a.eq(z().age, 3000, "the same delay");
    S.b.noteQuote({ symbol: "UBER", quoteSourceName: "Nasdaq Real Time Price" }, et(10, 1)); a.eq(z(), null); S.chart(et(10, 2), et(10, 1, 59)); a.eq(z().age, 1000);
    const stale = { ...S.M, regularMarketTime: et(10, 4) / 1000 }, k = z(); S.b.noteMeta("UBER", stale); S.b.noteMeta("UBER", stale, null); S.b.noteTrade("UBER", { ts: et(10, 4) / 1000, part: "regular" }, undefined); a.ok(z() === k, "stale copies"); S.quote(et(10, 5), { regularMarketTime: et(10, 4) / 1000 }, null); a.eq(z(), null, "(another delay again)"); S.chart(et(10, 6), et(10, 5)); a.eq(z().age, 60000); a.eq(z().since, et(10, 6));
    a.eq(S.b.late("LLY"), null); S.b.noteMeta("UBER", { instrumentType: "EQUITY" }, et(10, 7)); a.eq(z().age, 60000, "no time: nothing");
    try{ noteClock("81.00"); const C = lateStock(); C.chart(et(10, 0), et(9, 46, 19)); a.eq(C.b.late("UBER").age, 902000, "a PC 81 s slow"); a.eq(C.b.late("UBER").since, et(10, 1, 21)); }finally{ noteClock("0"); }
  });

  t.test("item 38 fix round 1 the data source's clock: what the server says is added to the PC's; nothing said, the last one stands", a => {
    try{
      a.eq(sourceNow(5000), 5000); noteClock("81.47"); a.eq(sourceNow(5000), 86470);
      for(const x of [null, undefined, "", " ", "soon", "NaN"]){ noteClock(x); a.eq(sourceNow(5000), 86470, String(x)); }
      noteClock("-2.50"); a.eq(sourceNow(5000), 2500); noteClock("0.00"); a.eq(sourceNow(5000), 5000); noteClock(3); const n = Date.now(); a.ok(Math.abs(sourceNow() - n - 3000) < 1000);
    }finally{ noteClock("0"); }
  });

  t.test("item 38 countdown text: whole seconds rounded down, so the last second of a bar reads 00:00 and the next tick is the new bar's", a => {
    a.eq(countdownText(299000), "04:59"); a.eq(countdownText(999), "00:00"); a.eq(countdownText(0), "00:00"); a.eq(countdownText(-5), "00:00"); a.eq(countdownText(3600000), "1:00:00"); a.eq(countdownText(86399999), "23:59:59");
    a.eq(nextTick(10000, 9000), 1005); a.eq(nextTick(10000, 9400), 605); a.eq(nextTick(10000, 7001), 1004);
    // walked second by second over a close: ..., 00:01, 00:00, then the next bar
    const BTC = { instrumentType: "CRYPTOCURRENCY", exchangeTimezoneName: "UTC" }; let now = UTC(2026, 11, 24, 10, 4, 57) + 3; const seen = [];
    for(let i = 0; i < 6; i++){ const at = barCloseAt({ interval: "5m", session: { state: "regular", kind: "crypto" }, meta: BTC, now }); seen.push(countdownText(at - now)); now += nextTick(at, now); }
    a.eq(seen.join(), "00:02,00:01,00:00,04:59,04:58,04:57");
  });

  t.test("item 38 the session's part carries where it began (market.js `from`)", a => {
    const s = (h, m) => session(NY, UTC(2026, 11, 24, h + 5, m));
    a.eq([s(5, 0), s(10, 0), s(17, 0)].map(x => `${x.state}:${x.from}`).join(), `pre:${UTC(2026, 11, 24, 9)},regular:${UTC(2026, 11, 24, 14, 30)},post:${UTC(2026, 11, 24, 21)}`);
    a.ok(!("from" in s(23, 0)), "closed: none"); a.ok(!("from" in session({ instrumentType: "CRYPTOCURRENCY" }, UTC(2026, 11, 24), "BTC-USD")));
  });

  t.test("item 38 Yahoo's live row: folded into the bar it belongs to, or the grid's next bar, never a bar of its own; a live tick widens the forming bar; an ordinary row, a session's last, D / W / M are as before", a => {
    const T0 = UTC(2026, 11, 24, 22) / 1000, meta = { exchangeTimezoneName: "UTC", gmtoffset: 0, instrumentType: "CRYPTOCURRENCY" };
    const ans = (rows, m = meta) => ({ meta: { ...m, regularMarketTime: rows[rows.length - 1][0] }, timestamp: rows.map(r => r[0]),
      indicators: { quote: [{ open: rows.map(r => r[1]), high: rows.map(r => r[2]), low: rows.map(r => r[3]), close: rows.map(r => r[4]), volume: rows.map(r => r[5]) }] } });
    const full = [[T0, 10, 12, 9, 11, 50], [T0 + 300, 11, 11.5, 10.5, 11.2, 40]];
    const p = (rows, iv = "5m", m = meta) => parseCandles(ans(rows, m), iv);
    const folded = p([...full, [T0 + 413, 13, 13, 13, 13, 0]]);
    a.eq(folded.length, 2); a.eq(json(folded[1]), json({ time: T0 + 300, open: 11, high: 13, low: 10.5, close: 13, volume: 40, ts: T0 + 300 }));
    const next = p([...full, [T0 + 613, 8, 8, 8, 8, 0]]);
    a.eq(next.length, 3); a.eq(json(next[2]), json({ time: T0 + 600, open: 8, high: 8, low: 8, close: 8, volume: 0, ts: T0 + 600, live: true }), "the 22:10 bar, not one at 22:10:13");
    a.eq(p([...full, [T0 + 1513, 8, 8, 8, 8, 0]])[2].time, T0 + 1500, "a gap: the grid goes on");
    a.eq(p([...full, [T0 + 600, 8, 8, 8, 8, 0]])[2].live, undefined, "on the grid: an ordinary bar"); a.eq(p([...full, [T0 + 613, 8, 9, 8, 8, 0]]).length, 3); a.eq(p([...full, [T0 + 613, 8, 9, 8, 8, 0]])[2].time, T0 + 613, "a row with a range is not one");
    a.eq(p([...full, [T0 + 613, 8, 8, 8, 8, 3]])[2].time, T0 + 613, "nor one with volume");
    // final audit A10: alone it goes onto the grid too (was: as it came, the stray bar beside the 00:00 one at 00:00 UTC)
    a.eq(json(p([[T0 + 13, 8, 8, 8, 8, 0]])[0]), json({ time: T0, open: 8, high: 8, low: 8, close: 8, volume: 0, ts: T0, live: true }), "alone: its grid's bar");
    a.eq([liveRowStart(0, 3613, 3600), liveRowStart(1800, 5400, 3600), liveRowStart(1800, 5403, 3600), liveRowStart(0, 10, undefined), liveRowStart(10, 5, 60)].join(), "3600,,5400,,", "60-minute bars keep their half hours");
    // New York, 5m: the regular answer's row at 16:00 is on the grid and stays; a daily answer's last row is item 1's
    const ny = UTC(2026, 11, 24, 20, 55) / 1000;
    a.eq(p([[ny, 1, 2, 1, 2, 9], [ny + 300, 2, 2, 2, 2, 0]], "5m", NY).length, 2); a.eq(p([[ny, 1, 2, 1, 2, 9], [ny + 301, 2, 2, 2, 2, 0]], "1d", NY).length, 1);
    // live ticks: the forming bar keeps its open and widens; Yahoo's own row replaces it whole
    const cs = p(full), tick = c => p([...full, [T0 + 613, c, c, c, c, 0]]);
    a.eq(mergeLive(cs, tick(8)).length, 2); a.eq(cs.length, 3);
    for(const c of [9, 7, 8.5]) mergeLive(cs, tick(c));
    a.eq(json([cs[2].open, cs[2].high, cs[2].low, cs[2].close]), json([8, 9, 7, 8.5])); a.eq(cs.length, 3, "one bar however many ticks");
    const m0 = { regularMarketTime: 5 };
    a.ok(sameLiveTick(cs, tick(8.5), m0, m0), "the same last trade: nothing new"); a.ok(!sameLiveTick(cs, tick(8.6), m0, m0)); a.ok(!sameLiveTick(cs, tick(9.5), m0, m0));
    mergeLive(cs, p([...full, [T0 + 600, 8, 9.2, 6.9, 8.4, 77], [T0 + 655, 8.45, 8.45, 8.45, 8.45, 0]]));
    a.eq(json(cs[2]), json({ time: T0 + 600, open: 8, high: 9.2, low: 6.9, close: 8.45, volume: 77, ts: T0 + 600 }), "with the last trade on it");
  });

  t.test("item 38 fix round 1: with extended hours the live row of a new part of the day opens its bar (09:30, 16:00), never joins the part before; without them, on other intervals and within a part as before", a => {
    const at = (h, m, s = 0) => UTC(2026, 11, 24, h + 5, m, s) / 1000, C = NY.currentTradingPeriod, list = p => [[p]];
    const EXT = { ...NY, hasPrePostMarketData: true, tradingPeriods: { pre: list(C.pre), regular: list(C.regular), post: list(C.post) } };
    const ans = (rows, meta, iv = "60m") => parseCandles({ meta: { ...meta, regularMarketTime: rows[rows.length - 1][0] }, timestamp: rows.map(r => r[0]),
      indicators: { quote: [{ open: rows.map(r => r[1]), high: rows.map(r => r[2]), low: rows.map(r => r[3]), close: rows.map(r => r[4]), volume: rows.map(r => r[5]) }] } }, iv);
    const row = (ts, o, h = o, l = o, c = o, v = 0) => [ts, o, h, l, c, v], loc = ts => ts - 18000, show = cs => cs.map(b => `${new Date(b.time * 1000).toISOString().slice(11, 16)}${b.ext ? "/" + b.ext : ""}${b.live ? "*" : ""} ${b.open}-${b.high}-${b.low}-${b.close}`).join("|");
    const pre = [row(at(8, 0), 345, 346, 344, 346, 0), row(at(9, 0), 346.9, 347, 346, 346.5, 0)];
    const open = ans([...pre, row(at(9, 30, 5), 352)], EXT);
    a.eq(show(open), "08:00/pre 345-346-344-346|09:00/pre 346.9-347-346-346.5|09:30* 352-352-352-352"); a.eq(open[2].ts, at(9, 30)); a.eq(open[2].time, loc(at(9, 30)));
    a.eq(json(preMarketRange(open)), json({ hi: 347, lo: 344 }), "the opening print is no pre-market high");
    a.eq(show(ans([...pre, row(at(9, 29, 50), 352)], EXT).slice(1)), "09:00/pre 346.9-352-346-352", "a second before: the pre-market's");
    a.eq(show(ans([...pre, row(at(9, 30), 352)], EXT).slice(2)), "09:30 352-352-352-352", "on the bell: an ordinary bar"); a.eq(show(ans([...pre, row(at(10, 41, 7), 352)], EXT).slice(2)), "10:30* 352-352-352-352", "the part's own grid");
    const reg = [row(at(14, 30), 350, 351, 349, 350, 9), row(at(15, 30), 350, 353, 350, 352, 9)];
    a.eq(show(ans([...reg, row(at(16, 0, 7), 351)], EXT).slice(1)), "15:30 350-353-350-352|16:00/post* 351-351-351-351"); a.eq(show(ans([...reg, row(at(15, 59, 59), 354)], EXT).slice(1)), "15:30 350-354-350-354");
    a.eq(show(ans([...reg, row(at(16, 0, 7), 351)], { ...NY, tradingPeriods: list(C.regular) }).slice(1)), "15:30 350-353-350-351", "regular bars only: its last bar, as before");
    a.eq(show(ans([row(at(9, 25), 346, 347, 346, 346.5, 0), row(at(9, 30, 5), 352)], EXT, "5m")), "09:25/pre 346-347-346-346.5|09:30* 352-352-352-352", "5 minutes: the same bar either way");
    // the next morning's first trade, after hours behind it; a day the list lacks, from currentTradingPeriod
    const eve = [row(at(19, 0), 350, 351, 350, 350.5, 0)], day = 86400; a.eq(show(ans([...eve, row(at(19, 0) + 9 * 3600 + 5, 348)], EXT).slice(1)), "04:00/pre* 348-348-348-348");
    a.eq(show(ans([row(at(15, 30) - day, 350, 351, 350, 350.5, 9), row(at(4, 0, 5), 348)], EXT).slice(1)), "04:00/pre* 348-348-348-348", "no trade after the close: the pre-market's grid all the same");
    const next = { ...EXT, currentTradingPeriod: { pre: { start: C.pre.start + day, end: C.pre.end + day }, regular: { start: C.regular.start + day, end: C.regular.end + day }, post: { start: C.post.start + day, end: C.post.end + day } } };
    a.eq(show(ans([row(at(9, 0) + day, 346, 347, 346, 346.5, 0), row(at(9, 30, 5) + day, 352)], next).slice(1)), "09:30* 352-352-352-352");
    // ticks on the screen: the new bar is made once, widened, and replaced whole by Yahoo's own
    const cs = ans(pre, EXT), tick = c => mergeLive(cs, ans([...pre, row(at(9, 30, 5), c)], EXT)); for(const c of [352, 351, 353.5]) tick(c);
    a.eq(show(cs.slice(1)), "09:00/pre 346.9-347-346-346.5|09:30* 352-353.5-351-353.5"); mergeLive(cs, ans([...pre, row(at(9, 30), 351.9, 354, 350.8, 353, 7), row(at(9, 30, 40), 353.2)], EXT)); a.eq(show(cs.slice(2)), "09:30 351.9-354-350.8-353.2");
    a.eq([liveRowStart(0, 3613, 3600, [1800]), liveRowStart(0, 3613, 3600, [0, 5400]), liveRowStart(0, 5400, 3600, [1800]), liveRowStart(0, 5410, 3600, [1800, 3600])].join(), "1800,3600,,3600");
  });

  t.test("item 38 lines: from the quote, the meta and the bars; a symbol without one of them has none of it", a => {
    const on = Object.fromEntries(LINE_SETS.map(s => [s.id, true])), now = UTC(2026, 11, 24, 15);
    const quote = { symbol: "AAPL", quoteType: "EQUITY", regularMarketPreviousClose: 349.08, bid: 354, ask: 354.1 };
    const meta = { symbol: "AAPL", instrumentType: "EQUITY", regularMarketDayHigh: 354.4, regularMarketDayLow: 345.9, fiftyTwoWeekHigh: 360.83, fiftyTwoWeekLow: 243.42, regularMarketPrice: 354.07, exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: now / 1000, range: "5d", previousClose: 111 };
    const day = UTC(2026, 11, 24) / 1000, x = (h, ext, hi, lo, close = 1) => ({ time: day + h * 3600, open: 1, high: hi, low: lo, close, volume: 1, ts: 0, ...(ext ? { ext } : {}) });
    const cs = [x(-9, null, 9, 8, 340), x(-5, "post", 99, 1, 7), x(5, "pre", 350, 348), x(8, "pre", 351.5, 347.2), x(10, null, 400, 300)];
    const list = chartLines({ on, sym: "AAPL", meta, quote, live: true, bars: cs, interval: "5m", now });
    a.eq(list.map(l => `${l.key}:${l.price}`).join(), "prev:349.08,dayHi:354.4,dayLo:345.9,preHi:351.5,preLo:347.2,yrHi:360.83,yrLo:243.42,bid:354,ask:354.1");
    a.eq(list.map(l => l.title).join(), "Prev close,Day high,Day low,Pre high,Pre low,52W high,52W low,Bid,Ask");
    a.eq(chartLines({ on: {}, sym: "AAPL", meta, quote, live: true, bars: cs, interval: "5m", now }).length, 0);
    a.eq(chartLines({ on: { bidask: true }, sym: "AAPL", meta, quote, live: false, bars: cs, interval: "5m", now }).length, 0, "a quote of another time: no bid, no ask");
    a.eq(chartLines({ on: { bidask: true }, sym: "AAPL", meta, quote: { ...quote, bid: 0 }, live: true, bars: cs, interval: "5m", now }).map(l => l.key).join(), "ask", "Yahoo's 0 is none");
    a.eq(chartLines({ on: { bidask: true }, sym: "MSFT", meta, quote, live: true, bars: cs, interval: "5m", now }).length, 0);
    // no quote: the meta's previousClose only on a one-day range; else the day before in the bars
    const prev = (m, bars, interval) => chartLines({ on: { prev: true }, sym: "AAPL", meta: { ...meta, ...m }, quote: null, bars, interval, now }).map(l => l.price).join();
    a.eq(prev({ range: "1d" }, cs, "5m"), "111"); a.eq(prev({}, cs, "5m"), "340", "the last regular bar of the day before"); a.eq(prev({}, [], "5m"), "");
    const d = [B("2026-11-23", 1, 1, 1, 348), B("2026-11-24", 1, 1, 1, 354)];
    a.eq(prev({}, d, "1d"), "348"); a.eq(prevDayClose(d, "1d", "2026-11-25"), null, "the last bar is not the latest day's"); a.eq(prevDayClose(d, "1wk", "2026-11-24"), null); a.eq(prevDayClose([], "1d", "x"), null);
    a.eq(preMarketRange(cs.slice(0, 2)), null, "no pre-market on the last bar's day"); a.eq(preMarketRange(d), null);
    a.eq(chartLines({ on, sym: "AAPL/SPY", meta: { symbol: "AAPL/SPY" }, quote: null, bars: d, interval: "1d", now }).length, 0);
    a.eq([lineWhy("pre", { intraday: false, ext: false }), lineWhy("pre", { intraday: true, ext: false }), lineWhy("pre", { intraday: true, ext: true })].join("|"), "On an intraday chart with extended hours (EXT)|Needs extended hours (EXT)|No pre-market bars today");
    a.ok(/trades/.test(lineWhy("bidask", { intraday: true, ext: true })) && /ratio/.test(lineWhy("day", { isRatio: true })) && lineWhy("year", {}).length > 0);
    a.eq([lineWhy("pre", { intraday: true, ext: true, extends: false }), lineWhy("bidask", { live: true })].join("|"), "Not for this symbol|Not known for this symbol", "a coin");
    // dotted, in colours of their own, no label of the library's
    const LS = { Dotted: 1 }; for(const th of THEME_IDS){ const p = pal(th), o = k => refLineOptions({ key: k, price: 5 }, p, { LineStyle: LS });
      a.ok(o("prev").lineStyle === 1 && o("prev").axisLabelVisible === false && o("prev").color === p.refLine && o("prev").price === 5); a.ok(o("bid").color === p.bidLine && o("ask").color === p.askLine && o("prev").color !== p.draw, th); }
  });

  t.test("item 38 labels: the library's own alignment, worked by hand (both halves, the edges)", a => {
    const near = (x, y, m) => { a.eq(x.length, y.length, m); x.forEach((v, i) => a.near(v, y[i], 1e-9, m)); };
    near(libAligned([50, 300], 400, 16), [50, 300], "apart: where they are");
    near(libAligned([300, 305, 310], 400, 16), [300, 316, 332], "under the middle: pushed down, nearest the middle first");
    near(libAligned([100, 95, 90], 400, 16), [100, 84, 68], "over it: pushed up");
    // item 41: 5.3.0 heads the lower run with the nearest label over the split, so 4.2's blind spot (two labels either
    // side of the middle covered each other: [195, 205] stayed so) is gone
    near(libAligned([195, 205], 400, 16), [195, 211], "5.3.0: the lower one gives way");
    near(libAligned([3, 398], 400, 16), [8, 392], "inside the axis"); near(libAligned([], 400), [], "none");
    // item 41: split at the main series' own last value (the 4th argument): it stays at its price, the others give way;
    // compare mode measured live on 5.3.0 (SPY's label kept at its price, QQQ's under it: 255 / 271 on a 520 px axis), where
    // 4.2 moved SPY's up (241 / 257)
    near(libAligned([255, 257], 520, LIB_LABEL_H, 255), [255, 255 + LIB_LABEL_H], "the main label stays, a compare's goes under it");
    near(libAligned([257, 255], 520, LIB_LABEL_H, 257), [257, 257 - LIB_LABEL_H], "and over it, the other way round");
    near(libAligned([300, 310, 290, 280], 600, 16, 300), [300, 316, 284, 268], "both ways at once");
    near(libAligned([255, 257], 520, LIB_LABEL_H, 255 - 30), [255, 255 + LIB_LABEL_H], "the split's side decides, not the middle");
    a.near(LIB_LABEL_H, 15.583333, 1e-6); a.near(OWN_LABEL_H, 19.25, 1e-9);
  });

  t.test("item 38 labels: ours never cover one another, the last price or its countdown; lines at the same price share one; the user's own are always shown", a => {
    const L = (key, y, text = "t" + key, over = {}) => ({ key, y, text, title: key, ...over });
    const gaps = (list, taken, h = LABEL_H) => { const all = [...list.map(l => l.at), ...taken].sort((x, y) => x - y); for(let i = 1; i < all.length; i++) a.ok(all[i] - all[i - 1] >= h - 0.02, `${all[i - 1]} and ${all[i]} cover each other`); };
    a.eq(json(layoutLabels([L("a", 50), L("b", 300)], [200], 400).map(l => [l.keys.join(), l.at])), json([["b", 300], ["a", 50]]), "where the lines are");
    const pile = Array.from({ length: 10 }, (_, i) => L("p" + i, 191 + i * 2)), out = layoutLabels(pile, [200, 218], 400, LABEL_H, 120);
    a.eq(out.length, 10); a.eq(layoutLabels(pile, [200, 218], 400).length, 9, "more than 90 px from its line: left out"); gaps(out, [200, 218]);
    const up = out.filter(l => l.y <= 200).sort((x, y) => y.y - x.y); a.ok(up.every((l, i) => !i || l.at < up[i - 1].at), "in the lines' order, away from the last price");
    const same = layoutLabels([L("hi", 100, "360.83"), L("yr", 100.4, "360.83"), L("x", 100, "360.83", { tone: "draw" })], [300], 400);
    a.eq(json(same.map(l => [l.keys.join(), l.title, l.tone])), json([["hi,yr", "hi · yr", undefined], ["x", "x", "draw"]]), "one label for the two; the user's own is another");
    a.eq(layoutLabels([L("a", 50, "1"), L("b", 50.5, "2")], [300], 400).length, 2, "another price: another label");
    a.eq(layoutLabels([L("off", -1), L("below", 401), L("nan", NaN), L("in", 400)], [200], 400).map(l => l.keys[0]).join(), "in", "off the pane: none"); a.eq(layoutLabels([L("e", 399)], [200], 400)[0].at, 391, "inside the axis");
    const full = Array.from({ length: 9 }, (_, i) => 9 + i * 18);
    a.eq(layoutLabels([L("a", 60)], full, 170).length, 0, "no room: left out"); a.eq(layoutLabels([L("a", 60, "x", { keep: true })], full, 170)[0].at, 60, "the user's own: shown anyway");
    a.eq(layoutLabels([L("a", 100)], [100, ...Array.from({ length: 7 }, (_, i) => 82 - i * 18 > 0 ? 82 - i * 18 : null)].filter(v => v != null), 400)[0].at, 118, "the nearer free side"); a.eq(layoutLabels([L("a", 50)], [NaN], 400)[0].at, 50, "no last price on screen");
    a.near(countdownAt([200], 400), 200 + (LIB_LABEL_H + OWN_LABEL_H) / 2, 1e-9); a.near(countdownAt([390], 400), 390 - (LIB_LABEL_H + OWN_LABEL_H) / 2, 1e-9, "over it where the axis ends");
    a.eq([axisText(342.891, "normal", null, 2), axisText(-1.5, "log", null, 2), axisText(110, "pct", 100, 2), axisText(90, "pct", 100, 2), axisText(50, "idx", 200, 2), axisText(5, "pct", 0, 2)].join(), "342.89,−1.50,10.00%,−10.00%,25.00,");
  });

  t.test("item 38 fix round 1 labels: the countdown is against the last price's label and clear of every compare's, wherever the library then puts them", a => {
    const d = (LIB_LABEL_H + OWN_LABEL_H) / 2, H = 600;
    // item 41: the library's labels as 5.3.0 aligns them (split at the main series' own label, the first); the countdown
    // has a fixed coordinate, which 5.3.0 leaves out of its pass, so it moves none of them by construction
    const check = (ys, h = H) => { const lib = libAligned(ys, h, LIB_LABEL_H, ys[0]), at = countdownAt(lib, h);
      if(at != null){ a.ok(at >= OWN_LABEL_H / 2 && at <= h - OWN_LABEL_H / 2, "inside"); for(const y of lib) a.ok(Math.abs(y - at) >= d - 0.011, `${ys}: the countdown at ${at} covers ${y}`); }
      return { at, lib }; };
    const under = (ys, h) => { const r = check(ys, h); a.near(r.at, r.lib[0] + d, 0.02, "under " + ys); }, over = (ys, h) => { const r = check(ys, h); a.near(r.at, r.lib[0] - d, 0.02, "over " + ys); };
    under([200]); under([200, 100]); under([400, 100]); under([400, 480]); under([200, 260]);
    over([400, 410]); over([400, 405]); over([400, 417]); over([200, 215]); over([200, 201]); over([300, 310]); over([595]); over([590, 580].slice(0, 1));
    under([410, 400]); under([215, 200]); under([5]);
    // between two compares: the nearest free place; a whole axis of them: none
    const two = check([400, 410, 390]); a.ok(two.at != null && Math.abs(two.at - two.lib[0]) < 2 * d + LIB_LABEL_H, "next to them");
    const four = check([400, 410, 425, 390]); a.near(four.at, four.lib[3] - d, 0.02, "the nearest, not the first"); check([560, 575, 590, 598]); check([40, 25, 10, 2]);
    a.eq(countdownAt(Array.from({ length: 6 }, (_, i) => 8 + i * 15.6), 100), null);
    // any four labels within a hand's breadth of one another
    let n = 0; for(let a0 = 20; a0 < 600; a0 += 7) for(const o of [[3, -4, 9], [12, 20, -15], [-1, -2, -3], [16, 32, 48], [-18, 18, 36]]){ check([a0, a0 + o[0], a0 + o[1], a0 + o[2]].map(y => Math.min(598, Math.max(2, y)))); n++; } a.ok(n > 400);
  });

  t.test("item 38 saved: the scale's mode (one at most), inverted, locked; the watermark on by default, also in a document from before it, never over a choice made since; the settings", a => {
    const d = defaultDoc(), s0 = stateFromDoc(d);
    a.eq(json([s0.scaleIdx, s0.scaleInvert, s0.scaleLock]), json([false, false, false]));
    const st = { ...s0, scaleIdx: true, scaleInvert: true, scaleLock: true }, saved = normalizeDoc(writeStateToDoc(defaultDoc(), st, ["view"])), s1 = stateFromDoc(saved);
    a.eq(json([s1.scaleLog, s1.scalePct, s1.scaleIdx, s1.scaleInvert, s1.scaleLock]), json([false, false, true, true, true]));
    const both = defaultDoc(); Object.assign(both.view, { scaleLog: true, scalePct: true, scaleIdx: true }); const sb = stateFromDoc(both); a.ok(sb.scaleLog && !sb.scalePct && !sb.scaleIdx);
    Object.assign(both.view, { scaleLog: false }); const sc = stateFromDoc(both); a.ok(sc.scalePct && !sc.scaleIdx);
    const old = defaultDoc(); for(const k of ["candleBasis", "candleVolume", "countdown", "linePrev", "lineDay", "linePre", "lineYear", "lineBidAsk"]) delete old.settings[k];
    for(const k of ["scaleIdx", "scaleInvert", "scaleLock"]) delete old.view[k];
    old.settings.watermark = "off"; const up = normalizeDoc(old);
    a.eq(up.settings.watermark, "symbol-interval"); a.eq(stateFromDoc(up).scaleInvert, false); a.eq(up.settings.countdown, true);
    a.eq(normalizeDoc(up).settings.watermark, "symbol-interval"); up.settings.watermark = "off"; a.eq(normalizeDoc(up).settings.watermark, "off", "turned off since: stays off");
    old.settings.watermark = "symbol"; a.eq(normalizeDoc(old).settings.watermark, "symbol");
    a.eq(json(normPrefs({ candleBasis: "x", candleVolume: 1, countdown: "no", linePrev: "yes" })), json(normPrefs({}))); a.eq(normPrefs({ lineYear: true, countdown: false, candleBasis: "prev" }).lineYear, true);
  });

  t.test("item 38 view: every type swaps in place (no load, the range kept), its points and its markers on the new series; back again", a => {
    const E = { m: null }, { v, m, raf, main, ms } = setup();
    m.ind.events = true; v.setEvents({ dividends: { 1: { amount: 1, date: Date.UTC(2025, 0, 20) / 1000 } } }, m.meta); v.setData({ prec: 2 }); raf.flush();
    main.userRange({ from: 100, to: 200 }); raf.flush();
    const sets = v.stats.mainSetDataCount;
    for(const x of [...TYPE_IDS.slice(1), "candles"]){
      m.type = x; v.setType(); raf.flush();
      a.eq(v.drawnType(), x); const s = ms();
      a.eq(s.data.length, 300, x + ": every bar"); a.eq(s.data[299].time, m.candles[299].time);
      a.ok("close" in s.data[0] === isOhlc(x) && "value" in s.data[0] === !isOhlc(x), x);
      a.eq(s.markers.length, 1, x + ": the dividend's marker"); a.eq(json(main.timeScale().getVisibleLogicalRange()), json({ from: 100, to: 200 }), x + ": the range kept");
      a.eq(main.series.filter(q => q.kind === s.kind && q.options.priceFormat?.type === "price" && q.data.length === 300 && !("crosshairMarkerVisible" in q.options)).length, 1, x + ": one main series");
      if(!["ha"].includes(x)) a.eq(s.data[7][isOhlc(x) ? "close" : "value"], m.candles[7].close);
    }
    a.eq(v.stats.mainSetDataCount, sets, "no data load"); a.ok(!main.removedWithPrimitive); void E;
  });

  t.test("item 38 view: Heikin-Ashi draws its own bars, everything else the real ones; the last price is the real close; live ticks equal a full recompute", a => {
    const { v, m, raf, main, ms } = setup({ type: "ha" });
    const H = haBars(m.candles), pt = i => ms().data[i];
    a.eq(json([pt(5).open, pt(5).high, pt(5).low, pt(5).close]), json([H[5].open, H[5].high, H[5].low, H[5].close]));
    a.eq(v.barAt(5).close, m.candles[5].close, "the legend's bar is the real one"); a.eq(v.drawnBar(5).close, H[5].close); a.eq(v.drawnBar(999), null);
    const real = m.candles[299].close;
    a.near(v.values("sma20")[299], m.candles.slice(280).reduce((s, b) => s + b.close, 0) / 20, 1e-9, "indicators read the real bars");
    const line = () => ms().lines.filter(l => l.options.axisLabelVisible);
    a.eq(line().length, 1); a.eq(line()[0].options.price, real); a.eq(line()[0].options.lineStyle, 2); a.eq(line()[0].options.color, v.scaleInfo().lastLine.color);
    // a tick replaces the last bar, two more come, one of them a long way off
    const last = m.candles[299], mk = (time, o, h, l, c) => ({ time, open: o, high: h, low: l, close: c, volume: 5, ts: 1 });
    const t1 = { ...last, close: last.close - 9, low: last.low - 9 }; m.candles[299] = t1; v.tickBars([t1]);
    const t2 = mk("2025-10-28", 380, 420, 300, 410), t3 = mk("2025-10-29", 410, 411, 300, 305); m.candles.push(t2, t3); v.tickBars([t2, t3]);
    const full = haBars(m.candles); a.eq(full.length, 302);
    for(let i = 296; i < 302; i++){ a.near(v.drawnBar(i).open, full[i].open, 1e-9, "open " + i); a.near(v.drawnBar(i).close, full[i].close, 1e-9, "close " + i); a.near(v.drawnBar(i).low, full[i].low, 1e-9, "low " + i); a.near(ms().data[i].close, full[i].close, 1e-9, "drawn " + i); }
    a.eq(line()[0].options.price, 305, "the line follows the real close"); a.eq(line().length, 1); a.eq(line()[0].options.color, pal("dark").down);
    // the same tick again moves nothing
    const n = ms().lines.length; v.tickBars([t3]); a.eq(ms().lines.length, n);
    // total return: Heikin-Ashi of the bars as drawn
    m.candles.forEach((b, i) => { if(i < 150) b.af = 0.5; }); m.totalReturn = true; v.applyTotalReturn({ force: true }); raf.flush();
    a.near(v.drawnBar(0).close, full[0].close / 2, 1e-9); a.near(ms().data[0].close, full[0].close / 2, 1e-9);
    // another type: the line goes with the series, none is left; back: one again; another symbol's bars: theirs
    m.type = "candles"; v.setType(); raf.flush(); a.eq(v.scaleInfo().lastLine, null); a.eq(v.drawnBar(5), null); a.eq(line().length, 0);
    m.type = "ha"; v.setType(); raf.flush(); a.eq(line().length, 1);
    m.totalReturn = false; m.candles = bars(50, { start: 10 }); v.setData({ prec: 2 }); raf.flush(); a.eq(ms().data.length, 50); a.eq(line()[0].options.price, m.candles[49].close); a.near(v.drawnBar(49).close, haBars(m.candles)[49].close, 1e-9);
    // daily <-> intraday: never two kinds of time at once
    m.interval = "5m"; m.candles = bars(40, { intraday: true }); v.setData({ prec: 2 }); raf.flush(); a.ok(!main.mixed); a.eq(ms().data.length, 40);
    // fix round 1: colours of its own and back: its line stays the app's, with the label; the library's is never drawn
    for(const prefs of [{ watermark: "off", candleBasis: "prev" }, { watermark: "off" }]){ m.prefs = prefs; v.applyLook(); raf.flush(); a.eq(ms().options.priceLineVisible, false, JSON.stringify(prefs)); a.eq(ms().lines.filter(l => l.options.lineStyle === 2).length, 1); a.eq(line().length, 1); a.eq(line()[0].options.price, m.candles[39].close); }
    main.userRange({ from: 2, to: 20 }); raf.flush(); a.eq(line()[0].options.price, m.candles[39].close, "scrolled back too: the real last close");
    // the bar Yahoo never sent: a prepended or replaced array starts over (the index map no longer covers it)
    v.updateBar({ ...m.candles[39], close: 1 }); a.near(ms().data[39].close, haBar({ ...m.candles[39], close: 1 }, v.drawnBar(38)).close, 1e-9);
  });

  t.test("item 38 view: colours by the previous close and by volume: set in place, the range kept, recoloured with the theme, live bars too; the default look draws plain points as before", a => {
    const { v, m, raf, main, ms } = setup();
    a.ok(!("color" in ms().data[3]), "the default: the series colours the bars"); const D = pal("dark");
    main.userRange({ from: 50, to: 90 }); raf.flush();
    m.prefs = { watermark: "off", candleBasis: "prev" }; a.eq(v.applyLook().join(), "candleBasis"); raf.flush();
    const want = i => m.candles[i].close >= m.candles[i - 1].close ? D.up : D.down;
    for(const i of [1, 2, 3, 120, 299]) a.eq(ms().data[i].color, want(i), "bar " + i); a.ok(ms().data[1].borderColor === want(1) && ms().data[1].wickColor === want(1));
    a.eq(json(main.timeScale().getVisibleLogicalRange()), json({ from: 50, to: 90 })); a.eq(ms().options.priceLineColor, want(90), "scrolled back: the label is bar 90's");
    main.userRange({ from: 200, to: 303 }); raf.flush(); a.eq(ms().options.priceLineColor, want(299));
    const b = { ...m.candles[299], close: m.candles[298].close - 1 }; m.candles[299] = b; v.tickBars([b]); a.eq(ms().data[299].color, D.down); a.eq(ms().options.priceLineColor, D.down);
    // fix round 1: the label's colour is its bar's, also one the right edge cuts; the last price's line (ours then) keeps the last bar's
    const own = () => ms().lines.filter(l => l.options.lineStyle === 2);
    a.eq(own().length, 1); a.eq(ms().options.priceLineVisible, false); a.eq(json([own()[0].options.price, own()[0].options.color, own()[0].options.axisLabelVisible]), json([b.close, D.down, false]));
    const ups = [...Array(299).keys()].slice(1).filter(i => want(i) === D.up), dns = [...Array(299).keys()].slice(1).filter(i => want(i) === D.down), cut = ups.find(i => i > 5 && dns.includes(i - 1)), cut2 = dns.find(i => i > 5 && ups.includes(i - 1));
    for(const [to, c] of [[cut, D.up], [cut - 0.6, D.up], [cut - 1, D.down], [cut2 - 0.01, D.down], [cut2 - 1, D.up]]){ main.userRange({ from: to - 5, to }); raf.flush(); a.eq(ms().options.priceLineColor, c, "up to " + to); a.eq(own()[0].options.color, D.down); }
    let wr = 0; const s0 = ms(), ap0 = s0.applyOptions; s0.applyOptions = function(o){ if("priceLineColor" in o) wr++; ap0.call(this, o); }; main.userRange({ from: cut - 5, to: cut }); raf.flush(); wr = 0; main.userRange({ from: cut - 6, to: cut }); raf.flush(); a.eq(wr, 0, "the same colour: nothing written"); s0.applyOptions = ap0;
    main.userRange({ from: 50, to: 303 }); raf.flush(); a.eq(ms().options.priceLineColor, D.down);
    const nb = { time: "2025-10-28", open: 900, high: 901, low: 1, close: b.close + 1, volume: 1, ts: 1 }; m.candles.push(nb); v.tickBars([nb]); a.eq(ms().data[300].color, D.up, "down on the day, up on the bar before");
    m.theme = "light"; v.applyTheme(); raf.flush(); a.eq(ms().data[300].color, pal("light").up); a.eq(ms().options.priceLineColor, pal("light").up);
    m.prefs = { watermark: "off", candleVolume: true }; a.eq(v.applyLook().sort().join(), "candleBasis,candleVolume"); raf.flush();
    a.eq(ms().options.borderVisible, true); const al = i => parseColor(ms().data[i].color).a; a.ok(al(100) > 0.5 && al(100) < 0.7, "an average volume: " + al(100)); a.ok(al(300) < 0.3, "almost none: " + al(300)); a.eq(parseColor(ms().data[100].borderColor).a, 1);
    m.prefs = { watermark: "off" }; v.applyLook(); raf.flush(); a.ok(!("color" in ms().data[3])); a.eq(ms().options.priceLineColor, "", "the library's own again"); a.eq(ms().options.priceLineVisible, true); a.eq(own().length, 0, "and its line");
    m.type = "columns"; v.setType(); raf.flush(); a.eq(ms().data[0].color, pal("light").histUp === ms().data[0].color ? pal("light").histUp : pal("light").histDn); a.ok(ms().options.priceLineColor === pal("light").up || ms().options.priceLineColor === pal("light").down);
    // columns: the range of what is in view, not down to their base
    main.userRange({ from: 10, to: 19 }); raf.flush(); const pr = ms().options.autoscaleInfoProvider(() => ({ priceRange: { minValue: 0, maxValue: 999 } })).priceRange;
    const cl = m.candles.slice(10, 20).map(x => x.close); a.eq(json(pr), json({ minValue: Math.min(...cl), maxValue: Math.max(...cl) }));
    // the markers' size follows the zoom, written only when it changes
    m.type = "markers"; v.setType(); raf.flush(); const r0 = ms().options.pointMarkersRadius; a.eq(r0, markerRadius(10));
    let w = 0; const s = ms(), ap = s.applyOptions; s.applyOptions = function(o){ if("pointMarkersRadius" in o) w++; ap.call(this, o); }; main.userRange({ from: 20, to: 30 }); raf.flush(); a.eq(w, 0, "the same spacing: nothing written");
    main.timeScale().logicalToCoordinate = l => l * 4; main.userRange({ from: 0, to: 250 }); raf.flush(); a.eq(ms().options.pointMarkersRadius, 1.5);
  });

  t.test("item 38 view: the scale: indexed to 100 (overlays not drawn, as in percent), inverted with the markers on the main series (item 41: lightweight-charts 5 places them by the screen; 4.2's hidden series is gone), back again", a => {
    const { v, m, raf, main, ms, calls } = setup();
    m.ind.events = true; v.setEvents({ dividends: { 1: { amount: 1, date: Date.UTC(2025, 0, 20) / 1000 } } }, m.meta); v.setData({ prec: 2 }); raf.flush();
    const mode = () => main.priceScale("right").options.mode, ov = () => main.series.filter(s => s.kind === "Line" && s.options.crosshairMarkerVisible === false);
    const c0 = calls.scale; m.scaleIdx = true; v.applyScaleMode(); raf.flush(); a.eq(mode(), 3); a.eq(calls.scale, c0 + 1, "the overlay is told"); a.ok(ov().length === 2 && ov().every(s => s.options.visible === false)); a.eq(v.scaleInfo().mode, "idx");
    m.scaleIdx = false; m.scaleLog = true; v.applyScaleMode(); a.eq(mode(), 1); a.ok(ov().every(s => s.options.visible !== false)); m.scaleLog = false; v.applyScaleMode(); a.eq(mode(), 0);
    a.ok(!("invertScale" in main.priceScale("right").options), "never written while it is not used");
    const n0 = main.series.length;
    m.scaleInvert = true; v.applyScaleMode(); raf.flush();
    // item 41: 5.x's markers plugin puts "aboveBar" at the bar's low and "belowBar" at its high on an inverted scale (the
    // screen's above / below: its marker code reads priceScale().options().invertScale), so no hidden series is made and
    // the markers stay on the bars (a swapped hidden series would put them over the candles on 5.x)
    a.eq(main.priceScale("right").options.invertScale, true); a.eq(main.series.length, n0, "no hidden series");
    const sets = ms().markerPlugins;
    a.eq(ms().markers.length, 1, "the marker stays on the bars' series"); a.eq(v.scaleInfo().ghost, false); a.eq(ms().markerPlugins, 1, "one markers plugin");
    const b = { ...m.candles[299], high: 999, low: 1 }; m.candles[299] = b; v.tickBars([b]); a.eq(ms().data[299].high, 999, "a live bar");
    // the hover: a dividend's marker is under the bar on the screen, which is its high now (the fake's y is the price)
    const hi = m.candles.findIndex(x => x.time === "2025-01-20"), tip = y => v.eventHit({ time: m.candles[hi].time, point: { x: 1, y } }); m.candles[hi].high = 400; m.candles[hi].low = 300;
    a.ok(tip(401) && !tip(390), "under the high"); m.scaleInvert = false; a.ok(tip(390) && !tip(290)); m.scaleInvert = true;
    // a type swap: the markers move with the main series (its own plugin), as on the scale the right way up
    m.type = "line"; v.setType(); raf.flush(); a.eq(ms().markers.length, 1); a.eq(main.series.length, n0);
    m.type = "hollow"; v.setType(); raf.flush(); a.ok(ms().kind === "Candlestick" && ms().markers.length === 1 && ms().data.length === 300); a.ok(!main.removedWithPrimitive, "each plugin detached before its series went");
    m.candles = bars(80); v.setData({ prec: 2 }); raf.flush(); a.eq(ms().data.length, 80); m.interval = "5m"; m.candles = bars(60, { intraday: true }); v.setData({ prec: 2 }); raf.flush(); a.ok(!main.mixed); a.eq(main.series.length, n0);
    m.interval = "1d"; m.candles = bars(300); v.setEvents({ dividends: { 1: { amount: 1, date: Date.UTC(2025, 0, 20) / 1000 } } }, m.meta); v.setData({ prec: 2 }); raf.flush(); a.eq(ms().markers.length, 1);
    m.scaleInvert = false; v.applyScaleMode(); raf.flush(); a.eq(ms().markers.length, 1); a.eq(main.priceScale("right").options.invertScale, false); a.eq(main.series.length, n0);
    a.ok(sets >= 1);
    // made with it on (a reload): from the first data
    const s2 = setup({ scaleInvert: true, type: "ha" }); a.eq(s2.main.priceScale("right").options.invertScale, true); a.eq(s2.v.scaleInfo().ghost, false); a.ok(s2.v.disposed === false); s2.v.dispose();
  });

  t.test("item 38 view: lock price to bar ratio: the range of the locked height around the bars, the ratio from the auto-fit, kept over a zoom, taken anew by another symbol, a fit, or a drag of the axis; nothing else has a say", a => {
    const { v, m, raf, main, ms } = setup({}, { plot: { width: 1000, height: 1001 } });
    let sp = 10; main.timeScale().logicalToCoordinate = l => l * sp;
    const prov = () => ms().options.autoscaleInfoProvider, ask = (lo, hi, margins) => prov()(() => ({ priceRange: { minValue: lo, maxValue: hi }, ...(margins ? { margins } : {}) })).priceRange;
    a.eq(json(ask(100, 200)), json({ minValue: 100, maxValue: 200 }), "off: the library's own");
    const ov = () => main.series.find(s => s.kind === "Line" && s.options.crosshairMarkerVisible === false);
    m.scaleLock = true; v.applyScaleMode();
    a.eq(json(ask(100, 200)), json({ minValue: 100, maxValue: 200 }), "turned on: nothing moves"); const K = v.scaleInfo().ratio; a.near(K, 100 / (1001 * 0.7 - 1) * 10, 1e-9);
    a.eq(ov().options.autoscaleInfoProvider(() => ({ x: 1 })), null, "the averages have no part");
    sp = 20; let r = ask(140, 180); a.near(r.maxValue - r.minValue, 50, 1e-9, "zoomed in twice: half the height"); a.near((r.maxValue + r.minValue) / 2, 160, 1e-9, "around the bars in view");
    sp = 5; r = ask(100, 200); a.near(r.maxValue - r.minValue, 200, 1e-9); a.near(v.scaleInfo().ratio, K, 1e-12);
    r = ask(100, 200, { above: 10, below: 20 }); a.near((r.maxValue - r.minValue) / (1001 * 0.7 - 31) * 5, K, 1e-9, "the markers' room is left out of the height");
    // another symbol: held until its range is in place, then its own
    m.symbol = "X"; m.meta = { symbol: "X" }; m.candles = bars(200, { start: 1000 }); v.setData({ prec: 2 });
    a.eq(json(ask(1000, 1200)), json({ minValue: 1000, maxValue: 1200 }), "not yet"); a.eq(v.scaleInfo().ratio, null);
    raf.flush(); ask(1000, 1200); a.near(v.scaleInfo().ratio, 200 / (1001 * 0.7 - 1) * 5, 1e-9);
    // the axis dragged: the library stopped fitting; on release the scale it shows is the ratio
    const ps = main.priceScale("right"); a.eq(v.relock(), false, "nothing to do while it fits");
    ps.options.autoScale = false; ms().coordinateToPrice = y => 5000 - 2 * y; a.eq(v.relock(), true); a.eq(ps.options.autoScale, true); a.near(v.scaleInfo().ratio, 2 * 5, 1e-9, "2 a px at 5 px a bar");
    v.fitPrice(); a.eq(v.scaleInfo().ratio, null, "fit: taken anew"); ask(1000, 1100); a.near(v.scaleInfo().ratio, 100 / (1001 * 0.7 - 1) * 5, 1e-9);
    // log: equal percentages; percent and indexed: the library scales nothing by hand, no lock
    m.scaleLog = true; v.applyScaleMode(); ask(100, 400); sp = 10; r = ask(100, 400); a.near(r.maxValue / r.minValue, 2, 1e-9, "half of ln 4"); a.near(Math.sqrt(r.maxValue * r.minValue), 200, 1e-9);
    a.eq(json(ask(-5, 10)), json({ minValue: -5, maxValue: 10 }), "no log of a negative price");
    m.scaleLog = false; m.scalePct = true; v.applyScaleMode(); a.eq(v.scaleInfo().lock, false); a.eq(json(ask(100, 200)), json({ minValue: 100, maxValue: 200 })); m.scalePct = false; v.applyScaleMode(); a.eq(v.scaleInfo().lock, true);
    // a scale dragged before it is turned on is the ratio
    m.scaleLock = false; v.applyScaleMode(); ps.options.autoScale = false; m.scaleLock = true; v.applyScaleMode(); a.eq(ps.options.autoScale, true); a.near(v.scaleInfo().ratio, 2 * 10, 1e-9);
    m.scaleLock = false; v.applyScaleMode(); a.eq(v.scaleInfo().ratio, null); a.eq(json(ov().options.autoscaleInfoProvider(() => ({ x: 1 }))), json({ x: 1 }), "off: the averages again");
  });

  t.test("item 38 view: the optional lines: on their own symbol's bars only, in the auto-scale, moved in place by a tick, kept through a type swap, recoloured", a => {
    const { v, m, raf, main, ms } = setup({ symbol: "AAPL", meta: { symbol: "AAPL", chartPreviousClose: 99 } });
    const list = [{ key: "prev", set: "prev", price: 349, title: "Prev close" }, { key: "bid", set: "bidask", price: 350, title: "Bid" }];
    a.eq(v.setRefLines("AAPL", list), true); a.eq(v.setRefLines("aapl", list.map(x => ({ ...x }))), false, "the same list: nothing done");
    a.eq(v.refInfo().map(l => `${l.key}@${l.price}/${l.style}`).join(), "prev@349/1,bid@350/1"); const D = pal("dark"); a.eq(v.refInfo().map(l => l.color).join("|"), [D.refLine, D.bidLine].join("|"));
    const prov = ms().options.autoscaleInfoProvider; a.eq(prov(() => ({ priceRange: { minValue: 300, maxValue: 340 } })).priceRange.maxValue, 350, "near the bars: in view"); a.eq(prov(() => ({ priceRange: { minValue: 339, maxValue: 340 } })).priceRange.maxValue, 340, "far from an intraday's: off screen");
    const pls = ms().lines.slice(); v.setRefLines("AAPL", [{ ...list[0] }, { ...list[1], price: 351 }]); a.ok(ms().lines.every((l, i) => l === pls[i]), "moved, not made again"); a.eq(v.refInfo()[1].price, 351);
    v.setPriceLines([5]); a.eq(ms().lines.length, 2, "item 37: the user's line is the drawing overlay's"); a.eq(v.linePriceInfo().length, 1); v.setPriceLines([]); a.eq(v.refInfo().length, 2, "apart from the user's lines");
    m.type = "step"; v.setType(); raf.flush(); a.eq(v.refInfo().length, 2); a.eq(ms().lines.length, 2); m.theme = "light"; v.applyTheme(); a.eq(v.refInfo()[1].color, pal("light").bidLine);
    m.symbol = "MSFT"; m.meta = { symbol: "MSFT" }; v.setData({ prec: 2 }); raf.flush(); a.eq(v.refInfo().length, 0, "another symbol's bars"); a.eq(ms().lines.length, 0);
    v.setRefLines("MSFT", [{ key: "x", price: NaN }]); a.eq(v.refInfo().length, 0); v.setRefLines("MSFT", null); a.eq(v.refInfo().length, 0); void main;
  });

  t.test("item 38 view: the labels on the price axis: every line's, and the countdown under the last price, in view only; a second costs no layout; nothing of the user's is dropped", a => {
    const { v, m, raf, main, ms, vol } = setup({ symbol: "AAPL", meta: { symbol: "AAPL", chartPreviousClose: 99 }, candles: bars(100, { start: 200 }) }, { plot: { width: 900, height: 600 } });
    const D = pal("dark"), prim = v.axisPrimitive(), last = m.candles[99].close;          // the fake's y is the price
    const top = () => main.series[main.series.length - 1], rides = () => main.series.filter(s => s.primitives.includes(prim)).length === 1 && top().primitives.includes(prim);
    a.ok(rides()); a.eq(v.axisInfo().list.length, 0); a.eq(v.axisInfo().countdown, null); a.eq(prim.priceAxisViews().length, 0);
    const upd0 = top().primitiveUpdates; a.eq(v.setCountdown("04:59"), true, "the last bar is in view"); a.eq(top().primitiveUpdates, upd0 + 1, "it appears: laid out");
    const cd = v.axisInfo().countdown; a.eq(cd.text, "04:59"); a.near(cd.at, last + (LIB_LABEL_H + OWN_LABEL_H) / 2, 1e-9); a.eq(cd.back, D.down); a.ok(/white|black/.test(cd.ink));
    v.setCountdown("04:59"); v.setCountdown("04:58"); a.eq(top().primitiveUpdates, upd0 + 1, "the next second: no new layout"); v.setCountdown("1:00:00"); a.eq(top().primitiveUpdates, upd0 + 2, "another width: laid out");
    const v1 = prim.priceAxisViews(); a.ok(prim.priceAxisViews() === v1, "the library knows the views by identity: unchanged, the same array"); a.eq(v1[0].coordinate(), v1[0].fixedCoordinate()); a.eq(v1[0].text(), "1:00:00");
    v.setPriceLines([last, 250]); v.setAlerts("AAPL", [{ id: "a1", price: last + 1, title: "🔔 above" }]); v.setPosition("AAPL", { price: 240, title: "Avg cost 240.00" });
    v.setLevels("AAPL", [{ key: "s", price: 230, title: "Support", group: "levels" }]); v.setRefLines("AAPL", [{ key: "lo", set: "day", price: 230, title: "Day low" }, { key: "hi", set: "day", price: last + 2, title: "Day high" }]);
    const info = v.axisInfo(), by = k => info.list.find(l => l.keys.includes(k));
    a.eq(info.list.length, 6); a.eq(by("s").title, "Support · Day low", "one label for the two"); a.eq(by("line1").at, 250); a.eq(by("line1").back, D.draw); a.eq(by("alerta1").title, "🔔 above"); a.eq(by("alerta1").ink, D.alertText); a.eq(by("pos").back, D.posLine); a.eq(by("s").back, D.levelLabel);
    const ats = [last, info.countdown.at, ...info.list.map(l => l.at)].sort((x, y) => x - y); for(let i = 1; i < ats.length; i++) a.ok(ats[i] - ats[i - 1] >= 17, `${ats[i - 1]} / ${ats[i]}`);
    a.ok(ms().lines.every(l => l.options.axisLabelVisible === false), "the library labels none of them"); a.ok(v.alertInfo()[0].title === "🔔 above" && v.positionInfo().line.title === "Avg cost 240.00", "their words are kept");
    v.moveAlertLine("a1", 260, "🔔 above 260"); a.eq(v.axisInfo().list.find(l => l.keys.includes("alerta1")).at, 260, "a drag"); a.eq(v.axisInfo().list.find(l => l.keys.includes("alerta1")).title, "🔔 above 260");
    // the pane's titles
    const drawnText = []; prim.renderer().draw({ useMediaCoordinateSpace: f => f({ context: new Proxy({ measureText: s => ({ width: s.length * 6 }), fillText: s => drawnText.push(s) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true }), mediaSize: { width: 900, height: 600 } }) });
    a.eq(drawnText.sort().join(), [...prim.titles()].sort().join()); a.ok(drawnText.includes("Support · Day low") && drawnText.length === 4);
    // percent: as the axis reads
    m.scalePct = true; v.applyScaleMode(); raf.flush(); a.eq(v.axisInfo().list.find(l => l.keys.includes("line1")).text, axisText(250, "pct", m.candles[0].close, 2)); m.scalePct = false; v.applyScaleMode(); raf.flush();
    // scrolled back: the library's label is another bar's, so there is no countdown; its caller stops counting
    main.userRange({ from: 10, to: 60 }); raf.flush(); a.eq(v.axisInfo().countdown, null); a.eq(v.lastInView(), false); a.eq(v.setCountdown("00:59"), false);
    main.userRange({ from: 10, to: 110 }); raf.flush(); a.eq(v.axisInfo().countdown.text, "00:59"); v.setCountdown(null); a.eq(v.axisInfo().countdown, null);
    // fix round 1: the library labels bar ceil(to): a bar the right edge cuts; ours keep clear of that one's price
    v.setPriceLines([]); v.setAlerts("AAPL", []); v.setPosition("AAPL", null); v.setLevels("AAPL", []); v.setRefLines("AAPL", []);
    const c = i => m.candles[i].close, free = (at, y) => Math.abs(at - y) >= 17; m.candles[61] = { ...m.candles[61], close: 333 }; m.candles[60] = { ...m.candles[60], close: 280 }; v.setData({ prec: 2 }); raf.flush();
    for(const [to, idx] of [[60.4, 61], [61, 61], [60.01, 61], [60, 60]]){ main.userRange({ from: 10, to }); raf.flush(); v.setPriceLines([c(idx)]); a.ok(free(v.axisInfo().list[0].at, c(idx)), `to ${to}: beside bar ${idx}'s label`); v.setPriceLines([c(121 - idx)]); a.eq(v.axisInfo().list[0].at, c(121 - idx), "and the other bar's price is free"); }
    v.setPriceLines([]); v.setCountdown("00:59"); for(const to of [98.6, 99, 98.5, 110]){ main.userRange({ from: 10, to }); raf.flush(); a.near(v.axisInfo().countdown.at, c(99) + (LIB_LABEL_H + OWN_LABEL_H) / 2, 1e-9, "the last bar cut by the edge: under its own price, to " + to); }
    // a compare's label: the countdown keeps clear of the one the library draws (the same bar's value)
    const cmpBars = (d, k = null) => m.candles.map((b, i) => ({ ...b, close: c(99) + (i === k ? 300 : d) })), put = list => { v.setCompares([{ sym: "QQQ", ci: 0, bars: list, interval: m.interval, asOf: 0, last: null }]); raf.flush(); return v.axisInfo().countdown.at - c(99); }, dd = (LIB_LABEL_H + OWN_LABEL_H) / 2;
    main.userRange({ from: 10, to: 110 }); raf.flush(); a.near(put(cmpBars(90)), dd, 1e-9, "far off: under"); a.near(put(cmpBars(10)), -dd, 1e-9, "just under the last price: over it"); main.userRange({ from: 10, to: 98.6 }); raf.flush(); a.near(put(cmpBars(10, 98)), -dd, 1e-9, "its value at the bar cut by the edge"); v.setCompares([]); raf.flush();
    v.setPriceLines([last, 250]); v.setAlerts("AAPL", [{ id: "a1", price: 260, title: "x" }]); v.setPosition("AAPL", { price: 240, title: "Avg cost 240.00" }); v.setLevels("AAPL", [{ key: "s", price: 230, title: "Support", group: "levels" }]); v.setRefLines("AAPL", [{ key: "lo", set: "day", price: 230, title: "Day low" }, { key: "hi", set: "day", price: last + 2, title: "Day high" }]); v.setCountdown(null);
    m.type = "line"; v.setType(); raf.flush(); a.ok(rides(), "moved with a type swap"); a.ok(!main.removedWithPrimitive); a.eq(v.axisInfo().list.length, 6); void vol;
    main.plot = null; a.eq(v.axisInfo(), null, "no size yet: nothing"); v.dispose(); a.eq(prim.priceAxisViews().length, 0);
    a.eq(createAxisPrimitive(() => ({ list: [], countdown: null })).priceAxisViews().length, 0, "not attached");
  });

  t.test("item 41 fix round 1 view: the library's labels are predicted with 5.3.0's split at the main series' own label (axisSpec hands it to libAligned): a compare just over the last price, across the axis' middle, gives way; the last price's label and the countdown stay at its price", a => {
    const { v, m, raf, main } = setup({ symbol: "AAPL", meta: { symbol: "AAPL", chartPreviousClose: 99 }, candles: bars(100, { start: 200 }) }, { plot: { width: 900, height: 600 } });
    // the fake's y is the price: the last close at 305, under the axis' middle (300); the compare's last value at 295, over it
    // and within a label's height (4.2's middle split would keep the compare's label and move the last price's down to 310.6)
    m.candles[99] = { ...m.candles[99], open: 304, high: 306, low: 303, close: 305 }; v.setData({ prec: 2 }); raf.flush();
    main.userRange({ from: 10, to: 110 }); raf.flush();
    v.setCompares([{ sym: "QQQ", ci: 0, bars: m.candles.map(b => ({ ...b, close: 295 })), interval: m.interval, asOf: 0, last: null }]); raf.flush();
    v.setCountdown("00:59");
    const info = v.axisInfo(), d = (LIB_LABEL_H + OWN_LABEL_H) / 2;
    a.eq(info.names.map(x => x.title).join(), "QQQ");
    a.near(info.names[0].at, 305 - LIB_LABEL_H, 1e-9, "the compare's name goes over the last price's label, which keeps its price (5.3.0)");
    a.near(info.countdown.at, 305 + d, 1e-9, "the countdown under the last price's own label, at the last price");
    // the app's own labels keep clear of the library's labels where 5.3.0 puts them
    v.setPriceLines([306]); const own = v.axisInfo().list[0];
    for(const y of [305, 305 - LIB_LABEL_H, 305 + d]) a.ok(Math.abs(own.at - y) >= 17, `our label at ${own.at} is clear of ${y}`);
    v.setPriceLines([]); v.setCompares([]); v.dispose();
  });

  t.test("item 38 fix round 2 view: the labels ride on the last series made, whatever comes and goes, so no overlay, compare or marker is drawn over a title; never on a series taken away", a => {
    const { v, m, raf, main, ms, vol } = setup({ symbol: "AAPL", meta: { symbol: "AAPL" } }, { plot: { width: 900, height: 600 } });
    const prim = v.axisPrimitive(), top = () => main.series[main.series.length - 1];
    const ok = what => { raf.flush(); const on = main.series.filter(s => s.primitives.includes(prim)); a.ok(on.length === 1 && on[0] === top() && v.axisHost() === top(), what); a.ok(!main.removedWithPrimitive, what + ": off a series before it goes"); a.eq(prim.priceAxisViews().length, v.axisInfo().list.length, what + ": they are drawn"); return on[0]; };
    v.setPriceLines([101, 102]); ok("made"); const ind = over => { m.ind = { ...m.ind, ...over }; v.syncIndicators(); };
    ind({ sma20: false, sma50: false, sma200: false, ema9: false, ema20: false, ema21: false, ema50: false, bb: false, vwap: false }); a.ok(ok("no overlay") === vol(), "the volume bars are the last");
    ind({ sma20: true }); a.eq(ok("an overlay turned on").kind, "Line"); ind({ bb: true }); ok("three series of one overlay"); ind({ sma20: false }); ok("one of two off");
    // an overlay hidden by its eye keeps them: the library draws a hidden series' primitive
    m.indHidden = { bb: true }; v.applyHidden(); ok("hidden"); m.indHidden = {}; v.applyHidden();
    const cmp = (...syms) => v.setCompares(syms.map((sym, ci) => ({ sym, ci, bars: m.candles.map(b => ({ ...b, close: b.close + 1 })), interval: m.interval, asOf: 0, last: null })));
    cmp("QQQ"); const q = ok("a compare"); a.eq(q.options.title ?? "", q.options.title ?? ""); cmp("QQQ", "IWM"); ok("two"); cmp("IWM"); ok("the first of them taken out"); cmp("IWM", "DIA"); cmp("IWM"); ok("the last of them taken out");
    ind({ sma20: true }); ok("an overlay under a compare"); cmp(); ok("no compare");
    // item 41: on 5.x an inverted scale makes no hidden markers' series (the markers plugin places them by the screen):
    // the labels stay on the last series made
    m.ind.events = true; m.scaleInvert = true; v.applyScaleMode(); a.ok(ok("inverted: no series of its own") === top() && !v.scaleInfo().ghost); cmp("QQQ"); ok("a compare over it"); m.scaleInvert = false; v.applyScaleMode(); ok("not inverted"); m.scaleInvert = true; v.applyScaleMode(); ok("again: the last made"); m.scaleInvert = false; v.applyScaleMode(); ok("and gone");
    for(const type of TYPE_IDS){ m.type = type; v.setType(); ok(type); } m.type = "candles"; v.setType(); ok("candles");
    m.theme = "light"; v.applyTheme(); ok("a theme"); m.candles = bars(50); v.setData({ prec: 2 }); ok("new bars"); m.interval = "5m"; m.candles = bars(60, { intraday: true }); v.setData({ prec: 2 }); ok("intraday"); m.symbol = "A/B"; m.meta = { symbol: "A/B" }; v.setData({ prec: 2 }); ok("a ratio"); cmp();
    ind({ sma20: false, bb: false }); a.ok(ok("none left") === vol()); a.ok(main.series.indexOf(ms()) < main.series.indexOf(vol()), "the order of the rest is as before");
    v.dispose(); a.eq(v.axisHost(), null); a.eq(main.series.filter(s => s.primitives.length).length, 0, "detached with the view");
  });

  t.test("item 38 view: the watermark names the symbol of the bars on screen while another one loads", a => {
    const { v, m, raf, main } = setup({ symbol: "AAPL", meta: { symbol: "AAPL" }, prefs: {} });
    a.eq(watermarkOf(main).text, "AAPL · D"); a.ok(watermarkOf(main).fontSize >= 60);
    m.symbol = "MSFT"; m.theme = "light"; v.applyTheme(); raf.flush(); a.eq(watermarkOf(main).text, "AAPL · D", "MSFT is not here yet");
  });

  t.test("item 38 legend: the Heikin-Ashi close beside the real one, nothing without", a => {
    const L = legendLayout({ overlays: [], panes: [], vol: true }, []), b = B("2026-11-24", 348.12, 354.37, 345.88, 354.07);
    const r = legendReadout(b, null, 0, { regularMarketPrice: 354 }, L, () => null, 1, () => "x", { open: 349.1, close: 350.61 });
    a.eq([r.c, r.ha, r.haCls].join(), "354.07,350.61,up"); a.eq(legendReadout(b, null, 0, {}, L, () => null, 1, () => "x", { open: 352, close: 350 }).haCls, "down"); a.eq(legendReadout(b, null, 0, {}, L, () => null).ha, "");
  });
}
