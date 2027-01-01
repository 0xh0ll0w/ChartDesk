/* Item 26: the Coinbase stream's pure rules (js/stream-model.js), the alerts' "stream" source (js/alerts-model.js
   pickSource) and the feed pill's words (js/staleness.js feedView). Every clock is fixed; the messages are the shapes
   Coinbase's documentation gives and one live connection sent on 2026-11-26 (copied below as they came). The socket
   itself is driven through the real loader with a fake socket in tests/hotpath-dom.test.js. */
import { COINBASE_WS, TICK_MIN_MS, RETRY_STEPS, HOLD_MS, STREAM_POLL_MS, productFor, subscribeMessage, isoSeconds, parseMessage,
         outOfOrder, tickSlot, foldTicks, holdTicks, heldOver, overlayBar, settleClosed, barEnd, createTickGate, reconnectDelay, streamWant, streamLine } from "../js/stream-model.js";
import { mergeLive, sameLiveTick, parseCandles } from "../js/candles.js";
import { formingFrom } from "../js/bar-store-model.js";
import { pickSource } from "../js/alerts-model.js";
import { createFeedHealth, feedView } from "../js/staleness.js";
import { normPrefs, PREF_DEFAULTS, changedPrefs } from "../js/prefs.js";
import { defaultDoc, normalizeDoc, stateFromDoc } from "../js/userdata.js";

const json = JSON.stringify;
const CRYPTO = { symbol: "BTC-USD", instrumentType: "CRYPTOCURRENCY", exchangeTimezoneName: "UTC", gmtoffset: 0 };
const U = (h, mi, s = 0, d = 26) => Date.UTC(2026, 10, d, h, mi, s) / 1000;
/* what Coinbase sent for BTC-USD and for a pair it does not list (2026-11-27 00:48 UTC) */
const LIVE_TICK = '{"type":"ticker","sequence":140361454295,"product_id":"BTC-USD","price":"60603.53","open_24h":"60433.79","volume_24h":"5358.03762561","low_24h":"59842.43","high_24h":"61042.12","volume_30d":"328221.95223216","best_bid":"60603.52","best_bid_size":"0.02513183","best_ask":"60603.53","best_ask_size":"0.00215581","side":"buy","time":"2026-11-27T00:48:05.326096Z","trade_id":1148756210,"last_size":"0.00024130"}';
const LIVE_BEAT = '{"type":"heartbeat","last_trade_id":1148756221,"product_id":"BTC-USD","sequence":140361454535,"time":"2026-11-27T00:48:06.000000Z"}';
const LIVE_SUBS = '{"type":"subscriptions","channels":[{"name":"ticker","product_ids":["BTC-USD"],"account_ids":null},{"name":"heartbeat","product_ids":["BTC-USD"],"account_ids":null}]}';
const LIVE_UNLISTED = '{"type":"error","message":"Failed to subscribe","reason":"UNI7083-USD is not a valid product"}';
/** A 5-minute bar of BTC-USD as parseCandles makes it (UTC: time = ts). */
const B5 = (ts, o, h, l, c, v = 500, extra = {}) => ({ time: ts, open: o, high: h, low: l, close: c, volume: v, ts, ...extra });

export default function(t){
  t.test("item 26: the feed and the one message: Coinbase's public market-data host, ticker + heartbeat for the chart's pair", a => {
    a.eq(COINBASE_WS, "wss://ws-feed.exchange.coinbase.com");
    a.eq(json(subscribeMessage("BTC-USD")), '{"type":"subscribe","product_ids":["BTC-USD"],"channels":["ticker","heartbeat"]}');
    a.eq(TICK_MIN_MS, 250, "4 repaints a second at most");
  });

  t.test("item 26: productFor: a crypto pair of the meta on screen, with a quote currency Coinbase trades in; Coinbase's own answer decides the rest", a => {
    a.eq(productFor("BTC-USD", CRYPTO), "BTC-USD");
    a.eq(productFor("eth-usd", { ...CRYPTO, symbol: "ETH-USD" }), "ETH-USD", "upper case");
    a.eq(productFor("SOL-EUR", { ...CRYPTO, symbol: "SOL-EUR" }), "SOL-EUR");
    a.eq(productFor("UNI7083-USD", { ...CRYPTO, symbol: "UNI7083-USD" }), "UNI7083-USD", "Yahoo's numbered ids are asked; Coinbase answers 'not a valid product'");
    a.eq(productFor("BTC-JPY", { ...CRYPTO, symbol: "BTC-JPY" }), null, "no JPY pairs on Coinbase");
    a.eq(productFor("BTC-USD", { ...CRYPTO, symbol: "ETH-USD" }), null, "another symbol's meta (a load in flight)");
    for(const [sym, type] of [["AAPL", "EQUITY"], ["SPY", "ETF"], ["^GSPC", "INDEX"], ["GC=F", "FUTURE"], ["EURUSD=X", "CURRENCY"], ["BRK-B", "EQUITY"]])
      a.eq(productFor(sym, { symbol: sym, instrumentType: type }), null, sym);
    a.eq(productFor("BTC-USD", null), null, "no meta");
    a.eq(productFor("BTC-USD/ETH-USD", { ...CRYPTO, symbol: "BTC-USD/ETH-USD" }), null, "a ratio");
  });

  t.test("item 26: parseMessage reads what Coinbase sends: ticks (price, the trade's own time to the microsecond, sequence), heartbeats, the subscription, an unlisted pair, other errors; junk is ignored", a => {
    const tk = parseMessage(LIVE_TICK);
    a.eq(tk.kind, "tick"); a.eq(tk.product, "BTC-USD"); a.eq(tk.price, 60603.53); a.eq(tk.seq, 140361454295);
    a.near(tk.ts, Date.UTC(2026, 10, 27, 0, 48, 5) / 1000 + 0.326096, 1e-6, "microseconds kept");
    a.near(isoSeconds("2026-11-27T00:48:06Z"), Date.UTC(2026, 10, 27, 0, 48, 6) / 1000, 1e-9); a.ok(Number.isNaN(isoSeconds("yesterday")));
    a.eq(json(parseMessage(LIVE_BEAT)), json({ kind: "heartbeat", product: "BTC-USD", ts: Date.UTC(2026, 10, 27, 0, 48, 6) / 1000 }));
    a.eq(json(parseMessage(LIVE_SUBS)), json({ kind: "subscribed", products: ["BTC-USD"] }));
    a.eq(json(parseMessage('{"type":"subscriptions","channels":[]}')), json({ kind: "subscribed", products: [] }), "what follows the unlisted error");
    a.eq(json(parseMessage(LIVE_UNLISTED)), json({ kind: "unlisted", product: "UNI7083-USD", reason: "UNI7083-USD is not a valid product" }));
    a.eq(json(parseMessage('{"type":"error","message":"slow consumer","reason":"ErrSlowConsume"}')), json({ kind: "error", message: "slow consumer", reason: "ErrSlowConsume" }));
    a.eq(parseMessage("not json").kind, "bad"); a.eq(parseMessage(null).kind, "bad"); a.eq(parseMessage("[1]").kind, "other");
    a.eq(parseMessage('{"type":"ticker","product_id":"BTC-USD","price":"0","time":"2026-11-27T00:48:05Z"}').kind, "bad", "no price");
    a.eq(parseMessage('{"type":"ticker","product_id":"BTC-USD","price":"60000","time":"later"}').kind, "bad", "no time");
    a.eq(parseMessage('{"type":"status"}').kind, "other", "a new message type: ignored");
    a.eq([outOfOrder(5, 6), outOfOrder(6, 6), outOfOrder(7, 6), outOfOrder(null, 6), outOfOrder(5, null)].join(), "true,true,false,false,false");
    const nowMs = Date.UTC(2026, 10, 27, 0, 48, 5);
    const tickAt = iso => parseMessage(JSON.stringify({ type: "ticker", product_id: "BTC-USD", price: "60000", time: iso }), nowMs);
    a.eq(tickAt("2026-11-27T01:48:05Z").kind, "bad", "an hour in the future: rejected");
    a.eq(tickAt("2026-11-27T00:52:05Z").kind, "tick", "four minutes ahead (clock skew): taken");
    a.eq(tickAt("2026-11-27T00:53:06Z").kind, "bad", "over five minutes ahead: rejected");
  });

  t.test("item 26: tickSlot puts a trade on the interval's grid as Yahoo's live row is: the forming bar while it lasts, the grid's next bar after it (a quiet spell skips bars); D/W/M by the UTC day, Monday, the 1st", a => {
    const last = B5(U(15, 0), 60000, 60050, 59950, 60010);
    a.eq(json(tickSlot(last, U(15, 0, 0) + 0.1, "5m", CRYPTO)), json({ time: U(15, 0), ts: U(15, 0), same: true }), "the bar's first second");
    a.eq(json(tickSlot(last, U(15, 4, 59) + 0.999, "5m", CRYPTO)), json({ time: U(15, 0), ts: U(15, 0), same: true }), "its last moment");
    a.eq(json(tickSlot(last, U(15, 5, 0), "5m", CRYPTO)), json({ time: U(15, 5), ts: U(15, 5), same: false }), "on the boundary: the next bar");
    a.eq(json(tickSlot(last, U(15, 17, 30), "5m", CRYPTO)), json({ time: U(15, 15), ts: U(15, 15), same: false }), "after a quiet spell: the grid's bar, 15:05 and 15:10 left empty");
    a.eq(tickSlot(last, U(14, 59, 59), "5m", CRYPTO), null, "before the forming bar: dropped");
    a.eq(json(tickSlot(B5(U(15, 0), 1, 1, 1, 1), U(15, 59, 30), "60m", CRYPTO)), json({ time: U(15, 0), ts: U(15, 0), same: true }), "1h");
    a.eq(json(tickSlot(B5(U(15, 0), 1, 1, 1, 1), U(16, 0, 1), "60m", CRYPTO)).includes(`"time":${U(16, 0)}`), true);
    a.eq(json(tickSlot(B5(U(15, 0), 1, 1, 1, 1), U(15, 1, 0), "1m", CRYPTO)), json({ time: U(15, 1), ts: U(15, 1), same: false }), "1m");
    const day = { time: "2026-11-26", ts: U(0, 0), open: 1, high: 1, low: 1, close: 1 };
    a.eq(json(tickSlot(day, U(23, 59, 59) + 0.9, "1d", CRYPTO)), json({ time: "2026-11-26", ts: U(0, 0), same: true }));
    a.eq(json(tickSlot(day, U(0, 0, 0, 27) + 0.2, "1d", CRYPTO)), json({ time: "2026-11-27", ts: U(0, 0, 0, 27), same: false }), "midnight UTC opens the next day");
    a.eq(tickSlot(day, U(23, 0, 0, 25), "1d", CRYPTO), null);
    const wk = { time: "2026-11-23", ts: U(0, 0, 0, 23), open: 1, high: 1, low: 1, close: 1 };
    a.eq(tickSlot(wk, U(23, 59, 0, 29), "1wk", CRYPTO).same, true, "Sunday is the week's last day");
    a.eq(json(tickSlot(wk, U(0, 0, 1, 30), "1wk", CRYPTO)), json({ time: "2026-11-30", ts: U(0, 0, 0, 30), same: false }), "Monday the next week");
    const mo = { time: "2026-11-01", ts: U(0, 0, 0, 1), open: 1, high: 1, low: 1, close: 1 };
    a.eq(tickSlot(mo, U(12, 0, 0, 30), "1mo", CRYPTO).same, true);
    a.eq(tickSlot(mo, Date.UTC(2026, 11, 1, 0, 0, 5) / 1000, "1mo", CRYPTO).time, "2026-12-01");
    a.eq(tickSlot(null, U(15, 0), "5m", CRYPTO), null); a.eq(tickSlot(last, NaN, "5m", CRYPTO), null); a.eq(tickSlot(last, U(15, 1), "3m", CRYPTO), null, "an interval Yahoo does not serve");
  });

  t.test("item 26: foldTicks + mergeLive: the forming bar widens and takes the last price with its open and Yahoo's volume kept; a trade past its end opens the next bar with no volume; older trades are dropped", a => {
    const cs = [B5(U(14, 55), 59900, 60000, 59890, 59990, 800), B5(U(15, 0), 60000, 60050, 59950, 60010, 500)];
    const tk = (s, price) => ({ price, ts: U(15, 0) + s, at: 0 });
    let r = foldTicks(cs[1], [tk(10, 60020), tk(10.2, 60080), tk(10.4, 59940), tk(10.6, 60030)], "5m", CRYPTO);
    a.eq(json(r.bars), json([{ time: U(15, 0), open: 60020, high: 60080, low: 59940, close: 60030, volume: 0, ts: U(15, 0), live: true }]), "one live bar of the four trades");
    a.eq(r.last.price, 60030);
    const applied = mergeLive(cs, r.bars);
    a.eq(json(cs[1]), json(B5(U(15, 0), 60000, 60080, 59940, 60030, 500)), "open 60000 and volume 500 kept (Yahoo's), the range widened, the close the last trade");
    a.eq(applied.length, 1); a.eq(cs.length, 2);
    // the boundary within one buffer: the rest of the bar, then the next one opened and widened
    r = foldTicks(cs[1], [tk(299, 60040), tk(300.1, 60060), tk(301, 60100), tk(302, 60055), tk(290, 1)], "5m", CRYPTO);
    a.eq(json(r.bars.map(b => [b.time, b.open, b.high, b.low, b.close, b.volume])), json([[U(15, 0), 60040, 60040, 60040, 60040, 0], [U(15, 5), 60060, 60100, 60055, 60055, 0]]),
         "two bars; the late 15:04:50 trade after the 15:05 one is dropped");
    a.eq(r.last.price, 60055, "the last trade placed, not the dropped one");
    mergeLive(cs, r.bars);
    a.eq(cs.length, 3); a.eq(json(cs[2]), json({ time: U(15, 5), open: 60060, high: 60100, low: 60055, close: 60055, volume: 0, ts: U(15, 5), live: true }), "a bar of the stream alone: no volume");
    a.eq(cs[1].volume, 500, "the bar before keeps Yahoo's volume"); a.eq(cs[1].close, 60040);
    // nothing new to place
    a.eq(foldTicks(cs[2], [tk(-5, 1)], "5m", CRYPTO).bars.length, 0); a.eq(foldTicks(cs[2], [], "5m", CRYPTO).last, null);
    a.eq(foldTicks(cs[2], [{ price: NaN, ts: U(15, 6) }, { price: -1, ts: U(15, 6) }], "5m", CRYPTO).bars.length, 0, "no price, no bar");
    // daily: today's bar takes the trades, Yahoo's volume kept
    const d = [{ time: "2026-11-26", ts: U(0, 0), open: 60500, high: 61000, low: 59800, close: 60010, volume: 12345 }];
    mergeLive(d, foldTicks(d[0], [{ price: 61200, ts: U(15, 1) }], "1d", CRYPTO).bars);
    a.eq(json([d[0].open, d[0].high, d[0].low, d[0].close, d[0].volume]), json([60500, 61200, 59800, 61200, 12345]));
  });

  t.test("item 26: a Yahoo answer older than the stream's trade: its bar replaces the forming one, then the held range and price go back on top (open and volume Yahoo's); a newer answer, another view or an old hold: Yahoo's stands", a => {
    const id = "BTC-USD|5m|0", cs = [B5(U(15, 0), 60000, 60050, 59950, 60010, 500)];
    const t1 = { price: 60120, ts: U(15, 3, 20) + 0.4, at: 5000 };
    const f1 = foldTicks(cs[0], [{ price: 60090, ts: U(15, 3) }, t1], "5m", CRYPTO);
    mergeLive(cs, f1.bars);
    let held = holdTicks(null, id, f1.bars, f1.last);
    a.eq(json(held), json({ id, time: U(15, 0), high: 60120, low: 60090, price: 60120, ts: t1.ts, at: 5000 }));
    // Yahoo's 15:00 row 13 s behind: its own range, a close the stream has passed, volume 640
    const yahoo = [B5(U(15, 0), 59995, 60100, 59940, 60070, 640)];
    const yTs = U(15, 3, 7);
    a.ok(!sameLiveTick(cs, yahoo, { regularMarketTime: Math.floor(t1.ts) }, { regularMarketTime: yTs }), "never 'nothing new' while the stream is ahead");
    const h = heldOver(held, id, yTs, 6000);
    a.ok(h === held, "the stream's trade is newer");
    mergeLive(cs, yahoo);
    a.eq(cs[0].close, 60070, "Yahoo's row replaced the bar");
    mergeLive(cs, [overlayBar(cs[0], h)]);
    a.eq(json([cs[0].open, cs[0].high, cs[0].low, cs[0].close, cs[0].volume]), json([59995, 60120, 59940, 60120, 640]), "Yahoo's open and volume, the stream's high and close");
    a.eq(heldOver(held, id, Math.floor(t1.ts), 6000), null, "Yahoo has that second: its price stands");
    a.eq(heldOver(held, id, U(15, 4), 6000), null, "Yahoo newer");
    a.eq(heldOver(held, "BTC-USD|1m|0", yTs, 6000), null, "another view");
    a.eq(heldOver(held, id, yTs, 5000 + HOLD_MS + 1), null, "held more than a minute after it came");
    a.eq(heldOver(null, id, yTs, 6000), null);
    a.eq(overlayBar(B5(U(15, 5), 1, 1, 1, 1), held), null, "Yahoo has a later bar: nothing folded");
    // the hold widens within the bar and starts again with the next one
    held = holdTicks(held, id, foldTicks(cs[0], [{ price: 59900, ts: U(15, 4) }], "5m", CRYPTO).bars, { price: 59900, ts: U(15, 4), at: 7000 });
    a.eq(json([held.high, held.low, held.price]), json([60120, 59900, 59900]));
    const nb = foldTicks(cs[0], [{ price: 60300, ts: U(15, 5, 1) }], "5m", CRYPTO);
    held = holdTicks(held, id, nb.bars, { ...nb.last, at: 8000 });
    a.eq(json([held.time, held.high, held.low]), json([U(15, 5), 60300, 60300]), "the next bar's own range");
    a.eq(holdTicks(held, "ETH-USD|5m|0", nb.bars, { ...nb.last, at: 9000 }).id, "ETH-USD|5m|0", "another view starts afresh");
  });

  t.test("item 26 fix round 1: settleClosed: a bar the stream closed takes Yahoo's own row of it from the first answer taken after its end (its volume above all), and is final then; an answer of a moment inside it changes nothing; no row a whole bar later: final as it is; the last bar and final bars are never touched", a => {
    const B1 = (ts, o, h, l, c, v = 0, extra = {}) => ({ time: ts, open: o, high: h, low: l, close: c, volume: v, ts, ...extra });
    // BTC-USD 1m as Yahoo sent it on 2026-11-27 01:52 UTC: the forming minute's row empty (null), its trailing row the last
    // trade with no volume; a minute's volume appears once that minute is over
    const yahoo1m = (rows, rmt, trail) => parseCandles({ meta: { ...CRYPTO, regularMarketTime: rmt },
      timestamp: [...rows.map(r => r[0]), trail[0]], indicators: { quote: [{ open: [...rows.map(r => r[1]), trail[1]], high: [...rows.map(r => r[2]), trail[1]],
        low: [...rows.map(r => r[3]), trail[1]], close: [...rows.map(r => r[4]), trail[1]], volume: [...rows.map(r => r[5]), 0] }] } }, "1m");
    // on screen: 15:04 and 15:05 final, 15:06 closed by the trade at 15:07:00.1 (Yahoo's volume as of 15:06:50: none yet),
    // 15:07 the stream's forming bar
    const screen = () => [B1(U(15, 4), 1, 2, 1, 2, 10), B1(U(15, 5), 2, 3, 2, 3, 20), B1(U(15, 6), 3, 4, 3, 3.5, 0, { live: true }), B1(U(15, 7), 3.6, 3.6, 3.6, 3.6, 0, { live: true })];
    const done = [[U(15, 4), 1, 2, 1, 2, 10], [U(15, 5), 2, 3, 2, 3.1, 21], [U(15, 6), 3, 4.1, 2.9, 3.4, 30283776]];
    // Yahoo 2 s behind the stream, still inside 15:06: its 15:06 row is the forming one (empty): nothing changes
    let cs = screen();
    let fresh = yahoo1m([[U(15, 4), 1, 2, 1, 2, 10], [U(15, 5), 2, 3, 2, 3.1, 21], [U(15, 6), null, null, null, null, null]], U(15, 6, 58), [U(15, 6, 58), 3.5]);
    a.eq(json(settleClosed(cs, fresh, U(15, 6, 58), "1m")), json({ from: -1, settled: 0 }));
    a.eq(json(cs), json(screen()), "an answer of a moment inside the bar: the stream knows it better");
    // the first answer after its end: Yahoo's own 15:06 row, volume and all; 15:05 (final) and 15:07 (the last) untouched
    fresh = yahoo1m(done, U(15, 7, 20), [U(15, 7, 20), 3.62]);
    a.eq(fresh[fresh.length - 1].live, true, "(Yahoo's trailing row: a live bar of 15:07)");
    let r = settleClosed(cs, fresh, U(15, 7, 20), "1m");
    a.eq(json(r), json({ from: 2, settled: 1 }), "drawn again from the bar that changed");
    a.eq(json(cs[2]), json(B1(U(15, 6), 3, 4.1, 2.9, 3.4, 30283776)), "Yahoo's row, no longer live");
    a.eq(json(cs[1]), json(screen()[1]), "a final bar keeps what it has, even where Yahoo's row differs (21)");
    a.eq(json(cs[3]), json(screen()[3]), "the last bar is mergeLive's");
    a.eq(json(settleClosed(cs, fresh, U(15, 7, 50), "1m")), json({ from: -1, settled: 0 }), "the next poll: nothing left to settle");
    // item 27: while it waits the record takes it for forming (asked again after a reload); then only the last bar is
    a.eq(formingFrom(screen(), "1m", U(15, 7, 30)), 2); a.eq(formingFrom(cs, "1m", U(15, 7, 30)), 3);
    // the same row as on screen: final without a redraw
    cs = screen(); cs[2] = { ...B1(U(15, 6), 3, 4.1, 2.9, 3.4, 30283776), live: true };
    a.eq(json(settleClosed(cs, fresh, U(15, 7, 20), "1m")), json({ from: -1, settled: 1 })); a.eq(cs[2].live, undefined);
    // no row of it: kept waiting while Yahoo may still publish it, final as it is a whole bar later
    cs = screen(); fresh = yahoo1m(done.slice(0, 2), U(15, 7, 40), [U(15, 7, 40), 3.6]);
    a.eq(json(settleClosed(cs, fresh, U(15, 7, 40), "1m")), json({ from: -1, settled: 0 })); a.eq(cs[2].live, true);
    a.eq(json(settleClosed(cs, fresh, U(15, 8, 0), "1m")), json({ from: -1, settled: 1 })); a.eq(json(cs[2]), json(B1(U(15, 6), 3, 4, 3, 3.5, 0)), "prices kept, no flag");
    // a live row or a W/M bar of one day is not Yahoo's row of the bar
    cs = screen();
    a.eq(settleClosed(cs, [B1(U(15, 6), 3.3, 3.3, 3.3, 3.3, 0, { live: true })], U(15, 7, 20), "1m").settled, 0);
    a.eq(settleClosed(cs, [B1(U(15, 6), 3.3, 3.3, 3.3, 3.3, 5, { partial: "x" })], U(15, 7, 20), "1m").settled, 0);
    // two bars closed by one batch (15:06 and 15:07 opened and closed), both taken; the first changed is where drawing starts
    cs = [B1(U(15, 5), 2, 3, 2, 3, 20, { prevClose: 1.5 }), B1(U(15, 6), 3, 4, 3, 3.5, 0, { live: true }), B1(U(15, 7), 3.5, 3.6, 3.5, 3.6, 0, { live: true }), B1(U(15, 8), 3.7, 3.7, 3.7, 3.7, 0, { live: true })];
    cs[0].live = true;
    r = settleClosed(cs, [B1(U(15, 5), 2, 3, 2, 3, 20), B1(U(15, 6), 3, 4, 3, 3.5, 9), B1(U(15, 7), 3.5, 3.6, 3.5, 3.6, 0)], U(15, 8, 10), "1m");
    a.eq(json(r), json({ from: 1, settled: 3 })); a.eq(cs[1].volume, 9); a.eq(cs[0].prevClose, 1.5, "the first bar keeps the close before it");
    // daily: the day the stream closed at midnight UTC takes Yahoo's row from the first answer of the next day
    const d = [{ time: "2026-11-25", ts: U(0, 0, 0, 25), open: 1, high: 2, low: 1, close: 2, volume: 5 },
               { time: "2026-11-26", ts: U(0, 0, 0, 26), open: 2, high: 3, low: 2, close: 2.5, volume: 40, live: true },
               { time: "2026-11-27", ts: U(0, 0, 0, 27), open: 2.6, high: 2.6, low: 2.6, close: 2.6, volume: 0, live: true }];
    const dy = [{ time: "2026-11-26", ts: U(0, 0, 0, 26), open: 2, high: 3.1, low: 1.9, close: 2.55, volume: 52 }];
    a.eq(settleClosed(d, dy, U(23, 59, 50, 26), "1d").settled, 0, "Yahoo still inside the day");
    a.eq(json(settleClosed(d, dy, U(0, 0, 30, 27), "1d")), json({ from: 1, settled: 1 })); a.eq(d[1].volume, 52);
    a.eq(json(settleClosed([], [], 1, "1m")), json({ from: -1, settled: 0 })); a.eq(settleClosed(screen(), null, NaN, "1m").settled, 0);
  });

  t.test("item 26 fix round 2: settleClosed: a month the stream closed ends where the next month begins (the 1st), not 31 days after its start: November and February take Yahoo's row from the first answer of the new month; D, W and a quiet intraday spell end one bar on, as before", a => {
    const T = (y, m, d, h = 0, mi = 0, s = 0) => Date.UTC(y, m - 1, d, h, mi, s) / 1000;
    // Yahoo's BTC-USD 1mo answer as it came on 2026-11-27 03:35 UTC (range 3mo): a row per month at the 1st 00:00 UTC,
    // then its trailing row (regularMarketTime, the day so far), which parseCandles folds into its month
    const yahoo1mo = (rows, rmt, trail) => parseCandles({ meta: { ...CRYPTO, regularMarketTime: rmt },
      timestamp: [...rows.map(r => r[0]), rmt], indicators: { quote: [{ open: [...rows.map(r => r[1]), trail[0]], high: [...rows.map(r => r[2]), trail[1]],
        low: [...rows.map(r => r[3]), trail[2]], close: [...rows.map(r => r[4]), trail[3]], volume: [...rows.map(r => r[5]), trail[4]] }] } }, "1mo");
    const M = (y, m, o, h, l, c, v, extra = {}) => ({ time: `${y}-${String(m).padStart(2, "0")}-01`, open: o, high: h, low: l, close: c, volume: v, ts: T(y, m, 1), ...extra });
    // on screen: October final, November Yahoo's forming month (live: its volume as of the last poll), and the trade at
    // 2026-12-01T00:00:00.2Z opens December (the stream's bar: no volume)
    const nov = M(2026, 11, 77434.75, 81079.79, 55149.57, 60500, 849764902841, { live: true });
    const opened = foldTicks(nov, [{ price: 60510.5, ts: T(2026, 12, 1) + 0.2 }], "1mo", CRYPTO).bars;
    a.eq(json(opened), json([M(2026, 12, 60510.5, 60510.5, 60510.5, 60510.5, 0, { live: true })]), "(the trade opens December on the 1st, 00:00 UTC)");
    const screen = () => [M(2026, 10, 83554.25, 87146.35, 76189.88, 77434.75, 832384639407), { ...nov }, { ...opened[0] }];
    const oct = [T(2026, 10, 1), 83554.25, 87146.35, 76189.88, 77434.75, 832384639407];
    const novDone = [T(2026, 11, 1), 77434.75, 81079.79, 55149.57, 60498.13, 871502113280];
    // Yahoo still inside November: nothing changes
    let cs = screen();
    a.eq(json(settleClosed(cs, yahoo1mo([oct], T(2026, 11, 30, 23, 59, 50), [77434.75, 81079.79, 55149.57, 60499, 869000000000]), T(2026, 11, 30, 23, 59, 50), "1mo")),
      json({ from: -1, settled: 0 }), "an answer of a moment inside the month");
    // the first answer of December, half a minute in: Yahoo's own November row, volume and all
    const fresh = yahoo1mo([oct, novDone], T(2026, 12, 1, 0, 0, 30), [60498.13, 60512, 60490, 60511.2, 31000000]);
    a.eq(json(fresh[1]), json(M(2026, 11, 77434.75, 81079.79, 55149.57, 60498.13, 871502113280)), "(Yahoo's November row, final)");
    a.eq(json(settleClosed(cs, fresh, T(2026, 12, 1, 0, 0, 30), "1mo")), json({ from: 1, settled: 1 }), "settled at the first poll of the new month, not on Dec 2");
    a.eq(json(cs[1]), json(fresh[1]), "Yahoo's close and volume replace the stream's last trade and the last poll's volume");
    a.eq(json(cs[2]), json(opened[0]), "December, the last bar, is mergeLive's");
    // February (28 days): the answer of Mar 1 00:00:20, not Mar 4
    const feb = () => [M(2027, 1, 1, 2, 1, 2, 10), M(2027, 2, 2, 3, 1.5, 2.5, 900, { live: true }), M(2027, 3, 2.6, 2.6, 2.6, 2.6, 0, { live: true })];
    cs = feb();
    const r2 = settleClosed(cs, [M(2027, 1, 1, 2, 1, 2, 10), M(2027, 2, 2, 3.1, 1.4, 2.45, 1000)], T(2027, 3, 1, 0, 0, 20), "1mo");
    a.eq(json(r2), json({ from: 1, settled: 1 })); a.eq(cs[1].volume, 1000); a.eq(cs[1].live, undefined);
    // no row of it: final as it is a whole bar after its end (from Apr 1 on), still waiting before
    cs = feb();
    a.eq(settleClosed(cs, [M(2027, 1, 1, 2, 1, 2, 10)], T(2027, 3, 31, 23, 59), "1mo").settled, 0); a.eq(cs[1].live, true);
    a.eq(settleClosed(cs, [M(2027, 1, 1, 2, 1, 2, 10)], T(2027, 4, 1, 0, 0, 10), "1mo").settled, 1); a.eq(cs[1].live, undefined);
    // the end: the next bar's start when it is sooner than one bar on; D and W are the same either way
    a.eq(barEnd({ ts: T(2026, 11, 1) }, { ts: T(2026, 12, 1) }, 31 * 86400), T(2026, 12, 1));
    a.eq(barEnd({ ts: T(2027, 2, 1) }, { ts: T(2027, 3, 1) }, 31 * 86400), T(2027, 3, 1));
    a.eq(barEnd({ ts: T(2026, 11, 23) }, { ts: T(2026, 11, 30) }, 7 * 86400), T(2026, 11, 30), "W: Monday to Monday");
    a.eq(barEnd({ ts: T(2026, 11, 26) }, { ts: T(2026, 11, 27) }, 86400), T(2026, 11, 27), "D: midnight UTC");
    a.eq(barEnd({ ts: U(15, 6) }, { ts: U(15, 9) }, 60), U(15, 7), "1m after a quiet spell: one bar on, not where the next trade fell");
    a.eq(barEnd({ ts: U(15, 6) }, null, 60), U(15, 7)); a.eq(barEnd({ ts: U(15, 6) }, { ts: U(15, 6) }, 60), U(15, 7), "a next bar not after it is not taken");
    a.eq(barEnd({ ts: U(15, 6) }, { ts: NaN }, 60), U(15, 7));
    // intraday after a quiet spell: settled from one bar on, as before (15:06 closed by a trade at 15:09)
    const q = [B5(U(15, 5), 1, 2, 1, 2, 10), { ...B5(U(15, 6), 2, 3, 2, 2.5, 0), live: true }, { ...B5(U(15, 9), 2.6, 2.6, 2.6, 2.6, 0), live: true }];
    a.eq(json(settleClosed(q, [B5(U(15, 5), 1, 2, 1, 2, 10), B5(U(15, 6), 2, 3, 2, 2.4, 77)], U(15, 7, 5), "1m")), json({ from: 1, settled: 1 })); a.eq(q[1].volume, 77);
  });

  t.test("item 26: the tick gate lets a burst through at most every 250 ms (4 times a second), the first at once, nothing lost", a => {
    const g = createTickGate();
    a.eq(g.wait(0), Infinity, "nothing buffered");
    g.add({ price: 1 }); a.eq(g.wait(1000), 0, "the first: at once");
    a.eq(json(g.take(1000)), json([{ price: 1 }]));
    g.add({ price: 2 }); g.add({ price: 3 }); a.eq(g.wait(1100), 150); a.eq(g.size(), 2);
    a.eq(g.take(1250).length, 2); a.eq(g.lastAt(), 1250);
    // 12 trades a second for 10 s, taken whenever the gate allows
    const gate = createTickGate(), flushes = [];
    let taken = 0, next = null;
    for(let ms = 2000; ms < 12000; ms += 1000 / 12){
      gate.add({ ms });
      if(next == null) next = ms + gate.wait(ms);
      while(next != null && next <= ms){ taken += gate.take(next).length; flushes.push(next); next = gate.size() ? next + gate.wait(next) : null; }
    }
    if(next != null){ taken += gate.take(next).length; flushes.push(next); }
    a.eq(taken, 120, "every trade reaches a flush");
    const gaps = flushes.slice(1).map((x, i) => x - flushes[i]);
    a.ok(gaps.every(x => x >= TICK_MIN_MS - 1e-9), "never closer than 250 ms: " + Math.min(...gaps));
    for(let s = 2000; s < 11000; s += 1000) a.ok(flushes.filter(x => x >= s && x < s + 1000).length <= 4, "at most 4 in the second from " + s);
    g.add({}); g.clear(); a.eq(g.size(), 0);
    // the PC's clock set back (it is put right while the page is open): never held longer than 250 ms
    const back = createTickGate(); back.add({}); back.take(1000000); back.add({});
    a.eq(back.wait(1000000 - 60000), TICK_MIN_MS, "a minute back: 250 ms, not a minute");
  });

  t.test("item 26: reconnecting backs off 2 s, 5 s, 15 s, 30 s, then every 60 s, each ±10%", a => {
    a.eq(json([1, 2, 3, 4, 5, 6, 40].map(n => reconnectDelay(n, () => 0.5))), json([2000, 5000, 15000, 30000, 60000, 60000, 60000]));
    a.eq(reconnectDelay(1, () => 0), 1800); a.eq(reconnectDelay(1, () => 1), 2200); a.eq(reconnectDelay(0, () => 0.5), RETRY_STEPS[0], "never sooner than the first step");
    for(let i = 0; i < 50; i++){ const d = reconnectDelay(3); a.ok(d >= 13500 && d <= 16500, String(d)); }
  });

  t.test("item 26: streamWant: open for the chart's crypto pair once its bars are shown; never off the setting, with manual polling, hidden, for another kind or a pair Coinbase does not list", a => {
    const base = { symbol: "BTC-USD", meta: CRYPTO, hasBars: true, hidden: false, enabled: true, manual: false, unlisted: new Set() };
    a.eq(json(streamWant(base)), json({ product: "BTC-USD", why: "" }));
    a.eq(streamWant({ ...base, enabled: false }).why, "off");
    a.eq(streamWant({ ...base, manual: true }).why, "manual");
    a.eq(streamWant({ ...base, hidden: true }).why, "hidden");
    a.eq(streamWant({ ...base, hasBars: false }).why, "loading");
    a.eq(streamWant({ ...base, symbol: "ETH-USD" }).why, "loading", "the symbol changed, its bars are not on screen yet: closed");
    a.eq(streamWant({ ...base, symbol: "AAPL", meta: { symbol: "AAPL", instrumentType: "EQUITY" } }).why, "not-crypto");
    a.eq(json(streamWant({ ...base, unlisted: new Set(["BTC-USD"]) })), json({ product: null, why: "unlisted", unlisted: "BTC-USD" }));
    a.eq(streamWant().why, "off");
  });

  t.test("item 26: the pill's tooltip line names the pair, the last trade and which volume is shown; reconnecting and unlisted say polling Yahoo", a => {
    const now = Date.UTC(2026, 10, 26, 15, 3, 21);
    const live = streamLine({ status: "live", product: "BTC-USD", lastTick: { price: 1, ts: 0, at: now - 2000 } }, now);
    a.ok(live.startsWith("Coinbase stream: BTC-USD trades, last "), live);
    a.ok(live.includes("(2s ago)") && live.endsWith(`prices of the forming bar from Coinbase, volume from Yahoo Finance (polled every ${STREAM_POLL_MS / 1000}s)`), live);
    a.eq(streamLine({ status: "connecting", product: "BTC-USD" }, now), "Coinbase stream: connecting to BTC-USD…");
    a.eq(streamLine({ status: "connecting", product: "BNB-USD", subscribed: true }, now), "Coinbase stream: BNB-USD subscribed, waiting for its first trade", "a quiet pair (BNB-USD: seconds between trades)");
    a.eq(streamLine({ status: "waiting", product: "BTC-USD", why: "connection error", retryIn: 4200 }, now), "Coinbase stream: connection error; polling Yahoo Finance, reconnecting in 4s");
    a.eq(streamLine({ status: "unlisted", unlisted: "UNI7083-USD" }, now), "Coinbase stream: Coinbase does not list UNI7083-USD; polled from Yahoo Finance");
    a.eq(streamLine({ status: "off", why: "hidden" }, now), "Coinbase stream: closed while the page is hidden");
    a.eq(streamLine({ status: "off", why: "not-crypto" }, now), "", "a stock: nothing about the stream");
    a.eq(streamLine(null, now), "");
  });

  t.test("item 26: the feed pill reads 'LIVE · Coinbase stream' while the stream delivers and every stream is live; a failing Yahoo feed still reads STALE; the stream's line in the tooltip", a => {
    const T0 = 1795700000000, h = createFeedHealth(), PERIODS = { chart: 30000, watch: 30000 };
    h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0, { source: "local proxy" });
    const line = "Coinbase stream: BTC-USD trades, last 3:03:19 PM (2s ago) · …";
    let v = feedView(h, { now: T0 + 1000, periods: PERIODS, stream: { live: true, line } });
    a.eq(v.text, "LIVE · Coinbase stream"); a.eq(v.cls, "ok"); a.eq(v.title.split("\n")[1], line, "second line of the tooltip");
    a.eq(feedView(h, { now: T0 + 1000, periods: PERIODS, stream: { live: false, line: "" } }).text, "LIVE · local proxy");
    a.eq(feedView(h, { now: T0 + 1000, periods: PERIODS }).text, "LIVE · local proxy", "no stream option: as before");
    for(let i = 0; i < 3; i++) h.fail("watch", T0 + 2000 + i, new TypeError("Failed to fetch"));
    v = feedView(h, { now: T0 + 60000, periods: PERIODS, stream: { live: true, line } });
    a.ok(v.text.startsWith("STALE"), "the watchlist is not updating: " + v.text); a.ok(v.banner, "and the banner");
  });

  t.test("item 26: pickSource 'stream': the chart's last Coinbase trade is read whenever it traded later than the quote, fetched before or after it; the same second is the quote's", a => {
    const held = { q: { regularMarketPrice: 60900, regularMarketTime: 1000 }, at: 1009000 };
    const st = (at, fetched = 1004000, price = 60950) => ({ price, at, fetched });
    a.eq(pickSource({ held, stream: st(1003) }), "stream", "fetched before the quote, traded after it");
    a.eq(pickSource({ held, stream: st(1000) }), "quote", "the same second: the quote (the header shows it too)");
    a.eq(pickSource({ held, stream: st(999, 1020000) }), "quote", "an older trade fetched later");
    a.eq(pickSource({ stream: st(5) }), "stream", "no quote held");
    a.eq(pickSource({ held, stream: { price: NaN, at: 1003, fetched: 1 } }), "quote", "no price");
    a.eq(pickSource({ held, stream: null, chart: { price: 1, at: 1003, fetched: 1010000 } }), "chart", "without the stream, item 30's rules");
  });

  t.test("item 26: the setting cryptoStream is saved, on by default; an older document gets it on", a => {
    a.eq(PREF_DEFAULTS.cryptoStream, true); a.eq(normPrefs(null).cryptoStream, true); a.eq(normPrefs({ cryptoStream: "no" }).cryptoStream, true);
    a.eq(normPrefs({ cryptoStream: false }).cryptoStream, false); a.eq(changedPrefs({}, { cryptoStream: false }).join(), "cryptoStream");
    a.eq(defaultDoc().settings.cryptoStream, true);
    const old = defaultDoc(); delete old.settings.cryptoStream; a.eq(stateFromDoc(normalizeDoc(old)).prefs.cryptoStream, true);
    const off = defaultDoc(); off.settings.cryptoStream = false; a.eq(stateFromDoc(normalizeDoc(off)).prefs.cryptoStream, false);
  });
}
