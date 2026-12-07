// Item 47: the Settings dialog's pure parts: the preferences it adds (prefs.js), their place in the
// schema-2 document (userdata.js), the registry later items add rows to (settings-registry.js), the
// polling choice (market.js pollPeriod, staleness.js "manual"), the number format (format.js), the
// health readout's text, and the chart look on the fake library (chart.js applyLook).
import { PREF_DEFAULTS, PREF_KEYS, normPrefs, withPref, changedPrefs, startView, rangesFor, rangeFor, clampInt,
         gridLines, watermarkText, scaleMargins, candleLook, normLook, intervalChoices, POLL_MODES } from "../js/prefs.js";
import { defaultDoc, normalizeDoc, stateFromDoc, writeStateToDoc, unitsOf, reconcile } from "../js/userdata.js";
import { createSettingsRegistry, optionsOf, healthRows } from "../js/settings-registry.js";
import { pollPeriod, watchPlan, CHART_MS, WATCH_MS } from "../js/market.js";
import { createFeedHealth, streamStatus, feedView, feedAnnouncement } from "../js/staleness.js";
import { fmtPrice, setGrouping, groupsDigits } from "../js/format.js";
import { createChartView, createOptions, lookOptions, watermarkOptions, mainSeriesSpec } from "../js/chart.js";
import { fakeLwc, frames, bars, model, watermarkOf } from "./chart.test.js";
import { pal } from "./css-tokens.js";
import { IV_DEFAULT_RANGE } from "../js/state.js";
import { loadSpan, spanWindow } from "../js/history-model.js";     // item 18
import { parseColor } from "../js/color.js";

const clone = v => JSON.parse(JSON.stringify(v));
const T0 = 1794600000000;

export default function(t){
  t.test("item 47 prefs: defaults, every broken value falls back, numbers clamped, a range the interval can open with", a => {
    const d = normPrefs(undefined);
    a.eq(JSON.stringify(d), JSON.stringify({ ...PREF_DEFAULTS }), "nothing saved: every default");
    a.eq(PREF_KEYS.length, 56, "item 52's alertTelegram, item 37's drawMagnet and drawStay, item 26's cryptoStream, item 25's macroRange, item 24's optMove, item 40's letterKeys, item 38's candleBasis, candleVolume, countdown and five lines, item 47's 13 plus item 14's benchmark, riskFree, riskWindow, item 15's finPeriod, item 21's newsScope, newsThumbs, item 22's stripOn, stripSymbols, moversList, item 28's privacy, pfOnChart, pfAlloc, pfSort, pfAccount, item 30's sound, alertVolume, alertNotify, alertFlash, item 33's calScope, calEarnings, calDividends, item 34's notesScope and item 35's sizeFrom, sizeAccount, sizeRiskMode, sizeRiskPct, sizeRiskUsd, sizeAtrMult");
    a.eq(normPrefs({ calScope: "mine", calEarnings: "yes", calDividends: false }).calScope, "all", "item 33: an unknown scope is the default");
    a.eq(normPrefs({ calScope: "held" }).calScope, "held"); a.eq(normPrefs({ calDividends: false }).calDividends, false); a.eq(normPrefs({ calEarnings: 0 }).calEarnings, true);
    // item 30: the alert prefs (sound is item 10's key, default on)
    a.eq(normPrefs({ alertVolume: 140 }).alertVolume, 100, "volume at most 100%");
    a.eq(normPrefs({ alertVolume: -3 }).alertVolume, 0);
    a.eq(normPrefs({ sound: "yes", alertNotify: 1, alertFlash: false }).sound, true, "not a boolean: the default");
    a.eq(normPrefs({ alertFlash: false }).alertFlash, false);
    const odd = normPrefs({ watermark: "huge", grid: 3, candleWicks: "no", thousands: 0, openWith: "first", defaultInterval: "2h",
                            defaultRange: "forever", rightOffset: "abc", crosshair: "laser", scaleTop: -5, scaleBottom: 99, polling: "turbo" });
    a.eq(JSON.stringify(odd), JSON.stringify({ ...PREF_DEFAULTS, scaleTop: 0, scaleBottom: 40 }), "unknown values: defaults; numbers: clamped");
    a.eq(normPrefs({ rightOffset: "12" }).rightOffset, 12, "numeric text");
    a.eq(normPrefs({ rightOffset: 7.6 }).rightOffset, 8, "rounded");
    a.eq(normPrefs({ rightOffset: 500 }).rightOffset, 50, "at most 50 bars");
    a.eq(clampInt("", 0, 9, 4), 4); a.eq(clampInt(null, 0, 9, 4), 4); a.eq(clampInt(-1, 0, 9, 4), 0);
    // ranges by interval (Yahoo's limits: 1m up to 7 days, 5m-30m up to 60 days)
    a.eq(rangesFor("1m").map(r => r.id).join(), "1d,5d");
    a.eq(rangesFor("5m").map(r => r.id).join(), "1d,5d,1mo");
    // item 18: the ranges each interval can show (history-model.js canShow); Max on D is a window over period1=EARLIEST_TS
    // bars, never range=max (Yahoo's quarterly-bars trap)
    a.eq(rangesFor("1mo").map(r => r.id).join(), "1y,2y,3y,5y,10y,max");
    a.eq(rangesFor("60m").map(r => r.id).join(), "5d,1mo,3mo,6mo,ytd,1y,2y");
    a.ok(rangesFor("1d").some(r => r.id === "max"), "Max on D");
    a.eq(JSON.stringify(spanWindow(loadSpan("1d", "max"))), JSON.stringify({ period1: -2208988800, period2: 9999999999 }), "loaded from 1900 (item 18 fix round 1: Yahoo has bars before 1970), not range=max");
    for(const [, iv] of intervalChoices().map(x => [x.label, x.id])) a.ok(rangesFor(iv).some(r => r.id === IV_DEFAULT_RANGE[iv]), `${iv}: its own default range is a choice`);
    a.eq(rangeFor("1m", "1y"), "1d", "an impossible range: the interval's default");
    a.eq(normPrefs({ defaultInterval: "5m", defaultRange: "10y" }).defaultRange, "5d");
    a.eq(withPref({ defaultInterval: "1d", defaultRange: "10y" }, "defaultInterval", "60m").defaultRange, "3mo", "a new interval: the old range when it cannot open with it is replaced");
    a.eq(withPref({ defaultRange: "1y" }, "defaultInterval", "1wk").defaultRange, "1y", "kept when it can");
    a.eq(changedPrefs({ grid: "none" }, { grid: "none", polling: "fast" }).join(), "polling");
    a.eq(changedPrefs({}, PREF_DEFAULTS).length, 0, "{} is the defaults");
    a.eq(POLL_MODES.map(m => m.id).join(), "auto,fast,slow,manual");
  });

  t.test("item 47 prefs: start view, grid lines, watermark text, scale margins, candle wicks and borders", a => {
    a.eq(startView({}), null, "default: the last chart");
    a.eq(JSON.stringify(startView({ openWith: "default", defaultInterval: "1wk", defaultRange: "5y" })), '{"interval":"1wk","range":"5y"}');
    a.eq(JSON.stringify(startView({ openWith: "default", defaultInterval: "1m", defaultRange: "1y" })), '{"interval":"1m","range":"1d"}', "a range the interval can open with");
    a.eq(JSON.stringify(["both", "horz", "vert", "none"].map(gridLines)),
      JSON.stringify([{ vert: true, horz: true }, { vert: false, horz: true }, { vert: true, horz: false }, { vert: false, horz: false }]));
    a.eq(watermarkText("off", "AAPL", "5m"), "");
    a.eq(watermarkText("symbol", "AAPL", "5m"), "AAPL");
    a.eq(watermarkText("symbol-interval", "BTC-USD", "D"), "BTC-USD · D");
    a.eq(watermarkText("symbol-interval", "", "D"), "", "no symbol yet: none");
    a.eq(JSON.stringify(scaleMargins({ scaleTop: 20, scaleBottom: 10 })), '{"top":0.2,"bottom":0.1}', "the library's own defaults");
    a.eq(JSON.stringify(scaleMargins({ scaleTop: 99, scaleBottom: 99 })), '{"top":0.4,"bottom":0.4}', "at least 20% left for the bars");
    const g = pal("dark", "green-red"), m = pal("dark", "mono");
    a.eq(JSON.stringify(candleLook({ candleWicks: false, candleBorders: false }, g)), '{"wickVisible":false,"borderVisible":false}');
    a.eq(candleLook({ candleWicks: false, candleBorders: false }, m).borderVisible, true, "a hollow up body (monochrome) keeps its border");
    a.eq(JSON.stringify(candleLook(null, g)), '{"wickVisible":true,"borderVisible":true}', "defaults: the library's");
    a.eq(Object.keys(normLook({})).join(), "watermark,grid,candleWicks,candleBorders,rightOffset,crosshair,scaleTop,scaleBottom,candleBasis,candleVolume");
    a.eq(candleLook({ candleBorders: false, candleVolume: true }, g).borderVisible, true, "item 38: bodies faded by volume keep their border");
  });

  t.test("item 47 schema 2: each preference is its own setting (merge unit), saved by persist(\"prefs\"), read back by stateFromDoc", a => {
    const d = defaultDoc();
    for(const k of PREF_KEYS) a.eq(JSON.stringify(d.settings[k]), JSON.stringify(PREF_DEFAULTS[k]), "default settings." + k);   // item 22: stripSymbols is a list
    a.eq(JSON.stringify(stateFromDoc(d).prefs), JSON.stringify({ ...PREF_DEFAULTS }));
    // a document saved before item 47 (no such keys) reads as the defaults
    const old = clone(d); for(const k of ["watermark", "grid", "candleWicks", "candleBorders", "thousands", "openWith", "rightOffset", "crosshair", "scaleTop", "scaleBottom"]) delete old.settings[k];
    a.eq(JSON.stringify(stateFromDoc(old).prefs), JSON.stringify({ ...PREF_DEFAULTS }), "older document: defaults");
    a.eq(normalizeDoc(old).settings.grid, "both", "normalizeDoc fills them in");
    const st = { ...stateFromDoc(d), prefs: { ...PREF_DEFAULTS, grid: "none", thousands: false, polling: "manual", rightOffset: 9 } };
    const doc = writeStateToDoc(clone(d), st, ["prefs"]);
    a.eq(doc.settings.grid, "none"); a.eq(doc.settings.thousands, false); a.eq(doc.settings.polling, "manual"); a.eq(doc.settings.rightOffset, 9);
    a.eq(doc.settings.theme, d.settings.theme, "other settings untouched");
    a.eq(JSON.stringify(stateFromDoc(doc).prefs), JSON.stringify(normPrefs(st.prefs)), "round trip");
    const u = unitsOf(doc);
    for(const k of PREF_KEYS) a.ok(("settings\n" + k) in u, "unit settings." + k);
    // two browsers change two different settings: both kept (merged per key)
    const base = unitsOf(d), local = writeStateToDoc(clone(d), { ...st, prefs: { grid: "none" } }, ["prefs"]);
    const server = clone(d); server.settings.polling = "slow";
    const r = reconcile({ local, server, base });
    a.eq(r.doc.settings.grid, "none"); a.eq(r.doc.settings.polling, "slow"); a.eq(r.conflicts.length, 0);
  });

  t.test("item 47 registry: sections and rows in order, rows before their section, visible(), defaults restored in order", a => {
    const R = createSettingsRegistry();
    let v0 = R.version();
    R.addSection({ id: "b", label: "B", order: 20 }); R.addSection({ id: "a", label: "A", order: 10 });
    R.addSection({ id: "c", label: "C" });
    a.eq(R.sections().map(s => s.id).join(), "a,b,c", "by order (default 100), then registration");
    a.ok(R.version() > v0, "version bumps");
    for(const bad of [{}, { id: "x" }, { id: "1x", label: "X" }]) { let threw = false; try{ R.addSection(bad); }catch{ threw = true; } a.ok(threw, "refused " + JSON.stringify(bad)); }
    const store = { mode: "x", n: 5, on: false, lvl: "lo" };
    const calls = [];
    const row = (id, extra) => R.addRow({ section: "a", id, label: id, kind: "choice", options: [{ id: "x" }, { id: "y" }],
      get: () => store[id], set: v => { calls.push(id + "=" + v); store[id] = v; }, ...extra });
    row("mode", { order: 20, defaultValue: "y" });
    row("n", { order: 10, kind: "number", defaultValue: () => 7 });
    row("on", { order: 30, kind: "toggle", defaultValue: false });
    row("lvl", { order: 40, visible: () => false, defaultValue: "hi" });
    R.addRow({ section: "a", id: "go", label: "Go", kind: "action", run(){}, order: 5 });
    R.addRow({ section: "z", id: "early", label: "Early", kind: "toggle", get: () => 1, set(){} });     // before its section
    a.eq(R.rowsOf("a").map(r => r.id).join(), "go,n,mode,on", "by order; the invisible row left out");
    a.eq(R.rowsOf("a", { all: true }).length, 5);
    a.eq(R.rowsOf("z").length, 1, "kept until its section exists"); a.ok(!R.sections().some(s => s.id === "z"));
    R.addSection({ id: "z", label: "Z" }); a.ok(R.sections().some(s => s.id === "z"));
    for(const bad of [{ section: "a", id: "k", label: "K", kind: "dial", get(){}, set(){} },
                      { section: "a", id: "k", label: "K", kind: "toggle" },
                      { section: "a", id: "k", label: "K", kind: "choice", get(){}, set(){} },
                      { section: "a", id: "k", label: "K", kind: "action" }]){
      let threw = false; try{ R.addRow(bad); }catch{ threw = true; } a.ok(threw, "refused row " + bad.kind);
    }
    a.ok(R.hasDefaults("a")); a.ok(!R.hasDefaults("b"));
    a.eq(R.changedFromDefault("a").join(), "n,mode,lvl");
    let extra = 0; R.addSection({ id: "a", label: "A", order: 10, restore: () => extra++ });   // replaced, keeps its place
    a.eq(R.sections()[0].id, "a");
    const changed = R.restore("a");
    a.eq(changed.join(), "n,mode,lvl", "only rows not at their default, an invisible one included");
    a.eq(calls.join(), "n=7,mode=y,lvl=hi", "set in display order, each once");
    a.eq(extra, 1, "the section's own restore() runs too");
    a.eq(R.restore("a").length, 0, "nothing left to restore");
    a.eq(optionsOf({ options: () => [{ id: "q" }] })[0].id, "q"); a.eq(optionsOf({ options: [{ id: "r" }] })[0].id, "r");
  });

  t.test("item 47 polling: auto as is, fast halves (not under 5 s), slow triples (at most 5 min), manual never; 5-min checks kept", a => {
    for(const p of [10000, 30000, 60000]) a.eq(pollPeriod(p, "auto"), p);
    a.eq(pollPeriod(CHART_MS.regularIntraday, "fast"), 5000); a.eq(pollPeriod(CHART_MS.regularDaily, "fast"), 15000);
    a.eq(pollPeriod(8000, "fast"), 5000, "floor 5 s");
    a.eq(pollPeriod(CHART_MS.regularIntraday, "slow"), 30000); a.eq(pollPeriod(CHART_MS.extended, "slow"), 180000);
    a.eq(pollPeriod(200000, "slow"), 300000, "cap 5 min");
    for(const m of ["auto", "fast", "slow"]){ a.eq(pollPeriod(CHART_MS.final, m), CHART_MS.final, m + ": the 5-min check kept"); a.eq(pollPeriod(null, m), null, m + ": closed stays closed"); }
    a.eq(pollPeriod(10000, "manual"), null); a.eq(pollPeriod(null, "manual"), null);
    // the watchlist plan scales each member's cadence, closed members stay at 5 min
    const sessionOf = s => s === "C" ? { state: "closed", since: T0 - 9e6, until: T0 + 9e6 } : { state: "regular", openedAt: T0 - 1e6 };
    const plan = mode => watchPlan(["A", "C"], T0, { sessionOf, periodOf: p => pollPeriod(p, mode) });
    a.eq(plan("auto").period, WATCH_MS.regular); a.eq(plan("fast").period, 15000); a.eq(plan("slow").period, 90000);
    a.eq(plan("slow").members.find(m => m.sym === "C").period, WATCH_MS.closed);
    a.eq(watchPlan(["A"], T0, { sessionOf }).period, WATCH_MS.regular, "periodOf defaults to the cadence itself");
  });

  t.test("item 47 polling: manual reads MANUAL with the data's time, never STALE for its age; a failure is still STALE", a => {
    const s = o => ({ lastOkAt: null, failures: 0, delayMin: null, ...o });
    a.eq(streamStatus(s({ lastOkAt: T0 - 3600000 }), T0, Infinity, true, false, true).kind, "manual", "an hour old, manual: not stale");
    a.eq(streamStatus(s({ lastOkAt: T0 - 3600000 }), T0, Infinity, true, true, true).kind, "manual", "before closed: the pill says nothing polls");
    a.eq(streamStatus(s({ lastOkAt: T0 - 3600000, failures: 1 }), T0, Infinity, true, false, true).kind, "stale", "failing");
    a.eq(streamStatus(s({ lastOkAt: T0 - 3600000 }), T0, 60000).kind, "stale", "auto: old data is stale");
    const h = createFeedHealth(); h.ok("chart", T0 - 3600000, { source: "local server" }); h.ok("watch", T0 - 3600000);
    const v = feedView(h, { now: T0, periods: { chart: Infinity, watch: Infinity }, manual: true });
    a.eq(v.kind, "manual"); a.eq(v.cls, "manual"); a.ok(/^MANUAL · as of /.test(v.text), v.text);
    a.ok(/polling is manual/.test(v.title), "the tooltip says why");
    a.eq(v.banner, null);
    a.ok(/Automatic updates are off/.test(feedAnnouncement(v)));
    a.eq(feedView(h, { now: T0, periods: { chart: 60000, watch: 30000 } }).kind, "stale", "the same data with polling on");
  });

  t.test("item 47 number format: thousands separators on (default) or off", a => {
    a.ok(groupsDigits(), "default on");
    try{
      a.eq(fmtPrice(65178.32), "65,178.32");
      a.eq(setGrouping(false), true, "changed"); a.eq(setGrouping(false), false, "no change");
      a.eq(fmtPrice(65178.32), "65178.32"); a.eq(fmtPrice(1234567.5, 2), "1234567.50"); a.eq(fmtPrice(0.001234), "0.001234");
      setGrouping(true);
      a.eq(fmtPrice(65178.32), "65,178.32", "back on");
    }finally{ setGrouping(true); }
  });

  t.test("item 47 health readout: running, session states, cache, data folder; not answering", a => {
    const ok = healthRows({ ok: true, version: "2.0.0", edition: "owner", http: "requests", crumb: true, crumbState: "ok", cacheEntries: 4,
                            cacheBytes: 97280, lastUpstreamMs: 46.2, upstreamCalls: 14, userdata: true });
    const m = Object.fromEntries(ok.map(([k, v, w]) => [k, { v, w: !!w }]));
    a.eq(m.Server.v, "Running · version 2.0.0");
    a.ok(/^Connected/.test(m["Yahoo session"].v) && !m["Yahoo session"].w);
    a.eq(m.Cache.v, "4 answers · 95 KB"); a.eq(m["Calls to Yahoo"].v, "14 since the server started · the last took 46 ms");
    a.eq(m["Data folder"].v, "On"); a.ok(!m["Data folder"].w);
    const bad = Object.fromEntries(healthRows({ ok: true, crumbState: "crumbless", crumbReason: "429", crumbRetryIn: 120, userdata: false, edition: "guest" }).map(([k, v, w]) => [k, { v, w: !!w }]));
    a.ok(/Not available \(429\); trying again in 120 s/.test(bad["Yahoo session"].v) && bad["Yahoo session"].w, "crumbless: a warning");
    a.ok(/Off/.test(bad["Data folder"].v) && bad["Data folder"].w);
    a.ok(/guest edition/.test(bad.Server.v));
    a.eq(healthRows(null)[0][0], "Server"); a.ok(healthRows(null)[0][2], "not answering: a warning");
  });

  t.test("item 47 chart: createOptions / lookOptions / watermarkOptions / mainSeriesSpec take the look", a => {
    const { lwc } = fakeLwc(), t0 = pal("dark");
    const def = createOptions(lwc, t0, false);
    a.eq(def.timeScale.rightOffset, 4); a.eq(def.crosshair.mode, 0); a.ok(def.grid.vertLines.visible && def.grid.horzLines.visible);
    a.eq(def.grid.vertLines.color, t0.grid, "the theme's colour kept");
    a.eq(def.hoveredSeriesOnTop, false, "item 41 fix round 1: 5.x never draws the series under the pointer over the others (4.2 never did)");
    const look = normLook({ grid: "horz", crosshair: "magnet", rightOffset: 11 });
    const o = createOptions(lwc, t0, false, { look });
    a.eq(o.timeScale.rightOffset, 11); a.eq(o.crosshair.mode, 1); a.eq(o.grid.vertLines.visible, false); a.eq(o.grid.horzLines.visible, true);
    a.eq(JSON.stringify(lookOptions(lwc, look)), '{"grid":{"vertLines":{"visible":false},"horzLines":{"visible":true}},"crosshair":{"mode":1}}');
    a.eq(lookOptions({ CrosshairMode: { Normal: 0 } }, look).crosshair.mode, 0, "a library without Magnet: Normal");
    // item 41: lightweight-charts 5's text watermark options (one line), no longer 4.2's chart option `watermark`
    const w = watermarkOptions(normLook({ watermark: "symbol-interval" }), t0, "AAPL", "60m");
    a.eq(w.lines.length, 1); a.eq(w.lines[0].text, "AAPL · 1h"); a.ok(w.visible); a.eq(w.lines[0].color, t0.watermark);
    a.eq(JSON.stringify([w.horzAlign, w.vertAlign, w.lines[0].fontSize, w.lines[0].fontStyle]), '["center","center",64,"600"]', "centred, 64 px, semibold (as on 4.2)");
    a.ok(!("text" in w) && !("lineHeight" in w.lines[0]), "no 4.2 field; the line height is the plugin's own 1.2 x the font size, 4.2's");
    a.ok(/^rgba\(/.test(t0.watermark), "a translucent chart text colour");
    a.eq(watermarkOptions(normLook({ watermark: "off" }), t0, "AAPL", "1d").visible, false, "off when the setting says so");
    const wd = watermarkOptions(normLook({}), t0, "AAPL", "1d");
    a.ok(wd.visible && wd.lines[0].text === "AAPL · D", "item 38: on by default, the symbol and the interval");
    // item 38's Accept: it never hides a candle: 6% at most, in every theme
    for(const th of ["dark", "light", "midnight", "gold"]) a.ok(parseColor(pal(th).watermark).a <= 0.06, th + ": the watermark's opacity is at most 6%");
    const c = mainSeriesSpec("candles", t0, 0, normLook({ candleWicks: false })).options;
    a.eq(c.wickVisible, false); a.eq(c.borderVisible, true);
    a.ok(!("wickVisible" in mainSeriesSpec("bars", t0, 0, normLook({ candleWicks: false })).options), "bars: untouched");
  });

  t.test("item 47 chart view: applyLook in place (grid, crosshair, margins, candles, watermark), the right offset only when it changes, a fitted view fitted again", a => {
    const raf = frames(), f = fakeLwc({ raf });
    const m = model({ ind: { vol: true, sma20: true, sma50: false, sma200: false, ema9: false, ema21: false, bb: false, vwap: false, rsi: true, macd: false, events: false },
                      symbol: "SPY", prefs: { watermark: "off" } });
    const hosts = { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } };
    const v = createChartView({ hosts, model: m, lwc: f.lwc, raf });
    v.setData({ prec: 2 }); raf.flush();
    const [main] = f.charts, live = () => f.charts.filter(c => !c.removed);
    a.eq(live().length, 1, "item 41 part 2: one chart"); a.eq(main.panes().length, 2, "main + RSI panes");
    a.ok(!main.applied.some(o => "watermark" in o) && !watermarkOf(main), "watermark off: never made (item 41: the plugin)");
    a.eq(main.options.timeScale.rightOffset, 4);
    a.eq(JSON.stringify(main.priceScale("right").options.scaleMargins), '{"top":0.2,"bottom":0.1}');
    // nothing changed: nothing applied
    const n0 = live().map(c => c.applied.length);
    a.eq(v.applyLook().length, 0); a.eq(JSON.stringify(live().map(c => c.applied.length)), JSON.stringify(n0), "no option written");
    // grid, crosshair, margins, candles, watermark
    m.prefs = { grid: "none", crosshair: "magnet", scaleTop: 5, scaleBottom: 30, candleWicks: false, candleBorders: false, watermark: "symbol" };
    const changed = v.applyLook(); raf.flush();
    a.eq(changed.sort().join(), "candleBorders,candleWicks,crosshair,grid,scaleBottom,scaleTop,watermark");
    for(const c of live()){ a.eq(c.options.grid.vertLines.visible, false); a.eq(c.options.grid.horzLines.visible, false); a.eq(c.options.crosshair.mode, 1); }
    a.eq(JSON.stringify(main.priceScale("right").options.scaleMargins), '{"top":0.05,"bottom":0.3}');
    const ms = main.series.find(s => s.kind === "Candlestick");
    a.eq(ms.options.wickVisible, false); a.eq(ms.options.borderVisible, false);
    a.eq(watermarkOf(main).text, "SPY"); a.eq(watermarkOf(main).visible, true);
    a.ok(!main.applied.some(o => "watermark" in o), "item 41: never the chart option (5.x has none)");
    a.ok(!live().some(c => c.applied.some(o => o.timeScale && "rightOffset" in o.timeScale)), "the right offset untouched while unchanged");
    // a new symbol on screen: the watermark follows; a theme change recolours it, the theme's options stay the last applied
    m.symbol = "AAPL"; v.setData({ prec: 2 }); raf.flush();
    a.eq(watermarkOf(main).text, "AAPL");
    m.theme = "light"; v.applyTheme(); raf.flush();
    a.eq(watermarkOf(main).color, pal("light").watermark);
    const last = main.applied[main.applied.length - 1];
    a.ok(last.timeScale && !("rightOffset" in last.timeScale), "theme options last, no time-scale offset");
    a.eq(ms.options.wickVisible, false, "the theme keeps the candle look");
    // the right offset: applied to every chart once; the fitted view (every bar shown) is fitted again
    a.ok(main.timeScale().getVisibleLogicalRange().from <= 0.5, "fixture: fitted");
    const fits = main.fits;
    m.prefs = { ...m.prefs, rightOffset: 15 };
    a.eq(v.applyLook().join(), "rightOffset");
    a.ok(live().every(c => c.applied.filter(o => o.timeScale && o.timeScale.rightOffset === 15).length === 1), "once (one chart, one time scale)");
    raf.flush();
    a.eq(main.fits, fits + 1, "fitted again (after the library's frame)");
    // zoomed in: no fit, the library keeps the bar spacing
    main.userRange({ from: 100, to: 200 }); raf.flush();
    m.prefs = { ...m.prefs, rightOffset: 2 }; v.applyLook(); raf.flush();
    a.eq(main.fits, fits + 1, "a zoomed view is not re-fitted");
    // off again: hidden once, then never written
    m.prefs = { ...m.prefs, watermark: "off" }; v.applyLook();
    a.eq(watermarkOf(main).visible, false);
    const k = watermarkOf(main).applied; m.symbol = "MSFT"; v.setData({ prec: 2 }); raf.flush();
    a.eq(watermarkOf(main).applied, k, "off: a new symbol writes no watermark");
    // a pane made later is the chart's: the look in force (item 41 part 2: no chart of its own to give it to)
    m.ind = { ...m.ind, macd: true }; v.syncIndicators(); raf.flush();
    a.eq(f.charts.length, 1, "no chart made"); a.eq(main.panes().length, 3, "a pane of the chart");
    a.eq(main.options.timeScale.rightOffset, 2); a.eq(main.options.grid.vertLines.visible, false); a.eq(main.options.crosshair.mode, 1);
    v.dispose();
  });
}
