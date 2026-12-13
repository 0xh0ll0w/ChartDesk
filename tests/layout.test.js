/* Item 44: tabbed, resizable sidebar and resizable panes (the pure parts).
   - layout-model.js: the sidebar's width rules (220-520, 272), its edge's keys; the sub-panes'
     heights fitted into a column (main >= 160, sub-pane >= 60, folded 24) and what a splitter
     drag does; the separator keys; the drawer's height; the rail's order and the saved tab; the
     watchlist handle's drop index and move;
   - watch-model.js: the densities and change styles, the sparkline size per density, a size or a
     fill colour change redrawing the sparkline, the fill's start (`top`);
   - userdata.js: the new view and settings fields round trip, with clamps.
   Runs in Node and in the self-test page. */
import { SIDEBAR, PANE, DRAWER, KEY_STEP, KEY_STEP_BIG, clampSidebarWidth, sidebarDragWidth, sidebarKeyWidth, separatorStep,
         cleanPaneHeight, fitPaneHeights, dragSplit, clampDrawerHeight, railTabs, pickTab, dropIndex, moveTo } from "../js/layout-model.js";
import { DENSITIES, CHANGE_STYLES, normDensity, normChangeStyle, sparkSize, sparkState, sparkNeedsDraw, sparkGeometry, SPARK_W, SPARK_H } from "../js/watch-model.js";
import { defaultDoc, normalizeDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { APP_CSS, INDEX_HTML } from "./css-tokens.js";

const sum = o => Object.values(o).reduce((s, x) => s + x, 0);

export default function(t){
  t.test("sidebar width: 220-520, 272 by default; a drag to the left widens; the edge's keys", a => {
    a.eq(SIDEBAR.min, 220); a.eq(SIDEBAR.max, 520); a.eq(SIDEBAR.def, 272);
    a.eq(clampSidebarWidth(300), 300); a.eq(clampSidebarWidth(100), 220); a.eq(clampSidebarWidth(900), 520); a.eq(clampSidebarWidth(300.6), 301);
    for(const bad of [null, undefined, "300", NaN, Infinity, {}]) a.eq(clampSidebarWidth(bad), 272, `not a number (${String(bad)}): the default`);
    a.eq(sidebarDragWidth(272, 1100, 1000), 372, "edge dragged 100 px left: 100 px wider");
    a.eq(sidebarDragWidth(272, 1100, 1150), 222, "50 px right: narrower");
    a.eq(sidebarDragWidth(272, 1100, 1300), 220, "never below the minimum");
    a.eq(sidebarDragWidth(272, 1100, 500), 520, "never above the maximum");
    a.eq(sidebarKeyWidth(272, "ArrowLeft", false), 272 + KEY_STEP, "ArrowLeft moves the edge left: wider");
    a.eq(sidebarKeyWidth(272, "ArrowRight", false), 272 - KEY_STEP);
    a.eq(sidebarKeyWidth(272, "ArrowLeft", true), 272 + KEY_STEP_BIG, "Shift: a big step");
    a.eq(sidebarKeyWidth(516, "ArrowLeft", true), 520, "clamped");
    a.eq(sidebarKeyWidth(300, "Home", false), 220); a.eq(sidebarKeyWidth(300, "End", false), 520); a.eq(sidebarKeyWidth(300, "Enter", false), 272, "Enter = the double-click reset");
    a.eq(sidebarKeyWidth(300, "ArrowUp", false), null, "ArrowUp does nothing on a vertical edge"); a.eq(sidebarKeyWidth(300, "a", false), null);
    a.eq(separatorStep("ArrowUp", false, "horizontal"), -KEY_STEP); a.eq(separatorStep("ArrowDown", true, "horizontal"), KEY_STEP_BIG);
    a.eq(separatorStep("ArrowLeft", false, "horizontal"), null); a.eq(separatorStep("ArrowDown", false, "vertical"), null);
  });

  t.test("pane heights: chosen heights fit the column; main >= 160, sub-pane >= 60, folded 24; the choices are never changed", a => {
    a.eq(PANE.mainMin, 160); a.eq(PANE.paneMin, 60); a.eq(PANE.def, 118); a.eq(PANE.folded, 24);
    const two = [{ key: "rsi", want: 118 }, { key: "macd", want: 118 }];
    let f = fitPaneHeights(812, two);
    a.eq(f.heights.rsi, 118); a.eq(f.heights.macd, 118); a.eq(f.main, 576, "room: the main pane takes the rest");
    f = fitPaneHeights(400, [{ key: "rsi", want: 300 }, { key: "macd", want: 100 }]);
    a.eq(f.main, 160, "too tall: the main pane keeps its minimum");
    a.eq(f.heights.rsi + f.heights.macd, 240, "the panes give back exactly what was missing");
    a.ok(f.heights.rsi > f.heights.macd && f.heights.macd >= 60, "in proportion to what each has above its minimum");
    // rsi had 240 above its minimum, macd 40 (280 in all) and 160 had to go: each keeps 120/280 of it
    a.near(f.heights.rsi - 60, 240 * 120 / 280, 1, "rsi keeps its share above the minimum (to the pixel)");
    a.near(f.heights.macd - 60, 40 * 120 / 280, 1, "macd too");
    f = fitPaneHeights(250, two);
    a.eq(f.heights.rsi, 60); a.eq(f.heights.macd, 60); a.eq(f.main, 130, "even the minimums do not fit: sub-panes keep theirs, main the rest");
    f = fitPaneHeights(50, two); a.eq(f.main, 0, "never negative");
    f = fitPaneHeights(812, [{ key: "rsi", want: 300, folded: true }, { key: "macd", want: 118 }]);
    a.eq(f.heights.rsi, 24, "folded: its label only"); a.eq(f.main, 812 - 24 - 118);
    // item 46 fix round 1: under a finger the label's buttons are 40 px, so is the fold (panes.js foldedHeight)
    a.eq(PANE.foldedTouch, 40);
    f = fitPaneHeights(812, [{ key: "rsi", want: 300, folded: true }, { key: "macd", want: 118 }], { folded: PANE.foldedTouch });
    a.eq(f.heights.rsi, 40, "a finger: 40 px folded"); a.eq(f.main, 812 - 40 - 118);
    f = fitPaneHeights(500, [{ key: "rsi", want: 10 }, { key: "macd", want: null }]);
    a.eq(f.heights.rsi, 60, "below the minimum: the minimum"); a.eq(f.heights.macd, 118, "no choice: the default");
    // rounding: integers that add up exactly
    f = fitPaneHeights(401, [{ key: "a", want: 133 }, { key: "b", want: 134 }, { key: "c", want: 135 }]);
    a.ok(Object.values(f.heights).every(Number.isInteger), "whole pixels"); a.eq(f.main + sum(f.heights), 401, "the column exactly");
    a.eq(f.main, 160);
    a.eq(cleanPaneHeight(30), 60); a.eq(cleanPaneHeight(150.4), 150); a.eq(cleanPaneHeight("x"), 118);
  });

  t.test("splitter drag: trades height with the nearest unfolded element above; minimums hold; a folded pane's splitter is fixed", a => {
    const start = { main: 576, panes: [{ key: "rsi", h: 118 }, { key: "macd", h: 118 }] };
    a.eq(JSON.stringify(dragSplit(start, 0, -50)), JSON.stringify({ rsi: 168 }), "RSI's splitter up 50: RSI +50 (the main pane takes the rest)");
    a.eq(JSON.stringify(dragSplit(start, 0, 40)), JSON.stringify({ rsi: 78 }));
    a.eq(dragSplit(start, 0, 500).rsi, 60, "never below 60");
    a.eq(dragSplit(start, 0, -1000).rsi, 118 + 576 - 160, "the main pane keeps 160");
    a.eq(JSON.stringify(dragSplit(start, 1, -30)), JSON.stringify({ macd: 148, rsi: 88 }), "MACD's splitter trades with RSI above it");
    a.eq(JSON.stringify(dragSplit(start, 1, -100)), JSON.stringify({ macd: 176, rsi: 60 }), "RSI stops at 60");
    a.eq(JSON.stringify(dragSplit(start, 1, 100)), JSON.stringify({ macd: 60, rsi: 176 }), "MACD stops at 60");
    const folded = { main: 670, panes: [{ key: "rsi", h: 24, folded: true }, { key: "macd", h: 118 }] };
    a.eq(JSON.stringify(dragSplit(folded, 1, -40)), JSON.stringify({ macd: 158 }), "above it RSI is folded: it trades with the main pane");
    a.eq(JSON.stringify(dragSplit(folded, 0, -40)), "{}", "a folded pane's own splitter does nothing");
    a.eq(JSON.stringify(dragSplit(start, 5, 10)), "{}", "no such pane");
    const squeezed = { main: 150, panes: [{ key: "rsi", h: 118 }] };
    a.eq(dragSplit(squeezed, 0, -40).rsi, 118, "the main pane already below its minimum: the pane cannot grow");
    a.eq(dragSplit(squeezed, 0, 30).rsi, 88, "but it can shrink");
  });

  t.test("drawer height: 45% of the column by default, at least 120, leaving 48 px of chart", a => {
    a.eq(clampDrawerHeight(null, 800), 360); a.eq(clampDrawerHeight(300, 800), 300);
    a.eq(clampDrawerHeight(50, 800), DRAWER.min); a.eq(clampDrawerHeight(2000, 800), 800 - DRAWER.top);
    a.eq(clampDrawerHeight(300, 100), 120, "a tiny column: the minimum wins");
    a.eq(clampDrawerHeight(-5, 800), 360, "not a height: the default");
    a.eq(clampDrawerHeight(null, 660, "explorer", 390), 460, "space below the wrapped controls");
    a.eq(clampDrawerHeight(null, 400, "wltable", 680), 352, "keep the chart's top");
    a.eq(clampDrawerHeight(210, 660, "explorer", 390), 210, "manual height wins");
    a.eq(clampDrawerHeight(null, 800, "explorer", 1250), 360, "wide column");
  });

  t.test("rail: tabs in order (then registration), hidden ones left out; a saved tab not on the rail shows the first", a => {
    const tabs = [{ id: "news", order: 40, seq: 2 }, { id: "watch", order: 0, seq: 1 }, { id: "alerts", order: 40, seq: 3 }, { id: "fin", order: 30, seq: 4, hidden: true }];
    a.eq(railTabs(tabs).map(x => x.id).join(), "watch,news,alerts");
    a.eq(pickTab("news", ["watch", "news"]), "news"); a.eq(pickTab("fin", ["watch", "news"]), "watch", "an index has no Financials tab: the first");
    a.eq(pickTab("x", []), null);
  });

  t.test("watchlist handle: drop index from the rows' midpoints; moving to an insertion index", a => {
    const mids = [20, 60, 100, 140];
    a.eq(dropIndex(mids, 5), 0); a.eq(dropIndex(mids, 40), 1); a.eq(dropIndex(mids, 99), 2); a.eq(dropIndex(mids, 500), 4);
    const L = ["A", "B", "C", "D"];
    a.eq(moveTo(L, 1, 3).join(), "A,C,B,D", "B dropped between C and D");
    a.eq(moveTo(L, 1, 4).join(), "A,C,D,B", "to the end");
    a.eq(moveTo(L, 2, 0).join(), "C,A,B,D", "to the top");
    a.eq(moveTo(L, 1, 1).join(), "A,B,C,D", "just above itself: unchanged"); a.eq(moveTo(L, 1, 2).join(), "A,B,C,D", "just below itself: unchanged");
    a.eq(moveTo(L, 9, 0).join(), "A,B,C,D"); a.eq(moveTo(L, 0, 9).join(), "A,B,C,D", "out of range: unchanged");
    a.eq(L.join(), "A,B,C,D", "the list itself is not changed");
  });

  t.test("watch-model: densities, change styles, sparkline size; a size or fill change redraws, an unchanged poll does not", a => {
    a.eq(DENSITIES.map(d => d.id).join(), "comfortable,compact"); a.eq(CHANGE_STYLES.map(d => d.id).join(), "text,pill");
    a.eq(normDensity("compact"), "compact"); a.eq(normDensity("x"), "comfortable"); a.eq(normChangeStyle("pill"), "pill"); a.eq(normChangeStyle(null), "text");
    a.eq(JSON.stringify(sparkSize("comfortable")), JSON.stringify({ w: SPARK_W, h: SPARK_H })); a.eq(JSON.stringify(sparkSize("compact")), JSON.stringify({ w: 40, h: 18 }));
    const d = { closes: [1, 2, 3, 2.5], prev: 2, chg: 3 }, col = { up: "u", down: "d", base: "b", fillUp: "fu", fillDown: "fd" };
    const s1 = sparkState(d, col, 1), s2 = sparkState({ ...d, closes: [1, 2, 3, 2.5] }, { ...col }, 1);
    a.eq(s1.w, SPARK_W); a.eq(s1.h, SPARK_H, "the comfortable size by default");
    a.eq(sparkNeedsDraw(s1, s2), false, "same closes, colours and size: nothing to draw");
    a.eq(sparkNeedsDraw(s1, sparkState(d, col, 1, sparkSize("compact"))), true, "another density: drawn again at its size");
    a.eq(sparkNeedsDraw(s1, sparkState(d, { ...col, fillUp: "x" }, 1)), true, "another fill colour (a theme's own fill opacity): drawn again");
    const g = sparkGeometry([10, 12, 11], 9, 40, 18);
    a.eq(g.points.length, 3); a.eq(g.points[2][0], 39, "the last point at the right edge of a 40 px canvas");
    a.eq(g.top, Math.min(...g.points.map(p => p[1])), "the fill starts at the line's highest point");
    a.ok(g.top >= 0 && g.top < 18 && g.base > g.top, "inside the canvas, above the previous-close line here");
  });

  t.test("userdata: the sidebar, pane and drawer view fields and the watchlist style settings round trip, clamped", a => {
    const d = defaultDoc();
    for(const k of ["paneFolded", "drawerHeight"]) a.ok(k in d.view, "view." + k);
    a.eq(d.settings.density, "comfortable"); a.eq(d.settings.changeStyle, "text");
    let s = stateFromDoc(d);
    a.eq(s.sidebarTab, "watch"); a.eq(s.sidebarWidth, 272); a.eq(JSON.stringify(s.paneHeights), JSON.stringify({ rsi: 118, macd: 118, rs: 118 }));   // item 20: rs
    a.eq(JSON.stringify(s.paneFolded), "{}"); a.eq(s.drawerHeight, null); a.eq(s.density, "comfortable"); a.eq(s.changeStyle, "text");
    const st = { ...s, sidebarTab: "news", sidebarWidth: 999, paneHeights: { rsi: 30, macd: 200, stoch: 90 }, paneFolded: { macd: true, rsi: false },
                 drawerHeight: 333.4, density: "compact", changeStyle: "pill" };
    writeStateToDoc(d, st, ["view", "watchStyle"]);
    a.eq(d.view.sidebarTab, "news", "a tab not on the rail yet is kept (it shows the first tab meanwhile)");
    a.eq(d.view.sidebarWidth, 520, "clamped"); a.eq(JSON.stringify(d.view.paneHeights), JSON.stringify({ rsi: 60, macd: 200, rs: 118, stoch: 90 }), "at least 60; other panes' keys kept (item 20: rs's default)");
    a.eq(JSON.stringify(d.view.paneFolded), JSON.stringify({ macd: true }), "only true folds are stored"); a.eq(d.view.drawerHeight, 333);
    a.eq(d.settings.density, "compact"); a.eq(d.settings.changeStyle, "pill");
    s = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(d))));
    a.eq(s.sidebarTab, "news"); a.eq(s.sidebarWidth, 520); a.eq(s.paneHeights.stoch, 90); a.eq(s.paneFolded.macd, true); a.eq(s.drawerHeight, 333);
    a.eq(s.density, "compact"); a.eq(s.changeStyle, "pill");
    const odd = stateFromDoc(normalizeDoc({ schema: 2, view: { sidebarWidth: "wide", sidebarTab: 5, paneHeights: { rsi: "x" }, paneFolded: [1], drawerHeight: -3 },
                                            settings: { density: "huge", changeStyle: 7 } }));
    a.eq(odd.sidebarWidth, 272); a.eq(odd.sidebarTab, "watch"); a.eq(odd.paneHeights.rsi, 118); a.eq(odd.paneHeights.macd, 118);
    a.eq(JSON.stringify(odd.paneFolded), "{}"); a.eq(odd.drawerHeight, null); a.eq(odd.density, "comfortable"); a.eq(odd.changeStyle, "text");
    // a state without the item-44 fields (an older caller) leaves the document's as they were
    const d2 = defaultDoc(); d2.view.sidebarWidth = 400;
    writeStateToDoc(d2, { symbol: "SPY", interval: "1d", range: "1y", type: "candles" }, ["view"]);
    a.eq(d2.view.sidebarWidth, 400); a.eq(d2.view.sidebarTab, "watch");
  });

  /* ---- fix round 1: rules of css/app.css and index.html a browser applies (read from the files) ---- */
  t.test("watchlist css (fix round 1): the header scrolls with the rows (sticky), so a scrollbar narrows both alike", a => {
    // item 46: #watchRows carries its listbox role and name; a comment may sit between the two
    a.ok(/<div id="watchScroll">\s*<div id="watchCols"[^>]*>[\s\S]*?<\/div>\s*(<!--[\s\S]*?-->\s*)?<div id="watchRows"[^>]*><\/div>\s*<\/div>/.test(INDEX_HTML),
         "index.html: #watchCols and #watchRows are the two children of #watchScroll");
    const top = cssRules(cssSplit(APP_CSS).top);
    const scroller = one(top, "#watchScroll"), cols = one(top, "#watchCols"), rows = one(top, "#watchRows");
    a.eq(decl(scroller, "overflow-y"), "auto", "#watchScroll is the scroller"); a.eq(decl(scroller, "min-height"), "0");
    a.eq(decl(cols, "position"), "sticky"); a.eq(decl(cols, "top"), "0"); a.ok(decl(cols, "background"), "the header covers the rows under it");
    a.eq(decl(scroller, "scroll-padding-top"), decl(cols, "height"), "a row scrolled to by keyboard focus stops below the header");
    a.ok(rows && !/overflow/.test(rows), "#watchRows no longer scrolls on its own (its scrollbar would narrow the rows alone)");
    a.ok(!top.some(r => /overflow/.test(r.body) && sels(r).some(s => s === "#watchRows" || s === "#watchCols")), "no other rule gives either one a scrollbar");
  });

  t.test("item 29 fix round 1: a sidebar tab's scroller (.dt-scroll) is the containing block of what is absolutely placed in it, so a table's .sr-only caption is clipped by it (was: placed under #sidePanel at its unscrolled spot, the whole page taller than the window)", a => {
    const top = cssRules(cssSplit(APP_CSS).top);
    const scroller = one(top, ".dt-scroll"), sr = one(top, ".sr-only");
    a.eq(decl(scroller, "overflow-y"), "auto", "the scroller"); a.eq(decl(sr, "position"), "absolute");
    a.eq(decl(scroller, "position"), "relative");
  });

  t.test("#41 fix round 2 (4.2.0's look, a checker's finding): app.css: the library's rows chart.js marks data-cd-collapsed (the panes at its least under the pane that holds the time axis, and the separator above each) are collapsed, so the axis lies right under that pane's plot (was: covered by the last open host, --tail-h, a 3 px strip a pane where the vertical lines stopped short); the separator over a pane folded under the axis is --split-h tall (js/panes.js TAIL_SPLIT, 4.2.0's 4 px) and draws the library's line in its colour 1 px down, as 4.2.0's splitter, its focus ring kept", a => {
    const top = cssRules(cssSplit(APP_CSS).top);
    const rows = one(top, ".cd-stack tr[data-cd-collapsed]"), split = one(top, ".pane-split.under-axis");
    const line = one(top, ".pane-split.under-axis:not(:focus-visible)::before"), ring = one(top, ".pane-split:focus-visible::before");
    a.eq(decl(rows, "visibility"), "collapse", "the rows take no room on the page (their cells keep their sizes)");
    a.eq(decl(split, "flex-basis"), "var(--split-h, 1px)");
    a.eq(decl(line, "top"), "1px", "4.2.0's splitter: the line 1 px down"); a.eq(decl(line, "background"), "var(--chart-border)", "the library's separator colour (themeOptions: the palette's border)");
    a.eq(decl(ring, "background"), "var(--accent)", "a focused one shows the ring as any separator (the line's rule is not over it)");
    a.ok(!/--tail-h|\.pane\.tail\b/.test(APP_CSS), "no covered strip above the axis any more");
  });

  t.test("watchlist css (fix round 1): a compact row with no data says so in its change cell (the name line is hidden there)", a => {
    const top = cssRules(cssSplit(APP_CSS).top);
    a.eq(decl(one(top, '#watch[data-density="compact"] .wname'), "display"), "none", "compact hides the name line, where comfortable rows say \"No data\"");
    a.eq(decl(one(top, '#watch[data-density="compact"] .wrow.nodata .wc::before'), "content"), '"No data"', "compact: the note in the change cell");
  });

  t.test("watchlist css (fix round 1): a row's ✕ takes clicks only once it has faded in; with reduced motion it shows at once and waits the same", a => {
    const { top, at } = cssSplit(APP_CSS), rules = cssRules(top);
    const HOVER = [".wrow:hover .wacts", ".wrow:focus-visible .wacts", ".wrow:focus-within .wacts"];
    const base = one(rules, ".wacts"), shown = one(rules, HOVER[0]);
    a.ok(rules.some(r => HOVER.every(s => sels(r).includes(s)) && r.body === shown), "one rule for hover and keyboard focus");
    a.eq(decl(base, "pointer-events"), "none"); a.eq(decl(base, "opacity"), "0");
    a.eq(decl(shown, "pointer-events"), "auto"); a.eq(decl(shown, "opacity"), "1");
    const tin = transitions(decl(shown, "transition")), tout = transitions(decl(base, "transition"));
    a.ok(tin.opacity && tin.opacity.dur > 0, "it fades in");
    a.ok(tin["pointer-events"] && tin["pointer-events"].delay >= tin.opacity.dur + tin.opacity.delay, "clickable only when the fade has ended");
    a.eq(tout["pointer-events"]?.delay, 0, "leaving the row: not clickable at once");
    for(const [name, body] of [["shown", shown], ["base", base]])
      a.ok(/transition\s*:[^;]*;[\s\S]*transition-behavior\s*:\s*allow-discrete/.test(body), name + ": allow-discrete after the shorthand (which resets it), so pointer-events waits");
    const rm = at.find(b => /prefers-reduced-motion:\s*reduce/.test(b.prelude));
    const rmShown = rm && one(cssRules(rm.inner), HOVER[0]);
    a.ok(rmShown, "the reduced-motion block has the hovered rule");
    const trm = transitions(decl(rmShown, "transition"));
    a.ok(!trm.opacity && trm["pointer-events"]?.delay >= tin.opacity.dur, "reduced motion: no fade, the same wait before it takes clicks");
    a.eq(decl(rmShown, "transition-behavior"), "allow-discrete");
  });
}

/* tiny CSS readers for the checks above (the app's own stylesheet: no strings with braces or "@") */
/** {top: the text outside at-rules, at: [{prelude, inner}]} */
function cssSplit(css){
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = { top: "", at: [] }; let i = 0;
  while(i < css.length){
    const j = css.indexOf("@", i);
    if(j < 0){ out.top += css.slice(i); break; }
    out.top += css.slice(i, j);
    const open = css.indexOf("{", j), semi = css.indexOf(";", j);
    if(open < 0 || (semi >= 0 && semi < open)){ i = semi < 0 ? css.length : semi + 1; continue; }
    let depth = 0, k = open;
    for(; k < css.length; k++){ if(css[k] === "{") depth++; else if(css[k] === "}" && --depth === 0) break; }
    out.at.push({ prelude: css.slice(j, open).trim(), inner: css.slice(open + 1, k) });
    i = k + 1;
  }
  return out;
}
const cssRules = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));
const sels = r => r.sel.split(",").map(s => s.trim().replace(/\s+/g, " "));
/** The body of the one rule whose selector list holds `sel` (null if none; an error if several). */
function one(rules, sel){
  const hit = rules.filter(r => sels(r).includes(sel));
  if(hit.length > 1) throw new Error(`css: ${hit.length} rules for ${sel}`);
  return hit.length ? hit[0].body : null;
}
/** The last value of `prop` declared in a rule body (null if none). */
function decl(body, prop){
  if(body == null) return null;
  let v = null;
  for(const m of body.matchAll(new RegExp(`(?:^|;|\\s)${prop.replace(/[-]/g, "\\-")}\\s*:\\s*([^;]+)`, "g"))) v = m[1].trim();
  return v;
}
/** A transition shorthand as {property: {dur, delay}} in ms. */
function transitions(v){
  const out = {};
  for(const item of String(v || "").split(",")){
    const toks = item.trim().split(/\s+/), times = toks.filter(x => /^-?[\d.]+m?s$/.test(x)).map(x => x.endsWith("ms") ? parseFloat(x) : parseFloat(x) * 1000);
    const prop = toks.find(x => /^[a-z-]+$/.test(x) && !/^(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|allow-discrete|normal)$/.test(x));
    if(prop) out[prop] = { dur: times[0] ?? 0, delay: times[1] ?? 0 };
  }
  return out;
}
