/* Item 24: js/options-model.js (the options snapshot's figures and conventions on a small hand-worked chain, the
   answer as it came overnight on 2026-11-24/25, the request rules, the words) and the chart's implied-move band
   (chart.js createMovePrimitive / setMove on the fake library). Every clock is fixed. js/options.js itself is
   driven by tests/hotpath-dom.test.js. */
import { parseChain, chainFigures, atmRow, putCall, maxPain, straddleValue, straddleVol, aroundSpot, nearest, expired, expiryClose, expiryDay,
         shownExpiry, optionsWanted, optionsDue, optionsModel, chainTable, moveBand, openedSince, barsToExpiry, daySession, strikeText, countText, expiryText,
         moveText, sourceText, inDays, daysTo, OPTION_KINDS, EXPIRIES, SIDE_STRIKES, FRESH_MS, RETRY_MS, NONE_MS, AGED_MS, IV_MIN, OI_SHARE } from "../js/options-model.js";
import { optionsReq } from "../js/api-routes.js";
import { createChartView, createMovePrimitive, placeMoveLabel, MOVE_MIN_W, MOVE_LABEL_H } from "../js/chart.js";
import { normPrefs, withPref, changedPrefs, PREF_DEFAULTS } from "../js/prefs.js";
import { defaultDoc, normalizeDoc, stateFromDoc } from "../js/userdata.js";
import { setGrouping } from "../js/format.js";
import { fakeLwc, frames, bars, model } from "./chart.test.js";
import { pal, APP_CSS } from "./css-tokens.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";

const json = JSON.stringify;
const UTC = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000;       // seconds
const EST = -18000;
export const OPT_E = { nov25: UTC(2026, 11, 25), nov27: UTC(2026, 11, 27), dec4: UTC(2026, 12, 4), dec11: UTC(2026, 12, 11), dec18: UTC(2026, 12, 18), jan15: UTC(2027, 1, 15) };
/** Wednesday 2026-11-25 11:00 in New York. */
export const OPT_AT = UTC(2026, 11, 25, 16);
const SPOT_AT = UTC(2026, 11, 25, 16), NOW = SPOT_AT * 1000;
const YESTERDAY = UTC(2026, 11, 24, 20, 59);
/** One contract: traded a minute before the price's time unless said otherwise. */
const c = (strike, bid, ask, last, iv, oi, vol, at = SPOT_AT - 60) => ({ contractSymbol: "X", strike, bid, ask, lastPrice: last, impliedVolatility: iv, openInterest: oi, volume: vol,
  lastTradeDate: at, contractSize: "REGULAR", currency: "USD" });
const CALLS = () => [c(90, 10, 10.4, 10.1, .40, 10, 5), c(95, 5.6, 6, 5.8, .35, 50, 20), c(100, 2.4, 2.6, 2.55, .30, 100, 150), c(105, .7, .9, .8, .29, 400, 80), c(110, 0, .05, .05, .28, 250, 45)];
const PUTS = () => [c(90, .1, .2, .15, .45, 300, 40), c(95, .6, .8, .7, .38, 200, 60), c(100, 2.2, 2.4, 2.3, .34, 120, 90), c(105, 5.5, 5.9, 5.6, .33, 30, 10), c(110, 10, 10.6, 10.2, .36, 5, 0)];
export const optAnswer = ({ spot = 100, spotAt = SPOT_AT, state = "REGULAR", calls = CALLS(), puts = PUTS(), expiry = E.nov27, dates = [E.nov27, E.dec4, E.dec11, E.dec18, E.jan15], off = EST, sym = "HAND" } = {}) =>
  ({ optionChain: { error: null, result: [{ underlyingSymbol: sym, expirationDates: dates, strikes: [], hasMiniOptions: false,
     quote: { symbol: sym, quoteType: "EQUITY", regularMarketPrice: spot, regularMarketTime: spotAt, marketState: state, gmtOffSetMilliseconds: off * 1000, exchangeTimezoneName: "America/New_York" },
     options: [{ expirationDate: expiry, hasMiniOptions: false, calls, puts }] }] } });
const answer = optAnswer, E = OPT_E;
const at = (list, strike, patch) => list.map(x => x.strike === strike ? { ...x, ...patch } : x);

/** AAPL as it came at 22:16 Pacific on 2026-11-24 (01:16 in New York), its strikes near 354.07: no quotes, no open
    interest, placeholder volatilities; last, volume and lastTradeDate of the session before. */
const NIGHT = (() => {
  const n = (k, last, iv, vol, hms) => ({ strike: k, bid: 0, ask: 0, lastPrice: last, impliedVolatility: iv, openInterest: 0, volume: vol, lastTradeDate: UTC(2026, 11, 24, 20, 59) + hms, contractSize: "REGULAR" });
  return answer({ sym: "AAPL", spot: 354.07, spotAt: 1795554001, state: "PREPRE", expiry: 1795564800, dates: [1795564800, 1795737600, 1795996800, 1796169600, 1796342400],
    calls: [n(350, 5.25, 1e-5, 9099, 58), n(352.5, 3.4, 1e-5, 30913, 58), n(355, 1.93, 0.0156, 46562, 58), n(357.5, 0.89, 0.0625, 28949, 59)],
    puts: [n(350, 0.93, 0.0625, 48167, 58), n(352.5, 1.6, 0.03126, 24203, 58), n(355, 2.66, 1e-5, 7454, 55), n(357.5, 4.2, 1e-5, 882, 35)] });
})();
const NIGHT_NOW = UTC(2026, 11, 25, 6, 16) * 1000;

export default function(t){
  t.test("item 24: the hand-worked chain: the straddle at the strike nearest the price from the middles of bid and ask, the implied move in dollars and percent, the ATM volatility, put/call ratios, max pain", a => {
    const ch = parseChain(answer()), f = chainFigures(ch);
    a.eq(ch.symbol, "HAND"); a.eq(ch.spot, 100); a.eq(ch.expiry, E.nov27); a.eq(ch.closed, false); a.eq(ch.sessionDay, "2026-11-25"); a.eq(ch.off, EST);
    a.eq(ch.rows.map(r => r.strike).join(), "90,95,100,105,110");
    a.eq(f.atm.strike, 100); a.near(f.atm.call, 2.5, 1e-9); a.near(f.atm.put, 2.3, 1e-9); a.eq(f.atm.last, false);
    a.near(f.straddle, 4.8, 1e-9); a.near(f.move.abs, 4.8, 1e-9); a.near(f.move.pct, 0.048, 1e-9); a.near(f.move.lo, 95.2, 1e-9); a.near(f.move.hi, 104.8, 1e-9);
    a.near(f.iv, 0.32, 1e-9); a.eq(f.ivEst, false, "Yahoo's, the mean of 30 % and 34 %");
    // open interest 655 puts / 810 calls, volume 200 / 300
    a.eq(json([f.pc.putOi, f.pc.callOi, f.pc.putVol, f.pc.callVol]), "[655,810,200,300]");
    a.near(f.pc.oi, 655 / 810, 1e-9); a.near(f.pc.vol, 200 / 300, 1e-9); a.eq(f.pc.oiKnown, true);
    // pain by strike: 90: 2,750  95: 1,025  100: 550  105: 1,175  110: 3,950
    a.eq(f.pain, 100);
    a.eq(maxPain(ch.rows.filter(r => r.strike !== 100), 100), 95, "without 100: 95 (455 + 50) under 105 (1,125)");
    a.eq(moveText(f.move), "±4.80 (±4.80%)");
  });

  t.test("item 24: max pain by hand, one call and one put: anywhere between their strikes costs nothing, so the strike nearest the price, and on a tie the lower one; none without open interest", a => {
    const R = (k, co, po) => ({ strike: k, call: { oi: co }, put: { oi: po } });
    const rows = [R(90, 0, 0), R(95, 0, 10), R(100, 0, 0), R(105, 10, 0), R(110, 0, 0)];
    // holders of the 95 put and the 105 call get nothing from 95 to 105
    a.eq(maxPain(rows, 100), 100); a.eq(maxPain(rows, 104), 105); a.eq(maxPain(rows, 97.5), 95, "97.5 is as near to 95 as to 100: the lower");
    a.eq(maxPain(rows), 95, "without a price: the lowest");
    a.eq(maxPain([R(90, 0, 0), R(95, 0, 0)], 92), null); a.eq(maxPain([], 92), null); a.eq(maxPain(null, 92), null);
    // calls only: the pain grows with the price, so the lowest strike at which none of them pays
    a.eq(maxPain([R(90, 5, 0), R(95, 7, 0), R(100, 1, 0)], 100), 90);
    // a strike with only one side listed counts with what it has
    a.eq(maxPain([{ strike: 90, call: null, put: { oi: 3 } }, { strike: 100, call: { oi: 4 }, put: null }], 95), 90, "nothing is paid at 90 (the put at 90, the call at 100): both at 0, a tie");
  });

  t.test("item 24: no two-sided quote falls back to the last trade of the latest session; a zero, a crossed or a stale figure is unknown (a dash)", a => {
    const one = (calls = CALLS(), puts = PUTS(), over = {}) => parseChain(answer({ calls, puts, ...over }));
    const row = (ch, k) => ch.rows.find(r => r.strike === k);
    // no bid: the last (2.55) stands in; the straddle is 2.55 + 2.3
    let ch = one(at(CALLS(), 100, { bid: 0 })), f = chainFigures(ch);
    a.eq(json([row(ch, 100).call.bid, row(ch, 100).call.ask, row(ch, 100).call.price, row(ch, 100).call.src]), '[null,2.6,2.55,"last"]');
    a.near(f.straddle, 4.85, 1e-9); a.eq(f.atm.last, true);
    a.near(f.iv, 0.34, 1e-9, "only the put's volatility comes from a live quote");
    for(const bad of [0, null, undefined, -1, NaN, "2.4"]) a.eq(row(one(at(CALLS(), 100, { bid: bad, ask: bad })), 100).call.src, "last", "bid and ask " + String(bad));
    // crossed: no quote, both a dash
    ch = one(at(CALLS(), 100, { bid: 2.7, ask: 2.6 }));
    a.eq(json([row(ch, 100).call.bid, row(ch, 100).call.ask, row(ch, 100).call.price]), "[null,null,2.55]");
    // locked (bid = ask) is a quote
    a.eq(row(one(at(CALLS(), 100, { bid: 2.5, ask: 2.5 })), 100).call.price, 2.5);
    // last traded the day before: stale, and so is its volume; with its quote gone it has no price
    ch = one(at(CALLS(), 100, { bid: 0, ask: 0, lastTradeDate: YESTERDAY })); f = chainFigures(ch);
    const cc = row(ch, 100).call;
    a.eq(json([cc.last, cc.vol, cc.price, cc.src, cc.oi]), "[null,null,null,null,100]");
    // the nearest strike cannot be priced: 95 and 105 are as near as one another, the lower is taken
    a.eq(f.atm.strike, 95); a.near(f.straddle, 5.8 + .7, 1e-9);
    // a late trade on the same New York day counts, just after midnight of the day before does not (23:59 / 00:01 EST)
    a.eq(row(one(at(CALLS(), 100, { lastTradeDate: UTC(2026, 11, 25, 5, 1) })), 100).call.last, 2.55);
    a.eq(row(one(at(CALLS(), 100, { lastTradeDate: UTC(2026, 11, 25, 4, 59) })), 100).call.last, null);
    // a quote keeps the price though the last trade is old
    a.eq(row(one(at(CALLS(), 100, { lastTradeDate: YESTERDAY })), 100).call.price, 2.5);
    // nothing near the price can be priced: unknown, not the next one that can (its intrinsic value is no move)
    const dead = x => ({ ...x, bid: 0, ask: 0, lastTradeDate: YESTERDAY });
    ch = one(CALLS().map(x => x.strike >= 95 && x.strike <= 105 ? dead(x) : x));
    f = chainFigures(ch);
    a.eq(json([f.atm, f.straddle, f.move, f.iv]), "[null,null,null,null]"); a.eq(moveText(f.move), "—");
    // ATM needs both sides listed; a price it cannot know gives none
    a.eq(atmRow(one(CALLS().filter(x => x.strike !== 100)).rows, 100).strike, 95);
    for(const s of [null, 0, NaN]) a.eq(atmRow(ch.rows, s), null);
    a.eq(atmRow(parseChain(answer({ spot: 97.5 })).rows, 97.5).strike, 95, "a tie: the lower strike");
    // mini and adjusted contracts are not the ordinary one
    ch = one([{ ...c(100, 9, 9.2, 9.1, .9, 1, 1), contractSize: "MINI" }, ...CALLS()]);
    a.eq(row(ch, 100).call.price, 2.5);
  });

  t.test("item 24: put/call ratios: no calls is unknown; open interest that Yahoo is not reporting (overnight: zeros but for a few) is unknown, not a ratio", a => {
    const K = (oi, vol) => ({ oi, vol }), R = (call, put, strike = 1) => ({ strike, call, put });
    let p = putCall([R(K(0, 0), K(5, 2))]);
    a.eq(json([p.oi, p.vol, p.oiKnown]), "[null,null,true]", "no calls open or traded");
    p = putCall([R(K(4, 0), K(0, 0))]); a.eq(json([p.oi, p.vol]), "[0,null]", "calls but no puts: 0");
    p = putCall([R(K(0, 10), K(0, 10)), R(K(0, 10), K(5994, 10)), R(K(20, 1), null)]);
    a.eq(json([p.oiKnown, p.vol]), "[true,0.9523809523809523]", "two of the five that traded have open interest");
    const night = []; for(let i = 0; i < 40; i++) night.push(R(K(0, 10), K(i === 7 ? 5994 : 0, 10)));
    p = putCall([...night, R(K(20, 1), null)]);
    a.eq(json([p.oiKnown, p.oi]), "[false,null]", "AAPL's monthly as it came overnight: 20 calls and 5,994 puts in all");
    p = putCall([R(K(0, 0), K(0, 0))]); a.eq(p.oiKnown, false);
    p = putCall([R(K(7, 0), K(14, 0))]); a.eq(json([p.oiKnown, p.oi]), "[true,2]", "nothing traded, open interest reported");
    a.eq(json(putCall(null)), json(putCall([])));
    // one sided rows
    a.eq(putCall([R(null, K(3, 3)), R(K(6, 4), null)]).oi, 0.5);
  });

  t.test("item 24 fix round 1: nothing has traded yet (the price is today's, every last trade yesterday's): open interest counts as reported by the contracts near the price, not by a stray one", a => {
    const K = oi => ({ oi, vol: null }), R = (strike, c, p) => ({ strike, call: K(c), put: K(p) });
    const chain = (held, n = 30) => Array.from({ length: n }, (_, i) => R(i + 1, held(i) ? 20 : 0, held(i) ? 10 : 0));
    let p = putCall(chain(() => true), 15.5); a.eq(json([p.oi, p.vol, p.oiKnown]), "[0.5,null,true]", "the day's open interest is there");
    p = putCall(chain(i => i === 14), 15.5); a.eq(json([p.oi, p.oiKnown]), "[null,false]", "2 of the 40 contracts ten strikes either side");
    a.eq(OI_SHARE, 0.25);
    p = putCall(chain(i => i >= 10 && i < 15), 15.5); a.eq(p.oiKnown, true, "10 of 40"); p = putCall(chain(i => i >= 10 && i < 14), 15.5); a.eq(p.oiKnown, false, "8 of 40");
    a.eq(putCall(chain(i => i < 5), 25.5).oiKnown, false, "far from the price it does not count"); a.eq(putCall(chain(i => i < 8)).oiKnown, true, "without a price: the whole chain");
    // once some have traded, those decide
    const sold = chain(i => i < 3); for(const r of sold.slice(0, 3)) r.call.vol = 5;
    p = putCall(sold, 15.5); a.eq(json([p.oi, p.oiKnown]), "[0.5,true]", "three traded, all three open");
    for(const r of sold.slice(10, 20)) r.call.vol = 5; a.eq(putCall(sold, 15.5).oiKnown, false, "3 of 13");
    // the figures go by the price too: a chain of 45 strikes with open interest only far from it
    const wide = side => Array.from({ length: 45 }, (_, i) => c(60 + i * 2, 0, 0, 1, 0, i < 12 ? 50 : 0, 3, YESTERDAY + (side ? 1 : 0)));
    const far = chainFigures(parseChain(answer({ calls: wide(0), puts: wide(1), spot: 120 }))); a.eq(json([far.pc.oi, far.pc.oiKnown, far.pain, far.pc.callOi]), "[null,false,null,600]");
    // the answer as it comes just after the open, with the strays of the night
    const old = list => list.map(x => ({ ...x, openInterest: 0, lastTradeDate: YESTERDAY })), at0930 = UTC(2026, 11, 25, 14, 30) + 30;
    const f = chainFigures(parseChain(answer({ spotAt: at0930, calls: at(old(CALLS()), 105, { openInterest: 20 }), puts: at(old(PUTS()), 90, { openInterest: 5994 }) })));
    a.eq(json([f.pc.oi, f.pc.oiKnown, f.pain, f.pc.vol]), "[null,false,null,null]"); a.near(f.straddle, 4.8, 1e-9, "the quotes are live");
    const tips = optionsModel({ expiries: [E.nov27], off: EST, expiry: E.nov27, chain: parseChain(answer()), figures: f, now: NOW }).rows; a.ok(/no open interest right now, or next to none/.test(tips[4].tip) && /no open interest right now, or next to none/.test(tips[6].tip));
  });

  t.test("item 24 fix round 1: Yahoo's placeholder volatility beside a live quote is no volatility: a dash in the table, left out of the mean; on both legs the straddle's own", a => {
    const one = (iv1, iv2, puts = at(PUTS(), 100, { bid: .9, ask: 1, impliedVolatility: iv2 })) => parseChain(answer({ calls: at(CALLS(), 100, { bid: 1.2, ask: 1.3, impliedVolatility: iv1 }), puts }));
    let ch = one(1e-5, .30), f = chainFigures(ch); a.near(f.iv, .30, 1e-12, "the put's alone"); a.eq(f.ivEst, false);
    a.eq(chainTable(ch, f, "call").rows.find(r => r.atm).cells[3], "—"); a.eq(chainTable(ch, f, "put").rows.find(r => r.atm).cells[3], "30.0%");
    ch = one(1e-5, 1e-5); f = chainFigures(ch); a.eq(f.ivEst, true); a.near(f.iv, straddleVol(100, 100, 2.2, (expiryClose(E.nov27, EST) - SPOT_AT) / (365 * 86400)), 1e-12);
    const row = optionsModel({ expiries: [E.nov27], off: EST, expiry: E.nov27, chain: ch, figures: f, now: NOW }).rows[3]; a.ok(/^\d+\.\d% est\.$/.test(row.value), row.value); a.ok(/Yahoo has none of its own now/.test(row.tip));
    a.eq(IV_MIN, .01); a.eq(chainFigures(one(.01, .03)).iv, .02, "1 % is one"); a.eq(chainFigures(one(.0099, .03)).iv, .03);
    for(const bad of [0, -1, null, NaN, "0.3"]) a.eq(chainFigures(one(bad, .4)).iv, .4, String(bad));
  });

  t.test("item 24: the answer as it came overnight (AAPL, 2026-11-24 22:16 Pacific): the straddle from the last session's trades, no quote, placeholder volatility or zero open interest shown; the volatility worked out of the straddle", a => {
    const ch = parseChain(NIGHT), f = chainFigures(ch);
    a.eq(ch.closed, true); a.eq(ch.sessionDay, "2026-11-24");
    a.eq(f.atm.strike, 355); a.eq(f.atm.last, true); a.near(f.straddle, 1.93 + 2.66, 1e-9); a.near(f.move.pct, 4.59 / 354.07, 1e-9);
    a.ok(ch.rows.every(r => r.call.iv == null && r.put.iv == null && r.call.bid == null), "no quote: no bid, ask or volatility");
    a.eq(f.ivEst, true); a.near(f.iv, 0.3059, 0.0005, "one day, 4.59 on 354.07: 30.6 % a year (4.59 = 354.07 x 0.798 x 0.0160, plus 0.12 for the strike 0.93 above it; 0.0160 x the root of 365)");
    a.eq(f.pc.oiKnown, false); a.eq(f.pc.oi, null); a.eq(f.pain, null);
    a.near(f.pc.vol, (48167 + 24203 + 7454 + 882) / (9099 + 30913 + 46562 + 28949), 1e-9, "the last session's volume");
    // a stray contract with open interest makes no ratio and no max pain of the rest
    const stray = JSON.parse(json(NIGHT)); stray.optionChain.result[0].options[0].calls[3].openInterest = 20; stray.optionChain.result[0].options[0].puts[0].openInterest = 5994;
    const sf = chainFigures(parseChain(stray)); a.eq(sf.pc.oiKnown, true, "two of eight: reported"); stray.optionChain.result[0].options[0].calls[3].openInterest = 0;
    const s1 = chainFigures(parseChain(stray)); a.eq(json([s1.pc.oiKnown, s1.pc.oi, s1.pain]), "[false,null,null]", "one of eight: not");
    const m = optionsModel({ expiries: nearest(ch.expiries, ch.off, NIGHT_NOW), off: ch.off, expiry: ch.expiry, chain: ch, figures: f, now: NIGHT_NOW, prec: 2 });
    a.eq(m.rows.map(r => `${r.label}=${r.value}`).join("|"), "Straddle at 355=4.59|Implied move=±4.59 (±1.30%)|Implied range=349.48 – 358.66|ATM implied vol.=30.6% est.|Put/call open interest=—|Put/call volume=0.70|Max pain=—");
    a.eq(m.closed, "Market closed: the prices are from the last session (Tue, Nov 24).");
    a.ok(/Last trades/.test(m.rows[0].tip)); a.ok(/Black-Scholes/.test(m.rows[3].tip)); a.ok(/no open interest right now/.test(m.rows[4].tip) && /no open interest right now/.test(m.rows[6].tip));
    a.eq(m.exps.map(x => x.label).join(), "Nov 25,Nov 27,Nov 30,Dec 2"); a.eq(m.exps.map(x => x.on).join(), "true,false,false,false");
    a.eq(m.when, "Expiring Wed, Nov 25 (today)");
    a.eq(m.exps[1].tip, "Options expiring Fri, Nov 27, 2026 (in 2 days)");
    // the chain table: dashes for every quote, volatility and open interest
    const tb = chainTable(ch, f, "call");
    a.eq(tb.rows.map(r => r.strike + (r.atm ? "*" : "")).join(), "350,352.5,355*,357.5"); a.eq(tb.spotAfter, 2);
    a.eq(tb.rows[2].cells.join(), "—,—,1.93,—,—,47K"); a.eq(chainTable(ch, f, "put").rows[0].cells.join(), "—,—,0.93,—,—,48K");
  });

  t.test("item 24: the straddle's Black-Scholes volatility: the textbook values, back and forth, nothing from a price without time value or an option with no time left", a => {
    a.near(straddleValue(100, 100, 0.2), 15.9311, 1e-3, "20 % for a year: call = put = 7.9656");
    a.near(straddleValue(100, 100, 0.1), 7.9755, 1e-3);
    a.near(straddleVol(100, 100, 15.9311, 1), 0.2, 1e-4); a.near(straddleVol(100, 100, 7.9755, 0.25), 0.2, 1e-4, "a quarter of a year: half the move");
    for(const [s, k, v] of [[354.07, 355, 0.016], [50, 52, 0.12], [10, 9, 0.3]]) a.near(straddleVol(s, k, straddleValue(s, k, v), 1), v, 1e-5);
    for(const bad of [[100, 110, 10, 1], [100, 100, 0, 1], [100, 100, 4, 0], [100, 100, NaN, 1], [0, 100, 4, 1], [100, 100, 250, 1]]) a.eq(straddleVol(...bad), null, json(bad));
    // under an hour to the close: not worked out
    const late = { state: "POST", spotAt: expiryClose(E.nov27, EST) - 3000, calls: CALLS().map(x => ({ ...x, bid: 0, ask: 0, lastTradeDate: expiryClose(E.nov27, EST) - 3100 })), puts: PUTS().map(x => ({ ...x, bid: 0, ask: 0, lastTradeDate: expiryClose(E.nov27, EST) - 3100 })) };
    const f = chainFigures(parseChain(answer(late))); a.ok(f.straddle > 0); a.eq(f.iv, null);
  });

  t.test("item 24: expirations: the nearest four that have not expired, today's until 16:15 New York, whatever this computer's zone; the one chosen stays while it is among them", a => {
    const all = [E.nov25, E.nov27, E.dec4, E.dec11, E.dec18, E.jan15];
    a.eq(expiryDay(E.nov25), "2026-11-25"); a.eq(expiryClose(E.nov25, EST), UTC(2026, 11, 25, 21));
    a.eq(expired(E.nov25, EST, UTC(2026, 11, 25, 21, 14) * 1000), false, "16:14"); a.eq(expired(E.nov25, EST, UTC(2026, 11, 25, 21, 15) * 1000), true, "16:15");
    a.eq(nearest(all, EST, NOW).join(), [E.nov25, E.nov27, E.dec4, E.dec11].join()); a.eq(EXPIRIES, 4);
    a.eq(nearest(all, EST, UTC(2026, 11, 25, 22) * 1000).join(), [E.nov27, E.dec4, E.dec11, E.dec18].join(), "after the close the next four");
    a.eq(nearest(null, EST, NOW).length, 0);
    // an expiry after the spring DST change: 16:00 New York is 20:00 UTC, not 21:00 (the offset when fetched)
    const mar15 = Date.UTC(2027, 2, 15) / 1000;
    a.eq(expiryClose(mar15, EST), mar15 + 21 * 3600, "fixed offset: the old behaviour");
    a.eq(expiryClose(mar15, EST, "America/New_York"), mar15 + 20 * 3600, "the zone's offset at the expiry");
    a.eq(parseChain(answer()).tz, "America/New_York", "the answer's zone is kept");
    const e = { expiries: all, off: EST, chosen: null };
    a.eq(shownExpiry(e, NOW), E.nov25); a.eq(shownExpiry({ ...e, chosen: E.dec4 }, NOW), E.dec4);
    a.eq(shownExpiry({ ...e, chosen: E.dec18 }, NOW), E.nov25, "not among the four offered"); a.eq(shownExpiry({ ...e, chosen: E.nov25 }, UTC(2026, 11, 26) * 1000), E.nov27, "expired");
    a.eq(shownExpiry({ expiries: [], off: 0, chosen: null }, NOW), null); a.eq(shownExpiry(null, NOW), null);
    a.eq(daysTo(E.nov25, EST, NOW), 0); a.eq(daysTo(E.nov27, EST, NOW), 2); a.eq(daysTo(E.nov27, EST, UTC(2026, 11, 27, 4, 59) * 1000), 1, "23:59 on the 26th in New York"); a.eq(daysTo(E.nov27, EST, UTC(2026, 11, 27, 5) * 1000), 0);
    a.eq([0, 1, 2, 30].map(inDays).join(), "today,tomorrow,in 2 days,in 30 days");
    a.eq(expiryText(E.dec4, EST, NOW), "Dec 4"); a.eq(expiryText(E.jan15, EST, NOW), "Jan 15, 2027");
    const m = optionsModel({ expiries: [E.jan15], off: EST, expiry: E.jan15, now: NOW });
    a.eq(m.when, "Expiring Fri, Jan 15, 2027 (in 51 days)"); a.eq(m.exps[0].label, "Jan 15");
    a.ok(m.rows.every(r => r.value === "—" && r.tip === "Not loaded yet"), "a chain that is not here yet: dashes, never another expiration's figures");
    a.eq(m.closed, "");
  });

  t.test("item 24: reading odd answers: no options (^GSPC, BTC-USD: 200 with no dates), an unknown symbol, junk; duplicate and unordered dates", a => {
    const none = { optionChain: { result: [{ underlyingSymbol: "^GSPC", expirationDates: [], strikes: [], hasMiniOptions: false, quote: { quoteType: "INDEX", regularMarketPrice: 7201.09, marketState: "PREPRE" }, options: [] }], error: null } };
    const p = parseChain(none); a.eq(p.expiries.length, 0); a.eq(p.rows.length, 0); a.eq(p.expiry, null);
    for(const bad of [null, undefined, {}, "x", [], { optionChain: null }, { optionChain: { result: [] } }, { optionChain: { result: [null] } }, { optionChain: { result: ["x"] } },
                      { optionChain: { result: [{}] } }, { optionChain: { result: [{ expirationDates: null, quote: {}, options: [] }] } }, { optionChain: { result: [{ expirationDates: {} }] } }]) a.eq(parseChain(bad), null, json(bad));
    const o = parseChain({ optionChain: { result: [{ expirationDates: [E.dec4, E.nov27, E.dec4, null, "x", -5], options: [{ expirationDate: "x", calls: [null, 5, { strike: "x" }, { strike: 10 }], puts: {} }] }] } });
    a.eq(o.expiries.join(), [E.nov27, E.dec4].join()); a.eq(o.expiry, null); a.eq(o.rows.length, 1); a.eq(o.rows[0].put, null); a.eq(o.spot, null); a.eq(o.closed, null);
    const f = chainFigures(o); a.eq(json([f.atm, f.move, f.iv, f.pain, f.pc.vol]), "[null,null,null,null,null]");
    a.eq(chainTable(o, f, "call").rows.length, 0, "no price: no table");
    a.eq(moveBand({ chain: o, figures: f, at: NOW, now: NOW }).why, "Not drawn: no implied move for this expiration.");
    // a straddle dearer than the stock (a penny name far out): the range stops at zero
    const g = chainFigures(parseChain(answer({ spot: 4, calls: [c(4, 2.4, 2.6, 2.5, 3, 5, 5)], puts: [c(4, 1.9, 2.1, 2, 3, 5, 5)] })));
    a.eq(g.move.lo, 0); a.near(g.move.hi, 8.5, 1e-9);
  });

  t.test("item 24: the chain table: ten strikes either side of the price, the price's place, strikes and counts short, zero and unknown as dashes", a => {
    const many = []; for(let k = 50; k <= 150; k += 2.5) many.push(k);
    const ch = parseChain(answer({ calls: many.map(k => c(k, 1, 1.2, 1.1, .3, 12345, 6789)), puts: many.map(k => c(k, 1, 1.2, 1.1, 1.234, 0, 0)), spot: 101 }));
    const rows = aroundSpot(ch.rows, ch.spot);
    a.eq(SIDE_STRIKES, 10); a.eq(rows.length, 20); a.eq(rows[0].strike, 77.5); a.eq(rows[9].strike, 100); a.eq(rows[10].strike, 102.5); a.eq(rows[19].strike, 125);
    a.eq(aroundSpot(ch.rows, 100).map(r => r.strike).join(), [75, 77.5, 80, 82.5, 85, 87.5, 90, 92.5, 95, 97.5, 100, 102.5, 105, 107.5, 110, 112.5, 115, 117.5, 120, 122.5].join(), "a strike at the price counts as above, once"); a.eq(aroundSpot(ch.rows, 52).length, 11, "one strike below it");
    a.eq(aroundSpot(ch.rows, null).length, 0);
    const f = chainFigures(ch), t1 = chainTable(ch, f, "call"), t2 = chainTable(ch, f, "put");
    a.eq(t1.spotAfter, 10); a.eq(t1.rows.filter(r => r.atm).map(r => r.strike).join(), "100"); a.eq(t1.rows[0].cells.join(), "1.00,1.20,1.10,30.0%,12K,6.8K");
    a.eq(t2.rows[0].cells.join(), "1.00,1.20,1.10,123%,0,—", "puts: none open (reported), none traded");
    a.eq(["355", "352.5", "17.25", "7200"].join(), [355, 352.5, 17.25, 7200].map(k => strikeText(k).replace(",", "")).join()); a.eq(strikeText(0.5), "0.5");
    a.eq([0, 7, 950, 1000, 4567, 9949, 9950, 46562, 999499, 999500, 1234567, 12345678].map(countText).join(), "0,7,950,1.0K,4.6K,9.9K,10K,47K,999K,1.0M,1.2M,12M"); a.eq(countText(null), "—");
    setGrouping(false); a.eq(strikeText(7200), "7200"); setGrouping(true); a.eq(strikeText(7200), "7,200");
  });

  t.test("item 24: the words: open market no note, each figure's tooltip says how it is worked out; a one-sided market; information only, no advice", a => {
    const ch = parseChain(answer()), f = chainFigures(ch), m = optionsModel({ expiries: nearest(ch.expiries, EST, NOW), off: EST, expiry: E.nov27, chain: ch, figures: f, now: NOW, prec: 2 });
    a.eq(m.rows.map(r => `${r.label}=${r.value}`).join("|"), "Straddle at 100=4.80|Implied move=±4.80 (±4.80%)|Implied range=95.20 – 104.80|ATM implied vol.=32.0%|Put/call open interest=0.81|Put/call volume=0.67|Max pain=100");
    a.eq(m.closed, "");
    a.eq(m.rows[0].tip, "Call 2.50 + put 2.30 at the 100 strike, the nearest to the price 100.00. The middle of bid and ask");
    a.eq(m.rows[4].tip, "655 puts ÷ 810 calls open in this expiration"); a.eq(m.rows[5].tip, "200 puts ÷ 300 calls traded in the latest session");
    for(const st of ["PRE", "POST", "POSTPOST", "CLOSED", "PREPRE"]) a.ok(/^Market closed: the prices are from the last session \(Wed, Nov 25\)\.$/.test(optionsModel({ expiries: [E.nov27], off: EST, expiry: E.nov27, chain: parseChain(answer({ state: st })), figures: f, now: NOW }).closed), st);
    // the market's state now, whatever it was when the chain came; and a session that has opened since
    const mk = o => optionsModel({ expiries: [E.nov27], off: EST, expiry: E.nov27, chain: ch, figures: f, now: NOW, ...o }).closed;
    a.eq(["pre", "post", "closed"].map(s => mk({ session: s })).join(), Array(3).fill("Market closed: the prices are from the last session (Wed, Nov 25).").join()); a.eq(mk({ session: "regular" }) + mk({ session: "unknown" }), "");
    a.eq(mk({ opened: true, session: "regular" }), "The prices are from before this session opened (Wed, Nov 25): Refresh asks for new ones."); a.eq(mk({ opened: true, chain: null, figures: null }), "");
    a.eq(json([openedSince(5, 10, 9), openedSince(5, 10, 10), openedSince(10, 10, 20), openedSince(5, null, 20), openedSince(null, 10, 20)]), "[false,true,false,false,false]");
    const all = [...m.rows.flatMap(r => [r.label, r.value, r.tip]), ...m.exps.map(x => x.tip), m.when, sourceText("Nov 25 11:00 EST")].join(" ");
    a.ok(!/\b(buy|sell|should|recommend|cheap|expensive|bullish|bearish|opportunity|trade now)\b/i.test(all), "no advice wording: " + all);
    a.eq(sourceText("Nov 25 11:00 EST"), "Yahoo option chain, fetched Nov 25 11:00 EST. Quotes may be delayed. Information only."); a.eq(sourceText(""), "Yahoo option chain. Quotes may be delayed. Information only.");
    // no calls open / traded
    const nc = parseChain(answer({ calls: CALLS().map(x => ({ ...x, openInterest: 0, volume: 0 })) })), g = chainFigures(nc);
    const rows = optionsModel({ expiries: [E.nov27], off: EST, expiry: E.nov27, chain: nc, figures: g, now: NOW }).rows;
    a.eq(rows[4].value + rows[5].value, "——"); a.eq(rows[4].tip, "No open calls in this expiration"); a.eq(rows[5].tip, "No calls traded in the last session");
  });

  t.test("item 24: asked only for a stock or an ETF; once, then again on an expiry without its chain, on a failure after a minute, and on a visit when older than five minutes; never because time passed", a => {
    a.eq(OPTION_KINDS.join(), "equity,etf");
    for(const k of ["equity", "etf"]){ a.eq(optionsWanted({ kind: k }), true); a.eq(optionsWanted({ kind: k, ratio: true }), false, "a ratio"); }
    for(const k of ["fund", "index", "crypto", "future", "fx", "other", null, undefined]) a.eq(optionsWanted({ kind: k }), false, String(k));
    const e = (o = {}) => ({ expiries: [E.nov27, E.dec4, E.dec11, E.dec18, E.jan15], off: EST, chosen: null, chains: new Map([[E.nov27, { at: NOW }]]), tried: NOW, inflight: false, failed: null, ...o });
    a.eq(json(optionsDue(null, NOW)), '{"date":null}'); a.eq(json(optionsDue(e({ expiries: null, chains: new Map(), tried: null }), NOW)), '{"date":null}', "asked and superseded: not answered");
    // no options (or refused): not by the clock, and on a visit an hour later at the earliest
    const none = e({ expiries: [], chains: new Map() });
    a.eq(NONE_MS, 3600000); a.eq(optionsDue(none, NOW + 9e9), null); a.eq(optionsDue(none, NOW + NONE_MS - 1, { visit: true }), null); a.eq(json(optionsDue(none, NOW + NONE_MS, { visit: true })), '{"date":null}');
    a.eq(optionsDue(e({ expiries: [], chains: new Map(), failed: "first" }), NOW + RETRY_MS), null, "and that ask failed: an hour again"); a.eq(json(optionsDue(e({ expiries: [], chains: new Map(), tried: null }), NOW, { visit: true })), '{"date":null}');
    a.eq(optionsDue(e({ inflight: true, expiries: null }), NOW), null);
    for(const later of [0, FRESH_MS, 86400000 / 2]) a.eq(optionsDue(e(), NOW + later), null, "held: the clock alone asks nothing");
    a.eq(optionsDue(e(), NOW + FRESH_MS - 1, { visit: true }), null, "a visit to a fresh one"); a.eq(json(optionsDue(e(), NOW + FRESH_MS, { visit: true })), json({ date: E.nov27 }));
    a.eq(json(optionsDue(e({ chosen: E.dec4 }), NOW)), json({ date: E.dec4 }), "another expiration");
    a.eq(json(optionsDue(e(), UTC(2026, 11, 28) * 1000)), json({ date: E.dec4 }), "the first expired meanwhile: the next one's chain");
    // failures
    a.eq(optionsDue(e({ expiries: null, chains: new Map(), failed: "first" }), NOW + RETRY_MS - 1, { visit: true }), null); a.eq(json(optionsDue(e({ expiries: null, chains: new Map(), failed: "first" }), NOW + RETRY_MS)), '{"date":null}');
    a.eq(optionsDue(e({ chosen: E.dec4, failed: E.dec4 }), NOW + RETRY_MS - 1), null); a.eq(json(optionsDue(e({ chosen: E.dec4, failed: E.dec4 }), NOW + RETRY_MS)), json({ date: E.dec4 }));
    a.eq(json(optionsDue(e({ chosen: E.dec11, failed: E.dec4 }), NOW + 1)), json({ date: E.dec11 }), "another one may be asked at once");
    a.eq(optionsDue(e({ failed: E.nov27 }), NOW + RETRY_MS), null, "a refresh that failed: the figures stay, no retry by itself");
    // every date known has expired: the list is asked again on a visit only
    const old = e({ expiries: [E.nov25], chains: new Map() });
    a.eq(optionsDue(old, UTC(2026, 11, 26) * 1000), null); a.eq(json(optionsDue(old, UTC(2026, 11, 26) * 1000, { visit: true })), '{"date":null}');
    a.eq(json(optionsReq("BRK-B")), '{"api":"options?symbol=BRK-B","yahoo":null}'); a.eq(optionsReq("M&M.NS", E.dec4).api, `options?symbol=M%26M.NS&date=${E.dec4}`);
  });

  t.test("item 24: the band's spec: the range and its words; not for an unknown move, an expired chain, or prices from before a session that has opened since", a => {
    const ch = parseChain(answer()), f = chainFigures(ch), b = moveBand({ chain: ch, figures: f, at: NOW, now: NOW });
    a.eq(b.day, "2026-11-27"); a.eq(b.text, "Implied ±4.80% by Nov 27"); a.near(b.lo, 95.2, 1e-9); a.near(b.hi, 104.8, 1e-9); a.eq(b.spot, 100);
    const open = UTC(2026, 11, 25, 14, 30) * 1000;
    a.ok(!moveBand({ chain: ch, figures: f, at: NOW, now: NOW + 3600000, open }).why, "fetched since the open");
    const night = { chain: ch, figures: f, at: UTC(2026, 11, 25, 6) * 1000, open };
    a.ok(!moveBand({ ...night, now: open - 1 }).why, "before the open it is the newest there is"); a.ok(/before the session opened/.test(moveBand({ ...night, now: open }).why));
    a.ok(/expired/.test(moveBand({ chain: ch, figures: f, at: NOW, now: UTC(2026, 11, 27, 21, 15) * 1000 }).why)); a.ok(!moveBand({ chain: ch, figures: f, at: NOW, now: UTC(2026, 11, 27, 21, 14) * 1000 }).why);
    a.ok(/no implied move/.test(moveBand({ chain: ch, figures: { ...f, move: null }, at: NOW, now: NOW }).why)); a.ok(/no implied move/.test(moveBand({ chain: null, figures: null, at: NOW, now: NOW }).why));
    a.eq(moveBand({ chain: parseChain(answer({ expiry: E.jan15 })), figures: f, at: NOW, now: NOW }).text, "Implied ±4.80% by Jan 15, 2027");
    // fix round 1: a snapshot taken while the market traded says its time from a quarter of an hour on; one taken after the close has none
    const aged = (state, ms, stamp = "11:00") => moveBand({ chain: parseChain(answer({ state })), figures: f, at: NOW, now: NOW + ms, stamp }).text;
    a.eq(AGED_MS, 900000); a.eq(aged("REGULAR", AGED_MS - 1), "Implied ±4.80% by Nov 27"); a.eq(aged("REGULAR", AGED_MS), "Implied ±4.80% by Nov 27, as of 11:00"); a.eq(aged(null, AGED_MS), "Implied ±4.80% by Nov 27, as of 11:00", "a state not known");
    for(const st of ["POST", "POSTPOST", "PREPRE", "PRE", "CLOSED"]) a.eq(aged(st, 20 * 3600000), "Implied ±4.80% by Nov 27", st);
    a.eq(aged("REGULAR", AGED_MS, ""), "Implied ±4.80% by Nov 27");
  });

  t.test("item 24 fix round 1: css/app.css: what is hidden in the section is not shown, whatever display a later rule of its own gives it (the expirations, 'Show chain')", a => {
    const rules = [...APP_CSS.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => [m[1].trim().split(/\s*,\s*/), m[2]]);
    const hid = rules.find(([sel]) => sel.includes(".dt-options [hidden]"));
    a.ok(hid && hid[0].includes(".dt-options[hidden]") && /display\s*:\s*none\s*!important/.test(hid[1]), "wins over .dt-options .pf-win{display:flex} and .dt-options .op-toggle{display:inline-flex}");
    a.ok(!rules.some(([sel, body]) => sel.some(s => /\.dt-options|\.op-/.test(s)) && !sel.includes(".dt-options [hidden]") && /display\s*:[^;]*!important/.test(body)), "and nothing of the section's is against it");
  });

  t.test("item 24: how many bars to the expiry's close: D by weekdays, W and M by buckets, intraday by whole days of the fullest day on screen, extended hours to the regular close", a => {
    const D = day => [{ time: "2026-11-20" }, { time: day }];
    a.eq(barsToExpiry(D("2026-11-25"), "1d", "2026-11-27"), 2); a.eq(barsToExpiry(D("2026-11-25"), "1d", "2026-11-25"), 0); a.eq(barsToExpiry(D("2026-11-25"), "1d", "2026-12-04"), 7, "the weekend left out");
    a.eq(barsToExpiry(D("2026-11-23"), "1wk", "2026-11-27"), 0, "this week's own bar"); a.eq(barsToExpiry(D("2026-11-23"), "1wk", "2026-12-18"), 3);
    a.eq(barsToExpiry(D("2026-11-01"), "1mo", "2026-11-27"), 0); a.eq(barsToExpiry(D("2026-11-01"), "1mo", "2027-01-15"), 2);
    // 5m, exchange-local times: two full days of 78 bars and 20 bars of Wednesday
    const day = (d, n, h = 9, mi = 30, ext = null) => Array.from({ length: n }, (_, i) => ({ time: UTC(2026, 11, d, h, mi) + i * 300, ...(ext ? { ext } : {}) }));
    const reg = [...day(23, 78), ...day(24, 78), ...day(25, 20)];
    a.eq(barsToExpiry(reg, "5m", "2026-11-25"), 58, "today's close"); a.eq(barsToExpiry(reg, "5m", "2026-11-27"), 58 + 78 + 78); a.eq(barsToExpiry(reg, "5m", "2026-11-30"), 58 + 2 * 78 + 78, "over the weekend");
    a.eq(barsToExpiry([...day(23, 78), ...day(24, 78)], "5m", "2026-11-24"), 0, "after the close"); a.eq(barsToExpiry(reg, "5m", "2026-11-24"), 0);
    // extended hours: 66 pre, 78 regular, 48 after; Wednesday at the same 20 regular bars
    const full = d => [...day(d, 66, 4, 0, "pre"), ...day(d, 78), ...day(d, 48, 16, 0, "post")], ext = [...full(23), ...full(24), ...day(25, 66, 4, 0, "pre"), ...day(25, 20)];
    a.eq(barsToExpiry(ext, "5m", "2026-11-25"), 58, "to the regular close"); a.eq(barsToExpiry(ext, "5m", "2026-11-27"), 58 + 48 + 192 + 144);
    for(const [bs, d] of [[[], "2026-11-27"], [null, "2026-11-27"], [reg, null]]) a.eq(barsToExpiry(bs, "5m", d), null);
  });

  t.test("item 24 fix round 1: a chart of today's bars so far (1D): the session of the chart's meta says how long a day is, so the band reaches the expiry's close, with and without extended hours", a => {
    const A = (d, h, mi) => UTC(2026, 11, d, h, mi) - EST;                                   // the instant of a New York clock time
    const period = (d, [h1, m1], [h2, m2]) => ({ start: A(d, h1, m1), end: A(d, h2, m2), gmtoffset: EST, timezone: "EST" });
    const meta = (d, close = [16, 0], ext = false, postEnd = [20, 0]) => ({ gmtoffset: EST, currentTradingPeriod: { pre: period(d, [4, 0], [9, 30]), regular: period(d, [9, 30], close), post: period(d, close, postEnd) },
      tradingPeriods: ext ? { pre: [[period(d, [4, 0], [9, 30])]], regular: [[period(d, [9, 30], close)]], post: [[period(d, close, postEnd)]] } : [[period(d, [9, 30], close)]] });
    const S = (...x) => daySession(meta(...x)), H = 3600;
    a.eq(json(S(25)), json({ day: UTC(2026, 11, 25) / 86400, own: [{ kind: "reg", from: 9.5 * H, to: 16 * H }], whole: [{ kind: "reg", from: 9.5 * H, to: 16 * H }] }));
    a.eq(json(S(25, [16, 0], true).whole), json([{ kind: "pre", from: 4 * H, to: 9.5 * H }, { kind: "reg", from: 9.5 * H, to: 16 * H }, { kind: "post", from: 16 * H, to: 20 * H }]));
    const early = S(27, [13, 0], true, [17, 0]);
    a.eq(early.own.map(p => p.to / H).join(), "9.5,13,17"); a.eq(early.whole.map(p => p.to / H).join(), "9.5,16,20", "an early close is that day's only");
    for(const bad of [null, {}, { currentTradingPeriod: null }, { currentTradingPeriod: { regular: {} } }, { currentTradingPeriod: { regular: { start: 5, end: 5 } } }]) a.eq(daySession(bad), null, json(bad));
    a.eq(daySession({ gmtoffset: EST, currentTradingPeriod: { regular: { start: A(25, 9, 30), end: A(25, 16, 0) } } }).own[0].from, 9.5 * H, "a period without its own offset: the meta's");
    // n bars from a New York clock time, exchange-local as the chart holds them
    const run = (d, n, step, h = 9, mi = 30, ext = null) => Array.from({ length: n }, (_, i) => ({ time: UTC(2026, 11, d, h, mi) + i * step, ...(ext ? { ext } : {}) }));
    const B = (bs, iv, d, ses, clock = null) => barsToExpiry(bs, iv, `2026-11-${d}`, ses, clock && UTC(2026, 11, ...clock));
    // Wednesday 11:00, 1m: 90 bars. Today's close 300 bars on, Thursday's 390 more
    const one = run(25, 90, 60);
    a.eq(B(one, "1m", 25, S(25)), 300); a.eq(B(one, "1m", 26, S(25)), 690); a.eq(B(one, "1m", 27, S(25)), 1080); a.eq(B(one, "1m", 30, S(25)), 300 + 3 * 390, "over the weekend");
    a.eq(B(one, "1m", 25, S(25), [25, 11, 0]), 300, "the clock agrees");
    a.eq(B(one, "1m", 24, S(25)), 0);
    // 10:00, 5m / 15m / 30m; 1h (the last hour of the session is half one)
    a.eq(B(run(25, 6, 300), "5m", 25, S(25)), 72); a.eq(B(run(25, 2, 900), "15m", 25, S(25)), 24); a.eq(B(run(25, 1, 1800), "30m", 26, S(25)), 12 + 13);
    a.eq(B(run(25, 1, 3600), "60m", 25, S(25)), 6); a.eq(B(run(25, 1, 3600), "60m", 27, S(25)), 6 + 7 + 7);
    a.eq(B(run(25, 390, 60), "1m", 25, S(25)), 0, "the close"); a.eq(B(run(25, 391, 60), "1m", 25, S(25)), 0, "with Yahoo's row at 16:00"); a.eq(B(run(25, 391, 60), "1m", 27, S(25)), 780);
    a.eq(B(run(25, 391, 60), "1m", 25, S(25), [25, 15, 50]), 0, "a computer's clock that is late"); a.eq(B([...run(24, 391, 60), ...one], "1m", 26, S(25)), 690, "a day is never longer than its session");
    // before the open without extended hours: yesterday's whole day, today's session on the meta
    a.eq(B(run(24, 390, 60), "1m", 25, S(25), [25, 8, 0]), 390); a.eq(B(run(24, 390, 60), "1m", 24, S(25), [25, 8, 0]), 0);
    // extended hours: 07:00, 180 bars of pre-market
    const pre = run(25, 180, 60, 4, 0, "pre"), X = S(25, [16, 0], true);
    a.eq(B(pre, "1m", 25, X), 540); a.eq(B(pre, "1m", 26, X), 540 + 240 + 720);
    const at11 = [...run(25, 330, 60, 4, 0, "pre"), ...one];
    a.eq(B(at11, "1m", 25, X), 300); a.eq(B(at11, "1m", 26, X), 300 + 240 + 720);
    a.eq(B(run(25, 5, 3600, 4, 0, "pre"), "60m", 25, X), 1 + 7, "09:00 is half an hour");
    // after hours: the day of the expiry is over, the evening's bars are still to come
    const evening = [...at11.slice(0, 330), ...run(25, 390, 60), ...run(25, 60, 60, 16, 0, "post")];
    a.eq(B(evening, "1m", 25, X, [25, 17, 0]), 0); a.eq(B(evening, "1m", 27, X, [25, 17, 0]), 180 + 960 + 720);
    // thinly traded extended hours (AAPL's 1m: 170 and 240 of 330 + 240): how many come is what came; what the clock has passed is over
    const thin = [...run(25, 170, 60, 4, 0, "pre"), ...run(25, 390, 60), ...run(25, 100, 60, 16, 0, "post")];
    a.eq(B(thin, "1m", 26, X, [25, 23, 0]), 170 + 390); a.eq(B(thin, "1m", 27, X, [26, 2, 0]), (170 + 390 + 100) + 170 + 390);
    a.eq(B([...run(24, 170, 60, 4, 0, "pre"), ...run(24, 390, 60), ...run(24, 120, 60, 16, 0, "post"), ...run(25, 10, 60, 4, 0, "pre"), ...one], "1m", 26, X, [25, 11, 0]), 300 + 120 + 170 + 390, "with an earlier day loaded: its");
    // a symbol that misses half of its regular minutes
    a.eq(B([...run(24, 195, 120), ...run(25, 45, 120)], "1m", 25, S(25), [25, 11, 0]), Math.round(301 * 195 / 390));
    // an early close (Friday the 27th, 13:00): its own close, the next session a whole one
    const fri = run(27, 90, 60);
    a.eq(B(fri, "1m", 27, S(27, [13, 0]), [27, 11, 0]), 120); a.eq(B(fri, "1m", 30, S(27, [13, 0]), [27, 11, 0]), 120 + 390);
    a.eq(B([...run(24, 390, 60), ...run(25, 390, 60), ...fri], "1m", 27, S(27, [13, 0]), [27, 11, 0]), 120, "whatever the days before were");
    a.eq(B(run(27, 210, 60), "1m", 30, S(27, [13, 0]), [27, 14, 0]), 390, "after it: the next session is whole"); a.eq(B(one, "1m", 25, S(27, [13, 0])), 300, "and it is no other day's close");
    // the page kept open over night: the meta's session may still be yesterday's
    a.eq(B([...run(24, 390, 60), ...one], "1m", 25, S(24), [25, 11, 0]), 300);
    // the days loaded and the session agree: as without one
    const reg = [...run(23, 78, 300), ...run(24, 78, 300), ...run(25, 20, 300)];
    for(const d of [24, 25, 27, 30]) a.eq(B(reg, "5m", d, S(25), [25, 11, 10]), B(reg, "5m", d), "Nov " + d);
    a.eq(B([{ time: "2026-11-24" }, { time: "2026-11-25" }], "1d", 27, S(25)), 2, "D: by weekdays, as before");
  });

  t.test("final audit A7 fix round 1: the chart's interval ends the after-hours part where Yahoo's bars end: at 00:00 UTC for 5 minutes and longer (19:00 New York in winter where the meta says 20:00, 20:00 in summer), at the meta's end for 1m and 2m; a later expiry's band on a winter 1D 5m chart ends at its close (356 bars on, was 380)", a => {
    const H = 3600, EDT = -14400;
    // the meta of a day in New York at offset `off` (EST, or EDT in summer), extended hours on: post from the close to `postEnd`
    const meta = (y, mo, d, off, close = [16, 0], postEnd = [20, 0]) => {
      const A = (h, mi) => UTC(y, mo, d, h, mi) - off, p = ([h1, m1], [h2, m2]) => ({ start: A(h1, m1), end: A(h2, m2), gmtoffset: off, timezone: off === EST ? "EST" : "EDT" });
      return { gmtoffset: off, currentTradingPeriod: { pre: p([4, 0], [9, 30]), regular: p([9, 30], close), post: p(close, postEnd) },
               tradingPeriods: { pre: [[p([4, 0], [9, 30])]], regular: [[p([9, 30], close)]], post: [[p(close, postEnd)]] } };
    };
    const posts = s => s.own.concat(s.whole).filter(x => x.kind === "post").map(x => `${x.from / H}-${x.to / H}`).join(" ");
    const winter = meta(2026, 11, 30, EST), summer = meta(2026, 7, 15, EDT);
    for(const iv of ["5m", "15m", "30m", "60m"]) a.eq(posts(daySession(winter, iv)), "16-19 16-19", "winter " + iv);
    for(const iv of ["1m", "2m"]) a.eq(posts(daySession(winter, iv)), "16-20 16-20", "winter " + iv + ": to the meta's end (19:59 / 19:58)");
    a.eq(posts(daySession(winter)), "16-20 16-20", "no interval: the meta's");
    for(const iv of ["1m", "5m", "60m"]) a.eq(posts(daySession(summer, iv)), "16-20 16-20", "summer " + iv);
    // an early close (Friday 2026-11-27, 13:00; its bars run to 16:55): that day to 17:00, an ordinary winter day to 19:00
    a.eq(posts(daySession(meta(2026, 11, 27, EST, [13, 0], [17, 0]), "5m")), "13-17 16-19");
    a.eq(posts(daySession(meta(2026, 7, 2, EDT, [13, 0], [17, 0]), "5m")), "13-17 16-20", "(a summer one)");
    // A7 entry 2(b): SPY 1D 5m with EXT on Mon 2026-11-30 (EST), last bar 16:15, 16:20 by the clock, the expiry Wed Dec 2:
    // today 16:20-18:55 (32), Tuesday 66 + 78 + 36, Wednesday 66 + 78 to the close
    const run = (y, mo, d, n, step, h, mi, ext = null) => Array.from({ length: n }, (_, i) => ({ time: UTC(y, mo, d, h, mi) + i * step, ...(ext ? { ext } : {}) }));
    const day = (y, mo, d, post = 0) => [...run(y, mo, d, 66, 300, 4, 0, "pre"), ...run(y, mo, d, 78, 300, 9, 30), ...run(y, mo, d, post, 300, 16, 0, "post")];
    const oneDay = day(2026, 11, 30, 4), clock = UTC(2026, 11, 30, 16, 20);
    a.eq(barsToExpiry(oneDay, "5m", "2026-12-02", daySession(winter, "5m"), clock), 32 + 180 + 144, "was 380 (48 after-hours bars a day)");
    a.eq(barsToExpiry(oneDay, "5m", "2026-11-30", daySession(winter, "5m"), clock), 0, "today's expiry: over at 16:00, as before");
    a.eq(barsToExpiry([...day(2026, 11, 25, 36), ...oneDay], "5m", "2026-12-02", daySession(winter, "5m"), clock), 32 + 180 + 144, "with a full winter day loaded (5D; was 357)");
    // the same in summer (Wed 2026-07-15, EDT; the expiry Fri 07-17): 16:20-19:55 (44), Thursday 66 + 78 + 48, Friday to the close
    a.eq(barsToExpiry(day(2026, 7, 15, 4), "5m", "2026-07-17", daySession(summer, "5m"), UTC(2026, 7, 15, 16, 20)), 44 + 192 + 144, "summer: unchanged");
    // 60m in winter (16 bars a day: 04:00-09:00, 09:30-15:30, 16:00-18:00), the 16:00 bar the last, the expiry the next day
    const hours = [...run(2026, 11, 30, 6, 3600, 4, 0, "pre"), ...run(2026, 11, 30, 7, 3600, 9, 30), ...run(2026, 11, 30, 1, 3600, 16, 0, "post")];
    a.eq(barsToExpiry(hours, "60m", "2026-12-01", daySession(winter, "60m"), UTC(2026, 11, 30, 16, 30)), 2 + 6 + 7, "17:00 and 18:00, then Tuesday's 13 to the close");
    // 1m keeps the meta's end (SPY's 1m bars run to 19:59): today 16:16-19:59 (224), Tuesday 330 + 390 + 240, Wednesday 330 + 390
    const mins = [...run(2026, 11, 30, 330, 60, 4, 0, "pre"), ...run(2026, 11, 30, 390, 60, 9, 30), ...run(2026, 11, 30, 16, 60, 16, 0, "post")];
    a.eq(barsToExpiry(mins, "1m", "2026-12-02", daySession(winter, "1m"), UTC(2026, 11, 30, 16, 16)), 224 + 960 + 720);
  });

  t.test("item 24: the switch is a saved setting (optMove), off by default; an older document gets it off", a => {
    a.eq(PREF_DEFAULTS.optMove, false); a.eq(normPrefs(null).optMove, false); a.eq(normPrefs({ optMove: "yes" }).optMove, false); a.eq(withPref(null, "optMove", true).optMove, true);
    a.eq(changedPrefs({}, { optMove: true }).join(), "optMove");
    a.eq(defaultDoc().settings.optMove, false);
    const old = defaultDoc(); delete old.settings.optMove; a.eq(stateFromDoc(normalizeDoc(old)).prefs.optMove, false);
    const on = defaultDoc(); on.settings.optMove = true; a.eq(stateFromDoc(normalizeDoc(on)).prefs.optMove, true);
  });

  /* ---- the chart ---- */
  function target(width, height){
    const calls = { fills: [], text: [], strokes: [], boxes: [], dash: [] };
    let path = [], dash = [];
    const ctx = { font: "", fillStyle: "", strokeStyle: "", lineWidth: 1, textBaseline: "", textAlign: "", save(){}, restore(){}, clip(){},
      setLineDash(d){ dash = d; }, beginPath(){ path = []; }, moveTo(x, y){ path.push([x, y]); }, lineTo(x, y){ path.push([x, y]); }, rect(){},
      roundRect(x, y, w, h){ calls.boxes.push({ x, y, w, h }); }, fill(){}, fillRect(x, y, w, h){ calls.fills.push({ x, y, w, h, style: this.fillStyle }); },
      stroke(){ calls.strokes.push({ path: path.slice(), style: this.strokeStyle, dash: dash.join() }); },
      measureText: s => ({ width: s.length * 6 }), fillText(s, x, y){ calls.text.push({ s, x, y }); } };
    return { calls, useMediaCoordinateSpace: fn => fn({ context: ctx, mediaSize: { width, height } }) };
  }
  const SPEC = { spot: 410, lo: 380, hi: 440, day: "2026-11-27", text: "±7.32% by Nov 27" };

  t.test("item 24: the band's primitive: from the last bar to the expiry's close, dashed edges, hatched neutral fill, one label outside it; cut at the pane's edges; nothing off screen", a => {
    let s = { lastIdx: 10, ahead: 3, yHi: 60, yLo: 120, text: "±2% by Nov 27", t: pal("dark") };
    const prim = createMovePrimitive(() => s), chart = { timeScale: () => ({ logicalToCoordinate: l => l % 1 === 0 ? l * 10 : 0 }) };
    let asked = 0; prim.attached({ chart, requestUpdate: () => asked++ });
    a.eq(prim.paneViews().map(x => x.zOrder()).join(), "bottom,normal", "the band behind every series, its label over the candles, both on the pane's own canvas (the chart image has them)");
    const draw = (W = 400, H = 300) => { const x = target(W, H); prim.renderer().draw(x); return x.calls; };
    let k = draw(), g = prim.geometry();
    a.eq(json([g.x1, g.x2, g.y1, g.y2]), "[100,135,60,120]", "from bar 10 to the right edge of bar 13");
    a.eq(json(k.fills[0]), json({ x: 100, y: 60, w: 35, h: 60, style: pal("dark").moveFill }));
    const hatch = k.strokes.find(x => x.style === pal("dark").moveHatch), edges = k.strokes.find(x => x.dash === "4,3");
    a.ok(hatch && hatch.dash === "" && hatch.path.length >= 10, "a hatch, not a solid zone"); a.ok(hatch.path.every(([, y]) => y === 60 || y === 120));
    a.eq(json(edges.path), json([[100, 60.5], [135, 60.5], [100, 120.5], [135, 120.5], [134.5, 60], [134.5, 120]]), "both edges and the expiry's close"); a.eq(edges.style, pal("dark").moveLine);
    a.eq(k.text.map(x => x.s).join(), "±2% by Nov 27"); a.eq(g.box.y, 60 - 17 - 4, "over its upper edge"); a.ok(g.box.x + g.box.w <= 398);
    // an inverted scale: the same band, its upper edge is the lower price's
    s = { ...s, yHi: 120, yLo: 60 }; draw(); a.eq(json([prim.geometry().y1, prim.geometry().y2]), "[60,120]");
    // the last bar's own bucket holds the expiry (W, M): never thinner than MOVE_MIN_W
    s = { ...s, yHi: 60, yLo: 120, ahead: 0 }; draw(); a.eq(prim.geometry().x2 - prim.geometry().x1, MOVE_MIN_W);
    // no room over it: the label is under it; over a band that fills the pane: inside
    s = { ...s, ahead: 3, yHi: 10 }; draw(); a.eq(prim.geometry().box.y, 124);
    s = { ...s, yHi: -50, yLo: 900 }; k = draw(); a.eq(prim.geometry().box.y, 4); a.eq(json(k.strokes.find(x => x.dash === "4,3").path), json([[134.5, -2], [134.5, 302]]), "no edge on the pane"); a.eq(k.fills[0].h, 304, "cut at the pane");
    // past the right edge: cut there, no line for the expiry; scrolled far: nothing
    s = { ...s, yHi: 60, yLo: 120, ahead: 500 }; k = draw(); a.eq(k.fills[0].w, 300); a.eq(k.strokes.find(x => x.dash === "4,3").path.length, 4); a.ok(prim.geometry().box.x + prim.geometry().box.w <= 398);
    s = { ...s, lastIdx: 100, ahead: 3 }; a.eq(draw().fills.length, 0); a.eq(prim.geometry(), null, "to the right of the view");
    s = { ...s, lastIdx: -30, ahead: 3 }; a.eq(draw().fills.length, 0, "to its left");
    s = { ...s, lastIdx: 10, yHi: 400, yLo: 500 }; a.eq(draw().fills.length, 0, "under it"); s = { ...s, yHi: -90, yLo: -20 }; a.eq(draw().fills.length, 0, "over it");
    // an edge the scale cannot show (zero on a log scale): down to the pane's edge
    s = { ...s, yHi: 100, yLo: null }; k = draw(); a.eq(json([k.fills[0].y, k.fills[0].h]), "[100,202]");
    s = null; a.eq(draw().fills.length, 0); prim.update(); a.eq(asked, 1); prim.detached(); s = { lastIdx: 10, ahead: 3, yHi: 60, yLo: 120, text: "x", t: pal("dark") }; a.eq(draw().fills.length, 0);
    // a distance that would take thousands of lines is cut to the view
    prim.attached({ chart, requestUpdate(){} }); s = { ...s, lastIdx: -5000, ahead: 6000, yHi: 0, yLo: 300 }; k = draw(); a.ok(k.strokes[0].path.length < 260, "hatch lines in view only: " + k.strokes[0].path.length);
  });

  t.test("item 24 fix round 1: the band's label keeps clear of the titles beside the price axis (levels, targets, alerts, compares): left of them, else over, under or at the nearest free height", a => {
    const W = 400, H = 300, w = 100, h = MOVE_LABEL_H, base = { W, H, w, h, y1: 100, y2: 200, L: 300, R: 400 };
    const put = (chips, o = {}) => placeMoveLabel({ ...base, ...o, chips }), chip = (y, cw = 70) => ({ x: W - cw, y, h: 18 });
    const hits = (p, c) => p.x + w > c.x && p.y < c.y + c.h && p.y + h > c.y;
    a.eq(json(put([])), json({ x: 298, y: 79 })); a.eq(json(put(undefined)), json({ x: 298, y: 79 }));
    a.eq(json(put([chip(150)])), json({ x: 298, y: 79 }), "one that is not in its way");
    for(let y = 40; y <= 140; y++){ const c = chip(y), p = put([c]); a.ok(!hits(p, c) && p.y === 79 && p.x >= 2, "a title at " + y + ": " + json(p)); }
    a.eq(json(put([chip(80)])), json({ x: 400 - 70 - 4 - w, y: 79 }), "left of it, at the same height"); a.eq(put([chip(70, 60), chip(88, 130)]).x, 400 - 130 - 4 - w, "of the widest of two");
    a.eq(put([chip(80)], { L: 20, R: 180 }).x, 80, "a band that ends left of them keeps its label at its end");
    // a narrow pane (a phone): no room left of a title: under the band, else the nearest free height, else where it was
    const ph = { W: 200, H: 300, R: 200, L: 150 }, pc = (y, cw = 110) => ({ x: 200 - cw, y, h: 18 });
    a.eq(json(put([pc(80)], ph)), json({ x: 98, y: 204 })); a.eq(json(put([pc(80), pc(204)], ph)), json({ x: 98, y: 104 }), "inside");
    const three = [pc(80), pc(104), pc(204)], p3 = put(three, ph); a.ok(three.every(c => !(p3.x + w > c.x && p3.y < c.y + c.h && p3.y + h > c.y)) && p3.x === 98 && p3.y >= 2 && p3.y + h <= 298, json(p3)); a.eq(p3.y, 80 - h - 3); a.eq(json(put([...three].reverse(), ph)), json(p3), "the nearest, in whatever order they come");
    const full = Array.from({ length: 17 }, (_, i) => pc(i * 18)); a.eq(json(put(full, ph)), json({ x: 98, y: 79 }), "no room at all: as without them");
    // no room over the band; a band that fills the pane
    a.eq(put([chip(204)], { y1: 10 }).y, 204); a.eq(put([chip(204)], { y1: 10 }).x, 226); a.eq(put([], { y1: -50, y2: 900 }).y, 4); a.eq(put([chip(0)], { y1: -50, y2: 900 }).x, 226);
    // through the primitive: the titles' widths are measured (6 px a letter in the fake, 8 px of padding)
    const s = { lastIdx: 10, ahead: 3, yHi: 60, yLo: 120, text: "±2% by Nov 27", titles: () => [{ at: 48, title: "Resistance" }], t: pal("dark") }, prim = createMovePrimitive(() => s);
    prim.attached({ chart: { timeScale: () => ({ logicalToCoordinate: l => l * 10 }) }, requestUpdate(){} });
    const box = width => { prim.renderer().draw(target(width, 300)); return prim.geometry().box; };
    a.eq(json(box(140)), json({ x: 48, y: 124, w: 90, h }), "no room left of it in so narrow a pane: under the band"); a.eq(box(190).x + box(190).w, 190 - 68 - 4, "left of the 68 px title"); a.eq(box(400).x + box(400).w, 190, "the title is far off at the pane's edge");
    for(const [at, hit] of [[31, true], [63, true], [27, false], [68, false]]){ s.titles = () => [{ at, title: "Resistance" }]; a.eq(box(190).x + box(190).w, hit ? 190 - 68 - 4 : 188, "a title " + at + " px down, 9 px either side of it"); }
    s.titles = () => []; a.eq(json(box(140)), json({ x: 48, y: 39, w: 90, h }));
  });

  t.test("item 24: the band's colours: neutral in every theme and scheme, never item 35's zones; edges read 3:1 (tools/contrast.mjs)", a => {
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS){
      const p = pal(th, sc);
      a.eq(p.missing.length, 0); a.ok(![p.rewardZone, p.riskZone, p.up, p.down, p.draw, p.alertLine, p.posLine].some(x => x === p.moveLine || x === p.moveFill || x === p.moveHatch), `${th}/${sc}`);
      a.ok(/^rgba\(/.test(p.moveFill) && /^rgba\(/.test(p.moveHatch) && p.moveFill !== p.moveHatch);
    }
  });

  t.test("item 24: the chart view's setMove: on that symbol's bars only, apart from the user's lines, in the auto-scale and on the price axis while it is in view, kept across a type swap, off the series before it goes", a => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ symbol: "AAPL", meta: { symbol: "AAPL", chartPreviousClose: 99 }, prefs: { watermark: "off" } });
    m.candles = bars(300).map((b, i, l) => ({ ...b, time: new Date(UTC(2026, 11, 24) * 1000 - (l.length - 1 - i) * 86400000).toISOString().slice(0, 10) }));
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf });
    a.eq(v.setMove("AAPL", SPEC), true, "before the chart exists: kept for it");
    v.setData({ prec: 2 }); raf.flush();
    const main = f.charts[0], prim = v.movePrimitive(), host = () => main.series.filter(s => s.primitives.includes(prim));
    main.plot = { width: 800, height: 1000 };
    const ms = () => main.series.find(s => !s.removed && s.options.priceFormat?.type === "price" && s.options.autoscaleInfoProvider && (s.kind === "Candlestick" || s.kind === "Area"));
    a.ok(host().length === 1 && host()[0] === ms(), "on the main series");
    a.eq(json(v.moveInfo()), json({ sym: "AAPL", spec: SPEC, ahead: 3, inView: true }), "Tuesday the 24th to Friday the 27th");
    const x = target(5000, 1000); prim.renderer().draw(x);
    a.eq(x.calls.text.map(q => q.s).join(), SPEC.text); a.eq(json([prim.geometry().x1, prim.geometry().x2, prim.geometry().y1, prim.geometry().y2]), json([2990, 3025, 380, 440]), "the fake's y is the price, 10 px a bar");
    // the same again: nothing; something else: a repaint
    const ups = () => main.series.reduce((n, s) => n + s.primitiveUpdates, 0), u0 = ups();
    a.eq(v.setMove("aapl", { ...SPEC }), false); a.eq(ups(), u0);
    a.eq(v.setMove("AAPL", { ...SPEC, text: "other" }), true); a.ok(ups() > u0); v.setMove("AAPL", SPEC);
    // in the auto-scale by item 23's rule, and the edges' prices on the axis, without a title
    const prov = () => ms().options.autoscaleInfoProvider, rng = (lo, hi) => prov()(() => ({ priceRange: { minValue: lo, maxValue: hi } })).priceRange;
    a.eq(json(rng(300, 400)), json({ minValue: 300, maxValue: 440 })); a.eq(json(rng(399, 401)), json({ minValue: 399, maxValue: 401 }), "never squeezing the candles");
    a.eq(v.axisInfo().list.map(l => `${l.keys.join()}@${l.text}${l.title}`).sort().join("|"), "moveHi@440.00|moveLo@380.00");
    // not a price line, never among the user's
    a.eq(ms().lines.filter(l => l.options.price === 440 || l.options.price === 380).length, 0);
    v.setPriceLines([300]); a.eq(v.moveInfo().spec.hi, 440); v.setPriceLines([]);
    // scrolled back: not in view, so neither in the scale nor on the axis
    main.userRange({ from: 10, to: 120 }); raf.flush();
    a.eq(v.moveInfo().inView, false); a.eq(json(rng(300, 400)), json({ minValue: 300, maxValue: 400 })); a.eq(v.axisInfo().list.length, 0);
    main.userRange({ from: 200, to: 304 }); raf.flush(); a.eq(v.moveInfo().inView, true);
    main.userRange({ from: 310, to: 400 }); raf.flush(); a.eq(v.moveInfo().inView, false, "past it");
    // what the user just asked for is brought into view: the missing bars, never more than a fifth of the view
    main.userRange({ from: 100, to: 300 }); raf.flush(); a.eq(v.revealMove(), true); raf.flush();
    a.eq(json(main.timeScale().getVisibleLogicalRange()), json({ from: 103, to: 303 }), "to the expiry's close and a little past it"); a.eq(v.revealMove(), false, "all in view");
    main.userRange({ from: 290, to: 300 }); raf.flush(); a.eq(v.revealMove(), false, "three bars are more than a fifth of ten");
    main.userRange({ from: 10, to: 120 }); raf.flush(); a.eq(v.revealMove(), false, "scrolled back: left alone");
    main.userRange({ from: 200, to: 304 }); raf.flush();
    // a tick that adds a bar moves it on (the 25th: two bars left)
    const nb = { ...m.candles[299], time: "2026-11-25" };
    m.candles.push(nb); v.tickBars([nb]); raf.flush(); a.eq(v.moveInfo().ahead, 2);
    // a type swap takes it along; a theme needs nothing (its palette is read at draw time)
    m.type = "area"; v.setType(); raf.flush();
    a.ok(host().length === 1 && host()[0].kind === "Area" && !main.removedWithPrimitive, "moved with a type swap");
    m.theme = "light"; v.applyTheme(); const y = target(5000, 1000); prim.renderer().draw(y); a.eq(y.calls.fills[0].style, pal("light").moveFill);
    // another symbol's bars: not drawn on them; null: none
    m.symbol = "BTC-USD"; m.meta = { symbol: "BTC-USD", chartPreviousClose: 99 }; v.setData({ prec: 2 }); raf.flush();
    a.eq(v.moveInfo(), null); const z = target(5000, 1000); prim.renderer().draw(z); a.eq(z.calls.fills.length, 0); a.eq(json(rng(300, 400)), json({ minValue: 300, maxValue: 400 }));
    m.symbol = "AAPL"; m.meta = { symbol: "AAPL", chartPreviousClose: 99 }; v.setData({ prec: 2 }); raf.flush(); a.ok(v.moveInfo());
    for(const bad of [null, {}, { ...SPEC, hi: NaN }, { ...SPEC, lo: 500 }, { ...SPEC, day: "" }, { ...SPEC, hi: 0, lo: -5 }]){ v.setMove("AAPL", bad); a.eq(v.moveInfo(), null, json(bad)); v.setMove("AAPL", SPEC); }
    v.setMove("AAPL", { ...SPEC, lo: 0 }); a.eq(json(rng(300, 400)), json({ minValue: 300, maxValue: 440 }), "zero is no level of the scale"); a.eq(v.axisInfo().list.length, 1);
    v.dispose(); const d = target(5000, 1000); prim.renderer().draw(d); a.eq(d.calls.fills.length, 0);
  });

  t.test("item 24 fix round 1: the chart view: a 1D chart at 11:00 draws the band to the session's close, to the next day's with its expiry, and follows the meta's session; its label is clear of the titles the axis really has", a => {
    const at = (h, mi) => UTC(2026, 11, 25, h, mi) - EST, raf = frames(), f = fakeLwc({ raf }), clock = { now: at(11, 0) };
    const m = model({ symbol: "AAPL", interval: "1m", prefs: { watermark: "off" }, ind: { vol: true },
      meta: { symbol: "AAPL", gmtoffset: EST, exchangeTimezoneName: "America/New_York", chartPreviousClose: 99, currentTradingPeriod: { regular: { start: at(9, 30), end: at(16, 0), gmtoffset: EST } } } });
    m.candles = bars(90, { start: 350 }).map((b, i) => ({ ...b, time: UTC(2026, 11, 25, 9, 30) + i * 60, ts: at(9, 30) + i * 60 }));
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf, now: () => clock.now * 1000 });
    const today = { ...SPEC, day: "2026-11-25" };
    v.setMove("AAPL", today); v.setData({ prec: 2 }); raf.flush();
    const main = f.charts[0], prim = v.movePrimitive(); main.plot = { width: 800, height: 1000 };
    a.eq(v.moveInfo().ahead, 300, "five hours of minutes");
    v.setMove("AAPL", { ...SPEC, day: "2026-11-26" }); a.eq(v.moveInfo().ahead, 690);
    v.setMove("AAPL", today); main.userRange({ from: 0, to: 100 }); raf.flush();
    prim.renderer().draw(target(5000, 1000)); a.eq(prim.geometry().x2 - prim.geometry().x1, 3005, "300 bars and a half of 10 px, not the 10 px it is at least");
    // a tick merged into the meta in place: an early close; the clock past the close with no bar since
    m.meta.currentTradingPeriod = { regular: { start: at(9, 30), end: at(13, 0), gmtoffset: EST } }; a.eq(v.moveInfo().ahead, 120);
    m.meta.currentTradingPeriod = { regular: { start: at(9, 30), end: at(16, 0), gmtoffset: EST } }; a.eq(v.moveInfo().ahead, 300);
    clock.now = at(16, 30); a.eq(v.moveInfo().ahead, 0); clock.now = at(11, 0); a.eq(v.moveInfo().ahead, 300);
    // the auto levels' titles beside the axis (the fake's y is the price: the label of a band up to 440 is at 380 - 21)
    const draw = W => { prim.renderer().draw(target(W, 1000)); return prim.geometry().box; }, free = draw(1000), title = "Resistance";
    a.eq(free.x + free.w, 998, "the prices of its own edges stay on the axis: not in its way");
    v.setLevels("AAPL", [{ key: "r", price: free.y + 9, title, group: "levels" }]); raf.flush();
    const l = v.axisInfo().list.find(x => x.title === title); a.ok(l, "its title is on the axis"); a.eq(v.axisInfo().names.length, 0);
    const box = draw(1000); a.eq(box.y, free.y); a.eq(box.x + box.w, 1000 - (title.length * 6 + 8) - 4, "left of the 68 px title");
    // a compare's name, which the library writes there
    v.setLevels("AAPL", []); v.setCompares([{ sym: "QQQ", ci: 0, bars: m.candles.map(b => ({ ...b, close: free.y + 9 })), interval: "1m" }]); raf.flush();
    const nm = v.axisInfo().names; a.eq(nm.map(x => x.title).join(), "QQQ"); a.eq(nm[0].at, free.y + 9);
    const q = draw(1000); a.eq(q.y, free.y); a.eq(q.x + q.w, 1000 - (3 * 6 + 8) - 4);
    v.setCompares([]); raf.flush(); a.eq(JSON.stringify(draw(1000)), JSON.stringify(free));
    v.dispose();
  });

  t.test("final audit A7 fix round 1: the chart view gives the session its interval: SPY 1D 5m with extended hours on Mon 2026-11-30 (EST) at 16:20, the expiry Wed Dec 2: 356 bars ahead (Yahoo's winter evening ends at 19:00), not 380; the same chart at 1m keeps the meta's 20:00", a => {
    const at = (h, mi) => UTC(2026, 11, 30, h, mi) - EST, raf = frames(), f = fakeLwc({ raf }), clock = { now: at(16, 20) };
    const p = ([h1, m1], [h2, m2]) => ({ start: at(h1, m1), end: at(h2, m2), gmtoffset: EST, timezone: "EST" });
    const ctp = { pre: p([4, 0], [9, 30]), regular: p([9, 30], [16, 0]), post: p([16, 0], [20, 0]) };
    const meta = { symbol: "SPY", gmtoffset: EST, exchangeTimezoneName: "America/New_York", chartPreviousClose: 99, currentTradingPeriod: ctp,
                   tradingPeriods: { pre: [[ctp.pre]], regular: [[ctp.regular]], post: [[ctp.post]] } };
    const run = (n, step, h, mi, ext) => bars(n, { start: 700 }).map((b, i) => ({ ...b, time: UTC(2026, 11, 30, h, mi) + i * step, ts: at(h, mi) + i * step, ...(ext ? { ext } : {}) }));
    const m = model({ symbol: "SPY", interval: "5m", prepost: true, prefs: { watermark: "off" }, meta });
    m.candles = [...run(66, 300, 4, 0, "pre"), ...run(78, 300, 9, 30), ...run(4, 300, 16, 0, "post")];
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf, now: () => clock.now * 1000 });
    v.setMove("SPY", { ...SPEC, day: "2026-12-02" }); v.setData({ prec: 2 }); raf.flush();
    a.eq(v.moveInfo().ahead, 32 + 180 + 144, "A7 entry 2(b) read 380");
    m.interval = "1m";
    m.candles = [...run(330, 60, 4, 0, "pre"), ...run(390, 60, 9, 30), ...run(16, 60, 16, 0, "post")]; clock.now = at(16, 16);
    v.setData({ prec: 2 }); raf.flush();
    a.eq(v.moveInfo().ahead, 224 + 960 + 720, "1m: to 19:59, as Yahoo's 1m bars run");
    v.dispose();
  });
}
