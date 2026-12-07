/* Item 39 (part 1 of 2): chart instances (js/chart-instance.js) and the registry of the charts on the page.
   - an instance owns its view (chart.js createChartView over its model and hosts), its layers' records (one per
     key: a Symbol per module copy), and passes itself first to every handler, read at call time;
   - two instances over two models share nothing: each view draws its own model's bars and is disposed alone;
   - the registry: the first chart added is active, another one only when asked, listeners hear a switch once,
     removing the active chart makes the next one active; forEachChart hands the instance alone;
   - a source guard: chart.js keeps no module-level chart (no top-level `let`, no page-wide wrapper), and the
     modules that draw on a chart import only factories, pure helpers and constants from it (a layer reaches its
     chart through the instance it is handed, never through a page-wide function). */
import { createChartInstance, swapViewForTests, addChart, removeChart, charts, forEachChart, activeChart, setActiveChart,
         onActiveChart, chartById, chartsShowing, channelOf, clearChartsForTests, HANDLER_KEYS, PAGE_HOSTS } from "../js/chart-instance.js";
import * as CHART from "../js/chart.js";
import { fakeLwc, frames, model, bars } from "./chart.test.js";
import "./css-tokens.js";                              // the palettes of css/tokens.css (the views draw with them)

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
/** The modules that draw on a chart or act on one (every one that used chart.js's page-wide wrappers before item 39). */
const LAYER_MODULES = ["alerts", "chart-events", "chart-menu", "commands", "compare", "drawings", "export", "history", "insights", "layout",
                       "legend", "loader", "main", "market-strip", "news", "notes", "options", "panes", "plot-drag", "portfolio",
                       "position-tool", "risk", "scale", "screenshot", "sidebar", "toolbar", "feed", "stream", "sizing", "watchlist",
                       "cells"];   // item 39 part 2: the layout's cells
/** What a module may take from chart.js: factories, pure helpers and constants (nothing that acts on "the" chart). */
const ALLOWED = new Set(["createChartView", "createDrawdownChart", "createEquityChart", "createMacroChart", "createCurveChart", "T", "IND_DEFS",
                         "PANE_KEYS", "drawnType"]);
const hosts = () => { const h = { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true }, legend: { id: "legend" } };
                      return name => h[name] || null; };
const mainSeriesData = f => (f.charts[0]?.series || []).reduce((best, s) => s.data.length > best.length ? s.data : best, []);

export default function(t){
  t.test("item 39: an instance needs a model; it owns a view over its hosts and model, made at once (its charts by the first setData)", assert => {
    let threw = false; try{ createChartInstance({}); }catch(e){ threw = /model is required/.test(e.message); }
    assert.ok(threw, "no model: an error, never a page-wide default");
    threw = false; try{ CHART.createChartView({ hosts: {} }); }catch(e){ threw = /model is required/.test(e.message); }
    assert.ok(threw, "chart.js createChartView has no default model either");
    const raf = frames(), f = fakeLwc({ raf }), m = model({ candles: bars(30) });
    const inst = createChartInstance({ id: "c9", model: m, host: hosts(), lwc: f.lwc, raf });
    assert.eq(inst.id, "c9"); assert.ok(inst.model === m, "its model");
    assert.ok(!!inst.view && inst.view.hasChart() === false && f.charts.length === 0, "a view, no chart yet");
    inst.view.setData({ prec: 2 }); raf.flush();
    assert.eq(f.charts.length, 1, "the first setData makes its main chart"); assert.eq(mainSeriesData(f).length, 30, "its model's bars");
    assert.eq(inst.host("legend").id, "legend", "host(name) answers its hosts"); assert.eq(inst.host("nope"), null);
  });

  t.test("item 39: layer(key, make) keeps one record per key per instance (a module copy's Symbol is its own); dispose runs every layer's dispose, then the view's", assert => {
    const raf = frames(), f = fakeLwc({ raf });
    const a = createChartInstance({ model: model({ candles: bars(20) }), host: hosts(), lwc: f.lwc, raf });
    const b = createChartInstance({ model: model({ candles: bars(20) }), host: hosts(), lwc: f.lwc, raf });
    const K1 = Symbol("layer"), K2 = Symbol("layer");          // the same module evaluated twice (a test's fresh copy)
    let made = 0, disposed = [];
    const make = inst => ({ n: ++made, of: inst, dispose(){ disposed.push(this.n); } });
    const ra = a.layer(K1, make);
    assert.ok(a.layer(K1, make) === ra && made === 1, "made once, then the same record");
    assert.ok(ra.of === a, "make() gets its instance");
    assert.ok(a.layer(K2, make) !== ra && made === 2, "another key (another copy of the module): another record");
    assert.ok(b.layer(K1, make) !== ra && made === 3, "another instance: another record");
    assert.eq(a.peekLayer(K1), ra); assert.eq(b.peekLayer(Symbol("x")), undefined, "peekLayer never makes one");
    a.view.setData({ prec: 2 }); raf.flush();
    const mainA = f.charts[0];
    a.dispose();
    assert.eq(JSON.stringify(disposed.sort()), JSON.stringify([1, 2]), "both of a's layers disposed, none of b's");
    assert.ok(a.disposed && a.view.disposed && mainA.removed, "its view disposed: its chart removed");
    assert.ok(!b.disposed && !b.view.disposed && b.peekLayer(K1).n === 3, "b untouched");
    a.dispose(); assert.eq(disposed.length, 2, "a second dispose does nothing");
  });

  t.test("item 39 fix round 1: dispose aborts the instance's signal (a listener added with it goes) and runs each onDispose teardown once, before the layers'; a disposed chart's teardown runs at once and its signal adds nothing", assert => {
    const raf = frames(), f = fakeLwc({ raf });
    const inst = createChartInstance({ model: model({ candles: bars(10) }), host: hosts(), lwc: f.lwc, raf });
    assert.ok(inst.signal && inst.signal.aborted === false, "a live signal");
    const page = new EventTarget(); let heard = 0;                    // the document, say
    page.addEventListener("keydown", () => heard++, { signal: inst.signal });
    page.dispatchEvent(new Event("keydown")); assert.eq(heard, 1);
    const order = [];
    inst.onDispose(() => order.push("a")); inst.onDispose(() => { throw new Error("a bad teardown"); }); inst.onDispose(() => order.push("b")); inst.onDispose(null);
    inst.layer(Symbol("layer"), () => ({ dispose(){ order.push("layer, signal aborted: " + inst.signal.aborted); } }));
    inst.dispose();
    assert.ok(inst.signal.aborted, "aborted");
    assert.eq(order.join(), "a,b,layer, signal aborted: true", "the teardowns in order, one that throws stops none, then the layers");
    page.dispatchEvent(new Event("keydown")); assert.eq(heard, 1, "the listener went with it");
    inst.dispose(); assert.eq(order.length, 3, "once");
    inst.onDispose(() => order.push("late")); assert.eq(order.at(-1), "late", "handed to a disposed chart: run at once");
    page.addEventListener("keydown", () => heard++, { signal: inst.signal }); page.dispatchEvent(new Event("keydown"));
    assert.eq(heard, 1, "a listener added with its signal after the dispose is never added");
  });

  t.test("item 39: handlers get the instance first, are read at call time, and two instances' views draw their own models' bars", assert => {
    const rafA = frames(), fA = fakeLwc({ raf: rafA }), rafB = frames(), fB = fakeLwc({ raf: rafB });
    const heard = [];
    const a = createChartInstance({ id: "a", model: model({ candles: bars(40), symbol: "AAA" }), host: hosts(), lwc: fA.lwc, raf: rafA,
                                    handlers: { rangeChange: inst => heard.push("range:" + inst.id) } });
    const b = createChartInstance({ id: "b", model: model({ candles: bars(70, { start: 500 }), symbol: "BBB", theme: "light" }), host: hosts(), lwc: fB.lwc, raf: rafB });
    b.handlers.rangeChange = inst => heard.push("range:" + inst.id);            // set after creation: read at call time
    b.handlers.click = (inst, p) => heard.push("click:" + inst.id + ":" + p.point.x);
    a.view.setData({ prec: 2, range: "fit" }); rafA.flush();
    b.view.setData({ prec: 2, range: "fit" }); rafB.flush();
    assert.eq(mainSeriesData(fA).length, 40, "a draws a's 40 bars"); assert.eq(mainSeriesData(fB).length, 70, "b draws b's 70 bars");
    assert.ok(mainSeriesData(fA)[0].open !== mainSeriesData(fB)[0].open, "from their own models");
    assert.eq(fA.charts.length, 1); assert.eq(fB.charts.length, 1, "no chart shared or made twice");
    assert.ok(heard.includes("range:a") && heard.includes("range:b"), "each view reports to its own instance: " + heard.join());
    fB.charts[0].subs.click.forEach(fn => fn({ point: { x: 7, y: 3 }, time: undefined }));
    assert.ok(heard.includes("click:b:7"), "a click carries its instance and the library's event");
    assert.ok(!heard.some(h => h.startsWith("click:a")), "nothing reaches the other instance");
    for(const k of HANDLER_KEYS) assert.ok(typeof k === "string", "known handler " + k);
    // a theme change of one model recolours only its own view
    const bgA = () => fA.charts[0].options.layout.background.color, bgB = () => fB.charts[0].options.layout.background.color;
    const a0 = bgA(), b0 = bgB();
    assert.ok(a0 !== b0, "dark and light: two backgrounds");
    a.model.theme = "light"; a.view.applyTheme();
    assert.eq(bgA(), b0, "a recoloured to light"); assert.eq(bgB(), b0, "b as it was");
    // a swapped view (tests) is made over the same hosts and model
    const was = swapViewForTests(a, null);
    assert.ok(was !== a.view && a.view.hasChart() === false && !a.view.disposed, "a fresh view, no chart yet");
    a.view.setData({ prec: 2 }); rafA.flush();
    assert.eq(mainSeriesData({ charts: fA.charts.filter(c => !c.removed).slice(-1) }).length, 40, "over a's model");
    was.dispose(); a.dispose(); b.dispose();
  });

  t.test("item 39: the registry: the first chart added is active, listeners hear a switch once, removing the active one activates the next; forEachChart hands the instance alone", assert => {
    const saved = charts(), savedActive = activeChart();
    clearChartsForTests();
    try{
      const mk = (id, symbol) => ({ id, model: { symbol }, view: null });
      const a = mk("main", "SPY"), b = mk("c2", "spy"), c = mk("c3", "AAPL");
      const heard = [];
      const off = onActiveChart(i => heard.push(i ? i.id : null));
      assert.eq(activeChart(), null, "none before");
      addChart(a);
      assert.eq(activeChart(), a, "the first one added is active"); assert.eq(heard.join(), "main");
      addChart(b); addChart(b);
      assert.eq(activeChart(), a, "another one is not, unless asked"); assert.eq(charts().length, 2, "added once");
      addChart(c, { activate: true });
      assert.eq(activeChart(), c); assert.eq(heard.join(), "main,c3");
      setActiveChart(c); assert.eq(heard.join(), "main,c3", "the same chart again: no news");
      const list = charts(); list.pop();
      assert.eq(charts().length, 3, "charts() is a copy");
      assert.eq(chartsShowing("SPY").map(i => i.id).join(), "main,c2", "by symbol, any case");
      assert.eq(chartById("c2"), b); assert.eq(chartById("zz"), null);
      const args = []; forEachChart((...x) => args.push(x.length));
      assert.eq(args.join(), "1,1,1", "fn(inst) only (never an index a function would take for its second argument)");
      removeChart(c);
      assert.eq(activeChart(), a, "the active one removed: the first left"); assert.eq(heard.join(), "main,c3,main");
      removeChart(a);
      assert.eq(activeChart(), b, "the active one removed again: the next"); assert.eq(heard.join(), "main,c3,main,c2");
      removeChart(b);
      assert.eq(activeChart(), null); assert.eq(charts().length, 0); assert.eq(heard.length, 5, "none left: told null");
      off();
      addChart(a); assert.eq(heard.length, 5, "unsubscribed: not told"); assert.eq(activeChart(), a);
      assert.eq(channelOf(a, "history"), "history", "the page chart keeps the plain channel");
      assert.eq(channelOf(b, "chart"), "chart:c2", "another chart has its own");
      assert.eq(PAGE_HOSTS.main, "paneMain"); assert.eq(PAGE_HOSTS.overlay, "drawCanvas");
    } finally {
      clearChartsForTests();
      for(const i of saved) addChart(i, { activate: false });
      if(savedActive) setActiveChart(savedActive);
    }
  });

  t.test("item 39: source guard: chart.js keeps no chart at module level, and the layer modules import no page-wide chart function from it", async assert => {
    const src = await read("../js/chart.js");
    const top = src.split("\n").filter(l => /^(let|var) /.test(l));
    assert.eq(top.length, 0, "no top-level let / var in chart.js: " + top.join(" | "));
    for(const name of ["mainView", "showChart", "setChartHandlers", "swapMainViewForTests", "hasMainSeries", "timeToX", "setPriceLines", "applyScaleMode", "renderScaleButtons"])
      assert.ok(!(name in CHART), "chart.js exports no " + name);
    for(const mod of LAYER_MODULES){
      const text = await read(`../js/${mod}.js`);
      for(const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"\.\/chart\.js"/g)){
        const names = m[1].split(",").map(s => s.trim().split(/\s+as\s+/)[0]).filter(Boolean);
        const bad = names.filter(n => !ALLOWED.has(n));
        assert.eq(bad.join(), "", `${mod}.js takes only factories, helpers and constants from chart.js`);
      }
      assert.ok(!/\bmainView\(/.test(text), `${mod}.js never asks for a page-wide view`);
    }
  });
}
