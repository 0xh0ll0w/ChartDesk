/* Item 23: js/insights-model.js (technical outlook, auto levels, analyst targets) and the chart's
   level lines (chart.js levelLineOptions / withLevels / setLevels on the fake library). The
   fixtures are the server's reduced /api/insights answers as they came on 2026-11-22. */
import { parseInsights, outlookModel, chartLevels, insightsWanted, insightsDue, direction, valuationText, arrowSvg,
         INSIGHTS_MAX_AGE, RETRY_MS, SETTLE_MS, INSIGHT_KINDS, DISCLAIMER, LEVEL_TIPS, TERMS } from "../js/insights-model.js";
import { insightsReq } from "../js/api-routes.js";
import { createChartView, levelLineOptions, withLevels, IND_DEFS } from "../js/chart.js";
import { IND_SPEC, defaultDoc, normalizeDoc, stateFromDoc } from "../js/userdata.js";
import { fakeLwc, frames, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";

const TC = "Trading Central", ARGUS = "Argus Research";
/** The server's /api/insights answers (server/api.py reduce_insights), live 2026-11-22. */
export const INS = {
  AAPL: { symbol: "AAPL", instrumentInfo: {
    technicalEvents: { provider: TC, shortTerm: "down", midTerm: "down", longTerm: "NONE" },
    keyTechnicals: { provider: TC, support: 255.65, resistance: 342.89, stopLoss: 318.072225 },
    valuation: { provider: TC, description: "Overvalued", discount: "8%", relativeValue: "Premium" },
    recommendation: { provider: ARGUS, targetPrice: 400.0, rating: "BUY" } }, companySnapshot: { sectorInfo: "Technology" } },
  SPY: { symbol: "SPY", instrumentInfo: {
    technicalEvents: { provider: TC, shortTerm: "down", midTerm: "down", longTerm: "down" },
    keyTechnicals: { provider: TC, support: 682.115, resistance: 771.33, stopLoss: 660.150457 },
    valuation: { provider: TC, description: null, discount: null, relativeValue: null },
    recommendation: null }, companySnapshot: null },
  MSFT: { symbol: "MSFT", instrumentInfo: {
    technicalEvents: { provider: TC, shortTerm: "down", midTerm: "down", longTerm: "up" },
    keyTechnicals: { provider: TC, support: 392.17, resistance: 506.78, stopLoss: 444.620619 },
    valuation: { provider: TC, description: "Near Fair Value", discount: "14%", relativeValue: null },
    recommendation: { provider: ARGUS, targetPrice: 620.0, rating: "BUY" } }, companySnapshot: null },
  "BRK-B": { symbol: "BRK-B", instrumentInfo: {
    technicalEvents: { provider: TC, shortTerm: "down", midTerm: "down", longTerm: "up" },
    keyTechnicals: { provider: TC, support: 503.9599, resistance: 588.24, stopLoss: 549.636721 },
    valuation: { provider: TC, description: "Overvalued", discount: "14%", relativeValue: "Premium" },
    recommendation: { provider: ARGUS, targetPrice: null, rating: "HOLD" } }, companySnapshot: null },
  // BTC-USD, ^GSPC, GC=F, EURUSD=X and an unknown symbol (ZZQXW) all answered this
  EMPTY: { symbol: "BTC-USD", instrumentInfo: { technicalEvents: null, keyTechnicals: null, valuation: null, recommendation: null }, companySnapshot: null },
};
/** AAPL's quoteSummary financialData targets (as tests/keystats.test.js FIX.AAPL). */
export const AAPL_FD = { financialData: { currentPrice: 345.74, targetHighPrice: 425, targetLowPrice: 250, targetMeanPrice: 345.6313, numberOfAnalystOpinions: 39 } };

export default function(t){
  t.test("item 23: parseInsights reads the live answers: AAPL's three terms (NONE is neutral), levels, valuation, Argus; SPY without valuation or rating; an empty answer is no insights", a => {
    const p = parseInsights(INS.AAPL);
    a.eq(JSON.stringify(p.outlook), JSON.stringify({ provider: TC, terms: [{ id: "short", dir: "down" }, { id: "mid", dir: "down" }, { id: "long", dir: "neutral" }] }));
    a.eq(JSON.stringify(p.levels), JSON.stringify({ provider: TC, support: 255.65, resistance: 342.89, stopLoss: 318.072225 }));
    a.eq(JSON.stringify(p.valuation), JSON.stringify({ provider: TC, description: "Overvalued", discount: "8%", relative: "Premium" }));
    a.eq(JSON.stringify(p.rating), JSON.stringify({ provider: ARGUS, rating: "BUY", target: 400 }));
    const s = parseInsights(INS.SPY);
    a.eq(s.outlook.terms.map(x => x.dir).join(), "down,down,down");
    a.eq(s.valuation, null, "an all-null valuation object is none"); a.eq(s.rating, null);
    a.eq(s.levels.support, 682.115);
    a.eq(parseInsights(INS.EMPTY), null, "BTC-USD / ^GSPC / GC=F / EURUSD=X / an unknown symbol: no insights");
    for(const bad of [null, undefined, {}, [], "x", { instrumentInfo: null }, { instrumentInfo: [] }, { instrumentInfo: {} }])
      a.eq(parseInsights(bad), null, "nothing usable in " + JSON.stringify(bad));
    // a term without a value beside others: neutral; none at all: no outlook
    const one = parseInsights({ instrumentInfo: { technicalEvents: { provider: TC, shortTerm: "up", midTerm: null } } });
    a.eq(one.outlook.terms.map(x => x.dir).join(), "up,neutral,neutral");
    a.eq(parseInsights({ instrumentInfo: { technicalEvents: { provider: TC, shortTerm: null, midTerm: "", longTerm: undefined } } }), null);
    // levels: only positive finite numbers; a lone stop loss still counts
    const lv = parseInsights({ instrumentInfo: { keyTechnicals: { support: 0, resistance: "12", stopLoss: 9.5 } } });
    a.eq(JSON.stringify(lv.levels), JSON.stringify({ provider: null, support: null, resistance: null, stopLoss: 9.5 }));
    a.eq(parseInsights({ instrumentInfo: { keyTechnicals: { support: -1, resistance: NaN, stopLoss: null } } }), null);
    // a rating without a target (BRK-B), a target without a rating
    a.eq(JSON.stringify(parseInsights(INS["BRK-B"]).rating), JSON.stringify({ provider: ARGUS, rating: "HOLD", target: null }));
    a.eq(parseInsights({ instrumentInfo: { recommendation: { targetPrice: 0, rating: " " } } }), null);
    // directions: Yahoo's words now and its older Bullish / Bearish
    for(const [v, d] of [["up", "up"], ["UP", "up"], ["Bullish", "up"], ["down", "down"], ["Bearish", "down"], ["NONE", "neutral"],
                         ["neutral", "neutral"], ["sideways", "neutral"], ["", null], [null, null], [undefined, null], [3, null]])
      a.eq(direction(v), d, "direction " + JSON.stringify(v));
  });

  t.test("item 23: the Details badge group: AAPL's three badges and 'Overvalued, 8% premium', the levels and Argus's rating, the providers named and the disclaimer; SPY's levels without valuation; nothing for no insights", a => {
    const m = outlookModel(parseInsights(INS.AAPL), 2);
    a.eq(m.badges.length, 3, "three outlook badges");
    a.eq(m.badges.map(b => `${b.label}:${b.dir}`).join(), "Short:down,Mid:down,Long:neutral");
    a.eq(m.badges[0].sr, " term outlook: down"); a.eq(m.badges[2].sr, " term outlook: neutral");
    a.eq(m.badges[0].tip, "Short term outlook: down · Trading Central");
    a.eq(m.badges[2].tip, "Long term outlook: neutral (no clear signal) · Trading Central");
    a.eq(m.rows.map(r => `${r.label}=${r.value}`).join("|"),
         "Valuation=Overvalued, 8% premium|Support=255.65|Resistance=342.89|Stop loss=318.07|Argus Research=Buy · target 400.00");
    a.eq(m.rows[0].tip, "Trading Central: Overvalued, 8%, Premium");
    a.ok(m.rows[1].tip.includes("Auto levels"), "the level rows say where the chart line is");
    a.eq(m.source, "Source: Trading Central, Argus Research."); a.eq(m.note, "Third-party opinion, not advice."); a.eq(DISCLAIMER, m.note);
    // the symbol's own precision (format.js pricePrec): EURUSD-like 4 decimals
    a.eq(outlookModel(parseInsights(INS.AAPL), 4).rows[1].value, "255.6500");
    const s = outlookModel(parseInsights(INS.SPY), 2);
    a.eq(s.badges.map(b => b.dir).join(), "down,down,down");
    a.eq(s.rows.map(r => r.id).join(), "support,resistance,stop", "no valuation, no rating"); a.eq(s.source, "Source: Trading Central.");
    a.eq(outlookModel(null, 2), null, "no insights: nothing at all");
    // MSFT: "Near Fair Value" with a figure but no premium / discount; BRK-B: Hold without a target
    a.eq(outlookModel(parseInsights(INS.MSFT), 2).rows[0].value, "Near fair value");
    a.eq(outlookModel(parseInsights(INS.MSFT), 2).rows[0].tip, "Trading Central: Near Fair Value, 14%");
    a.eq(outlookModel(parseInsights(INS["BRK-B"]), 2).rows.find(r => r.id === "rating").value, "Hold");
    a.eq(valuationText({ description: "Undervalued", discount: "12%", relative: "Discount" }), "Undervalued, 12% discount");
    a.eq(valuationText({ description: "OVERVALUED", discount: null, relative: "Premium" }), "Overvalued", "no figure: no premium words");
    a.eq(parseInsights({ instrumentInfo: { valuation: { description: "Overvalued", discount: 8, relativeValue: "Premium" } } }).valuation.discount, "8%", "a number as a percent");
    a.eq(parseInsights({ instrumentInfo: { valuation: { description: "Overvalued", discount: "<b>8</b>", relativeValue: "Premium" } } }).valuation.discount, null, "not a percent: left out");
    // a rating alone names its provider only
    const r = outlookModel(parseInsights({ instrumentInfo: { recommendation: { provider: ARGUS, rating: "STRONG_BUY", targetPrice: 12.5 } } }), 2);
    a.eq(r.badges.length, 0); a.eq(r.rows.map(x => `${x.label}=${x.value}`).join(), "Argus Research=Strong buy · target 12.50"); a.eq(r.source, "Source: Argus Research.");
    // the arrows are constant markup, one per direction
    a.ok(arrowSvg("up") !== arrowSvg("down") && arrowSvg("neutral") === arrowSvg("whatever"));
    for(const d of ["up", "down", "neutral"]) a.ok(/^<svg [^>]*aria-hidden="true"/.test(arrowSvg(d)) && !/[{}]/.test(arrowSvg(d)));
    a.eq(TERMS.map(x => x.key).join(), "shortTerm,midTerm,longTerm", "the server's field names (server/api.py INSIGHT_FIELDS)");
  });

  t.test("item 23: chartLevels: Auto levels from the insights, Analyst targets from financialData, each only while its toggle is on; missing figures left out", a => {
    const p = parseInsights(INS.AAPL);
    a.eq(chartLevels({ insights: p, summary: AAPL_FD }).length, 0, "both off: no line");
    const lv = chartLevels({ insights: p, summary: AAPL_FD, levelsOn: true });
    a.eq(lv.map(l => `${l.title}@${l.price}/${l.group}`).join("|"), "Support@255.65/levels|Resistance@342.89/levels|Stop loss@318.072225/levels");
    const tg = chartLevels({ insights: p, summary: AAPL_FD, targetsOn: true });
    a.eq(tg.map(l => `${l.title}@${l.price}/${l.group}`).join("|"), "Target low@250/targets|Target mean@345.6313/targets|Target high@425/targets");
    a.eq(chartLevels({ insights: p, summary: AAPL_FD, levelsOn: true, targetsOn: true }).map(l => l.key).join(), "support,resistance,stop,tlow,tmean,thigh");
    a.eq(chartLevels({ insights: null, summary: null, levelsOn: true, targetsOn: true }).length, 0, "nothing held: nothing drawn");
    a.eq(chartLevels({ summary: { financialData: { targetMeanPrice: 10, targetLowPrice: 0, targetHighPrice: null } }, targetsOn: true }).map(l => l.key).join(), "tmean");
    a.eq(chartLevels({ summary: { summaryDetail: {} }, targetsOn: true }).length, 0, "an ETF's summary: no targets");
    a.eq(chartLevels({ insights: parseInsights({ instrumentInfo: { keyTechnicals: { stopLoss: 5 } } }), levelsOn: true }).map(l => l.key).join(), "stop");
  });

  t.test("item 23: request rules: a stock, ETF or fund (never crypto, an index, futures, FX or a ratio) while Details is shown or Auto levels is on; due when none is held, RETRY_MS after a failure, 6 h after an answer, never while one is out", a => {
    a.eq(INSIGHT_KINDS.join(), "equity,etf,fund"); a.eq(SETTLE_MS, 400); a.eq(RETRY_MS, 60000); a.eq(INSIGHTS_MAX_AGE, 6 * 3600000, "the server's TTL_INSIGHTS");
    for(const kind of ["equity", "etf", "fund"]){
      a.ok(insightsWanted({ kind, detailsShown: true }), kind + " with Details"); a.ok(insightsWanted({ kind, levelsOn: true }), kind + " with Auto levels");
      a.ok(!insightsWanted({ kind }), kind + " with neither: not asked");
      a.ok(!insightsWanted({ kind, ratio: true, detailsShown: true, levelsOn: true }), "a ratio never");
    }
    for(const kind of ["crypto", "index", "future", "fx", "other", null, undefined])
      a.ok(!insightsWanted({ kind, detailsShown: true, levelsOn: true }), String(kind) + ": never asked (Yahoo answers it empty)");
    const now = 10 * 3600000;
    a.ok(insightsDue(null, now), "nothing held");
    a.ok(!insightsDue({ inflight: true, status: null }, now), "one out");
    a.ok(insightsDue({ status: null, tried: null, at: null }, now), "asked, never answered (aborted): due");
    a.ok(!insightsDue({ status: "failed", tried: now - RETRY_MS + 1 }, now)); a.ok(insightsDue({ status: "failed", tried: now - RETRY_MS }, now), "a failure: after a minute");
    for(const status of ["ok", "none"]){
      a.ok(!insightsDue({ status, at: now - INSIGHTS_MAX_AGE + 1, tried: now - INSIGHTS_MAX_AGE + 1 }, now), status + " within 6 h");
      a.ok(insightsDue({ status, at: now - INSIGHTS_MAX_AGE, tried: now - INSIGHTS_MAX_AGE }, now), status + " after 6 h");
    }
    a.eq(insightsReq("AAPL").api, "insights?symbol=AAPL"); a.eq(insightsReq("BRK-B").api, "insights?symbol=BRK-B");
    a.eq(insightsReq("^GSPC").api, "insights?symbol=%5EGSPC"); a.eq(insightsReq("AAPL").yahoo, null, "/api only");
    // the menu's two toggles say whose figures they are, and the disclaimer
    for(const k of ["levels", "targets"]) a.ok(LEVEL_TIPS[k].endsWith(DISCLAIMER), k + " tooltip");
  });

  t.test("item 23: Auto levels and Analyst targets are Indicators-menu toggles, off by default and saved in schema-2 indicators (an older document gets them off)", a => {
    for(const k of ["levels", "targets"]){
      const d = IND_DEFS.find(x => x.key === k);
      a.ok(d && d.kind === "levels", k + " is an indicator toggle of kind levels");
      a.ok(IND_SPEC.some(x => x[0] === k && x[4] === false), k + " off by default");
    }
    a.eq(IND_DEFS.find(x => x.key === "levels").name, "Auto levels"); a.eq(IND_DEFS.find(x => x.key === "targets").name, "Analyst targets");
    const fresh = stateFromDoc(defaultDoc());
    a.eq(fresh.ind.levels, false); a.eq(fresh.ind.targets, false);
    // a document written before item 23 (no entries): both added, off
    const old = defaultDoc(); old.indicators = old.indicators.filter(x => x.id !== "levels" && x.id !== "targets");
    const norm = normalizeDoc(old);
    a.ok(norm.indicators.some(x => x.id === "levels" && x.visible === false) && norm.indicators.some(x => x.id === "targets" && x.visible === false));
    // turned on, it is saved and read back
    const on = defaultDoc(); on.indicators.find(x => x.id === "levels").visible = true;
    a.eq(stateFromDoc(normalizeDoc(on)).ind.levels, true); a.eq(stateFromDoc(normalizeDoc(on)).ind.targets, false);
  });

  t.test("item 23: levelLineOptions: dashed (targets long-dashed) in the grey --level-line with the grey label colours, never the drawing colour; withLevels widens the auto-scale", a => {
    const LS = { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3 };
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS){
      const p = pal(th, sc), o = levelLineOptions({ price: 10, title: "Support", group: "levels" }, p, { LineStyle: LS });
      a.eq(o.lineStyle, LS.Dashed); a.eq(o.color, p.level); a.eq(o.axisLabelColor, p.levelLabel); a.eq(o.axisLabelTextColor, p.levelText);
      a.ok(o.color !== p.draw && o.axisLabelColor !== p.draw, `${th}/${sc}: not the drawing colour`);
      a.eq(o.title, "Support"); a.eq(o.price, 10); a.eq(o.axisLabelVisible, false, "item 38: its label is the axis primitive's"); a.eq(o.lineWidth, 1);
      a.eq(levelLineOptions({ price: 1, title: "Target low", group: "targets" }, p, { LineStyle: LS }).lineStyle, LS.LargeDashed);
    }
    const info = { priceRange: { minValue: 240, maxValue: 360 }, margins: { above: 5, below: 5 } };
    a.ok(withLevels(info, []) === info && withLevels(info, null) === info, "no level: the library's own answer");
    a.ok(withLevels(info, [250, 300]) === info, "levels inside the bars' range: unchanged");
    // fix round 1: levels outside the bars come in nearest first, each only while the bars keep 60 %
    // of the range (120 high: it may grow by 80 in all)
    a.eq(JSON.stringify(withLevels(info, [425, 250, 230])), JSON.stringify({ priceRange: { minValue: 230, maxValue: 425 }, margins: { above: 5, below: 5 } }),
         "230 (10 under) and 425 (65 over): 75 in all, taken in");
    a.eq(JSON.stringify(withLevels(info, [450, 230]).priceRange), JSON.stringify({ minValue: 230, maxValue: 360 }), "450 (90 over) would leave the bars 57 %: off screen");
    a.eq(JSON.stringify(withLevels(info, [440]).priceRange), JSON.stringify({ minValue: 240, maxValue: 440 }), "exactly 60 %: taken in");
    a.eq(JSON.stringify(withLevels(info, [430, 180, 390]).priceRange), JSON.stringify({ minValue: 240, maxValue: 430 }),
         "nearest first: 390 (30), then 180 (60 more) does not fit, 430 (40 more) does");
    a.eq(JSON.stringify(withLevels(info, [215, 255, 300]).priceRange), JSON.stringify({ minValue: 215, maxValue: 360 }), "inside the bars: no part in it");
    a.eq(withLevels(null, [425]), null, "no bars in view: null stays null");
    a.ok(withLevels(info, [NaN, 500]) === info, "NaN ignored, 500 too far: the library's own answer");
    a.eq(JSON.stringify(withLevels(info, [NaN, 410]).priceRange), JSON.stringify({ minValue: 240, maxValue: 410 }));
    // AAPL's six figures (Support 255.65, Stop loss 318.07, Resistance 342.89, Target low / mean / high 250 / 345.63 / 425)
    // over the ranges seen live on 2026-11-22
    const aapl = [255.65, 342.89, 318.072225, 250, 345.6313, 425];
    const rng = (lo, hi) => ({ priceRange: { minValue: lo, maxValue: hi } });
    a.eq(JSON.stringify(withLevels(rng(340, 347), aapl).priceRange), JSON.stringify({ minValue: 340, maxValue: 347 }), "5m bars around 345: the candles keep the pane");
    a.eq(JSON.stringify(withLevels(rng(305, 367), aapl).priceRange), JSON.stringify({ minValue: 305, maxValue: 367 }), "1h bars 305 .. 367: not squeezed to 250 .. 425");
    a.eq(JSON.stringify(withLevels(rng(243.42, 360.83), aapl).priceRange), JSON.stringify({ minValue: 243.42, maxValue: 425 }), "1Y daily bars: Target high 425 comes into view");
    a.eq(JSON.stringify(withLevels(rng(300, 340), aapl).priceRange), JSON.stringify({ minValue: 300, maxValue: 345.6313 }), "Resistance and Target mean just above the bars");
    for(const [lo, hi] of [[340, 347], [305, 367], [243.42, 360.83], [300, 340], [100, 101], [200, 240], [330, 350]]){
      const r = withLevels(rng(lo, hi), aapl).priceRange;
      a.ok((hi - lo) / (r.maxValue - r.minValue) >= 0.6 - 1e-9, `${lo}..${hi}: the bars keep at least 60 % of the height`);
    }
    // a flat range counts as 0.2 % of its price high (it may grow by 0.46 at 345)
    a.eq(JSON.stringify(withLevels(rng(345, 345), [345.3, 346]).priceRange), JSON.stringify({ minValue: 345, maxValue: 345.3 }));
  });

  t.test("item 23: the chart view's setLevels: drawn on that symbol's bars only, apart from the user's price lines, kept across a type swap, recoloured with the theme, in the auto-scale", a => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ symbol: "AAPL", meta: { symbol: "AAPL", chartPreviousClose: 99 } });
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf });
    const list = chartLevels({ insights: parseInsights(INS.AAPL), summary: AAPL_FD, levelsOn: true, targetsOn: true });
    v.setLevels("AAPL", list);                              // before the chart exists: kept for it
    v.setData({ prec: 2 }); raf.flush();
    const main = () => f.charts[0].series.find(s => !s.removed && s.kind === "Candlestick");
    const D = pal("dark");
    a.eq(v.levelInfo().map(l => `${l.title}@${l.price}`).join("|"),
         "Support@255.65|Resistance@342.89|Stop loss@318.072225|Target low@250|Target mean@345.6313|Target high@425");
    a.eq(main().lines.length, 6);
    a.ok(main().lines.every(l => l.options.color === D.level && l.options.axisLabelColor === D.levelLabel && l.options.axisLabelTextColor === D.levelText));
    a.eq(main().lines.map(l => l.options.lineStyle).join(), "2,2,2,3,3,3");
    // the auto-scale takes them in: the library's own range (the bars) widened to 240 .. 425
    const prov = main().options.autoscaleInfoProvider;
    a.eq(typeof prov, "function", "an autoscaleInfoProvider on the main series");
    a.eq(JSON.stringify(prov(() => ({ priceRange: { minValue: 240, maxValue: 400 } })).priceRange), JSON.stringify({ minValue: 240, maxValue: 425 }));
    a.eq(JSON.stringify(prov(() => ({ priceRange: { minValue: 300, maxValue: 400 } })).priceRange), JSON.stringify({ minValue: 300, maxValue: 425 }),
         "fix round 1: only what leaves the bars 60 % (425 yes, then 255.65 / 250 no)");
    // the user's own horizontal lines are another list: neither touches the other
    v.setPriceLines([300]);
    // item 37: the user's line is the drawing overlay's (js/drawings.js), not a price line; only its axis label is the view's
    a.eq(main().lines.length, 6, "the user's line is no price line of the library"); a.eq(v.levelInfo().length, 6);
    a.eq(JSON.stringify(v.linePriceInfo()), JSON.stringify([{ price: 300, color: null }]), "the user's line: its axis label, in the drawing colour");
    v.setPriceLines([]);
    a.eq(main().lines.length, 6, "removing the user's lines leaves the levels"); a.eq(v.linePriceInfo().length, 0);
    // the same list again: nothing redrawn
    const before = main().lines.slice();
    v.setLevels("aapl", list.map(x => ({ ...x })));
    a.ok(main().lines.every((l, i) => l === before[i]), "the same levels: not set again");
    // a type swap moves them to the new series; a theme recolours them in place
    m.type = "line"; v.setType("line"); raf.flush();
    const ln = () => f.charts[0].series.find(s => !s.removed && s.kind === "Line" && s.lines.length);
    a.eq(ln().lines.length, 6, "moved to the new main series");
    a.eq(typeof f.charts[0].series.find(s => !s.removed && s.kind === "Line").options.autoscaleInfoProvider, "function");
    m.theme = "light"; v.applyTheme();
    const L = pal("light");
    a.ok(ln().lines.every(l => l.options.color === L.level && l.options.axisLabelColor === L.levelLabel && l.options.axisLabelTextColor === L.levelText), "recoloured");
    // another symbol's bars: AAPL's levels are not drawn on them; its own (none) are
    m.type = "candles"; v.setType("candles"); m.theme = "dark"; v.applyTheme(); raf.flush();
    m.symbol = "BTC-USD"; m.meta = { symbol: "BTC-USD", chartPreviousClose: 99 }; v.setData({ prec: 2 }); raf.flush();
    a.eq(v.levelInfo().length, 0, "AAPL's levels never on BTC-USD's bars");
    a.eq(prov(() => ({ priceRange: { minValue: 300, maxValue: 400 } })).priceRange.maxValue, 400, "nor in its auto-scale");
    v.setLevels("BTC-USD", []);
    a.eq(main().lines.length, 0);
    // back on AAPL's bars with AAPL's levels handed in again
    m.symbol = "AAPL"; m.meta = { symbol: "AAPL", chartPreviousClose: 99 }; v.setLevels("AAPL", list.slice(0, 3)); v.setData({ prec: 2 }); raf.flush();
    a.eq(v.levelInfo().map(l => l.title).join(), "Support,Resistance,Stop loss");
    v.setLevels("AAPL", null);
    a.eq(v.levelInfo().length, 0, "null: none");
  });
}
