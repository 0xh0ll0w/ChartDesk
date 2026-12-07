/* Item 29: dividend income (js/dividends-model.js), pure. Every expected value is worked out by hand
   here (dates, weekdays, sums), not by the code under test. The fixtures follow Yahoo's real answers
   of 2026-11-22: KO's chart dividends (quarterly, last ex-date 2026-09-15, its quote's pay date
   2026-12-15 and the announced ex-date 2026-12-01 in calendarEvents), AAPL's pay date 2026-11-16
   for its 2026-11-12 ex-date, MSFT's 2026-12-10 for 2026-11-19, a monthly payer like O, and
   SCHD's quote (trailingAnnualDividendRate 0, dividendYield 2.95 in percent). */
import { dividendDays, regularDivs, medianGap, paymentsPerYear, historyRate, annualRate, yearSlots, toWeekday, occurrence, onOrAfter,
         payLag, payPair, projectPayments, nextExDate, monthKeys, pastDividends, dividendTx, dividendModel, barHeights, utcDay,
         monthShort, monthLong, RATE_WORDS, OFFER_DAYS, PAY_LAG_MAX, exDateFor, matchDividends, slotLags, MATCH_BEFORE, TRAILING_STALE,
         payOccurrence, recordedBefore, divStats } from "../js/dividends-model.js";
import { buildBook, cashOf, normTx, txErrors, parseCsv, mapRows, guessMapping, markDuplicates } from "../js/portfolio-model.js";
import { EMPTY_STATES } from "../js/empty-state.js";

const TODAY = "2026-11-22";
const ts = day => Date.parse(day + "T00:00:00Z") / 1000;            // a date-only Yahoo field (midnight UTC)
const D = (day, amount) => ({ day, amount });
const KO = [D("2025-06-13", 0.51), D("2025-09-15", 0.51), D("2025-12-01", 0.51), D("2026-03-13", 0.53), D("2026-06-15", 0.53), D("2026-09-15", 0.53)];
const SPL = [D("2026-02-10", 0.5), D("2026-05-11", 0.5), D("2026-08-10", 0.5), D("2026-11-10", 0.5)];     // split-adjusted (2:1 on 2026-06-01)
const MONTHLY = ["2025-11-28", "2025-12-31", "2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30", "2026-05-29", "2026-06-30", "2026-07-31",
                 "2026-08-31", "2026-09-30", "2026-10-30"].map(d => D(d, 0.27));
const T = (id, date, type, symbol, qty, price, account = "a1", fees = 0) => ({ id, date, type, symbol, qty, price, fees, account, note: "" });
const addDays = (day, n) => new Date(Date.parse(day + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);    // the test's own date arithmetic
// a monthly ETF paying on third Fridays (DIA-like), 2025-12-19 .. 2026-11-20 (gaps 28 or 35 days)
const THIRD_FRIDAYS = ["2025-12-19", "2026-01-16", "2026-02-20", "2026-03-20", "2026-04-17", "2026-05-15", "2026-06-19", "2026-07-17", "2026-08-21",
                       "2026-09-18", "2026-10-16", "2026-11-20"].map(d => D(d, 0.25));

export default function(t){
  t.test("item 29: Yahoo's chart dividends by exchange-local ex-date; regular payments, the gap and payments a year", a => {
    // KO's 2026-09-15 dividend: 13:30 UTC = 09:30 New York (EDT, -4 h)
    const ev = { dividends: { "1789479000": { amount: 0.53, date: 1789479000 }, "1781530200": { amount: 0.53, date: 1781530200 },
                              bad: { amount: 0, date: 1781530201 }, nodate: { amount: 0.5 } } };
    const list = dividendDays(ev, s => new Date((s - 4 * 3600) * 1000).toISOString().slice(0, 10));
    a.eq(JSON.stringify(list), JSON.stringify([D("2026-06-15", 0.53), D("2026-09-15", 0.53)]), "in day order, a zero amount and a missing date left out");
    a.eq(dividendDays(null, () => "").length, 0);
    // gaps 94, 77, 102, 94, 92 -> median 94 -> quarterly
    a.eq(medianGap(KO), 94); a.eq(paymentsPerYear(KO), 4);
    a.eq(paymentsPerYear(MONTHLY), 12, "monthly");
    a.eq(paymentsPerYear([D("2025-03-01", 1), D("2026-03-02", 1)]), 1, "yearly");
    a.eq(paymentsPerYear([D("2026-03-02", 0.25)], 1.0), 4, "one payment: the rate over its amount (4) -> quarterly");
    a.eq(paymentsPerYear([D("2026-03-02", 0.25)], 0.55), 2, "2.2 -> twice a year");
    a.eq(paymentsPerYear([D("2026-03-02", 0.25)]), 1, "no rate: yearly"); a.eq(paymentsPerYear([]), null);
    // an extra dividend (over 2.5 × the median) is not a regular payment
    const withSpecial = [...KO.slice(0, 5), D("2026-07-01", 3.0), KO[5]];
    a.eq(regularDivs(withSpecial).map(d => d.day).join(), KO.map(d => d.day).join(), "the special left out");
    a.eq(regularDivs([...MONTHLY, D("2026-11-03", 0.27)]).length, 12, "the last 12 only");
  });

  t.test("item 29: the annual rate: Yahoo's forward rate, its trailing rate (0 is missing: SCHD), the last year's payments, the yield × price", a => {
    a.eq(JSON.stringify(annualRate({ quote: { dividendRate: 2.12, trailingAnnualDividendRate: 2.1 }, divs: KO, today: TODAY })), JSON.stringify({ rate: 2.12, source: "forward" }));
    a.eq(annualRate({ summary: { summaryDetail: { dividendRate: 2.12 } }, today: TODAY }).source, "forward", "the summary's when the quote has none");
    a.eq(JSON.stringify(annualRate({ quote: { trailingAnnualDividendRate: 5.662, dividendYield: 1.0 }, today: TODAY })), JSON.stringify({ rate: 5.662, source: "trailing" }), "SPY: no forward rate");
    // SCHD: trailing 0 and yield 2.95 (percent in the v7 quote)
    const schd = { dividendRate: undefined, trailingAnnualDividendRate: 0, dividendYield: 2.95 };
    const sd = [D("2025-12-10", 0.278), D("2026-03-25", 0.257), D("2026-06-24", 0.253), D("2026-09-23", 0.267)];
    a.eq(JSON.stringify(annualRate({ quote: schd, divs: sd, price: 33.94, today: TODAY })), JSON.stringify({ rate: 1.055, source: "history" }), "0.278 + 0.257 + 0.253 + 0.267");
    const y = annualRate({ quote: schd, divs: null, price: 33.94, today: TODAY });
    a.eq(y.source, "yield"); a.near(y.rate, 0.0295 * 33.94, 1e-6, "2.95% of 33.94 (the history not in yet)");
    a.eq(annualRate({ quote: { dividendYield: 1.2 }, today: TODAY }), null, "a yield without a price: nothing");
    a.eq(annualRate({ quote: { quoteType: "CRYPTOCURRENCY" }, divs: [], price: 60000, today: TODAY }), null, "a coin pays none");
    // the last year's payments: KO's last four (0.51 + 0.53 × 3); fewer than a year's: their mean × 4
    a.near(historyRate(KO, TODAY), 2.10, 1e-9);
    a.near(historyRate([D("2026-08-14", 0.30), D("2026-11-13", 0.32)], TODAY), 1.24, 1e-9, "two quarterly payments: 0.31 × 4");
    // stopped: the last payment 2025-12-01 is 356 days old, a quarterly payer's limit is 365/4 × 1.5 + 31 = 167.9 days
    a.eq(historyRate(KO.slice(0, 3), TODAY), null, "a dividend that stopped");
    a.eq(historyRate(KO.slice(0, 3), "2026-02-01"), 2.04, "the same three 62 days after the last: 0.51 × 4");
    a.eq(historyRate(null, TODAY), null);
    for(const k of Object.keys(RATE_WORDS)) a.ok(RATE_WORDS[k].length > 5, k);
  });

  t.test("item 29: projected ex-dates: last year's a year on, on a weekday; the next one; Yahoo's pay date and the ex-date it pays (exact or by the projection)", a => {
    a.eq(yearSlots(KO, 4).join(), "2025-12-01,2026-03-13,2026-06-15,2026-09-15");
    a.eq(yearSlots([D("2026-09-15", 0.5)], 4).join(), "2025-12-15,2026-03-15,2026-06-15,2026-09-15", "a short history filled in 3 months apart");
    a.eq(yearSlots([], 4).length, 0); a.eq(yearSlots(KO, null).length, 0);
    // 2027-03-13 is a Saturday -> Friday 03-12; 2027-03-14 a Sunday -> Monday 03-15; 2026-12-01 a Tuesday stays
    a.eq(toWeekday("2027-03-13"), "2027-03-12"); a.eq(toWeekday("2027-03-14"), "2027-03-15"); a.eq(toWeekday("2026-12-01"), "2026-12-01");
    a.eq(occurrence("2026-03-13", 0), "2026-03-13", "a real ex-date is never moved"); a.eq(occurrence("2026-03-13", 1), "2027-03-12");
    a.eq(occurrence("2026-11-28", 0), "2026-11-28", "not even a Saturday's (the history's own date)");
    a.eq(JSON.stringify(onOrAfter("2025-12-01", TODAY)), JSON.stringify({ day: "2026-12-01", years: 1 }));
    a.eq(JSON.stringify(onOrAfter("2026-11-22", TODAY)), JSON.stringify({ day: "2026-11-22", years: 0 }), "an ex-date today is today's");
    a.eq(JSON.stringify(nextExDate(yearSlots(KO, 4), TODAY)), JSON.stringify({ ex: "2026-12-01", est: true }));
    a.eq(JSON.stringify(nextExDate(yearSlots(KO, 4), TODAY, "2026-12-02")), JSON.stringify({ ex: "2026-12-02", est: false }), "the announced one");
    a.eq(JSON.stringify(nextExDate(yearSlots(KO, 4), TODAY, "2026-09-15")), JSON.stringify({ ex: "2026-12-01", est: true }), "an announced date already past is not next");
    a.eq(nextExDate([], TODAY), null);
    // pay lag: the latest ex-date at most PAY_LAG_MAX days before Yahoo's pay date
    a.eq(payLag(["2026-08-10", "2026-11-12"], "2026-11-16"), 4); a.eq(payLag(["2026-09-15"], "2026-12-15"), null, "91 days: over " + PAY_LAG_MAX);
    // AAPL: its own pay date, exact
    const aapl = ["2026-02-09", "2026-05-11", "2026-08-10", "2026-11-12"];
    a.eq(JSON.stringify(payPair(aapl, "2026-11-16", { gap: 91 })), JSON.stringify({ lag: 4, exact: { ex: "2026-11-12", pay: "2026-11-16" } }));
    a.eq(JSON.stringify(payPair(["2026-08-20", "2026-11-19"], "2026-12-10", { gap: 91 })), JSON.stringify({ lag: 21, exact: { ex: "2026-11-19", pay: "2026-12-10" } }), "MSFT: 21 days, under one gap");
    // KO: the last real ex-date is 91 days before -> the projected 2026-12-01 pays it (14 days), not exact
    a.eq(JSON.stringify(payPair(KO.map(d => d.day), "2026-12-15", { gap: 94, projected: "2026-12-01" })), JSON.stringify({ lag: 14, exact: null }));
    a.eq(JSON.stringify(payPair([...KO.map(d => d.day), "2026-12-01"], "2026-12-15", { gap: 94 })), JSON.stringify({ lag: 14, exact: { ex: "2026-12-01", pay: "2026-12-15" } }), "with the announced ex-date: exact");
    // a monthly payer: the real 2026-10-30 is 46 days before 2026-12-15, more than a gap (30): a later one pays it
    a.eq(medianGap(MONTHLY) <= 31, true);
    const nx = nextExDate(yearSlots(MONTHLY, 12), TODAY);
    a.eq(JSON.stringify(nx), JSON.stringify({ ex: "2026-11-27", est: true }), "2025-11-28 a year on is Saturday 2026-11-28 -> Friday 11-27");
    a.eq(JSON.stringify(payPair(MONTHLY.map(d => d.day), "2026-12-15", { gap: medianGap(MONTHLY), projected: nx.ex })), JSON.stringify({ lag: 18, exact: null }));
    a.eq(JSON.stringify(payPair(aapl, null)), JSON.stringify({ lag: null, exact: null }));
    a.eq(utcDay(ts("2026-12-15")), "2026-12-15"); a.eq(utcDay(null), null);
  });

  t.test("item 29: the next 12 months: one payment per slot in the window by pay date, rate / freq each (they add up to the annual rate), the announced ex-date in its place", a => {
    a.eq(monthKeys(TODAY).join(), "2026-11,2026-12,2027-01,2027-02,2027-03,2027-04,2027-05,2027-06,2027-07,2027-08,2027-09,2027-10");
    a.eq(monthShort("2027-03"), "Mar"); a.eq(monthLong("2027-03"), "March 2027");
    const p = projectPayments(yearSlots(KO, 4), { perShare: 0.53, lag: 14, from: "2026-11-01" });
    // 2026-12-01 (+14 = 12-15), 2027-03-12 (Sat 13th -> Fri; +14 = 03-26), 2027-06-15 (Tue; 06-29), 2027-09-15 (Wed; 09-29)
    a.eq(p.map(x => x.ex + ">" + x.pay).join(), "2026-12-01>2026-12-15,2027-03-12>2027-03-26,2027-06-15>2027-06-29,2027-09-15>2027-09-29");
    a.ok(p.every(x => x.est && x.payKnown && x.perShare === 0.53));
    a.near(p.reduce((s, x) => s + x.perShare, 0), 2.12, 1e-12, "four payments of 0.53 = the rate");
    // without a pay date the month is the ex-date's; a real ex-date in this month stays (AAPL 2026-11-12)
    const q = projectPayments(["2026-02-09", "2026-05-11", "2026-08-10", "2026-11-12"], { perShare: 0.27, from: "2026-11-01" });
    a.eq(q.map(x => x.ex + ":" + x.est + ":" + x.payKnown).join(), "2026-11-12:false:false,2027-02-09:true:false,2027-05-11:true:false,2027-08-10:true:false");
    // the announced ex-date replaces the projection nearest to it
    const r = projectPayments(yearSlots(KO, 4), { perShare: 0.53, lag: 14, from: "2026-11-01", announced: "2026-11-30" });
    a.eq(r[0].ex + ">" + r[0].pay + ":" + r[0].est, "2026-11-30>2026-12-14:false"); a.eq(r.length, 4);
    // the window is by pay date: an ex-date at the end of October paid in November is November's
    const m = projectPayments(["2026-10-30"], { perShare: 0.27, lag: 15, from: "2026-11-01" });
    a.eq(m.map(x => x.ex + ">" + x.pay).join(), "2026-10-30>2026-11-14", "still in the window: a real one");
    a.eq(barHeights([{ total: 10 }, { total: 0 }, { total: 15.9 }]).map(v => v.toFixed(2)).join(), "62.89,0.00,100.00");
    a.eq(barHeights([{ total: 0 }]).join(), "0");
  });

  t.test("item 29: past ex-dates: shares at the ex-date's open (a buy that day gets none, a sell that day keeps it, a split that day counts), the amount as paid across a split, per account, and the transactions that record them", a => {
    const splits = [{ day: "2026-06-01", ratio: 2 }];
    const txs = [T("t1", "2025-01-02", "buy", "SPL", 10, 400), T("t2", "2026-06-01", "split", "SPL", 2, 0),
                 T("t3", "2026-08-10", "buy", "SPL", 5, 200),                     // bought on the ex-date: no dividend for these
                 T("t4", "2026-11-10", "sell", "SPL", 25, 210),                   // sold on the ex-date: still paid
                 T("t5", "2026-02-12", "buy", "SPL", 4, 410, "a2"), T("t6", "2026-06-01", "split", "SPL", 2, 0, "a2")];   // a split per account (item 28's rule)
    const c = pastDividends(txs, "SPL", SPL, { splits, accounts: ["a1", "a2"], since: "2025-11-22", today: TODAY });
    a.eq(c.map(x => `${x.ex}|${x.account}|${x.shares}|${x.perShare}|${x.amount}`).join(" "),
         "2026-02-10|a1|10|1|10 2026-05-11|a1|10|1|10 2026-05-11|a2|4|1|4 2026-08-10|a1|20|0.5|10 2026-08-10|a2|8|0.5|4 2026-11-10|a1|25|0.5|12.5 2026-11-10|a2|8|0.5|4",
         "before the split 0.50 adjusted = 1.00 as paid on 10 shares; after it 20 (and 25 with the buy of 08-10)");
    a.ok(c.every(x => x.date === x.ex && x.paid === null && x.recorded === null), "no pay date known: dated the ex-date");
    // a split recorded on the ex-date applies (it opens split)
    const s2 = pastDividends([T("t1", "2025-01-02", "buy", "SPL", 10, 400), T("t2", "2026-08-10", "split", "SPL", 2, 0)], "SPL", [D("2026-08-10", 0.5)],
                             { splits: [{ day: "2026-08-10", ratio: 2 }], accounts: ["a1"], since: "2025-11-22", today: TODAY });
    a.eq(s2.map(x => x.shares + "x" + x.perShare).join(), "20x0.5");
    // the exact pay date: AAPL 2026-11-12 paid 2026-11-16 is dated so; an exact pay date still to come is not used
    const ap = pastDividends([T("t1", "2024-01-02", "buy", "AAPL", 13, 180)], "AAPL", [D("2026-08-10", 0.27), D("2026-11-12", 0.27)],
                             { accounts: ["a1"], since: "2025-11-22", today: TODAY, lag: 4, exact: { ex: "2026-11-12", pay: "2026-11-16" } });
    a.eq(ap.map(x => `${x.ex}>${x.date}:${x.paid}:${x.payDay}:${x.amount}`).join(), "2026-08-10>2026-08-10:null:2026-08-14:3.51,2026-11-12>2026-11-16:2026-11-16:2026-11-16:3.51",
         "the estimated 2026-08-14 is never written");
    const ms = pastDividends([T("t1", "2025-06-02", "buy", "MSFT", 10, 400)], "MSFT", [D("2026-11-19", 0.98)],
                             { accounts: ["a1"], since: "2025-11-22", today: TODAY, lag: 21, exact: { ex: "2026-11-19", pay: "2026-12-10" } });
    a.eq(ms[0].date, "2026-11-19", "paid on 2026-12-10, after today: the ex-date");
    a.eq(pastDividends(txs, "SPL", SPL, { splits, accounts: ["a1"], since: "2026-09-01", today: "2026-11-09" }).length, 0, "the window: since .. today");
    // recorded: a broker's row on the pay date (SPY-like: 40 days after, no lag known)
    const spy = [D("2026-03-20", 1.797), D("2026-06-18", 1.904), D("2026-09-18", 1.889)];
    const held = [T("t1", "2024-06-03", "buy", "SPY", 2, 500)];
    const rec = [...held, T("d1", "2026-04-30", "dividend", "SPY", 2, 1.797), T("d2", "2026-10-31", "dividend", "SPY", 2, 1.889),
                 T("d3", "2026-07-31", "dividend", "SPY", 2, 1.904, "a2")];                 // another account's: not this one's
    const r = pastDividends(rec, "SPY", spy, { accounts: ["a1"], since: "2025-11-22", today: TODAY });
    a.eq(r.map(x => x.ex + ":" + x.recorded).join(), "2026-03-20:d1,2026-06-18:null,2026-09-18:d2");
    // a row 4 days before the ex-date counts (no ex-date before it), 6 days before does not; one row records one ex-date
    a.eq(pastDividends([...held, T("e1", "2026-03-16", "dividend", "SPY", 0, 3.6)], "SPY", spy, { accounts: ["a1"], since: "2025-11-22", today: TODAY })[0].recorded, "e1");
    a.eq(pastDividends([...held, T("e1", "2026-03-14", "dividend", "SPY", 0, 3.6)], "SPY", spy, { accounts: ["a1"], since: "2025-11-22", today: TODAY })[0].recorded, null);
    const mo = pastDividends([T("t1", "2025-01-10", "buy", "O", 100, 52), T("p1", "2026-09-15", "dividend", "O", 100, 0.27), T("p2", "2026-10-15", "dividend", "O", 100, 0.27)],
                             "O", MONTHLY.slice(-3), { accounts: ["a1"], since: "2025-11-22", today: TODAY, lag: 15 });
    a.eq(mo.map(x => x.ex + ":" + x.recorded).join(), "2026-08-31:p1,2026-09-30:p2,2026-10-30:null", "monthly: each row its own ex-date, the last one unrecorded");
    // the 2026-09-30 payment's row (paid 10-15) records 09-30, the latest ex-date before it; 08-31 stays unrecorded
    const mo2 = pastDividends([T("t1", "2025-01-10", "buy", "O", 100, 52), T("p2", "2026-10-15", "dividend", "O", 100, 0.27)],
                              "O", MONTHLY.slice(-3), { accounts: ["a1"], since: "2025-11-22", today: TODAY, lag: 15 });
    a.eq(mo2.map(x => x.ex + ":" + x.recorded).join(), "2026-08-31:null,2026-09-30:p2,2026-10-30:null");
    // the transaction it makes: shares × the amount as paid, a valid dividend, its cash
    const tx = dividendTx(ap[1]);
    a.eq(JSON.stringify(tx), JSON.stringify({ date: "2026-11-16", type: "dividend", symbol: "AAPL", qty: 13, price: 0.27, fees: 0, account: "a1", note: "Ex-date 2026-11-12" }));
    a.eq(txErrors(tx, { today: TODAY }).length, 0); a.near(cashOf(normTx(tx)), 3.51, 1e-9);
  });

  t.test("item 29: the section's model by hand: income, portfolio yield, yield on cost, the months (adding up to the income), the next ex-dates, received, the unrecorded ex-dates per account", a => {
    const txs = [T("t1", "2024-03-01", "buy", "KOX", 20, 60), T("t2", "2025-01-02", "buy", "NOP", 5, 100), T("t3", "2025-01-02", "buy", "SPL", 10, 400),
                 T("t4", "2026-06-01", "split", "SPL", 2, 0), T("t5", "2026-10-01", "dividend", "KOX", 20, 0.53), T("t6", "2026-01-05", "buy", "KOX", 10, 70, "a2"),
                 T("t7", "2025-02-03", "buy", "PND", 3, 10)];
    const book = buildBook(txs);
    const info = {
      KOX: { divs: KO, splits: [], quote: { dividendRate: 2.12, dividendDate: ts("2026-12-15") }, summary: null },
      SPL: { divs: SPL, splits: [{ day: "2026-06-01", ratio: 2 }], quote: { dividendRate: 2.0 }, summary: null },
      NOP: { divs: [], splits: [], quote: { quoteType: "EQUITY" }, summary: null },
      PND: { divs: null, splits: [], quote: null, summary: null },              // the quote and the history still coming
    };
    const price = { KOX: 97, SPL: 210, NOP: 50, PND: null };
    const m = dividendModel({ book, txs, accountIds: ["a1", "a2"], infoOf: s => info[s], priceOf: s => price[s], today: TODAY, year: "2026" });
    a.eq(m.rows.map(r => r.sym).join(), "KOX,SPL", "payers, largest income first"); a.eq(m.nonPayers.join(), "NOP"); a.eq(m.pending.join(), "PND"); a.eq(m.noDates.length, 0);
    const [ko, sp] = m.rows;
    a.eq(ko.shares, 30); a.near(ko.income, 63.6, 1e-9, "30 × 2.12"); a.near(ko.yield, 2.12 / 97, 1e-12); a.near(ko.yoc, 2.12 / (1900 / 30), 1e-12, "avg cost (1,200 + 700) / 30");
    a.eq(ko.freq, 4); a.eq(ko.lag, 14); a.eq(ko.exact, null);
    a.eq(sp.shares, 20, "10 split 2:1"); a.near(sp.income, 40, 1e-9); a.near(sp.yoc, 0.01, 1e-12, "2 / (4,000 / 20)"); a.eq(sp.lag, null);
    const S = m.summary;
    a.near(S.income, 103.6, 1e-9);
    a.near(S.value, 30 * 97 + 20 * 210 + 5 * 50, 1e-9, "7,360: the priced positions"); a.near(S.yield, 103.6 / 7360, 1e-12);
    a.near(S.cost, 1900 + 4000 + 500 + 30, 1e-9, "every position's cost"); a.near(S.yoc, 103.6 / 6430, 1e-12);
    a.near(S.receivedYTD, 10.6, 1e-9, "the 2026-10-01 dividend: 20 × 0.53"); a.near(S.receivedAll, 10.6, 1e-9); a.eq(S.payers, 2);
    // months: KOX 30 × 0.53 = 15.90 by pay date (Dec, Mar, Jun at Yahoo's 14 days; fix round 1: September's slot has its own
    // lag, 16 days, from t5, the 2026-09-15 dividend recorded on its pay date 2026-10-01, so Wed 2027-09-15 pays 2027-10-01:
    // October), SPL 20 × 0.50 = 10.00 by ex-date (Nov, Feb, May, Aug)
    a.eq(m.months.map(x => x.total.toFixed(2)).join(), "10.00,15.90,0.00,10.00,15.90,0.00,10.00,15.90,0.00,10.00,0.00,15.90");
    a.eq(m.months[11].items.map(x => `${x.sym} ${x.ex} ${x.pay} ${x.est} ${x.payKnown}`).join(), "KOX 2027-09-15 2027-10-01 true true");
    a.eq(JSON.stringify(ko.lags), JSON.stringify({ "2026-09-15": 16, "2025-12-01": 14 }), "the recorded slot's own; Yahoo's pay date the projected 2026-12-01's (slot 2025-12-01)");
    a.near(S.next12, S.income, 1e-9, "the twelve bars add up to the projected annual income");
    a.eq(m.months[1].items.map(x => `${x.sym} ${x.ex} ${x.pay} ${x.est} ${x.payKnown}`).join(), "KOX 2026-12-01 2026-12-15 true true");
    a.eq(m.months[0].items.map(x => `${x.sym} ${x.ex} ${x.est}`).join(), "SPL 2026-11-10 false", "its real November ex-date");
    a.eq(m.lagKnown, false, "SPL has no pay date"); a.eq(ko.lagsKnown, true); a.eq(sp.lagsKnown, false);
    a.eq(m.upcoming.map(u => `${u.sym} ${u.ex} ${u.est} ${u.amount.toFixed(2)} ${u.pay}`).join(" | "), "KOX 2026-12-01 true 15.90 2026-12-15 | SPL 2027-02-10 true 10.00 null");
    // unrecorded: KOX a1 2025-12-01 / 2026-03-13 / 2026-06-15 (09-15 recorded by t5), a2 from 2026-03-13 (bought 2026-01-05), SPL 4
    a.eq(m.pastCount, 11);
    a.eq(m.unrecorded.map(c => `${c.ex} ${c.sym} ${c.account} ${c.amount}`).join(" | "),
         "2026-11-10 SPL a1 10 | 2026-09-15 KOX a2 5.3 | 2026-08-10 SPL a1 10 | 2026-06-15 KOX a1 10.6 | 2026-06-15 KOX a2 5.3 | 2026-05-11 SPL a1 10 | " +
         "2026-03-13 KOX a1 10.6 | 2026-03-13 KOX a2 5.3 | 2026-02-10 SPL a1 10 | 2025-12-01 KOX a1 10.2", "newest first");
    // one account: only its own
    const b2 = buildBook(txs, { account: "a2" });
    const m2 = dividendModel({ book: b2, txs: txs.filter(x => x.account === "a2"), accountIds: ["a2"], infoOf: s => info[s], priceOf: s => price[s], today: TODAY, year: "2026" });
    a.eq(m2.rows.map(r => r.sym + ":" + r.shares).join(), "KOX:10"); a.near(m2.summary.income, 21.2, 1e-9);
    a.eq(m2.unrecorded.map(c => c.ex).join(), "2026-09-15,2026-06-15,2026-03-13"); a.eq(m2.summary.receivedAll, 0);
    // the rate arrives before the dates: income counted, no months yet
    const m3 = dividendModel({ book, txs, accountIds: ["a1", "a2"], infoOf: s => s === "KOX" ? { ...info.KOX, divs: null } : info[s], priceOf: s => price[s], today: TODAY, year: "2026" });
    a.eq(m3.noDates.join(), "KOX"); a.near(m3.summary.income, 103.6, 1e-9); a.near(m3.summary.next12, 40, 1e-9);
    // a payer without a price: its income counts, but not in the yield (neither its value): 40 / (4,200 + 250)
    const m5 = dividendModel({ book, txs, accountIds: ["a1", "a2"], infoOf: s => info[s], priceOf: s => s === "KOX" ? null : price[s], today: TODAY, year: "2026" });
    a.near(m5.summary.income, 103.6, 1e-9); a.near(m5.summary.yield, 40 / 4450, 1e-12); a.eq(m5.rows.find(r => r.sym === "KOX").yield, null);
    // no transactions
    const m4 = dividendModel({ book: buildBook([]), txs: [], today: TODAY });
    a.eq(m4.rows.length + m4.unrecorded.length + m4.upcoming.length, 0); a.eq(m4.summary.yield, null); a.eq(m4.summary.yoc, null);
    a.ok(OFFER_DAYS === 365);
    a.ok(EMPTY_STATES.dividends && EMPTY_STATES.dividends.text.length <= 110, "its empty state's words");
  });

  t.test("item 29 fix round 1: a dividend transaction records the ex-date its note names, else the latest one on or before its date (any pay lag under the gap, known or not: a monthly ETF at +17 / +21 / +24 / +27, SPY at +46 / +47); a second one for an ex-date is left over", a => {
    const ex3 = ["2025-12-19", "2026-03-20", "2026-06-18"];
    a.eq(exDateFor(ex3, "2026-03-20"), "2026-03-20", "dated the ex-date itself");
    a.eq(exDateFor(ex3, "2026-05-04"), "2026-03-20", "45 days on");
    a.eq(exDateFor(ex3, "2026-09-01"), "2026-06-18", "75 days on (06-18 + 12 + 31 + 31 + 1)");
    a.eq(exDateFor(ex3, "2026-09-02"), null, "76 days: over " + PAY_LAG_MAX);
    a.eq(exDateFor(ex3, "2026-03-16"), "2026-03-20", `4 days early (<= ${MATCH_BEFORE}) and the one before 87 days back`);
    a.eq(exDateFor(ex3, "2026-03-14"), null, "6 days early: none");
    a.eq(exDateFor(["2026-09-18", "2026-10-16"], "2026-10-13"), "2026-09-18", "25 days after one and 3 before the next: the one before");
    a.eq(exDateFor(ex3, "2025-12-01"), null); a.eq(exDateFor([], "2026-03-20"), null); a.eq(exDateFor(ex3, null), null);
    // the checker's case: a monthly ETF with no pay date from Yahoo (lag unknown), 10 shares, a broker's row on each pay date at ex + lag;
    // the 2026-11-20 one is not paid yet. Was: at +17 / +21 all twelve offered again, at +24 four (three of them recorded)
    const held = [T("t0", "2025-06-02", "buy", "DIA", 10, 400)];
    for(const lag of [7, 14, 17, 21, 24, 27]){
      const rows = THIRD_FRIDAYS.filter(d => addDays(d.day, lag) <= TODAY).map(d => T("r" + d.day, addDays(d.day, lag), "dividend", "DIA", 10, 0.25));
      const c = pastDividends([...held, ...rows], "DIA", THIRD_FRIDAYS, { accounts: ["a1"], since: "2025-11-22", today: TODAY });
      a.eq(c.filter(x => !x.recorded).map(x => x.ex).join(), "2026-11-20", `rows at ex + ${lag}: only the unpaid one is not recorded`);
      a.ok(c.filter(x => x.recorded).every(x => x.recorded === "r" + x.ex), `+${lag}: each row records its own ex-date`);
    }
    // through the model (an ETF: a trailing rate, no pay date): "Add all" would offer the one unpaid dividend, not twelve
    const dia = [...held, ...THIRD_FRIDAYS.slice(0, 11).map(d => T("r" + d.day, addDays(d.day, 21), "dividend", "DIA", 10, 0.25))];
    const dm = dividendModel({ book: buildBook(dia), txs: dia, accountIds: ["a1"], priceOf: () => 450, today: TODAY, year: "2026",
                               infoOf: () => ({ divs: THIRD_FRIDAYS, splits: [], quote: { quoteType: "ETF", trailingAnnualDividendRate: 3.0 }, summary: null }) });
    a.eq(dm.rows[0].lag, null, "no pay date from Yahoo"); a.eq(dm.unrecorded.map(c => c.ex).join(), "2026-11-20"); a.eq(dm.pastCount, 12);
    // SPY pays on the last business day of the month after its third-Friday ex-date: 46-47 days when that Friday is the 15th
    const spyD = [D("2023-09-15", 1.58), D("2023-12-15", 1.91), D("2024-03-15", 1.59)];
    const sp = pastDividends([T("t0", "2023-01-03", "buy", "SPY", 2, 380), T("p1", "2023-10-31", "dividend", "SPY", 2, 1.58),
                              T("p2", "2024-01-31", "dividend", "SPY", 2, 1.91), T("p3", "2024-04-30", "dividend", "SPY", 2, 1.59)],
                             "SPY", spyD, { accounts: ["a1"], since: "2023-06-01", today: "2024-05-31" });
    a.eq(sp.map(x => x.ex + ":" + x.recorded).join(), "2023-09-15:p1,2023-12-15:p2,2024-03-15:p3", "46, 47 and 46 days after (was: nothing past 45)");
    // the note first: the one-click Add's row for 2026-09-30 (dated its ex-date) and a broker's row for it on its pay date: one records it,
    // the other is left over, never moved onto 2026-08-31 (which stays unrecorded)
    const o = [T("t1", "2025-01-10", "buy", "O", 100, 52)];
    const app = { ...dividendTx({ sym: "O", account: "a1", ex: "2026-09-30", shares: 100, perShare: 0.27, date: "2026-09-30" }), id: "n1" };
    const du = pastDividends([...o, app, T("b1", "2026-10-15", "dividend", "O", 100, 0.27)], "O", MONTHLY.slice(-3), { accounts: ["a1"], since: "2025-11-22", today: TODAY });
    a.eq(du.map(x => x.ex + ":" + x.recorded).join(), "2026-08-31:null,2026-09-30:n1,2026-10-30:null");
    // a note with words after the date counts; a note naming an ex-date far from the transaction's date is not trusted (its date decides)
    const kept = { ...T("n2", "2026-10-30", "dividend", "O", 100, 0.27), note: "Ex-date 2026-10-30 (tax 2.00 withheld)" };
    const far = { ...T("n3", "2026-11-20", "dividend", "O", 100, 0.27), note: "Ex-date 2026-08-31" };
    const mm = matchDividends([...o, kept, far], "O", MONTHLY.slice(-3), { accounts: ["a1"], today: TODAY }).get("a1");
    a.eq([...mm].map(([ex, t]) => ex + ":" + t.id).sort().join(), "2026-10-30:n2", "n3 (81 days after 08-31) goes by its date to 10-30, already taken by n2's note: left over");
    // the note wins over the date: the one-click Add's row for 2026-10-30, its date changed to 10-28 (2 days early, so by its date it
    // would be 09-30's), still records 10-30; the broker's row for 09-30 on its pay date then records 09-30
    const early = { ...T("n4", "2026-10-28", "dividend", "O", 100, 0.27), note: "Ex-date 2026-10-30" };
    const me = matchDividends([...o, T("b2", "2026-10-15", "dividend", "O", 100, 0.27), early], "O", MONTHLY.slice(-3), { accounts: ["a1"], today: TODAY }).get("a1");
    a.eq([...me].map(([ex, t]) => ex + ":" + t.id).sort().join(), "2026-09-30:b2,2026-10-30:n4");
    a.eq([...matchDividends([...o, early], "O", MONTHLY.slice(-3), { accounts: ["a1"], today: TODAY }).get("a1")].map(([ex, t]) => ex + ":" + t.id).join(), "2026-10-30:n4", "alone too");
    // another account's transaction never records this account's dividend
    a.eq(matchDividends([...o, { ...kept, account: "a2" }], "O", MONTHLY.slice(-3), { accounts: ["a1"], today: TODAY }).get("a1").size, 0);
  });

  t.test("item 29 fix round 1: a large payment on the payer's schedule is regular (DIA's quarterly ones among its monthly ones); an extra one is large and off the schedule (between two regular ones, or too early after the last)", a => {
    // DIA's real dividends, 2025-12-19 .. 2026-11-20 (Yahoo, 2026-11-22): median amount 0.546 (2.5 × = 1.365); gaps 28, 35, 28, 28, 28,
    // 34, 29, 35, 28, 28, 35, the last eight's median 29
    const DIA = [["2025-12-19", 1.044], ["2026-01-16", 0.179], ["2026-02-20", 0.613], ["2026-03-20", 0.994], ["2026-04-17", 0.206], ["2026-05-15", 0.276],
                 ["2026-06-18", 1.405], ["2026-07-17", 0.149], ["2026-08-21", 0.437], ["2026-09-18", 1.192], ["2026-10-16", 0.114], ["2026-11-20", 0.546]].map(([d, x]) => D(d, x));
    const reg = regularDivs(DIA);
    a.eq(reg.length, 12, "June's 1.405 is over 1.365 but on the schedule (05-15 .. 07-17 is 63 days without it, over 1.5 × 29 = 43.5)");
    a.eq(paymentsPerYear(reg), 12);
    a.eq(yearSlots(reg, 12).join(), DIA.map(d => d.day).join(), "twelve real slots (was: June left out and a 2025-11-19 made up)");
    const p = projectPayments(yearSlots(reg, 12), { perShare: 0.47, from: "2026-11-01" });
    a.eq(p.map(x => x.ex.slice(0, 7)).join(), "2026-11,2026-12,2027-01,2027-02,2027-03,2027-04,2027-05,2027-06,2027-07,2027-08,2027-09,2027-10", "one a month (was: two in November, none in June)");
    a.near(historyRate(DIA, TODAY), 7.155, 1e-9, "the twelve added up, June's 1.405 too");
    // a special between two regular ones (KO's schedule, 3.00 on 2026-07-01): 06-15 .. 09-15 is 92 days without it, under 1.5 × 94
    a.eq(regularDivs([...KO.slice(0, 5), D("2026-07-01", 3.0), KO[5]]).length, 6);
    // a special as the latest dividend (COST-like: quarterly 1.02, then 15.00 63 days after the last, under 0.75 × 91 = 68.25)
    const cost = [D("2023-02-09", 0.9), D("2023-05-11", 1.02), D("2023-08-10", 1.02), D("2023-10-26", 1.02), D("2023-12-28", 15.0)];
    a.eq(regularDivs(cost).map(d => d.day).join(), "2023-02-09,2023-05-11,2023-08-10,2023-10-26");
    a.eq(regularDivs([...cost, D("2024-02-07", 1.16)]).length, 5, "and once the next regular one is in: 10-26 .. 02-07 is 104 days without it");
  });

  t.test("item 29 fix round 1: the one-click Add on a monthly payer records the month clicked (O: dated its ex-date, no exact pay date, lag 18): the month before stays offered; going down the list records every month once", a => {
    const oTx = [T("t1", "2025-01-10", "buy", "O", 100, 52)];
    const oInfo = { divs: MONTHLY, splits: [], quote: { dividendRate: 3.29, dividendDate: ts("2026-12-15") }, summary: null };
    const om = txs => dividendModel({ book: buildBook(txs), txs, accountIds: ["a1"], infoOf: () => oInfo, priceOf: () => 58, today: TODAY, year: "2026" });
    const m0 = om(oTx);
    a.eq(m0.rows[0].lag, 18); a.eq(m0.rows[0].exact, null);
    a.eq(m0.unrecorded.length, 12, "2025-11-28 .. 2026-10-30");
    a.eq(m0.unrecorded.slice(0, 2).map(c => c.ex + ">" + c.date).join(), "2026-10-30>2026-10-30,2026-09-30>2026-09-30", "dated the ex-date: no exact pay date");
    const one = [...oTx, { ...dividendTx(m0.unrecorded[0]), id: "d1" }];
    const m1 = om(one);
    a.eq(m1.unrecorded.slice(0, 2).map(c => c.ex).join(), "2026-09-30,2026-08-31", "the clicked 2026-10-30 recorded, 2026-09-30 still offered (was: 09-30 gone, 10-30 offered again)");
    a.eq(m1.unrecorded.length, 11);
    const cur = oTx.slice();
    for(let i = 0; i < 12; i++){ const m = om(cur); a.eq(m.unrecorded.length, 12 - i); cur.push({ ...dividendTx(m.unrecorded[0]), id: "k" + i }); }
    const done = om(cur);
    a.eq(done.unrecorded.length, 0); a.eq(done.pastCount, 12); a.near(done.summary.receivedAll, 12 * 27, 1e-9, "twelve months once each: 12 × 100 × 0.27");
    a.eq(new Set(cur.filter(t => t.type === "dividend").map(t => t.date)).size, 12, "no two on one date");
  });

  t.test("item 29 fix round 1: Yahoo's trailing rate more than TRAILING_STALE below the last year's payments gives way to them (SPY 5.662 against 7.583); a slot's own pay lag from the user's dividend transactions (KO's 16 days after September's ex-date, 14 after December's)", a => {
    a.eq(TRAILING_STALE, 0.15);
    // SPY's last four (gaps 91, 90, 92: quarterly): 1.90 + 1.797 + 1.904 + 1.982 = 7.583
    const spy4 = [D("2025-12-19", 1.9), D("2026-03-20", 1.797), D("2026-06-18", 1.904), D("2026-09-18", 1.982)];
    a.eq(JSON.stringify(annualRate({ quote: { trailingAnnualDividendRate: 5.662 }, divs: spy4, today: TODAY })), JSON.stringify({ rate: 7.583, source: "history" }));
    a.eq(JSON.stringify(annualRate({ quote: { trailingAnnualDividendRate: 7.0 }, divs: spy4, today: TODAY })), JSON.stringify({ rate: 7.0, source: "trailing" }),
         "7.00 is within 15% (over 7.583 × 0.85 = 6.446): Yahoo's");
    a.eq(annualRate({ quote: { trailingAnnualDividendRate: 9.0 }, divs: spy4, today: TODAY }).source, "trailing", "above the payments: Yahoo's (it may hold an extra dividend the history leaves out)");
    a.eq(annualRate({ quote: { dividendRate: 5.0, trailingAnnualDividendRate: 5.662 }, divs: spy4, today: TODAY }).source, "forward", "a forward rate is never second-guessed");
    a.eq(annualRate({ quote: { trailingAnnualDividendRate: 5.662 }, divs: spy4.slice(0, 2), today: TODAY }).source, "trailing", "the history stopped (03-20 is 247 days old): Yahoo's");
    // slotLags: transactions matched to a slot and dated after it (one dated the ex-date itself says nothing); several accounts: the median
    const map = (...accs) => new Map(accs.map((o, i) => ["a" + i, new Map(Object.entries(o).map(([ex, date]) => [ex, { date }]))]));
    const slots = yearSlots(KO, 4);
    a.eq(JSON.stringify(slotLags(slots, map({ "2026-09-15": "2026-10-01", "2026-06-15": "2026-06-15", "2026-03-13": "2026-04-01" }))),
         JSON.stringify({ "2026-03-13": 19, "2026-09-15": 16 }));
    a.eq(JSON.stringify(slotLags(slots, map({ "2026-09-15": "2026-10-01" }, { "2026-09-15": "2026-10-03" }, { "2026-09-15": "2026-10-01" }))), JSON.stringify({ "2026-09-15": 16 }), "16, 18, 16");
    a.eq(JSON.stringify(slotLags(slots, map({ "2026-09-15": "2026-12-15" }))), "{}", "91 days: over " + PAY_LAG_MAX);
    // the months with a slot's own lag: September's at 16 days pays 2027-10-01, the rest at Yahoo's 14
    const pl = projectPayments(slots, { perShare: 0.53, lag: 14, lags: { "2026-09-15": 16 }, from: "2026-11-01" });
    a.eq(pl.map(x => x.ex + ">" + x.pay).join(), "2026-12-01>2026-12-15,2027-03-12>2027-03-26,2027-06-15>2027-06-29,2027-09-15>2027-10-01");
    // without Yahoo's lag (an ETF): only a slot with its own has a pay date; an announced date takes the lag of the slot it replaces
    const pn = projectPayments(slots, { perShare: 0.53, lags: { "2026-09-15": 16 }, from: "2026-11-01" });
    a.eq(pn.map(x => x.ex + ">" + x.pay + ":" + x.payKnown).join(), "2026-12-01>2026-12-01:false,2027-03-12>2027-03-12:false,2027-06-15>2027-06-15:false,2027-09-15>2027-10-01:true");
    const pa = projectPayments(slots, { perShare: 0.53, lags: { "2026-09-15": 16 }, from: "2026-11-01", announced: "2027-09-14" });
    a.eq(pa.at(-1).ex + ">" + pa.at(-1).pay + ":" + pa.at(-1).est + ":" + pa.at(-1).payKnown, "2027-09-14>2027-09-30:false:true");
    // through the model: an ETF (no pay date from Yahoo) whose four slots the user's broker rows all date: by pay date, the key's "lagKnown"
    const etf = [T("t0", "2024-06-03", "buy", "ETF", 10, 500), ...spy4.map(d => T("r" + d.day, addDays(d.day, 42), "dividend", "ETF", 10, d.amount))];
    const em = dividendModel({ book: buildBook(etf), txs: etf, accountIds: ["a1"], priceOf: () => 600, today: TODAY, year: "2026",
                               infoOf: () => ({ divs: spy4, splits: [], quote: { quoteType: "ETF", trailingAnnualDividendRate: 7.5 }, summary: null }) });
    a.eq(em.rows[0].lag, null); a.eq(em.rows[0].lagsKnown, true); a.eq(em.lagKnown, true);
    // each slot's pay date (its row's) a year on, on a weekday of its month (fix round 2): 2026-01-30 -> Sat 2027-01-30 -> Fri 01-29
    // (January, not December); 2026-05-01 -> Sat 2027-05-01, the 1st -> Mon 05-03 (May, as the user's own record: was Fri 2027-03-19
    // + 42 = 04-30); 2026-07-30 -> Fri 2027-07-30; 2026-10-30 -> Sat 2027-10-30 -> Fri 10-29
    a.eq(em.months.map(x => x.items.map(i => i.ex + ">" + i.pay).join()).filter(Boolean).join(" | "),
         "2026-12-18>2027-01-29 | 2027-03-19>2027-05-03 | 2027-06-18>2027-07-30 | 2027-09-17>2027-10-29");
    a.eq(em.upcoming[0].ex + ">" + em.upcoming[0].pay + ":" + em.upcoming[0].payKnown, "2026-12-18>2027-01-29:true");
    a.eq(em.unrecorded.length, 0, "the four recorded");
    // the latest not recorded yet: its slot takes the median of the others' own lags (40, 42, 44 -> 42), not its ex-date's month
    const etf3 = [T("t0", "2024-06-03", "buy", "ETF", 10, 500), ...spy4.slice(0, 3).map((d, i) => T("r" + d.day, addDays(d.day, 40 + 2 * i), "dividend", "ETF", 10, d.amount))];
    const e3 = dividendModel({ book: buildBook(etf3), txs: etf3, accountIds: ["a1"], priceOf: () => 600, today: TODAY, year: "2026",
                               infoOf: () => ({ divs: spy4, splits: [], quote: { quoteType: "ETF", trailingAnnualDividendRate: 7.5 }, summary: null }) });
    a.eq(JSON.stringify(e3.rows[0].lags), JSON.stringify({ "2025-12-19": 40, "2026-03-20": 42, "2026-06-18": 44 }));
    // fix round 2: the slots' pay dates a year on: 2025-12-19 + 40 = 2026-01-28 -> Thu 2027-01-28; + 42 = 2026-05-01 -> Sat 2027-05-01
    // -> Mon 05-03; + 44 = 2026-08-01 -> Sun 2027-08-01, the 1st -> Mon 08-02 (was a Sunday); 2026-09-18 + 42 = 10-30 -> Sat -> Fri 10-29
    a.eq(e3.months.map(x => x.items.map(i => i.ex + ">" + i.pay + ":" + i.payKnown).join()).filter(Boolean).join(" | "),
         "2026-12-18>2027-01-28:true | 2027-03-19>2027-05-03:true | 2027-06-18>2027-08-02:true | 2027-09-17>2027-10-29:true",
         "40, 42, 44 days after their slots, and the median 42 for the last (was: 09-17, its ex-date's month)");
    a.eq(e3.unrecorded.map(c => c.ex).join(), "2026-09-18"); a.eq(e3.lagKnown, true);
  });

  t.test("item 29 fix round 2: a projected date stays in its month (a month-end Sunday is the Friday before, a Saturday the 1st the Monday after), a slot pays in the same month every year, so the twelve bars always add up to the income: O's Fri 2027-04-30 viewed in May 2027, its Fri 2027-12-31 in January 2028, a known 21-day lag; KO's March slot paid April 1 pays April 1", a => {
    const dow = day => new Date(Date.parse(day + "T00:00:00Z")).getUTCDay();          // the test's own weekday (0 = Sunday)
    // Sun 2028-04-30 and Sun 2028-12-31 end their months -> Fri 04-28 / 12-29 (were Mon 2028-05-01 / 2029-01-01); Sat 2027-05-01 is
    // the 1st -> Mon 05-03 (was Fri 04-30); Sun 2027-02-28 ends February -> Fri 02-26; inside a month as before: Sat 2027-07-31 ->
    // Fri 07-30, Sun 2027-08-01 -> Mon 08-02, Sat 2026-02-28 -> Fri 02-27
    for(const [d, w, want] of [["2028-04-30", 0, "2028-04-28"], ["2028-12-31", 0, "2028-12-29"], ["2027-05-01", 6, "2027-05-03"], ["2027-02-28", 0, "2027-02-26"],
                               ["2027-07-31", 6, "2027-07-30"], ["2027-08-01", 0, "2027-08-02"], ["2026-02-28", 6, "2026-02-27"], ["2027-03-13", 6, "2027-03-12"]]){
      a.eq(dow(d), w, d + "'s weekday"); a.eq(toWeekday(d), want, d);
    }
    // a slot's pay date k years on: its own year's pay date (slot + lag) a whole number of years on, on a weekday of its month
    a.eq(payOccurrence("2026-03-13", 0, 19), "2026-04-01", "the real one: slot + lag");
    a.eq(payOccurrence("2026-03-13", 1, 19), "2027-04-01", "KO: 2026-04-01 a year on (Thu); was Fri 2027-03-12 + 19 = 03-31");
    a.eq(payOccurrence("2026-03-13", 1, null), "2027-03-12", "no lag: the ex-date");
    a.eq(payOccurrence("2027-04-09", 1, 21), "2028-04-28", "2027-04-30 a year on is Sun 2028-04-30, the month's last day");
    // the checker's O: month-end ex-dates on Fridays 2026-05-29 .. 2027-04-30, no pay date, 100 shares at 3.30 a year
    const lastBiz = (y, m) => { let d = new Date(Date.UTC(y, m, 0)); while(d.getUTCDay() % 6 === 0) d = new Date(d - 864e5); return d.toISOString().slice(0, 10); };
    const oDays = []; for(let i = 0; i < 12; i++){ const t0 = 2026 * 12 + 4 + i; oDays.push(lastBiz(Math.floor(t0 / 12), t0 % 12 + 1)); }
    a.eq(oDays[0] + " .. " + oDays[11], "2026-05-29 .. 2027-04-30");
    const oTx = [T("t1", "2025-01-10", "buy", "O", 100, 52)];
    const om = (divs, today) => dividendModel({ book: buildBook(oTx), txs: oTx, accountIds: ["a1"], priceOf: () => 58, today, year: today.slice(0, 4),
                                                infoOf: () => ({ divs: divs.filter(d => d.day <= today).map(d => D(d.day, d.amount)), splits: [], quote: { dividendRate: 3.3 }, summary: null }) });
    for(const today of ["2027-04-20", "2027-05-12"]){
      const m = om(oDays.map(d => D(d, 0.275)), today);
      a.eq(m.months.map(x => x.items.length).join(""), "111111111111", today + ": one payment every month");
      a.near(m.summary.next12, m.summary.income, 1e-9, today + ": the bars add up to the income (was 302.50 against 330.00 on 2027-05-12)");
    }
    a.eq(om(oDays.map(d => D(d, 0.275)), "2027-05-12").months[11].items.map(x => x.ex + ">" + x.pay).join(), "2028-04-28>2028-04-28", "April 2028: Fri 04-28");
    // its Fri 2027-12-31 viewed in January 2028: Sun 2028-12-31 -> Fri 12-29, December's
    const yDays = []; for(let m = 1; m <= 12; m++) yDays.push(lastBiz(2027, m));
    a.eq(yDays[11], "2027-12-31");
    const mj = om(yDays.map(d => D(d, 0.275)), "2028-01-10");
    a.eq(mj.months.map(x => x.items.length).join(""), "111111111111"); a.near(mj.summary.next12, mj.summary.income, 1e-9);
    a.eq(mj.months[11].items[0].ex, "2028-12-29");
    // a known lag (Yahoo's pay date 2027-04-30 pays the real Fri 2027-04-09: exact, 21 days), viewed 2027-05-20: was 30 against 40
    const qTx = [T("t1", "2025-01-10", "buy", "QQ", 100, 52)];
    const qd = ["2026-07-10", "2026-10-09", "2027-01-08", "2027-04-09"].map(d => D(d, 0.1));
    const qm = dividendModel({ book: buildBook(qTx), txs: qTx, accountIds: ["a1"], priceOf: () => 58, today: "2027-05-20", year: "2027",
                               infoOf: () => ({ divs: qd, splits: [], quote: { dividendRate: 0.4, dividendDate: ts("2027-04-30") }, summary: null }) });
    a.eq(qm.rows[0].lag, 21); a.near(qm.summary.next12, 40, 1e-9);
    a.eq(qm.months.map(x => x.items.map(i => i.ex + ">" + i.pay).join()).filter(Boolean).join(" | "),
         "2027-07-09>2027-07-30 | 2027-10-08>2027-10-29 | 2028-01-07>2028-01-28 | 2028-04-10>2028-04-28",
         "07-31, 10-30, 01-29 a year on are Saturdays (the Friday before); 2028-04-30 a Sunday at the month's end (Friday 04-28, not Monday 05-01)");
    // KO with the broker's rows on its real pay dates (2025-12-15, 2026-04-01, 07-01, 10-01): Dec, Apr, Jul, Oct (March was 03-31)
    const kTx = [T("t1", "2024-03-01", "buy", "KO", 20, 60), T("d1", "2025-12-15", "dividend", "KO", 20, 0.51), T("d2", "2026-04-01", "dividend", "KO", 20, 0.53),
                 T("d3", "2026-07-01", "dividend", "KO", 20, 0.53), T("d4", "2026-10-01", "dividend", "KO", 20, 0.53)];
    const km = dividendModel({ book: buildBook(kTx), txs: kTx, accountIds: ["a1"], priceOf: () => 70, today: TODAY, year: "2026",
                               infoOf: () => ({ divs: KO, splits: [], quote: { dividendRate: 2.12, dividendDate: ts("2026-12-15") }, summary: null }) });
    a.eq(JSON.stringify(km.rows[0].lags), JSON.stringify({ "2025-12-01": 14, "2026-03-13": 19, "2026-06-15": 16, "2026-09-15": 16 }));
    a.eq(km.months.map(x => x.total.toFixed(2)).join(), "0.00,10.60,0.00,0.00,0.00,10.60,0.00,0.00,10.60,0.00,0.00,10.60");
    a.eq(km.months[5].items.map(x => x.ex + ">" + x.pay).join(), "2027-03-12>2027-04-01", "April's bar: ex Fri 2027-03-12, paid Thu 2027-04-01");
    a.eq(dow("2027-04-01"), 4); a.eq(dow("2027-07-01"), 4); a.eq(dow("2027-10-01"), 5);
    // O (Yahoo's 2026-12-15 against the projected Fri 2026-11-27, which is Sat 11-28 a year on from its 2025-11-28 slot): 18 days
    // after the weekday, 17 after the slot's date; its December payment and its next ex-date both pay Yahoo's 2026-12-15
    const MO = dividendModel({ book: buildBook([T("t1", "2025-01-10", "buy", "O", 100, 52)]), txs: [T("t1", "2025-01-10", "buy", "O", 100, 52)], accountIds: ["a1"],
                               priceOf: () => 58, today: TODAY, year: "2026", infoOf: () => ({ divs: MONTHLY, splits: [], quote: { dividendRate: 3.29, dividendDate: ts("2026-12-15") }, summary: null }) });
    a.eq(MO.rows[0].lag, 18); a.eq(MO.rows[0].lags["2025-11-28"], 17);
    a.eq(MO.months[1].items.map(x => x.ex + ">" + x.pay).join(), "2026-11-27>2026-12-15"); a.eq(MO.upcoming[0].ex + ">" + MO.upcoming[0].pay, "2026-11-27>2026-12-15");
    a.near(MO.summary.next12, MO.summary.income, 1e-9);
    // every slot, every lag, every window: exactly one payment, in the window, on a weekday, in its own pay date's month, never before its ex-date
    const slots = ["2026-01-01", "2026-01-30", "2026-02-27", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-01", "2026-05-29", "2026-08-31", "2026-10-30", "2026-11-30", "2026-12-31"];
    let bad = 0, n = 0;
    for(const s of slots) for(const L of [null, 0, 1, 2, 14, 19, 21, 31, 46, 60, 75]) for(let mo = 0; mo < 96; mo++){
      const from = `${2027 + Math.floor(mo / 12)}-${String(mo % 12 + 1).padStart(2, "0")}-01`, end = `${2027 + Math.floor((mo + 12) / 12)}-${String(mo % 12 + 1).padStart(2, "0")}-01`;
      const p = projectPayments([s], { perShare: 1, lags: L == null ? null : { [s]: L }, from });
      const own = addDays(s, L ?? 0).slice(5, 7);
      n++;
      if(p.length !== 1 || p[0].pay < from || p[0].pay >= end || p[0].pay < p[0].ex || (p[0].est && dow(p[0].pay) % 6 === 0) || (p[0].est && p[0].pay.slice(5, 7) !== own)) bad++;
    }
    a.eq(bad, 0, `of ${n} slot / lag / window cases`);
  });

  t.test("item 29 fix round 2: a dividend added here and then imported from the broker's CSV is the same dividend: the import preview knows it (recordedBefore), the section lists it as recorded twice (doubles), a past ex-date not paid yet says so; two broker rows for one ex-date are not doubles", a => {
    const held = [T("t1", "2025-01-10", "buy", "O", 100, 52)];
    const oInfo = { divs: MONTHLY, splits: [], quote: { dividendRate: 3.29, dividendDate: ts("2026-12-15") }, summary: null };
    const om = txs => dividendModel({ book: buildBook(txs), txs, accountIds: ["a1", "a2"], infoOf: s => s === "O" ? oInfo : null, priceOf: () => 58, today: TODAY, year: "2026" });
    // the one-click Add of O 2026-10-30 (dated its ex-date: no exact pay date), then the broker's export with that dividend on its pay date
    const offer = om(held).unrecorded.find(c => c.ex === "2026-10-30");
    a.eq(offer.unpaid, false, "lag 18: paid ~2026-11-17, before today");
    const app = { ...normTx(dividendTx(offer)), id: "n1" };
    a.eq(app.date + " " + app.note, "2026-10-30 Ex-date 2026-10-30");
    const csv = "Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount,Account\n" +
                "11/14/2026,Cash Dividend,O,REALTY INCOME CORP,,,,27.00,Brokerage\n" +           // pays 10-30: recorded by n1
                "10/15/2026,Cash Dividend,O,REALTY INCOME CORP,,,,27.00,Brokerage\n" +           // pays 09-30: not recorded
                "11/14/2026,Cash Dividend,O,REALTY INCOME CORP,,,,27.00,IRA\n" +                 // another account's
                "11/16/2026,Cash Dividend,KO,COCA COLA,,,,10.60,Brokerage\n";                    // its history not in: nothing said
    const rows = parseCsv(csv);
    const inc = mapRows(rows, guessMapping(rows[0]), { account: "a1", accountFor: n => n === "IRA" ? "a2" : "a1", header: 0 }).map(r => r.tx);
    a.eq(inc.map(t => `${t.date} ${t.type} ${t.symbol} ${t.account} ${cashOf(t)}`).join(" | "),
         "2026-11-14 dividend O a1 27 | 2026-10-15 dividend O a1 27 | 2026-11-14 dividend O a2 27 | 2026-11-16 dividend KO a1 10.6");
    a.eq(markDuplicates([...held, app], inc).map(t => t.dup).join(), "false,false,false,false", "no two equal: item 28's duplicate check calls them all new");
    const rb = recordedBefore([...held, app], inc, s => s === "O" ? MONTHLY : null, { today: TODAY });
    a.eq(rb.map(x => x ? x.ex + ":" + x.by.id : "-").join(), "2026-10-30:n1,-,-,-");
    // in the other order (the broker's row first), the section does not offer that ex-date, so there is nothing to add twice
    const imported = [...held, { ...inc[0], id: "b1" }];
    a.eq(om(imported).unrecorded.some(c => c.ex === "2026-10-30"), false, "recorded by the broker's row");
    a.eq(recordedBefore(imported, [inc[0]], () => MONTHLY, { today: TODAY })[0], null, "the same row again is item 28's Duplicate, not this");
    // both in (imported before this fix, or with the history not in): listed as recorded twice, the one added here to remove
    const both = [...held, app, { ...inc[0], id: "b1" }];
    const m2 = om(both);
    a.near(m2.summary.receivedAll, 54, 1e-9, "counted twice");
    a.eq(m2.doubles.map(x => `${x.sym} ${x.account} ${x.ex} ${x.tx.id} [${x.others.map(o => o.id)}]`).join(), "O a1 2026-10-30 n1 [b1]");
    const m3 = om(both.filter(t => t.id !== "n1"));
    a.eq(m3.doubles.length, 0); a.near(m3.summary.receivedAll, 27, 1e-9); a.eq(m3.unrecorded.some(c => c.ex === "2026-10-30"), false);
    // two broker rows for one ex-date (a qualified and a non-qualified part): both count, no double, and no import flag
    const parts = [...held, T("q1", "2026-11-14", "dividend", "O", 0, 20), T("q2", "2026-11-14", "dividend", "O", 0, 7)];
    a.eq(om(parts).doubles.length, 0); a.near(om(parts).summary.receivedAll, 27, 1e-9);
    a.eq(recordedBefore(parts, [{ ...T("", "2026-11-14", "dividend", "O", 0, 7.5) }], () => MONTHLY, { today: TODAY })[0], null, "recorded by a broker's row, not one added here");
    // one added here and the broker's two parts: the one added here is the double, both parts stay (and both are flagged on import)
    const mixed = [...held, app, T("q1", "2026-11-14", "dividend", "O", 0, 20), T("q2", "2026-11-14", "dividend", "O", 0, 7)];
    a.eq(om(mixed).doubles.map(x => `${x.tx.id} [${x.others.map(o => o.id)}]`).join(), "n1 [q1,q2]");
    a.eq(recordedBefore([...held, app], [T("", "2026-11-14", "dividend", "O", 0, 20), T("", "2026-11-14", "dividend", "O", 0, 7)], () => MONTHLY, { today: TODAY })
           .map(x => x && x.ex).join(), "2026-10-30,2026-10-30");
    // two added here for one ex-date (a double-click before the fix): the later one
    const twice = [...held, app, { ...app, id: "n2" }];
    a.eq(om(twice).doubles.map(x => `${x.tx.id} [${x.others.map(o => o.id)}]`).join(), "n2 [n1]");
    // the checker's MSFT: added on 2026-11-22 dated its ex-date 2026-11-19 (Yahoo's pay date 12-10 still to come: "not paid yet"),
    // then on 2026-12-20 the broker's 12/10/2026 row for $9.80
    const mHeld = [T("t1", "2025-06-02", "buy", "MSFT", 10, 400)];
    const mInfo = { divs: [D("2026-08-20", 0.91), D("2026-11-19", 0.98)], splits: [], quote: { dividendRate: 3.92, dividendDate: ts("2026-12-10") }, summary: null };
    const mm = (txs, today) => dividendModel({ book: buildBook(txs), txs, accountIds: ["a1"], infoOf: () => mInfo, priceOf: () => 480, today, year: today.slice(0, 4) });
    const mo = mm(mHeld, TODAY).unrecorded[0];
    a.eq(`${mo.ex} ${mo.date} ${mo.paid} ${mo.unpaid}`, "2026-11-19 2026-11-19 2026-12-10 true");
    const mApp = { ...normTx(dividendTx(mo)), id: "m1" }, row = normTx(T("", "2026-12-10", "dividend", "MSFT", 0, 9.8));
    a.eq(recordedBefore([...mHeld, mApp], [row], () => mInfo.divs, { today: "2026-12-20" })[0]?.ex, "2026-11-19");
    a.eq(mm([...mHeld, mApp, { ...row, id: "r1" }], "2026-12-20").doubles.map(x => x.tx.id).join(), "m1");
    // an ETF whose pay lag only the user's rows give (21 days): its 2026-11-20 is not paid yet either (~2026-12-11)
    const dia = [T("t0", "2025-06-02", "buy", "DIA", 10, 400), ...THIRD_FRIDAYS.slice(0, 11).map(d => T("r" + d.day, addDays(d.day, 21), "dividend", "DIA", 10, 0.25))];
    const dm = dividendModel({ book: buildBook(dia), txs: dia, accountIds: ["a1"], priceOf: () => 450, today: TODAY, year: "2026",
                               infoOf: () => ({ divs: THIRD_FRIDAYS, splits: [], quote: { quoteType: "ETF", trailingAnnualDividendRate: 3.0 }, summary: null }) });
    a.eq(dm.unrecorded.map(c => `${c.ex} ${c.unpaid} ${c.payDay}`).join(), "2026-11-20 true 2026-12-11"); a.eq(dm.doubles.length, 0);
  });

  t.test("final audit A3: a broker's row of a dividend added here dated its ex-date is the real receipt (recordedBefore's replace: imported in its place), in another month or (fix round 1) the same one; when the row is the app's own, the one added here stands", a => {
    const held = [T("t1", "2025-01-10", "buy", "O", 100, 52)];
    const app = (ex, id = "n1") => ({ ...T(id, ex, "dividend", "O", 100, 0.27), note: `Ex-date ${ex}` });      // the one-click Add, dated its ex-date
    const rb = (existing, rows) => recordedBefore([...held, ...existing], rows, () => MONTHLY, { today: TODAY }).map(x => x ? `${x.ex}:${x.by.id}:${x.replace}` : "-").join();
    // O 10-30 paid 11-14 (the fix round 2 case): October's one-click record, November's receipt
    a.eq(rb([app("2026-10-30")], [T("", "2026-11-14", "dividend", "O", 0, 27)]), "2026-10-30:n1:true", "another month: the row replaces it");
    // a year apart: 2025-12-31's paid in January (another tax year)
    a.eq(rb([app("2025-12-31")], [T("", "2026-01-15", "dividend", "O", 0, 27)]), "2025-12-31:n1:true");
    // fix round 1: the same month (a row dated the ex-date itself, 09-30) replaces it too: its own day and amount (as
    // the one-click record's, or net of a 15% withholding) are the receipt's (it stood, and hid them)
    a.eq(rb([app("2026-09-30")], [T("", "2026-09-30", "dividend", "O", 0, 27)]), "2026-09-30:n1:true");
    a.eq(rb([app("2026-09-30")], [T("", "2026-09-30", "dividend", "O", 0, 22.95)]), "2026-09-30:n1:true");
    // the broker's two parts of one payment both replace it (one removal)
    a.eq(rb([app("2026-10-30")], [T("", "2026-11-14", "dividend", "O", 0, 20), T("", "2026-11-14", "dividend", "O", 0, 7)]), "2026-10-30:n1:true,2026-10-30:n1:true");
    // a row that is the app's own (an export of this app's records: its note names the ex-date): not the receipt
    a.eq(rb([app("2026-10-30")], [{ ...T("", "2026-11-14", "dividend", "O", 100, 0.27), note: "Ex-date 2026-10-30" }]), "2026-10-30:n1:false");
    // recorded by a broker's row (not one added here): nothing, as before
    a.eq(rb([T("b1", "2026-11-14", "dividend", "O", 0, 27)], [T("", "2026-11-14", "dividend", "O", 0, 7)]), "-");
  });

  t.test("item 29 fix round 2: the model sorts the transactions once and matches each symbol's dividends once, however many symbols (was three sorts of every transaction per held symbol on every repaint)", a => {
    const txs = [], info = {};
    for(let s = 0; s < 30; s++){
      const sym = "S" + s;
      txs.push(T("b" + s, "2024-01-02", "buy", sym, 100, 50));
      MONTHLY.forEach((d, i) => txs.push(T(`d${s}_${i}`, addDays(d.day, 16), "dividend", sym, 100, 0.27)));
      info[sym] = { divs: MONTHLY, splits: [], quote: { dividendRate: 3.24 }, summary: null };
    }
    const book = buildBook(txs);
    divStats.sorts = 0; divStats.matches = 0;
    const m = dividendModel({ book, txs, accountIds: ["a1"], infoOf: s => info[s], priceOf: () => 55, today: TODAY, year: "2026" });
    a.eq(divStats.sorts, 1, "one sort"); a.eq(divStats.matches, 30, "one match per symbol (its slots' lags, its past ex-dates and its doubles share it)");
    a.eq(m.rows.length, 30); a.eq(m.unrecorded.length, 0, "every month recorded"); a.near(m.summary.next12, m.summary.income, 1e-9);
  });
}
