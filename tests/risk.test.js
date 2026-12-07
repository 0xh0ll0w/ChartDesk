/* Item 35: the position-size maths and the position drawing's model (js/risk-model.js), the settings
   it is sized with (prefs.js) and the stored form (drawing-store.js). Expected values worked by hand. */
import { sizingUnit, floorTo, roundTo, sideOf, sizeErrors, sizePosition, atrStop, mirrorLevels, levelsOk, moveLevel, defaultLevels,
         cleanPosition, boxSpan, boxWidth, ratioText, pctWords, qtyText, qtyWords, amountText, positionLabels, stackLabels, hitLevel,
         snapLevel, FUTURE_POINT, ATR_N, DEFAULT_RR, posNum } from "../js/risk-model.js";
import { migrateDrawings } from "../js/drawing-store.js";
import { normPrefs, PREF_DEFAULTS, changedPrefs } from "../js/prefs.js";
import { defaultDoc, normalizeDoc } from "../js/userdata.js";
import { track } from "../js/indicators.js";
import { pal } from "./css-tokens.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";
import { parseColor } from "../js/color.js";

const group = (v, d) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const STK = sizingUnit("AAPL", { type: "EQUITY", currency: "USD" });
const ACC = { account: 50000, riskMode: "pct", risk: 1, unit: STK };
const J = JSON.stringify;

export default function(t){
  t.test("item 35 Accept: entry 100, stop 95, account 50,000, risk 1% -> 100 shares, $500 at risk; target 115 -> 3.0", a => {
    const f = sizePosition({ ...ACC, entry: 100, stop: 95 });
    a.eq(f.side, "long"); a.eq(f.qty, 100); a.eq(f.risk, 500); a.eq(f.budget, 500); a.eq(f.perUnit, 5);
    a.eq(f.value, 10000); a.eq(f.valuePct, 20); a.eq(f.riskPct, 1); a.eq(f.stopPct, -5);
    a.eq(f.rr, null); a.eq(f.breakEven, null); a.eq(f.reward, null); a.eq(f.targetPct, null, "no target: none of its figures");
    a.eq(f.maxQty, 500); a.eq(f.over, false); a.eq(f.tooSmall, false); a.eq(J(f.errors), "{}");
    const g = sizePosition({ ...ACC, entry: 100, stop: 95, target: 115 });
    a.eq(ratioText(g.rr), "3.0"); a.eq(g.rr, 3); a.eq(g.breakEven, 25, "one win in four pays for three losses"); a.eq(g.reward, 1500); a.eq(g.targetPct, 15);
    // the drawing's words are the same figures
    const d = { type: "position", side: "long", entry: 100, stop: 95, target: 115 };
    const l = positionLabels(d, g, { unit: STK, dec: 2, fmt: group });
    a.eq(l.entry, "Long 100.00 · R:R 3.0 · 100 sh · risk $500.00");
    a.eq(l.target, "Target 115.00 (+15.00%) · +$1,500.00"); a.eq(l.stop, "Stop 95.00 (-5.00%) · -$500.00");
    // the privacy eye: nothing that tells the account
    const p = positionLabels(d, g, { unit: STK, dec: 2, fmt: group, priv: true });
    a.eq(J(p), J({ target: "Target 115.00 (+15.00%)", entry: "Long 100.00 · R:R 3.0", stop: "Stop 95.00 (-5.00%)" }));
    // without an account: the ratio and the distances only
    const n = sizePosition({ ...ACC, account: null, entry: 100, stop: 95, target: 115 });
    a.eq(n.qty, null); a.eq(n.rr, 3); a.eq(n.breakEven, 25);
    a.eq(positionLabels(d, n, { unit: STK, dec: 2 }).entry, "Long 100.00 · R:R 3.0");
  });

  t.test("item 35: a short, an amount instead of a percentage, whole shares rounded down, the account's limit", a => {
    const s = sizePosition({ ...ACC, entry: 100, stop: 104, target: 90 });
    a.eq(s.side, "short"); a.eq(s.qty, 125); a.eq(s.risk, 500); a.eq(s.rr, 2.5); a.eq(s.stopPct, 4); a.eq(s.targetPct, -10); a.eq(s.reward, 1250);
    a.near(s.breakEven, 100 / 3.5, 1e-12);
    const u = sizePosition({ ...ACC, riskMode: "usd", risk: 300, entry: 100, stop: 95 });
    a.eq(u.qty, 60); a.eq(u.risk, 300); a.eq(u.riskPct, 0.6);
    a.eq(sizePosition({ ...ACC, account: null, riskMode: "usd", risk: 300, entry: 100, stop: 95 }).qty, 60, "an amount needs no account");
    a.eq(sizePosition({ ...ACC, account: null, riskMode: "usd", risk: 300, entry: 100, stop: 95 }).valuePct, null);
    const r = sizePosition({ ...ACC, entry: 100, stop: 93 });                 // 500 / 7 = 71.43
    a.eq(r.qty, 71); a.eq(r.risk, 497, "never more than the budget"); a.ok(r.risk <= r.budget);
    // floating point: 500 / 0.1 (10.1 - 10) is 5,000, not 4,999
    a.eq(sizePosition({ ...ACC, account: 5e6, entry: 10.1, stop: 10 }).qty, 500000);
    a.eq(floorTo(4.999999999999, 0), 5); a.eq(floorTo(4.9999, 0), 4); a.eq(floorTo(0.0688889, 6), 0.068888); a.eq(floorTo(NaN), null);
    // a tight stop: more than the account
    const o = sizePosition({ ...ACC, entry: 100, stop: 99.9 });
    a.eq(o.qty, 5000); a.eq(o.value, 500000); a.eq(o.valuePct, 1000); a.eq(o.over, true); a.eq(o.maxQty, 500); a.near(o.maxRisk, 50, 1e-9);
    a.eq(sizePosition({ ...ACC, entry: 100, stop: 99 }).over, false, "exactly the account is not over it");
    // too small a risk for one share
    const z = sizePosition({ ...ACC, account: 1000, entry: 400, stop: 380 });
    a.eq(z.qty, 0); a.eq(z.tooSmall, true); a.eq(z.perUnit, 20); a.eq(z.risk, 0);
    a.eq(positionLabels({ side: "long", entry: 400, stop: 380, target: 440 }, sizePosition({ ...ACC, account: 1000, entry: 400, stop: 380, target: 440 }), { unit: STK, dec: 2 }).entry,
         "Long 400.00 · R:R 2.0 · risk under 1 share");
  });

  t.test("item 35: what is wrong with the numbers; what can be worked out without the rest", a => {
    a.eq(J(sizeErrors({})), "{}", "empty fields are no error");
    a.eq(sizeErrors({ account: NaN }).account, "Enter an amount."); a.eq(sizeErrors({ account: 0 }).account, "Enter an amount above zero.");
    a.eq(sizeErrors({ riskMode: "pct", risk: 101 }).risk, "At most 100%."); a.eq(sizeErrors({ riskMode: "pct", risk: 100 }).risk, undefined);
    a.eq(sizeErrors({ riskMode: "usd", risk: 600, account: 500 }).risk, "More than the account size."); a.eq(sizeErrors({ riskMode: "usd", risk: 600 }).risk, undefined);
    a.eq(sizeErrors({ risk: -1 }).risk, "Enter a risk above zero."); a.eq(sizeErrors({ risk: NaN, riskMode: "pct" }).risk, "Enter a percentage.");
    a.eq(sizeErrors({ entry: NaN }).entry, "Enter a price."); a.eq(sizeErrors({ entry: -2 }).entry, "Enter a price above zero.");
    a.eq(sizeErrors({ entry: 100, stop: 100 }).stop, "The stop is the entry price.");
    a.ok(/above it/.test(sizeErrors({ entry: 100, stop: 95, target: 90 }).target)); a.ok(/below it/.test(sizeErrors({ entry: 100, stop: 105, target: 110 }).target));
    a.ok(sizeErrors({ entry: 100, stop: 95, target: 100 }).target, "a target at the entry");
    a.eq(sizeErrors({ entry: 100, stop: 95, target: 100.01 }).target, undefined);
    a.eq(sideOf(100, 95), "long"); a.eq(sideOf(100, 105), "short"); a.eq(sideOf(100, 100), null); a.eq(sideOf(100, null), null);
    const f = sizePosition({ ...ACC, entry: 100, stop: 100 }); a.eq(f.qty, null); a.eq(f.stopPct, null, "no division by zero"); a.eq(f.side, null);
    a.eq(sizePosition({ ...ACC, entry: 100, stop: 95, target: 90 }).rr, null, "a target on the stop's side: no ratio"); a.eq(sizePosition({ ...ACC, entry: 100, stop: 95, target: 90 }).qty, 100, "the size is still right");
    a.eq(sizePosition({ ...ACC, risk: 101, entry: 100, stop: 95 }).qty, null); a.eq(sizePosition({ ...ACC, risk: null, entry: 100, stop: 95 }).qty, null);
    a.eq(sizePosition({}).qty, null);
  });

  t.test("item 35: how each kind of instrument is counted", a => {
    a.eq(J([STK.one, STK.many, STK.dec, STK.mult, STK.tradable, STK.margined, STK.currency]), J(["share", "shares", 0, 1, true, false, "USD"]));
    a.eq(sizingUnit("SPY", { type: "ETF" }).kind, "share"); a.eq(sizingUnit("BRK-B", { type: "EQUITY" }).kind, "share");
    const btc = sizingUnit("BTC-USD", { type: "CRYPTOCURRENCY", price: 60000 });
    a.eq(btc.one, "BTC"); a.eq(btc.dec, 6); a.eq(sizingUnit("DOGE-USD", { type: "CRYPTOCURRENCY", price: 0.15 }).dec, 1); a.eq(sizingUnit("SHIB-USD", { type: "CRYPTOCURRENCY", price: 0.00001 }).dec, 0);
    const c = sizePosition({ ...ACC, unit: btc, entry: 60000, stop: 54000 });   // 500 / 6,000 = 0.083333
    a.eq(c.qty, 0.083333); a.ok(c.risk <= 500 && c.risk > 499.99); a.eq(qtyWords(c.qty, btc, group), "0.083333 BTC"); a.eq(qtyWords(0.25, btc, group), "0.25 BTC");
    const gc = sizingUnit("GC=F", { type: "FUTURE", currency: "USD" });
    a.eq(gc.mult, 100); a.eq(gc.known, true); a.eq(gc.margined, true);
    const g = sizePosition({ account: 500000, riskMode: "pct", risk: 1, unit: gc, entry: 3500, stop: 3480 });   // 5,000 / (20 x 100) = 2.5
    a.eq(g.qty, 2); a.eq(g.risk, 4000); a.eq(g.value, 700000); a.eq(g.over, false, "notional: no such warning"); a.eq(g.maxQty, null); a.eq(qtyWords(1, gc, group, { short: true }), "1 contract"); a.eq(qtyWords(2, gc, group, { short: true }), "2 contracts");
    a.eq(sizingUnit("CL=F", { type: "FUTURE" }).mult, 1000); a.eq(sizingUnit("ES=F", { type: "FUTURE" }).mult, 50); a.eq(sizingUnit("ZC=F", { type: "FUTURE", currency: "USX" }).currency, "USD", "cents: the point value is in dollars");
    a.eq(J([sizingUnit("QQ=F", { type: "FUTURE" }).mult, sizingUnit("QQ=F", { type: "FUTURE" }).known]), "[1,false]");
    for(const [s, v] of Object.entries(FUTURE_POINT)) a.ok(/^[A-Z0-9]+=F$/.test(s) && v > 0, s);
    const eur = sizingUnit("EURUSD=X", { type: "CURRENCY", currency: "USD" });
    a.eq(eur.one, "EUR"); a.eq(sizingUnit("JPY=X", { type: "CURRENCY", currency: "JPY" }).one, "USD"); a.eq(sizingUnit("JPY=X", { type: "CURRENCY", currency: "JPY" }).currency, "JPY");
    a.eq(sizePosition({ ...ACC, unit: eur, entry: 1.1, stop: 1.09 }).qty, 50000, "500 / 0.01"); a.eq(qtyWords(50000, eur, group), "50,000 EUR");
    a.eq(sizingUnit("^GSPC", { type: "INDEX" }).tradable, false); a.eq(sizingUnit("^TNX", { type: "INDEX" }).kind, "index"); a.eq(sizingUnit("AAPL/SPY", { type: "RATIO" }).kind, "ratio");
    a.eq(sizingUnit("AAPL", {}).kind, "share", "not known yet: shares");
    // fix round 2: one of each, in the calculator's words and in the drawing's label
    const words = (u, q) => [qtyWords(q, u, group), qtyWords(q, u, group, { short: true })].join(" / ");
    const idx = sizingUnit("^GSPC", { type: "INDEX" }), ratio = sizingUnit("AAPL/SPY"), fx = sizingUnit("QQQQ=X", { type: "CURRENCY" });
    a.eq(words(idx, 1), "1 unit / 1 unit"); a.eq(words(idx, 2), "2 units / 2 units"); a.eq(words(idx, 0), "0 units / 0 units"); a.eq(words(ratio, 1), "1 unit / 1 unit"); a.eq(words(ratio, 3), "3 units / 3 units");
    const gt = sizePosition({ account: 500000, riskMode: "pct", risk: 1, unit: gc, entry: 3500, stop: 3480, target: 3560 }); a.eq([gt.reward, gt.rr].join(), "12000,3", "2 contracts x 60 x 100"); a.eq(sizeErrors({ riskMode: "usd", risk: NaN }).risk, "Enter an amount.");
    a.eq(words(gc, 1), "1 contract / 1 contract"); a.eq(words(gc, 2), "2 contracts / 2 contracts"); a.eq(words(STK, 1), "1 share / 1 sh"); a.eq(words(STK, 2), "2 shares / 2 sh");
    a.eq(words(btc, 1), "1 BTC / 1 BTC"); a.eq(words(eur, 1), "1 EUR / 1 EUR"); a.eq(words(eur, 2), "2 EUR / 2 EUR"); a.eq(words(fx, 1), "1 unit / 1 unit"); a.eq(words(fx, 2), "2 units / 2 units");
    // the checker's: ^GSPC, 1% of 40,074, an ATR stop
    const f1 = sizePosition({ account: 40074, riskMode: "pct", risk: 1, unit: idx, entry: 7179.35, stop: 6882.79, target: 7772.47 });
    a.eq(positionLabels({ side: "long", entry: 7179.35, stop: 6882.79, target: 7772.47 }, f1, { unit: idx, dec: 2, fmt: group }).entry, "Long 7,179.35 · R:R 2.0 · 1 unit · risk $296.56");
  });

  t.test("item 35: ATR stop, mirroring, and the levels a new drawing starts with", a => {
    a.eq(atrStop({ entry: 352.8, atr: 8.294, mult: 2, side: "long", dec: 2 }), 336.21); a.eq(atrStop({ entry: 352.8, atr: 8.294, mult: 2, side: "short", dec: 2 }), 369.39);
    a.eq(atrStop({ entry: 10, atr: 6, mult: 2 }), null, "under zero is no price"); a.eq(atrStop({ entry: 10, atr: null, mult: 2 }), null); a.eq(atrStop({ entry: 10, atr: 1, mult: NaN }), null);
    // the indicator code's own ATR 14 (Wilder): constant 2-point bars are an ATR of 2
    const bars = Array.from({ length: 20 }, (_, i) => ({ time: i, open: 100, high: 101, low: 99, close: 100 }));
    a.eq(track("atr", bars, { n: ATR_N }).vals[19], 2); a.eq(track("atr", bars.slice(0, 13), { n: ATR_N }).vals[12], null, "13 bars: none yet");
    a.eq(J(mirrorLevels({ entry: 100, stop: 95, target: 115 }, 2)), J({ stop: 105, target: 85 })); a.eq(J(mirrorLevels({ entry: 100, stop: 95, target: null }, 2)), J({ stop: 105, target: null }));
    a.eq(J(defaultLevels({ side: "long", entry: 100, atr: 2, mult: 2, dec: 2 })), J({ stop: 96, target: 108 })); a.eq(J(defaultLevels({ side: "short", entry: 100, atr: 2, mult: 2, dec: 2 })), J({ stop: 104, target: 92 }));
    a.eq(J(defaultLevels({ side: "long", entry: 100, atr: null, dec: 2 })), J({ stop: 98, target: 104 }), "no ATR: 2%"); a.eq(DEFAULT_RR, 2);
    for(const side of ["long", "short"]) for(const [entry, atr, dec] of [[0.5, 3, 4], [10, 9, 2], [0.0123, 0.5, 6], [3, 2, 2]]){
      const l = defaultLevels({ side, entry, atr, mult: 3, dec }); a.ok(levelsOk(side, entry, l.stop, l.target), `${side} ${entry}: ${J(l)}`); }
  });

  t.test("item 35: a dragged level: rounded, kept on its side of the entry, the entry takes the others with it", a => {
    const d = { side: "long", entry: 100, stop: 95, target: 115 }, s = { side: "short", entry: 100, stop: 105, target: 85 };
    a.eq(J(moveLevel(d, "stop", 92.3456, 2)), J({ stop: 92.35 })); a.eq(J(moveLevel(d, "target", 120.001, 2)), J({ target: 120 }));
    a.eq(J(moveLevel(d, "stop", 101, 2)), J({ stop: 99.99 }), "at most a tick under the entry"); a.eq(J(moveLevel(d, "target", 90, 2)), J({ target: 100.01 }));
    a.eq(J(moveLevel(d, "stop", -4, 2)), J({ stop: 0.01 }), "above zero");
    a.eq(J(moveLevel(s, "stop", 90, 2)), J({ stop: 100.01 })); a.eq(J(moveLevel(s, "target", 130, 2)), J({ target: 99.99 })); a.eq(J(moveLevel(s, "target", -1, 2)), J({ target: 0.01 }));
    a.eq(J(moveLevel(d, "entry", 110, 2)), J({ entry: 110, stop: 105, target: 125 })); a.eq(J(moveLevel(s, "entry", 90.5, 2)), J({ entry: 90.5, stop: 95.5, target: 75.5 }));
    a.eq(J(moveLevel(d, "entry", -50, 2)), J({ entry: 5.01, stop: 0.01, target: 20.01 }), "no level at or under zero");
    a.eq(moveLevel(d, "stop", NaN, 2), null); a.eq(moveLevel(d, "nothing", 5, 2), null); a.eq(moveLevel(null, "stop", 5), null); a.eq(moveLevel({ side: "long", entry: 0.01, stop: 0.005, target: 1 }, "stop", 0.001, 2), null, "no tick left under the entry");
    for(const [x, p] of [[d, "stop"], [d, "target"], [s, "stop"], [s, "target"], [d, "entry"], [s, "entry"]]) for(const v of [-10, 0, 50, 99.999, 100, 100.001, 300]){
      const n = { ...x, ...moveLevel(x, p, v, 2) }; a.ok(levelsOk(n.side, n.entry, n.stop, n.target), `${x.side} ${p} ${v}: ${J(n)}`); }
    a.eq(levelsOk("long", 100, 95, 115), true); a.eq(levelsOk("short", 100, 95, 115), false); a.eq(levelsOk("long", 100, 95, 100), false); a.eq(levelsOk("long", 100, 0, 115), false); a.eq(levelsOk("up", 100, 95, 115), false);
  });

  t.test("item 35: the stored drawing: kept by the store's migration, unusable ones dropped, the settings' defaults and limits", a => {
    const ok = { id: "d1", type: "position", side: "long", t: 3000, t1: 1000, t2: 5000, entry: 100, stop: 95, target: 115, tf: "all" };
    a.eq(J(migrateDrawings({ AAPL: [ok] }).store), J({ AAPL: [ok] })); a.eq(migrateDrawings({ AAPL: [ok] }).changed, false, "nothing to write back");
    a.eq(cleanPosition({ ...ok, t: undefined }).t, 1000, "no entry bar: the box's first edge");
    for(const bad of [{ side: "up" }, { t1: null }, { t2: "x" }, { stop: 101 }, { target: 99 }, { entry: 0 }, { stop: NaN }, { entry: "100" }]) a.eq(J(migrateDrawings({ AAPL: [{ ...ok, ...bad }] }).store), "{}", J(bad));
    a.eq(J(migrateDrawings({ AAPL: [{ ...ok, side: "short", stop: 105, target: 85 }] }).store.AAPL[0].side), '"short"');
    const doc = normalizeDoc({ ...defaultDoc(), drawings: { AAPL: [ok, { type: "position" }] } }); a.eq(J(doc.drawings), J({ AAPL: [ok] }), "a backup's broken one is left out");
    const D = normPrefs({});
    a.eq(J([D.sizeFrom, D.sizeAccount, D.sizeRiskMode, D.sizeRiskPct, D.sizeRiskUsd, D.sizeAtrMult]), J(["all", null, "pct", 1, null, 2]));
    const p = normPrefs({ sizeFrom: "a1", sizeAccount: 50000.5, sizeRiskMode: "usd", sizeRiskPct: 0.5, sizeRiskUsd: 250, sizeAtrMult: 1.5 });
    a.eq(J([p.sizeFrom, p.sizeAccount, p.sizeRiskMode, p.sizeRiskPct, p.sizeRiskUsd, p.sizeAtrMult]), J(["a1", 50000.5, "usd", 0.5, 250, 1.5]));
    const b = normPrefs({ sizeFrom: "<b>", sizeAccount: -5, sizeRiskMode: "x", sizeRiskPct: 101, sizeRiskUsd: "250", sizeAtrMult: 50 });
    a.eq(J([b.sizeFrom, b.sizeAccount, b.sizeRiskMode, b.sizeRiskPct, b.sizeRiskUsd, b.sizeAtrMult]), J(["all", null, "pct", 1, null, 2]));
    a.eq(changedPrefs({}, { sizeAccount: 5 }).join(), "sizeAccount"); a.eq(changedPrefs({}, { sizeAccount: null }).length, 0);
    for(const k of Object.keys(PREF_DEFAULTS).filter(x => x.startsWith("size"))) a.eq(J(defaultDoc().settings[k]), J(PREF_DEFAULTS[k]), k);
    a.eq(posNum(0, 7), 7); a.eq(posNum(5, 7), 5); a.eq(posNum("5", 7), 7); a.eq(posNum(6, 7, 5), 7);
  });

  t.test("item 35: geometry: the box's bars, the labels' places, which level a press is on, snapping to a line", a => {
    a.eq(J(boxSpan(100, 252, 38)), J({ from: 100, to: 138 }), "to the right of the clicked bar"); a.eq(J(boxSpan(251, 252, 38)), J({ from: 213, to: 251 }), "at the last bar: the bars before it"); a.eq(J(boxSpan(230, 252, 38)), J({ from: 213, to: 251 }));
    a.eq(J(boxSpan(2, 5, 38)), J({ from: 0, to: 4 }), "few bars: all of them"); a.eq(J(boxSpan(-4, 252, 10)), J({ from: 0, to: 10 })); a.eq(boxSpan(0, 0, 10), null);
    a.eq(boxWidth(252), 38); a.eq(boxWidth(20), 8); a.eq(boxWidth(5000), 80); a.eq(boxWidth(null), 9);
    // apart: where they want to be; too close: moved as little as needed, in order; kept inside
    a.eq(J(stackLabels([10, 100, 200], 17, 2, 300)), J([10, 100, 200])); a.eq(J(stackLabels([100, 105, 108], 17, 2, 300)), J([100, 119, 138]));
    a.eq(J(stackLabels([-60, -10, 40], 17, 2, 300)), J([2, 21, 40]), "over the top"); a.eq(J(stackLabels([280, 290, 400], 17, 2, 300)), J([245, 264, 283]), "under the bottom"); a.eq(J(stackLabels([200, 100, 10], 17, 2, 300)), J([200, 100, 10]), "any order");
    const box = { x1: 100, x2: 200, entry: 300, stop: 350, target: 150 };
    a.eq(J(hitLevel(box, 150, 347, 6, 8)), J({ part: "stop", d: 3, dot: false })); a.eq(hitLevel(box, 150, 340, 6, 8), null); a.eq(hitLevel(box, 90, 350, 6, 8), null, "beside the box"); a.eq(hitLevel(box, 94, 352, 6, 8).dot, true, "an end's handle");
    a.eq([98, 97, 202, 203].map(x => !!hitLevel(box, x, 350, 6, 1)).join(), "true,false,true,false", "2 px beside the box"); a.eq([344, 343, 356, 357].map(y => !!hitLevel(box, 150, y, 6, 1)).join(), "true,false,true,false");
    a.eq(hitLevel(box, 205, 301, 6, 8).part, "entry"); a.eq(hitLevel(box, 150, 160, 20, 20).part, "target", "a finger's 20 px");
    const tight = { x1: 100, x2: 200, entry: 300, stop: 306, target: 290 };
    a.eq(hitLevel(tight, 150, 302, 6, 8).part, "entry"); a.eq(hitLevel(tight, 150, 303, 6, 8).part, "stop", "a tie: the stop"); a.eq(hitLevel(tight, 150, 294, 6, 8).part, "target"); a.eq(hitLevel(null, 1, 1, 6), null);
    a.eq(snapLevel(100, [{ price: 5, y: 97 }, { price: 6, y: 102 }]), 6); a.eq(snapLevel(100, [{ price: 5, y: 93 }]), null); a.eq(snapLevel(100, [{ price: null, y: 100 }, null]), null); a.eq(snapLevel(100, []), null);
  });

  t.test("item 35: words", a => {
    a.eq(ratioText(2.96), "3.0"); a.eq(ratioText(null), "—"); a.eq(pctWords(-5), "-5.00%"); a.eq(pctWords(15), "+15.00%"); a.eq(pctWords(20, { sign: false, digits: 1 }), "20.0%"); a.eq(pctWords(-0.001), "0.00%"); a.eq(pctWords(NaN), "—");
    a.eq(qtyText(1234, STK, group), "1,234"); a.eq(qtyText(100, STK, group), "100", "a whole number keeps its zeros"); a.eq(qtyText(0.5, { dec: 4 }, group), "0.5"); a.eq(qtyText(3, { dec: 4 }, group), "3"); a.eq(qtyText(null, STK), "—");
    a.eq(qtyWords(1, STK, group), "1 share"); a.eq(qtyWords(0, STK, group), "0 shares"); a.eq(qtyWords(12, STK, group, { short: true }), "12 sh");
    a.eq(amountText(1234.5, "USD", { fmt: group }), "$1,234.50"); a.eq(amountText(-500, "USD"), "-$500.00"); a.eq(amountText(5, "USD", { sign: true }), "+$5.00"); a.eq(amountText(500, "JPY"), "500.00 JPY"); a.eq(amountText(null), "—"); a.eq(amountText(-0.001), "$0.00");
    a.eq(roundTo(336.2149, 2), 336.21); a.eq(roundTo(null, 2), null);
  });

  t.test("item 35: the zones are the theme's own up / down colours at the zone opacity, in every theme and scheme", a => {
    for(const th of THEME_IDS) for(const sc of SCHEME_IDS){
      const p = pal(th, sc), up = parseColor(p.up), z = parseColor(p.rewardZone), dn = parseColor(p.down), r = parseColor(p.riskZone), b = parseColor(p.zoneLabel), bg = parseColor(p.bg);
      a.eq(J([z.r, z.g, z.b, z.a]), J([up.r, up.g, up.b, p.alpha.zone]), `${th}/${sc} reward`); a.eq(J([r.r, r.g, r.b, r.a]), J([dn.r, dn.g, dn.b, p.alpha.zone]), `${th}/${sc} risk`);
      a.eq(J([b.r, b.g, b.b, b.a]), J([bg.r, bg.g, bg.b, p.alpha.zoneLabel])); a.ok(p.alpha.zone > 0.05 && p.alpha.zone < 0.3); a.ok(p.alpha.zoneLabel >= 0.82, "at least the legend backing's opacity (its contrast pairs)");
    }
  });
}
