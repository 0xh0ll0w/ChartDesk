/* Item 49: market sessions, the market-aware cadence and the scheduler's arithmetic
   (js/market.js), the no-change tick check (js/candles.js sameLiveTick) and the header label
   (js/quote.js marketStatus). The trading periods are the live values Yahoo gave for AAPL, GC=F
   and the watchlist on Sunday 2026-11-15. The scheduler simulations run the same functions
   feed.js composes, beat by beat, with a seeded random generator for the jitter. */
import { kindOf, classifySession, createSessionBook, chartCadence, watchCadence, closedCurrent, settling, awaitingFinal,
         chartDueAt, watchDueAt, watchDueSymbols, watchPlan, jitterFactor, createPeriodLog, createOpenCarry,
         pollFrom, answerAt, learnTradingWeek, barDay, weekOfZone, WEEK, ZONE_WEEK,
         CHART_MS, WATCH_MS, SETTLE_MS, FINAL_MS, OPEN_DELAY_MS, HOLIDAY_GRACE_S, onPcClock } from "../js/market.js";
import { noteClock } from "../js/clock.js";
import { createFeedHealth, feedView, chartAction, BACKOFF_STEPS } from "../js/staleness.js";
import { sameLiveTick, mergeLive } from "../js/candles.js";
import { marketStatus } from "../js/quote.js";

/** A seeded generator (mulberry32): the same sequence on every run, no flaky randomness. */
export function seeded(seed){
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const utc = (y, mo, d, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s);
const sec = ms => ms / 1000;
// Yahoo, 2026-11-15 (Sunday): AAPL's currentTradingPeriod is Friday's (all times EST, -18000)
const AAPL_CTP = {
  pre:     { timezone: "EST", start: 1794560400, end: 1794580200, gmtoffset: -18000 },   // Fri 04:00-09:30 ET
  regular: { timezone: "EST", start: 1794580200, end: 1794603600, gmtoffset: -18000 },   // Fri 09:30-16:00 ET
  post:    { timezone: "EST", start: 1794603600, end: 1794618000, gmtoffset: -18000 },   // Fri 16:00-20:00 ET
};
const AAPL_META = { symbol: "AAPL", instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York",
                    regularMarketTime: 1794603601, currentTradingPeriod: AAPL_CTP };
// GC=F's meta that morning: "regular today 00:00-23:59 ET", zero-length pre/post, no bars
const GC_META = { symbol: "GC=F", instrumentType: "FUTURE", exchangeTimezoneName: "America/New_York", regularMarketTime: 1794607199,
  currentTradingPeriod: { pre: { start: 1794718800, end: 1794718800, gmtoffset: -18000 },
                          regular: { start: 1794718800, end: 1794805140, gmtoffset: -18000 },
                          post: { start: 1794805140, end: 1794805140, gmtoffset: -18000 } } };
// AAPL's period one trading day later (Monday 2026-11-16; no clock change in between)
const shiftCtp = (P, d) => Object.fromEntries(Object.entries(P).map(([k, p]) => [k, { ...p, start: p.start + d * 86400, end: p.end + d * 86400 }]));
const MON_CTP = shiftCtp(AAPL_CTP, 3);
// Fix round 1: Saudi Aramco (Tadawul, Sunday to Thursday). Yahoo's meta for 2222.SR on Saturday
// 2026-11-14: Thursday's period (regular 10:00-15:00 Riyadh = 07:00-12:00 UTC, zero-length pre and
// post) and Thursday's last trade at 15:19:59 local.
const SR_OPEN = 1794466800, SR_CLOSE = 1794484800;            // Thu 2026-11-12 07:00 / 12:00 UTC
const SR_CTP = { pre: { timezone: "AST", start: SR_OPEN, end: SR_OPEN, gmtoffset: 10800 },
                 regular: { timezone: "AST", start: SR_OPEN, end: SR_CLOSE, gmtoffset: 10800 },
                 post: { timezone: "AST", start: SR_CLOSE, end: SR_CLOSE, gmtoffset: 10800 } };
const SR_META = { symbol: "2222.SR", instrumentType: "EQUITY", exchangeTimezoneName: "Asia/Riyadh", gmtoffset: 10800,
                  regularMarketTime: SR_CLOSE + 1199, currentTradingPeriod: SR_CTP };
// its daily bars' timestamps (range=1mo, interval=1d, fetched Sunday 2026-11-15; each at the
// 10:00 Riyadh open): Sunday to Thursday, Sunday 2026-11-15 included
const SR_1MO_TS = [1792047600, 1792306800, 1792393200, 1792479600, 1792566000, 1792652400, 1792911600, 1792998000,
                   1793084400, 1793170800, 1793257200, 1793516400, 1793602800, 1793689200, 1793775600, 1793862000,
                   1794121200, 1794207600, 1794294000, 1794380400, 1794466800, 1794726000];
/** Daily bars as candles.js makes them: time = the exchange-local date. */
const dailyBars = (tss, off) => tss.map(ts => ({ time: new Date((ts + off) * 1000).toISOString().slice(0, 10), ts }));
// the spark entries' regular session bounds (Friday)
const SPARK_EQ = { start: 1794580200, end: 1794603600, timestamp: [1794580200, 1794603600], close: [350, 356.27] };
const SPARK_TNX = { start: 1794576000, end: 1794600000, timestamp: [1794599700], close: [5.154] };
const SPARK_BTC = { start: 1794700800, end: 1794787140, timestamp: [1794746670], close: [65430.86] };
const SUN = utc(2026, 11, 15, 12, 43);          // Sunday 07:43 ET, when this was built
const EQUITIES = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA"];
const DEFAULT_LIST = [...EQUITIES, "BTC-USD", "ETH-USD", "GC=F", "CL=F", "^TNX", "EURUSD=X"];

/** A session book as the app fills it at boot: the chart meta, the boot quote and one spark poll. */
function bootBook({ quotes = true } = {}){
  const b = createSessionBook();
  b.noteMeta("AAPL", AAPL_META);
  const types = { "BTC-USD": "CRYPTOCURRENCY", "ETH-USD": "CRYPTOCURRENCY", "GC=F": "FUTURE", "CL=F": "FUTURE",
                  "^TNX": "INDEX", "EURUSD=X": "CURRENCY" };
  if(quotes) for(const s of DEFAULT_LIST)
    b.noteQuote({ symbol: s, quoteType: types[s] || "EQUITY", marketState: types[s] === "CRYPTOCURRENCY" || types[s] === "FUTURE" ? "REGULAR" : "CLOSED",
                  exchangeTimezoneName: s === "^TNX" ? "America/Chicago" : s.endsWith("-USD") ? "UTC" : s === "EURUSD=X" ? "Europe/London" : "America/New_York",
                  exchangeDataDelayedBy: s.endsWith("=F") ? 10 : 0, quoteSourceName: s.endsWith("=F") ? "Delayed Quote" : "Nasdaq Real Time Price" }, SUN);
  for(const s of EQUITIES) b.noteSpark(s, SPARK_EQ);
  b.noteSpark("^TNX", SPARK_TNX); b.noteSpark("BTC-USD", SPARK_BTC); b.noteSpark("ETH-USD", SPARK_BTC);
  b.noteSpark("GC=F", { start: null, end: null, timestamp: [], close: null });
  return b;
}

/** feed.js's beat, composed from the same market.js / staleness.js functions, with answers that
    arrive at once. Returns every request sent and the pill's kind at every beat.
    onAnswer(now, book): what a chart answer tells the session book (loader.js noteMeta; default
    nothing); chartFails(now): that chart request fails (a 502) instead; lastData(now, book, health)
    runs at the end of every beat. */
function simulateFeed({ book, chartSym, intraday = false, watch, start, end, seed = 7, boot = start,
                        chartLoadedAt = boot, lastData = null, onAnswer = null, chartFails = null }){
  const rng = seeded(seed), health = createFeedHealth();
  const sc = { chart: { lastRun: boot, jitter: jitterFactor(rng()), log: createPeriodLog() },
               watch: { lastRun: boot, jitter: jitterFactor(rng()), log: createPeriodLog() } };
  const fetched = new Map(), reqs = [], beats = [], carry = createOpenCarry();
  health.ok("chart", chartLoadedAt);                                   // the initial chart load
  if(watch.length){ health.ok("watch", boot); for(const s of watch) fetched.set(s, boot); }  // and the boot watchlist poll
  const view = { loadedSeq: 1, loadSeq: 1, hasCandles: true, hasChart: true, busy: false };
  for(let now = start; now <= end; now += 1000){
    const cs = book.session(chartSym, now), cd = book.delayMs(chartSym);
    const cPeriod = chartCadence(cs, { intraday, now, delayMs: cd });
    const cCurrent = closedCurrent(health.dataAt("chart"), cs, cd);
    const closed = cPeriod == null ? { current: cCurrent, until: cs.until } : null;
    const wp = watchPlan(watch, now, { sessionOf: s => book.session(s, now), delayOf: s => book.delayMs(s),
                                       fetchedAtOf: s => fetched.get(s) ?? null });
    sc.chart.log.note(now, cPeriod); sc.watch.log.note(now, wp.period);
    const at = carry.step("view", closed, cs.openedAt, now);
    if(at != null) health.markCurrent("chart", at);
    const thr = n => sc[n].log.maxSince(health.dataAt(n));
    const v = feedView(health, { now, periods: { chart: thr("chart"), watch: thr("watch") },
                                 active: { chart: true, watch: watch.length > 0 },
                                 closed: { chart: cCurrent, watch: watch.length > 0 && wp.closedCurrent } });
    beats.push({ now, kind: v.kind, chart: v.per.chart.kind, text: v.text, period: cPeriod });
    const cDue = chartDueAt({ from: pollFrom(sc.chart.lastRun, health.stream("chart")), failures: health.failures("chart"),
                              period: cPeriod, jitter: sc.chart.jitter, closed, openedAt: cs.openedAt });
    if(now >= cDue){
      const act = chartAction(view, health, now, thr("chart"), closed);
      if(act === "live" || act === "quiet"){
        const fails = !!(chartFails && chartFails(now));
        reqs.push({ now, stream: "chart", act, period: cPeriod, ok: !fails });
        if(fails){ const e = new Error("HTTP 502"); e.status = 502; health.fail("live", now, e); }
        else{ health.ok("live", now); if(onAnswer) onAnswer(now, book); }
      }
      sc.chart.lastRun = now; sc.chart.jitter = jitterFactor(rng());
    }
    const wDue = watchDueAt({ from: pollFrom(sc.watch.lastRun, health.stream("watch")), period: wp.period, jitter: sc.watch.jitter,
                              opensAt: wp.opensAt, latestOpen: wp.latestOpen });
    if(watch.length && now >= wDue){
      const due = watchDueSymbols(wp.members, now, wp.period);
      if(due.length){ reqs.push({ now, stream: "watch", symbols: due }); health.ok("watch", now); for(const s of due) fetched.set(s, now); }
      sc.watch.lastRun = now; sc.watch.jitter = jitterFactor(rng());
    }
    if(lastData) lastData(now, book, health);
  }
  return { reqs, beats, health };
}
const gaps = ts => ts.slice(1).map((t, i) => t - ts[i]);

export default function(t){
  t.test("kindOf: quote/meta type first, then Yahoo's symbol forms", a => {
    a.eq(kindOf("CRYPTOCURRENCY"), "crypto"); a.eq(kindOf("FUTURE"), "future"); a.eq(kindOf("CURRENCY"), "fx");
    a.eq(kindOf("ETF", "SPY"), "exchange"); a.eq(kindOf("INDEX", "^TNX"), "exchange");
    a.eq(kindOf(null, "BTC-USD"), "crypto"); a.eq(kindOf(null, "ETH-USD"), "crypto"); a.eq(kindOf(null, "GC=F"), "future");
    a.eq(kindOf(null, "EURUSD=X"), "fx"); a.eq(kindOf(null, "BRK-B"), null, "a hyphenated share class is not crypto");
    a.eq(kindOf(null, "AAPL"), null); a.eq(kindOf(null, "^GSPC"), null);
  });

  t.test("exchange session from AAPL's live currentTradingPeriod: Friday's parts, the weekend, Monday projected", a => {
    const info = { type: "EQUITY", tz: "America/New_York", ctp: AAPL_CTP, lastDataTs: 1794603601 };
    const at = ms => classifySession(info, ms, "AAPL");
    let s = at(SUN);
    a.eq(s.state, "closed", "Sunday"); a.eq(s.kind, "exchange");
    a.eq(s.since, 1794618000 * 1000, "closed since Friday 20:00 ET (post end)");
    a.eq(s.until, utc(2026, 11, 16, 9, 0), "until Monday 04:00 ET (pre-market)");
    a.eq(at(utc(2026, 11, 13, 10)).state, "pre", "Fri 05:00 ET");
    s = at(utc(2026, 11, 13, 15));
    a.eq(s.state, "regular", "Fri 10:00 ET"); a.eq(s.until, 1794603600 * 1000, "until 16:00"); a.eq(s.openedAt, 1794560400 * 1000, "opened 04:00");
    a.eq(at(utc(2026, 11, 13, 22)).state, "post", "Fri 17:00 ET");
    a.eq(at(utc(2026, 11, 14, 1)).state, "closed", "Fri 20:00 ET exactly: closed");
    s = at(utc(2026, 11, 16, 8));
    a.eq(s.state, "closed", "Mon 03:00 ET"); a.eq(s.until, utc(2026, 11, 16, 9));
    s = at(utc(2026, 11, 16, 10));
    a.eq(s.state, "pre", "Mon 05:00 ET (projected; regular-hours data cannot exist yet)"); a.ok(s.projected);
    a.eq(at(utc(2026, 11, 16, 15)).state, "regular", "Mon 10:00 ET");
    // a holiday: an answer fetched 30 min after the projected regular open still has no data since
    // it -> closed until Tuesday's open (fix round 1: the clock alone never makes a holiday)
    const grace = utc(2026, 11, 16, 14, 30) + HOLIDAY_GRACE_S * 1000;
    a.eq(at(grace + 1000).state, "regular", "10:00:01 ET, nothing fetched since Friday: still in session (projected)");
    const checked = c => classifySession({ ...info, checkedAt: sec(c) }, grace + 1000, "AAPL");
    a.eq(checked(grace - 1000).state, "regular", "an answer from 09:59:59 is too early to tell");
    s = checked(grace);
    a.eq(s.state, "closed", "an answer from 10:00:00 still on Friday's data: holiday"); a.ok(s.holiday);
    a.eq(s.until, utc(2026, 11, 17, 9), "until Tuesday 04:00 ET"); a.eq(s.since, 1794618000 * 1000, "since Friday's close");
    const traded = { ...info, lastDataTs: sec(utc(2026, 11, 16, 14, 31)), checkedAt: sec(utc(2026, 11, 16, 15, 31)) };
    a.eq(classifySession(traded, utc(2026, 11, 16, 15, 31), "AAPL").state, "regular", "data at 09:31: an ordinary Monday");
  });

  t.test("item 14 fix round 2: lastClose is the latest regular close (not the post-market's end): pre-market the previous day's, after hours today's, closed the last trading day's", a => {
    const info = { type: "EQUITY", tz: "America/New_York", ctp: AAPL_CTP, lastDataTs: 1794603601 };
    const at = ms => classifySession(info, ms, "AAPL");
    const FRI = AAPL_CTP.regular.end * 1000;                         // Fri 16:00 ET
    a.eq(at(SUN).lastClose, FRI, "Sunday: Friday 16:00 ET (its `since` is 20:00, the post-market's end)");
    a.eq(at(utc(2026, 11, 13, 10)).lastClose, FRI - 86400000, "Fri 05:00 ET, pre-market: Thursday 16:00");
    a.eq(at(utc(2026, 11, 13, 15)).lastClose, FRI - 86400000, "Fri 10:00 ET, in session: Thursday's");
    a.eq(at(utc(2026, 11, 13, 22)).lastClose, FRI, "Fri 17:00 ET, after hours: today's 16:00");
    a.eq(at(utc(2026, 11, 14, 1, 30)).lastClose, FRI, "Fri 20:30 ET, closed");
    a.eq(at(utc(2026, 11, 16, 10)).lastClose, FRI, "Mon 05:00 ET (projected pre-market): Friday's");
    a.eq(at(utc(2026, 11, 16, 22)).lastClose, utc(2026, 11, 16, 21), "Mon 17:00 ET (projected after hours): Monday 16:00");
    a.eq(at(utc(2026, 11, 17, 2)).lastClose, utc(2026, 11, 16, 21), "Mon 21:00 ET: Monday's");
    const grace = utc(2026, 11, 16, 14, 30) + HOLIDAY_GRACE_S * 1000;
    const hol = classifySession({ ...info, checkedAt: sec(grace) }, grace + 1000, "AAPL");
    a.ok(hol.holiday); a.eq(hol.lastClose, FRI, "a holiday Monday: Friday's close");
    a.eq(classifySession({ regular: { start: SPARK_EQ.start, end: SPARK_EQ.end } }, SUN, "SPY").lastClose, SPARK_EQ.end * 1000, "spark bounds only: the regular end");
    a.eq(classifySession(null, SUN, "GC=F").lastClose, undefined, "futures: none (their `since` is the close)");
    a.eq(classifySession({ type: "CRYPTOCURRENCY" }, SUN, "BTC-USD").lastClose, undefined, "crypto: none");
  });

  t.test("exchange session from a spark entry's regular bounds only; the later of ctp and spark wins", a => {
    const s = classifySession({ regular: { start: SPARK_EQ.start, end: SPARK_EQ.end } }, SUN, "SPY");
    a.eq(s.state, "closed"); a.eq(s.since, SPARK_EQ.end * 1000, "since 16:00 ET Friday");
    a.eq(s.until, utc(2026, 11, 16, 14, 30), "until Monday 09:30 ET");
    const mon = { start: sec(utc(2026, 11, 16, 14, 30)), end: sec(utc(2026, 11, 16, 21)) };
    const both = classifySession({ ctp: AAPL_CTP, regular: mon, lastDataTs: mon.start }, utc(2026, 11, 16, 15), "AAPL");
    a.eq(both.state, "regular"); a.ok(!both.projected, "Monday's spark bounds beat Friday's periods");
  });

  t.test("projection over the US fall-back weekend keeps the local clock (DST-corrected)", a => {
    const p = (h, m = 0) => sec(utc(2026, 10, 30, h, m));
    const ctp = { pre: { start: p(8), end: p(13, 30) }, regular: { start: p(13, 30), end: p(20) }, post: { start: p(20), end: sec(utc(2026, 10, 31, 0)) } };
    let s = classifySession({ ctp, tz: "America/New_York" }, utc(2026, 11, 1, 12), "AAPL");
    a.eq(s.state, "closed"); a.eq(s.since, utc(2026, 10, 31, 0), "Friday 20:00 EDT");
    a.eq(s.until, utc(2026, 11, 2, 9), "Monday 04:00 EST = 09:00 UTC");
    s = classifySession({ ctp, tz: "America/New_York" }, utc(2026, 11, 2, 14, 45), "AAPL");
    a.eq(s.state, "regular", "Monday 09:45 EST is in session"); a.eq(s.until, utc(2026, 11, 2, 21), "until 16:00 EST");
    a.eq(classifySession({ ctp }, utc(2026, 11, 1, 12), "AAPL").until, utc(2026, 11, 2, 8), "no zone known: same UTC time");
  });

  t.test("futures and FX: nearly 24/5 in New York time, whatever Yahoo's own fields say", a => {
    const gc = { type: "FUTURE", ctp: GC_META.currentTradingPeriod }, fx = { type: "CURRENCY" };
    let s = classifySession(gc, SUN, "GC=F");
    a.eq(s.state, "closed", "GC=F on Sunday morning (Yahoo: marketState REGULAR)");
    a.eq(s.since, 1794607200 * 1000, "since Friday 17:00 ET"); a.eq(s.until, utc(2026, 11, 15, 23), "until Sunday 18:00 ET");
    s = classifySession(fx, SUN, "EURUSD=X");
    a.eq(s.until, utc(2026, 11, 15, 22), "FX opens Sunday 17:00 ET");
    s = classifySession(gc, utc(2026, 11, 15, 23, 30), "GC=F");
    a.eq(s.state, "regular", "Sunday 18:30 ET"); a.eq(s.openedAt, utc(2026, 11, 15, 23)); a.eq(s.until, utc(2026, 11, 20, 22), "until Friday 17:00 ET");
    a.eq(classifySession(gc, utc(2026, 11, 18, 22, 30), "GC=F").state, "regular", "Wednesday 17:30 ET (daily break counts as open)");
    a.eq(classifySession(fx, utc(2026, 11, 20, 21, 59), "EURUSD=X").state, "regular", "Friday 16:59 ET");
    a.eq(classifySession(fx, utc(2026, 11, 20, 22), "EURUSD=X").state, "closed", "Friday 17:00 ET");
    a.eq(classifySession(fx, utc(2026, 11, 15, 21, 59), "EURUSD=X").state, "closed", "Sunday 16:59 ET");
    s = classifySession(gc, utc(2026, 10, 31, 12), "GC=F");               // fall back on Sunday Nov 1
    a.eq(s.since, utc(2026, 10, 30, 21), "Friday 17:00 EDT"); a.eq(s.until, utc(2026, 11, 1, 23), "Sunday 18:00 EST");
    s = classifySession(gc, utc(2026, 3, 7, 12), "GC=F");                 // spring forward on Sunday Mar 8
    a.eq(s.since, utc(2026, 3, 6, 22), "Friday 17:00 EST"); a.eq(s.until, utc(2026, 3, 8, 22), "Sunday 18:00 EDT");
    a.eq(classifySession(null, SUN, "CL=F").state, "closed", "the symbol form is enough");
  });

  t.test("crypto is always regular; unknown and marketState fallbacks", a => {
    for(const t of [SUN, utc(2026, 11, 14, 3), utc(2026, 12, 25, 12)])
      a.eq(classifySession({ type: "CRYPTOCURRENCY" }, t, "BTC-USD").state, "regular");
    a.eq(classifySession(null, SUN, "ETH-USD").state, "regular", "by its form, before any answer");
    a.eq(classifySession({ regular: { start: SPARK_BTC.start, end: SPARK_BTC.end } }, SUN, "XYZ").state, "regular", "a 24 h session: always open");
    a.eq(classifySession(null, SUN, "AAPL").state, "unknown");
    const q = st => ({ marketState: st, marketStateAt: SUN });
    a.eq(classifySession(q("REGULAR"), SUN + 60000, "AAPL").state, "regular");
    a.eq(classifySession(q("PRE"), SUN, "AAPL").state, "pre");
    a.eq(classifySession(q("POSTPOST"), SUN, "AAPL").state, "closed"); a.eq(classifySession(q("PREPRE"), SUN, "AAPL").state, "closed");
    a.eq(classifySession(q("CLOSED"), SUN + 16 * 60000, "AAPL").state, "unknown", "a marketState is good for 15 minutes");
  });

  t.test("session book: meta, quote and spark merge; delay from the quote; answers cached until they can change", a => {
    const b = bootBook();
    a.eq(b.session("AAPL", SUN).until, utc(2026, 11, 16, 9), "AAPL from the chart meta (pre-market)");
    a.eq(b.session("MSFT", SUN).until, utc(2026, 11, 16, 14, 30), "MSFT from its spark entry (regular)");
    a.eq(b.session("BTC-USD", SUN).state, "regular");
    a.eq(b.session("GC=F", SUN).state, "closed");
    a.eq(b.delayMs("GC=F"), 600000, "GC=F delayed 10 min"); a.eq(b.delayMs("AAPL"), 0, "a real-time source is not delayed");
    a.ok(b.hasQuote("MSFT")); a.ok(!b.hasQuote("NFLX"));
    const s1 = b.session("MSFT", SUN);
    a.ok(b.session("MSFT", SUN + 1000) === s1, "cached");
    b.noteSpark("MSFT", { start: sec(utc(2026, 11, 16, 14, 30)), end: sec(utc(2026, 11, 16, 21)), timestamp: [], close: [] });
    a.ok(b.session("MSFT", SUN + 2000) !== s1, "new information: classified again");
    const s2 = b.session("AAPL", utc(2026, 11, 16, 8, 59, 59));
    a.eq(s2.state, "closed");
    a.eq(b.session("AAPL", utc(2026, 11, 16, 9)).state, "pre", "the cached answer ends at its validUntil (the open)");
  });

  t.test("cadence: chart 10 s / 30 s regular, 60 s pre/post, none closed; watchlist 30 s / 60 s / 5 min; settling after a close", a => {
    const reg = { state: "regular" }, pre = { state: "pre" }, unk = { state: "unknown" };
    a.eq(chartCadence(reg, { intraday: true }), 10000); a.eq(chartCadence(reg, { intraday: false }), 30000);
    a.eq(chartCadence(unk, { intraday: true }), 10000, "unknown polls like regular");
    a.eq(chartCadence(pre, { intraday: true }), 60000); a.eq(chartCadence(pre, { intraday: true, prepost: true }), 30000);
    a.eq(chartCadence(pre, { intraday: false, prepost: true }), 60000);
    const closed = { state: "closed", since: SUN };
    a.eq(chartCadence(closed, { now: SUN + 60000 }), 60000, "1 min after the close: still settling");
    a.eq(chartCadence(closed, { now: SUN + SETTLE_MS }), 300000, "settled: every 5 min while the official close may still come (fix round 2)");
    a.eq(chartCadence(closed, { now: SUN + FINAL_MS - 1 }), 300000);
    a.eq(chartCadence(closed, { now: SUN + FINAL_MS }), null, "75 min after the close: no polling");
    a.eq(chartCadence(closed, { now: SUN + SETTLE_MS, delayMs: 600000 }), 60000, "a 10-min delayed feed settles 10 min later");
    a.eq(chartCadence(closed, { now: SUN + SETTLE_MS + 600000, delayMs: 600000 }), 300000);
    a.eq(chartCadence(closed, { now: SUN + FINAL_MS + 600000 - 1, delayMs: 600000 }), 300000, "its official close comes 10 min later too");
    a.eq(chartCadence(closed, { now: SUN + FINAL_MS + 600000, delayMs: 600000 }), null);
    a.eq(chartCadence({ state: "closed", since: null }, { now: SUN }), null);
    a.eq(watchCadence(reg), 30000); a.eq(watchCadence(pre), 60000); a.eq(watchCadence({ state: "post" }), 60000);
    a.eq(watchCadence(closed, { now: SUN + 1000 }), 60000); a.eq(watchCadence(closed, { now: SUN + SETTLE_MS }), 300000);
    a.eq(watchCadence(closed, { now: SUN + FINAL_MS }), 300000, "closed members: every 5 min, window or not");
    a.ok(settling(closed, SUN, 0) && !settling(closed, SUN + SETTLE_MS, 0));
    a.ok(awaitingFinal(closed, SUN + SETTLE_MS, 0) && !awaitingFinal(closed, SUN + FINAL_MS, 0));
    a.ok(!awaitingFinal({ state: "regular" }, SUN, 0) && !awaitingFinal({ state: "closed", since: null }, SUN, 0));
  });

  t.test("closedCurrent: fetched after the close (plus the feed's delay) is current as of the close", a => {
    const s = { state: "closed", since: SUN };
    a.ok(closedCurrent(SUN + 1, s)); a.ok(closedCurrent(SUN, s)); a.ok(!closedCurrent(SUN - 1, s), "fetched before the close");
    a.ok(!closedCurrent(SUN + 60000, s, 600000), "delayed feed: its last bars arrive 10 min after the close");
    a.ok(closedCurrent(SUN + 600000, s, 600000));
    a.ok(closedCurrent(1, { state: "closed", since: null }), "close unknown: current");
    a.ok(!closedCurrent(null, s), "no data"); a.ok(!closedCurrent(SUN + 1, { state: "regular" }), "only for a closed market");
  });

  t.test("chartDueAt / watchDueAt: jitter, backoff, the open timer, the catch-up of a closed market", a => {
    const from = 1_000_000;
    a.eq(chartDueAt({ from, period: 10000, jitter: 1.1 }), from + 11000);
    a.eq(chartDueAt({ from, period: 10000, failures: 2 }), from + 30000, "backoff 15 -> 30 s");
    a.eq(chartDueAt({ from, period: null, failures: 1 }), from + 15000, "a failed catch-up of a closed market retries on the ladder");
    a.eq(chartDueAt({ from, period: null, closed: { current: true, until: from + 3600000 }, jitter: 1 }), from + 3600000 + OPEN_DELAY_MS.chart, "next open + 3 s");
    a.eq(chartDueAt({ from, period: null, closed: { current: true, until: null } }), Infinity, "no known open: never");
    a.eq(chartDueAt({ from, period: null, closed: { current: false, until: from + 3600000 } }), from, "not current as of the close: now");
    a.eq(chartDueAt({ from, period: 60000, openedAt: from + 5000, jitter: 1 }), from + 60000, "an open long before the next poll changes nothing");
    a.eq(chartDueAt({ from, period: 10000, openedAt: from + 9000, jitter: 1 }), from + 9000 + OPEN_DELAY_MS.chart, "the first poll after an open waits for its first bar");
    a.eq(watchDueAt({ from, period: 300000, jitter: 1 }), from + 300000);
    a.eq(watchDueAt({ from, period: 300000, jitter: 1, opensAt: from + 60000 }), from + 60000 + OPEN_DELAY_MS.watch, "a member opens before the next 5-min poll");
    a.eq(watchDueAt({ from, period: 300000, jitter: 1, opensAt: from - 60000 }), from + 300000, "an open in the past is not a timer");
    a.eq(watchDueAt({ from, period: 30000, failures: 3 }), from + 60000);
    a.eq(watchDueAt({ from, period: 300000, failures: 1 }), from + 300000, "never faster than the normal period (item 7)");
    a.eq(pollFrom(5, { lastOkAt: 7, lastFailAt: 3 }), 7);
    const rng = seeded(1);
    for(let i = 0; i < 1000; i++){ const j = jitterFactor(rng()); a.ok(j >= 0.9 && j < 1.1, "jitter within ±10%"); }
    a.eq(jitterFactor(0), 0.9); a.ok(jitterFactor(0.999999) < 1.1);
  });

  t.test("watchDueSymbols: only the members whose own cadence ran out; 15% tolerance for the jitter", a => {
    const now = 10_000_000;
    const m = [{ sym: "BTC-USD", period: 30000, fetchedAt: now - 27500 }, { sym: "AAPL", period: 300000, fetchedAt: now - 27500 },
               { sym: "MSFT", period: 300000, fetchedAt: now - 296000 }, { sym: "IBM", period: 300000, fetchedAt: now - 260000 },
               { sym: "NEW", period: 300000, fetchedAt: null }];
    a.eq(watchDueSymbols(m, now, 30000).join(), "BTC-USD,MSFT,NEW", "a 30 s stream: 4.5 s tolerance");
    a.eq(watchDueSymbols(m, now, 300000).join(), "BTC-USD,MSFT,IBM,NEW", "a 5-min stream: 45 s tolerance (its ±30 s jitter)");
    const plan = watchPlan(["AAPL", "BTC-USD", "GC=F"], SUN, { sessionOf: s => bootBook().session(s, SUN) });
    a.eq(plan.period, 30000, "the fastest member's cadence"); a.eq(plan.open, 1); a.eq(plan.total, 3);
    a.eq(plan.opensAt, utc(2026, 11, 15, 23), "GC=F opens first (Sunday 18:00 ET)");
  });

  t.test("fix round 2: watchPlan.closedCurrent (every member closed and fetched after its close + delay) makes the fallback pill CLOSED", a => {
    const book = bootBook(), sat = utc(2026, 11, 14, 17);                            // Saturday noon ET
    const plan = (list, fetchedAtOf, now = SUN) => watchPlan(list, now, { sessionOf: s => book.session(s, now), delayOf: s => book.delayMs(s), fetchedAtOf });
    a.ok(plan(EQUITIES, () => sat).closedCurrent, "equities only, fetched on Saturday: current as of Friday's close");
    a.ok(!plan(DEFAULT_LIST, () => sat).closedCurrent, "BTC-USD and ETH-USD are in session");
    a.ok(!plan(EQUITIES, s => (s === "MSFT" ? null : sat)).closedCurrent, "a member never fetched");
    a.ok(!plan(EQUITIES, s => (s === "MSFT" ? utc(2026, 11, 13, 20, 59) : sat)).closedCurrent, "a member last fetched before its close (16:00 ET)");
    a.ok(!plan([], () => sat).closedCurrent, "an empty list is not closed");
    // a 10-min delayed member (GC=F) is current only once fetched 10 min after its Friday 17:00 ET close
    const fut = (at, now) => plan(["GC=F", "CL=F"], () => at, now).closedCurrent;
    a.ok(!fut(utc(2026, 11, 13, 22, 5), utc(2026, 11, 13, 22, 6)), "fetched 5 min after the close: its last bars are still on the way");
    a.ok(fut(utc(2026, 11, 13, 22, 10), utc(2026, 11, 13, 22, 11)), "fetched 10 min after: current");
    // feed.js render: the chart stream does not count (a load out, an unknown symbol's 404); the
    // watchlist's 5-min polls keep its data fresh: CLOSED, never LIVE
    const h = createFeedHealth(); h.ok("chart", sat); h.ok("watch", SUN - 60000);
    const wp = plan(EQUITIES, () => SUN - 60000);
    const v = feedView(h, { now: SUN, periods: { chart: Infinity, watch: 300000 }, active: { chart: false, watch: true },
                            closed: { chart: false, watch: wp.closedCurrent } });
    a.eq(v.kind, "closed"); a.ok(/^CLOSED · as of /.test(v.text), v.text);
  });

  t.test("period log: an age is judged by the slowest cadence in force since the data was fetched", a => {
    const log = createPeriodLog();
    a.eq(log.maxSince(0), Infinity, "nothing logged");
    log.note(1000, 60000); log.note(2000, 60000); log.note(5000, 10000);
    a.eq(log.current(), 10000);
    a.eq(log.maxSince(1500), 60000, "fetched under the 60 s pre-market cadence");
    a.eq(log.maxSince(6000), 10000, "fetched under the 10 s cadence");
    log.note(8000, null); log.note(9000, 30000);
    a.eq(log.maxSince(7000), Infinity, "a closed spell since then");
    a.eq(log.maxSince(9500), 30000);
    a.eq(log.maxSince(null), 30000);
  });

  t.test("open carry: data current as of the close counts as current from the open, same view only", a => {
    const c = createOpenCarry();
    a.eq(c.step("A", { current: true }, null, 1), null);
    a.eq(c.step("A", null, 500, 600), 500, "opened at 500");
    a.eq(c.step("A", null, 500, 700), null, "only once");
    c.step("A", { current: false }, null, 800);
    a.eq(c.step("A", null, 900, 901), null, "not current as of the close: no carry");
    c.step("A", { current: true }, null, 1000);
    a.eq(c.step("B", null, 1100, 1101), null, "another view");
    c.step("A", { current: true }, null, 1200);
    a.eq(c.step("A", null, 5000, 1300), 1300, "never later than now");
  });

  t.test("weekend Accept, equities only: no chart polls, one watchlist request per 5 minutes with every symbol", a => {
    const book = bootBook();
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: EQUITIES, start: SUN, end: SUN + 61 * 60000 });
    a.eq(r.reqs.filter(q => q.stream === "chart").length, 0, "chart requests after the initial load");
    const w = r.reqs.filter(q => q.stream === "watch");
    a.ok(w.length >= 11 && w.length <= 13, `about 12 watchlist requests in an hour, got ${w.length}`);
    a.ok(w.every(q => q.symbols.length === EQUITIES.length), "each asks for the whole (closed) list in one call");
    const g = gaps([SUN, ...w.map(q => q.now)]);
    a.ok(g.every(x => x >= 270000 && x <= 331000), "5 min ± 10% apart: " + g.map(x => x / 1000).join(","));
    a.ok(new Set(g).size > 1, "jittered, not a fixed beat");
    a.ok(r.beats.every(b => b.kind === "closed"), "the pill reads CLOSED the whole hour (never STALE)");
    a.ok(/^CLOSED · as of /.test(r.beats[r.beats.length - 1].text));
  });

  t.test("weekend Accept, default list: BTC-USD and ETH-USD every ~30 s, the closed rest once per ~5 min, chart closed", a => {
    const book = bootBook();
    const r = simulateFeed({ book, chartSym: "AAPL", watch: DEFAULT_LIST, start: SUN, end: SUN + 31 * 60000, seed: 11 });
    a.eq(r.reqs.filter(q => q.stream === "chart").length, 0);
    const w = r.reqs.filter(q => q.stream === "watch");
    a.ok(w.every(q => q.symbols.includes("BTC-USD") && q.symbols.includes("ETH-USD")), "crypto in every request");
    const cg = gaps([SUN, ...w.map(q => q.now)]);
    a.ok(cg.every(x => x >= 27000 && x <= 33000), "crypto polls 30 s ± 10% apart");
    a.ok(w.length >= 56 && w.length <= 69, `about 62 requests in 31 min, got ${w.length}`);
    for(const sym of DEFAULT_LIST.filter(s => !s.endsWith("-USD"))){
      const g = gaps([SUN, ...w.filter(q => q.symbols.includes(sym)).map(q => q.now)]);
      a.ok(g.length >= 5 && g.every(x => x >= 295000 && x <= 340000), `${sym} about every 5 min: ${g.map(x => x / 1000).join(",")}`);
    }
    a.ok(r.beats.every(b => b.kind === "closed"), "pill: CLOSED (the chart's market), the watchlist is live");
  });

  t.test("Friday close: 60 s after hours, settles 2 min past 20:00 ET, every 5 min to 21:15 ET (fix round 2), then stops; CLOSED once current, never STALE", a => {
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META);
    const close = utc(2026, 11, 14, 1);                                            // Fri 20:00 ET (post end)
    const start = utc(2026, 11, 14, 0, 40), end = utc(2026, 11, 14, 2, 40);       // Fri 19:40 - 21:40 ET
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start, end, boot: start - 30000 });
    const c = r.reqs.filter(q => q.stream === "chart");
    const minute = c.filter(q => q.now < close + SETTLE_MS), late = c.filter(q => q.now >= close + SETTLE_MS);
    a.ok(gaps(minute.map(q => q.now)).every(x => x >= 54000 && x <= 66000), "after hours and the settle: 60 s ± 10%");
    a.ok(minute[minute.length - 1].now >= close, "a 60 s poll inside the 2-minute settle");
    a.ok(late.length >= 13 && late.length <= 16, `then about 15 polls for the official close, got ${late.length}`);
    a.ok(gaps([minute[minute.length - 1].now, ...late.map(q => q.now)]).every(x => x >= 270000 && x <= 330000), "5 min ± 10% apart");
    const last = c[c.length - 1].now;
    a.ok(last >= close + FINAL_MS - 330000 && last < close + FINAL_MS, "the last poll in the 5 min before 21:15 ET: " + new Date(last).toISOString());
    a.ok(c.every(q => q.act === "live"), "no reload at the close or in the window");
    a.ok(r.beats.every(b => b.chart !== "stale"), "never STALE");
    const firstAfter = c.find(q => q.now >= close).now;
    // (a beat's pill is painted before that beat's request goes out)
    a.ok(r.beats.filter(b => b.now > firstAfter).every(b => b.chart === "closed"), "CLOSED from the first answer after the close, polling or not");
    a.ok(r.beats.filter(b => b.now < close).every(b => b.chart === "live"), "LIVE before it");
    // a feed delayed 10 minutes keeps polling until its last bars have arrived, and its window ends 10 min later
    const delayed = createSessionBook(); delayed.noteMeta("AAPL", AAPL_META);
    delayed.noteQuote({ symbol: "AAPL", quoteType: "EQUITY", exchangeDataDelayedBy: 10, quoteSourceName: "Delayed Quote" }, start);
    const rd = simulateFeed({ book: delayed, chartSym: "AAPL", intraday: true, watch: [], start, end, boot: start - 30000 });
    const cd = rd.reqs.filter(q => q.stream === "chart");
    const ld = cd.filter(q => q.period === CHART_MS.extended).pop().now;
    a.ok(ld >= close + 600000 && ld <= close + 720000, "delayed: last 60 s poll 10-12 min after the close");
    const lf = cd[cd.length - 1].now;
    a.ok(lf >= close + 600000 + FINAL_MS - 330000 && lf < close + 600000 + FINAL_MS, "and the last 5-min poll before 21:25 ET");
    a.ok(rd.beats.every(b => b.chart !== "stale"), "never STALE (delayed)");
    a.ok(rd.beats.filter(b => b.now > close && b.now < close + 600000).every(b => b.chart !== "closed"), "not CLOSED before the delayed close has arrived");
  });

  t.test("fix round 2: a chart open through the close picks up the official close Yahoo publishes after the last period (2222.SR +20 min, ^N225 +15 min, ^NZ50 +62 min)", a => {
    // Yahoo's real metas, fetched Sunday 2026-11-15: the day's last period and its final
    // regularMarketTime. 2222.SR: Sunday's own period, regular 07:00-12:00 UTC with a zero-length
    // post, final update 12:19:59; its quote says exchangeDataDelayedBy 15. ^N225 and ^NZ50: their
    // weekend metas carry Monday's period (the same clock as Friday's, no clock change in between),
    // shifted back to Friday here; ^N225 regular 00:00-06:30 UTC, final update 06:45:03; ^NZ50
    // regular 21:00 (Thursday) - 04:00 UTC, final update 05:02:11.
    const N225_MON = { pre: { timezone: "JST", start: 1794787200, end: 1794787200, gmtoffset: 32400 },
                       regular: { timezone: "JST", start: 1794787200, end: 1794810600, gmtoffset: 32400 },
                       post: { timezone: "JST", start: 1794810600, end: 1794810600, gmtoffset: 32400 } };
    const NZ50_MON = { pre: { timezone: "NZDT", start: 1794772800, end: 1794776400, gmtoffset: 46800 },
                       regular: { timezone: "NZDT", start: 1794776400, end: 1794801600, gmtoffset: 46800 },
                       post: { timezone: "NZDT", start: 1794801600, end: 1794801600, gmtoffset: 46800 } };
    const cases = [
      { sym: "2222.SR", tz: "Asia/Riyadh", ctp: shiftCtp(SR_CTP, 3), final: 1794745199, delay: 15 },
      { sym: "^N225", tz: "Asia/Tokyo", ctp: shiftCtp(N225_MON, -3), final: 1794552303, delay: 0 },
      { sym: "^NZ50", tz: "Pacific/Auckland", ctp: shiftCtp(NZ50_MON, -3), final: 1794546131, delay: 0 },
    ];
    a.eq(cases[0].ctp.regular.end, 1794744000, "2222.SR: Sunday's real regular end (12:00 UTC)");
    a.eq(cases[1].ctp.regular.end, sec(utc(2026, 11, 13, 6, 30))); a.eq(cases[2].ctp.regular.end, sec(utc(2026, 11, 13, 4)));
    for(const k of cases){
      const close = k.ctp.regular.end * 1000, delay = k.delay * 60000;
      a.eq(k.final * 1000 - close > SETTLE_MS, true, `${k.sym}: the official close comes after the 2-minute settle`);
      // Yahoo as the page sees it: the data's time follows the clock (less the delay) to the close,
      // then nothing until the official close prints (shown `delay` minutes after it)
      const yahooTime = now => { const t = now - delay; return t >= k.final * 1000 ? k.final : Math.min(t, close) / 1000; };
      const book = createSessionBook();
      const meta = now => ({ symbol: k.sym, instrumentType: k.sym.startsWith("^") ? "INDEX" : "EQUITY", exchangeTimezoneName: k.tz,
                             currentTradingPeriod: k.ctp, regularMarketTime: yahooTime(now) });
      const start = close - 10 * 60000, end = close + delay + FINAL_MS + 30 * 60000;
      book.noteMeta(k.sym, meta(start - 30000), start - 30000);
      book.noteQuote({ symbol: k.sym, quoteType: k.sym.startsWith("^") ? "INDEX" : "EQUITY", exchangeTimezoneName: k.tz,
                       exchangeDataDelayedBy: k.delay, quoteSourceName: k.delay ? "Delayed Quote" : "" }, start - 30000);
      let shown = null;                                  // the regularMarketTime the chart shows
      const r = simulateFeed({ book, chartSym: k.sym, intraday: false, watch: [], start, end, boot: start - 30000,
                               onAnswer: (now, b) => { const m = meta(now); b.noteMeta(k.sym, m, now); shown = m.regularMarketTime; } });
      const c = r.reqs.filter(q => q.stream === "chart");
      const got = c.find(q => q.now >= k.final * 1000 + delay);
      a.ok(!!got, `${k.sym}: a chart request after the official close was published (${new Date(k.final * 1000 + delay).toISOString()})`);
      a.eq(shown, k.final, `${k.sym}: the chart ends on the official close`);
      const last = c[c.length - 1].now;
      a.ok(last < close + delay + FINAL_MS, `${k.sym}: then polling stops (last ${new Date(last).toISOString()})`);
      a.ok(c.filter(q => q.now >= close + delay + SETTLE_MS).length <= 16, `${k.sym}: about 15 polls in the window`);
      a.ok(r.beats.every(b => b.chart !== "stale"), `${k.sym}: never STALE`);
      const firstCurrent = c.find(q => q.now >= close + delay).now;
      a.ok(r.beats.filter(b => b.now > firstCurrent).every(b => b.chart === "closed"), `${k.sym}: CLOSED from the first answer after the close on`);
      a.ok(/^CLOSED · as of /.test(r.beats[r.beats.length - 1].text));
    }
  });

  t.test("Monday open: the timer fires 3 s after 04:00 ET, a live refresh (no full reload), no STALE flash; 60 s -> 10 s at 09:30", a => {
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META);
    const start = utc(2026, 11, 16, 8, 50), end = utc(2026, 11, 16, 9, 6);       // Mon 03:50 - 04:06 ET
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start, end, boot: SUN });
    const c = r.reqs.filter(q => q.stream === "chart");
    const open = utc(2026, 11, 16, 9);
    a.ok(c.length > 0 && c[0].now >= open + 2700 && c[0].now <= open + 4000, "first poll 2.7-3.3 s after the open (1 s beat)");
    a.eq(c[0].act, "live", "data current as of Friday's close: a live refresh fills nothing");
    a.ok(gaps(c.map(q => q.now)).every(x => x >= 54000 && x <= 66000), "pre-market: 60 s");
    a.ok(r.beats.every(b => b.chart !== "stale"), "no STALE before, at or after the open");
    a.eq(r.beats.find(b => b.now === open - 1000).chart, "closed");
    // pre-market -> regular: 60 s -> 10 s, the 50 s old data must not read STALE at the switch
    const r2 = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: utc(2026, 11, 16, 14, 20), end: utc(2026, 11, 16, 14, 40),
                              boot: utc(2026, 11, 16, 14, 19, 30), chartLoadedAt: utc(2026, 11, 16, 14, 19, 30),
                              lastData: (now, b) => { if(now % 60000 === 0) b.noteMeta("AAPL", { regularMarketTime: now / 1000 }); } });
    const c2 = r2.reqs.filter(q => q.stream === "chart"), reg = c2.filter(q => q.now >= utc(2026, 11, 16, 14, 30));
    a.ok(reg.length >= 50 && gaps(reg.map(q => q.now)).every(x => x >= 9000 && x <= 11000), "regular: 10 s ± 10%");
    a.ok(c2.every(q => q.act === "live"), "no full reload at the switch");
    a.ok(r2.beats.every(b => b.chart !== "stale"), "no STALE at the switch");
  });

  t.test("woke after the close it slept through: one quiet reload, then CLOSED and no more polls", a => {
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META);
    // the page last had data on Friday 15:00 ET; the machine woke on Sunday
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: SUN, end: SUN + 10 * 60000,
                             boot: utc(2026, 11, 13, 20), chartLoadedAt: utc(2026, 11, 13, 20) });
    const c = r.reqs.filter(q => q.stream === "chart");
    a.eq(c.length, 1, "exactly one chart request"); a.eq(c[0].act, "quiet", "a full quiet reload (the missed last hour)");
    a.eq(r.beats[0].chart, "stale", "STALE until it lands (the data really is old)");
    a.ok(r.beats.slice(1).every(b => b.chart === "closed"), "then CLOSED");
  });

  t.test("holiday: a projected Monday whose answers bring no data stops polling at the first answer 30 min after the regular open", a => {
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META, utc(2026, 11, 14, 1, 2));
    // every chart answer that day is Friday's meta again (no newer regularMarketTime)
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: utc(2026, 11, 16, 14, 50), end: utc(2026, 11, 16, 15, 20),
                             boot: utc(2026, 11, 16, 14, 49, 55), onAnswer: (now, b) => b.noteMeta("AAPL", AAPL_META, now) });
    const c = r.reqs.filter(q => q.stream === "chart"), grace = utc(2026, 11, 16, 15);
    a.ok(c.filter(q => q.now < grace).length >= 50, "polled every 10 s while it might be an ordinary day");
    const after = c.filter(q => q.now >= grace);
    a.eq(after.length, 1, "exactly one answer from 10:00 ET on: the one that finds no data, then no more polls");
    a.ok(after[0].now <= grace + 11000, "within one (jittered) 10 s period of 10:00");
    a.ok(r.beats.every(b => b.chart !== "stale"), "never STALE");
    a.eq(r.beats[r.beats.length - 1].chart, "closed");
    a.ok(book.session("AAPL", utc(2026, 11, 16, 15, 20)).holiday);
  });

  t.test("fix round 1: woke on a weekday after the open with nothing fetched since Friday (chart-only symbol): one quiet reload, which corrects the session", a => {
    const fri = utc(2026, 11, 14, 1, 2), mon = utc(2026, 11, 16, 15, 31);          // Fri 20:02 ET, Mon 10:31 ET
    const MON_META = { ...AAPL_META, currentTradingPeriod: MON_CTP };
    // an ordinary Monday: the reload brings Monday's period and data; polling goes on at 10 s
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META, fri);
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: mon, end: mon + 5 * 60000, boot: fri,
                             onAnswer: (now, b) => b.noteMeta("AAPL", { ...MON_META, regularMarketTime: now / 1000 - 1 }, now) });
    let c = r.reqs.filter(q => q.stream === "chart");
    a.eq(c[0].now, mon, "the first beat sends a request (the item-7 catch-up is not swallowed)");
    a.eq(c[0].act, "quiet", "a full quiet reload: the whole morning is missing");
    a.ok(c.length >= 27 && c.slice(1).every(q => q.act === "live"), "then the 10 s live refresh: " + c.length);
    a.ok(!book.session("AAPL", mon + 5 * 60000).projected, "Monday's own period now");
    a.eq(r.beats[r.beats.length - 1].chart, "live");
    a.eq(marketStatus(MON_META, mon + 60000, book.sessionOfMeta(AAPL_META, mon + 60000)).label, "Market open", "header");
    // a holiday: the reload's answer is still Friday's meta: closed from that answer on, one request in all
    const book2 = createSessionBook(); book2.noteMeta("AAPL", AAPL_META, fri);
    const r2 = simulateFeed({ book: book2, chartSym: "AAPL", intraday: true, watch: [], start: mon, end: mon + 30 * 60000, boot: fri,
                              onAnswer: (now, b) => b.noteMeta("AAPL", AAPL_META, now) });
    c = r2.reqs.filter(q => q.stream === "chart");
    a.eq(c.length, 1, "exactly one chart request"); a.eq(c[0].act, "quiet");
    a.ok(r2.beats.slice(1).every(b => b.chart === "closed"), "then CLOSED, current as of the check");
    a.eq(marketStatus(AAPL_META, mon + 60000, book2.sessionOfMeta(AAPL_META, mon + 60000)).label, "Market closed", "header: closed (holiday)");
    // overnight: Monday's period seen, asleep until Tuesday 10:31 ET (= 07:31 PT)
    const b3 = createSessionBook();
    b3.noteMeta("AAPL", { ...MON_META, regularMarketTime: MON_CTP.regular.end + 1 }, utc(2026, 11, 17, 1, 2));
    const tue = utc(2026, 11, 17, 15, 31);
    let s = b3.session("AAPL", tue);
    a.eq(s.state, "regular", "Tuesday 10:31 ET: in session, not a holiday"); a.ok(s.projected && !s.holiday);
    a.eq(chartCadence(s, { intraday: true, now: tue }), 10000);
    // a watchlist spark answer fetched after 10:00 that still ends on Monday also finds the holiday
    b3.noteSpark("AAPL", { start: MON_CTP.regular.start, end: MON_CTP.regular.end, timestamp: [MON_CTP.regular.end - 300] }, utc(2026, 11, 17, 15, 1));
    s = b3.session("AAPL", tue);
    a.eq(s.state, "closed", "a spark answer from 10:01 still on Monday's bars: a holiday"); a.eq(s.until, utc(2026, 11, 18, 9), "until Wednesday 04:00 ET");
  });

  t.test("fix round 1: only fresh answers count as checks (answerAt); the header follows the book for the meta's own symbol", a => {
    a.eq(answerAt({ cache: "stale", age: 30 }, 1e6), null, "a stale copy tells nothing about today");
    a.eq(answerAt({ cache: "hit", age: 3 }, 1e6), 1e6 - 3000, "a cache hit: when the server fetched it");
    a.eq(answerAt({ cache: "miss", age: null }, 1e6), 1e6); a.eq(answerAt({ cache: null }, 1e6), 1e6, "the /yahoo/ fallback");
    a.eq(answerAt(null, 1e6), null);
    const b = createSessionBook(), mon = utc(2026, 11, 16, 15, 31);
    b.noteMeta("AAPL", AAPL_META, utc(2026, 11, 14, 1, 2));
    b.noteMeta("AAPL", AAPL_META, answerAt({ cache: "stale", age: 60 }, mon));
    a.eq(b.session("AAPL", mon).state, "regular", "a stale copy after the grace point is no check");
    b.noteQuote({ symbol: "AAPL", quoteType: "EQUITY", regularMarketTime: AAPL_META.regularMarketTime }, mon, null);
    a.eq(b.session("AAPL", mon).state, "regular", "nor a stale quote");
    b.noteQuote({ symbol: "AAPL", quoteType: "EQUITY", regularMarketTime: AAPL_META.regularMarketTime }, mon);
    a.ok(b.session("AAPL", mon).holiday, "a fresh quote at 10:31 still on Friday's trade: a holiday");
    a.eq(b.sessionOfMeta({ ...AAPL_META }, mon), null, "a meta object never noted: no book session (the header classifies the meta)");
    a.ok(b.sessionOfMeta(AAPL_META, mon).holiday, "the noted object: the book's session");
    a.eq(b.sessionOfMeta(null, mon), null);
  });

  t.test("fix round 1: a chart failure after the data became current is retried on the backoff ladder until one success, then CLOSED and silent", a => {
    const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META, utc(2026, 11, 14, 0, 40));
    // fix round 2: polling stops 75 min after the 20:00 ET close (FINAL_MS), so the failure comes
    // just after the last poll of that window
    const close = utc(2026, 11, 14, 1), stop = close + FINAL_MS;                      // Fri 20:00 / 21:15 ET
    const start = stop - 7 * 60000, failAt = stop + 45000, back = failAt + 195000, end = back + 35 * 60000;
    const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start, end, boot: start - 30000,
      chartFails: now => now >= failAt && now < back,
      lastData: (now, b, h) => { if(now === failAt){ const e = new Error("HTTP 502"); e.status = 502; h.fail("live", now, e); } } });
    const c = r.reqs.filter(q => q.stream === "chart");
    a.ok(c.some(q => q.ok && q.now >= close && q.now < failAt), "a poll after the close got it: the data is current");
    a.ok(r.beats.filter(b => b.now < failAt).every(b => b.chart === "closed"), "CLOSED before the failure");
    const retries = c.filter(q => q.now > failAt);
    a.ok(retries.length >= 3, "retried although the market is closed and settled: " + retries.map(q => new Date(q.now).toISOString().slice(11, 19)).join(","));
    const g = gaps([failAt, ...retries.map(q => q.now)]);
    a.ok(g.every((x, i) => i === 0 || (x >= BACKOFF_STEPS[0] && x <= BACKOFF_STEPS[3] && x >= g[i - 1])), "on the growing ladder: " + g.map(x => x / 1000).join(","));
    const last = retries[retries.length - 1];
    a.ok(last.ok && last.now >= back && last.now <= back + BACKOFF_STEPS[3], "the last request is the first one after the feed is back");
    a.ok(r.beats.filter(b => b.now > failAt && b.now <= last.now).every(b => b.chart === "stale"), "STALE while it failed");
    a.ok(r.beats.filter(b => b.now > last.now).every(b => b.chart === "closed"), "then CLOSED, no request until the open");
  });

  t.test("fix round 1: trading weeks other than Monday to Friday: 2222.SR (Tadawul, Sun-Thu) from its Saturday meta", a => {
    const info = { type: "EQUITY", tz: "Asia/Riyadh", ctp: SR_CTP, lastDataTs: SR_META.regularMarketTime, checkedAt: sec(utc(2026, 11, 14, 9)) };
    const at = t => classifySession(info, t, "2222.SR");
    let s = at(utc(2026, 11, 12, 12, 30));
    a.eq(s.state, "closed", "Thursday after the close"); a.eq(s.until, utc(2026, 11, 15, 7), "until Sunday 10:00 Riyadh");
    s = at(utc(2026, 11, 13, 7, 40));
    a.eq(s.state, "closed", "Friday is not a trading day"); a.ok(!s.holiday, "and not a holiday either"); a.eq(s.until, utc(2026, 11, 15, 7));
    a.eq(at(utc(2026, 11, 14, 12)).state, "closed", "Saturday");
    s = at(utc(2026, 11, 15, 6, 59));
    a.eq(s.state, "closed", "Sunday 09:59 Riyadh"); a.eq(s.until, utc(2026, 11, 15, 7)); a.eq(s.since, SR_CLOSE * 1000, "since Thursday's close");
    for(const t of [utc(2026, 11, 15, 8), utc(2026, 11, 15, 11, 30)]){
      s = at(t);
      a.eq(s.state, "regular", "Sunday " + new Date(t).toISOString().slice(11, 16) + " UTC is in session"); a.ok(s.projected);
      a.eq(s.until, utc(2026, 11, 15, 12)); a.eq(chartCadence(s, { intraday: false, now: t }), 30000, "the D chart polls every 30 s");
    }
    a.eq(marketStatus(SR_META, utc(2026, 11, 15, 8)).label, "Market open", "header on Sunday 08:00 UTC");
    a.eq(marketStatus(SR_META, utc(2026, 11, 13, 8)).label, "Market closed", "header on Friday");
    a.eq(at(utc(2026, 11, 19, 8)).state, "regular", "next Thursday (projected)");
    a.eq(at(utc(2026, 11, 20, 8)).until, utc(2026, 11, 22, 7), "next Friday: closed until Sunday");
    // the zone table; everywhere else Monday to Friday (Tel Aviv too since January 2026)
    a.eq(weekOfZone("Asia/Riyadh"), WEEK.sunThu); a.eq(weekOfZone("Asia/Qatar"), WEEK.sunThu); a.eq(weekOfZone("Africa/Cairo"), WEEK.sunThu);
    a.eq(weekOfZone("Asia/Tehran"), WEEK.satWed); a.eq(weekOfZone("Asia/Jerusalem"), WEEK.monFri);
    a.eq(weekOfZone("America/New_York"), WEEK.monFri); a.eq(weekOfZone(null), WEEK.monFri); a.eq(weekOfZone("constructor"), WEEK.monFri);
    a.ok(Object.isFrozen(ZONE_WEEK));
  });

  t.test("fix round 1: 2222.SR charted on Saturday without the watchlist: no chart request until Sunday's open, then polled; never STALE", a => {
    const book = createSessionBook(); book.noteMeta("2222.SR", SR_META, utc(2026, 11, 14, 9));
    // Yahoo's quote for 2222.SR: "Delayed Quote", exchangeDataDelayedBy 15 (fix round 2: was 0 here)
    book.noteQuote({ symbol: "2222.SR", quoteType: "EQUITY", exchangeTimezoneName: "Asia/Riyadh", exchangeDataDelayedBy: 15,
                     quoteSourceName: "Delayed Quote" }, utc(2026, 11, 14, 9));
    a.eq(book.delayMs("2222.SR"), 15 * 60000);
    const open = utc(2026, 11, 15, 7);
    const SUN_CTP = shiftCtp(SR_CTP, 3);
    const r = simulateFeed({ book, chartSym: "2222.SR", intraday: false, watch: [], start: open - 20 * 60000, end: open + 10 * 60000,
                             boot: utc(2026, 11, 14, 9),
                             onAnswer: (now, b) => b.noteMeta("2222.SR", { ...SR_META, currentTradingPeriod: SUN_CTP, regularMarketTime: now / 1000 - 5 }, now) });
    const c = r.reqs.filter(q => q.stream === "chart");
    a.ok(c.length > 0 && c[0].now >= open + 2700 && c[0].now <= open + 4000, "the first chart request 3 s after Sunday 10:00 Riyadh");
    a.eq(c[0].act, "live", "a live refresh: the data was current as of Thursday's close");
    a.ok(c.length >= 19 && gaps(c.map(q => q.now)).every(x => x >= 27000 && x <= 33000), "then every 30 s (D chart)");
    a.ok(r.beats.filter(b => b.now < open).every(b => b.chart === "closed"), "CLOSED before the open");
    a.ok(r.beats.every(b => b.chart !== "stale"), "never STALE");
    a.ok(!book.session("2222.SR", open + 10 * 60000).projected, "Sunday's own period from the first answer");
  });

  t.test("fix round 1: learnTradingWeek from a chart's daily/intraday bars; a learned week beats the zone table", a => {
    const sr = dailyBars(SR_1MO_TS, 10800);
    a.eq(sr[sr.length - 1].time, "2026-11-15", "the fixture ends on Sunday");
    a.eq(learnTradingWeek(sr, "1d"), WEEK.sunThu, "2222.SR's real month of daily bars: Sunday to Thursday");
    a.eq(learnTradingWeek(sr, "1wk"), null, "W/M bars are buckets: nothing learned"); a.eq(learnTradingWeek([], "1d"), null);
    a.eq(learnTradingWeek(sr.slice(-12), "1d"), null, "17 days of bars (under 3 weeks): nothing learned");
    a.eq(learnTradingWeek(sr.slice(-16), "1d"), WEEK.sunThu, "three weeks of bars: learned");
    // Monday to Friday over 13 weeks with Christmas and New Year (both Fridays) off
    const day = d => ({ time: new Date(d * 86400000).toISOString().slice(0, 10) });
    const d0 = barDay("2026-11-02"), mf = [];
    for(let d = d0; d < d0 + 13 * 7; d++){
      const wd = new Date(d * 86400000).getUTCDay(), iso = new Date(d * 86400000).toISOString().slice(0, 10);
      if(wd >= 1 && wd <= 5 && iso !== "2026-12-25" && iso !== "2027-01-01") mf.push(day(d));
    }
    a.eq(learnTradingWeek(mf, "1d"), WEEK.monFri, "holidays never remove a weekday");
    const muhurat = [...mf.slice(0, 20), { time: "2026-11-28" }, ...mf.slice(20)];       // a one-off Saturday session
    a.eq(learnTradingWeek(muhurat, "1d"), null, "a one-off weekend session: nothing learned (the zone's week stands)");
    a.eq(learnTradingWeek(mf.filter(b => [1, 3].includes(new Date(b.time).getUTCDay())), "1d"), null, "two weekdays only: nothing learned");
    // intraday bars: time = exchange-local seconds (candles.js); 60m bars of the same weeks
    const hours = mf.flatMap(b => [9, 10, 11, 12, 13, 14, 15].map(h => ({ time: barDay(b.time) * 86400 + h * 3600 })));
    a.eq(learnTradingWeek(hours, "60m"), WEEK.monFri, "60m bars");
    a.eq(barDay("1970-01-01"), 0); a.eq(barDay(86399), 0); a.eq(barDay(86400), 1);
    // an exchange zone the table does not list, trading Sunday to Thursday: the chart's bars teach it
    const b = createSessionBook(), sun = utc(2026, 11, 15, 8);
    b.noteMeta("XYZ.SR", { ...SR_META, exchangeTimezoneName: "Asia/Aden" }, utc(2026, 11, 14, 9));
    a.eq(b.session("XYZ.SR", sun).state, "closed", "unlisted zone: Monday to Friday by default");
    b.noteWeek("XYZ.SR", learnTradingWeek(sr, "1d"));
    a.eq(b.session("XYZ.SR", sun).state, "regular", "learned from its bars: Sunday is in session");
    b.noteWeek("XYZ.SR", null);
    a.eq(b.session("XYZ.SR", sun).state, "regular", "nothing learned later (a 5-day intraday view) keeps what was learned");
  });

  t.test("sameLiveTick: same last bar and regularMarketTime -> nothing to do; any change -> merge", a => {
    const bar = (time, c, v = 10) => ({ time, open: 1, high: 3, low: 0.5, close: c, volume: v, ts: time });
    const cs = [bar(100, 2), bar(200, 2.5)], meta = { regularMarketTime: 250 };
    a.ok(sameLiveTick(cs, [bar(100, 2), bar(200, 2.5)], meta, { regularMarketTime: 250 }), "identical");
    a.ok(sameLiveTick(cs, [bar(100, 9)], meta, { regularMarketTime: 250 }), "older bars are ignored (as mergeLive does)");
    a.ok(!sameLiveTick(cs, [bar(200, 2.5)], meta, { regularMarketTime: 251 }), "a newer quote time");
    a.ok(!sameLiveTick(cs, [bar(200, 2.6)], meta, { regularMarketTime: 250 }), "the last bar's close moved");
    a.ok(!sameLiveTick(cs, [bar(200, 2.5, 11)], meta, { regularMarketTime: 250 }), "its volume grew");
    a.ok(!sameLiveTick(cs, [bar(200, 2.5), bar(300, 2.5)], meta, { regularMarketTime: 250 }), "a new bar");
    a.ok(!sameLiveTick([], [bar(1, 1)], meta, meta), "nothing on screen");
    const copy = cs.map(b => ({ ...b }));
    a.eq(mergeLive(copy, [bar(200, 2.5)]).length, 1, "mergeLive would still re-apply it (that work is skipped)");
  });

  t.test("marketStatus (header) uses the same classification: GC=F on Sunday morning reads closed", a => {
    a.eq(marketStatus(GC_META, SUN).label, "Market closed", "Yahoo's period says 'today 00:00-23:59'");
    a.eq(marketStatus(GC_META, utc(2026, 11, 16, 15)).label, "Market open", "Monday 10:00 ET");
    a.eq(marketStatus(AAPL_META, SUN).label, "Market closed");
    a.eq(marketStatus(AAPL_META, utc(2026, 11, 13, 15)).label, "Market open");
    a.eq(marketStatus(AAPL_META, utc(2026, 11, 13, 10)).label, "Pre-market");
    a.eq(marketStatus(AAPL_META, utc(2026, 11, 13, 22)).label, "After hours");
    a.eq(marketStatus({ instrumentType: "CRYPTOCURRENCY" }, SUN).label, "Open 24/7");
    a.eq(marketStatus(null).label, "—");
    a.eq(marketStatus({ instrumentType: "EQUITY" }, SUN).label, "", "no periods: no label (as before)");
  });

  t.test("fix round 3: a symbol answered without data is polled every 5 min, alone or in a list, and is neither open nor closed", a => {
    const book = bootBook(), sat = utc(2026, 11, 14, 17);
    a.eq(watchCadence({ state: "unknown" }), 30000, "an unknown symbol not asked yet: first answer soon");
    a.eq(watchCadence({ state: "unknown" }, { noData: true }), 300000, "answered without data: closed pace");
    a.eq(watchCadence({ state: "regular" }, { noData: true }), 30000, "noData only matters while the session is unknown");
    const sessionOf = s => (s === "ZZZZQQX9" ? { state: "unknown" } : book.session(s, SUN));
    const noDataOf = s => s === "ZZZZQQX9";
    const plan = watchPlan([...EQUITIES, "ZZZZQQX9"], SUN, { sessionOf, fetchedAtOf: () => sat, noDataOf });
    a.eq(plan.period, 300000, "the weekend stream stays at 5 min with a delisted member");
    a.eq(plan.open, 0, "not counted as an open market");
    a.ok(plan.closedCurrent, "and it does not keep the pill from CLOSED");
    a.eq(watchDueSymbols(plan.members, sat + 60000, plan.period).length, 0, "nothing due a minute later");
    const fresh = watchPlan([...EQUITIES, "ZZZZQQX9"], SUN, { sessionOf, fetchedAtOf: () => sat });
    a.eq(fresh.period, 30000, "control: without the no-data mark the old 30 s cadence returns");
  });

  t.test("constants match the plan's table", a => {
    a.eq(CHART_MS.regularIntraday, 10000); a.eq(CHART_MS.regularDaily, 30000); a.eq(CHART_MS.extended, 60000);
    a.eq(WATCH_MS.regular, 30000); a.eq(WATCH_MS.closed, 300000);
  });

  t.test("final audit A3: a PC clock 81 s slow (X-CD-Clock 81) meets the open and the close on time: the book classifies the data source's moment and hands its times out on the PC's clock; a quote's marketState holds 15 minutes of the source's time", a => {
    const S = 81000;
    try{
      noteClock("81");
      const book = createSessionBook(); book.noteMeta("AAPL", AAPL_META);
      const open = utc(2026, 11, 16, 9), reg = utc(2026, 11, 16, 14, 30), close = utc(2026, 11, 16, 21);   // Mon 04:00, 09:30, 16:00 ET
      // the PC reads 04:00 - 81 s + 1 s: the source's moment is 04:00:01, the pre-market; its times on the PC's clock
      const s = book.session("AAPL", open - S + 1000);
      a.eq(s.state, "pre"); a.eq(s.openedAt, open - S); a.eq(s.from, open - S); a.eq(s.until, reg - S); a.eq(s.validUntil, reg - S);
      a.eq(book.session("AAPL", open - S - 1000).state, "closed", "a second before (by the source's clock)");
      a.eq(book.session("AAPL", reg - S).state, "regular", "09:30 by the source's clock: the PC reads 09:28:39");
      a.eq(book.session("AAPL", close - S).state, "post"); a.eq(book.session("AAPL", close - S - 1).state, "regular");
      // the scheduler (feed.js composed, beat by beat on the PC's clock): the first poll 3 s after the source's 04:00, not 81 s late
      const r = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: utc(2026, 11, 16, 8, 50) - S, end: utc(2026, 11, 16, 9, 6) - S, boot: SUN });
      const c = r.reqs.filter(q => q.stream === "chart");
      a.ok(c.length > 0 && c[0].now >= open - S + 2700 && c[0].now <= open - S + 4000, "first poll 2.7-3.3 s after the open by the source's clock: " + (c[0]?.now - open));
      // and the 10 s cadence from the source's 09:30
      const r2 = simulateFeed({ book, chartSym: "AAPL", intraday: true, watch: [], start: reg - 600000 - S, end: reg + 600000 - S, boot: reg - 630000 - S, chartLoadedAt: reg - 630000 - S,
                                lastData: (now, b) => { if(now % 60000 === 0) b.noteMeta("AAPL", { regularMarketTime: (now + S) / 1000 }); } });
      const after = r2.reqs.filter(q => q.stream === "chart" && q.now >= reg - S + 11000);
      a.ok(after.length >= 50 && gaps(after.map(q => q.now)).every(x => x >= 9000 && x <= 11000), "regular: 10 s from the source's open");
      a.ok(r2.reqs.filter(q => q.stream === "chart" && q.now < reg - S - 1000).every(q => q.period === CHART_MS.extended), "pre-market: 60 s until then");
      // a quote's marketState (taken on the PC's clock) holds 15 minutes of the source's time
      const q = createSessionBook(), pc = utc(2026, 11, 16, 13, 0) - S;            // Mon 08:00 ET by the source
      q.noteSpark("SPY", SPARK_EQ);
      q.noteQuote({ symbol: "SPY", quoteType: "ETF", marketState: "PRE", exchangeTimezoneName: "America/New_York" }, pc);
      a.eq(q.info("SPY").marketStateAt, pc + S, "kept on the source's clock");
      a.eq(q.session("SPY", pc + 14 * 60000).state, "pre"); a.eq(q.session("SPY", pc + 16 * 60000).state, "closed");
      // the holiday rule: an answer of the PC's 09:59:20 is one of the source's 10:00:41, 30 min after the projected open
      const h = createSessionBook(); h.noteMeta("AAPL", AAPL_META, utc(2026, 11, 14, 1, 2));
      const grace = utc(2026, 11, 16, 15);
      h.noteMeta("AAPL", AAPL_META, grace - S + 41000);
      a.ok(h.session("AAPL", grace - S + 42000).holiday, "the source's 10:00:41: a holiday");
      const h2 = createSessionBook(); h2.noteMeta("AAPL", AAPL_META, utc(2026, 11, 14, 1, 2)); h2.noteMeta("AAPL", AAPL_META, grace - S - 1000);
      a.ok(!h2.session("AAPL", grace - S).holiday, "the source's 09:59:59: not yet");
      // the header's label of a meta the book has not seen (quote.js marketStatus alone): the source's moment too
      const mon = { ...AAPL_META, currentTradingPeriod: MON_CTP };
      a.eq(marketStatus(mon, reg - S + 1000).label, "Market open", "the PC's 09:28:40 is the source's 09:30:01");
      // the clock said right again: the cached answer is not kept past it
      a.eq(book.session("AAPL", reg - S).state, "regular");
      noteClock("0"); a.eq(book.session("AAPL", reg - S).state, "pre", "by the PC's own clock now");
      a.eq(onPcClock({ state: "regular", until: 5000, validUntil: Infinity, since: null }, 1000).until, 4000); a.eq(onPcClock({ state: "x", until: 5 }, 0).until, 5);
    }finally{ noteClock("0"); }
  });
}
