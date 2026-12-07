/* Item 14: js/metrics.js (returns, risk, benchmark, trend), js/performance-model.js (the tab's words),
   the prefs keys and chart.js createDrawdownChart (on the fake lightweight-charts). Every expected
   value is worked out here by hand or by a separate, simpler computation, not by the code under test. */
import { dayNum, dayStr, addMonths, anchorFor, adjustedCloses, indexOnOrBefore, periodReturn, returnBetween, cagr,
         windowPoints, volatility, sharpeSortino, bestWorst, maxDrawdown, drawdownSeries, drawdownFrom, alignedReturns,
         betaCorr, captureRatios, trendState, withLivePrice, computeMetrics, PERIODS, MIN_RETURNS, FALLBACK_RF } from "../js/metrics.js";
import { perfModel, pctText, numText, dayText, spanText, signCls, rfText, NA, returnsWithDividends } from "../js/performance-model.js";
import { normPrefs, PREF_DEFAULTS, BENCH_RE, normBenchmark, RISK_FREE } from "../js/prefs.js";
import { SYMBOL_RE } from "../js/userdata.js";
import { rsiOf, atrOf } from "../js/indicators.js";
import { createDrawdownChart, drawdownSeriesSpec, drawdownOptions } from "../js/chart.js";
import { fakeLwc, frames } from "./chart.test.js";
import { pal } from "./css-tokens.js";

/** Weekday bars from `from` to `to` (inclusive), skipping `holidays`; close(i, day) gives each close. */
function weekdays(from, to, close, { holidays = [], af = null } = {}){
  const out = [];
  for(let d = dayNum(from), i = 0; d <= dayNum(to); d++){
    const day = dayStr(d), dow = new Date(d * 86400000).getUTCDay();
    if(dow === 0 || dow === 6 || holidays.includes(day)) continue;
    const c = close(i, day);
    const b = { time: day, open: c, high: c * 1.01, low: c * 0.99, close: c, volume: 1000, ts: d * 86400 + 52200 };
    const f = af ? af(i, day) : null;
    if(f != null && f !== 1) b.af = f;
    out.push(b); i++;
  }
  return out;
}
/** Every day (crypto). */
function everyDay(from, to, close){
  const out = [];
  for(let d = dayNum(from), i = 0; d <= dayNum(to); d++, i++){
    const c = close(i);
    out.push({ time: dayStr(d), open: c, high: c, low: c, close: c, volume: 1, ts: d * 86400 });
  }
  return out;
}
/** A deterministic wiggle (LCG) of daily returns around a drift. */
function wiggle(seed = 7){
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return (s / 2147483648 - 0.5) * 0.03; };
}
const pts = closes => closes.map((c, i) => ({ t: dayStr(dayNum("2026-01-05") + i), c }));

export default function(t){
  t.test("item 14 calendar: day numbers, months clamped to the month's end, each period's anchor", a => {
    a.eq(dayStr(dayNum("2026-11-20")), "2026-11-20");
    a.eq(dayNum("1970-01-02"), 1);
    a.ok(Number.isNaN(dayNum("2026-11")), "not a day");
    a.eq(addMonths("2026-03-31", -1), "2026-02-28", "Mar 31 - 1M");
    a.eq(addMonths("2024-03-31", -1), "2024-02-29", "leap year");
    a.eq(addMonths("2024-02-29", -12), "2023-02-28", "Feb 29 - 1Y");
    a.eq(addMonths("2026-01-15", -2), "2025-11-15", "across the year");
    a.eq(addMonths("2026-11-20", -120), "2016-11-20", "10Y");
    a.eq(anchorFor("2026-11-23", "1d"), "2026-11-22", "1D: the day before (a Monday's is Sunday)");
    a.eq(anchorFor("2026-11-23", "1w"), "2026-11-16");
    a.eq(anchorFor("2026-11-23", "1m"), "2026-10-23");
    a.eq(anchorFor("2026-11-23", "3m"), "2026-08-23");
    a.eq(anchorFor("2026-11-23", "6m"), "2026-05-23");
    a.eq(anchorFor("2026-11-23", "ytd"), "2025-12-31", "YTD: Dec 31 of the year before");
    a.eq(anchorFor("2026-11-23", "1y"), "2025-11-23");
    a.eq(anchorFor("2026-11-23", "3y"), "2023-11-23");
    a.eq(anchorFor("2026-11-23", "5y"), "2021-11-23");
    a.eq(anchorFor("2026-11-23", "10y"), "2016-11-23");
    a.eq(anchorFor("2026-11-23", "max"), null);
    const p = pts([1, 2, 3, 4]);
    a.eq(indexOnOrBefore(p, "2026-01-04"), -1, "before the first");
    a.eq(indexOnOrBefore(p, "2026-01-06"), 1);
    a.eq(indexOnOrBefore(p, "2027-01-01"), 3, "after the last");
  });

  t.test("item 14 returns: each period starts at the last bar on or before its anchor; total return from adjusted closes; CAGR", a => {
    // closes grow 0.04% a bar; a holiday on Dec 31 2025; bars before 2024 carry a 0.9 dividend factor
    const g = 1.0004;
    const bars = weekdays("2014-01-01", "2026-11-23", i => 100 * g ** i,
      { holidays: ["2025-12-31", "2025-11-21"], af: (i, d) => d < "2024-01-01" ? 0.9 : 1 });
    const last = bars.length - 1, idx = d => { for(let i = last; i >= 0; i--) if(bars[i].time <= d) return i; return -1; };
    const adj = i => bars[i].close * (bars[i].af || 1);
    a.eq(adjustedCloses(bars).length, bars.length);
    a.near(adjustedCloses(bars)[0].c, 90, 1e-9, "close x af");
    const p = adjustedCloses(bars);
    const check = (id, start) => {
      const r = periodReturn(p, id), s = idx(start);
      a.eq(r.start, bars[s].time, id + " start");
      a.eq(r.end, "2026-11-23", id + " end");
      a.near(r.ret, adj(last) / adj(s) - 1, 1e-12, id + " return");
      return r;
    };
    const d1 = check("1d", "2026-11-22");
    a.eq(d1.start, "2026-11-20", "Monday's 1D starts Friday");
    a.near(d1.ret, g - 1, 1e-12);
    check("1w", "2026-11-16");
    check("1m", "2026-10-23");
    const ytd = check("ytd", "2025-12-31");
    a.eq(ytd.start, "2025-12-30", "Dec 31 a holiday: the bar before");
    const y1 = check("1y", "2025-11-23");
    a.eq(y1.start, "2025-11-20", "Sunday anchor, the Friday a holiday: Thursday");
    const y3 = check("3y", "2023-11-23");
    a.near(y3.cagr, (adj(last) / adj(idx("2023-11-23"))) ** (365.25 / (dayNum("2026-11-23") - dayNum(y3.start))) - 1, 1e-12, "3Y CAGR");
    const y10 = check("10y", "2016-11-23");
    a.ok(y10.start < "2024-01-01" && y10.ret > 0, "10Y starts on a dividend-adjusted bar");
    const mx = periodReturn(p, "max");
    a.eq(mx.start, bars[0].time);
    a.near(mx.ret, adj(last) / 90 - 1, 1e-12, "Max from the first adjusted close");
    a.ok(mx.cagr != null && mx.years > 12, "Max CAGR over its span");
    a.eq(periodReturn(p, "6m").cagr, null, "no CAGR under 1Y");
    a.near(cagr(1, 2), Math.SQRT2 - 1, 1e-12, "doubling in two years");
    a.eq(cagr(0.5, 0.5), null, "under a year");
    a.near(cagr(0.1, 365 / 365.25), 1.1 ** (365.25 / 365) - 1, 1e-12, "a 1Y period of 365 days has a CAGR");
    a.eq(cagr(0.1, 364 / 365.25), null, "364 days: not a year");
    const y1p = periodReturn(adjustedCloses(weekdays("2024-01-01", "2026-11-20", i => 100 + i)), "1y");
    a.eq(y1p.start, "2025-11-20"); a.ok(y1p.cagr != null, "1Y (Nov 20 to Nov 20, 365 days) has its CAGR");
    a.eq(cagr(-1, 3), null, "a total loss");
    // returnBetween: the benchmark over the symbol's dates
    a.near(returnBetween(p, "2025-11-22", "2026-11-23"), adj(last) / adj(idx("2025-11-22")) - 1, 1e-12);
    a.eq(returnBetween(p, "2013-12-31", "2026-11-23"), null, "nothing that early");
  });

  t.test("item 14 a recent IPO: null (n/a) for every period and figure its history does not cover, never 0", a => {
    const bars = weekdays("2026-06-08", "2026-11-20", i => 20 + i * 0.1);
    const p = adjustedCloses(bars);
    for(const id of ["ytd", "6m", "1y", "3y", "5y", "10y"]) a.eq(periodReturn(p, id), null, id + " not covered");
    for(const id of ["1d", "1w", "1m", "3m", "max"]) a.ok(periodReturn(p, id) && Number.isFinite(periodReturn(p, id).ret), id + " covered");
    a.eq(periodReturn(p, "max").cagr, null, "Max under a year: no CAGR");
    const m = computeMetrics({ bars, bench: weekdays("2010-01-04", "2026-11-20", i => 100 + i * 0.01), rf: 0.04, window: "1y" });
    a.eq(m.risk.volatility, null); a.eq(m.risk.maxDrawdown, null); a.eq(m.risk.sharpe, null); a.eq(m.risk.sortino, null);
    a.eq(m.risk.best, null); a.eq(m.risk.worst, null);
    a.eq(m.current.from52w, null, "no 52 weeks yet");
    a.ok(m.current.fromHigh && m.current.fromHigh.value === 0, "at its high (a real 0: it is covered)");
    a.eq(m.vs.beta, null); a.eq(m.vs.corr, null); a.eq(m.vs.up, null); a.eq(m.vs.down, null);
    a.eq(m.trend.vs200, null); a.eq(m.trend.cross, null);
    a.ok(m.trend.vs50 != null, "50 bars: the 50-day average is there");
    a.eq(m.drawdown.length, 0);
    const y1 = m.returns.find(r => r.id === "1y");
    a.eq(y1.ret, null); a.eq(y1.bench, null); a.eq(y1.excess, null);
    // the words: n/a, never 0
    const mod = perfModel({ sym: "NEWCO", bench: "SPY", status: "ok", benchStatus: "ok", metrics: m, rf: { rate: 0.04, source: "irx" } });
    const row = id => mod.returns.rows.find(r => r.id === id);
    a.eq(row("1y").ret.text, NA); a.eq(row("1y").ret.cls, "na"); a.eq(row("10y").cagr.text, NA); a.eq(row("max").cagr.text, NA);
    a.ok(row("1m").ret.text !== NA);
    a.eq(mod.risk.find(r => r.id === "vol").value, NA);
    a.eq(mod.risk.find(r => r.id === "vol").cls, "na", "n/a in the quiet style");
    a.eq(mod.drawdown.points.length, 0);
    a.eq(mod.drawdown.empty, "n/a: the history starts Jun 8, 2026, inside the 1Y window");
    a.eq(mod.risk.find(r => r.id === "sharpe").value, NA);
    a.eq(mod.vs.rows.find(r => r.id === "beta").value, NA);
    a.eq(mod.trend.find(r => r.id === "vs200").value, NA);
    a.eq(mod.trend.find(r => r.id === "cross").value, NA);
    // fewer than MIN_RETURNS returns
    a.eq(volatility(pts([1, 2, 3])), null);
    a.eq(sharpeSortino(pts(new Array(MIN_RETURNS).fill(1).map((x, i) => 1 + i))).sharpe, null, "19 returns");
    a.eq(betaCorr([0.1, 0.2], [0.1, 0.2]).beta, null);
  });

  t.test("item 14 risk: volatility from log returns (252 / 365), Sharpe and Sortino by hand, best / worst day", a => {
    const x = 0.01, closes = [100];
    for(let i = 0; i < 40; i++) closes.push(closes[i] * Math.exp(i % 2 ? -x : x));
    a.near(volatility(pts(closes)), 0.1607673904937001, 1e-12, "x * sqrt(n/(n-1)) * sqrt(252)");
    a.near(volatility(pts(closes), 365), 0.19348358440936902, 1e-12, "crypto: sqrt(365)");
    const rc = [100];
    for(let i = 0; i < 21; i++) rc.push(rc[i] * (1 + (i % 2 ? -0.005 : 0.01)));
    let s = sharpeSortino(pts(rc), 0);
    a.near(s.sharpe, 5.908391567007973, 1e-9, "Sharpe rf 0");
    a.near(s.sortino, 13.145341380123988, 1e-9, "Sortino rf 0");
    s = sharpeSortino(pts(rc), 0.0252);
    a.near(s.sharpe, 5.701597862162692, 1e-9, "Sharpe rf 2.52% (0.0001 a day)");
    a.near(s.sortino, 12.43652395276436, 1e-9, "Sortino rf 2.52%");
    const bw = bestWorst(pts(rc));
    a.near(bw.best.r, 0.01, 1e-12); a.eq(bw.best.t, pts(rc)[1].t, "the first +1% day");
    a.near(bw.worst.r, -0.005, 1e-12);
  });

  t.test("item 14 drawdown: deepest fall with peak, trough and recovery; the curve; from the high", a => {
    const p = pts([100, 120, 90, 110, 125, 100]);
    const dd = maxDrawdown(p);
    a.near(dd.depth, -0.25, 1e-12);
    a.eq(dd.peak, p[1].t); a.eq(dd.trough, p[2].t); a.eq(dd.recovered, p[4].t); a.eq(dd.days, 2);
    const curve = drawdownSeries(p).map(x => +x.value.toFixed(6));
    a.eq(curve.join(), [0, 0, -25, -8.333333, 0, -20].join());
    a.eq(drawdownSeries(p)[2].time, p[2].t);
    const nr = maxDrawdown(pts([100, 80, 90]));
    a.near(nr.depth, -0.2, 1e-12); a.eq(nr.recovered, null, "not recovered"); a.eq(nr.days, null);
    const eqp = pts([100, 120, 90, 120, 110]);
    a.eq(maxDrawdown(eqp).recovered, eqp[3].t, "back at exactly the peak's close counts as recovered");
    const up = maxDrawdown(pts([1, 2, 3]));
    a.eq(up.depth, 0); a.eq(up.peak, null, "never fell");
    const f = drawdownFrom(p, 0);
    a.near(f.value, -0.2, 1e-12); a.eq(f.high, p[4].t);
    a.near(drawdownFrom(p, 5).value, 0, 1e-12, "from its own close");
    a.eq(drawdownFrom(p, 9), null);
    // the window: from the last bar on or before the anchor
    const bars = weekdays("2020-01-01", "2026-11-20", i => 100 + i);
    const w = windowPoints(adjustedCloses(bars), "3y");
    a.eq(w[0].t, "2023-11-20"); a.eq(w[w.length - 1].t, "2026-11-20");
    a.eq(windowPoints(adjustedCloses(bars), "5y")[0].t, "2021-11-19", "Saturday anchor: the Friday");
  });

  t.test("item 14 benchmark: SPY vs SPY beta 1.00, correlation 1.00, captures 100%, excess 0; scaled and inverse; aligned days", a => {
    const r = wiggle(11);
    let c = 300;
    const spy = weekdays("2018-01-02", "2026-11-20", () => (c *= 1 + 0.0003 + r()), { af: (i, d) => d < "2022-01-01" ? 0.95 : 1 });
    for(const win of ["1y", "3y", "5y"]){
      const m = computeMetrics({ bars: spy, bench: spy, rf: 0.04, window: win });
      a.eq(m.vs.beta, 1, win + " beta exactly 1");
      a.near(m.vs.corr, 1, 1e-12, win + " correlation");
      a.near(m.vs.up, 1, 1e-12); a.near(m.vs.down, 1, 1e-12);
      a.ok(m.vs.days > 200, "aligned days");
      for(const row of m.returns) if(row.ret != null){ a.eq(row.bench, row.ret, row.id + " bench = self"); a.eq(row.excess, 0, row.id + " excess"); }
      const mod = perfModel({ sym: "SPY", bench: "SPY", status: "ok", benchStatus: "ok", metrics: m, rf: { rate: 0.04, source: "irx" } });
      a.eq(mod.vs.rows.find(x => x.id === "beta").value, "1.00");
      a.eq(mod.vs.rows.find(x => x.id === "corr").value, "1.00");
      a.eq(mod.vs.rows.find(x => x.id === "up").value, "100.0%");
      a.eq(mod.returns.rows.find(x => x.id === "1y").excess.text, "0.00%");
    }
    // a series moving twice the benchmark's every day: beta 2, correlation 1; the inverse: -1
    const ra = [], rb = [];
    const w = wiggle(3);
    for(let i = 0; i < 60; i++){ const x = w(); rb.push(x); ra.push(2 * x); }
    let bc = betaCorr(ra, rb);
    a.near(bc.beta, 2, 1e-12); a.near(bc.corr, 1, 1e-12);
    bc = betaCorr(rb.map(x => -x), rb);
    a.near(bc.beta, -1, 1e-12); a.near(bc.corr, -1, 1e-12);
    const cap = captureRatios(ra, rb);
    a.ok(cap.up > 1.9 && cap.up < 2.1 && cap.down > 1.9 && cap.down < 2.1, "about 2x both ways");
    a.eq(captureRatios([0.1, 0.1], [0.1, 0.1]).up, null, "too few up days");
    // a flat benchmark day is neither up nor down
    const flat = captureRatios([...new Array(5).fill(0.02), 0.05, 0.05, 0.05, ...new Array(5).fill(-0.01)],
                               [...new Array(5).fill(0.01), 0, 0, 0, ...new Array(5).fill(-0.01)]);
    a.near(flat.up, 2, 1e-9, "up days only"); a.near(flat.down, 1, 1e-9); a.eq(flat.upDays, 5); a.eq(flat.downDays, 5);
    // crypto (every day) against an equity benchmark (weekdays): returns between common days
    const btc = everyDay("2026-11-02", "2026-11-16", i => 100 + i);         // Mon Nov 2 .. Mon Nov 16
    const eq = weekdays("2026-11-02", "2026-11-16", i => 50 + i);
    const al = alignedReturns(adjustedCloses(btc), adjustedCloses(eq), "2026-11-02");
    a.eq(al.ra.length, 10, "11 common weekdays, 10 returns");
    const mon = al.ts.indexOf("2026-11-09");
    a.near(al.ra[mon], 107 / 104 - 1, 1e-12, "Monday's crypto return folds in the weekend (Fri 104 -> Mon 107)");
    a.near(al.rb[mon], 55 / 54 - 1, 1e-12);
    a.eq(alignedReturns(adjustedCloses(btc), adjustedCloses(eq), "2026-11-10").ts[0], "2026-11-11", "from the given day");
    // a benchmark that does not reach back to the window's start: n/a
    const late = weekdays("2026-06-01", "2026-11-20", i => 10 + i);
    const m = computeMetrics({ bars: spy, bench: late, window: "1y" });
    a.eq(m.vs.beta, null, "benchmark shorter than the window"); a.eq(m.vs.up, null);
    a.eq(m.returns.find(x => x.id === "1y").bench, null);
    a.ok(m.returns.find(x => x.id === "1m").bench != null, "but its 1M is there");
    // a symbol whose history stops earlier (halted, delisted): the benchmark over the symbol's dates only
    const stopped = spy.filter(b => b.time <= "2026-06-30");
    const ms = computeMetrics({ bars: stopped, bench: spy, window: "1y" });
    const r1 = ms.returns.find(x => x.id === "1y");
    a.eq(r1.end, "2026-06-30");
    a.near(r1.bench, returnBetween(adjustedCloses(spy), r1.start, "2026-06-30"), 1e-12, "the benchmark to the symbol's last day, not its own");
    a.eq(r1.excess, 0, "the same series over the same dates");
  });

  t.test("item 14 trend: % from the 50/200-day averages, ATR and RSI as indicators.js computes them, the last 50/200 cross", a => {
    const r = wiggle(5);
    let c = 100;
    const bars = weekdays("2024-01-01", "2026-11-20", () => (c *= 1 + r()));
    const n = bars.length, closes = bars.map(b => b.close);
    const avg = k => closes.slice(n - k).reduce((s, x) => s + x, 0) / k;
    const ts = trendState(bars);
    a.near(ts.sma50, avg(50), 1e-9); a.near(ts.vs50, closes[n - 1] / avg(50) - 1, 1e-12);
    a.near(ts.sma200, avg(200), 1e-9); a.near(ts.vs200, closes[n - 1] / avg(200) - 1, 1e-12);
    a.near(ts.rsi, rsiOf(bars, 14).at(-1).value, 1e-12, "RSI 14 = the chart's");
    a.near(ts.atrPct, atrOf(bars, 14).at(-1).value / closes[n - 1], 1e-12, "ATR 14 / close");
    // falls for 260 bars, then rises: one golden cross; brute force its first day
    const vbars = weekdays("2024-01-01", "2026-11-20", i => i < 260 ? 300 - i * 0.5 : 170 + (i - 260) * 1.2);
    const v = trendState(vbars);
    const sma = (k, i) => { let s = 0; for(let j = i - k + 1; j <= i; j++) s += vbars[j].close; return s / k; };
    let first = null;
    for(let i = 200; i < vbars.length; i++) if(sma(50, i) > sma(200, i) && sma(50, i - 1) <= sma(200, i - 1)) first = vbars[i].time;
    a.eq(v.cross.state, "golden"); a.eq(v.cross.since, first, "the first day of the golden cross");
    const dn = trendState(weekdays("2024-01-01", "2026-11-20", i => 1000 - i));
    a.eq(dn.cross.state, "death"); a.eq(dn.cross.since, null, "no cross in the data");
    a.eq(dn.cross.from, weekdays("2024-01-01", "2026-11-20", i => 1000 - i)[199].time);
    const short = trendState(bars.slice(0, 14));
    a.eq(short.atrPct, null); a.eq(short.rsi, null); a.eq(short.sma50, null);
  });

  t.test("item 14 live price: today's close replaced, a new day appended, an older day ignored; factor kept", a => {
    const bars = [{ time: "2026-11-19", open: 1, high: 2, low: 1, close: 1.5, ts: 1, af: 0.99 },
                  { time: "2026-11-20", open: 10, high: 12, low: 9, close: 11, ts: 2, af: 0.98 }];
    const same = withLivePrice(bars, 13, "2026-11-20");
    a.eq(same.length, 2); a.eq(same[1].close, 13); a.eq(same[1].high, 13, "range widened"); a.eq(same[1].low, 9);
    a.eq(same[1].af, 0.98); a.eq(bars[1].close, 11, "the history is not changed");
    const next = withLivePrice(bars, 12, "2026-11-23");
    a.eq(next.length, 3); a.eq(next[2].time, "2026-11-23"); a.eq(next[2].close, 12); a.eq(next[2].af, undefined, "factor 1");
    a.eq(withLivePrice(bars, 12, "2026-11-18"), bars, "older: unchanged");
    a.eq(withLivePrice(bars, 11, "2026-11-20"), bars, "same close: unchanged");
    a.eq(withLivePrice(bars, NaN, "2026-11-20"), bars);
    a.eq(withLivePrice([], 5, "2026-11-20").length, 0);
  });

  t.test("item 14 words: percentages, n/a, dates, notes per status, the risk-free line", a => {
    a.eq(pctText(0.12345), "+12.35%"); a.eq(pctText(-0.0052), "-0.52%"); a.eq(pctText(0), "0.00%");
    a.eq(pctText(-0.00001), "0.00%", "no negative zero"); a.eq(pctText(12.3456), "+1,235%", "large: no decimals, grouped");
    a.eq(pctText(0.143, { digits: 1, sign: false }), "14.3%"); a.eq(pctText(null), NA); a.eq(pctText(NaN), NA);
    a.eq(pctText(2.69684), "+269.7%", "from 100%: one decimal"); a.eq(pctText(-1), "-100.0%");
    a.eq(spanText("2026-10-06", "2026-11-20"), "Oct 6 → Nov 20, 2026", "one year: once");
    a.eq(spanText("2020-02-19", "2021-03-23"), "Feb 19, 2020 → Mar 23, 2021");
    a.eq(numText(1), "1.00"); a.eq(numText(-0.001), "0.00"); a.eq(numText(null), NA);
    a.eq(dayText("2026-11-20"), "Nov 20, 2026"); a.eq(dayText(null), NA);
    a.eq(signCls(0.1), "up"); a.eq(signCls(-0.1), "down"); a.eq(signCls(0), ""); a.eq(signCls(null), "na");
    a.eq(rfText({ rate: 0.0421, source: "irx" }), "Risk-free rate 4.21% · 13-week T-bill (^IRX)");
    a.eq(rfText({ rate: FALLBACK_RF, source: "irx-fallback" }), "Risk-free rate 4.00% · fallback: ^IRX unavailable");
    a.eq(perfModel({ sym: "AAPL", status: "pending" }).notes[0], "Loading the full daily history…");
    a.ok(/tries again/.test(perfModel({ sym: "AAPL", status: "failed" }).notes[0]));
    a.eq(perfModel({ sym: "zzzq", status: "nodata" }).notes[0], "Yahoo has no daily history for ZZZQ.");
    const bars = weekdays("2020-01-01", "2026-11-20", i => 100 + i);
    const m = computeMetrics({ bars, window: "3y" });
    const mod = perfModel({ sym: "AAPL", bench: "QQQ", status: "ok", benchStatus: "failed", metrics: m, window: "3y", rf: { rate: 0, source: "zero" } });
    a.eq(mod.notes.join(), "QQQ's history is unavailable right now.");
    a.eq(mod.riskTitle, "Risk (3Y)"); a.eq(mod.vs.title, "Versus QQQ (3Y)"); a.eq(mod.drawdown.title, "Drawdown (3Y)");
    a.eq(mod.returns.rows.map(r => r.label).join(), PERIODS.map(p => p.label).join());
    a.eq(mod.returns.rows.find(r => r.id === "1y").bench.text, NA, "no benchmark: n/a");
    a.ok(/^Total return, dividends reinvested · as of Nov 20, 2026/.test(mod.sub));
    a.eq(mod.drawdown.points.length, m.drawdown.length);
    a.eq(mod.risk.find(r => r.id === "mddDates").value, "none", "never fell: no dates");
    a.eq(perfModel({ sym: "AAPL", bench: "SPY", status: "ok", benchStatus: "pending", metrics: m }).notes.join(), "Loading SPY's history…");
  });

  t.test("item 14 fix round 1: the table's percentages are never wider than '+12.34%' (thousands / millions from 10,000%), the tooltip keeps the whole figure", a => {
    a.eq(pctText(3492.8, { compact: true }), "+349k%", "AAPL's Max (+349,280%)");
    a.eq(pctText(130.70, { compact: true }), "+13.1k%", "BTC-USD's Max (+13,070%)");
    a.eq(pctText(127.49, { compact: true }), "+12.7k%");
    a.eq(pctText(99.996, { compact: true }), "+10.0k%", "9,999.6% rounds into the thousands");
    a.eq(pctText(99.99, { compact: true }), "+9,999%", "below 10,000%: as before");
    a.eq(pctText(999.4, { compact: true }), "+99.9k%"); a.eq(pctText(999.6, { compact: true }), "+100k%");
    a.eq(pctText(9999.4, { compact: true }), "+1.0M%", "999,940%: in millions"); a.eq(pctText(123456, { compact: true }), "+12.3M%");
    a.eq(pctText(-0.4235, { compact: true }), "-42.35%"); a.eq(pctText(null, { compact: true }), NA);
    a.eq(pctText(3492.8), "+349,280%", "not compact: the whole figure");
    // fix round 2: the decimals follow the rounded figure, so a value rounding up across 100% or
    // 1,000% takes the shorter form (were "+1,000.0%", 9 characters, and "+100.00%", 8)
    a.eq(pctText(9.9996, { compact: true }), "+1,000%", "999.96% rounds to 1,000%: no decimals");
    a.eq(pctText(0.99996, { compact: true }), "+100.0%", "99.996% rounds to 100%: one decimal");
    a.eq(pctText(-0.99996, { compact: true }), "-100.0%");
    a.eq(pctText(9.9994, { compact: true }), "+999.9%", "999.94%: still one decimal");
    a.eq(pctText(0.99994, { compact: true }), "+99.99%", "99.994%: still two");
    a.eq(pctText(9.9996), "+1,000%", "the tooltip's whole figure the same way");
    a.eq(pctText(0.99996, { digits: 1 }), "+100.0%", "digits 1 (the drawdown's label) unchanged");
    for(const v of [3492.8, 130.70, 99.996, 999.6, 9999.4, 123456, 54.32, -0.9999, 9.9996, 0.99996, -0.99996, 9.99951, 0.999951, -9.9996])
      a.ok(pctText(v, { compact: true }).length <= "+12.34%".length, `${v}: at most 7 characters`);
    // in the model: the cells compact, the row's tooltip whole
    const bars = weekdays("2016-01-04", "2026-11-20", i => 1 + i * i * 0.0012);
    const m = computeMetrics({ bars, bench: bars });
    const max = perfModel({ sym: "BIG", bench: "BIG", status: "ok", benchStatus: "ok", metrics: m }).returns.rows.find(r => r.id === "max");
    const whole = pctText(m.returns.find(r => r.id === "max").ret);
    a.ok(/k%$/.test(max.ret.text) && max.ret.text.length <= 7, max.ret.text);
    a.ok(max.tip.includes("total return " + whole), "tooltip: " + max.tip);
  });

  t.test("item 14 fix round 1: 'Total return, dividends reinvested' only where the data has dividends or the instrument can pay them; a price index, crypto, FX and futures read 'Price return'", a => {
    const plain = [{ time: "2026-11-19", close: 10 }, { time: "2026-11-20", close: 11 }];
    const paid = [{ time: "2026-11-19", close: 10, af: 0.98 }, { time: "2026-11-20", close: 11 }];
    a.eq(returnsWithDividends(plain, "index"), false, "^GSPC: a price index");
    a.eq(returnsWithDividends(paid, "index"), true, "factors in the data: total return");
    for(const k of ["crypto", "fx", "future", "other"]) a.eq(returnsWithDividends(plain, k), false, k);
    for(const k of ["equity", "etf", "fund"]) a.eq(returnsWithDividends(plain, k), true, k + " (no dividend paid yet: nothing to reinvest)");
    a.eq(returnsWithDividends(null, "index"), false);
    const bars = weekdays("2024-01-01", "2026-11-20", i => 100 + i);
    const m = computeMetrics({ bars, bench: bars });
    const idx = perfModel({ sym: "^GSPC", bench: "SPY", status: "ok", benchStatus: "ok", metrics: m, dividends: false, benchDividends: true });
    a.ok(/^Price return \(no dividends in the data\) · as of Nov 20, 2026/.test(idx.sub), idx.sub);
    a.ok(/^Price returns of \^GSPC/.test(idx.returns.caption));
    a.ok(idx.returns.rows.find(r => r.id === "1y").tip.includes(" · price return +"), "the row's tooltip says price return");
    a.eq(idx.returns.benchTip, "SPY's total return (dividends reinvested) over the same dates");
    const spy = perfModel({ sym: "SPY", bench: "^GSPC", status: "ok", benchStatus: "ok", metrics: m, dividends: true, benchDividends: false });
    a.ok(/^Total return, dividends reinvested · /.test(spy.sub));
    a.eq(spy.returns.benchTip, "^GSPC's price return over the same dates");
    a.ok(spy.returns.rows.find(r => r.id === "1y").tip.includes(" · total return +"));
  });

  t.test("item 14 prefs: benchmark (upper case, the server's symbol rule), risk-free source, risk window", a => {
    a.eq(PREF_DEFAULTS.benchmark, "SPY"); a.eq(PREF_DEFAULTS.riskFree, "irx"); a.eq(PREF_DEFAULTS.riskWindow, "1y");
    a.eq(normPrefs({ benchmark: " qqq " }).benchmark, "QQQ");
    a.eq(normPrefs({ benchmark: "^gspc" }).benchmark, "^GSPC");
    a.eq(normPrefs({ benchmark: "<script>" }).benchmark, "SPY", "not a symbol: the default");
    a.eq(normPrefs({ benchmark: 5 }).benchmark, "SPY");
    a.eq(normBenchmark("btc-usd"), "BTC-USD");
    a.eq(normPrefs({ riskFree: "fixed" }).riskFree, "fixed"); a.eq(normPrefs({ riskFree: "libor" }).riskFree, "irx");
    a.eq(normPrefs({ riskWindow: "5y" }).riskWindow, "5y"); a.eq(normPrefs({ riskWindow: "2y" }).riskWindow, "1y");
    a.eq(RISK_FREE.map(o => o.id).join(), "irx,fixed,zero");
    a.eq(BENCH_RE.source, SYMBOL_RE.source, "the same rule as userdata.js (the server's)");
  });

  t.test("item 14 drawdown chart: a second chart made through chart.js, Baseline at 0 in the down tokens, fitted after two frames, recoloured in place", a => {
    const raf = frames(), f = fakeLwc({ raf });
    let p = pal("dark");
    const host = { id: "dd" };
    const ch = createDrawdownChart(host, { lwc: f.lwc, raf, palette: () => p });
    ch.setData([]);
    a.eq(f.charts.length, 0, "no chart before there are points");
    const pts = [{ time: "2026-01-02", value: 0 }, { time: "2026-01-05", value: -3.2 }, { time: "2026-01-06", value: -1 }];
    ch.setData(pts);
    a.eq(f.charts.length, 1);
    const c = f.charts[0], s = c.series[0];
    a.eq(c.el, host); a.eq(c.options.layout.attributionLogo, false, "no library logo (final audit A9: none on any chart)");
    a.eq(c.options.handleScroll, false); a.eq(c.options.handleScale, false);
    a.eq(c.options.autoSize, true); a.eq(c.options.layout.background.color, p.bg);
    // item 41 fix round 1: 5.x lifts the series under the pointer over the others unless told not to (the macro charts take these options)
    a.eq(drawdownOptions(f.lwc, p).hoveredSeriesOnTop, false, "drawdownOptions: off"); a.eq(c.options.hoveredSeriesOnTop, false, "the chart made with it off");
    a.eq(s.kind, "Baseline"); a.eq(s.options.baseValue.price, 0);
    a.eq(s.options.bottomLineColor, p.down); a.eq(s.options.bottomFillColor1, p.baseDnWeak); a.eq(s.options.bottomFillColor2, p.baseDnStrong);
    a.eq(s.options.priceFormat.type, "custom");
    const fmt = drawdownSeriesSpec(p).options.priceFormat.formatter;       // (the fake keeps options as JSON)
    a.eq(fmt(-3.24), "-3.2%"); a.eq(fmt(-0.01), "0.0%");
    a.eq(s.data.length, 3);
    a.eq(c.fits, 0, "never fitted synchronously (pitfall 1)");
    raf.run(1); a.eq(c.fits, 0); raf.run(1); a.eq(c.fits, 1, "fitted after two frames");
    ch.applyTheme();
    a.eq(c.applied.length, 0, "same palette: nothing applied");
    p = pal("light", "blue-orange");
    ch.applyTheme();
    a.eq(c.options.layout.background.color, p.bg, "recoloured in place");
    a.eq(s.options.bottomLineColor, p.down);
    a.eq(f.charts.length, 1, "no second chart");
    ch.setData(pts.slice(0, 2));
    a.eq(s.data.length, 2, "same series");
    a.eq(drawdownSeriesSpec(pal("gold")).options.bottomLineColor, pal("gold").down);
    ch.dispose(); a.eq(c.removed, true);
  });
}
