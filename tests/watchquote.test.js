/* Item 13: the watchlist on the real quote feed, pure parts.
   - format.js quoteFigures with the held v7 quote: the newer of the chart meta and the quote gives
     the price, the quote's day gives the change (the header, the screenshot and the chart symbol's
     watchlist row all use it, so they agree);
   - watch-model.js: a row's figures from a quote (price, change, precision from priceHint, the
     extended-hours move, the delay), from a spark entry, which of two prices is newer, when a row
     repaints, the row's texts and its tooltip;
   - market.js sparkDueSymbols: the sparklines on first paint, every 5 minutes, and never again for
     a market closed since they were fetched;
   - quote-store.js: never an older copy over a newer one, Yahoo's placeholder pre/post fields,
     listeners by id, the pending marks;
   - fix round 1: spark-priced rows without a crumb (sparkTakesPrice, sparkUpdate, fallbackHint,
     tipQuote) and the store's carrier (quoteCarried);
   - fix round 2: quote-store.js quoteSpeaks / noteQuoteError (an old quote's time-bound figures
     while quotes are unavailable) and tipQuote on the chart symbol's row.
   The quotes are trimmed live /api/quote answers of Saturday 2026-11-21 (AAPL, GC=F, BTC-USD,
   EURUSD=X), with the after-hours fields of Friday's close session. */
import { quoteFigures, fmtPrice } from "../js/format.js";
import { quoteRow, rowExt, rowCells, rowPlan, sparkRow, sameRow, newerPrice, rowTip, sparkState,
         sparkTakesPrice, sparkUpdate, fallbackHint, tipQuote, QUOTE_RECENT_MS } from "../js/watch-model.js";
import { sparkDueSymbols, SPARK_MS, WATCH_MS, createSessionBook, watchCadence } from "../js/market.js";
import { storeQuotes, heldQuote, onQuotes, markPending, quotePending, clearQuotes, setQuoteCarrier, quoteCarried,
         quoteRouteDown, noteQuoteError, quotesDownAt, quoteSpeaks } from "../js/quote-store.js";
import { extInfo } from "../js/keystats-model.js";

export const Q = {
  AAPL: { symbol: "AAPL", quoteType: "EQUITY", marketState: "POST", regularMarketPrice: 342.56, regularMarketChange: -6.649994,
          regularMarketChangePercent: -1.9042965, regularMarketPreviousClose: 349.21, regularMarketTime: 1795208402, priceHint: 2,
          exchangeDataDelayedBy: 15, quoteSourceName: "Nasdaq Real Time Price", postMarketPrice: 344.87, postMarketChange: 2.3099976,
          postMarketChangePercent: 0.6743337, postMarketTime: 1795222798, regularMarketDayLow: 340.56, regularMarketDayHigh: 354.3,
          regularMarketVolume: 80450240, averageDailyVolume3Month: 42969748, shortName: "Apple Inc.", exchangeTimezoneName: "America/New_York" },
  GC: { symbol: "GC=F", quoteType: "FUTURE", marketState: "CLOSED", regularMarketPrice: 3515.4, regularMarketChange: -170.1001,
        regularMarketChangePercent: -4.6153874, regularMarketPreviousClose: 3685.5, regularMarketTime: 1795211997, priceHint: 2,
        exchangeDataDelayedBy: 10, quoteSourceName: "Delayed Quote", regularMarketDayLow: 3502.9, regularMarketDayHigh: 3638.1,
        regularMarketVolume: 323896, averageDailyVolume3Month: 169150, shortName: "Gold Dec 26", exchangeTimezoneName: "America/New_York" },
  BTC: { symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY", marketState: "REGULAR", regularMarketPrice: 59851.52, regularMarketChange: 456.46094,
         regularMarketChangePercent: 0.76851666, regularMarketPreviousClose: 58802.6, regularMarketTime: 1795276855, priceHint: 2,
         exchangeDataDelayedBy: 0, quoteSourceName: "CoinMarketCap", regularMarketDayLow: 55631.574, regularMarketDayHigh: 60619.184,
         regularMarketVolume: 73937838080, averageDailyVolume3Month: 29844118138, shortName: "Bitcoin USD", exchangeTimezoneName: "UTC" },
  EUR: { symbol: "EURUSD=X", quoteType: "CURRENCY", marketState: "CLOSED", regularMarketPrice: 1.097454, regularMarketChange: 0.00012052059,
         regularMarketChangePercent: 0.010976361, regularMarketPreviousClose: 1.0973334, regularMarketTime: 1795213786, priceHint: 4,
         exchangeDataDelayedBy: 0, quoteSourceName: "Delayed Quote", regularMarketDayLow: 1.0961307, regularMarketDayHigh: 1.100231,
         regularMarketVolume: 0, averageDailyVolume3Month: 0, shortName: "EUR/USD", exchangeTimezoneName: "Europe/London" },
};

export default function(t){
  t.test("item 13: quoteFigures takes the newer of the chart meta and the held quote; the change is the quote's day", a => {
    const meta = { symbol: "AAPL", regularMarketPrice: 342.1, regularMarketTime: 1795208000, priceHint: 2, previousClose: 349.21,
                   regularMarketChangePercent: -2.03, currentTradingPeriod: { regular: { start: 1795185000, end: 1795208400 } } };
    // the quote is newer: its own price and change
    let f = quoteFigures(meta, [], "1y", Q.AAPL);
    a.eq(f.price, 342.56); a.near(f.abs, -6.649994, 1e-9); a.near(f.pct, -1.9042965, 1e-9); a.eq(f.prec, 2); a.eq(f.at, 1795208402);
    // the meta is newer (a live tick between two quote polls): its price against the quote's base
    f = quoteFigures({ ...meta, regularMarketPrice: 343.0, regularMarketTime: 1795208500 }, [], "1y", Q.AAPL);
    a.eq(f.price, 343.0); a.near(f.abs, 343.0 - 349.21, 1e-5, "base = the quote's price less its change = the previous close");
    a.near(f.pct, (343.0 - 349.21) / 349.21 * 100, 1e-5); a.eq(f.at, 1795208500);
    // a tie goes to the quote
    a.eq(quoteFigures({ ...meta, regularMarketPrice: 342.5, regularMarketTime: 1795208402 }, [], "1y", Q.AAPL).price, 342.56);
    // a quote of an earlier trading day (before the meta's regular open): the meta alone, as before item 13
    const nextDay = { ...meta, regularMarketPrice: 345, regularMarketTime: 1795295000, currentTradingPeriod: { regular: { start: 1795271400, end: 1795294800 } },
                      previousClose: 342.56, regularMarketChangePercent: 0.7123 };
    f = quoteFigures(nextDay, [], "1y", Q.AAPL);
    a.eq(f.price, 345); a.near(f.pct, 0.7123, 1e-12, "the meta's own change"); a.near(f.abs, 345 - 342.56, 1e-9);
    // another symbol's quote (mid-load: the meta is still the previous symbol's) is never used
    a.eq(quoteFigures(meta, [], "1y", Q.GC).price, 342.1);
    a.eq(quoteFigures(meta, [], "1y", null).price, 342.1, "no quote: as before");
    // the deferred piece from #43: BTC-USD on 5m, the meta's percent is not the day's; the quote's is
    const btcMeta = { symbol: "BTC-USD", regularMarketPrice: 62162.1, regularMarketTime: 1795276800, previousClose: 62987.29,
                      regularMarketChangePercent: 0.091, currentTradingPeriod: { regular: { start: 1795219200, end: 1795305540 } } };
    const btcQ = { ...Q.BTC, regularMarketPrice: 62162.1, regularMarketChange: -825.19, regularMarketChangePercent: -1.31, regularMarketTime: 1795276830 };
    f = quoteFigures(btcMeta, [], "5d", btcQ);
    a.near(f.abs, -825.19, 1e-9); a.near(f.pct, -1.31, 1e-12, "the change and the percent agree (they did not: -825.19 (-0.01%))");
    // a quote without regularMarketChange: the previous close is its base
    const noChg = { ...Q.AAPL, regularMarketChange: undefined, regularMarketChangePercent: undefined };
    f = quoteFigures(meta, [], "1y", noChg);
    a.near(f.abs, 342.56 - 349.21, 1e-9); a.near(f.pct, (342.56 - 349.21) / 349.21 * 100, 1e-9);
    // EURUSD=X: Yahoo's priceHint 4 (the meta's, else the quote's)
    a.eq(quoteFigures({ symbol: "EURUSD=X", regularMarketPrice: 1.0973, regularMarketTime: 1795213000 }, [], "1y", Q.EUR).prec, 4);
  });

  t.test("item 13: quoteRow from live quotes: price, the quote's day change, priceHint, the AH move, the delay", a => {
    const r = quoteRow(Q.AAPL);
    a.eq(r.price, 342.56); a.near(r.chg, -1.9042965, 1e-9); a.eq(r.prec, 2); a.eq(r.priceAt, 1795208402); a.eq(r.name, "Apple Inc.");
    a.eq(r.delay, 0, "AAPL says 15 with a real-time source: no clock (api-routes.js delayMinutes)");
    a.eq(r.ext.label, "AH"); a.eq(r.ext.long, "After hours"); a.eq(r.ext.value, "+0.67%"); a.eq(r.ext.cls, "up");
    a.eq(quoteRow(Q.GC).delay, 10, "GC=F: Delayed Quote, 10 min");
    a.eq(quoteRow(Q.GC).ext, null, "no pre/post fields");
    a.eq(quoteRow(Q.EUR).prec, 4, "EURUSD=X at 4 decimals (precFor alone gave 2)");
    a.eq(rowCells(quoteRow(Q.EUR)).price, fmtPrice(1.097454, 4));
    a.eq(quoteRow(Q.BTC).ext, null, "crypto: no extended hours");
    a.eq(quoteRow({ symbol: "X" }), null, "no price: nothing");
    // closed: the AH line goes (extInfo: CLOSED shows none)
    a.eq(quoteRow({ ...Q.AAPL, marketState: "CLOSED" }).ext, null);
    // pre-market
    const pre = { ...Q.AAPL, marketState: "PRE", preMarketPrice: 341.9, preMarketChange: -0.66, preMarketChangePercent: -0.1927, preMarketTime: 1795262400 };
    const x = quoteRow(pre).ext;
    a.eq(x.label, "Pre"); a.eq(x.long, "Pre-market"); a.eq(x.value, "-0.19%"); a.eq(x.cls, "down");
    // an after-hours price older than the regular one is not shown (extInfo)
    a.eq(quoteRow({ ...Q.AAPL, postMarketTime: Q.AAPL.regularMarketTime - 60 }).ext, null);
  });

  t.test("item 13: rowExt computes the percent from the change when Yahoo sends none", a => {
    a.eq(rowExt({ session: "post", price: 102, change: 2, changePct: null }).value, "+2.00%");
    a.eq(rowExt({ session: "post", price: 100, change: null, changePct: null }), null);
    a.eq(rowExt(null), null);
    a.eq(rowExt(extInfo(Q.AAPL)).value, "+0.67%");
  });

  t.test("item 13: rowCells / rowPlan: no change text while unknown, the AH move and the clock diff on their own", a => {
    const d = { price: 10, chg: null, name: "" };
    const c = rowCells(d);
    a.eq(c.chg, ""); a.eq(c.cls, ""); a.eq(c.ext, null); a.eq(c.delay, 0);
    const shown = { price: c.price, chg: "", cls: "", name: "", value: 10, ext: "", delay: 0 };
    let p = rowPlan(shown, d);
    a.ok(!p.price && !p.chg && !p.cls && !p.ext && !p.delay && !p.flash, "nothing to write");
    const q = { ...quoteRow(Q.AAPL) };
    p = rowPlan(shown, q);
    a.ok(p.price && p.chg && p.cls && p.ext && !p.delay, "price, change, class and the AH move");
    a.eq(p.cells.ext.key, "AH +0.67%");
    p = rowPlan({ ...shown, ext: "AH +0.67%" }, q);
    a.ok(!p.ext, "the same move: not written again");
    p = rowPlan(shown, { ...q, delay: 10 });
    a.ok(p.delay); a.eq(p.cells.delay, 10);
    a.ok(sparkState({ closes: [1, 2], chg: null }, {}, 1).up, "an unknown change draws the line as up (not down)");
  });

  t.test("item 13: sameRow: a poll with the same figures paints nothing; the move, the clock, the precision count", a => {
    const base = { ...quoteRow(Q.AAPL), closes: [1, 2, 3], prev: 1, at: 100, src: "quote" };
    a.ok(sameRow(base, { ...base, closes: [1, 2, 3], priceAt: base.priceAt + 30 }), "a later time with the same figures: same");
    a.ok(!sameRow(base, { ...base, price: 342.57 }));
    a.ok(!sameRow(base, { ...base, ext: null }), "the AH move went");
    a.ok(!sameRow(base, { ...base, ext: { ...base.ext, value: "+0.70%" } }), "the AH move changed");
    a.ok(sameRow(base, { ...base, ext: { ...base.ext } }), "an equal move");
    a.ok(!sameRow(base, { ...base, delay: 10 }), "the clock");
    a.ok(!sameRow(base, { ...base, prec: 4 }), "the precision");
    a.ok(!sameRow(base, { ...base, closes: [1, 2, 4] }), "a close");
    a.ok(!sameRow(null, base));
  });

  t.test("item 13: newerPrice (Yahoo's times, never an older price over a newer one) and sparkRow", a => {
    a.ok(newerPrice(100, 100)); a.ok(newerPrice(100, 101)); a.ok(!newerPrice(101, 100));
    a.ok(newerPrice(null, 100), "nothing shown"); a.ok(newerPrice(100, null), "no time: taken");
    const s = sparkRow({ timestamp: [1, 2, 3], close: [10, null, 12], previousClose: 11, chartPreviousClose: 9 });
    a.eq(s.closes.join(), "10,12"); a.eq(s.prev, 11); a.eq(s.at, 3); a.eq(s.price, 12); a.near(s.chg, 1 / 11 * 100, 1e-12);
    const e = sparkRow({ timestamp: [], close: [], chartPreviousClose: 5 });
    a.eq(e.price, 5, "no closes: the previous close"); a.eq(e.chg, 0); a.eq(e.at, null);
    a.eq(sparkRow({ close: [] }).price, null);
    a.eq(sparkRow(null), null);
  });

  t.test("item 13: rowTip: name, day range, volume and relative volume, the AH trade, the delay, the price's source", a => {
    const d = quoteRow(Q.AAPL);
    const lines = rowTip("AAPL", d, Q.AAPL, ts => "16:59").split("\n");
    a.eq(lines[0], "AAPL · Apple Inc.");
    a.eq(lines[1], "Day range 340.56 – 354.30");
    a.eq(lines[2], "Volume 80.5M · 1.87× the 3-month average");
    a.eq(lines[3], "After hours 344.87 +2.31 (+0.67%) 16:59");
    a.eq(lines.length, 4, "a real-time source: no delay line");
    const g = rowTip("GC=F", quoteRow(Q.GC), Q.GC).split("\n");
    a.eq(g.at(-1), "Delayed 10 min (Delayed Quote)");
    a.eq(g[2], "Volume 323.9K · 1.91× the 3-month average");
    const e = rowTip("EURUSD=X", quoteRow(Q.EUR), Q.EUR).split("\n");
    a.eq(e.join("|"), "EURUSD=X · EUR/USD|Day range 1.0961 – 1.1002", "FX: no volume (0), 4 decimals");
    a.ok(rowTip("BTC-USD", quoteRow(Q.BTC), Q.BTC).includes("Volume (24 h) 73.9B"), "crypto: 24 h volume");
    a.eq(rowTip("ZZZ", null, null), "ZZZ", "nothing known: the symbol");
    a.eq(rowTip("SPY", { name: "SPDR", src: "spark" }, null), "SPY · SPDR\nPrice: last 5-minute close (quotes unavailable)");
  });

  t.test("item 13: sparkDueSymbols: first paint, every 5 minutes, a closed market's line once after its close, no-data symbols once", a => {
    const now = 1795280000000;
    const open = { state: "regular" }, closed = { state: "closed", since: now - 3600e3, until: now + 86400e3 };
    const at = new Map([["A", null], ["B", now - 60e3], ["C", now - SPARK_MS], ["D", now - 2 * 3600e3], ["E", now - 1800e3], ["F", now - SPARK_MS]]);
    const members = [{ sym: "A", session: open }, { sym: "B", session: open }, { sym: "C", session: open },
                     { sym: "D", session: closed }, { sym: "E", session: closed }, { sym: "F", session: { state: "unknown" } }];
    const due = sparkDueSymbols(members, now, { sparkAtOf: s => at.get(s), noDataOf: s => s === "F", streamPeriod: WATCH_MS.regular });
    a.eq(due.join(), "A,C,D", "A never fetched, C 5 min old, D fetched before its close; B fresh, E fetched after the close, F no data");
    // the tolerance (15% of the stream's period, at least 2 s) lets a line due a little later ride this poll
    const tol = sparkDueSymbols([{ sym: "B", session: open }], now, { sparkAtOf: () => now - SPARK_MS + 4000, streamPeriod: WATCH_MS.regular });
    a.eq(tol.join(), "B");
    a.eq(sparkDueSymbols([{ sym: "B", session: open }], now, { sparkAtOf: () => now - SPARK_MS + 6000, streamPeriod: WATCH_MS.regular }).length, 0);
    // a delayed feed: the close's last bars arrive later, so a line fetched within the delay is due again
    const late = sparkDueSymbols([{ sym: "G", session: closed }], now, { sparkAtOf: () => closed.since + 5 * 60e3, delayOf: () => 10 * 60e3 });
    a.eq(late.join(), "G");
  });

  t.test("item 13: a member known only from spark (regular hours) is in its pre / after-hours session while its recent quote says so", a => {
    const book = createSessionBook();
    const fri17 = 1795212000 * 1000;                                   // Fri 2026-11-20 17:00 New York, after the 16:00 close
    book.noteSpark("QTB", { start: 1795185000, end: 1795208400, timestamp: [1795208100] }, fri17 - 60000);
    a.eq(book.session("QTB", fri17).state, "closed", "the spark's regular session alone: closed after 16:00");
    book.noteQuote({ symbol: "QTB", quoteType: "EQUITY", exchangeTimezoneName: "America/New_York", marketState: "POST", regularMarketTime: 1795208402 }, fri17, fri17);
    const s = book.session("QTB", fri17);
    a.eq(s.state, "post", "the quote's POST"); a.eq(s.fromMarketState, true);
    a.eq(watchCadence(s, { now: fri17 }), WATCH_MS.extended, "polled every 60 s, not every 5 min");
    a.eq(book.session("QTB", fri17 + 16 * 60000).state, "closed", "a POST 16 min old no longer counts");
    book.noteQuote({ symbol: "QTB", marketState: "POSTPOST", regularMarketTime: 1795208402 }, fri17 + 3 * 3600e3, fri17 + 3 * 3600e3);
    a.eq(book.session("QTB", fri17 + 3 * 3600e3).state, "closed", "POSTPOST (after 20:00): closed");
    book.noteQuote({ symbol: "QTB", marketState: "REGULAR", regularMarketTime: 1795208402 }, fri17 + 4 * 3600e3, fri17 + 4 * 3600e3);
    a.eq(book.session("QTB", fri17 + 4 * 3600e3).state, "closed", "only PRE / POST lift a closed exchange session");
    // a symbol charted (its meta's periods include post): unchanged
    const b2 = createSessionBook();
    b2.noteMeta("QTC", { instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York", regularMarketTime: 1795208402,
      currentTradingPeriod: { pre: { start: 1795165200, end: 1795185000 }, regular: { start: 1795185000, end: 1795208400 }, post: { start: 1795208400, end: 1795222800 } } }, fri17);
    a.eq(b2.session("QTC", fri17).state, "post"); a.ok(!b2.session("QTC", fri17).fromMarketState, "from its own periods");
  });

  t.test("item 13: quote-store: newest copy kept, placeholder post fields keep the move, listeners by id, pending marks", a => {
    clearQuotes();
    const heard = [];
    const off = onQuotes(keys => heard.push(keys.join()), "test");
    a.eq(storeQuotes([Q.AAPL, Q.GC], 1000, 1000).join(), "AAPL,GC=F");
    a.eq(heldQuote("aapl").q.regularMarketPrice, 342.56, "case-insensitive");
    a.eq(storeQuotes([{ ...Q.AAPL, regularMarketPrice: 1 }], 2000, 500).length, 0, "an older fetch is not kept");
    a.eq(storeQuotes([{ ...Q.AAPL, regularMarketPrice: 2 }], 3000, null).length, 0, "a stale copy counts as old");
    a.eq(heldQuote("AAPL").q.regularMarketPrice, 342.56);
    // Yahoo's placeholder copy after the close (post price = close, change 0) keeps the held move
    storeQuotes([{ ...Q.AAPL, postMarketPrice: Q.AAPL.regularMarketPrice, postMarketChange: 0, postMarketChangePercent: 0,
                   postMarketTime: Q.AAPL.postMarketTime + 5 }], 4000, 4000);
    a.eq(heldQuote("AAPL").q.postMarketPrice, 344.87);
    a.eq(heard.join("|"), "AAPL,GC=F|AAPL");
    onQuotes(keys => heard.push("again " + keys.join()), "test");      // the same id replaces it
    storeQuotes([Q.BTC], 5000, 5000);
    a.eq(heard.at(-1), "again BTC-USD"); a.eq(heard.length, 3);
    off();                                                               // the replaced listener's off removes nothing
    storeQuotes([Q.EUR], 6000, 6000); a.eq(heard.length, 4);
    const done = markPending(["AAPL", "aapl", "GC=F"]), done2 = markPending(["GC=F"]);
    a.ok(quotePending("AAPL") && quotePending("gc=f"));
    done(); done();
    a.ok(!quotePending("AAPL"), "settled (twice is once)"); a.ok(quotePending("GC=F"), "another request still carries it");
    done2(); a.ok(!quotePending("GC=F"));
    onQuotes(() => {}, "test")(); clearQuotes();
  });

  /* ---- fix round 1 ---- */
  t.test("item 13 fix round 1: sparkTakesPrice: without quotes a row that stopped being the chart symbol takes the next spark close not older than its price", a => {
    const qt = 1795283980;                                   // the chart's last price, Yahoo's time (s)
    const chartRow = { price: 60123.45, chg: 1.2, priceAt: qt, src: "chart" };
    const newer = { at: qt + 20, price: 60250.5 }, older = { at: qt - 600, price: 60001 };
    a.ok(sparkTakesPrice(null, older), "no row yet"); a.ok(sparkTakesPrice({ price: null }, older), "no price yet");
    a.ok(sparkTakesPrice({ price: 1, src: "spark" }, older), "a spark price follows every spark answer");
    a.ok(!sparkTakesPrice(chartRow, newer), "quotes available: a quote replaces it (applyQuote), never a spark close");
    a.ok(!sparkTakesPrice(chartRow, newer, { pricing: true, chart: true }), "still the chart symbol: the header's figures");
    // the bug: the row kept the chart's price for good once another symbol was charted
    a.ok(sparkTakesPrice(chartRow, newer, { pricing: true }), "its last bar is later");
    a.ok(sparkTakesPrice(chartRow, older, { pricing: true, fetched: qt * 1000 + 30000 }), "fetched after the chart's price");
    a.ok(!sparkTakesPrice(chartRow, older, { pricing: true, fetched: qt * 1000 - 30000 }), "a spark older by both measures waits (never a rewind)");
    a.ok(!sparkTakesPrice(chartRow, older, { pricing: true, fetched: null }), "a stale copy (no fetch time) and an older bar: waits");
    a.ok(sparkTakesPrice({ ...chartRow, src: "quote" }, newer, { pricing: true }), "a quote's price, the crumb lost: the same rule");
    a.ok(sparkTakesPrice({ ...chartRow, priceAt: null }, older, { pricing: true }), "a price of unknown time: taken");
  });

  t.test("item 13 fix round 1: sparkUpdate keeps the last priceHint known (else fallbackHint) and an old quote's AH move only while it is recent; tipQuote", a => {
    const now = 1795284000000;
    const sp = sparkRow({ timestamp: [1795283700, 1795284000], close: [1.0971, 1.09754], previousClose: 1.0973 });
    // never quoted, never charted (crumbless from the start): the symbol's usual decimals
    let r = sparkUpdate(null, sp, { pricing: true, hint: fallbackHint("EURUSD=X"), now });
    a.eq(r.price, 1.09754); a.eq(r.src, "spark"); a.eq(r.prec, 4, "EURUSD=X: 4 decimals, not precFor's 2");
    a.eq(rowCells(r).price, fmtPrice(1.09754, 4));
    a.eq(sparkUpdate(null, sp, { pricing: true, hint: null, now }).prec, 2, "no hint: precFor");
    a.eq(fallbackHint("JPY=X"), 4); a.eq(fallbackHint("^TNX"), 4); a.eq(fallbackHint("^irx"), 4); a.eq(fallbackHint("^FVX"), 4);
    a.eq(fallbackHint("^TYX"), null, "Yahoo's priceHint for ^TYX is 2"); a.eq(fallbackHint("^VIX"), null);
    a.eq(fallbackHint("AAPL"), null); a.eq(fallbackHint("BTC-USD"), null); a.eq(fallbackHint("GC=F"), null); a.eq(fallbackHint(null), null);
    // a quote held from before the crumb was lost: its priceHint, and its AH move while it is recent
    const q = quoteRow(Q.AAPL), cur = { ...q, src: "quote", closes: [1, 2], prev: 1, at: 1 };
    const aapl = sparkRow({ timestamp: [1795208100, 1795208400], close: [342.4, 342.5], previousClose: 349.21 });
    const held = { q: { ...Q.AAPL, priceHint: 3 }, at: now - 60000 };
    r = sparkUpdate(cur, aapl, { pricing: true, held, now, fetched: now, hint: null });
    a.eq(r.price, 342.5); a.eq(r.src, "spark"); a.eq(r.priceAt, null); a.eq(r.prec, 3, "the held quote's priceHint");
    a.eq(r.ext && r.ext.value, "+0.67%", "a minute-old quote's move is kept"); a.eq(r.delay, q.delay); a.eq(r.name, "Apple Inc.");
    r = sparkUpdate(cur, aapl, { pricing: true, held: { ...held, at: now - QUOTE_RECENT_MS }, now, fetched: now });
    a.eq(r.ext, null, "15 min old: no AH move beside a regular-session spark price");
    a.eq(sparkUpdate(cur, aapl, { pricing: true, held: null, now, fetched: now }).ext, null, "no quote held");
    a.eq(sparkUpdate({ ...cur, prec: 4 }, aapl, { pricing: true, held: null, now, fetched: now }).prec, 4, "no quote: the row's own precision (a chart's)");
    // not taken (quotes available): only the sparkline moves; the price, its move and precision stay
    r = sparkUpdate(cur, aapl, { pricing: false, held: { ...held, at: now - QUOTE_RECENT_MS }, now });
    a.eq(r.price, q.price); a.eq(r.src, "quote"); a.ok(!!r.ext, "kept"); a.eq(r.closes.join(), "342.4,342.5"); a.eq(r.at, 1795208400);
    // the tooltip's quote
    const d = { src: "spark" };
    a.eq(tipQuote(d, held, now), held.q, "recent: its figures");
    a.eq(tipQuote(d, { ...held, at: now - QUOTE_RECENT_MS }, now), null, "old, beside a spark price: none");
    a.eq(tipQuote({ src: "quote" }, { ...held, at: now - QUOTE_RECENT_MS }, now), held.q, "beside its own price: kept");
    a.eq(tipQuote(d, null, now), null);
    a.eq(rowTip("GC=F", { name: "Gold", src: "spark", delay: 10 }, null), "GC=F · Gold\nDelayed 10 min\nPrice: last 5-minute close (quotes unavailable)",
         "the row's clock is explained without a quote");
  });

  t.test("item 13 fix round 1: quote-store carrier: quoteCarried asks the registered carrier; none, a throwing one, cleared", a => {
    clearQuotes();
    a.eq(quoteCarried("AAPL", 1), false, "none registered");
    const asked = [];
    setQuoteCarrier((sym, now) => { asked.push(`${sym}@${now}`); return sym === "AAPL"; });
    a.eq(quoteCarried("AAPL", 5), true); a.eq(quoteCarried("MSFT", 6), false); a.eq(asked.join(), "AAPL@5,MSFT@6");
    setQuoteCarrier(() => { throw new Error("x"); });
    a.eq(quoteCarried("AAPL", 7), false, "a carrier that throws carries nothing");
    setQuoteCarrier(() => true); clearQuotes();
    a.eq(quoteCarried("AAPL", 8), false, "cleared with the store");
  });

  t.test("item 13 fix round 2: quoteSpeaks: an old quote's time-bound figures speak while quotes can be had, else only while recent or fetched after they went away; tipQuote on the chart symbol's row", a => {
    clearQuotes();
    const now = 1795284000000, held = { q: Q.AAPL, at: now - 16 * 60000 };
    a.eq(quotesDownAt(), null);
    a.eq(quoteSpeaks(held, now), true, "never reported unavailable: any age (a closed market's, manual polling)");
    a.eq(quoteSpeaks(null, now), false, "no quote");
    // which errors say quotes are unavailable
    a.eq(quoteRouteDown({ status: 503 }), true); a.eq(quoteRouteDown({ status: 404 }), true);
    a.eq(quoteRouteDown({ status: 500 }), false, "a server error is the feed down, not 'no quotes'");
    a.eq(quoteRouteDown(new TypeError("Failed to fetch")), false); a.eq(quoteRouteDown(null), false);
    a.eq(noteQuoteError({ status: 502 }, now - 60000), false); a.eq(quotesDownAt(), null);
    a.eq(noteQuoteError({ status: 503 }, now - 15 * 60000), true); a.eq(quotesDownAt(), now - 15 * 60000);
    a.eq(quoteSpeaks(held, now), false, "fetched before quotes went away, 16 min old: silent");
    a.eq(quoteSpeaks({ ...held, at: now - QUOTE_RECENT_MS + 1 }, now, now), true, "recent: still speaks");
    a.eq(quoteSpeaks({ ...held, at: now - QUOTE_RECENT_MS }, now, now), false, "15 min: silent (as beside a spark price)");
    a.eq(quoteSpeaks({ ...held, at: now - 15 * 60000 }, now), true, "fetched at the report: after it");
    a.eq(quoteSpeaks({ ...held, at: now - 60 * 60000 }, now, null), true, "the down time passed in: none");
    noteQuoteError({ status: 404 }, now - 10 * 60000);
    a.eq(quoteSpeaks({ ...held, at: now - 12 * 60000 }, now), true, "a later report: a 12-min-old quote is still recent");
    a.eq(quoteSpeaks({ ...held, at: now - 20 * 60000 }, now), false);
    // tipQuote: a spark row keeps its own rule; any other row (the chart symbol's) follows `speaks`
    a.eq(tipQuote({ src: "chart" }, held, now, false), null, "the chart symbol's row: an old quote's figures dropped");
    a.eq(tipQuote({ src: "chart" }, held, now, true), Q.AAPL);
    a.eq(tipQuote({ src: "chart" }, held, now), Q.AAPL, "speaks by default");
    a.eq(tipQuote({ src: "spark" }, held, now, true), null, "beside a spark price: by its age alone");
    a.eq(tipQuote({ src: "spark" }, { ...held, at: now - 60000 }, now, false), Q.AAPL);
    clearQuotes(); a.eq(quotesDownAt(), null, "cleared with the store");
  });
}
