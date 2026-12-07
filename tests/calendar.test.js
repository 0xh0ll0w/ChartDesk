/* Item 33: the earnings and dividend calendar (js/calendar-model.js), pure, and item 30's reminder
   (kind "date") it makes. Expected values are worked out by hand. The quotes and summaries are trimmed
   from Yahoo's answers of 2026-11-23 (CRM, KO, AAPL, MSFT, SCHD, O). */
import { CAL_DAYS, BADGE_DAYS, CAL_SCOPES, CAL_MODULES, CAL_MAX_AGE, CAL_RETRY_MS, CAL_DIVS_KEPT, marketToday, plusDays, tradingDayBefore, inDays,
         canHaveEvents, calendarSymbols, paysDividends, earningsEvent, paymentOf, announcedDividends, sharesBefore, projectedDividends,
         buildCalendar, isMine, filterEvents, countWithin, groupByDay, eventWords, reminderFor as reminderDay, reminderNote, trimSummary,
         readStore, storeText, entryDivs, entrySplits, nextAsk, remindersOf, bellOpens, isOwnNote, MOVED_MAX, soldRecently, newerHistory } from "../js/calendar-model.js";
import { SUMMARY_MODULES, keyFigures } from "../js/keystats-model.js";
import { dividendModel, PAY_LAG_MAX } from "../js/dividends-model.js";
import { buildBook, sortTxs } from "../js/portfolio-model.js";
import { CAL_SCOPE_IDS, PREF_DEFAULTS, normPrefs } from "../js/prefs.js";
import { EMPTY_STATES, emptyStateModel } from "../js/empty-state.js";
import { DEVICE_KEYS, defaultDoc } from "../js/userdata.js";
import { fmtDayKey } from "../js/format.js";
import { ALERT_RULES, normAlert, alertErrors, measure, stepAlert, armedState, condText, firedText, nowWords, alertSymbols, isReminder,
         repeatsOf, clockAt, clockWords, dayReached, logEntry, alertLines, statusOf } from "../js/alerts-model.js";

const NOW = Date.UTC(2026, 10, 24, 2, 0);                 // Mon 2026-11-23, 21:00 in New York (already the 24th in UTC)
const TODAY = "2026-11-23";
const END = "2027-01-07";                                 // 45 days on: 7 in November, 31 in December, 7 in January
const ts = day => Date.parse(day + "T00:00:00Z") / 1000;  // a date-only Yahoo field (midnight UTC)
const ny = (day, hh, mm = 0) => ts(day) + (hh + 5) * 3600 + mm * 60;   // a New York wall-clock time in winter (EST, -5 h)
const eq = (sym, x = {}) => ({ symbol: sym, quoteType: "EQUITY", exchangeTimezoneName: "America/New_York", currency: "USD", shortName: sym + " Inc.", regularMarketPrice: 100, ...x });
const T = (id, date, type, symbol, qty, price, account = "a1") => ({ id, date, type, symbol, qty, price, fees: 0, account, note: "" });
const D = (day, amount) => ({ day, amount });
const CRM = eq("CRM", { earningsTimestamp: 1796245200, earningsTimestampStart: 1796245200, earningsTimestampEnd: 1796245200, isEarningsDateEstimate: false, dividendDate: 1791417600, dividendRate: 1.76 });
const AAPL = eq("AAPL", { earningsTimestamp: 1793653200, earningsTimestampStart: 1801170000, earningsTimestampEnd: 1801170000, isEarningsDateEstimate: true });
const KO = eq("KO", { earningsTimestamp: 1793104200, earningsTimestampStart: 1793104200, earningsTimestampEnd: 1793104200, isEarningsDateEstimate: false, dividendDate: 1797292800, dividendRate: 2.12 });
const KO_SUM = { calendarEvents: { earnings: { earningsDate: [1793104200], isEarningsDateEstimate: false, earningsAverage: 0.60823, earningsLow: 0.59, earningsHigh: 0.74 }, exDividendDate: 1796083200, dividendDate: 1797292800 },
                 summaryDetail: { dividendRate: 2.12, exDividendDate: 1796083200 }, defaultKeyStatistics: { lastDividendValue: 0.53, lastDividendDate: 1789430400 } };
const MSFT = eq("MSFT", { dividendDate: ts("2026-12-10"), dividendRate: 3.92 });
const MSFT_DIVS = [D("2025-11-20", 0.91), D("2026-02-19", 0.91), D("2026-05-21", 0.91), D("2026-08-20", 0.91), D("2026-11-19", 0.97)];
const SCHD = { symbol: "SCHD", quoteType: "ETF", exchangeTimezoneName: "America/New_York", currency: "USD", shortName: "Schwab US Dividend", trailingAnnualDividendRate: 0, dividendYield: 2.95, regularMarketPrice: 33.94 };
const SCHD_DIVS = [D("2025-06-25", 0.26), D("2025-09-24", 0.26), D("2025-12-10", 0.278), D("2026-03-25", 0.257), D("2026-06-24", 0.253), D("2026-09-23", 0.267)];
const O = eq("O", { dividendDate: ts("2026-12-15"), dividendRate: 3.29 });
const O_SUM = { calendarEvents: { exDividendDate: ts("2026-11-30"), dividendDate: ts("2026-12-15") } };
const O_DIVS = ["2025-11-28", "2025-12-31", "2026-01-30", "2026-02-27", "2026-03-31", "2026-04-30", "2026-05-29", "2026-06-30", "2026-07-31",
                "2026-08-31", "2026-09-30", "2026-10-30"].map(d => D(d, 0.271));
const short = e => [e.day, e.sym, e.type, e.est ? "est" : "", e.cash ?? ""].join(" ");

export default function(t){
  t.test("item 33: days: New York's today, the window, the trading day before, the words", a => {
    a.eq(marketToday(NOW), TODAY, "21:00 in New York on the 23rd (UTC's 24th)");
    a.eq(marketToday(Date.UTC(2026, 10, 24, 5, 0)), "2026-11-24", "its midnight");
    a.eq(marketToday(Date.UTC(2026, 6, 24, 3, 59)), "2026-07-23", "summer (EDT, -4 h)"); a.eq(marketToday(Date.UTC(2026, 6, 24, 4, 0)), "2026-07-24");
    a.eq(plusDays(TODAY, CAL_DAYS), END); a.eq(CAL_DAYS, 45); a.eq(BADGE_DAYS, 7);
    a.eq(tradingDayBefore("2026-12-02"), "2026-12-01", "Wednesday: Tuesday"); a.eq(tradingDayBefore("2026-11-30"), "2026-11-27", "Monday: the Friday, not the Sunday");
    a.eq(tradingDayBefore("2026-11-29"), "2026-11-27"); a.eq(tradingDayBefore("2026-11-24"), "2026-11-23"); a.eq(tradingDayBefore("2027-01-01"), "2026-12-31");
    a.eq([0, 1, 2, 9].map(inDays).join(), "today,tomorrow,in 2 days,in 9 days");
    a.eq(fmtDayKey("2026-12-02"), "Wed, Dec 2"); a.eq(fmtDayKey("2026-12-02", { year: true }), "Wed, Dec 2, 2026"); a.eq(fmtDayKey("2026-12-02", { weekday: false }), "Dec 2");
    a.eq(fmtDayKey("nonsense"), "—"); a.eq(fmtDayKey(null), "—");
  });

  t.test("item 33: the symbols: every list's and the holdings', each once; no index, crypto, FX, future or ratio; by Yahoo's type once known", a => {
    a.eq(calendarSymbols([["SPY", "^GSPC", "BTC-USD", "aapl"], ["AAPL", "GC=F", "EURUSD=X", "AAPL/SPY", "BRK-B"], ["KO"]]).join(), "SPY,AAPL,BRK-B,KO");
    a.eq(calendarSymbols([["DX-Y.NYB", "KO"]], s => s === "DX-Y.NYB" ? "INDEX" : null).join(), "KO", "an index by its type");
    a.ok(canHaveEvents("DX-Y.NYB"), "its form alone does not tell"); a.ok(!canHaveEvents("ETH-USD")); a.ok(!canHaveEvents("KO", "FUTURE")); a.ok(canHaveEvents("VFIAX", "MUTUALFUND"));
    a.eq(calendarSymbols([null, undefined, []]).length, 0);
    a.ok(paysDividends(KO)); a.ok(paysDividends(SCHD), "a fund, whatever its fields say"); a.ok(!paysDividends(eq("TSLA"))); a.ok(!paysDividends(eq("X", { dividendRate: 0, dividendYield: 0 }))); a.ok(!paysDividends(null));
  });

  t.test("item 33: earnings: the strip's own date on the exchange's day, before / after the session, the estimate flag, the EPS estimate of that report only", a => {
    const at = (quote, x = {}) => earningsEvent({ sym: quote.symbol, quote, now: NOW, today: TODAY, end: END, ...x });
    const e = at(CRM);
    a.eq(e.day, "2026-12-02", "1796245200 = 2026-12-02 21:00 UTC = 16:00 in New York"); a.eq(e.session, "after the close"); a.eq(e.est, false); a.eq(e.eps, null); a.eq(e.endDay, null);
    a.eq(e.ts, keyFigures({ sym: "CRM", quote: CRM, now: NOW }).earn.ts, "the strip's date");
    a.eq(at(AAPL), null, "2027-01-28 is past the 45 days");
    const est = at(AAPL, { end: "2027-02-28" });
    a.eq(est.day, "2027-01-28"); a.eq(est.est, true);
    a.eq(at(KO), null, "only a past report"); a.eq(at(KO, { summary: KO_SUM }), null, "its summary still holds that past date");
    a.eq(at({ ...SCHD, earningsTimestamp: 1796245200 }), null, "a fund's stray date is no report"); a.eq(earningsEvent({ sym: "X", quote: null, now: NOW, today: TODAY, end: END }), null);
    const q = (tm, x = {}) => eq("Q", { earningsTimestamp: tm, earningsTimestampStart: tm, earningsTimestampEnd: tm, ...x });
    a.eq(at(q(ny("2026-12-01", 7, 30))).session, "before the open"); a.eq(at(q(ny("2026-12-01", 12))).session, "", "during the session: not said");
    a.eq(at(q(ny("2026-12-01", 9, 30))).session, ""); a.eq(at(q(ny("2026-12-01", 16))).session, "after the close");
    a.eq(at(q(ts("2026-12-02"))).session, "", "midnight UTC: a date without a time");
    a.eq(at(q(ny("2026-11-23", 8))).day, TODAY, "today's report is listed all day"); a.eq(at(q(ny("2026-11-22", 20))), null);
    a.eq(at(q(ny(END, 16))).day, END, "the last day of the window"); a.eq(at(q(ny("2027-01-08", 8))), null);
    const range = at(q(ny("2026-12-01", 16), { earningsTimestampEnd: ny("2026-12-04", 16) }));
    a.eq(range.day + ".." + range.endDay, "2026-12-01..2026-12-04", "a window of days");
    // the EPS estimate: calendarEvents' report must be this one
    const sum = { calendarEvents: { earnings: { earningsDate: [1796245200], earningsAverage: 3.4466, earningsLow: 3.39, earningsHigh: 3.85 } } };
    a.eq(JSON.stringify(at(CRM, { summary: sum }).eps), JSON.stringify({ avg: 3.4466, low: 3.39, high: 3.85 }));
    a.eq(at(CRM, { summary: { calendarEvents: { earnings: { earningsDate: [1788000000], earningsAverage: 3.4466 } } } }).eps, null, "another report's estimate");
    // a summary is as old as it is (the strip's, the device's copy): the quote's date wins; alone it still speaks
    const moved = eq("M", { earningsTimestampStart: ny("2026-12-09", 16), earningsTimestamp: ny("2026-12-09", 16), earningsTimestampEnd: ny("2026-12-09", 16), isEarningsDateEstimate: false });
    const old = { calendarEvents: { earnings: { earningsDate: [ny("2026-12-02", 16)], isEarningsDateEstimate: true, earningsAverage: 1.5 } } };
    const mv = at(moved, { summary: old });
    a.eq(mv.day, "2026-12-09", "a report moved a week later does not stay on its old day"); a.eq(mv.endDay, null, "not \"by\" the new one"); a.eq(mv.eps, null, "nor its old estimate"); a.eq(mv.est, false);
    a.eq(at(moved, { summary: old }).ts, keyFigures({ sym: "M", quote: moved, summary: old, now: NOW }).earn.ts, "the strip, the chart and the table show the same date");
    const n = at(eq("N", { earningsTimestamp: ny("2026-10-27", 8), isEarningsDateEstimate: false }), { summary: old });
    a.eq(n.day, "2026-12-02", "a quote that names only the last report"); a.eq(n.est, true, "the summary's date with the summary's flag, not the last report's"); a.eq(n.eps.avg, 1.5);
    // no quote (no crumb): a stock's kept date; never a symbol whose type is not known as one
    const bare = x => earningsEvent({ sym: "N", quote: null, summary: old, now: NOW, today: TODAY, end: END, ...x });
    a.eq(bare({ type: "EQUITY" }).day, "2026-12-02"); a.eq(bare({ type: "EQUITY" }).session, "after the close"); a.eq(bare({}), null); a.eq(bare({ type: "ETF" }), null); a.eq(bare({ type: "EQUITY", summary: null }), null);
    // the report's own day: Yahoo has moved Start..End and the flag on to the next one
    const day = eq("R", { earningsTimestamp: ny("2026-11-23", 16, 5), earningsTimestampStart: 1801170000, earningsTimestampEnd: 1801256400, isEarningsDateEstimate: true });
    a.eq(at(day).day, TODAY); a.eq(at(day).est, false, "not the next one's estimate"); a.eq(at(day).endDay, null, "nor its window");
    a.eq(keyFigures({ sym: "AAPL", quote: AAPL, now: NOW }).earn.est, true, "the next date alone keeps its flag");
  });

  t.test("item 33: Yahoo's own dividend dates: the announced ex-date, the pay date with the ex-date it pays, one payment a share", a => {
    const at = (quote, summary) => announcedDividends({ quote, summary, today: TODAY, end: END });
    a.eq(JSON.stringify(at(KO, KO_SUM)), JSON.stringify({ ex: [{ day: "2026-12-01", perShare: 0.53, est: false }], pay: [{ day: "2026-12-15", perShare: 0.53, ex: "2026-12-01", est: false }], annual: 2.12 }),
      "2.12 a year, 0.53 the last time: quarterly");
    a.eq(JSON.stringify(at(KO, null)), JSON.stringify({ ex: [], pay: [{ day: "2026-12-15", perShare: null, ex: null, est: false }], annual: 2.12 }), "the quote alone: the pay date and the annual rate");
    a.eq(JSON.stringify(at(CRM, null)), JSON.stringify({ ex: [], pay: [], annual: 1.76 }), "a past pay date");
    // the dividend has gone ex: its pay date pairs the last one (lastDividendDate), at that amount
    const sum = { calendarEvents: { exDividendDate: ts("2026-11-19") }, defaultKeyStatistics: { lastDividendDate: ts("2026-11-19"), lastDividendValue: 0.97 } };
    a.eq(JSON.stringify(at(MSFT, sum)), JSON.stringify({ ex: [], pay: [{ day: "2026-12-10", perShare: 0.97, ex: "2026-11-19", est: false }], annual: 3.92 }));
    const ex = at(eq("X", {}), { calendarEvents: { exDividendDate: ts("2026-11-23"), dividendDate: ts("2027-03-20") } });
    a.eq(ex.ex[0].day, TODAY, "an ex-date today"); a.eq(ex.ex[0].perShare, null, "no amount known"); a.eq(ex.pay.length, 0, "past the window");
    a.eq(JSON.stringify(paymentOf({ quote: null, summary: { defaultKeyStatistics: { lastDividendDate: ts("2026-09-15"), lastDividendValue: 0.4 } }, today: TODAY })), JSON.stringify({ perShare: 0.4, annual: null, last: { day: "2026-09-15", amount: 0.4 } }));
  });

  t.test("item 33: the shares held at an ex-date's open: trades before it, a split on it, every account", a => {
    const txs = sortTxs([T("1", "2026-01-05", "buy", "MSFT", 10, 400), T("2", "2026-02-05", "buy", "MSFT", 4, 400, "a2"), T("3", "2026-11-19", "buy", "MSFT", 100, 400),
                         { id: "4", date: "2026-06-01", type: "split", symbol: "MSFT", qty: 2, price: 1, fees: 0, account: "a1", note: "" }, T("5", "2026-11-20", "sell", "MSFT", 20, 500), T("6", "2026-01-05", "buy", "KO", 7, 60)]);
    const ratio = sortTxs([T("1", "2026-01-05", "buy", "MSFT", 10, 400)]);
    a.eq(sharesBefore(ratio, "MSFT", "2026-01-05"), 0, "bought on the ex-date: no dividend"); a.eq(sharesBefore(ratio, "MSFT", "2026-01-06"), 10);
    a.eq(sharesBefore(txs, "MSFT", "2026-05-01"), 14, "both accounts"); a.eq(sharesBefore(txs, "MSFT", "2027-01-01") > 0, true); a.eq(sharesBefore(txs, "NVDA", "2026-05-01"), 0);
    const before = sharesBefore(txs, "MSFT", "2026-11-19"), after = sharesBefore(txs, "MSFT", "2026-11-20");
    a.eq(after - before, 100, "the buy of the ex-date counts from the next day");
  });

  t.test("item 33: the calendar: the window, order, the cash of the shares held (at the ex-date's open for a pay date gone ex), sold shares still paid", a => {
    const info = { CRM: { quote: CRM }, KO: { quote: KO, summary: KO_SUM }, MSFT: { quote: MSFT, divs: MSFT_DIVS, splits: [] }, AAPL: { quote: AAPL } };
    const txs = [T("1", "2026-03-02", "buy", "KO", 100, 70), T("2", "2026-03-02", "buy", "MSFT", 10, 400), T("3", "2026-11-20", "buy", "MSFT", 5, 400)];
    const cal = buildCalendar({ symbols: ["AAPL", "CRM", "KO", "MSFT"], book: buildBook(txs), txs, infoOf: s => info[s], now: NOW });
    a.eq(cal.today, TODAY); a.eq(cal.end, END);
    a.eq(cal.events.map(short).join(" | "), "2026-12-01 KO ex  53 | 2026-12-02 CRM earnings   | 2026-12-10 MSFT pay  9.7 | 2026-12-15 KO pay  53",
      "KO 100 × 0.53; MSFT the 0.97 it went ex with (not 3.92 / 4) × the 10 held at the open of 11-19, not the 15 held now");
    a.eq(cal.events.map(e => e.days).join(), "8,9,17,22"); a.eq(cal.events.map(e => e.held).join(), "true,false,true,true");
    a.eq(cal.events[2].ex, "2026-11-19"); a.eq(cal.events[2].shares, 10);
    // MSFT sold after its ex-date: the dividend is still paid; not a holding any more
    const sold = [...txs, T("4", "2026-11-20", "sell", "MSFT", 15, 500)];
    const c2 = buildCalendar({ symbols: ["MSFT"], book: buildBook(sold), txs: sold, infoOf: s => ({ quote: MSFT, summary: { calendarEvents: { exDividendDate: ts("2026-11-19") }, defaultKeyStatistics: { lastDividendDate: ts("2026-11-19"), lastDividendValue: 0.98 } } }), now: NOW });
    a.eq(c2.events.map(short).join(), "2026-12-10 MSFT pay  9.8"); a.eq(c2.events[0].held, false); a.ok(isMine(c2.events[0]), "in Holdings only: it is owed");
    // the ex-date itself: the shares of its open, whatever is traded that day (fix round 1)
    const onDay = (list, day = TODAY) => buildCalendar({ symbols: ["XX"], book: buildBook(list), txs: list, now: NOW,
      infoOf: () => ({ quote: eq("XX", { dividendRate: 2.12, dividendDate: ts("2026-12-15") }), summary: { calendarEvents: { exDividendDate: ts(day) }, defaultKeyStatistics: { lastDividendDate: ts("2026-08-24"), lastDividendValue: 0.53 } } }) });
    const cash = c => c.events.map(e => `${e.type} ${e.shares} ${e.cash}`).join(" | "), held = T("1", "2026-03-02", "buy", "XX", 60, 70);
    a.eq(cash(onDay([T("1", TODAY, "buy", "XX", 100, 70)])), "ex 0 null | pay 0 null", "bought on the ex-date: no dividend");
    a.eq(cash(onDay([held, T("2", TODAY, "buy", "XX", 40, 70)])), "ex 60 31.8 | pay 60 31.8");
    a.eq(cash(onDay([held, T("2", TODAY, "sell", "XX", 20, 70)])), "ex 60 31.8 | pay 60 31.8", "sold on the ex-date: the dividend stays");
    const gone = onDay([held, T("2", TODAY, "sell", "XX", 60, 70)]);
    a.eq(cash(gone), "ex 60 31.8 | pay 60 31.8"); a.ok(gone.events.every(e => !e.held && isMine(e)), "both in Holdings only: owed");
    a.eq(cash(onDay([held, T("2", TODAY, "buy", "XX", 40, 70)], "2026-11-24")), "ex 100 53 | pay 100 53", "the day before it: what is held now");
    // sold within the longest pay lag: the symbols whose dividends may still be owed; of one in no watchlist only those
    const day = n => plusDays(TODAY, -n);
    a.eq(soldRecently([T("1", day(300), "buy", "A", 5, 1), T("2", day(PAY_LAG_MAX), "sell", "A", 5, 1), T("3", day(300), "buy", "B", 5, 1), T("4", day(PAY_LAG_MAX + 1), "sell", "B", 5, 1), T("5", day(3), "buy", "C", 5, 1),
      T("6", day(2), "sell", "C", 1, 1), T("7", day(9), "sell", "d", 1, 1), T("8", day(1), "sell", "D", 1, 1), { type: "deposit", date: day(1) }, null], { positions: [{ sym: "C", shares: 4 }] }, TODAY).join(), "A,D", "B is a day too long ago, C is still held, D once");
    const owed = s => buildCalendar({ symbols: ["MSFT"], book: buildBook(sold), txs: sold, owedOnly: s, now: NOW, infoOf: () => ({ quote: { ...MSFT, earningsTimestampStart: ny("2026-12-03", 16), dividendDate: ts("2026-12-10") },
      summary: { calendarEvents: { exDividendDate: ts("2026-11-19") }, defaultKeyStatistics: { lastDividendDate: ts("2026-11-19"), lastDividendValue: 0.98 } } }) }).events.map(short).join(" | ");
    a.eq(owed(new Set(["MSFT"])), "2026-12-10 MSFT pay  9.8", "not its report"); a.eq(owed(new Set()), "2026-12-03 MSFT earnings   | 2026-12-10 MSFT pay  9.8", "a watchlist has it: everything");
    // not held: the amounts without cash
    const c3 = buildCalendar({ symbols: ["KO"], infoOf: () => ({ quote: KO, summary: KO_SUM }), now: NOW });
    a.eq(c3.events.map(short).join(" | "), "2026-12-01 KO ex   | 2026-12-15 KO pay  "); a.ok(!isMine(c3.events[0]));
    a.eq(buildCalendar({ symbols: ["KO", "ZZ"], infoOf: () => null, now: NOW }).events.length, 0, "nothing known");
    // one day: earnings before the open, then after the close, then ex-dividend, then paid, by symbol
    const d = "2026-12-01", E = (s, tm) => ({ quote: eq(s, { earningsTimestamp: tm, earningsTimestampStart: tm }) });
    const many = { B: E("B", ny(d, 16)), A: E("A", ny(d, 16)), C: E("C", ny(d, 7)), X: { quote: eq("X"), summary: { calendarEvents: { exDividendDate: ts(d) } } }, P: { quote: eq("P", { dividendDate: ts(d) }) } };
    a.eq(buildCalendar({ symbols: ["P", "X", "B", "A", "C"], infoOf: s => many[s], now: NOW }).events.map(e => e.sym).join(), "C,A,B,X,P");
  });

  t.test("item 33: a holding's projected dates are item 29's own (the Portfolio tab's): SCHD's ex-date est., O's announced one then the next month's est., Yahoo's pay date", a => {
    const info = { SCHD: { quote: SCHD, divs: SCHD_DIVS, splits: [], price: 33.94 }, O: { quote: O, summary: O_SUM, divs: O_DIVS, splits: [] }, KO: { quote: KO, summary: KO_SUM, divs: null } };
    const txs = [T("1", "2026-03-02", "buy", "SCHD", 50, 30), T("2", "2026-03-02", "buy", "O", 40, 60), T("3", "2026-03-02", "buy", "KO", 100, 70)];
    const book = buildBook(txs);
    const cal = buildCalendar({ symbols: ["SCHD", "O", "KO"], book, txs, infoOf: s => info[s], now: NOW });
    // SCHD: 0.278 + 0.257 + 0.253 + 0.267 = 1.055 a year / 4 = 0.26375 × 50 = 13.19; 2025-12-10 a year on is Thu 2026-12-10
    // O: 3.29 / 12 = 0.274167 × 40 = 10.97
    a.eq(cal.events.map(short).join(" | "), "2026-11-30 O ex  10.97 | 2026-12-01 KO ex  53 | 2026-12-10 SCHD ex est 13.19 | 2026-12-15 KO pay  53 | 2026-12-15 O pay  10.97 | 2026-12-31 O ex est 10.97",
      "no pay date for SCHD (Yahoo gives none, no pay lag known)");
    const m = dividendModel({ book: { ...book, positions: book.positions.filter(p => p.sym !== "KO") }, txs, accountIds: ["a1"], infoOf: s => info[s], priceOf: s => info[s].price ?? null, today: TODAY, year: "2026" });
    for(const u of m.upcoming){
      const e = cal.events.find(x => x.sym === u.sym && x.type === "ex" && x.day === u.ex);
      a.ok(e, u.sym + " " + u.ex); a.eq(e.est, u.est); a.near(e.perShare, u.perShare, 1e-9); a.near(e.cash, Math.round(u.amount * 100) / 100, 1e-9, u.sym + ": the Portfolio tab's amount");
    }
    const p = projectedDividends({ book, txs, infoOf: s => info[s], today: TODAY, end: END });
    a.eq([...p.keys()].join(), "O,SCHD", "KO has no history: Yahoo's own dates"); a.eq(p.get("O").pay.map(x => x.day + (x.est ? "e" : "")).join(), "2026-12-15", "the 2027-01-15 one is past the window");
    // Yahoo's pay date stands for the projected one nearest to it
    const shifted = projectedDividends({ book, txs, infoOf: s => s === "O" ? { ...info.O, quote: { ...O, dividendDate: ts("2026-12-16") } } : {}, today: TODAY, end: END });
    a.eq(shifted.get("O").pay.map(x => x.day + (x.est ? "e" : "")).join(), "2026-12-16");
    // ... also one on a weekend (the projection moves to Fri 12-11): one pay date, Yahoo's
    const sat = projectedDividends({ book, txs, infoOf: s => s === "O" ? { quote: { ...O, dividendDate: ts("2026-12-12") }, divs: [D("2025-12-01", 0.5), D("2026-03-02", 0.5), D("2026-06-01", 0.5), D("2026-09-01", 0.5)] } : {}, today: TODAY, end: END });
    a.eq(sat.get("O").pay.map(x => x.day + (x.est ? "e" : "")).join(), "2026-12-12"); a.eq(sat.get("O").ex.map(x => x.day + (x.est ? "e" : "")).join(), "2026-12-01e");
    // a pay date that comes from the user's own recorded dividend (29 days after the ex-date) is an estimate, also for a real ex-date
    const fund = { quote: { ...SCHD, symbol: "FND" }, divs: [D("2026-02-12", 0.25), D("2026-05-12", 0.25), D("2026-08-12", 0.25), D("2026-11-12", 0.25)], splits: [], price: 30 };
    const ftx = [T("1", "2026-01-05", "buy", "FND", 8, 30), T("2", "2026-09-10", "dividend", "FND", 8, 0.25)];
    const fp = projectedDividends({ book: buildBook(ftx), txs: ftx, infoOf: s => s === "FND" ? fund : {}, today: TODAY, end: END });
    a.eq(fp.get("FND").pay.map(x => `${x.ex}>${x.day}${x.est ? "e" : ""}`).join(), "2026-11-12>2026-12-11e", "2026-11-12 + 29 days");
  });

  t.test("item 33: the newer of the full daily history and the calendar's own two years (fix round 1)", a => {
    const full = { divs: [D("2019-03-20", 0.1), D("2024-12-11", 0.26), D("2025-09-24", 0.26), D("2026-06-24", 0.253)], splits: [{ day: "2024-10-11", ratio: 3 }], at: 1000 };
    const copy = (at, x = {}) => ({ divs: [D("2025-09-24", 0.26), D("2026-06-24", 0.253), D("2026-09-23", 0.267)], splits: [], at, ...x });
    a.eq(newerHistory(null, null), null); a.eq(newerHistory(full, null), full); const c = copy(1); a.eq(newerHistory(null, c), c);
    a.eq(newerHistory(full, copy(1000)), full, "as old: the full one"); a.eq(newerHistory(full, copy(2000, { divs: [] })), full, "an answer without dividends says nothing");
    const m = newerHistory(full, copy(2000));
    a.eq(m.divs.map(d => d.day).join(), "2019-03-20,2024-12-11,2025-09-24,2026-06-24,2026-09-23", "the new dividend, and the years before"); a.eq(m.splits, full.splits); a.eq(m.at, 2000);
    const split = copy(2000, { splits: [{ day: "2026-09-25", ratio: 2 }] });
    a.eq(newerHistory(full, split), split, "a split since: the old amounts are on another basis");
    // an ETF that has gone ex since the full history was fetched is no longer a coming estimate
    const etf = { quote: { ...SCHD, symbol: "ETFX" }, splits: [], price: 33.94 }, txs = [T("1", "2025-03-02", "buy", "ETFX", 50, 30)], today = "2026-09-23";
    const at = divs => projectedDividends({ book: buildBook(txs), txs, infoOf: () => ({ ...etf, divs }), today: "2026-09-24", end: "2026-11-08" }).get("ETFX").ex.map(x => x.day + (x.est ? "e" : "")).join();
    const before = SCHD_DIVS.filter(d => d.day < today);
    a.eq(at(before), "2026-09-24e", "2025-09-24 a year on"); a.eq(at(newerHistory({ divs: before, splits: [], at: 1 }, { divs: SCHD_DIVS, splits: [], at: 2 }).divs), "", "it went ex on 09-23; the next is in December");
  });

  t.test("item 33: the chips, the badge, the days", a => {
    const ev = (sym, type, days, x = {}) => ({ id: sym + type, sym, type, day: plusDays(TODAY, days), days, held: false, cash: null, est: false, ...x });
    const all = [ev("A", "earnings", 0), ev("B", "ex", 7, { held: true, cash: 1 }), ev("C", "pay", 7, { cash: 5 }), ev("D", "earnings", 8, { held: true }), ev("E", "pay", 45)];
    const ids = l => l.map(e => e.sym).join("");
    a.eq(ids(filterEvents(all)), "ABCDE"); a.eq(ids(filterEvents(all, { scope: "held" })), "BCD", "held, and a payment owed"); a.eq(ids(filterEvents(all, { dividends: false })), "AD");
    a.eq(ids(filterEvents(all, { scope: "held", earnings: false })), "BC"); a.eq(filterEvents(all, { earnings: false, dividends: false }).length, 0);
    a.eq(countWithin(all), 3, "today to seven days on, both included"); a.eq(countWithin(all, 45), 5); a.eq(countWithin([]), 0);
    const g = groupByDay(all);
    a.eq(g.map(x => `${x.words} ${x.when} ${ids(x.items)}`).join(" | "), "Mon, Nov 23 today A | Mon, Nov 30 in 7 days BC | Tue, Dec 1 in 8 days D | Thu, Jan 7 in 45 days E");
    a.eq(CAL_SCOPES.map(s => s.id).join(), CAL_SCOPE_IDS.join()); a.eq(PREF_DEFAULTS.calScope, "all"); a.eq(normPrefs({}).calEarnings && normPrefs({}).calDividends, true);
    a.eq(defaultDoc().settings.calScope, "all"); a.eq(defaultDoc().settings.calDividends, true);
  });

  t.test("item 33: a row's words, its tooltip and its name for a screen reader", a => {
    const base = { sym: "CRM", name: "Salesforce, Inc.", day: "2026-12-02", days: 9, currency: "USD", held: false };
    let w = eventWords({ ...base, type: "earnings", est: false, session: "after the close", endDay: null, eps: { avg: 3.4466, low: 3.39, high: 3.85 } });
    a.eq(w.title, "Earnings after the close"); a.eq(w.parts.join(" · "), "EPS est 3.45"); a.eq(w.est, false);
    a.eq(w.tip, "Earnings Wed, Dec 2, 2026, after the close. EPS estimate 3.45 (3.39 to 3.85)."); a.eq(w.aria, "CRM, Salesforce, Inc.: earnings after the close, EPS est 3.45");
    w = eventWords({ ...base, type: "earnings", est: true, session: "", endDay: "2026-12-04", eps: null });
    a.eq(w.title, "Earnings"); a.eq(w.parts.join(), "by Fri, Dec 4"); a.ok(/not announced yet/.test(w.tip)); a.eq(w.aria, "CRM, Salesforce, Inc.: earnings, estimated date, by Fri, Dec 4");
    w = eventWords({ ...base, sym: "KO", name: "", type: "ex", est: false, perShare: 0.53, shares: 100, cash: 53, ex: base.day });
    a.eq([w.title, ...w.parts].join(" · "), "Ex-dividend · $0.53 a share · you would get $53.00 (100 sh)"); a.eq(w.aria, "KO: ex-dividend, $0.53 a share, you would get $53.00 (100 sh)");
    a.eq(w.tip, "Ex-dividend date Wed, Dec 2, 2026. The shares you hold would receive $53.00.");
    w = eventWords({ ...base, days: 0, sym: "KO", name: "", type: "ex", est: false, perShare: 0.53, shares: 100, cash: 53, ex: base.day });
    a.eq(w.parts.join(" · "), "$0.53 a share · you get $53.00 (100 sh)", "the ex-date itself"); a.ok(/The shares you held before today receive \$53\.00\./.test(w.tip), w.tip);
    w = eventWords({ ...base, type: "pay", est: false, perShare: 0.53, shares: 100, cash: 53, ex: "2026-11-23" }); a.ok(/The shares you held then receive/.test(w.tip), "its ex-date is today: " + w.tip);
    w = eventWords({ ...base, type: "pay", est: false, perShare: 0.53, shares: 100, cash: 53, ex: "2026-11-24" }); a.ok(/Your shares would receive/.test(w.tip), "tomorrow: " + w.tip);
    w = eventWords({ ...base, type: "pay", est: false, perShare: 0.98, shares: 10.5, cash: 10290.5, ex: "2026-11-19" });
    a.eq([w.title, ...w.parts].join(" · "), "Dividend paid · $0.98 a share · you get $10,290.50 (10.5 sh)"); a.ok(/ex-dividend date Thu, Nov 19, 2026\. The shares you held then receive \$10,290\.50\./.test(w.tip), w.tip);
    w = eventWords({ ...base, type: "pay", est: true, perShare: null, annual: 2.12, shares: 0, cash: null, ex: null });
    a.eq(w.parts.join(), "$2.12 a year", "a payment's amount is not known: the year's"); a.ok(/projected from last year/.test(w.tip));
    a.eq(eventWords({ ...base, type: "ex", perShare: 0.4, shares: 2, cash: 0.8, currency: "EUR" }).parts.join(" · "), "0.40 EUR a share · you would get 0.80 EUR (2 sh)");
    for(const id of ["calendar", "calendarKind", "calendarOff", "calendarHeld", "calendarNone"]){ a.ok(EMPTY_STATES[id], id); a.ok(EMPTY_STATES[id].text.length <= 110, id); }
    a.eq(emptyStateModel("calendarKind", { kind: "earnings", n: 45 }).title, "No earnings in the next 45 days");
  });

  t.test("item 33: the reminder one day before: the trading day, while 8:00 AM of it is still to come; its note", a => {
    const ev = (day, days, x = {}) => ({ sym: "CRM", name: "", type: "earnings", day, days, est: false, session: "after the close", eps: null, ...x });
    const at = (today, minute) => ({ today, minute });
    a.eq(JSON.stringify(reminderDay(ev("2026-12-02", 9), at("2026-11-23", 900))), JSON.stringify({ day: "2026-12-01", ok: true, why: "" }));
    a.eq(reminderDay(ev("2026-11-30", 7), at("2026-11-23", 900)).day, "2026-11-27", "a Monday's: the Friday");
    a.eq(reminderDay(ev("2026-11-24", 1), at("2026-11-23", 479)).ok, true, "tomorrow's, at 7:59 AM: today at 8:00");
    a.eq(JSON.stringify(reminderDay(ev("2026-11-24", 1), at("2026-11-23", 480))), JSON.stringify({ day: "2026-11-23", ok: false, why: "The day before it has come" }));
    a.eq(reminderDay(ev("2026-11-23", 0), at("2026-11-23", 0)).why, "It is today");
    a.eq(reminderNote(ev("2026-12-02", 9, { est: true, eps: { avg: 3.4466, low: null, high: null } })), "Earnings after the close (estimated date) · EPS est 3.45");
    a.eq(reminderNote({ sym: "KO", name: "", type: "ex", day: "2026-12-01", days: 8, est: false, perShare: 0.53, shares: 100, cash: 53 }), "Ex-dividend · $0.53 a share", "no cash in a note");
  });

  t.test("item 33: each event's reminder: its own, or one of its old date (fix round 1); never another event's, a fired one's or one of a day gone by", a => {
    const ev = (sym, type, day) => ({ id: `${sym}|${type}|${day}`, sym, type, day });
    const rem = (id, symbol, event, eventDay, x = {}) => ({ id, symbol, kind: "date", params: { day: plusDays(eventDay, -1), event, eventDay }, ...x });
    const of = (events, alerts) => [...remindersOf(events, alerts, TODAY)].map(([id, r]) => `${id}=${r.alert.id}${r.moved ? "*" : ""}`).join(" ; ");
    const crm = ev("CRM", "earnings", "2026-12-02");
    a.eq(of([crm], [rem("1", "crm", "earnings", "2026-12-02")]), "CRM|earnings|2026-12-02=1");
    a.eq(of([crm], [rem("1", "CRM", "earnings", "2026-12-01")]), "CRM|earnings|2026-12-02=1*", "the report moved by a day");
    a.eq(of([crm], [rem("1", "CRM", "earnings", "2026-12-01", { enabled: false })]), "", "fired, or switched off"); a.eq(of([crm], [rem("1", "CRM", "ex", "2026-12-01")]), "", "another kind"); a.eq(of([crm], [rem("1", "KO", "earnings", "2026-12-02")]), "", "another symbol");
    a.eq(of([crm], [{ id: "1", symbol: "CRM", kind: "date", params: { day: "2026-12-01" } }, { id: "2", symbol: "CRM", kind: "price", value: 5, params: { event: "earnings", eventDay: "2026-12-02" } }, null]), "", "a reminder of no event; a price alert");
    a.eq(of([crm], [rem("1", "CRM", "earnings", "2026-11-22")]), "", "a day gone by"); a.eq(of([crm], [rem("1", "CRM", "earnings", TODAY)]), "CRM|earnings|2026-12-02=1*", "today's, moved on");
    a.eq(of([crm], [rem("1", "CRM", "earnings", plusDays("2026-12-02", MOVED_MAX.earnings))]).length > 0, true); a.eq(of([crm], [rem("1", "CRM", "earnings", plusDays("2026-12-02", MOVED_MAX.earnings + 1))]), "", "another quarter's");
    // a monthly payer: the estimate gave way to the announced day; the other month keeps its own
    const o = [ev("O", "ex", "2026-11-30"), ev("O", "ex", "2026-12-30")];
    a.eq(of(o, [rem("1", "O", "ex", "2026-12-31"), rem("2", "O", "ex", "2026-11-30")]), "O|ex|2026-11-30=2 ; O|ex|2026-12-30=1*");
    a.eq(of(o, [rem("1", "O", "ex", "2026-12-15")]), "", "half a month from both: whose it is is not known"); a.ok(MOVED_MAX.ex * 2 < 30 && MOVED_MAX.pay * 2 < 30);
    a.eq(of([crm], [rem("1", "CRM", "earnings", "2026-12-02"), rem("2", "CRM", "earnings", "2026-12-03"), rem("3", "CRM", "earnings", "2026-12-02")]), "CRM|earnings|2026-12-02=1", "one a row, its own first");
    a.eq(of([ev("W", "ex", "2026-11-30"), ev("W", "ex", "2026-12-10")], [rem("1", "W", "ex", "2026-12-08")]), "W|ex|2026-12-10=1*", "the nearest of two");
    // what the bell opens: its reminder; the old date's with the new date filled in, while the day before is to come; else a new one
    const e = { ...crm, name: "", days: 9, est: true, session: "", eps: null }, clock = { today: TODAY, minute: 600 }, alert = normAlert(rem("1", "CRM", "earnings", "2026-12-01"));
    const about = { day: "2026-12-01", event: "earnings", eventDay: "2026-12-02", est: true };
    a.eq(JSON.stringify(bellOpens(e, { alert, moved: false }, clock)), JSON.stringify({ alert })); a.eq(JSON.stringify(bellOpens(e, { alert, moved: true }, clock)), JSON.stringify({ alert, ...about }));
    a.eq(JSON.stringify(bellOpens(e, { alert, moved: true }, { today: "2026-12-01", minute: 480 })), JSON.stringify({ alert }), "too late for the new date: as it is");
    a.eq(JSON.stringify(bellOpens(e, null, clock)), JSON.stringify({ symbol: "CRM", kind: "date", ...about, note: "Earnings (estimated date)" })); a.eq(bellOpens({ ...e, est: false }, null, clock).est, false); a.eq(bellOpens(e, null, { today: "2026-12-01", minute: 480 }), null);
    a.eq(remindersOf([], [rem("1", "CRM", "earnings", "2026-12-02")], TODAY).size, 0, "nothing known (no quotes): nothing moved"); a.eq(remindersOf([crm], null, TODAY).size, 0);
  });

  t.test("item 33 fix round 2: changing a moved reminder writes the note it started with again; a note the user wrote or added to stays", a => {
    const ev = (type, day, x = {}) => ({ id: `CRM|${type}|${day}`, sym: "CRM", name: "", type, day, days: 9, est: false, session: "", eps: null, ...x });
    const est = { avg: 3.4466, low: null, high: null }, clock = { today: TODAY, minute: 600 };
    const was = ev("earnings", "2026-12-02", { est: true, session: "after the close", eps: est }), now = ev("earnings", "2026-12-09", { session: "before the open" });
    const of = (note, e = now) => normAlert({ id: "1", symbol: "CRM", kind: "date", params: { day: "2026-12-01", event: e.type, eventDay: "2026-12-02", est: true }, note });
    const alert = of(reminderNote(was)), o = bellOpens(now, { alert, moved: true }, clock);
    a.eq(JSON.stringify(o), JSON.stringify({ alert, day: "2026-12-08", event: "earnings", eventDay: "2026-12-09", est: false, note: "Earnings before the open" }));
    a.eq(firedText(normAlert({ ...o.alert, params: { ...o.alert.params, day: o.day, event: o.event, eventDay: o.eventDay, est: o.est } }), null) + " / " + o.note, "CRM reports earnings on Wed, Dec 9, 2026 / Earnings before the open", "no word of the old date's estimate");
    for(const own of ["", "sell half before", "Earnings after the close · EPS est 3.45, sell half", "Earnings! after the close", "Dividend paid · $0.53 a share", "my Earnings"])
      a.eq("note" in bellOpens(now, { alert: of(own), moved: true }, clock), false, own);
    a.eq("note" in bellOpens(now, { alert, moved: false }, clock), false, "its own date: as it is"); a.eq("note" in bellOpens(now, { alert, moved: true }, { today: "2026-12-08", minute: 480 }), false, "too late for the new date");
    const pay = ev("pay", "2026-12-09", { perShare: 0.98 }); a.eq(bellOpens(pay, { alert: of("Dividend paid (estimated date) · $0.97 a share", pay), moved: true }, clock).note, "Dividend paid · $0.98 a share");
    // every note a reminder can start with is known as one, of its own kind only
    for(const session of ["", "before the open", "after the close"]) for(const e of [false, true]) for(const endDay of [null, "2026-12-04"]) for(const eps of [null, est, { avg: -0.2, low: null, high: null }])
      a.ok(isOwnNote(reminderNote(ev("earnings", "2026-12-02", { session, est: e, endDay, eps })), "earnings"), [session, e, endDay, !!eps].join());
    for(const type of ["ex", "pay"]) for(const e of [false, true]) for(const m of [{}, { perShare: 0.53 }, { perShare: 0.00312 }, { annual: 1234.5 }, { perShare: 0.4, currency: "EUR" }]){
      const n = reminderNote(ev(type, "2026-12-02", { est: e, ...m })); a.ok(isOwnNote(n, type) && isOwnNote(n + " ", type), n); a.ok(!isOwnNote(n, type === "ex" ? "pay" : "ex") && !isOwnNote(n, "earnings"), n);
    }
    a.eq(isOwnNote(null, "earnings"), false); a.eq(isOwnNote("Earnings", ""), false);
  });

  t.test("item 33: the alert kind \"date\": normalised, checked, its words, no quote asked; only its own event is the calendar's reminder", a => {
    const raw = { symbol: "crm", kind: "date", params: { day: "2026-12-01", event: "earnings", eventDay: "2026-12-02" }, repeat: "every", immediate: false, value: 7 };
    const n = normAlert(raw);
    a.eq(n.symbol, "CRM"); a.eq(n.repeat, "once", "a reminder fires once"); a.eq(n.immediate, true, "one reached while closed fires"); a.eq(n.value, null); a.eq(n.params.dir, "on");
    a.eq(JSON.stringify(normAlert({ kind: "date", params: { day: "2026-02-30", event: "party", eventDay: 5 } }).params), JSON.stringify({ day: null, event: "", eventDay: null, dir: "on", est: false }));
    a.eq(repeatsOf("date").join(), "once"); a.eq(repeatsOf("price").join(), "once,daily,every"); a.ok(isReminder(n)); a.ok(!isReminder({ kind: "price" })); a.ok(!isReminder(null));
    const errs = (x, c) => alertErrors({ symbol: "CRM", kind: "date", repeat: "once", params: { dir: "on", event: "", ...x } }, c);
    a.eq(Object.keys(errs({ day: "2026-12-01" }, { today: "2026-11-23", minute: 600 })).length, 0); a.ok(/Choose a day/.test(errs({ day: null }).day)); a.ok(/Choose a day/.test(errs({ day: "2026-02-30" }).day));
    a.ok(/has passed/.test(errs({ day: "2026-11-22" }, { today: "2026-11-23", minute: 0 }).day)); a.ok(/past 8:00 AM/.test(errs({ day: "2026-11-23" }, { today: "2026-11-23", minute: 480 }).day));
    a.eq(errs({ day: "2026-11-23" }, { today: "2026-11-23", minute: 479 }).day, undefined, "8:00 today is still to come");
    a.eq(condText(n), "Reminder on Tue, Dec 1, 2026: earnings Wed, Dec 2"); a.eq(condText(normAlert({ kind: "date", params: { day: "2026-12-01" } })), "Reminder on Tue, Dec 1, 2026");
    a.eq(firedText(n, null), "CRM reports earnings on Wed, Dec 2, 2026");
    a.eq(firedText(normAlert({ ...raw, params: { day: "2026-11-30", event: "ex", eventDay: "2026-12-01" } }), null), "CRM goes ex-dividend on Tue, Dec 1, 2026");
    a.eq(firedText(normAlert({ ...raw, params: { day: "2026-11-30", event: "pay", eventDay: "2026-12-01" } }), null), "CRM pays its dividend on Tue, Dec 1, 2026");
    a.eq(firedText(normAlert({ symbol: "KO", kind: "date", params: { day: "2026-12-01" } }), null), "KO reminder for Tue, Dec 1, 2026");
    // an estimated date is not stated as a fact (fix round 1)
    const guess = normAlert({ ...raw, params: { ...raw.params, est: true } });
    a.eq(guess.params.est, true); a.eq(n.params.est, false); a.eq(normAlert({ ...raw, params: { ...raw.params, est: "yes" } }).params.est, false);
    a.eq(firedText(guess, null), "CRM reports earnings on Wed, Dec 2, 2026 (an estimated date when set)"); a.eq(condText(guess), "Reminder on Tue, Dec 1, 2026: earnings Wed, Dec 2 (est.)");
    a.eq(Object.keys(alertErrors(guess, { today: "2026-11-23", minute: 0 })).length, 0);
    const m = measure(n, { today: "2026-11-23", minute: 900 });
    a.eq(m.zone, "out"); a.eq(nowWords(n, m), "in 8 days"); a.eq(nowWords(n, measure(n, { today: "2026-11-30", minute: 0 })), "tomorrow"); a.eq(measure(normAlert({ kind: "date" }), { today: "2026-11-23", minute: 0 }).ok, false); a.eq(measure(n, {}).ok, false);
    a.eq(alertSymbols([raw, { symbol: "KO", kind: "price" }]).join(), "KO", "no quote is polled for a reminder"); a.eq(alertLines([{ ...n, id: "x" }], "CRM").length, 0);
    a.eq(logEntry({ ...n, id: "x" }, m, "t", 5).price, null); a.eq(statusOf(n).text, "Active");
    // created, reached, once; a tab that takes over at any time
    const s = armedState(n, m, 1000); a.eq(s.zone, null); a.eq(s.enabled, true);
    let al = normAlert({ ...n, ...s });
    let st = stepAlert(al, m, { now: 2000 }); a.eq(st.fire, false); al = normAlert({ ...al, ...st.patch }); a.eq(al.zone, "out");
    st = stepAlert(al, measure(al, { today: "2026-12-01", minute: 479 }), { now: 3000 }); a.eq(st.fire, false);
    st = stepAlert(al, measure(al, { today: "2026-12-01", minute: 480 }), { now: 4000 }); a.eq(st.fire, true, "8:00 AM"); a.eq(st.patch.enabled, false);
    const c = clockAt(new Date(2026, 11, 1, 8, 5).getTime()); a.eq(c.today, "2026-12-01"); a.eq(c.minute, 485); a.eq([0, 480, 720, 810].map(clockWords).join(), "12:00 AM,8:00 AM,12:00 PM,1:30 PM");
    a.ok(dayReached("date", "2026-12-01", { today: "2026-12-02", minute: 0 })); a.eq(ALERT_RULES.kinds.date.fromMin, 480);
  });

  t.test("item 33: what is kept on the device and what is asked: trimmed, read back, held symbols only, one at a time, 12 h, the retry", a => {
    a.ok(CAL_MODULES.every(m => SUMMARY_MODULES.includes(m)), "modules the server allows (server_test.py checks SUMMARY_MODULES)");
    a.ok(DEVICE_KEYS.includes("cd.calendar"), "device-local, never user data");
    const tr = trimSummary({ ...KO_SUM, summaryDetail: { ...KO_SUM.summaryDetail, beta: 0.27 }, assetProfile: { sector: "x" } });
    a.eq(JSON.stringify(tr), JSON.stringify({ calendarEvents: { exDividendDate: 1796083200, dividendDate: 1797292800, earnings: { earningsDate: [1793104200], isEarningsDateEstimate: false, earningsAverage: 0.60823, earningsLow: 0.59, earningsHigh: 0.74 } },
      summaryDetail: { exDividendDate: 1796083200, dividendRate: 2.12 }, defaultKeyStatistics: { lastDividendDate: 1789430400, lastDividendValue: 0.53 } }));
    a.eq(JSON.stringify(trimSummary(null)), JSON.stringify({ calendarEvents: null, summaryDetail: {}, defaultKeyStatistics: {} }), "an ETF's: no dates");
    a.eq(JSON.stringify(trimSummary(tr)), JSON.stringify(tr), "idempotent");
    const entries = new Map([["KO", { at: 1000, ce: tr, type: "EQUITY", hAt: 2000, divs: [["2026-09-15", 0.53]], splits: [["2012-08-13", 2]], tried: 5 }], ["OLD", { at: 1, ce: null }]]);
    const back = readStore(storeText(entries, ["KO", "NEW"]), 5000);
    a.eq([...back.keys()].join(), "KO", "a symbol no longer held is dropped"); a.eq(back.get("KO").type, "EQUITY"); a.eq(readStore('{"v":1,"s":{"KO":{"type":7}}}').get("KO").type, null); a.eq(JSON.stringify(back.get("KO").ce), JSON.stringify(tr));
    a.eq(JSON.stringify(entryDivs(back.get("KO"))), JSON.stringify([D("2026-09-15", 0.53)])); a.eq(JSON.stringify(entrySplits(back.get("KO"))), JSON.stringify([{ day: "2012-08-13", ratio: 2 }]));
    a.eq(entryDivs(null), null); a.eq(entrySplits(undefined).length, 0);
    for(const bad of [null, "", "{", "[]", '{"v":2,"s":{}}', '{"v":1,"s":5}']) a.eq(readStore(bad).size, 0, String(bad));
    const odd = readStore(JSON.stringify({ v: 1, s: { "<b>": {}, ko: { at: 9e15, ce: "x", divs: [["2026-09-15", 1], ["x", 1], ["2026-01-01", "y"], 7] }, Z: 4 } }), 5000);
    a.eq([...odd.keys()].join(), "KO"); a.eq(odd.get("KO").at, 0, "a time in the future is none"); a.eq(odd.get("KO").ce, null); a.eq(odd.get("KO").divs.length, 1); a.eq(odd.get("KO").hAt, 0);
    a.ok(readStore(JSON.stringify({ v: 1, s: { KO: { divs: Array.from({ length: 80 }, (_, i) => [plusDays("2020-01-01", i * 30), 1]) } } })).get("KO").divs.length === CAL_DIVS_KEPT);
    // what to ask
    const Q = { KO, SCHD, TSLA: eq("TSLA") }, E = {}, now = 1e12;
    const ask = (x = {}) => { const n = nextAsk(["SCHD", "KO", "TSLA", "NOQ"], s => E[s] || null, { now, quoteOf: s => Q[s] || null, ...x }); return n ? n.sym + ":" + n.what : null; };
    a.eq(ask(), "KO:summary", "stocks first; a fund's summary has no dates"); E.KO = { at: now - CAL_MAX_AGE + 1 };
    a.eq(ask(), "TSLA:summary"); E.TSLA = { at: 0, tried: now - CAL_RETRY_MS + 1 };
    a.eq(ask(), "SCHD:history", "TSLA failed a moment ago; the payers' histories"); a.eq(ask({ hasHistory: s => s === "SCHD" }), "KO:history", "held already (the Portfolio tab's)");
    E.SCHD = { hAt: now }; E.KO.hAt = now;
    a.eq(ask(), null, "TSLA pays none; NOQ's type is not known yet"); E.KO.at = now - CAL_MAX_AGE; a.eq(ask(), "KO:summary", "12 hours on"); a.eq(ask({ noSummary: true }), null, "no crumb");
    E.TSLA.tried = now - CAL_RETRY_MS; E.KO.at = now; a.eq(ask(), "TSLA:summary", "the retry");
    a.eq(nextAsk([], () => null, { now, quoteOf: () => KO }), null, "nothing held: nothing asked");
    // Yahoo has nothing (404): an answer for 12 h beside what is kept
    E.KO = { at: now - CAL_MAX_AGE, none: now - 1, hAt: now }; E.TSLA = { at: now }; a.eq(ask(), null); E.KO.none = now - CAL_MAX_AGE; a.eq(ask(), "KO:summary"); E.KO = { at: now, hAt: 0, hNone: now }; a.eq(ask(), null);
    // sold recently: the summary alone, and only while the quote names a pay date in the window
    const soldAsk = (q, e = null) => { const x = nextAsk(["KO"], () => e, { now: NOW, quoteOf: () => q, sold: new Set(["KO"]) }); return x ? x.sym + ":" + x.what : null; };
    a.eq(soldAsk(KO), "KO:summary"); a.eq(soldAsk(KO, { at: NOW }), null, "no dividend history for it"); a.eq(soldAsk({ ...KO, dividendDate: ts(TODAY) }), "KO:summary", "paid today"); a.eq(soldAsk({ ...KO, dividendDate: ts(END) }), "KO:summary");
    a.eq(soldAsk({ ...KO, dividendDate: ts("2026-11-22") }), null, "paid"); a.eq(soldAsk({ ...KO, dividendDate: ts("2027-01-08") }), null, "past the window"); a.eq(soldAsk(eq("KO")), null, "none named"); a.eq(soldAsk({ ...SCHD, dividendDate: ts("2026-12-10") }), null, "a fund has no summary dates");
  });
}
