/* Item 46: the layout decisions (js/responsive.js), the accessibility decisions and the checker's
   rules (js/a11y-model.js), and what index.html / app.css must hold for them. Pure: runs in Node
   and on the self-test page. */
import { BREAKPOINTS, MEDIA, COMPACT_QUERY, ICONS_QUERY, layoutMode, moreGroups, tabBarItems, tabTarget, FIT_STEPS, fitLevel, fitTokens } from "../js/responsive.js";
import { tipPlacement, loadAnnouncement, paneAnnouncement, ROLES, REQUIRED_CONTEXT, REQUIRED_OWNED, LEAF_ROLES,
         badAriaValue, contrastNeed, textContrast, tabOrderJumps, targetTooSmall, rectWhenFocused, focusWalk, visiblePart } from "../js/a11y-model.js";
import { APP_CSS, INDEX_HTML, TOKENS_CSS } from "./css-tokens.js";

/** Final audit A5 fix round 1: a stylesheet's rules in order, each {sel, decl, media: [the @media queries around it]}
    (comments taken out; enough of a parser for app.css: @-blocks nest, a rule's declarations hold no braces).
    Item 52 fix round 1: tests/welcome.test.js reads the layers' z-index with it too. */
export function cssRules(src){
  const css = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [], stack = [];
  let i = 0, start = 0;
  while(i < css.length){
    const ch = css[i];
    if(ch === "{"){
      const head = css.slice(start, i).replace(/\s+/g, " ").trim();
      if(head.startsWith("@")){ stack.push(head); start = ++i; continue; }
      const end = css.indexOf("}", i);
      out.push({ sel: head, decl: css.slice(i + 1, end).replace(/\s+/g, " "),
                 media: stack.filter(h => h.startsWith("@media ")).map(h => h.slice(7).trim()) });
      start = i = end + 1; continue;
    }
    if(ch === "}"){ stack.pop(); start = ++i; continue; }
    i++;
  }
  return out;
}

export default function(t){
  t.test("layoutMode: the plan's breakpoints (1,100 / 700) and the compact top bar below 900 px", a => {
    const m = w => layoutMode(w).name;
    a.eq(m(1440), "full"); a.eq(m(1100), "full", "exactly 1,100 px: full");
    a.eq(m(1099), "tablet"); a.eq(m(1024), "tablet"); a.eq(m(768), "tablet"); a.eq(m(700), "tablet", "exactly 700 px: tablet");
    a.eq(m(699), "phone"); a.eq(m(375), "phone");
    a.eq(layoutMode(1024).sidebar, "overlay"); a.eq(layoutMode(1440).sidebar, "docked"); a.eq(layoutMode(375).sidebar, "view");
    a.eq(layoutMode(1024).compact, false, "1,024 px keeps the full top bar"); a.eq(layoutMode(899).compact, true); a.eq(layoutMode(900).compact, false);
    a.eq(layoutMode(375).tabBar, true); a.eq(layoutMode(700).tabBar, false);
    // ranges: a dropdown on a phone, with a mouse below 1,024 px and with a finger below 1,240 px (item 18: twelve
    // buttons, 40 px under a finger, do not fit)
    a.eq(layoutMode(375).rangeMenu, true); a.eq(layoutMode(800).rangeMenu, true); a.eq(layoutMode(800, true).rangeMenu, true);
    a.eq(layoutMode(1023).rangeMenu, true); a.eq(BREAKPOINTS.rangeMenu, 1024);
    a.eq(layoutMode(1024, true).rangeMenu, true, "a finger at 1,024 px: twelve ranges are a dropdown (item 18)");
    a.eq(layoutMode(1239, true).rangeMenu, true); a.eq(layoutMode(1240, true).rangeMenu, false, "a finger at 1,240 px: the buttons fit");
    a.eq(layoutMode(1024).rangeMenu, false, "a mouse at 1,024 px: the buttons fit");
    a.eq(layoutMode(0).name, "full", "an unknown width: the full layout"); a.eq(layoutMode(NaN).name, "full");
    a.eq(BREAKPOINTS.phone, 700); a.eq(BREAKPOINTS.full, 1100);
  });
  t.test("layoutMode fix round 1: with a finger the compact top bar applies below 1,240 px (measured: the full bar's 40 px controls need up to 1,185 px as icons, 1,385 px with every label), the sidebar's overlay still below 1,100", a => {
    a.eq(BREAKPOINTS.touchCompact, 1240); a.eq(BREAKPOINTS.touchIcons, 1440);
    for(const w of [1100, 1150, 1180, 1194, 1239]){
      const m = layoutMode(w, true);
      a.eq(m.compact, true, `a finger at ${w} px: the compact bar`); a.eq(m.name, "full"); a.eq(m.sidebar, "docked", "the sidebar docked, as saved");
      a.eq(m.more.map(g => g.id).join(), "chart,app"); a.eq(m.rangeMenu, true, "item 18: the twelve ranges are a dropdown with a finger below 1,240 px");
      a.eq(layoutMode(w, false).compact, false, `a mouse at ${w} px: the full bar`);
    }
    for(const w of [1240, 1280, 1366, 1440]) a.eq(layoutMode(w, true).compact, false, `a finger at ${w} px: the full bar`);
    a.eq(COMPACT_QUERY, "(max-width: 899.98px), (max-width: 1239.98px) and (pointer: coarse)");
    a.eq(ICONS_QUERY, "(max-width: 1330px), (max-width: 1439.98px) and (pointer: coarse)", "item 39 part 2: 1,330 (item 36: 1,290; item 30: 1,250; was 1,140)");
  });
  t.test("moreGroups: what the More panel holds (nothing in the full layout; the phone adds tools and display)", a => {
    a.eq(moreGroups({ phone: false, compact: false }).length, 0);
    const tab = moreGroups({ phone: false, compact: true });
    a.eq(tab.map(g => g.id).join(), "chart,app");
    a.eq(tab[0].from.join(), "#tbChart,#tbTools", "whole groups: a later item's button comes along");
    const ph = moreGroups({ phone: true, compact: true });
    a.eq(ph.map(g => g.id).join(), "chart,draw,display,app");
    a.eq(ph.find(g => g.id === "display").from.join(), "#tzBtn,#scaleSeg,#fitBtn,#scaleBtn,#trBtn,#extBtn");     // item 38: fit, the scale's options
    a.ok(ph.find(g => g.id === "display").self, "the display controls move themselves (not their children)");
    a.eq(layoutMode(375).more.length, 4); a.eq(layoutMode(1440).more.length, 0);
  });
  t.test("tabBarItems / tabTarget: Chart, the sidebar's tabs (only those registered), More", a => {
    const tabs = [{ id: "watch", label: "Watchlist", icon: "<svg/>", badge: null }, { id: "alerts", label: "Alerts", badge: "2" }];
    const it = tabBarItems(tabs, { view: "side", tab: "alerts" });
    a.eq(it.map(x => x.id).join(), "chart,side:watch,side:alerts,more");
    a.eq(it.filter(x => x.current).map(x => x.id).join(), "side:alerts", "the view shown is current");
    a.eq(it[2].badge, "2");
    a.eq(tabBarItems([], { view: "chart" }).map(x => x.id + (x.current ? "*" : "")).join(), "chart*,more", "no sidebar tab: Chart and More");
    a.eq(tabBarItems(null, { view: "more" }).find(x => x.current).id, "more");
    a.eq(JSON.stringify(tabTarget("side:watch")), JSON.stringify({ view: "side", tab: "watch" }));
    a.eq(tabTarget("more").view, "more"); a.eq(tabTarget("chart").view, "chart"); a.eq(tabTarget("??").view, "chart");
  });
  t.test("tipPlacement: centred below its control, above when there is no room, inside the window", a => {
    const vp = { width: 1000, height: 600 };
    const p = tipPlacement({ left: 100, right: 140, top: 10, bottom: 38 }, { width: 80, height: 24 }, vp);
    a.eq(p.side, "below"); a.eq(p.top, 44); a.eq(p.left, 80, "centred on the control");
    const up = tipPlacement({ left: 100, right: 140, top: 570, bottom: 594 }, { width: 80, height: 24 }, vp);
    a.eq(up.side, "above"); a.eq(up.top, 570 - 6 - 24);
    a.eq(tipPlacement({ left: 2, right: 20, top: 10, bottom: 30 }, { width: 200, height: 20 }, vp).left, 8, "kept 8 px from the left edge");
    a.eq(tipPlacement({ left: 980, right: 998, top: 10, bottom: 30 }, { width: 200, height: 20 }, vp).left, 1000 - 8 - 200, "and from the right");
    a.eq(tipPlacement({ left: 100, right: 120, top: 10, bottom: 30 }, { width: 2000, height: 20 }, vp).left, 8, "wider than the window: at the margin");
    const tall = tipPlacement({ left: 100, right: 120, top: 100, bottom: 120 }, { width: 50, height: 590 }, vp);
    a.ok(tall.top >= 0 && tall.side === "below", "taller than the room either side: below, kept on screen");
    // item 33 fix round 1: beside a list of rows (data-tip-beside): left of the list, level with the row, never over the next one
    const row = { left: 700, right: 980, top: 200, bottom: 240 }, size = { width: 300, height: 60 }, beside = { left: 690 };
    a.eq(JSON.stringify(tipPlacement(row, size, vp, { beside })), JSON.stringify({ left: 690 - 6 - 300, top: 200, side: "left" }));
    a.eq(tipPlacement({ ...row, left: 940 }, size, vp, { beside }).left, 384, "a button at the row's end: beside the list too, not over its row");
    a.eq(tipPlacement({ ...row, top: 570, bottom: 598 }, size, vp, { beside }).top, 600 - 8 - 60, "kept inside the window"); a.eq(tipPlacement({ ...row, top: 2 }, size, vp, { beside }).top, 8);
    a.eq(tipPlacement(row, size, vp, { beside: { left: 313 } }).side, "below", "no room beside it: below"); a.eq(tipPlacement(row, size, vp, { beside: { left: 314 } }).side, "left"); a.eq(tipPlacement(row, size, vp, { beside: null }).side, "below");
  });
  t.test("loadAnnouncement / paneAnnouncement: what the live region says (direction in words)", a => {
    a.eq(loadAnnouncement({ symbol: "AAPL", interval: "1d", range: "1y" }, { price: "271.23", chg: "+1.20 (+0.44%)" }),
         "AAPL, daily bars, 1 year. Last 271.23, up 1.20 (0.44%).");
    a.eq(loadAnnouncement({ symbol: "SPY", interval: "5m", range: "5d", prepost: true }, { price: "512.00", chg: "-3.10 (-0.60%)" }),
         "SPY, 5-minute bars, 5 days, extended hours. Last 512.00, down 3.10 (0.60%).");
    a.eq(loadAnnouncement({ symbol: "BTC-USD", interval: "60m", range: "3mo" }, { price: "—", chg: "" }), "BTC-USD, 1-hour bars, 3 months.", "no price yet");
    a.eq(loadAnnouncement({ symbol: "X", interval: "1wk", range: "5y" }), "X, weekly bars, 5 years.");
    a.eq(loadAnnouncement(null), ""); a.eq(loadAnnouncement({}), "");
    a.eq(paneAnnouncement({ title: "Couldn't load ZZZ", lines: ["Yahoo Finance has no data for this symbol."] }),
         "Couldn't load ZZZ. Yahoo Finance has no data for this symbol.");
    a.eq(paneAnnouncement({ title: "T", lines: [] }), "T"); a.eq(paneAnnouncement(null), "");
  });
  t.test("checker tables and values: roles, required context, attribute values", a => {
    for(const r of ["button", "tab", "tablist", "tabpanel", "option", "listbox", "menu", "menuitemradio", "menuitemcheckbox", "dialog",
                    "combobox", "switch", "separator", "region", "main", "banner", "tooltip", "status", "img", "navigation", "group"])
      a.ok(ROLES.has(r), r + " is a role");
    a.ok(!ROLES.has("dropdown") && !ROLES.has("menuitemcheck"), "typos are not roles");
    a.ok(REQUIRED_CONTEXT.option.includes("listbox") && REQUIRED_CONTEXT.tab.includes("tablist") && REQUIRED_CONTEXT.menuitemradio.includes("group"));
    a.ok(REQUIRED_OWNED.listbox.includes("option") && REQUIRED_OWNED.menu.includes("menuitemcheckbox"));
    a.ok(LEAF_ROLES.has("option") && LEAF_ROLES.has("button") && !LEAF_ROLES.has("listbox"));
    a.eq(badAriaValue("aria-pressed", "true"), null); a.eq(badAriaValue("aria-pressed", "mixed"), null);
    a.ok(badAriaValue("aria-pressed", "yes"), "a token outside the list");
    a.ok(badAriaValue("aria-expanded", ""), "empty is not a value");
    a.eq(badAriaValue("aria-haspopup", "dialog"), null); a.ok(badAriaValue("aria-haspopup", "popup"));
    const has = id => ["a", "b"].includes(id);
    a.eq(badAriaValue("aria-controls", "a b", has), null); a.ok(/names no element: c/.test(badAriaValue("aria-controls", "a c", has)));
    a.eq(badAriaValue("aria-activedescendant", "", has), null, "an empty active descendant is allowed");
    a.ok(badAriaValue("aria-activedescendant", "a b", has), "one id only");
    a.eq(badAriaValue("aria-valuenow", "272"), null); a.ok(badAriaValue("aria-valuenow", "wide"));
    a.eq(badAriaValue("aria-label", "anything"), null, "free text is not checked");
  });
  t.test("checker contrast: targets by size and weight, translucent layers composited", a => {
    a.eq(contrastNeed(13, "400"), 4.5); a.eq(contrastNeed(24, "400"), 3); a.eq(contrastNeed(19, "700"), 3); a.eq(contrastNeed(18, "700"), 4.5);
    const w = textContrast("#000000", ["#ffffff"]); a.near(w.ratio, 21, 1e-6);
    a.near(textContrast("#777777", ["rgba(0, 0, 0, 0)", "#ffffff"]).ratio, 4.48, 0.01, "a transparent layer is skipped");
    // the legend backing (the chart background at 82%) over the page: composited before the ratio
    const r = textContrast("#d1d4dc", ["rgba(19, 23, 34, 0.82)"], "#ffffff");
    a.ok(r.ratio > 4.5 && r.ratio < 12, "82% over white: " + r.ratio.toFixed(2));
    a.near(textContrast("#d1d4dc", ["#131722", "#ffffff"]).ratio, textContrast("#d1d4dc", ["#131722"]).ratio, 1e-9, "the first opaque layer ends the stack");
    a.eq(textContrast("not a colour", ["#fff"]).ratio, null);
  });
  t.test("checker order and size: a Tab step back up-left is a jump; targets under 24 / 40 px", a => {
    const r = (l, t, w = 30, h = 28) => ({ rect: { left: l, top: t, right: l + w, bottom: t + h } });
    a.eq(tabOrderJumps([r(10, 9), r(50, 9), r(90, 9)]).join(), "", "along the top bar");
    a.eq(tabOrderJumps([r(1300, 9), r(6, 60), r(6, 100)]).join(), "", "top bar's end to the tool rail below: reading order");
    a.eq(tabOrderJumps([r(10, 9), r(700, 60), r(1200, 60)]).join(), "", "down into the chart, across to the sidebar");
    a.eq(tabOrderJumps([r(700, 300), r(10, 9)]).join(), "0", "from the chart back to the top-left: a jump");
    a.eq(tabOrderJumps([r(1200, 60), r(1300, 9)]).join(), "", "up and to the right (the sidebar's rail) is not");
    a.ok(targetTooSmall({ width: 20, height: 18 }, 24)); a.ok(!targetTooSmall({ width: 28, height: 28 }, 24));
    a.ok(targetTooSmall({ width: 28, height: 28 }, 40)); a.ok(!targetTooSmall({ width: 40, height: 40 }, 40)); a.ok(!targetTooSmall(null, 40));
  });
  t.test("final audit A5: a Tab stop is measured where focus puts it (scrolled into view in the lists around it): the last link of the phone's scrolled Macro view, then the footer under the list, is reading order, not a jump", a => {
    const box = (left, top, right, bottom) => ({ left, top, right, bottom });
    // measured on the phone (375 x 812): the Macro view's FRED link far down its scroller (#dt-scroll, 86-691 on screen),
    // the footer's link under the scroller, to its left
    const link = box(246, 1209, 337, 1249), foot = box(47, 733, 201, 747), scroller = box(0, 86, 375, 691);
    a.eq(tabOrderJumps([{ rect: link }, { rect: foot }]).join(), "0", "measured where it lies scrolled out: the old false jump");
    const at = rectWhenFocused(link, [scroller]);
    a.eq(`${at.left},${at.top},${at.right},${at.bottom}`, "246,651,337,691", "focused: at the scroller's foot");
    a.eq(at.width, 91); a.eq(at.height, 40);
    a.eq(tabOrderJumps([{ rect: at }, { rect: foot }]).join(), "", "then down to the footer: reading order");
    // above the visible part: to its top edge; inside it: where it is; taller than the box: its top at the box's top
    const up = rectWhenFocused(box(10, 20, 50, 60), [scroller]);
    a.eq(`${up.top},${up.bottom}`, "86,126");
    const inside = rectWhenFocused(box(10, 300, 50, 340), [scroller]);
    a.eq(`${inside.left},${inside.top},${inside.right},${inside.bottom}`, "10,300,50,340");
    const tall = rectWhenFocused(box(10, 900, 50, 1700), [scroller]);
    a.eq(tall.top, 86, "a stop taller than the box shows its start");
    // sideways (the top bar scrolled, a table): to the box's right edge
    const wide = rectWhenFocused(box(500, 10, 540, 40), [box(0, 0, 375, 46)]);
    a.eq(`${wide.left},${wide.right}`, "335,375");
    // nested boxes, innermost first: into the inner list, then the inner list's part into the outer one
    const nested = rectWhenFocused(box(20, 2000, 60, 2040), [box(0, 900, 375, 1200), scroller]);
    a.eq(`${nested.top},${nested.bottom}`, "651,691", "into the inner list's foot (1,160), then the outer one's (691)");
    a.eq(rectWhenFocused(link, []).top, 1209, "no scrolling box: unchanged");
    a.eq(rectWhenFocused(null, [scroller]), null);
  });
  t.test("final audit A5 fix round 1: the Tab stops are reached in order, each list keeping the scroll the stops before gave it (focusWalk): a jump back up and left among stops all scrolled out of a list is still one; the Macro view's order still none", a => {
    const box = (left, top, right, bottom, key) => ({ left, top, right, bottom, key });
    const s = box(0, 86, 375, 691, "scroller");
    const txt = r => `${r.left},${r.top},${r.right},${r.bottom}`;
    // the checker's probe: stop a far down the list, then b 100 px above it and to its left, both below the visible part
    const a1 = { rect: box(200, 1000, 240, 1040), boxes: [s] }, b1 = { rect: box(20, 900, 60, 940), boxes: [s] };
    const each = [a1, b1].map(x => ({ rect: rectWhenFocused(x.rect, x.boxes) }));
    a.eq(tabOrderJumps(each).join(), "", "each stop from the scroll of now: both at the list's foot (the jump missed)");
    const walk = focusWalk([a1, b1]);
    a.eq(txt(walk[0]), "200,651,240,691", "a: scrolled to the list's foot (349 px)");
    a.eq(txt(walk[1]), "20,551,60,591", "b: already in view once the list scrolled for a, so where it is then");
    a.eq(tabOrderJumps(walk.map(rect => ({ rect }))).join(), "0", "a jump back up and left, as the user sees it");
    // the Macro view (A5): its FRED link far down the list, then the footer's link under the list: reading order still
    const link = { rect: box(246, 1209, 337, 1249), boxes: [s] }, foot = { rect: box(47, 733, 201, 747), boxes: [] };
    a.eq(tabOrderJumps(focusWalk([link, foot]).map(rect => ({ rect }))).join(), "", "no jump");
    // down a list: each stop a little lower, the list scrolled a little more each time (a stop already in view stays)
    const rows = [1000, 1050, 1100].map(top => ({ rect: box(20, top, 60, top + 40), boxes: [s] }));
    a.eq(focusWalk(rows).map(r => r.top).join(), "651,651,651", "each brought to the foot in turn");
    const back = focusWalk([...rows, { rect: box(20, 300, 60, 340), boxes: [s] }]);
    a.eq(back[3].top, 86, "then a stop near the list's start: above its visible part by then (the list scrolled 449 px), to its top edge");
    // another list's stops are not moved by this one's scroll; a stop in a list inside a scrolled list moves with both
    const other = box(400, 86, 700, 691, "other");
    const w2 = focusWalk([a1, { rect: box(420, 300, 460, 340), boxes: [other] }]);
    a.eq(w2[1].top, 300, "another list: unchanged");
    const inner = box(0, 900, 375, 1200, "inner");
    const w3 = focusWalk([a1, { rect: box(20, 950, 60, 990), boxes: [inner, s] }]);
    a.eq(txt(w3[1]), "20,601,60,641", "inside an inner list the outer one scrolled: moved by the outer's 349 px, in view in both");
    a.eq(focusWalk([{ rect: null }]).join(), "", "(no rect: null)"); a.eq(focusWalk(null).length, 0);
  });
  t.test("final audit A5 fix round 2: a target partly scrolled out of a list is pressable on its visible part (visiblePart): the watchlist table's last header, half under the drawer's edge at 1,024 px", a => {
    const box = (left, top, right, bottom) => ({ left, top, right, bottom });
    const txt = r => r && `${r.left},${r.top},${r.right},${r.bottom} ${r.width}x${r.height}`;
    // measured at 1,024 x 768: the "Mkt cap" header 969-1014, its table's scroll box .wt-scroll 44-984 (the rail beyond it)
    const head = box(969, 501, 1014, 520), scroll = box(44, 470, 984, 700);
    a.eq(txt(visiblePart(head, [scroll])), "969,501,984,520 15x19", "its visible part: up to the box's right edge");
    a.eq(txt(visiblePart(head, [])), "969,501,1014,520 45x19", "no scrolling box: the whole rect");
    a.eq(txt(visiblePart(box(10, 690, 50, 720), [scroll])), "44,690,50,700 6x10", "clipped on two sides");
    // nested boxes: the part inside both
    a.eq(txt(visiblePart(box(100, 100, 200, 200), [box(150, 0, 400, 400), box(0, 120, 400, 180)])), "150,120,200,180 50x60");
    a.eq(visiblePart(box(990, 501, 1030, 520), [scroll]), null, "wholly outside (beyond the right edge): nothing shows");
    a.eq(visiblePart(box(984, 501, 1030, 520), [scroll]), null, "touching the edge: nothing shows");
    a.eq(visiblePart(null, [scroll]), null);
  });
  t.test("final audit A5: the top bar's measured fallback: the fewest steps at which it fits, tried from none; app.css has each step, in the breakpoints' order", a => {
    a.eq(FIT_STEPS, 6);
    const tried = [];
    a.eq(fitLevel(n => { tried.push(n); return false; }), 0, "fits as it is: no step"); a.eq(tried.join(), "0", "one try");
    tried.length = 0;
    a.eq(fitLevel(n => { tried.push(n); return n < 2; }), 2); a.eq(tried.join(), "0,1,2", "from none up: parts come back when there is room");
    a.eq(fitLevel(() => true), 6, "nothing is enough: every step");
    a.eq(fitTokens(0), ""); a.eq(fitTokens(1), "1"); a.eq(fitTokens(3), "1 2 3"); a.eq(fitTokens(9), "1 2 3 4 5 6"); a.eq(fitTokens(-1), ""); a.eq(fitTokens(NaN), "");
    const css = APP_CSS.replace(/\s+/g, " ");
    for(const [n, rule] of [[1, '#topbar[data-fit~="1"] .logo-txt{display:none}'], [2, '#topbar[data-fit~="2"] .sym-badge.exch{display:none}'],
                            [2, '#topbar[data-fit~="2"] #tbChart .tb-lbl{position:absolute;'], [3, '#topbar[data-fit~="3"] .sym-badge.type{display:none}'],
                            [4, '#topbar[data-fit~="4"] > .logo, #topbar[data-fit~="4"] > .logo + .tb-sep{display:none}'], [5, '#topbar[data-fit~="5"] .tb-sep{margin:0 1px}'],
                            [6, '#topbar[data-fit~="6"] #qState #qStateTxt{position:absolute;']])
      a.ok(css.includes(rule), `step ${n}: ${rule}`);
  });
  t.test("final audit A5: the range buttons are at least 24 px wide where they are narrowed (below 1,280 px: \"1Y\" was 22 px at 1,024); fix round 1: with a mouse only, and no later rule takes a finger's 40 px minimum away from any control of the coarse block's list", a => {
    const rules = cssRules(APP_CSS);
    const narrowed = rules.filter(r => r.sel === ".rg-btn" && r.media.join() === "(max-width: 1279.98px)");
    a.eq(narrowed.map(r => r.decl.trim()).join(" | "), "padding:0 5px", "below 1,280 px: narrower sides (for any pointer)");
    const mouse = rules.filter(r => r.sel === ".rg-btn" && r.media.join() === "(max-width: 1279.98px) and (not (pointer: coarse))");
    a.eq(mouse.map(r => r.decl.trim()).join(" | "), "min-width:24px", "and at least 24 px wide with a mouse");
    // the finger's rule: every control of the list at least 40 x 40 px; a rule after it that a coarse pointer can match,
    // with a selector of that list and a smaller minimum, wins (the same specificity, later): none may
    const coarseAt = rules.findIndex(r => r.media.join() === "(pointer: coarse)" && r.sel.split(",").map(s => s.trim()).includes(".rg-btn")
                                          && /min-height:40px; min-width:40px/.test(r.decl));
    a.ok(coarseAt > 0, "the coarse block's 40 px rule");
    const list = rules[coarseAt].sel.split(",").map(s => s.trim());
    a.ok(list.includes(".iv-btn") && list.includes(".tb-btn") && list.includes(".lg-btn"), "(its list)");
    const coarseCan = r => r.media.every(q => !/not \(pointer: coarse\)|\(pointer: fine\)/.test(q));
    const small = r => [...r.decl.matchAll(/min-(?:width|height):\s*(\d+(?:\.\d+)?)px/g)].some(m => Number(m[1]) < 40);
    const bad = rules.slice(coarseAt + 1).filter(r => coarseCan(r) && r.sel.split(",").some(s => list.includes(s.trim())) && small(r));
    a.eq(bad.map(r => `@media ${r.media.join(" / ") || "(none)"} ${r.sel}{${r.decl.trim()}}`).join(" | "), "",
         "no later rule a finger can match lowers the 40 px minimum (was: the range buttons 24 px wide at 1,240-1,279 px)");
  });
  t.test("final audit A5: on a phone a pane label with a gear shows its \"more\" (its settings and fold), which give way; elsewhere the \"more\" is not shown", a => {
    const css = APP_CSS.replace(/\s+/g, " ");
    a.ok(css.includes('.lg-btn[data-act="plmore"]{display:none}'), "hidden by default");
    const phone = css.indexOf("@media " + MEDIA.phone + "{");
    a.ok(phone > 0, "the phone's block");
    const block = css.slice(phone, css.indexOf("@media", phone + 10));
    a.ok(block.includes('.pane-label .lg-acts.has-more > .lg-btn[data-act="plmore"]{display:inline-flex}'), "shown on a phone");
    a.ok(block.includes('.pane-label .lg-acts.has-more > .lg-btn:is([data-act="gear"], [data-act="fold"]){display:none}'), "its gear and fold give way there");
  });
  t.test("the owner's choice after final audit A5b (2026-11-30): on the rail a click or tap on the fly-out corner opens it, as on TradingView (A5b had passed it through to the group's button): no rule takes a corner's pointer events, for any pointer; each corner in index.html says why its size is the owner's (data-target-exception); in the More view it is a whole row; the look is kept", a => {
    const rules = cssRules(APP_CSS);
    a.eq(rules.filter(r => /pointer-events/.test(r.decl) && r.sel.split(",").some(s => /\.tool-fly/.test(s))).map(r => `${r.media.join(" / ") || "-"} ${r.sel}{${r.decl.trim()}}`).join(" | "), "",
         "no rule takes the corner's pointer events (was: #tools .tool-fly{pointer-events:none})");
    const corners = [...INDEX_HTML.matchAll(/<button class="tool-fly"[^>]*>/g)].map(m => m[0]);
    a.eq(corners.length, 6, "the six corners");
    a.ok(corners.every(c => /data-target-exception="[^"]*owner[^"]*fly-out[^"]*"/.test(c)), "each with the owner's reason and the fly-out's other way in");
    const more = rules.filter(r => r.sel === "#moreSheet .tool-fly");
    a.ok(more.some(r => !r.media.length && /min-height:36px/.test(r.decl)), "a 36 px row there with a mouse");
    a.ok(more.some(r => r.media.join() === "(pointer: coarse)" && /min-height:40px; min-width:40px/.test(r.decl)), "40 x 40 px under a finger");
    // the look: the same 13 px corner (18 px under a finger), in the same place
    a.ok(rules.some(r => r.sel === ".tool-fly" && !r.media.length && /position:absolute; right:0; bottom:0; width:13px; height:13px/.test(r.decl)), "13 px in the group's corner");
    a.ok(rules.some(r => r.sel === ".tool-fly" && r.media.join() === "(pointer: coarse)" && /width:18px; height:18px/.test(r.decl)), "18 px under a finger");
  });
  t.test("final audit A5b fix round 1: on the rail the group's whole box is its button's (the corner overhangs the 32 px button by 4 px at the 40 px group's edge: half its triangle lay over the bare group, where a press reached no one): a transparent ::after on the group, for every pointer, only in #tools", a => {
    const rules = cssRules(APP_CSS);
    const hit = rules.filter(r => r.sel === "#tools .tool-group > .tool::after");
    a.eq(hit.map(r => `${r.media.join(" / ") || "-"} {${r.decl.trim()}}`).join(" | "), '- {content:""; position:absolute; inset:0}', "the group's box, whatever the pointer");
    // drawn as nothing: no other rule gives a rail button's ::after a look, a box or its pointer events
    const LOOK = /(?:^|[;\s])(?:background|border|box-shadow|outline|content|display|position|inset|top|left|right|bottom|width|height|pointer-events|opacity|z-index)(?:-[\w-]+)?:/;
    const after = rules.filter(r => r !== hit[0] && LOOK.test(r.decl) && r.sel.split(",").some(s => /\.tool(?![-\w])[^\s>+~]*::after/.test(s) || /^(?:\*|button)?::after$/.test(s.trim())));
    a.eq(after.map(r => r.sel + "{" + r.decl.trim() + "}").join(" | "), "", "nothing else styles it");
    // placed on the group: the group is positioned and the button is not, nor otherwise a containing block (else the
    // ::after would cover the button alone, and a transform on a press would move it from under the pointer)
    a.ok(rules.some(r => r.sel === ".tool-group" && !r.media.length && /position:relative/.test(r.decl)), "the group is its containing block");
    const lastOf = s => s.trim().split(/[\s>+~]+/).pop();
    const onTool = s => /\.tool(?![-\w])/.test(lastOf(s)) && !lastOf(s).includes("::") && !/#moreSheet/.test(s);
    const box = rules.filter(r => r.sel.split(",").some(onTool) && /(?:^|[;\s])(?:position:\s*(?!static)|transform:|filter:|backdrop-filter:|contain:|will-change:|perspective:)/.test(r.decl));
    a.eq(box.map(r => r.sel + "{" + r.decl.trim() + "}").join(" | "), "", "a rail button is not positioned, transformed or contained");
  });
  t.test("final audit A5b: the indicator settings dialog's colour chips and \"Show on\" rows are 40 px under a finger (were 36 x 36 and 19 px tall); a mouse keeps 24 px chips and plain rows", a => {
    const rules = cssRules(APP_CSS);
    const at = sel => rules.map((r, i) => ({ ...r, i })).filter(r => r.sel.split(",").map(s => s.trim()).includes(sel));
    const fingerChip = at(".is-chip").filter(r => r.media.join() === "(pointer: coarse)");
    a.eq(fingerChip.map(r => r.decl.trim()).join(" | "), "width:40px; height:40px", "the chips: 40 x 40");
    const fingerCheck = at(".is-check").filter(r => r.media.join() === "(pointer: coarse)");
    a.eq(fingerCheck.map(r => r.decl.trim()).join(" | "), "min-height:40px", "a checkbox row (its label is the target): 40 px tall");
    a.ok(at(".is-chip").some(r => !r.media.length && /^width:24px; height:24px/.test(r.decl.trim())), "a mouse's chips: 24 px, as before");
    a.ok(at(".is-check").every(r => r.media.length || !/min-height/.test(r.decl)), "a mouse's rows: no minimum, as before");
    // no later rule a finger can match makes them smaller again
    const coarseCan = r => r.media.every(q => !/not \(pointer: coarse\)|\(pointer: fine\)/.test(q));
    const lower = [...at(".is-chip"), ...at(".is-check")].filter(r => r.i > fingerChip[0].i && coarseCan(r)
      && [...r.decl.matchAll(/(?:^|[;\s])(?:min-)?(?:width|height):\s*(\d+(?:\.\d+)?)px/g)].some(m => Number(m[1]) < 40));
    a.eq(lower.map(r => r.sel + "{" + r.decl.trim() + "}").join(" | "), "", "nothing after the finger's rule lowers them");
    // the dialog's body scrolls inside (its buttons at its end), so 40 px rows never push it off a short window
    a.ok(rules.some(r => r.sel === ".pfo-body" && /overflow-y:auto|overflow:auto/.test(r.decl)) || rules.some(r => /\.dlg-body/.test(r.sel) && /overflow(-y)?:auto/.test(r.decl)), "the dialog's body scrolls");
  });
  t.test("final audit A5b: no rule a finger can match gives a control of the coarse block's 40 px list a smaller minimum through a more specific selector (item 38's fit / scale buttons: .sc-btn.sc-ic 26 px beat .sc-btn's 40), unless the coarse block raises that selector again", a => {
    const rules = cssRules(APP_CSS);
    const coarseAt = rules.findIndex(r => r.media.join() === "(pointer: coarse)" && r.sel.split(",").map(s => s.trim()).includes(".rg-btn")
                                          && /min-height:40px; min-width:40px/.test(r.decl));
    a.ok(coarseAt > 0, "the coarse block's 40 px rule");
    const classes = rules[coarseAt].sel.split(",").map(s => s.trim()).filter(s => /^\.[\w-]+$/.test(s));
    const coarseCan = r => r.media.every(q => !/not \(pointer: coarse\)|\(pointer: fine\)/.test(q));
    const raised = sel => rules.some(q => q.media.join() === "(pointer: coarse)" && q.sel.split(",").map(s => s.trim()).includes(sel)
                                          && /min-(?:width|height):\s*(?:4\d|[5-9]\d)px/.test(q.decl));
    const bad = [];
    for(const r of rules){
      if(!coarseCan(r)) continue;
      const low = [...r.decl.matchAll(/(?:^|[;\s])(min-width|min-height):\s*(\d+(?:\.\d+)?)px/g)].filter(m => Number(m[2]) < 40);
      if(!low.length) continue;
      for(const s of r.sel.split(",").map(x => x.trim())){
        // the compound the rule styles (its last), built on a class of the list with more to it (more specific)
        const last = s.split(/[\s>+~]+/).pop();
        const on = classes.find(c => last === c ? s !== last : last.startsWith(c) && /^[.[:]/.test(last.slice(c.length)));
        if(on && !last.includes("::") && !raised(s)) bad.push(`@media ${r.media.join(" / ") || "(none)"} ${s}{${low.map(m => m[0].trim()).join("; ")}}`);
      }
    }
    a.eq(bad.join(" | "), "", "every such rule is raised again for a finger (was: .sc-btn.sc-ic{min-width:26px}: the fit and scale buttons 26 x 40 at 1,240-1,440 px)");
  });
  if(typeof document !== "undefined" && typeof window !== "undefined" && document.body){
    /* Final audit A5 (browser): the real checker on a fixture of its own (added to the page, taken away after). */
    const fixture = async (html, css, fn) => {
      const st = document.createElement("style"); st.textContent = css;
      const host = document.createElement("div"); host.id = "a5fix"; host.innerHTML = html;
      document.head.append(st); document.body.append(host);
      try{ const C = await import("../js/a11y-check.js"); return await fn(C, host); }
      finally{ host.remove(); st.remove(); }
    };
    t.test("final audit A5 (browser): auditPage measures a Tab stop where focus puts it: a link at the end of a scrolled list, then a link under the list to its left, is no focus-order finding", async a => {
      await fixture(`<div id="a5list" style="height:120px; width:300px; margin-left:20px; overflow:auto"><div style="height:900px"></div><a id="a5last" href="#a5" style="display:inline-block; margin-left:200px; width:60px; height:30px">Last</a></div>
                     <div style="margin-left:20px"><a id="a5foot" href="#a5" style="display:inline-block; width:60px; height:30px">Foot</a></div>`, "", async (C, host) => {
        const last = host.querySelector("#a5last").getBoundingClientRect(), foot = host.querySelector("#a5foot").getBoundingClientRect();
        a.ok(foot.bottom <= last.top && foot.right <= last.left + 4, "fixture: scrolled out, the last link lies below and right of the footer's");
        const jumps = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "focus-order" && /a5/.test(v.message));
        a.eq(jumps.map(v => v.message).join(" | "), "", "no jump: focused, the last link is at the list's foot, above the footer");
      });
    });
    t.test("final audit A5 fix round 1 (browser): auditPage reaches the Tab stops in order: in a list scrolled to its start, a stop far down and to the right, then one 100 px above it to its left (both below the visible part), is a jump back up and left", async a => {
      await fixture(`<div id="a5list" style="height:200px; width:300px; overflow:auto"><div style="position:relative; height:1400px">
                       <a id="a5far" href="#a5" style="position:absolute; top:1000px; left:200px; width:40px; height:40px">Far</a>
                       <a id="a5up" href="#a5" style="position:absolute; top:900px; left:20px; width:40px; height:40px">Up</a></div></div>`, "", async (C, host) => {
        const list = host.querySelector("#a5list");
        a.eq(list.scrollTop, 0, "fixture: the list at its start");
        const jumps = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "focus-order" && /a5/.test(v.message)).map(v => v.message);
        a.ok(jumps.some(m => /a5up/.test(m)), "Far, then Up: a jump (was: none, both measured at the list's foot): " + jumps.join(" | "));
      });
    });
    t.test("final audit A5 (browser): auditPage measures a target's size and room only where it can be pressed: a small button scrolled out of its list, lying over another button outside the list, is no target-size finding; one in view beside it is. Fix round 1: one scrolled out is still measured (under a finger, 20 px tall is too small wherever it lies), and judged beside its own list's targets", async a => {
      await fixture(`<div id="a5box" style="position:relative; height:220px">
          <div id="a5list" style="position:absolute; left:20px; top:0; height:100px; width:300px; overflow:auto"><div style="height:150px"></div>
            <button id="a5chip" type="button" style="display:block; width:40px; height:20px; padding:0; border:0">Chip</button><div style="height:25px"></div>
            <button id="a5chipB" type="button" style="display:block; width:40px; height:20px; padding:0; border:0">ChipB</button><div style="height:300px"></div>
            <div><button id="a5pairA" type="button" style="width:10px; height:10px; padding:0; border:0; margin:0">A</button><button id="a5pairB" type="button" style="width:10px; height:10px; padding:0; border:0; margin:0">B</button></div>
            <div style="height:60px"></div><button id="a5big" type="button" style="display:block; width:44px; height:44px; padding:0; border:0">Big</button></div>
          <button id="a5under" type="button" style="position:absolute; left:20px; top:150px; width:60px; height:30px; padding:0; border:0">Under</button>
          <button id="a5tiny" type="button" style="position:absolute; left:81px; top:150px; width:20px; height:20px; padding:0; border:0">T</button>
          <button id="a5solo" type="button" style="position:absolute; left:30px; top:200px; width:20px; height:20px; padding:0; border:0">S</button>
        </div>`, "", async (C, host) => {
        const chip = host.querySelector("#a5chip").getBoundingClientRect(), under = host.querySelector("#a5under").getBoundingClientRect();
        a.ok(chip.top >= under.top && chip.top < under.bottom && chip.left === under.left, "fixture: the chip, scrolled out, lies on the button under the list");
        const found = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "target-size" && /a5/.test(v.where)).map(v => v.where);
        a.ok(!found.some(w => /a5chip/.test(w)), "the chip scrolled out: room around it in its list, and what lies under it outside the list is not beside it: " + found.join(" | "));
        a.ok(found.some(w => /a5tiny/.test(w)), "a small button in view, 1 px from another: still a finding: " + found.join(" | "));
        a.ok(found.some(w => /a5pairA/.test(w)) && found.some(w => /a5pairB/.test(w)), "two 10 px buttons side by side, scrolled out of the list: crowded by each other (was: never measured): " + found.join(" | "));
        const solo = host.querySelector("#a5solo").getBoundingClientRect(), chipB = host.querySelector("#a5chipB").getBoundingClientRect();
        a.ok(solo.left >= chipB.left && solo.right <= chipB.right && solo.top >= chipB.top && solo.top < chipB.bottom, "fixture: a small button in view lies where a chip scrolled out of the list lies");
        a.ok(!found.some(w => /a5solo/.test(w)), "not crowded by it (it is not there): " + found.join(" | "));
        const coarse = C.auditPage({ coarse: true }).violations.filter(v => v.rule === "target-size" && /a5/.test(v.where)).map(v => v.where);
        a.ok(coarse.some(w => /a5chip/.test(w)), "under a finger the chip scrolled out is too small (20 px, needs 40) (was: never measured): " + coarse.join(" | "));
        a.ok(!coarse.some(w => /a5big/.test(w)), "a 44 px button scrolled out is not");
        const list = host.querySelector("#a5list"); list.scrollTop = list.scrollHeight;
        const atEnd = C.auditPage({ coarse: true }).violations.filter(v => v.rule === "target-size" && /a5/.test(v.where)).map(v => v.where);
        a.ok(atEnd.some(w => /a5chip/.test(w)), "the same when the list is scrolled to its end (its size does not depend on the scroll)");
      });
    });
    t.test("final audit A5 fix round 2 (browser): auditPage judges a target partly scrolled out of a list on its visible part: a small button half under a sideways list's edge, a button outside the list lying over its clipped half, is no target-size finding (was: crowded by it, as the watchlist table's last header by the rail tab at 1,024 px); one whose visible part lies 2 px from a small neighbour in the list is", async a => {
      const btn = (id, left, w, h) => `<button id="${id}" type="button" style="position:absolute; left:${left}px; top:10px; width:${w}px; height:${h}px; padding:0; border:0; margin:0">${id.slice(2, 4)}</button>`;
      await fixture(`<div id="a5box" style="position:relative; height:140px; width:400px">
          <div id="a5hlist" style="position:absolute; left:20px; top:0; width:200px; height:60px; overflow:auto"><div style="position:relative; width:500px; height:40px">${btn("a5half", 180, 40, 20)}</div></div>
          ${btn("a5over", 224, 30, 30)}
          <div id="a5hlist2" style="position:absolute; left:20px; top:70px; width:200px; height:60px; overflow:auto"><div style="position:relative; width:500px; height:40px">${btn("a5nb", 170, 8, 20)}${btn("a5half2", 180, 40, 20)}</div></div>
        </div>`, "", async (C, host) => {
        const list = host.querySelector("#a5hlist").getBoundingClientRect(), half = host.querySelector("#a5half").getBoundingClientRect();
        const over = host.querySelector("#a5over").getBoundingClientRect(), edge = list.left + host.querySelector("#a5hlist").clientWidth;
        a.ok(half.left < edge && half.right > edge, "fixture: the button is half under the list's right edge");
        a.ok(over.left >= edge && over.left < half.right && over.top <= (half.top + half.bottom) / 2 && over.bottom >= (half.top + half.bottom) / 2,
             "fixture: the button outside the list lies over its clipped half, 4 px from its whole rect's centre");
        const found = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "target-size" && /a5/.test(v.where)).map(v => v.where);
        a.ok(!found.includes("#a5half"), "the half-hidden button: 14 px of room from its visible part's centre: " + found.join(" | "));
        a.ok(!found.includes("#a5over"), "(the 30 px button is no finding)");
        a.ok(found.includes("#a5half2"), "its visible part 2 px from a small neighbour in its list: crowded (its whole rect's centre is 26 px from it): " + found.join(" | "));
      });
    });
    t.test("final audit A5b (browser): auditPage takes a control drawn with pointer-events: none for no target (a press there is what lies under it, measured as itself); a pressable one in its place is still too small and crowded, and one hidden with no opacity (revealed by a hover with its pointer events) is still measured", async a => {
      const btn = (id, left, top, w, h, style = "") => `<button id="${id}" type="button" aria-label="${id}" style="position:absolute; left:${left}px; top:${top}px; width:${w}px; height:${h}px; padding:0; border:0; margin:0; ${style}"></button>`;
      await fixture(`<div id="a5bbox" style="position:relative; width:300px; height:120px">
          ${btn("a5bTool", 10, 10, 32, 32)}${btn("a5bCorner", 33, 29, 13, 13, "pointer-events:none")}
          ${btn("a5bTool2", 100, 10, 32, 32)}${btn("a5bCorner2", 123, 29, 13, 13)}
          <div data-x="owner">${btn("a5bTool3", 190, 10, 32, 32)}${btn("a5bCorner3", 213, 29, 13, 13)}${btn("a5bBig3", 240, 10, 40, 40)}</div>
          <div style="position:absolute; left:10px; top:70px; width:40px; height:12px; opacity:0; pointer-events:none">${btn("a5bHov1", 0, 0, 10, 10)}${btn("a5bHov2", 10, 0, 10, 10)}</div>
        </div>`, "", async (C, host) => {
        const c = host.querySelector("#a5bCorner").getBoundingClientRect();
        a.ok(document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2) === host.querySelector("#a5bTool"), "fixture: a press on the corner reaches the button under it");
        const found = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "target-size" && /a5b/.test(v.where)).map(v => v.where);
        a.ok(!found.includes("#a5bCorner"), "the corner a pointer passes through: no target (was: 13 x 13 px, crowded by its button): " + found.join(" | "));
        a.ok(!found.includes("#a5bTool"), "its button is measured as itself (32 px)");
        a.ok(found.includes("#a5bCorner2"), "the same corner, pressable: too small and crowded: " + found.join(" | "));
        a.ok(found.includes("#a5bHov1") && found.includes("#a5bHov2"), "two 10 px buttons shown only on a hover (no opacity, no pointer events until then): measured as before, crowded: " + found.join(" | "));
        const finger = C.auditPage({ coarse: true }).violations.filter(v => v.rule === "target-size" && /a5b/.test(v.where)).map(v => v.where);
        a.ok(!finger.includes("#a5bCorner") && finger.includes("#a5bCorner2"), "the same under a finger: " + finger.join(" | "));
        // the owner's choice (2026-11-30): a pressable target marked data-target-exception is listed with its reason, not
        // reported; marked but big enough, it is measured as any other target (nothing listed); unmarked, it is reported
        host.querySelector("#a5bCorner3").setAttribute("data-target-exception", "the owner's choice");
        host.querySelector("#a5bBig3").setAttribute("data-target-exception", "the owner's choice");
        for(const coarse of [false, true]){
          const res = C.auditPage({ coarse });
          const got = res.violations.filter(v => v.rule === "target-size" && /a5b/.test(v.where)).map(v => v.where);
          a.ok(!got.includes("#a5bCorner3"), `${coarse ? "a finger" : "a mouse"}: the marked corner is no finding: ` + got.join(" | "));
          a.eq(res.accepted.filter(x => /a5b/.test(x.where)).map(x => `${x.where} ${x.size} ${x.reason}`).join(" | "), "#a5bCorner3 13 x 13 px the owner's choice", `${coarse ? "a finger" : "a mouse"}: listed with its size and reason`);
          a.eq(got.includes("#a5bBig3"), false, "the marked 40 px button: no finding");
        }
        host.querySelector("#a5bCorner3").removeAttribute("data-target-exception");
        a.ok(C.auditPage({ coarse: false }).violations.some(v => v.rule === "target-size" && v.where === "#a5bCorner3"), "unmarked: reported again");
      });
    });
    /* Final audit A5b (browser): the real stylesheets (css/tokens.css, css/app.css) and markup in a frame of a given size,
       with the checker loaded in that frame (tests/a11y-frame.js: it measures the frame's document). `finger`: app.css's
       rules for a coarse pointer (and no hover) made to apply, their media feature rewritten to one that matches (a page
       cannot emulate a finger). */
    const inFrame = async (w, h, finger, body, fn) => {
      const f = document.createElement("iframe");
      f.style.cssText = `position:absolute; left:-20000px; top:0; width:${w}px; height:${h}px; border:0`;
      const css = finger ? APP_CSS.replaceAll("(pointer: coarse)", "(min-width: 0px)").replaceAll("(hover: none)", "(min-width: 0px)") : APP_CSS;
      const loader = new URL("./a11y-frame.js", import.meta.url).href;
      f.srcdoc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A5b frame</title><style>${TOKENS_CSS}</style><style>${css}</style>`
               + `<script type="module" src="${loader}"></script></head><body>${body}</body></html>`;
      const loaded = new Promise(r => f.addEventListener("load", r, { once: true }));
      document.body.append(f);
      try{
        await loaded;
        for(let i = 0; i < 100 && !f.contentWindow.a11yChecker; i++) await new Promise(r => setTimeout(r, 50));
        if(!f.contentWindow.a11yChecker) throw new Error("the frame's checker did not load");
        return await fn(f.contentWindow.a11yChecker, f.contentDocument);
      }finally{ f.remove(); }
    };
    /** The element (with all it holds) that starts at `at` in `html`: its divs balanced. */
    const outerDiv = (html, at) => {
      const re = /<div\b|<\/div>/g; re.lastIndex = at;
      for(let depth = 0, m; (m = re.exec(html));){ depth += m[0] === "</div>" ? -1 : 1; if(!depth) return html.slice(at, m.index + 6); }
      return "";
    };
    const RAIL = outerDiv(INDEX_HTML, INDEX_HTML.indexOf('<div id="tools"'));
    const GROUPS = [...RAIL.matchAll(/<div class="tool-group"/g)].map(m => outerDiv(RAIL, m.index));
    t.test("final audit A5b (browser), with the owner's choice of 2026-11-30: the real rail (index.html, css/app.css) at 1,440 x 900 and 1,024 x 768 with a mouse, 1,240 and 1,440 with a finger: no target finding, the six fly-out corners (13 x 13 / 18 x 18 px) listed as the owner's choice (unmarked, reported); the corner drawn as before; a click on any of its pixels is the corner's (it opens the fly-out, as on TradingView; A5b: was the button's), on the rest of the group's box the button's (fix round 1: the 4 px past a mouse's 32 px button); in the More view each corner is a row of its own, pressed", async a => {
      a.eq(GROUPS.length, 6, "the six groups in index.html");
      for(const [w, h, finger] of [[1440, 900, false], [1024, 768, false], [1240, 900, true], [1440, 900, true]]){
        const who = `${w} px, ${finger ? "a finger" : "a mouse"}`;
        await inFrame(w, h, finger, `<div id="app">${RAIL}</div>`, async (C, doc) => {
          const res = C.auditPage({ coarse: finger });
          const found = res.violations.filter(v => v.rule === "target-size").map(v => v.where + " " + v.message);
          a.eq(found.join(" | "), "", `${who}: no target finding on the rail`);
          a.eq(res.accepted.map(x => x.size).join(" | "), Array(6).fill(finger ? "18 x 18 px" : "13 x 13 px").join(" | "), `${who}: the six corners listed as the owner's choice`);
          a.ok(res.accepted.every(x => /owner/.test(x.reason) && /tool-fly|More line tools|tools/i.test(x.where)), `${who}: each with its reason: ` + res.accepted.map(x => x.where).join(" | "));
          for(const g of doc.querySelectorAll("#tools .tool-group")){
            const b = g.querySelector(".tool"), f = g.querySelector(".tool-fly"), br = b.getBoundingClientRect(), fr = f.getBoundingClientRect(), gr = g.getBoundingClientRect();
            const sv = f.querySelector("svg").getBoundingClientRect(), on = el => (x, y) => { const e = doc.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)); };
            const hit = on(b), fly = on(f);
            a.eq(`${Math.round(fr.width)}x${Math.round(fr.height)}`, finger ? "18x18" : "13x13", `${who}, ${g.dataset.group}: the corner as it was drawn`);
            a.ok(sv.width === 7 && sv.right <= fr.right && sv.bottom <= fr.bottom && fr.right >= br.right && fr.bottom === br.bottom, `${who}, ${g.dataset.group}: its triangle in the button's corner`);
            a.ok(Math.min(br.width, br.height) >= (finger ? 40 : 24), `${who}, ${g.dataset.group}: the group's button meets the rule (${br.width} x ${br.height})`);
            a.ok(hit(br.left + br.width / 2, br.top + br.height / 2), `${who}, ${g.dataset.group}: its middle arms the tool`);
            a.ok(fly(sv.left + sv.width / 2, sv.top + sv.height / 2), `${who}, ${g.dataset.group}: a click on the corner's triangle is the corner's: it opens the fly-out (A5b: was the button's)`);
            // its triangle's tip and the corner's right column lie past a mouse's 32 px button (over the group): the corner's too
            a.ok(fly(sv.right - 0.5, sv.bottom - 0.5) && fly(fr.right - 1, fr.bottom - 3), `${who}, ${g.dataset.group}: its triangle's tip and the corner's right edge too`);
            // the corner's rounded corners (its border radius) are hit-tested as rounded: there the button under it is pressed;
            // a point within 1 px of the corner's box may be rounded onto it by the hit test (half-pixel points on a 1.5 px rail)
            const rad = parseFloat(doc.defaultView.getComputedStyle(f).borderTopLeftRadius) || 0;
            const rounded = (x, y) => (x - fr.left < rad || fr.right - x < rad) && (y - fr.top < rad || fr.bottom - y < rad);
            const nearCorner = (x, y) => x >= fr.left - 1 && x < fr.right + 1 && y >= fr.top - 1 && y < fr.bottom + 1;
            const miss = [];
            for(let y = Math.ceil(fr.top) + 0.5; y < fr.bottom; y++) for(let x = Math.ceil(fr.left) + 0.5; x < fr.right; x++)
              if(!fly(x, y) && !(rounded(x, y) && hit(x, y))) miss.push(`${x - fr.left},${y - fr.top}`);
            for(let y = Math.ceil(gr.top) + 0.5; y < gr.bottom; y += 2) for(let x = Math.ceil(gr.left) + 0.5; x < gr.right; x += 2)
              if(!(nearCorner(x, y) ? fly(x, y) || hit(x, y) : hit(x, y))) miss.push(`group ${x - gr.left},${y - gr.top}`);
            a.eq(miss.slice(0, 6).join(" "), "", `${who}, ${g.dataset.group}: every pixel of the corner is the corner's, the rest of the group's box the button's (${miss.length} not)`);
            a.eq(doc.defaultView.getComputedStyle(b, "::after").backgroundColor, "rgba(0, 0, 0, 0)", `${who}, ${g.dataset.group}: the group's hit area draws nothing`);
          }
          // the measure still sees them: without the owner's mark the six corners are findings (as before A5b)
          for(const f of doc.querySelectorAll("#tools .tool-fly")) f.removeAttribute("data-target-exception");
          a.eq(C.auditPage({ coarse: finger }).violations.filter(v => v.rule === "target-size").length, 6, `${who}: unmarked, the six corners are reported`);
        });
        if(w !== 1440) continue;                                 // the More view once for each pointer
        await inFrame(375, 812, finger, `<div id="moreSheet" role="dialog" aria-label="More"><div id="moreGroups"><div class="more-group"><div class="more-items">${GROUPS.join("")}</div></div></div></div>`, async (C, doc) => {
          const flies = [...doc.querySelectorAll("#moreSheet .tool-fly")];
          a.eq(flies.length, 6);
          for(const f of flies){
            f.scrollIntoView({ block: "nearest" });
            const r = f.getBoundingClientRect(), e = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            a.ok(e === f || f.contains(e), `${who}, the More view: "${f.textContent.trim()}" is pressed itself (it opens the fly-out)`);
            a.ok(r.height >= (finger ? 40 : 36) && r.width >= (finger ? 40 : 24), `${who}, the More view: a row of its own (${Math.round(r.width)} x ${Math.round(r.height)})`);
            const b = f.parentElement.querySelector(".tool"), m = b.getBoundingClientRect(), mb = doc.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2);
            a.eq(doc.defaultView.getComputedStyle(b, "::after").content, "none", `${who}, the More view: the rail's hit area is not there (its group is display: contents)`);
            a.ok(mb === b || b.contains(mb), `${who}, the More view: the tool's own row is pressed itself`);
          }
          const found = C.auditPage({ coarse: finger }).violations.filter(v => v.rule === "target-size").map(v => v.where + " " + v.message);
          a.eq(found.join(" | "), "", `${who}, the More view: no target finding`);
        });
      }
    });
    /** The indicator settings dialog's markup as js/ind-settings.js builds it (MACD's: three inputs, two colour slots of 13
        chips and a colour box, width and style, the five "Show on" boxes, OK / Cancel / Defaults). */
    const settingsDialog = () => {
      const chips = Array.from({ length: 13 }, (_, i) => `<button class="is-chip${i ? "" : " theme"}" type="button" role="radio" aria-checked="${i ? "false" : "true"}" aria-label="Colour ${i}" style="--chip:#2962ff"></button>`).join("");
      const colors = [0, 1].map(s => `<div class="is-colors"><span class="pfo-lab" id="a5bC${s}">Slot ${s}</span><div class="is-sw" role="radiogroup" aria-labelledby="a5bC${s}">${chips}</div><input class="is-custom" type="color" aria-label="Slot ${s}: a colour of your own" value="#2962ff"></div>`).join("");
      const num = (id, label) => `<div class="pfo-field"><label class="pfo-lab" for="${id}">${label}</label><input class="pfo-in num" type="number" id="${id}" value="12"><p class="pfo-hint">1 to 500</p></div>`;
      const sel = (id, label) => `<div class="pfo-field"><label class="pfo-lab" for="${id}">${label}</label><select class="pfo-in" id="${id}"><option>Solid</option></select></div>`;
      const checks = ["Minutes", "Hours", "Days", "Weeks", "Months"].map(w => `<label class="is-check"><input type="checkbox" checked> ${w}</label>`).join("");
      return `<div class="pfo-wrap is-wrap" id="isWrap"><div class="pfo-dlg is-dlg" id="isDlg" role="dialog" aria-modal="true" aria-labelledby="isTitle">
        <div class="dlg-head"><h2 id="isTitle">MACD 12 26 9 settings</h2><button class="dlg-x" type="button" aria-label="Cancel and close">✕</button></div>
        <div class="dlg-body pfo-body is-body"><form class="pfo-form is-form">
          <fieldset class="is-group"><legend class="is-leg">Inputs</legend><div class="pfo-grid is-grid">${num("a5bF", "Fast length")}${num("a5bS", "Slow length")}${num("a5bG", "Signal smoothing")}</div></fieldset>
          <fieldset class="is-group"><legend class="is-leg">Style</legend>${colors}<div class="pfo-grid is-grid">${sel("a5bW", "Line width")}${sel("a5bY", "Line style")}</div></fieldset>
          <fieldset class="is-group"><legend class="is-leg">Show on</legend><div class="is-tf">${checks}</div><p class="pfo-hint"></p></fieldset>
          <div class="pfo-acts is-acts"><button class="btn primary" type="submit">OK</button><button class="btn" type="button">Cancel</button><button class="btn is-defaults" type="button">Defaults</button></div>
        </form></div></div></div>`;
    };
    t.test("final audit A5b (browser): the indicator settings dialog (app.css) under a finger at 375 x 812 and 1,024 x 600: its colour chips 40 x 40 and \"Show on\" rows 40 px tall, no target finding (was: 31 for MACD's); it stays in the window and scrolls inside, OK / Cancel / Defaults reached; with a mouse at 1,440 x 900 as before (24 px chips)", async a => {
      for(const [w, h, finger] of [[375, 812, true], [1024, 600, true], [1440, 900, false]]){
        const at = `${w} x ${h}${finger ? " with a finger" : " with a mouse"}`;
        await inFrame(w, h, finger, settingsDialog(), async (C, doc) => {
          // (the audit first: it ends the dialog's opening transition, a 6 px slide, before anything is measured)
          const found = C.auditPage({ coarse: finger }).violations.filter(v => v.rule === "target-size" && /#isDlg/.test(v.where)).map(v => v.where + " " + v.message);
          const dlg = doc.querySelector("#isDlg"), body = dlg.querySelector(".is-body"), d = dlg.getBoundingClientRect();
          a.eq(found.length ? `${found.length}: ${found.slice(0, 3).join(" | ")}` : "", "", `${at}: no target finding in the dialog`);
          const chip = dlg.querySelector(".is-chip").getBoundingClientRect(), rows = [...dlg.querySelectorAll("label.is-check")].map(l => l.getBoundingClientRect());
          a.eq(`${chip.width}x${chip.height}`, finger ? "40x40" : "24x24", `${at}: a colour chip`);
          a.ok(rows.every(r => finger ? r.height >= 40 && r.width >= 40 : r.height < 30), `${at}: the "Show on" rows ${rows.map(r => Math.round(r.width) + "x" + Math.round(r.height)).join(", ")}`);
          a.ok(d.left >= 0 && d.top >= 0 && d.right <= w + 0.5 && d.bottom <= h + 0.5, `${at}: the dialog in the window (${[d.left, d.top, d.right, d.bottom].map(Math.round).join(", ")})`);
          if(finger) a.ok(body.scrollHeight > body.clientHeight && /auto|scroll/.test(doc.defaultView.getComputedStyle(body).overflowY), `${at}: its body scrolls inside (${body.scrollHeight} / ${body.clientHeight})`);
          for(const b of dlg.querySelectorAll(".is-acts .btn")){
            b.scrollIntoView({ block: "nearest" });
            const r = b.getBoundingClientRect(), e = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            a.ok(e === b || b.contains(e), `${at}: ${b.textContent} reached once scrolled to`);
          }
        });
      }
    });
    t.test("final audit A5 (browser): auditPage ends a fade in progress before it measures contrast (in a background tab a @starting-style fade never advances: every text read 1.00:1)", async a => {
      await fixture(`<p id="a5fade" class="a5fade">Faded in text</p>`,
        `.a5fade{color:#000; background:#fff; opacity:1; transition:opacity 60s linear} @starting-style{ .a5fade{opacity:0} }`, async (C, host) => {
        const p = host.querySelector("#a5fade");
        a.ok(Number(getComputedStyle(p).opacity) < 0.5, "fixture: the fade has just started (60 s long)");
        const raw = C.auditPage({ coarse: false, settle: false }).violations.filter(v => v.rule === "color-contrast" && /Faded in/.test(v.message));
        a.eq(raw.length, 1, "measured as it is now: low contrast (what a background tab showed)");
        const r = C.auditPage({ coarse: false }).violations.filter(v => v.rule === "color-contrast" && /Faded in/.test(v.message));
        a.eq(r.map(v => v.message).join(" | "), "", "settled first: black on white");
        a.eq(getComputedStyle(p).opacity, "1", "the fade was ended");
      });
    });
  }

  /* ---- what the page itself must hold (read from the files) ---- */
  t.test("app.css: the breakpoints are the media queries responsive.js names; 40 px targets under a coarse pointer", a => {
    for(const q of [MEDIA.phone, MEDIA.compact, MEDIA.overlay, MEDIA.coarse]) a.ok(APP_CSS.includes("@media " + q), "app.css has @media " + q);
    // the compact top bar's block uses layoutMode's own rule (a finger below 1,100 px too), so the
    // controls js/layout.js moves into the More panel never leave the bar without its More button
    const compactAt = APP_CSS.indexOf("@media " + COMPACT_QUERY + "{");
    a.ok(compactAt > 0, "app.css has @media " + COMPACT_QUERY);
    const compactBlock = APP_CSS.slice(compactAt, APP_CSS.indexOf("\n}\n", compactAt));
    a.ok(/#moreBtn\{display:flex/.test(compactBlock) && /#ivWrap\{display:none\}/.test(compactBlock), "More shown and the interval row folded in that block");
    a.eq(layoutMode(1024, true).compact, true, "a finger at 1,024 px: the compact bar");
    a.eq(layoutMode(1240, true).compact, false, "a finger at 1,240 px: the full bar (fix round 1: was 1,100)");
    // fix round 1: under a finger the full bar shows icons only below 1,440 px (the same list as responsive.js)
    const iconsAt = APP_CSS.indexOf("@media " + ICONS_QUERY + "{");
    a.ok(iconsAt > 0, "app.css has @media " + ICONS_QUERY);
    const iconsBlock = APP_CSS.slice(iconsAt, APP_CSS.indexOf("\n}\n", iconsAt));
    a.ok(/#tbChart \.tb-lbl\{position:absolute; width:1px/.test(iconsBlock) && /\.sym-badge\.exch\{display:none\}/.test(iconsBlock), "the chart labels and the exchange badge give way there");
    a.ok(APP_CSS.includes(`@media (max-width: 1425px), ${MEDIA.touchIcons} and ${MEDIA.coarse}{ .logo-txt{display:none} }`), "and the logo's text (item 39 part 2: below 1,425; item 36: 1,370; item 30: 1,340)");
    // fix round 1: a menu never runs off a short window (44 px items under a finger): it scrolls inside
    a.ok(/\.menu\{[^}]*max-height:calc\(100dvh - 8px\); overflow-y:auto; overscroll-behavior:contain/.test(APP_CSS), "menus at most the window's height, scrolling");
    const coarse = APP_CSS.slice(APP_CSS.indexOf("@media (pointer: coarse){"));
    const block = coarse.slice(0, coarse.indexOf("\n}\n"));
    for(const sel of [".tb-btn", ".iv-btn", ".rg-btn", ".sc-btn", "#srcPill", ".rail-tab", ".tool", ".lg-btn", ".btn"])
      a.ok(block.includes(sel), sel + " in the coarse block");
    a.ok(/\.tabbar-btn\{[^}]*min-height:56px/.test(APP_CSS), "the tab bar's buttons are 56 px tall anyway");
    a.ok(/min-height:40px; min-width:40px/.test(block), "40 x 40 px");
    a.ok(/\.sc-seg \.sc-btn\{min-width:40px\}/.test(block), "the log / % pair too (its own 24 px rule is more specific than .sc-btn)");
    a.ok(/\.set-switch\{width:48px; height:40px/.test(block), "a Settings switch: 40 px tall to touch");
    a.ok(/\.set-chk\{min-height:40px\}/.test(block) && /#searchInput\{min-height:40px\}/.test(block), "checkbox labels and the search input too");
    a.ok(/\.wrow \.wx\{width:40px; height:40px\}/.test(block), "the row's ✕ too");
    a.ok(/#tabBar\{display:flex\}/.test(APP_CSS) && /#bottom \.sc-btn\.rg-more\{display:inline-flex\}/.test(APP_CSS), "the phone's tab bar and range dropdown");
    a.ok(/\.skip-link:focus\{transform:none\}/.test(APP_CSS), "the skip links show on focus");
    a.ok(/@media \(hover: none\)\{\s*\.wrow\.active \.wacts\{opacity:1; pointer-events:auto\}/.test(APP_CSS), "a finger reaches the active row's ✕");
    a.ok(/html\[data-more\] #tbChart, html\[data-more\] #tbTools, html\[data-more\] #tbApp\{display:none\}/.test(APP_CSS),
         "the emptied groups hide only once their controls moved (js/layout.js sets data-more)");
    a.ok(/\.pane-label b\[data-ind\]\{display:inline-block; min-width:6\.5ch; flex:none\}/.test(APP_CSS),
         "pane label values keep a width (item 44's deferred piece), never less than their text (fix round 1: flex:none)");
    a.ok(/\.pane-label \.pl-name\{flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap\}/.test(APP_CSS), "the name gives way, on one line");
    const phone = APP_CSS.slice(APP_CSS.indexOf("@media (max-width: 699.98px){"));
    a.ok(/\.pane-label \.pl-args\{display:none\}/.test(phone.slice(0, phone.indexOf("\n}\n"))), "its parameters go on a phone");
    // fix round 1: under a finger a splitter's touch area never covers a pane label's 40 px buttons
    // item 41 part 2: the separators are the library's (its drag zone 4 px either side of the line); the app's take no pointer
    a.ok(/\.pane-label\{top:10px\}/.test(block) && /\.pane\.sub\.folded > \.pane-label\{z-index:14\}/.test(block),
         "an open label below its separator's drag zone; a folded one over the next separator's");
    a.ok(/\.pane-split\{flex:0 0 1px; position:relative; z-index:13; pointer-events:none\}/.test(APP_CSS) && !/\.pane-split::after/.test(APP_CSS),
         "the app's separator (the keyboard's) takes no pointer and has no touch area of its own");
  });
  t.test("index.html: skip links first, no title attributes, every button named, landmarks, the tooltip and live region", a => {
    const body = INDEX_HTML.slice(INDEX_HTML.indexOf("<body>"));
    a.ok(/^<body>\s*(<noscript>[\s\S]*?<\/noscript>\s*)?(<!--[\s\S]*?-->\s*)?<a class="skip-link" id="skipChart" href="#chartCol">Skip to the chart<\/a>\s*<a class="skip-link" id="skipWatch" href="#watch">/.test(body),
         "the first two elements are the skip links (after the noscript note)");
    a.ok(!/\stitle="/.test(INDEX_HTML.replace(/<!--[\s\S]*?-->/g, "")), "no title attribute (the custom tooltip is data-tip)");
    // every <button> has text (outside its SVG) or an aria-label
    const buttons = [...INDEX_HTML.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
    a.ok(buttons.length > 25, "buttons found: " + buttons.length);
    const FILLED = new Set(["legendMore"]);                // its text ("+2 more") is written when it is shown
    for(const [, attrs, inner] of buttons){
      const text = inner.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/<!--[\s\S]*?-->/g, "").trim();
      const id = (/id="([^"]+)"/.exec(attrs) || [])[1] || attrs.slice(0, 40);
      a.ok(/aria-label="[^"]+"/.test(attrs) || text.length > 0 || FILLED.has(id), `button ${id} has a name`);
      if(/aria-haspopup="menu"/.test(attrs)) a.ok(/aria-expanded="false"/.test(attrs) && /aria-controls="/.test(attrs), `${id}: a menu button says it is closed and what it opens`);
    }
    // every id an aria attribute names exists in the page (or is made by a script: the listed ones)
    const MADE = new Set(["tip"]);
    const ids = new Set([...INDEX_HTML.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    for(const m of INDEX_HTML.matchAll(/aria-(controls|labelledby|describedby)="([^"]+)"/g))
      for(const id of m[2].split(/\s+/)) a.ok(ids.has(id) || MADE.has(id), `aria-${m[1]} names #${id}`);
    for(const re of [/id="topbar" role="banner"/, /id="chartCol" role="main" aria-label="Chart" tabindex="-1"/, /<aside id="side" aria-label="Sidebar">/,
                     /id="bottom" role="region" aria-label="Range and status"/, /id="watchRows" role="listbox" aria-label="Watchlist"/,
                     /id="modal" role="dialog" aria-modal="true"/, /id="searchInput"[^>]*role="combobox"/, /id="results" role="listbox"/,
                     /<div id="tip" role="tooltip" hidden><\/div>/, /<div id="feedAnnounce" class="sr-only" role="status"><\/div>/,
                     /<nav id="tabBar" aria-label="Views" hidden><\/nav>/, /id="moreSheet" role="dialog"/, /class="logo" role="img" aria-label="ChartDesk"/,
                     // the symbol button's name joins its three texts with spaces ("MSFT NasdaqGS Stock")
                     /id="symBtn"[^>]*aria-labelledby="symBtnTxt symExch symType"/])
      a.ok(re.test(INDEX_HTML), String(re));
    // item 36: the Indicators button opens a dialog now (js/ind-dialog.js); the templates are a menu
    a.ok(/id="indBtn"[^>]*aria-haspopup="dialog"/.test(INDEX_HTML), "the Indicators button says it opens a dialog");
    for(const id of ["typeMenu", "tplMenu", "themeMenu", "ivMenu", "tzMenu", "wlOptMenu", "rgMenu", "shotMenu"])
      a.ok(new RegExp(`id="${id}" role="menu" aria-label="[^"]+"`).test(INDEX_HTML), `#${id} is a named menu`);
    a.ok(/<button class="tool on" type="button" data-tool="cross" aria-label="Cursor" aria-pressed="true"/.test(INDEX_HTML), "the tools are named toggles");
  });
}
