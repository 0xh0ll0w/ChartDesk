/* Item 15: the Financials tab's model (js/financials-model.js) on trimmed copies of Yahoo's live
   answers for AAPL (2026-11-21): /api/timeseries (Yahoo's {raw, fmt} values; since fix round 1
   the server's merge of two windows, server/api.py combine_timeseries: the older window's points
   first, so FY2023 / FY2024 come twice, as live) and the /api/summary modules the tab reads
   (flattened by the server). Growth figures checked by hand: FY2026 revenue 478,834 / 416,161 =
   +15.06%, FY2023 revenue 383,285 / 394,328 = -2.80% (fix round 1: FY2022 from the older window),
   the Sep 2026 quarter's revenue 114,477 / 102,466 = +11.72%, the Mar 2026 quarter's 111,184 /
   95,359 = +16.60%, FY2024 net income 93,736 / 96,995 = -3.36%, the Jun 2026 quarter's EPS
   2.02 / 1.57 = +28.66%. */
import { FIN_TYPES, FIN_SERIES, FIN_PERIODS, FIN_PERIOD_IDS, PE_TYPE, PE_QUARTER_TYPE, YOY_SLACK_DAYS, UPGRADES_SHOWN, REC_KEYS,
         parseTimeseries, seriesPoints, yoyGrowth, fiscalYearEndMonth, fiscalQuarterOf, periodLabel, barGeometry,
         chartModel, median, peModel, earningsRecord, nextReport, calendarUpcoming, calendarAhead, EST_SAME, recTrend, targetModel, recWord, upgradesList,
         finModel, finTabApplies } from "../js/financials-model.js";
import { SUMMARY_MODULES } from "../js/keystats-model.js";
import { normPrefs, PREF_DEFAULTS, FIN_PERIOD_CHOICES } from "../js/prefs.js";
import { timeseriesReq } from "../js/api-routes.js";

async function read(rel){
  const url = new URL(rel, import.meta.url);
  if(globalThis.process?.versions?.node){
    const { readFileSync } = await import("node:fs");
    return readFileSync(url, "utf8");
  }
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
  return r.text();
}
const TAB_SRC = await read("../js/financials.js");

const NOW = Date.UTC(2026, 10, 21, 23, 40);            // Sat 21 Nov 2026 18:40 EST
const Q_END = ["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
const Y_END = ["2023-09-30", "2024-09-30", "2025-09-30", "2026-09-30"];
// fix round 1: the older window (period2 440 days back) added these; Yahoo has nothing older for AAPL
const Q_OLD = ["2025-03-31", "2025-06-30"];
const Y_OLD = ["2022-09-30", "2023-09-30", "2024-09-30"];
const row = (type, pts, cur = "USD") => ({
  meta: { symbol: ["AAPL"], type: [type] }, timestamp: pts.map(([d]) => Date.parse(d + "T00:00:00Z") / 1000),
  [type]: pts.map(([d, v]) => v == null ? null : { dataId: 1, asOfDate: d, periodType: type.startsWith("annual") ? "12M" : "3M",
                                                   currencyCode: cur, reportedValue: { raw: v, fmt: String(v) } }),
});
const zip = (ds, vs) => ds.map((d, i) => [d, vs[i]]);
export const AAPL_TS = { timeseries: { error: null, result: [
  row("quarterlyFreeCashFlow", zip([...Q_OLD, ...Q_END], [20881e6, 24405e6, 26486e6, 51552e6, 26731e6, 31914e6, 25859e6])),
  row("quarterlyDilutedEPS", zip([...Q_OLD, "2025-06-30", ...Q_END.slice(0, 4)], [1.65, 1.57, 1.57, 1.85, 2.84, 2.01, 2.02])),
  row("annualTotalRevenue", zip([...Y_OLD, ...Y_END], [394328e6, 383285e6, 391035e6, 383285e6, 391035e6, 416161e6, 478834e6])),
  row("annualFreeCashFlow", zip([...Y_OLD, ...Y_END], [111443e6, 99584e6, 108807e6, 99584e6, 108807e6, 98767e6, 136056e6])),
  row("annualNetIncome", zip([...Y_OLD, ...Y_END], [99803e6, 96995e6, 93736e6, 96995e6, 93736e6, 112010e6, 132175e6])),
  row("quarterlyTotalRevenue", zip([...Q_OLD, ...Q_END], [95359e6, 94036e6, 102466e6, 143756e6, 111184e6, 109417e6, 114477e6])),
  { meta: { symbol: ["AAPL"], type: [PE_TYPE] }, timestamp: [],
    [PE_TYPE]: zip(["2024-06-10", "2024-07-12", "2024-09-19", "2025-06-06", "2025-10-02", "2026-05-28", "2026-07-31", "2026-09-09",
                    "2026-09-17", "2026-10-30", "2026-11-17", "2026-11-20"],
                   [30.034215, 35.867807, 34.840183, 31.76324, 39.018209, 37.83414, 35.425459, 36.162844, 38.646789, 39.521789, 39.188196, 38.146993])
      .map(([d, v]) => ({ dataId: 14008, asOfDate: d, periodType: "TTM", reportedValue: { raw: v, fmt: v.toFixed(2) } })) },
  row("quarterlyNetIncome", zip([...Q_OLD, ...Q_END], [24780e6, 23434e6, 27466e6, 42097e6, 29578e6, 29789e6, 30711e6])),
  row("annualDilutedEPS", zip([...Y_OLD, ...Y_END], [6.11, 6.13, 6.08, 6.13, 6.08, 7.46, 8.98])),
] } };
export const AAPL_MODS = {
  earningsHistory: { history: [
    { epsActual: 2.84, epsEstimate: 2.6708, surprisePercent: 0.0634, quarter: 1767139200, period: "-4q" },
    { epsActual: 2.01, epsEstimate: 1.94275, surprisePercent: 0.0346, quarter: 1774915200, period: "-3q" },
    { epsActual: 2.02, epsEstimate: 1.89243, surprisePercent: 0.0674, quarter: 1782777600, period: "-2q" },
    { epsActual: 2.1, epsEstimate: 1.98483, surprisePercent: 0.058000002, quarter: 1790726400, period: "-1q" }] },
  earnings: { earningsChart: { quarterly: [
    { date: "1Q2026", actual: 2.84, estimate: 2.67, fiscalQuarter: "1Q2026", periodEndDate: 1767139200, reportedDate: 1769722200, surprisePct: "6.34" },
    { date: "2Q2026", actual: 2.01, estimate: 1.94, fiscalQuarter: "2Q2026", periodEndDate: 1774915200, reportedDate: 1777581000, surprisePct: "3.46" },
    { date: "3Q2026", actual: 2.02, estimate: 1.89, fiscalQuarter: "3Q2026", periodEndDate: 1782777600, reportedDate: 1785443428, surprisePct: "6.74" },
    { date: "4Q2026", actual: 2.1, estimate: 1.98, fiscalQuarter: "4Q2026", periodEndDate: 1790726400, reportedDate: 1793655000, surprisePct: "5.80" }] } },
  calendarEvents: { earnings: { earningsDate: [1801170000], isEarningsDateEstimate: true, earningsAverage: 2.91057, earningsLow: 2.83, earningsHigh: 3.18,
                                revenueAverage: 156429989490, revenueLow: 154257600000, revenueHigh: 158132000000 } },
  recommendationTrend: { trend: [
    { period: "0m", strongBuy: 6, buy: 20, hold: 13, sell: 3, strongSell: 3 },
    { period: "-1m", strongBuy: 6, buy: 18, hold: 13, sell: 3, strongSell: 3 },
    { period: "-2m", strongBuy: 6, buy: 19, hold: 13, sell: 3, strongSell: 3 },
    { period: "-3m", strongBuy: 6, buy: 19, hold: 14, sell: 3, strongSell: 2 }] },
  financialData: { currentPrice: 342.56, targetLowPrice: 250, targetMeanPrice: 345.6313, targetMedianPrice: 355, targetHighPrice: 425,
                   numberOfAnalystOpinions: 39, recommendationKey: "buy", recommendationMean: 2.17778 },
  upgradeDowngradeHistory: { history: [
    { epochGradeDate: 1793783081, firm: "Bernstein", toGrade: "Buy", fromGrade: "Buy", action: "main", priceTargetAction: "Raises", currentPriceTarget: 380, priorPriceTarget: 370 },
    { epochGradeDate: 1794402156, firm: "China Renaissance", toGrade: "Buy", fromGrade: "Hold", action: "up", priceTargetAction: "Announces", currentPriceTarget: 425, priorPriceTarget: 0 },
    { epochGradeDate: 1793729804, firm: "JP Morgan", toGrade: "Overweight", fromGrade: "Overweight", action: "main", priceTargetAction: "Lowers", currentPriceTarget: 355, priorPriceTarget: 360 },
    { epochGradeDate: 1793720938, firm: "UBS", toGrade: "Neutral", fromGrade: "Neutral", action: "main", priceTargetAction: "Raises", currentPriceTarget: 340, priorPriceTarget: 296 },
    { epochGradeDate: 1793715428, firm: "Argus Research", toGrade: "Buy", fromGrade: "Buy", action: "main", priceTargetAction: "Raises", currentPriceTarget: 400, priorPriceTarget: 375 },
    { epochGradeDate: 1793715131, firm: "Barclays", toGrade: "Underweight", fromGrade: "Underweight", action: "main", priceTargetAction: "Raises", currentPriceTarget: 261, priorPriceTarget: 245 },
    { epochGradeDate: 1347450660, firm: "Hudson Square", toGrade: "Buy", fromGrade: "", action: "main", priceTargetAction: "Raises", currentPriceTarget: 900, priorPriceTarget: 700 }] },
};
/* Fix round 2: the earnings modules of NVDA and BRK-B as Yahoo gave them on 2026-11-21 (through the
   server). Both calendarEvents dates are past. NVDA's estimates have moved on to the next quarter
   (2.88028 = earningsChart.currentQuarterEstimate; the quarter it reported on Nov 17 was estimated
   at 2.47313); BRK-B's are still the reported Q3's (6.13528 in both). */
export const NVDA_MODS = {
  calendarEvents: { earnings: { earningsDate: [1794949200], isEarningsDateEstimate: false, earningsAverage: 2.88028, earningsLow: 2.8, earningsHigh: 3.11,
                                revenueAverage: 130813828370, revenueLow: 128000000000, revenueHigh: 138004000000 } },
  earningsHistory: { history: [
    { epsActual: 1.62, epsEstimate: 1.53812, surprisePercent: 0.053200003, quarter: 1769817600, period: "-4q" },
    { epsActual: 1.87, epsEstimate: 1.77191, surprisePercent: 0.0554, quarter: 1777507200, period: "-3q" },
    { epsActual: 2.22, epsEstimate: 2.09113, surprisePercent: 0.0616, quarter: 1785456000, period: "-2q" },
    { epsActual: 2.68, epsEstimate: 2.47313, surprisePercent: 0.0836, quarter: 1793404800, period: "-1q" }] },
  earnings: { earningsChart: { currentQuarterEstimate: 2.88028, quarterly: [
    { date: "4Q2025", actual: 1.62, estimate: 1.53812, fiscalQuarter: "4Q2026", periodEndDate: 1769817600, reportedDate: 1772055085, surprisePct: "5.32" },
    { date: "1Q2026", actual: 1.87, estimate: 1.77191, fiscalQuarter: "1Q2027", periodEndDate: 1777507200, reportedDate: 1779308400, surprisePct: "5.54" },
    { date: "2Q2026", actual: 2.22, estimate: 2.09113, fiscalQuarter: "2Q2027", periodEndDate: 1785456000, reportedDate: 1787775600, surprisePct: "6.16" },
    { date: "3Q2026", actual: 2.68, estimate: 2.47313, fiscalQuarter: "3Q2027", periodEndDate: 1793404800, reportedDate: 1794950400, surprisePct: "8.36" }] } },
};
export const BRK_MODS = {
  calendarEvents: { earnings: { earningsDate: [1794258000], isEarningsDateEstimate: true, earningsAverage: 6.13528, earningsLow: 5.84, earningsHigh: 6.43055,
                                revenueAverage: null, revenueLow: null, revenueHigh: null } },
  earningsHistory: { history: [
    { epsActual: 6.2508, epsEstimate: 5.73466, surprisePercent: 0.09, quarter: 1759190400, period: "-4q" },
    { epsActual: 4.7281, epsEstimate: 5.16646, surprisePercent: -0.0848, quarter: 1767139200, period: "-3q" },
    { epsActual: 5.2596, epsEstimate: 5.04888, surprisePercent: 0.0417, quarter: 1774915200, period: "-2q" },
    { epsActual: 5.9381, epsEstimate: 6.13528, surprisePercent: -0.0321, quarter: 1790726400, period: "-1q" }] },
  earnings: { earningsChart: { currentQuarterEstimate: 6.13528, quarterly: [
    { date: "3Q2025", actual: 6.2508, estimate: 5.73466, fiscalQuarter: "3Q2025", periodEndDate: 1759190400, reportedDate: 1761998400, surprisePct: "9.0" },
    { date: "4Q2025", actual: 4.7281, estimate: 5.16646, fiscalQuarter: "4Q2025", periodEndDate: 1767139200, reportedDate: 1772283600, surprisePct: "-8.48" },
    { date: "1Q2026", actual: 5.2596, estimate: 5.04888, fiscalQuarter: "1Q2026", periodEndDate: 1774915200, reportedDate: 1777723200, surprisePct: "4.17" },
    { date: "3Q2026", actual: 5.9381, estimate: 6.13528, fiscalQuarter: "3Q2026", periodEndDate: 1790726400, reportedDate: 1794056400, surprisePct: "-3.21" }] } },
};
const EARN = { ts: 1801170000, end: null, est: true, days: 68 };
const FIG = { price: 342.56, prec: 2, zone: "America/New_York", earn: EARN, rating: { word: "Buy", score: 2.2, n: 39 }, name: "Apple Inc.", kind: "equity" };

export default function(t){
  t.test("item 15: one timeseries request carries every type; the summary carries the analyst modules; the period pref", a => {
    a.eq(FIN_TYPES.length, 10, "4 series x quarterly / annual + trailing P/E + quarter-end P/E (final audit DOCS fix round 1)");
    for(const p of ["quarterly", "annual"]) for(const s of ["TotalRevenue", "NetIncome", "DilutedEPS", "FreeCashFlow"]) a.ok(FIN_TYPES.includes(p + s), p + s);
    a.ok(FIN_TYPES.includes("trailingPeRatio")); a.ok(FIN_TYPES.includes("quarterlyPeRatio"));
    a.ok(FIN_TYPES.every(x => /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(x)) && FIN_TYPES.length <= 40, "the server's type rule and limit");
    a.eq(timeseriesReq("^GSPC", ["a", "b"]).api, "timeseries?symbol=%5EGSPC&types=a,b");
    a.eq(timeseriesReq("AAPL", FIN_TYPES).yahoo, null, "no /yahoo/ fallback");
    for(const m of ["earnings", "earningsHistory", "calendarEvents", "financialData", "recommendationTrend", "upgradeDowngradeHistory"])
      a.ok(SUMMARY_MODULES.includes(m), "the strip's one summary carries " + m);
    a.ok(SUMMARY_MODULES.length <= 20, "the server takes at most 20 modules");
    a.eq(JSON.stringify(FIN_PERIOD_CHOICES), JSON.stringify(FIN_PERIOD_IDS), "prefs.js and the model list the same periods");
    a.eq(PREF_DEFAULTS.finPeriod, "quarterly");
    a.eq(normPrefs({ finPeriod: "annual" }).finPeriod, "annual");
    a.eq(normPrefs({ finPeriod: "monthly" }).finPeriod, "quarterly", "unknown: the default");
    a.ok(finTabApplies("equity"));
    for(const k of ["etf", "fund", "index", "crypto", "future", "fx", "other", null]) a.ok(!finTabApplies(k), "no tab for " + k);
  });

  t.test("item 15: parseTimeseries keeps each type's dated finite points in order, one per date", a => {
    const p = parseTimeseries(AAPL_TS);
    a.eq(p.count, 7 * 3 + 6 + 5 * 4 + 12, "the two windows' points, one per date (FY2023 / FY2024 sent twice)");
    a.eq(p.types.quarterlyTotalRevenue.map(x => x.end).join(","), [...Q_OLD, ...Q_END].join(","));
    a.eq(p.types.annualTotalRevenue.map(x => x.end).join(","), ["2022-09-30", ...Y_END].join(","));
    a.eq(p.types.quarterlyTotalRevenue[6].value, 114477e6);
    a.eq(p.types.quarterlyTotalRevenue[0].currency, "USD");
    a.eq(p.types.quarterlyDilutedEPS.map(x => x.end).join(","), [...Q_OLD, ...Q_END.slice(0, 4)].join(","), "EPS has no Sep 2026 quarter yet, as Yahoo sends it");
    a.eq(p.types.trailingPeRatio.length, 12);
    const odd = parseTimeseries({ timeseries: { result: [
      { meta: { type: ["annualNetIncome"] }, annualNetIncome: [null, { asOfDate: "2025-12-31", reportedValue: { raw: 5 } },
        { asOfDate: "2024-12-31", reportedValue: 4 }, { asOfDate: "2025-12-31", reportedValue: { raw: 6 } },
        { asOfDate: "bad", reportedValue: { raw: 1 } }, { asOfDate: "2023-12-31", reportedValue: { raw: "x" } }, { asOfDate: "2022-12-31" }] },
      { meta: { type: ["quarterlyNetIncome"] } }, { meta: {} }, null] } });
    a.eq(JSON.stringify(odd.types.annualNetIncome.map(x => [x.end, x.value])), JSON.stringify([["2024-12-31", 4], ["2025-12-31", 6]]),
         "nulls, bad dates and values left out; a plain number taken; the last copy of a date wins; sorted");
    a.eq(odd.count, 2);
    a.eq(parseTimeseries(null).count, 0);
    a.eq(parseTimeseries({ timeseries: { result: [] } }).count, 0);
    a.eq(seriesPoints(p, "quarterly", "eps").length, 5);
    a.eq(seriesPoints(p, "annual", "revenue").length, 4);
    a.eq(seriesPoints(p, "weekly", "revenue").length, 0);
    const many = parseTimeseries({ timeseries: { result: [row("quarterlyTotalRevenue", zip(["2024-03-31", "2024-06-30", ...Q_END], [1, 2, 3, 4, 5, 6, 7]))] } });
    a.eq(seriesPoints(many, "quarterly", "revenue").map(x => x.end).join(","), Q_END.join(","), "at most five quarters shown");
  });

  t.test("item 15: AAPL's bars: five quarters and four years of each series, year-over-year growth checked by hand", a => {
    const p = parseTimeseries(AAPL_TS);
    a.eq(fiscalYearEndMonth(p), 9, "AAPL's fiscal year ends in September");
    for(const s of FIN_SERIES){
      a.eq(chartModel(p, "quarterly", s.id).bars.length, 5, "five quarters of " + s.id);
      a.eq(chartModel(p, "annual", s.id).bars.length, 4, "four years of " + s.id);
    }
    const ar = chartModel(p, "annual", "revenue");
    a.eq(ar.bars.map(b => b.label).join(","), "FY2023,FY2024,FY2025,FY2026");
    // fix round 1: every year has its growth (FY2022 from the older window)
    a.eq(ar.bars.map(b => b.growthText).join(","), "-2.8%,+2.0%,+6.4%,+15.1%", "FY2026 478,834 / 416,161 = +15.06%; FY2023 383,285 / 394,328 = -2.80%");
    a.near(ar.bars[3].growth, 478834 / 416161 - 1, 1e-12);
    a.near(ar.bars[0].growth, 383285 / 394328 - 1, 1e-12);
    a.eq(ar.bars.map(b => b.cls).join(","), "down,up,up,up");
    a.eq(ar.bars[3].valueText, "478.8B");
    a.eq(ar.latest.valueText, "478.8B"); a.eq(ar.latest.growthText, "+15.1%");
    a.ok(ar.bars[3].tip.includes("Fiscal year ended Sep 30, 2026") && ar.bars[3].tip.includes("478,834,000,000 USD")
         && ar.bars[3].tip.includes("+15.1% year over year (416.2B, Sep 30, 2025)"), ar.bars[3].tip);
    a.ok(ar.bars[0].tip.includes("-2.8% year over year (394.3B, Sep 30, 2022)"), ar.bars[0].tip);
    const ani = chartModel(p, "annual", "netIncome");
    a.eq(ani.bars.map(b => b.growthText).join(","), "-2.8%,-3.4%,+19.5%,+18.0%", "FY2024 93,736 / 96,995 = -3.36%");
    a.eq(ani.bars[1].cls, "down");
    a.eq(chartModel(p, "annual", "eps").bars.map(b => b.growthText).join(","), "+0.3%,-0.8%,+22.7%,+20.4%");
    a.eq(chartModel(p, "annual", "fcf").bars.map(b => b.growthText).join(","), "-10.6%,+9.3%,-9.2%,+37.8%");
    const qr = chartModel(p, "quarterly", "revenue");
    a.eq(qr.bars.map(b => b.label).join(","), "Sep '25,Dec '25,Mar '26,Jun '26,Sep '26", "the newest five quarters");
    a.eq(qr.bars.map(b => b.growthText).join(","), "—,—,+16.6%,+16.4%,+11.7%",
         "three of five quarters have their year-earlier quarter (Yahoo has none before Mar 2025): 111,184 / 95,359, 109,417 / 94,036, 114,477 / 102,466");
    a.near(qr.bars[2].growth, 111184 / 95359 - 1, 1e-12);
    a.ok(qr.bars[4].tip.startsWith("Q4 FY2026 · quarter ended Sep 30, 2026 · Revenue 114,477,000,000 USD · +11.7% year over year"), qr.bars[4].tip);
    a.ok(qr.bars[2].tip.endsWith("+16.6% year over year (95.4B, Mar 31, 2025)"), qr.bars[2].tip);
    a.ok(qr.bars[1].tip.startsWith("Q1 FY2026 · quarter ended Dec 31, 2025"), qr.bars[1].tip);
    a.ok(qr.bars[0].tip.includes("no quarter a year earlier"), qr.bars[0].tip);
    const qe = chartModel(p, "quarterly", "eps");
    a.eq(qe.bars.map(b => b.valueText).join(","), "1.57,1.85,2.84,2.01,2.02");
    a.eq(qe.bars.map(b => b.growthText).join(","), "—,—,—,+21.8%,+28.7%", "Jun 2026 EPS 2.02 / 1.57, Mar 2026 2.01 / 1.65");
    a.ok(qe.aria.startsWith("Diluted EPS, quarterly: Jun '25 1.57, ") && qe.aria.endsWith("Jun '26 2.02 (+28.7%)"), qe.aria);
    a.eq(chartModel(p, "quarterly", "netIncome").bars.map(b => b.growthText).join(","), "—,—,+19.4%,+27.1%,+11.8%");
    a.eq(chartModel(p, "quarterly", "fcf").bars.map(b => b.growthText).join(","), "—,—,+28.0%,+30.8%,-2.4%");
    // the tallest bar fills the plot, the others in proportion, from the zero line at the bottom
    a.eq(qr.zero, 100);
    a.eq(qr.bars[1].height, 100); a.eq(qr.bars[1].top, 0);
    a.near(qr.bars[4].height, 114477 / 143756 * 100, 1e-3);
    const empty = chartModel(parseTimeseries(null), "annual", "revenue");
    a.eq(empty.bars.length, 0); a.eq(empty.latest, null); a.eq(empty.aria, "Revenue, annual: no data");
  });

  t.test("item 15: growth rules (a 52/53-week year still matches, a loss year is n/m), geometry with losses, fiscal labels", a => {
    const pts = [{ end: "2024-09-28", value: -2 }, { end: "2025-09-27", value: 4 }, { end: "2026-10-03", value: 5 }, { end: "2027-12-31", value: 9 }];
    const g = yoyGrowth(pts);
    a.eq(g.map(x => x.why).join(","), "none,nm,ok,none", "364 days: n/m from a loss; 371 days: matched; 454 days: none");
    a.near(g[2].g, 0.25, 1e-12);
    a.eq(YOY_SLACK_DAYS, 20);
    const two = yoyGrowth([{ end: "2026-03-31", value: 2 }], [{ end: "2025-03-31", value: 1 }, { end: "2025-04-20", value: 4 }, { end: "2026-03-31", value: 2 }]);
    a.near(two[0].g, 1, 1e-12, "the closest to exactly a year earlier");
    const geo = barGeometry([10, -5, 5, null]);
    a.near(geo.zero, 200 / 3, 1e-9);
    a.near(geo.bars[0].top, 0, 1e-9); a.near(geo.bars[0].height, 200 / 3, 1e-9); a.eq(geo.bars[0].neg, false);
    a.near(geo.bars[1].top, 200 / 3, 1e-9); a.near(geo.bars[1].height, 100 / 3, 1e-9); a.eq(geo.bars[1].neg, true);
    a.eq(geo.bars[3], null);
    const allNeg = barGeometry([-1, -4]);
    a.eq(allNeg.zero, 0); a.eq(allNeg.bars[1].height, 100);
    a.eq(barGeometry([0, 0]).zero, 100, "nothing but zeros: the line at the bottom");
    const loss = parseTimeseries({ timeseries: { result: [row("annualNetIncome", zip(["2023-12-31", "2024-12-31", "2025-12-31"], [-3e9, 2e9, 1e9]))] } });
    const lm = chartModel(loss, "annual", "netIncome");
    a.eq(lm.bars.map(b => b.growthText).join(","), "—,n/m,-50.0%");
    a.eq(lm.bars.map(b => b.cls).join(","), "na,na,down");
    a.ok(lm.bars[1].tip.includes("growth not meaningful: a year earlier was -3.00B"), lm.bars[1].tip);
    a.eq(lm.bars[0].neg, true); a.eq(lm.bars[0].valueText, "-3.00B");
    a.eq(fiscalQuarterOf("2025-12-31", 9), "Q1 FY2026"); a.eq(fiscalQuarterOf("2026-03-31", 9), "Q2 FY2026");
    a.eq(fiscalQuarterOf("2026-06-30", 9), "Q3 FY2026"); a.eq(fiscalQuarterOf("2026-09-30", 9), "Q4 FY2026");
    a.eq(fiscalQuarterOf("2026-03-31", 12), "Q1 FY2026"); a.eq(fiscalQuarterOf("2026-12-31", 12), "Q4 FY2026");
    a.eq(fiscalQuarterOf("2026-04-30", 1), "Q1 FY2027", "a January year end (retailers)");
    a.eq(fiscalQuarterOf("2026-03-31", null), null);
    a.eq(periodLabel("2026-09-30", "quarterly"), "Sep '26"); a.eq(periodLabel("2026-09-30", "annual"), "FY2026"); a.eq(periodLabel("x", "annual"), "—");
  });

  t.test("item 15: trailing P/E line with its median", a => {
    const pe = peModel(parseTimeseries(AAPL_TS));
    a.eq(pe.count, 12);
    a.near(pe.median, (36.162844 + 37.83414) / 2, 1e-9, "the median of twelve: the mean of the 6th and 7th");
    a.eq(pe.medianText, "37.00"); a.eq(pe.last.text, "38.15"); a.eq(pe.rangeText, "30.03 – 39.52");
    a.eq(pe.points[0].x, 0); a.eq(pe.points[11].x, 100);
    a.ok(pe.points.every(p => p.y > 0 && p.y < 100), "inside the box, with a margin");
    const lowY = pe.points[0].y, highY = pe.points[9].y;                 // 30.03 and 39.52
    a.ok(lowY > highY && pe.medianY < lowY && pe.medianY > highY, "y grows downward; the median between");
    a.eq(pe.from, "Jun 10, 2024"); a.eq(pe.to, "Nov 20, 2026");
    a.ok(pe.aria.includes("now 38.15, median 37.00"), pe.aria);
    a.eq(median([3, 1, 2]), 2); a.eq(median([]), null);
    a.eq(peModel(parseTimeseries({ timeseries: { result: [{ meta: { type: [PE_TYPE] }, [PE_TYPE]: [{ asOfDate: "2026-01-02", reportedValue: { raw: -5 } }] }] } })), null,
         "a negative P/E (losses) is not a point");
    const one = peModel(parseTimeseries({ timeseries: { result: [{ meta: { type: [PE_TYPE] }, [PE_TYPE]: [{ asOfDate: "2026-01-02", reportedValue: { raw: 20 } }] }] } }));
    a.eq(one.count, 1); a.eq(one.points[0].x, 50); a.eq(one.medianY, one.last.y);
    a.eq(peModel(parseTimeseries(null)), null);
  });

  t.test("final audit DOCS fix round 1: Yahoo's trailing P/E empty (as on 2026-12-03), the line comes from its quarter-end P/E; trailing points, when there are any, still win", a => {
    const pts = (rows) => rows.map(([d, v]) => ({ asOfDate: d, periodType: "3M", reportedValue: { raw: v } }));
    const Q = [["2025-03-31", 31.2], ["2025-06-30", 33.4], ["2025-09-30", 36.1], ["2025-12-31", 37.9], ["2026-03-31", 32.8], ["2026-06-30", 35.031477], ["2026-09-30", 38.190367]];
    const res = (trailing) => ({ timeseries: { result: [
      { meta: { symbol: ["AAPL"], type: [PE_TYPE] }, timestamp: [], [PE_TYPE]: trailing },
      { meta: { symbol: ["AAPL"], type: [PE_QUARTER_TYPE] }, timestamp: [], [PE_QUARTER_TYPE]: pts(Q) } ] } });
    const q = peModel(parseTimeseries(res([])));
    a.ok(q, "drawn from the quarter-end points"); a.eq(q.count, 7); a.eq(q.last.text, "38.19"); a.eq(q.from, "Mar 31, 2025"); a.eq(q.to, "Sep 30, 2026");
    const t = peModel(parseTimeseries(res(pts([["2026-10-01", 39], ["2026-11-20", 38.15]]))));
    a.eq(t.count, 2, "trailing points win"); a.eq(t.last.text, "38.15");
    const lossy = peModel(parseTimeseries(res(pts([["2026-11-20", -4]]))));
    a.eq(lossy.count, 7, "trailing points none above 0: the quarter-end ones");
    a.eq(peModel(parseTimeseries({ timeseries: { result: [{ meta: { type: [PE_QUARTER_TYPE] }, [PE_QUARTER_TYPE]: pts([["2026-09-30", -2]]) }] } })), null, "neither: no line");
  });

  t.test("item 15: earnings record (four reports) and the next report's estimates", a => {
    const rows = earningsRecord(AAPL_MODS, 9);
    a.eq(rows.length, 4);
    a.eq(rows.map(r => r.quarter).join(","), "Q1 FY26,Q2 FY26,Q3 FY26,Q4 FY26");
    a.eq(rows.map(r => r.epsText).join(","), "2.84,2.01,2.02,2.10");
    a.eq(rows.map(r => r.estText).join(","), "2.67,1.94,1.89,1.98", "earningsHistory's estimate (2.6708) to two decimals");
    a.eq(rows.map(r => r.surpriseText).join(","), "+6.3%,+3.5%,+6.7%,+5.8%");
    a.eq(rows.map(r => r.cls).join(","), "up,up,up,up");
    a.eq(rows.map(r => r.reportedText).join(","), "Jan 29,Apr 30,Jul 30,Nov 2", "report dates in New York (16:30, after the close)");
    a.ok(rows[0].tip.startsWith("Q1 FY2026 · quarter ended Dec 31, 2025 · reported Jan 29, 2026 · EPS 2.84 vs 2.67 estimated · surprise +6.34%"), rows[0].tip);
    // only earningsHistory (no report dates): the quarter from the fiscal year end; a miss is down
    const h = earningsRecord({ earningsHistory: { history: [{ epsActual: 0.9, epsEstimate: 1, quarter: 1767139200 }, { quarter: "x" }] } }, 12);
    a.eq(h.length, 1); a.eq(h[0].quarter, "Q4 FY25"); a.eq(h[0].surpriseText, "-10.0%"); a.eq(h[0].cls, "down"); a.eq(h[0].reportedText, "—");
    a.eq(earningsRecord({}, 9).length, 0);
    const five = { earningsHistory: { history: [1735603200, ...AAPL_MODS.earningsHistory.history.map(x => x.quarter)].map(q => ({ quarter: q, epsActual: 1, epsEstimate: 1 })) } };
    a.eq(earningsRecord(five, 9).length, 4, "the last four");
    const next = nextReport(EARN, AAPL_MODS, "America/New_York", NOW);
    a.eq(next.map(x => x.id).join(","), "date,eps,rev");
    a.eq(next[0].value, "Jan 28, 2027 · in 68d (est.)");
    a.eq(next[1].value, "2.91 (2.83 – 3.18)");
    a.eq(next[2].value, "156.4B (154.3B – 158.1B)");
    a.eq(nextReport({ ts: 1801170000, est: false, days: 1 }, null)[0].value, "Jan 28, 2027 · tomorrow");
    a.eq(nextReport(null, {}), null);
    // fix round 1: calendarEvents' estimates belong to its date; once that is past (BRK-B live on
    // 2026-11-21: earningsDate Nov 9 16:00 New York, earningsAverage 6.13528, the reported Q3's
    // estimate) they are left out, and with no next date known nothing is shown
    const brk = { calendarEvents: { earnings: { earningsDate: [1794258000], earningsAverage: 6.13528, earningsLow: 5.84, earningsHigh: 6.43,
                                                revenueAverage: 9.4e10, revenueLow: 9e10, revenueHigh: 9.8e10 } } };
    a.eq(nextReport(null, brk, "America/New_York", NOW), null, "a past date's estimates are not the next report's");
    a.eq(nextReport({ ts: 1801170000, est: true, days: 68 }, brk, "America/New_York", NOW).map(x => x.id).join(","), "date",
         "a later date from the quote: its line only, without the past report's estimates");
    const evening = Date.UTC(2026, 10, 10, 4, 40), nextMorning = Date.UTC(2026, 10, 10, 11, 0);   // Nov 9 23:40, Nov 10 06:00 New York
    a.eq(nextReport(null, brk, "America/New_York", evening).map(x => x.id).join(","), "eps,rev", "still the report's own day in New York");
    a.eq(nextReport(null, brk, "America/New_York", nextMorning), null, "the next day: past");
    a.ok(calendarUpcoming(AAPL_MODS.calendarEvents.earnings, "America/New_York", NOW));
    a.ok(calendarUpcoming({ earningsDate: [1794258000, 1801170000] }, "America/New_York", NOW), "one of the dates still ahead");
    a.ok(!calendarUpcoming({ earningsAverage: 2 }, "America/New_York", NOW), "no date: its estimates cannot be placed");
    a.ok(!calendarUpcoming(null));
    const brkModel = finModel({ sym: "BRK-B", ts: { status: "ok", parsed: parseTimeseries(AAPL_TS) }, summary: { status: "ok", mods: { ...AAPL_MODS, ...BRK_MODS } },
                                figures: { ...FIG, earn: null }, now: NOW });
    a.eq(brkModel.earnings.rows.at(-1).estText, "6.14", "BRK-B's reported Q3 estimate is in the table");
    a.eq(brkModel.earnings.next, null, "the tab shows no EPS est. line for a report already in the table");
  });

  t.test("item 15 fix round 2: a past calendar date's estimates are kept when Yahoo has moved them on to the next quarter (NVDA), left out when they are the reported quarter's (BRK-B)", a => {
    const NY = "America/New_York";
    // NVDA, 2026-11-21: reported Nov 17 (the calendar's date) against 2.47313; the calendar's 2.88028 is the next quarter's
    a.ok(!calendarUpcoming(NVDA_MODS.calendarEvents.earnings, NY, NOW), "NVDA's calendar date is past");
    a.ok(calendarAhead(NVDA_MODS.calendarEvents.earnings, NVDA_MODS, NY, NOW));
    const nv = nextReport(null, NVDA_MODS, NY, NOW);
    a.eq(nv.map(x => x.id + " " + x.value).join(" | "), "date No date yet | eps 2.88 (2.80 – 3.11) | rev 130.8B (128.0B – 138.0B)",
         "the next quarter's estimates, with no date for it yet");
    a.eq(nextReport(null, NVDA_MODS, NY, Date.UTC(2026, 10, 16)).map(x => x.id).join(","), "eps,rev", "before the report: as before fix round 1");
    const feb = { ts: 1803589200, end: null, est: true, days: 96 };     // a later date from the quote
    a.eq(nextReport(feb, NVDA_MODS, NY, NOW).map(x => x.id + " " + x.value).join(" | "),
         "date Feb 25, 2027 · in 96d (est.) | eps 2.88 (2.80 – 3.11) | rev 130.8B (128.0B – 138.0B)");
    const nvModel = finModel({ sym: "NVDA", ts: { status: "ok", parsed: parseTimeseries(AAPL_TS) }, summary: { status: "ok", mods: { ...AAPL_MODS, ...NVDA_MODS } },
                               figures: { ...FIG, earn: null }, now: NOW });
    a.eq(nvModel.earnings.rows.at(-1).quarter + " " + nvModel.earnings.rows.at(-1).reportedText, "Q3 FY27 Nov 17");
    a.eq(nvModel.earnings.next.map(x => x.id).join(","), "date,eps,rev");
    // BRK-B, 2026-11-21: the calendar's 6.13528 is the estimate of the Q3 it reported on Nov 7
    a.ok(!calendarAhead(BRK_MODS.calendarEvents.earnings, BRK_MODS, NY, NOW));
    a.eq(nextReport(null, BRK_MODS, NY, NOW), null);
    a.eq(EST_SAME, 0.005);
    const withAvg = (mods, avg) => ({ ...mods, calendarEvents: { earnings: { ...mods.calendarEvents.earnings, earningsAverage: avg } } });
    a.eq(nextReport(null, withAvg(NVDA_MODS, 2.475), NY, NOW), null, "equal within rounding (2.475 against 2.47313): the reported quarter's");
    a.eq(nextReport(null, withAvg(BRK_MODS, 6.2), NY, NOW).map(x => x.id).join(","), "date,eps", "BRK-B once Yahoo moves its estimate on");
    // the record lagging behind the calendar (its newest report a quarter before the date): in doubt, left out
    const lag = { calendarEvents: { earnings: { ...NVDA_MODS.calendarEvents.earnings, earningsAverage: 2.47313 } },
                  earningsHistory: { history: NVDA_MODS.earningsHistory.history.slice(0, 3) },
                  earnings: { earningsChart: { quarterly: NVDA_MODS.earnings.earningsChart.quarterly.slice(0, 3) } } };
    a.ok(!calendarAhead(lag.calendarEvents.earnings, lag, NY, NOW), "the Aug 26 report is not the one of Nov 17");
    // without report dates (earningsHistory only): the newest quarter ended at most 100 days before the date
    const histOnly = m => ({ calendarEvents: m.calendarEvents, earningsHistory: m.earningsHistory });
    a.ok(calendarAhead(NVDA_MODS.calendarEvents.earnings, histOnly(NVDA_MODS), NY, NOW), "Oct 31 is 17 days before Nov 17");
    a.ok(!calendarAhead(lag.calendarEvents.earnings, histOnly(lag), NY, NOW), "Jul 31 is 109 days before: not that report");
    a.ok(!calendarAhead({ earningsDate: [1794949200] }, NVDA_MODS, NY, NOW), "no average to compare: left out");
    a.ok(!calendarAhead(NVDA_MODS.calendarEvents.earnings, {}, NY, NOW), "no record: left out");
  });

  t.test("item 15: analysts: four months of recommendations, the target range against the price, the last five rating changes", a => {
    const tr = recTrend(AAPL_MODS, NOW);
    a.eq(tr.map(x => x.month).join(","), "Nov,Oct,Sep,Aug", "0m is this month, newest first");
    a.eq(tr[0].total, 45); a.near(tr[0].shares.buy, 20 / 45, 1e-12);
    a.near(REC_KEYS.reduce((s, k) => s + tr[3].shares[k.id], 0), 1, 1e-12);
    a.eq(tr[0].tip, "November 2026: Strong buy 6 · Buy 20 · Hold 13 · Sell 3 · Strong sell 3 (45 analysts)");
    const jan = recTrend({ recommendationTrend: { trend: [{ period: "-1m", buy: 1 }, { period: "0m", hold: 2 }, { period: "+1m", buy: 1 }, { period: "-2m" }] } },
                         Date.UTC(2027, 0, 5));
    a.eq(jan.map(x => x.monthLong).join(","), "January 2027,December 2026", "a month back from January is last December; empty months and bad periods left out");
    a.eq(recTrend({}, NOW).length, 0);
    const tg = targetModel(AAPL_MODS.financialData, 342.56, 2);
    a.ok(tg.pos.low < tg.pos.price && tg.pos.price < tg.pos.mean && tg.pos.mean < tg.pos.median && tg.pos.median < tg.pos.high, "in order on the track");
    a.ok(tg.pos.low > 0 && tg.pos.high < 100);
    a.eq(tg.upsideText, "+0.9%", "345.6313 / 342.56 - 1"); a.eq(tg.cls, "up");
    a.eq([tg.lowText, tg.meanText, tg.medianText, tg.highText].join(","), "250.00,345.63,355.00,425.00");
    a.ok(tg.aria.startsWith("Analyst price targets (39 analysts): low 250.00, mean 345.63, median 355.00, high 425.00; price 342.56, +0.9% to the mean"), tg.aria);
    const above = targetModel(AAPL_MODS.financialData, 500, 2);
    a.ok(above.pos.price > above.pos.high && above.pos.price < 100, "a price above every target stays on the track");
    a.eq(above.cls, "down");
    a.eq(targetModel({ targetLowPrice: 1 }, 5), null);
    a.eq(targetModel(AAPL_MODS.financialData, null).price, null);
    a.eq(recWord("strong_buy"), "Strong buy"); a.eq(recWord("none"), null);
    const ups = upgradesList(AAPL_MODS, NOW, "America/New_York");
    a.eq(UPGRADES_SHOWN, 5); a.eq(ups.length, 5);
    a.eq(ups.map(u => u.firm).join(","), "China Renaissance,Bernstein,JP Morgan,UBS,Argus Research", "newest first, whatever Yahoo's order");
    a.eq([ups[0].date, ups[0].action, ups[0].cls, ups[0].grade, ups[0].pt].join("|"), "Nov 11|Upgrade|up|Hold → Buy|PT 425");
    a.eq([ups[1].action, ups[1].cls, ups[1].grade, ups[1].pt].join("|"), "Maintained||Buy|PT 370 → 380");
    a.ok(ups[1].tip.endsWith("raises the price target: 370 → 380"), ups[1].tip);
    const odd = upgradesList({ upgradeDowngradeHistory: { history: [
      { epochGradeDate: 1700000000, firm: "<img src=x onerror=alert(1)>", action: "down", fromGrade: "Buy", toGrade: "Sell", currentPriceTarget: 12.5 },
      { epochGradeDate: 1700000100, firm: "", action: "init", toGrade: "Buy" }, { firm: "no date" }] } }, NOW);
    a.eq(odd.length, 2);
    a.eq([odd[0].firm, odd[0].action, odd[0].date].join("|"), "Unknown firm|Initiated|Nov 14, 2023", "another year shows its year");
    a.eq([odd[1].firm, odd[1].cls, odd[1].grade, odd[1].pt].join("|"), "<img src=x onerror=alert(1)>|down|Buy → Sell|PT 12.50",
         "a firm's name is kept as plain text (the tab writes it with textContent)");
  });

  t.test("item 15: the whole tab's model per status, and the tab writes network text only as text", a => {
    const parsed = parseTimeseries(AAPL_TS);
    const ok = finModel({ sym: "aapl", name: "Apple Inc.", kind: "equity", period: "annual", ts: { status: "ok", parsed },
                          summary: { status: "ok", mods: AAPL_MODS }, figures: FIG, now: NOW });
    a.eq(ok.title, "AAPL · Apple Inc."); a.eq(ok.period, "annual");
    a.eq(ok.sub, "Fiscal years, as reported · USD · year ends Sep");
    a.eq(ok.charts.map(c => c.id).join(","), "revenue,netIncome,eps,fcf");
    a.ok(ok.charts.every(c => c.bars.length === 4));
    a.eq(ok.pe.last.text, "38.15");
    a.eq(ok.earnings.rows.length, 4); a.eq(ok.earnings.note, "");
    a.eq(ok.earnings.next[0].value, "Jan 28, 2027 · in 68d (est.)");
    a.eq(ok.analysts.rating, "Buy (2.20) · 39 analysts");
    a.eq(ok.analysts.trend.length, 4); a.eq(ok.analysts.upgrades.length, 5); a.eq(ok.analysts.target.upsideText, "+0.9%");
    a.eq(ok.notes.length, 0); a.eq(ok.loading, "");
    const q = finModel({ sym: "AAPL", period: "bogus", ts: { status: "ok", parsed }, summary: { status: "ok", mods: AAPL_MODS }, figures: FIG, now: NOW });
    a.eq(q.period, "quarterly"); a.ok(q.charts.every(c => c.bars.length === 5)); a.eq(q.sub, "Quarters, as reported · USD · year ends Sep");
    const pend = finModel({ sym: "MSFT", ts: { status: "pending" }, summary: { status: "pending" }, figures: {}, now: NOW });
    a.eq(pend.loading, "Loading…"); a.eq(pend.charts.length, 0); a.eq(pend.pe, null);
    a.eq(pend.earnings.note, "Loading…"); a.eq(pend.analysts.note, "Loading…");
    const crumbless = finModel({ sym: "AAPL", ts: { status: "ok", parsed }, summary: { status: "failed", mods: null }, figures: { ...FIG, rating: null }, now: NOW });
    a.ok(crumbless.charts.length === 4 && crumbless.pe, "the statements need no crumb");
    a.ok(crumbless.earnings.note.startsWith("Unavailable right now") && crumbless.analysts.note.startsWith("Unavailable right now"));
    a.eq(crumbless.earnings.next[0].value, "Jan 28, 2027 · in 68d (est.)", "the quote's date still shows");
    a.eq(crumbless.analysts.rating, null);
    const failed = finModel({ sym: "AAPL", ts: { status: "failed" }, summary: { status: "ok", mods: AAPL_MODS }, figures: FIG, now: NOW });
    a.eq(failed.notes[0], "Financial statements unavailable right now; tries again in a minute."); a.eq(failed.charts.length, 0);
    a.eq(finModel({ sym: "ZZZ", ts: { status: "nodata" }, summary: { status: "ok", mods: {} }, figures: {}, now: NOW }).notes[0],
         "Yahoo has no financial statements for ZZZ.");
    a.eq(finModel({ sym: "ZZZ", ts: { status: "nodata" }, summary: { status: "ok", mods: {} }, figures: {}, now: NOW }).analysts.note,
         "No analyst coverage in Yahoo's data.");
    // static checks of js/financials.js: no markup from strings, one request per symbol on its own channel
    a.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(TAB_SRC.replace(/\/\*[\s\S]*?\*\//g, "")), "no HTML sinks in financials.js");
    a.eq((TAB_SRC.match(/fetchTimeseries\(/g) || []).length, 1);
    a.ok(/channel: "fundamentals"/.test(TAB_SRC));
    a.ok(/registerSidebarTab\(\{\s*id: "financials"[^}]*order: 30/.test(TAB_SRC), "the sidebar tab, order 30");
    a.eq(FIN_PERIODS.map(p => p.keep).join(","), "5,4");
  });
}
