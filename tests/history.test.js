/* Item 18: deeper history, the range as a window, go to a date (js/history-model.js), and item 1's deferred
   piece (js/candles.js: a W/M bar Yahoo's trailing row made alone, completed from daily bars). Every case has its
   own clock (`today`, `nowS`): nothing reads the real calendar. */
import { INITIAL_SPAN, SPANS, HISTORY_DAYS, MIN_BARS, MAX_WINDOW, spanDays, rangeDays, barDays, canShow, rangeInterval, maxWindowDays,
         loadSpan, spanWindow, addMonths, windowStart, windowCovered, windowStartTs, rangeLogical, shownWindow, keepableWindow, keptLogical,
         windowBack, earliestTs, chunkWindow, atDataStart, monthlyCut, wantsOlder, prependBars, withHistory, mergeEvents, dateTarget, dateTargetTs, centreOn,
         EARLIEST_TS, BACKFILL_BARS, priceRatio, scalePrices, scaleDividends, joinHistory, addedEvents }
  from "../js/history-model.js";
import { parseCandles, fillBucket, refill, fillFor, firstWeekday } from "../js/candles.js";
import { RANGES, IV_DEFAULT_RANGE } from "../js/state.js";

const json = JSON.stringify;
const DAY = 86400;
const utc = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
const ymd = t => new Date(t * 1000).toISOString().slice(0, 10);
/** n weekday daily bars ending on `last` ("YYYY-MM-DD"), stamped 14:30 UTC (a US open), closes 100, 101, ... */
function dailyBars(n, last = "2026-11-25", { af = null } = {}){
  const out = []; let t = utc(+last.slice(0, 4), +last.slice(5, 7), +last.slice(8, 10), 14, 30);
  while(out.length < n){
    const dow = new Date(t * 1000).getUTCDay();
    if(dow !== 0 && dow !== 6) out.unshift({ time: ymd(t), open: 0, high: 0, low: 0, close: 0, volume: 1000, ts: t });
    t -= DAY;
  }
  out.forEach((b, i) => { b.open = 100 + i; b.close = 100 + i + 0.5; b.high = b.close + 1; b.low = b.open - 1; if(af) b.af = af(i); });
  return out;
}
/** 5m bars of regular US sessions (09:30-16:00 New York, EST: 14:30-21:00 UTC) on the given days; time is
    exchange-local seconds (ts - 5 h). */
function fiveMin(days){
  const out = [];
  for(const d of days){
    const t0 = utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 14, 30);
    for(let k = 0; k < 78; k++){ const ts = t0 + k * 300; out.push({ time: ts - 18000, open: 100, high: 101, low: 99, close: 100.5, volume: 10, ts }); }
  }
  return out;
}

export default function(t){
  t.test("item 18: spans and ranges in calendar days; which interval can show which range (Yahoo's limits, at least ten bars)", a => {
    a.eq(json(INITIAL_SPAN), json({ "1m": "2d", "5m": "10d", "15m": "20d", "30m": "30d", "60m": "6mo", "1d": "2y", "1wk": "10y", "1mo": "max" }), "the plan's initial loads");
    for(const [iv, list] of Object.entries(SPANS)) a.ok(list.includes(INITIAL_SPAN[iv]), `${iv}: its initial span is one of its spans`);
    a.near(spanDays("10d"), 14, 1e-9, "Nd counts sessions: 10 sessions are two calendar weeks"); a.near(spanDays("1mo"), 30.44, 1e-9); a.near(spanDays("2y"), 730.5, 1e-9);
    a.eq(spanDays("max"), Infinity); a.eq(spanDays("bogus"), 0);
    a.near(rangeDays("1d", "2026-11-26"), 1.4, 1e-9, "one session"); a.eq(rangeDays("ytd", "2026-01-01"), 1); a.eq(rangeDays("ytd", "2026-11-26"), 330); a.eq(rangeDays("max"), Infinity);
    a.near(barDays("5m"), 5 / 390 * 1.4, 1e-12); a.eq(barDays("1wk"), 7);
    const today = "2026-11-26";
    const can = iv => RANGES.filter(([, r]) => canShow(iv, r, today)).map(r => r[0]).join(",");
    a.eq(can("1m"), "1D,5D", "1m: 7 sessions a request, 30 days in all");
    a.eq(can("5m"), "1D,5D,1M"); a.eq(can("30m"), "1D,5D,1M", "30m: 13 bars a session");
    a.eq(can("60m"), "5D,1M,3M,6M,YTD,1Y,2Y", "1h: one session is fewer than ten bars; 730 days");
    a.eq(can("1d"), "1M,3M,6M,YTD,1Y,2Y,3Y,5Y,10Y,Max", "D: 5D is five candles");
    a.eq(can("1wk"), "3M,6M,YTD,1Y,2Y,3Y,5Y,10Y,Max"); a.eq(can("1mo"), "YTD,1Y,2Y,3Y,5Y,10Y,Max", "M: YTD in late November has eleven bars");
    a.ok(!canShow("1mo", "ytd", "2026-02-10"), "M: YTD in February is one bar");
    a.eq(rangeInterval("1d", "1d", today), "1m", "1D on D: the range's own interval"); a.eq(rangeInterval("1y", "5m", today), "1d", "1Y on 5m: D");
    a.eq(rangeInterval("max", "5m", today), "1wk", "Max on 5m: W (fix round 2: Yahoo's M bars start in 1985 at the earliest)"); a.eq(rangeInterval("max", "1d", today), "1d", "Max on D stays D");
    a.eq(rangeInterval("2y", "60m", today), "60m"); a.eq(rangeInterval("3y", "60m", today), "1d");
    a.near(maxWindowDays("60m", today), 730.5, 1e-9); a.eq(maxWindowDays("1d", today), Infinity); a.near(maxWindowDays("1m", today), 7, 1e-9);
    a.eq(MIN_BARS, 10);
  });

  t.test("item 18: the span a view loads holds its range's window and what wantsOlder keeps left of it (50 bars or half the window); max is from 1900 (period1 EARLIEST_TS), never range=max", a => {
    const today = "2026-11-26";
    const L = (iv, r, back) => loadSpan(iv, r, { today, back });
    a.eq(L("1m", "1d"), "2d"); a.eq(L("1m", "5d"), "7d");
    a.eq(L("5m", "1d"), "10d"); a.eq(L("5m", "5d"), "10d", "the plan's 10 days"); a.eq(L("5m", "1mo"), "60d", "a month and 50 bars: more than 1mo");
    a.eq(L("15m", "5d"), "20d"); a.eq(L("30m", "1mo"), "60d", "fix round 1: a month and half a screen more (30 sessions wanted older bars at once)");
    a.eq(L("60m", "3mo"), "6mo"); a.eq(L("60m", "6mo"), "1y"); a.eq(L("60m", "1y"), "2y");
    a.eq(L("1d", "1y"), "2y", "the plan's two years"); a.eq(L("1d", "6mo"), "2y", "never below the initial span");
    a.eq(L("1d", "2y"), "5y"); a.eq(L("1d", "3y"), "5y"); a.eq(L("1d", "5y"), "10y"); a.eq(L("1d", "10y"), "max"); a.eq(L("1d", "max"), "max");
    a.eq(L("1wk", "5y"), "10y"); a.eq(L("1wk", "10y"), "max"); a.eq(L("1mo", "1y"), "max");
    a.eq(L("1wk", "1y", 4000), "max", "an interval change keeping 2015 in view: far enough back"); a.eq(L("60m", "1y", 5000), "2y", "never past the interval's largest span");
    a.eq(json(spanWindow("2y")), json({ range: "2y" })); a.eq(json(spanWindow("max")), json({ period1: -2208988800, period2: 9999999999 })); a.eq(json(MAX_WINDOW), json({ period1: EARLIEST_TS, period2: 9999999999 }));
    a.eq(EARLIEST_TS, Date.UTC(1900, 0, 1) / 1000, "fix round 1: 1900-01-01 (Yahoo has bars before 1970: ^GSPC from 1927)");
    for(const [iv, list] of Object.entries(SPANS)) for(const s of list) a.ok(s === "max" || /^\d+(d|mo|y)$/.test(s), `${iv} ${s}`);
  });

  t.test("item 18: a range's window over the bars: months back from the last bar, sessions for 1D / 5D, YTD from January 1st, at least ten bars; Max fits", a => {
    a.eq(addMonths("2026-03-31", -1), "2026-02-28"); a.eq(addMonths("2026-11-25", -12), "2025-11-25"); a.eq(addMonths("2024-02-29", 12), "2025-02-28");
    const d = dailyBars(600, "2026-11-25");
    const i1y = windowStart("1y", d, "1d");
    a.eq(d[i1y].time, "2025-11-25", "1Y: from the same day a year before"); a.eq(d[i1y - 1].time < "2025-11-25", true);
    a.eq(d[windowStart("ytd", d, "1d")].time, "2026-01-01", "YTD: the first weekday of the year");
    a.eq(json(rangeLogical("1y", d, "1d", 4)), json({ from: i1y, to: 603 }), "to the last bar with the right offset");
    a.eq(rangeLogical("max", d, "1d", 4), "fit"); a.eq(rangeLogical("5y", d, "1d", 4), "fit", "a window that holds every bar");
    a.eq(windowStart("5d", d, "1d"), d.length - MIN_BARS, "five bars: at least ten");
    const early = dailyBars(300, "2026-01-02");
    a.eq(early.length - windowStart("ytd", early, "1d"), MIN_BARS, "YTD on Jan 2nd: ten bars, not one");
    // intraday: 1D is the last session, 5D the last five
    const days = ["2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"], f = fiveMin(days);
    a.eq(windowStart("1d", f, "5m"), 6 * 78, "1D: the last session's first bar"); a.eq(windowStart("5d", f, "5m"), 2 * 78, "5D: five sessions");
    a.eq(json(rangeLogical("1d", f, "5m", 4)), json({ from: 468, to: f.length - 1 + 4 }));
    a.eq(windowStart("1mo", f, "5m"), 0, "a month on a week of bars: everything"); a.eq(rangeLogical("1mo", f, "5m"), "fit");
    // weekly bars: months back from the last bar's week
    const w = []; for(let i = 0; i < 300; i++){ const ts = utc(2021, 1, 4) + i * 7 * DAY; w.push({ time: ymd(ts), open: 1, high: 1, low: 1, close: 1, volume: 0, ts }); }
    const yearAgo = addMonths(w[299].time, -12), iw = windowStart("1y", w, "1wk");
    a.ok(w[iw].time <= yearAgo && w[iw + 1].time > yearAgo, "W 1Y: from the week holding the day a year before");
    // covered: do the bars reach the window's start?
    a.ok(windowCovered("1y", d, "1d")); a.ok(!windowCovered("5y", d, "1d"), "600 bars: not five years"); a.ok(!windowCovered("max", d, "1d")); a.ok(windowCovered("max", d, "1d", true), "at the start of the data");
    a.ok(windowCovered("5d", f, "5m")); a.ok(!windowCovered("5d", fiveMin(days.slice(-3)), "5m"), "three sessions are not five");
    const s5 = windowStartTs("5y", d, "1d"); a.ok(s5 < utc(2021, 11, 26) && s5 > utc(2021, 11, 20), "the UTC second five years back, a day early");
    a.eq(windowStartTs("max", d, "1d"), EARLIEST_TS, "the start: from 1900");
  });

  t.test("item 18: an interval change keeps the dates in view where the new bars have them; else none (the range's window, or the interval's own)", a => {
    const nowS = utc(2026, 11, 26, 18), today = "2026-11-26";
    const d = dailyBars(600, "2026-11-25");
    // D, the last year in view -> W
    const r = { from: windowStart("1y", d, "1d"), to: 603 };
    const win = shownWindow(d, r, "1d");
    a.ok(win.atEnd, "the last bar was in view"); a.near(win.days, 366, 2);
    const kept = keepableWindow(win, "1wk", nowS, today); a.ok(kept, "W can show a year");
    const w = []; for(let i = 0; i < 520; i++){ const ts = utc(2016, 12, 12) + i * 7 * DAY + 5 * 3600; w.push({ time: ymd(ts), open: 1, high: 1, low: 1, close: 1, volume: 0, ts }); }
    a.eq(w[519].time, "2026-11-23", "the week of the last daily bar");
    const lr = keptLogical(kept, w, "1wk", 4);
    a.ok(lr.to === 523, "the right edge stays on the last bar, with the offset"); a.ok(lr.to - 4 - lr.from + 1 >= 52 && lr.to - 4 - lr.from + 1 <= 54, `a year of weeks: ${lr.to - 4 - lr.from + 1}`);
    a.ok(w[lr.from].ts <= win.fromTs && w[lr.from].ts + 7 * DAY > win.fromTs, "from the week holding the window's first day");
    // D (1Y) -> 5m: longer than 5m's longest range (1M): nothing kept
    a.eq(keepableWindow(win, "5m", nowS, today), null, "a year of 5-minute bars is not kept");
    // D zoomed to a month -> 1h: kept
    const m = shownWindow(d, { from: 568, to: 590 }, "1d"); a.ok(!m.atEnd, "not to the last bar"); a.ok(keepableWindow(m, "60m", nowS, today), "a month of hours");
    // D panned to 2024-06 .. 2025-06 -> 1h: its start moved up to the 730-day limit
    const i0 = d.findIndex(b => b.time >= "2024-06-03"), i1 = d.findIndex(b => b.time >= "2025-06-02");
    const old = shownWindow(d, { from: i0, to: i1 }, "1d"), clip = keepableWindow(old, "60m", nowS, today);
    a.ok(clip && clip.fromTs > old.fromTs && clip.fromTs >= nowS - 730 * DAY, "clipped to what 1h has"); a.eq(clip.toTs, old.toTs);
    a.near(windowBack(clip, nowS), 730, 0.1);
    // 1m, an hour in view -> D: one bar: nothing kept
    const f = fiveMin(["2026-11-25"]), hr = shownWindow(f, { from: 60, to: 71 }, "5m");
    a.eq(keepableWindow(hr, "1d", nowS, today), null, "an hour of D bars is none");
    // too few new bars in it: null
    a.eq(keptLogical({ fromTs: w[500].ts, toTs: w[503].ts, atEnd: false }, w, "1wk"), null, "fewer than ten bars");
    a.eq(shownWindow([], { from: 0, to: 1 }, "1d"), null); a.eq(shownWindow(d, null, "1d"), null);
  });

  t.test("item 18: the next older chunk: one bar of overlap, D ten years at a time, W/M everything before, 1m seven days, the intraday limits; a target in one request (not 1m)", a => {
    const nowS = utc(2026, 11, 26, 18);
    a.eq(earliestTs("1d", nowS), EARLIEST_TS); a.eq(earliestTs("5m", nowS), Math.floor(nowS - 60 * DAY + 3600)); a.eq(json(HISTORY_DAYS["1m"]), "30");
    const firstD = utc(2024, 11, 26, 14, 30);
    let w = chunkWindow({ interval: "1d", firstTs: firstD, nowS });
    a.eq(w.period2, firstD + 1, "overlap: that row is in both"); a.eq(w.period1, firstD - 3653 * DAY, "ten years"); a.eq(w.limited, false);
    w = chunkWindow({ interval: "1d", firstTs: firstD, nowS, target: EARLIEST_TS });
    a.eq(json(w), json({ period1: EARLIEST_TS, period2: firstD + 1, limited: true }), "Home / Max: everything before in one request, from 1900 (fix round 1)");
    a.eq(chunkWindow({ interval: "1d", firstTs: firstD, nowS, target: 0 }).limited, false, "1970 is not the start any more");
    a.eq(chunkWindow({ interval: "1d", firstTs: utc(1927, 12, 30, 14, 30), nowS, target: EARLIEST_TS }).period1, EARLIEST_TS, "^GSPC's first bar: before 1970 too");
    w = chunkWindow({ interval: "1d", firstTs: firstD, nowS, target: utc(2000, 1, 3) });
    a.eq(w.period1, utc(2000, 1, 3), "a date further than one chunk: reached in one request");
    const wk = chunkWindow({ interval: "1wk", firstTs: utc(2016, 11, 21, 5), nowS });
    a.eq(wk.period1, EARLIEST_TS, "W: everything before"); a.eq(wk.limited, true);
    a.eq(wk.period2, utc(2016, 11, 21, 5) + 7 * DAY, "fix round 1: W's overlap week asked whole (period2 a week on: Yahoo cuts the last period at period2)");
    a.eq(chunkWindow({ interval: "1mo", firstTs: utc(2016, 11, 1, 4), nowS }).period2, utc(2016, 11, 1, 4) + 31 * DAY, "M: its month whole");
    a.eq(chunkWindow({ interval: "1d", firstTs: EARLIEST_TS, nowS }), null, "at 1900: nothing to ask");
    // 1m: seven days a request, the 30-day limit
    const first1m = utc(2026, 11, 24, 14, 30);
    w = chunkWindow({ interval: "1m", firstTs: first1m, nowS, target: 0 });
    a.eq(w.period1, first1m - 7 * DAY, "1m: seven days, whatever the target"); a.eq(w.limited, false);
    const near = nowS - 26 * DAY;
    w = chunkWindow({ interval: "1m", firstTs: near, nowS });
    a.eq(w.period1, earliestTs("1m", nowS), "clamped to the limit"); a.eq(w.limited, true, "this one reaches the start");
    a.eq(chunkWindow({ interval: "1m", firstTs: nowS - 30 * DAY + 60, nowS }), null, "at the limit: nothing to ask");
    // 5m: the rest of its 60 days in one request
    w = chunkWindow({ interval: "5m", firstTs: utc(2026, 11, 12, 14, 30), nowS });
    a.eq(json([w.period1, w.limited]), json([earliestTs("5m", nowS), true]));
    a.eq(chunkWindow({ interval: "1d", firstTs: NaN, nowS }), null);
    // the start of available data
    a.ok(atDataStart({ interval: "1d", firstTs: utc(1980, 12, 12, 14, 30), nowS, firstTrade: utc(1980, 12, 12, 14, 30) }), "AAPL D: Yahoo's first trade date");
    a.ok(atDataStart({ interval: "1mo", firstTs: utc(1980, 12, 1, 5), nowS, firstTrade: utc(1980, 12, 12, 14, 30) }), "its month starts before the first trade");
    a.ok(!atDataStart({ interval: "1d", firstTs: utc(2024, 11, 26, 14, 30), nowS, firstTrade: utc(1980, 12, 12, 14, 30) }));
    a.ok(!atDataStart({ interval: "1d", firstTs: utc(2024, 11, 26, 14, 30), nowS }), "no first trade date: not known");
    a.ok(atDataStart({ interval: "5m", firstTs: earliestTs("5m", nowS) + 100, nowS }), "5m at its limit");
    // fix round 2: Yahoo's M series starts 1985-01-01 at the earliest (^GSPC, AAPL); W and D reach the first trade
    a.ok(monthlyCut({ interval: "1mo", firstTs: utc(1985, 1, 1, 5), firstTrade: utc(1927, 12, 30, 14, 30) }), "^GSPC M from 1985: cut");
    a.ok(monthlyCut({ interval: "1mo", firstTs: utc(1985, 1, 1, 5), firstTrade: utc(1980, 12, 12, 14, 30) }), "AAPL M from 1985: cut");
    a.ok(!monthlyCut({ interval: "1mo", firstTs: utc(2014, 9, 1), firstTrade: utc(2014, 9, 17) }), "BTC-USD M: its first month holds the first trade");
    a.ok(!monthlyCut({ interval: "1mo", firstTs: utc(2010, 7, 1, 4), firstTrade: utc(2010, 6, 29, 13, 30) }), "a first trade at a month's end: the next month is not a cut");
    a.ok(!monthlyCut({ interval: "1wk", firstTs: utc(1985, 1, 1, 5), firstTrade: utc(1927, 12, 30, 14, 30) }), "W: never");
    a.ok(!monthlyCut({ interval: "1mo", firstTs: utc(1985, 1, 1, 5) }), "no first trade date: not known");
    // wants older bars: fewer than 50 (or half a screen) left of the view
    a.ok(wantsOlder({ from: 49, to: 120 })); a.ok(!wantsOlder({ from: 60, to: 120 })); a.ok(wantsOlder({ from: 300, to: 1000 }), "a wide view: half a screen");
    a.ok(!wantsOlder(null)); a.ok(wantsOlder({ from: -5, to: 60 }), "scrolled past the first bar");
  });

  t.test("item 18: a chunk in front of the bars on screen: one bar of overlap (a W period the range answer cut short comes whole), the dividend-factor seam, Yahoo's live row of an old intraday window ignored", a => {
    // AAPL W on 2026-11-26: range=10y's first week (2016-11-21) holds only its last day (Friday); the chunk's is whole
    // (fix round 1: asked to a week after the first bar's ts; Yahoo's own week, checked 2026-11-26: O 27.53 H 28.105
    // L 27.5025 C 27.9475 V 376,529,600, where period2 = ts + 1 gave Monday's row alone, 117,058,400 shares)
    const shown = [{ time: "2016-11-21", open: 27.7825, high: 27.9675, low: 27.7375, close: 27.9475, volume: 45903600, ts: 1479704400, af: 0.918736 },
                   { time: "2016-11-28", open: 27.9, high: 28.1, low: 27.4, close: 27.6, volume: 100e6, ts: 1480309200, af: 0.918736 }];
    const chunk = [{ time: "2016-11-07", open: 27.52, high: 27.93, low: 26.4575, close: 27.1075, volume: 829076000, ts: 1478494800, af: 0.918736 },
                   { time: "2016-11-14", open: 26.9275, high: 27.635, low: 26.02, close: 27.35, volume: 600e6, ts: 1479099600, af: 0.918736 },
                   { time: "2016-11-21", open: 27.53, high: 28.105, low: 27.5025, close: 27.9475, volume: 376529600, ts: 1479704400, af: 0.918736 },
                   { time: "2016-11-28", open: 27.8575, high: 28.1175, low: 27.8475, close: 27.8925, volume: 108776000, ts: 1480309200, af: 0.918736 }];   // the next week's Monday: left out
    let r = prependBars(shown, chunk);
    a.eq(r.added, 2, "two older weeks"); a.eq(r.bars.length, 4); a.eq(r.bars[2].volume, 376529600, "the whole week replaces the cut one");
    a.eq(json([r.bars[2].open, r.bars[2].high, r.bars[2].low, r.bars[2].close]), json([27.53, 28.105, 27.5025, 27.9475])); a.eq(r.price, 1, "the same close: no split");
    a.ok(r.bars[3] === shown[1], "the rest is the same objects"); a.ok(r.ratio === 1 || r.ratio == null);
    // a dividend went ex between the two fetches: the chunk's factors are put on the screen's basis (item 17)
    const later = chunk.map(b => ({ ...b, af: b.af * 0.99 }));
    r = prependBars(shown, later);
    a.near(r.ratio, 1 / 0.99, 1e-9); a.near(r.bars[0].af, 0.918736, 1e-9, "rescaled to the bars it joins"); a.near(r.bars[2].af, 0.918736, 1e-9);
    // nothing older: the same array back
    a.ok(prependBars(shown, [chunk[2]]).bars !== shown, "only the overlap: the whole week still replaces the cut one");
    a.eq(prependBars(shown, [chunk[2]]).added, 0);
    a.ok(prependBars(shown, []).bars === shown); a.ok(prependBars(shown, [{ ...shown[1] }]).bars === shown, "nothing at or before the first bar");
    // intraday: Yahoo appends today's live row to an old window: never put in front
    const f = fiveMin(["2026-11-24", "2026-11-25"]), older = fiveMin(["2026-11-20", "2026-11-23", "2026-11-24"]).slice(0, 157);
    older.push({ time: f[f.length - 1].time + 300, open: 100, high: 100, low: 100, close: 100, volume: 0, ts: f[f.length - 1].ts + 300, live: true });
    r = prependBars(f, older);
    a.eq(r.added, 156, "two older sessions"); a.eq(r.bars.length, 156 + 156); a.ok(r.bars.every((b, i) => i === 0 || b.time > r.bars[i - 1].time), "ascending, no live row");
  });

  t.test("item 18: a fresh answer for the view on screen keeps the older bars shown (backfilled history) on its basis; events merge", a => {
    const all = dailyBars(400, "2026-11-25", { af: i => 0.9 + i / 10000 });
    const shown = all.slice(0), fresh = all.slice(150).map(b => ({ ...b }));
    let out = withHistory(shown, fresh);
    a.eq(out.length, 400, "the 150 older bars kept"); a.ok(out[0] === shown[0], "the same objects"); a.ok(out[151] === fresh[1], "then the fresh bars");
    a.ok(out[150] === shown[150], "the bar both hold: the one shown (a whole period)");
    // a dividend went ex since: the older bars take the fresh basis
    const fresh2 = fresh.map(b => ({ ...b, af: b.af * 0.98 }));
    out = withHistory(shown, fresh2);
    a.near(out[0].af, shown[0].af * 0.98, 1e-12, "rescaled"); a.near(out[150].af, fresh2[0].af, 1e-12);
    a.ok(withHistory(shown.slice(150), fresh) === fresh, "nothing older shown: fresh itself");
    a.ok(withHistory(shown.slice(0, 100), fresh) === fresh, "they do not meet: fresh itself");
    a.ok(withHistory([], fresh) === fresh);
    a.eq(json(mergeEvents({ dividends: { 10: { date: 10, amount: 1 } } }, { dividends: { 5: { date: 5, amount: 2 } }, splits: { 7: { date: 7 } } })),
         json({ dividends: { 5: { date: 5, amount: 2 }, 10: { date: 10, amount: 1 } }, splits: { 7: { date: 7 } } }), "a union, the older ones first");
    a.eq(json(mergeEvents({ dividends: { 5: { amount: 3 } } }, { dividends: { 5: { amount: 2 } } })), json({ dividends: { 5: { amount: 3 } } }), "the first wins a shared key");
    a.eq(mergeEvents(null, null), null);
  });

  t.test("item 18: go to a date: the bar of that day (W: its week), intraday the middle of its session; older or later than the bars; centred at the same zoom", a => {
    const d = dailyBars(300, "2026-11-25");
    a.eq(json(dateTarget("2026-06-15", d, "1d")), json({ at: d.findIndex(b => b.time === "2026-06-15") }));
    a.eq(d[dateTarget("2026-06-14", d, "1d").at].time, "2026-06-15", "a Sunday: the Monday after");
    a.eq(json(dateTarget("1999-01-04", d, "1d")), json({ before: true }), "older than the first bar");
    a.eq(json(dateTarget("2027-01-04", d, "1d")), json({ after: true, at: 299 }));
    a.eq(dateTarget("nope", d, "1d"), null); a.eq(dateTarget("2026-01-01", [], "1d"), null);
    const w = []; for(let i = 0; i < 100; i++){ const ts = utc(2025, 1, 6) + i * 7 * DAY; w.push({ time: ymd(ts), open: 1, high: 1, low: 1, close: 1, volume: 0, ts }); }
    a.eq(w[dateTarget("2025-03-13", w, "1wk").at].time, "2025-03-10", "W: the week holding it");
    const f = fiveMin(["2026-11-23", "2026-11-24", "2026-11-25"]);
    a.eq(dateTarget("2026-11-24", f, "5m").at, 78 + 39, "the middle of its session");
    a.eq(json(dateTarget("2026-11-20", f, "5m")), json({ before: true })); a.eq(dateTarget("2026-11-22", f, "5m").before, true, "a Sunday before the first session");
    const ts = dateTargetTs("2020-03-16", "1d", 100), t0 = utc(2020, 3, 16);
    a.ok(ts < t0 - 150 * DAY && ts > t0 - 250 * DAY, "half a screen and what wantsOlder keeps, in calendar days: about 155 days of bars");
    a.near((t0 - DAY - dateTargetTs("2020-03-16", "1d", 300)) / DAY, 300 * 1.1 * 1.4, 1e-6, "a wide view: a whole screen before it");
    a.eq(json(centreOn(150, { from: 100, to: 180 }, 300)), json({ from: 110, to: 190 }), "same width, centred");
  });

  t.test("item 18 (item 1's deferred piece): a W/M bar Yahoo's trailing row made alone is marked and completed from the bucket's daily bars", a => {
    // GC=F 1mo range=3mo on 2026-11-26 (New York): no November period row, only the trailing regularMarketTime row
    const meta = { symbol: "GC=F", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: utc(2026, 11, 26, 17, 29) };
    const ts = [utc(2026, 9, 1, 4), utc(2026, 10, 1, 4), utc(2026, 11, 26, 17, 29)];
    const res = { meta, timestamp: ts, indicators: { quote: [{ open: [4498.7, 4190.1, 3619.8], high: [4558.5, 4259, 3634.7], low: [4143.1, 3879.3, 3578.8],
                                                                close: [4186.7, 3898.9, 3595.5], volume: [3727653, 3322534, 79883] }] } };
    const cs = parseCandles(res, "1mo");
    a.eq(json(cs.map(b => b.time)), json(["2026-09-01", "2026-10-01", "2026-11-01"]));
    a.eq(cs[2].partial, "2026-11-26", "November holds one day: marked"); a.ok(!("partial" in cs[1]), "a period row is whole");
    // the deferred piece's own numbers (2026-11-14): Fri Nov 13 alone; Nov 2-13 aggregate O 3890.00 H 4157.70 L 3856.70 C 3886.30 V 1,939,868
    const nov13 = { time: "2026-11-01", open: 3883.3, high: 3927.2, low: 3871.1, close: 3886.3, volume: 151010, ts: utc(2026, 11, 13, 18), partial: "2026-11-13" };
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"];
    const vols = [200000, 198000, 199000, 197000, 201000, 198858, 199000, 198000, 198000];      // 1,788,858 = 1,939,868 - 151,010
    const daily = days.map((d, i) => ({ time: d, open: i === 0 ? 3890 : 3900 + i, high: d === "2026-11-05" ? 4157.7 : 3950, low: d === "2026-11-10" ? 3856.7 : 3880,
                                        close: 3900, volume: vols[i], ts: utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 5) }));
    daily.push({ time: "2026-11-13", open: 3883.3, high: 3927.2, low: 3871.1, close: 3886.3, volume: 151010, ts: utc(2026, 11, 13, 5) });   // the day itself: not counted twice
    daily.unshift({ time: "2026-10-30", open: 1, high: 9999, low: 1, close: 1, volume: 9, ts: utc(2026, 10, 30, 4) });                       // another month: not counted
    const full = fillBucket(nov13, daily, "1mo");
    a.eq(json([full.open, full.high, full.low, full.close, full.volume]), json([3890, 4157.7, 3856.7, 3886.3, 1939868]), "the month's open, range, close and volume");
    a.eq(full.time, "2026-11-01"); a.eq(full.ts, daily[1].ts, "its ts: the bucket's first day"); a.ok(!("partial" in full), "complete");
    a.eq(json(full.fill), json({ bucket: "2026-11-01", open: 3890, high: 4157.7, low: 3856.7, volume: 1788858, ts: daily[1].ts, upTo: "2026-11-13" }));
    // a live tick of the same day: completed from what is held, no request
    const tick = { ...nov13, high: 3930, close: 3901, volume: 160000 };
    a.ok(fillFor(tick, full.fill), "the held days fit this bar");
    const again = refill(tick, fillFor(tick, full.fill));
    a.eq(json([again.open, again.high, again.low, again.close, again.volume]), json([3890, 4157.7, 3856.7, 3901, 1788858 + 160000]));
    a.eq(fillFor({ ...tick, partial: "2026-11-16" }, full.fill), null, "a new day: asked again"); a.eq(fillFor({ ...tick, time: "2026-12-01" }, full.fill), null);
    a.ok(fillBucket(nov13, [], "1mo") === nov13, "nothing earlier: the bar as it is");
    a.ok(fillBucket(cs[1], daily, "1mo") === cs[1], "a whole bar: untouched");
    // a trailing row on the bucket's first weekday is the whole bar so far: not marked
    const mon = parseCandles({ meta: { ...meta, regularMarketTime: utc(2026, 11, 2, 20) }, timestamp: [utc(2026, 10, 1, 4), utc(2026, 11, 2, 20)],
                               indicators: { quote: [{ open: [1, 2], high: [1, 2], low: [1, 2], close: [1, 2], volume: [1, 2] }] } }, "1mo");
    a.ok(!("partial" in mon[1]), "Monday Nov 2: the first weekday of November");
    // a period row and the trailing row (AAPL): folded, never marked
    const aapl = parseCandles({ meta: { ...meta, regularMarketTime: utc(2026, 11, 25, 21) }, timestamp: [utc(2026, 11, 1, 4), utc(2026, 11, 25, 21)],
                                indicators: { quote: [{ open: [270, 280], high: [290, 285], low: [260, 279], close: [281, 281], volume: [100, 5] }] } }, "1mo");
    a.eq(aapl.length, 1); a.ok(!("partial" in aapl[0]));
    a.eq(firstWeekday("2026-11-01"), "2026-11-02", "a Sunday: Monday"); a.eq(firstWeekday("2026-08-01"), "2026-08-03", "a Saturday: Monday"); a.eq(firstWeekday("2026-10-01"), "2026-10-01");
    // weekly: Wednesday's trailing row alone in its week
    const wk = parseCandles({ meta: { ...meta, regularMarketTime: utc(2026, 11, 25, 18) }, timestamp: [utc(2026, 11, 16, 5), utc(2026, 11, 25, 18)],
                              indicators: { quote: [{ open: [1, 2], high: [1, 2], low: [1, 2], close: [1, 2], volume: [1, 2] }] } }, "1wk");
    a.eq(json(wk.map(b => [b.time, b.partial ?? null])), json([["2026-11-16", null], ["2026-11-23", "2026-11-25"]]));
  });

  t.test("item 18 fix round 1: a split between two answers (Yahoo's OHLC is split-adjusted): the older side is put on the other's price basis, joining a fresh answer and putting a chunk in front; float noise is not a split", a => {
    const day = i => ymd(utc(2026, 1, 5) + i * DAY);
    const mk = (i, px, extra = {}) => ({ time: day(i), open: px, high: px + 1, low: px - 1, close: px, volume: 1000, ts: utc(2026, 1, 5) + i * DAY + 52200, ...extra });
    a.eq(priceRatio({ close: 400 }, { close: 100 }), 0.25); a.eq(priceRatio({ close: 27.9475 }, { close: 27.947500228881836 }), 1, "float noise");
    a.eq(priceRatio({ close: 0 }, { close: 1 }), 1); a.eq(priceRatio(null, { close: 1 }), 1);
    // a 4:1 split went ex between the bars on screen (about 400, backfilled from bar 0) and a fresh answer of the span (from bar 3)
    const shown = Array.from({ length: 10 }, (_, i) => mk(i, 400 + i, i === 0 ? { prevClose: 399 } : {}));
    const fresh = Array.from({ length: 8 }, (_, i) => mk(i + 3, (400 + i + 3) / 4));
    const j = joinHistory(shown, fresh);
    a.eq(j.price, 0.25, "the common bar's two closes"); a.eq(json(j.bars.map(b => b.close)), json([100, 100.25, 100.5, 100.75, ...fresh.slice(1).map(b => b.close)]), "one basis, no 4x cliff");
    a.eq(j.bars[0].volume, 4000, "volume over the ratio"); a.eq(j.bars[0].high, 100.25); a.eq(j.bars[0].prevClose, 99.75, "the first bar's close before it too");
    a.ok(withHistory(shown, fresh)[0].close === 100, "withHistory: the same bars");
    const same = joinHistory(shown, shown.slice(3).map(b => ({ ...b, close: b.close * (1 + 1e-6) })));
    a.eq(same.price, 1); a.ok(same.bars[0] === shown[0], "no split: the same objects");
    a.eq(joinHistory(shown, [mk(3, 101)]).price, 1, "a fresh answer of one bar (a forming bar) says nothing of a split");
    // a chunk asked after the split, in front of bars loaded before it: put on the screen's basis
    const shownPre = Array.from({ length: 5 }, (_, i) => mk(i + 5, 400 + i + 5));
    const chunkPost = Array.from({ length: 6 }, (_, i) => mk(i, (400 + i) / 4));
    const p = prependBars(shownPre, chunkPost, { prevClose: 99.5 });
    a.eq(p.price, 4); a.eq(p.added, 5); a.eq(json(p.bars.map(b => b.close)), json([400, 401, 402, 403, 404, 405, 406, 407, 408, 409]), "the chunk times 4, the overlap bar its own copy");
    a.eq(p.bars[0].volume, 250); a.eq(p.bars[0].prevClose, 398, "the chunk answer's chartPreviousClose on its first bar, on the same basis");
    a.ok(!("prevClose" in prependBars(shownPre, chunkPost).bars[0]), "none asked: none set");
    a.eq(prependBars(shownPre, chunkPost, { prevClose: null }).bars[0].prevClose, null, "unknown: null (the legend then takes its open)");
    // dividends paid before the seam follow the prices
    const ev = { dividends: { 100: { date: 100, amount: 0.8 }, 900: { date: 900, amount: 0.25 } }, splits: { 800: { date: 800, numerator: 4, denominator: 1 } } };
    a.eq(json(scaleDividends(ev, 0.25, 500).dividends), json({ 100: { date: 100, amount: 0.2 }, 900: { date: 900, amount: 0.25 } }));
    a.ok(scaleDividends(ev, 1, 500) === ev); a.eq(scaleDividends(null, 0.25), null); a.eq(json(scaleDividends(ev, 4).splits), json(ev.splits), "splits are facts: kept");
    a.ok(scalePrices(shown, 1) === shown);
  });

  t.test("item 18 fix round 1: every interval at every range it can show opens without wanting older bars (its span holds what wantsOlder keeps left of the window); 1m 5D, whose largest span cannot hold half a screen more, only once the user moves", a => {
    // US regular sessions to Wed 2026-11-25 (EST: 14:30-21:00 UTC), as Yahoo's range answers hold them; D/W/M back to 1980
    const LAST = "2026-11-25", today = "2026-11-26";
    const wk = (from, to) => { const out = []; for(let t = utc(+from.slice(0, 4), +from.slice(5, 7), +from.slice(8, 10)); ymd(t) <= to; t += DAY){ const w = new Date(t * 1000).getUTCDay(); if(w && w < 6) out.push(ymd(t)); } return out; };
    const sessions = span => { const m = /^(\d+)(d|mo|y)$/.exec(span); return m[2] === "d" ? wk("2026-01-01", LAST).slice(-+m[1]) : wk(addMonths(LAST, -(m[2] === "mo" ? +m[1] : 12 * +m[1])), LAST); };
    const MIN = { "1m": 1, "5m": 5, "15m": 15, "30m": 30, "60m": 60 };
    const bar = (time, ts) => ({ time, ts, open: 1, high: 1, low: 1, close: 1, volume: 1 });
    function barsFor(iv, span){
      if(MIN[iv]){ const out = []; for(const d of sessions(span)){ const t0 = utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 14, 30); for(let ts = t0; ts < t0 + 6.5 * 3600; ts += MIN[iv] * 60) out.push(bar(ts - 18000, ts)); } return out; }
      const from = span === "max" ? "1980-12-12" : addMonths(LAST, -12 * +span.replace("y", ""));
      if(iv === "1d") return wk(from, LAST).map(d => bar(d, utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 14, 30)));
      const out = [];
      if(iv === "1wk"){ for(const d of wk(from, LAST)) if(new Date(d + "T00:00:00Z").getUTCDay() === 1) out.push(bar(d, utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 5))); return out; }
      for(let d = from.slice(0, 7) + "-01"; d <= LAST; d = addMonths(d, 1)) out.push(bar(d, utc(+d.slice(0, 4), +d.slice(5, 7), 1, 5)));
      return out;
    }
    let checked = 0;
    for(const iv of Object.keys(SPANS)) for(const [label, range] of RANGES){
      if(!canShow(iv, range, today)) continue;
      const span = loadSpan(iv, range, { today }), w = rangeLogical(range, barsFor(iv, span), iv, 4);
      if(w === "fit") continue;                                       // every bar loaded is in view (Max; 2Y on 1h at its limit)
      checked++;
      a.ok(!wantsOlder(w, false), `${iv} ${label}: at least ${BACKFILL_BARS} bars left of the window (span ${span}, from ${w.from})`);
      const largest = SPANS[iv][SPANS[iv].length - 1] === span;
      a.ok(!wantsOlder(w, true) || largest, `${iv} ${label}: half a screen left too (span ${span}, from ${w.from} of ${w.to})`);
      if(wantsOlder(w, true)) a.eq(`${iv} ${label}`, "1m 5D", "the one view whose largest span cannot: seven sessions of 1m");
    }
    a.ok(checked >= 40, `every pair: ${checked}`);
    a.eq(IV_DEFAULT_RANGE["30m"], "1mo"); a.eq(loadSpan("30m", IV_DEFAULT_RANGE["30m"], { today }), "60d", "30m's own default opens on 60 sessions (Yahoo answers range=60d for 30m: 781 rows, checked 2026-11-26)");
    a.ok(wantsOlder({ from: 49, to: 120 }, false)); a.ok(!wantsOlder({ from: 300, to: 1000 }, false), "not moved yet: BACKFILL_BARS only"); a.ok(wantsOlder({ from: 300, to: 1000 }, true));
  });
  t.test("final audit A3: addedEvents: a live answer's dividend or split the events on screen lack joins them (those on screen win a shared key); nothing new -> null", a => {
    const shown = { dividends: { 100: { amount: 0.5, date: 100 } } };
    a.eq(addedEvents(shown, null), null); a.eq(addedEvents(shown, {}), null);
    a.eq(addedEvents(shown, { dividends: { 100: { amount: 0.51, date: 100 } } }), null, "the same dividend (revised): not new");
    const d = addedEvents(shown, { dividends: { 100: { amount: 0.51, date: 100 }, 200: { amount: 0.6, date: 200 } } });
    a.eq(JSON.stringify(d), JSON.stringify({ dividends: { 100: { amount: 0.5, date: 100 }, 200: { amount: 0.6, date: 200 } } }));
    const s = addedEvents(shown, { splits: { 300: { date: 300, numerator: 4, denominator: 1, splitRatio: "4:1" } } });
    a.eq(Object.keys(s.splits).join(), "300", "a split"); a.ok(s.dividends[100], "the dividends kept");
    a.eq(Object.keys(addedEvents(null, { dividends: { 5: { amount: 1, date: 5 } } }).dividends).join(), "5", "none on screen yet");
  });
}
