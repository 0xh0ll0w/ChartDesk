/* Final audit A10: day boundaries live. Yahoo's answers as they came on Mon 2026-11-30 / Tue 2026-12-01 (the
   orchestrator's evening checks in the A7 entry of docs/IMPLEMENTATION_LOG.md, and answers recorded by part A10 at
   23:11-23:20 New York through the app's own server), parsed and merged by the real modules: js/candles.js
   (parseCandles, blankTimes, eveningRow, uncarryDay, mergeLive), js/history-model.js keepHeld, js/stream-model.js
   foldTicks and js/period-ref.js withoutEveningRow. Every clock is the answers' own. The loader's wiring (a poll, a
   quiet catch-up, a cached paint's revalidation, a layout's cell, the bar cache's record, the prior-period rows'
   range) is driven in tests/hotpath-dom.test.js "final audit A10". */
import { parseCandles, blankTimes, eveningRow, uncarryDay, mergeLive, quoteTradeDay, wholeBucket, lackBucket } from "../js/candles.js";
import { keepHeld, joinHistory, keepAnswer, keepShown, periodEndS, laterHeld } from "../js/history-model.js";
import { foldTicks } from "../js/stream-model.js";
import { withoutEveningRow } from "../js/period-ref.js";
import { tradeDateRule, offsetFnFor } from "../js/time.js";
import { withLivePrice, withLiveTrade } from "../js/metrics.js";
import { liveBars } from "../js/alerts-model.js";
import { joinBars, mergeRecord } from "../js/bar-store-model.js";

const json = JSON.stringify;
const T = 1796083200;                                  // Tue 2026-12-01 00:00 UTC: the coin's new day
/** A Yahoo v8 chart result: rows [ts, open, high, low, close, volume], null for Yahoo's empty row. */
function answer(meta, rows){
  const col = k => rows.map(r => r[1] == null ? null : r[k]);
  return { meta: { ...meta }, timestamp: rows.map(r => r[0]),
           indicators: { quote: [{ open: col(1), high: col(2), low: col(3), close: col(4), volume: col(5) }], adjclose: [{ adjclose: col(4) }] } };
}
/* BTC-USD's meta as Yahoo sends it on 12-01 (recorded 04:07 UTC; the day's periods start at 00:00 UTC) */
const BTC = { currency: "USD", symbol: "BTC-USD", exchangeName: "CCC", instrumentType: "CRYPTOCURRENCY", gmtoffset: 0, timezone: "UTC",
              exchangeTimezoneName: "UTC", priceHint: 2, hasPrePostMarketData: false,
              currentTradingPeriod: { pre: { timezone: "UTC", start: T, end: T, gmtoffset: 0 }, regular: { timezone: "UTC", start: T, end: T + 86340, gmtoffset: 0 },
                                      post: { timezone: "UTC", start: T + 86340, end: T + 86340, gmtoffset: 0 } },
              tradingPeriods: [[{ timezone: "UTC", start: T, end: T + 86340, gmtoffset: 0 }]] };
const btc = (at, price) => ({ ...BTC, regularMarketTime: at, regularMarketPrice: price });
/** BTC-USD's 5m bars of 11-30 from `from` to `to` (UTC seconds, inclusive) as the chart held them before 00:00 (a
    walk around 59,500, 1,000,000 of volume each). */
function held5(from, to){
  const out = [];
  for(let ts = from, k = 0; ts <= to; ts += 300, k++){
    const o = 59500 + (k % 7) * 10, c = o + 5;
    out.push({ time: ts, open: o, high: c + 20, low: o - 20, close: c, volume: 1e6, ts });
  }
  return out;
}
const times = bars => bars.map(b => b.time);
const hm = t => new Date(t * 1000).toISOString().slice(11, 19);

/* CL=F's meta as Yahoo sent it at 23:11 New York on Mon 2026-11-30 (the evening session of Tuesday's trade date) */
const CL = { symbol: "CL=F", currency: "USD", exchangeName: "NYM", instrumentType: "FUTURE", gmtoffset: -18000, timezone: "EST",
             exchangeTimezoneName: "America/New_York", priceHint: 2,
             currentTradingPeriod: { pre: { timezone: "EST", start: 1796014800, end: 1796014800, gmtoffset: -18000 },
                                     regular: { timezone: "EST", start: 1796014800, end: 1796101140, gmtoffset: -18000 },
                                     post: { timezone: "EST", start: 1796101140, end: 1796101140, gmtoffset: -18000 } } };
const cl = (at, price) => ({ ...CL, regularMarketTime: at, regularMarketPrice: price });
const NY = (d, h, mi = 0) => Date.UTC(2026, 10, d, h + 5, mi) / 1000;     // New York (EST) wall clock of Nov `d`

export default function(t){
  t.test("final audit A10 (1): at 00:00 UTC Yahoo blanked BTC-USD's 5m rows 23:00-23:55 of the day that ended (22:55 kept): the bars on screen stay, Yahoo's own where it sends values; an answer ending earlier cuts nothing past its end; stocks at 04:00 and futures at 18:00 the same way, never a bar where nothing was held", a => {
    // the 5m answer of range=5d (and range=1d) just after 00:00: ... 22:50, 22:55, then 12 empty rows, then 00:00
    const rows = [];
    for(let ts = T - 4200; ts <= T - 3900; ts += 300) rows.push([ts, 59480, 59510, 59470, 59500, 2e6]);     // 22:50, 22:55 (Yahoo's)
    for(let ts = T - 3600; ts < T; ts += 300) rows.push([ts, null]);                                        // 23:00-23:55 empty
    rows.push([T, 59444.25, 59450, 59400, 59420, 0]);                                                      // 00:00
    const ans = answer(btc(T + 60, 59420), rows);
    const fresh = parseCandles(ans, "5m");
    a.eq(json(times(fresh).map(hm)), json(["22:50:00", "22:55:00", "00:00:00"]), "what Yahoo's answer alone gives (the chart read 22:50, 22:55, 00:00)");
    const blank = blankTimes(ans, "5m");
    a.eq(blank.size, 12, "its twelve empty rows"); a.ok(blank.has(T - 3600) && blank.has(T - 300) && !blank.has(T - 3900));
    const held = held5(T - 4800, T - 300);                                       // 22:40 ... 23:55 on screen
    const kept = keepHeld(held, fresh, blank);
    a.eq(json(times(kept).map(hm)), json(["22:50:00", "22:55:00", "23:00:00", "23:05:00", "23:10:00", "23:15:00", "23:20:00", "23:25:00", "23:30:00",
                                          "23:35:00", "23:40:00", "23:45:00", "23:50:00", "23:55:00", "00:00:00"]), "the twelve held bars stay, in order");
    a.eq(json(kept[0]), json(fresh[0]), "22:50: Yahoo's own"); a.eq(kept[2], held.find(b => b.time === T - 3600), "23:00: the bar on screen");
    a.eq(json(kept[14]), json(fresh[2]), "00:00: Yahoo's");
    // joined with the older bars on screen (loader.js keepOlder: keepHeld, then joinHistory): 22:40, 22:45 in front
    const joined = joinHistory(held, kept).bars;
    a.eq(joined.length, 17); a.eq(hm(joined[0].time), "22:40:00"); a.eq(hm(joined[16].time), "00:00:00");
    // Yahoo sends them again: its values stand
    const again = answer(btc(T + 1900, 59430), rows.map(r => r[1] == null ? [r[0], 59600, 59650, 59590, 59640, 3e6] : r));
    const back = keepHeld(held, parseCandles(again, "5m"), blankTimes(again, "5m"));
    a.eq(back.length, 15); a.eq(back[2].close, 59640, "23:00: Yahoo's row again"); a.eq(back[2].volume, 3e6);
    // an answer whose window ends before the bars held (its last rows empty, or simply shorter): nothing past its end goes
    const short = answer(btc(T - 3700, 59500), rows.slice(0, 2));
    const cut = keepHeld(held, parseCandles(short, "5m"), blankTimes(short, "5m"));
    a.eq(hm(cut[cut.length - 1].time), "23:55:00", "23:00-23:55 kept past the answer's 22:55"); a.eq(cut.length, 14);
    a.eq(json(cut.slice(0, 2)), json(parseCandles(short, "5m")), "its own bars stand");
    a.ok(keepHeld(held, fresh, null).length === 3 && keepHeld([], fresh, blank) === fresh && keepHeld(held, [], blank).length === 0, "no blank set: only what is past the end; nothing held / nothing fresh: the answer as it is");
    // a stock at 04:00 New York: the previous evening's after-hours bars Yahoo would send empty stay the same way
    const SPY = { symbol: "SPY", instrumentType: "ETF", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: NY(31, 4, 1), regularMarketPrice: 600 };
    const post = [[NY(30, 18, 45), 599, 599.5, 598.5, 599.2, 900], [NY(30, 18, 50), null], [NY(30, 18, 55), null], [NY(31, 4, 0), 600, 600.2, 599.8, 600, 500]];
    const spyAns = answer(SPY, post), spyFresh = parseCandles(spyAns, "5m");
    const spyHeld = [NY(30, 18, 45), NY(30, 18, 50), NY(30, 18, 55)].map(ts => ({ time: ts - 18000, open: 599, high: 599.5, low: 598.5, close: 599.1, volume: 800, ts }));
    a.eq(keepHeld(spyHeld, spyFresh, blankTimes(spyAns, "5m")).length, 4, "SPY: 18:50 and 18:55 kept, 04:00 Yahoo's");
    // CL=F at 18:00: the break's rows (17:45-18:00 New York) come empty, and nothing was held there: nothing is made up
    const clAns = answer(cl(NY(30, 18, 1), 82.55), [[NY(30, 16, 55), 82.6, 82.62, 82.5, 82.51, 300], [NY(30, 17, 45), null], [NY(30, 17, 50), null],
                                                 [NY(30, 17, 55), null], [NY(30, 18, 0), 82.55, 82.55, 82.55, 82.55, 0]]);
    const clHeld = [{ time: NY(30, 16, 50) - 18000, open: 82.6, high: 82.7, low: 82.5, close: 82.6, volume: 400, ts: NY(30, 16, 50) },
                    { time: NY(30, 16, 55) - 18000, open: 82.6, high: 82.62, low: 82.5, close: 82.5, volume: 250, ts: NY(30, 16, 55) }];
    const clFresh = parseCandles(clAns, "5m");
    a.eq(json(keepHeld(clHeld, clFresh, blankTimes(clAns, "5m"))), json(clFresh), "CL=F: the answer as it is");
  });

  t.test("final audit A10 (2): the live row goes onto its interval's bar when no bar comes before it in the answer: Yahoo's 5m range=1d answer right after 00:00 UTC [00:00 empty, 00:00:45] (and alone, and with 00:00 filled, and at 00:03:21): one bar in the 00:00 slot, never one at 00:00:45; through the poll's merge and the Coinbase stream's ticks the 00:05 bar opens at 00:05", a => {
    // the answer as it came at 00:00:45: two rows, the 00:00 row still empty
    const first = answer(btc(T + 45, 59410.5), [[T, null], [T + 45, 59410.5, 59410.5, 59410.5, 59410.5, 0]]);
    const bars = parseCandles(first, "5m");
    a.eq(json(bars), json([{ time: T, open: 59410.5, high: 59410.5, low: 59410.5, close: 59410.5, volume: 0, ts: T, live: true }]),
         "one live bar at 00:00 (was a bar at 00:00:45: time 1796083245)");
    a.eq(blankTimes(first, "5m").size, 0, "the 00:00 slot has a bar: not blank");
    // the live row alone, at 00:00:45 and at 00:03:21: its grid starts at the day's start (the meta's period)
    for(const s of [45, 201]){
      const lone = parseCandles(answer(btc(T + s, 59400), [[T + s, 59400, 59400, 59400, 59400, 0]]), "5m");
      a.eq(lone.length, 1); a.eq(lone[0].time, T, "alone at 00:" + String(Math.floor(s / 60)).padStart(2, "0") + ": the 00:00 bar"); a.ok(lone[0].live);
    }
    a.eq(parseCandles(answer(btc(T + 345, 59400), [[T + 345, 59400, 59400, 59400, 59400, 0]]), "5m")[0].time, T + 300, "alone at 00:05:45: the 00:05 bar");
    // without a period in the meta: the interval's grid in UTC
    const bare = { symbol: "BTC-USD", instrumentType: "CRYPTOCURRENCY", exchangeTimezoneName: "UTC", gmtoffset: 0, regularMarketTime: T + 201, regularMarketPrice: 1 };
    a.eq(parseCandles(answer(bare, [[T + 201, 1, 1, 1, 1, 0]]), "5m")[0].time, T); a.eq(parseCandles(answer(bare, [[T + 201, 1, 1, 1, 1, 0]]), "1h")[0].time, T);
    // a stock's 60-minute bars run from 09:30: a live row alone at 09:30:20 is the 09:30 bar (the session's start), not 09:00
    const spy = { symbol: "SPY", instrumentType: "ETF", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: NY(30, 9, 30) + 20, regularMarketPrice: 600,
                  currentTradingPeriod: { pre: { start: NY(30, 4), end: NY(30, 9, 30) }, regular: { start: NY(30, 9, 30), end: NY(30, 16) }, post: { start: NY(30, 16), end: NY(30, 20) } } };
    a.eq(parseCandles(answer(spy, [[NY(30, 9, 30) + 20, 600, 600, 600, 600, 0]]), "60m")[0].ts, NY(30, 9, 30), "SPY 60m: the 09:30 bar");
    // the 00:00 row filled (as it was before A10 too): folded into it
    const filled = parseCandles(answer(btc(T + 201, 59380), [[T, 59444.25, 59450, 59400, 59420, 0], [T + 201, 59380, 59380, 59380, 59380, 0]]), "5m");
    a.eq(json(filled), json([{ time: T, open: 59444.25, high: 59450, low: 59380, close: 59380, volume: 0, ts: T }]));
    // the 00:00 row empty and the live row after the 00:05 bar began: the 00:05 bar, the 00:00 slot blank
    const late = answer(btc(T + 321, 59380), [[T, null], [T + 321, 59380, 59380, 59380, 59380, 0]]);
    a.eq(json(times(parseCandles(late, "5m"))), json([T + 300])); a.ok(blankTimes(late, "5m").has(T));
    // through the app: the bars on screen end with 23:55 and the 00:00 bar the stream opened (its first trade 59,444.25)
    const cs = [...held5(T - 600, T - 300), { time: T, open: 59444.25, high: 59444.25, low: 59444.25, close: 59444.25, volume: 0, ts: T, live: true }];
    mergeLive(cs, bars);
    a.eq(json(times(cs).slice(-3).map(hm)), json(["23:50:00", "23:55:00", "00:00:00"]), "one bar in the 00:00 slot");
    a.eq(cs[cs.length - 1].open, 59444.25, "its open the first trade's"); a.eq(cs[cs.length - 1].close, 59410.5, "Yahoo's last trade its close");
    // the stream's ticks then go to the 00:00 bar until 00:05, when the 00:05 bar opens
    const { bars: tb } = foldTicks(cs[cs.length - 1], [{ price: 59360.03, ts: T + 130 }, { price: 59371, ts: T + 299.9 }, { price: 59380, ts: T + 300.2 }], "5m", btc(T + 300, 59380));
    a.eq(json(tb.map(b => b.time)), json([T, T + 300]), "00:00 then 00:05 (was: the stray's grid, 00:00:45 then 00:05:45)");
    mergeLive(cs, tb);
    a.eq(json(times(cs).slice(-2).map(hm)), json(["00:00:00", "00:05:00"])); a.eq(cs[cs.length - 2].low, 59360.03);
  });

  t.test("final audit A10 (3): CL=F's daily answer in the evening session: Yahoo's evening row under today's date becomes the NEXT trade date's forming bar (TradingView's way), today's settled row stays today's; with ONE row of today holding the evening (18:08) the day is blank and the settled bar on screen stays; W folds the evening into its week (Sunday's opens the next), M at the month's last evening opens the next month", a => {
    // recorded at 23:11 New York (04:11 UTC 12-01): 11-30's settled row and the evening's row stamped at the quote's time
    const b = answer(cl(1796097810, 83.79), [[1795496400, 80.36, 82.13, 79.07, 82.05, 228554], [1795582800, 81.68, 84.27, 80.13, 83.68, 264729],
                                             [1795789800, 84.09, 86.6, 82.57, 83.08, 278075], [1796014800, 83.45, 84.85, 82.28, 82.4, 278075],
                                             [1796097810, 82.55, 83.98, 82.29, 83.79, 10965]]);
    a.eq(json(eveningRow(b)), json({ index: 4, day: "2026-12-01" }), "the evening's row, Tuesday's trade date");
    const db = parseCandles(b, "1d");
    a.eq(json(times(db)), json(["2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"]), "Monday stays, Tuesday's bar forms (was: Monday's bar = the evening's)");
    a.eq(json([db[3].open, db[3].high, db[3].low, db[3].close]), json([83.45, 84.85, 82.28, 82.4]), "Monday: Yahoo's settled row");
    a.eq(json([db[4].open, db[4].high, db[4].low, db[4].close, db[4].volume]), json([82.55, 83.98, 82.29, 83.79, 10965]), "Tuesday: the evening so far");
    a.eq(db[4].ts, Date.UTC(2026, 11, 1, 5) / 1000, "stamped at Tuesday's 00:00 New York, as Yahoo restamps it");
    a.eq(blankTimes(b, "1d").size, 0, "Monday has its row: nothing blank");
    // at 18:08 (the orchestrator's raw answer): ONE 11-30 row, stamped 00:00 New York, holding the evening's values
    const at = NY(30, 18, 8);
    const a1 = answer(cl(at, 82.54), [[1795582800, 81.68, 84.27, 80.13, 83.68, 264729], [1795789800, 84.09, 86.6, 82.57, 83.08, 278075],
                                      [1796014800, 82.55, 82.66, 82.5, 82.54, 60]]);
    const da = parseCandles(a1, "1d");
    a.eq(json(times(da)), json(["2026-11-25", "2026-11-27", "2026-12-01"]), "the evening is Tuesday's");
    a.ok(blankTimes(a1, "1d").has("2026-11-30"), "Monday: no settled row in this answer");
    const heldD = [{ time: "2026-11-25", open: 81.68, high: 84.27, low: 80.13, close: 83.68, volume: 264729, ts: 1795582800 },
                   { time: "2026-11-27", open: 84.09, high: 86.6, low: 82.57, close: 83.08, volume: 278075, ts: 1795789800 },
                   { time: "2026-11-30", open: 83.45, high: 84.85, low: 82.28, close: 82.51, volume: 241000, ts: 1796014800 }];
    const keptD = keepHeld(heldD, da, blankTimes(a1, "1d"));
    a.eq(json(times(keptD)), json(["2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"]));
    a.eq(json(keptD[2]), json(heldD[2]), "Monday: the settled bar on screen (O 83.45 H 84.85 L 82.28 C 82.51)");
    a.eq(json([keptD[3].open, keptD[3].high, keptD[3].low, keptD[3].close, keptD[3].volume]), json([82.55, 82.66, 82.5, 82.54, 60]), "Tuesday: the evening's 8 minutes");
    // a live poll of the same: mergeLive keeps Monday and appends Tuesday
    const live = heldD.map(x => ({ ...x }));
    mergeLive(live, da);
    a.eq(json(times(live)), json(["2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"])); a.eq(live[2].close, 82.51);
    // not the evening: 17:30 (the break), 13:00, 00:34 after the restamp (the row is Tuesday's own date then)
    for(const [when, label] of [[NY(30, 17, 30), "17:30"], [NY(30, 13), "13:00"]])
      a.eq(eveningRow(answer(cl(when, 82.5), [[1796014800, 83.45, 84.85, 82.28, 82.5, 1e5]])), null, label + ": no evening row");
    const restamped = answer(cl(Date.UTC(2026, 11, 1, 5, 34) / 1000, 83.7), [[1796014800, 83.45, 84.85, 82.28, 82.4, 278075], [Date.UTC(2026, 11, 1, 5) / 1000, 82.55, 83.98, 82.29, 83.7, 12000]]);
    a.eq(eveningRow(restamped), null); a.eq(json(times(parseCandles(restamped, "1d"))), json(["2026-11-30", "2026-12-01"]), "00:34: Yahoo's own dates, the same bars");
    // Sunday evening (Yahoo stamped its row Sunday 2026-11-29): Monday's bar
    const sun = answer(cl(NY(29, 18, 30), 83.5), [[1795789800, 84.09, 86.6, 82.57, 83.08, 278075], [NY(29, 18, 30), 83.45, 83.6, 83.4, 83.5, 900]]);
    a.eq(json(eveningRow(sun)), json({ index: 1, day: "2026-11-30" })); a.eq(json(times(parseCandles(sun, "1d"))), json(["2026-11-27", "2026-11-30"]));
    a.eq(eveningRow(answer(cl(NY(27, 18, 30), 83), [[NY(27, 18, 30), 83, 83, 83, 83, 1]])).day, "2026-11-30", "a Friday-evening quote (none trades then): Monday, never Saturday");
    // an equity, crypto, FX: never
    a.eq(eveningRow(answer({ ...CL, instrumentType: "EQUITY", regularMarketTime: NY(30, 19) }, [[NY(30, 19), 1, 1, 1, 1, 1]])), null);
    a.eq(eveningRow(answer({ ...BTC, regularMarketTime: T - 60 }, [[T - 86400, 1, 1, 1, 1, 1]])), null);
    a.eq(eveningRow(answer({ ...CL, instrumentType: "CURRENCY", regularMarketTime: NY(30, 19) }, [[NY(30, 19), 1, 1, 1, 1, 1]])), null);
    // W, recorded at 23:11: the week's row (Monday's) and the evening's: folded into the week (Tuesday is in it)
    const w = answer(cl(1796097810, 83.79), [[1795410000, 83.67, 86.6, 79.07, 83.08, 1288725], [1796014800, 83.45, 84.85, 82.28, 82.4, 278075],
                                             [1796097810, 82.55, 83.98, 82.29, 83.79, 10965]]);
    const dw = parseCandles(w, "1wk");
    a.eq(json(times(dw)), json(["2026-11-23", "2026-11-30"]));
    a.eq(json([dw[1].open, dw[1].high, dw[1].low, dw[1].close, dw[1].volume]), json([83.45, 84.85, 82.28, 83.79, 289040]), "the week: Monday and the evening so far");
    // W on Sunday evening: the next week's first bar, the week before keeps Friday's close
    const wsun = answer(cl(NY(29, 18, 30), 83.5), [[1795410000, 83.67, 86.6, 79.07, 83.08, 1288725], [NY(29, 18, 30), 83.45, 83.6, 83.4, 83.5, 900]]);
    const dws = parseCandles(wsun, "1wk");
    a.eq(json(times(dws)), json(["2026-11-23", "2026-11-30"]), "Sunday's evening opens Monday's week (was: folded into the week before)");
    a.eq(dws[0].close, 83.08, "the week before: Friday's close"); a.ok(!dws[1].partial, "a whole week of one evening so far");
    // M, recorded at 23:11: Yahoo sent no November row, only the evening's: December's bar; November blank (the one on screen stays)
    const mo = answer(cl(1796097813, 83.82), [[1788235200, 86.31, 106.75, 86.13, 90.42, 6890330], [1790827200, 90.4, 110.48, 86.86, 104.12, 5956917],
                                              [1796097813, 82.55, 83.98, 82.29, 83.82, 10968]]);
    const dm = parseCandles(mo, "1mo");
    a.eq(json(times(dm)), json(["2026-09-01", "2026-10-01", "2026-12-01"]), "the evening is December's (Tuesday's trade date)"); a.ok(!dm[2].partial);
    a.ok(blankTimes(mo, "1mo").has("2026-11-01"), "November: no row of its own in this answer");
    const heldM = [{ time: "2026-10-01", open: 90.4, high: 110.48, low: 86.86, close: 104.12, volume: 5956917, ts: 1790827200 },
                   { time: "2026-11-01", open: 88.0, high: 91.42, low: 79.07, close: 82.4, volume: 5e6, ts: 1793592000 }];
    a.eq(json(times(keepHeld(heldM, dm, blankTimes(mo, "1mo")))), json(["2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]), "November on screen stays");
    // the prior-period rows (final audit A6) still leave the evening out and keep Monday's settled row as the newest
    const rule = tradeDateRule(b.meta), rows = parseCandles(withoutEveningRow(b, rule), "1d");
    a.eq(json(times(rows)), json(["2026-11-24", "2026-11-25", "2026-11-27", "2026-11-30"]), "the rows: Monday's settled row last, never moved to Tuesday");
    a.eq(rows[3].close, 82.4);
    a.eq(json(times(parseCandles(withoutEveningRow(a1, tradeDateRule(a1.meta)), "1d"))), json(["2026-11-25", "2026-11-27"]), "18:08: the rows lack Monday (the chart's own Monday meanwhile)");
  });

  t.test("final audit A10 (3): a coin's daily answer at 00:00 UTC: the day that ended EMPTY and the new day's row carrying its open, high and low with the live close: the held 11-30 bar stays, the new day is a live bar of its close (never 11-30's extremes); Yahoo's real 12-01 row (04:15) stands; an equity or a new day of its own range is never touched", a => {
    // 00:00:53: Yahoo's 1d range=5d answer
    const rows = [[1795824000, 60494.71, 62104.9, 58759.47, 59866.37, 3.2e10], [1795910400, 59321.42, 60892.55, 58270.12, 59959.48, 2.2e10],
                  [1795996800, null], [T, 59953.66, 60465.05, 57814.59, 59444.25, 1.4e10]];
    const ans = answer(btc(T + 53, 59444.25), rows);
    const fresh = parseCandles(ans, "1d"), blank = blankTimes(ans, "1d");
    a.eq(json(times(fresh)), json(["2026-11-28", "2026-11-29", "2026-12-01"])); a.ok(blank.has("2026-11-30"));
    // on screen: 11-30 as the chart held it (its last poll before 00:00: 23:59; the 23:34 values O 59,953.66 H 60,465.05 L 57,814.59)
    const held = [{ time: "2026-11-29", open: 59321.42, high: 60892.55, low: 58270.12, close: 59959.48, volume: 2.2e10, ts: 1795910400 },
                  { time: "2026-11-30", open: 59953.66, high: 60465.05, low: 57814.59, close: 59310.2, volume: 3.0e10, ts: 1795996800 }];
    const un = uncarryDay(fresh, held, ans.meta, "1d");
    a.eq(json(un[2]), json({ time: "2026-12-01", open: 59444.25, high: 59444.25, low: 59444.25, close: 59444.25, volume: 0, ts: T, live: true }),
         "12-01: the live close alone, not 11-30's open / high / low");
    const kept = keepHeld(held, un, blank);
    a.eq(json(times(kept)), json(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"])); a.eq(json(kept[2]), json(held[1]), "11-30: the bar on screen");
    // the next poll (00:01, the same restamped row, a new close): the forming bar widens from what it had
    const cs = held.map(b => ({ ...b }));
    mergeLive(cs, uncarryDay(fresh, cs, ans.meta, "1d"));
    const ans2 = answer(btc(T + 113, 59380), rows.map(r => r[0] === T ? [T, 59953.66, 60465.05, 57814.59, 59380, 1.4e10] : r));
    mergeLive(cs, uncarryDay(parseCandles(ans2, "1d"), cs, ans2.meta, "1d"));
    a.eq(json(cs.map(b => b.time)), json(["2026-11-29", "2026-11-30", "2026-12-01"]));
    a.eq(json([cs[2].open, cs[2].high, cs[2].low, cs[2].close]), json([59444.25, 59444.25, 59380, 59380]), "12-01 widened by the second poll, 11-30's extremes never");
    // 04:15 (recorded): the 11-30 row still empty, a real 12-01 row (its open = the day before's close): it stands, 11-30 stays
    const rec = answer(btc(1796098543, 60434.3), [[1795737600, 60494.7109, 62104.9023, 58759.4688, 59866.3711, 32034442369], [1795824000, 59866.3711, 60198.0898, 58896.0781, 59321.4219, 13208591028],
                                                  [1795910400, 59321.4219, 60892.5469, 58270.1211, 59959.4844, 22356818350], [1795996800, null],
                                                  [T, 59542.0078, 60491.3398, 59228.4258, 60434.3008, 32337434624]]);
    const rf = parseCandles(rec, "1d");
    a.ok(uncarryDay(rf, held, rec.meta, "1d") === rf, "Yahoo's own 12-01 row: untouched");
    a.eq(json(times(keepHeld(held, rf, blankTimes(rec, "1d")))), json(["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"]), "11-30 still held at 04:15");
    // with the 11-30 row in the answer itself (filled again while 12-01 is still restamped): the answer's own 11-30 tells
    const both = answer(btc(T + 600, 59400), [[1795996800, 59953.66, 60465.05, 57814.59, 59542.01, 3.1e10], [T, 59953.66, 60465.05, 57814.59, 59400, 1e9]]);
    a.ok(uncarryDay(parseCandles(both, "1d"), [], both.meta, "1d")[1].live, "the answer's own 11-30");
    // never: a stock (an outside day that opens at the day before's open is real), another interval, a day of its own range
    const eq = { ...BTC, instrumentType: "EQUITY" };
    a.ok(uncarryDay(fresh, held, eq, "1d") === fresh); a.ok(uncarryDay(fresh, held, ans.meta, "1wk") === fresh);
    const own = parseCandles(answer(btc(T + 600, 59400), [[1795996800, 59953.66, 60465.05, 57814.59, 59542.01, 3.1e10], [T, 59953.66, 60100, 59300, 59400, 1e9]]), "1d");
    a.ok(uncarryDay(own, [], ans.meta, "1d") === own, "an open equal to the day before's but a range of its own: untouched");
  });

  /* ---- fix round 1 ---- */
  // the recorded 23:11 New York answer (CL=F 1d range=5d) and the break's (17:30, Monday's row still the settled day's)
  const at2311 = () => answer(cl(1796097810, 83.79), [[1795496400, 80.36, 82.13, 79.07, 82.05, 228554], [1795582800, 81.68, 84.27, 80.13, 83.68, 264729],
                                                      [1795789800, 84.09, 86.6, 82.57, 83.08, 278075], [1796014800, 83.45, 84.85, 82.28, 82.4, 278075],
                                                      [1796097810, 82.55, 83.98, 82.29, 83.79, 10965]]);
  const at1500 = () => answer(cl(NY(30, 15), 82.9), [[1795582800, 81.68, 84.27, 80.13, 83.68, 264729], [1795789800, 84.09, 86.6, 82.57, 83.08, 278075],
                                                     [1796014800, 83.45, 84.85, 82.28, 82.9, 200000]]);

  t.test("final audit A10 fix round 1: a live price goes on its TRADE date's daily bar (quoteTradeDay): CL=F's evening price is Tuesday's, so the Performance / Portfolio history's 12-01 bar follows it (1D = the header) and a history taken before 18:00 gets a 12-01 bar instead of Monday's close being overwritten; the alerts' live bars the same", a => {
    const e = cl(1796097810, 83.79), off = offsetFnFor(e), at2340 = Date.UTC(2026, 11, 1, 4, 40) / 1000;
    a.eq(quoteTradeDay(e, at2340, off), "2026-12-01", "23:40 New York: Tuesday's evening session");
    a.eq(quoteTradeDay(e, NY(30, 17, 59) + 59, off), "2026-11-30", "17:59:59: Monday"); a.eq(quoteTradeDay(e, NY(30, 18), off), "2026-12-01", "18:00: Tuesday");
    a.eq(quoteTradeDay(e, NY(30, 15), off), "2026-11-30"); a.eq(quoteTradeDay(e, NY(27, 18, 30), off), "2026-11-30", "a Friday-evening time: Monday");
    a.eq(quoteTradeDay(e, NY(29, 18, 30), off), "2026-11-30", "Sunday's evening: Monday");
    a.eq(quoteTradeDay({ ...e, exchangeTimezoneName: "America/Chicago", gmtoffset: -21600 }, NY(30, 18, 5), () => -21600), "2026-12-01", "ES=F at 17:05 Chicago");
    a.eq(quoteTradeDay(BTC, T - 60, () => 0), "2026-11-30", "a coin: the UTC date"); a.eq(quoteTradeDay(BTC, T + 60, () => 0), "2026-12-01");
    a.eq(quoteTradeDay({ ...e, instrumentType: "EQUITY" }, at2340, off), "2026-11-30", "a stock in the evening: its calendar date");
    a.eq(quoteTradeDay({ ...e, instrumentType: "CURRENCY" }, at2340, off), "2026-11-30", "FX keeps calendar days"); a.eq(quoteTradeDay(e, null, off), null);
    // the Performance tab's history taken at 23:11 (or the D chart's record after 18:00): ... 11-30 C 82.40, 12-01 C 83.79
    const hist = parseCandles(at2311(), "1d");
    a.eq(json(times(hist).slice(-2)), json(["2026-11-30", "2026-12-01"]));
    const now = withLiveTrade(hist, 83.58, at2340, e, off);
    a.eq(now[now.length - 1].close, 83.58, "Tuesday's bar follows the evening price (was: 83.79 until 00:00 New York)");
    a.eq(now[now.length - 2].close, 82.4, "Monday settled"); a.eq(now.length, hist.length);
    a.eq(+(now[now.length - 1].close / now[now.length - 2].close - 1).toFixed(4), 0.0143, "1D +1.43%, the header's (was +1.69%)");
    a.ok(withLivePrice(hist, 83.58, "2026-11-30") === hist, "(on the calendar date the price changed nothing: the fault)");
    // a history taken at 15:00 (Monday still forming then) and the evening price: a Tuesday bar, Monday's bar as taken
    const early = parseCandles(at1500(), "1d"), ev = withLiveTrade(early, 83.58, at2340, e, off);
    a.eq(json(times(ev).slice(-2)), json(["2026-11-30", "2026-12-01"])); a.eq(ev[ev.length - 2].close, 82.9, "Monday not overwritten by the evening's price");
    // the alerts' live bars (liveBars, day = the trade date): the session's open / high / low on Tuesday's bar, Monday kept
    const lb = liveBars(early, { price: 83.58, day: quoteTradeDay(e, at2340, off), open: 82.55, high: 83.98, low: 82.29, volume: 14176 });
    a.eq(json(lb.slice(-2).map(b => [b.time, b.open, b.high, b.low, b.close])), json([["2026-11-30", 83.45, 84.85, 82.28, 82.9], ["2026-12-01", 82.55, 83.98, 82.29, 83.58]]));
    const lb2 = liveBars(hist, { price: 83.58, day: "2026-12-01", open: 82.55, high: 83.98, low: 82.29 });
    a.eq(json(lb2.slice(-2).map(b => [b.time, b.close])), json([["2026-11-30", 82.4], ["2026-12-01", 83.58]]), "a history taken after 18:00: Tuesday's bar takes it");
  });

  t.test("final audit A10 fix round 1: keepAnswer (every writer of bars over held ones): a held bar at Yahoo's empty row is put back unless it was its copy's forming bar, cut short then, of a period that has ended since; a live last bar folds into the held bar of its time (open kept, high / low widened); a coin's restamped day uncarried", a => {
    const d29 = { time: "2026-11-29", open: 59321.42, high: 60892.55, low: 58270.12, close: 59959.48, volume: 2.2e10, ts: 1795910400 };
    const d30 = { time: "2026-11-30", open: 59953.66, high: 60465.05, low: 57814.59, close: 59310.2, volume: 3.0e10, ts: 1795996800 };
    // 00:30 UTC: Yahoo's 11-30 row empty, 12-01 its own
    const r = answer(btc(T + 1800, 59500), [[1795910400, 59321.42, 60892.55, 58270.12, 59959.48, 2.2e10], [1795996800, null], [T, 59542.01, 60100, 59228.43, 59500, 1e9]]);
    const fresh = parseCandles(r, "1d");
    // the copy taken at 20:00 UTC 11-30 (BTC-USD D viewed at 15:00 New York): its 11-30 bar is 20 hours of the day
    const cut = { ...d30, high: 60200, close: 59700 };
    a.eq(json(times(keepAnswer([d29, cut], fresh, r, "1d", btc(T - 4 * 3600, 59700)))), json(["2026-11-29", "2026-12-01"]), "cut short then, ended since: not put back (was: shown as the final 11-30)");
    a.eq(json(keepAnswer([d29, d30], fresh, r, "1d", btc(T - 30, 59310.2))[1]), json(d30), "taken at 23:59:30: the day (within SETTLE_SLACK_S): kept");
    a.eq(keepAnswer([d29, cut, { time: "2026-12-01", open: 59444.25, high: 59444.25, low: 59444.25, close: 59444.25, volume: 0, ts: T, live: true }], fresh, r, "1d",
                    btc(T - 4 * 3600, 59444.25))[1].close, 59700, "a later bar followed it in its copy: final there, kept (whatever the copy's quote time)");
    a.eq(keepAnswer([d29, cut], fresh, r, "1d", null).length, 3, "the copy's time unknown: kept (as before)");
    // CL=F at 18:08, Yahoo's ONE 11-30 row of the evening: the copy taken in the break (its quote time 16:59:58, the last
    // trade before the close) holds the settled Monday: kept; a copy taken at 15:00 holds Monday cut short: not kept
    const a1 = answer(cl(NY(30, 18, 8), 82.54), [[1795582800, 81.68, 84.27, 80.13, 83.68, 264729], [1795789800, 84.09, 86.6, 82.57, 83.08, 278075],
                                                 [1796014800, 82.55, 82.66, 82.5, 82.54, 60]]);
    const fri = { time: "2026-11-27", open: 84.09, high: 86.6, low: 82.57, close: 83.08, volume: 278075, ts: 1795789800 };
    const mon = { time: "2026-11-30", open: 83.45, high: 84.85, low: 82.28, close: 82.51, volume: 241000, ts: 1796014800 };
    a.eq(json(times(keepAnswer([fri, mon], parseCandles(a1, "1d"), a1, "1d", cl(NY(30, 16, 59) + 58, 82.51)))), json(["2026-11-25", "2026-11-27", "2026-11-30", "2026-12-01"]), "the break's copy: Monday kept");
    a.eq(json(times(keepAnswer([fri, { ...mon, close: 82.9 }], parseCandles(a1, "1d"), a1, "1d", cl(NY(30, 15), 82.9)))), json(["2026-11-25", "2026-11-27", "2026-12-01"]), "15:00's copy: not kept");
    // 00:05 Tuesday: Yahoo's restamped 12-01 row EMPTY: the forming bar held stays (its period has not ended)
    const re = answer(cl(Date.UTC(2026, 11, 1, 5, 5) / 1000, 83.7), [[1796014800, 83.45, 84.85, 82.28, 82.4, 278075], [Date.UTC(2026, 11, 1, 5) / 1000, null]]);
    const tue = { time: "2026-12-01", open: 82.55, high: 83.98, low: 82.29, close: 83.71, volume: 12500, ts: Date.UTC(2026, 11, 1, 5) / 1000 };
    a.eq(json(keepAnswer([mon, tue], parseCandles(re, "1d"), re, "1d", cl(1796100882, 83.71)).map(b => [b.time, b.close])), json([["2026-11-30", 82.4], ["2026-12-01", 83.71]]), "Tuesday's forming bar stays");
    // 5m: the copy taken at 23:20:30 (bars to 23:20) and the 00:05 answer blanking 23:00-23:55: 23:00-23:15 back, 23:20 not
    const rows = [...[T - 4200, T - 3900].map(ts => [ts, 59480, 59510, 59470, 59500, 2e6])];
    for(let ts = T - 3600; ts < T; ts += 300) rows.push([ts, null]);
    rows.push([T, 59444.25, 59450, 59400, 59420, 0], [T + 300, 59420, 59425, 59370, 59380, 1e6]);
    const r5 = answer(btc(T + 330, 59380), rows), h5 = held5(T - 4800, T - 2400);
    a.eq(json(times(keepAnswer(h5, parseCandles(r5, "5m"), r5, "5m", btc(T - 2370, 59500))).map(hm)),
         json(["22:50:00", "22:55:00", "23:00:00", "23:05:00", "23:10:00", "23:15:00", "00:00:00", "00:05:00"]), "the copy's forming 23:20 bar, cut short: not put back");
    a.eq(periodEndS(h5[h5.length - 1], "5m", null, () => 0), T - 2100);
    a.eq(periodEndS(mon, "1d", tradeDateRule(CL), offsetFnFor(CL)), NY(30, 17), "a future's day ends at 17:00 New York");
    a.eq(periodEndS({ time: "2026-11-23", ts: NY(22, 18) }, "1wk", tradeDateRule(CL), offsetFnFor(CL)), NY(27, 17), "its week on Friday at 17:00");
    a.eq(periodEndS({ time: "2026-11-01", ts: NY(2, 0) }, "1mo", tradeDateRule(CL), offsetFnFor(CL)), NY(30, 17), "its month on the last weekday");
    a.eq(periodEndS(d30, "1d", null, () => 0), T, "a coin's day at 00:00 UTC");
    // the live fold: 12-01 on screen O 59,444.25 H 59,444.25 L 59,380 C 59,380 (the polls'), the restamped answer at 00:05
    const on = [d29, d30, { time: "2026-12-01", open: 59444.25, high: 59444.25, low: 59380, close: 59380, volume: 0, ts: T, live: true }];
    const carry = answer(btc(T + 300, 59400), [[1795910400, 59321.42, 60892.55, 58270.12, 59959.48, 2.2e10], [1795996800, null], [T, 59953.66, 60465.05, 57814.59, 59400, 1.4e10]]);
    const k = keepAnswer(on, parseCandles(carry, "1d"), carry, "1d", btc(T + 113, 59380));
    a.eq(json(k.map(b => [b.time, b.open, b.high, b.low, b.close])), json([["2026-11-29", 59321.42, 60892.55, 58270.12, 59959.48], ["2026-11-30", 59953.66, 60465.05, 57814.59, 59310.2],
                                                                           ["2026-12-01", 59444.25, 59444.25, 59380, 59400]]), "12-01 keeps its open 59,444.25 (was: 59,400 four times)");
    // the 5m live row [00:00 empty, 00:00:45] over the stream's 00:00 bar: the stream's open stays
    const first = answer(btc(T + 45, 59410.5), [[T, null], [T + 45, 59410.5, 59410.5, 59410.5, 59410.5, 0]]);
    const s00 = { time: T, open: 59444.25, high: 59460, low: 59400, close: 59420, volume: 0, ts: T, live: true };
    a.eq(json(keepAnswer([...held5(T - 600, T - 300), s00], parseCandles(first, "5m"), first, "5m", btc(T + 40, 59420)).slice(-1).map(b => [b.open, b.high, b.low, b.close])),
         json([[59444.25, 59460, 59400, 59410.5]]));
    // keepShown: the older held bars in front, the first carrying the close before it
    const ks = keepShown([{ time: "2026-11-27", open: 1, high: 1, low: 1, close: 1, volume: 1, ts: 1795737600 }, d29, d30], { regularMarketTime: T - 30, chartPreviousClose: 0.5 }, null,
                         parseCandles(r, "1d"), null, r, "1d");
    a.eq(json(times(ks.cs)), json(["2026-11-27", "2026-11-29", "2026-11-30", "2026-12-01"])); a.eq(ks.cs[0].prevClose, 0.5);
  });

  t.test("final audit A10 fix round 1: the other writers of the shared bar-cache records keep the held bars too: the Performance tab's tail of SYM|1d at 00:30 UTC (Yahoo's 11-30 empty, a restamped 12-01) and a compare line's tail of SYM|5m blanking 23:00-23:55 leave the record holding them (bar-store-model mergeRecord)", a => {
    // the record of BTC-USD|1d as the D chart wrote it at 23:59:30 UTC
    const rec = [];
    for(let i = 9; i >= 1; i--){ const ts = T - i * 86400; rec.push({ time: new Date(ts * 1000).toISOString().slice(0, 10), open: 59000 + i, high: 60000 + i, low: 58000 + i, close: 59500 + i, volume: 1e10, ts }); }
    const meta = btc(T - 30, rec[rec.length - 1].close);
    // the tail (period1 = the bar of overlap, 11-24) at 00:30: the 11-30 row empty, 12-01 carrying 11-30's open / high / low
    const tail = rec.slice(-7);
    const r = answer(btc(T + 1800, 59400), [...tail.slice(0, -1).map(b => [b.ts, b.open, b.high, b.low, b.close, b.volume]), [tail[6].ts, null],
                                            [T, tail[6].open, tail[6].high, tail[6].low, 59400, 1e9]]);
    const before = joinBars(rec, parseCandles(r, "1d"));
    a.eq(before.find(b => b.time === "2026-11-30"), undefined, "(as before: joinBars on Yahoo's answer drops 11-30)");
    const joined = joinBars(rec, keepAnswer(rec, parseCandles(r, "1d"), r, "1d", meta));
    a.eq(json(times(joined).slice(-3)), json(["2026-11-29", "2026-11-30", "2026-12-01"]), "11-30 stays");
    a.eq(json(joined[joined.length - 1]), json({ time: "2026-12-01", open: 59400, high: 59400, low: 59400, close: 59400, volume: 0, ts: T, live: true }), "12-01 not 11-30's extremes");
    const out = mergeRecord({ bars: rec, meta, events: null, dataAt: (T - 30) * 1000, fetchedAt: (T - 30) * 1000 },
                            { bars: joined, meta: r.meta, events: null, dataAt: (T + 1800) * 1000, fetchedAt: (T + 1800) * 1000 }, "1d", T + 1800);
    a.eq(json(times(out.bars).slice(-3)), json(["2026-11-29", "2026-11-30", "2026-12-01"]), "the record holds 11-30");
    // a compare line of BTC-USD 5m (the chart's own record): its full refresh at 00:05 blanking 23:00-23:55
    const held = held5(T - 7200, T - 300), rows = held.map(b => b.ts >= T - 3600 ? [b.ts, null] : [b.ts, b.open, b.high, b.low, b.close, b.volume]);
    rows.push([T, 59444.25, 59450, 59400, 59420, 2e6], [T + 300, 59420, 59425, 59370, 59380, 1e6]);
    const r5 = answer(btc(T + 330, 59380), rows);
    const lines = joinHistory(held, keepAnswer(held, parseCandles(r5, "5m"), r5, "5m", btc(T - 5, 59500))).bars;
    a.eq(lines.filter(b => b.time >= T - 3600 && b.time < T).length, 12, "23:00-23:55 stay in the compare line's bars"); a.eq(lines.length, held.length + 2);
  });

  t.test("final audit A10 fix round 1: CL=F M on the month's last evening with nothing held: the evening's row moved to December names November (`lack`, Yahoo sent no November row), which wholeBucket builds from November's daily bars (the settled days: C 82.40, the evening being Tuesday's there too); W and other evenings name nothing", a => {
    // recorded at 23:11 New York: September, October and the evening's row
    const mo = answer(cl(1796097813, 83.82), [[1788235200, 86.31, 106.75, 86.13, 90.42, 6890330], [1790827200, 90.4, 110.48, 86.86, 104.12, 5956917],
                                              [1796097813, 82.55, 83.98, 82.29, 83.82, 10968]]);
    const dm = parseCandles(mo, "1mo");
    a.eq(json(times(dm)), json(["2026-09-01", "2026-10-01", "2026-12-01"])); a.eq(dm[2].lack, "2026-11-01", "December's bar names November");
    a.ok(blankTimes(mo, "1mo").has("2026-11-01"), "and November stays blank: a held November is kept (keepHeld)");
    // the M answer of another evening (Wednesday's trade date, November's bucket): the item 18 fill as before, no lack
    const wed = answer(cl(NY(24, 18, 30), 83), [[1790827200, 90.4, 110.48, 86.86, 104.12, 5956917], [NY(24, 18, 30), 83, 83.1, 82.9, 83, 500]]);
    const dw = parseCandles(wed, "1mo");
    a.eq(json(times(dw)), json(["2026-10-01", "2026-11-01"])); a.eq(dw[1].partial, "2026-11-25"); a.eq(dw[1].lack, undefined);
    // November's daily bars at 23:11 (range=1mo): Oct 30, Nov 2 ... Nov 30 settled, the evening's row (Tuesday's)
    const days = [[NY(30, 0) - 31 * 86400, 104, 105, 103, 104.12, 1e5]];
    for(let d = 2; d <= 30; d++){ const t0 = NY(d, 0), wd = new Date(t0 * 1000 - 18000000).getUTCDay(); if(wd && wd < 6) days.push([t0, 100 - d, 102.75 - d, 99 - d, 100.5 - d, 2e5]); }
    days[days.length - 1] = [1796014800, 83.45, 84.85, 82.28, 82.4, 278075];
    days.push([1796097813, 82.55, 83.98, 82.29, 83.82, 10968]);
    const daily = parseCandles(answer(cl(1796097813, 83.82), days), "1d");
    a.eq(daily[daily.length - 1].time, "2026-12-01", "(the evening is Tuesday's in the daily bars too)");
    const nov = wholeBucket(daily, "2026-11-01", "1mo");
    a.eq(json([nov.time, nov.open, nov.high, nov.low, nov.close]), json(["2026-11-01", 98, 100.75, 72, 82.4]), "Nov 2's open, Nov 2's high, Nov 27's low, Monday's settled close");
    a.eq(nov.volume, daily.filter(b => b.time.startsWith("2026-11")).reduce((s, b) => s + b.volume, 0)); a.eq(nov.ts, NY(2, 0));
    a.eq(wholeBucket(daily, "2026-08-01", "1mo"), null, "no day of it: null");
    // W: Sunday's evening opens Monday's week; the week it left has its own row: nothing lacking
    const wsun = answer(cl(NY(29, 18, 30), 83.5), [[1795410000, 83.67, 86.6, 79.07, 83.08, 1288725], [NY(29, 18, 30), 83.45, 83.6, 83.4, 83.5, 900]]);
    a.eq(parseCandles(wsun, "1wk")[1].lack, undefined);
  });

  t.test("final audit A10 fix round 2: the month a future's evening row left rowless is not built from Yahoo's ONE-row evening shape of its daily answer (18:08: one 11-30 row holding the evening, Monday's settled row gone): the settled day is blank there, so lackBucket gives no bar (short) instead of a November without Monday (C 83.20, H 83.70); from the two-row shape (23:11) it is built whole", a => {
    // November's daily bars (range=1mo): Oct 30, Nov 2 ... Nov 27, and Monday 11-30 as Yahoo sent it at each moment
    const days = [[NY(30, 0) - 31 * 86400, 104, 105, 103, 104.12, 1e5]];
    for(let d = 2; d <= 27; d++){ const t0 = NY(d, 0), wd = new Date(t0 * 1000 - 18000000).getUTCDay(); if(wd && wd < 6) days.push([t0, 83 + (d % 3) * 0.1, 83.7, 82.6, 83 + (d % 5) * 0.05, 2e5]); }
    days[days.length - 1] = [NY(27, 0), 83.1, 83.5, 82.9, 83.2, 150000];                // Friday 11-27: C 83.20
    const at1808 = NY(30, 18, 8), at2311 = 1796097813;
    const shape1808 = answer(cl(at1808, 82.54), [...days, [1796014800, 82.55, 82.66, 82.5, 82.54, 60]]);
    const shape2311 = answer(cl(at2311, 83.82), [...days, [1796014800, 83.45, 84.85, 82.28, 82.4, 278075], [at2311, 82.55, 83.98, 82.29, 83.82, 10968]]);
    // what fix round 1 built at 18:08: November without Monday
    const wrong = wholeBucket(parseCandles(shape1808, "1d"), "2026-11-01", "1mo");
    a.eq(json([wrong.high, wrong.close]), json([83.7, 83.2]), "(fix round 1: H 83.70, C 83.20 = Friday's: Monday missing)");
    a.ok(blankTimes(shape1808, "1d").has("2026-11-30"), "the settled day is blank in the 18:08 shape");
    a.eq(json(lackBucket(shape1808, "2026-11-01", "1mo")), json({ bar: null, short: true }), "18:08: no bar, asked again later");
    const whole = lackBucket(shape2311, "2026-11-01", "1mo");
    a.eq(whole.short, false);
    a.eq(json([whole.bar.time, whole.bar.high, whole.bar.low, whole.bar.close]), json(["2026-11-01", 84.85, 82.28, 82.4]), "23:11: Monday's settled row in it (H 84.85, C 82.40)");
    a.eq(json(lackBucket(shape2311, "2026-08-01", "1mo")), json({ bar: null, short: false }), "no day of the bucket: null, not short");
    // a blank day of ANOTHER bucket does not make this one short (December's evening is Tuesday's: no blank day of December)
    a.eq(lackBucket(shape1808, "2026-12-01", "1mo").short, false);
  });

  t.test("final audit A10b: a month ending on a day that is not a trade date of the future (Sun 2027-01-31; Memorial Day, Mon 2027-05-31) is built whole from Friday's settlement on that evening: the calendar date Yahoo's evening row comes under is not blank on D when it is a weekend day or a US exchange holiday (no settled row is ever sent of it), so lackBucket is not `short` (was: no January bar all evening, its daily rows asked every 30 minutes); W / M keep the bucket blank (a held January stays); fix round 1: the evening BEFORE a holiday (Sun 2027-05-30) is the session of the day after it (Tue 06-01: May whole, never a Memorial Day bar)", a => {
    // EST / EDT wall clocks of 2027
    const ET = (m, d, h, mi = 0) => Date.UTC(2027, m - 1, d, h + 5, mi) / 1000, EDT = (m, d, h, mi = 0) => Date.UTC(2027, m - 1, d, h + 4, mi) / 1000;
    const fut = (at, price, summer) => ({ ...CL, gmtoffset: summer ? -14400 : -18000, timezone: summer ? "EDT" : "EST", regularMarketTime: at, regularMarketPrice: price,
                                          currentTradingPeriod: undefined });
    // Sunday 2027-01-31 18:30 New York (the evening of Monday 02-01's trade date): January's settled days (MLK day 01-18 none),
    // Friday 01-29 C 70.40, then the evening's row under Sunday's date
    const sunAt = ET(1, 31, 18, 30), rows = [];
    for(let d = 4; d <= 29; d++){ const wd = new Date(Date.UTC(2027, 0, d)).getUTCDay(); if(wd && wd < 6 && d !== 18) rows.push([ET(1, d, 0), 70 + (d % 3) * 0.1, 71, 69.5, 70 + (d % 5) * 0.1, 2e5]); }
    rows[rows.length - 1] = [ET(1, 29, 0), 70.2, 70.9, 69.9, 70.4, 150000];
    const sun = answer(fut(sunAt, 70.55), [...rows, [sunAt, 70.45, 70.6, 70.4, 70.55, 900]]);
    a.eq(json(eveningRow(sun)), json({ index: rows.length, day: "2027-02-01" }), "Sunday's evening row: Monday's trade date");
    a.eq(json(times(parseCandles(sun, "1d")).slice(-2)), json(["2027-01-29", "2027-02-01"]), "Friday settled, Monday forming");
    a.ok(!blankTimes(sun, "1d").has("2027-01-31"), "Sunday is not blank (no settled row of a Sunday exists)");
    const jan = lackBucket(sun, "2027-01-01", "1mo");
    a.eq(jan.short, false, "January is not short (was: short, so no bar until Yahoo's restamp)");
    a.eq(json([jan.bar.time, jan.bar.open, jan.bar.high, jan.bar.low, jan.bar.close]), json(["2027-01-01", 70.1, 71, 69.5, 70.4]), "January whole: Friday's settlement its close");
    // the M answer of that evening (November, December, the evening's row: no January row): February's bar names January,
    // and January stays blank on M (a held January is kept)
    const mo = answer(fut(sunAt, 70.55), [[Date.UTC(2026, 10, 1, 4) / 1000, 60, 66, 59, 64, 4e6], [Date.UTC(2026, 11, 1, 5) / 1000, 64, 68, 63, 67, 4e6], [sunAt, 70.45, 70.6, 70.4, 70.55, 900]]);
    const dm = parseCandles(mo, "1mo");
    a.eq(json(dm.map(b => [b.time, b.lack ?? null])), json([["2026-11-01", null], ["2026-12-01", null], ["2027-02-01", "2027-01-01"]]));
    a.ok(blankTimes(mo, "1mo").has("2027-01-01"), "January stays blank on M (no row of it in this answer)");
    const heldJan = { time: "2027-01-01", open: 70.1, high: 71, low: 69.5, close: 70.4, volume: 3.75e6, ts: ET(1, 4, 0) };
    a.eq(json(times(keepHeld([dm[1], heldJan], dm, blankTimes(mo, "1mo")))), json(["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]), "a held January stays");
    // Memorial Day (Mon 2027-05-31, a US exchange holiday: no settled row) at 18:30 New York: its evening row under 05-31
    const memAt = EDT(5, 31, 18, 30), mrows = [];
    for(let d = 3; d <= 28; d++){ const wd = new Date(Date.UTC(2027, 4, d)).getUTCDay(); if(wd && wd < 6) mrows.push([EDT(5, d, 0), 75, 76, 74, 75 + (d % 4) * 0.1, 2e5]); }
    mrows[mrows.length - 1] = [EDT(5, 28, 0), 75.1, 75.9, 74.8, 75.6, 160000];
    const mem = answer(fut(memAt, 75.7, true), [...mrows, [memAt, 75.65, 75.8, 75.6, 75.7, 700]]);
    a.eq(eveningRow(mem).day, "2027-06-01", "Memorial Day's evening: Tuesday's trade date");
    a.ok(!blankTimes(mem, "1d").has("2027-05-31"), "Memorial Day is not blank");
    const may = lackBucket(mem, "2027-05-01", "1mo");
    a.eq(json([may.short, may.bar && may.bar.close]), json([false, 75.6]), "May whole: Friday 05-28's settlement its close");
    // fix round 1: the evening BEFORE the holiday (Sun 2027-05-30 18:30) is Tuesday's session too (CME dates the holiday's
    // trading to the day after it): its row is never a bar of Memorial Day, nor May's bar on M
    const eveAt = EDT(5, 30, 18, 30), eve = answer(fut(eveAt, 81, true), [...mrows, [eveAt, 80, 82, 79.5, 81, 700]]);
    a.eq(eveningRow(eve).day, "2027-06-01", "Sunday's evening before Memorial Day: Tuesday's trade date (was: 2027-05-31, the holiday)");
    a.eq(json(parseCandles(eve, "1d").slice(-2).map(b => [b.time, b.close])), json([["2027-05-28", 75.6], ["2027-06-01", 81]]), "D: Friday settled, Tuesday forming");
    a.ok(!blankTimes(eve, "1d").has("2027-05-30") && !blankTimes(eve, "1d").has("2027-05-31"), "neither Sunday nor the holiday blank");
    const mayEve = lackBucket(eve, "2027-05-01", "1mo");
    a.eq(json([mayEve.short, mayEve.bar && [mayEve.bar.open, mayEve.bar.high, mayEve.bar.low, mayEve.bar.close]]), json([false, [75, 76, 74, 75.6]]),
         "May whole from Friday's settlement (was: O 75 H 82 L 74 C 81, the evening's prices)");
    const moEve = answer(fut(eveAt, 81, true), [[Date.UTC(2027, 2, 1, 5) / 1000, 60, 66, 59, 64, 4e6], [Date.UTC(2027, 3, 1, 4) / 1000, 64, 68, 63, 67, 4e6], [eveAt, 80, 82, 79.5, 81, 700]]);
    a.eq(json(parseCandles(moEve, "1mo").map(b => [b.time, b.close, b.lack ?? null])), json([["2027-03-01", 64, null], ["2027-04-01", 67, null], ["2027-06-01", 81, "2027-05-01"]]),
         "M: the evening's row is June's bar and names May (was: May's bar itself, C 81)");
    a.eq(quoteTradeDay(fut(eveAt, 81, true), eveAt, () => -14400), "2027-06-01", "its live price is Tuesday's (quoteTradeDay)");
    a.eq(quoteTradeDay(fut(ET(11, 24, 18, 30), 70), ET(11, 24, 18, 30), () => -18000), "2027-11-26", "the Wednesday before Thanksgiving: Friday's");
    // a weekday that IS a trade date stays blank in Yahoo's one-row shape (Mon 2026-11-30 at 18:08: the settled row gone)
    const at1808 = NY(30, 18, 8), one = answer(cl(at1808, 82.54), [[1795789800, 84.09, 86.6, 82.57, 83.08, 278075], [1796014800, 82.55, 82.66, 82.5, 82.54, 60]]);
    a.ok(blankTimes(one, "1d").has("2026-11-30"), "a weekday's settled row missing: blank (the held bar is kept, the month short)");
  });

  t.test("final audit A10b: laterHeld, the newer of two held copies of the same data (memory's, the bar cache's record): the later last period; of the same period (a D copy's forming day) the later quote, else the later last ts; the first on a tie", a => {
    const day = (time, ts) => ({ time, open: 1, high: 2, low: 0.5, close: 1.5, volume: 1, ts });
    const D30 = T - 86400;
    const mem = { bars: [day("2026-11-29", D30 - 86400), day("2026-11-30", D30)], meta: { regularMarketTime: D30 + 72000 } };     // left at 20:00 UTC
    const rec = { bars: [day("2026-11-29", D30 - 86400), day("2026-11-30", D30)], meta: { regularMarketTime: T - 30 } };          // kept to 23:59:30
    a.eq(laterHeld(mem, rec), rec, "the same last day: the later quote (was: a tie, memory's copy cut short at 20:00)");
    a.eq(laterHeld(rec, mem), rec, "either order");
    a.eq(laterHeld(mem, { ...rec, meta: { regularMarketTime: D30 + 72000 } }), mem, "an equal quote: the first");
    const later = { bars: [...rec.bars, day("2026-12-01", T)], meta: { regularMarketTime: T - 60 } };
    a.eq(laterHeld(rec, later), later, "a later last period wins whatever the quote time");
    a.eq(laterHeld(later, rec), later);
    const noMeta = [{ bars: [day("2026-11-30", D30)] }, { bars: [day("2026-11-30", D30 + 5)] }];
    a.eq(laterHeld(noMeta[0], noMeta[1]), noMeta[1], "no quote times: the later last ts");
    a.eq(laterHeld(null, rec), rec); a.eq(laterHeld(mem, null), mem); a.eq(laterHeld(null, null), null);
    a.eq(laterHeld({ bars: [] }, rec), rec, "a copy with no bars is none");
    // the loader's copies hold `candles`
    const c = x => ({ candles: x.bars, meta: x.meta });
    const cm = c(mem), cr = c(rec);
    a.eq(laterHeld(cm, cr, e => e.candles), cr);
    // 5m copies (intraday times): the later last bar
    const m5 = { bars: [{ time: T - 300, ts: T - 300 }], meta: { regularMarketTime: T + 600 } }, r5 = { bars: [{ time: T + 300, ts: T + 300 }], meta: { regularMarketTime: T + 330 } };
    a.eq(laterHeld(m5, r5), r5, "intraday: the later last bar, not the later quote");
  });
}
