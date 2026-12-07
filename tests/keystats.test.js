/* Item 12: the key-stats strip and the Details tab (js/keystats-model.js), the number helpers they
   use (js/format.js), and the extended-hours line's strings (js/topbar-model.js extLine).
   The fixtures are trimmed copies of live answers (2026-11-20, 13:01 New York, regular session):
   /api/quote and /api/summary (values already flattened by the server) for AAPL, SPY, BTC-USD,
   ^GSPC, GC=F, EURUSD=X and ^TNX, plus the chart meta fields the strip reads. */
import { fmtBig, fmtPct, fmtRatio, fmtNum, fmtInt, fmtDay, pricePrec, quoteFigures, DASH } from "../js/format.js";
import { instrumentKind, stripChips, detailsModel, keyFigures, extInfo, keepExtended, quoteDue, summaryDue, summaryEntry, summaryWanted,
         rvolClass, rangePos, safeUrl, sessionOfMarketState, STRIP_CHIPS, SUMMARY_MODULES, QUOTE_MAX_AGE, QUOTE_MIN_GAP,
         SUMMARY_MAX_AGE, RETRY_MS, EXT_HOLD_MAX, EX_DIV_RECENT } from "../js/keystats-model.js";
import { answerAt, dataTime } from "../js/market.js";
import { extLine } from "../js/topbar-model.js";
import { legendReadout } from "../js/legend-model.js";

const NOW = Date.UTC(2026, 10, 20, 18, 1, 1);           // Fri 20 Nov 2026 13:01:01 EST
export const FIX = {
  AAPL: {
    meta: { symbol: "AAPL", instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York", priceHint: 2, regularMarketPrice: 346.18,
            regularMarketDayHigh: 354.3, regularMarketDayLow: 344.89, regularMarketVolume: 27307057, fiftyTwoWeekHigh: 360.83, fiftyTwoWeekLow: 243.42,
            longName: "Apple Inc.", fullExchangeName: "NasdaqGS", currency: "USD" },
    quote: { symbol: "AAPL", quoteType: "EQUITY", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 346.18, regularMarketTime: 1795197661,
             regularMarketOpen: 352.63, regularMarketPreviousClose: 349.21, regularMarketDayHigh: 354.3, regularMarketDayLow: 344.89,
             regularMarketVolume: 27307057, averageDailyVolume3Month: 42443204, averageDailyVolume10Day: 39227410,
             fiftyTwoWeekHigh: 360.83, fiftyTwoWeekLow: 243.42, fiftyTwoWeekChangePercent: 28.627205, fiftyDayAverage: 341.6014, twoHundredDayAverage: 302.90735,
             marketCap: 5030750453760, trailingPE: 38.550114, forwardPE: 32.742725, epsTrailingTwelveMonths: 8.98, epsForward: 10.57273,
             priceToBook: 44.882668, dividendRate: 1.08, dividendYield: 0.31, dividendDate: 1794787200,
             earningsTimestamp: 1793653200, earningsTimestampStart: 1801170000, earningsTimestampEnd: 1801170000, isEarningsDateEstimate: true,
             averageAnalystRating: "2.2 - Buy", exchangeTimezoneName: "America/New_York", longName: "Apple Inc.", fullExchangeName: "NasdaqGS", currency: "USD",
             exchangeDataDelayedBy: 15, quoteSourceName: "Nasdaq Real Time Price" },
    summary: {
      summaryDetail: { beta: 1.089, dividendYield: 0.0031, exDividendDate: 1794441600, payoutRatio: 0.118, fiveYearAvgDividendYield: 0.46,
                       priceToSalesTrailing12Months: 10.492898, marketCap: 5024356237312, allTimeHigh: 360.83, priceHint: 2 },
      defaultKeyStatistics: { enterpriseValue: 5112540430336, pegRatio: 2.85, enterpriseToEbitda: 29.813, heldPercentInsiders: 0.01686,
                              heldPercentInstitutions: 0.66483, shortPercentOfFloat: 0.01, shortRatio: 3.59, beta: 1.089, trailingEps: 8.98 },
      financialData: { currentPrice: 345.74, targetHighPrice: 425, targetLowPrice: 250, targetMeanPrice: 345.6313, recommendationKey: "buy",
                       recommendationMean: 2.17778, numberOfAnalystOpinions: 39, totalCash: 56722001920, totalDebt: 94478999552, debtToEquity: 84.286,
                       currentRatio: 1.023, grossMargins: 0.48786, operatingMargins: 0.33009997, profitMargins: 0.27604, returnOnEquity: 1.42257,
                       returnOnAssets: 0.25868, revenueGrowth: 0.117, earningsGrowth: 0.141 },
      calendarEvents: { exDividendDate: 1794441600, dividendDate: 1794787200, earnings: { earningsDate: [1801170000], isEarningsDateEstimate: true } },
      assetProfile: { sector: "Technology", industry: "Consumer Electronics", fullTimeEmployees: 167000, website: "https://www.apple.com",
                      longBusinessSummary: "Apple Inc. designs, manufactures, and markets smartphones." },
    },
  },
  SPY: {
    meta: { symbol: "SPY", instrumentType: "ETF", priceHint: 2, regularMarketPrice: 700.83, regularMarketDayHigh: 718.29, regularMarketDayLow: 699.01,
            regularMarketVolume: 58055453, fiftyTwoWeekHigh: 781.62, fiftyTwoWeekLow: 629.28 },
    quote: { symbol: "SPY", quoteType: "ETF", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 700.83, regularMarketOpen: 713.56,
             regularMarketPreviousClose: 715.87, averageDailyVolume3Month: 44746126, trailingPE: 22.296438, epsTrailingTwelveMonths: 31.432375,
             dividendYield: 1.0, trailingAnnualDividendYield: 0.007909258, netAssets: 796865200000.0, netExpenseRatio: 0.0945, ytdReturn: 11.68683 },
    summary: { summaryDetail: { yield: 0.01, totalAssets: 796865200128, navPrice: 715.90753, trailingPE: 22.267487 },
               defaultKeyStatistics: { beta3Year: 0.97, category: "Large Blend", fundFamily: "State Street Investment Management",
                                       fundInceptionDate: 727660800, ytdReturn: 0.079173595, threeYearAverageReturn: 0.188682, fiveYearAverageReturn: 0.106987 },
               fundProfile: { categoryName: "Large Blend", family: "State Street Investment Management", feesExpensesInvestment: { annualReportExpenseRatio: 0.000945 } },
               assetProfile: { longBusinessSummary: "The trust seeks to achieve its investment objective ..." } },
  },
  "BTC-USD": {
    meta: { symbol: "BTC-USD", instrumentType: "CRYPTOCURRENCY", priceHint: 2, regularMarketPrice: 59029.94, regularMarketDayHigh: 62437.695,
            regularMarketDayLow: 58898.812, regularMarketVolume: 53181227008, fiftyTwoWeekHigh: 97860.6, fiftyTwoWeekLow: 57747.766, exchangeTimezoneName: "UTC" },
    quote: { symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 59029.94, regularMarketOpen: 61904.76,
             averageDailyVolume3Month: 29995491078, marketCap: 1188018257920, circulatingSupply: 20114850, maxSupply: 21000000, totalSupply: 20114850,
             volume24Hr: 53181227008, exchangeTimezoneName: "UTC", fullExchangeName: "CCC", currency: "USD" },
    summary: { summaryDetail: { fullyDilutedValue: 1238642343750, allTimeHigh: 126198.07, allTimeLow: 171.51 },
               assetProfile: { description: "Bitcoin (BTC) is a cryptocurrency launched in 2010.", website: "https://bitcoin.org/", startDate: "2010-07-13" } },
  },
  // fix round 1 (live, 2026-11-20 16:20 New York): no maximum supply is Yahoo's maxSupply 0
  "ETH-USD": {
    meta: { symbol: "ETH-USD", instrumentType: "CRYPTOCURRENCY", priceHint: 2, regularMarketPrice: 1608.55, regularMarketDayHigh: 1764.0385,
            regularMarketDayLow: 1587.024, regularMarketVolume: 20589453312, fiftyTwoWeekHigh: 3446.6228, fiftyTwoWeekLow: 1506.5057, exchangeTimezoneName: "UTC" },
    quote: { symbol: "ETH-USD", quoteType: "CRYPTOCURRENCY", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 1608.55, regularMarketOpen: 1755.295,
             averageDailyVolume3Month: 13387156045, marketCap: 196395073536, circulatingSupply: 122236256, maxSupply: 0, totalSupply: 122236256,
             volume24Hr: 20589453312, exchangeTimezoneName: "UTC", fullExchangeName: "CCC", currency: "USD" },
    summary: { summaryDetail: { maxSupply: 0, totalSupply: 122236256, circulatingSupply: 122236256, fullyDilutedValue: 195156300485 } },
  },
  "^GSPC": {
    meta: { symbol: "^GSPC", instrumentType: "INDEX", priceHint: 2, regularMarketPrice: 7023.59, regularMarketDayHigh: 7198.67, regularMarketDayLow: 7005.66,
            regularMarketVolume: 1912711000, fiftyTwoWeekHigh: 7844.52, fiftyTwoWeekLow: 6316.91 },
    quote: { symbol: "^GSPC", quoteType: "INDEX", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 7023.59, regularMarketOpen: 7150.39,
             averageDailyVolume3Month: 5221871406, fullExchangeName: "SNP", currency: "USD" },
  },
  "GC=F": {
    meta: { symbol: "GC=F", instrumentType: "FUTURE", priceHint: 2, regularMarketPrice: 3526.5, regularMarketDayHigh: 3638.1, regularMarketDayLow: 3515,
            regularMarketVolume: 273660, fiftyTwoWeekHigh: 5586.2, fiftyTwoWeekLow: 3515 },
    quote: { symbol: "GC=F", quoteType: "FUTURE", marketState: "REGULAR", priceHint: 2, regularMarketPrice: 3526.5, regularMarketOpen: 3633.8,
             averageDailyVolume3Month: 169649, openInterest: 171833, expireDate: 1798502400, underlyingSymbol: "GCZ26.CMX" },
  },
  "EURUSD=X": {
    meta: { symbol: "EURUSD=X", instrumentType: "CURRENCY", priceHint: 4, regularMarketPrice: 1.0975744, regularMarketDayHigh: 1.100231,
            regularMarketDayLow: 1.0961307, regularMarketVolume: 0, fiftyTwoWeekHigh: 1.2023566, fiftyTwoWeekLow: 1.0954462 },
    quote: { symbol: "EURUSD=X", quoteType: "CURRENCY", marketState: "REGULAR", priceHint: 4, regularMarketPrice: 1.0975744, regularMarketOpen: 1.0970927,
             averageDailyVolume3Month: 0 },
  },
  "^TNX": {
    meta: { symbol: "^TNX", instrumentType: "INDEX", priceHint: 4, regularMarketPrice: 4.94, regularMarketDayHigh: 4.996, regularMarketDayLow: 4.934,
            regularMarketVolume: 0, fiftyTwoWeekHigh: 5.364, fiftyTwoWeekLow: 3.956 },
    quote: { symbol: "^TNX", quoteType: "INDEX", marketState: "REGULAR", priceHint: 4, regularMarketPrice: 4.94, averageDailyVolume3Month: 0 },
  },
};
/** The source the DOM module builds for `sym` (everything known unless overridden). */
export function src(sym, over = {}){
  const f = FIX[sym];
  const s = { sym, meta: f.meta, quote: f.quote, summary: f.summary || null, now: NOW, quoteStatus: "ok", ...over };
  if(!("summaryStatus" in over)) s.summaryStatus = summaryWanted(instrumentKind(s.meta, s.quote, sym), over.detailsShown) ? (s.summary ? "ok" : "pending") : "none";
  return s;
}
const ids = cs => cs.map(c => c.id).join(",");
const text = c => c.parts.map(p => p.t === "bar" ? "|" : p.text).join(" ");
const chipOf = (cs, id) => cs.find(c => c.id === id);
const rowOf = (m, g, r) => m.groups.find(x => x.id === g)?.rows.find(x => x.id === r);

export default function(t){
  t.test("item 12: fmtBig prints 3.52T, 812.4B, 45.1M (2 decimals below 10 of a unit, 1 above), rolls over to the next unit, em dash for missing", a => {
    a.eq(fmtBig(3.52e12), "3.52T"); a.eq(fmtBig(812.4e9), "812.4B"); a.eq(fmtBig(45.1e6), "45.1M"); a.eq(fmtBig(12345), "12.3K");
    a.eq(fmtBig(5030750453760), "5.03T"); a.eq(fmtBig(796865200128), "796.9B"); a.eq(fmtBig(27307057), "27.3M"); a.eq(fmtBig(20114850), "20.1M");
    a.eq(fmtBig(1.9127e9), "1.91B"); a.eq(fmtBig(171833), "171.8K");
    a.eq(fmtBig(9.996e9), "10.0B", "9.996 rounds to 10: one decimal");
    a.eq(fmtBig(999960), "1.00M", "999.96K rounds to 1000.0K: the next unit"); a.eq(fmtBig(999.96e9), "1.00T");
    a.eq(fmtBig(-2.5e9), "-2.50B"); a.eq(fmtBig(812.37), "812"); a.eq(fmtBig(45.3), "45.30"); a.eq(fmtBig(0), "0.00"); a.eq(fmtBig(999.7), "1.00K");
    for(const v of [null, undefined, NaN, Infinity, "5", {}]) a.eq(fmtBig(v), DASH, String(v));
    a.eq(DASH, "—");
  });
  t.test("item 12: fmtPct (fractions, or Yahoo's already-percent fields), fmtRatio, fmtNum, fmtInt, fmtDay, pricePrec", a => {
    a.eq(fmtPct(0.0031), "0.31%"); a.eq(fmtPct(0.31, { ratio: false }), "0.31%"); a.eq(fmtPct(1.42257), "142.26%");
    a.eq(fmtPct(0.117, { sign: true }), "+11.70%"); a.eq(fmtPct(-0.27252, { sign: true }), "-27.25%"); a.eq(fmtPct(-0.0012, { digits: 1, sign: true }), "-0.1%");
    a.eq(fmtPct(-0.00001), "0.00%", "no minus on a value that rounds to zero"); a.eq(fmtPct(0.00001, { sign: true }), "0.00%");
    a.eq(fmtPct(null), DASH); a.eq(fmtPct(NaN), DASH);
    a.eq(fmtRatio(0.643), "0.6×"); a.eq(fmtRatio(1.37, 2), "1.37×"); a.eq(fmtRatio(12.34), "12.3×"); a.eq(fmtRatio(undefined), DASH);
    a.eq(fmtNum(38.550114), "38.55"); a.eq(fmtNum(1234.5, 1), "1,234.5"); a.eq(fmtNum(null), DASH);
    a.eq(fmtInt(27307057), "27,307,057"); a.eq(fmtInt(167000), "167,000"); a.eq(fmtInt(NaN), DASH);
    // date-only fields are midnight UTC: printed in UTC (in New York the ex-date would read Nov 11)
    a.eq(fmtDay(1794441600), "Nov 12"); a.eq(fmtDay(1794441600, { year: true }), "Nov 12, 2026");
    a.eq(fmtDay(1801170000, { zone: "America/New_York", year: true }), "Jan 28, 2027", "an earnings time, in the exchange's zone");
    a.eq(fmtDay(Date.UTC(2026, 10, 21, 2) / 1000, { zone: "America/New_York" }), "Nov 20", "21:00 New York is still the 20th");
    a.eq(fmtDay(null), DASH); a.eq(fmtDay(1794441600, { zone: "Not/AZone" }), "Nov 12", "an unknown zone falls back to UTC");
    a.eq(pricePrec(1.0976, 4), 4, "EURUSD=X"); a.eq(pricePrec(4.94, 4), 4, "^TNX"); a.eq(pricePrec(346.18, 2), 2); a.eq(pricePrec(346.18), 2);
    a.eq(pricePrec(0.05, 2), 4, "precFor wins when it asks for more"); a.eq(pricePrec(346.18, 2.5), 2, "not an integer: ignored"); a.eq(pricePrec(1.1, 12), 2, "out of range: ignored");
  });
  t.test("item 12 (deferred piece from item 43): the header, the legend and the extended-hours line use Yahoo's priceHint (EURUSD=X 1.0976, not 1.10)", a => {
    const m = FIX["EURUSD=X"].meta;
    const q = quoteFigures({ ...m, previousClose: 1.0973334 }, [], "5d");
    a.eq(q.prec, 4); a.eq(quoteFigures({ regularMarketPrice: 346.18, previousClose: 349.21 }, [], "1y").prec, 2, "no priceHint: as before");
    const r = legendReadout({ time: "2026-11-20", open: 1.0970927, high: 1.100231, low: 1.0961307, close: 1.0975744, volume: 0 }, null, 0, m, { lines: [] }, () => null);
    a.eq(r.c, "1.0976"); a.eq(r.o, "1.0971");
    a.eq(extLine({ session: "post", price: 4.951, change: 0.011, changePct: 0.22, time: null, hint: 4 }).price, "4.9510");
    a.eq(extLine({ session: "post", price: 357.1, change: 0.83, changePct: 0.23, time: null }).price, "357.10", "no hint: precFor");
  });
  t.test("item 12: the instrument kind comes from the quote's quoteType, else the meta's instrumentType, else Yahoo's symbol forms", a => {
    a.eq(instrumentKind(FIX.AAPL.meta, null, "AAPL"), "equity"); a.eq(instrumentKind(null, FIX.SPY.quote, "SPY"), "etf");
    a.eq(instrumentKind(null, { quoteType: "MUTUALFUND" }, "VFIAX"), "fund"); a.eq(instrumentKind(FIX["^GSPC"].meta, null), "index");
    a.eq(instrumentKind(null, null, "BTC-USD"), "crypto"); a.eq(instrumentKind(null, null, "GC=F"), "future"); a.eq(instrumentKind(null, null, "EURUSD=X"), "fx");
    a.eq(instrumentKind(null, null, "XYZ"), "other"); a.eq(instrumentKind({ instrumentType: "OPTION" }, null), "other");
  });
  t.test("item 12 Accept: AAPL shows every chip, in order, with Yahoo's values (market cap and P/E follow the live price)", a => {
    const cs = stripChips(src("AAPL"));
    a.eq(ids(cs), STRIP_CHIPS.equity.join(","), "every equity chip");
    a.eq(ids(cs), "open,day,w52,vol,mcap,pe,eps,div,beta,earn,analyst");
    a.eq(text(chipOf(cs, "open")), "352.63");
    a.eq(text(chipOf(cs, "day")), "344.89 | 354.30"); a.near(chipOf(cs, "day").parts[1].pos, (346.18 - 344.89) / (354.3 - 344.89), 1e-12);
    a.eq(text(chipOf(cs, "w52")), "243.42 | 360.83");
    a.eq(text(chipOf(cs, "vol")), "27.3M 0.6×"); a.eq(chipOf(cs, "vol").parts[1].cls, "", "0.64×: no colour");
    a.eq(chipOf(cs, "vol").tip, "Volume 27,307,057 · 0.64× the 3-month average daily volume (42,443,204)");
    a.eq(text(chipOf(cs, "mcap")), "5.03T"); a.eq(text(chipOf(cs, "pe")), "38.55 fwd 32.74"); a.eq(text(chipOf(cs, "eps")), "8.98");
    a.eq(text(chipOf(cs, "div")), "0.31% ex Nov 12");
    a.ok(chipOf(cs, "div").tip.includes("Forward dividend 1.08 (0.31%) · last ex-dividend date Nov 12, 2026 · paid Nov 16, 2026"), chipOf(cs, "div").tip);
    a.eq(text(chipOf(cs, "beta")), "1.09");
    a.eq(text(chipOf(cs, "earn")), "Jan 28 69d est.", "the next date (Nov 2's has passed), days to it, the estimate tag");
    a.eq(chipOf(cs, "earn").tip, "Next earnings Jan 28, 2027 (estimated date)");
    a.eq(text(chipOf(cs, "analyst")), "Buy 2.2 345.63 -0.2%"); a.eq(chipOf(cs, "analyst").parts[3].cls, "down");
    const flat = stripChips(src("AAPL", { meta: { ...FIX.AAPL.meta, regularMarketPrice: 345.66 } }));
    a.eq(text(chipOf(flat, "analyst")), "Buy 2.2 345.63 0.0%"); a.eq(chipOf(flat, "analyst").parts[3].cls, "", "a 0.0% upside is not coloured");
    a.eq(chipOf(stripChips(src("AAPL", { meta: { ...FIX.AAPL.meta, regularMarketPrice: 300 } })), "analyst").parts[3].cls, "up");
    // the live price moved: market cap and P/E are scaled from the quote's price, EPS is not
    const moved = stripChips(src("AAPL", { meta: { ...FIX.AAPL.meta, regularMarketPrice: 380.8 } }));
    a.eq(text(chipOf(moved, "mcap")), "5.53T"); a.eq(text(chipOf(moved, "pe")), "42.41 fwd 36.02"); a.eq(text(chipOf(moved, "eps")), "8.98");
    a.eq(text(chipOf(moved, "analyst")), "Buy 2.2 345.63 -9.2%");
  });
  t.test("item 12 Accept: SPY hides EPS and earnings and shows its yield; BTC-USD its supply and no valuation; ^GSPC only its ranges and volume", a => {
    const spy = stripChips(src("SPY"));
    a.eq(ids(spy), "open,day,w52,vol,assets,pe,yield,expense,beta");
    a.ok(!spy.some(c => c.id === "eps" || c.id === "earn" || c.id === "analyst" || c.id === "div"));
    a.eq(text(chipOf(spy, "yield")), "1.00%"); a.eq(text(chipOf(spy, "assets")), "796.9B"); a.eq(text(chipOf(spy, "expense")), "0.09%");
    a.eq(text(chipOf(spy, "pe")), "22.30", "no forward P/E for a fund"); a.eq(text(chipOf(spy, "beta")), "0.97", "beta3Year");
    a.eq(text(chipOf(spy, "vol")), "58.1M 1.3×");
    const btc = stripChips(src("BTC-USD"));
    a.eq(ids(btc), "open,day,w52,vol,mcap,supply,maxsupply");
    a.ok(!btc.some(c => ["pe", "eps", "div", "beta", "earn", "analyst"].includes(c.id)), "no valuation");
    a.eq(text(chipOf(btc, "supply")), "20.1M"); a.eq(text(chipOf(btc, "maxsupply")), "21.0M"); a.eq(chipOf(btc, "vol").label, "Vol 24h");
    a.eq(text(chipOf(btc, "vol")), "53.2B 1.8×"); a.eq(chipOf(btc, "vol").parts[1].cls, "warn", "1.77×: amber");
    a.eq(text(chipOf(btc, "day")), "58,898.81 | 62,437.70");
    const spx = stripChips(src("^GSPC"));
    a.eq(ids(spx), "day,w52,vol"); a.eq(text(chipOf(spx, "vol")), "1.91B 0.4×");
    a.eq(ids(stripChips(src("^TNX"))), "day,w52", "an index without volume: no volume chip");
    a.eq(text(chipOf(stripChips(src("^TNX")), "day")), "4.9340 | 4.9960", "priceHint 4, as Yahoo's page prints it");
    const gc = stripChips(src("GC=F"));
    a.eq(ids(gc), "open,day,w52,vol,oi,expiry"); a.eq(text(chipOf(gc, "oi")), "171.8K"); a.eq(text(chipOf(gc, "expiry")), "Dec 29");
    a.near(chipOf(gc, "day").parts[1].pos, 11.5 / 123.1, 1e-12, "(3526.5 - 3515) / (3638.1 - 3515)");
  });
  t.test("item 12: FX shows its open and ranges in its own precision; the 52-week marker is clamped when the price leaves the meta's range", a => {
    const fx = stripChips(src("EURUSD=X"));
    a.eq(ids(fx), "open,day,w52"); a.eq(text(chipOf(fx, "open")), "1.0971"); a.eq(text(chipOf(fx, "day")), "1.0961 | 1.1002");
    a.eq(rangePos(10, 20, 25), 1); a.eq(rangePos(10, 20, 5), 0); a.eq(rangePos(10, 20, 15), 0.5);
    a.eq(rangePos(10, 10, 10), null, "an empty range: no marker"); a.eq(rangePos(null, 20, 15), null);
  });
  t.test("item 12: relative volume is amber above 1.5x and red above 3x", a => {
    a.eq(rvolClass(1.5), ""); a.eq(rvolClass(1.51), "warn"); a.eq(rvolClass(3), "warn"); a.eq(rvolClass(3.01), "danger"); a.eq(rvolClass(null), "");
    const at = v => chipOf(stripChips(src("AAPL", { meta: { ...FIX.AAPL.meta, regularMarketVolume: v } })), "vol").parts[1];
    a.eq(at(42443204 * 1.6).cls, "warn"); a.eq(at(42443204 * 1.6).text, "1.6×");
    a.eq(at(42443204 * 3.4).cls, "danger"); a.eq(at(42443204 * 1.4).cls, "");
  });
  t.test("item 12: without a crumb the strip shows what the chart meta has (day range, 52-week range, volume without its relative volume)", a => {
    const off = { quote: null, summary: null, quoteStatus: "failed", summaryStatus: "failed" };
    a.eq(ids(stripChips(src("AAPL", off))), "day,w52,vol");
    a.eq(text(chipOf(stripChips(src("AAPL", off)), "vol")), "27.3M", "no average volume: no ratio");
    a.eq(ids(stripChips(src("SPY", off))), "day,w52,vol"); a.eq(ids(stripChips(src("BTC-USD", off))), "day,w52,vol");
    a.eq(ids(stripChips(src("EURUSD=X", off))), "day,w52");
    // while the quote is still coming, the quote's chips hold their place with an em dash
    const pending = stripChips(src("AAPL", { quote: null, summary: null, quoteStatus: "pending", summaryStatus: "pending" }));
    a.eq(ids(pending), STRIP_CHIPS.equity.join(","));
    a.eq(text(chipOf(pending, "open")), DASH); a.eq(text(chipOf(pending, "beta")), DASH); a.eq(text(chipOf(pending, "earn")), DASH);
    // the quote came, the summary failed: no beta (only the summary has it); target-less analysts
    const noSum = stripChips(src("AAPL", { summary: null, summaryStatus: "failed" }));
    a.eq(ids(noSum), "open,day,w52,vol,mcap,pe,eps,div,earn,analyst");
    a.eq(text(chipOf(noSum, "analyst")), "Buy 2.2"); a.eq(text(chipOf(noSum, "div")), "0.31%", "no ex-date without the summary");
    // the quote failed, the summary came (a stale quote route): its fallbacks fill the quote's chips
    const sumOnly = stripChips(src("AAPL", { quote: null, quoteStatus: "failed" }));
    a.eq(text(chipOf(sumOnly, "mcap")), "5.02T"); a.eq(text(chipOf(sumOnly, "beta")), "1.09");
  });
  t.test("item 12: the next earnings date: the first candidate from today on (exchange calendar), 'today' / 'tomorrow', the estimate tag only when Yahoo says so", a => {
    const at = (quote, now = NOW) => keyFigures({ sym: "X", meta: null, quote: { quoteType: "EQUITY", exchangeTimezoneName: "America/New_York", ...quote }, summary: null, now }).earn;
    a.eq(at({ earningsTimestamp: 1793653200 }), null, "only a past date: none");
    const today = Date.UTC(2026, 10, 20, 21, 0) / 1000;      // 16:00 New York today
    a.eq(at({ earningsTimestamp: today }).days, 0); a.eq(text(chipOf(stripChips({ ...src("AAPL"), quote: { ...FIX.AAPL.quote, earningsTimestampStart: today, isEarningsDateEstimate: false } }), "earn")), "Nov 20 today");
    a.eq(at({ earningsTimestamp: today + 86400 }).days, 1);
    a.eq(at({ earningsTimestampStart: today + 5 * 86400, earningsTimestampEnd: today + 9 * 86400 }).end, today + 9 * 86400, "a window keeps its end");
    a.eq(at({ earningsTimestampStart: today + 5 * 86400, earningsTimestampEnd: today + 5 * 86400 }).end, null);
    // late in the evening New York time it is already the next day in UTC: still "today" there
    a.eq(at({ earningsTimestamp: Date.UTC(2026, 10, 21, 1, 0) / 1000 }, Date.UTC(2026, 10, 21, 2, 30)).days, 0);
  });
  t.test("item 33 fix round 1: the next earnings date is the quote's while it names one to come; else the summary's, with the summary's estimate flag", a => {
    const day = n => Date.UTC(2026, 10, 20, 21, 0) / 1000 + n * 86400;      // 16:00 New York, n days from today
    const at = (quote, ce) => keyFigures({ sym: "X", meta: null, quote: { quoteType: "EQUITY", exchangeTimezoneName: "America/New_York", ...quote }, summary: ce ? { calendarEvents: { earnings: ce } } : null, now: NOW }).earn;
    const moved = { earningsTimestamp: day(27), earningsTimestampStart: day(27), earningsTimestampEnd: day(27), isEarningsDateEstimate: false };
    a.eq(JSON.stringify(at(moved, { earningsDate: [day(25)], isEarningsDateEstimate: true })), JSON.stringify({ ts: day(27), end: null, est: false, days: 27 }), "an older summary's earlier day is not shown, nor \"by\" the new one");
    a.eq(at({ ...moved, earningsTimestampStart: day(-25), earningsTimestamp: day(-25), earningsTimestampEnd: day(-25) }, { earningsDate: [day(65)], isEarningsDateEstimate: true }).est, true, "the quote still names the last report");
    a.eq(at({ earningsTimestamp: day(-25), isEarningsDateEstimate: true }, { earningsDate: [day(-25), day(65)] }).est, true, "the summary has no flag: the quote's");
    a.eq(at(moved, { earningsDate: [day(20)] }).ts, day(27)); a.eq(at({}, { earningsDate: [day(20), day(3)] }).ts, day(3)); a.eq(at({}, null), null);
    // a report day: the day's own date stays, whatever the summary says
    a.eq(at({ earningsTimestamp: day(0), earningsTimestampStart: day(90), isEarningsDateEstimate: true }, { earningsDate: [day(90)] }).days, 0);
  });
  t.test("item 33 fix round 1: how old an answer's data is: the server cache's age, a stale copy's too (answerAt: null for one)", a => {
    a.eq(dataTime({ cache: "miss", age: 0 }, NOW), NOW); a.eq(dataTime({ cache: "hit", age: 1900 }, NOW), NOW - 1900e3); a.eq(dataTime({ cache: null, age: null }, NOW), NOW);
    a.eq(dataTime({ cache: "stale", age: 7200 }, NOW), NOW - 7200e3); a.eq(answerAt({ cache: "stale", age: 7200 }, NOW), null); a.eq(dataTime({ cache: "stale", age: null }, NOW), null); a.eq(dataTime(null, NOW), null);
  });
  t.test("item 12: the extended-hours line comes from the quote's preMarket* / postMarket* fields while marketState is PRE, POST, POSTPOST (or PREPRE)", a => {
    const base = { regularMarketTime: 1795204800, priceHint: 2, preMarketPrice: 351, preMarketChange: 1.5, preMarketChangePercent: 0.43, preMarketTime: 1795254000,
                   postMarketPrice: 357.1, postMarketChange: 0.83, postMarketChangePercent: 0.23, postMarketTime: 1795219140 };
    a.eq(extInfo({ ...base, marketState: "REGULAR" }), null);
    a.eq(extInfo({ ...base, marketState: "CLOSED" }), null, "the weekend: the plan's states only");
    const post = extInfo({ ...base, marketState: "POST" });
    a.eq(JSON.stringify(post), JSON.stringify({ session: "post", price: 357.1, change: 0.83, changePct: 0.23, time: 1795219140, hint: 2 }));
    a.eq(extInfo({ ...base, marketState: "POSTPOST" }).session, "post"); a.eq(extInfo({ ...base, marketState: "PREPRE" }).session, "post");
    a.eq(extInfo({ ...base, marketState: "PRE" }).price, 351);
    a.eq(extInfo({ ...base, marketState: "PRE", preMarketTime: 1795000000 }), null, "a pre-market price older than the regular session's: not shown");
    a.eq(extInfo({ ...base, marketState: "POST", postMarketPrice: undefined }), null, "no price: no line");
    a.eq(extInfo({ symbol: "BTC-USD", marketState: "REGULAR" }), null); a.eq(extInfo(null), null);
    const l = extLine(post, () => "19:59");
    a.eq([l.label, l.price, l.chg, l.time, l.cls].join("|"), "After hours|357.10|+0.83 (+0.23%)|19:59|up", "the plan's 'After hours 357.10 +0.83 (+0.23%) 19:59'");
  });
  t.test("item 12: the strip's quote is asked again only when it is too old for the session or the session moved on, never twice a minute; the summary every 30 min, a failure after a minute", a => {
    const q = st => ({ at: NOW, q: { marketState: st } });
    a.eq(quoteDue(null, null, "regular", NOW), true, "none yet");
    a.eq(quoteDue(null, NOW - 10000, "regular", NOW), false, "asked 10 s ago (it failed): not again yet");
    a.eq(quoteDue(q("REGULAR"), null, "regular", NOW + QUOTE_MAX_AGE.regular - 1), false);
    a.eq(quoteDue(q("REGULAR"), null, "regular", NOW + QUOTE_MAX_AGE.regular), true, "5 min in the regular session");
    a.eq(quoteDue(q("POST"), null, "post", NOW + 59000), false); a.eq(quoteDue(q("POST"), null, "post", NOW + 60000), true, "a minute after hours");
    a.eq(quoteDue(q("PRE"), null, "regular", NOW + 30000), false, "the open: not within the minimum gap");
    a.eq(quoteDue(q("PRE"), null, "regular", NOW + QUOTE_MIN_GAP), true, "the open: the session moved on");
    a.eq(quoteDue(q("REGULAR"), null, "post", NOW + QUOTE_MIN_GAP), true, "the close: the after-hours line");
    a.eq(quoteDue(q("POSTPOST"), null, "closed", NOW + 20 * 60000), false, "closed and current");
    a.eq(quoteDue(q("CLOSED"), null, "closed", NOW + QUOTE_MAX_AGE.closed), true);
    a.eq(quoteDue(q("REGULAR"), null, "unknown", NOW + 2 * 60000), false, "an unknown session is no reason");
    a.eq(quoteDue(q("REGULAR"), NOW + 4 * 60000 + 30000, "regular", NOW + 5 * 60000), false, "asked 30 s ago");
    a.eq(sessionOfMarketState("PREPRE"), "closed"); a.eq(sessionOfMarketState("x"), null);
    a.eq(summaryDue(null, null, NOW), true);
    a.eq(summaryDue({ at: NOW, ok: true }, NOW, NOW + SUMMARY_MAX_AGE - 1), false); a.eq(summaryDue({ at: NOW, ok: true }, NOW, NOW + SUMMARY_MAX_AGE), true);
    a.eq(summaryDue({ at: NOW, ok: false }, NOW, NOW + RETRY_MS - 1), false); a.eq(summaryDue({ at: NOW, ok: false }, NOW, NOW + RETRY_MS), true);
    a.eq(summaryWanted("equity"), true); a.eq(summaryWanted("etf"), true); a.eq(summaryWanted("crypto"), false); a.eq(summaryWanted("crypto", true), true);
    a.eq(summaryWanted("index", true), false); a.eq(summaryWanted("future", true), false); a.eq(summaryWanted("fx", true), false);
    a.ok(SUMMARY_MODULES.includes("summaryDetail") && SUMMARY_MODULES.length <= 20, "the server takes at most 20 modules");
  });
  t.test("item 12: the Details tab's groups by kind (equity: valuation, profitability, growth, balance sheet, dividend, ownership, profile)", a => {
    const m = detailsModel(src("AAPL"));
    a.eq(m.groups.map(g => g.id).join(","), "trading,earnings,valuation,profit,growth,balance,dividend,owners,profile");
    a.eq(m.title, "Apple Inc."); a.eq(m.sub, "AAPL · NasdaqGS · USD"); a.eq(m.note, "");
    const v = (g, r) => rowOf(m, g, r).value;
    a.eq(v("trading", "prev"), "349.21"); a.eq(v("trading", "vol"), "27,307,057"); a.eq(v("trading", "avgvol"), "42,443,204"); a.eq(v("trading", "rvol"), "0.64×");
    a.eq(v("trading", "w52chg"), "+28.63%"); a.eq(v("trading", "beta"), "1.09");
    a.eq(v("earnings", "earn"), "Jan 28, 2027 (est.)"); a.eq(v("earnings", "earndays"), "69"); a.eq(v("earnings", "rating"), "Buy · 2.2 · 39 analysts");
    a.eq(v("earnings", "trange"), "250.00 – 425.00"); a.eq(v("earnings", "upside"), "-0.2%");
    a.eq(v("valuation", "mcap"), "5.03T"); a.eq(v("valuation", "ev"), "5.11T"); a.eq(v("valuation", "pe"), "38.55"); a.eq(v("valuation", "fpe"), "32.74");
    a.eq(v("valuation", "peg"), "2.85"); a.eq(v("valuation", "ps"), "10.49"); a.eq(v("valuation", "pb"), "44.88"); a.eq(v("valuation", "evebitda"), "29.81");
    a.eq(v("profit", "gross"), "48.79%"); a.eq(v("profit", "roe"), "142.26%"); a.eq(v("growth", "revg"), "+11.70%");
    a.eq(v("balance", "cash"), "56.7B"); a.eq(v("balance", "de"), "84.29%", "Yahoo's debtToEquity is in percent"); a.eq(v("balance", "cr"), "1.02");
    a.eq(v("dividend", "y5"), "0.46%", "fiveYearAvgDividendYield is in percent"); a.eq(v("dividend", "exdiv"), "Nov 12, 2026");
    a.eq(rowOf(m, "dividend", "exdiv").label, "Last ex-dividend date");
    a.eq(v("owners", "inst"), "66.48%"); a.eq(v("owners", "sf"), "1.00%"); a.eq(v("profile", "emp"), "167,000");
    a.eq(m.profile.website, "https://www.apple.com/"); a.eq(m.profile.websiteText, "apple.com");
    a.ok(m.profile.description.startsWith("Apple Inc. designs"));
  });
  t.test("item 12: the Details tab for an ETF (fund figures), crypto (supply, profile), an index, futures and FX", a => {
    const e = detailsModel(src("SPY"));
    a.eq(e.groups.map(g => g.id).join(","), "trading,fund,profile");
    a.eq(rowOf(e, "fund", "assets").value, "796.9B"); a.eq(rowOf(e, "fund", "expense").value, "0.09%"); a.eq(rowOf(e, "fund", "yield").value, "1.00%");
    a.eq(rowOf(e, "fund", "ytd").value, "+7.92%", "the summary's YTD total return, as Yahoo's page"); a.eq(rowOf(e, "fund", "category").value, "Large Blend");
    a.eq(rowOf(e, "fund", "inception").value, "Jan 22, 1993"); a.eq(rowOf(e, "fund", "nav").value, "715.91");
    const c = detailsModel(src("BTC-USD", { detailsShown: true }));
    a.eq(c.groups.map(g => g.id).join(","), "trading,supply,profile"); a.eq(c.sub, "BTC-USD · USD", "no 'CCC'");
    a.eq(rowOf(c, "supply", "fdv").value, "1.24T"); a.eq(rowOf(c, "supply", "circ").value, "20.1M"); a.eq(rowOf(c, "profile", "started").value, "Jul 13, 2010");
    a.eq(rowOf(c, "trading", "ath").value, "126,198.07"); a.eq(rowOf(c, "trading", "vol").label, "Volume (24 h)");
    a.eq(c.profile.websiteText, "bitcoin.org");
    const i = detailsModel(src("^GSPC"));
    a.eq(i.groups.map(g => g.id).join(","), "trading"); a.eq(i.sub, "^GSPC · S&P · USD"); a.eq(i.profile, null);
    const f = detailsModel(src("GC=F"));
    a.eq(f.groups.map(g => g.id).join(","), "trading,contract"); a.eq(rowOf(f, "contract", "oi").value, "171,833"); a.eq(rowOf(f, "contract", "expiry").value, "Dec 29, 2026");
    const x = detailsModel(src("EURUSD=X"));
    a.eq(x.groups[0].rows.some(r => r.id === "vol"), false, "FX: no volume rows"); a.eq(rowOf(x, "trading", "day").value, "1.0961 – 1.1002");
  });
  t.test("item 12: the Details tab says 'Fundamentals unavailable right now' without a crumb (with what the chart meta has), 'Loading…' while it waits", a => {
    const off = detailsModel(src("AAPL", { quote: null, summary: null, quoteStatus: "failed", summaryStatus: "failed" }));
    a.eq(off.note, "Fundamentals unavailable right now");
    a.eq(off.groups.length, 1); a.eq(off.groups[0].rows.map(r => r.id).join(","), "day,w52,vol"); a.eq(off.groups[0].rows[0].value, "344.89 – 354.30");
    a.eq(off.title, "Apple Inc.", "the name from the chart meta");
    a.eq(detailsModel(src("^GSPC", { quote: null, quoteStatus: "failed" })).note, "Fundamentals unavailable right now", "an index (no summary wanted)");
    a.eq(detailsModel(src("AAPL", { summary: null, summaryStatus: "failed" })).note, "Fundamentals unavailable right now", "the summary alone failed");
    a.eq(detailsModel(src("AAPL", { summary: null, summaryStatus: "failed" })).groups.length, 9, "the quote's figures still shown");
    a.eq(detailsModel(src("AAPL", { summary: null, summaryStatus: "pending" })).note, "Loading…");
    a.eq(detailsModel(src("AAPL", { quote: null, summary: null, quoteStatus: "pending", summaryStatus: "pending" })).note, "Loading…");
  });
  t.test("item 12 fix round 1: a coin without a maximum supply (Yahoo's maxSupply 0: ETH-USD, SOL-USD) shows an em dash, as Yahoo's page shows '--'", a => {
    const cs = stripChips(src("ETH-USD"));
    a.eq(ids(cs), "open,day,w52,vol,mcap,supply,maxsupply");
    a.eq(text(chipOf(cs, "maxsupply")), DASH, "not 0.00"); a.eq(text(chipOf(cs, "supply")), "122.2M");
    const m = detailsModel(src("ETH-USD", { detailsShown: true }));
    a.eq(rowOf(m, "supply", "max").value, DASH); a.eq(rowOf(m, "supply", "total").value, "122.2M"); a.eq(rowOf(m, "supply", "fdv").value, "195.2B");
    const zero = keyFigures({ sym: "X-USD", meta: null, quote: { quoteType: "CRYPTOCURRENCY", circulatingSupply: 0, totalSupply: -1 },
                              summary: { summaryDetail: { fullyDilutedValue: 0, maxSupply: 0 } }, now: NOW });
    a.eq([zero.circ, zero.maxSupply, zero.totalSupply, zero.fdv].join(), ",,,", "every supply field: 0 or less is missing");
    a.eq(text(chipOf(stripChips(src("BTC-USD")), "maxsupply")), "21.0M", "a real maximum is kept");
  });
  t.test("item 12 fix round 1: nothing known about the symbol (no chart meta, quote or summary yet): no chip, not a lone 'Open —'", a => {
    a.eq(stripChips({ sym: "AAPL", meta: null, quote: null, summary: null, quoteStatus: "pending", summaryStatus: "none", now: NOW }).length, 0);
    a.eq(stripChips({ sym: "BTC-USD", meta: null, quote: null, summary: null, quoteStatus: "pending", summaryStatus: "none", now: NOW }).length, 0);
    a.eq(ids(stripChips(src("AAPL", { meta: null, summary: null, summaryStatus: "pending" }))), STRIP_CHIPS.equity.join(","),
         "the quote alone (the boot quote, mid-load) still gives the chips");
    a.eq(ids(stripChips(src("AAPL", { quote: null, summary: null, quoteStatus: "pending", summaryStatus: "pending" }))), STRIP_CHIPS.equity.join(","),
         "the meta alone: the places held while the quote comes");
  });
  t.test("item 12 fix round 1: the summary's age counts from its arrival: a copy the server has held for 31 min is not asked again for 30 min", a => {
    const ans = { data: { symbol: "AAPL", modules: FIX.AAPL.summary }, cache: "hit", age: 1900 };
    const fetched = NOW - 1900 * 1000;
    const e = summaryEntry(ans, NOW, fetched);
    a.eq(e.ok, true); a.eq(e.at, NOW, "arrived now"); a.eq(e.fetched, fetched, "the server's fetch time kept apart");
    for(let t = NOW + QUOTE_MIN_GAP + 1000; t < NOW + SUMMARY_MAX_AGE; t += QUOTE_MIN_GAP + 1000)
      if(summaryDue(e, NOW, t)){ a.ok(false, "asked again " + (t - NOW) / 1000 + " s later"); break; }
    a.eq(summaryDue(e, NOW, NOW + SUMMARY_MAX_AGE), true, "30 min after it arrived");
    a.eq(summaryEntry({ data: { modules: {} } }, NOW).ok, false, "no module: a failure");
    a.eq(summaryEntry({ data: null }, NOW).ok, false); a.eq(summaryEntry(null, NOW).ok, false);
    a.eq(summaryDue(summaryEntry({ data: { modules: {} } }, NOW), NOW, NOW + RETRY_MS), true, "a failure after a minute");
  });
  t.test("item 12 fix round 1: Yahoo's placeholder post-market copy (the close, change 0) does not replace a real after-hours move of the same session", a => {
    // AAPL 2026-11-20 after the close (regular close 342.56 at 16:00:02 ET): two raw quotes 5 s apart
    const base = { symbol: "AAPL", marketState: "POST", priceHint: 2, regularMarketPrice: 342.56, regularMarketTime: 1795208402 };
    const real = { ...base, postMarketPrice: 343.44, postMarketChange: 0.88, postMarketChangePercent: 0.2569, postMarketTime: 1795208934 };
    const ph = { ...base, postMarketPrice: 342.56, postMarketChange: 0, postMarketChangePercent: 0, postMarketTime: 1795208928 };
    const held = keepExtended(real, ph);
    a.eq(JSON.stringify(extInfo(held)), JSON.stringify(extInfo(real)), "the line keeps 343.44 +0.88");
    a.eq(held.regularMarketPrice, 342.56); a.eq(held.marketState, "POST");
    const later = { ...real, postMarketPrice: 343.6, postMarketChange: 1.04, postMarketChangePercent: 0.3036, postMarketTime: 1795209000 };
    a.eq(extInfo(keepExtended(held, later)).price, 343.6, "the next real trade is shown");
    a.eq(keepExtended(null, ph), ph, "nothing held: Yahoo's copy as it is (+0.00, as its page right after the close)");
    a.eq(keepExtended({ ...real, postMarketChange: 0 }, ph), ph, "a flat line held: nothing to keep");
    const flatLater = { ...ph, postMarketTime: real.postMarketTime + EXT_HOLD_MAX + 1 };
    a.eq(keepExtended(real, flatLater), flatLater, "a flat price long after the held move is a real trade at the close");
    a.eq(keepExtended(real, { ...ph, postMarketTime: real.postMarketTime + EXT_HOLD_MAX }).postMarketPrice, 343.44);
    const nextDay = { ...ph, regularMarketTime: 1795294802, regularMarketPrice: 345, postMarketPrice: 345, postMarketTime: 1795294900 };
    a.eq(keepExtended(real, nextDay), nextDay, "another day's session: yesterday's move is not carried");
    const nextDayNoTime = { ...nextDay, postMarketTime: undefined };
    a.eq(keepExtended(real, nextDayNoTime), nextDayNoTime, "also when the copy has no time to compare");
    a.eq(keepExtended({ ...real, postMarketTime: undefined }, ph), ph, "a held move without a time: not known to be this session's");
    a.eq(keepExtended(real, { ...ph, marketState: "REGULAR" }).postMarketPrice, 342.56, "the regular session: nothing carried");
    const pre = { ...base, marketState: "PRE", preMarketPrice: 342.56, preMarketChange: 0, preMarketTime: 1795254000 };
    a.eq(keepExtended(real, pre), pre, "the post-market move is not the pre-market line");
    const preReal = { ...pre, preMarketPrice: 344.1, preMarketChange: 1.54, preMarketChangePercent: 0.45, preMarketTime: 1795253990 };
    a.eq(extInfo(keepExtended(preReal, pre)).price, 344.1, "the same rule before the open");
    a.eq(keepExtended(real, { ...ph, postMarketChange: 0.0001 }).postMarketPrice, 342.56, "only a change of exactly 0 is the placeholder");
  });
  t.test("item 12 fix round 1: the extended-hours line's short label for the phone is the session badge's word", a => {
    const l = extLine({ session: "post", price: 343.5, change: 0.94, changePct: 0.27, time: null, hint: 2 });
    a.eq(l.label, "After hours"); a.eq(l.short, "After"); a.eq(l.chg, "+0.94 (+0.27%)");
    a.eq(extLine({ session: "pre", price: 344.1, change: 1.54, changePct: 0.45, time: null }).short, "Pre");
  });
  t.test("item 12 fix round 2: a stock that pays no dividend gets no ex-date on its Div chip (AMD: 0.00% and Yahoo's Apr 27, 1995), nor a payer an ex-date over 13 months old", a => {
    // AMD 2026-11-20 (the checker's live answer): quote dividendYield 0, no dividendRate, the 1995 ex-date in both modules
    const amdQ = { ...FIX.AAPL.quote, symbol: "AMD", longName: "Advanced Micro Devices, Inc.", dividendRate: undefined, dividendYield: 0, dividendDate: undefined };
    const amdS = { ...FIX.AAPL.summary, summaryDetail: { ...FIX.AAPL.summary.summaryDetail, dividendRate: null, dividendYield: undefined, exDividendDate: 798940800 },
                   calendarEvents: { exDividendDate: 798940800, earnings: FIX.AAPL.summary.calendarEvents.earnings } };
    const amd = src("AAPL", { sym: "AMD", meta: { ...FIX.AAPL.meta, symbol: "AMD" }, quote: amdQ, summary: amdS });
    const div = chipOf(stripChips(amd), "div");
    a.eq(text(div), "0.00%", "not '0.00% ex Apr 27'");
    a.eq(div.tip, "Forward dividend — (0.00%) · last ex-dividend date Apr 27, 1995", "the tooltip keeps the dated figure");
    const m = detailsModel(amd);
    a.eq(rowOf(m, "dividend", "exdiv").value, "Apr 27, 1995", "and the Details tab its full row"); a.eq(rowOf(m, "dividend", "exdiv").label, "Last ex-dividend date");
    // TSLA / AMZN / BRK-B: no ex-date at all, as before
    const none = src("AAPL", { quote: amdQ, summary: { ...amdS, summaryDetail: { ...amdS.summaryDetail, exDividendDate: undefined }, calendarEvents: {} } });
    a.eq(text(chipOf(stripChips(none), "div")), "0.00%");
    // a payer: its ex-date (last, or next announced) is shown; one older than EX_DIV_RECENT is not
    a.eq(text(chipOf(stripChips(src("AAPL")), "div")), "0.31% ex Nov 12", "last ex-date 8 days ago");
    const withEx = ex => src("AAPL", { summary: { ...FIX.AAPL.summary, calendarEvents: { ...FIX.AAPL.summary.calendarEvents, exDividendDate: ex },
                                                 summaryDetail: { ...FIX.AAPL.summary.summaryDetail, exDividendDate: ex } } });
    const nowS = NOW / 1000;
    a.eq(text(chipOf(stripChips(withEx(1802044800)), "div")), "0.31% ex Feb 8", "a next ex-date (2027-02-08)");
    a.eq(text(chipOf(stripChips(withEx(nowS - EX_DIV_RECENT)), "div")), "0.31% ex Oct 16", "13 months back: still printed");
    a.eq(text(chipOf(stripChips(withEx(nowS - EX_DIV_RECENT - 1)), "div")), "0.31%", "older: its year would be needed");
    a.ok(chipOf(stripChips(withEx(nowS - EX_DIV_RECENT - 1)), "div").tip.includes("last ex-dividend date Oct 16, 2025"));
    // a forward rate without a yield figure above 0 still counts as paying
    const rateOnly = src("AAPL", { quote: { ...FIX.AAPL.quote, dividendYield: 0 } });
    a.eq(keyFigures(rateOnly).divPays, true); a.eq(text(chipOf(stripChips(rateOnly), "div")), "0.00% ex Nov 12");
    a.eq(keyFigures(amd).divPays, false); a.eq(keyFigures(amd).exDivRecent, false);
    // a dividend suspended since its last ex-date (recent, but no forward rate or yield): no ex-date either
    const suspended = src("AAPL", { quote: amdQ, summary: { ...amdS, summaryDetail: { ...amdS.summaryDetail, exDividendDate: 1794441600 },
                                                            calendarEvents: { exDividendDate: 1794441600 } } });
    a.eq(keyFigures(suspended).exDivRecent, true); a.eq(text(chipOf(stripChips(suspended), "div")), "0.00%", "not '0.00% ex Nov 12'");
  });
  t.test("item 12 (item 6): a network string never becomes a link unless it is http(s)", a => {
    a.eq(safeUrl("https://www.apple.com"), "https://www.apple.com/"); a.eq(safeUrl("http://investor.apple.com/"), "http://investor.apple.com/");
    for(const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<b>x</b>", "//evil.test", "https://a b.test", 'https://x.test/"><img', "", null, 5])
      a.eq(safeUrl(bad), null, String(bad));
    const m = detailsModel(src("AAPL", { summary: { ...FIX.AAPL.summary, assetProfile: { ...FIX.AAPL.summary.assetProfile, website: "javascript:alert(1)" } } }));
    a.eq(m.profile.website, null);
  });
}
