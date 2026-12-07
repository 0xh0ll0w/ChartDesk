/* Item 51: the hot paths' pure parts.
   - the bar time -> index map (candles.js timeIndex) and the view keeping it across loads and
     live ticks; indicator values aligned to the bars (indicators.js vals) and kept so by
     updateLast; the crosshair mirror reading vals[i];
   - the legend's layout (one DOM build per indicator set) and its readout for a bar index, equal
     to what the pre-item-51 scans found;
   - frame coalescing and the trailing debounce;
   - watchlist rows: which cells a paint writes, when a sparkline is drawn (never for an
     unchanged poll), its geometry, and keyed row reconciliation. */
import { timeIndex, mergeLive } from "../js/candles.js";
import { track, updateLast } from "../js/indicators.js";
import { createChartView, IND_DEFS } from "../js/chart.js";
import { legendLayout, legendReadout, legendTitle } from "../js/legend-model.js";
import { frameCoalescer, trailing } from "../js/frames.js";
import { rowCells, rowPlan, sparkState, sparkNeedsDraw, sparkGeometry, reconcileRows, sameCloses } from "../js/watch-model.js";
import { fmtPrice, precFor, fmtChg } from "../js/format.js";
import { fakeLwc, bars, model, frames } from "./chart.test.js";

function seeded(seed){
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SPECS = [["sma", { n: 20 }], ["sma", { n: 200 }], ["ema", { n: 9 }], ["bb", { n: 20, mult: 2 }], ["vwap", {}],
               ["rsi", { n: 14 }], ["macd", { f: 12, s: 26, sig: 9 }], ["atr", { n: 14 }]];
const keysOf = vals => Array.isArray(vals) ? [null] : Object.keys(vals);
const arr = (vals, k) => k == null ? vals : vals[k];
/** The pre-item-51 lookup: scan the {time, value} series from the end for `time`. */
function scan(series, time){ for(let i = series.length - 1; i >= 0; i--) if(series[i].time === time) return series[i].value; return null; }
/** Every aligned array of `tr` is as long as cs and equals the series value at each bar's time (null when absent). */
function alignedMatchesOut(a, tr, cs, label){
  for(const k of keysOf(tr.vals)){
    const v = arr(tr.vals, k), out = k == null ? tr.out : tr.out[k];
    a.eq(v.length, cs.length, `${label}.${k} length = bars`);
    for(let i = 0; i < cs.length; i++){
      const want = scan(out, cs[i].time);
      if(!(want === v[i] || (want != null && v[i] != null && Math.abs(want - v[i]) <= 1e-12))) a.eq(v[i], want, `${label}.${k}[${i}]`);
    }
  }
}
function walk(rng, n){ const cs = []; for(let i = 0; i < n; i++) cs.push(next(rng, cs)); return cs; }
function next(rng, cs){
  const p = cs[cs.length - 1], o = p ? p.close : 100, c = o + (rng() - 0.5) * 2, t = 1793000000 + Math.floor(cs.length / 78) * 86400 + (cs.length % 78) * 300;
  return { time: t, ts: t, open: o, high: Math.max(o, c) + rng() * 0.5, low: Math.min(o, c) - rng() * 0.5, close: c, volume: 1 + Math.floor(rng() * 1000) };
}
const ALL = { vol: true, sma20: true, sma50: true, sma200: true, ema9: true, ema21: true, bb: true, vwap: true, rsi: true, macd: true, events: true };
function view(over, more = {}){
  const raf = frames(), f = fakeLwc({ raf }), m = model(over), calls = { range: 0 };
  const v = createChartView({ hosts: { main: {}, rsi: { hidden: true }, macd: { hidden: true } }, model: m,
                              handlers: { rangeChange(){ calls.range++; }, ...more }, lwc: f.lwc, raf });
  return { raf, f, m, v, calls };
}

export default function(t){
  t.test("timeIndex maps every bar time to its index (daily strings and intraday seconds)", a => {
    const d = bars(5), m = timeIndex(d);
    a.eq(m.size, 5); d.forEach((b, i) => a.eq(m.get(b.time), i, `daily ${b.time}`));
    const n = bars(4, { intraday: true }), mi = timeIndex(n);
    n.forEach((b, i) => a.eq(mi.get(b.time), i, `intraday ${b.time}`));
    a.eq(m.get("1999-01-01"), undefined); a.eq(timeIndex([]).size, 0);
  });

  t.test("tracker values are aligned to the bars (null warm-up) and equal the series at every bar", a => {
    const cs = walk(seeded(51), 400);
    for(const [k, p] of SPECS) alignedMatchesOut(a, track(k, cs, p), cs, `${k}${p.n ?? ""}`);
    const sma = track("sma", cs, { n: 20 });
    a.ok(sma.vals.slice(0, 19).every(v => v === null), "SMA 20: 19 null warm-up values");
    a.near(sma.vals[19], cs.slice(0, 20).reduce((s, b) => s + b.close, 0) / 20, 1e-9, "first SMA value at bar 19");
    a.eq(track("sma", [], { n: 3 }).vals.length, 0, "no bars, no values");
  });

  t.test("updateLast keeps the aligned values as long as the bars and equal to a full recompute (1,500 seeded ticks)", a => {
    const rng = seeded(5151), cs = walk(rng, 300);
    const trs = SPECS.map(([k, p]) => track(k, cs, p));
    for(let n = 0; n < 1500; n++){
      let b;
      if(rng() < 0.2){ b = next(rng, cs); cs.push(b); }
      else { const l = cs[cs.length - 1], c = l.close + (rng() - 0.5) * 0.6;
             b = { ...l, close: c, high: Math.max(l.high, c), low: Math.min(l.low, c), volume: l.volume + 3 }; cs[cs.length - 1] = b; }
      trs.forEach((tr, j) => {
        a.ok(updateLast(tr, b) !== null, `tick ${n} taken`);
        const fresh = track(SPECS[j][0], cs, SPECS[j][1]), i = cs.length - 1;
        for(const k of keysOf(tr.vals)){
          const got = arr(tr.vals, k), want = arr(fresh.vals, k);
          if(got.length !== cs.length) a.eq(got.length, cs.length, `${SPECS[j][0]}.${k} length at tick ${n}`);
          if(!(got[i] === want[i] || Math.abs(got[i] - want[i]) <= 1e-9)) a.eq(got[i], want[i], `${SPECS[j][0]}.${k} last value at tick ${n}`);
        }
      });
    }
    trs.forEach((tr, j) => alignedMatchesOut(a, tr, cs, `${SPECS[j][0]} after the walk`));
  });

  t.test("the view's time -> index map: built by setData, extended by live ticks, rebuilt by the next load", a => {
    const { raf, m, v } = view({ ind: ALL, interval: "5m", candles: bars(300, { intraday: true }) });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const cs = m.candles;
    a.eq(v.barCount(), 300);
    for(const i of [0, 1, 150, 299]) a.eq(v.indexOfTime(cs[i].time), i, `bar ${i}`);
    a.eq(v.indexOfTime(12345), -1, "a time not on screen");
    const last = cs[cs.length - 1];
    const t1 = { ...last, close: last.close + 1 }, t2 = { ...last, time: last.time + 300, ts: last.ts + 300 }, t3 = { ...t2, time: t2.time + 300, ts: t2.ts + 300 };
    const rebuilt = v.stats.reindexes;
    v.tickBars(mergeLive(cs, [t1, t2, t3]));
    a.eq(v.stats.reindexes, rebuilt, "a live tick extends the map; it never rebuilds it (O(1) per bar)");
    a.eq(v.barCount(), 302);
    a.eq(v.indexOfTime(t1.time), 299, "replaced bar keeps its index"); a.eq(v.indexOfTime(t2.time), 300); a.eq(v.indexOfTime(t3.time), 301);
    a.ok(v.barAt(301) === t3, "barAt is the bar on screen");
    for(const key of ["sma20", "sma200", "rsi", "vwap"]) a.eq(v.values(key).length, 302, `${key} aligned values follow the ticks`);
    a.eq(v.values("bb").up.length, 302); a.eq(v.values("macd").line.length, 302);
    a.near(v.values("sma20")[301], scan(v.indCache().sma20, t3.time), 1e-12, "aligned value = the series value");
    // a new load (another symbol): the map is the new bars'
    m.candles = bars(50, { start: 7, intraday: true }); v.setData({ prec: 2, range: "fit" });
    a.eq(v.stats.reindexes, rebuilt + 1, "a load rebuilds it once");
    a.eq(v.barCount(), 50); a.eq(v.indexOfTime(m.candles[49].time), 49); a.eq(v.indexOfTime(t3.time), -1, "old bars gone");
    a.eq(v.values("sma20").length, 50);
    a.eq(v.values("ema9") === null, false); a.eq(v.values("nope"), null, "an indicator not shown has no values");
  });

  t.test("item 41 part 2: a crosshair event names its pane; the legend reads every pane's value by the bar's index; nothing is set on a pane by code (one chart, one crosshair)", a => {
    const keys = [];
    const { raf, f, m, v } = view({ ind: { ...ALL, vwap: false } }, { crosshair(p, key){ keys.push([key, p.time]); } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = f.charts[0], rec = [];
    c.setCrosshairPosition = (val, time) => rec.push(["set", val, time]);
    const cs = m.candles, i = 120, time = cs[i].time;
    c.hover(i, 10, 1); c.hover(i, 10, 2); c.hover(i, 10, 0);
    a.eq(JSON.stringify(keys.map(k => k[0])), JSON.stringify(["rsi", "macd", "main"]), "the pane under the pointer");
    a.ok(keys.every(k => k[1] === time), "at the bar's time");
    const at = v.indexOfTime(time);
    a.eq(at, i, "the bar's index from its time (O(1))");
    a.eq(v.values("rsi")[at], scan(v.indCache().rsi, time), "RSI's value at it"); a.eq(v.values("macd").line[at], scan(v.indCache().macd.line, time), "MACD's");
    a.eq(rec.length, 0, "no position set on any pane: the library draws the one crosshair through them");
    c.hover(null);
    a.eq(keys.at(-1)[1], undefined, "pointer left");
  });

  t.test("range events: one drawings call per frame however many arrive", a => {
    const { raf, f, v, calls } = view();
    v.setData({ prec: 2, range: "fit" }); raf.flush(); calls.range = 0;
    const c = f.charts[0];
    c.userRange({ from: 10, to: 60 }); c.userRange({ from: 11, to: 61 }); c.userRange({ from: 12, to: 62 });
    a.eq(calls.range, 0, "not inside the events");
    raf.run(1);
    a.eq(calls.range, 1, "one call in the next frame");
    c.userRange({ from: 20, to: 70 }); raf.run(1);
    a.eq(calls.range, 2, "a later event gets its own frame");
  });

  t.test("legendLayout: rows in drawing order with Bollinger last; the signature changes only with the set", a => {
    const L = legendLayout({ overlays: ["sma20", "sma50", "bb", "vwap"], panes: ["rsi"], vol: true }, IND_DEFS);
    // item 36: line rows in drawing order, then the band rows (Bollinger); one label per pane
    a.eq(L.lines.map(r => r.key).join(), "sma20,sma50,vwap,bb"); a.ok(L.lines[3].band && L.panes.map(p => p.key).join() === "rsi" && L.vol);
    a.eq(L.lines[0].name, "SMA 20"); a.eq(L.lines[3].name, "BB 20 2"); a.eq(L.panes[0].name, "RSI 14"); a.eq(L.panes[0].args, "14");
    a.eq(L.lines[0].tone, "sma20"); a.eq(L.lines[0].color, null, "item 42: the colour is the tone's theme token (legend.js data-ind)");
    // item 36: an instance's facts come from the view (shownIndicators items): a picked colour changes the signature
    const items = { i1: { name: "SMA 10", short: "SMA", args: "10", band: false, tone: "ema9", color: null, values: [] } };
    const A = legendLayout({ overlays: ["i1"], panes: [], vol: false, items }), B = legendLayout({ overlays: ["i1"], panes: [], vol: false, items: { i1: { ...items.i1, color: "#ff0000" } } });
    a.eq(A.lines[0].name, "SMA 10"); a.eq(A.lines[0].tone, "ema9"); a.ok(A.sig !== B.sig, "a picked colour: rows built again");
    const same = legendLayout({ overlays: ["sma20", "sma50", "bb", "vwap"], panes: ["rsi"], vol: true }, IND_DEFS);
    a.eq(same.sig, L.sig, "same set, same signature");
    for(const other of [{ overlays: ["sma20", "sma50", "bb"], panes: ["rsi"], vol: true }, { overlays: ["sma20", "sma50", "bb", "vwap"], panes: [], vol: true },
                        { overlays: ["sma20", "sma50", "bb", "vwap"], panes: ["rsi"], vol: false }])
      a.ok(legendLayout(other, IND_DEFS).sig !== L.sig, "a changed set changes the signature");
    const t0 = legendTitle("AAPL", { shortName: "x".repeat(60), fullExchangeName: "NasdaqGS", currency: "USD" }, "D");
    a.eq(t0.name.length, 42); a.eq(t0.detail, "D · NasdaqGS · USD"); a.eq(legendTitle("X", null, "5m").detail, "5m ·  · ");
  });

  t.test("legendReadout at an index equals what the old time scans showed (OHLC, change, rows, pane labels)", a => {
    const cs = walk(seeded(7), 300), meta = { chartPreviousClose: 98.5, regularMarketPrice: cs[299].close };
    const trs = { sma20: track("sma", cs, { n: 20 }), sma200: track("sma", cs, { n: 200 }), bb: track("bb", cs, { n: 20, mult: 2 }),
                  rsi: track("rsi", cs, { n: 14 }), macd: track("macd", cs, { f: 12, s: 26, sig: 9 }) };
    const vals = k => trs[k] ? trs[k].vals : null;
    const L = legendLayout({ overlays: ["sma20", "sma200", "bb"], panes: ["rsi", "macd"], vol: true }, IND_DEFS);
    const prec = precFor(meta.regularMarketPrice);
    for(const i of [0, 5, 19, 20, 150, 199, 250, 299]){
      const bar = cs[i], r = legendReadout(bar, i > 0 ? cs[i - 1] : null, i, meta, L, vals);
      const prev = i > 0 ? cs[i - 1].close : 98.5, chg = bar.close - prev;
      a.eq(r.c, fmtPrice(bar.close, prec)); a.eq(r.chg, fmtChg(chg, chg / prev * 100, prec), `change at ${i}`);
      a.eq(r.cls, chg >= 0 ? "up" : "down");
      for(const k of ["sma20", "sma200"]){
        const v = scan(trs[k].out, bar.time);
        a.eq(r.lines[k], v == null ? null : fmtPrice(v, prec), `${k} at ${i}`);
      }
      const u = scan(trs.bb.out.up, bar.time), lo = scan(trs.bb.out.lo, bar.time);
      a.eq(r.lines.bb, u == null ? null : `${fmtPrice(lo, prec)} – ${fmtPrice(u, prec)}`, `BB at ${i}`);
      const rv = scan(trs.rsi.out, bar.time); a.eq(r.panes.rsi[0], rv != null ? rv.toFixed(2) : "—", `RSI at ${i}`);
      const ml = scan(trs.macd.out.line, bar.time); a.eq(r.panes.macd[0], ml != null ? ml.toFixed(3) : "—", `MACD at ${i}`);
      const sg = scan(trs.macd.out.signal, bar.time); a.eq(r.panes.macd[1], sg != null ? sg.toFixed(3) : "—", `MACD signal at ${i}`);
    }
    const off = legendReadout(cs[10], null, -1, meta, L, vals);
    a.eq(off.lines.sma20, null, "a bar not on screen has no values"); a.eq(off.panes.rsi[0], "—");
    a.eq(legendReadout(cs[0], null, 0, {}, L, vals).chg, fmtChg(cs[0].close - cs[0].open, (cs[0].close - cs[0].open) / cs[0].open * 100, precFor(cs[0].close)), "first bar, no previous close: against its open");
    a.eq(legendReadout(null, null, -1, meta, L, vals), null, "no bar");
  });

  t.test("frameCoalescer: one call per frame with the latest argument; trailing debounce", a => {
    const raf = frames(), seen = [];
    const c = frameCoalescer(x => seen.push(x), raf);
    c.push(1); c.push(2); c.push(3);
    a.eq(raf.pending(), 1, "one frame requested"); a.ok(c.queued);
    raf.run(1);
    a.eq(seen.join(), "3", "the latest argument, once"); a.ok(!c.queued);
    raf.run(1); a.eq(seen.join(), "3", "no push, no call");
    c.push(5); a.eq(raf.pending(), 1); raf.run(1); a.eq(seen.join(), "3,5", "the next push gets its own frame");
    const timers = []; let runs = 0;
    const d = trailing(() => runs++, 150, (f, ms) => { timers.push({ f, ms, on: true }); return timers.length - 1; }, h => { timers[h].on = false; });
    d(); d(); d();
    a.eq(timers.filter(x => x.on).length, 1, "only the last timer is live"); a.eq(timers[2].ms, 150);
    timers.filter(x => x.on).forEach(x => x.f());
    a.eq(runs, 1, "a burst runs once");
  });

  t.test("watch rows: an unchanged poll writes no cell and draws no sparkline; a change writes only what changed", a => {
    const colors = { up: "#26a69a", down: "#ef5350", base: "rgba(120,123,134,.5)" };
    const d1 = { price: 412.5, chg: 0.42, closes: [410, 411, 412.5], prev: 410.77, name: "SPDR S&P 500" };
    // a row painted with d1
    const c1 = rowCells(d1);
    const shown = { price: c1.price, chg: c1.chg, cls: c1.cls, name: c1.name, value: d1.price };
    const drawn = sparkState(d1, colors, 1);
    // the next poll: equal values in new arrays and objects (a fresh answer), and a new spark timestamp
    const d2 = { ...d1, closes: d1.closes.slice(), at: 123 };
    const p = rowPlan(shown, d2);
    a.ok(!p.price && !p.chg && !p.cls && !p.name && p.flash === null, "no cell changes, no flash");
    a.eq(sparkNeedsDraw(drawn, sparkState(d2, { ...colors }, 1)), false, "no sparkline draw (equal colours in a new object too)");
    // over 100 rows: a poll with no price change draws nothing
    let draws = 0;
    for(let k = 0; k < 100; k++) if(sparkNeedsDraw(drawn, sparkState({ ...d1, closes: [...d1.closes] }, colors, 1))) draws++;
    a.eq(draws, 0, "100 unchanged rows, 0 draws");
    // the price moved
    const d3 = { ...d1, price: 413, chg: 0.54, closes: [410, 411, 413] };
    const p3 = rowPlan(shown, d3);
    a.ok(p3.price && p3.chg && !p3.cls && !p3.name, "price and change only"); a.eq(p3.flash, "up");
    a.eq(rowPlan(shown, { ...d1, price: 412, chg: -0.1 }).flash, "dn");
    a.ok(rowPlan(shown, { ...d1, price: 412, chg: -0.1 }).cls, "sign flip: class too");
    a.ok(sparkNeedsDraw(drawn, sparkState(d3, colors, 1)), "a close changed: draw");
    a.ok(sparkNeedsDraw(drawn, sparkState({ ...d1, prev: 409 }, colors, 1)), "previous close changed: draw");
    a.ok(sparkNeedsDraw(drawn, sparkState(d1, colors, 2)), "pixel ratio changed: draw");
    a.ok(sparkNeedsDraw(drawn, sparkState(d1, { ...colors, up: "#000" }, 1)), "theme colours changed: draw");
    a.eq(sparkNeedsDraw(null, sparkState({ ...d1, closes: [1] }, colors, 1)), false, "blank canvas, nothing to draw");
    a.ok(sparkNeedsDraw(drawn, sparkState({ ...d1, closes: [] }, colors, 1)), "a drawn line with no closes now: cleared once");
    a.ok(sparkNeedsDraw(null, drawn), "a new or resized canvas is drawn");
    a.eq(rowPlan({ ...shown, name: "Old" }, { ...d1, name: "" }).name, false, "an empty name never clears one");
    a.eq(rowPlan(null, d1).flash, null, "a new row does not flash"); a.ok(rowPlan(null, d1).price && rowPlan(null, d1).cls, "and writes every cell");
    a.ok(sameCloses([1, 2], [1, 2]) && !sameCloses([1, 2], [1, 3]) && !sameCloses([1], [1, 1]));
  });

  t.test("sparkGeometry is the pre-item-51 maths; reconcileRows keys rows by symbol", a => {
    const pts = [10, 12, 11, 14], prev = 9;
    const lo = 9, hi = 14, X = i => 1 + i * (56 / 3), Y = v => 23 - (v - lo) / (hi - lo) * 20 + 1;
    const g = sparkGeometry(pts, prev);
    g.points.forEach(([x, y], i) => { a.near(x, X(i), 1e-12, `x${i}`); a.near(y, Y(pts[i]), 1e-12, `y${i}`); });
    a.near(g.base, Y(prev), 1e-12, "previous-close line");
    a.eq(sparkGeometry(pts, null).base, null);
    const flat = sparkGeometry([5, 5], null); a.near(flat.points[0][1], 23 - 0.5 * 20 + 1, 1e-12, "flat line: centred");
    const r = reconcileRows(["SPY", "QQQ", "AAPL"], ["QQQ", "MSFT", "SPY", "MSFT"]);
    a.eq(r.remove.join(), "AAPL"); a.eq(r.create.join(), "MSFT"); a.eq(r.order.join(), "QQQ,MSFT,SPY", "one row per symbol, list order");
    const none = reconcileRows(["SPY", "QQQ"], ["SPY", "QQQ"]);
    a.eq(none.remove.length + none.create.length, 0, "same list: nothing made or removed");
  });
}
