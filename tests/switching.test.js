// Item 50: instant symbol switching. The view cache (LRU, never an older copy over newer bars),
// when a cached copy may be painted, how the revalidated answer goes on screen (same / tail / full,
// with the real parser and mergeLive), prefetch on intent (delay, leave, max 2 in flight, skip),
// prefetch + load sharing one request through the real source (no duplicate concurrent URLs),
// keyboard row navigation, the live-meta merge, and the "cached → live" pill.
import { chartCacheKey, cacheEntry, createChartCache, cachePaintAction, revalidateStep, sameBar,
         createPrefetcher, navTarget, CACHE_MAX, PREFETCH_DELAY_MS,
         revalidateDecision, leavingEntry, loadFailStep, switchRequestDelay, createSettler, navAhead,
         SWITCH_SETTLE_MS } from "../js/switching.js";
import { parseCandles, mergeLive, liveMeta, RANGE_META_FIELDS } from "../js/candles.js";
import { createFeedHealth, feedView, feedAnnouncement, chartAsOf } from "../js/staleness.js";
import { createSource, createRequester, isAbortError } from "../js/requests.js";
import { chartReq } from "../js/api-routes.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));
const tick = () => new Promise(r => setTimeout(r, 0));

const V = (symbol, interval = "1d", range = "1y", prepost = false) => ({ symbol, interval, range, prepost });
/** Daily bars ending on `n` consecutive days from 2026-01-01 (ts = local midnight seconds). */
function dailyBars(n, close0 = 100, start = 0){
  const out = [];
  for(let i = start; i < start + n; i++){
    const d = new Date(Date.UTC(2026, 0, 1 + i)), day = d.toISOString().slice(0, 10), c = close0 + i;
    out.push({ time: day, open: c - 1, high: c + 2, low: c - 2, close: c, volume: 1000 + i, ts: d.getTime() / 1000 + 14.5 * 3600 });
  }
  return out;
}
const entryOf = (view, bars, marketTime, dataAt = 1000) =>
  cacheEntry(view, { regularMarketTime: marketTime, chartPreviousClose: 99 }, bars, null, dataAt);

/** A v8 chart result for 5-minute rows starting at `t0` (America/New_York), each row
    [open, high, low, close, volume]; the last row stamped regularMarketTime = its ts. */
function v8(rows, t0 = 1794666600){
  const ts = rows.map((_, i) => t0 + i * 300);
  const q = { open: [], high: [], low: [], close: [], volume: [] };
  for(const [o, h, l, c, v] of rows){ q.open.push(o); q.high.push(h); q.low.push(l); q.close.push(c); q.volume.push(v); }
  return { meta: { symbol: "AAPL", exchangeTimezoneName: "America/New_York", gmtoffset: -18000,
                   regularMarketTime: ts[ts.length - 1], regularMarketPrice: rows[rows.length - 1][3], chartPreviousClose: 250 },
           timestamp: ts, indicators: { quote: [q] } };
}
const row = (c, v = 100) => [c - 0.5, c + 1, c - 1, c, v];

/** Fake timers for the prefetcher: advance(ms) runs due timers in order. */
function fakeTimers(){
  let now = 0, id = 0; const q = new Map();
  return {
    setTimer: (f, ms) => { const i = ++id; q.set(i, { at: now + ms, f }); return i; },
    clearTimer: i => { q.delete(i); },
    advance(ms){
      const end = now + ms;
      for(;;){
        let next = null;
        for(const [i, t] of q) if(t.at <= end && (!next || t.at < next[1].at)) next = [i, t];
        if(!next) break;
        q.delete(next[0]); now = next[1].at; next[1].f();
      }
      now = end;
    },
    get pending(){ return q.size; },
  };
}
/** A run() for the prefetcher whose requests the test settles by hand. */
function manualRun(){
  const calls = [];
  const run = (payload, signal) => new Promise((resolve, reject) => {
    const c = { payload, signal, resolve, reject };
    calls.push(c);
    signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); }, { once: true });
  });
  return { run, calls };
}

export default function(t){
  t.test("cache key: symbol|interval|range, plus |prepost with extended hours", a => {
    a.eq(chartCacheKey(V("AAPL")), "AAPL|1d|1y");
    a.eq(chartCacheKey(V("AAPL", "5m", "5d", true)), "AAPL|5m|5d|prepost");
    a.eq(chartCacheKey({ symbol: "^GSPC", interval: "1wk", range: "5y" }), "^GSPC|1wk|5y", "prepost missing = off");
    a.ok(chartCacheKey(V("AAPL", "1wk", "5y")) !== chartCacheKey(V("AAPL", "1d", "5y")), "the interval is part of the key");
    const e = cacheEntry(V("SPY", "5m", "5d"), null, null, undefined, NaN);
    a.eq(e.key, "SPY|5m|5d"); a.eq(e.candles.length, 0); a.eq(e.events, null); a.eq(e.dataAt, null, "unknown data time stays null");
    a.ok(typeof e.meta === "object");
  });

  t.test("LRU: the last 30 views are kept, a get() keeps a view, the least recently used goes first", a => {
    const c = createChartCache();
    for(let i = 0; i < CACHE_MAX; i++) a.ok(c.put(entryOf(V("S" + i), dailyBars(3), 1)), "put " + i);
    a.eq(c.size, 30);
    a.ok(c.get("S0|1d|1y"), "S0 used again: now the most recent");
    c.put(entryOf(V("S30"), dailyBars(3), 1));
    a.eq(c.size, 30, "never more than 30");
    a.ok(c.peek("S0|1d|1y"), "S0 survived (it was used)");
    a.eq(c.peek("S1|1d|1y"), null, "S1 was the least recently used: evicted");
    a.ok(c.peek("S30|1d|1y"));
    const before = c.keys().join(",");
    c.peek("S2|1d|1y");
    a.eq(c.keys().join(","), before, "peek() does not change the order");
    a.eq(c.get("nope|1d|1y"), null);
  });

  t.test("LRU: a bar budget evicts the oldest views first but always keeps the newest", a => {
    const c = createChartCache({ max: 30, maxBars: 1000 });
    c.put(entryOf(V("A"), dailyBars(400), 1));
    c.put(entryOf(V("B"), dailyBars(400), 1));
    a.eq(c.bars(), 800);
    c.put(entryOf(V("C"), dailyBars(400), 1));
    a.eq(c.keys().join(","), "B|1d|1y,C|1d|1y", "A went to stay under 1000 bars");
    c.put(entryOf(V("D"), dailyBars(5000), 1));
    a.eq(c.keys().join(","), "D|1d|1y", "one view over the budget is still kept");
  });

  t.test("LRU put: never an older copy over newer bars; equal keeps the later data time; newer replaces", a => {
    const c = createChartCache();
    const bars = dailyBars(10), newer = dailyBars(11);
    a.ok(c.put(entryOf(V("AAPL"), bars, 500, 5000)));
    a.eq(c.put(entryOf(V("AAPL"), dailyBars(9), 500, 9000)), false, "an older last bar is refused");
    a.eq(c.put(entryOf(V("AAPL"), bars, 400, 9000)), false, "an older quote time is refused");
    a.eq(c.put(entryOf(V("AAPL"), bars, null, 9000)), false, "a copy without the quote time cannot prove it is not older");
    a.eq(c.peek("AAPL|1d|1y").dataAt, 5000, "the newer copy is still there");
    a.ok(c.put(entryOf(V("AAPL"), bars, 500, 3000)), "an equal copy replaces it");
    a.eq(c.peek("AAPL|1d|1y").dataAt, 5000, "but keeps the later data time");
    a.ok(c.put(entryOf(V("AAPL"), bars, 500, 7000)));
    a.eq(c.peek("AAPL|1d|1y").dataAt, 7000, "an equal copy checked later moves the data time on");
    a.ok(c.put(entryOf(V("AAPL"), newer, 600, 1)), "newer bars replace");
    a.eq(c.peek("AAPL|1d|1y").candles.length, 11);
    a.ok(c.put(entryOf(V("AAPL", "1wk", "5y"), dailyBars(2), 1)), "another view of the symbol is its own entry");
    a.eq(c.size, 2);
  });

  t.test("cachePaintAction: another view or an empty screen paints; never an older copy of the view on screen", a => {
    const view = V("AAPL"), bars = dailyBars(10);
    const e = entryOf(view, bars, 500);
    a.eq(cachePaintAction(view, null, e), "paint", "nothing on screen");
    a.eq(cachePaintAction(view, { view: V("MSFT"), asOf: chartAsOf({ regularMarketTime: 9e9 }, dailyBars(50)) }, e), "paint",
         "another symbol on screen (however new)");
    a.eq(cachePaintAction(view, { view: V("AAPL", "1wk", "5y"), asOf: chartAsOf({ regularMarketTime: 9e9 }, dailyBars(50)) }, e), "paint",
         "another interval of the symbol");
    const same = { view, asOf: chartAsOf({ regularMarketTime: 500 }, bars) };
    a.eq(cachePaintAction(view, same, e), "paint", "an equal copy of the view on screen (e.g. its range button)");
    const newerScreen = { view, asOf: chartAsOf({ regularMarketTime: 600 }, dailyBars(11)) };
    a.eq(cachePaintAction(view, newerScreen, e), "none", "older than the same view on screen: not painted");
    a.eq(cachePaintAction(view, null, null), "none", "no entry");
    a.eq(cachePaintAction(view, null, entryOf(view, [], 1)), "none", "an entry without bars");
    a.eq(cachePaintAction(V("MSFT"), null, e), "none", "an entry of another view");
  });

  t.test("revalidateStep: same / tail / full on hand-made bars", a => {
    const s = dailyBars(10);
    a.eq(revalidateStep(s, s.map(b => ({ ...b }))).kind, "same", "identical bars");
    const changedLast = s.map(b => ({ ...b })); changedLast[9] = { ...changedLast[9], close: 999, high: 1001 };
    let r = revalidateStep(s, changedLast);
    a.eq(r.kind, "tail"); a.eq(r.from, 9, "from the last shown bar");
    const appended = dailyBars(12);
    r = revalidateStep(s, appended);
    a.eq(r.kind, "tail"); a.eq(r.from, 10, "only the new bars");
    const both = dailyBars(12); both[9] = { ...both[9], volume: 1 };
    r = revalidateStep(s, both);
    a.eq(r.kind, "tail"); a.eq(r.from, 9, "the last shown bar changed and two were appended");
    a.eq(revalidateStep(s, dailyBars(10, 100, 1)).kind, "full", "the range's window moved on (first bar differs)");
    const split = s.map(b => ({ ...b })); split[3] = { ...split[3], close: split[3].close / 2 };
    a.eq(revalidateStep(s, split).kind, "full", "an older bar changed (a split)");
    a.eq(revalidateStep(s, dailyBars(9)).kind, "full", "fewer bars");
    a.eq(revalidateStep(s, s, false).kind, "full", "other dividends/splits");
    const otherTime = s.map(b => ({ ...b })); otherTime[9] = { ...otherTime[9], time: "2026-02-01" };
    a.eq(revalidateStep(s, otherTime).kind, "full", "the last shown bar's time is gone");
    a.eq(revalidateStep([], s).kind, "full"); a.eq(revalidateStep(s, []).kind, "full");
    a.ok(sameBar(s[0], { ...s[0] }) && !sameBar(s[0], { ...s[0], ts: 1 }), "sameBar compares ts too");
  });

  t.test("item 17 fix round 1: a dividend payer's revisit stays same / tail when only adjclose's float noise moved", a => {
    // measured 2026-11-15: two SPY 1d 1y answers 12 s apart, 32 of 251 adjclose values differ (max
    // relative 9.3e-8), no close differs; the 1wk 5y answer: up to 4.3e-7
    const s = dailyBars(10).map((b, i) => i < 7 ? { ...b, af: 0.9871234 } : b);
    const noisy = s.map((b, i) => i % 2 && b.af ? { ...b, af: b.af * (1 + 4.3e-7) } : { ...b });
    a.ok(sameBar(s[1], noisy[1]), "the same bar with float noise in its factor");
    a.eq(revalidateStep(s, noisy).kind, "same", "only noise: the cached paint stands");
    const appended = [...noisy, ...dailyBars(1, 100, 10)];
    const r = revalidateStep(s, appended);
    a.eq(r.kind, "tail"); a.eq(r.from, 10, "noise plus a new bar: only the new bar goes in");
    const real = s.map(b => b.af ? { ...b, af: b.af * 0.9975 } : { ...b });     // a 0.25% dividend went ex
    a.eq(revalidateStep(s, real).kind, "full", "a real dividend step is still a full redraw");
    a.ok(!sameBar(s[0], { ...s[0], af: undefined }), "a factor that disappeared is a change");
    a.ok(sameBar(s[9], { ...s[9], af: 1 + 1e-7 }), "an absent factor (1) and 1 within noise");
  });

  t.test("revalidateStep with the real parser: a tail patch through mergeLive leaves exactly the fresh bars", a => {
    // cached at 10:00: 6 bars, the last still forming; revalidated at 10:12: that bar final, 2 more
    const cachedRows = [row(250), row(251), row(252), row(253), row(254), row(254.5, 40)];
    const freshRows = [row(250), row(251), row(252), row(253), row(254), row(255, 100), row(256), row(257, 7)];
    const shown = parseCandles(v8(cachedRows), "5m"), fresh = parseCandles(v8(freshRows), "5m");
    const r = revalidateStep(shown, fresh);
    a.eq(r.kind, "tail"); a.eq(r.from, 5);
    const screen = shown.slice();
    const applied = mergeLive(screen, fresh.slice(r.from));
    a.eq(applied.length, 3, "replaced the last bar, appended two");
    a.eq(screen.length, fresh.length);
    a.ok(screen.every((b, i) => sameBar(b, fresh[i])), "the screen now equals a fresh load");
    // the window moved on: the first row is gone
    const moved = parseCandles(v8(freshRows.slice(1), 1794666600 + 300), "5m");
    a.eq(revalidateStep(shown, moved).kind, "full");
    // nothing new
    a.eq(revalidateStep(shown, parseCandles(v8(cachedRows), "5m")).kind, "same");
  });

  t.test("prefetcher: a resting pointer fetches after 150 ms; leaving first cancels; leaving later aborts", async a => {
    const tm = fakeTimers(), m = manualRun();
    const p = createPrefetcher({ run: m.run, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    p.want("pointer", "A", { s: "A" });
    tm.advance(PREFETCH_DELAY_MS - 1); await tick();
    a.eq(m.calls.length, 0, "not before 150 ms");
    a.eq(p.pending(), 1);
    tm.advance(1); await tick();
    a.eq(m.calls.length, 1, "at 150 ms"); a.eq(m.calls[0].payload.s, "A");
    a.eq(p.inFlight(), 1); a.eq(p.wanted("pointer"), "A");
    p.drop("pointer");
    a.ok(m.calls[0].signal.aborted, "leaving the row aborts its request");
    a.eq(p.inFlight(), 0); a.eq(p.wanted("pointer"), null);
    p.want("pointer", "B", { s: "B" });
    tm.advance(100); p.drop("pointer"); tm.advance(500); await tick();
    a.eq(m.calls.length, 1, "left before 150 ms: never fetched");
    a.eq(tm.pending, 0, "its timer was cleared");
  });

  t.test("prefetcher: one want per slot, same key is a no-op, a new key replaces; focus fetches at once", async a => {
    const tm = fakeTimers(), m = manualRun();
    const p = createPrefetcher({ run: m.run, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    p.want("pointer", "A", { s: "A" }); tm.advance(50);
    p.want("pointer", "A", { s: "A" }); tm.advance(100); await tick();
    a.eq(m.calls.length, 1, "the same row again does not restart the wait or fetch twice");
    p.want("pointer", "B", { s: "B" });
    a.ok(m.calls[0].signal.aborted, "a new row aborts the previous row's request");
    tm.advance(150); await tick();
    a.eq(m.calls.length, 2); a.eq(m.calls[1].payload.s, "B");
    p.want("keys", "C", { s: "C" }, 0); await tick();
    a.eq(m.calls.length, 3, "keyboard focus: at once"); a.eq(p.inFlight(), 2, "pointer + keys");
    m.calls[1].resolve(); m.calls[2].resolve(); await tick(); await tick();
    a.eq(p.inFlight(), 0); a.eq(p.wanted("keys"), null, "a finished prefetch frees its slot");
    p.want("keys", "C", { s: "C" }, 0); await tick();
    a.eq(m.calls.length, 4, "asked again after it finished (skip() decides whether that is needed)");
  });

  t.test("prefetcher: at most 2 in flight (the oldest is aborted), skip() and errors never fetch or throw", async a => {
    const tm = fakeTimers(), m = manualRun();
    let skipS = null;
    const p = createPrefetcher({ run: m.run, skip: x => x.s === skipS, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    p.want("a", "A", { s: "A" }, 0); await tick();
    p.want("b", "B", { s: "B" }, 0); await tick();
    p.want("c", "C", { s: "C" }, 0); await tick();
    a.eq(m.calls.length, 3);
    a.ok(m.calls[0].signal.aborted, "the oldest made room");
    a.ok(!m.calls[1].signal.aborted && !m.calls[2].signal.aborted);
    a.eq(p.inFlight(), 2, "never more than 2");
    a.eq(p.wanted("a"), null);
    skipS = "D";
    p.want("pointer", "D", { s: "D" }); tm.advance(150); await tick();
    a.eq(m.calls.length, 3, "skipped (the view on screen, a fresh copy, a hidden tab)");
    a.eq(p.wanted("pointer"), null);
    // a request that fails is swallowed
    m.calls[1].reject(Object.assign(new Error("HTTP 502"), { status: 502 })); await tick(); await tick();
    a.eq(p.inFlight(), 1);
    const throwing = createPrefetcher({ run: () => { throw new Error("boom"); }, skip: () => { throw new Error("bad skip"); } });
    throwing.want("x", "X", {}, 0); await tick();
    a.eq(throwing.inFlight(), 0, "a throwing skip() counts as skip");
  });

  t.test("a prefetch and a real load of one URL share one request; neither abort cancels the other", async a => {
    const inflight = new Map(); let duplicates = 0, fetches = 0;
    const fetchImpl = (url, init = {}) => new Promise((resolve, reject) => {
      if(url !== "/api/health"){ fetches++; if(inflight.get(url)) duplicates++; inflight.set(url, (inflight.get(url) || 0) + 1); }
      const done = () => { if(url !== "/api/health") inflight.set(url, inflight.get(url) - 1); };
      const sig = init.signal;
      const timer = setTimeout(() => { done(); sig?.removeEventListener("abort", onAbort);
        const body = url === "/api/health" ? { ok: true } : { chart: { result: [{ meta: { symbol: url } }] } };
        resolve({ ok: true, status: 200, json: async () => body, headers: { get: n => (n === "X-CD-Cache" ? "miss" : null) } }); },
        url === "/api/health" ? 1 : 30);
      const onAbort = () => { clearTimeout(timer); done(); const e = new Error("aborted"); e.name = "AbortError"; reject(e); };
      if(sig){ if(sig.aborted) onAbort(); else sig.addEventListener("abort", onAbort, { once: true }); }
    });
    const source = createSource({ fetchImpl });
    const requester = createRequester((req, signal) => source.request(req, signal));
    await source.request({ api: "health-warm", yahoo: null }, null).catch(() => {});   // health asked once
    fetches = 0;
    const req = chartReq(V("MSFT"));
    // 1. prefetch first, the load joins it; the prefetch's slot is then dropped (focus moved on)
    const pre = new AbortController();
    const pp = source.request(req, pre.signal);
    await sleep(5);
    const load = requester.request(req, { channel: "chart" });
    await sleep(5); pre.abort();
    a.ok(isAbortError(await pp.catch(e => e)), "the dropped prefetch is told AbortError");
    a.eq((await load).data.chart.result[0].meta.symbol.includes("MSFT"), true, "the load still gets the answer");
    a.eq(fetches, 1, "one request for both");
    // 1b. the arrow key's handler: the load joins and the prefetch is dropped IN THE SAME TASK (the
    //     focus moved on and the next row is wanted). The load must already be a caller of the flight.
    fetches = 0;
    const pre1 = new AbortController(), reqB = chartReq(V("TSLA"));
    const pp1 = source.request(reqB, pre1.signal);
    await sleep(5);
    const loadB = requester.request(reqB, { channel: "chart" });
    pre1.abort();                                    // no await in between
    a.ok(isAbortError(await pp1.catch(e => e)));
    a.ok((await loadB).data.chart.result[0].meta.symbol.includes("TSLA"), "the load got the prefetch's answer");
    a.eq(fetches, 1, "joined synchronously: the abandoned prefetch did not take the flight with it");
    a.eq(duplicates, 0);
    // 2. the load is superseded (the next row): the prefetch still gets its answer
    const pre2 = new AbortController();
    const req2 = chartReq(V("NVDA"));
    const pp2 = source.request(req2, pre2.signal);
    const load2 = requester.request(req2, { channel: "chart" });
    await sleep(5);
    const load3 = requester.request(chartReq(V("AMZN")), { channel: "chart" });   // supersedes load2
    a.ok(isAbortError(await load2.catch(e => e)), "the superseded load is aborted");
    a.ok((await pp2).data.chart.result[0].meta.symbol.includes("NVDA"), "the prefetch it shared is not");
    await load3;
    // 3. an arrow-key walk: each step loads a row and prefetches the next one 15 ms later
    const rows = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "GOOGL"];
    const p = createPrefetcher({ run: (view, signal) => source.request(chartReq(view), signal), delay: 15 });
    const loads = [];
    for(let i = 0; i < rows.length; i++){
      loads.push(requester.request(chartReq(V(rows[i])), { channel: "chart" }).catch(e => e));
      if(rows[i + 1]) p.want("keys", rows[i + 1], V(rows[i + 1]));
      await sleep(i % 2 ? 40 : 10);                 // some presses before the prefetch lands, some after
    }
    const outs = await Promise.all(loads);
    await sleep(60);
    a.eq(duplicates, 0, "no URL was ever requested twice at the same time");
    a.ok(!isAbortError(outs[outs.length - 1]), "the last row's load completed");
    a.ok(outs.every(o => isAbortError(o) || o.data), "every other load completed or was superseded");
  });

  t.test("navTarget: arrows move one row without wrapping, Home/End to the ends, other keys do nothing", a => {
    a.eq(navTarget(0, 5, "ArrowDown"), 1); a.eq(navTarget(3, 5, "ArrowUp"), 2);
    a.eq(navTarget(4, 5, "ArrowDown"), null, "last row: no wrap"); a.eq(navTarget(0, 5, "ArrowUp"), null, "first row: no wrap");
    a.eq(navTarget(3, 5, "Home"), 0); a.eq(navTarget(1, 5, "End"), 4);
    a.eq(navTarget(0, 5, "Home"), null, "already there"); a.eq(navTarget(4, 5, "End"), null);
    a.eq(navTarget(2, 5, "Enter"), null); a.eq(navTarget(2, 5, "a"), null); a.eq(navTarget(2, 5, "ArrowLeft"), null);
    a.eq(navTarget(0, 0, "ArrowDown"), null); a.eq(navTarget(-1, 5, "ArrowDown"), null); a.eq(navTarget(0, 1, "ArrowDown"), null);
  });

  t.test("liveMeta: a live tick moves the market fields only, never the loaded range's", a => {
    const loaded = { symbol: "AAPL", range: "1y", dataGranularity: "1d", chartPreviousClose: 212.3, regularMarketPrice: 250,
                     regularMarketTime: 100, validRanges: ["1d", "1y"], tradingPeriods: [[1]], currentTradingPeriod: { regular: { start: 1, end: 2 } } };
    const tickMeta = { symbol: "AAPL", range: "5d", dataGranularity: "1d", chartPreviousClose: 248.1, regularMarketPrice: 251.5,
                       regularMarketTime: 160, validRanges: ["1d"], tradingPeriods: [[2]], currentTradingPeriod: { regular: { start: 3, end: 4 } } };
    const m = liveMeta(tickMeta);
    for(const k of RANGE_META_FIELDS) a.ok(!(k in m), k + " left out");
    a.eq(tickMeta.chartPreviousClose, 248.1, "the input is not changed");
    const screen = { ...loaded };
    Object.assign(screen, m);
    a.eq(screen.chartPreviousClose, 212.3, "the Baseline base / first-bar change keep the loaded range's close");
    a.eq(screen.range, "1y");
    a.eq(screen.regularMarketPrice, 251.5); a.eq(screen.regularMarketTime, 160);
    a.eq(screen.currentTradingPeriod.regular.start, 3, "the session moves on");
    a.eq(Object.keys(liveMeta(null)).length, 0);
  });

  t.test("pill: a cached paint being revalidated reads 'cached → live' with the copy's age; failures still win", a => {
    const now = 10_000_000;
    const h = createFeedHealth();
    h.ok("chart", now - 5000); h.ok("watch", now - 3000);
    h.staleCopyShown("chart", now, 120, false);                     // a 2-minute-old copy painted
    const base = { now, periods: { chart: 10000, watch: 30000 }, active: { chart: true, watch: true } };
    let v = feedView(h, base);
    a.eq(v.kind, "stale", "without the flag the copy's age reads STALE");
    v = feedView(h, { ...base, cached: { chart: true } });
    a.eq(v.kind, "cached"); a.eq(v.text, "cached → live"); a.eq(v.cls, "cached");
    a.ok(/cached copy shown while it is refreshed · last update .* \(2m ago\)/.test(v.title), "the tooltip says so, with the copy's age: " + v.title);
    a.eq(v.banner, null);
    a.eq(feedAnnouncement(v), "Showing cached chart data while it refreshes.");
    // a closed or delayed chart reads cached too while it revalidates
    v = feedView(h, { ...base, cached: { chart: true }, closed: { chart: true } });
    a.eq(v.kind, "cached");
    h.note("chart", { delayMin: 10 });
    a.eq(feedView(h, { ...base, cached: { chart: true } }).kind, "cached");
    h.note("chart", { delayMin: null });
    // the watchlist failing outranks it; a failing chart stream is STALE; offline is OFFLINE
    h.fail("watch", now, new TypeError("Failed to fetch"));
    a.eq(feedView(h, { ...base, cached: { chart: true } }).kind, "stale");
    a.eq(feedView(h, { ...base, cached: { chart: true } }).per.chart.kind, "cached");
    const h2 = createFeedHealth(); h2.ok("chart", now - 1000); h2.fail("chart", now, new TypeError("Failed to fetch"));
    a.eq(feedView(h2, { ...base, active: { chart: true, watch: false }, cached: { chart: true } }).kind, "stale",
         "the feed is failing: not 'about to be live'");
    a.eq(feedView(h, { ...base, online: false, cached: { chart: true } }).kind, "offline");
    // the revalidation answered: ok() clears the copy's time, the flag is gone, LIVE
    const h3 = createFeedHealth(); h3.ok("chart", now - 1000); h3.staleCopyShown("chart", now, 300, false);
    h3.ok("chart", now + 80);
    a.eq(feedView(h3, { ...base, now: now + 100, active: { chart: true, watch: false } }).kind, "live");
  });

  t.test("staleCopyShown: a new view's copy has only its own time (an earlier view's open carry is dropped)", a => {
    const now = 50_000_000;
    const h = createFeedHealth();
    h.ok("chart", now - 600000);
    h.markCurrent("chart", now - 60000);                 // view A: current as of its market's open
    a.eq(h.dataAt("chart"), now - 60000);
    h.staleCopyShown("chart", now, 3600, false);          // view B painted from a 1-hour-old copy
    a.eq(h.dataAt("chart"), now - 3600000, "B's age is its copy's age, not A's open");
    const g = createFeedHealth();
    g.ok("chart", now - 600000); g.markCurrent("chart", now - 60000);
    g.staleCopyShown("chart", now, 3600, true);           // the same view: never back
    a.eq(g.dataAt("chart"), now - 60000);
  });

  /* ---- fix round 1 ---- */
  t.test("fix round 1: revalidateDecision, the loader's whole branch on a cached paint's network answer", a => {
    const view = V("AAPL"), bars = dailyBars(10);
    const shown = { view, asOf: chartAsOf({ regularMarketTime: 500 }, bars) };
    const copy = () => bars.map(b => ({ ...b }));
    const dec = (cache, marketTime, fresh, same = true) =>
      revalidateDecision(view, shown, cache, chartAsOf({ regularMarketTime: marketTime }, fresh), bars, fresh, same).kind;
    // item 8: a stale copy older than or equal to the painted bars leaves the paint as it is (a
    // revalidation is a quiet catch-up of the view on screen: never "screen", never a full redraw)
    a.eq(dec("stale", 400, dailyBars(9)), "keep", "an older stale copy (fewer bars) never goes over the painted bars");
    a.eq(dec("stale", 400, copy()), "keep", "an older quote time");
    a.eq(dec("stale", null, copy()), "keep", "a stale copy without a quote time cannot prove it is not older");
    a.eq(dec("stale", 500, copy()), "keep", "an equal stale copy (the usual outage answer): nothing touched");
    a.eq(dec("hit", 500, []), "keep", "an answer with no bars keeps the paint");
    a.eq(dec("miss", 600, []), "keep");
    // fresh answers (a server-cache hit is fresh too; null: the /yahoo/ passthrough)
    a.eq(dec("miss", 500, copy()), "same");
    a.eq(dec("hit", 500, copy()), "same");
    a.eq(dec(null, 500, copy()), "same");
    const tail = revalidateDecision(view, shown, "miss", chartAsOf({ regularMarketTime: 600 }, dailyBars(11)), bars, dailyBars(11));
    a.eq(tail.kind, "tail"); a.eq(tail.from, 10, "the appended bar only");
    a.eq(dec("miss", 600, dailyBars(10, 100, 1)), "full", "the window moved on");
    a.eq(dec("miss", 500, copy(), false), "full", "other dividends/splits");
    // a fresh answer older than the paint is still the market now (only stale copies are compared)
    a.eq(dec("miss", 400, dailyBars(9)), "full");
    // a stale copy NEWER than the paint is used, as a quiet catch-up uses it
    a.eq(dec("stale", 600, dailyBars(11)), "tail");
  });

  t.test("fix round 1: leavingEntry, the view being left goes into the cache only once its own load finished", a => {
    const base = { view: V("SPY", "5m", "5d"), meta: { regularMarketTime: 9 }, candles: dailyBars(3), events: [1],
                   loadedSeq: 4, loadSeq: 4, dataAt: 777 };
    const e = leavingEntry(base);
    a.eq(e.key, "SPY|5m|5d"); a.eq(e.dataAt, 777); a.eq(e.events[0], 1);
    a.ok(e.candles === base.candles && e.meta === base.meta, "the bars and meta on screen, shared (live ticks keep them current)");
    a.eq(leavingEntry({ ...base, loadSeq: 5 }), null, "a newer load is out or failed: these bars went in when it began");
    a.eq(leavingEntry({ ...base, candles: [] }), null, "no bars");
    a.eq(leavingEntry({ ...base, view: null }), null, "nothing loaded yet");
    a.eq(leavingEntry(null), null);
  });

  t.test("fix round 1: loadFailStep, a failed revalidation of a cached paint shows no error box", a => {
    const ok = { current: true, aborted: false, quiet: false, cachedPaint: false };
    a.eq(loadFailStep(ok), "error", "a user load of an unseen view: the error box");
    a.eq(loadFailStep({ ...ok, cachedPaint: true }), "silent", "the cached bars stay; the pill and banner report it");
    a.eq(loadFailStep({ ...ok, quiet: true }), "silent");
    a.eq(loadFailStep({ ...ok, aborted: true }), "silent");
    a.eq(loadFailStep({ ...ok, current: false }), "silent", "superseded");
  });

  t.test("fix round 1: switchRequestDelay, rows only passed through send nothing; a single press is sent at once", a => {
    a.eq(switchRequestDelay({ painted: false, sincePrev: 2000 }), 0, "one press or click on an unseen row: at once");
    a.eq(switchRequestDelay({}), 0, "the first load");
    a.eq(switchRequestDelay({ painted: true, sincePrev: 2000 }), SWITCH_SETTLE_MS, "a cached paint's revalidation waits for focus to rest");
    a.eq(switchRequestDelay({ sincePrev: 15 }), SWITCH_SETTLE_MS, "switches coming fast: an unseen row waits too");
    a.eq(switchRequestDelay({ sincePrev: SWITCH_SETTLE_MS - 1 }), SWITCH_SETTLE_MS);
    a.eq(switchRequestDelay({ sincePrev: SWITCH_SETTLE_MS }), 0, "rested long enough");
    a.eq(switchRequestDelay({ repeat: true, sincePrev: 500 }), SWITCH_SETTLE_MS, "a held key's first repeat (after the repeat delay)");
    a.eq(switchRequestDelay({ joins: true, painted: true, repeat: true, sincePrev: 10 }), 0,
         "a prefetch of the same URL is in flight: join it at once (no new fetch)");
    a.eq(SWITCH_SETTLE_MS, PREFETCH_DELAY_MS, "settles with the same rest as a prefetch");
  });

  t.test("fix round 1: a held arrow key sends one chart request, for the row it stops on (settler + delay, as loadChart composes them)", async a => {
    const tm = fakeTimers();
    const settler = createSettler({ setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    const sent = [];
    let now = 0, lastAt = -Infinity;
    // loadChart: drop the waiting load, decide, wait or send
    async function load(row, { painted, repeat }){
      settler.drop();
      const wait = switchRequestDelay({ painted, repeat, sincePrev: now - lastAt });
      lastAt = now;
      if(wait > 0 && !(await settler.wait(wait))) return;
      sent.push(row);
    }
    const rows = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA"];
    // a held key: the first press, then auto-repeats every 33 ms after a 500 ms repeat delay
    const done = [];
    for(let i = 0; i < rows.length; i++){
      const step = i === 0 ? 0 : i === 1 ? 500 : 33;
      tm.advance(step); now += step; await tick();
      done.push(load(rows[i], { painted: i % 2 === 1, repeat: i > 0 }));
      await tick();
      if(i > 0) a.ok(settler.waiting(), "row " + rows[i] + " is waiting (the chart stream counts as busy)");
    }
    a.eq(sent.join(","), "SPY", "only the first press went out so far (an unseen row, nothing before it)");
    tm.advance(SWITCH_SETTLE_MS - 1); await tick();
    a.eq(sent.length, 1, "not before the key rests " + SWITCH_SETTLE_MS + " ms");
    tm.advance(1); await tick(); await Promise.all(done);
    a.eq(sent.join(","), "SPY,NVDA", "the row it stopped on, and none passed through");
    a.ok(!settler.waiting());
    // fast separate presses over seen rows: none goes out until the last one rests
    sent.length = 0;
    const d2 = [];
    for(const r of ["MSFT", "AAPL", "IWM"]){ tm.advance(15); now += 15; d2.push(load(r, { painted: true, repeat: false })); await tick(); }
    tm.advance(SWITCH_SETTLE_MS); await tick(); await Promise.all(d2);
    a.eq(sent.join(","), "IWM", "only the last revalidation is sent");
    // a drop before the time is up resolves the wait with false at once
    const w = settler.wait(100); settler.drop();
    a.eq(await w, false); a.eq(tm.pending, 0, "its timer was cleared");
  });

  t.test("fix round 1: navAhead, the row prefetched once keyboard focus rests (Home/End, the ends, Tab)", a => {
    a.eq(navAhead(2, 3, 10), 4, "ArrowDown: the next row down"); a.eq(navAhead(3, 2, 10), 1, "ArrowUp: the next row up");
    a.eq(navAhead(6, 0, 10), 1, "Home: only down is possible from the first row");
    a.eq(navAhead(3, 9, 10), 8, "End: only up is possible from the last row");
    a.eq(navAhead(8, 9, 10), null, "ArrowDown onto the last row: its only neighbour is the row just left (in memory)");
    a.eq(navAhead(1, 0, 10), null, "ArrowUp/Home onto the first row from the second");
    a.eq(navAhead(0, 0, 10), 1, "Tab onto the first row: the row below");
    a.eq(navAhead(4, 4, 10), 5, "Tab onto a middle row: the row below");
    a.eq(navAhead(9, 9, 10), 8, "Tab onto the last row: the row above");
    a.eq(navAhead(0, 0, 1), null, "a single row"); a.eq(navAhead(0, 5, 3), null, "out of range");
  });

  t.test("fix round 1: prefetcher.inFlightFor tells a load it would join a prefetch in flight", async a => {
    const tm = fakeTimers(), m = manualRun();
    const p = createPrefetcher({ run: m.run, setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    p.want("pointer", "A", { s: "A" });
    a.eq(p.inFlightFor("A"), false, "still waiting for its 150 ms: nothing to join");
    tm.advance(PREFETCH_DELAY_MS); await tick();
    a.eq(p.inFlightFor("A"), true); a.eq(p.inFlightFor("B"), false);
    m.calls[0].resolve(); await tick(); await tick();
    a.eq(p.inFlightFor("A"), false, "landed");
    p.want("keys", "C", { s: "C" }, 0); await tick();
    a.eq(p.inFlightFor("C"), true); p.drop("keys");
    a.eq(p.inFlightFor("C"), false, "dropped");
  });
}
