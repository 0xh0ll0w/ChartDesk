/* Final audit A9 (the owner's request, 2026-11-30): the chart's corner shows the ChartDesk mark, not lightweight-charts'
   TradingView logo; the attribution stays as text with its link.
   - No chart asks the library for its logo: every chart the view makes (main pane, sub-panes, a maximised one, after a
     theme or type change) and the small charts (drawdown, equity, macro, curve) are made with layout.attributionLogo
     false and never given true; js/chart.js (where every library call is) names the option only as false.
   - One mark per chart view, in the pane that owns it (item 43's logo ownership: the main pane, a maximised sub-pane),
     with .on-axis exactly while that pane shows the time axis; aria-hidden, class-based with no id; moved and
     re-classed only on a change; taken away by dispose; one per cell of a layout.
   - Final audit LOGO (2026-12-01): the mark is the owner's logo, icons/chartdesk.svg in an <img alt=""> (22 px), so the
     drawing's gradient ids stay inside the image and a page of 4 charts never repeats an id; its dark tile is the
     same in every theme (no colour tokens, nothing recolours or filters it).
   - css/app.css: no pointer, 10 px from the plot's corner, above the 28 px axis, hidden under the drawer and on a folded
     pane; no rule names the library's logo any more; its opacity is a token of every theme.
   - (browser) The real library in a frame with the app's stylesheets: no TradingView link anywhere; the mark sits where
     the library's own logo sits on a chart of the same size and options, with and without the time axis, and in a
     maximised sub-pane; a press on it reaches the chart; hidden by .mark-under and on a folded pane; its image loads
     under the app's Content-Security-Policy; the same in all four themes; 4 charts: 4 marks and no repeated id.
   Runs in Node (the fake library of chart.test.js, a small fake DOM) and in the self-test page. */
import { createChartView, createOptions, makeMark, MARK_SRC, MARK_SIZE, createDrawdownChart, createEquityChart, createMacroChart, createCurveChart } from "../js/chart.js";
import { fakeLwc, frames, model } from "./chart.test.js";
import { pal, parsedTokens, APP_CSS, TOKENS_CSS } from "./css-tokens.js";
import { tokensFor } from "../tools/contrast.mjs";
import { THEME_IDS } from "../js/theme.js";

async function read(rel){
  const url = new URL(rel, import.meta.url);
  if(globalThis.process?.versions?.node){ const { readFileSync } = await import("node:fs"); return readFileSync(url, "utf8"); }
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
  return r.text();
}
const CHART_JS = await read("../js/chart.js");

/** A small fake DOM: elements that hold children, classes, attributes and an innerHTML string, and count their writes. */
function miniDom(){
  const writes = { n: 0, appends: 0 };
  class El {
    constructor(doc, tag){
      this.ownerDocument = doc; this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null;
      this.attrs = {}; this._cls = []; this.dataset = {}; this.hidden = false; this._html = "";
      const self = this;
      this.classList = {
        contains: c => self._cls.includes(c),
        add: (...cs) => { for(const c of cs) if(!self._cls.includes(c)){ self._cls.push(c); writes.n++; } },
        remove: (...cs) => { const k = self._cls.filter(c => !cs.includes(c)); if(k.length !== self._cls.length){ self._cls = k; writes.n++; } },
        toggle: (c, on) => { const want = on === undefined ? !self._cls.includes(c) : !!on; if(want) self.classList.add(c); else self.classList.remove(c); return want; },
      };
    }
    get className(){ return this._cls.join(" "); }
    set className(v){ this._cls = String(v).split(/\s+/).filter(Boolean); writes.n++; }
    get id(){ return this.attrs.id ?? ""; }
    setAttribute(k, v){ this.attrs[k] = String(v); writes.n++; }
    getAttribute(k){ return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k){ return k in this.attrs; }
    get innerHTML(){ return this._html; }
    set innerHTML(v){ this._html = String(v); writes.n++; }
    appendChild(n){ if(n.parentNode) n.parentNode.children = n.parentNode.children.filter(x => x !== n); n.parentNode = this; this.children.push(n); writes.n++; writes.appends++; return n; }
    // item 41 part 2: the view makes its chart's .cd-stack first in the main pane's host
    insertBefore(n, ref){ if(!ref) return this.appendChild(n); if(n.parentNode) n.parentNode.children = n.parentNode.children.filter(x => x !== n);
      n.parentNode = this; const i = this.children.indexOf(ref); this.children.splice(i < 0 ? this.children.length : i, 0, n); writes.n++; return n; }
    get firstChild(){ return this.children[0] || null; }
    remove(){ if(this.parentNode){ this.parentNode.children = this.parentNode.children.filter(x => x !== this); this.parentNode = null; writes.n++; } }
  }
  const doc = { createElement: tag => new El(doc, tag) };
  return { doc, el: (tag = "div") => new El(doc, tag), writes };
}
const marksIn = (...hosts) => hosts.flatMap(h => h.children.filter(c => c.classList.contains("cd-mark")));
/** The gradient ids of the owner's logo (icons/chartdesk.svg): they must stay inside the image, never in the page. */
const LOGO_IDS = /\bcd(?:Bg|Rim|F[1-4]|Candle)\b/;

/** Final audit LOGO: the mark's one child is the owner's logo file in an <img alt="">, 22 px, with no id. */
function checkLogoImg(a, mk, what){
  a.eq(mk.children.length, 1, `${what}: one child`);
  const img = mk.children[0];
  a.eq(img?.tagName, "IMG", `${what}: an image of the logo file (inline SVG would repeat the drawing's gradient ids with each chart)`);
  a.eq(img.getAttribute("src"), MARK_SRC, `${what}: the logo file`);
  a.eq(img.getAttribute("alt"), "", `${what}: decorative (an empty alt; the span is aria-hidden)`);
  a.eq([img.getAttribute("width"), img.getAttribute("height")].join(), "22,22", `${what}: 22 px`);
  a.ok(!img.hasAttribute("id") && !img.hasAttribute("tabindex") && !img.hasAttribute("title"), `${what}: no id, no Tab stop, no tooltip`);
}

/** The declarations of the rule whose selector is exactly `sel` in css/app.css ({} when there is none). */
function rule(sel){
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = APP_CSS.match(new RegExp("(?:^|[\\n}])\\s*" + esc + "\\s*\\{([^}]*)\\}"));
  if(!m) return null;
  return Object.fromEntries(m[1].split(";").map(d => d.trim()).filter(Boolean).map(d => { const i = d.indexOf(":"); return [d.slice(0, i).trim(), d.slice(i + 1).trim()]; }));
}

export default function(t){
  t.test("final audit A9: no chart asks the library for its TradingView logo: the view's every chart (main, RSI, MACD, maximised, restored, after a theme and a type change) and the four small charts are made with attributionLogo false and never given true; js/chart.js names it only as false", a => {
    const lwc = { CrosshairMode: { Normal: 0 }, LineStyle: { LargeDashed: 3 } };
    a.eq(createOptions(lwc, pal(), true).layout.attributionLogo, false, "createOptions: off (4.2's default is on)");
    const raf = frames(), f = fakeLwc({ raf });
    const m = { timezone: "exchange", indHidden: {}, ...model({ ind: { ...model().ind, rsi: true, macd: true } }) };
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true }, col: { dataset: {} } }, model: m, handlers: {}, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setMaximised("rsi"); v.setMaximised("macd"); v.setMaximised(null);
    m.theme = "light"; v.applyTheme(); m.type = "line"; v.setType("line");
    m.ind = { ...m.ind, macd: false }; v.syncIndicators(); m.ind = { ...m.ind, macd: true }; v.syncIndicators(); raf.flush();
    a.eq(f.charts.length, 1, "item 41 part 2: the view's one chart (its RSI and MACD panes made, MACD taken away and made again)");
    const asked = c => [c.options.layout?.attributionLogo, ...c.applied.map(o => o.layout?.attributionLogo)];
    a.eq(f.charts.filter(c => c.options.layout?.attributionLogo !== false).length, 0, "every chart made with it off");
    a.eq(f.charts.filter(c => asked(c).includes(true)).length, 0, "and never given it on (item 43 turned it on for the main or the maximised pane)");
    v.dispose();
    // the small charts in the sidebar (Performance, Portfolio, Macro)
    const p = pal("dark"), g = fakeLwc({ raf });
    const dd = createDrawdownChart({}, { lwc: g.lwc, raf, palette: () => p }); dd.setData([{ time: "2026-01-02", value: 0 }, { time: "2026-01-05", value: -2 }]);
    const eq = createEquityChart({}, { lwc: g.lwc, raf, palette: () => p }); eq.setData([{ time: "2026-01-02", value: 100 }, { time: "2026-01-05", value: 101 }], null);
    const mc = createMacroChart({}, { lwc: g.lwc, raf, palette: () => p }); mc.setData([{ time: "2026-01-01", value: 1 }, { time: "2026-02-01", value: 2 }]);
    const cc = createCurveChart({}, { lwc: g.lwc, raf, palette: () => p }); cc.setData(["1M", "3M", "1Y"], { now: [4, 4.1, 4.2] });
    a.eq(g.charts.length, 4, "the four small charts were made");
    a.eq(g.charts.filter(c => asked(c).some(x => x !== false)).length, 0, "each with the logo off");
    // the source: every library call is in js/chart.js; the option appears there only as false
    const named = [...CHART_JS.matchAll(/attributionLogo\s*:\s*([\w$.]+)/g)].map(x => x[1]);
    a.ok(named.length >= 2, "named for the view's charts and the small ones: " + named.join());
    a.eq(named.filter(x => x !== "false").join(), "", "never as anything but false");
  });

  t.test("item 41 fix round 1: every chart (the view's main chart and panes through every change, the four small charts) is made with hoveredSeriesOnTop false and never given true, so 5.x never lifts the series under the pointer over the others (the labels' primitive rides on the last series made)", a => {
    const raf = frames(), f = fakeLwc({ raf });
    const m = { timezone: "exchange", indHidden: {}, ...model({ ind: { ...model().ind, rsi: true, macd: true } }) };
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true }, col: { dataset: {} } }, model: m, handlers: {}, lwc: f.lwc, raf });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setMaximised("rsi"); v.setMaximised(null); m.theme = "light"; v.applyTheme(); m.type = "line"; v.setType("line");
    m.ind = { ...m.ind, macd: false }; v.syncIndicators(); m.ind = { ...m.ind, macd: true }; v.syncIndicators(); v.resizeNow(); raf.flush();
    const p = pal("dark"), g = fakeLwc({ raf });
    createDrawdownChart({}, { lwc: g.lwc, raf, palette: () => p }).setData([{ time: "2026-01-02", value: 0 }, { time: "2026-01-05", value: -2 }]);
    createEquityChart({}, { lwc: g.lwc, raf, palette: () => p }).setData([{ time: "2026-01-02", value: 100 }, { time: "2026-01-05", value: 101 }], null);
    createMacroChart({}, { lwc: g.lwc, raf, palette: () => p }).setData([{ time: "2026-01-01", value: 1 }, { time: "2026-02-01", value: 2 }]);
    createCurveChart({}, { lwc: g.lwc, raf, palette: () => p }).setData(["1M", "3M", "1Y"], { now: [4, 4.1, 4.2] });
    const all = [...f.charts, ...g.charts];
    a.ok(f.charts.length === 1 && g.charts.length === 4, `the view's one chart (${f.charts.length}; item 41 part 2: its panes too) and the four small ones`);
    a.eq(all.filter(c => c.options.hoveredSeriesOnTop !== false).length, 0, "every chart made with it off (5.x's default is on)");
    a.eq(all.filter(c => c.applied.some(o => "hoveredSeriesOnTop" in o && o.hoveredSeriesOnTop !== false)).length, 0, "and never given it on");
    v.dispose();
  });

  t.test("final audit LOGO: the mark is the owner's logo: MARK_SRC is icons/chartdesk.svg (resolved from js/chart.js's own URL, so any page that loads it finds the file), that file is the owner's drawing, 22 px; js/chart.js holds no copy of the drawing (none of its gradient ids)", async a => {
    a.ok(/\/icons\/chartdesk\.svg$/.test(MARK_SRC), "the app's logo file: " + MARK_SRC);
    a.eq(MARK_SRC, new URL("../icons/chartdesk.svg", new URL("../js/chart.js", import.meta.url)).href, "beside js/, whatever page loads the module");
    a.eq(MARK_SIZE, 22, "22 px, the size of A9's mark");
    const svg = await read(MARK_SRC);
    a.ok(svg.includes('viewBox="0 0 100 100"') && /id="cdBg"/.test(svg) && (svg.match(/<polygon /g) || []).length === 5, "the file is the owner's drawing: its 100-unit box, the tile's gradient, the C's five facets");
    a.ok(!LOGO_IDS.test(CHART_JS), "no copy of the drawing (or its ids) in js/chart.js: the page gets the image, never its ids");
    a.ok(!/<svg/.test(CHART_JS.slice(CHART_JS.indexOf("export function makeMark"), CHART_JS.indexOf("export function makeMark") + 600)), "makeMark draws no inline SVG");
  });

  t.test("final audit A9: one ChartDesk mark per chart, in the pane that owns it: the main pane (above the axis while it shows it), a maximised sub-pane, back; folds; the maximised pane removed; aria-hidden, class-based with no id, the owner's logo (LOGO); no write while nothing changes; dispose takes it away; a second chart has its own", a => {
    const D = miniDom(), raf = frames(), f = fakeLwc({ raf });
    const hosts = { main: D.el(), rsi: D.el(), macd: D.el(), col: { dataset: {} } };
    hosts.rsi.hidden = hosts.macd.hidden = true;
    const all = () => [hosts.main, hosts.rsi, hosts.macd];
    const m = { timezone: "exchange", indHidden: {}, ...model() };
    const v = createChartView({ hosts, model: m, handlers: {}, lwc: f.lwc, raf });
    a.eq(marksIn(...all()).length, 0, "no chart yet: no mark");
    a.eq(v.markOwner(), null);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const mk = v.markElement();
    a.ok(mk, "made with the main chart");
    a.eq(marksIn(...all()).length, 1, "one mark");
    a.eq(mk.parentNode, hosts.main, "in the main pane's host");
    a.eq(mk.tagName, "SPAN"); a.eq(mk.className, "cd-mark on-axis", "the main pane alone shows the time axis: above it");
    a.eq(mk.getAttribute("aria-hidden"), "true", "decorative: hidden from assistive technology");
    a.ok(!mk.hasAttribute("id") && !mk.hasAttribute("tabindex") && !mk.hasAttribute("title") && !mk.hasAttribute("href"), "no id, no Tab stop, no tooltip, no link");
    checkLogoImg(a, mk, "the mark");
    a.eq(mk.innerHTML, "", "no markup string inside it (no inline SVG: the drawing's ids would repeat with each chart)");
    a.eq(v.markOwner(), "main");
    // RSI and MACD open: the bottom pane has the axis, the main pane keeps the mark
    m.ind = { ...m.ind, rsi: true, macd: true }; v.syncIndicators(); raf.flush();
    a.eq(marksIn(...all()).length, 1); a.eq(mk.parentNode, hosts.main); a.eq(mk.className, "cd-mark", "no axis under the main pane now: 10 px from its foot");
    // nothing changes: nothing written
    const w0 = D.writes.n;
    v.applyPaneLayout(); v.syncIndicators(); raf.flush(); v.applyPaneLayout();
    a.eq(D.writes.n, w0, "no move and no class write while the owner and the axis stay");
    // a maximised sub-pane takes it (item 41 part 2: the one time axis is the library's; #41 fix round 2: right under the
    // maximised pane, the rows of the panes under it collapsed, js/panes.js)
    v.setMaximised("rsi");
    a.eq(mk.parentNode, hosts.rsi, "moved into the maximised pane"); a.eq(marksIn(...all()).length, 1, "still one");
    a.eq(mk.className, "cd-mark on-axis", "RSI holds the axis while maximised, MACD under it (was: not on the axis, which lay under MACD's 2 px pane)"); a.eq(v.markOwner(), "rsi");
    a.eq(v.markElement(), mk, "the same element moved, none made");
    v.setMaximised(null);
    a.eq(mk.parentNode, hosts.main, "restored: back in the main pane"); a.eq(mk.className, "cd-mark"); a.eq(v.markOwner(), "main");
    // #41 fix round 1 (4.2.0's look): the time axis is under the last pane that is not folded (js/panes.js axisPlan), so with
    // both sub-panes folded it is the main pane's: the mark above it; with MACD folded alone it is RSI's: not the main pane's;
    // with RSI folded alone it is MACD's
    m.paneFolded = { rsi: true, macd: true }; v.applyPaneLayout();
    a.eq(mk.className, "cd-mark on-axis", "both folded: the axis under the main pane, the mark above it"); a.eq(mk.parentNode, hosts.main);
    m.paneFolded = { macd: true }; v.applyPaneLayout();
    a.eq(mk.className, "cd-mark", "MACD folded: the axis under RSI");
    m.paneFolded = { rsi: true }; v.applyPaneLayout();
    a.eq(mk.className, "cd-mark", "RSI folded: the axis under MACD");
    m.paneFolded = {}; v.applyPaneLayout();
    // the last pane maximised: its host holds the axis
    v.setMaximised("macd"); a.eq(mk.parentNode, hosts.macd); a.eq(mk.className, "cd-mark on-axis", "MACD is the last pane: above the axis");
    m.ind = { ...m.ind, macd: false }; v.syncIndicators(); raf.flush();
    a.eq(v.maximised(), null); a.eq(mk.parentNode, hosts.main, "the maximised pane removed: the mark is the main pane's again");
    a.eq(mk.className, "cd-mark", "RSI is the bottom pane now");
    m.ind = { ...m.ind, rsi: false }; v.syncIndicators(); raf.flush();
    a.eq(mk.className, "cd-mark on-axis", "no sub-pane: above the main pane's axis");
    // a second chart (a layout cell) has its own, in its own pane
    const D2hosts = { main: D.el(), col: { dataset: {} } };
    const v2 = createChartView({ hosts: D2hosts, model: { timezone: "exchange", indHidden: {}, ...model() }, handlers: {}, lwc: f.lwc, raf });
    v2.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(marksIn(D2hosts.main).length, 1, "the second chart's mark in its own main pane"); a.ok(v2.markElement() !== mk, "its own element");
    a.eq(marksIn(...all()).length, 1, "the first chart's still one");
    // dispose: taken away
    v.dispose();
    a.eq(marksIn(...all()).length, 0, "dispose takes the mark away"); a.eq(mk.parentNode, null); a.eq(v.markElement(), null);
    a.eq(marksIn(D2hosts.main).length, 1, "the other chart's stays");
    v2.dispose(); a.eq(marksIn(D2hosts.main).length, 0);
    // a test's plain hosts (no document element): no mark, the owner still known
    const v3 = createChartView({ hosts: { main: { id: "main" } }, model: { timezone: "exchange", indHidden: {}, ...model() }, handlers: {}, lwc: f.lwc, raf });
    v3.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(v3.markElement(), null); a.eq(v3.markOwner(), "main"); v3.dispose();
    // makeMark alone
    const lone = makeMark(D.doc);
    a.eq(lone.className, "cd-mark"); a.eq(lone.getAttribute("aria-hidden"), "true"); checkLogoImg(a, lone, "makeMark");
    a.ok(!lone.hasAttribute("id"), "no id");
  });

  t.test("final audit A9: css/app.css: the mark takes no pointer, sits 10 px from the plot's bottom left corner (above the 28 px time axis on .on-axis), over the chart and under the overlay, legend and drawer; hidden under the drawer and on a folded pane; no rule names the library's logo; its opacity is a token of every theme; LOGO: the logo's image fills the 22 px box and nothing recolours it per theme", a => {
    const r = rule(".cd-mark");
    a.ok(r, "a .cd-mark rule");
    a.eq(r["pointer-events"], "none", "no pointer: a press there is the chart's (no target, no Tab stop)");
    a.eq(r.position, "absolute"); a.eq(r.left, "10px"); a.eq(r.bottom, "10px", "10 px from the foot of a pane without the axis (the library's logo: left 10, bottom 10 of the plot)");
    a.eq(r.width, "22px"); a.eq(r.height, "22px", "about the logo's footprint (35 x 19)");
    a.eq(r["z-index"], "3", "the logo's own layer: over the chart, under the drawing overlay (11), the legend and labels (12)");
    a.eq(r.opacity, "var(--mark-alpha)", "subtle");
    a.eq(rule(".cd-mark.on-axis")?.bottom, "38px", "above the time axis (28 px at the chart's 11 px font) by the same 10 px");
    const img = rule(".cd-mark img");
    a.eq([img?.display, img?.width, img?.height].join(), "block,100%,100%", "LOGO: the logo's image fills the mark's 22 px box");
    a.eq(rule(".pane.sub.folded > .cd-mark, .pane.mark-under > .cd-mark")?.visibility, "hidden", "hidden on a folded pane and under the open drawer (drawer.js syncCovered)");
    a.ok(!/tv-attr-logo|logo-under/.test(APP_CSS), "no rule for the library's logo (its link, the A5 class, item 46's 41 px box)");
    a.ok(!/pointer-events\s*:\s*(auto|all)/.test(APP_CSS.slice(APP_CSS.indexOf(".cd-mark{"), APP_CSS.indexOf(".pane.sub.folded > .cd-mark"))), "nothing gives it a pointer back");
    // LOGO: the dark tile stays dark in every theme: no rule but these touches the mark, none recolours or filters it
    const css = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    const markRules = [...css.matchAll(/(^|[}\n])([^{}\n]*\.cd-mark[^{}]*)\{([^}]*)\}/g)].map(m => m[2].trim());
    a.eq(markRules.join(" | "), [".cd-mark", ".cd-mark.on-axis", ".cd-mark img", ".pane.sub.folded > .cd-mark, .pane.mark-under > .cd-mark"].join(" | "),
         "the mark's only rules (none per theme)");
    a.ok(!/\.cd-mark[^{]*\{[^}]*(filter|mix-blend-mode|fill|color)\s*:/.test(css), "nothing recolours or filters it");
    a.ok(!/--mark-(tile|up|down)/.test(TOKENS_CSS + APP_CSS), "the old mark's colour tokens are gone (the logo carries its own colours)");
    for(const th of THEME_IDS){
      const tk = tokensFor(parsedTokens, { theme: th, scheme: "green-red", root: true });
      const al = parseFloat(tk["--mark-alpha"]); a.eq(al, 0.75, `${th}: A9's opacity, the same in every theme`);
    }
    a.ok(TOKENS_CSS.includes("--mark-alpha"), "a token");
  });

  if(typeof document !== "undefined" && typeof window !== "undefined" && document.body){
    t.test("final audit A9 (browser): auditPage no longer leaves the chart library's markup out of the title rule (its one titled element was the TradingView logo, off now): a library logo shown again is a finding", async a => {
      const host = document.createElement("div"); host.id = "app";
      host.innerHTML = `<div class="tv-lightweight-charts"><a href="#a9" title="Charting by TradingView" style="display:inline-block; width:35px; height:19px">TV</a></div>`;
      document.body.append(host);
      try{
        const C = await import("../js/a11y-check.js");
        const found = C.auditPage({ coarse: false }).violations.filter(v => /Charting by TradingView/.test(v.message));
        a.ok(found.some(v => v.rule.startsWith("title-attribute")), "the logo's title is reported: " + found.map(v => v.rule).join());
      }finally{ host.remove(); }
    });
    t.test("final audit A9 (browser): the real lightweight-charts in a frame with the app's stylesheets: no TradingView link on any chart; the mark sits exactly where the library's own logo sits on a chart of the same size and options (with the time axis, without it, in a maximised sub-pane); a press on it reaches the chart; hidden by .mark-under and on a folded pane; one per chart of two; LOGO: the owner's logo image loads under the app's CSP, 22 px, the same in all four themes; 4 charts: 4 marks and no id twice", async a => {
      const vendor = new URL("../vendor/lightweight-charts-5.3.0.standalone.production.js", import.meta.url).href;   // item 41: the library index.html loads
      const loader = new URL("./mark-frame.js", import.meta.url).href;
      const f = document.createElement("iframe");
      f.style.cssText = "position:absolute; left:-20000px; top:0; width:1000px; height:2100px; border:0";
      f.srcdoc = `<!doctype html><html lang="en" data-theme="dark"><head><meta charset="utf-8"><title>A9 frame</title><style>${TOKENS_CSS}</style><style>${APP_CSS}</style>`
        + `<script src="${vendor}"></script><script type="module" src="${loader}"></script></head><body style="margin:0">`
        + `<div class="cell" id="cA" style="width:900px; height:600px"><div class="pane" data-h="paneMain"></div><div class="pane-split"></div><div class="pane sub" data-pane="rsi" hidden style="--pane-h:150px"></div></div>`
        + `<div class="cell" id="cB" style="width:900px; height:300px"><div class="pane" data-h="paneMain"></div></div>`
        + `<div class="cell" id="cR" style="width:900px; height:600px"><div class="pane" data-h="paneMain"></div></div>`
        + `<div class="cell" id="cC" style="width:440px; height:260px"><div class="pane" data-h="paneMain"></div></div>`
        + `<div class="cell" id="cD" style="width:440px; height:260px"><div class="pane" data-h="paneMain"></div></div></body></html>`;
      const loaded = new Promise(r => f.addEventListener("load", r, { once: true }));
      document.body.append(f);
      const views = [];
      try{
        await loaded;
        const w = f.contentWindow, doc = f.contentDocument;
        for(let i = 0; i < 100 && !(w.markFrame && w.LightweightCharts); i++) await new Promise(r => setTimeout(r, 50));
        if(!w.markFrame || !w.LightweightCharts) throw new Error("the frame's chart module or library did not load");
        const C = w.markFrame.chart, L = w.LightweightCharts;
        const q = s => doc.querySelector(s);
        const paneA = q("#cA > .pane"), rsiA = q("#cA > .pane.sub"), paneB = q("#cB > .pane"), refPane = q("#cR > .pane");
        const mA = { timezone: "exchange", indHidden: {}, ...model() };
        const vA = C.createChartView({ hosts: { main: paneA, rsi: rsiA, col: q("#cA") }, model: mA, handlers: {}, lwc: L, palette: () => pal("dark") });
        const vB = C.createChartView({ hosts: { main: paneB, col: q("#cB") }, model: { timezone: "exchange", indHidden: {}, ...model() }, handlers: {}, lwc: L, palette: () => pal("dark") });
        views.push(vA, vB);
        vA.setData({ prec: 2, range: "fit" }); vB.setData({ prec: 2, range: "fit" });
        vA.resizeNow(); vB.resizeNow();                       // laid out and painted now (no frame needed: a background tab has none)
        /* item 41 part 2: what js/panes.js does for a column: the chart's stack as tall as the column, the panes' px handed to
           the chart (RSI 150, the main pane the rest; maximised: the room, the others 2 px), the hosts as tall as the panes
           (the last one with the time axis); the library's screenshot applies a pending layout at once (no frame needed) */
        const colA = q("#cA");
        const layOut = v => {
          const H = colA.clientHeight - colA.clientHeight % 2, lay = v.paneLayout(), subs = v.paneKeys(), mx = v.maximised();
          colA.style.setProperty("--stack-h", H + "px"); colA.classList.add("laid");
          const room = H - subs.length - lay.axis;
          const hs = mx ? { main: 2, ...Object.fromEntries(subs.map(k => [k, k === mx ? room - 2 * subs.length : 2])) }
                        : { main: room - 150 * subs.length, ...Object.fromEntries(subs.map(k => [k, 150])) };
          v.setPaneHeights(hs); v.takeMainScreenshot();
          const last = subs.length ? subs[subs.length - 1] : "main";
          paneA.style.setProperty("--pane-h", (hs.main + (last === "main" ? lay.axis : 0)) + "px");
          for(const k of subs) v.paneHostOf(k).style.setProperty("--pane-h", (hs[k] + (k === last ? lay.axis : 0)) + "px");
        };
        layOut(vA);
        // the library's own logo, on a chart of the same size and the app's options, as the reference
        let ref = null;
        const refLogo = (wd, ht, axis) => {
          ref?.remove(); refPane.style.cssText = `flex:none; width:${wd}px; height:${ht}px`;
          const o = C.createOptions(L, pal("dark"), false);
          ref = L.createChart(refPane, { ...o, autoSize: false, width: wd, height: ht, layout: { ...o.layout, attributionLogo: true }, timeScale: { ...o.timeScale, visible: axis } });
          ref.addSeries(L.LineSeries).setData([{ time: "2026-01-02", value: 1 }, { time: "2026-01-05", value: 2 }]);   // item 41: v5's addSeries
          ref.resize(wd, ht, true);
          const lg = refPane.querySelector("#tv-attr-logo"), lr = lg.getBoundingClientRect(), pr = refPane.getBoundingClientRect();
          return { left: lr.left - pr.left, bottom: pr.bottom - lr.bottom };
        };
        const at = (mk, pane) => { const r = mk.getBoundingClientRect(), p = pane.getBoundingClientRect(); return { left: r.left - p.left, bottom: p.bottom - r.bottom, w: r.width, h: r.height }; };
        // (the library keeps its chart an even number of px tall, so in a pane of an odd height its logo sat 1 px higher)
        const near = (x, y, msg) => a.ok(Math.abs(x - y) <= 1, `${msg}: ${x} vs ${y}`);
        const libLinks = () => [...doc.querySelectorAll("#cA a, #cB a, #tv-attr-logo")].filter(x => !refPane.contains(x));
        // the main pane alone (with the time axis)
        a.eq(libLinks().length, 0, "no library logo or link on the app's charts");
        const mk = paneA.querySelector(".cd-mark");
        a.ok(mk, "the mark in the main pane"); a.eq(doc.querySelectorAll("#cA .cd-mark").length, 1, "one in the chart");
        a.eq(doc.querySelectorAll("#cB .cd-mark").length, 1, "and one in the second chart");
        // the reference is as large as the pane's content box (the view sizes its charts so: resizeNow, clientWidth / Height)
        const r1 = refLogo(paneA.clientWidth, paneA.clientHeight, true), m1 = at(mk, paneA);
        near(m1.left, r1.left, "with the axis: the mark's left is the logo's"); near(m1.bottom, r1.bottom, "and its foot");
        a.eq(m1.w, 22); a.eq(m1.h, 22);
        const cs = w.getComputedStyle(mk);
        a.eq(cs.pointerEvents, "none"); a.eq(cs.visibility, "visible"); a.eq(cs.position, "absolute"); a.eq(Number(cs.opacity), 0.75);
        // final audit LOGO: the owner's logo in an <img>, loaded under the app's Content-Security-Policy (this page is served
        // with it, and a srcdoc frame keeps its parent's policy), 22 x 22, the only thing in the mark
        const img = mk.querySelector("img");
        a.eq(mk.querySelectorAll("img").length, 1, "one image"); a.eq(mk.querySelectorAll("svg").length, 0, "no inline SVG");
        for(let i = 0; i < 60 && !(img.complete && img.naturalWidth > 0); i++) await new Promise(r => setTimeout(r, 50));
        a.ok(img.complete && img.naturalWidth > 0, "the logo file loaded (the CSP's img-src allows it)");
        a.eq(img.currentSrc, C.MARK_SRC, "the logo file"); a.ok(/\/icons\/chartdesk\.svg$/.test(img.currentSrc), img.currentSrc);
        const ib = img.getBoundingClientRect(); a.eq([ib.width, ib.height].join(), "22,22", "it fills the mark's 22 px box");
        // the dark tile stays dark in every theme: the page changes nothing on it (an <img> cannot see the page's tokens)
        for(const th of THEME_IDS){
          doc.documentElement.dataset.theme = th;
          const ms = w.getComputedStyle(mk), is = w.getComputedStyle(img);
          a.eq([ms.opacity, ms.filter, is.filter, ms.mixBlendMode, is.mixBlendMode, is.opacity, ms.visibility].join(), "0.75,none,none,normal,normal,1,visible", `${th}: shown as drawn, at .75`);
        }
        doc.documentElement.dataset.theme = "dark";
        const hitAt = el => { const r = el.getBoundingClientRect(); return doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); };
        const hit = hitAt(mk);
        a.ok(hit && !mk.contains(hit) && !!hit.closest(".tv-lightweight-charts"), "a press on the mark is the chart's: " + (hit && hit.tagName));
        // RSI open: no axis under the main pane
        mA.ind = { ...mA.ind, rsi: true }; vA.syncIndicators(); vA.resizeNow(); layOut(vA);
        a.ok(!rsiA.hidden, "fixture: RSI's pane shown");
        const r2 = refLogo(paneA.clientWidth, paneA.clientHeight, false), m2 = at(mk, paneA);
        a.eq(mk.parentNode, paneA, "still the main pane's");
        near(m2.left, r2.left, "without the axis: the left"); near(m2.bottom, r2.bottom, "and the foot, 10 px");
        a.eq(m2.bottom, 10);
        // RSI maximised: the mark in its pane, above its axis
        vA.setMaximised("rsi"); vA.resizeNow(); layOut(vA);
        a.eq(mk.parentNode, rsiA, "moved into the maximised pane"); a.eq(doc.querySelectorAll("#cA .cd-mark").length, 1);
        const r3 = refLogo(rsiA.clientWidth, rsiA.clientHeight, true), m3 = at(mk, rsiA);
        near(m3.left, r3.left, "maximised: the left"); near(m3.bottom, r3.bottom, "and the foot above its axis");
        a.eq(w.getComputedStyle(mk).visibility, "visible", "shown in the maximised pane");
        a.ok(!!hitAt(mk)?.closest(".tv-lightweight-charts"), "a press there is the chart's (item 41 part 2: RSI's pane of it, under its host)");
        // hidden under the drawer (its pane's class) and on a folded pane (CSS)
        rsiA.classList.add("mark-under"); a.eq(w.getComputedStyle(mk).visibility, "hidden", "under the drawer: hidden"); rsiA.classList.remove("mark-under");
        rsiA.classList.add("folded"); a.eq(w.getComputedStyle(mk).visibility, "hidden", "on a folded pane: hidden"); rsiA.classList.remove("folded");
        vA.setMaximised(null); vA.resizeNow(); layOut(vA);
        a.eq(mk.parentNode, paneA, "restored");
        a.eq(libLinks().length, 0, "still no library logo after every change");
        a.eq([...doc.querySelectorAll("#cA .cd-mark [id], #cB .cd-mark [id], #cA .cd-mark[id], #cB .cd-mark[id]")].length, 0, "no id in either mark");
        a.eq(mk.getAttribute("aria-hidden"), "true");
        ref?.remove();
        // final audit LOGO: a page of 4 charts (a 2 x 2 layout's cells) has 4 marks, each the logo's image, and no id twice
        // (auditPage's duplicate-id rule); the drawing's gradient ids are nowhere in the page
        for(const id of ["cC", "cD"]){
          const v = C.createChartView({ hosts: { main: q(`#${id} > .pane`), col: q(`#${id}`) }, model: { timezone: "exchange", indHidden: {}, ...model() }, handlers: {}, lwc: L, palette: () => pal("dark") });
          views.push(v); v.setData({ prec: 2, range: "fit" }); v.resizeNow();
        }
        const marks = [...doc.querySelectorAll("#cA .cd-mark, #cB .cd-mark, #cC .cd-mark, #cD .cd-mark")];
        a.eq(marks.length, 4, "4 charts: 4 marks");
        for(let i = 0; i < 60 && !marks.every(m => m.querySelector("img")?.complete); i++) await new Promise(r => setTimeout(r, 50));
        a.eq(marks.filter(m => m.querySelector("img")?.naturalWidth > 0).length, 4, "each shows the logo");
        const ids = [...doc.querySelectorAll("[id]")].map(e => e.id), twice = ids.filter((x, i) => ids.indexOf(x) !== i);
        a.eq(twice.join(), "", "no id used twice on a page of 4 charts");
        a.eq(doc.querySelectorAll("#cdBg, #cdRim, #cdF1, #cdF2, #cdF3, #cdF4, #cdCandle, linearGradient").length, 0, "the drawing's gradients stay inside the image");
      }finally{
        for(const v of views){ try{ v.dispose(); }catch(e){} }
        f.remove();
      }
    });
  }
}
