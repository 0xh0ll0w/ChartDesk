/* Item 16: event markers (js/events.js, pure) and the chart view's markers, earnings line and hover
   hit test (js/chart.js createChartView against the fake library of tests/chart.test.js).
   Fixtures are Yahoo's own answers of 2026-11-21: AAPL's 5y weekly chart events (20 dividends),
   its split history and its quoteSummary earnings modules (trimmed). */
import { chartEventList, earningsModel, placeOnBars, dividendYields, groupMarks, thinStride, thinned, markColorKey,
         tipLine, tipLines, barsAhead, daysUntil, earnLabel, money, fmtYield, sessionWord, splitRatio, fiscalLabel,
         MENU_TIPS, THIN_MAX, closeBefore, payFrequency, SPECIAL_DIV } from "../js/events.js";
import { createChartView, IND_DEFS } from "../js/chart.js";
import { offsetFnFor, dateStr, weekStart } from "../js/time.js";
import { trBars } from "../js/total-return.js";
import { mergeLive } from "../js/candles.js";
import { SUMMARY_MODULES } from "../js/keystats-model.js";
import { fakeLwc, frames, model, bars } from "./chart.test.js";
import { pal } from "./css-tokens.js";

export const NY = { symbol: "AAPL", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, currency: "USD" };
const UTC = { exchangeTimezoneName: "UTC", gmtoffset: 0 };
// AAPL 5y weekly, events.dividends as Yahoo sent them (key = the bar's ts, date = the ex-date's open)
export const AAPL_DIVS = {"1643605200":{"amount":0.22,"date":1643985000},"1651464000":{"amount":0.23,"date":1651843800},"1659326400":{"amount":0.23,"date":1659706200},"1667188800":{"amount":0.23,"date":1667568600},"1675659600":{"amount":0.23,"date":1676039400},"1683518400":{"amount":0.24,"date":1683898200},"1691380800":{"amount":0.24,"date":1691760600},"1699246800":{"amount":0.24,"date":1699626600},"1707109200":{"amount":0.24,"date":1707489000},"1714968000":{"amount":0.25,"date":1715347800},"1723435200":{"amount":0.25,"date":1723469400},"1730696400":{"amount":0.25,"date":1731076200},"1739163600":{"amount":0.25,"date":1739197800},"1747022400":{"amount":0.26,"date":1747056600},"1754884800":{"amount":0.26,"date":1754919000},"1762750800":{"amount":0.26,"date":1762785000},"1770613200":{"amount":0.26,"date":1770647400},"1778472000":{"amount":0.27,"date":1778506200},"1786334400":{"amount":0.27,"date":1786368600},"1794200400":{"amount":0.27,"date":1794493800}};
const AAPL_SPLITS = {"549518400":{"date":550848600,"numerator":2.0,"denominator":1.0,"splitRatio":"2:1"},"959832000":{"date":961594200,"numerator":2.0,"denominator":1.0,"splitRatio":"2:1"},"1101877200":{"date":1109601000,"numerator":2.0,"denominator":1.0,"splitRatio":"2:1"},"1401595200":{"date":1402320600,"numerator":7.0,"denominator":1.0,"splitRatio":"7:1"},"1590984000":{"date":1598880600,"numerator":4.0,"denominator":1.0,"splitRatio":"4:1"}};
// /api/summary?symbol=AAPL&modules=earnings,earningsHistory,calendarEvents (flattened by the server), trimmed
export const AAPL_SUMMARY = {
  earnings: { earningsChart: { quarterly: [
    { date: "4Q2025", actual: 2.84, estimate: 2.6708, fiscalQuarter: "1Q2026", calendarQuarter: "4Q2025", difference: "0.17", surprisePct: "6.34", periodEndDate: 1767139200, reportedDate: 1769722200 },
    { date: "1Q2026", actual: 2.01, estimate: 1.94275, fiscalQuarter: "2Q2026", calendarQuarter: "1Q2026", difference: "0.07", surprisePct: "3.46", periodEndDate: 1774915200, reportedDate: 1777581000 },
    { date: "2Q2026", actual: 2.02, estimate: 1.89243, fiscalQuarter: "3Q2026", calendarQuarter: "2Q2026", difference: "0.13", surprisePct: "6.74", periodEndDate: 1782777600, reportedDate: 1785443428 },
    { date: "3Q2026", actual: 2.1, estimate: 1.98483, fiscalQuarter: "4Q2026", calendarQuarter: "3Q2026", difference: "0.12", surprisePct: "5.8", periodEndDate: 1790726400, reportedDate: 1793655000 } ],
    currentQuarterEstimate: 2.91173, earningsDate: [1801170000], isEarningsDateEstimate: true } },
  calendarEvents: { earnings: { earningsDate: [1801170000], earningsCallDate: [1793656800], isEarningsDateEstimate: true,
    earningsAverage: 2.91057, earningsLow: 2.83, earningsHigh: 3.18 }, exDividendDate: 1794441600, dividendDate: 1794787200 },
  earningsHistory: { history: [
    { epsActual: 2.84, epsEstimate: 2.6708, epsDifference: 0.17, surprisePercent: 0.0634, quarter: 1767139200, period: "-4q" },
    { epsActual: 2.01, epsEstimate: 1.94275, epsDifference: 0.07, surprisePercent: 0.0346, quarter: 1774915200, period: "-3q" },
    { epsActual: 2.02, epsEstimate: 1.89243, epsDifference: 0.13, surprisePercent: 0.0674, quarter: 1782777600, period: "-2q" },
    { epsActual: 2.1, epsEstimate: 1.98483, epsDifference: 0.12, surprisePercent: 0.058000002, quarter: 1790726400, period: "-1q" } ] },
};
const NEXT = { ts: 1801170000, end: null, est: true };      // keystats-model.js keyFigures().earn for AAPL then

/** Weekly bars labelled by their Monday from `from` ("YYYY-MM-DD", a Monday), n of them. */
export function weekly(from, n, close = 100){
  const t0 = Date.UTC(...from.split("-").map((x, i) => i === 1 ? x - 1 : +x)) / 1000, out = [];
  for(let i = 0; i < n; i++){ const ts = t0 + i * 7 * 86400; out.push({ time: dateStr(ts), ts: ts + 18000, open: close, high: close + 1, low: close - 1, close, volume: 1 }); }
  return out;
}
/** 5m bars of New York days (exchange-local shifted times, EST), each from `start` to `end` ("HH:MM", end exclusive). */
function fiveMin(days, start = "09:30", end = "16:00"){
  const hm = s => s.split(":").map(Number), [h0, m0] = hm(start), [h1, m1] = hm(end), out = [];
  for(const day of days){
    const [y, mo, d] = day.split("-").map(Number);
    for(let t = Date.UTC(y, mo - 1, d, h0, m0) / 1000; t < Date.UTC(y, mo - 1, d, h1, m1) / 1000; t += 300)
      out.push({ time: t, ts: t + 18000, open: 100, high: 101, low: 99, close: 100, volume: 1 });
  }
  return out;
}
const hhmm = t => new Date(t * 1000).toISOString().slice(11, 16);
/** A fake renderer target (fancy-canvas's useMediaCoordinateSpace) recording what is drawn. */
function target(width, height){
  const calls = { text: [], lines: [], boxes: [] };
  let path = [];
  const ctx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textBaseline: "", textAlign: "",
    save(){}, restore(){}, setLineDash(){}, beginPath(){ path = []; }, moveTo(x, y){ path.push([x, y]); }, lineTo(x, y){ path.push([x, y]); },
    stroke(){ if(path.length === 2) calls.lines.push(path.slice()); }, fill(){}, roundRect(x, y, w, h){ calls.boxes.push({ x, y, w, h }); },
    rect(x, y, w, h){ calls.boxes.push({ x, y, w, h }); },
    measureText: s => ({ width: s.length * 6 }), fillText(s, x, y){ calls.text.push({ s, x, y }); },
  };
  return { calls, useMediaCoordinateSpace: fn => fn({ context: ctx, mediaSize: { width, height } }) };
}
const hosts = () => ({ main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } });
function view(over = {}, now = null){
  const raf = frames(), f = fakeLwc({ raf }), m = model(over);
  m.ind = { ...m.ind, events: true, earnings: true, ...(over.ind || {}) };
  const v = createChartView({ hosts: hosts(), model: m, lwc: f.lwc, raf, ...(now != null ? { now: () => now * 1000 } : {}) });
  return { raf, f, m, v, main: () => f.charts[0].series.find(s => s.primitives && s.primitives.length) || f.charts[0].series[0] };
}

export default function(t){
  t.test("item 16: chart events: AAPL's dividends and splits in time order with their exchange-local times", a => {
    const ts = Object.values(AAPL_DIVS).map(e => e.date);
    const list = chartEventList({ dividends: AAPL_DIVS, splits: AAPL_SPLITS }, offsetFnFor(NY, [...ts, ...Object.values(AAPL_SPLITS).map(e => e.date)]));
    a.eq(list.length, 25);
    a.ok(list.every((x, i) => i === 0 || list[i - 1].ts <= x.ts), "time order");
    const last = list[list.length - 1];
    a.eq(last.kind, "div"); a.eq(last.amount, 0.27);
    a.eq(dateStr(last.local), "2026-11-12", "the ex-date in New York"); a.eq(hhmm(last.local), "09:30", "at the open (EST)");
    const aug = list.find(x => x.ts === 1786368600);
    a.eq(dateStr(aug.local) + " " + hhmm(aug.local), "2026-08-10 09:30", "summer: EDT");
    const s2020 = list.find(x => x.kind === "split" && x.ts === 1598880600);
    a.eq(s2020.ratio, "4:1"); a.eq(dateStr(s2020.local), "2020-08-31");
    a.eq(list.filter(x => x.kind === "split").map(x => x.ratio).join(), "2:1,2:1,2:1,7:1,4:1");
    // malformed entries are left out, nothing throws
    const bad = chartEventList({ dividends: { a: { date: null, amount: 1 }, b: { date: 5, amount: 0 }, c: null }, splits: { d: { numerator: 2 } } });
    a.eq(bad.length, 0);
    a.eq(chartEventList(null).length, 0);
    a.eq(splitRatio("1/10"), "1:10"); a.eq(splitRatio("", 3, 2), "3:2"); a.eq(splitRatio(null, null, 2), "");
    a.eq(fiscalLabel("1Q2026"), "Q1 FY2026"); a.eq(fiscalLabel("2026"), null);
  });

  t.test("item 16: earnings from the live AAPL summary: report dates from earningsChart (not earningsHistory's period end), surprise, next date", a => {
    const m = earningsModel(AAPL_SUMMARY, NEXT, 1.08);
    a.eq(m.past.length, 4);
    a.eq(m.past.map(x => x.ts).join(), "1769722200,1777581000,1785443428,1793655000", "reportedDate, never the fiscal period end (1767139200 = Dec 31)");
    const q1 = m.past[0];
    a.eq(q1.eps, 2.84); a.eq(q1.est, 2.6708); a.eq(q1.surprise, 6.34); a.eq(q1.fiscal, "Q1 FY2026");
    a.eq(JSON.stringify(m.next), JSON.stringify({ kind: "next", ts: 1801170000, end: null, estimated: true, epsAvg: 2.91057, epsLow: 2.83, epsHigh: 3.18 }));
    a.eq(m.divRate, 1.08);
    // earningsChart without EPS: earningsHistory of the same period end fills it (its surprise is a fraction)
    const thin = { earnings: { earningsChart: { quarterly: [{ periodEndDate: 1767139200, reportedDate: 1769722200 }] } }, earningsHistory: AAPL_SUMMARY.earningsHistory };
    const t1 = earningsModel(thin).past[0];
    a.eq(t1.eps, 2.84); a.eq(t1.est, 2.6708); a.near(t1.surprise, 6.34, 1e-9);
    // nothing to go on for the surprise but the figures: computed
    const t2 = earningsModel({ earnings: { earningsChart: { quarterly: [{ reportedDate: 1769722200, actual: 1.1, estimate: 1 }] } } }).past[0];
    a.near(t2.surprise, 10, 1e-9);
    // no report date: no marker (Yahoo gives none for older quarters)
    a.eq(earningsModel({ earnings: { earningsChart: { quarterly: [{ actual: 1, estimate: 1, periodEndDate: 1 }] } } }), null);
    // a next date within 3 days of a report is that report (Yahoo keeps the date it just passed)
    a.eq(earningsModel(AAPL_SUMMARY, { ts: 1793655000 + 3600, est: false }).next, null);
    a.eq(earningsModel(null, null, null), null, "nothing at all");
    a.eq(JSON.stringify(earningsModel(null, NEXT).past), "[]", "the quote's next date alone (no summary yet)");
    a.ok(SUMMARY_MODULES.includes("earnings") && SUMMARY_MODULES.includes("earningsHistory") && SUMMARY_MODULES.includes("calendarEvents"),
      "the strip's one summary request carries what the markers need");
    a.ok(MENU_TIPS.earnings.includes("last four"), "the menu says only the last four reports have dates");
    a.ok(IND_DEFS.some(d => d.key === "earnings" && d.kind === "events") && IND_DEFS.some(d => d.key === "events"), "two toggles in the Indicators menu");
  });

  t.test("item 16: placing events on D / W / M bars (the bucket that holds the day; never past the last bar)", a => {
    const list = chartEventList({ dividends: AAPL_DIVS, splits: AAPL_SPLITS }, offsetFnFor(NY, Object.values(AAPL_DIVS).map(e => e.date)));
    const w = weekly("2021-11-22", 261);                 // through 2026-11-16
    a.eq(w[w.length - 1].time, "2026-11-16");
    const pw = placeOnBars(list, w, false, "1wk");
    a.eq(pw.length, 20, "every dividend of the 5 years; the splits are older than the bars");
    a.eq(w[pw[pw.length - 1].i].time, "2026-11-09", "Thu Nov 12 is in the week of Mon Nov 9");
    a.eq(w[pw[0].i].time, "2022-01-31", "Fri Feb 4 2022 in the week of Jan 31");
    // M: the 1st of the month
    const mo = []; for(let y = 2016; y <= 2026; y++) for(let k = 1; k <= 12; k++){ if(y === 2026 && k > 11) break; mo.push({ time: `${y}-${String(k).padStart(2, "0")}-01`, close: 100 }); }
    const pm = placeOnBars(list, mo, false, "1mo");
    const split = pm.find(x => x.kind === "split");
    a.eq(mo[split.i].time, "2020-08-01", "the 2020 4:1 split on the Aug 2020 bar of a 10Y chart"); a.eq(pm.filter(x => x.kind === "split").length, 1);
    // D: the day; a day without a bar goes to the bar before; after the last bar or before the first: none
    const d = [{ time: "2026-11-10" }, { time: "2026-11-11" }, { time: "2026-11-13" }];
    const at = (day, h = 14) => ({ kind: "div", local: Date.UTC(...day.split("-").map((x, i) => i === 1 ? x - 1 : +x), h) / 1000 });
    a.eq(placeOnBars([at("2026-11-11")], d, false, "1d")[0].i, 1);
    a.eq(placeOnBars([at("2026-11-12")], d, false, "1d")[0].i, 1, "a day with no bar: the bar before it");
    a.eq(placeOnBars([at("2026-11-14")], d, false, "1d").length, 0, "after the last bar");
    a.eq(placeOnBars([at("2026-11-09")], d, false, "1d").length, 0, "before the first bar");
    a.eq(placeOnBars([at("2026-11-13", 23)], d, false, "1d")[0].i, 2, "late in the day: still that day");
    a.eq(placeOnBars([{ kind: "div", local: NaN }], d, false, "1d").length, 0);
    a.eq(placeOnBars([at("2026-11-11")], [], false, "1d").length, 0);
  });

  t.test("item 16: placing events on intraday bars: the open, before the open, after the close, extended hours, out of range", a => {
    const reg = fiveMin(["2026-11-11", "2026-11-12"]);                   // 09:30-15:55
    const ext = fiveMin(["2026-11-11", "2026-11-12"], "04:00", "20:00");  // 04:00-19:55
    const L = (h, m, day = 12) => Date.UTC(2026, 10, day, h, m) / 1000;   // exchange-local seconds
    const one = (local, cs) => { const p = placeOnBars([{ kind: "earn", local }], cs, true, "5m"); return p.length ? dateStr(cs[p[0].i].time) + " " + hhmm(cs[p[0].i].time) : null; };
    // the AAPL dividend of Nov 12 at the open, through the real answer's offset
    const div = chartEventList({ dividends: { k: { amount: 0.27, date: 1794493800 } } }, offsetFnFor(NY, [1794493800]));
    a.eq(one(div[0].local, reg), "2026-11-12 09:30", "a dividend at the open");
    a.eq(one(L(16, 30), reg), "2026-11-12 15:55", "a report after the close: that day's last bar");
    a.eq(one(L(16, 30), ext), "2026-11-12 16:30", "with extended hours: the after-hours bar");
    a.eq(one(L(7, 0), reg), "2026-11-12 09:30", "before the open: the day's first bar, not the evening before");
    a.eq(one(L(7, 0), ext), "2026-11-12 07:00", "with extended hours: the pre-market bar");
    a.eq(one(L(12, 2), reg), "2026-11-12 12:00", "mid-session: the bar that holds it");
    const ext60 = ext.filter(c => Math.round(c.time / 60) % 60 === 0);  // 1h bars with extended hours: 04:00 ... 19:00
    a.eq(one(L(16, 30), ext60), "2026-11-12 16:00", "1h with extended hours: the 16:00 bar holds 16:30");
    a.eq(one(L(7, 0), ext60), "2026-11-12 07:00");
    a.eq(one(L(9, 30, 13), reg), null, "a day after the bars");
    a.eq(one(L(9, 30, 10), reg), null, "a day before the bars");
  });

  t.test("item 16: the dividend yield at the time: the forward rate (amount x frequency from the median gap) over the raw close; an extra dividend once; the annual rate for a lone one", a => {
    const DAY = 86400, raw = [];
    for(let i = 0; i < 800; i++) raw.push({ ts: 1.6e9 + i * DAY, close: i < 400 ? 50 : 100 });
    const divs = [100, 191, 282, 373, 464, 555, 646, 737].map((d, k) => ({ kind: "div", ts: 1.6e9 + d * DAY, amount: 0.25, i: d }));
    const y = dividendYields(divs, raw);
    a.near(y[0], 0.25 * 4 / 50, 1e-12, "quarterly: 4 x the amount over the close (no factors here: the bar's own)");
    a.near(y[4], 4 * 0.25 / 100, 1e-12, "a year in: the same rule (fix round 1: not the trailing 12 months, which only long charts reach)");
    a.near(y[7], 1 / 100, 1e-12);
    // an extra (special) dividend between two regular ones: counted once, and the median gap keeps
    // the regular ones quarterly (the gaps beside it are 30 and 61 days)
    const sp = [...divs.slice(0, 4), { kind: "div", ts: 1.6e9 + 403 * DAY, amount: 2, i: 403 }, ...divs.slice(4)];
    const ys = dividendYields(sp, raw);
    a.near(ys[4], 2 / 100, 1e-12, "$2.00 beside $0.25 ones: its own amount over the close, not 4 or 12 times it");
    a.near(ys[5], 4 * 0.25 / 100, 1e-12, "the regular one after it (30 days on): still quarterly");
    a.near(ys[3], 4 * 0.25 / 50, 1e-12, "and the one before it");
    const late = [...divs, { kind: "div", ts: 1.6e9 + 767 * DAY, amount: 2, i: 767 }];   // the odd gap last (30 days)
    a.near(dividendYields(late, raw)[7], 4 * 0.25 / 100, 1e-12, "the median gap: one odd gap anywhere leaves the regular ones quarterly");
    const short = raw.slice(450, 550);                   // a chart of 100 days: a lone dividend
    a.near(dividendYields([{ ts: 1.6e9 + 500 * DAY, amount: 0.5, i: 50 }], short, 2.4, 1.6e9 + 520 * DAY)[0], 2.4 / 100, 1e-12, "a lone dividend on a short chart: the annual rate");
    a.eq(dividendYields([{ ts: 1.6e9 + 500 * DAY, amount: 0.5, i: 50 }], short, 2.4, 1.6e9 + 950 * DAY)[0], null, "but not for one older than 400 days");
    a.eq(dividendYields([{ ts: 1.6e9 + 500 * DAY, amount: 0.5, i: 50 }], short)[0], null, "no way to know: no yield");
    a.eq(dividendYields([{ ts: 1.6e9, amount: 0.5, i: 900 }], raw)[0], null, "no bar");
    // monthly gaps
    const mdiv = [10, 40, 70].map(d => ({ ts: 1.6e9 + d * DAY, amount: 0.1, i: d }));
    a.near(dividendYields(mdiv, raw)[1], 1.2 / 50, 1e-12);
  });

  t.test("item 16 fix round 1: one ex-date has one yield on D, W and M: the close before it from Yahoo's dividend factor step, the forward rate", a => {
    // weekday closes 2024-01-01 .. 2026-11-30; a dividend every 63 trading days, rising, plus one
    // extra; factors the way Yahoo's adjclose has them (CRSP: each dividend multiplies every
    // earlier close by 1 - amount / the close before its ex-date)
    const DAY = 86400, days = [];
    for(let t = Date.UTC(2024, 0, 1) / 1000; t < Date.UTC(2026, 11, 1) / 1000; t += DAY){ const w = new Date(t * 1000).getUTCDay(); if(w && w !== 6) days.push(t); }
    const close = days.map((t, j) => 100 + 30 * Math.sin(j / 9) + j * 0.05);
    const ex = []; for(let j = 45, k = 0; j < days.length; j += 63, k++) ex.push({ j, amount: 0.25 + 0.01 * k });
    ex.push({ j: 45 + 63 * 4 + 40, amount: 2 }); ex.sort((x, y) => x.j - y.j);
    const af = days.map((t, j) => ex.reduce((f, e) => e.j > j ? f * (1 - e.amount / close[e.j - 1]) : f, 1));
    const list = ex.map(e => ({ kind: "div", ts: days[e.j], local: days[e.j], amount: e.amount }));
    const D = days.map((t, j) => ({ time: dateStr(t), ts: t, close: close[j], ...(af[j] !== 1 ? { af: af[j] } : {}) }));
    const agg = key => { const m = new Map(); D.forEach(b => m.set(key(b.time), { ...b, time: key(b.time) })); return [...m.values()]; };
    const W = agg(weekStart), M = agg(s => s.slice(0, 8) + "01");
    const yieldsOn = (bars, iv) => { const p = placeOnBars(list, bars, false, iv); return new Map(p.map((d, k) => [d.ts, dividendYields(p, bars)[k]])); };
    const yd = yieldsOn(D, "1d"), yw = yieldsOn(W, "1wk"), ym = yieldsOn(M, "1mo");
    a.eq(yd.size, ex.length); a.eq(yw.size, ex.length); a.eq(ym.size, ex.length);
    for(const e of ex){
      const want = (e.amount === 2 ? 2 : e.amount * 4) / close[e.j - 1];
      a.near(yd.get(days[e.j]), want, 1e-12, `D ${dateStr(days[e.j])}: over the close the day before`);
      a.near(yw.get(days[e.j]), want, 1e-12, `W ${dateStr(days[e.j])}: the same (the week's own close differs)`);
      a.near(ym.get(days[e.j]), want, 1e-12, `M ${dateStr(days[e.j])}: the same`);
    }
    a.ok(ex.some(e => W.find(b => b.time === weekStart(dateStr(days[e.j]))).close !== close[e.j - 1]), "fixture: the bars' own closes differ from it");
    // the step itself: closeBefore; no step (no factors, an intraday bar) or two dividends on one bar: the bar's own close
    const j0 = ex[0].j;
    a.near(closeBefore(D, j0, ex[0].amount), close[j0 - 1], 1e-9);
    a.eq(closeBefore(D, j0, ex[0].amount, true), close[j0], "two dividends on one bar: the bar's close");
    a.eq(closeBefore(D.map(b => ({ time: b.time, close: b.close })), j0, ex[0].amount), close[j0], "no factors: the bar's close");
    a.eq(closeBefore(D, 0, 0.25), close[0], "the first bar: nothing before it");
    a.eq(closeBefore(D, j0, 50), close[j0], "a step that does not fit the amount (a price 200 times the bar's): the bar's close");
    a.eq(closeBefore(D, 5000, 0.25), null, "no bar");
    a.eq(payFrequency(30), 12); a.eq(payFrequency(91), 4); a.eq(payFrequency(182), 2); a.eq(payFrequency(365), 1);
    a.eq(SPECIAL_DIV, 2.5);
  });

  t.test("item 16: tooltip words: the plan's three examples, the next date, money and yields", a => {
    const L = (y, mo, d, h = 9, mi = 30) => Date.UTC(y, mo - 1, d, h, mi) / 1000;
    a.eq(tipLine({ kind: "div", local: L(2026, 8, 10), amount: 0.26, yield: 0.004 }).main, "Dividend $0.26 · ex-date 2026-08-10 · yield at the time 0.4%");
    a.eq(tipLine({ kind: "split", local: L(2020, 8, 31), ratio: "4:1" }).main, "Split 4:1 · 2020-08-31");
    const m = earningsModel(AAPL_SUMMARY, NEXT), off = offsetFnFor(NY);
    const q1 = { ...m.past[0], local: m.past[0].ts + off(m.past[0].ts) };
    const l = tipLine(q1);
    a.eq(l.main, "EPS 2.84 vs 2.67 est · +6.3%");
    a.eq(l.sub, "Earnings 2026-01-29 after the close · Q1 FY2026");
    a.eq(tipLine({ kind: "earn", local: L(2026, 1, 29, 7), eps: -0.12, est: -0.1, surprise: -20, fiscal: null }).main, "EPS -0.12 vs -0.10 est · -20.0%");
    a.eq(tipLine({ kind: "earn", local: L(2026, 1, 29, 7), eps: 1, est: null }).main, "EPS 1.00 · no estimate");
    a.eq(tipLine({ kind: "earn", local: L(2026, 1, 29, 7), eps: 1, est: null }).sub, "Earnings 2026-01-29 before the open");
    const nx = { ...m.next, local: m.next.ts + off(m.next.ts) };
    const n = tipLine(nx, { nowLocal: L(2026, 11, 21, 12) });
    a.eq(n.main, "Next earnings 2027-01-28 · in 68d"); a.eq(n.sub, "Estimated date · EPS est 2.91 (2.83–3.18)");
    a.eq(tipLine({ ...nx, estimated: false, epsAvg: null }, { nowLocal: L(2027, 1, 27, 12) }).main, "Next earnings 2027-01-28 · tomorrow");
    a.eq(tipLine({ ...nx, estimated: false, epsAvg: null }, { nowLocal: L(2027, 1, 27, 12) }).sub, "After the close");
    a.eq(tipLine(nx, { nowLocal: L(2027, 1, 29, 12) }).main, "Earnings 2027-01-28 · results not in yet");
    a.eq(money(0.000536), "$0.000536"); a.eq(money(1.7447), "$1.7447"); a.eq(money(2), "$2.00"); a.eq(money(0.5, "EUR"), "0.50 EUR");
    a.eq(fmtYield(0.0004), "0.04%"); a.eq(fmtYield(0.0123), "1.2%");
    a.eq(sessionWord(L(2026, 1, 1, 9, 29)), "before the open"); a.eq(sessionWord(L(2026, 1, 1, 15, 59)), ""); a.eq(sessionWord(L(2026, 1, 1, 16)), "after the close");
    a.eq(sessionWord(L(2026, 1, 1, 8, 30), { open: 8 * 3600, close: 15 * 3600 }), "", "the meta's session when it has one");
    a.eq(earnLabel(12), "E in 12d"); a.eq(earnLabel(0), "E today"); a.eq(daysUntil(L(2026, 1, 13, 0, 0), L(2026, 1, 1, 23, 59)), 12);
    const g = groupMarks([{ kind: "div", i: 3, local: L(2026, 8, 10), amount: 0.26, yield: 0.004 }, { kind: "earn", i: 3, local: L(2026, 8, 10, 16, 30), eps: 1, est: 1, surprise: 0 }]);
    a.eq(tipLines(g).map(x => x.main).join(" | "), "Dividend $0.26 · ex-date 2026-08-10 · yield at the time 0.4% | EPS 1.00 vs 1.00 est · 0.0%", "one line per event on the bar");
  });

  t.test("item 16: groups, colours by surprise, thinning by the visible count (powers of two, hysteresis)", a => {
    const placed = [];
    for(let i = 0; i < 120; i++) placed.push({ kind: "div", i: i * 10, local: 0, amount: 1 });
    placed.push({ kind: "split", i: 505, local: 0 }, { kind: "earn", i: 905, local: 0, surprise: 3 }, { kind: "earn", i: 1005, local: 0, surprise: -1 },
                { kind: "next", i: 1100, local: 0 }, { kind: "div", i: 1100, local: 0, amount: 2 });
    const g = groupMarks(placed);
    a.eq(g.length, 120 + 4, "two dividends on bar 1100 share one marker");
    a.eq(g.find(x => x.i === 1100 && x.kind === "div").items.length, 2);
    a.eq(g.filter(x => x.i === 1100).map(x => x.kind).join(), "div,earn", "dividend under the earnings one on the same bar");
    a.eq(markColorKey(g.find(x => x.i === 905)), "earnUp"); a.eq(markColorKey(g.find(x => x.i === 1005)), "earnDown");
    a.eq(markColorKey(g.find(x => x.i === 1100 && x.kind === "earn")), "earnMark", "no results yet: neutral");
    a.eq(markColorKey(g.find(x => x.kind === "split")), "splitMark"); a.eq(markColorKey(g[0]), "divMark");
    a.eq(thinStride(g, 0, 1200), 4, "121 dividends + 3 others: every 4th (31 + 3 <= 60)");
    a.eq(thinned(g, 4).length, Math.ceil(121 / 4) + 3);
    a.ok(thinned(g, 4).some(x => x.kind === "split") && thinned(g, 4).filter(x => x.kind === "earn").length === 3, "splits and earnings are never thinned");
    a.eq(thinStride(g, 0, 580), 1, "60 markers in view (59 dividends and the split): all of them");
    a.eq(thinStride(g, 0, 590), 2, "61: every 2nd dividend");
    a.eq(thinStride(g, 0, 580, THIN_MAX, 2), 2, "zooming in to 60 in view: the stride on screen stays (85% rule)");
    a.eq(thinStride(g, 0, 480, THIN_MAX, 2), 1, "50 in view, within 85%: back to all");
    a.eq(thinStride([], 0, 10), 1);
  });

  t.test("item 16: the next earnings date's place: weekdays (D), weeks, months after the last bar; intraday at the edge", a => {
    a.eq(barsAhead("2025-10-27", "2025-11-12", "1d"), 12, "Tue Oct 28 .. Wed Nov 12: 12 weekdays");
    a.eq(barsAhead("2026-11-20", "2026-11-23", "1d"), 1, "Fri -> Mon: the weekend has no bar");
    a.eq(barsAhead("2026-11-20", "2026-11-20", "1d"), 0, "today's own bar");
    a.eq(barsAhead("2026-11-16", "2027-01-28", "1wk"), 10, "W: Mon Jan 25 is 10 weeks on");
    a.eq(barsAhead("2026-11-16", "2026-11-19", "1wk"), 0, "the week on screen");
    a.eq(barsAhead("2026-11-01", "2027-01-28", "1mo"), 2);
    a.eq(barsAhead(1794000000, "2027-01-28", "5m"), null, "intraday: no bar count");
  });

  t.test("item 16 view: dividends with yields, earnings green / red on their own symbol's bars only, and the toggles hide each set", a => {
    const cs = weekly("2021-11-22", 261, 250);
    cs.forEach((c, i) => { c.close = 150 + i * 0.5; c.high = c.close + 2; c.low = c.close - 2; });
    const { raf, f, m, v } = view({ interval: "1wk", candles: cs, meta: { ...NY, chartPreviousClose: 149 } }, 1795300000);
    v.setEvents({ dividends: AAPL_DIVS, splits: AAPL_SPLITS }, NY);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setEarnings("MSFT", earningsModel(AAPL_SUMMARY, NEXT));
    const main = f.charts[0].series[0];
    a.eq(main.markers.filter(x => x.text === "D").length, 20, "AAPL 5Y W: 20 dividend markers");
    a.eq(main.markers.filter(x => x.text === "E").length, 0, "another symbol's earnings are not drawn");
    v.setEarnings("aapl", earningsModel(AAPL_SUMMARY, NEXT));
    const es = main.markers.filter(x => x.text === "E");
    a.eq(es.map(x => x.time).join(), "2026-01-26,2026-04-27,2026-07-27,2026-11-02", "the four reports, in their weeks");
    const P = pal("dark");
    a.ok(es.every(x => x.color === P.earnUp), "all four beat: green (the text-safe up colour)");
    a.ok(main.markers.every((x, i) => i === 0 || main.markers[i - 1].time <= x.time), "markers in time order (the library needs it)");
    a.ok(main.markers.filter(x => x.text === "D").every(x => x.color === P.divMark));
    a.eq(JSON.stringify(v.markInfo().future), JSON.stringify({ ts: 1801170000, ahead: 10 }), "next date 10 weeks after the last bar");
    // hover: the Nov 9 week's dividend, pointer under the bar
    const i = cs.findIndex(c => c.time === "2026-11-09");
    const hit = v.eventHit({ time: "2026-11-09", point: { x: 5, y: cs[i].low + 10 } });
    a.ok(hit && hit.lines.length === 1, "one dividend there");
    a.eq(hit.lines[0].main, `Dividend $0.27 · ex-date 2026-11-12 · yield at the time ${(1.08 / cs[i].close * 100).toFixed(1)}%`,
      "the forward rate (4 × 0.27) over the close (this fixture has no dividend factors: the bar's own)");
    a.eq(v.eventHit({ time: "2026-11-09", point: { x: 5, y: cs[i].low - 30 } }), null, "pointer on the candle above: no tooltip");
    a.eq(v.eventHit({ time: "2026-11-02", point: { x: 5, y: -999 }, hoveredObjectId: "ev:div:2026-11-09" }), null,
      "the library's hoveredObjectId of another bar away from the pointer (4.2 reports it one mouse event late) is not used");    a.eq(v.eventHit({ time: "2026-11-09", point: { x: 5, y: cs[i].low + 10 }, hoveredObjectId: "ev:earn:2026-01-26" }).lines[0].main.slice(0, 9), "Dividend ",
      "the bar under the crosshair wins over a late hoveredObjectId");
    a.eq(v.eventHit({ time: "2026-11-02", point: { x: 5, y: cs[cs.length - 3].low + 5 } }).lines[0].main, "EPS 2.10 vs 1.98 est · +5.8%");
    a.eq(v.eventHit({ time: "2026-10-26", point: { x: 5, y: 1e6 } }), null, "a bar without markers");
    // the toggles
    m.ind = { ...m.ind, earnings: false }; v.syncIndicators();
    a.eq(main.markers.filter(x => x.text === "E").length, 0, "Earnings off: no E"); a.eq(main.markers.filter(x => x.text === "D").length, 20, "dividends stay");
    a.eq(v.markInfo().future, null, "and no next-date line");
    m.ind = { ...m.ind, earnings: true, events: false }; v.syncIndicators();
    a.eq(main.markers.map(x => x.text).join(), "E,E,E,E", "Dividends & splits off: earnings stay");
    m.ind = { ...m.ind, events: true }; v.syncIndicators();
    a.eq(main.markers.length, 24);
    // another symbol's bars: its own events, no AAPL earnings
    m.meta = { ...NY, symbol: "SPY" }; v.setEvents(null); v.setData({ prec: 2, range: "fit" });
    a.eq(main.markers.length, 0, "SPY: none of AAPL's markers");
  });

  t.test("item 16 view: thinning follows the visible range (set again only when the stride changes); a type swap and a theme keep the markers", a => {
    const cs = bars(3000);                                      // daily, 2025-01-01 ...
    const dv = {}; for(let k = 0; k < 100; k++){ const ts = Date.UTC(2025, 0, 1 + k * 30, 14) / 1000; dv[ts] = { date: ts, amount: 0.1 }; }
    const { raf, f, m, v } = view({ candles: cs, meta: { ...UTC, symbol: "X" } });
    v.setEvents({ dividends: dv }, UTC);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = f.charts[0];
    a.eq(c.series[0].markers.length, 50, "100 in view: every 2nd");
    a.eq(v.markInfo().k, 2);
    c.userRange({ from: 2000, to: 2400 }); raf.flush();
    a.eq(v.markInfo().k, 1, "zoomed to 14 markers: all of them");
    const mk = c.series[0].markers;
    a.eq(mk.length, 100);
    c.userRange({ from: 2100, to: 2500 }); raf.flush();
    a.ok(c.series[0].markers === mk, "a pan at the same stride sets nothing");
    m.type = "line"; v.setType("line");
    const line = c.series.find(s => s.kind === "Line" && s.markers.length);
    a.ok(line && line.markers.length === 100, "the new main series has them");
    a.ok(!c.removedWithPrimitive, "both primitives detached before the old series went");
    m.theme = "light"; v.applyTheme();
    a.ok(line.markers.every(x => x.color === pal("light").divMark), "recoloured");
  });

  t.test("item 16 fix round 1 view: the thinning's hysteresis is for zooming the bars on screen: another view's bars start from their own stride; a quiet catch-up keeps it", a => {
    const divs = (n, every) => { const o = {}; for(let k = 0; k < n; k++){ const ts = Date.UTC(2025, 0, 1 + k * every, 14) / 1000; o[ts] = { date: ts, amount: 0.1 }; } return o; };
    const { raf, f, m, v } = view({ candles: bars(3000), meta: { ...UTC, symbol: "O" } });
    v.setEvents({ dividends: divs(200, 15) }, UTC);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const c = f.charts[0], D = () => c.series[0].markers.filter(x => x.text === "D").length;
    a.eq(v.markInfo().k, 4, "200 dividends fitted: every 4th"); a.eq(D(), 50);
    // zoomed in to 55 dividends (bars 1000-1820): the stride on screen is kept down to 85% of 60
    c.userRange({ from: 1000, to: 1820 }); raf.flush();
    a.eq(v.markInfo().k, 2, "zooming in on the same bars: 4 -> 2, not yet 1 (no blinking at the limit)");
    // a quiet catch-up of the same view (range carried: null here) keeps what is on screen
    m.candles = bars(3000); v.setData({ prec: 2, range: null, resetScale: false }); raf.flush();
    a.eq(v.markInfo().k, 2, "the same view's new bars: the stride stays");
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(v.markInfo().k, 4, "fitted again: every 4th");
    // the checker's case: a k = 4 view, then a view with 55 dividends in its fitted range
    m.meta = { ...UTC, symbol: "AAPL" }; m.candles = bars(600);
    v.setEvents({ dividends: divs(55, 10) }, UTC);
    v.setData({ prec: 2, range: "fit" });
    a.eq(v.markInfo().k, 1, "another symbol's bars: placed at their own stride (was 2: the previous view's 4 held)"); a.eq(D(), 55);
    raf.flush();
    a.eq(v.markInfo().k, 1, "and the range event after the fit keeps it"); a.eq(D(), 55);
    // the same symbol at another interval with the range carried (not a fit) starts afresh too
    v.setEvents({ dividends: divs(200, 15) }, UTC); m.meta = { ...UTC, symbol: "O" }; m.candles = bars(3000);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(v.markInfo().k, 4);
    m.interval = "1wk"; m.candles = bars(600); v.setEvents({ dividends: divs(55, 10) }, UTC);
    v.setData({ prec: 2, range: { from: 0, to: 600 } }); raf.flush();
    a.eq(v.markInfo().k, 1, "another interval: its own stride");
  });

  t.test("item 16 view: intraday markers in range; total-return bars keep the places and the raw-close yield", a => {
    const cs = fiveMin(["2026-11-11", "2026-11-12"]);
    const meta = { ...NY, chartPreviousClose: 99, currentTradingPeriod: { regular: { start: 1794493800, end: 1794517200, gmtoffset: -18000 } } };
    const now = Date.UTC(2026, 10, 13, 15) / 1000;
    const { raf, f, v } = view({ interval: "5m", candles: cs, meta }, now);
    v.setEvents({ dividends: { k: { amount: 0.27, date: 1794493800 } } }, meta);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setEarnings("AAPL", { past: [{ kind: "earn", ts: Date.UTC(2026, 10, 12, 21, 30) / 1000, eps: 1, est: 1.1, surprise: -9.1, fiscal: null }], next: null, divRate: 1.08 });
    const mk = f.charts[0].series[0].markers;
    a.eq(mk.map(x => x.text + " " + hhmm(x.time)).join(), "D 09:30,E 15:55", "the dividend at the open, the report after the close on the day's last bar");
    a.eq(mk[1].color, pal("dark").earnDown, "a miss: red");
    const hit = v.eventHit({ time: mk[0].time, point: { x: 1, y: 200 } });
    a.eq(hit.lines[0].main, "Dividend $0.27 · ex-date 2026-11-12 · yield at the time 1.1%", "a lone dividend on a 2-day chart: the annual rate over the bar's close");
    a.eq(v.eventHit({ time: mk[1].time, point: { x: 1, y: 200 } }).lines[0].sub, "Earnings 2026-11-12 after the close", "the meta's session");
    // the pointer on a marker wider than its bar: the crosshair snapped to the next bar (no markers);
    // the library's hit counts while that marker's bar is within 12 px of the pointer (the fake's x is the time)
    // (the fake's y is the price coordinate: the bars' low is at y 99, so y >= 95 is "at or below
    // the bar" and y < 95 the chart above it)
    const id = "ev:div:" + mk[0].time;
    a.ok(v.eventHit({ time: mk[0].time + 300, point: { x: mk[0].time + 5, y: 200 }, hoveredObjectId: id }).lines[0].main.startsWith("Dividend"), "on the marker's edge");
    a.eq(v.eventHit({ time: mk[0].time + 300, point: { x: mk[0].time + 40, y: 200 }, hoveredObjectId: id }), null, "moved away: the late id is ignored");
    // fix round 1: one move straight up off the marker into the empty chart above its candle: the
    // crosshair is still on the marker's bar and 4.2 still names the marker (one event late)
    a.eq(v.eventHit({ time: mk[0].time, point: { x: mk[0].time, y: 30 }, hoveredObjectId: id }), null, "above the bar: no tooltip although the late id names it");
    a.eq(v.eventHit({ time: mk[0].time + 300, point: { x: mk[0].time + 5, y: 60 }, hoveredObjectId: id }), null, "on the next bar, above it: none either");
    a.ok(v.eventHit({ time: mk[0].time, point: { x: mk[0].time, y: 96 }, hoveredObjectId: id }), "just under the bar's low: shown");
    // a live tick that appends an intraday bar re-places the markers: a report after the close sits
    // on the day's latest bar, which moves on as the day's bars come in
    const part = fiveMin(["2026-11-12"], "09:30", "15:00");
    const p = view({ interval: "5m", candles: part, meta }, now);
    p.v.setData({ prec: 2, range: "fit" }); p.raf.flush();
    p.v.setEarnings("AAPL", { past: [{ kind: "earn", ts: Date.UTC(2026, 10, 12, 21, 30) / 1000, eps: 1, est: 1, surprise: 0 }], next: null, divRate: null });
    const pm = () => p.f.charts[0].series[0].markers.map(x => hhmm(x.time)).join();
    a.eq(pm(), "14:55", "on the latest bar so far");
    const lastBar = part[part.length - 1];
    p.v.tickBars(mergeLive(part, [{ ...lastBar, time: lastBar.time + 300, ts: lastBar.ts + 300 }]));
    a.eq(pm(), "15:00", "moved to the new bar");
    // D bars with dividend factors: markers stay on their bars; the yield divides by the RAW close
    const d = bars(400), half = 200;
    d.forEach((c, i) => { if(i < half) c.af = 0.5; });
    const t0 = Date.UTC(2025, 0, 1 + 150, 14) / 1000, t1 = Date.UTC(2025, 0, 1 + 240, 14) / 1000;
    const w = view({ candles: d, meta: { ...UTC, symbol: "Y" }, totalReturn: true });
    w.v.setEvents({ dividends: { a: { date: t0, amount: 1 }, b: { date: t1, amount: 1 } } }, UTC);
    w.v.setData({ prec: 2, range: "fit" }); w.raf.flush();
    a.eq(w.v.totalReturnInfo().shown, true);
    const ms = w.f.charts[0].series[0].markers;
    a.eq(ms.map(x => x.time).join(), [d[150].time, d[240].time].join(), "the same bars as without total return");
    const tip = w.v.eventHit({ time: d[150].time, point: { x: 1, y: 1e6 } }).lines[0].main;
    a.ok(tip.endsWith(`yield at the time ${(4 / d[150].close * 100).toFixed(1)}%`), "4 a year (quarterly gap) over the raw close, not half of it: " + tip);
    a.ok(trBars(d)[150].close !== d[150].close, "fixture: the drawn close differs");
  });

  t.test("item 16 view: the next earnings date: a dashed line where its bar would be and 'E in 16d', pinned at the right edge when out of view", a => {
    const now = Date.UTC(2025, 9, 27, 20) / 1000;              // the last of bars(300) is Mon 2025-10-27
    const { raf, f, v } = view({ meta: { ...UTC, symbol: "Z" } }, now);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setEarnings("Z", { past: [], next: { kind: "next", ts: Date.UTC(2025, 10, 12, 21) / 1000, estimated: true, epsAvg: 1.5 }, divRate: null });
    a.eq(JSON.stringify(v.markInfo().future), JSON.stringify({ ts: Date.UTC(2025, 10, 12, 21) / 1000, ahead: 12 }));
    const prim = v.earningsPrimitive();
    a.ok(f.charts[0].series[1].kind === "Histogram" && f.charts[0].series[1].primitives.includes(prim), "attached to the volume series (drawn over its bars, in the image)");
    // wide: the fake places bar l at l * 10 px; the date's bar is 299 + 12 = 311 -> 3110 px
    const tg = target(4000, 300);
    prim.renderer().draw(tg);
    a.eq(tg.calls.lines.length, 1, "one dashed line"); a.eq(tg.calls.lines[0][0][0], 3110.5);
    a.eq(tg.calls.text[0].s, "E in 16d", "the calendar days to it");
    const g = prim.geometry();
    a.eq(g.lineX, 3110); a.ok(g.box.x > 3110 && g.box.y + g.box.h < 300, "the label beside it at the bottom");
    const hit = v.eventHit({ point: { x: g.box.x + 2, y: g.box.y + 2 } });
    a.eq(hit.lines[0].main, "Next earnings 2025-11-12 · in 16d"); a.eq(hit.lines[0].sub, "Estimated date · EPS est 1.50");
    a.ok(v.eventHit({ point: { x: 3112, y: 20 } }), "on the line itself");
    a.eq(v.eventHit({ point: { x: 3000, y: 20 } }), null, "beside it");
    // narrow: the bar is past the right edge -> the label alone, pinned there with an arrow
    const tn = target(1000, 300);
    prim.renderer().draw(tn);
    a.eq(tn.calls.lines.length, 0, "no line"); a.eq(tn.calls.text[0].s, "E in 16d ›");
    const gn = prim.geometry();
    a.eq(gn.lineX, null); a.ok(gn.box.x + gn.box.w <= 1000 - 4, "at the right edge");
    // Earnings off: the primitive draws nothing and the hit test has no line
    v.setEarnings("Z", null);
    const to = target(4000, 300); prim.renderer().draw(to);
    a.eq(to.calls.text.length + to.calls.lines.length, 0, "no next date: nothing drawn"); a.eq(prim.geometry(), null);
  });
}
