/* Item 17: total-return price mode. The pure transform and seam rules (js/total-return.js), the
   dividend factor parseCandles keeps (js/candles.js), the chart view drawing total-return bars
   from raw ones (js/chart.js, against tests/chart.test.js's fake lightweight-charts), the legend
   label, the image header and the saved choice. Runs in Node and in the self-test page.
   The SPY rows are the exact ones Yahoo returned for range=10y&interval=1mo on 2026-11-15 (the
   first four and the last four of 121, the last being the trailing regularMarketTime row). */
import { adjFactor, trFactor, trApplies, trBar, trBars, hasAdjustment, trNote, seamRatio, scaleFactors,
         alignLiveFactors, sameFactor, TR_LABEL, TR_NO_DIVIDENDS, FACTOR_TOL } from "../js/total-return.js";
import { parseCandles, mergeLive, sameLiveTick } from "../js/candles.js";
import { sameBar, revalidateStep } from "../js/switching.js";
import { createChartView, IND_DEFS } from "../js/chart.js";
import { legendTitle, legendReadout, legendLayout } from "../js/legend-model.js";
import { shotHeader } from "../js/shot-layout.js";
import { defaultDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { fakeLwc, frames, bars, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";            // item 42: the SMA 20 series is found by its theme colour

const NY = { gmtoffset: -18000, exchangeTimezoneName: "America/New_York", regularMarketTime: 1794603600,
             chartPreviousClose: 216.42, regularMarketPrice: 754.37 };
const SPY_TS = [1480568400, 1483246800, 1485925200, 1488344400, 1788235200, 1790827200, 1793505600, 1794603600];
const SPY_O = [220.72999572753906, 225.0399932861328, 227.52999877929688, 238.38999938964844, 762.010009765625, 764.3599853515625, 759.4500122070312, 760.0700073242188];
const SPY_H = [228.33999633789062, 229.7100067138672, 237.30999755859375, 240.32000732421875, 775.1400146484375, 781.6199951171875, 775.6400146484375, 760.1199951171875];
const SPY_L = [219.14999389648438, 223.8800048828125, 226.82000732421875, 231.61000061035156, 749.5999755859375, 750.3599853515625, 732.7100219726562, 747.8900146484375];
const SPY_C = [223.52999877929688, 227.52999877929688, 236.47000122070312, 235.74000549316406, 762.6300048828125, 755.719970703125, 754.3699951171875, 754.3699951171875];
const SPY_V = [1821910200, 1482408500, 1365136600, 1921474100, 941127000, 878589300, 536676500, 38720038];
const SPY_ADJ = [192.01873779296875, 195.45486450195312, 203.13458251953125, 203.3884735107422, 762.6300048828125, 755.719970703125, 754.3699951171875, 754.3699951171875];
const spyMonthly = () => ({ meta: { ...NY }, timestamp: SPY_TS.slice(),
  indicators: { quote: [{ open: SPY_O.slice(), high: SPY_H.slice(), low: SPY_L.slice(), close: SPY_C.slice(), volume: SPY_V.slice() }],
                adjclose: [{ adjclose: SPY_ADJ.slice() }] } });

/** Daily bars (string times) with closes `cl`, opens 1 below, factors `af` (1 = none). */
function day(i, close, af = 1){
  const b = { time: new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10), open: close - 1, high: close + 2,
              low: close - 3, close, volume: 1000 + i, ts: 1767600000 + i * 86400 };
  if(af !== 1) b.af = af;
  return b;
}
const json = o => JSON.stringify(o);
const hosts = () => ({ main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } });
function view(over){
  const raf = frames(), f = fakeLwc({ raf }), m = model(over);
  const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf });
  return { raf, f, m, v };
}
const mainSeriesOf = f => f.charts[0].series.find(s => ["Candlestick", "Bar", "Line", "Area", "Baseline"].includes(s.kind));

export default function(t){
  t.test("adjFactor / trFactor / trApplies", a => {
    a.near(adjFactor(192.01873779296875, 223.52999877929688), 0.8590289, 1e-6, "SPY Dec 2016");
    a.eq(adjFactor(754.37, 754.37), null, "a factor of 1 is not kept");
    for(const bad of [null, undefined, 0, -1, NaN, Infinity]){
      a.eq(adjFactor(bad, 10), null, "adjclose " + bad); a.eq(adjFactor(10, bad), null, "close " + bad);
    }
    a.eq(trFactor({ af: 0.9 }), 0.9); a.eq(trFactor({}), 1); a.eq(trFactor(null), 1); a.eq(trFactor({ af: -2 }), 1);
    for(const iv of ["1d", "1wk", "1mo"]) a.ok(trApplies(true, iv), iv);
    for(const iv of ["1m", "5m", "15m", "30m", "60m"]) a.ok(!trApplies(true, iv), iv + ": intraday is never adjusted");
    a.ok(!trApplies(false, "1d"), "off");
  });

  t.test("parseCandles: SPY 10y monthly keeps each bar's dividend factor; the latest bars and the folded trailing row carry none", a => {
    const cs = parseCandles(spyMonthly(), "1mo");
    a.eq(cs.length, 7, "the trailing regularMarketTime row is folded into November");
    a.eq(cs[0].time, "2016-12-01"); a.eq(cs[6].time, "2026-11-01");
    a.near(cs[0].af, SPY_ADJ[0] / SPY_C[0], 1e-15, "Dec 2016 factor = adjclose / close");
    a.near(cs[2].af, cs[0].af, 1e-6, "Feb 2017: no dividend went ex since December's close (float32 noise only)");
    a.ok(cs[3].af > cs[2].af, "March 2017 closes after the 2017-03-17 ex-date, so it is adjusted less");
    for(const i of [4, 5, 6]) a.ok(!("af" in cs[i]), `bar ${i}: adjclose = close, no factor kept`);
    a.eq(cs[6].close, 754.3699951171875, "the fold takes the trailing close");
    a.eq(cs[0].close, SPY_C[0], "the bars stay as traded");
  });

  t.test("parseCandles: a W/M bar takes the factor of the trailing row it folds in; intraday answers never get one", a => {
    const r = spyMonthly();
    r.indicators.adjclose[0].adjclose[7] = 754.0;                    // pretend the latest close is adjusted
    const cs = parseCandles(r, "1mo");
    a.near(cs[6].af, 754.0 / 754.3699951171875, 1e-15, "the folded bar carries the trailing row's factor");
    const intr = { meta: { ...NY, regularMarketTime: 1794603300 }, timestamp: [1794603000, 1794603300],
      indicators: { quote: [{ open: [1, 2], high: [3, 4], low: [0.5, 1], close: [2, 3], volume: [5, 6] }],
                    adjclose: [{ adjclose: [1.5, 2.5] }] } };
    for(const b of parseCandles(intr, "5m")) a.ok(!("af" in b), "5m bar has no factor");
    const noAdj = spyMonthly(); delete noAdj.indicators.adjclose;
    a.ok(parseCandles(noAdj, "1mo").every(b => !("af" in b)), "no adjclose in the answer: no factors");
    const holes = spyMonthly(); holes.indicators.adjclose[0].adjclose[0] = null;
    a.ok(!("af" in parseCandles(holes, "1mo")[0]), "a null adjclose is no factor (the bar is shown as traded)");
  });

  t.test("trBars on SPY 10y monthly: ends at the same last price, starts lower; volume, times and the raw bars untouched", a => {
    const raw = parseCandles(spyMonthly(), "1mo"), before = json(raw);
    const tr = trBars(raw);
    a.eq(tr.length, raw.length);
    a.near(tr[0].close, SPY_ADJ[0], 1e-9, "the first close is Yahoo's adjclose");
    a.ok(tr[0].close < raw[0].close, "starts lower");
    a.eq(tr[tr.length - 1].close, raw[raw.length - 1].close, "ends at the same last price");
    a.eq(tr[tr.length - 1], raw[raw.length - 1], "an unadjusted bar is the same object");
    a.near(tr[0].open / raw[0].open, raw[0].af, 1e-12, "open scaled by the same factor");
    a.near(tr[0].high / raw[0].high, raw[0].af, 1e-12); a.near(tr[0].low / raw[0].low, raw[0].af, 1e-12);
    a.eq(tr[0].volume, raw[0].volume, "volume is not scaled"); a.eq(tr[0].time, raw[0].time); a.eq(tr[0].ts, raw[0].ts);
    a.eq(json(raw), before, "raw bars unchanged");
    a.ok(hasAdjustment(raw)); a.ok(!hasAdjustment(raw.slice(4)), "the last three months: nothing to adjust");
    a.eq(trNote(true), TR_LABEL); a.eq(TR_LABEL, "Total return (dividends reinvested)");
    a.eq(trNote(false), `${TR_LABEL} · ${TR_NO_DIVIDENDS}`);
  });

  t.test("Yahoo's adjclose convention: the ex-date's change is P_ex / (P_prev - D); a window's return is the price return / f", a => {
    // Yahoo's factor: every bar before the ex-date times f = 1 - D / P_prev (P_prev = the close the
    // day before the ex-date). That is the dividend reinvested at P_prev - D, not at the ex-date
    // close. The ex-date close 98 is deliberately not P_prev - D (= 99), where the two agree.
    const D = 2, closes = [100, 101, 98, 100], f = 1 - D / closes[1];
    const raw = closes.map((c, i) => day(i, c, i < 2 ? f : 1));
    const tr = trBars(raw);
    a.near(tr[2].close / tr[1].close, closes[2] / (closes[1] - D), 1e-12, "the ex-date's change: 98 / 99");
    a.near(tr[3].close / tr[0].close, (closes[3] / closes[0]) / f, 1e-12, "the window's total return");
    a.near(tr[1].close / tr[0].close, closes[1] / closes[0], 1e-12, "before the ex-date: the price change itself");
    a.near(tr[3].close / tr[2].close, closes[3] / closes[2], 1e-12, "after it too");
    // not the other convention ((P_ex + D) / P_prev = 100 / 101): 0.98990 vs 0.99010
    a.ok(Math.abs(tr[2].close / tr[1].close - (closes[2] + D) / closes[1]) > 1e-4, "not reinvestment at the ex-date close");
  });

  t.test("seamRatio / scaleFactors: a chunk fetched before a dividend is put on the basis of the bars it joins", a => {
    // ref fetched after a dividend that went ex at bar 4: every bar before it has 0.99 more
    const ref = [day(3, 50, 0.99 * 0.98), day(4, 51, 0.98), day(5, 52)];
    const chunk = [day(0, 47, 0.98), day(1, 48, 0.98), day(2, 49, 0.98), day(3, 50, 0.98)];   // overlaps at bar 3
    const r = seamRatio(chunk, ref);
    a.near(r, 0.99, 1e-12, "ratio at the latest common bar");
    const fixed = scaleFactors(chunk, r);
    a.near(fixed[3].af, ref[0].af, 1e-12, "the overlapping bar lines up");
    a.near(fixed[0].af, 0.98 * 0.99, 1e-12);
    a.eq(chunk[0].af, 0.98, "the chunk itself is not mutated");
    a.eq(seamRatio(chunk, chunk.map(b => ({ ...b }))), 1, "same factors: 1");
    a.eq(scaleFactors(chunk, 1), chunk, "ratio 1: the same array");
    a.eq(seamRatio([day(0, 1)], [day(9, 1)]), null, "no common bar: nothing to check");
    a.eq(seamRatio([], ref), null);
    const back = scaleFactors([day(0, 1, 0.5)], 2);
    a.ok(!("af" in back[0]), "a factor rescaled to 1 is dropped");
  });

  t.test("alignLiveFactors: a dividend that went ex since the load rescales every older bar in place", a => {
    // loaded before the dividend: factors 0.97 up to bar 5, none after
    const cs = [0, 1, 2, 3, 4, 5, 6, 7].map(i => day(i, 100 + i, i <= 5 ? 0.97 : 1));
    const keep = cs.slice();
    // fresh 5d answer: dividend ex at bar 6 (D/close5 = 1%): bars 3..5 now 0.97 * 0.99, bars 6.. none
    const fresh = [3, 4, 5, 6, 7].map(i => day(i, 100 + i, i <= 5 ? 0.97 * 0.99 : 1));
    const n = alignLiveFactors(cs, fresh);
    a.eq(n, 6, "bars 0..5 changed (3..5 from fresh, 0..2 by the ratio)");
    for(let i = 0; i <= 5; i++) a.near(cs[i].af, 0.97 * 0.99, 1e-12, `bar ${i}`);
    a.ok(!("af" in cs[6]) && cs[7] === keep[7], "newer bars and the last bar (mergeLive's) untouched");
    a.ok(cs[0] !== keep[0] && keep[0].af === 0.97, "changed bars are new objects; the old ones are not mutated");
    a.eq(cs[0].close, 100, "prices untouched");
    a.eq(alignLiveFactors(cs, fresh), 0, "a second identical answer changes nothing");
    // the new ex-date (bar 4) lies inside fresh's window, after its first bar (2); an older
    // dividend (ex at bar 2) was already in the loaded factors
    const cs2 = [0, 1, 2, 3, 4, 5].map(i => day(i, 100 + i, i <= 1 ? 0.95 : 1));
    const fresh2 = [2, 3, 4, 5].map(i => day(i, 100 + i, i <= 3 ? 0.98 : 1));
    a.eq(alignLiveFactors(cs2, fresh2), 4, "bars 0..3");
    a.near(cs2[0].af, 0.95 * 0.98, 1e-12, "older than the window: times the ratio at the earliest common bar");
    a.near(cs2[1].af, 0.95 * 0.98, 1e-12);
    a.near(cs2[2].af, 0.98, 1e-12, "inside the window: fresh's factor"); a.near(cs2[3].af, 0.98, 1e-12);
    a.ok(!("af" in cs2[4]), "the ex-date bar itself is not adjusted");
    a.eq(alignLiveFactors(cs2.slice(), [day(40, 1)]), 0, "no overlap: nothing");
    a.eq(alignLiveFactors([day(0, 1)], [day(0, 1, 0.5)]), 0, "only the last bar: mergeLive's job");
    const same = [0, 1, 2].map(i => day(i, 10));
    a.eq(alignLiveFactors(same, [0, 1, 2].map(i => day(i, 10))), 0, "nothing to adjust");
    const tiny = [0, 1, 2].map(i => day(i, 10, 0.97));
    a.eq(alignLiveFactors(tiny, [0, 1, 2].map(i => day(i, 10, 0.97 * (1 + FACTOR_TOL / 2)))), 0, "float noise below the tolerance is no change");
  });

  t.test("a changed factor is a changed bar: sameBar, revalidateStep and sameLiveTick see it", a => {
    const b = day(0, 10), c = { ...b, af: 0.99 };
    a.ok(sameBar(b, { ...b }), "same"); a.ok(!sameBar(b, c), "only the factor differs");
    const shown = [day(0, 10, 0.98), day(1, 11)], fresh = [day(0, 10, 0.97), day(1, 11)];
    a.eq(revalidateStep(shown, fresh).kind, "full", "older factors moved: redraw, never a tail patch");
    const meta = { regularMarketTime: 5 };
    a.ok(sameLiveTick([day(0, 1), day(1, 2)], [day(1, 2)], meta, meta), "identical tick");
    a.ok(!sameLiveTick([day(0, 1), day(1, 2)], [day(1, 2, 0.99)], meta, meta), "the last bar's factor moved");
    // fix round 1: Yahoo's adjclose of an unchanged bar varies by up to ~4e-7 between requests
    // (closes identical); that is the same bar, or every revisit of a dividend payer is a full redraw
    const noise = x => ({ ...x, af: x.af * (1 + 4.3e-7) });
    a.ok(sameBar(shown[0], noise(shown[0])), "float noise in the factor: the same bar");
    a.eq(revalidateStep(shown, [noise(shown[0]), { ...shown[1] }]).kind, "same", "noise only: same");
    a.eq(revalidateStep(shown, [noise(shown[0]), { ...shown[1], close: 12 }]).kind, "tail", "noise plus a new last close: tail");
    a.ok(!sameBar(shown[0], { ...shown[0], af: shown[0].af * (1 + 3 * FACTOR_TOL) }), "above the tolerance: changed");
    a.ok(sameLiveTick([day(0, 1), day(1, 2, 0.98)], [noise(day(1, 2, 0.98))], meta, meta), "a tick whose last factor is noise only: same");
    a.ok(sameFactor(1, 1 + FACTOR_TOL / 2) && !sameFactor(1, 1 + 2 * FACTOR_TOL), "sameFactor: relative tolerance");
  });

  t.test("chart view: total-return bars drawn from raw ones; indicators, legend values and anchors use them", a => {
    const raw = bars(300).map((b, i) => i < 200 ? { ...b, af: 0.9 } : b);
    const before = json(raw);
    const { raf, f, m, v } = view({ candles: raw, totalReturn: true });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const s = mainSeriesOf(f);
    a.near(s.data[0].close, raw[0].close * 0.9, 1e-9, "first bar drawn scaled");
    a.eq(s.data[299].close, raw[299].close, "last bar as traded");
    a.eq(json(raw), before, "the model's bars are never changed"); a.eq(m.candles, raw);
    a.near(v.barAt(0).close, raw[0].close * 0.9, 1e-9, "legend / crosshair read the drawn bars");
    a.eq(v.barAt(299), raw[299], "an unadjusted bar is the raw object");
    a.eq(json(v.totalReturnInfo()), json({ shown: true, adjusted: true }));
    a.eq(v.factorAt(raw[0].time), 0.9); a.eq(v.factorAt(raw[250].time), 1); a.eq(v.factorAt("1999-01-01"), 1);
    const sma = v.values("sma20"), mean = raw.slice(0, 20).reduce((x, b) => x + b.close * 0.9, 0) / 20;
    a.near(sma[19], mean, 1e-9, "SMA 20 is computed on the drawn (total-return) closes");
    // the toggle: same view, range kept, no rebuild
    const r0 = f.charts[0].timeScale().getVisibleLogicalRange(), made = f.charts.length;
    m.totalReturn = false;
    a.ok(v.applyTotalReturn(), "switched off");
    a.eq(mainSeriesOf(f).data[0].close, raw[0].close, "prices as traded");
    a.eq(v.barAt(0), raw[0]); a.eq(v.factorAt(raw[0].time), 1); a.eq(v.totalReturnInfo().shown, false);
    // fix round 1: the toggle recomputes the indicators (values and the series drawn) on the new bars
    const rawMean = mean / 0.9, smaSeries = () => f.charts[0].series.find(s => s.kind === "Line" && s.options.color === pal(m.theme).ind.sma20);
    a.near(v.values("sma20")[19], rawMean, 1e-9, "off: SMA 20 on the raw closes");
    a.near(smaSeries().data[0].value, rawMean, 1e-9, "off: the SMA 20 series drawn from them");
    raf.flush();
    a.eq(json(f.charts[0].timeScale().getVisibleLogicalRange()), json(r0), "visible range kept");
    a.eq(f.charts.length, made, "no chart made or removed");
    a.ok(!v.applyTotalReturn(), "nothing to do when the mode already matches");
    m.totalReturn = true; a.ok(v.applyTotalReturn()); raf.flush();
    a.near(mainSeriesOf(f).data[0].close, raw[0].close * 0.9, 1e-9, "back on");
    a.near(v.values("sma20")[19], mean, 1e-9, "on again: SMA 20 on the scaled closes");
    a.near(smaSeries().data[0].value, mean, 1e-9, "and drawn so");
    a.eq(json(f.charts[0].timeScale().getVisibleLogicalRange()), json(r0), "range still kept");
  });

  t.test("chart view: a live tick in total-return mode lands in the drawn bars; intraday bars are never adjusted", a => {
    const raw = bars(120).map((b, i) => i < 60 ? { ...b, af: 0.95 } : b);
    const { raf, f, m, v } = view({ candles: raw, totalReturn: true });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const last = raw[raw.length - 1];
    const next = { ...last, time: "2025-05-01", close: last.close + 1, high: last.high + 1, ts: last.ts + 86400 };
    v.tickBars(mergeLive(m.candles, [next]));
    a.eq(v.barCount(), 121, "appended"); a.eq(v.barAt(120), next); a.eq(v.indexOfTime(next.time), 120);
    a.eq(mainSeriesOf(f).data.length, 121); a.eq(v.values("sma20").length, 121, "indicator values follow");
    const repl = { ...next, close: next.close + 0.5 };
    v.tickBars(mergeLive(m.candles, [repl]));
    a.eq(v.barCount(), 121, "same time replaces"); a.eq(v.barAt(120), repl);
    a.near(v.barAt(0).close, raw[0].close * 0.95, 1e-9, "older drawn bars stay adjusted");
    // fix round 1, the ex-date path: the morning's live answer carries yesterday's bar (the last on
    // screen) with its new factor plus today's bar; mergeLive replaces the one and appends the other,
    // and the drawn bar must be the scaled one (alignLiveFactors leaves that last bar to mergeLive)
    const exd = { ...repl, af: 0.97 }, today = { ...repl, time: "2025-05-02", ts: repl.ts + 86400, close: repl.close - 2, low: repl.low - 3 };
    v.tickBars(mergeLive(m.candles, [exd, today]));
    a.eq(v.barCount(), 122);
    a.near(v.barAt(120).close, repl.close * 0.97, 1e-9, "yesterday drawn with its factor");
    a.near(v.barAt(120).high, repl.high * 0.97, 1e-9);
    a.near(mainSeriesOf(f).data[120].close, repl.close * 0.97, 1e-9, "and so on the main series");
    a.eq(m.candles[120], exd, "the model keeps the raw bar"); a.eq(m.candles[120].close, repl.close);
    a.eq(v.barAt(121), today, "today: factor 1, as traded");
    const drawn = i => (i < 60 ? raw[i].close * 0.95 : i === 120 ? repl.close * 0.97 : i === 121 ? today.close : raw[i].close);
    let s20 = 0; for(let i = 102; i <= 121; i++) s20 += drawn(i);
    a.near(v.values("sma20")[121], s20 / 20, 1e-9, "the indicator tail took the drawn bars");
    // intraday: the choice is kept, the bars are shown as traded
    m.interval = "5m"; m.candles = bars(50, { intraday: true }).map(b => ({ ...b, af: 0.5 }));
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(v.totalReturnInfo().shown, false, "not shown on 5m");
    a.eq(mainSeriesOf(f).data[0].close, m.candles[0].close, "5m bars as traded");
    a.ok(!v.applyTotalReturn(), "nothing to switch on intraday");
  });

  t.test("chart view: the Baseline base sits on the drawn basis; a forced re-derive follows new factors", a => {
    const raw = bars(40).map(b => ({ ...b, af: 0.8 }));
    const { raf, f, m, v } = view({ candles: raw, totalReturn: true, type: "baseline", meta: { chartPreviousClose: 99 } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.near(mainSeriesOf(f).options.baseValue.price, 99 * 0.8, 1e-9, "previous close times the first bar's factor");
    m.totalReturn = false; v.applyTotalReturn();
    a.eq(mainSeriesOf(f).options.baseValue.price, 99, "as traded");
    m.totalReturn = true; v.applyTotalReturn();
    for(let i = 0; i < 39; i++) m.candles[i] = { ...m.candles[i], af: 0.7 };     // what alignLiveFactors does
    a.ok(!v.applyTotalReturn(), "unchanged mode: nothing without force");
    const sum20 = raw.slice(0, 20).reduce((x, b) => x + b.close, 0);
    a.near(v.values("sma20")[19], sum20 / 20 * 0.8, 1e-9, "SMA 20 on the old factors");
    a.ok(v.applyTotalReturn({ force: true, resetScale: false }), "forced");
    a.near(v.barAt(0).close, raw[0].close * 0.7, 1e-9, "the new factors are drawn");
    a.near(v.values("sma20")[19], sum20 / 20 * 0.7, 1e-9, "fix round 1: the indicators follow the new factors");
    m.totalReturn = false; v.applyTotalReturn();
    a.ok(!v.applyTotalReturn({ force: true }), "forced while off: the drawn bars ARE raw, nothing to redo");
  });

  t.test("chart view, a live answer across an ex-date (takeLiveFactors, then the tick): every drawn bar takes the new basis, no step at the last loaded bar", a => {
    // fix round 2: the wiring of loader.js refreshLive (D/W/M check, alignLiveFactors, the FORCED
    // re-derive) is the view's takeLiveFactors; refreshLive calls it, then merges the tick.
    // 60 loaded bars at 100, an older dividend's factor 0.97 on bars 0..39. The morning of an
    // ex-date (dividend 1 = 1% of the close before it), the 5d answer carries 0.99 on bars 56..59
    // and today's bar 60, ex-dividend at 99. Total return: every bar at 99 (bar 0 at 96.03).
    const loaded = () => Array.from({ length: 60 }, (_, i) => day(i, 100, i < 40 ? 0.97 : 1));
    const answer = () => [56, 57, 58, 59].map(i => day(i, 100, 0.99)).concat([day(60, 99)]);
    const { raf, f, m, v } = view({ candles: loaded(), totalReturn: true, ind: { ...model().ind, sma20: true, sma50: false } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0], s = mainSeriesOf(f);
    main.userRange({ from: 10.5, to: 55.5 }); raf.flush();                  // the user zoomed
    main.priceScale("right").applyOptions({ autoScale: false });            // and dragged the price scale
    a.near(s.data[0].close, 97, 1e-9, "before: the old basis"); a.eq(s.data[59].close, 100);
    const fresh = answer();
    a.eq(v.takeLiveFactors(fresh), 59, "bars 0..58 rescaled (56..58 from the answer, the older ones by the ratio)");
    v.tickBars(mergeLive(m.candles, fresh));
    raf.flush();
    const drawn = i => mainSeriesOf(f).data[i].close;
    for(const [i, want] of [[0, 96.03], [39, 96.03], [40, 99], [45, 99], [55, 99], [58, 99], [59, 99], [60, 99]]){
      a.near(drawn(i), want, 1e-9, `bar ${i} drawn at ${want}`);
      a.near(v.barAt(i).close, want, 1e-9, `bar ${i} as the legend / crosshair read it`);
    }
    a.near(drawn(59) / drawn(58), 1, 1e-12, "no step at the last loaded bar (the forced re-derive; without it 100 -> 99)");
    a.near(drawn(56) / drawn(55), 1, 1e-12, "none at the answer's first bar either");
    a.near(v.values("sma20")[60], 99, 1e-9, "SMA 20 on the new basis");
    a.eq(m.candles[0].close, 100, "the model's bars stay as traded"); a.near(m.candles[0].af, 0.97 * 0.99, 1e-12, "with the new factor");
    a.near(m.candles[59].af, 0.99, 1e-12, "the last loaded bar: the answer's (mergeLive)"); a.ok(!("af" in m.candles[60]));
    a.eq(json(main.timeScale().getVisibleLogicalRange()), json({ from: 10.5, to: 55.5 }), "the user's range kept");
    a.eq(main.priceScale("right").options.autoScale, false, "the dragged price scale kept");
    const data = mainSeriesOf(f).data;
    a.eq(v.takeLiveFactors(answer()), 0, "the same answer again: nothing to align");
    a.ok(mainSeriesOf(f).data === data, "and nothing redrawn");

    // total return off: the raw bars still take the factors (a later toggle or cached copy shows them)
    const off = view({ candles: loaded(), totalReturn: false });
    off.v.setData({ prec: 2, range: "fit" }); off.raf.flush();
    const offData = mainSeriesOf(off.f).data;
    a.eq(off.v.takeLiveFactors(answer()), 59, "aligned while off");
    a.ok(mainSeriesOf(off.f).data === offData, "nothing redrawn: the bars drawn are raw");
    off.m.totalReturn = true; off.v.applyTotalReturn();
    a.near(mainSeriesOf(off.f).data[0].close, 96.03, 1e-9, "switched on later: the new basis");
    // intraday bars carry no factors: nothing is aligned or drawn
    const intra = view({ interval: "5m", candles: bars(60, { intraday: true }).map(b => ({ ...b, af: 0.5 })), totalReturn: true });
    intra.v.setData({ prec: 2, range: "fit" }); intra.raf.flush();
    const iBars = intra.m.candles.slice();
    a.eq(intra.v.takeLiveFactors(intra.m.candles.slice(50).map(b => ({ ...b, af: 0.25 }))), 0, "intraday: nothing");
    a.ok(intra.m.candles.every((b, i) => b === iBars[i]), "the bars untouched");
    // not the bars on screen (a load replaced the model's bars and has not drawn them): nothing
    const other = view({ candles: loaded(), totalReturn: true });
    other.v.setData({ prec: 2, range: "fit" }); other.raf.flush();
    other.m.candles = loaded();
    a.eq(other.v.takeLiveFactors(answer()), 0, "model bars not on screen: nothing");
  });

  t.test("legend: the label while total-return bars are shown; the first bar's change on the drawn basis", a => {
    const meta = { shortName: "SPDR S&P 500", fullExchangeName: "NYSEArca", currency: "USD", chartPreviousClose: 100, regularMarketPrice: 754 };
    a.eq(legendTitle("SPY", meta, "M", { shown: true, adjusted: true }).tr, "Total return (dividends reinvested)");
    a.eq(legendTitle("SPY", meta, "M", { shown: false, adjusted: true }).tr, "");
    a.eq(legendTitle("SPY", meta, "M").tr, "", "no info: no label");
    a.ok(legendTitle("^GSPC", meta, "M", { shown: true, adjusted: false }).tr.includes(TR_NO_DIVIDENDS), "nothing adjusted: says so");
    const layout = legendLayout({ overlays: [], panes: [], vol: false }, IND_DEFS);
    const bar = { time: "2016-12-01", open: 88, high: 92, low: 87, close: 90, volume: 1 };
    const r = legendReadout(bar, null, 0, meta, layout, () => null, 0.9);
    a.eq(r.chg, "+0.00 (+0.00%)", "90 against 100 × 0.9");
    a.eq(legendReadout(bar, null, 0, meta, layout, () => null).chg, "-10.00 (-10.00%)", "default scale 1 (as before)");
  });

  t.test("image header names the mode; price and change stay the market quote", a => {
    const args = { symbol: "SPY", meta: { ...NY, fullExchangeName: "NYSEArca", currency: "USD", previousClose: 750, regularMarketChangePercent: 0.58 },
                   candles: [{ time: "2026-11-01", close: 754.37, ts: 1793505600 }], range: "10y", intervalLabel: "M", interval: "1mo" };
    const on = shotHeader({ ...args, totalReturn: true }), off = shotHeader(args);
    a.eq(on.detail, "M · NYSEArca · USD · Total return · as of 2026-11-13");
    a.eq(off.detail, "M · NYSEArca · USD · as of 2026-11-13");
    a.eq(on.price, off.price); a.eq(on.change, off.change);
  });

  t.test("the choice is saved per user in view.totalReturn (one flag for every symbol)", a => {
    const d = defaultDoc();
    a.eq(d.view.totalReturn, false); a.eq(stateFromDoc(d).totalReturn, false);
    const st = { ...stateFromDoc(d), totalReturn: true, symbol: "AAPL" };
    writeStateToDoc(d, st, ["view"]);
    a.eq(d.view.totalReturn, true);
    a.eq(stateFromDoc(d).totalReturn, true, "read back");
    a.eq(stateFromDoc({ ...d, view: { ...d.view, totalReturn: "yes" } }).totalReturn, false, "only a real true counts");
    a.eq(typeof stateFromDoc(d).totalReturn, "boolean");
  });

  t.test("trBar leaves an unadjusted bar alone and never mutates", a => {
    const b = day(0, 10), c = day(1, 10, 0.5), cc = json(c);
    a.eq(trBar(b), b); const t2 = trBar(c);
    a.eq(t2.close, 5); a.eq(t2.open, 4.5); a.eq(t2.af, 0.5, "the factor travels with the drawn bar");
    a.eq(json(c), cc);
  });
}
