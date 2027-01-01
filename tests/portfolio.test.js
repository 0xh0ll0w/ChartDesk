/* Item 28: the portfolio's maths (js/portfolio-model.js: FIFO lots, realised gains short / long term,
   average cost, cash and money paid in, day P/L, allocation, the equity curve with splits, TWR,
   XIRR, CSV import and duplicates), the chart's trade markers (js/events.js) and average-cost line
   (js/chart.js on the fake lightweight-charts), the Holdings list (js/watchlists-model.js) and the
   prefs. Every expected value is worked out by hand here, not by the code under test.
   The plan's Accept case (three buys and one partial sell, checked against a hand calculation) is
   the first test; it runs in Node (tests/run.mjs) and on the self-test page (tests/indicators.html). */
import { buildBook, portfolioView, dayChangeOf, txErrors, normTx, sortTxs, cashOf, isLongTerm, createLedger, openSymbols,
         sortRows, parseSort, nextSort, allocation, donutPaths, typeWord, splitDays, tradedFactor, missingSplits, xirr, twr,
         annualised, equityCurve, tradeItems, tradeTip, avgCostLine, positionReadout, money, signedPct, trimNum, parseCsv,
         guessMapping, headerSig, parseNumber, parseDateText, guessDateFormat, actionOf, mapRows, txKey, markDuplicates,
         rememberMapping, newId, isDay, ALLOC_VIEWS, TX_SYMBOL_RE, MAPPINGS_MAX, POSITION_COLUMNS, SORT_IDS,
         cleanAccountName, sameAccount, ACCOUNT_NAME_MAX, currencyOfSymbol } from "../js/portfolio-model.js";
import { KIND_ORDER, KIND_TEXT, markSide, markShape, markColorKey, groupMarks, placeOnBars, tipLines, thinned, TRADE_TIP_MAX } from "../js/events.js";
import { createChartView, posLineOptions, createEquityChart, equitySeriesSpecs } from "../js/chart.js";
import { syncHoldingsList, deleteList, duplicateList, renameList, needsSeed } from "../js/watchlists-model.js";
import { normPrefs, PREF_DEFAULTS, PF_ALLOC, PF_SORT_RE } from "../js/prefs.js";
import { defaultDoc, normalizeDoc, SYMBOL_RE } from "../js/userdata.js";
import { fakeLwc, frames, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";

const T = (id, date, type, symbol, qty, price, fees = 0, account = "a1", note = "") => ({ id, date, type, symbol, qty, price, fees, account, note });
/** The plan's case: three buys and one partial sell of the same symbol. */
const PLAN_CASE = [
  T("t1", "2024-01-02", "buy", "XYZ", 10, 100, 1),
  T("t2", "2024-03-01", "buy", "XYZ", 5, 120, 1),
  T("t3", "2024-06-03", "buy", "XYZ", 10, 90, 0),
  T("t4", "2025-02-03", "sell", "XYZ", 12, 130, 2),
];
/** Weekday daily bars {time, close} from `from` to `to`; close(day, i). */
function weekdays(from, to, close){
  const out = [];
  for(let t = Date.parse(from + "T00:00:00Z"), i = 0; t <= Date.parse(to + "T00:00:00Z"); t += 86400000){
    const d = new Date(t), w = d.getUTCDay();
    if(w === 0 || w === 6) continue;
    const day = d.toISOString().slice(0, 10);
    out.push({ time: day, close: close(day, i++) });
  }
  return out;
}

export default function(t){
  t.test("item 28 Accept: three buys and one partial sell: shares, FIFO realised gain, average cost and unrealised P/L by hand", a => {
    const b = buildBook(PLAN_CASE);
    a.eq(b.positions.length, 1);
    const p = b.positions[0];
    // FIFO: the sell of 12 takes lot 1 (10 at (1000 + 1) / 10 = 100.10) and 2 of lot 2 ((600 + 1) / 5 = 120.20)
    a.near(p.shares, 13, 1e-12, "25 bought, 12 sold");
    // left: 3 of lot 2 (3 x 120.20 = 360.60) and lot 3 (10 x 90 = 900.00)
    a.near(p.cost, 1260.6, 1e-9, "cost basis of what is left");
    a.near(p.avgCost, 1260.6 / 13, 1e-9, "average cost 96.9692…");
    a.eq(p.lots.length, 2); a.near(p.lots[0].qty, 3, 1e-12); a.eq(p.lots[0].date, "2024-03-01"); a.near(p.lots[1].qty, 10, 1e-12);
    // proceeds 12 x 130 - 2 = 1558; cost of the 12 = 1001 + 240.40 = 1241.40; gain 316.60
    a.eq(b.realized.length, 1);
    const g = b.realized[0];
    a.near(g.proceeds, 1558, 1e-9); a.near(g.cost, 1241.4, 1e-9); a.near(g.gain, 316.6, 1e-9);
    // lot 1 (bought 2024-01-02, sold 2025-02-03: over a year) long term: 10/12 x 1558 - 1001 = 297.3333
    // lot 2 (bought 2024-03-01: under a year) short term: 2/12 x 1558 - 240.40 = 19.2667
    a.near(g.lt, 10 / 12 * 1558 - 1001, 1e-9, "long-term part"); a.near(g.st, 2 / 12 * 1558 - 240.4, 1e-9, "short-term part");
    a.near(g.lt + g.st, g.gain, 1e-9);
    // at a last price of 110: value 1430, unrealised 1430 - 1260.60 = 169.40 (+13.44%)
    const v = portfolioView(b, () => ({ price: 110, chg: 10 }), { year: "2025" });
    const r = v.rows[0];
    a.near(r.value, 1430, 1e-9); a.near(r.totalPL, 169.4, 1e-9); a.near(r.totalPct, 169.4 / 1260.6 * 100, 1e-9);
    a.near(v.summary.unrealized, 169.4, 1e-9);
    a.near(v.summary.realizedYTD, 316.6, 1e-9, "sold in 2025: this year's"); a.near(v.summary.realizedYTDlt, g.lt, 1e-9);
    a.eq(portfolioView(b, () => ({ price: 110, chg: 10 }), { year: "2026" }).summary.realizedYTD, 0, "not in 2026's");
    // the buys were paid for with money paid in (no deposit recorded), the sale's proceeds stay as cash
    a.near(b.cash, 1558, 1e-9);
    a.eq(b.flows.map(f => f.amount).join(), "1001,601,900", "each buy's cost counted as money paid in on its day");
    a.ok(b.flows.every(f => f.implicit));
    // the legend's words and the chart's line
    a.eq(positionReadout(p, 110).text, "Position 13 sh · avg 96.97 · P/L +$169.40 (+13.4%)");
    a.eq(avgCostLine(p, 110, v2 => v2.toFixed(2)).title, "Avg cost 96.97 · +13.4%");
  });

  t.test("item 28 Accept: day P/L equals the sum over positions of shares × the day change of one share", a => {
    const txs = [T("a", "2026-01-05", "buy", "AAA", 10, 50), T("b", "2026-02-05", "buy", "BBB", 3.5, 200), T("c", "2026-03-05", "buy", "CCC", 7, 10),
                 T("d", "2026-04-01", "sell", "AAA", 4, 60), T("e", "2026-05-01", "deposit", "", 0, 1000)];
    const figs = { AAA: { price: 55, change: -1.25 },              // the quote's own change
                   BBB: { price: 210, chg: 5 },                    // from the percent: 210 - 210 / 1.05 = 10
                   CCC: { price: 9 } };                            // no change known
    const v = portfolioView(buildBook(txs), s => figs[s], { year: "2026" });
    const by = Object.fromEntries(v.rows.map(r => [r.sym, r]));
    a.near(by.AAA.dayPL, 6 * -1.25, 1e-12); a.near(by.BBB.dayPL, 3.5 * 10, 1e-9); a.eq(by.CCC.dayPL, null);
    a.near(v.summary.dayPL, 6 * -1.25 + 3.5 * 10, 1e-9, "the sum of the rows that have a change");
    a.near(dayChangeOf({ price: 210, chg: 5 }), 10, 1e-9); a.eq(dayChangeOf({ price: 1, chg: -100 }), null);
    // the day's percent: over the value the day started at (positions less their day P/L, and cash)
    const prev = (by.AAA.value - by.AAA.dayPL) + (by.BBB.value - by.BBB.dayPL) + by.CCC.value + v.summary.cash;
    a.near(v.summary.dayPct, v.summary.dayPL / prev * 100, 1e-9);
    a.near(v.summary.cash, 6 * 0 + 4 * 60 + 1000, 1e-9, "the sale's proceeds and the deposit (the buys came from money paid in)");
    // weights of the positions over positions + cash
    const base = by.AAA.value + by.BBB.value + by.CCC.value + v.summary.cash;
    a.near(by.BBB.weight, by.BBB.value / base * 100, 1e-9);
  });

  t.test("item 28 ledger: cash first, then money paid in; dividends, withdrawals, splits, an oversell, accounts", a => {
    const txs = [T("d", "2026-01-02", "deposit", "", 0, 1000, 0, "a1"), T("b1", "2026-01-03", "buy", "QQQ", 2, 400, 1, "a1"),
                 T("b2", "2026-01-05", "buy", "QQQ", 1, 410, 0, "a1"), T("v", "2026-02-01", "dividend", "QQQ", 3, 0.5, 0.15, "a1"),
                 T("w", "2026-02-02", "withdrawal", "", 0, 100, 0, "a1"), T("s", "2026-03-02", "split", "QQQ", 2, 0, 0, "a1"),
                 T("x", "2026-03-03", "sell", "QQQ", 10, 210, 0, "a1"), T("o", "2026-01-03", "buy", "IWM", 1, 200, 0, "a2")];
    const b = buildBook(txs, { account: "a1" });
    // 1000 in; buy 801 from cash (199 left); buy 410: 211 more paid in, cash 0; dividend 1.50 - 0.15; withdraw 100
    a.eq(b.flows.map(f => f.amount).join(), "1000,211,-100");
    a.eq(b.flows.map(f => !!f.implicit).join(), "false,true,false");
    // split 2:1: 3 shares -> 6, cost unchanged (1211); the sell of 10 sells 6, flagged
    a.ok(b.issues.get("x")?.includes("4 more QQQ"), "the oversell is flagged: " + b.issues.get("x"));
    a.eq(b.positions.length, 0); a.eq(b.closed.join(), "QQQ");
    a.near(b.realized[0].qty, 6, 1e-12); a.near(b.realized[0].cost, 1211, 1e-9);
    a.near(b.realized[0].proceeds, 2100 * 6 / 10, 1e-9, "the matched share of the proceeds");
    a.near(b.cash, 0 + 1.35 - 100 + 2100, 1e-9, "all proceeds are cash");
    a.near(cashOf(txs[3]), 1.35, 1e-12);
    a.eq(buildBook(txs, { account: "a2" }).positions.map(p => p.sym).join(), "IWM", "one account");
    a.eq(buildBook(txs).positions.map(p => p.sym).join(), "IWM", "all accounts");
    a.eq(openSymbols(txs).join(), "IWM");
    // a split with no shares held is flagged; a reverse split
    const r = buildBook([T("b", "2026-01-02", "buy", "TQQQ", 10, 5), T("s", "2026-02-02", "split", "TQQQ", 0.1, 0), T("z", "2026-02-03", "split", "SPY", 2, 0)]);
    a.near(r.positions[0].shares, 1, 1e-12); a.near(r.positions[0].avgCost, 50, 1e-9); a.ok(r.issues.has("z"));
    // a day's order: split, deposit, buy, sell (a same-day round trip is matched)
    a.eq(sortTxs([T("s", "2026-01-02", "sell", "X", 1, 2), T("b", "2026-01-02", "buy", "X", 1, 1), T("p", "2026-01-02", "split", "X", 2, 0)]).map(x => x.id).join(), "p,b,s");
    // long term = after the one-year anniversary
    a.eq(isLongTerm("2024-01-02", "2025-01-02"), false); a.eq(isLongTerm("2024-01-02", "2025-01-03"), true);
    a.eq(isLongTerm("2024-02-29", "2025-02-28"), false); a.eq(isLongTerm("2024-02-29", "2025-03-01"), true);
    a.ok(createLedger().totalCash() === 0);
  });

  t.test("item 28 transactions: validation, normal form, ids", a => {
    const errs = (tx, o) => txErrors(tx, o).map(e => e.field).join();
    a.eq(errs(T("", "2026-03-02", "buy", "AAPL", 10, 310.25), { today: "2026-11-22" }), "");
    a.eq(errs(T("", "2026-12-01", "buy", "AAPL", 10, 1), { today: "2026-11-22" }), "date", "not after today");
    a.eq(errs(T("", "2026-02-31", "buy", "AAPL", 10, 1)), "date", "no such day");
    a.eq(errs(T("", "2026-03-02", "buy", "", 10, 1)), "symbol");
    a.eq(errs(T("", "2026-03-02", "buy", "AAPL/SPY", 10, 1)), "symbol", "a ratio is no symbol to hold");
    a.eq(errs(T("", "2026-03-02", "sell", "AAPL", 0, 1)), "qty");
    a.eq(errs(T("", "2026-03-02", "buy", "AAPL", 1, -1, -2)), "fees,price");
    a.eq(errs(T("", "2026-03-02", "split", "AAPL", 1, 0)), "qty", "a ratio of 1 is no split");
    a.eq(errs(T("", "2026-03-02", "dividend", "AAPL", 0, 0)), "price");
    a.eq(errs(T("", "2026-03-02", "deposit", "", 0, 500)), "");
    a.eq(errs({ ...T("", "2026-03-02", "buy", "AAPL", 1, 1), qty: "abc" }), "qty,qty");
    a.eq(errs({ ...T("", "2026-03-02", "buy", "AAPL", 1, 1), account: "zz" }, { accounts: [{ id: "a1", name: "B" }] }), "account");
    a.eq(errs({ date: "2026-03-02" }), "type");
    const n = normTx({ type: "deposit", symbol: "aapl", qty: "3", price: "12.5", date: " 2026-01-02 ", note: "x".repeat(600) });
    a.eq(n.symbol, "", "cash has no symbol"); a.eq(n.qty, 3); a.eq(n.price, 12.5); a.eq(n.date, "2026-01-02"); a.eq(n.note.length, 500);
    a.eq(normTx({ type: "buy", symbol: " msft " }).symbol, "MSFT");
    a.eq(newId("t", ["t1", "t2", "t4"]), "t5", "the next free number past the count");
    a.eq(newId("a", []), "a1");
    a.ok(isDay("2024-02-29") && !isDay("2026-02-29") && !isDay("2026-1-2"));
    a.eq(TX_SYMBOL_RE.source, SYMBOL_RE.source, "the server's symbol rule");
  });

  t.test("item 28 positions table: sort keys, unknown values last, the columns", a => {
    const rows = [{ sym: "B", value: 10, dayPL: null }, { sym: "A", value: 30, dayPL: -2 }, { sym: "C", value: null, dayPL: 5 }];
    a.eq(sortRows(rows, "value:desc").map(r => r.sym).join(), "A,B,C");
    a.eq(sortRows(rows, "value:asc").map(r => r.sym).join(), "B,A,C", "no price: last either way");
    a.eq(sortRows(rows, "dayPL:desc").map(r => r.sym).join(), "C,A,B");
    a.eq(sortRows(rows, "sym:asc").map(r => r.sym).join(), "A,B,C");
    a.eq(JSON.stringify(parseSort("bogus")), JSON.stringify({ key: "value", dir: "desc" }));
    a.eq(nextSort("value:desc", "value"), "value:asc"); a.eq(nextSort("value:desc", "sym"), "sym:asc"); a.eq(nextSort("sym:asc", "dayPL"), "dayPL:desc");
    for(const id of SORT_IDS) a.ok(PF_SORT_RE.test(id + ":asc"), "prefs accept " + id);
    a.ok(!PF_SORT_RE.test("spark:asc"), "the sparkline column does not sort");
    a.eq(POSITION_COLUMNS.map(c => c.id).join(), "sym,shares,avgCost,last,value,dayPL,totalPL,totalPct,weight,spark", "the plan's columns");
  });

  t.test("item 28 allocation: by position, type and sector; Other past eight; Cash; the donut's paths", a => {
    const rows = "ABCDEFGHIJ".split("").map((s, i) => ({ sym: s, value: 100 - i * 5 }));
    const pos = allocation(rows, 50, "position");
    a.eq(pos.length, 9, "seven largest + Other + Cash"); a.eq(pos[7].label, "Other (3)"); a.near(pos[7].value, 65 + 60 + 55, 1e-9);
    a.eq(pos[8].label, "Cash"); a.near(pos.reduce((s, x) => s + x.pct, 0), 100, 1e-9);
    const types = { A: "EQUITY", B: "ETF", C: "CRYPTOCURRENCY" };
    const ty = allocation(rows.slice(0, 4), 0, "type", { typeOf: s => types[s] });
    a.eq(ty.map(x => x.label).join(), "Stocks,ETFs,Crypto,Other", "D has no type: Other; no cash: no slice");
    a.near(ty[0].value, 100, 1e-9);
    const se = allocation(rows.slice(0, 4), 0, "sector", { typeOf: s => types[s] || "EQUITY", sectorOf: s => s === "A" ? "Technology" : null });
    a.eq(se.map(x => x.label).join(), "Technology,ETFs,Crypto,Sector not known");
    a.eq(allocation([{ sym: "X", value: null }], 0).length, 0, "unpriced rows are left out");
    a.eq(typeWord("future"), "Futures"); a.eq(typeWord(null), "Other");
    const paths = donutPaths([{ value: 1, key: "a" }, { value: 3, key: "b" }]);
    a.eq(paths.length, 2); a.ok(/^M50 2A48 48 0 0 1 98 50L80 50A30 30 0 0 0 50 20Z$/.test(paths[0].d), "a quarter from 12 o'clock: " + paths[0].d);
    a.ok(paths[1].d.includes("A48 48 0 1 1"), "three quarters: the large arc");
    a.eq(donutPaths([{ value: 5, key: "x" }]).length, 1, "one slice: a full ring");
    a.eq(donutPaths([]).length, 0);
    a.eq(ALLOC_VIEWS.map(v => v.id).join(), PF_ALLOC.join(), "prefs.js PF_ALLOC = the views");
  });

  t.test("item 28 equity curve: prices as traded across a split, cash, TWR, XIRR, the benchmark with the same flows", a => {
    // Yahoo's closes are split-adjusted: before the 4:1 split of 2020-08-31 a close of 125 traded at 500
    const bars = weekdays("2020-08-24", "2020-09-04", d => d < "2020-08-31" ? 125 : 129);
    const splits = splitDays({ splits: { x: { date: Date.UTC(2020, 7, 31, 13, 30) / 1000, numerator: 4, denominator: 1, splitRatio: "4:1" } } },
                             ts => new Date((ts - 4 * 3600) * 1000).toISOString().slice(0, 10));
    a.eq(JSON.stringify(splits), JSON.stringify([{ day: "2020-08-31", ratio: 4 }]));
    a.eq(tradedFactor(splits, "2020-08-28"), 4); a.eq(tradedFactor(splits, "2020-08-31"), 1, "the split's own day trades split");
    const txs = [T("b", "2020-08-25", "buy", "XYZ", 10, 500), T("s", "2020-08-31", "split", "XYZ", 4, 0)];
    const c = equityCurve(txs, { prices: new Map([["XYZ", { bars, splits }]]) });
    const at = d => c.points.find(p => p.time === d).value;
    a.eq(c.start, "2020-08-25"); a.eq(c.end, "2020-09-04");
    a.near(at("2020-08-28"), 10 * 125 * 4, 1e-9, "10 shares at 500 as traded"); a.near(at("2020-08-31"), 40 * 129, 1e-9, "40 shares after the split");
    a.eq(missingSplits(txs, () => splits).length, 0, "recorded");
    a.eq(JSON.stringify(missingSplits([txs[0]], () => splits)), JSON.stringify([{ sym: "XYZ", day: "2020-08-31", ratio: 4, account: "a1" }]), "not recorded: offered");
    a.eq(missingSplits([T("b", "2020-09-01", "buy", "XYZ", 1, 129)], () => splits).length, 0, "bought after the split");
    // TWR and the benchmark by hand: buy 10 at 100 on day 1 (1000 paid in), closes 100, 110; 500 paid in on day 3
    const days = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"];
    const px = [100, 110, 110, 121], bx = [50, 55, 55, 60.5];
    const p2 = new Map([["ABC", { bars: days.map((d, i) => ({ time: d, close: px[i] })), splits: [] }]]);
    const tx2 = [T("b", days[0], "buy", "ABC", 10, 100), T("d", days[2], "deposit", "", 0, 500)];
    const e = equityCurve(tx2, { prices: p2, bench: { sym: "SPY", bars: days.map((d, i) => ({ time: d, close: bx[i] / 2, af: 2 })) } });
    a.eq(e.points.map(p => p.value).join(), "1000,1100,1600,1710");
    // (1000/1000) x (1100/1000) x (1600/(1100+500)) x (1710/1600) - 1
    a.near(e.twr, 1.1 * 1710 / 1600 - 1, 1e-12, "time-weighted: flows at the start of their day");
    a.near(twr([{ time: "a", value: 100 }, { time: "b", value: 50 }], new Map([["a", 100]])), -0.5, 1e-12);
    // the benchmark (total-return closes: close x af) bought 1000 / 50 = 20 units, then 500 / 55 more
    const u = 20 + 500 / 55;
    a.near(e.bench[e.bench.length - 1].value, u * 60.5, 1e-9); a.near(e.bench[0].value, 1000, 1e-9);
    a.near(e.paidIn, 1500, 1e-12); a.eq(e.flows.length, 2);
    // money paid in before the benchmark's first bar is bought at its first price
    const late = equityCurve([T("b", days[0], "buy", "ABC", 10, 100)], { prices: p2, bench: { sym: "SPY", bars: days.slice(2).map((d, i) => ({ time: d, close: bx[i + 2] })) } });
    a.eq(late.bench[0].time, days[2]); a.near(late.bench[0].value, 1000, 1e-9); a.near(late.bench[1].value, 1000 / 55 * 60.5, 1e-9);
    // XIRR: the yearly rate of the flows and today's value (365-day years)
    a.near(xirr([{ date: "2025-01-01", amount: -1000 }, { date: "2026-01-01", amount: 1100 }]), 0.1, 1e-9);
    const r2 = xirr([{ date: "2024-01-01", amount: -1000 }, { date: "2024-07-01", amount: -500 }, { date: "2025-06-30", amount: 1700 }]);
    const npv = r => -1000 - 500 / Math.pow(1 + r, 182 / 365) + 1700 / Math.pow(1 + r, 546 / 365);
    a.ok(Math.abs(npv(r2)) < 1e-6, "its NPV is 0: " + r2);
    a.eq(xirr([{ date: "2025-01-01", amount: -1000 }]), null); a.eq(xirr([{ date: "2025-01-01", amount: 5 }, { date: "2025-02-01", amount: 5 }]), null);
    a.near(annualised(0.21, 730), Math.pow(1.21, 365.25 / 730) - 1, 1e-12); a.eq(annualised(0.05, 100), null, "under a year: not raised to a year");
    // a symbol with no bars yet: valued at its last trade price; none at all: null
    const m = equityCurve([T("b", "2026-01-05", "buy", "NEW", 2, 30)], {});
    a.eq(m.missing.join(), "NEW"); a.eq(m.points[0].value, 60);
    a.eq(equityCurve([], {}), null);
    // only one account's transactions
    a.eq(equityCurve([...tx2.map(x => ({ ...x, account: "a2" }))], { account: "a1" }), null);
  });

  t.test("item 28 fix round 1: a split is missing per account (a symbol held in two accounts needs one in each, the hint names its account); the money-weighted return under a year is over the period; XIRR held to its range", a => {
    // NVDA 10 bought in a1, 5 in a2, then the 10:1 split of 2024-06-10 recorded in a1 only
    const sp = () => [{ day: "2024-06-10", ratio: 10 }];
    const two = [T("b1", "2024-01-02", "buy", "NVDA", 10, 500, 0, "a1"), T("b2", "2024-02-01", "buy", "NVDA", 5, 600, 0, "a2")];
    a.eq(JSON.stringify(missingSplits(two, sp)), JSON.stringify([{ sym: "NVDA", day: "2024-06-10", ratio: 10, account: "a1" }, { sym: "NVDA", day: "2024-06-10", ratio: 10, account: "a2" }]),
         "each account's own hint");
    const one = [...two, T("s1", "2024-06-10", "split", "NVDA", 10, 0, 0, "a1")];
    a.eq(JSON.stringify(missingSplits(one, sp)), JSON.stringify([{ sym: "NVDA", day: "2024-06-10", ratio: 10, account: "a2" }]),
         "the split recorded in a1 leaves a2's hint (was: none at all, 105 shares shown instead of 150)");
    a.near(buildBook(one).positions[0].shares, 105, 1e-9, "the ledger: a split scales its own account's lots");
    const both = [...one, T("s2", "2024-06-10", "split", "NVDA", 10, 0, 0, "a2")];
    a.eq(missingSplits(both, sp).length, 0); a.near(buildBook(both).positions[0].shares, 150, 1e-9, "both recorded: 150 shares");
    a.near(buildBook(both).positions[0].avgCost, 8000 / 150, 1e-9, "average 53.33");
    a.eq(missingSplits(one, sp).length, 1, "over all transactions (the All accounts view) too");
    // XIRR in units of the period: +3% in two weeks is +3.00% over the period, +116%/yr as a yearly rate
    const fl = [{ date: "2026-01-05", amount: -1000 }, { date: "2026-01-19", amount: 1030 }];
    a.near(xirr(fl, { days: 14 }), 0.03, 1e-9); a.near(xirr(fl), Math.pow(1.03, 365 / 14) - 1, 1e-9);
    // a 20% gain in 4 days is 1,679,920,000%/yr: beyond the stated bound, so no yearly rate (was: shown)
    const big = [{ date: "2026-01-05", amount: -1000 }, { date: "2026-01-09", amount: 1200 }];
    a.eq(xirr(big), null, "no root in -99.99%..+10,000%: null"); a.near(xirr(big, { days: 4 }), 0.2, 1e-9, "over the period: +20%");
    a.eq(xirr(fl, { days: 0 }), null);
    // the curve: under a year, `yearly` false and the period figures; from a year, yearly
    const days = weekdays("2026-01-05", "2026-01-19", (d, i) => 100 * (1 + 0.03 * i / 10));
    const c = equityCurve([T("b", "2026-01-05", "buy", "ABC", 10, 100)], { prices: new Map([["ABC", { bars: days, splits: [] }]]),
                                                                        bench: { sym: "SPY", bars: days.map(b => ({ ...b, af: 1 })) } });
    a.eq(c.yearly, false); a.near(c.twr, 0.03, 1e-9); a.near(c.mwr, 0.03, 1e-9, "money-weighted over the period = the time-weighted with one flow");
    a.near(c.benchMwr, 0.03, 1e-9); a.ok(c.xirr > 1, "the yearly rate is still there (" + c.xirr + "), only not shown");
    const long = weekdays("2025-01-06", "2026-01-19", () => 100);
    const c2 = equityCurve([T("b", "2025-01-06", "buy", "ABC", 1, 100)], { prices: new Map([["ABC", { bars: long, splits: [] }]]) });
    a.eq(c2.yearly, true);
    // the trade tooltip's fees: money (two decimals), whatever the price's precision
    a.eq(tradeTip({ kind: "sell", qty: 30, price: 180, fees: 0.5, day: "2025-08-01", account: "" }, v => v.toFixed(4)).sub, "Fees 0.50");
  });

  t.test("item 28 fix round 2: a split recorded in each of two accounts scales the last trade price once per account (was twice: NVDA at 4.80, the value curve 1,221 for 7,701); each account's shares are valued at its own last trade price; account names are cut and trimmed one way", a => {
    // NVDA 10 in a1 and 5 in a2, both at 480, the 10:1 split of 2024-06-10 recorded in both (as the
    // per-account hints ask); NVDA without bars (its history failed or has no data), SPY with them
    const bars = weekdays("2024-01-02", "2024-07-31", () => 501);
    const prices = new Map([["SPY", { bars, splits: [] }]]);
    const base = [T("b1", "2024-01-02", "buy", "NVDA", 10, 480, 0, "a1"), T("b2", "2024-02-01", "buy", "NVDA", 5, 480, 0, "a2"),
                  T("b3", "2024-01-02", "buy", "SPY", 1, 501, 0, "a1"), T("s1", "2024-06-10", "split", "NVDA", 10, 0, 0, "a1")];
    const both = [...base, T("s2", "2024-06-10", "split", "NVDA", 10, 0, 0, "a2")];
    const end = (txs, account = "all") => { const c = equityCurve(txs, { prices, account }); return c.points[c.points.length - 1].value; };
    const book = buildBook(both);
    a.near(book.positions.find(p => p.sym === "NVDA").shares, 150, 1e-9); a.near(book.lastPrice.get("NVDA"), 48, 1e-9, "480 / 10 once (was 4.80)");
    a.eq(equityCurve(both, { prices }).missing.join(), "NVDA");
    a.near(end(both), 150 * 48 + 501, 1e-9, "All accounts: 150 × 48 + 1 SPY at 501 (was 1,221)");
    a.near(end(both, "a1"), 100 * 48 + 501, 1e-9); a.near(end(both, "a2"), 50 * 48, 1e-9);
    a.near(end(both, "a1") + end(both, "a2"), end(both), 1e-9, "All accounts = the sum of the accounts");
    // the day before the split: 15 shares at 480
    const c = equityCurve(both, { prices }), at = d => c.points.find(p => p.time === d).value;
    a.near(at("2024-06-07"), 15 * 480 + 501, 1e-9); a.near(at("2024-06-10"), 150 * 48 + 501, 1e-9);
    // the split in a1 only (a2's still to add): each account on its own basis, a1 100 × 48, a2 5 × 480
    a.near(end(base), 100 * 48 + 5 * 480 + 501, 1e-9, "a2's unsplit shares at its unsplit price");
    // a later trade in a third account prices that account; an account whose only buy had no price
    // (shares received) takes the latest trade price of any account
    const more = [...both, T("b4", "2024-07-01", "buy", "NVDA", 2, 120, 0, "a3"), T("b5", "2024-07-02", "buy", "NVDA", 3, 0, 0, "a4")];
    a.near(end(more), 150 * 48 + 2 * 120 + 3 * 120 + 501, 1e-9);
    a.near(buildBook(more).lastPrice.get("NVDA"), 120, 1e-9, "the book's last price: the latest trade");
    const L = createLedger(); for(const x of sortTxs(more)) L.apply(x);
    a.near(L.lastPriceOf("NVDA", "a1"), 48, 1e-9); a.near(L.lastPriceOf("NVDA", "a4"), 120, 1e-9); a.eq(L.lastPriceOf("ZZZ"), null);
    // account names: trimmed, cut to 40, trimmed again; compared that way, ignoring case
    const spaced = "  Individual Taxable Brokerage Account No 12345678";          // its 40th character (trimmed) is a space
    a.eq(cleanAccountName(spaced), "Individual Taxable Brokerage Account No");
    a.eq(cleanAccountName(cleanAccountName(spaced)), cleanAccountName(spaced), "the same name twice");
    a.ok(sameAccount("individual taxable brokerage account no ", spaced), "a stored name with its trailing space, any case");
    a.eq(cleanAccountName("x".repeat(45)).length, ACCOUNT_NAME_MAX); a.eq(cleanAccountName(null), ""); a.eq(cleanAccountName("  IRA "), "IRA");
    a.ok(!sameAccount("IRA", "IRA 2"));
  });

  t.test("item 28 fix round 1: CSV numbers read as a US broker writes them: '1,000' is a thousand (was 1), '$1,234' 1,234, '0,125' stays a decimal comma; a 1,000-share row imports 1,000 shares", a => {
    for(const [s, v] of [["1,000", 1000], ["1,500", 1500], ["$1,234", 1234], ["-$12,340", -12340], ["(1,000)", -1000], ["12,340.00", 12340], ["1,234,567", 1234567],
                         ["0,125", 0.125], ["1,5", 1.5], ["12,5", 12.5], ["1,2345", 1.2345], ["1.234,56", 1234.56], ["1.234.567", 1234567], ["1.000", 1], ["10.000", 10],
                         ["$1,234.56", 1234.56], ["100,000", 100000]]) a.eq(parseNumber(s), v, s);
    const rows = parseCsv('Date,Action,Symbol,Quantity,Price,Amount\n2026-01-05,Buy,AAPL,"1,000",150.00,\n2026-01-06,Dividend,AAPL,,,"$1,234"\n');
    const m = mapRows(rows, guessMapping(rows[0]), { account: "a1" });
    a.eq(m[0].tx.qty, 1000, "1,000 shares"); a.eq(m[0].tx.price, 150); a.eq(m[1].tx.price, 1234, "a $1,234 dividend");
  });

  t.test("item 28 CSV import: parsing, column names, numbers, dates, actions, rows, duplicates (the same file twice adds nothing)", a => {
    a.eq(JSON.stringify(parseCsv('﻿Date,Action,"Note, quoted"\r\n2026-01-02,Buy,"say ""hi"""\n\n')), JSON.stringify([["Date", "Action", "Note, quoted"], ["2026-01-02", "Buy", 'say "hi"']]));
    a.eq(JSON.stringify(parseCsv("a;b\n1,5;2")), JSON.stringify([["a", "b"], ["1,5", "2"]]), "semicolons");
    a.eq(JSON.stringify(parseCsv("a\tb\n1\t2")), JSON.stringify([["a", "b"], ["1", "2"]]), "tabs");
    const heads = ["Run Date", "Action", "Symbol", "Quantity", "Price ($)", "Commission ($)", "Amount ($)", "Description"];
    const g = guessMapping(heads);
    a.eq(JSON.stringify(g), JSON.stringify({ date: 0, symbol: 2, action: 1, qty: 3, price: 4, fees: 5, amount: 6, account: -1, note: 7 }));
    a.eq(JSON.stringify(guessMapping(["Trade Date", "Type", "Ticker", "Shares", "Unit Price", "Fees & Commissions", "Net Amount", "Account"])),
         JSON.stringify({ date: 0, symbol: 2, action: 1, qty: 3, price: 4, fees: 5, amount: 6, account: 7, note: -1 }));
    a.eq(headerSig(["A ", "b"]), "a|b");
    a.eq(parseNumber("₹1,23,456.78"), 123456.78, "rupees, Indian grouping"); a.eq(parseNumber("Rs 500"), 500);
    a.eq(parseNumber("Rs. 1,000"), 1000); a.eq(parseNumber("500 INR"), 500); a.eq(parseNumber("(₹250.50)"), -250.5);
    a.eq(parseNumber("$1,234.56"), 1234.56); a.eq(parseNumber("(12.00)"), -12); a.eq(parseNumber("-3"), -3); a.eq(parseNumber("1.234,56"), 1234.56);
    a.eq(parseNumber("12,5"), 12.5); a.eq(parseNumber(""), null); a.eq(parseNumber("--"), null); a.eq(parseNumber("abc"), null); a.eq(parseNumber("+0.5 USD"), 0.5);
    a.eq(parseDateText("2026-03-02"), "2026-03-02"); a.eq(parseDateText("2026-03-02T15:30:00Z"), "2026-03-02"); a.eq(parseDateText("20260302"), "2026-03-02");
    a.eq(parseDateText("03/02/2026"), "2026-03-02", "US order by default"); a.eq(parseDateText("03/02/2026", "dmy"), "2026-02-03");
    a.eq(parseDateText("3/2/26"), "2026-03-02"); a.eq(parseDateText("Mar 2, 2026"), "2026-03-02"); a.eq(parseDateText("2 March 2026"), "2026-03-02");
    a.eq(parseDateText("02-Mar-2026"), "2026-03-02"); a.eq(parseDateText("2026/03/02"), "2026-03-02"); a.eq(parseDateText("13/13/2026"), null); a.eq(parseDateText("soon"), null);
    a.eq(guessDateFormat(["03/02/2026", "25/02/2026"]), "dmy"); a.eq(guessDateFormat(["03/02/2026", "02/25/2026"]), "mdy"); a.eq(guessDateFormat(["2026-01-01"]), "mdy");
    for(const [s, k] of [["YOU BOUGHT", "buy"], ["Buy to Open", "buy"], ["REINVESTMENT", "buy"], ["Sell", "sell"], ["YOU SOLD", "sell"], ["DIVIDEND RECEIVED", "dividend"],
                         ["Qualified Dividend", "dividend"], ["Stock Split", "split"], ["Electronic Funds Transfer In", "deposit"], ["Contribution", "deposit"],
                         ["Withdrawal", "withdrawal"], ["Transfer Out", "withdrawal"], ["Interest earned", null], ["", null]]) a.eq(actionOf(s), k, s);
    const csv = "Run Date,Action,Symbol,Quantity,Price ($),Commission ($),Amount ($)\n" +
      "03/15/2024,YOU BOUGHT,aapl,10,172.62,0,-1726.20\n03/15/2024,YOU BOUGHT,AAPL,10,172.62,0,-1726.20\n" +
      "05/16/2024,DIVIDEND RECEIVED,AAPL,,,,2.50\n07/01/2024,YOU SOLD,AAPL,-5,,0.05,1083.70\n08/01/2024,Interest earned,,,,,0.12\n" +
      "13/45/2024,YOU BOUGHT,AAPL,1,1,0,-1\n09/03/2024,YOU BOUGHT,,2,5,0,-10\n09/04/2024,Stock split 4:1,AAPL,,,,\n";
    const rows = parseCsv(csv), mapped = mapRows(rows, guessMapping(rows[0]), { account: "a1" });
    a.eq(mapped.map(r => r.tx ? r.tx.type : "skip").join(), "buy,buy,dividend,sell,skip,skip,skip,split");
    a.eq(mapped[0].line, 2, "file line numbers"); a.eq(mapped[0].tx.symbol, "AAPL"); a.eq(mapped[0].tx.date, "2024-03-15"); a.eq(mapped[0].tx.account, "a1");
    a.eq(mapped[2].tx.price, 2.5); a.eq(mapped[2].tx.qty, 0, "a dividend amount");
    a.near(mapped[3].tx.price, (1083.70 + 0.05) / 5, 1e-9, "a sell's price from its amount and fees"); a.eq(mapped[3].tx.qty, 5, "absolute quantity");
    a.ok(mapped[4].error.startsWith("Action not a transaction type here: Interest earned"));
    a.ok(/Date not read/.test(mapped[5].error)); a.ok(/Symbol/.test(mapped[6].error));
    a.eq(mapped[7].tx.qty, 4, "a split's ratio from the action's 4:1");
    const first = markDuplicates([], mapped.filter(r => r.tx).map(r => r.tx));
    a.eq(first.filter(x => !x.dup).length, 5, "first import: the two equal buys are both new");
    const stored = first.filter(x => !x.dup).map((x, i) => ({ ...x, id: "t" + (i + 1), note: "edited later" }));
    const second = markDuplicates(stored, mapped.filter(r => r.tx).map(r => r.tx));
    a.eq(second.filter(x => !x.dup).length, 0, "the same file again: nothing new (the note is not part of the match)");
    const third = markDuplicates(stored.slice(1), mapped.filter(r => r.tx).map(r => r.tx));
    a.eq(third.filter(x => !x.dup).length, 1, "one of the two equal buys was deleted: one comes back");
    a.ok(txKey(T("x", "2024-01-02", "buy", "A", 1, 2, 0, "a1")) !== txKey(T("x", "2024-01-02", "buy", "A", 1, 2, 0, "a2")), "another account: another transaction");
    const memo = [];
    for(let i = 0; i < MAPPINGS_MAX + 2; i++) rememberMapping(memo, "sig" + i, { mapping: { date: i } });
    rememberMapping(memo, "sig5", { mapping: { date: 99 } });
    a.eq(memo.length, MAPPINGS_MAX); a.eq(memo[0].sig, "sig5"); a.eq(memo[0].mapping.date, 99);
    // a file without an action column: the quantity's sign says buy or sell
    const noAct = mapRows([["Date", "Symbol", "Qty", "Price"], ["2026-01-02", "MSFT", "-3", "400"]], { date: 0, symbol: 1, action: -1, qty: 2, price: 3, fees: -1, amount: -1, account: -1, note: -1 });
    a.eq(noAct[0].tx.type, "sell"); a.eq(noAct[0].tx.qty, 3);
    // an Account column: the name gives the account (made by the caller when new)
    const acc = mapRows([["Date", "Action", "Symbol", "Qty", "Price", "Account"], ["2026-01-02", "Buy", "SPY", "1", "500", "IRA"]],
                        { ...guessMapping(["Date", "Action", "Symbol", "Qty", "Price", "Account"]) }, { account: "a1", accountFor: n => n === "IRA" ? "a9" : null });
    a.eq(acc[0].tx.account, "a9");
  });

  t.test("item 28 chart markers: buy / sell arrows (events.js), their tooltip, never thinned", a => {
    a.ok(KIND_ORDER.buy > KIND_ORDER.news && KIND_ORDER.sell > KIND_ORDER.buy);
    a.eq(KIND_TEXT.buy, ""); a.eq(markSide("buy"), "below"); a.eq(markSide("sell"), "above"); a.eq(markSide("div"), "below");
    a.eq(markShape("buy"), "arrowUp"); a.eq(markShape("sell"), "arrowDown"); a.eq(markShape("earn"), "circle");
    a.eq(markColorKey({ kind: "buy", items: [] }), "buyMark"); a.eq(markColorKey({ kind: "sell", items: [] }), "sellMark");
    const txs = [...PLAN_CASE, T("t5", "2025-02-04", "buy", "XYZ", 1, 131), T("o", "2025-02-04", "buy", "OTHER", 1, 1)];
    const items = tradeItems(txs, "xyz", { accountName: () => "Brokerage" });
    a.eq(items.length, 5, "only XYZ's buys and sells"); a.eq(items[0].local, Date.UTC(2024, 0, 2) / 1000, "the day's exchange-local midnight");
    const tip = tradeTip(items[3], v => v.toFixed(2));
    a.eq(tip.main, "Sold 12 @ 130.00 · 2025-02-03"); a.eq(tip.sub, "Fees 2.00 · Brokerage");
    // on weekly bars: the two February trades share one week's bar, each kind its own marker
    const weeks = ["2024-01-01", "2024-02-26", "2024-06-03", "2025-02-03"].map(time => ({ time }));
    const placed = placeOnBars(items.map(x => ({ ...x, ...tradeTip(x) })), weeks, false, "1wk");
    const groups = groupMarks(placed);
    a.eq(groups.map(g => g.kind + "@" + g.i).join(), "buy@0,buy@1,buy@2,buy@3,sell@3");
    a.eq(thinned(groups, 8).length, groups.length, "trades are never thinned");
    const many = { kind: "buy", items: Array.from({ length: TRADE_TIP_MAX + 2 }, (_, i) => ({ kind: "buy", main: "Bought " + i, sub: "" })) };
    const lines = tipLines([many]);
    a.eq(lines.length, TRADE_TIP_MAX + 1); a.eq(lines[lines.length - 1].main, "+2 more buys in the Portfolio tab");
    a.eq(money(-1234.5, { fmt: (x, d) => x.toFixed(d) }), "-$1234.50"); a.eq(money(0.004, { sign: true }), "$0.00"); a.eq(signedPct(-0.04), "0.0%");
    a.eq(trimNum(1 / 3), "0.333333"); a.eq(trimNum(13.0000000001), "13");
  });

  t.test("currency from the symbol suffix: .NS/.BO are rupees, totals segregated and mixed flagged, never a mixed $ sum", a => {
    a.eq(currencyOfSymbol("RELIANCE.NS").code, "INR"); a.eq(currencyOfSymbol("RELIANCE.BO").symbol, "₹");
    a.eq(currencyOfSymbol("AAPL").code, "USD"); a.eq(currencyOfSymbol("reliance.ns").code, "INR");
    a.eq(money(1234.5, { currency: "INR" }), "₹1234.50"); a.eq(money(-5, { currency: "INR", sign: true }), "-₹5.00");
    a.eq(money(5, { currency: "" }), "5.00", "no symbol for a mixed total"); a.eq(money(5), "$5.00", "default unchanged");
    const book = buildBook([
      { id: "1", date: "2026-01-02", symbol: "RELIANCE.NS", type: "buy", qty: 10, price: 100, fees: 0, account: "" },
      { id: "2", date: "2026-01-02", symbol: "AAPL", type: "buy", qty: 2, price: 50, fees: 0, account: "" }]);
    const v = portfolioView(book, sym => ({ price: sym === "AAPL" ? 60 : 110, chg: 0 }), { year: "2026" });
    a.eq(v.rows.find(r => r.sym === "RELIANCE.NS").currency, "INR");
    a.eq(v.summary.mixedCurrencies, true); a.eq(v.summary.currencies.join(), "INR,USD");
    a.eq(v.summary.byCurrency.INR.invested, 1100); a.eq(v.summary.byCurrency.USD.invested, 120);
    a.eq(v.summary.byCurrency.INR.unrealized, 100); a.eq(v.summary.byCurrency.USD.unrealized, 20);
    const only = portfolioView(buildBook([{ id: "1", date: "2026-01-02", symbol: "TCS.BO", type: "buy", qty: 1, price: 10, fees: 0, account: "" }]),
                               () => ({ price: 12, chg: 0 }), { year: "2026" });
    a.eq(only.summary.mixedCurrencies, false); a.eq(only.summary.currencies.join(), "INR");
    a.ok(positionReadout({ sym: "RELIANCE.NS", shares: 10, cost: 1000, avgCost: 100 }, 110).pl.includes("₹"), "legend P/L in rupees");
  });

  t.test("item 28 chart view: the average-cost line and the arrows on the held symbol's bars only (fake library)", a => {
    const raf = frames(), f = fakeLwc({ raf });
    const m = model({ meta: { symbol: "XYZ", chartPreviousClose: 99 } });
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0].series[0];
    const pos = buildBook(PLAN_CASE).positions[0];
    v.setPosition("XYZ", avgCostLine(pos, 110, x => x.toFixed(2)));
    const line = main.lines.find(l => l.options.title?.startsWith("Avg cost"));
    a.ok(line, "a price line"); a.near(line.options.price, pos.avgCost, 1e-12); a.eq(line.options.title, "Avg cost 96.97 · +13.4%");
    a.eq(line.options.lineStyle, 2, "dashed"); a.eq(line.options.color, pal("dark").posLine);
    const po = posLineOptions({ price: 5, title: "t" }, pal("dark"), f.lwc);
    a.eq(po.price, 5); a.eq(po.title, "t"); a.eq(po.axisLabelColor, pal("dark").posLine); a.eq(po.axisLabelVisible, true);
    // the auto-scale takes it in by item 23's rule: near the bars it comes into view, far below them it does not
    const prov = main.options.autoscaleInfoProvider;
    a.near(prov(() => ({ priceRange: { minValue: 100, maxValue: 120 } })).priceRange.minValue, pos.avgCost, 1e-9, "a cost just under the bars");
    a.eq(prov(() => ({ priceRange: { minValue: 300, maxValue: 320 } })).priceRange.minValue, 300, "a cost far under them stays off screen");
    v.setPosition("XYZ", avgCostLine(pos, 120, x => x.toFixed(2)));
    a.eq(main.lines.filter(l => l.options.title?.startsWith("Avg cost")).length, 1, "a new title: the same line");
    a.eq(line.options.title, "Avg cost 96.97 · +23.8%");
    v.setPosition("OTHER", avgCostLine(pos, 120));
    a.eq(main.lines.filter(l => l.options.title?.startsWith("Avg cost")).length, 0, "another symbol's: not on these bars");
    v.setPosition("XYZ", null);
    a.eq(v.positionInfo().line, null);
    a.eq(main.options.autoscaleInfoProvider(() => ({ priceRange: { minValue: 100, maxValue: 120 } })).priceRange.minValue, 100, "no line: not taken in");
    // arrows: the bars are 2025-01-01 … (model's 300 daily bars); a buy and a sell on them
    const items = tradeItems([T("b", "2025-01-03", "buy", "XYZ", 2, 101), T("s", "2025-02-10", "sell", "XYZ", 1, 140)], "XYZ").map(x => ({ ...x, ...tradeTip(x) }));
    v.setTrades("XYZ", items);
    const arrows = main.markers.filter(x => x.shape !== "circle");
    a.eq(arrows.length, 2);
    a.eq(arrows[0].time, "2025-01-03"); a.eq(arrows[0].shape, "arrowUp"); a.eq(arrows[0].position, "belowBar"); a.eq(arrows[0].color, pal("dark").buyMark);
    a.eq(arrows[1].time, "2025-02-10"); a.eq(arrows[1].shape, "arrowDown"); a.eq(arrows[1].position, "aboveBar"); a.eq(arrows[1].color, pal("dark").sellMark);
    const bar = m.candles.find(b => b.time === "2025-02-10");
    const hit = v.eventHit({ time: bar.time, point: { x: 5, y: bar.high - 20 } });
    a.ok(hit && hit.lines[0].main === "Sold 1 @ 140 · 2025-02-10", "over the bar: the sell's tooltip");
    v.setTrades("OTHER", items);
    a.eq(main.markers.filter(x => x.shape !== "circle").length, 0, "another symbol's trades: none here");
    v.setTrades("XYZ", null);
    a.eq(v.positionInfo().arrows.length, 0);
    // the value chart: an area and a line, made at the first data, fitted after two frames
    const raf2 = frames(), f2 = fakeLwc({ raf: raf2 });
    const eq = createEquityChart({ id: "eq" }, { lwc: f2.lwc, raf: raf2, palette: () => pal("dark") });
    eq.setData([]); a.eq(f2.charts.length, 0, "no chart before points");
    eq.setData([{ time: "2026-01-02", value: 100 }, { time: "2026-01-05", value: 110 }], [{ time: "2026-01-02", value: 100 }]);
    a.eq(f2.charts.length, 1); a.eq(f2.charts[0].series.map(s => s.kind).join(), "Area,Line");
    a.eq(equitySeriesSpecs(pal("dark")).value.options.priceFormat.formatter(12345), "$12.3K");
  });

  t.test("item 28 Holdings watchlist: made for the first position, kept equal, read-only in the model; prefs and defaults", a => {
    const doc = normalizeDoc(defaultDoc());
    a.eq(syncHoldingsList(doc, []), false, "no positions: no list");
    a.eq(syncHoldingsList(doc, ["MSFT", "AAPL"]), true);
    const h = doc.watchlists.find(w => w.auto === "holdings");
    a.eq(h.id, "holdings"); a.eq(h.name, "Holdings"); a.eq(h.sections[0].symbols.join(), "MSFT,AAPL"); a.eq(needsSeed(h), false, "never split into sections");
    a.eq(doc.activeWatchlist, "w1", "the list shown is not changed");
    a.eq(syncHoldingsList(doc, ["MSFT", "AAPL"]), false, "unchanged");
    h.flags = { AAPL: "red", MSFT: "blue" };
    a.eq(syncHoldingsList(doc, ["MSFT"]), true); a.eq(JSON.stringify(h.flags), JSON.stringify({ MSFT: "blue" }), "a closed position's flag goes");
    a.eq(syncHoldingsList(doc, []), true); a.eq(h.sections[0].symbols.length, 0, "kept, empty, when every position is closed");
    a.eq(deleteList(doc, "holdings"), null, "never deleted"); a.eq(renameList(doc, "holdings", "Mine"), false, "never renamed");
    const copy = duplicateList(doc, "holdings"); a.eq(copy.auto, undefined, "a copy is an ordinary list");
    const again = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    a.eq(again.watchlists.find(w => w.id === "holdings").auto, "holdings", "kept by the document's normal form");
    a.eq(normPrefs({}).privacy, false); a.eq(normPrefs({ privacy: true }).privacy, true); a.eq(normPrefs({ pfAlloc: "x" }).pfAlloc, "position");
    a.eq(normPrefs({ pfSort: "dayPL:asc" }).pfSort, "dayPL:asc"); a.eq(normPrefs({ pfSort: "x:y" }).pfSort, PREF_DEFAULTS.pfSort);
    a.eq(normPrefs({ pfAccount: "a2" }).pfAccount, "a2"); a.eq(normPrefs({ pfAccount: "<b>" }).pfAccount, "all");
    for(const k of ["privacy", "pfOnChart", "pfAlloc", "pfSort", "pfAccount"]) a.eq(JSON.stringify(defaultDoc().settings[k]), JSON.stringify(PREF_DEFAULTS[k]), "default " + k);
    a.eq(JSON.stringify(defaultDoc().portfolio), JSON.stringify({ accounts: [], transactions: [], importMappings: [] }));
  });
}
