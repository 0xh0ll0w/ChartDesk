/* Item 19: extended-hours candles. The classification of each bar from Yahoo's trading periods
   (extended.js), the bands the chart shades (extBands / updateBands / bandRects), VWAP's reset at
   the regular open (indicators.js vwapSessionKey), the chart view's band primitive and
   half-opacity volume on the fake library, the legend / image strings and the saved toggle.
   Fix round 1: the window the toggle keeps (extToggleRange). */
import { extClassifier, hasExtendedPeriods, markExtended, extBands, updateBands, sameBands, bandRects,
         extToggleRange, EXT_LABELS } from "../js/extended.js";
import { parseCandles, mergeLive, liveRangeFor } from "../js/candles.js";
import { offsetFnFor } from "../js/time.js";
import { fmtTime } from "../js/format.js";
import { track, updateLast, vwapDayKey, vwapSessionKey, VWAP_CARRY } from "../js/indicators.js";
import { createChartView, volColor } from "../js/chart.js";
import { pal } from "./css-tokens.js";            // item 42: palettes from css/tokens.css
import { legendTitle, legendReadout, legendLayout, EXT_TITLE } from "../js/legend-model.js";
import { shotHeader } from "../js/shot-layout.js";
import { defaultDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { viewKey, liveMergeAllowed } from "../js/requests.js";
import { chartReq } from "../js/api-routes.js";
import { chartCacheKey } from "../js/switching.js";
import { state, extOn } from "../js/state.js";
import { fakeLwc, frames, bars, model } from "./chart.test.js";
import { seeded } from "./market.test.js";

const json = o => JSON.stringify(o);
const p = (start, end) => ({ timezone: "EST", start, end, gmtoffset: -18000 });

/* AAPL's real periods from the 5m range=5d includePrePost answer fetched 2026-11-15 (Mon Nov 9 to
   Fri Nov 13, New York): pre 04:00-09:30, regular 09:30-16:00, post 16:00-20:00. */
const PRE = [[1794214800, 1794234600], [1794301200, 1794321000], [1794387600, 1794407400], [1794474000, 1794493800], [1794560400, 1794580200]];
const REG = [[1794234600, 1794258000], [1794321000, 1794344400], [1794407400, 1794430800], [1794493800, 1794517200], [1794580200, 1794603600]];
const POST = [[1794258000, 1794272400], [1794344400, 1794358800], [1794430800, 1794445200], [1794517200, 1794531600], [1794603600, 1794618000]];
const periods = list => list.map(([s, e]) => [p(s, e)]);
const AAPL_META = {
  symbol: "AAPL", currency: "USD", exchangeName: "NMS", fullExchangeName: "NasdaqGS", instrumentType: "EQUITY",
  gmtoffset: -18000, exchangeTimezoneName: "America/New_York", regularMarketTime: 1794603601, regularMarketPrice: 356.27,
  hasPrePostMarketData: true, chartPreviousClose: 349.51,
  currentTradingPeriod: { pre: p(...PRE[4]), regular: p(...REG[4]), post: p(...POST[4]) },
  tradingPeriods: { pre: periods(PRE), regular: periods(REG), post: periods(POST) },
};
/* The answer's rows, shaped as the real one: every 5 minutes from the pre-market open (Wednesday's
   first trade came at 05:20) to 18:55 (Mon-Thu: no later trades) or 19:55 (Friday), plus Friday's
   off-grid 19:59:40 row. Extended-hours volume is 0, as in Yahoo's 5m data. */
function aaplRows(){
  const ts = [];
  for(let d = 0; d < 5; d++){
    const from = PRE[d][0] + (d === 2 ? 80 * 60 : 0), to = d === 4 ? POST[d][1] - 300 : POST[d][0] + 175 * 60;
    for(let t = from; t <= to; t += 300) ts.push(t);
  }
  ts.push(1794617980);
  return ts;
}
function answer(ts, meta = AAPL_META, { volume } = {}){
  const c = ts.map((t, i) => 350 + Math.sin(i / 7) * 3);
  const inReg = t => REG.some(([s, e]) => t >= s && t < e);
  return { meta: JSON.parse(json(meta)), timestamp: ts.slice(),
           indicators: { quote: [{ open: c.map(x => x - 0.1), high: c.map(x => x + 0.4), low: c.map(x => x - 0.4), close: c,
                                   volume: volume ? ts.map(volume) : ts.map(t => (inReg(t) ? 100000 : 0)) }] } };
}
/* intraday bars in exchange-local seconds: day `d` (days since 1970), local "HH:MM", ext kind */
const at = (d, hm) => { const [h, m] = hm.split(":").map(Number); return d * 86400 + h * 3600 + m * 60; };
function bar(time, close, volume, ext){
  const b = { time, open: close - 0.5, high: close + 1, low: close - 1, close, volume, ts: time + 18000 };
  if(ext) b.ext = ext;
  return b;
}
const hosts = () => ({ main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } });
function view(over){
  const raf = frames(), f = fakeLwc({ raf }), m = model(over);
  const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf });
  return { raf, f, m, v };
}
const mainSeriesOf = f => f.charts[0].series.find(s => ["Candlestick", "Bar", "Line", "Area", "Baseline"].includes(s.kind));
const volSeriesOf = f => f.charts[0].series.find(s => s.kind === "Histogram");
/** A fake fancy-canvas target recording fillRect calls (bitmap space, pixel ratio r). */
function target(width, height, r = 1){
  const rects = [];
  const ctx = { fillStyle: null, fillRect(x, y, w, h){ rects.push({ x, y, w, h, color: this.fillStyle }); } };
  return { rects, useBitmapCoordinateSpace: fn => fn({ context: ctx, bitmapSize: { width: width * r, height: height * r },
                                                       horizontalPixelRatio: r, verticalPixelRatio: r }) };
}

export default function(t){
  t.test("item 19: AAPL's real extended periods classify every bar; an answer without them marks nothing", a => {
    const ts = aaplRows(), meta = AAPL_META;
    a.ok(hasExtendedPeriods(meta), "the {pre, regular, post} object form");
    a.ok(!hasExtendedPeriods({ tradingPeriods: periods(REG) }), "the regular-only array form (EXT off, or ^GSPC / BTC-USD / GC=F with it on)");
    const cls = extClassifier(meta, offsetFnFor(meta, ts));
    for(const [x, want] of [[1794214800, "pre"], [1794234300, "pre"], [1794234600, null], [1794257700, null], [1794258000, "post"],
                            [1794268500, "post"], [1794617980, "post"], [1794580200, null], [1794580199, "pre"]])
      a.eq(cls(x), want, `ts ${x} -> ${want}`);
    a.eq(cls(NaN), null);

    const cs = parseCandles(answer(ts), "5m");
    a.eq(cs.length, ts.length);
    const bands = extBands(cs);
    a.eq(bands.length, 10, "two bands per day for 5 days");
    a.eq(bands.map(b => b.kind).join(), "pre,post,pre,post,pre,post,pre,post,pre,post");
    const hhmm = i => fmtTime(cs[i].time).slice(11);
    for(let d = 0; d < 5; d++){
      const pre = bands[2 * d], post = bands[2 * d + 1];
      a.eq(hhmm(pre.from), d === 2 ? "05:20" : "04:00", `day ${d}: pre-market from`);
      a.eq(hhmm(pre.to), "09:25", `day ${d}: pre-market to`);
      a.eq(hhmm(pre.to + 1), "09:30", `day ${d}: the regular open is not shaded`);
      a.ok(!("ext" in cs[pre.to + 1]) && !("ext" in cs[post.from - 1]), `day ${d}: regular bars carry no ext`);
      a.eq(hhmm(post.from - 1), "15:55"); a.eq(hhmm(post.from), "16:00", `day ${d}: after hours from 16:00`);
      a.eq(hhmm(post.to), d === 4 ? "19:59" : "18:55", `day ${d}: after hours to`);
      a.eq(post.from - pre.to - 1, 78, `day ${d}: 78 regular bars between`);
    }
    // the same rows answered without extended hours (as Yahoo does with includePrePost=false or
    // for a symbol without them): exactly the bars parsed before item 19
    const plain = { ...AAPL_META, tradingPeriods: periods(REG) };
    const cp = parseCandles(answer(ts, plain), "5m");
    a.ok(cp.every(b => !("ext" in b)), "no bar marked");
    a.eq(extBands(cp).length, 0, "no band");
    a.ok(markExtended(cp, plain) === cp && cp.every(b => !("ext" in b)), "markExtended leaves such bars alone");
    a.eq(json(cp), json(cs.map(({ ext, ...b }) => b)), "otherwise the same bars");
    // daily bars are never marked (D/W/M are regular-session)
    const daily = parseCandles({ ...answer([1794234600, 1794321000]), meta: { ...AAPL_META } }, "1d");
    a.ok(daily.every(b => !("ext" in b)));
  });

  t.test("item 19: a day no period covers is classified by local clock time, DST-aware across the 2026-11-01 change", a => {
    const u = (d, h, m = 0) => Date.UTC(2026, 9, d, h, m) / 1000;     // October 2026, UTC
    // only Friday Oct 30 (EDT, UTC-4) is known: pre 04:00-09:30, regular 09:30-16:00, post 16:00-20:00
    const meta = { gmtoffset: -18000, exchangeTimezoneName: "America/New_York",
                   tradingPeriods: { pre: [[p(u(30, 8), u(30, 13, 30))]], regular: [[p(u(30, 13, 30), u(30, 20))]], post: [[p(u(30, 20), u(31, 0))]] } };
    const mon = (h, m = 0) => Date.UTC(2026, 10, 2, h, m) / 1000;      // Monday Nov 2 (EST, UTC-5), UTC
    const ts = [u(30, 8), u(30, 13, 25), u(30, 13, 30), u(30, 20), mon(9), mon(13, 30), mon(14, 25), mon(14, 30), mon(20, 55), mon(21),
                Date.UTC(2026, 10, 3, 0, 55) / 1000];
    const cls = extClassifier(meta, offsetFnFor(meta, ts));
    a.eq(cls(u(30, 8)), "pre", "Fri 04:00 EDT, by its period"); a.eq(cls(u(30, 13, 30)), null); a.eq(cls(u(30, 20)), "post");
    a.eq(cls(mon(9)), "pre", "Mon 04:00 EST");
    a.eq(cls(mon(13, 30)), "pre", "Mon 08:30 EST is pre-market (a constant EDT offset would call it the 09:30 open)");
    a.eq(cls(mon(14, 25)), "pre", "Mon 09:25 EST"); a.eq(cls(mon(14, 30)), null, "Mon 09:30 EST opens");
    a.eq(cls(mon(20, 55)), null, "Mon 15:55 EST"); a.eq(cls(mon(21)), "post", "Mon 16:00 EST");
    a.eq(cls(Date.UTC(2026, 10, 3, 0, 55) / 1000), "post", "Mon 19:55 EST");
    // the bars of such an answer: both days read 04:00 local and are pre-market (item 2's shift)
    const cs = parseCandles({ meta, timestamp: ts, indicators: { quote: [{ open: ts.map(() => 1), high: ts.map(() => 2),
                low: ts.map(() => 0.5), close: ts.map(() => 1.5), volume: ts.map(() => 0) }] } }, "5m");
    a.eq(fmtTime(cs[0].time).slice(11), "04:00"); a.eq(fmtTime(cs[4].time).slice(11), "04:00");
    a.eq(cs.map(b => b.ext || "-").join(), "pre,pre,-,post,pre,pre,pre,-,-,post,post");
    // currentTradingPeriod supplies a day the list lacks
    const withCtp = { ...meta, currentTradingPeriod: { pre: p(mon(9), mon(14, 30)), regular: p(mon(14, 30), mon(21)), post: p(mon(21), mon(25)) } };
    const c2 = extClassifier(withCtp);
    a.eq(c2(mon(14, 29)), "pre"); a.eq(c2(mon(14, 30)), null); a.eq(c2(mon(24, 59)), "post");
  });

  t.test("item 19: bands are runs of one kind; the live-tick update equals a full scan; rectangles span whole bars", a => {
    const kinds = [null, "pre", "pre", null, "post", "post", "pre", null];
    const cs = kinds.map((k, i) => bar(i * 300, 100, 0, k));
    a.eq(json(extBands(cs)), json([{ from: 1, to: 2, kind: "pre" }, { from: 4, to: 5, kind: "post" }, { from: 6, to: 6, kind: "pre" }]));
    a.eq(json(extBands([])), "[]"); a.eq(json(extBands(null)), "[]");
    a.ok(sameBands(extBands(cs), extBands(cs.slice()))); a.ok(!sameBands(extBands(cs), extBands(cs.slice(0, 6))));
    // seeded ticks: replace the last bar or append (mergeLive's rule), random kinds; after each the
    // incremental update equals a full scan, and the input bands are never changed
    const rnd = seeded(19);
    const pick = () => { const x = rnd(); return x < 0.4 ? null : x < 0.7 ? "pre" : "post"; };
    const live = Array.from({ length: 30 }, (_, i) => bar(i * 300, 100, 0, pick()));
    let bs = extBands(live);
    for(let k = 0; k < 400; k++){
      const n = live.length, replace = rnd() < 0.4;
      const fresh = [bar((replace ? n - 1 : n) * 300, 100, 0, pick())];
      if(rnd() < 0.3) fresh.push(bar((replace ? n : n + 1) * 300, 100, 0, pick()));
      const before = json(bs);
      const applied = mergeLive(live, fresh);
      const next = updateBands(bs, live, live.length - applied.length);
      a.eq(json(bs), before, "input untouched");
      if(json(next) !== json(extBands(live))){ a.eq(json(next), json(extBands(live)), `tick ${k}`); break; }
      bs = next;
    }
    a.eq(json(bs), json(extBands(live)), "400 ticks: the same bands as a full scan");
    // an earlier start is still right (chart.js passes a conservative index)
    a.eq(json(updateBands(extBands(cs), cs, 0)), json(extBands(cs)));
    // rectangles: half a bar either side of the band's bars; off-screen bands left out. toX answers
    // 0 for a fractional index, as lightweight-charts 4.2's logicalToCoordinate does (found live:
    // the first build asked for index +- 0.5 and drew nothing)
    const toX = l => (l % 1 === 0 ? l * 10 : 0);
    const r = bandRects([{ from: 1, to: 2, kind: "pre" }, { from: 20, to: 25, kind: "post" }, { from: 8, to: 12, kind: "post" }],
                        { from: 3, to: 10 }, toX);
    a.eq(json(r), json([{ x1: 5, x2: 25, kind: "pre" }, { x1: 75, x2: 125, kind: "post" }]));
    a.eq(json(bandRects([{ from: 1, to: 2, kind: "pre" }], null, toX)), "[]", "no visible range yet");
    a.eq(json(bandRects([{ from: 1, to: 2, kind: "pre" }], { from: 0, to: 5 }, () => null)), "[]", "no coordinates (empty chart)");
  });

  t.test("item 19: VWAP resets at the regular open, never at the pre-market open; after hours continue the session", a => {
    const D1 = 20400, D2 = 20401;
    // day 1: pre-market with volume (a 1m answer can have some), regular, after hours with the
    // closing-cross volume; day 2: pre-market with and without volume, then the open
    const cs = [
      bar(at(D1, "04:00"), 10, 100, "pre"), bar(at(D1, "09:25"), 12, 100, "pre"),
      bar(at(D1, "09:30"), 20, 100), bar(at(D1, "15:55"), 22, 300),
      bar(at(D1, "16:00"), 30, 600, "post"), bar(at(D1, "19:55"), 31, 0, "post"),
      bar(at(D2, "04:00"), 40, 0, "pre"), bar(at(D2, "08:00"), 42, 1000, "pre"),
      bar(at(D2, "09:30"), 50, 100), bar(at(D2, "09:35"), 52, 100),
    ];
    const tp = b => (b.high + b.low + b.close) / 3;            // = close here (high and low are close +- 1)
    const v = track("vwap", cs).vals;
    a.near(v[0], 10, 1e-12, "pre-market at the start of the data: its own running VWAP");
    a.near(v[1], 11, 1e-12);
    a.near(v[2], 20, 1e-12, "the regular open resets");
    a.near(v[3], (20 * 100 + 22 * 300) / 400, 1e-12);
    const s1 = (20 * 100 + 22 * 300 + 30 * 600) / 1000;
    a.near(v[4], s1, 1e-12, "after hours continue the day's VWAP");
    a.near(v[5], s1, 1e-12, "a 0-volume after-hours bar keeps it");
    a.near(v[6], s1, 1e-12, "04:00 next day does NOT reset: the previous session's VWAP runs on");
    a.near(v[7], (s1 * 1000 + 42 * 1000) / 2000, 1e-12, "pre-market volume joins the running VWAP");
    a.near(v[8], tp(cs[8]), 1e-12, "09:30 resets");
    a.near(v[9], 51, 1e-12);
    a.eq(vwapSessionKey(cs[6]), VWAP_CARRY); a.eq(vwapSessionKey(cs[4]), vwapDayKey(cs[4])); a.eq(vwapSessionKey(cs[2]), vwapDayKey(cs[2]));
    // regular-only bars: exactly the day-key behaviour of before
    const reg = bars(400, { intraday: true });
    a.eq(json(track("vwap", reg).vals), json(track("vwap", reg, { key: vwapDayKey }).vals));
    // incremental (item 49): ticking every bar in, replacing each once first, equals the full series
    const tr = track("vwap", cs.slice(0, 1));
    for(let i = 1; i < cs.length; i++){
      updateLast(tr, { ...cs[i], close: cs[i].close + 3, high: cs[i].high + 3, low: cs[i].low + 3 });   // a provisional tick
      a.ok(updateLast(tr, cs[i]), `bar ${i} taken`);
    }
    a.eq(json(tr.vals), json(v), "incremental = full");
    a.eq(json(tr.out), json(track("vwap", cs).out));
  });

  t.test("item 19: the chart shades extended bands behind every series, halves their volume, follows ticks and leaves nothing over", a => {
    const ext = i => (i % 100 < 20 ? "pre" : i % 100 >= 80 ? "post" : null);
    const cs = bars(300, { intraday: true }).map((b, i) => (ext(i) ? { ...b, ext: ext(i) } : b));
    const { raf, f, m, v } = view({ interval: "5m", candles: cs, ind: { ...model().ind, vwap: true } });
    v.setData(); raf.flush();
    const main = mainSeriesOf(f), vol = volSeriesOf(f), prim = v.bandPrimitive();
    a.ok(main.primitives.includes(prim), "attached to the main series");
    a.eq(prim.paneViews()[0].zOrder(), "bottom", "drawn behind every series (and the trend-line overlay above the chart)");
    a.ok(prim.paneViews() === prim.paneViews(), "one stable view list (the library caches it by reference)");
    a.eq(json(v.extBands()), json(extBands(cs))); a.eq(v.extBands().length, 6);
    a.eq(json(v.extInfo()), json({ shown: true, bands: 6 }));
    const T = pal("dark");
    for(const i of [0, 19, 20, 79, 80, 99, 150]){
      const want = cs[i].ext ? (cs[i].close >= cs[i].open ? T.volUpExt : T.volDnExt) : (cs[i].close >= cs[i].open ? T.volUp : T.volDn);
      a.eq(vol.data[i].color, want, `bar ${i} volume colour`);
    }
    a.ok(T.volUpExt !== T.volUp && T.volUpExt.endsWith(".225)") && T.volUp.endsWith(".45)"), "half the regular opacity");
    a.eq(volColor({ open: 1, close: 2, ext: "post" }, T), T.volUpExt);
    // the renderer: full-height rectangles from each band's first bar's left edge to its last bar's right edge
    const range = f.charts[0].timeScale().getVisibleLogicalRange();
    a.ok(range && range.from <= 0 && range.to >= 299, "fitted");
    const tg = target(4000, 300);
    prim.renderer().draw(tg);
    a.eq(tg.rects.length, 6);
    a.eq(json(tg.rects[0]), json({ x: 0, y: 0, w: 195, h: 300, color: T.extPre }), "bars 0..19: -0.5..19.5 x 10 px, clipped at 0");
    a.eq(json(tg.rects[1]), json({ x: 795, y: 0, w: 200, h: 300, color: T.extPost }), "bars 80..99");
    const tg2 = target(4000, 300, 2); prim.renderer().draw(tg2);
    a.eq(json(tg2.rects[1]), json({ x: 1590, y: 0, w: 400, h: 600, color: T.extPost }), "device pixels at ratio 2");
    // a live tick: an after-hours bar appended extends the last band; its volume at half opacity
    const updates = main.primitiveUpdates;
    const last = cs[cs.length - 1];
    const nb = { ...last, time: last.time + 300, ts: last.ts + 300, close: last.close + 1, ext: "post" };
    v.tickBars(mergeLive(m.candles, [nb]));
    a.eq(json(v.extBands()[v.extBands().length - 1]), json({ from: 280, to: 300, kind: "post" }), "the band grew by one bar");
    a.ok(main.primitiveUpdates > updates, "redraw asked");
    a.eq(vol.updates[vol.updates.length - 1].color, T.volUpExt, "the tick's volume at half opacity");
    a.ok(v.values("vwap") && v.values("vwap").length === 301, "VWAP took the tick (item 51 alignment kept)");
    a.eq(json(v.values("vwap")), json(track("vwap", m.candles).vals), "and equals a full recompute");
    // the same bar replaced by a regular one (a correction): the band gives it back
    const { ext: _drop, ...regular } = { ...nb, close: nb.close + 1 };
    v.tickBars(mergeLive(m.candles, [regular]));
    a.eq(json(v.extBands()[v.extBands().length - 1]), json({ from: 280, to: 299, kind: "post" }), "the band shrinks back");
    a.eq(vol.updates[vol.updates.length - 1].color, T.volUp, "full opacity again");
    // a tick that changes no band asks for no band redraw
    const u2 = main.primitiveUpdates;
    v.tickBars(mergeLive(m.candles, [{ ...regular, close: regular.close + 1 }]));
    a.eq(main.primitiveUpdates, u2, "bands unchanged: no request");
    // type swap: the bands move with the main series (detached from the old one first)
    m.type = "line"; v.setType(); raf.flush();
    const line = mainSeriesOf(f);
    a.ok(line !== main && line.kind === "Line"); a.ok(line.primitives.includes(prim), "on the new main series");
    a.ok(!main.primitives.includes(prim) && !f.charts[0].removedWithPrimitive, "detached before the old one was removed");
    // theme: the renderer reads the palette at draw time
    m.theme = "light"; v.applyTheme();
    const tg3 = target(4000, 300); prim.renderer().draw(tg3);
    a.eq(tg3.rects[0].color, pal("light").extPre); a.eq(tg3.rects[1].color, pal("light").extPost);
    // EXT off: regular-only bars load into the same chart: no band, nothing drawn, nothing left over
    m.candles = bars(200, { intraday: true }); v.setData(); raf.flush();
    a.eq(json(v.extBands()), "[]"); a.eq(json(prim.bands()), "[]"); a.eq(json(v.extInfo()), json({ shown: false, bands: 0 }));
    const tg4 = target(4000, 300); prim.renderer().draw(tg4); a.eq(tg4.rects.length, 0, "no leftover band");
    a.ok(volSeriesOf(f).data.every(p => p.color === pal("light").volUp || p.color === pal("light").volDn), "every volume bar at full opacity");
    v.dispose();
    a.ok(!line.primitives.includes(prim), "detached on dispose");
  });

  t.test("item 19: legend, image header, the saved toggle and the requests it makes", a => {
    const layout = legendLayout({ overlays: [], panes: [], vol: true }, []);
    const pb = bar(at(20400, "18:45"), 10, 0, "post"), rb = bar(at(20400, "10:00"), 10, 5);
    a.eq(legendReadout(pb, rb, 1, {}, layout, () => null).time, `${fmtTime(pb.time)} · ${EXT_LABELS.post}`);
    a.eq(legendReadout({ ...pb, ext: "pre" }, rb, 1, {}, layout, () => null).time.endsWith("· Pre-market"), true);
    a.eq(legendReadout(rb, null, 0, {}, layout, () => null).time, fmtTime(rb.time), "a regular bar: unchanged");
    const meta = { fullExchangeName: "NasdaqGS", currency: "USD", shortName: "Apple" };
    a.eq(legendTitle("AAPL", meta, "5m", null, { shown: true }).detail, `5m · NasdaqGS · USD · ${EXT_TITLE}`);
    a.eq(legendTitle("AAPL", meta, "5m", null, { shown: false }).detail, "5m · NasdaqGS · USD");
    a.eq(legendTitle("AAPL", meta, "5m").detail, "5m · NasdaqGS · USD");
    const hdr = { symbol: "AAPL", meta, candles: [rb], range: "5d", intervalLabel: "5m", interval: "5m" };
    a.ok(shotHeader({ ...hdr, extended: true }).detail.includes(" · Extended hours · as of "));
    a.ok(!shotHeader(hdr).detail.includes("Extended"));
    // saved per user in view.prepost (schema 2 already had the field)
    const d = defaultDoc();
    a.eq(d.view.prepost, false); a.eq(stateFromDoc(d).prepost, false);
    writeStateToDoc(d, { ...stateFromDoc(d), prepost: true, interval: "5m", range: "5d" }, ["view"]);
    a.eq(d.view.prepost, true); a.eq(stateFromDoc(d).prepost, true, "read back");
    a.eq(stateFromDoc({ ...d, view: { ...d.view, prepost: 1 } }).prepost, false, "only a real true counts");
    // where it applies: intraday only (state.js extOn), and the requests / cache keys follow it
    const saved = { prepost: state.prepost, interval: state.interval };
    try{
      state.prepost = true; state.interval = "5m"; a.eq(extOn(), true);
      state.interval = "1d"; a.eq(extOn(), false, "D/W/M keep the choice but ask for no extended hours");
      state.prepost = false; state.interval = "1m"; a.eq(extOn(), false);
    }finally{ Object.assign(state, saved); }
    a.ok(chartReq({ symbol: "AAPL", interval: "5m", range: "1d", prepost: true }).api.endsWith("&range=1d&prepost=1"), "the live tick asks for them");
    a.eq(liveRangeFor("5m", true), "1d");
    a.eq(chartCacheKey({ symbol: "AAPL", interval: "5m", range: "5d", prepost: true }), "AAPL|5m|5d|prepost");
    // a tick asked with other hours than the bars on screen is not merged
    const st = { loadSeq: 4, loadedSeq: 4, symbol: "AAPL", interval: "5m", range: "5d", prepost: true };
    const key = viewKey(st);
    a.eq(key.pp, true); a.ok(liveMergeAllowed(st, key));
    a.ok(!liveMergeAllowed({ ...st, prepost: false }, key), "EXT turned off while the tick was out");
    a.eq(viewKey({ ...st, interval: "1d" }).pp, false, "daily: never extended");
    a.ok(liveMergeAllowed({ ...st, interval: "1d", prepost: false }, viewKey({ ...st, interval: "1d" })), "the toggle does not matter on D");
  });

  t.test("item 19 fix round 1: the toggle keeps the window on screen by time; a view of every bar fits again", a => {
    // Thu/Fri 2026-11-12/13 5m bar times (New York): regular 09:30-15:55 (78 a day: indexes 0-77,
    // 78-155); with EXT also 08:00-09:25 (18) and 16:00-17:00 (13): 109 a day, Friday 09:30 = 127
    const days = ext => {
      const t = [];
      for(const open of [1794493800, 1794580200]){
        if(ext) for(let x = open - 90 * 60; x < open; x += 300) t.push(x);
        for(let x = open; x < open + 390 * 60; x += 300) t.push(x);
        if(ext) for(let x = open + 390 * 60; x <= open + 450 * 60; x += 300) t.push(x);
      }
      return t;
    };
    const reg = days(false), ext = days(true);
    a.eq(reg.length, 156); a.eq(ext.length, 218);
    const on = r => extToggleRange(r, reg, ext), off = r => extToggleRange(r, ext, reg);
    // every bar in view (fitContent: the first bar's centre and the right offset): fit the new set
    a.eq(on({ from: -0.5, to: 159 }), "fit", "the whole regular view -> every extended bar (04:00-20:00 each day)");
    a.eq(off({ from: 0, to: 221 }), "fit", "the whole extended view -> every regular bar");
    // the checker's case: Friday 15:00 to the live edge (2 bars of right offset)
    a.eq(json(on({ from: 144, to: 157 })), json({ from: 193, to: 219 }), "Friday 15:00 kept; the live edge moves to 19:59's place, after hours in view");
    a.eq(json(off({ from: 193, to: 219 })), json({ from: 144, to: 157 }), "and back: exactly the window it was");
    // a window inside the data: the same times, with the extended bars between them (fractions kept)
    a.eq(json(on({ from: 20.5, to: 60.25 })), json({ from: 38.5, to: 78.25 }), "Thursday 11:15-14:30: the same bars");
    a.eq(json(off({ from: 38.5, to: 78.25 })), json({ from: 20.5, to: 60.25 }));
    a.eq(json(on({ from: 70, to: 85 })), json({ from: 88, to: 134 }), "Thu 15:20 -> Fri 10:05: Thursday's after hours and Friday's pre-market come in between");
    a.eq(json(off({ from: 88, to: 134 })), json({ from: 70, to: 85 }));
    // the first bar in view stays the first bar (Thursday's pre-market comes into view)
    a.eq(json(on({ from: -0.5, to: 77 })), json({ from: -0.5, to: 95 }), "from the start: the new first bar, Thursday 08:00");
    // windows the new set has (almost) nothing of keep their width in bars
    a.eq(json(off({ from: 96, to: 108 })), json({ from: 65, to: 77 }), "Thursday's after hours only: 12 bars ending at 15:55");
    a.eq(json(off({ from: 212, to: 219 })), json({ from: 150, to: 157 }), "Friday 16:35 to the live edge: the last 7 regular bars");
    a.eq(json(off({ from: 200, to: 219 })), json({ from: 138, to: 157 }), "15:35 to the live edge: 6 regular bars left, so 19 wide");
    a.eq(json(off({ from: 190, to: 219 })), json({ from: 141, to: 157 }), "14:45 to the live edge: 16 regular bars, by time");
    a.eq(json(off({ from: 0.5, to: 10 })), json({ from: -0.5, to: 9 }), "Thursday's pre-market only: from the first regular bar");
    // the same bars: the same window
    a.eq(json(extToggleRange({ from: 20.5, to: 60.25 }, reg, reg)), json({ from: 20.5, to: 60.25 }));
    // nothing to carry
    a.eq(extToggleRange(null, reg, ext), null); a.eq(extToggleRange({ from: 3, to: 9 }, [], ext), null);
    a.eq(extToggleRange({ from: 3, to: 9 }, reg, []), null); a.eq(extToggleRange({ from: 9, to: 9 }, reg, ext), null);
  });
}
