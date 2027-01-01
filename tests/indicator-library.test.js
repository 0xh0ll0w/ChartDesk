/* Item 36 (part 1 of 2): the indicator library.
   - indicator-model.js (pure): the kinds, an instance's parameters clamped, its colours (a picked one, else its tone's
     theme token), the document entries and the migration of the old toggles (idempotent), templates (the shipped
     Trend / Momentum / Clean, saving, replacing, deleting), favourites and the dialog's search;
   - chart.js with instances: several of one kind with their own lengths, colours, widths and styles; one sub-pane per
     pane instance, any number, made by hosts.pane and taken away by hosts.release; crosshair and range sync across
     the main chart and four panes (and the old guard: no echo, a new pane does not move the range); a look change is
     applied in place (nothing recomputed), a parameter change recomputes; a live tick updates the last bar of every
     pane only (item 51's budget); "show on" intervals; the CSV export's column names;
   - the colour tokens every kind can be drawn in exist (with their text twins, checked for contrast). */
import { registerKind, unregisterKindForTests, kindOf, kindIds, normParams, clampParam, paramError, normInstance, normInstances, instName, argsText, plotColor, slotTone,
         pickedColor, plotWidth, plotStyle, docEntry, fromDocEntry, instancesOf, legacyInstance, defaultInstances, newInstance, nextId,
         pickTone, tfOf, shownOn, fredWhy, dataSig, lookSig, BUILT_IN_TEMPLATES, normTemplates, saveTemplate, removeTemplate,
         templateOf, templateInstances, allTemplates, normFavs, toggleFav, dialogGroups, kindMatches, TOGGLE_IDS, TONES, LEGACY_IDS,
         SWATCHES } from "../js/indicator-model.js";
import { normalizeDoc, defaultDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { removeInstance, applyTemplate, addInstance } from "../js/state.js";
import { createChartView, plotLineOptions, overlayInstances, paneInstances } from "../js/chart.js";
import { smaOf, rsiOf, macdOf, bbOf } from "../js/indicators.js";
import { mergeLive } from "../js/candles.js";
import { exportTable } from "../js/export-model.js";
import { IND_TOKENS } from "../js/theme.js";
import { IND_TEXT } from "../tools/contrast.mjs";
import { readableOn, contrast } from "../js/color.js";
import { paneOf, paneSeries, fakeLwc, frames, model, bars } from "./chart.test.js";
import { pal, APP_CSS } from "./css-tokens.js";
import { FRED_OFF } from "../js/fred-model.js";
// item 36 part 2
import { defaultParams, plotsOf, calcOf, plotSig, calcParamsOf, annualFactor, autoPivotPeriod, anchorText, legendPlots, fillsOf } from "../js/indicator-model.js";
import { track, volumeProfile } from "../js/indicators.js";
import { createIndicatorPrimitive, fillRuns, volPaneColor, canvasInstances, dotRadius } from "../js/chart.js";
import { breakGaps, tailGap, gapMoved, GAP_COLOR } from "../js/chart.js";     // final audit DOCS fix rounds 1 and 2
import { legendLayout, legendReadout } from "../js/legend-model.js";
import { profileLayer, profileReadout, profileOf, profileStats, viewWindow, flushProfiles, initVolumeProfile, PROFILE_DEBOUNCE_MS } from "../js/volume-profile.js";
import { toLocalEpoch } from "../js/time.js";
// final audit A6
import { refUnit, refInterval, refServes, refReach, refRange, refDue, RETRY_MS, LACK_RETRY_MS, refBasis, withoutEveningRow } from "../js/period-ref.js";
import { parseCandles } from "../js/candles.js";                    // final audit A6 fix round 1
import { tradeDateRule } from "../js/time.js";
import { periodLookup, periodKey } from "../js/indicators.js";

const json = v => JSON.stringify(v);
const live = f => f.charts.filter(c => !c.removed);
/** Hosts with a pane factory as chart-instance.js columnPanes gives the view (made / released are recorded). */
function paneHosts(){
  const made = {}, log = [];
  return { made, log, hosts: { main: { id: "main" },
    pane: key => made[key] || (log.push("make " + key), made[key] = { id: "pane-" + key, hidden: true, classList: { add(){}, remove(){} } }),
    order: keys => log.push("order " + keys.join()), release: key => { log.push("release " + key); delete made[key]; } } };
}
function view(indicators, over = {}){
  const raf = frames(), f = fakeLwc({ raf }), m = model({ indicators, ...over }), H = paneHosts();
  const calls = { cross: [], panes: 0 };
  const v = createChartView({ hosts: H.hosts, model: m, handlers: { crosshair(p, key){ calls.cross.push(key); }, panesChanged(){ calls.panes++; } }, lwc: f.lwc, raf,
                              palette: (th, sc) => pal(th, sc) });
  v.setData({ prec: 2, range: "fit" }); raf.flush();
  return { raf, f, m, v, H, calls };
}
const I = (id, kind, params, more = {}) => ({ id, kind, params, tone: pickTone(kind, []), ...more });

export default function(t){
  t.test("item 36: the kinds of part 1 (the indicators that existed), each with its tracker, place, parameters and plots; registerKind adds one", a => {
    // item 36 part 2: the rest of the library follows the six of part 1
    a.eq(kindIds().slice(0, 6).join(), "sma,ema,bb,vwap,rsi,macd");
    a.eq(["sma", "ema", "bb", "vwap"].map(k => kindOf(k).place).join(), "overlay,overlay,overlay,overlay");
    a.eq(["rsi", "macd"].map(k => kindOf(k).place).join(), "pane,pane");
    a.eq(json(kindOf("rsi").guides), '[70,{"price":50,"style":"dotted"},30]', "part 2: RSI's 50 guide, dotted"); a.ok(kindOf("vwap").intradayOnly); a.eq(kindOf("vwap").needs, "hlcv");
    a.eq(kindOf("macd").plots.map(p => `${p.part}:${p.type || "line"}`).join(), "hist:hist,line:line,signal:line");
    a.eq(kindOf("bb").plots.map(p => p.style || "").join(), ",dashed,", "Bollinger's basis is dashed");
    let threw = false; try{ registerKind("x", { place: "overlay" }); }catch(e){ threw = true; }
    a.ok(threw, "a kind needs a calc, a place and plots");
    a.eq(kindOf("nope"), null);
  });

  t.test("item 36: parameters are clamped to their min / max (whole lengths, a tenth for Bollinger's deviations); the old names are read", a => {
    a.eq(json(normParams("sma", { n: 0 })), '{"n":1}'); a.eq(json(normParams("sma", { n: 5000 })), '{"n":1000}'); a.eq(json(normParams("sma", { n: "33" })), '{"n":33}');
    a.eq(json(normParams("sma", { n: 12.6 })), '{"n":13}'); a.eq(json(normParams("sma", { n: "x" })), '{"n":20}', "not a number: the default");
    a.eq(json(normParams("bb", { n: 20, mult: 2.345 })), '{"n":20,"mult":2.3}');
    a.eq(json(normParams("bb", { n: 20, k: 2 })), '{"n":20,"mult":2}', "item 10's Bollinger k");
    a.eq(json(normParams("macd", { fast: 8, slow: 21, signal: 5 })), '{"f":8,"s":21,"sig":5}', "item 10's MACD names");
    a.eq(json(normParams("vwap", { n: 3 })), '{"bands":0,"m1":1,"m2":2}', "part 2: a VWAP saved before its bands existed has none");
    a.eq(clampParam(kindOf("rsi").params[0], 1), 2, "RSI 2 at least");
  });

  t.test("item 36: an instance: id, kind, params, tone; colours only when picked; width 1-4; style; show-on groups; names", a => {
    a.eq(normInstance({ id: "vol", kind: "sma" }), null, "a toggle's id is no instance"); a.eq(normInstance({ id: "x", kind: "zzz" }), null);
    a.eq(normInstance({ id: "1bad", kind: "sma" }), null, "an id is a word");
    const n = normInstance({ id: "i3", kind: "sma", params: { n: 10 }, tone: "ema21", colors: { main: "#FF0000", other: "#00ff00" }, width: 3, style: "dotted",
                             tf: ["day", "week", "zz"], hidden: true, extra: 1 });
    a.eq(json(n), json({ id: "i3", kind: "sma", params: { n: 10 }, tone: "ema21", colors: { main: "#ff0000" }, width: 3, style: "dotted", tf: ["day", "week"], hidden: true }));
    a.eq(json(normInstance({ id: "a", kind: "sma", width: 9, style: "solid", tf: ["min", "hour", "day", "week", "month"] })), json({ id: "a", kind: "sma", params: { n: 20 }, tone: "sma20" }),
         "defaults are not stored (every interval = none)");
    a.eq(instName(n), "SMA 10"); a.eq(instName({ kind: "bb", params: { n: 20, mult: 2 } }), "BB 20 2"); a.eq(instName({ kind: "vwap", params: {} }), "VWAP");
    a.eq(instName({ kind: "macd", params: { f: 12, s: 26, sig: 9 } }), "MACD 12 26 9"); a.eq(argsText({ kind: "rsi", params: { n: 14 } }), "14");
    const p = pal("dark");
    a.eq(plotColor(n, kindOf("sma").plots[0], p.ind), "#ff0000", "a picked colour");
    a.eq(plotColor({ ...n, colors: undefined }, kindOf("sma").plots[0], p.ind), p.ind.ema21, "else its tone's token");
    const bb = normInstance({ id: "b", kind: "bb", tone: "bb", colors: { mid: "#123456" } });
    a.eq(plotColor(bb, kindOf("bb").plots[1], p.ind), "#123456"); a.eq(plotColor(bb, kindOf("bb").plots[0], p.ind), p.ind.bb);
    a.eq(slotTone(normInstance({ id: "m", kind: "macd", tone: "macd" }), "signal"), "macdSignal", "a slot with a tone of its own");
    a.eq(pickedColor(n, "main"), "#ff0000"); a.eq(pickedColor(n, "mid"), null);
    a.eq(plotWidth(n), 3); a.eq(plotWidth({ kind: "bb" }), 1, "the kind's"); a.eq(plotStyle(n, kindOf("sma").plots[0]), "dotted"); a.eq(plotStyle(bb, kindOf("bb").plots[1]), "dashed");
    a.eq(normInstances([n, { ...n }, { id: "q", kind: "rsi" }, null]).map(x => x.id).join(), "i3,q", "repeated ids and junk left out");
    a.ok(dataSig(n) !== dataSig({ ...n, params: { n: 11 } }) && dataSig(n) === dataSig({ ...n, colors: {} }), "the data signature: kind and parameters");
    a.ok(lookSig(n) !== lookSig({ ...n, width: 2 }) && lookSig(n) === lookSig({ ...n, params: { n: 99 } }), "the look signature: colours, width, style, tone");
  });

  t.test("item 36: new instances get the next id and the first free tone of their kind; several of one kind", a => {
    a.eq(nextId([]), "i1"); a.eq(nextId([{ id: "sma20" }, { id: "i4" }, { id: "i2" }]), "i5"); a.eq(nextId([], ["i9", "rsi"]), "i10", "past the saved pane heights' keys too");
    const list = [];
    for(const n of [10, 50, 100, 200]) list.push(newInstance("sma", list, { params: { n } }));
    a.eq(list.map(x => `${x.id}:${x.params.n}:${x.tone}`).join(), "i1:10:sma20,i2:50:sma50,i3:100:sma200,i4:200:ema9", "SMA 10, 50, 100 and 200 together, each its own colour");
    a.eq(pickTone("ema", list), "ema21", "EMA's first tone is taken by an SMA: the next");
    a.eq(newInstance("nope", list), null);
    a.eq(json(defaultInstances()), json([{ id: "sma20", kind: "sma", params: { n: 20 }, tone: "sma20" }, { id: "sma50", kind: "sma", params: { n: 50 }, tone: "sma50" }]));
  });

  t.test("item 36: interval groups and 'show on'; VWAP intraday only; FRED: kinds that need more than a close", a => {
    a.eq(["1m", "5m", "30m", "60m", "1d", "1wk", "1mo"].map(tfOf).join(), "min,min,min,hour,day,week,month");
    const s = normInstance({ id: "s", kind: "sma", tf: ["day"] });
    a.ok(shownOn(s, "1d", false) && !shownOn(s, "5m", true) && !shownOn(s, "1wk", false));
    const v = normInstance({ id: "v", kind: "vwap" });
    a.ok(shownOn(v, "5m", true) && !shownOn(v, "1d", false));
    a.eq(fredWhy("sma", FRED_OFF), ""); a.eq(fredWhy("rsi", FRED_OFF), ""); a.eq(fredWhy("vwap", FRED_OFF), FRED_OFF.vwap, "its own words");
    registerKind("t36hl", { name: "Test", short: "TST", group: "volatility", place: "pane", calc: "atr", needs: "hlc", plots: [{ part: "", slot: "main", dec: 2 }] });
    a.ok(fredWhy("t36hl", FRED_OFF).startsWith("TST needs a high, a low"), "a new kind that needs highs and lows: refused for a FRED series with no entry of its own");
    a.ok(kindMatches(kindOf("t36hl"), "tst"));
    unregisterKindForTests("t36hl"); a.eq(kindOf("t36hl"), null, "(the test kind taken out again)");
  });

  t.test("item 36: the document: the old toggles that were on become the instances of their ids, their colours the theme's; idempotent; another version's kinds kept", a => {
    const old = { schema: 2, indicators: [
      { id: "vol", kind: "volume", params: {}, color: null, visible: true },
      { id: "sma20", kind: "sma", params: { n: 20 }, color: "#2962ff", visible: true },
      { id: "sma50", kind: "sma", params: { n: 50 }, color: "#ff9800", visible: false },
      { id: "bb", kind: "bb", params: { n: 20, k: 2 }, color: "#787b86", visible: true, hidden: true },
      { id: "rsi", kind: "rsi", params: { n: 14 }, color: "#7e57c2", visible: true },
      { id: "macd", kind: "macd", params: { fast: 12, slow: 26, signal: 9 }, color: "#2962ff", visible: true },
      { id: "i7", kind: "zzlater", params: { k: 14 }, visible: true },                     // a later version's kind (part 2 has a "stoch")
    ] };
    const d = normalizeDoc(old);
    a.eq(d.indicators.filter(x => x.tone).map(x => x.id).join(), "sma20,bb,rsi,macd", "SMA 50 was off: gone");
    a.eq(json(d.indicators.find(x => x.id === "bb")), json({ id: "bb", kind: "bb", params: { n: 20, mult: 2 }, tone: "bb", visible: true, hidden: true }));
    a.ok(!d.indicators.some(x => x.tone && "color" in x), "the old default colours are the theme's tokens now (no colour stored)");
    a.eq(d.indicators[d.indicators.length - 1].id, "i7", "a kind this version does not know is kept as it was");
    a.eq(json(normalizeDoc(d)), json(d), "idempotent");
    const s = stateFromDoc(d);
    a.eq(s.indicators.map(x => x.id).join(), "sma20,bb,rsi,macd"); a.eq(json(s.indHidden), '{"bb":true}', "the eye by instance id");
    a.ok(!("sma20" in s.ind) && s.ind.vol === true, "state.ind holds the toggles only");
    a.ok(!s.indicators.some(x => "hidden" in x), "the live eye is indHidden");
    // a colour that differs from the old default (none could, but a hand-edited file) is kept as a pick
    a.eq(json(fromDocEntry({ id: "sma20", kind: "sma", params: { n: 20 }, color: "#00FF00", visible: true }).colors), '{"main":"#00ff00"}');
    a.eq(fromDocEntry({ id: "sma20", kind: "sma", visible: false }), null);
    // written back: the toggles, then the instances in the list's order, then the unknown entry
    writeStateToDoc(d, { ...s, indicators: [s.indicators[2], s.indicators[0]], indHidden: { rsi: true } }, ["ind"]);
    a.eq(d.indicators.filter(x => x.tone || x.id === "i7").map(x => x.id + (x.hidden ? "*" : "")).join(), "rsi*,sma20,i7");
    a.eq(json(docEntry(normInstance({ id: "i1", kind: "sma", params: { n: 9 }, tone: "vwap", colors: { main: "#abcdef" }, width: 2, tf: ["day"] }))),
         json({ id: "i1", kind: "sma", params: { n: 9 }, tone: "vwap", visible: true, colors: { main: "#abcdef" }, width: 2, tf: ["day"] }));
  });

  t.test("item 36 Accept (the model): two SMAs with custom lengths and colours survive a save and a reload of the document", a => {
    const d = defaultDoc(), st = stateFromDoc(d);
    st.indicators = [normInstance({ id: "i1", kind: "sma", params: { n: 13 }, tone: "sma20", colors: { main: "#e91e63" } }),
                     normInstance({ id: "i2", kind: "sma", params: { n: 89 }, tone: "sma50", colors: { main: "#00bcd4" }, width: 3 })];
    writeStateToDoc(d, st, ["ind"]);
    const back = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(d))));       // the file read again
    a.eq(json(back.indicators), json(st.indicators));
  });

  t.test("item 36: templates: the shipped Trend / Momentum / Clean; save (a name, replaced by the same name), delete; a template's instances", a => {
    a.eq(BUILT_IN_TEMPLATES.map(t => `${t.name}:${t.vol}:${t.items.map(instName).join("+")}`).join("|"),
         "Trend:true:EMA 21+SMA 50+SMA 200|Momentum:false:EMA 9+EMA 21+RSI 14+MACD 12 26 9|Clean:true:");
    const list = [normInstance({ id: "sma20", kind: "sma", params: { n: 20 }, tone: "sma20", hidden: true }), normInstance({ id: "i2", kind: "rsi", params: { n: 7 }, colors: { main: "#ff0000" }, tf: ["day"] })];
    const tpl = templateOf("  My   set ", list, true);
    a.eq(json(tpl), json({ id: "umy-set", name: "My set", vol: true, items: [{ kind: "sma", params: { n: 20 }, tone: "sma20" },
                                                                              { kind: "rsi", params: { n: 7 }, tone: "rsi", colors: { main: "#ff0000" }, tf: ["day"] }] }),
         "no ids, no eyes; colours, show-on and the volume choice kept");
    a.eq(templateOf("   ", list, true), null, "no name");
    let user = saveTemplate([], tpl);
    a.eq(user.length, 1);
    user = saveTemplate(user, templateOf("MY SET", [list[0]], false));
    a.eq(user.length, 1); a.eq(user[0].items.length, 1); a.eq(user[0].vol, false); a.eq(user[0].id, "umy-set", "the same name replaces it, its id kept");
    user = saveTemplate(user, templateOf("Other", [], true));
    a.eq(user.map(t => t.name).join(), "MY SET,Other", "its name as last saved");
    a.eq(saveTemplate(user, templateOf("trend", [], true)).length, 2, "a shipped name is not taken");
    a.eq(normTemplates([...user, { name: "Clean" }, { name: "Other" }, { name: "" }, 3]).map(t => t.name).join(), "MY SET,Other", "repeats, shipped names and junk left out");
    a.eq(removeTemplate(user, "umy-set").map(t => t.name).join(), "Other");
    a.eq(allTemplates(user).map(t => t.id).join(), "trend,momentum,clean,umy-set,uother");
    const made = templateInstances(BUILT_IN_TEMPLATES[0], ["i1", "i3"]);
    a.eq(made.map(x => `${x.id}:${instName(x)}:${x.tone}`).join(), "i4:EMA 21:ema9,i5:SMA 50:sma20,i6:SMA 200:sma50", "new ids past the taken ones, tones in order");
  });

  t.test("item 36: favourites and the dialog's search: groups Trend / Momentum / Volatility / Volume, favourites pinned first", a => {
    a.eq(normFavs(["rsi", "zz", "rsi", "bb"]).join(), "rsi,bb"); a.eq(toggleFav(["rsi"], "rsi").join(), ""); a.eq(toggleFav([], "macd").join(), "macd");
    const all = dialogGroups("", []);
    a.ok(all.map(g => g.label).join().startsWith("Trend,Momentum,Volatility,Volume"));
    a.eq(all.find(g => g.id === "trend").kinds.map(k => k.id).join(), "sma,ema,wma,ichimoku,psar,supertrend,pdl,hl52,pivots,adx");
    const fav = dialogGroups("", ["macd", "bb"]);
    a.eq(fav[0].label, "Favourites"); a.eq(fav[0].kinds.map(k => k.id).join(), "macd,bb", "in the order pinned");
    a.ok(fav.find(g => g.id === "momentum").kinds.some(k => k.id === "macd"), "a favourite stays in its group too");
    a.eq(dialogGroups("rsi", []).map(g => g.kinds.map(k => k.id).join()).join("|"), "rsi,srsi", "part 2: and the Stochastic RSI, after it");
    a.eq(dialogGroups("moving av", []).flatMap(g => g.kinds.map(k => k.id)).join(), "sma,ema,wma,macd,volma", "words start words of the name or its keywords (MACD: moving average convergence divergence; part 2: the weighted one, volume with its moving average)");
    a.eq(dialogGroups("bands", ["rsi"]).flatMap(g => g.kinds.map(k => k.id)).join(), "bb,kc,vwap", "a favourite that does not match is not pinned (part 2: Keltner's and VWAP's bands)");
    a.eq(dialogGroups("zzzz", []).length, 0);
  });

  t.test("item 36: a model without an instance list reads its old booleans (the instances of those ids, cached by the map)", a => {
    const ind = { vol: true, sma20: true, bb: true, macd: true };
    a.eq(instancesOf({ ind }).map(x => x.id).join(), "sma20,bb,macd");
    a.ok(instancesOf({ ind }) === instancesOf({ ind }), "the same map, the same list");
    a.eq(instancesOf({ ind, indicators: [] }).length, 0, "a list wins, even an empty one");
    a.eq(json(legacyInstance("macd")), json({ id: "macd", kind: "macd", params: { f: 12, s: 26, sig: 9 }, tone: "macd" }));
    a.eq(LEGACY_IDS.join(), "sma20,sma50,sma200,ema9,ema21,bb,vwap,rsi,macd");
    a.eq(TOGGLE_IDS.join(), "vol,events,earnings,news,rs,levels,targets");
  });

  t.test("item 36: every tone a kind can draw in has its theme token, its text twin (contrast-checked) and its [data-ind] rule", a => {
    const tones = new Set(TONES);
    for(const id of kindIds()){ const k = kindOf(id); for(const x of k.tones) tones.add(x); for(const s of k.slots) if(s.tone) tones.add(s.tone); }
    for(const tone of tones){
      a.ok(IND_TOKENS[tone], tone + ": a colour token");
      a.ok(IND_TEXT.includes(IND_TOKENS[tone] + "-text"), tone + ": its text token is a contrast pair");
      a.ok(APP_CSS.includes(`[data-ind="${tone}"]{--ind:var(${IND_TOKENS[tone]}); --ind-text:var(${IND_TOKENS[tone]}-text)}`), tone + ": its app.css rule");
    }
    a.eq(SWATCHES.length, 12, "the picker's 12 swatches");
    // a picked colour's legend text is made readable on the theme's background
    for(const th of ["dark", "light", "midnight", "gold"]) for(const c of SWATCHES){
      const bg = pal(th).bg, txt = readableOn(c, bg);
      a.ok(contrast(txt, bg) >= 4.5, `${c} on ${th}: ${txt}`);
    }
    a.eq(readableOn("#ffffff", "#131722"), "rgb(255, 255, 255)", "a colour that reads already is kept");
  });

  t.test("item 36: overlayInstances / paneInstances in list order, on their intervals; plotLineOptions", a => {
    const list = [I("i1", "rsi", { n: 14 }), I("i2", "sma", { n: 10 }), I("i3", "vwap", {}), I("i4", "macd", { f: 12, s: 26, sig: 9 }), I("i5", "sma", { n: 5 }, { tf: ["min"] })];
    a.eq(overlayInstances(list, "1d", false).map(x => x.id).join(), "i2"); a.eq(overlayInstances(list, "5m", true).map(x => x.id).join(), "i2,i3,i5");
    a.eq(paneInstances(list, "1d", false).map(x => x.id).join(), "i1,i4");
    const lw = fakeLwc().lwc, p = pal("dark");
    const o = plotLineOptions(normInstance({ id: "x", kind: "sma", width: 2, style: "dashed", colors: { main: "#ff0000" } }), kindOf("sma").plots[0], p, lw);
    a.eq(json(o), json({ color: "#ff0000", lineWidth: 2, lineStyle: 2, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false }));
    const r = plotLineOptions(legacyInstance("rsi"), kindOf("rsi").plots[0], p, lw, true);
    a.eq(json(r), json({ color: p.ind.rsi, lineWidth: 1.6, lineStyle: 0, lastValueVisible: true, priceLineVisible: false }), "a pane line: its axis label, the old look");
  });

  t.test("item 36 Accept (the chart): two SMAs with custom lengths and colours are two lines in those colours with their own values", a => {
    const { f, m, v } = view([normInstance({ id: "i1", kind: "sma", params: { n: 13 }, tone: "sma20", colors: { main: "#e91e63" }, width: 3 }),
                              normInstance({ id: "i2", kind: "sma", params: { n: 89 }, tone: "sma50", colors: { main: "#00bcd4" }, style: "dashed" })]);
    const main = live(f)[0], lines = main.series.filter(s => s.kind === "Line");
    a.eq(lines.length, 2);
    a.eq(json(lines.map(s => [s.options.color, s.options.lineWidth, s.options.lineStyle])), json([["#e91e63", 3, 0], ["#00bcd4", 1.6, 2]]));
    const want13 = smaOf(m.candles, 13), want89 = smaOf(m.candles, 89);
    a.eq(lines[0].data.length, want13.length); a.near(lines[0].data.at(-1).value, want13.at(-1).value, 1e-9);
    a.near(lines[1].data.at(-1).value, want89.at(-1).value, 1e-9);
    a.near(v.values("i1")[299], want13.at(-1).value, 1e-9, "the legend's values by instance id");
    const s = v.shownIndicators();
    a.eq(s.overlays.join(), "i1,i2"); a.eq(s.items.i1.name, "SMA 13"); a.eq(s.items.i2.color, "#00bcd4"); a.eq(s.items.i1.tone, "sma20");
    // a double click on a line finds its instance (the fake places bar i at x = 10 i, a price at y = price), the top one first
    const y13 = v.values("i1")[250], y89 = v.values("i2")[250];
    a.eq(v.indicatorAt("main", 2500, y13 + 4), "i1", "within 6 px of SMA 13"); a.eq(v.indicatorAt("main", 2500, y89 - 5), "i2");
    a.eq(v.indicatorAt("main", 2500, y13 + 40), null, "nowhere near a line"); a.eq(v.indicatorAt("main", 10, y89), null, "SMA 89 has no value at bar 1");
    // the CSV export names them by kind and length
    const d = v.exportData();
    a.eq(exportTable({ bars: d.drawn, interval: "1d", indicators: d.indicators }).header.slice(7).join(), "sma_13,sma_89");
    const two = view([I("a", "sma", { n: 50 }), I("b", "sma", { n: 50 })]).v.exportData();
    a.eq(exportTable({ bars: two.drawn, interval: "1d", indicators: two.indicators }).header.slice(7).join(), "sma_50,sma_50_2", "two of one length: told apart");
  });

  t.test("item 36 Accept: four sub-panes (and a fifth added later) are panes of the one chart (item 41 part 2): one time scale and one crosshair for them all, no range moved by a pane, a pane removed takes its pane and host and the panes under it move up", a => {
    const list = [I("rsi", "rsi", { n: 14 }), I("macd", "macd", { f: 12, s: 26, sig: 9 }), I("i3", "rsi", { n: 7 }), I("i4", "macd", { f: 5, s: 35, sig: 5 })];
    const { f, m, v, H, raf, calls } = view(list);
    a.eq(live(f).length, 1, "one chart");
    const c = live(f)[0];
    a.eq(c.panes().length, 5, "the main pane and four panes");
    a.eq(json(v.paneKeys()), '["rsi","macd","i3","i4"]', "in the list's order");
    // the library's panes in that order: pane i + 1 holds paneKeys()[i]'s series
    a.eq(json([1, 2, 3, 4].map(i => paneSeries(c, i).length)), "[1,3,1,3]", "RSI's line, MACD's three, RSI 7's line, MACD 5 35 5's three");
    a.eq(H.log.filter(x => x.startsWith("make")).join(), "make rsi,make macd,make i3,make i4"); a.eq(H.log.filter(x => x.startsWith("order")).pop(), "order rsi,macd,i3,i4");
    a.ok(Object.values(H.made).every(h => h.hidden === false), "their hosts shown"); a.ok(calls.panes >= 1, "panesChanged told the column");
    a.eq(c.options.timeScale.visible, true, "the one time axis (the library's, under its last pane)");
    // a zoom: the one time scale; nothing to echo
    c.userRange({ from: 100, to: 200 }); raf.flush();
    a.eq(json(c.timeScale().getVisibleLogicalRange()), json({ from: 100, to: 200 }));
    a.eq(raf.pending(), 0, "nothing left to run");
    // the crosshair: one event, naming the pane it is in; the legend reads each pane's value at that bar
    const i = 250, time = m.candles[i].time;
    c.hover(i, 10, 3); a.eq(calls.cross.pop(), "i3", "the event of pane 3 names RSI 7's pane");
    c.hover(i, 10, 4); a.eq(calls.cross.pop(), "i4");
    const rsi14 = rsiOf(m.candles, 14).find(p => p.time === time).value, rsi7 = rsiOf(m.candles, 7).find(p => p.time === time).value;
    const mac = macdOf(m.candles, 12, 26, 9).line.find(p => p.time === time).value, mac2 = macdOf(m.candles, 5, 35, 5).line.find(p => p.time === time).value;
    a.near(v.values("rsi")[i], rsi14, 1e-9); a.near(v.values("macd").line[i], mac, 1e-9); a.near(v.values("i3")[i], rsi7, 1e-9); a.near(v.values("i4").line[i], mac2, 1e-9);
    a.eq(c.mirrored, null, "nothing set by code on any pane");
    // a fifth pane added later: the range stays (section 2's pitfall 3 is gone: one time scale), no range is set
    const before = json(c.timeScale().getVisibleLogicalRange()), sets = c.rangeSets;
    m.indicators = [...m.indicators, I("i5", "rsi", { n: 21 })]; v.syncIndicators(); raf.flush();
    a.eq(c.panes().length, 6); a.eq(json(c.timeScale().getVisibleLogicalRange()), before, "the range unchanged by the new pane's first data");
    a.eq(c.rangeSets, sets, "and none set to put it back");
    a.eq(paneSeries(c, 5).length, 1, "RSI 21 in the new last pane");
    // one taken away: its series off the chart (the library removes the pane), its host released; the others move up
    const i4Series = paneSeries(c, 4);
    m.indicators = m.indicators.filter(x => x.id !== "macd"); v.syncIndicators(); raf.flush();
    a.ok(H.log.includes("release macd")); a.eq(c.panes().length, 5); a.eq(json(v.paneKeys()), '["rsi","i3","i4","i5"]');
    a.ok(i4Series.every(s => s.paneIndex === 3), "MACD 5 35 5 moved up to pane 3");
    v.setMaximised("i4"); a.eq(v.maximised(), "i4", "any pane can be maximised");
    // the panes keep the list's order when it changes: the library's panes are moved to it
    const moves = c.moves;
    m.indicators = [m.indicators[2], m.indicators[0], m.indicators[1], m.indicators[3]]; v.syncIndicators(); raf.flush();
    a.eq(json(v.paneKeys()), '["i4","rsi","i3","i5"]', "the new order"); a.ok(c.moves > moves, "the library's panes moved (IPaneApi.moveTo)");
    a.ok(i4Series.every(s => s.paneIndex === 1), "MACD 5 35 5 is pane 1 now");
    v.dispose(); a.eq(Object.keys(H.made).length, 0, "dispose releases the hosts it made");
  });

  t.test("item 36: a look change is applied in place (nothing recomputed); a length change recomputes that view; a tick updates the last bar of every pane only", a => {
    const list = [I("i1", "sma", { n: 10 }), I("i2", "rsi", { n: 14 }), I("i3", "macd", { f: 12, s: 26, sig: 9 }), I("i4", "bb", { n: 20, mult: 2 })];
    const { f, m, v, raf } = view(list);
    const all = () => live(f).flatMap(c => c.series);
    const sets = () => all().map(s => s.data.length + ":" + s.updates.length).join();
    const tracked = v.trackers();
    const s0 = paneSeries(live(f)[0], 0).find(s => s.kind === "Line"), d0 = s0.data;
    m.indicators = [{ ...list[0], colors: { main: "#ff0000" }, width: 4 }, ...list.slice(1)]; v.syncIndicators();
    a.eq(s0.options.color, "#ff0000"); a.eq(s0.options.lineWidth, 4); a.ok(s0.data === d0, "the same data (no setData)"); a.ok(v.trackers() === tracked, "no tracker made again");
    m.indicators = [{ ...m.indicators[0], params: { n: 30 } }, ...list.slice(1)]; v.syncIndicators();
    a.ok(s0.data !== d0, "a new length: computed again"); a.near(s0.data.at(-1).value, smaOf(m.candles, 30).at(-1).value, 1e-9);
    const rsiPane = paneOf(live(f)[0], 1), rsiLine = rsiPane.series[0];             // item 41 part 2: the chart's pane 1
    a.eq(rsiLine.options.color, pal("dark").ind.rsi);
    m.indicators = [m.indicators[0], { ...list[1], colors: { main: "#00ff00" } }, ...list.slice(2)]; v.syncIndicators();
    a.eq(rsiLine.options.color, "#00ff00", "a pane's line recoloured in place"); a.ok(!rsiLine.removed && rsiPane.series[0] === rsiLine);
    raf.flush();
    // a live tick: one update() per series of the touched bar; nothing set again
    const before = sets();
    const b = { ...m.candles[299], close: m.candles[299].close + 3, high: m.candles[299].high + 3 };
    const applied = mergeLive(m.candles, [b]); v.tickBars(applied);
    const after = sets().split(","), was = before.split(",");
    a.ok(after.every((x, k) => { const [n1, u1] = was[k].split(":").map(Number), [n2, u2] = x.split(":").map(Number); return n1 === n2 && u2 - u1 <= 1; }), "at most one update a series, no setData");
    a.near(v.values("i2")[299], rsiOf(m.candles, 14).at(-1).value, 1e-9, "the RSI pane's last value follows");
    a.near(v.values("i3").line[299], macdOf(m.candles, 12, 26, 9).line.at(-1).value, 1e-9);
    a.near(v.values("i4").up[299], bbOf(m.candles, 20, 2).up.at(-1).value, 1e-9);
  });

  t.test("item 36: 'show on' and the FRED rule decide what is drawn on the bars on screen; a pane with no value yet holds its placeholder", a => {
    const list = [I("d", "sma", { n: 10 }, { tf: ["day"] }), I("m", "sma", { n: 5 }, { tf: ["min"] }), I("p", "rsi", { n: 14 }, { tf: ["min", "hour"] })];
    const { f, m, v, raf } = view(list);
    a.eq(json(v.shownIndicators().overlays), '["d"]'); a.eq(v.paneKeys().length, 0, "the RSI is shown on intraday bars only");
    m.interval = "5m"; m.candles = bars(300, { intraday: true }); v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(json(v.shownIndicators().overlays), '["m"]'); a.eq(json(v.paneKeys()), '["p"]');
    // a pane whose indicator has no value at any bar (RSI 14 over 10 bars) holds a placeholder at the last bar, undrawn
    m.candles = bars(10, { intraday: true }); v.setData({ prec: 2, range: "fit" }); raf.flush();
    const pane = paneOf(live(f)[0], 1);                                    // item 41 part 2: the chart's pane 1
    a.eq(pane.series.length, 1); a.eq(pane.series[0].data.filter(p => "value" in p).length, 1); a.eq(pane.series[0].options.visible, false);
    // a FRED series: VWAP (volume) is not drawn, an SMA is
    const fred = view([I("a", "sma", { n: 5 }), I("b", "vwap", {})], { interval: "5m", candles: bars(100, { intraday: true }), meta: { symbol: "FRED:DGS10" }, symbol: "FRED:DGS10" });
    a.eq(json(fred.v.shownIndicators().overlays), '["a"]');
  });

  t.test("item 36 fix round 1: a look change pending at a setData (Reset, an Import with other colours, another symbol's bars) still recomputes over the new bars; a look change with the volume toggle in one sync applies both; a look change alone stays in place", a => {
    const { f, m, v, raf } = view([I("sma20", "sma", { n: 20 }, { tone: "sma20", colors: { main: "#00bcd4" } })]);
    const line = () => live(f)[0].series.find(s => s.kind === "Line"), vol = () => live(f)[0].series.find(s => s.kind === "Histogram");
    a.near(v.values("sma20").at(-1), smaOf(m.candles, 20).at(-1).value, 1e-9);
    // Settings > Reset: the default instance (same id, kind, length; no picked colour) with another symbol's bars
    m.indicators = [I("sma20", "sma", { n: 20 }, { tone: "sma20" })];
    m.candles = bars(300, { start: 5000 }).map(b => ({ ...b, volume: b.volume * 100 }));
    v.setData({ prec: 2, range: "fit", fresh: true }); raf.flush();
    a.eq(line().options.color, pal("dark").ind.sma20, "the look applied");
    const want = smaOf(m.candles, 20).at(-1).value;
    a.near(v.values("sma20").at(-1), want, 1e-9, "the legend's values: the new bars'"); a.near(line().data.at(-1).value, want, 1e-9, "the line: the new bars'");
    a.eq(vol().data.at(-1).value, m.candles.at(-1).volume, "the volume: the new bars'");
    const tail = { ...m.candles[299], close: m.candles[299].close + 2 };
    v.tickBars(mergeLive(m.candles, [tail]));
    a.near(v.values("sma20").at(-1), smaOf(m.candles, 20).at(-1).value, 1e-9, "the next tick extends the new bars' tracker");
    // another tab's document: volume off and a colour picked, in one sync
    a.eq(vol().data.filter(p => p.value > 0).length, 300);
    m.ind = { ...m.ind, vol: false }; m.indicators = [I("sma20", "sma", { n: 20 }, { tone: "sma20", colors: { main: "#ff9800" } })];
    v.syncIndicators(); raf.flush();
    a.eq(vol().data.filter(p => p.value > 0).length, 0, "the volume emptied"); a.eq(line().options.color, "#ff9800", "the colour too");
    // a look change alone: still in place, nothing recomputed (the settings dialog's live preview)
    const d0 = line().data, tr = v.trackers();
    m.indicators = [I("sma20", "sma", { n: 20 }, { tone: "sma20", colors: { main: "#e91e63" } })]; v.syncIndicators();
    a.eq(line().options.color, "#e91e63"); a.ok(line().data === d0, "no setData"); a.ok(v.trackers() === tr, "no tracker made again");
  });

  t.test("item 36 fix round 1: a maximised pane removed takes .maxed off its host (the relative strength's fixed #paneRS too): a later maximised pane is the only one", a => {
    const raf = frames(), f = fakeLwc({ raf });
    const cls = () => { const s = new Set(); return { add: c => s.add(c), remove: c => s.delete(c), contains: c => s.has(c) }; };
    const made = {}, col = { dataset: {} }, rsHost = { id: "paneRS", hidden: true, classList: cls() };
    const hosts = { main: { id: "main" }, col, rs: rsHost, order(){}, release(k){ delete made[k]; },
                    pane: k => made[k] || (made[k] = { id: "pane-" + k, hidden: true, classList: cls() }) };
    const m = model({ indicators: [I("i1", "rsi", { n: 14 }), I("i2", "macd", { f: 12, s: 26, sig: 9 })], ind: { vol: true, rs: true } });
    const v = createChartView({ hosts, model: m, handlers: {}, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setMaximised("rs"); a.eq(col.dataset.max, "rs"); a.ok(rsHost.classList.contains("maxed"));
    m.ind = { ...m.ind, rs: false }; v.syncIndicators(); raf.flush();          // its label's ✕ while maximised
    a.eq(v.maximised(), null); a.eq(col.dataset.max, undefined); a.ok(!rsHost.classList.contains("maxed"), "#paneRS: no .maxed left");
    m.ind = { ...m.ind, rs: true }; v.syncIndicators(); raf.flush();
    v.setMaximised("i1");
    a.ok(!rsHost.classList.contains("maxed")); a.ok(made.i1.classList.contains("maxed"), "the RSI pane alone");
    v.setMaximised("i2"); a.ok(!made.i1.classList.contains("maxed") && made.i2.classList.contains("maxed"), "moved to MACD's");
    const h2 = made.i2;
    m.indicators = [m.indicators[0]]; v.syncIndicators(); raf.flush();      // a made host removed while maximised
    a.eq(v.maximised(), null); a.ok(!h2.classList.contains("maxed"));
    v.setMaximised("rs"); const h1 = made.i1; v.dispose();
    a.ok(!rsHost.classList.contains("maxed") && !h1.classList.contains("maxed"), "dispose: none left");
  });

  t.test("item 36 fix round 1: a parameter field takes only a value the parameter has as typed (within min / max, on its step); the rest is an error, never rounded or held", a => {
    const n = kindOf("sma").params[0], mult = kindOf("bb").params[1];
    a.eq(paramError(n, "20"), null); a.eq(paramError(n, " 1000 "), null); a.eq(paramError(n, "1"), null);
    for(const bad of ["20.5", "", "  ", "0", "1001", "-3", "abc", "1e9"]) a.eq(paramError(n, bad), "Enter a whole number from 1 to 1000", JSON.stringify(bad));
    a.eq(paramError(mult, "2.5"), null); a.eq(paramError(mult, "0.1"), null); a.eq(paramError(mult, "10"), null); a.eq(paramError(mult, "0.3"), null);
    for(const bad of ["2.55", "0.05", "10.1", ""]) a.eq(paramError(mult, bad), "Enter a number from 0.1 to 10, in steps of 0.1", JSON.stringify(bad));
  });

  t.test("item 36 fix round 1: a removed instance's pane height (state.js forgetKey) leaves the saved document too, not back after a reload; the old panes' defaults stay", a => {
    const d = defaultDoc(), s = stateFromDoc(d);
    s.indicators = [...s.indicators, I("i24", "rsi", { n: 7 }), I("i25", "rsi", { n: 14 })];
    s.paneHeights = { ...s.paneHeights, i24: 140, i25: 158 };
    writeStateToDoc(d, s, ["view", "ind"]);
    a.eq(json(d.view.paneHeights), json({ rsi: 118, macd: 118, rs: 118, i24: 140, i25: 158 }));
    removeInstance(s, "i24");                                              // its pane's ✕
    writeStateToDoc(d, s, ["view", "ind"]);
    a.ok(!("i24" in d.view.paneHeights), "gone from the document"); a.eq(d.view.paneHeights.i25, 158);
    applyTemplate(s, BUILT_IN_TEMPLATES.find(x => x.id === "clean"));       // a template: i25 (and SMA 20 / 50) off the list
    writeStateToDoc(d, s, ["view", "ind"]);
    const back = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(d))));
    a.eq(json(back.paneHeights), json({ rsi: 118, macd: 118, rs: 118 }), "after the reload: the defaults only");
    // a state without the old panes' keys (a hand-made one) leaves the document's defaults
    writeStateToDoc(d, { ...s, paneHeights: { i9: 100 } }, ["view"]);
    a.eq(json(d.view.paneHeights), json({ rsi: 118, macd: 118, rs: 118, i9: 100 }));
  });

  t.test("item 36 fix round 2: two tabs: the height tab A gave its new pane stays in the document when tab B, which follows A's list but not its view, saves its view; it goes when A removes the instance", a => {
    const clone = v => JSON.parse(JSON.stringify(v));
    // tab A adds an RSI and gives its pane 200 px
    const docA = normalizeDoc(defaultDoc()), sA = stateFromDoc(docA);
    const n = addInstance(sA, "rsi");
    sA.paneHeights = { ...sA.paneHeights, [n.id]: 200 };
    writeStateToDoc(docA, sA, ["view", "ind"]);
    a.eq(docA.view.paneHeights[n.id], 200);
    // tab B, opened before: takes A's document (sync.js mergeFrom) and, as main.js applyRemote does when not full, A's
    // list but not the view's heights; then changes its interval (persistView)
    const docB = clone(docA), sB = stateFromDoc(normalizeDoc(defaultDoc())), remote = stateFromDoc(docB);
    sB.indicators = remote.indicators; sB.ind = remote.ind;
    a.ok(!(n.id in sB.paneHeights), "B has no height of its own for A's pane");
    sB.interval = "1wk";
    writeStateToDoc(docB, sB, ["view", "ind"]);
    a.eq(docB.view.paneHeights[n.id], 200, "A's height kept by B's save");
    a.eq(stateFromDoc(normalizeDoc(clone(docB))).paneHeights[n.id], 200, "and after a reload");
    // B sizes that pane itself: its own height is saved (the view's last writer, as for every pane)
    writeStateToDoc(docB, { ...sB, paneHeights: { ...sB.paneHeights, [n.id]: 150 } }, ["view"]);
    a.eq(docB.view.paneHeights[n.id], 150);
    // A removes the RSI (its ✕): the height leaves A's document; B follows the list and saves: not back
    const docA2 = clone(docB), sA2 = stateFromDoc(normalizeDoc(clone(docB)));
    removeInstance(sA2, n.id);
    writeStateToDoc(docA2, sA2, ["view", "ind"]);
    a.ok(!(n.id in docA2.view.paneHeights), "gone with its instance");
    const docB2 = clone(docA2);
    sB.indicators = stateFromDoc(docB2).indicators;
    writeStateToDoc(docB2, sB, ["view", "ind"]);
    a.ok(!(n.id in docB2.view.paneHeights), "B's save does not bring it back");
    a.eq(json(docB2.view.paneHeights), json({ rsi: 118, macd: 118, rs: 118 }));
  });

  /* ---------------- item 36 part 2 ---------------- */
  /** A fake primitive target: useBitmapCoordinateSpace with a recording context. */
  const target = () => {
    const log = [], ctx = new Proxy({ log }, { get: (o, k) => k in o ? o[k] : (...args) => { log.push([k, ...args]); }, set: (o, k, v) => { o[k] = v; log.push(["set " + String(k), v]); return true; } });
    return { log, ctx, useBitmapCoordinateSpace: fn => fn({ context: ctx, bitmapSize: { width: 4000, height: 600 }, horizontalPixelRatio: 1, verticalPixelRatio: 1 }) };
  };
  const lastOf = v => Array.isArray(v) ? v[v.length - 1] : Object.fromEntries(Object.entries(v).map(([k, a]) => [k, a[a.length - 1]]));
  const close = (a, got, want, label) => { for(const k of Object.keys(want)){ const g = got[k] ?? null, w = want[k] ?? null;
    if(w == null) a.eq(g, null, `${label}.${k}`); else a.near(g, w, 1e-9 * Math.max(1, Math.abs(w)), `${label}.${k}`); } };

  t.test("item 36 part 2: the model: choices and anchors as parameters, a new instance's defaults vs a saved one's, names, intervals, annualisation, pivots' Auto", a => {
    const per = kindOf("pivots").params[0];
    a.eq(clampParam(per, "week"), "week"); a.eq(clampParam(per, "fortnight"), "auto", "not a choice: the default");
    const bands = kindOf("vwap").params[0];
    a.eq(clampParam(bands, "1"), 1, "a choice's value from the select's text"); a.eq(paramError(bands, "x"), null, "a choice is never typed");
    const anchor = kindOf("avwap").params[0];
    a.eq(clampParam(anchor, 1790000000.4), 1790000000); a.eq(clampParam(anchor, "x"), null); a.eq(clampParam(anchor, undefined), null);
    a.eq(json(defaultParams("vwap")), '{"bands":2,"m1":1,"m2":2}');
    a.eq(newInstance("vwap", []).params.bands, 2, "a VWAP added now has both bands"); a.eq(normInstance({ id: "v", kind: "vwap" }).params.bands, 0, "one saved before them: none");
    a.eq(legacyInstance("vwap").params.bands, 0, "the old VWAP toggle: none (its series and values as before)");
    a.eq(instName(newInstance("vwap", [])), "VWAP ±1σ ±2σ"); a.eq(instName(legacyInstance("vwap")), "VWAP");
    a.eq(instName(newInstance("pivots", [])), "Pivots Auto"); a.eq(instName(newInstance("pivots", [], { params: { per: "week" } })), "Pivots W");
    a.eq(instName(newInstance("vp", [])), "VP 24 70%"); a.eq(instName(newInstance("ichimoku", [])), "Ichimoku 9 26 52 26");
    a.eq(instName(newInstance("avwap", [], { params: { t: Date.UTC(2026, 2, 2) / 1000 } })), "AVWAP 2026-03-02"); a.eq(anchorText(Date.UTC(2026, 2, 2, 9, 30) / 1000), "2026-03-02 09:30");
    a.eq(calcOf(newInstance("vwap", [])), "vwapb"); a.eq(calcOf(legacyInstance("vwap")), "vwap");
    a.eq(plotsOf(newInstance("vwap", [])).map(p => p.part).join(), "mid,up2,up1,lo1,lo2"); a.eq(plotsOf(newInstance("vwap", [], { params: { bands: 1 } })).length, 3);
    a.ok(plotSig(newInstance("vwap", [])) !== plotSig(legacyInstance("vwap")), "another set of series"); a.eq(fillsOf(legacyInstance("vwap")).length, 0);
    a.eq(legendPlots(newInstance("vwap", [])).map(p => p.part).join(), "mid", "the bands are not in its legend row");
    a.eq(legendPlots(newInstance("volma", [])).map(p => p.part).join(), "vol,ma", "a histogram that asks to be");
    a.eq(legendPlots(newInstance("ichimoku", [])).map(p => p.part).join(), "conv,base,lag,a,b");
    // where they are drawn
    a.ok(!shownOn(newInstance("pdl", []), "1wk") && shownOn(newInstance("pdl", []), "5m") && shownOn(newInstance("pdl", []), "1d"), "the previous day's lines: intraday and daily");
    a.ok(!shownOn(newInstance("hl52", []), "5m") && shownOn(newInstance("hl52", []), "1d"), "52 weeks: never on minutes");
    a.eq(["1m", "15m", "30m", "60m", "1d", "1wk", "1mo"].map(autoPivotPeriod).join(), "day,day,week,week,month,year,year");
    const eq = { instrumentType: "EQUITY" };
    a.near(annualFactor("1d", eq), Math.sqrt(252), 1e-12); a.near(annualFactor("1d", { instrumentType: "CRYPTOCURRENCY" }), Math.sqrt(365), 1e-12);
    a.near(annualFactor("1wk", eq), Math.sqrt(52), 1e-12); a.near(annualFactor("1mo", eq), Math.sqrt(12), 1e-12);
    a.near(annualFactor("5m", eq), Math.sqrt(252 * 78), 1e-9, "78 five-minute bars a US session"); a.near(annualFactor("60m", { instrumentType: "FUTURE" }), Math.sqrt(252 * 23), 1e-9);
    a.near(annualFactor("1h", { instrumentType: "CRYPTOCURRENCY" }), Math.sqrt(365 * 24), 1e-9);
    const nse = { instrumentType: "EQUITY", currentTradingPeriod: { regular: { start: 0, end: 375 * 60 } } };
    a.near(annualFactor("5m", nse), Math.sqrt(252 * 75), 1e-9, "NSE's 375-minute session from the meta, not the US 390");
    const early = { instrumentType: "EQUITY", currentTradingPeriod: { regular: { start: 0, end: 210 * 60 } } };
    a.near(annualFactor("5m", early), Math.sqrt(252 * 78), 1e-9, "an early close's session is not the ordinary day: US 390");
    // the tracker's parameters for the bars on screen
    const ctx = { interval: "1d", meta: eq, project: t => "2025-03-01" };
    a.eq(calcParamsOf(newInstance("pivots", []), ctx).per, "month"); a.eq(calcParamsOf(newInstance("pivots", [], { params: { per: "day" } }), ctx).per, "day");
    a.eq(calcParamsOf(newInstance("avwap", [], { params: { t: 1 } }), ctx).from, "2025-03-01"); a.eq(calcParamsOf(newInstance("avwap", []), ctx).from, null, "no anchor: nothing");
    a.near(calcParamsOf(newInstance("hv", []), ctx).ann, Math.sqrt(252), 1e-12);
    // a canvas kind needs neither a calc nor plots; an overlay still does
    registerKind("t36c", { name: "T", short: "T", group: "volume", place: "canvas", plots: [] }); a.eq(kindOf("t36c").place, "canvas"); unregisterKindForTests("t36c");
    let threw = false; try{ registerKind("t36o", { name: "T", short: "T", group: "trend", place: "overlay", plots: [] }); }catch(e){ threw = true; }
    a.ok(threw, "an overlay without a calc and plots is refused");
    a.eq(dotRadius(1), 1.5); a.eq(dotRadius(4), 3.75);
  });

  t.test("item 36 part 2: every kind of the library is drawn (overlay series or its own pane), takes a live tick and stays equal to a full recompute", a => {
    for(const kind of kindIds()){
      const k = kindOf(kind);
      if(k.place === "canvas") continue;
      const intraday = !!k.intradayOnly;
      const params = kind === "avwap" ? { t: null } : {};
      const inst = newInstance(kind, [], { params });
      if(kind === "avwap") inst.params.t = toLocalEpoch(bars(300)[120].time);
      const { f, m, v } = view([inst], intraday ? { interval: "5m", candles: bars(300, { intraday: true }) } : {});
      const charts = live(f);
      a.eq(charts.length, 1, kind + ": one chart (item 41 part 2)");
      if(k.place === "pane"){ a.eq(charts[0].panes().length, 2, kind + ": a pane of its own"); a.eq(json(v.paneKeys()), json([inst.id])); }
      else { a.eq(charts[0].panes().length, 1, kind + ": on the main pane"); a.eq(paneSeries(charts[0], 0).filter(s => s.kind === "Line").length, plotsOf(inst).filter(p => (p.type || "line") === "line").length, kind + ": a line series per line plot"); }
      const ctx = { interval: m.interval, intraday, meta: m.meta, project: t => t == null ? null : m.candles.find(b => toLocalEpoch(b.time) >= t)?.time ?? null };
      close(a, lastOf(v.values(inst.id)), lastOf(track(calcOf(inst), m.candles, calcParamsOf(inst, ctx)).vals), kind + " drawn");
      const l = m.candles[299], b = { ...l, close: l.close + 2.5, high: l.high + 2.5, volume: l.volume + 500 };
      v.tickBars(mergeLive(m.candles, [b]));
      close(a, lastOf(v.values(inst.id)), lastOf(track(calcOf(inst), m.candles, calcParamsOf(inst, ctx)).vals), kind + " after a tick");
      const nb = { ...b, time: intraday ? b.time + 300 : "2025-10-28", open: b.close, close: b.close - 1, ts: b.ts + 1 };
      v.tickBars(mergeLive(m.candles, [nb]));
      a.eq(v.barCount(), 301);
      close(a, lastOf(v.values(inst.id)), lastOf(track(calcOf(inst), m.candles, calcParamsOf(inst, ctx)).vals), kind + " after a new bar");
      a.ok(v.shownIndicators().items[inst.id], kind + ": its legend facts");
      v.dispose();
    }
  });

  t.test("item 36 part 2: Ichimoku: conversion and base are series; the spans (into the future), the cloud and the lagging span are its primitive's", a => {
    const inst = newInstance("ichimoku", []);
    const { f, m, v, raf } = view([inst]);
    const main = live(f)[0], lines = main.series.filter(s => s.kind === "Line");
    a.eq(lines.length, 2, "conversion and base"); a.eq(lines[0].primitives.length, 1, "the primitive rides on the first");
    const prim = v.indicatorPrimitive(inst.id), s = prim.spec(), n = 300, tr = track("ichimoku", m.candles, inst.params);
    a.eq(s.n, n); a.eq(s.lines.map(l => l.ahead).join(), "0,25,25", "lag, span A, span B: the spans 25 bars ahead");
    a.near(s.lines[1].at(n - 1 + 25), tr.l1[n - 1], 1e-9, "span A at the 25th bar past the last = the last bar's (conv + base) / 2");
    a.eq(s.lines[1].at(n + 25), null, "and no further"); a.eq(s.lines[0].at(n - 1), null, "the lagging span stops 25 bars before the end");
    a.near(s.lines[0].at(n - 26), m.candles[n - 1].close, 1e-12, "the last close, drawn 25 bars back");
    a.eq(s.fills[0].last, n - 1 + 25, "the cloud into the future too"); a.ok(s.fills[0].sign && s.fills[0].up !== s.fills[0].dn, "up / down colours by which span is above");
    // drawn: the cloud in the bottom layer, the three lines in the normal one, out to x = (n - 1 + 25) × 10 (the fake's spacing)
    main.timeScale().setVisibleLogicalRange({ from: 250, to: 340 }); raf.flush();
    const T1 = target(); prim.renderers().bottom.draw(T1);
    a.ok(T1.log.some(c => c[0] === "fill"), "the cloud filled");
    const T2 = target(); prim.renderers().normal.draw(T2);
    a.eq(T2.log.filter(c => c[0] === "stroke").length, 3, "three lines");
    a.eq(Math.max(...T2.log.filter(c => c[0] === "lineTo").map(c => c[1])), (n - 1 + 25) * 10, "drawn to the 25th bar past the last");
    // in the auto-scale while that part is in view
    const as = prim.autoscaleInfo(n, n + 30), fut = [...Array(25)].map((_, j) => [tr.l1[n - 25 + j], tr.l2[n - 25 + j]]).flat();
    a.near(as.priceRange.minValue, Math.min(...fut), 1e-9); a.near(as.priceRange.maxValue, Math.max(...fut), 1e-9);
    a.eq(prim.autoscaleInfo(0, 200), null, "nothing of it past the bars in that range");
    // hidden (the eye), and the % scale: nothing
    m.indHidden = { [inst.id]: true }; v.applyHidden(); a.eq(prim.spec(), null, "hidden");
    m.indHidden = {}; m.scalePct = true; a.eq(prim.spec(), null, "not in percent mode, as the lines");
    m.scalePct = false;
    // a tick moves the future spans with it; taken away: detached before its series goes
    const b = { ...m.candles[299], high: m.candles[299].high + 50, close: m.candles[299].close + 40 };
    v.tickBars(mergeLive(m.candles, [b]));
    a.near(prim.spec().lines[1].at(n - 1 + 25), track("ichimoku", m.candles, inst.params).l1[n - 1], 1e-9, "the future follows the tick");
    m.indicators = []; v.syncIndicators();
    a.ok(!main.removedWithPrimitive, "the primitive went first"); a.eq(lines[0].primitives.length, 0);
    // the CSV has all five
    const w = view([inst]).v.exportData();
    a.eq(exportTable({ bars: w.drawn, interval: "1d", indicators: w.indicators }).header.slice(7).join(), "ichimoku_conversion,ichimoku_base,ichimoku_lagging,ichimoku_span_a,ichimoku_span_b");
  });

  t.test("item 36 part 2: shaded bands (Bollinger, Keltner, Donchian, VWAP ±1σ); VWAP's bands made and taken away with its parameter", a => {
    for(const kind of ["bb", "kc", "dc"]){
      const inst = newInstance(kind, []);
      const { f, m, v } = view([inst]);
      const s = v.indicatorPrimitive(inst.id).spec(), up = v.values(inst.id).up, lo = v.values(inst.id).lo;
      a.eq(s.fills.length, 1, kind); a.eq(s.lines.length, 0, kind + ": its lines are series");
      a.eq(json(s.fills[0].at(299)), json([up[299], lo[299]]), kind + ": between its upper and lower band");
      a.ok(/rgba\(.*0\.07\)/.test(s.fills[0].up), kind + ": its band colour, faint: " + s.fills[0].up);
    }
    const vw = newInstance("vwap", []);
    const { f, m, v, raf } = view([vw], { interval: "5m", candles: bars(300, { intraday: true }) });
    const count = () => live(f)[0].series.filter(s => s.kind === "Line").length;
    a.eq(count(), 5, "VWAP and four bands"); a.ok(v.indicatorPrimitive(vw.id), "its ±1σ band shaded");
    a.eq(v.shownIndicators().items[vw.id].values.length, 1, "one value in its legend row");
    m.indicators = [{ ...vw, params: { ...vw.params, bands: 0 } }]; v.syncIndicators();
    a.eq(count(), 1, "no bands: the one line"); a.eq(v.indicatorPrimitive(vw.id), null); a.ok(!live(f)[0].removedWithPrimitive);
    a.ok(Array.isArray(v.values(vw.id)), "the one-line tracker again");
    m.indicators = [{ ...vw, params: { ...vw.params, bands: 1 } }]; v.syncIndicators();
    a.eq(count(), 3, "±1σ only");
    const d = v.exportData();
    a.eq(exportTable({ bars: d.drawn, interval: "5m", indicators: d.indicators }).header.slice(7).join(), "vwap,vwap_upper_1,vwap_lower_1");
  });

  t.test("item 41 part 3 (item 26 fix round 1 on 5.x): reviseBars(from) replaces only the points that changed, in place (update(point, true)): no series set again, and every series then holds what a fresh view of the same bars holds (candles and Heikin-Ashi, volume, SMA, Bollinger, Ichimoku with its lagging line 26 bars back, RSI, MACD's histogram, a volume pane); the range kept; the crosshair down for the batch; a series set again when more than 64 of its points changed; everything set again without `from` or while the library conflates bars", a => {
    const sma = newInstance("sma", []), bb = newInstance("bb", [sma]), ich = newInstance("ichimoku", [sma, bb]), rsi = newInstance("rsi", [sma, bb, ich]);
    const macd = newInstance("macd", [sma, bb, ich, rsi]), volma = newInstance("volma", [sma, bb, ich, rsi, macd]);
    const insts = [sma, bb, ich, rsi, macd, volma];
    const { f, m, v, raf } = view(insts);
    const chart = live(f)[0], seriesOf = c => c.series.filter(s => !s.removed), data = c => json(seriesOf(c).map(s => `${s.kind}:${json(s.data)}`).sort());   // a type swap re-adds series: compared as a set
    // what the Ichimoku primitive draws (its lagging line 26 bars back, the spans 25 bars ahead) at bars 230-324
    const ichDrawn = w => { const s = w.indicatorPrimitive(ich.id).spec(), js = Array.from({ length: 95 }, (_, k) => 230 + k);
      return json([s.lines.map(l => js.map(j => l.at(j))), s.fills.map(x => js.map(j => x.at(j)))]); };
    const fresh = over => { const w = view(insts, { candles: m.candles.map(b => ({ ...b })), ...over }); const d = data(live(w.f)[0]) + ichDrawn(w.v); w.v.dispose(); return d; };
    const drawnNow = () => data(chart) + ichDrawn(v);
    a.ok(seriesOf(chart).length >= 14, `main, volume, the overlays' lines, three panes (${seriesOf(chart).length} series)`);
    // Yahoo's rows of bars 290-298 (the last bar, 299, is the forming one: untouched), as settleClosed writes them
    const settle = (from, to, d) => { for(let i = from; i <= to; i++){ const b = m.candles[i]; m.candles[i] = { ...b, close: b.close + d, high: b.high + d + 0.5, low: b.low - 0.25, volume: b.volume + 700 }; } };
    chart.timeScale().setVisibleLogicalRange({ from: 180, to: 299 }); raf.flush();
    const range0 = json(chart.timeScale().getVisibleLogicalRange());
    chart.hover(250, 20, 0);                                // a pointer on the main pane
    const arrays = seriesOf(chart).map(s => s.data), st0 = { ...v.stats }, ichAt0 = ichDrawn(v);
    settle(290, 298, 2.5);
    a.ok(v.reviseBars(290), "revised");
    a.ok(seriesOf(chart).every((s, k) => s.data === arrays[k]), "no series set again (setData): every point replaced in place");
    a.eq(v.stats.revisions, st0.revisions + 1); a.eq(v.stats.reviseFull, st0.reviseFull); a.eq(v.stats.revisedSets, st0.revisedSets);
    a.ok(v.stats.revisedPoints - st0.revisedPoints >= 30, `points replaced (${v.stats.revisedPoints - st0.revisedPoints})`);
    a.ok(v.stats.revisedPoints - st0.revisedPoints < 200, "only those that changed");
    a.eq(drawnNow(), fresh({}), "every series holds what a fresh view of the same bars holds");
    const ichNow = ichDrawn(v);
    a.ok(ichNow !== ichAt0, "Ichimoku's primitive draws the new values (its lagging line 26 bars back, its spans ahead)");
    a.eq(v.stats.crossDowns, st0.crossDowns + 1, "the crosshair down for the batch"); a.ok(chart.cross && chart.cross.synthetic, "and put back");
    a.eq(json(chart.timeScale().getVisibleLogicalRange()), range0, "the same bars in view");
    // Heikin-Ashi: a revised bar's recursion carries to the last bar
    m.type = "ha"; v.setType("ha"); raf.flush();
    const arr2 = seriesOf(chart).map(s => s.data);
    settle(296, 298, -4);
    v.reviseBars(296);
    a.ok(seriesOf(chart).every((s, k) => s.data === arr2[k]), "Heikin-Ashi: in place too");
    a.eq(drawnNow(), fresh({ type: "ha" }), "Heikin-Ashi: as a fresh view");
    // many changed points (a revision far back): those series set again, the rest in place, the same result
    const st1 = { ...v.stats };
    settle(150, 298, 1);
    v.reviseBars(150);
    a.ok(v.stats.revisedSets > st1.revisedSets, "the averages over 149 changed bars: set again"); a.eq(v.stats.reviseFull, st1.reviseFull);
    a.eq(drawnNow(), fresh({ type: "ha" }), "the same as a fresh view");
    // no `from` (an older caller): every series set again (4.2's way)
    const arr3 = seriesOf(chart).map(s => s.data);
    v.reviseBars();
    a.eq(v.stats.reviseFull, st1.reviseFull + 1); a.ok(seriesOf(chart)[0].data !== arr3[0], "the main series set again");
    // the library conflating bars (5.1+'s enableConflation, under one bar a pixel): it refuses a historical update
    chart.applyOptions({ timeScale: { enableConflation: true } });
    const ts = chart.timeScale(), was = ts.logicalToCoordinate;
    ts.logicalToCoordinate = l => { const x = was(l); return x == null ? x : x * 0.05; };       // 0.5 px a bar
    settle(297, 298, 3);
    v.reviseBars(297);
    a.eq(v.stats.reviseFull, st1.reviseFull + 2, "conflating: everything set again");
    ts.logicalToCoordinate = was;
    a.eq(drawnNow(), fresh({ type: "ha" }), "and right");
    settle(297, 298, 1);
    v.reviseBars(297);
    a.eq(v.stats.reviseFull, st1.reviseFull + 2, "at one bar a pixel or more: in place again");
    // a historical update the library throws on: everything set again, nothing left half done
    const main0 = seriesOf(chart)[0], up = main0.update;
    main0.update = function(b, h){ if(h) throw new Error("refused"); return up.call(this, b, h); };
    settle(297, 298, 1);
    v.reviseBars(297);
    main0.update = up;
    a.eq(v.stats.reviseFull, st1.reviseFull + 3, "a refused update: everything set again"); a.eq(drawnNow(), fresh({ type: "ha" }), "and right");
    v.dispose();
  });

  t.test("item 41 part 3 fix (found live on BTC-USD 1m: 34, 48, 62 points in three revisions a minute apart): revisions in a row with the stream's ticks between hand over the same few points each time. 5.3.0 writes a field of its own (`th`) onto a point object it is given, so a point the app keeps (the indicators' output) compared unequal at every later revision, one bar more each minute: the app hands the library copies", a => {
    const sma = newInstance("sma", []), bb = newInstance("bb", [sma]), rsi = newInstance("rsi", [sma, bb]), macd = newInstance("macd", [sma, bb, rsi]);
    const { f, m, v, raf } = view([sma, bb, rsi, macd], { interval: "5m", candles: bars(400, { intraday: true }), ind: { vol: true } });
    const per = [];
    // the points the app keeps (each indicator's output, every part) that carry the library's field
    const marked = () => Object.values(v.indCache()).flatMap(out => Array.isArray(out) ? [out] : Object.values(out || {}).filter(Array.isArray))
                                                    .reduce((n, arr) => n + arr.filter(p => p && typeof p === "object" && "th" in p).length, 0);
    for(let r = 0; r < 4; r++){
      // a bar's worth of the stream's trades: the forming bar moves, then the next bar opens
      let last = m.candles[m.candles.length - 1];
      for(let k = 1; k <= 5; k++) v.tickBars(mergeLive(m.candles, [{ ...last, close: last.close + 0.1 * k, high: Math.max(last.high, last.close + 0.1 * k) }]));
      last = m.candles[m.candles.length - 1];
      v.tickBars(mergeLive(m.candles, [{ ...last, time: last.time + 300, open: last.close, high: last.close + 0.2, low: last.close - 0.2, close: last.close + 0.1, volume: 0 }]));
      a.eq(marked(), 0, `round ${r + 1}, after the ticks: no kept point carries the library's field`);
      // Yahoo's own row of the bar the stream just closed (settleClosed), revised in place
      const i = m.candles.length - 2;
      m.candles[i] = { ...m.candles[i], close: m.candles[i].close + 0.05, volume: 1234 };
      const s0 = { ...v.stats };
      a.ok(v.reviseBars(i), `revision ${r + 1}`);
      per.push(v.stats.revisedPoints - s0.revisedPoints);
      a.eq(v.stats.revisedSets, s0.revisedSets, `revision ${r + 1}: no series set again`); a.eq(v.stats.reviseFull, s0.reviseFull);
      a.eq(marked(), 0, `revision ${r + 1}: no kept point carries it`);
    }
    a.eq(per.join(), Array(4).fill(per[0]).join(), `the same points at every revision (${per.join(", ")}), not one bar more each time`);
    // more ticks, then a type swap: it sets the series again from what the view keeps (the volume's volData among them),
    // and nothing it hands the library carries the field either
    const last = m.candles[m.candles.length - 1];
    for(let k = 1; k <= 3; k++) v.tickBars(mergeLive(m.candles, [{ ...last, close: last.close - 0.1 * k, low: Math.min(last.low, last.close - 0.1 * k), volume: 50 * k }]));
    m.type = "line"; v.setType("line"); raf.flush();
    const sets = live(f)[0].series.filter(s => !s.removed);
    a.ok(sets.some(s => s.kind === "Histogram" && s.data.length === m.candles.length), "the volume is on");
    a.eq(sets.reduce((n, s) => n + s.data.filter(p => "th" in p).length, 0), 0, "after a type swap: no point set again carries it");
    // the control: the stand-in library writes its field onto what it is given, as 5.3.0 does
    const s = live(f)[0].series.find(x => !x.removed && x.kind === "Line"), p = { time: s.data.at(-1).time, value: 1 };
    s.update(p, true);
    a.ok("th" in p && !("th" in s.data.at(-1)), "the stand-in marks the point it is given and keeps its own (5.3.0's `th`)");
    v.dispose();
  });

  t.test("#41 fix round 1 (a checker's finding): on a D chart 5.3.0's update() also rewrites the \"YYYY-MM-DD\" time of the point object it is given into {day, month, year}; every point the app keeps (the indicators' output, every part) still holds its bar's date string after the ticks of a forming day, a new day and a revision, and the view then holds what a fresh view of the same bars holds", a => {
    const sma = newInstance("sma", []), bb = newInstance("bb", [sma]), rsi = newInstance("rsi", [sma, bb]), macd = newInstance("macd", [sma, bb, rsi]);
    const insts = [sma, bb, rsi, macd];
    const { f, m, v, raf } = view(insts, { ind: { vol: true } });
    const chart = live(f)[0];
    const kept = () => Object.values(v.indCache()).flatMap(out => Array.isArray(out) ? [out] : Object.values(out || {}).filter(Array.isArray)).flat()
                                                  .filter(p => p && typeof p === "object");
    const objectTimes = () => kept().filter(p => typeof p.time !== "string").length;
    const nextDay = s => new Date(Date.parse(s + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);
    a.ok(kept().length > 1000, `the indicators' points kept (${kept().length})`); a.eq(objectTimes(), 0, "every kept time a date string at the load");
    // the forming day's ticks, then the next day opens
    let last = m.candles[m.candles.length - 1];
    for(let k = 1; k <= 4; k++) v.tickBars(mergeLive(m.candles, [{ ...last, close: last.close + 0.3 * k, high: Math.max(last.high, last.close + 0.3 * k) }]));
    last = m.candles[m.candles.length - 1];
    v.tickBars(mergeLive(m.candles, [{ ...last, time: nextDay(last.time), open: last.close, high: last.close + 1, low: last.close - 1, close: last.close + 0.5, volume: 10 }]));
    a.ok(chart.series.some(s => !s.removed && s.updates.length > 0), "the ticks went through update()");
    a.eq(objectTimes(), 0, "after the ticks: every kept time still a date string");
    // Yahoo's own row of the day before, revised in place (update(point, true))
    const i = m.candles.length - 2;
    m.candles[i] = { ...m.candles[i], close: m.candles[i].close + 0.75, high: m.candles[i].high + 0.75, volume: 4321 };
    const s0 = { ...v.stats };
    a.ok(v.reviseBars(i), "revised");
    a.ok(v.stats.revisedPoints > s0.revisedPoints && v.stats.revisedSets === s0.revisedSets && v.stats.reviseFull === s0.reviseFull, "in place");
    a.eq(objectTimes(), 0, "after the revision: every kept time still a date string");
    // a later tick finds every kept point at its bar again (a point whose time became an object would be dropped or
    // misplaced by paneData's time match), and the series hold what a fresh view of the same bars holds
    last = m.candles[m.candles.length - 1];
    v.tickBars(mergeLive(m.candles, [{ ...last, close: last.close - 0.2, low: Math.min(last.low, last.close - 0.2) }]));
    a.eq(objectTimes(), 0, "after one more tick: still");
    const seriesOf = c => c.series.filter(s => !s.removed), data = c => json(seriesOf(c).map(s => `${s.kind}:${json(s.data)}`).sort());
    const w = view(insts, { candles: m.candles.map(b => ({ ...b })), ind: { vol: true } });
    a.eq(data(chart), data(live(w.f)[0]), "every series as a fresh view of the same bars");
    w.v.dispose();
    // the control: the stand-in rewrites the date of the object it is given (and keeps its own copy with the string)
    const s = seriesOf(chart).find(x => x.kind === "Line"), p = { time: s.data.at(-1).time, value: 1 };
    s.update(p, true);
    a.ok(typeof p.time === "object" && p.time.year > 2000 && typeof s.data.at(-1).time === "string", "the stand-in rewrites the handed-in date as 5.3.0 does");
    v.dispose();
  });

  t.test("final audit A8: a primitive's repaint with nothing moved converts nothing again (4.2 repaints a pane on every move over a hovered price line); a changed value alone is converted again; a pan or another price mapping starts afresh; every draw equals a fresh primitive's", a => {
    const ich = newInstance("ichimoku", []), bb = newInstance("bb", [ich]), rsi = newInstance("rsi", [ich, bb]);
    const { f, m, v, raf } = view([ich, bb, rsi]);
    const draw = p => { const T1 = target(), T2 = target(); p.renderers().bottom.draw(T1); p.renderers().normal.draw(T2); return json([T1.log, T2.log]); };
    const seriesOf = p => live(f).flatMap(c => c.series.map(s => [c, s])).find(([, s]) => s.primitives.includes(p));
    // the reference: a fresh primitive on the same chart, series and spec (no memory of an earlier draw)
    const fresh = p => { const [chart, series] = seriesOf(p), q = createIndicatorPrimitive(() => p.spec()); q.attached({ chart, series, requestUpdate(){} }); return draw(q); };
    const prims = [ich, bb, rsi].map(x => v.indicatorPrimitive(x.id));
    a.ok(prims.every(Boolean) && prims.every(p => seriesOf(p)), "three primitives, each on its series");
    for(const c of live(f)) c.timeScale().setVisibleLogicalRange({ from: 150, to: 330 });
    raf.flush();
    const n0 = prims.map(p => p.convStats());
    const d1 = prims.map(draw), c1 = prims.map(p => p.convStats());
    prims.forEach((p, k) => { a.eq(d1[k], fresh(p), `draw ${k}: a fresh primitive's`); a.ok(c1[k].x > n0[k].x && c1[k].y > n0[k].y + 100, `draw ${k} converts its points`); });
    // a repaint with nothing moved: the same calls, no conversion
    const d2 = prims.map(draw), c2 = prims.map(p => p.convStats());
    prims.forEach((p, k) => { a.eq(d2[k], d1[k], `repaint ${k}: the same`); a.eq(`${c2[k].x}/${c2[k].y}`, `${c1[k].x}/${c1[k].y}`, `repaint ${k}: nothing converted again`); });
    // a live tick: the last bar's values alone are converted again, and the draw is a fresh one's
    const l = m.candles[299]; v.tickBars(mergeLive(m.candles, [{ ...l, close: l.close + 3, high: l.high + 4 }]));
    const d3 = prims.map(draw), c3 = prims.map(p => p.convStats());
    prims.forEach((p, k) => { a.eq(d3[k], fresh(p), `after a tick ${k}: a fresh primitive's`); a.ok(d3[k] !== d2[k], `after a tick ${k}: drawn anew`);
      a.ok(c3[k].y - c2[k].y > 0 && c3[k].y - c2[k].y <= 8, `after a tick ${k}: only the changed values converted (${c3[k].y - c2[k].y})`); a.eq(c3[k].x, c2[k].x, `after a tick ${k}: no x again`); });
    // another price mapping (the auto-scale moved): the probes see it, everything is converted afresh
    const [, sI] = seriesOf(prims[0]); const keep = sI.priceToCoordinate; sI.priceToCoordinate = p => p * 2 + 1;
    a.eq(draw(prims[0]), fresh(prims[0]), "another price mapping: a fresh draw"); a.ok(prims[0].convStats().y - c3[0].y > 100, "converted afresh");
    sI.priceToCoordinate = keep;
    a.eq(draw(prims[0]), fresh(prims[0]), "and back");
    // a pan and a zoom: the time mapping moved (the fake's own x of a bar is fixed: the library's moves with the range)
    for(const c of live(f)){ const ts = c.timeScale(), was = ts.logicalToCoordinate; ts.logicalToCoordinate = l => { const x = was(l); return x == null ? x : x * 0.5 - 300; }; ts.setVisibleLogicalRange({ from: 90, to: 270 }); }
    raf.flush();
    prims.forEach((p, k) => a.eq(draw(p), fresh(p), `after a pan ${k}: a fresh primitive's`));
    v.dispose();
  });

  t.test("final audit A8 / item 41 part 2: a live tick with a crosshair up takes it down for its batch of update() calls (5.3.0 re-ran it after each one, with a hovered-object hit test that rebuilt each updated series over all its bars: 61-68 ms a tick on Max D) and puts it back after at the same bar and pixel, in the same pane; the pointer's last event is handed on; with none up nothing is touched; no scale is held any more", a => {
    const sma = newInstance("sma", []), bb = newInstance("bb", [sma]), rsi = newInstance("rsi", [sma, bb]);
    const raf = frames(), f = fakeLwc({ raf, priceModel: true }), m = model({ indicators: [sma, bb, rsi] }), H = paneHosts();
    const handed = [];
    const v = createChartView({ hosts: H.hosts, model: m, handlers: { crosshair(p, key){ handed.push([key, p.time]); } }, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = live(f)[0];
    const seen = [], scales = [];
    for(const s of main.series){ const u = s.update; s.update = function(b){ seen.push({ s, up: !!main.cross }); return u.call(this, b); }; }
    for(const i of [0, 1]) for(const id of ["right", "vol"]){ const ps = main.priceScale(id, i), ap = ps.applyOptions; ps.applyOptions = function(o){ if(o && "autoScale" in o) scales.push(id + i); return ap.call(this, o); }; }
    const tick = k => { const l = m.candles[m.candles.length - 1], c = +(l.close * k).toFixed(2); seen.length = 0; scales.length = 0; handed.length = 0;
                        v.tickBars(mergeLive(m.candles, [{ ...l, close: c, high: Math.max(l.high, c), low: Math.min(l.low, c) }])); };
    // no crosshair up: nothing taken down
    const d0 = v.stats.crossDowns;
    tick(1.01);
    a.ok(seen.length > 6 && seen.every(x => !x.up), "every series updated, no crosshair"); a.eq(v.stats.crossDowns, d0, "nothing taken down"); a.eq(handed.length, 0);
    // the pointer rests on the main pane, bar 250, 40 px down: a 30 % drop moves the price scale
    main.hover(250, 40);
    const t250 = m.candles[250].time;
    a.eq(handed.at(-1)[0], "main");
    tick(0.7);
    a.ok(seen.length > 6 && seen.every(x => !x.up), "every update() ran with the crosshair down (nothing for the library to re-run)");
    a.eq(v.stats.crossDowns, d0 + 1, "taken down once for the batch");
    a.eq(scales.join(), "", "no scale held (A8's hold is gone)");
    a.ok(main.cross && main.cross.synthetic && main.cross.index === 250 && main.cross.pane === 0, "put back on bar 250 of the main pane");
    a.near(main.cross.y, 40, 1e-9, "at the same pixel (the price of that pixel on the new bars' scale)");
    a.near(main.mirrored.price, main.priceRange().hi - 40 * (main.priceRange().hi - main.priceRange().lo) / 100, 1e-9, "the price there now");
    a.eq(JSON.stringify(handed), JSON.stringify([["main", t250]]), "one event handed on after the change: the pointer's, at its bar");
    // the pointer on RSI's pane: put back in that pane, on RSI's line
    main.hover(260, 30, 1);
    a.eq(handed.at(-1)[0], rsi.id);
    tick(1.02);
    a.ok(seen.every(x => !x.up)); a.ok(main.cross && main.cross.index === 260 && main.cross.pane === 1, "put back in RSI's pane");
    a.eq(JSON.stringify(handed), JSON.stringify([[rsi.id, m.candles[260].time]]));
    // the layout's crosshair sync (another cell has the pointer): put back at its bar and price, nothing handed on
    main.hover(null); handed.length = 0;
    const t200 = m.candles[200].time;
    a.ok(v.crossTo(t200, 123.5), "the sync's crosshair");
    tick(0.99);
    a.ok(seen.every(x => !x.up), "taken down for the batch");
    a.eq(main.mirrored.time, t200); a.eq(main.mirrored.price, 123.5, "at the sync's price"); a.eq(handed.length, 0, "nothing handed on (cells.js renders a crossed cell's legend)");
    a.ok(v.crossTo(t200), "at the bar's close this time"); tick(1.01); a.eq(main.mirrored.price, m.candles[200].close, "the close of that bar after the tick");
    v.clearCrosshairs(); const d1 = v.stats.crossDowns; tick(1.01); a.eq(v.stats.crossDowns, d1, "cleared: nothing taken down");
    // a crosshair whose bar is not on screen (beside the bars: no time) stays up through the batch, as before
    main.cross = { index: 999, synthetic: false, y: 20, pane: 0 };
    for(const fn of [...main.subs.cross]) fn({ time: undefined, point: { x: 9990, y: 20 }, paneIndex: 0 });
    tick(1.01);
    a.ok(seen.every(x => x.up), "left up: it could not be put back"); a.eq(v.stats.crossDowns, d1);
    v.dispose();
  });

  t.test("final audit A8 fix round 1: the conversion memo is sized to the bars in view and kept from frame to frame (a pan or zoom frame marks it empty: no array as long as the bar index); every draw equals a fresh primitive's", a => {
    const ich = newInstance("ichimoku", []), bb = newInstance("bb", [ich]);
    const { f, v, raf } = view([ich, bb], { candles: bars(3000) });
    const draw = p => { const T1 = target(), T2 = target(); p.renderers().bottom.draw(T1); p.renderers().normal.draw(T2); return json([T1.log, T2.log]); };
    const seriesOf = p => live(f).flatMap(c => c.series.map(s => [c, s])).find(([, s]) => s.primitives.includes(p));
    const fresh = p => { const [chart, series] = seriesOf(p), q = createIndicatorPrimitive(() => p.spec()); q.attached({ chart, series, requestUpdate(){} }); return draw(q); };
    const prims = [ich, bb].map(x => v.indicatorPrimitive(x.id));
    const show = (from, to) => { for(const c of live(f)) c.userRange({ from, to }); raf.flush(); };
    show(2800, 2920);
    prims.forEach((p, k) => a.eq(draw(p), fresh(p), `draw ${k}`));
    const s0 = prims.map(p => p.convStats());
    // the draws' indices run from floor(from) - 1 to ceil(to) + 1: 123 here (the bar index is 2,921)
    prims.forEach((p, k) => a.eq(s0[k].kept, 123, `prim ${k}: kept for the window`));
    // a repaint with nothing moved converts nothing
    prims.forEach(p => draw(p));
    prims.forEach((p, k) => { const s = p.convStats(); a.eq(`${s.x}/${s.y}`, `${s0[k].x}/${s0[k].y}`, `prim ${k}: a repaint converts nothing`); });
    // twenty pan frames at the same zoom: the same arrays, each draw a fresh primitive's
    for(let i = 1; i <= 20; i++){ show(2800 - i * 7, 2920 - i * 7); prims.forEach((p, k) => a.eq(draw(p), fresh(p), `pan ${i}, prim ${k}`)); }
    prims.forEach((p, k) => a.eq(p.convStats().allocs, s0[k].allocs, `prim ${k}: no array made by the pans`));
    // out to every bar, then in again: the arrays follow the window's size
    show(0, 2999);
    prims.forEach((p, k) => a.eq(draw(p), fresh(p), `whole range, prim ${k}`));
    prims.forEach((p, k) => a.eq(p.convStats().kept, 3001, `prim ${k}: the whole range`));
    show(1000, 1120);
    prims.forEach((p, k) => a.eq(draw(p), fresh(p), `zoomed in, prim ${k}`));
    prims.forEach((p, k) => a.eq(p.convStats().kept, 123, `prim ${k}: back to the window's size`));
    v.dispose();
  });

  t.test("item 36 part 2: RSI's 30 / 50 / 70 guides (50 dotted) and shaded extremes; a volume pane coloured by direction and relative volume", a => {
    const rsi = newInstance("rsi", []), vol = newInstance("volma", [rsi]);
    const cs = bars(300); cs[250] = { ...cs[250], volume: 9000 };
    const { f, m, v, raf } = view([rsi, vol], { candles: cs });
    const rp = paneOf(live(f)[0], 1), vp = paneOf(live(f)[0], 2), lw = f.lwc;          // item 41 part 2: the chart's panes 1 and 2
    a.eq(rp.series[0].lines.map(l => `${l.options.price}:${l.options.lineStyle}`).join(), `70:${lw.LineStyle.Dashed},50:${lw.LineStyle.Dotted},30:${lw.LineStyle.Dashed}`);
    // #41 fix round 1: beside it, the crosshair's mirror (createCrossMirror)
    a.eq(rp.series[0].primitives.filter(p => !p.crossMirror).length, 1, "the shading primitive on the RSI line");
    a.eq(rp.series[0].primitives.filter(p => p.crossMirror).length, 1, "and the crosshair's mirror");
    const s = v.indicatorPrimitive(rsi.id).spec(), t = pal("dark");
    a.eq(`${s.levels.hi}/${s.levels.lo}`, "70/30"); a.near(s.levels.at(299), v.values(rsi.id)[299], 1e-12);
    a.ok(s.levels.band.includes("0.07") && s.levels.over.includes("0.24") && s.levels.under.includes("0.24"), "the band faint, the extremes stronger");
    // the extremes: a series all over 70 fills only above 70
    const T = target();
    rp.timeScale().setVisibleLogicalRange({ from: 0, to: 299 }); raf.flush();
    v.indicatorPrimitive(rsi.id).renderers().bottom.draw(T);
    a.ok(T.log.some(c => c[0] === "fillRect"), "the 30-70 band");
    const runs = fillRuns(target().ctx, [{ x: 0, a: 60, b: 70, ya: 60, yb: 70 }, { x: 10, a: 80, b: 70, ya: 80, yb: 70 }, { x: 20, a: 75, b: 70, ya: 75, yb: 70 }, { x: 30, a: 65, b: 70, ya: 65, yb: 70 }], "U", null, true);
    a.eq(runs, 3, "under, over (split where it crosses 70), under: only the run over 70 is filled (no colour below)");
    // the volume pane: its bars by direction, solid at twice its 20-bar average or more
    const hist = vp.series.find(x => x.kind === "Histogram"), rv = v.values(vol.id).rv;
    a.ok(rv[250] >= 2, "bar 250's relative volume: " + rv[250].toFixed(2));
    a.eq(hist.data[250].color, volPaneColor(cs[250], rv[250], 2, t)); a.eq(hist.data[250].color, cs[250].close >= cs[250].open ? t.up : t.down, "solid");
    a.eq(hist.data[251].color, cs[251].close >= cs[251].open ? t.volUp : t.volDn, "an ordinary bar: the volume colours");
    a.eq(hist.options.priceFormat.type, "volume"); a.eq(vp.series.find(x => x.kind === "Line").options.priceFormat.type, "volume", "its axis in volumes");
    // #41 fix round 1: the pointer on RSI's pane: the volume pane's mirrored crosshair at its average (its first line, as
    // 4.2.0's crosshair mirroring), its label in volumes (its scale's format: its first series')
    live(f)[0].hover(260, 10, 1);
    const ms = vp.series.flatMap(x => x.primitives).find(p => p.crossMirror).spec(), ma = v.values(vol.id).ma[260];
    a.eq(ms.v, ma); a.eq(ms.text, `${(ma / 1000).toFixed(2)}K`, "in volumes, as its axis");
    live(f)[0].hover(null);
    // a tick: the last bar recoloured in place
    const l = m.candles[299], b = { ...l, volume: 50000, close: l.open + 1 };
    v.tickBars(mergeLive(m.candles, [b]));
    a.eq(hist.data[299].color, t.up, "the tick's bar now five times its average, up: solid up"); a.eq(hist.data[299].value, 50000);
  });

  t.test("item 36 part 2: anchored VWAP from the clicked bar (projected like a drawing's anchor); pivots by the interval; the canvas kinds are listed, not drawn", a => {
    const cs = bars(300), at = 120;
    const av = newInstance("avwap", [], { params: { t: toLocalEpoch(cs[at].time) } });
    const { f, m, v } = view([av]);
    const vals = v.values(av.id);
    a.eq(vals[at - 1], null, "nothing before the anchor");
    a.near(vals[at], (cs[at].high + cs[at].low + cs[at].close) / 3, 1e-9, "its own typical price at the anchor bar");
    let pv = 0, vv = 0; for(let i = at; i < 300; i++){ pv += (cs[i].high + cs[i].low + cs[i].close) / 3 * cs[i].volume; vv += cs[i].volume; }
    a.near(vals[299], pv / vv, 1e-9, "the volume-weighted mean from there");
    // an anchor before the bars loaded: nothing drawn (the row is hidden), never a VWAP from the wrong bar
    m.indicators = [{ ...av, params: { t: toLocalEpoch("2020-01-02") } }]; v.syncIndicators();
    a.ok(v.values(av.id).every(x => x == null), "outside the bars: none");
    // pivots: Auto on daily bars = the prior month's
    const pv2 = newInstance("pivots", []);
    const w = view([pv2]), feb = w.m.candles.findIndex(b => b.time === "2025-02-10"), jan = w.m.candles.filter(b => b.time.startsWith("2025-01"));
    const H = Math.max(...jan.map(b => b.high)), L = Math.min(...jan.map(b => b.low)), C = jan[jan.length - 1].close;
    a.near(w.v.values(pv2.id).p[feb], (H + L + C) / 3, 1e-9, "February's pivot from January"); a.eq(w.v.values(pv2.id).p[10], null, "none in the first month");
    a.eq(w.v.shownIndicators().items[pv2.id].values.map(x => x.label).join(), "R3,R2,R1,P,S1,S2,S3");
    // the volume profile is the overlay canvas's: listed with its facts, no series, no pane
    const vpi = newInstance("vp", []);
    const z = view([vpi]);
    a.eq(live(z.f).length, 1); a.eq(live(z.f)[0].series.filter(s => s.kind === "Line").length, 0);
    a.eq(json(z.v.shownIndicators().canvas), json([vpi.id])); a.ok(z.v.shownIndicators().items[vpi.id].canvas);
    a.eq(z.v.canvasIndicators().map(x => x.id).join(), vpi.id);
    a.eq(json(canvasInstances([vpi, av], "1d", false).map(x => x.id)), json([vpi.id]));
    const fred = view([vpi], { meta: { symbol: "FRED:DGS10" }, symbol: "FRED:DGS10" });
    a.eq(fred.v.canvasIndicators().length, 0, "not for a FRED series (no volume)");
  });

  t.test("item 36 fix round 1: on a future the previous day's lines and the pivots are its trade dates' (the chart hands the trackers time.js tradeDateRule of its meta); pivots' R2, R3, S2, S3 leave the price scale's auto-fit alone", a => {
    // CL=F-style 60m bars (exchange-local seconds): Friday's session from Thursday 18:00, Sunday 18:00 opens Monday's,
    // Monday 18:00 opens Tuesday's
    const E = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000, H = 3600;
    const b = (t, h, l, c) => ({ time: t, open: c, high: h, low: l, close: c, volume: 1, ts: t + 18000 });
    const cs = [b(E("2026-11-19") + 18 * H, 84, 83, 83.5), b(E("2026-11-20") + 2 * H, 85, 82, 84), b(E("2026-11-20") + 16 * H, 84.5, 83.8, 84.2),
                b(E("2026-11-22") + 18 * H, 83.7, 82.6, 83.4), b(E("2026-11-22") + 23 * H, 83.6, 83, 83.5),
                b(E("2026-11-23") + 10 * H, 83.9, 80, 80.5), b(E("2026-11-23") + 16 * H, 81, 80.1, 80.2),
                b(E("2026-11-23") + 18 * H, 80.4, 79.5, 79.6), b(E("2026-11-24") + 10 * H, 82, 79.9, 81.9)];
    const pd = newInstance("pdl", []), pv = newInstance("pivots", [pd], { params: { per: "day" } });
    const futMeta = { instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: 1795800000 };
    const fut = view([pd, pv], { candles: cs, interval: "60m", meta: futMeta });
    const nul = arr => json(arr.map(x => x ?? null));
    a.eq(nul(fut.v.values(pd.id).h), json([null, null, null, 85, 85, 85, 85, 83.9, 83.9]), "Monday's previous day is Friday's session, Tuesday's Monday's");
    a.eq(nul(fut.v.values(pd.id).l), json([null, null, null, 82, 82, 82, 82, 80, 80]), "Tuesday's low leaves out Monday 18:00 (79.5)");
    a.eq(nul(fut.v.values(pd.id).c), json([null, null, null, 84.2, 84.2, 84.2, 84.2, 80.2, 80.2]), "each session's last bar, not 23:00's");
    a.near(fut.v.values(pv.id).p[5], (85 + 82 + 84.2) / 3, 1e-9, "the pivots from the same session");
    a.eq(json(calcParamsOf(pd, { trade: { open: 64800, roll: true } })), json({ per: "day", rule: { open: 64800, roll: true } }));
    a.eq(json(calcParamsOf(newInstance("pivots", []), { interval: "60m" })), json({ per: "week", rule: null }), "no trade-date rule: calendar periods");
    // an equity on the same clock keeps its calendar days (its 18:00 bar would be after-hours, its Sunday none)
    const eq = view([pd], { candles: cs, interval: "60m", meta: { ...futMeta, instrumentType: "EQUITY" } });
    a.eq(eq.v.values(pd.id).l[5], 82.6, "calendar days for an equity");
    // pivots: P, R1 and S1 in the auto-fit, the outer levels drawn but with no say in it (yearly levels squashed AAPL M)
    const piv = view([pv], { candles: cs, interval: "60m", meta: futMeta });
    const lines = live(piv.f)[0].series.filter(s => s.kind === "Line" && !s.removed).slice(-7);
    a.eq(lines.length, 7);
    const base = () => ({ priceRange: { minValue: 80, maxValue: 85 } });
    a.eq(json(lines.map(s => s.options.autoscaleInfoProvider(base) ? "fit" : "-")), json(["-", "-", "fit", "fit", "fit", "-", "-"]), "R3 R2 out, R1 P S1 in, S2 S3 out");
    a.ok(lines.every(s => s.data.some(p => "value" in p)), "every level drawn");
    a.eq(json(kindOf("pivots").plots.filter(p => p.scale === false).map(p => p.part)), json(["r3", "r2", "s2", "s3"]));
  });

  t.test("item 36 part 2: the legend: several values in their colours with labels, a volume, a price-scaled pane value, the volume profile's row", a => {
    const shown = { overlays: ["p", "s"], canvas: ["vp"], panes: ["v", "atr"], vol: false, items: {
      p: { name: "Pivots Auto", tone: "sma50", values: [{ part: "r1", tone: "down", label: "R1" }, { part: "p", tone: "sma50", label: "P" }, { part: "s1", tone: "up", label: "S1" }] },
      s: { name: "ST 10 3", tone: "up", values: [{ part: "up", tone: "up" }, { part: "dn", tone: "down" }] },
      vp: { name: "VP 24 70%", tone: "bb", canvas: true, values: [] },
      v: { name: "Vol 20 2", short: "Vol", args: "20 2", values: [{ part: "vol", fmt: "vol" }, { part: "ma", fmt: "vol" }] },
      atr: { name: "ATR 14", short: "ATR", args: "14", values: [{ part: "", fmt: "price" }] } } };
    const L = legendLayout(shown);
    a.eq(L.lines.map(r => `${r.key}:${r.multi ? "multi" : r.canvas ? "canvas" : "one"}`).join(), "p:multi,s:multi,vp:canvas");
    const L2 = legendLayout({ ...shown, items: { ...shown.items, p: { ...shown.items.p, values: [{ ...shown.items.p.values[0], color: "#ff0000" }, ...shown.items.p.values.slice(1)] } } });
    a.ok(L.sig !== L2.sig, "a value's colour is in the signature (the row is built again)");
    const vals = { p: { r1: [1, 12.346], p: [1, 10], s1: [1, null] }, s: { up: [null, 5.5], dn: [null, null] }, vp: { poc: 10.5, vaLo: 9, vaHi: 12 },
                   v: { vol: [0, 1234567], ma: [0, 2e9] }, atr: [0, 0.0123] };
    const bar = { time: "2026-01-02", open: 1, high: 2, low: 0.5, close: 1.5, volume: 1 };
    const r = legendReadout(bar, null, 1, { priceHint: 2 }, L, key => vals[key]);
    a.eq(json(r.lines.p), json(["R1 12.35", "P 10.00", null]), "labelled, in the price's decimals; one without a value left out");
    a.eq(json(r.lines.s), json(["5.50", null]), "Supertrend: the trend's line only");
    a.eq(r.lines.vp, "POC 10.50 · VA 9.00 – 12.00");
    a.eq(json(r.panes.v), json(["1.23M", "2.00B"])); a.eq(json(r.panes.atr), json(["0.01"]), "ATR in the symbol's decimals");
    a.eq(legendReadout(bar, null, 1, {}, L, key => key === "vp" ? null : vals[key]).lines.vp, null, "no profile yet: its row hidden");
  });

  t.test("item 36 part 2: the volume profile's layer: computed at once for new bars, after 150 ms for a pan or a tick, at once for the chart image", async a => {
    const cs = bars(300).map((b, i) => ({ ...b, volume: i === 290 ? 50000 : 1000 }));
    let range = { from: 200, to: 299 }, setDataCount = 1;
    const x = newInstance("vp", []);
    const records = new Map(), model = { symbol: "AAPL", interval: "1d", indicators: [x], indHidden: {} };
    const inst = { model, disposed: false, layer(k, make){ if(!records.has(k)) records.set(k, make(inst)); return records.get(k); },
      view: { barCount: () => cs.length, barAt: i => cs[i], visibleLogicalRange: () => range, plotSize: () => ({ width: 1000, height: 500 }),
              priceToY: p => 600 - p, canvasIndicators: () => model.indicators.filter(y => y.kind === "vp"), get stats(){ return { mainSetDataCount: setDataCount }; } } };
    let redraws = 0, legends = 0;
    initVolumeProfile({ redraw: () => redraws++, refreshLegend: () => legends++ });
    a.eq(PROFILE_DEBOUNCE_MS, 150);
    a.ok(profileLayer.active(inst), "a profile to paint");
    a.eq(json(viewWindow(inst.view)), json({ from: 200, to: 299, n: 300 }));
    const c0 = profileStats.computes, T = target(), pal0 = pal("dark");
    profileLayer.paint(T.ctx, { pal: pal0, chart: inst });
    a.eq(profileStats.computes, c0 + 1, "computed at once the first time");
    const p = profileOf(inst, x.id), want = volumeProfile(cs.slice(200, 300), 0, 99, 24, 70);
    a.eq(json(p.rows.map(r => r.vol)), json(want.rows.map(r => r.vol))); a.eq(p.rows.length, 24, "24 rows");
    a.ok(p.poc === want.poc && p.pocPrice >= cs[290].low && p.pocPrice <= cs[290].high, "its point of control in bar 290's range (its volume)");
    a.eq(T.log.filter(c => c[0] === "fillRect").length, p.rows.filter(r => r.vol > 0).length, "a bar per row with volume");
    const widest = Math.max(...T.log.filter(c => c[0] === "fillRect").map(c => c[3]));
    a.near(widest, 250, 1e-9, "the point of control's row 25% of the plot wide");
    a.ok(T.log.some(c => c[0] === "lineTo" && c[1] === 1000), "the point of control's line across the plot");
    a.eq(json(profileReadout(inst, x.id)), json({ poc: p.pocPrice, vaLo: p.vaLowPrice, vaHi: p.vaHighPrice }));
    // a pan: still the old profile at the next paint, the new one 150 ms after the last change
    range = { from: 100, to: 199 };
    profileLayer.paint(target().ctx, { pal: pal0, chart: inst });
    a.eq(profileStats.computes, c0 + 1, "not at once"); a.eq(profileOf(inst, x.id), p, "the old one drawn meanwhile");
    await new Promise(r => setTimeout(r, 60));
    range = { from: 90, to: 199 };
    profileLayer.paint(target().ctx, { pal: pal0, chart: inst });
    await new Promise(r => setTimeout(r, 100));
    a.eq(profileStats.computes, c0 + 1, "the debounce starts again with each change");
    await new Promise(r => setTimeout(r, 120));
    a.eq(profileStats.computes, c0 + 2, "once, after it"); a.eq(profileOf(inst, x.id).from, 0); a.ok(redraws >= 1 && legends >= 1, "redrawn and the legend told");
    a.eq(json(profileOf(inst, x.id).rows.map(r => r.vol)), json(volumeProfile(cs.slice(90, 200), 0, 109, 24, 70).rows.map(r => r.vol)));
    // fix round 1: a crosshair moving over the chart after a zoom (the legend's readout and the overlay's paint on every
    // frame ask for the same profile) leaves the waiting timer alone: the profile comes 150 ms after the change, not 150 ms
    // after the pointer rests. A manual clock (the frames are 16 ms apart), so a throttled page cannot blur it.
    {
      const realST = globalThis.setTimeout, realCT = globalThis.clearTimeout, q = new Map();
      let clock = 0, seq = 0;
      const advance = ms => {
        const end = clock + ms;
        for(;;){
          let nx = null; for(const [id, e] of q) if(e.at <= end && (!nx || e.at < nx[1].at)) nx = [id, e];
          if(!nx) break;
          q.delete(nx[0]); clock = nx[1].at; nx[1].fn();
        }
        clock = end;
      };
      globalThis.setTimeout = (fn, ms) => { const id = ++seq; q.set(id, { fn, at: clock + (ms || 0) }); return id; };
      globalThis.clearTimeout = id => { q.delete(id); };
      try{
        const c1 = profileStats.computes, l1 = legends;
        range = { from: 120, to: 219 };
        let doneAt = null;
        for(let t = 0; t <= 320; t += 16){
          profileReadout(inst, x.id); profileLayer.paint(target().ctx, { pal: pal0, chart: inst });
          if(doneAt == null && profileStats.computes > c1) doneAt = t;
          advance(16);
        }
        a.eq(doneAt, 160, "computed in the first frame after 150 ms, while the readouts went on");
        a.eq(profileStats.computes, c1 + 1, "once"); a.ok(legends > l1, "the legend told");
        a.eq(json(profileOf(inst, x.id).rows.map(r => r.vol)), json(volumeProfile(cs.slice(120, 220), 0, 99, 24, 70).rows.map(r => r.vol)));
        // a pan that goes on (a new window every frame) still waits for its end: the debounce starts again with each change
        const c2 = profileStats.computes;
        for(let t = 0; t < 200; t += 16){ range = { from: 121 + t / 16, to: 220 + t / 16 }; profileReadout(inst, x.id); advance(16); }
        a.eq(profileStats.computes, c2, "nothing while the window keeps changing");
        advance(PROFILE_DEBOUNCE_MS);
        a.eq(profileStats.computes, c2 + 1, "once, 150 ms after its last change");
      } finally { globalThis.setTimeout = realST; globalThis.clearTimeout = realCT; }
    }
    // new bars (a load): at once; the chart image: at once
    const cB = profileStats.computes;
    setDataCount++;
    profileLayer.paint(target().ctx, { pal: pal0, chart: inst });
    a.eq(profileStats.computes, cB + 1, "new bars: at once");
    range = { from: 0, to: 99 };
    flushProfiles(inst);
    a.eq(profileStats.computes, cB + 2, "flushed for the image"); a.eq(json(profileOf(inst, x.id).rows.map(r => r.vol)), json(volumeProfile(cs.slice(0, 100), 0, 99, 24, 70).rows.map(r => r.vol)));
    // other parameters: at once; hidden: nothing to paint
    model.indicators = [{ ...x, params: { ...x.params, rows: 48 } }];
    profileLayer.paint(target().ctx, { pal: pal0, chart: inst });
    a.eq(profileOf(inst, x.id).rows.length, 48, "48 rows at once");
    model.indHidden = { [x.id]: true }; a.ok(!profileLayer.active(inst), "its eye closed: nothing");
    records.get([...records.keys()][0]).dispose();
  });

  /* ---------------- final audit A6 ---------------- */
  const E6 = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 1000, H6 = 3600;
  const bar6 = (t, h, l, c) => ({ time: t, open: c, high: h, low: l, close: c, volume: 10, ts: t + 18000 });
  const row6 = (time, h, l, c) => ({ time, open: c, high: h, low: l, close: c, volume: 1 });
  /** AAPL-like 5m bars of Tue Nov 24 and Wed Nov 25 (New York local) and the daily rows around them. */
  const aapl6 = () => [bar6(E6("2026-11-24") + 9.5 * H6, 352, 345.88, 350), bar6(E6("2026-11-24") + 15.9 * H6, 354.37, 353, 354.19),
                       bar6(E6("2026-11-25") + 9.5 * H6, 356, 350, 355), bar6(E6("2026-11-25") + 12 * H6, 356.5, 354, 355.2), bar6(E6("2026-11-25") + 15.9 * H6, 356.75, 355, 355.45)];
  const aaplDaily6 = () => [row6("2026-11-20", 354.34, 340.56, 342.56), row6("2026-11-23", 352.6, 345.44, 349.08), row6("2026-11-24", 354.4, 345.88, 354.07), row6("2026-11-25", 356.75, 345.13, 355.58)];
  const eqMeta6 = { symbol: "AAPL", instrumentType: "EQUITY", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: E6("2026-11-25") + 21 * H6 };

  t.test("final audit A6: period-ref.js: which rows a chart reads its prior periods from, how far back, with which Yahoo range, and when to ask again", a => {
    a.eq(json(["5m", "60m", "1d", "1wk", "1mo", null].map(refUnit)), json(["day", "day", null, "month", null, null]), "intraday: daily rows; W: monthly; D and M: their own bars");
    a.eq(refInterval("day"), "1d"); a.eq(refInterval("month"), "1mo");
    a.ok(refServes("day", "day") && refServes("year", "day") && refServes("month", "month") && refServes("year", "month"));
    a.ok(!refServes("week", "month") && !refServes("day", "month") && !refServes("day", null), "W's weekly pivots and its days: its own bars");
    // the reach: a week before the period before the first bar's
    a.eq(refReach(E6("2026-10-01") + 10 * H6, "day"), E6("2026-09-17"), "days: 14 days back");
    a.eq(refReach(E6("2026-10-01") + 10 * H6, "week"), E6("2026-09-14"), "Thu Oct 1: its week from Sep 28, the one before from Sep 21, a week more");
    a.eq(refReach("2026-10-05", "month"), E6("2026-08-25"), "September from Sep 1, a week more"); a.eq(refReach("2021-11-29", "year"), E6("2019-12-25"), "2020 from Jan 1");
    const now = E6("2026-11-30");
    a.eq(json(refRange("1d", E6("2026-09-17"), now)), json({ range: "3mo", reachS: now - 89 * 86400 }), "74 days: 3mo");
    a.eq(refRange("1d", E6("2024-11-01"), now).range, "5y", "a 60m chart's two years and a week: 5y"); a.eq(refRange("1mo", E6("2019-12-25"), now).range, "10y");
    a.eq(json(refRange("1mo", -1e12, now)), json({ range: "max", reachS: -Infinity }));
    // when to ask
    const need = { interval: "1d", unit: "day", per: "day", last: 20787, from: now - 70 * 86400, lack: false };
    const held = { ref: {}, newest: 20787, askedFor: 20787, reachS: now - 89 * 86400, at: 1e12, inflight: false, failedAt: null };
    a.eq(refDue(undefined, need, 1e12), "none"); a.eq(refDue({ ...held, inflight: true }, need, 1e12), null, "one in flight");
    a.eq(refDue(held, need, 1e12), null, "held and current");
    a.eq(refDue(held, { ...need, last: 20788 }, 1e12), "day", "a new trade date: the day that ended, final now");
    a.eq(refDue({ ...held, askedFor: 20788 }, { ...need, last: 20788 }, 1e12), null, "asked on that trade date already (Yahoo had no row of it yet): not again");
    a.eq(refDue({ ...held, newest: 20788 }, { ...need, last: 20788 }, 1e12), null, "the rows have that day");
    a.eq(refDue(held, { ...need, from: now - 100 * 86400 }, 1e12), "reach", "older bars in front: a wider range");
    a.eq(refDue(held, { ...need, lack: true }, 1e12 + LACK_RETRY_MS - 1), null); a.eq(refDue(held, { ...need, lack: true }, 1e12 + LACK_RETRY_MS), "lack", "a row Yahoo had not filled: again after 30 minutes");
    a.eq(refDue({ ...held, ref: null, failedAt: 1e12 }, need, 1e12 + RETRY_MS - 1), null, "a failure: not again at once");
    a.eq(refDue({ ...held, ref: null, failedAt: 1e12 }, need, 1e12 + RETRY_MS), "none", "after RETRY_MS");
    a.eq(refDue(held, null, 1e12), null);
    // fix round 1: a W chart's dividend basis moved since the monthly rows were asked (a dividend went ex): once
    const mNeed = { interval: "1mo", unit: "month", per: "year", last: "2026-11", from: null, lack: false, basis: "2026-11-02" };
    const mHeld = { ref: {}, newest: "2026-11", askedFor: "2026-11", reachS: -Infinity, at: 1e12, inflight: false, failedAt: null, basis: "2026-11-02" };
    a.eq(refDue(mHeld, mNeed, 1e12), null, "the same basis: nothing");
    a.eq(refDue(mHeld, { ...mNeed, basis: "2026-11-09" }, 1e12), "basis", "the bars' factors moved: asked again");
    a.eq(refDue({ ...mHeld, basis: "2026-11-09" }, { ...mNeed, basis: "2026-11-09" }, 1e12), null, "asked with it: not again");
    a.eq(refDue({ ...mHeld, basis: null }, mNeed, 1e12), null, "none recorded (an intraday chart's rows): no basis check");
    a.eq(refBasis([{ time: "2026-10-26", af: 0.99 }, { time: "2026-11-02", af: 0.995 }, { time: "2026-11-09" }]), "2026-11-02", "the newest bar with a factor");
    a.eq(refBasis([{ time: "2026-11-02", af: 1 + 1e-7 }, { time: "2026-11-09" }]), "", "float noise is no factor"); a.eq(refBasis([]), "");
  });

  t.test("final audit A6 fix round 1: a future's daily answer during its evening session: the next trade date's forming row (Yahoo stamps it with today's date) is left out, so it never takes the place of today's settled row", a => {
    const ny = { instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, symbol: "CL=F" };
    const Z = (d, h, m = 0) => E6(d) + h * H6 + m * 60;            // UTC
    const answer = (rmt, rows) => ({ meta: { ...ny, regularMarketTime: rmt, regularMarketPrice: rows[rows.length - 1][4] }, timestamp: rows.map(r => r[0]),
      indicators: { quote: [{ open: rows.map(r => r[4]), high: rows.map(r => r[1]), low: rows.map(r => r[2]), close: rows.map(r => r[3]), volume: rows.map(() => 1000) }],
                    adjclose: [{ adjclose: rows.map(r => r[3]) }] } });
    // Mon 2026-11-30 18:05 New York (23:05 UTC): Monday's settled row (00:00 New York) and the evening's row (stamped at the quote's time)
    const rows = [[Z("2026-11-25", 5), 84.27, 80.13, 83.68, 81.68], [Z("2026-11-27", 14, 30), 86.6, 82.57, 83.08, 84.09], [Z("2026-11-30", 5), 84.6, 82.9, 84.31, 83.45],
                  [Z("2026-11-30", 23, 5), 83.95, 83.75, 83.9, 83.8]];
    const mon = answer(Z("2026-11-30", 23, 5), rows), rule = tradeDateRule(mon.meta);
    a.eq(rule.open, 18 * H6, "CL=F: the session opens at 18:00 New York");
    const raw = parseCandles(mon, "1d");
    a.eq(raw[raw.length - 1].close, 83.9, "the bug: parseCandles keeps the later row of 2026-11-30, the evening's");
    const kept = parseCandles(withoutEveningRow(mon, rule), "1d");
    a.eq(json(kept.map(b => [b.time, b.close])), json([["2026-11-25", 83.68], ["2026-11-27", 83.08], ["2026-11-30", 84.31]]), "Monday's settled row stays");
    const tue = periodKey(Z("2026-11-30", 23, 5) - 5 * H6, "day", rule);          // the evening's bars: Tuesday's trade date
    a.eq(tue, E6("2026-12-01") / 86400);
    a.eq(json(periodLookup(kept, { per: "day", unit: "day", rule, asOf: tue }).prev(tue)), json({ h: 84.6, l: 82.9, c: 84.31, key: E6("2026-11-30") / 86400, last: E6("2026-11-30") / 86400, gap: false }),
         "Tuesday's previous day: Monday's settlement (was the evening's first minutes: 83.95 / 83.75 / 83.9)");
    a.ok(mon.timestamp.length === 4 && mon.indicators.quote[0].close.length === 4, "the answer itself untouched");
    // Yahoo sending one row of today only (the evening's, stamped 00:00): left out too; the rows then lack Monday
    const one = answer(Z("2026-11-30", 23, 5), [rows[0], rows[1], [Z("2026-11-30", 5), 83.95, 83.75, 83.9, 83.8]]);
    a.eq(parseCandles(withoutEveningRow(one, rule), "1d").map(b => b.time).join(), "2026-11-25,2026-11-27");
    // Sunday evening (22:45 New York): the row stamped Sunday is Monday's forming session: left out
    const sun = answer(Z("2026-11-30", 3, 45), [rows[0], rows[1], [Z("2026-11-29", 23, 0), 84.11, 82.72, 84.05, 83.45]]);
    a.eq(parseCandles(withoutEveningRow(sun, rule), "1d").map(b => b.time).join(), "2026-11-25,2026-11-27");
    // after midnight (00:34 Monday, as Yahoo answered on 2026-11-30): the session's row is stamped Monday: kept (forming, not final)
    const night = answer(Z("2026-11-30", 5, 34), [rows[0], rows[1], [Z("2026-11-30", 5), 84.32, 82.71, 84.09, 83.45]]);
    a.ok(withoutEveningRow(night, rule) === night, "not the evening: the answer as it is");
    // the evening with the forming row under the NEXT day's date (Tuesday 00:00, as Yahoo stamped Monday's after midnight): kept
    const nextDay = answer(Z("2026-11-30", 23, 5), [...rows.slice(0, 3), [Z("2026-12-01", 5), 83.95, 83.75, 83.9, 83.8]]);
    a.ok(withoutEveningRow(nextDay, rule) === nextDay, "a last row of another date than the quote's: nothing left out");
    a.eq(parseCandles(nextDay, "1d").map(b => b.time).join(), "2026-11-25,2026-11-27,2026-11-30,2026-12-01", "Monday's settled row and Tuesday's forming one apart");
    // the daytime session, an equity, FX: as they are
    a.ok(withoutEveningRow(answer(Z("2026-11-30", 18), rows.slice(0, 3)), rule) !== null && withoutEveningRow(answer(Z("2026-11-30", 18), rows.slice(0, 3)), rule).timestamp.length === 3, "13:00 New York: nothing left out");
    a.ok(withoutEveningRow(mon, null) === mon, "no rule (an equity, crypto)"); a.ok(withoutEveningRow(mon, { open: null, roll: true }) === mon, "FX: no evening open");
    // a Chicago-time future (17:00 Chicago): its evening the same
    const chi = { ...mon, meta: { ...mon.meta, exchangeTimezoneName: "America/Chicago", gmtoffset: -21600 } }, crule = tradeDateRule(chi.meta);
    a.eq(crule.open, 17 * H6); a.eq(withoutEveningRow(chi, crule).timestamp.length, 3, "17:05 Chicago: the evening row left out");
  });

  t.test("final audit A6 fix round 1: a view keeps the rows per interval: the monthly rows a W cell of the symbol asked for leave an intraday chart's daily rows alone (and the other way round); on W in total-return mode the monthly rows are read adjusted, as the M chart draws them", a => {
    const pd = newInstance("pdl", []);
    const { v, m } = view([pd], { candles: aapl6(), interval: "5m", meta: eqMeta6, symbol: "AAPL" });
    const need = v.periodRefNeed(), dailyRef = { symbol: "AAPL", interval: "1d", bars: aaplDaily6(), asOf: need.last };
    a.ok(v.setPeriodRef(dailyRef));
    a.eq(json(v.values(pd.id).c), json([349.08, 349.08, 354.07, 354.07, 354.07]), "the daily rows' official closes");
    const monthly = { symbol: "AAPL", interval: "1mo", bars: [row6("2025-11-01", 290, 250, 280), row6("2025-12-01", 288, 260, 272), row6("2026-11-01", 300, 270, 290)], asOf: "2026-11" };
    a.ok(!v.setPeriodRef(monthly), "a W cell's monthly rows handed to this 5m chart: nothing changes");
    a.eq(json(v.values(pd.id).c), json([349.08, 349.08, 354.07, 354.07, 354.07]), "the daily rows still read (was: the chart's own last 5-minute closes, 354.19)");
    a.ok(v.periodRefShown() === dailyRef, "the rows of its own interval"); a.ok(!v.setPeriodRef(dailyRef), "the same daily rows again: nothing");
    v.syncIndicators(); a.eq(v.values(pd.id).c[2], 354.07, "and after a full recompute");
    // W, pivots Auto (yearly), total return on: 2025's weeks drawn with factor 0.96; 2026's with none
    const wk = Array.from({ length: 60 }, (_, i) => { const t = new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10);
      return { time: t, open: 265, high: 270, low: 255, close: 265, volume: 1, ts: E6(t) + 14.5 * H6, ...(t < "2026" ? { af: 0.96 } : {}) }; });
    const pv = newInstance("pivots", []);
    const w = view([pv], { candles: wk, interval: "1wk", meta: eqMeta6, symbol: "AAPL", totalReturn: true });
    a.eq(w.v.totalReturnInfo().shown, true, "total-return bars drawn");
    const wn = w.v.periodRefNeed();
    a.eq(wn.basis, "2025-12-29", "the need names the bars' dividend basis: the newest bar with a factor");
    const months = [row6("2024-12-01", 1, 1, 1), ...Array.from({ length: 12 }, (_, i) => ({ ...row6(`2025-${String(i + 1).padStart(2, "0")}-01`, i === 3 ? 280 : 275, i === 6 ? 260 : 262, i === 11 ? 270 : 266), af: 0.96 })),
                    row6("2026-01-01", 268, 250, 262), row6("2026-02-01", 266, 252, 263)];
    a.ok(w.v.setPeriodRef({ symbol: "AAPL", interval: "1mo", bars: months, asOf: wn.last }));
    const i26 = wk.findIndex(b => b.time >= "2026");
    a.near(w.v.values(pv.id).p[i26], (280 + 260 + 270) * 0.96 / 3, 1e-9, "2026's weeks: 2025's adjusted high, low and close (P 259.2, was 270: raw rows over adjusted bars)");
    a.near(w.v.values(pv.id).p[wk.length - 1], 259.2, 1e-9);
    // total return off: the rows as traded, as the bars
    w.m.totalReturn = false; w.v.applyTotalReturn();
    a.near(w.v.values(pv.id).p[i26], (280 + 260 + 270) / 3, 1e-9, "as traded: P 270");
    // the 1d rows an intraday cell asked for leave this W chart's monthly rows alone
    a.ok(!w.v.setPeriodRef(dailyRef)); a.near(w.v.values(pv.id).p[i26], 270, 1e-9);
  });

  t.test("final audit A6: the chart's view says what its level kinds need (periodRefNeed) and takes the rows (setPeriodRef): the previous day's lines and the pivots from the daily bars, the chart's own bars before; another symbol's rows ignored; a tick equals a full recompute", a => {
    const pd = newInstance("pdl", []), pv = newInstance("pivots", [pd], { params: { per: "day" } }), sma = newInstance("sma", [pd, pv]);
    const told = [];
    const raf = frames(), f = fakeLwc({ raf }), m = model({ indicators: [pd, pv, sma], candles: aapl6(), interval: "5m", meta: eqMeta6, symbol: "AAPL" }), H = paneHosts();
    const v = createChartView({ hosts: H.hosts, model: m, handlers: { periodsWanted(){ told.push(1); } }, lwc: f.lwc, raf, palette: (th, sc) => pal(th, sc) });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const need = v.periodRefNeed();
    a.eq(json({ ...need, from: undefined }), json({ interval: "1d", unit: "day", per: "day", last: E6("2026-11-25") / 86400, lack: false }), "the daily rows, by the newest bar's day");
    a.eq(need.from, refReach(m.candles[0].time, "day"));
    a.eq(v.values(pd.id).c[2], 354.19, "before the rows: the chart's own last 5-minute close"); a.eq(v.values(pd.id).c[0], null);
    a.ok(v.setPeriodRef({ symbol: "AAPL", interval: "1d", bars: aaplDaily6(), asOf: need.last }), "the level kinds computed again");
    a.eq(json(v.values(pd.id).c), json([349.08, 349.08, 354.07, 354.07, 354.07]), "the official closes (Monday's on Tuesday's bars too)");
    a.near(v.values(pv.id).p[4], (354.4 + 345.88 + 354.07) / 3, 1e-12, "P 351.45 from the daily bar");
    a.ok(!v.setPeriodRef(v.periodRefShown()), "the same rows again: nothing");
    // a tick (the last bar again, then a new bar) through the trackers' tails: equal to a full recompute
    v.tickBars(mergeLive(m.candles, [{ ...m.candles[4], high: 357, close: 356.1 }]));
    v.tickBars(mergeLive(m.candles, [bar6(E6("2026-11-25") + 15.95 * H6, 356.3, 356, 356.2)]));
    const p0 = v.values(pv.id).p.slice();
    v.syncIndicators(); a.eq(json(v.values(pv.id).p), json(p0), "incremental = full");
    // another symbol's rows (a cell of another symbol, or rows left from the symbol before): the chart's own bars
    a.ok(v.setPeriodRef({ symbol: "MSFT", interval: "1d", bars: aaplDaily6(), asOf: need.last }));
    a.eq(v.values(pd.id).c[2], 354.19, "not this symbol's: ignored");
    // the handler: once after the instances changed (never inside the call), not for an SMA alone. Fix round 1: never
    // for new bars (a load's setData, a cached paint's: the loader asks after the load or the paint's revalidation)
    let pw = null;
    a.eq(told.length, 0); return Promise.resolve().then(() => {
      a.eq(told.length, 0, "setData's sync (new bars): not told");
      v.setData({ prec: 2, range: "fit" }); v.syncIndicators();
      return Promise.resolve();
    }).then(() => {
      a.eq(told.length, 0, "new bars again, the same instances: not told");
      pw = newInstance("pivots", [pd, pv, sma], { params: { per: "week" } });
      m.indicators = [pd, pv, sma, pw]; v.syncIndicators();
      return Promise.resolve();
    }).then(() => {
      a.eq(told.length, 1, "a level kind added: told once");
      m.indicators = [pd, { ...pv, params: { per: "week" } }, sma, pw]; v.syncIndicators(); v.syncIndicators();
      return Promise.resolve();
    }).then(() => {
      a.eq(told.length, 2, "pivots' period changed: told once more");
      m.indicators = [sma]; v.syncIndicators();
      return Promise.resolve();
    }).then(() => {
      a.eq(told.length, 2, "no level kind: nothing wanted"); a.eq(v.periodRefNeed(), null);
      // D: its own bars are the daily bars; W: the monthly rows for the months and years, none for its weekly pivots
      const d = view([pd, pv], { candles: bars(60), interval: "1d", meta: eqMeta6 });
      a.eq(d.v.periodRefNeed(), null, "D: nothing to ask");
      const wk = Array.from({ length: 60 }, (_, i) => ({ ...bars(1)[0], time: new Date(Date.UTC(2025, 0, 6 + 7 * i)).toISOString().slice(0, 10) }));
      const w = view([newInstance("pivots", [])], { candles: wk, interval: "1wk", meta: eqMeta6 });
      a.eq(json({ ...w.v.periodRefNeed(), from: undefined }), json({ interval: "1mo", unit: "month", per: "year", last: "2026-02", lack: false, basis: "" }), "W, pivots Auto (yearly): the monthly rows (fix round 1: the bars' dividend basis, none here)");
      const w2 = view([newInstance("pivots", [], { params: { per: "week" } })], { candles: wk, interval: "1wk", meta: eqMeta6 });
      a.eq(w2.v.periodRefNeed(), null, "W's weekly pivots: its own bars");
      const fred = view([pd], { candles: aapl6(), interval: "5m", meta: { symbol: "FRED:DGS10" }, symbol: "FRED:DGS10" });
      a.eq(fred.v.periodRefNeed(), null, "a FRED series: never");
    });
  });

  t.test("final audit A6: the level lines (previous day, 52 weeks, pivots) are drawn period by period: no vertical stroke between two periods, each segment's words at its left end; their series draw no line of their own", a => {
    const pd = newInstance("pdl", []), hl = newInstance("hl52", [pd]);
    const day = i => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
    // 10 daily bars: the previous day's high changes every bar (a 1-bar segment, 10 px wide in the fake: no words)
    const { f, v } = view([pd], { candles: bars(12), interval: "1d" });
    const lines = live(f)[0].series.filter(s => s.kind === "Line" && !s.removed);
    a.ok(lines.length >= 3 && lines.slice(-3).every(s => s.options.lineVisible === false), "the series stay (scale, legend, hit test), drawing nothing");
    a.ok(lines.slice(-3).every(s => s.options.lineType == null), "no WithSteps any more");
    const prim = v.indicatorPrimitive(pd.id);
    a.ok(prim, "the instance's primitive draws them");
    const spec = prim.spec();
    a.eq(json(spec.steps.map(s => s.tag)), json(["PDH", "PDL", "PDC"])); a.eq(spec.steps[2].style, "dotted");
    // a 5m chart of three sessions: the high of each previous day is held for the whole session
    const cs = [];
    for(let d = 0; d < 3; d++) for(let k = 0; k < 10; k++) cs.push(bar6(E6("2026-11-23") + d * 86400 + 9.5 * H6 + k * 300, 100 + d * 5 + k * 0.1, 90, 95 + d));
    const w = view([pd], { candles: cs, interval: "5m", meta: eqMeta6 });
    const p2 = w.v.indicatorPrimitive(pd.id), T = target();
    w.f.charts[0].timeScale().setVisibleLogicalRange({ from: 0, to: 29 }); w.raf.flush();
    p2.renderers().normal.draw(T);
    const hi = p2.spec().steps[0], moves = [], lns = [], texts = [];
    let stroke = null;
    for(const c of T.log){
      if(c[0] === "set strokeStyle") stroke = c[1];
      if(stroke !== hi.color) continue;
      if(c[0] === "moveTo") moves.push(c.slice(1)); if(c[0] === "lineTo") lns.push(c.slice(1));
    }
    for(const c of T.log) if(c[0] === "fillText") texts.push(c.slice(1));
    a.eq(moves.length, 2, "two previous days (the first session has none): two segments"); a.eq(lns.length, 2);
    a.eq(json(moves.map(p => p[0])), json([95, 195]), "each from half a bar before its first bar (bar 10 at 100 px, bar 20 at 200)");
    a.eq(json(lns.map(p => p[0])), json([195, 295]), "to half a bar after its last: the next begins where it ends, at its own height");
    a.ok(moves.every((p, i) => p[1] === lns[i][1]), "each segment flat"); a.ok(moves[0][1] !== moves[1][1], "two levels, no stroke between them");
    a.eq(json(texts.filter(x => x[0] === "PDH").map(x => [x[1], x[2]])), json([[92, moves[0][1]], [192, moves[1][1]]]), "PDH right-aligned before each segment's left end, on its line");
    a.ok(T.log.some(c => c[0] === "set textAlign" && c[1] === "right"));
    // zoomed out (a segment under 40 px): the lines, no words
    const z = view([pd], { candles: cs.map((b, i) => ({ ...b, time: E6("2026-11-23") + Math.floor(i / 2) * 86400 + 9.5 * H6 + (i % 2) * 300 })), interval: "5m", meta: eqMeta6 });
    const T2 = target(); z.v.indicatorPrimitive(pd.id).renderers().normal.draw(T2);
    a.ok(T2.log.some(c => c[0] === "lineTo"), "drawn"); a.eq(T2.log.filter(c => c[0] === "fillText" && c[1] === "PDH").length, 0, "2-bar periods (20 px): no words");
    // a segment that runs in from the left edge has no words there (its left end is off screen)
    w.f.charts[0].timeScale().setVisibleLogicalRange({ from: 15, to: 29 }); w.raf.flush();
    const T3 = target(); p2.renderers().normal.draw(T3);
    a.eq(T3.log.filter(c => c[0] === "fillText" && c[1] === "PDH").length, 1, "only the segment that starts in view");
    // hidden: nothing
    w.m.indHidden = { [pd.id]: true }; w.v.applyHidden();
    const T4 = target(); p2.renderers().normal.draw(T4); a.eq(T4.log.filter(c => c[0] === "lineTo").length, 0, "its eye closed: nothing");
    // the 52-week lines too (their steps of a bar or two get no words)
    a.eq(json(kindOf("hl52").plots.map(p => [p.step, p.tag])), json([[true, "52W H"], [true, "52W L"]]));
    a.eq(json(kindOf("pivots").plots.map(p => p.tag || p.label)), json(["R3", "R2", "R1", "P", "S1", "S2", "S3"]));
  });

  t.test("final audit A6: on a FUTURE chart the daily rows give the settlement, and Thanksgiving's evening session is folded into Friday's trade date as CME does (the chart's lookup knows the US holidays); FX / crypto keep a missing day as a gap", a => {
    const pd = newInstance("pdl", []);
    const futMeta = { instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: E6("2026-11-27") + 13 * H6, symbol: "CL=F" };
    const T = (d, h) => E6(d) + h * H6;
    const cs = [bar6(T("2026-11-25", 10), 84.27, 80.13, 84), bar6(T("2026-11-25", 16.9), 84.2, 84.1, 84.15), bar6(T("2026-11-25", 19), 84.48, 83.8, 84.4),
                bar6(T("2026-11-26", 12), 84.45, 84.3, 84.42), bar6(T("2026-11-26", 19), 84.18, 83, 83.5), bar6(T("2026-11-27", 13), 84, 82.57, 82.91)];
    const rows = [row6("2026-11-23", 83.95, 79.87, 80.17), row6("2026-11-24", 82.13, 79.07, 82.05), row6("2026-11-25", 84.27, 80.13, 83.68), row6("2026-11-27", 86.6, 82.57, 83.08)];
    const fut = view([pd], { candles: cs, interval: "60m", meta: futMeta, symbol: "CL=F" });
    a.eq(json(fut.v.values(pd.id).c), json([null, null, 84.15, 84.15, 84.42, 84.42]), "own bars: the last trade, and Friday's 'previous day' the holiday stub");
    const need = fut.v.periodRefNeed();
    fut.v.setPeriodRef({ symbol: "CL=F", interval: "1d", bars: rows, asOf: need.last });
    a.eq(json(fut.v.values(pd.id).c), json([82.05, 82.05, 83.68, 83.68, 83.68, 83.68]), "the settlements; Wed 19:00 to Friday: Wednesday's (the holiday folded)");
    // the same bars on an FX clock (no evening open, so no fold): the rows lacking Nov 26 leave the chart's own day
    const fx = view([pd], { candles: cs, interval: "60m", meta: { ...futMeta, instrumentType: "CURRENCY", exchangeTimezoneName: "America/New_York" }, symbol: "CL=F" });
    fx.v.setPeriodRef({ symbol: "CL=F", interval: "1d", bars: rows, asOf: fx.v.periodRefNeed().last });
    a.eq(fx.v.values(pd.id).c[5], 83.5, "no fold: the chart's own Nov 26 (a gap in the rows is no holiday)");
  });

  t.test("final audit A6: VWAP on a FUTURE chart starts at the session's open (the chart hands the trade-date rule through calcParams), on an equity as before", a => {
    const vw = newInstance("vwap", [], { params: { bands: 0 } }), vb = newInstance("vwap", [vw]);
    const futMeta = { instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: E6("2026-11-25") + 15 * H6 };
    const b = (t, p) => ({ time: t, open: p, high: p, low: p, close: p, volume: 10, ts: t + 18000 });
    const cs = [b(E6("2026-11-24") + 16 * H6, 100), b(E6("2026-11-24") + 18 * H6, 110), b(E6("2026-11-24") + 23 * H6, 120), b(E6("2026-11-25") + 1 * H6, 130), b(E6("2026-11-25") + 10 * H6, 140)];
    const fut = view([vw, vb], { candles: cs, interval: "5m", meta: futMeta });
    a.eq(json(fut.v.values(vw.id)), json([100, 110, 115, 120, 125]), "one session from Tuesday 18:00 (was: a new VWAP at midnight, 130 / 135)");
    a.eq(json(fut.v.values(vb.id).mid), json([100, 110, 115, 120, 125]), "the bands' VWAP the same");
    a.eq(json(calcParamsOf(vw, { trade: null })), json({ bands: 0, m1: 1, m2: 2 }), "no rule: the parameters as they are (item 19's key)");
    a.eq(calcParamsOf(vw, { trade: { open: 64800, roll: true } }).rule.open, 64800, "a rule: handed to the tracker");
    const eq = view([vw], { candles: cs, interval: "5m", meta: { ...futMeta, instrumentType: "EQUITY" } });
    a.eq(json(eq.v.values(vw.id)), json([100, 105, 110, 130, 135]), "an equity: calendar days, as before");
  });

  t.test("final audit DOCS fix round 1: a line with holes (Supertrend's up and down lines) is not joined across them: the point before each hole carries GAP_COLOR; a trend turning live sets the line again once on that bar", a => {
    // the helper: copies, marks only a valued point followed by whitespace
    const P = [{ time: 1, value: 5 }, { time: 2 }, { time: 3 }, { time: 4, value: 6 }, { time: 5, value: 7 }, { time: 6 }];
    const out = breakGaps(P);
    a.eq(json(out.map(p => p.color || "")), json([GAP_COLOR, "", "", "", GAP_COLOR, ""]));
    a.eq(P[0].color, undefined, "the tracker's points are not changed"); a.ok(out[3] === P[3], "an unmarked point is the same object");
    const plain = [{ time: 1 }, { time: 2, value: 1 }, { time: 3, value: 2 }];
    a.ok(breakGaps(plain) === plain, "no hole (whitespace only before the start): the same array");
    // the chart: a zig-zag that turns Supertrend (ATR 3, factor 1) up and down several times
    const zz = bars(120).map((b, i) => { const c = 100 + 20 * Math.sin(i / 6); return { ...b, open: c, high: c + 1, low: c - 1, close: c }; });
    const tr = track("supertrend", zz, { n: 3, factor: 1 }).out;
    const holes = pts => pts.filter((p, i) => p.value != null && pts.slice(i + 1).findIndex(q => q.value != null) > 0).length;
    a.ok(holes(tr.up) >= 2 && holes(tr.dn) >= 2, "the zig-zag turns the trend several times");
    a.ok(tr.up.at(-1).value != null, "it ends in an uptrend");
    const { f, m, v } = view([I("st", "supertrend", { n: 3, factor: 1 })], { candles: zz });
    const lines = live(f)[0].series.filter(s => s.kind === "Line");
    const ser = part => lines.find(s => s.data.length === tr[part].length && s.data.every((p, i) => p.value === tr[part][i].value));
    const want = pts => pts.map((p, i) => p.value != null && i < pts.length - 1 && pts[i + 1].value == null ? GAP_COLOR : "");
    for(const part of ["up", "dn"]){
      const s = ser(part); a.ok(s, part + ": its series");
      a.eq(json(s.data.map(p => p.color || "")), json(want(tr[part])), part + ": the point before each hole, and only it");
    }
    // live: a new bar turns the trend down (a hole opens in the up line), the next turns it up again
    const up = ser("up"), nb = (t, c) => ({ ...zz[0], time: t, open: c, high: c + 1, low: c - 1, close: c, ts: zz[0].ts + 1000 });
    const lastUp = up.data.length - 1;
    a.eq(up.data[lastUp].color, undefined, "the up line's last point: no hole after it yet");
    v.tickBars(mergeLive(m.candles, [nb("2025-05-01", 40)]));
    a.ok(up.data.at(-1).value == null, "the down turn: whitespace in the up line");
    const d0 = up.data;
    v.tickBars(mergeLive(m.candles, [nb("2025-05-02", 160)]));
    a.ok(up.data.at(-1).value != null, "the up turn: a value again");
    a.ok(up.data !== d0, "set again (setData), not update(): update() cannot recolour the point before the hole");
    a.eq(up.data[lastUp].color, GAP_COLOR, "the point before the live hole hides the join");
    const d1 = up.data, n1 = up.updates.length;
    v.tickBars(mergeLive(m.candles, [nb("2025-05-02", 161)]));
    a.ok(up.data === d1 && up.updates.length === n1 + 1, "the same bar's next tick: update() only");
    a.near(up.data.at(-1).value, track("supertrend", m.candles, { n: 3, factor: 1 }).out.up.at(-1).value, 1e-9, "the value the tracker gives");
    v.dispose();
  });

  t.test("final audit DOCS fix round 2: a trend that turns live and turns back (on the same bar, or on a new bar's first tick) leaves no false break: after every tick each line's drawn copy equals breakGaps of the tracker's points; one setData per turn, update() otherwise", a => {
    // the helpers: tailGap = the point before the last when breakGaps marks it; gapMoved = that mark differs from the drawn one
    const V = (t, v) => v == null ? { time: t } : { time: t, value: v };
    a.eq(tailGap([V(1, 1), V(2)]), 1, "a line that ended at the last bar"); a.eq(tailGap([V(1, 1), V(2, 2)]), null); a.eq(tailGap([V(1), V(2)]), null);
    a.eq(tailGap([V(1)]), null); a.eq(tailGap(null), null);
    a.ok(gapMoved([V(1, 1), V(2)], null), "a turn at the last bar: the mark is missing");
    a.ok(!gapMoved([V(1, 1), V(2)], 1), "drawn with it");
    a.ok(gapMoved([V(1, 1), V(2, 2)], 1), "a turn back on the same bar: a mark too many");
    a.ok(!gapMoved([V(1, 1), V(2, 2), V(3, 3)], 1), "an older mark (a later bar was added since): nothing to change");
    a.ok(!gapMoved([V(1, 1), V(2), V(3, 3)], 1), "the line goes on after a hole whose mark is drawn");
    a.ok(!gapMoved([V(1), V(2)], null) && !gapMoved([V(1, 1)], null), "whitespace only; one point");
    const zz = bars(120).map((b, i) => { const c = 100 + 20 * Math.sin(i / 6); return { ...b, open: c, high: c + 1, low: c - 1, close: c }; });
    const P = { n: 3, factor: 1 }, last = zz.at(-1);
    const marks = pts => pts.map((p, i) => p.value != null && i < pts.length - 1 && pts[i + 1].value == null ? GAP_COLOR : "");
    function setup(){
      const r = view([I("st", "supertrend", P)], { candles: zz.map(b => ({ ...b })) });
      const tr = track("supertrend", r.m.candles, P).out, lines = live(r.f)[0].series.filter(s => s.kind === "Line");
      const ser = part => lines.find(s => s.data.length === tr[part].length && s.data.every((p, i) => p.value === tr[part][i].value));
      r.up = ser("up"); r.dn = ser("dn"); a.ok(r.up && r.dn && r.up !== r.dn, "both lines drawn");
      a.ok(tr.up.at(-1).value != null, "the zig-zag ends in an uptrend");
      return r;
    }
    // what is drawn = the tracker's points (a full recompute) with breakGaps' marks: no mark too many, none missing
    const same = (r, msg) => {
      const tr = track("supertrend", r.m.candles, P).out;
      for(const part of ["up", "dn"]){
        const s = r[part];
        a.eq(json(s.data.map(p => p.value ?? null)), json(tr[part].map(p => p.value ?? null)), `${msg}: ${part}'s values`);
        a.eq(json(s.data.map(p => p.color || "")), json(marks(tr[part])), `${msg}: ${part}'s gap marks`);
      }
      return tr;
    };
    const tick = (r, b) => r.v.tickBars(mergeLive(r.m.candles, [b]));
    const at = (t, c) => ({ ...last, time: t, open: c, high: c + 1, low: c - 1, close: c, ts: last.ts + 1000 });
    const down = tr => tr.up.at(-1).value == null && tr.dn.at(-1).value != null;
    // (1) the same bar: the last bar's price falls through the band and is back before the bar closes
    { const r = setup();
      tick(r, { ...last, close: 40, low: 39 });
      a.ok(down(same(r, "(1) down")), "(1) the trend turned down");
      tick(r, { ...last, low: 39 });
      const tr = same(r, "(1) back up");
      a.ok(tr.up.at(-1).value != null && tr.up.at(-2).value != null, "(1) the uptrend never broke");
      a.eq(r.up.data.at(-2).color, undefined, "(1) the point before the live bar: no GAP_COLOR (the false break)");
      tick(r, at("2025-05-01", last.close + 1)); same(r, "(1) the next bar");
      r.v.dispose(); }
    // (2) a new bar: its first tick turns the trend, a later tick of that bar turns it back; then two more up bars
    { const r = setup();
      tick(r, at("2025-05-01", 40));
      a.ok(down(same(r, "(2) the new bar opens down")), "(2) the trend turned down");
      tick(r, at("2025-05-01", last.close + 1));
      const tr = same(r, "(2) the same bar, back up");
      a.ok(tr.up.at(-1).value != null && tr.up.at(-2).value != null, "(2) the uptrend never broke");
      tick(r, at("2025-05-02", last.close + 2)); same(r, "(2) an up bar");
      tick(r, at("2025-05-03", last.close + 3)); same(r, "(2) another up bar");
      r.v.dispose(); }
    // (3) the price hovers at the band: turns down and up several times on one bar, then a bar that stays down, then
    // a bar that turns up; each turn sets the instance's lines again once (setData), every other tick is update() only
    { const r = setup();
      const sets = () => r.up.data, steps = [
        [at("2025-05-01", last.close + 1), false, "a new up bar, no turn"],
        [at("2025-05-01", 40), true, "down"], [at("2025-05-01", last.close + 2), true, "up again"],
        [at("2025-05-01", last.close + 3), false, "higher, no turn"], [at("2025-05-01", 40), true, "down again"],
        [at("2025-05-01", 39), false, "lower, no turn"], [at("2025-05-02", 38), false, "a new down bar, no turn"],
        [at("2025-05-03", last.close + 40), true, "a new bar turns up"], [at("2025-05-03", last.close + 41), false, "higher, no turn"],
      ];
      for(const [b, turn, msg] of steps){
        const d0 = sets(), u0 = r.up.updates.length;
        tick(r, b); same(r, "(3) " + msg);
        a.eq(sets() !== d0, turn, `(3) ${msg}: ${turn ? "set again" : "update() only"}`);
        if(!turn) a.eq(r.up.updates.length, u0 + 1, `(3) ${msg}: one update()`);
      }
      r.v.dispose(); }
    // (4) as the vendored 4.2.0 does (measured in the browser): update() rewrites a "YYYY-MM-DD" time of the object it is
    // given, in place; the points the view keeps go to it as copies (own), so (1) to (3) hold there too
    { const r = setup(); rewriteTimes(r.f);
      tick(r, at("2025-05-01", last.close + 1)); same(r, "(4) a new up bar");
      tick(r, at("2025-05-01", last.close + 2)); same(r, "(4) the same bar, higher");
      tick(r, at("2025-05-01", 40)); same(r, "(4) down");
      tick(r, at("2025-05-01", last.close + 3)); same(r, "(4) up again");
      tick(r, at("2025-05-02", last.close + 4)); tick(r, at("2025-05-02", last.close + 5)); same(r, "(4) the next bar, two ticks");
      r.v.dispose(); }
  });

  t.test("v5 merge of the main build's DOCS fix: item 41 part 3's in-place revisions (reviseBars(from): update(point, true)) keep Supertrend's holes: a revision that opens or closes a hole hands over the point before it with breakGaps' mark (or without it), every series then holds breakGaps of the tracker's points with no series set again, and the mark before the last point is kept as drawn, so the next tick on that bar sets the lines again when the trend turns back", a => {
    const zz = bars(120).map((b, i) => { const c = 100 + 20 * Math.sin(i / 6); return { ...b, open: c, high: c + 1, low: c - 1, close: c }; });
    const P = { n: 3, factor: 1 };
    const marks = pts => pts.map((p, i) => p.value != null && i < pts.length - 1 && pts[i + 1].value == null ? GAP_COLOR : "");
    const r = view([I("st", "supertrend", P)], { candles: zz.map(b => ({ ...b })) });
    const tr0 = track("supertrend", r.m.candles, P).out, lines = live(r.f)[0].series.filter(s => s.kind === "Line");
    const ser = part => lines.find(s => s.data.length === tr0[part].length && s.data.every((p, i) => p.value === tr0[part][i].value));
    const up = ser("up"), dn = ser("dn");
    a.ok(up && dn && up !== dn, "both lines drawn"); a.ok(tr0.up.at(-1).value != null, "the zig-zag ends in an uptrend");
    const same = msg => {
      const tr = track("supertrend", r.m.candles, P).out;
      for(const [part, s] of [["up", up], ["dn", dn]]){
        a.eq(json(s.data.map(p => p.value ?? null)), json(tr[part].map(p => p.value ?? null)), `${msg}: ${part}'s values`);
        a.eq(json(s.data.map(p => p.color || "")), json(marks(tr[part])), `${msg}: ${part}'s gap marks`);
      }
      return tr;
    };
    same("at the load");
    const n = r.m.candles.length, d0 = [up.data, dn.data];
    // (1) Yahoo's row of a bar three back (as settleClosed writes it) falls through the band: a hole opens in the up line
    // there; the bars after it are as before
    const k = n - 3, b0 = r.m.candles[k], j = k - (n - tr0.up.length);   // j: the bar's index in the lines (after the warm-up)
    r.m.candles[k] = { ...b0, close: 40, low: 39 };
    const s0 = { ...r.v.stats };
    a.ok(r.v.reviseBars(k), "(1) revised");
    a.eq(r.v.stats.revisedSets, s0.revisedSets, "(1) no series set again"); a.eq(r.v.stats.reviseFull, s0.reviseFull);
    a.ok(up.data === d0[0] && dn.data === d0[1], "(1) both lines revised in place");
    const tr1 = same("(1) a hole opened by a revision");
    a.ok(tr1.up[j].value == null && tr1.up[j - 1].value != null && tr1.up[j + 1].value != null, "(1) the up line has a one-bar hole at the revised bar");
    a.eq(up.data[j - 1].color, GAP_COLOR, "(1) the point before it carries the mark (no join over the hole)");
    // (2) the next revision puts the row back: the hole closes, the mark goes
    r.m.candles[k] = { ...b0 };
    a.ok(r.v.reviseBars(k), "(2) revised");
    a.ok(up.data === d0[0] && dn.data === d0[1], "(2) in place");
    same("(2) the hole closed again");
    a.eq(up.data[j - 1].color, undefined, "(2) the mark gone (no false break)");
    // (3) a revision through the last bar turns the trend down at it: the mark before the last point is drawn, and
    // known as drawn: the next tick of that bar turns back up and the lines are set again (gapMoved), with no mark left
    const L = r.m.candles[n - 1];
    r.m.candles[n - 1] = { ...L, close: 40, low: 39 };
    a.ok(r.v.reviseBars(n - 1), "(3) revised");
    const tr3 = same("(3) a turn at the last bar by a revision");
    a.ok(tr3.up.at(-1).value == null && up.data.at(-2).color === GAP_COLOR, "(3) the mark before the last point drawn");
    const d3 = up.data;
    r.v.tickBars(mergeLive(r.m.candles, [{ ...L, low: 39 }]));
    a.ok(up.data !== d3, "(3) the tick that turns back: the lines set again");
    const tr4 = same("(3) back up on the next tick");
    a.ok(tr4.up.at(-1).value != null && tr4.up.at(-2).value != null && up.data.at(-2).color === undefined, "(3) no false break left");
    r.v.dispose();
  });

  if(typeof document !== "undefined" && typeof window !== "undefined" && document.body){
    t.test("#41 merge (browser; a checker's finding: the case above runs on the stand-in only): the real lightweight-charts 5.3.0 in a frame: a revision in place (reviseBars(from): update(point, true)) that opens a hole in Supertrend's up line re-sends the point before it with GAP_COLOR, so nothing is drawn over the hole; the revision that puts the bar back takes the mark away and the line is drawn there again; the rows the library keeps are breakGaps of the tracker's points each time, no series set again", async a => {
      const vendor = new URL("../vendor/lightweight-charts-5.3.0.standalone.production.js", import.meta.url).href;
      const loader = new URL("./mark-frame.js", import.meta.url).href;
      const f = document.createElement("iframe");
      f.style.cssText = "position:absolute; left:-20000px; top:0; width:800px; height:500px; border:0";
      f.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>revision frame</title>`
        + `<style>#col{display:flex; flex-direction:column; position:relative; --stack-h:400px} .pane{position:relative; min-height:0; overflow:hidden}`
        + ` #main{flex:1 1 auto; overflow:visible} .cd-stack{position:absolute; left:0; top:0; width:100%; height:var(--stack-h, 100%); z-index:0}</style>`
        + `<script src="${vendor}"></script><script type="module" src="${loader}"></script></head><body style="margin:0">`
        + `<div id="col" style="width:700px; height:400px"><div id="main" class="pane"></div></div></body></html>`;
      const loaded = new Promise(r => f.addEventListener("load", r, { once: true }));
      document.body.append(f);
      let v = null;
      try{
        await loaded;
        const w = f.contentWindow, doc = f.contentDocument;
        for(let i = 0; i < 100 && !(w.markFrame && w.LightweightCharts); i++) await new Promise(r => setTimeout(r, 50));
        if(!w.markFrame || !w.LightweightCharts) throw new Error("the frame's chart module or library did not load");
        const C = w.markFrame.chart, L = w.LightweightCharts, mainHost = doc.querySelector("#main");
        // the library as the view uses it, every chart and series it makes kept for the checks
        const charts = [], made = [];
        const lw = { ...L, createChart(...x){ const c = L.createChart(...x), add = c.addSeries.bind(c);
          c.addSeries = (...y) => { const s = add(...y); made.push(s); return s; }; charts.push(c); return c; } };
        // the zig-zag of the cases above; Supertrend's lines in colours nothing else on the chart has
        const zz = bars(120).map((b, i) => { const c = 100 + 20 * Math.sin(i / 6); return { ...b, open: c, high: c + 1, low: c - 1, close: c }; });
        const P = { n: 3, factor: 1 }, UP = "#ff00ff", DN = "#00c8ff";
        const m = { timezone: "exchange", indHidden: {}, ...model({ indicators: [I("st", "supertrend", P, { colors: { up: UP, dn: DN } })],
          candles: zz.map(b => ({ ...b })), ind: { ...model().ind, vol: false, sma20: false, sma50: false, events: false } }) };
        v = C.createChartView({ hosts: { main: mainHost, col: doc.querySelector("#col") }, model: m, handlers: {}, lwc: lw, palette: () => pal("dark") });
        const n = m.candles.length, k = n - 3;
        v.setData({ prec: 2, range: { from: n - 30, to: n + 1 } });
        v.resizeNow();                                       // laid out now (a background tab has no frames)
        const chart = charts[0], up = made.find(s => s.options().color === UP), dn = made.find(s => s.options().color === DN);
        a.ok(chart && up && dn && up !== dn, "the chart and Supertrend's two lines");
        // what the library keeps: breakGaps of a full recompute (a whitespace point: no row, or a row with no value)
        const day = t => typeof t === "string" ? t : `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
        const rows = (msg) => {
          const tr = track("supertrend", m.candles, P).out;
          for(const [part, s] of [["up", up], ["dn", dn]]){
            const have = new Map(s.data().map(p => [day(p.time), p])), wrong = [];
            for(const p of breakGaps(tr[part])){
              const r = have.get(p.time);
              if(p.value == null ? r && r.value != null : !r || r.value !== p.value || (r.color || "") !== (p.color || "")) wrong.push(`${p.time}: ${json(r)} for ${json(p)}`);
            }
            a.eq(wrong.slice(0, 3).join("; "), "", `${msg}: ${part}'s rows are breakGaps of the tracker's points`);
          }
          return tr;
        };
        // the up line's pixels between bars k - 1 and k + 1 (2 px kept off each), in the library's own image of the chart
        // (takeScreenshot paints a pending update first)
        const box = mainHost.querySelector(".tv-lightweight-charts");
        const lit = () => {
          const ts = chart.timeScale(), x0 = ts.timeToCoordinate(m.candles[k - 1].time), x1 = ts.timeToCoordinate(m.candles[k + 1].time);
          if(x0 == null || x1 == null || x1 - x0 < 12) return -1;
          const c = chart.takeScreenshot(), r = c.width / box.getBoundingClientRect().width;
          const X0 = Math.ceil((x0 + 2) * r), X1 = Math.floor((x1 - 2) * r), px = c.getContext("2d").getImageData(X0, 0, X1 - X0 + 1, c.height).data;
          let on = 0;
          for(let i = 0; i < px.length; i += 4) if(px[i] > 150 && px[i + 1] < 90 && px[i + 2] > 150) on++;
          return on;
        };
        const tr0 = rows("at the load");
        const at = (tr, i) => tr.up.find(p => p.time === m.candles[i].time);
        a.ok([k - 1, k, k + 1].every(i => at(tr0, i)?.value != null), "the up line runs through bars k - 1 to k + 1");
        const lit0 = lit();
        a.ok(lit0 > 0, "the up line drawn between bars k - 1 and k + 1 (the measure sees it): " + lit0);
        const s0 = { ...v.stats };
        // (1) Yahoo's row of bar k falls through the band: a one-bar hole in the up line, revised in place
        const b0 = m.candles[k];
        m.candles[k] = { ...b0, close: 40, low: 39 };
        a.ok(v.reviseBars(k), "(1) revised");
        a.eq(v.stats.revisedSets, s0.revisedSets, "(1) no series set again"); a.eq(v.stats.reviseFull, s0.reviseFull, "(1) in place");
        const tr1 = rows("(1) a hole opened by a revision");
        a.ok(at(tr1, k).value == null && at(tr1, k - 1).value != null && at(tr1, k + 1).value != null, "(1) the up line's one-bar hole at bar k");
        a.eq(up.data().find(p => day(p.time) === m.candles[k - 1].time)?.color, GAP_COLOR, "(1) the row before the hole: the library holds the mark");
        a.eq(lit(), 0, "(1) nothing drawn over the hole (no join)");
        // (2) the next revision puts the row back: the mark goes, the line is drawn there again
        m.candles[k] = { ...b0 };
        a.ok(v.reviseBars(k), "(2) revised");
        a.eq(v.stats.revisedSets, s0.revisedSets, "(2) no series set again"); a.eq(v.stats.reviseFull, s0.reviseFull, "(2) in place");
        rows("(2) the hole closed again");
        a.eq(up.data().find(p => day(p.time) === m.candles[k - 1].time)?.color, undefined, "(2) the mark gone");
        a.eq(lit(), lit0, "(2) the line drawn over bars k - 1 to k + 1 again, as at the load (no false break)");
      }finally{
        try{ v?.dispose(); }catch(e){}
        f.remove();
      }
    });
  }

  /** As the vendored lightweight-charts 4.2.0's update() does (measured in the browser, final audit DOCS fix round 2): the
      library keeps its own row and rewrites the given object's "YYYY-MM-DD" time into {year, month, day} in place. */
  function rewriteTimes(f){
    for(const s of live(f).flatMap(c => c.series)){
      if(s.rewrites) continue;
      const up = s.update; s.rewrites = true;
      s.update = function(b){ up.call(this, { ...b });
        if(typeof b.time === "string"){ const [y, mo, d] = b.time.split("-").map(Number); b.time = { year: y, month: mo, day: d }; } };
    }
  }

  t.test("final audit DOCS fix round 2: a live tick hands lightweight-charts copies (own): 4.2's update() rewrites a daily point's time in place, which made the tracker append each later tick of the same bar as a second point (indCache, the CSV export, a chart-type change's setData)", a => {
    const ins = [I("s1", "sma", { n: 5 }), I("st", "supertrend", { n: 3, factor: 1 }), I("r1", "rsi", { n: 5 }), I("m1", "macd", { f: 3, s: 6, sig: 3 })];
    const { f, m, v } = view(ins, { candles: bars(60) });
    rewriteTimes(f);
    const last = m.candles.at(-1), at = (t, c) => ({ ...last, time: t, open: c, high: c + 1, low: c - 1, close: c, ts: last.ts + 1000 });
    const ticks = [at(last.time, last.close + 0.5), at(last.time, last.close + 1), at(last.time, last.close - 1),
                   at("2025-03-02", last.close + 2), at("2025-03-02", last.close + 3), at("2025-03-02", last.close + 2.5)];
    for(const b of ticks) v.tickBars(mergeLive(m.candles, [b]));
    const ex = v.exportData();
    a.ok(ex.indicators.length >= 7, "sma, supertrend up / dn, rsi, macd line / signal / hist");
    for(const e of ex.indicators){
      const want = track(e.kind === "supertrend" ? "supertrend" : e.kind, m.candles, ins.find(x => x.id === e.key).params).out;
      const pts = e.part ? want[e.part] : want;
      a.ok(e.points.every(p => typeof p.time === "string"), `${e.key} ${e.part}: every time still "YYYY-MM-DD"`);
      a.eq(new Set(e.points.map(p => p.time)).size, e.points.length, `${e.key} ${e.part}: one point per bar`);
      a.eq(json(e.points.map(p => [p.time, p.value ?? null])), json(pts.map(p => [p.time, p.value ?? null])), `${e.key} ${e.part}: the full recompute's points`);
    }
    // a chart-type change sets every series again from what the view kept (volData, indCache)
    m.type = "line"; v.setType("line");
    for(const s of live(f)[0].series.filter(s => !s.removed && s.data.length)){
      a.ok(s.data.every(p => typeof p.time === "string"), `${s.kind}: string times`);
      a.eq(new Set(s.data.map(p => p.time)).size, s.data.length, `${s.kind}: one point per bar after the type change`);
    }
    v.dispose();
  });
}
