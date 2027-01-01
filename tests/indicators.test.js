/* Indicator maths against small fixed inputs whose outputs were worked out by hand
   (fractions shown in the comments). These pin the CURRENT behaviour of js/indicators.js.
   Item 49: the incremental trackers (track / updateLast) must equal a full recompute: a long
   seeded random walk of live ticks (the last bar changing, new bars appended, intraday days
   rolling over for VWAP), compared after every tick to 1e-9, and a 10,000-bar case. */
import { smaOf, emaArr, emaOf, bbOf, vwapOf, rsiOf, macdOf, atrOf, track, updateLast, TRACKED, volumeProfile, periodKey, WEEKS52_DAYS,
         periodLookup, vwapKeyOf, vwapSessionKey } from "../js/indicators.js";        // final audit A6

/** A seeded generator (mulberry32): the same walk on every run. */
function seeded(seed){
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Every tracked indicator with the parameters the app uses (plus ATR), and its full function. */
const SPECS = [
  ["sma", { n: 20 }, cs => smaOf(cs, 20)], ["sma", { n: 50 }, cs => smaOf(cs, 50)], ["sma", { n: 200 }, cs => smaOf(cs, 200)],
  ["ema", { n: 9 }, cs => emaOf(cs, 9)], ["ema", { n: 21 }, cs => emaOf(cs, 21)],
  ["bb", { n: 20, mult: 2 }, cs => bbOf(cs, 20, 2)], ["vwap", {}, cs => vwapOf(cs)], ["rsi", { n: 14 }, cs => rsiOf(cs, 14)],
  ["macd", { f: 12, s: 26, sig: 9 }, cs => macdOf(cs, 12, 26, 9)], ["atr", { n: 14 }, cs => atrOf(cs, 14)],
];
const flat = out => Array.isArray(out) ? { v: out } : out;       // bb/macd: several series
/** Every series of `got` equals `want` (same times, values within tol). */
function sameOut(a, got, want, tol, label){
  const g = flat(got), w = flat(want);
  for(const k of Object.keys(w)){
    a.eq(g[k].length, w[k].length, `${label}.${k} length`);
    for(let i = 0; i < w[k].length; i++){
      if(g[k][i].time !== w[k][i].time) a.eq(g[k][i].time, w[k][i].time, `${label}.${k}[${i}].time`);
      if(!(Math.abs(g[k][i].value - w[k][i].value) <= tol)) a.near(g[k][i].value, w[k][i].value, tol, `${label}.${k}[${i}]`);
      if(w[k][i].color !== g[k][i].color) a.eq(g[k][i].color, w[k][i].color, `${label}.${k}[${i}].color`);
    }
  }
}
/** The last point of every series of `out` (or undefined). */
const lastOf = out => Object.fromEntries(Object.entries(flat(out)).map(([k, s]) => [k, s[s.length - 1]]));
/** A random walk of 5-minute intraday bars (epoch seconds, 78 bars a session so VWAP resets). */
function walk(rng, n){
  const cs = [];
  for(let i = 0; i < n; i++) cs.push(nextBar(rng, cs));
  return cs;
}
function barTime(i){ const day = Math.floor(i / 78), k = i % 78; return 1793000000 + day * 86400 + k * 300; }
function nextBar(rng, cs){
  const prev = cs[cs.length - 1], o = prev ? prev.close : 100, c = o + (rng() - 0.5) * 2;
  return { time: barTime(cs.length), open: o, high: Math.max(o, c) + rng() * 0.5, low: Math.min(o, c) - rng() * 0.5,
           close: c, volume: Math.floor(rng() * 1000) + (rng() < 0.05 ? 0 : 1), ts: barTime(cs.length) };
}
/** A tick: the last bar moves (most ticks) or a new bar opens. Returns the bar as mergeLive applies it. */
function tick(rng, cs){
  if(rng() < 0.2){ const b = nextBar(rng, cs); cs.push(b); return b; }
  const l = cs[cs.length - 1], c = l.close + (rng() - 0.5) * 0.6;
  const b = { ...l, close: c, high: Math.max(l.high, c), low: Math.min(l.low, c), volume: l.volume + Math.floor(rng() * 50) };
  cs[cs.length - 1] = b;
  return b;
}

const day = i => `2026-01-${String(i + 1).padStart(2, "0")}`;
const bars = closes => closes.map((c, i) => ({ time: day(i), open: c, high: c, low: c, close: c, volume: 0 }));
const times = (from, to) => { const out = []; for(let i = from; i <= to; i++) out.push(day(i)); return out; };

export default function(t){
  t.test("SMA 3 over 1..5 = 2, 3, 4 starting at the 3rd bar", a => {
    a.series(smaOf(bars([1, 2, 3, 4, 5]), 3), times(2, 4), [2, 3, 4]);
  });
  t.test("SMA with fewer bars than the period is empty", a => {
    a.eq(smaOf(bars([1, 2]), 3).length, 0);
  });

  t.test("EMA seeds with the first value (k = 2/(n+1))", a => {
    // n=3, k=0.5: 1, 1.5, 2.25, 3.125, 4.0625
    const e = emaArr([1, 2, 3, 4, 5], 3);
    [1, 1.5, 2.25, 3.125, 4.0625].forEach((v, i) => a.near(e[i], v, 1e-12, `emaArr[${i}]`));
  });
  t.test("emaOf emits from bar n-1 onward", a => {
    a.series(emaOf(bars([1, 2, 3, 4, 5]), 3), times(2, 4), [2.25, 3.125, 4.0625], 1e-12);
  });

  t.test("Bollinger uses population stdev: 2,4,4,4,5,5,7,9 -> mean 5, sd 2", a => {
    const b = bbOf(bars([2, 4, 4, 4, 5, 5, 7, 9]), 8, 2);
    a.series(b.mid, [day(7)], [5], 1e-9, "mid");
    a.series(b.up,  [day(7)], [9], 1e-9, "up");
    a.series(b.lo,  [day(7)], [1], 1e-9, "lo");
  });
  t.test("Bollinger rolling window: n=2 over 1,3,2 -> mid 2, 2.5; sd 1, 0.5", a => {
    const b = bbOf(bars([1, 3, 2]), 2, 2);
    a.series(b.mid, times(1, 2), [2, 2.5], 1e-9, "mid");
    a.series(b.up,  times(1, 2), [4, 3.5], 1e-9, "up");
    a.series(b.lo,  times(1, 2), [0, 1.5], 1e-9, "lo");
  });

  t.test("VWAP accumulates within a day and resets on a new day", a => {
    const cs = [
      { time: 0,     high: 3,  low: 1, close: 2, volume: 10 },  // tp 2
      { time: 3600,  high: 6,  low: 2, close: 4, volume: 30 },  // tp 4 -> (20+120)/40 = 3.5
      { time: 86400, high: 10, low: 8, close: 9, volume: 5 },   // new UTC day -> 9
    ];
    a.series(vwapOf(cs), [0, 3600, 86400], [2, 3.5, 9]);
  });
  t.test("VWAP skips leading zero-volume bars", a => {
    const cs = [
      { time: 0,    high: 3, low: 1, close: 2, volume: 0 },
      { time: 60,   high: 5, low: 3, close: 4, volume: 2 },     // tp 4
    ];
    a.series(vwapOf(cs), [60], [4]);
  });

  t.test("RSI 2 (Wilder) over 1,2,3,2,3 = 100, 50, 75", a => {
    // gains/losses: +1 +1 -1 +1; seed ag=1 al=0 -> 100; then ag=.5 al=.5 -> 50; ag=.75 al=.25 -> 75
    a.series(rsiOf(bars([1, 2, 3, 2, 3]), 2), times(2, 4), [100, 50, 75], 1e-9);
  });
  t.test("RSI of a flat series is null, not 100; a rising-only series is 100", a => {
    a.eq(rsiOf(bars(Array(20).fill(10)), 14).length, 0, "no points: flat");
    a.eq(track("rsi", bars(Array(20).fill(10)), { n: 14 }).vals[19], null);
    a.eq(track("srsi", bars(Array(40).fill(10)), { rsi: 14, stoch: 14, k: 3, d: 3 }).vals.k[39], null, "stochastic RSI of flat: null, not NaN");
    const up = rsiOf(bars([1, 2, 3, 4, 5]), 2);
    a.eq(up[up.length - 1].value, 100, "gains only: 100");
  });
  t.test("RSI 14 output starts at bar 14", a => {
    const r = rsiOf(bars(Array.from({ length: 20 }, (_, i) => 10 + Math.sin(i))), 14);
    a.eq(r.length, 6); a.eq(r[0].time, day(14));
    r.forEach(p => a.ok(p.value >= 0 && p.value <= 100, "RSI within 0..100"));
  });

  t.test("MACD(2,3,2) over 1..5 matches hand-worked fractions", a => {
    // ema2: 1, 5/3, 23/9, 95/27, 365/81   ema3: 1, 3/2, 9/4, 25/8, 65/16
    // macd: 0, 1/6, 11/36, 85/216, 575/1296   signal ema2 of macd: 0, 1/9, 26/108, 222/648, 1594/3888
    const m = macdOf(bars([1, 2, 3, 4, 5]), 2, 3, 2);
    const T = times(2, 4);
    a.series(m.line,   T, [11/36, 85/216, 575/1296], 1e-12, "line");
    a.series(m.signal, T, [26/108, 222/648, 1594/3888], 1e-12, "signal");
    a.series(m.hist,   T, [7/108, 33/648, 131/3888], 1e-12, "hist");
    a.ok(m.hist.every(h => !("color" in h)), "item 42: values only (chart.js colours the bars from the theme)");
  });
  t.test("MACD default (12,26,9) emits from bar 25; the histogram is negative on a falling series", a => {
    const m = macdOf(bars(Array.from({ length: 40 }, (_, i) => 100 - i)));
    a.eq(m.line.length, 15); a.eq(m.line[0].time, day(25));
    a.ok(m.hist.every(h => h.value < 0), "falling series -> negative bars");
  });

  t.test("ATR 3 (Wilder) matches hand-worked values: 7/3, 17/9, 61/27", a => {
    // true ranges: 2 (first bar: high-low), 2, 3, 1, 3; ATR(2) = 7/3, then (7/3*2+1)/3, (17/9*2+3)/3
    const hlc = [[10, 8, 9], [11, 9, 10], [12, 9, 11], [11, 10, 10.5], [13, 10, 12]];
    const cs = hlc.map(([h, l, c], i) => ({ time: day(i), open: c, high: h, low: l, close: c, volume: 0 }));
    a.series(atrOf(cs, 3), times(2, 4), [7/3, 17/9, 61/27], 1e-12);
  });

  t.test("item 49: updateLast replaces the last bar, appends a new one, and refuses what it cannot take", a => {
    const cs = bars([1, 2, 3, 4, 5]);
    const tr = track("sma", cs, { n: 3 });
    a.series(tr.out, times(2, 4), [2, 3, 4]);
    let r = updateLast(tr, { ...cs[4], close: 8 });                       // the last bar moved: (3+4+8)/3
    a.near(r.point.value, 5, 1e-12, "replaced"); a.eq(tr.out.length, 3); a.eq(tr.out[2].value, 5);
    r = updateLast(tr, { time: day(5), open: 8, high: 8, low: 8, close: 9, volume: 0 });   // appended: (4+8+9)/3
    a.near(r.point.value, 7, 1e-12, "appended after the final close 8"); a.eq(tr.out.length, 4); a.eq(tr.out[3].time, day(5));
    a.eq(updateLast(tr, { ...cs[2] }), null, "an older bar: full recompute");
    a.eq(updateLast(tr, { time: 1794000000, close: 1 }), null, "another time kind");
    a.eq(updateLast(track("sma", [], { n: 3 }), cs[0]), null, "no bars yet");
    const warm = track("sma", cs.slice(0, 1), { n: 3 });
    r = updateLast(warm, cs[1]);
    a.ok(r && r.point === null, "still warming up: no point"); a.eq(warm.out.length, 0);
    a.eq(updateLast(warm, cs[2]).point.value, 2, "first value once the window is full");
    // VWAP: the first bar of a new day loses its volume -> its value is gone: recompute in full
    const iv = [{ time: 0, high: 3, low: 1, close: 2, volume: 10 }, { time: 86400, high: 3, low: 1, close: 2, volume: 5 }];
    const vw = track("vwap", iv);
    a.eq(vw.out.length, 2);
    a.eq(updateLast(vw, { ...iv[1], volume: 0 }), null, "a value that disappeared");
    a.eq(TRACKED.join(), "sma,ema,bb,vwap,rsi,macd,atr,wma,kc,dc,ichimoku,psar,supertrend,vwapb,avwap,pdl,pivots,hl52,stoch,srsi,adx,obv,cci,wpr,mfi,roc,volma,hv,dd");
  });

  t.test("item 49: incremental tails equal a full recompute after every tick of a 2,000-tick seeded random walk (1e-9)", a => {
    const rng = seeded(49), cs = walk(rng, 200);
    const trs = SPECS.map(([k, p]) => track(k, cs, p));
    let appended = 0, dayRolls = 0;
    for(let n = 0; n < 2000; n++){
      const before = cs.length;
      const b = tick(rng, cs);
      if(cs.length > before){ appended++; if((cs.length - 1) % 78 === 0) dayRolls++; }
      SPECS.forEach(([k, p, full], j) => {
        const r = updateLast(trs[j], b);
        a.ok(r !== null, `${k} ${JSON.stringify(p)} took tick ${n}`);
        const want = lastOf(full(cs)), got = lastOf(trs[j].out);
        for(const key of Object.keys(want)){
          a.eq(got[key]?.time, want[key]?.time, `${k}.${key} last time at tick ${n}`);
          if(want[key]) a.near(got[key].value, want[key].value, 1e-9, `${k}.${key} last value at tick ${n}`);
        }
      });
    }
    a.ok(appended > 300 && dayRolls >= 4, `the walk appended ${appended} bars over ${dayRolls} day changes`);
    SPECS.forEach(([k, p, full], j) => sameOut(a, trs[j].out, full(cs), 1e-9, `${k}${p.n ?? ""} whole series`));
  });

  t.test("item 49: at 10,000 bars, 500 more ticks keep every tracker equal to a full recompute", a => {
    const rng = seeded(10000), cs = walk(rng, 10000);
    const trs = SPECS.map(([k, p]) => track(k, cs, p));
    for(let n = 0; n < 500; n++){
      const b = tick(rng, cs);
      for(const tr of trs) a.ok(updateLast(tr, b) !== null, "took the tick");
    }
    SPECS.forEach(([k, p, full], j) => sameOut(a, trs[j].out, full(cs), 1e-9, `${k}${p.n ?? ""} @10k`));
  });

  /* ---------------- item 36 part 2: the rest of the library, hand-worked ---------------- */
  // bars from [high, low, close, volume?] rows (open = close unless given as a fifth value), dated day(i)
  const hlc = rows => rows.map(([h, l, c, v = 0, o = c], i) => ({ time: day(i), open: o, high: h, low: l, close: c, volume: v }));
  const vals = (kind, cs, p, part) => { const v = track(kind, cs, p).vals; return part ? v[part] : v; };
  const same = (a, got, want, tol, label) => {
    a.eq(got.length, want.length, label + " length");
    want.forEach((w, i) => { if(w == null) a.eq(got[i] ?? null, null, `${label}[${i}] has no value`); else a.near(got[i], w, tol, `${label}[${i}]`); });
  };

  t.test("item 36 part 2: WMA 3 over 1..5 = 7/3, 10/3, 13/3 (weights 3, 2, 1, the latest the most)", a => {
    same(a, vals("wma", bars([1, 2, 3, 4, 5]), { n: 3 }), [null, null, 7/3, 10/3, 13/3], 1e-12, "wma");
  });
  t.test("item 36 part 2: Donchian 3 = the highest high and lowest low of 3 bars and their mean", a => {
    const cs = hlc([[5, 1, 3], [6, 2, 4], [4, 0, 2], [7, 3, 5], [3, 1, 2]]);
    same(a, vals("dc", cs, { n: 3 }, "up"), [null, null, 6, 7, 7], 1e-12, "up");
    same(a, vals("dc", cs, { n: 3 }, "lo"), [null, null, 0, 0, 0], 1e-12, "lo");
    same(a, vals("dc", cs, { n: 3 }, "mid"), [null, null, 3, 3.5, 3.5], 1e-12, "mid");
  });
  t.test("item 36 part 2: Keltner (2, ×1, ATR 2): EMA 29/3 and 95/9 ± Wilder's ATR 2 then 2.5", a => {
    // EMA2 (k = 2/3): 9, 29/3, 95/9; true ranges 2, 2, 3; ATR2 = (2+2)/2 = 2, then (3 + 2)/2 = 2.5
    const cs = hlc([[10, 8, 9], [11, 9, 10], [12, 9, 11]]), p = { n: 2, mult: 1, atr: 2 };
    same(a, vals("kc", cs, p, "mid"), [null, 29/3, 95/9], 1e-12, "mid");
    same(a, vals("kc", cs, p, "up"), [null, 29/3 + 2, 95/9 + 2.5], 1e-12, "up");
    same(a, vals("kc", cs, p, "lo"), [null, 29/3 - 2, 95/9 - 2.5], 1e-12, "lo");
  });
  t.test("item 36 part 2: Ichimoku (2, 3, 4, 2): conversion, base, spans drawn 1 bar ahead (past the last bar too), lagging span 1 bar back", a => {
    const cs = [5, 6, 7, 8, 9, 10].map((h, i) => ({ time: day(i), open: 3 + i, high: h, low: 1 + i, close: 3 + i, volume: 0 }));
    const tr = track("ichimoku", cs, { conv: 2, base: 3, spanB: 4, disp: 2 }), v = tr.vals;
    same(a, v.conv, [null, 3.5, 4.5, 5.5, 6.5, 7.5], 1e-12, "conversion = (highest high + lowest low) / 2 of 2 bars");
    same(a, v.base, [null, null, 4, 5, 6, 7], 1e-12, "base: of 3 bars");
    same(a, v.a, [null, null, null, 4.25, 5.25, 6.25], 1e-12, "span A at bar i = (conv + base) / 2 of bar i - 1");
    same(a, v.b, [null, null, null, null, 4.5, 5.5], 1e-12, "span B at bar i = the 4-bar mean of bar i - 1");
    same(a, v.lag, [4, 5, 6, 7, 8, null], 1e-12, "lagging span at bar i = the close of bar i + 1");
    const A = tr.shiftedOf("a"), B = tr.shiftedOf("b");
    a.eq(A.shift, 1); a.eq(A.arr[6 - A.shift], 7.25, "span A past the last bar (logical index 6)"); a.eq(B.arr[6 - B.shift], 6.5, "span B there");
    a.eq(tr.shiftedOf("lag").shift, -1);
  });
  t.test("item 36 part 2: Parabolic SAR (0.02, 0.02, 0.2): TradingView's Pine reference worked by hand, through a reversal", a => {
    // bar 1: up (close 10.5 > 9.5), EP 11, SAR = min(9 + .02 × 2, low 9) = 9; bar 2: EP 12 (af .04), SAR min(9.04, 9.5, 9) = 9;
    // bar 3: 9 + .04 × 3 = 9.12, EP 12.5 (af .06); bar 4: 9.12 + .06 × 3.38 = 9.3228 > low 8: reversal, SAR = EP 12.5
    const cs = hlc([[10, 9, 9.5], [11, 9.5, 10.5], [12, 10.5, 11.5], [12.5, 11, 12], [12, 8, 8.5]]);
    same(a, vals("psar", cs, { start: 0.02, inc: 0.02, max: 0.2 }), [null, 9, 9, 9.12, 12.5], 1e-12, "sar");
  });
  t.test("item 36 part 2: Supertrend (ATR 2, factor 1): down, held at 12, then up at the lower band 8.125", a => {
    // ATR2: 2, 2, 3.25, 5.375; bar 1 starts down (no ATR before it) at hl2 + ATR = 12; the upper band holds at 12; bar 4
    // closes 14.5 over it: up, its line the lower band (13.5 - 5.375 = 8.125: the previous close 7.5 was under the old 9)
    const cs = hlc([[10, 8, 9], [11, 9, 10], [12, 10, 11.5], [11, 7, 7.5], [15, 12, 14.5]]), p = { n: 2, factor: 1 };
    same(a, vals("supertrend", cs, p, "dn"), [null, 12, 12, 12, null], 1e-12, "down line");
    same(a, vals("supertrend", cs, p, "up"), [null, null, null, null, 8.125], 1e-12, "up line");
    const out = track("supertrend", cs, p).out;
    a.ok(out.up.length === 4 && !("value" in out.up[0]) && out.up[3].value === 8.125, "a direction's missing bars are whitespace points (a break in its line)");
  });
  t.test("item 36 part 2: VWAP bands: the volume-weighted deviation, sqrt(Σv·tp² / Σv − vwap²) = sqrt(0.75) on the second bar", a => {
    const cs = [{ time: 0, high: 3, low: 1, close: 2, volume: 10 }, { time: 3600, high: 6, low: 2, close: 4, volume: 30 },
                { time: 86400, high: 10, low: 8, close: 9, volume: 5 }];
    const v = track("vwapb", cs, { m1: 1, m2: 2 }).vals, sd = Math.sqrt(0.75);
    same(a, v.mid, [2, 3.5, 9], 1e-12, "the same VWAP"); same(a, v.mid, track("vwap", cs).vals, 1e-12, "as the VWAP tracker");
    same(a, v.up1, [2, 3.5 + sd, 9], 1e-12, "+1σ"); same(a, v.lo2, [2, 3.5 - 2 * sd, 9], 1e-12, "-2σ (a new day: 0)");
  });
  t.test("item 36 part 2: anchored VWAP from its bar on: hlc3 × volume / volume, nothing before it or without an anchor", a => {
    const cs = hlc([[3, 1, 2, 10], [6, 2, 4, 30], [10, 8, 9, 5]]);
    same(a, vals("avwap", cs, { from: day(1) }), [null, 4, 165/35], 1e-12, "from bar 1");
    same(a, vals("avwap", cs, { from: null }), [null, null, null], 0, "no anchor");
    same(a, vals("avwap", cs, { from: 86400 }), [null, null, null], 0, "an anchor of another time kind draws nothing");
  });
  t.test("item 36 part 2: the previous day's high, low and close: the regular session's; pre-market shows the last complete day", a => {
    const b = (time, h, l, c, ext) => ({ time, open: c, high: h, low: l, close: c, volume: 1, ...(ext ? { ext } : {}) });
    const cs = [b(0, 9, 1, 5, "pre"), b(3600, 5, 3, 4), b(7200, 6, 2, 5), b(10800, 9, 1, 7, "post"),
                b(86400, 8, 4, 6, "pre"), b(90000, 7, 5, 6), b(93600, 8, 6, 7)];
    const v = track("pdl", cs, { per: "day" }).vals;
    same(a, v.h, [null, null, null, null, 6, 6, 6], 0, "high (day 1's regular bars only: 6, not the extended 9)");
    same(a, v.l, [null, null, null, null, 2, 2, 2], 0, "low"); same(a, v.c, [null, null, null, null, 5, 5, 5], 0, "close (the regular close)");
    same(a, vals("pdl", hlc([[10, 8, 9], [11, 7, 10], [12, 9, 11]]), { per: "day" }, "l"), [null, 8, 7], 0, "daily bars: the bar before's");
  });
  t.test("item 36 part 2: classic pivot points of the prior period; calendar weeks start on Monday", a => {
    const P = track("pivots", hlc([[10, 8, 9], [11, 9, 10]]), { per: "day" }).vals;     // P = 9, range 2
    a.eq(P.p[0], null);
    for(const [k, w] of Object.entries({ p: 9, r1: 10, s1: 8, r2: 11, s2: 7, r3: 13, s3: 5 })) a.near(P[k][1], w, 1e-12, k);
    a.eq(periodKey("2026-01-05", "week"), periodKey("2026-01-11", "week"), "Monday to Sunday: one week");
    a.ok(periodKey("2026-01-12", "week") > periodKey("2026-01-11", "week"), "the next Monday: the next week");
    a.eq(periodKey(Date.UTC(2026, 0, 7, 15, 30) / 1000, "week"), periodKey("2026-01-05", "week"), "an intraday time");
    a.eq(periodKey("2026-03-31", "month"), "2026-03"); a.eq(periodKey("2026-03-31", "year"), "2026");
    // a week of daily bars, then Monday: its pivots from that week's high 14, low 7 and Friday's close 12
    const wk = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-12"].map((d, i) =>
      ({ time: d, open: 10, high: [11, 14, 12, 10, 13, 12][i], low: [9, 10, 7, 8, 11, 10][i], close: [10, 13, 8, 9, 12, 11][i], volume: 1 }));
    const W = track("pivots", wk, { per: "week" }).vals;
    a.eq(W.p[4], null, "the first week has none"); a.near(W.p[5], 11, 1e-12, "(14 + 7 + 12) / 3"); a.near(W.r1[5], 15, 1e-12, "2P - L");
  });
  t.test("item 36 fix round 1: a future's previous day and pivots by trade date: the session from 18:00 the evening before, Sunday evening is Monday's", a => {
    // CL=F-style 60m bars, exchange-local seconds (New York): Friday's session from Thursday 18:00, a Sunday-evening
    // stub that opens Monday's, Monday evening already Tuesday's
    const E = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000, H = 3600;
    const b = (t, h, l, c) => ({ time: t, open: c, high: h, low: l, close: c, volume: 1 });
    const cs = [b(E("2026-11-19") + 18 * H, 84, 83, 83.5), b(E("2026-11-20") + 2 * H, 85, 82, 84), b(E("2026-11-20") + 16 * H, 84.5, 83.8, 84.2),
                b(E("2026-11-22") + 18 * H, 83.7, 82.6, 83.4), b(E("2026-11-22") + 23 * H, 83.6, 83, 83.5),
                b(E("2026-11-23") + 10 * H, 83.9, 80, 80.5), b(E("2026-11-23") + 16 * H, 81, 80.1, 80.2),
                b(E("2026-11-23") + 18 * H, 80.4, 79.5, 79.6), b(E("2026-11-24") + 10 * H, 82, 79.9, 81.9)];
    const rule = { open: 18 * H, roll: true };
    const v = track("pdl", cs, { per: "day", rule }).vals;
    same(a, v.h, [null, null, null, 85, 85, 85, 85, 83.9, 83.9], 0, "high: Friday's session at Sunday 18:00 and Monday 10:00; Monday's (Sunday 18:00 to Monday 16:00) from Monday 18:00");
    same(a, v.l, [null, null, null, 82, 82, 82, 82, 80, 80], 0, "low: Tuesday's previous day is Monday's 80, not Monday evening's 79.5");
    same(a, v.c, [null, null, null, 84.2, 84.2, 84.2, 84.2, 80.2, 80.2], 0, "close: each session's last bar (Friday 16:00, Monday 16:00), not 23:00's");
    // the calendar (the old behaviour, still the rule for equities and crypto): Monday's "previous day" was the Sunday stub
    const cal = track("pdl", cs, { per: "day" }).vals;
    a.eq(cal.h[5], 83.7); a.eq(cal.l[5], 82.6); a.eq(cal.c[5], 83.5, "the bug the checkers found: Sunday 18:00-23:00 only");
    // weekly pivots: Sunday evening is the new week's, the old week closes on Friday 16:00
    const P = track("pivots", cs, { per: "week", rule }).vals;
    a.eq(P.p[2], null, "the first week has none");
    for(const i of [3, 5, 8]) a.near(P.p[i], (85 + 82 + 84.2) / 3, 1e-12, `bar ${i}: the week of Nov 16 (H 85, L 82, C 84.2)`);
    a.eq(track("pivots", cs, { per: "week" }).vals.p[3], null, "the calendar put Sunday evening in the old week");
    // the keys: trade date, Monday week, the month of the trade date; daily bars only roll the weekend
    a.eq(periodKey(E("2026-11-22") + 18 * H, "day", rule), periodKey(E("2026-11-23") + 9 * H, "day", rule), "Sunday 18:00 is Monday");
    a.ok(periodKey(E("2026-11-23") + 17 * H + 59 * 60, "day", rule) < periodKey(E("2026-11-23") + 18 * H, "day", rule), "17:59 Monday, 18:00 Tuesday");
    a.eq(periodKey(E("2026-11-22") + 18 * H, "week", rule), periodKey("2026-11-23", "week"), "Sunday evening: the week of Monday Nov 23");
    a.eq(periodKey(E("2026-04-30") + 18 * H, "month", rule), "2026-05", "Thursday Apr 30 18:00: Friday May 1's trade date, May");
    a.eq(periodKey(E("2026-04-30") + 18 * H, "month"), "2026-04"); a.eq(periodKey(E("2026-12-31") + 19 * H, "year", rule), "2027");
    const fx = { open: null, roll: true };
    a.eq(periodKey(E("2026-11-22") + 22 * H, "day", fx), periodKey(E("2026-11-23"), "day", fx), "FX: midnight days, a Sunday bar Monday's");
    a.eq(periodKey(E("2026-11-23") + 22 * H, "day", fx), periodKey(E("2026-11-23"), "day", fx), "FX: no evening session shift");
    a.eq(periodKey("2026-11-22", "day", fx), periodKey("2026-11-23", "day", fx), "a Sunday daily bar is Monday's");
    a.eq(periodKey("2026-11-21", "week", fx), periodKey("2026-11-23", "week"), "a Saturday too, and its week is Monday's");
    a.eq(periodKey("2026-03-31", "month", fx), "2026-03"); a.eq(periodKey("2026-05-31", "month", fx), "2026-06", "Sunday May 31: Monday June 1");
    a.eq(periodKey(E("2026-11-23") + 17 * H, "day", { open: 17 * H, roll: true }), periodKey(E("2026-11-24"), "day", { open: 17 * H, roll: true }), "a Chicago-time future: 17:00 local");
    // a tick on the last bar and a new bar after it: equal to a full recompute
    const tr = track("pivots", cs.slice(0, 8), { per: "day", rule });
    updateLast(tr, cs[8]); updateLast(tr, { ...cs[8], high: 83, low: 79, close: 82.5 });
    const full = track("pivots", [...cs.slice(0, 8), { ...cs[8], high: 83, low: 79, close: 82.5 }], { per: "day", rule });
    for(const k of ["p", "r1", "s3"]) same(a, tr.vals[k], full.vals[k], 1e-12, "incremental = full: " + k);
  });
  /* ---- final audit A6: the prior periods from the daily / monthly bars; VWAP's session by trade date ---- */
  const E6 = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000, H6 = 3600;
  const row6 = (time, h, l, c) => ({ time, open: c, high: h, low: l, close: c, volume: 1 });
  t.test("final audit A6: periodLookup: the prior day / week / month / year of the daily or monthly rows; the newest row is final only once a later one exists or the chart's day has passed it; never the rows' first period", a => {
    const rows = [row6("2026-11-16", 9, 1, 5), row6("2026-11-17", 10, 2, 6), row6("2026-11-18", 11, 3, 7), row6("2026-11-19", 12, 4, 8), row6("2026-11-20", 13, 5, 9),
                  row6("2026-11-23", 14, 6, 10), row6("2026-11-24", 15, 7, 11), row6("2026-11-25", 16, 8, 12)];
    const day = n => periodKey(E6("2026-11-" + n), "day");
    const L = periodLookup(rows, { per: "day", unit: "day" });
    a.eq(JSON.stringify(L.prev(day(24))), JSON.stringify({ h: 14, l: 6, c: 10, key: day(23), last: day(23), gap: false }), "Tuesday's prior day: Monday's row (fix round 1: its last day, no empty row)");
    a.eq(L.prev(day(23)).key, day(20), "Monday's: Friday's (the weekend has no row)");
    a.eq(L.prev(day(26)), null, "Thursday's would be Wednesday's, the newest row: not final (no later row, asked on Wednesday)");
    a.eq(periodLookup(rows, { per: "day", unit: "day", asOf: day(26) }).prev(day(26)).c, 12, "asked on Thursday: Wednesday had ended, final");
    a.eq(periodLookup(rows, { per: "day", unit: "day", asOf: day(25) }).prev(day(26)), null, "asked on Wednesday itself: still forming");
    a.eq(L.prev(day(17)), null, "the rows' first period may have begun before them: never counted");
    a.eq(L.prev(day(16)), null); a.eq(L.newest, day(25));
    // weeks: H the highest, L the lowest, C the last row's close
    const W = periodLookup(rows, { per: "week", unit: "day", asOf: day(26) });
    a.eq(W.prev(periodKey(E6("2026-11-23"), "week")), null, "the week of Nov 16 is the rows' first");
    const W2 = periodLookup([row6("2026-11-13", 50, 0, 1), ...rows], { per: "week", unit: "day", asOf: day(30) });
    a.eq(JSON.stringify(W2.prev(periodKey(E6("2026-11-30"), "week"))), JSON.stringify({ h: 16, l: 6, c: 12, key: periodKey(E6("2026-11-23"), "week"), last: day(25), gap: false }), "the week of Nov 23 (its last row Wednesday's)");
    a.eq(W2.prev(periodKey(E6("2026-11-23"), "week")).h, 13, "the week of Nov 16 (whole: a row of the week before it)");
    a.eq(periodLookup(rows, { per: "week", unit: "day" }).prev(periodKey(E6("2026-11-30"), "week")), null, "its last row the newest, asked on that day: not final");
    // months and years from monthly rows; no weeks from them
    const M = [row6("2024-12-01", 1, 1, 1), row6("2025-01-01", 260, 240, 250), row6("2025-06-01", 280, 200, 270), row6("2025-12-01", 288.62, 266.95, 271.86), row6("2026-01-01", 277.84, 243.42, 259.48)];
    const Y = periodLookup(M, { per: "year", unit: "month", asOf: "2026-11" });
    a.eq(JSON.stringify(Y.prev("2026")), JSON.stringify({ h: 288.62, l: 200, c: 271.86, key: "2025", last: "2025-12", gap: false }), "2025 from its months: December's close");
    a.eq(periodLookup(M, { per: "month", unit: "month" }).prev("2026-01").c, 271.86);
    a.eq(periodLookup(M, { per: "month", unit: "month" }).prev("2026-02"), null, "January the newest month: not final");
    a.eq(periodLookup(M, { per: "week", unit: "month" }), null, "weeks are no months"); a.eq(periodLookup(M, { per: "day", unit: "month" }), null);
    // rows without values or out of order are left out; a future's Sunday row is Monday's (the rule's roll)
    const odd = [row6("2026-11-19", 9, 1, 5), row6("2026-11-20", 10, 2, 6), { time: "2026-11-23", high: null, low: null, close: null }, row6("2026-11-18", 99, 0, 99), row6("2026-11-24", 11, 3, 7)];
    a.eq(periodLookup(odd, { per: "day", unit: "day", asOf: day(25) }).prev(day(25)).c, 7); a.eq(periodLookup(odd, { per: "day", unit: "day" }).prev(day(24)).c, 6, "the empty row is no period");
    const rule = { open: 18 * H6, roll: true };
    const S = periodLookup([row6("2026-11-25", 84.27, 80.13, 83.68), row6("2026-11-27", 86.6, 82.57, 83.08), row6("2026-11-29", 84.11, 82.72, 84.05)], { per: "day", unit: "day", rule });
    a.eq(S.newest, periodKey(E6("2026-11-30"), "day", rule), "CL=F's row stamped Sunday Nov 29 is Monday Nov 30's");
    a.eq(S.prev(periodKey(E6("2026-11-29") + 22 * H6, "day", rule)).c, 83.08, "Sunday 22:00's prior trade date: Friday Nov 27 (final: a later row exists)");
  });
  t.test("final audit A6: the previous day's lines and the pivots from the daily rows: AAPL's official close, CL=F's settlement and Thanksgiving fold, BTC-USD's extremes and its empty row; a tick equals a full recompute", a => {
    // AAPL-like 5m bars (New York local): Tue Nov 24's last bar closes 354.19, the official close is 354.07
    const b = (t, h, l, c, ext) => ({ time: t, open: c, high: h, low: l, close: c, volume: 1, ...(ext ? { ext } : {}) });
    const T = (d, hh, mm = 0) => E6(d) + hh * H6 + mm * 60;
    const cs = [b(T("2026-11-24", 9, 30), 352, 345.88, 350), b(T("2026-11-24", 15, 55), 354.37, 353, 354.19),
                b(T("2026-11-25", 4, 0), 354.6, 354.1, 354.5, "pre"), b(T("2026-11-25", 9, 30), 356, 350, 355), b(T("2026-11-25", 15, 55), 356.75, 355, 355.45)];
    const daily = [row6("2026-11-20", 354.34, 340.56, 342.56), row6("2026-11-23", 352.6, 345.44, 349.08), row6("2026-11-24", 354.4, 345.88, 354.07), row6("2026-11-25", 356.75, 345.13, 355.58)];
    const own = track("pdl", cs, { per: "day" }).vals;
    a.eq(own.c[3], 354.19, "the chart's own bars: the last 5-minute bar's close (the bug)"); a.eq(own.h[3], 354.37); a.eq(own.c[0], null, "and nothing on the first day");
    const ref = periodLookup(daily, { per: "day", unit: "day", asOf: periodKey(cs[4].time, "day") });
    const v = track("pdl", cs, { per: "day", ref }).vals;
    same(a, v.c, [349.08, 349.08, 354.07, 354.07, 354.07], 0, "the official closes: Monday's on the first day too, Tuesday's on Wednesday (its pre-market as well)");
    same(a, v.h, [352.6, 352.6, 354.4, 354.4, 354.4], 0, "the daily bar's high (354.40, not 354.37)");
    const P = track("pivots", cs, { per: "day", ref }).vals;
    a.near(P.p[3], (354.4 + 345.88 + 354.07) / 3, 1e-12, "P 351.45"); a.near(P.r1[3], 2 * (354.4 + 345.88 + 354.07) / 3 - 345.88, 1e-12, "R1 357.02");
    // the newest daily row (Wednesday's, forming) is no prior period: a Thursday bar falls back to the chart's own Wednesday
    const thu = [...cs, b(T("2026-11-27", 9, 30), 358, 356, 357)];
    const v2 = track("pdl", thu, { per: "day", ref });
    a.eq(v2.vals.c[5], 355.45, "Wednesday's row not final when asked on Wednesday: the chart's own bars"); a.ok(!v2.lacking(), "not a lack: the next day's request completes it");
    // a tick on the last bar and a new bar: equal to a full recompute
    const tr = track("pivots", cs.slice(0, 4), { per: "day", ref });
    updateLast(tr, cs[4]); updateLast(tr, { ...cs[4], high: 357, close: 356.2 });
    const full = track("pivots", [...cs.slice(0, 4), { ...cs[4], high: 357, close: 356.2 }], { per: "day", ref });
    for(const k of ["p", "r1", "s3"]) same(a, tr.vals[k], full.vals[k], 1e-12, "incremental = full: " + k);
    // CL=F: the settlement, and Thanksgiving: CME folds the holiday's session (Wed 18:00 on) into Friday's trade date
    const rule = { open: 18 * H6, roll: true }, hol = n => n * 86400 === E6("2026-11-26");
    const fut = [b(T("2026-11-24", 10), 82.13, 79.07, 81.5), b(T("2026-11-24", 16, 55), 81.8, 81.6, 81.69), b(T("2026-11-25", 10), 84.27, 80.13, 84), b(T("2026-11-25", 16, 55), 84.2, 84.1, 84.15),
                 b(T("2026-11-25", 19), 84.48, 83.8, 84.4), b(T("2026-11-26", 12), 84.45, 84.3, 84.42), b(T("2026-11-26", 19), 84.18, 83, 83.5), b(T("2026-11-27", 13), 84, 82.57, 82.91),
                 b(T("2026-11-29", 22, 40), 84.11, 82.72, 84.05)];
    const futDaily = [row6("2026-11-20", 84.35, 81.55, 83.98), row6("2026-11-23", 83.95, 79.87, 80.17), row6("2026-11-24", 82.13, 79.07, 82.05), row6("2026-11-25", 84.27, 80.13, 83.68), row6("2026-11-27", 86.6, 82.57, 83.08), row6("2026-11-29", 84.11, 82.72, 84.05)];
    const fref = periodLookup(futDaily, { per: "day", unit: "day", rule, asOf: periodKey(fut[8].time, "day", rule), folds: hol });
    const fv = track("pdl", fut, { per: "day", rule, ref: fref }).vals;
    a.eq(track("pdl", fut, { per: "day", rule }).vals.c[2], 81.69, "own bars: the last trade before 17:00"); a.eq(fv.c[2], 82.05, "the settlement");
    same(a, fv.c, [80.17, 80.17, 82.05, 82.05, 83.68, 83.68, 83.68, 83.68, 83.08], 0, "Wed 19:00 to Thu (the holiday) and Thu 19:00 to Fri: Wednesday's; Sunday 22:40: Friday's");
    a.eq(track("pdl", fut, { per: "day", rule }).vals.c[6], 84.42, "own bars: Friday's 'previous day' was the holiday stub");
    a.eq(track("pdl", fut, { per: "day", rule, ref: periodLookup(futDaily, { per: "day", unit: "day", rule }) }).vals.c[6], 84.42,
         "no fold rule (an FX or crypto clock): the rows lacking a day the bars hold is a gap, the bars' own day stands");
    // BTC-USD (UTC days): the daily bar's extremes; Yahoo's empty row for Nov 29: the chart's own Nov 29 stands, marked lacking
    const btc = [b(E6("2026-11-26") + 600, 61456.35, 59846.37, 60494), b(E6("2026-11-27") + 600, 62000, 58800, 59866), b(E6("2026-11-29") + 600, 60200, 58895.27, 59315.85),
                 b(E6("2026-11-30") + 600, 60400, 59600, 60000)];
    const bd = [row6("2026-11-25", 60479.33, 57241.84, 60378.2), row6("2026-11-26", 61532.55, 59879.45, 60494.71), row6("2026-11-27", 62104.9, 58759.47, 59866.37),
                row6("2026-11-28", 60198.09, 58896.08, 59321.42), { time: "2026-11-29", high: null, low: null, close: null }, row6("2026-11-30", 60447.95, 59590.96, 60451.47)];
    const btr = track("pdl", btc, { per: "day", ref: periodLookup(bd, { per: "day", unit: "day" }) });
    a.eq(btr.vals.h[1], 61532.55, "Nov 27's prior day high from the daily bar (the 5-minute bars missed it: 61,456.35)"); a.eq(btr.vals.l[1], 59879.45);
    a.eq(btr.vals.c[3], 59315.85, "Nov 30: the rows lack Nov 29 (null): the chart's own Nov 29, not Nov 28's row"); a.ok(btr.lacking(), "the loader asks again later");
  });
  t.test("final audit A6 fix round 1: a WEEK (or month) whose last day the rows lack or hold empty (BTC-USD's Sunday 11-29) is not taken whole by its key: the chart's own week stands and the lookup is asked again (lacking); a gap inside the week the same; a future's holiday stub at a week's end is folded as CME does", a => {
    // hourly crypto bars (UTC) Mon 11-23 .. Sun 11-29, then Mon 11-30: Sunday's last bar closes the week at 105
    const hb = [];
    for(let d = 23; d <= 30; d++) for(let h = 0; h < (d === 30 ? 2 : 24); h++)
      hb.push({ time: E6("2026-11-" + d) + h * H6, open: 100, high: 110, low: 90, close: d === 29 && h === 23 ? 105 : 100, volume: 1 });
    const wk = (from, to, skip) => { const r = []; for(let d = from; d <= to; d++) if(d !== skip) r.push(row6("2026-11-" + d, 110, 90, 100)); return r; };
    const empty = d => ({ time: "2026-11-" + d, open: null, high: null, low: null, close: null });
    const last = hb.length - 1, P = tr => (tr.vals.p[last]);
    const own = track("pivots", hb, { per: "week" });
    a.near(P(own), (110 + 90 + 105) / 3, 1e-12, "own bars: the week's close 105, P 101.667");
    // Yahoo's empty Sunday row, as the checker found it (the week otherwise whole by its key: P was 100, Saturday's close)
    const withEmpty = periodLookup([...wk(16, 28), empty(29), row6("2026-11-30", 110, 90, 100)], { per: "week", unit: "day" });
    a.eq(withEmpty.prev(periodKey(E6("2026-11-30"), "week")).gap, true, "the week holds an empty row");
    const t1 = track("pivots", hb, { per: "week", ref: withEmpty });
    a.near(P(t1), (110 + 90 + 105) / 3, 1e-12, "the chart's own week, not Saturday's close (was 100)"); a.ok(t1.lacking(), "lacking: asked again in 30 minutes");
    // the row simply missing (parseCandles drops a row without values): the rows' week ends on Saturday, the chart's on Sunday
    const missing = periodLookup([...wk(16, 28), row6("2026-11-30", 110, 90, 100)], { per: "week", unit: "day" });
    a.eq(missing.prev(periodKey(E6("2026-11-30"), "week")).last, periodKey(E6("2026-11-28"), "day"), "the rows' week ends on Saturday");
    const t2 = track("pivots", hb, { per: "week", ref: missing });
    a.near(P(t2), (110 + 90 + 105) / 3, 1e-12, "the chart's own week"); a.ok(t2.lacking());
    // Yahoo fills the row: the rows' week (its close Sunday's 104.2), not lacking
    const filled = periodLookup([...wk(16, 28), row6("2026-11-29", 111, 90, 104.2), row6("2026-11-30", 110, 90, 100)], { per: "week", unit: "day" });
    const t3 = track("pivots", hb, { per: "week", ref: filled });
    a.near(P(t3), (111 + 90 + 104.2) / 3, 1e-12, "the rows' week, Sunday's close"); a.ok(!t3.lacking());
    // an empty row inside the week (Wednesday's): not whole either
    const mid = periodLookup([...wk(16, 24), empty(25), ...wk(26, 29), row6("2026-11-30", 110, 90, 100)], { per: "week", unit: "day" });
    const t4 = track("pivots", hb, { per: "week", ref: mid });
    a.near(P(t4), (110 + 90 + 105) / 3, 1e-12, "a gap inside the week: the chart's own"); a.ok(t4.lacking());
    // a month: October's last day lacking in the rows, held by the chart's bars
    const mb = [{ time: E6("2026-10-30") + 12 * H6, open: 1, high: 50, low: 40, close: 45, volume: 1 }, { time: E6("2026-10-31") + 12 * H6, open: 1, high: 52, low: 41, close: 51, volume: 1 },
                { time: E6("2026-11-02") + 12 * H6, open: 1, high: 60, low: 55, close: 58, volume: 1 }];
    const months = [row6("2026-09-30", 49, 30, 44), row6("2026-10-01", 48, 35, 40), row6("2026-10-30", 50, 40, 45), row6("2026-11-02", 60, 55, 58)];
    const tm = track("pdl", mb, { per: "month", ref: periodLookup(months, { per: "month", unit: "day" }) });
    a.eq(tm.vals.c[2], 51, "November's bars: the chart's own October (its 31st), not the rows' Oct 30 close 45"); a.ok(tm.lacking());
    // a future's week ending on a holiday CME folds into the next trade date (Fri 2026-07-03, Independence Day observed):
    // the rows' week ends Thursday, the chart's own on its Friday stub: folded, the rows' week (Thursday's settlement)
    const rule = { open: 18 * H6, roll: true }, J = d => E6("2026-07-" + d);
    const fb = [{ time: J("01") + 10 * H6, open: 1, high: 70, low: 60, close: 65, volume: 1 }, { time: J("02") + 10 * H6, open: 1, high: 72, low: 61, close: 66, volume: 1 },
                { time: J("03") + 10 * H6, open: 1, high: 66.5, low: 65.5, close: 66.2, volume: 1 }, { time: J("06") + 10 * H6, open: 1, high: 68, low: 64, close: 67, volume: 1 }];
    const frows = [row6("2026-06-22", 1, 1, 1), row6("2026-06-29", 71, 59, 64), row6("2026-07-02", 72, 60, 66.4), row6("2026-07-06", 68, 64, 67)];
    const hol = n => n * 86400 === J("03");
    const tf = track("pdl", fb, { per: "week", rule, ref: periodLookup(frows, { per: "week", unit: "day", rule, folds: hol }) });
    a.eq(tf.vals.c[3], 66.4, "the holiday folded: the rows' week, Thursday's settlement"); a.ok(!tf.lacking());
    a.eq(track("pdl", fb, { per: "week", rule, ref: periodLookup(frows, { per: "week", unit: "day", rule }) }).vals.c[3], 66.2, "no fold rule: the chart's own week (its Friday stub)");
  });
  t.test("final audit A6: on W, the month and year of the MONTHLY rows: a week across the year's end no longer closes 2025 on 2026-01-02", a => {
    const wk = (t, h, l, c) => ({ time: t, open: c, high: h, low: l, close: c, volume: 1 });
    const cs = [wk("2025-12-15", 280, 270, 275), wk("2025-12-22", 276, 271, 273), wk("2025-12-29", 274, 268, 271.01), wk("2026-01-05", 265, 255, 260), wk("2026-01-12", 262, 258, 259)];
    const own = track("pivots", cs, { per: "year" }).vals;
    a.near(own.p[3], (280 + 268 + 271.01) / 3, 1e-12, "own bars (the bug): 2025 = the three weeks loaded, closing on 2026-01-02's 271.01");
    const months = [{ time: "2024-12-01", high: 1, low: 1, close: 1 }, ...Array.from({ length: 11 }, (_, i) => row6(`2025-${String(i + 1).padStart(2, "0")}-01`, 250 + i, 170 + i, 240)),
                    row6("2025-12-01", 288.62, 266.95, 271.86), row6("2026-01-01", 277.84, 243.42, 259.48)];
    const v = track("pivots", cs, { per: "year", ref: periodLookup(months, { per: "year", unit: "month", asOf: "2026-01" }) }).vals;
    const P = (288.62 + 170 + 271.86) / 3;
    a.near(v.p[3], P, 1e-12, "2026's weeks: 2025's H / L from its months, C December's 271.86"); a.near(v.p[4], P, 1e-12);
    a.eq(v.p[0], null, "2025's weeks: 2024 is the rows' first period (it may begin before them) and the bars hold no 2024: none");
  });
  t.test("final audit A6: VWAP (and its bands) on a future restart at the session's open, 18:00 New York the evening before (the trade date), not at midnight; equities and crypto keep item 19's key", a => {
    const b = (t, p, v = 10) => ({ time: t, open: p, high: p, low: p, close: p, volume: v });
    const cs = [b(E6("2026-11-24") + 16 * H6, 100), b(E6("2026-11-24") + 18 * H6, 110), b(E6("2026-11-24") + 23 * H6, 120), b(E6("2026-11-25") + 1 * H6, 130), b(E6("2026-11-25") + 10 * H6, 140)];
    const rule = { open: 18 * H6, roll: true };
    same(a, track("vwap", cs).vals, [100, 105, 110, 130, 135], 1e-12, "calendar days: a reset at 00:00, six hours into the session (the bug)");
    same(a, track("vwap", cs, { rule }).vals, [100, 110, 115, 120, 125], 1e-12, "by trade date: one VWAP from 18:00 on");
    const vb = track("vwapb", cs, { m1: 1, m2: 2, rule }).vals;
    same(a, vb.mid, [100, 110, 115, 120, 125], 1e-12, "the bands' VWAP the same"); a.near(vb.up1[3], 120 + Math.sqrt(200 / 3), 1e-9, "its deviation from 18:00 on");
    // Sunday 18:00 opens Monday's session: one VWAP through Monday
    const sun = [b(E6("2026-11-27") + 12 * H6, 50), b(E6("2026-11-29") + 18 * H6, 60), b(E6("2026-11-30") + 9 * H6, 70)];
    same(a, track("vwap", sun, { rule }).vals, [50, 60, 65], 1e-12, "Sunday evening and Monday: one session");
    // no rule: item 19's key exactly (vwapSessionKey)
    a.eq(JSON.stringify(track("vwap", cs, {}).vals), JSON.stringify(track("vwap", cs, { key: vwapSessionKey }).vals));
    a.eq(vwapKeyOf({}), vwapSessionKey, "no rule: item 19's key function itself");
  });
  t.test("item 36 part 2: the 52-week high and low, only where 52 weeks of bars are loaded", a => {
    const cs = [];
    for(let i = 0; i < 400; i++){ const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10); cs.push({ time: d, open: 1, high: i, low: 1000 - i, close: 1, volume: 1 }); }
    const v = track("hl52", cs).vals;
    a.eq(WEEKS52_DAYS, 364);
    a.eq(v.h[363], null, "363 days of bars before it: none");
    a.eq(v.h[364], 364, "bar 364: bars 1-364 (the one 364 days back is out)"); a.eq(v.l[364], 636);
    a.eq(v.h[399], 399); a.eq(v.l[399], 601, "bar 399: bars 36-399");
    // a random year and a half of daily bars, ticks and new days: the blocks equal a scan of the window at every bar
    const rng = seeded(52), d = [];
    for(let i = 0; i < 560; i++){ const c = 100 + 20 * Math.sin(i / 17) + rng() * 5; d.push({ time: new Date(Date.UTC(2024, 0, 1) + i * 86400000).toISOString().slice(0, 10), open: c, high: c + rng() * 3, low: c - rng() * 3, close: c, volume: 1 }); }
    const tr = track("hl52", d.slice(0, 500));
    for(let k = 500; k < 560; k++){
      for(let s = 0; s < 3; s++){ const b = { ...d[k], high: d[k].high + rng() * 4 * (s === 1 ? 1 : 0), low: d[k].low - rng() * 4 * (s === 2 ? 1 : 0) }; d[k] = b; a.ok(updateLast(tr, b) !== null); }
    }
    const naive = i => { const t0 = Date.parse(d[i].time) / 86400000; let h = -Infinity, l = Infinity; for(let j = 0; j <= i; j++) if(Date.parse(d[j].time) / 86400000 > t0 - 364){ h = Math.max(h, d[j].high); l = Math.min(l, d[j].low); } return [h, l]; };
    for(let i = 364; i < 560; i++){ const [h, l] = naive(i); if(tr.vals.h[i] !== h || tr.vals.l[i] !== l) a.eq(`${tr.vals.h[i]}/${tr.vals.l[i]}`, `${h}/${l}`, "bar " + i); }
  });
  t.test("item 36 part 2: Stochastic (3, 1, 2) and Stochastic RSI (RSI 2, stochastic 2, 1, 1) worked by hand", a => {
    const cs = hlc([[10, 8, 9], [11, 9, 10], [12, 9, 11], [11, 10, 10.5], [13, 10, 13]]);
    same(a, vals("stoch", cs, { k: 3, smooth: 1, d: 2 }, "k"), [null, null, 75, 50, 100], 1e-12, "%K");
    same(a, vals("stoch", cs, { k: 3, smooth: 1, d: 2 }, "d"), [null, null, null, 62.5, 75], 1e-12, "%D");
    // RSI 2 over 1, 2, 3, 2, 3, 4 = -, -, 100, 50, 75, 87.5; its 2-bar stochastic: 0, 100, 100
    same(a, vals("srsi", bars([1, 2, 3, 2, 3, 4]), { rsi: 2, stoch: 2, k: 1, d: 1 }, "k"), [null, null, null, 0, 100, 100], 1e-12, "Stoch RSI %K");
    same(a, vals("stoch", hlc([[5, 5, 5], [5, 5, 5], [5, 5, 5]]), { k: 2, smooth: 1, d: 1 }, "k"), [null, null, null], 0, "a flat range has no value");
  });
  t.test("item 36 part 2: ADX (2, 2) with ±DI: Wilder's smoothing from bar 1 (no true range at bar 0), worked in fractions", a => {
    const cs = hlc([[10, 8, 9], [12, 9, 11], [13, 10, 12], [12, 8, 9], [14, 9, 13]]), p = { di: 2, adx: 2 };
    same(a, vals("adx", cs, p, "plus"), [null, null, 50, 150/7, 550/17], 1e-12, "+DI");
    same(a, vals("adx", cs, p, "minus"), [null, null, 0, 200/7, 200/17], 1e-12, "-DI");
    same(a, vals("adx", cs, p, "adx"), [null, null, null, 400/7, 10900/210], 1e-12, "ADX = 100 × RMA2 of |+DI − −DI| / (+DI + −DI): 1, 1/7, 7/15");
  });
  t.test("item 36 part 2: OBV, CCI, Williams %R, MFI, rate of change, volume's average, rolling volatility, drawdown", a => {
    same(a, vals("obv", hlc([[10, 10, 10, 100], [11, 11, 11, 200], [10, 10, 10, 300], [10, 10, 10, 400], [12, 12, 12, 500]])), [null, 200, -100, -100, 400], 0, "OBV");
    same(a, vals("cci", bars([1, 2, 3, 7]), { n: 4 }), [null, null, null, 400/3], 1e-9, "CCI 4: (7 - 3.25) / (0.015 × 1.875)");
    same(a, vals("wpr", hlc([[10, 8, 9], [12, 9, 10], [11, 10, 11]]), { n: 2 }), [null, -50, -100/3], 1e-12, "%R 2");
    same(a, vals("mfi", hlc([[10, 10, 10, 100], [11, 11, 11, 200], [10.5, 10.5, 10.5, 300]]), { n: 2 }), [null, 1600/21, 4400/107], 1e-9, "MFI 2 (bar 0 on both sides, as Pine)");
    same(a, vals("roc", bars([10, 11, 12, 9]), { n: 2 }), [null, null, 20, -200/11], 1e-12, "ROC 2");
    const vm = track("volma", hlc([[1, 1, 1, 100], [1, 1, 1, 300], [1, 1, 1, 200]]), { n: 2 }).vals;
    same(a, vm.ma, [null, 200, 250], 0, "volume's average"); same(a, vm.rv, [null, 1.5, 0.8], 1e-12, "relative volume");
    same(a, vals("hv", bars([1, 2, 4, 4]), { n: 2, ann: 1 }), [null, null, 0, 100 * Math.LN2 / Math.SQRT2], 1e-12, "volatility: sample sd of ln 2, 0");
    a.near(vals("hv", bars([1, 2, 4, 4]), { n: 2, ann: 10 })[3], 1000 * Math.LN2 / Math.SQRT2, 1e-9, "annualised by its factor");
    same(a, vals("dd", bars([10, 12, 9, 13])), [0, 0, -25, 0], 1e-12, "drawdown from the highest close");
  });
  t.test("item 36 part 2: the volume profile: each bar's volume spread over its range, the point of control, the 70% value area", a => {
    // rows of 1 over 0-4. A (0-4, 40, up): 10 a row; B (2-4, 20, down): 10 in rows 2, 3; C (3-3, 10, up): row 3.
    const cs = [{ open: 1, high: 4, low: 0, close: 3, volume: 40 }, { open: 3, high: 4, low: 2, close: 2, volume: 20 }, { open: 3, high: 3, low: 3, close: 3, volume: 10 }];
    const p = volumeProfile(cs, 0, 2, 4, 70);
    a.eq(p.rows.map(r => r.vol).join(), "10,10,20,30"); a.eq(p.rows.map(r => r.up).join(), "10,10,10,20", "up volume (bars closing at or above their open)");
    a.eq(p.poc, 3); a.eq(p.pocPrice, 3.5); a.eq(p.total, 70);
    a.eq(`${p.vaLo}-${p.vaHi}`, "2-3", "30, then the row below (20): 50 ≥ 49"); a.eq(p.vaLowPrice, 2); a.eq(p.vaHighPrice, 4);
    const tie = volumeProfile([{ open: 1, high: 3, low: 0, close: 1, volume: 30 }, { open: 1, high: 2, low: 1, close: 1, volume: 30 }], 0, 1, 3, 90);
    a.eq(tie.rows.map(r => r.vol).join(), "10,40,10"); a.eq(`${tie.vaLo}-${tie.vaHi}`, "0-2", "equal neighbours join together");
    a.eq(volumeProfile(cs, 1, 1, 4, 70).from, 1, "the bars from..to only");
    a.eq(volumeProfile([{ open: 1, high: 2, low: 1, close: 1, volume: 0 }], 0, 0, 24, 70), null, "no volume: none");
    a.eq(volumeProfile([], 0, 0, 24, 70), null);
    const flat = volumeProfile([{ open: 5, high: 5, low: 5, close: 5, volume: 7 }], 0, 0, 24, 70);
    a.eq(flat.poc, 0); a.eq(flat.pocPrice, 5, "one price: one row there");
  });

  t.test("item 36 part 2: every new tracker's incremental tail equals a full recompute after each of 1,500 seeded ticks (aligned values, 1e-9)", a => {
    const rng = seeded(362), cs = walk(rng, 300);
    const SP = [["wma", { n: 9 }], ["kc", { n: 20, mult: 2, atr: 10 }], ["dc", { n: 20 }], ["ichimoku", { conv: 9, base: 26, spanB: 52, disp: 26 }],
                ["psar", { start: 0.02, inc: 0.02, max: 0.2 }], ["supertrend", { n: 10, factor: 3 }], ["vwapb", { m1: 1, m2: 2 }],
                ["avwap", { from: barTime(40) }], ["pdl", { per: "day" }], ["pivots", { per: "day" }], ["hl52", {}], ["stoch", { k: 14, smooth: 3, d: 3 }],
                ["srsi", { rsi: 14, stoch: 14, k: 3, d: 3 }], ["adx", { di: 14, adx: 14 }], ["obv", {}], ["cci", { n: 20 }], ["wpr", { n: 14 }],
                ["mfi", { n: 14 }], ["roc", { n: 9 }], ["volma", { n: 20 }], ["hv", { n: 20, ann: 15.87 }], ["dd", {}]];
    const trs = SP.map(([k, p]) => track(k, cs, p));
    const flatVals = v => Array.isArray(v) ? { v } : v;
    const check = (label, j) => {
      const got = flatVals(trs[j].vals), want = flatVals(track(SP[j][0], cs, SP[j][1]).vals);
      for(const k of Object.keys(want)){
        if(got[k].length !== want[k].length) a.eq(got[k].length, want[k].length, `${label} ${SP[j][0]}.${k} length`);
        for(let i = Math.max(0, want[k].length - 60); i < want[k].length; i++){
          const g = got[k][i] ?? null, w = want[k][i] ?? null;
          if(w == null ? g != null : !(Math.abs(g - w) <= 1e-9 * Math.max(1, Math.abs(w)))) a.eq(g, w, `${label} ${SP[j][0]}.${k}[${i}]`);
        }
      }
    };
    for(let n = 0; n < 1500; n++){
      const b = tick(rng, cs);
      SP.forEach(([k], j) => { const r = updateLast(trs[j], b); a.ok(r !== null, `${k} took tick ${n}`); });
      if(n % 50 === 0) SP.forEach((_, j) => check(`tick ${n}`, j));
    }
    SP.forEach((_, j) => check("end", j));
    // whole aligned arrays at the end, every index
    SP.forEach(([k, p], j) => { const g = JSON.stringify(trs[j].vals, (key, v) => typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
                                 const w = JSON.stringify(track(k, cs, p).vals, (key, v) => typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v);
                                 a.eq(g, w, k + " whole aligned values"); });
  });
}
