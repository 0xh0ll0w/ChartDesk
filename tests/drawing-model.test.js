/* Item 37 (part 1): the drawing engine's pure parts (js/drawing-model.js) and the stored style fields
   (js/drawing-store.js cleanStyle): the look, the geometry, anchors as logical indexes on and off the loaded bars,
   the undo / redo history, the words. No clock is read (fixed epoch seconds throughout). */
import { DRAW_SWATCHES, defaultWidth, inkOf, widthOf, dashOf, colorName, distToSegment, clipSegment, anchorIndex, indexTime,
         HISTORY_LIMIT, diffLists, applyOps, renameEntry, createHistory, drawingWords, drawingTitle, trendSpan, duplicateOf,
         sessionHours, lineIn, KINDS, isKind, LINE_KINDS, isLineKind, pointsOf, fieldsOf, pointPatch, channelDp, FIB_LEVELS, fibLevels, fibWord,
         measureFigures, measureWords, spanWords, snapToBar, magnetFor, TEXT_SIZES, textExcerpt, dayShapeOf, shapeDays } from "../js/drawing-model.js";
import { cleanStyle, migrateDrawings, isThemeColor, DRAW_COLOR, DRAW_WIDTHS, DRAW_STYLES, nextId, KIND_FORM, cleanLabelText, TEXT_MAX, cleanDrawnOn } from "../js/drawing-store.js";
import { linePriceAt, lineWords, lineCalendar, lineAsDrawn, ALERT_LINE_TYPES, factorSince, lineFactors, rayLevel, condText, lineGains } from "../js/alerts-model.js";
import { dayToEpoch, usMarketHolidays, isUsMarketHoliday, holidayCalendar, dateStr, usEarlyCloses } from "../js/time.js";

const E = dayToEpoch;
const J = x => JSON.stringify(x);
/* Two weeks of weekday bars around a weekend (Mon 2026-11-02 ... Fri 2026-11-13). */
const D_TIMES = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"];
const W_TIMES = ["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09"];
const M_TIMES = ["2026-09-01", "2026-10-01", "2026-11-01"];
/* 5-minute bars of one session (09:30 ... 10:25, exchange-local seconds). */
const M5 = Array.from({ length: 12 }, (_, i) => E("2026-11-13") + 9.5 * 3600 + i * 300);

export default function(t){
  t.test("item 37: a drawing's look: its own colour or the theme's (the old default too), its width or the type's, the dash of its style", a => {
    a.eq(inkOf({ type: "trend" }, "THEME"), "THEME", "none: the theme's");
    a.eq(inkOf({ type: "hline", color: DRAW_COLOR }, "THEME"), "THEME", "the old stored default is the theme's");
    a.eq(inkOf({ type: "hline", color: "#2962FF" }, "THEME"), "THEME", "in any case");
    a.eq(inkOf({ type: "trend", color: "#ff9800" }, "THEME"), "#ff9800");
    a.eq(inkOf({ type: "trend", color: "red;background:url(x)" }, "THEME"), "THEME", "not a colour: never used");
    a.eq([widthOf({ type: "trend" }), widthOf({ type: "hline" }), widthOf({ type: "trend", width: 3 }), widthOf({ type: "trend", width: 7 })].join(), "2,1,3,2");
    a.eq(defaultWidth("hline"), 1); a.eq(defaultWidth("trend"), 2);
    a.eq(J(dashOf("solid", 2)), "[]"); a.eq(J(dashOf(undefined, 2)), "[]"); a.eq(J(dashOf("dashed", 2)), "[10,8]"); a.eq(J(dashOf("dotted", 1)), "[1,3]");
    a.eq(colorName(null), "Theme"); a.eq(colorName(DRAW_COLOR), "Theme"); a.eq(colorName("#FF9800"), "Orange"); a.eq(colorName("#123456"), "#123456");
    a.ok(DRAW_SWATCHES.every(([, hex]) => /^#[0-9a-f]{6}$/.test(hex) && !isThemeColor(hex)), "every swatch is a colour of its own");
  });

  t.test("item 37: the stored style fields are checked (a bad one dropped, the drawing kept); migration says so; good ones survive untouched", a => {
    const good = { id: "d1", type: "trend", t1: 1, p1: 2, t2: 3, p2: 4, color: "#ff9800", width: 3, style: "dotted", locked: true, hidden: true, tf: "this:1d" };
    a.eq(J(cleanStyle(good)), J(good));
    const bad = { ...good, color: "javascript:x", width: 9, style: "wavy", locked: "yes", hidden: 1, tf: "this:<b>" };
    a.eq(J(cleanStyle(bad)), J({ id: "d1", type: "trend", t1: 1, p1: 2, t2: 3, p2: 4 }));
    const { store, changed } = migrateDrawings({ AAPL: [bad, { id: "d2", type: "hline", price: 5, color: "#zzz" }] });
    a.ok(changed, "written back"); a.eq(store.AAPL[0].color, undefined); a.eq(store.AAPL[1].color, DRAW_COLOR, "an hline keeps its default colour");
    const ok = migrateDrawings({ AAPL: [good, { id: "d2", type: "hline", price: 5, color: "#4caf50", width: 2 }] });
    a.ok(!ok.changed, "nothing to write back"); a.eq(J(ok.store.AAPL[0]), J(good));
    a.eq(DRAW_WIDTHS.join(), "1,2,3,4"); a.eq(DRAW_STYLES.join(), "solid,dashed,dotted");
  });

  t.test("item 37: geometry: the distance to a segment (6 px hit test) and a segment clipped to the plot (an anchor far off it)", a => {
    a.eq(distToSegment(5, 3, 0, 0, 10, 0), 3); a.eq(distToSegment(-4, 3, 0, 0, 10, 0), 5, "beyond an end: to the end");
    a.eq(distToSegment(2, 2, 1, 1, 1, 1), Math.SQRT2, "a point");
    a.eq(J(clipSegment(10, 10, 90, 50, 0, 0, 100, 100)), J([10, 10, 90, 50]), "inside: as it is");
    a.eq(J(clipSegment(-100, 50, 100, 50, 0, 0, 100, 100)), J([0, 50, 100, 50]), "cut at the left edge");
    const c = clipSegment(-1e7, -1e7 + 50, 50, 100, 0, 0, 100, 100);
    a.ok(c && Math.abs(c[0]) < 1e-6 && Math.abs(c[1] - 50) < 1e-3 && c[2] === 50 && c[3] === 100, "millions of px off: the visible part " + J(c));
    a.eq(clipSegment(-10, -10, -5, -20, 0, 0, 100, 100), null, "wholly outside");
    a.eq(clipSegment(NaN, 0, 1, 1, 0, 0, 10, 10), null);
  });

  t.test("item 37: an anchor as a logical index: a bar's own index; off the loaded bars extrapolated in trading days (crypto: days), weeks, months, intraday spacing; and back", a => {
    a.eq(anchorIndex(E("2026-11-04"), D_TIMES, "1d"), 2);
    a.eq(anchorIndex(E("2026-11-07"), D_TIMES, "1d"), 5, "a Saturday: the next bar (item 5's rule)");
    a.eq(anchorIndex(E("2026-11-16"), D_TIMES, "1d"), 10, "the Monday after the last Friday: one bar past");
    a.eq(anchorIndex(E("2026-11-20"), D_TIMES, "1d"), 14, "a week later: five trading days past");
    a.eq(anchorIndex(E("2026-10-30"), D_TIMES, "1d"), -1, "the Friday before the first Monday");
    a.eq(anchorIndex(E("2026-10-26"), D_TIMES, "1d"), -5, "a week before");
    a.eq(anchorIndex(E("2026-11-20"), D_TIMES, "1d", { weekends: true }), 16, "crypto: every day");
    for(const k of [10, 11, 12, 14, 15, 16, 20, -1, -2, -5, -6, -12])
      for(const weekends of [false, true]) a.eq(anchorIndex(indexTime(k, D_TIMES, "1d", { weekends }), D_TIMES, "1d", { weekends }), k, `round trip ${k}${weekends ? " (crypto)" : ""}`);
    a.eq(indexTime(10, D_TIMES, "1d"), E("2026-11-16"), "past the last Friday: the Monday");
    a.eq(indexTime(4.6, D_TIMES, "1d"), E("2026-11-09"), "inside: the bar (rounded)");
    a.eq(indexTime(-1, D_TIMES, "1d"), E("2026-10-30"));
    a.eq(anchorIndex(E("2026-11-23"), W_TIMES, "1wk"), 5); a.eq(indexTime(5, W_TIMES, "1wk"), E("2026-11-23"));
    a.eq(anchorIndex(E("2026-10-05"), W_TIMES, "1wk"), -2); a.eq(indexTime(-2, W_TIMES, "1wk"), E("2026-10-05"));
    a.eq(anchorIndex(E("2027-01-01"), M_TIMES, "1mo"), 4); a.eq(indexTime(4, M_TIMES, "1mo"), E("2027-01-01"), "across the year");
    a.eq(anchorIndex(E("2026-07-01"), M_TIMES, "1mo"), -2); a.eq(indexTime(-2, M_TIMES, "1mo"), E("2026-07-01"));
    // intraday (fix round 1: session bars on both sides): one day so far, with its session's hours (the chart meta's)
    const last = M5[M5.length - 1], REG = { session: { open: 9.5 * 3600, close: 16 * 3600 } };
    a.eq(anchorIndex(last + 600, M5, "5m", REG), 13, "later the same day: by the interval's length");
    a.eq(indexTime(13, M5, "5m", REG), last + 600);
    a.eq(anchorIndex(last + 600, M5, "5m"), 12, "without the session's hours its bars so far are its whole day: the next day's open");
    a.eq(anchorIndex(M5[0] - 1500, M5, "5m", REG), 0, "earlier the same day: the session's first bar (item 5's rule)");
    a.eq(anchorIndex(M5[0] - 86400, M5, "5m", REG), -78, "the Thursday before at the same time: its 78 session bars");
    a.eq(anchorIndex(E("2026-11-04"), M5, "5m", REG), -7 * 78, "a day anchor seven trading days before: that day's first bar");
    a.eq(anchorIndex(E("2026-11-04"), [], "1d"), null, "no bars"); a.eq(indexTime(3, [], "1d"), null);
    a.eq(anchorIndex(E("2026-11-04"), M5, "1d"), null, "bars of another kind (a load in flight): nothing");
  });

  t.test("item 37 fix round 1: off the bars, intraday counts session bars on both sides (a D point dragged past the last bar lands on that day's first 60m bar); a US stock's daily bars skip the exchange holidays", a => {
    // D bars: weekdays Mon 2026-11-02 .. Wed 2026-11-25; 60m bars of the same days, 7 a day (09:30 .. 15:30)
    const days = [];
    for(let s = E("2026-11-02"); s <= E("2026-11-25"); s += 86400){ const w = new Date(s * 1000).getUTCDay(); if(w && w !== 6) days.push(dateStr(s)); }
    const H = days.flatMap(d => Array.from({ length: 7 }, (_, k) => E(d) + 9.5 * 3600 + k * 3600)), n = H.length, US = { holidays: "us" };
    a.eq(dateStr(indexTime(days.length - 1 + 4, days, "1d", US)), "2026-12-02", "4 bars past Wed 11-25: 27, 30, 1, 2 (Thanksgiving closed)");
    a.eq(dateStr(indexTime(days.length - 1 + 4, days, "1d")), "2026-12-01", "without the calendar: every weekday");
    a.eq(anchorIndex(E("2026-12-02"), days, "1d", US), days.length - 1 + 4);
    a.eq(anchorIndex(E("2026-12-02"), H, "60m", US) - (n - 1), 22, "that D point on 60m: Fri, Mon, Tue (7 bars each), then Wed's first bar");
    a.eq(anchorIndex(E("2026-12-02"), H, "60m") - (n - 1), 29, "without the calendar: Thanksgiving's 7 bars too");
    a.eq(anchorIndex(E("2026-10-27"), H, "60m", US), -28, "Tue 10-27 before Mon 11-02: four days of 7 bars");
    a.eq(anchorIndex(E("2026-11-25") + 17 * 3600, H, "60m", US), n, "after the day's bars: the next trading day's first bar");
    a.eq(anchorIndex(E("2026-11-28") + 12 * 3600, H, "60m", US), n + 7, "a Saturday: Monday's first bar");
    a.eq(indexTime(n, H, "60m", US), E("2026-11-27") + 9.5 * 3600, "one bar past Wed 15:30: Fri 09:30");
    a.eq(indexTime(-1, H, "60m", US), E("2026-10-30") + 15.5 * 3600, "one bar before Mon 09:30: Fri 15:30");
    for(const k of [n, n + 3, n + 6, n + 7, n + 20, n + 45, -1, -7, -8, -30, -200])
      for(const o of [US, {}, { ...US, session: { open: 9.5 * 3600, close: 16 * 3600 } }]) a.eq(anchorIndex(indexTime(k, H, "60m", o), H, "60m", o), k, `round trip ${k} ${J(o)}`);
    // crypto: every hour of every day
    const C = Array.from({ length: 48 }, (_, i) => E("2026-11-21") + i * 3600);
    a.eq(anchorIndex(C[47] + 3 * 3600, C, "60m", { weekends: true }), 50); a.eq(indexTime(50, C, "60m", { weekends: true }), C[47] + 3 * 3600);
    a.eq(anchorIndex(C[0] - 30 * 3600, C, "60m", { weekends: true }), -30);
  });

  t.test("item 37 fix round 1: the US exchange holidays (computed from their rules), which symbols follow them, a chart meta's day hours", a => {
    const ds = y => [...usMarketHolidays(y)].sort((x, z) => x - z).map(dateStr).join();
    a.eq(ds(2026), "2026-01-01,2026-01-19,2026-02-16,2026-04-03,2026-05-25,2026-06-19,2026-07-03,2026-09-07,2026-11-26,2026-12-25", "2026 (Independence Day on a Saturday: Friday)");
    a.eq(ds(2027), "2027-01-01,2027-01-18,2027-02-15,2027-03-26,2027-05-31,2027-06-18,2027-07-05,2027-09-06,2027-11-25,2027-12-24", "2027 (Juneteenth and Christmas on Saturdays, July 4 on a Sunday)");
    a.ok(!usMarketHolidays(2022).has(E("2021-12-31")) && !usMarketHolidays(2021).has(E("2021-12-31")), "a Saturday New Year's Day is not made up");
    a.ok(usMarketHolidays(2022).has(E("2022-12-26")) && usMarketHolidays(2022).has(E("2022-06-20")), "Sunday holidays on Monday");
    a.ok(!usMarketHolidays(2021).has(E("2021-06-18")), "no Juneteenth before 2022");
    a.ok(isUsMarketHoliday(E("2026-11-26") + 13 * 3600) && !isUsMarketHoliday(E("2026-11-27")), "any time of the day; the half day after it is open");
    const M = (instrumentType, exchangeTimezoneName) => ({ instrumentType, exchangeTimezoneName });
    a.eq([M("EQUITY", "America/New_York"), M("ETF", "America/New_York"), M("INDEX", "America/Chicago"), M("INDEX", "America/New_York"),
          M("CRYPTOCURRENCY", "UTC"), M("FUTURE", "America/New_York"), M("CURRENCY", "Europe/London"), M("EQUITY", "Asia/Riyadh"), null].map(holidayCalendar).join(),
         "us,us,us,us,,,,,", "US stocks, ETFs and indices only");
    const ny = E("2026-11-27") + 5 * 3600, at = h => ny + h * 3600;     // New York's midnight at UTC-5, then local hour h
    const meta = { gmtoffset: -18000, currentTradingPeriod: { pre: { start: at(4), end: at(9.5), gmtoffset: -18000 }, regular: { start: at(9.5), end: at(16), gmtoffset: -18000 }, post: { start: at(16), end: at(20), gmtoffset: -18000 } } };
    a.eq(J(sessionHours(meta)), J({ open: 9.5 * 3600, close: 16 * 3600 })); a.eq(J(sessionHours(meta, true)), J({ open: 4 * 3600, close: 19 * 3600 }), "the extended hours' when the bars show them, to 00:00 UTC where Yahoo's bars end (final audit A1 fix round 1: 19:00 in winter, the meta's 20:00)");
    const jul = E("2026-07-15") + 4 * 3600, atj = h => jul + h * 3600, mj = { gmtoffset: -14400, currentTradingPeriod: { pre: { start: atj(4), end: atj(9.5), gmtoffset: -14400 }, regular: { start: atj(9.5), end: atj(16), gmtoffset: -14400 }, post: { start: atj(16), end: atj(20), gmtoffset: -14400 } } };
    a.eq(J(sessionHours(mj, true)), J({ open: 4 * 3600, close: 20 * 3600 }), "in summer 00:00 UTC is 20:00 New York: the meta's");
    const fut = { currentTradingPeriod: { regular: { start: at(18) - 86400, end: at(17), gmtoffset: -18000 } } };
    a.eq(sessionHours(fut), null, "a session past midnight (futures): none"); a.eq(sessionHours({}), null);
  });

  t.test("item 37: the history's changes by id: added, removed, changed; undone and done again in place, the others' changes kept", a => {
    const A = [{ id: "d1", v: 1 }, { id: "d2", v: 2 }, { id: "d3", v: 3 }];
    const B = [{ id: "d1", v: 1 }, { id: "d3", v: 30 }, { id: "d4", v: 4 }];
    const ops = diffLists(A, B);
    a.eq(J(ops.map(o => [o.id, !!o.before, !!o.after, o.index])), J([["d2", true, false, 1], ["d3", true, true, 2], ["d4", false, true, 2]]));
    a.eq(J(applyOps(B, ops, -1)), J(A), "undone: back as it was, d2 at its place");
    a.eq(J(applyOps(A, ops, 1)), J(B), "done again");
    a.eq(diffLists(A, A.map(x => ({ ...x }))).length, 0, "the same: nothing");
    // remove all, undone: the order kept (whatever order the changes are listed in)
    const all = diffLists(A, []);
    a.eq(J(applyOps([], all, -1)), J(A));
    a.eq(J(applyOps([], [all[2], all[1], all[0]], -1)), J(A), "put back at their places, lowest first");
    // another window changed d1 and deleted d3 meanwhile: undoing ours keeps d1's change; a change of a gone one is skipped
    const other = [{ id: "d1", v: 10 }, { id: "d4", v: 4 }];
    a.eq(J(applyOps(other, ops, -1)), J([{ id: "d1", v: 10 }, { id: "d2", v: 2 }]), "d4 taken out, d2 back, d3's change skipped (it is gone)");
    // the copies are the history's own
    ops[1].after.v = 99; a.eq(B[1].v, 30);
    const back = applyOps(B, ops, -1); back[0].v = 77; a.eq(A[0].v, 1, "applied copies are new objects");
  });

  t.test("item 37 fix round 1: an id is never given twice: delete, draw, then the delete undone out of order (its toast) keeps both drawings; an id another window gave away meanwhile: put back under a new one", a => {
    const L0 = [{ id: "d1", type: "hline", price: 100 }, { id: "d2", type: "hline", price: 110 }, { id: "d3", type: "trend", t1: 1, p1: 1, t2: 2, p2: 2 }];
    const h = createHistory(), E1 = h.push("AAPL", { label: "deleted trend line", ops: diffLists(L0, L0.slice(0, 2)) });
    let cur = L0.slice(0, 2);
    const nid = nextId({ AAPL: cur }, h.ids());
    a.eq(nid, "d4", "not the deleted line's d3 (the history still names it)");
    const next = [...cur, { id: nid, type: "hline", price: 200 }], E2 = h.push("AAPL", { label: "drew price line", ops: diffLists(cur, next) });
    cur = next;
    a.ok(h.take("AAPL", E1)); cur = applyOps(cur, E1.ops, -1);
    a.eq(cur.map(d => d.id + ":" + d.type).join(), "d1:hline,d2:hline,d3:trend,d4:hline", "the Delete toast's Undo: both drawings there");
    cur = applyOps(cur, E2.ops, -1); a.eq(cur.map(d => d.id).join(), "d1,d2,d3", "then Ctrl+Z of the newer line takes only it");
    // remove all, a line drawn, the toast's Undo: all back beside the new one
    const cleared = h.push("AAPL", { label: "removed 3 drawings", ops: diffLists(cur, []) });
    const n2 = nextId({}, h.ids()); a.eq(n2, "d5", "an empty symbol: still past every id the history names");
    a.ok(h.take("AAPL", cleared)); a.eq(applyOps([{ id: n2, type: "hline", price: 1 }], cleared.ops, -1).map(d => d.id).join(), "d1,d2,d3,d5");
    // another window (which does not know this history) gave d3 to a price line meanwhile
    const other = [L0[0], L0[1], { id: "d3", type: "hline", price: 300 }], renamed = [];
    const back = applyOps(other, E1.ops, -1, { freshId: () => "d7", renamed: (f, to) => renamed.push(f + ">" + to) });
    a.eq(back.map(d => d.id + ":" + d.type).join(), "d1:hline,d2:hline,d7:trend,d3:hline", "the other window's line kept, ours back under d7 at its place");
    a.eq(renamed.join(), "d3>d7", "the history is told");
    a.eq(J(applyOps(other, E1.ops, -1)), J(other), "without a way to a new id: skipped, never over the other one");
    a.eq(J(applyOps(L0, E1.ops, -1, { freshId: () => "d8" })), J(L0), "back already (the same drawing): nothing");
    const moved = diffLists([L0[2]], [{ ...L0[2], p1: 5 }]);
    a.eq(J(applyOps(other, moved, -1)), J(other), "a change of d3 when d3 is a drawing of another kind now: skipped");
    renameEntry(E1, "d3", "d7"); a.eq(J([E1.ops[0].id, E1.ops[0].before.id]), J(["d7", "d7"]));
  });

  t.test("item 37 fix round 2: another window reused a deleted drawing's id and this one edited that drawing: the delete undone out of order, then Ctrl+Z and Ctrl+Y, keep both drawings; a removal of an id another kind holds now is skipped", a => {
    // the replay of js/drawings.js: applyOps with a new id, the history told which entry put the drawing back
    const L = id => ({ id, type: "hline", price: +id.slice(1) * 100 });
    let cur = [L("d1"), L("d2"), L("d3"), L("d4"), { id: "d5", type: "trend", t1: 1, p1: 500, t2: 2, p2: 510 }];
    const h = createHistory(), fresh = () => nextId({ AAPL: cur }, [...h.ids()]);
    const act = (label, fn) => { const next = fn(cur.map(d => ({ ...d }))); const e = h.push("AAPL", { sym: "AAPL", label, ops: diffLists(cur, next) }); cur = next; return e; };
    const replay = (e, dir) => { cur = applyOps(cur, e.ops, dir, { freshId: fresh, renamed: (f, to) => h.rename("AAPL", f, to, { about: e, dir }) }); };
    const show = () => cur.map(d => `${d.id}:${d.type}:${d.color || "-"}:${d.p1 ?? d.price}`).join();
    const E1 = act("deleted trend line", l => l.filter(d => d.id !== "d5"));          // ours, its toast with Undo
    cur = [...cur, { id: "d5", type: "trend", t1: 3, p1: 600, t2: 4, p2: 610 }];        // the other window's new line got d5
    const E2 = act("recoloured trend line", l => l.map(d => d.id === "d5" ? { ...d, color: "#ff9800" } : d));   // theirs, here
    a.ok(E1.n < E2.n, "push numbers the entries in the order they were made");
    a.ok(h.take("AAPL", E1)); replay(E1, -1);                                             // the Delete toast's Undo
    a.eq(show(), "d1:hline:-:100,d2:hline:-:200,d3:hline:-:300,d4:hline:-:400,d6:trend:-:500,d5:trend:#ff9800:600", "ours back as d6 at its place, theirs kept");
    a.eq(J([E1.ops[0].id, E2.ops[0].id]), J(["d6", "d5"]), "the recolour (made after the deletion, about theirs) still names d5");
    replay(h.undo("AAPL"), -1);                                                          // Ctrl+Z: the recolour
    a.eq(show(), "d1:hline:-:100,d2:hline:-:200,d3:hline:-:300,d4:hline:-:400,d6:trend:-:500,d5:trend:-:600", "their line uncoloured, ours untouched");
    replay(h.redo("AAPL"), 1); a.eq(cur.find(d => d.id === "d5").color, "#ff9800", "Ctrl+Y: theirs again"); a.eq(cur.find(d => d.id === "d6").p1, 500);
    // a drawing drawn here, undone, its id given to another window's line meanwhile, then redone: the entries made after
    // the drawing (its move, on the redo stack) follow its new id
    const h2 = createHistory(); let c2 = [L("d1")];
    const act2 = (fn) => { const next = fn(c2.map(d => ({ ...d }))); const e = h2.push("MSFT", { ops: diffLists(c2, next) }); c2 = next; return e; };
    const before = act2(l => l.map(d => ({ ...d, price: 150 })));                         // an older entry of d1 only
    const drew = act2(l => [...l, L("d2")]), moved = act2(l => l.map(d => d.id === "d2" ? { ...d, price: 250 } : d));
    for(const e of [h2.undo("MSFT"), h2.undo("MSFT")]) c2 = applyOps(c2, e.ops, -1);
    a.eq(c2.map(d => d.id).join(), "d1", "drawn and moved, both undone");
    c2 = [...c2, { id: "d2", type: "hline", price: 999 }];                                // another window's line got d2
    const e = h2.redo("MSFT"); c2 = applyOps(c2, e.ops, 1, { freshId: () => "d8", renamed: (f, to) => h2.rename("MSFT", f, to, { about: e, dir: 1 }) });
    a.eq(c2.map(d => d.id + ":" + d.price).join(), "d1:150,d8:200,d2:999", "ours back as d8 beside theirs");
    a.eq(J([drew.ops[0].id, moved.ops[0].id, before.ops[0].id]), J(["d8", "d8", "d1"]), "its move follows it; the older entry of d1 untouched");
    c2 = applyOps(c2, h2.redo("MSFT").ops, 1); a.eq(c2.map(d => d.id + ":" + d.price).join(), "d1:150,d8:250,d2:999", "Ctrl+Y moves ours, never theirs");
    // a removal by id when that id is a drawing of another kind now (given out elsewhere): skipped, like a change
    const add = diffLists([], [{ id: "d4", type: "trend", t1: 1, p1: 1, t2: 2, p2: 2 }]);
    a.eq(J(applyOps([L("d4")], add, -1)), J([L("d4")]), "the price line holding d4 stays");
    a.eq(applyOps([{ id: "d4", type: "trend", t1: 1, p1: 9, t2: 2, p2: 9 }], add, -1).length, 0, "the same kind (moved elsewhere): removed");
  });

  t.test("item 37: the history: one stack per symbol, 50 actions at most, a new action drops what was undone, an older action taken out by its toast; the ids it names, one renamed", a => {
    const h = createHistory();
    a.eq(HISTORY_LIMIT, 50);
    for(let i = 0; i < 55; i++) h.push("AAPL", { label: "a" + i, ops: [] });
    a.eq(J(h.sizes("AAPL")), J({ undo: 50, redo: 0 })); a.eq(h.peek("AAPL").label, "a54");
    for(let i = 54; i >= 5; i--) a.eq(h.undo("AAPL").label, "a" + i);
    a.eq(h.undo("AAPL"), null, "the oldest five went past the limit");
    a.eq(h.redo("AAPL").label, "a5"); a.eq(h.redo("AAPL").label, "a6");
    h.push("AAPL", { label: "new", ops: [] }); a.eq(h.redo("AAPL"), null, "a new action: nothing to redo");
    a.eq(J(h.sizes("MSFT")), J({ undo: 0, redo: 0 }), "another symbol's is its own");
    const old = h.push("MSFT", { label: "old" }); h.push("MSFT", { label: "top" });
    a.ok(h.take("MSFT", old)); a.ok(!h.take("MSFT", old), "once"); a.eq(h.peek("MSFT").label, "top");
    h.undo("MSFT"); a.eq(h.peekRedo("MSFT").label, "top"); a.eq(h.redo("MSFT").label, "top");
    // fix round 1: the ids the stacks name (never given out again), and an id renamed in every entry of a symbol
    const e1 = h.push("MSFT", { label: "deleted", ops: [{ id: "d3", before: { id: "d3", v: 1 }, after: null, index: 0 }] });
    h.push("MSFT", { label: "moved", ops: [{ id: "d3", before: { id: "d3", v: 1 }, after: { id: "d3", v: 2 }, index: 0 }, { id: "d4", before: null, after: { id: "d4" }, index: 1 }] });
    h.undo("MSFT"); a.eq([...h.ids()].sort().join(), "d3,d4", "undo and redo stacks, every symbol");
    h.rename("MSFT", "d3", "d9"); a.eq(J(e1.ops[0]), J({ id: "d9", before: { id: "d9", v: 1 }, after: null, index: 0 }));
    a.eq(J(h.peekRedo("MSFT").ops.map(o => [o.id, o.before?.id ?? null, o.after?.id])), J([["d9", "d9", "d9"], ["d4", null, "d4"]]), "the redo stack's too; d4 untouched");
    h.clear(); a.eq(J(h.sizes("AAPL")), J({ undo: 0, redo: 0 })); a.eq(h.ids().size, 0);
  });

  t.test("item 37: words: a drawing's name, its title in the object list, a trend line's days, a copy", a => {
    a.eq(drawingWords({ type: "hline", price: 174.12 }, { fmt: p => p.toFixed(2) }), "price line at 174.12");
    a.eq(drawingWords({ type: "trend" }), "trend line");
    a.eq(drawingWords({ type: "position" }, { own: () => "long position at 140.00" }), "long position at 140.00");
    a.eq(drawingTitle({ type: "trend" }), "Trend line"); a.eq(drawingTitle({ type: "position" }, "long position at 1"), "Long position at 1");
    a.eq(trendSpan({ t1: E("2026-09-02"), t2: E("2026-11-03") }), "2026-09-02 → 2026-11-03");
    a.eq(trendSpan({ t1: E("2026-11-13") + 9.5 * 3600, t2: E("2026-11-13") + 15 * 3600 }), "2026-11-13 09:30 → 2026-11-13 15:00");
    const c = duplicateOf({ id: "d1", type: "trend", t1: 1, p1: 10, t2: 2, p2: 20, locked: true, color: "#ff9800" }, "d9", -1.5);
    a.eq(J(c), J({ id: "d9", type: "trend", t1: 1, p1: 8.5, t2: 2, p2: 18.5, color: "#ff9800" }), "unlocked, a little lower, its look kept");
    a.eq(duplicateOf({ id: "d1", type: "hline", price: 5 }, "d2", 0.5).price, 5.5);
  });

  /* ---------------- item 37 part 2 ---------------- */
  t.test("item 37 part 2: a ray and an extended line reach the plot's edges; a segment stays between its points; equal points are a point", a => {
    const R = v => v.map(x => Math.round(x * 100) / 100);
    a.eq(J(R(lineIn(10, 50, 20, 40, "segment", 0, 0, 100, 100))), J([10, 50, 20, 40]));
    a.eq(J(R(lineIn(10, 50, 20, 40, "ray", 0, 0, 100, 100))), J([10, 50, 60, 0]), "from the first point on through the second, to the top edge");
    a.eq(J(R(lineIn(10, 50, 20, 40, "extended", 0, 0, 100, 100))), J([0, 60, 60, 0]), "both ways");
    a.eq(J(R(lineIn(20, 40, 10, 50, "ray", 0, 0, 100, 100))), J([20, 40, 0, 60]), "a ray backwards goes left");
    a.eq(J(R(lineIn(-5000, 50, -4990, 50, "ray", 0, 0, 100, 100))), J([0, 50, 100, 50]), "a first point far off the plot: the part in view");
    a.eq(lineIn(-50, 50, -40, 50, "segment", 0, 0, 100, 100), null, "a segment wholly off the plot: nothing");
    a.eq(J(lineIn(30, 30, 30, 30, "extended", 0, 0, 100, 100)), J([30, 30, 30, 30]));
    a.eq(lineIn(NaN, 1, 2, 3, "ray", 0, 0, 100, 100), null);
  });

  t.test("item 37 part 2: the kinds: their stored form, points and their patches, the channel's offset, words and copies", a => {
    a.eq(Object.keys(KINDS).sort().join(), "arrow,channel,drange,extended,fib,hline,hray,measure,prange,ray,rect,text,trend,vline");
    a.ok(Object.keys(KINDS).every(k => KIND_FORM[k]), "every kind has a stored form"); a.ok(!isKind("position") && isKind("ray"));
    a.eq(J([...LINE_KINDS].sort()), J([...ALERT_LINE_TYPES].sort()), "the lines an alert can follow are the same list in alerts-model.js");
    a.ok(isLineKind("hray") && !isLineKind("rect") && !isLineKind("vline"));
    a.eq([KINDS.channel.clicks, KINDS.fib.clicks, KINDS.hray.clicks, KINDS.text.clicks].join(), "3,2,1,1");
    a.eq(J(pointsOf({ type: "rect", t1: 1, p1: 2, t2: 3, p2: 4 })), J([{ t: 1, p: 2 }, { t: 3, p: 4 }]));
    a.eq(J(pointsOf({ type: "hray", t: 5, price: 6 })), J([{ t: 5, p: 6 }])); a.eq(J(pointsOf({ type: "vline", t: 5 })), J([{ t: 5, p: null }]));
    a.eq(J(pointsOf({ type: "hline", price: 7 })), J([{ t: null, p: 7 }])); a.eq(J(pointsOf({ type: "position" })), "[]");
    a.eq(J(fieldsOf("channel", [{ t: 1, p: 2 }, { t: 3, p: 4 }], { dp: 5 })), J({ t1: 1, p1: 2, t2: 3, p2: 4, dp: 5 }));
    a.eq(J(fieldsOf("text", [{ t: 1, p: 2 }])), J({ t: 1, price: 2 })); a.eq(J(fieldsOf("vline", [{ t: 9, p: null }])), J({ t: 9 }));
    a.eq(J(pointPatch({ type: "fib", t1: 1, p1: 2, t2: 3, p2: 4 }, 1, { t: 8, p: 9 })), J({ t2: 8, p2: 9 }), "only what changed");
    a.eq(J(pointPatch({ type: "vline", t: 1 }, 0, { t: 8, p: 9 })), J({ t: 8 }), "a vertical line has no price");
    // the channel's third click: its price against the line through the first two, in bars
    a.eq(channelDp(100, 0, 110, 10, 120, 5), 15, "the line is at 105 on bar 5: 15 above it");
    a.eq(channelDp(100, 3, 110, 3, 90, 7), -10, "two points on one bar: against the first price");
    // words and titles
    a.eq(drawingWords({ type: "hray", price: 12.5 }, { fmt: p => p.toFixed(2) }), "horizontal ray at 12.50");
    a.eq(drawingWords({ type: "text", text: "A long breakout note that goes on and on" }), "text “A long breakout note th…”");
    a.eq(drawingWords({ type: "fib" }), "Fibonacci retracement"); a.eq(drawingTitle({ type: "prange" }), "Price range"); a.eq(drawingTitle({ type: "vline" }), "Vertical line");
    a.eq(textExcerpt("a\n b   c", 10), "a b c"); a.eq(textExcerpt("abcdefghijk", 5), "abcd…");
    // copies: every price anchor a little lower, a vertical line as it is (the engine moves it a bar)
    a.eq(J(duplicateOf({ id: "d1", type: "channel", t1: 1, p1: 10, t2: 2, p2: 20, dp: 5, locked: true }, "d2", -1)), J({ id: "d2", type: "channel", t1: 1, p1: 9, t2: 2, p2: 19, dp: 5 }));
    a.eq(J(duplicateOf({ id: "d1", type: "hray", t: 1, price: 10 }, "d2", 2)), J({ id: "d2", type: "hray", t: 1, price: 12 }));
    a.eq(J(duplicateOf({ id: "d1", type: "vline", t: 1 }, "d2", 2)), J({ id: "d2", type: "vline", t: 1 }));
    a.eq([defaultWidth("ray"), defaultWidth("rect"), defaultWidth("fib"), defaultWidth("text"), defaultWidth("vline")].join(), "2,1,1,2,1");
    a.eq([TEXT_SIZES[1], TEXT_SIZES[4]].join(), "11,20");
  });

  t.test("item 37 part 2: the Fibonacci levels with their prices, the measure's figures and words, the magnet", a => {
    a.eq(J(FIB_LEVELS), J([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]));
    const L = fibLevels(100, 200);                                   // a move up from 100 to 200
    a.eq(L.map(l => Math.round(l.price * 1000) / 1000).join(), "200,176.4,161.8,150,138.2,121.4,100", "0 at the end, 100% at the start");
    a.eq(fibLevels(200, 100).map(l => Math.round(l.price * 10) / 10).join(), "100,123.6,138.2,150,161.8,178.6,200", "a move down");
    a.eq(L.map(l => fibWord(l.r)).join(), "0%,23.6%,38.2%,50%,61.8%,78.6%,100%"); a.eq(fibLevels(NaN, 1).length, 0);
    const f = measureFigures({ p1: 200, p2: 230, i1: 10, i2: 33, t1: E("2026-01-05"), t2: E("2026-02-06") });
    a.eq(J(f), J({ change: 30, pct: 15, bars: 23, secs: 32 * 86400 }));
    a.eq(J(measureWords(f)), J({ price: "+30.00 (+15.00%)", time: "23 bars · 32 days" }));
    const down = measureWords(measureFigures({ p1: 50, p2: 40, i1: 5, i2: 4, t1: 3600 * 10, t2: 3600 * 10 - 5400 }), v => v.toFixed(1));
    a.eq(J(down), J({ price: "-10.0 (-20.00%)", time: "-1 bar · -1h 30m" }), "backwards: signed");
    a.eq([spanWords(86400), spanWords(90000), spanWords(2700), spanWords(0), spanWords(null)].join("|"), "1 day|1d 1h|45m|0 days|");
    a.eq(measureFigures({ p1: 0, p2: 5, i1: 1, i2: 2, t1: 1, t2: 2 }).pct, null, "no % of 0");
    const bar = { open: 10, high: 14, low: 9, close: 12 };
    a.eq([snapToBar(13.4, bar), snapToBar(10.4, bar), snapToBar(9.2, bar), snapToBar(11.9, bar), snapToBar(5, null)].join(), "14,10,9,12,5");
    a.eq([magnetFor(true, false), magnetFor(true, true), magnetFor(false, true), magnetFor(false, false)].join(), "true,false,true,false", "Ctrl inverts it");
  });

  t.test("item 37 part 2: the new kinds are stored with their anchors checked (a broken one dropped); a text label's text is plain and bounded", a => {
    const good = [{ id: "d1", type: "ray", t1: 1, p1: 2, t2: 3, p2: 4, color: "#ff9800" }, { id: "d2", type: "channel", t1: 1, p1: 2, t2: 3, p2: 4, dp: -1 },
                  { id: "d3", type: "hray", t: 5, price: 6 }, { id: "d4", type: "vline", t: 7, width: 3 }, { id: "d5", type: "text", t: 8, price: 9, text: "Hi\nthere" }];
    const ok = migrateDrawings({ AAPL: good });
    a.eq(J(ok.store.AAPL), J(good), "kept untouched"); a.eq(ok.changed, false);
    const bad = [{ id: "d1", type: "ray", t1: 1, p1: "x", t2: 3, p2: 4 }, { id: "d2", type: "channel", t1: 1, p1: 2, t2: 3, p2: 4 }, { id: "d3", type: "hray", t: 5 },
                 { id: "d4", type: "vline" }, { id: "d5", type: "text", t: 8, price: 9, text: "  \n " }, { id: "d6", type: "text", t: 8, price: 9, text: "a\u0000b\r\nc  " },
                 { id: "d7", type: "rect", t1: 1, p1: 2, t2: 3, p2: 4, width: 9 }];
    const m = migrateDrawings({ AAPL: bad });
    a.eq(m.store.AAPL.map(d => d.id).join(), "d6,d7", "no anchors / no text: dropped"); a.eq(m.changed, true);
    a.eq(m.store.AAPL[0].text, "ab\nc", "control characters out, line ends kept"); a.eq(m.store.AAPL[1].width, undefined, "a bad width dropped");
    a.eq(cleanLabelText("x".repeat(TEXT_MAX + 50)).length, TEXT_MAX); a.eq(cleanLabelText(null), "");
  });

  t.test("item 37 part 2: an alert follows a ray from its first anchor, an extended line everywhere, a horizontal ray from its bar", a => {
    const ray = { type: "ray", t1: 1000, p1: 100, t2: 2000, p2: 110 };
    a.eq([linePriceAt(ray, 3000), linePriceAt(ray, 999), linePriceAt({ ...ray, type: "extended" }, 500), linePriceAt({ type: "hray", t: 10, price: 5 }, 9), linePriceAt({ type: "hray", t: 10, price: 5 }, 10)].join(),
         "120,,95,,5");
    a.eq(linePriceAt({ type: "ray", t1: 2000, p1: 110, t2: 1000, p2: 100 }, 2500), null, "a ray drawn backwards: nothing after its start");
    a.eq([lineWords({ type: "ray" }), lineWords({ type: "extended" }), lineWords({ type: "hray", price: 12.345 }, 2)].join("|"), "the ray|the extended line|the horizontal ray at 12.35");
  });

  t.test("item 37 fix round 1: a type named like an Object.prototype member is no kind (kept as a type of a later version, never one of the engine's)", a => {
    const m = migrateDrawings({ SPY: [{ id: "d1", type: "constructor" }, { id: "d2", type: "toString", t1: 1, p1: 2, t2: 3, p2: 4 }, { id: "d3", type: "__proto__x" }] });
    a.eq(m.store.SPY.map(d => d.type).join(), "constructor,toString,__proto__x", "kept, style checked");
    for(const type of ["constructor", "toString", "hasOwnProperty", "valueOf", "__proto__"]){
      a.eq([KIND_FORM[type], KINDS[type], isKind(type), isLineKind(type)].join(), ",,false,false", type);
      a.eq(drawingTitle({ type }), "Drawing"); a.eq(drawingWords({ type }), "drawing"); a.eq(J(pointsOf({ type })), "[]");
    }
  });

  t.test("item 37 fix round 1: an alert follows a sloped line in trading time, as the chart draws it (bars: no nights, weekends or holidays; D anchors by trading days)", a => {
    const H = (day, h) => E(day) + h * 3600, R2 = v => Math.round(v * 1e6) / 1e6;
    const us = lineCalendar({ symbol: "AAPL", type: "EQUITY", tz: "America/New_York" });
    a.eq(J(us), J({ kind: "stock", weekends: false, holidays: "us", open: 34200, len: 23400, ext: { open: 14400, len: 57600 }, early: true, roll: false, utcEnd: [68400, 72000] }));   // final audit A3: utcEnd
    // the checkers' 5m ray: Mon 10:00 at 200 to Mon 11:00 at 201 (+1 a session hour); Tue 10:00 is 6.5 session hours on
    const ray = { type: "ray", t1: H("2026-11-23", 10), p1: 200, t2: H("2026-11-23", 11), p2: 201 };
    a.eq(linePriceAt(ray, H("2026-11-24", 10), us), 206.5, "the next morning (calendar seconds said 224)");
    a.eq(linePriceAt(ray, H("2026-11-24", 8), us), 206, "before the open: the session's start");
    a.eq([linePriceAt(ray, H("2026-11-23", 18), us), linePriceAt(ray, H("2026-11-24", 9.5), us)].join(), "206,206", "after the close = the next open");
    a.eq([linePriceAt(ray, H("2026-11-26", 12), us), linePriceAt(ray, H("2026-11-28", 12), us), linePriceAt(ray, H("2026-11-30", 9.5), us)].join(), "219,222.5,222.5",
         "Thanksgiving noon: Wednesday's close; Saturday noon: Friday's close = Monday's open (fix round 2: Friday closes at 13:00)");
    // the chart's own line: straight through the two bars in LOGICAL index (5m bars of Mon 11-23, extrapolated by session bars)
    const M = Array.from({ length: 78 }, (_, i) => E("2026-11-23") + 34200 + i * 300), opt = { holidays: "us", session: { open: 34200, close: 57600 } };
    const onChart = t => { const i1 = anchorIndex(ray.t1, M, "5m", opt), i2 = anchorIndex(ray.t2, M, "5m", opt), i = anchorIndex(t, M, "5m", opt); return 200 + (i - i1) / (i2 - i1); };
    for(const t of [H("2026-11-24", 10), H("2026-11-25", 15.5), H("2026-11-27", 10), H("2026-11-27", 12 + 55 / 60)])
      a.eq(R2(linePriceAt(ray, t, us)), R2(onChart(t)), `= the 5m chart's line at ${dateStr(t)} ${new Date(t * 1000).toISOString().slice(11, 16)}`);
    // fix round 2: past Friday's early close (13:00) the alert counts the half day's 42 bars, as the chart's real bars do;
    // the chart's projection past its loaded bars (Monday's only here) counts a whole day of 78 (36 bars, 3.00 here)
    for(const t of [H("2026-11-27", 15), H("2026-11-30", 9.5 + 5 / 60), H("2026-12-07", 12)])
      a.eq(R2(linePriceAt(ray, t, us)), R2(onChart(t) - (t === H("2026-11-27", 15) ? 2 : 3)), `the half day's 42 bars, not 78, at ${dateStr(t)} (15:00 Friday: its end, 24 bars before the projection's 15:00)`);
    // a weekend and a holiday between: Fri 15:00 -> 15:30 (+0.5), Mon 10:00 is 1.5 session hours on; Wed -> Fri over Thanksgiving
    const fri = { type: "ray", t1: H("2026-11-20", 15), p1: 100, t2: H("2026-11-20", 15.5), p2: 100.5 };
    a.eq(linePriceAt(fri, H("2026-11-23", 10), us), 101.5, "over the weekend (calendar: 167)");
    a.eq(linePriceAt({ ...fri, t1: H("2026-11-25", 15), t2: H("2026-11-25", 15.5) }, H("2026-11-27", 10), us), 101.5, "over Thanksgiving");
    a.eq(R2(linePriceAt({ type: "trend", t1: H("2026-11-20", 15), p1: 100, t2: H("2026-11-23", 10), p2: 101 }, H("2026-11-20", 16), us)), R2(100 + 2 / 3), "a trend line between its anchors: by session time too");
    a.eq(linePriceAt({ type: "extended", t1: H("2026-11-23", 10), p1: 200, t2: H("2026-11-23", 11), p2: 201 }, H("2026-11-20", 15), us), 198.5, "an extended line back over the weekend (1.5 session hours)");
    // daily anchors: trading days, now = today's bar (the D chart's); the checkers' D ray Mon 11-02 at 100 -> Fri 11-06 at 104
    const dray = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-06"), p2: 104 };
    a.eq(linePriceAt(dray, H("2026-11-25", 15), us), 117, "17 bars on (calendar: 123.63)");
    a.eq([linePriceAt(dray, H("2026-11-26", 12), us), linePriceAt(dray, H("2026-11-27", 10), us), linePriceAt(dray, H("2026-11-28", 10), us), linePriceAt(dray, H("2026-11-30", 10), us)].join(),
         "117,118,118,119", "Thanksgiving: Wednesday's bar; Saturday: Friday's");
    const DT = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09"];
    a.eq(linePriceAt(dray, E("2026-12-24"), us), 100 + anchorIndex(E("2026-12-24"), DT, "1d", { holidays: "us" }), "= the D chart's line past its bars");
    a.eq(linePriceAt({ type: "trend", t1: E("2026-11-26"), p1: 5, t2: E("2026-11-27"), p2: 6 }, E("2026-11-30"), us), 6, "two anchors on one bar (a holiday's on the next): its price");
    // the checker's MSFT ray (1h bars Wed 09:30 at 479.16 -> 13:30 at 492.99), Friday 11:30: 8.5 session hours on
    a.eq(R2(linePriceAt({ type: "ray", t1: H("2026-11-25", 9.5), p1: 479.16, t2: H("2026-11-25", 13.5), p2: 492.99 }, H("2026-11-27", 11.5), us)), R2(479.16 + 8.5 * 13.83 / 4), "not 652.03");
    // crypto: calendar time, as before; futures and FX: every weekday all day
    const btc = lineCalendar({ symbol: "BTC-USD" }), b = { type: "ray", t1: H("2026-11-21", 10), p1: 100, t2: H("2026-11-21", 11), p2: 101 };
    a.eq(J(btc), J({ kind: "crypto", weekends: true, holidays: null, open: 0, len: 86400, ext: null, early: false, roll: false })); a.eq(linePriceAt(b, H("2026-11-23", 10), btc), linePriceAt(b, H("2026-11-23", 10)));
    const gc = lineCalendar({ symbol: "GC=F" });
    // fix round 2: a future's trade date is 23 hours from 18:00 the evening before: Fri 11:00 -> 17:00, Sun 18:00 -> Mon 10:00
    a.eq(linePriceAt({ type: "ray", t1: H("2026-11-20", 10), p1: 100, t2: H("2026-11-20", 11), p2: 101 }, H("2026-11-23", 10), gc), 123, "a future over the weekend (calendar: 172; fix round 1: 124)");
    a.eq(J(gc), J({ kind: "future", weekends: false, holidays: "us", open: -21600, len: 82800, ext: null, early: false, roll: true, half: { from: 34200, last: 46800 } }), "fix round 2: trade dates from 18:00 New York, the US holidays out; final audit A3: the half days 09:30-13:00");
    a.eq(J(lineCalendar({ symbol: "EURUSD=X" })), J({ kind: "fx", weekends: false, holidays: null, open: 0, len: 86400, ext: null, early: false, roll: true }));
    a.eq(lineCalendar({ symbol: "ES=F", type: "FUTURE", tz: "America/Chicago" }).open, -25200, "17:00 Chicago");
    a.eq(J(lineCalendar({ symbol: "^TNX", type: "INDEX", tz: "America/Chicago" })), J({ kind: "stock", weekends: false, holidays: "us", open: 30600, len: 23400, ext: { open: 10800, len: 57600 }, early: true, roll: false, utcEnd: [64800, 68400] }), "hours unknown: the zone's");
    a.eq(J(lineCalendar({ symbol: "VOD.L", type: "EQUITY", tz: "Europe/London", hours: { open: 28800, close: 59400 } })), J({ kind: "stock", weekends: false, holidays: null, open: 28800, len: 30600, ext: null, early: false, roll: false }), "elsewhere: the meta's hours");
    a.eq(J(["open", "len"].map(k => lineCalendar({ symbol: "SPY", type: "ETF", tz: "America/New_York", hours: { open: 34200, close: 46800 } })[k])), J([34200, 23400]), "a half day's hours are not every day's");
    a.eq(J(["open", "len"].map(k => lineCalendar({ symbol: "X.DE", type: "EQUITY", tz: "Europe/Berlin" })[k])), J([0, 86400]));
  });

  t.test("item 37 fix round 2: an alert counts the bars of the chart a line was drawn on (drawnOn): ^TNX's own hours, the extended hours, 1h's 7 bars a day, a future's 23-hour trade dates, W / M, midnight bars intraday; never an anchor moved into a session; log price and dividend factors as drawn", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6;
    /** Bars of `step` s from local hour h0 to h1 (exclusive) on each of `days`. */
    const bars = (days, h0, h1, step) => days.flatMap(d => Array.from({ length: Math.round((h1 - h0) * 3600 / step) }, (_, i) => H(d, h0) + i * step));
    /** The chart's line at time `t` (a bar's time, or past the bars): straight through the anchors in logical index. */
    const chartLine = (d, t, times, iv, opts) => { const i1 = anchorIndex(d.t1, times, iv, opts), i2 = anchorIndex(d.t2, times, iv, opts), i = anchorIndex(t, times, iv, opts); return d.p1 + (d.p2 - d.p1) * (i - i1) / (i2 - i1); };
    const on = (iv, times, session) => ({ iv, ...dayShapeOf(times, iv, session) });
    // ^TNX: an index in Chicago whose bars run 07:20-13:55 (Yahoo's regular period 07:20-14:00), not the zone's 08:30-15:00
    const tnxH = { open: 26400, close: 50400 }, tnx = lineCalendar({ symbol: "^TNX", type: "INDEX", tz: "America/Chicago", hours: tnxH });
    a.eq(J([tnx.open, tnx.len]), J([26400, 24000]), "its own hours (the meta's)");
    const TN = bars(["2026-11-23", "2026-11-24"], 7 + 1 / 3, 14, 300), tOpt = { holidays: "us", session: tnxH }, tOn = on("5m", TN, tnxH);
    a.eq(J(tOn), J({ iv: "5m", open: 26400, slots: 80 }), "80 bars a day from 07:20");
    const cpi = { type: "ray", t1: H("2026-11-23", 7.5), p1: 4.10, t2: H("2026-11-23", 8.25), p2: 4.13, drawnOn: tOn };
    a.eq(R6(linePriceAt(cpi, H("2026-11-23", 9), tnx)), 4.16, "the 07:30 -> 08:15 ray at 09:00 (fix round 1: 4.13, flat: both anchors clamped to 08:30)");
    a.eq(R6(linePriceAt(cpi, H("2026-11-23", 9), tnx)), R6(chartLine(cpi, H("2026-11-23", 9), TN, "5m", tOpt)), "= the chart's line");
    const mon = { type: "ray", t1: H("2026-11-23", 7.5), p1: 4.10, t2: H("2026-11-23", 9.5), p2: 4.12, drawnOn: tOn };
    a.eq(R6(linePriceAt(mon, H("2026-11-24", 10), tnx)), R6(chartLine(mon, H("2026-11-24", 10), TN, "5m", tOpt)), "Mon 07:30 -> 09:30 read Tue 10:00 = the chart's (fix round 1: 4.26)");
    a.eq(R6(linePriceAt({ ...cpi, drawnOn: undefined }, H("2026-11-23", 9), tnx)), 4.16, "a line drawn before (no drawnOn): the session book's hours");
    a.eq(R6(linePriceAt({ ...cpi, drawnOn: undefined }, H("2026-11-23", 9), lineCalendar({ symbol: "^TNX", type: "INDEX", tz: "America/Chicago" }))), 4.16, "no hours known: a day wide enough for its anchors, never one point");
    // AAPL 5m with EXT on (bars 04:00-19:55: a summer day, final audit A3; a winter one ends at 18:55): pre-market, post-market and regular rays
    const us = lineCalendar({ symbol: "AAPL", type: "EQUITY", tz: "America/New_York" }), extS = { open: 14400, close: 72000 };
    const AX = bars(["2026-10-19", "2026-10-20"], 4, 20, 300), xOpt = { holidays: "us", session: extS }, xOn = on("5m", AX, extS);
    a.eq(J(xOn), J({ iv: "5m", open: 14400, slots: 192 }));
    const pre = { type: "ray", t1: H("2026-10-19", 7), p1: 200, t2: H("2026-10-19", 8), p2: 202, drawnOn: xOn };
    a.eq(J([linePriceAt(pre, H("2026-10-19", 9), us), linePriceAt(pre, H("2026-10-20", 12), us)]), J([204, 242]), "pre-market: 204 at 09:00, 242 on Tue at 12:00 (fix round 1: 202 at both)");
    for(const t of [H("2026-10-19", 9), H("2026-10-19", 19.5), H("2026-10-20", 4), H("2026-10-20", 12)]) a.eq(R6(linePriceAt(pre, t, us)), R6(chartLine(pre, t, AX, "5m", xOpt)), "= the EXT chart's line");
    const post = { type: "ray", t1: H("2026-10-19", 16.5), p1: 200, t2: H("2026-10-19", 17.5), p2: 190, drawnOn: xOn };
    a.eq(linePriceAt(post, H("2026-10-19", 18.5), us), 180, "post-market (after earnings): it keeps falling (fix round 1: the close's price)");
    const reg = { type: "ray", t1: H("2026-10-19", 10), p1: 200, t2: H("2026-10-19", 11), p2: 201, drawnOn: xOn };
    a.eq(linePriceAt(reg, H("2026-10-20", 10), us), 216, "a regular-hours ray on the EXT chart: its bars of the night too (fix round 1: 206.5)");
    a.eq(J([linePriceAt({ ...pre, drawnOn: undefined }, H("2026-10-19", 9), us), linePriceAt({ ...pre, drawnOn: undefined }, H("2026-10-20", 12), us)]), J([204, 242]),
         "drawn before (no drawnOn) with an anchor outside the regular hours: the extended hours");
    // DIA 60m: the 15:30 bar is one of 7 a day; Friday's half day has 4 bars (Thanksgiving out)
    const D60 = [...bars(["2026-11-24", "2026-11-25"], 9.5, 16.5, 3600), ...bars(["2026-11-27"], 9.5, 13.5, 3600)];
    const dOn = on("60m", D60, { open: 34200, close: 57600 });
    a.eq(J(dOn), J({ iv: "60m", open: 34200, slots: 7 }));
    const h1 = { type: "ray", t1: H("2026-11-24", 9.5), p1: 498.46, t2: H("2026-11-24", 10.5), p2: 499.75, drawnOn: dOn };
    a.eq(R6(linePriceAt(h1, H("2026-11-27", 12.5), us)), R6(chartLine(h1, H("2026-11-27", 12.5), D60, "60m", { holidays: "us", session: { open: 34200, close: 57600 } })), "Fri 12:30 = the 60m chart's (520.39; fix round 1: 519.10)");
    // the early close: Friday's half day is 4 bars; Monday's bars come right after them
    const D60m = [...D60, ...bars(["2026-11-30"], 9.5, 16.5, 3600)];
    for(const t of [H("2026-11-30", 9.5), H("2026-11-30", 15.5)]) a.eq(R6(linePriceAt(h1, t, us)), R6(chartLine(h1, t, D60m, "60m", { holidays: "us" })), `= the 60m chart's bars on Monday ${new Date(t * 1000).toISOString().slice(11, 16)}`);
    a.eq(linePriceAt(h1, H("2026-11-27", 15), us), linePriceAt(h1, H("2026-11-30", 9.5), us), "after the half day's 13:00 close: Monday's open");
    a.eq(J([...usEarlyCloses(2026)].sort().map(dateStr)), J(["2026-11-27", "2026-12-24"]), "2026: July 3 is the holiday itself (a Friday)");
    a.eq(J([...usEarlyCloses(2025)].sort().map(dateStr)), J(["2025-07-03", "2025-11-28", "2025-12-24"]));
    // CL=F 1h: trade dates of 23 bars from 18:00 the evening before (no 17:00 bar), Sunday evening is Monday's
    const cl = lineCalendar({ symbol: "CL=F", type: "FUTURE", tz: "America/New_York" });
    const CL = [];
    for(const d of ["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]){
      const w = new Date(E(d) * 1000).getUTCDay();
      for(let h = 0; h < 24; h++) if(h !== 17 && !(w === 0 && h < 18) && !(w === 5 && h > 16)) CL.push(H(d, h));
    }
    const clOn = { iv: "1h", ...dayShapeOf(CL, "1h", null) }, ray = { type: "ray", t1: H("2026-11-16", 10), p1: 80, t2: H("2026-11-16", 14), p2: 81, drawnOn: clOn };
    a.eq(linePriceAt(ray, H("2026-11-18", 10), cl), 91.5, "Wed 10:00: 46 bars on (fix round 1: 92, 48 hours)");
    const idxOf = t => CL.indexOf(t), clChart = t => 80 + (idxOf(t) - idxOf(ray.t1)) / 4;
    for(const t of [H("2026-11-16", 16), H("2026-11-16", 18), H("2026-11-16", 23), H("2026-11-18", 10), H("2026-11-20", 16)]) a.eq(linePriceAt(ray, t, cl), clChart(t), `= the 1h chart's bars (${new Date(t * 1000).toISOString().slice(5, 16)})`);
    a.eq(linePriceAt(ray, H("2026-11-16", 17.5), cl), linePriceAt(ray, H("2026-11-16", 18), cl), "the daily break: no time passes");
    const fri = { type: "ray", t1: H("2026-11-20", 14), p1: 80, t2: H("2026-11-20", 15), p2: 81, drawnOn: clOn };
    a.eq(J([linePriceAt(fri, H("2026-11-21", 12), cl), linePriceAt(fri, H("2026-11-22", 18), cl), linePriceAt(fri, H("2026-11-22", 19), cl)]), J([83, 83, 84]), "Friday's last bar is 16:00; Sunday 18:00 the next one");
    const tg = { type: "ray", t1: H("2026-11-24", 10), p1: 80, t2: H("2026-11-24", 11), p2: 81, drawnOn: clOn };
    // (final audit A3: Friday is a half day whose bars run from 09:30, with no evening session after Thanksgiving: 10:00 is
    // half way through its first 1h bar; it was 16 bars from Thursday 18:00 before)
    a.eq(linePriceAt(tg, H("2026-11-27", 10), cl), 80 + 7 + 23 + 0.5, "Thanksgiving's trade date has no bars (Yahoo has none of a US holiday's)");
    // a future on D: Saturday is Friday's bar, Sunday 18:00 on Monday's; Thanksgiving out
    const fd = { type: "ray", t1: E("2026-11-16"), p1: 100, t2: E("2026-11-17"), p2: 101, drawnOn: { iv: "1d" } };
    a.eq(J([linePriceAt(fd, H("2026-11-21", 12), cl), linePriceAt(fd, H("2026-11-22", 17), cl), linePriceAt(fd, H("2026-11-22", 19), cl), linePriceAt(fd, H("2026-11-27", 10), cl)]), J([104, 104, 105, 108]));
    // BTC-USD 1h: a ray through the 00:00 bars is an intraday line, not a daily one
    const btc = lineCalendar({ symbol: "BTC-USD", type: "CRYPTOCURRENCY" }), BT = Array.from({ length: 8 * 24 }, (_, i) => E("2026-11-20") + i * 3600);
    const mid = { type: "ray", t1: E("2026-11-20"), p1: 90000, t2: E("2026-11-21"), p2: 91000, drawnOn: { iv: "1h", ...dayShapeOf(BT, "1h") } };
    a.eq(linePriceAt(mid, H("2026-11-27", 18), btc), 97750, "11-27 18:00 (fix round 1: 97,000, the day's)");
    a.eq(linePriceAt(mid, H("2026-11-27", 18), btc), chartLine(mid, H("2026-11-27", 18), BT, "1h", { weekends: true }));
    a.eq(linePriceAt({ ...mid, drawnOn: { iv: "1d" } }, H("2026-11-27", 18), btc), 97000, "drawn on D: the day's bar");
    // W and M: a bar a week / month, "now" the bar of this week / month (fix round 1 counted trading days)
    const wk = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-09"), p2: 101, drawnOn: { iv: "1wk" } };
    a.eq(J([linePriceAt(wk, H("2026-11-25", 15), us), linePriceAt(wk, H("2026-11-29", 15), us), linePriceAt(wk, H("2026-11-30", 10), us)]), J([103, 103, 104]), "Thanksgiving's week is one bar");
    a.eq(linePriceAt(wk, E("2026-11-23"), us), 100 + anchorIndex(E("2026-11-23"), W_TIMES, "1wk") - anchorIndex(E("2026-11-02"), W_TIMES, "1wk"), "= the W chart's line past its bars");
    const mo = { type: "ray", t1: E("2026-09-01"), p1: 100, t2: E("2026-10-01"), p2: 110, drawnOn: { iv: "1mo" } };
    a.eq(J([linePriceAt(mo, H("2026-11-27", 15), us), linePriceAt(mo, E("2027-01-04"), us)]), J([120, 140]));
    // a log scale: straight in log price; total return: each anchor times the factor it was drawn with
    const dl = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-06"), p2: 200, drawnOn: { iv: "1d", log: true } };
    a.eq(J([linePriceAt(dl, E("2026-11-12"), us), linePriceAt(dl, E("2026-11-04"), us)]), J([400, 100 * Math.SQRT2]), "doubling every 4 bars");
    a.eq(linePriceAt({ ...dl, drawnOn: { iv: "1d" } }, E("2026-11-12"), us), 300, "linear: +25 a bar");
    const dtr = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-06"), p2: 104, drawnOn: { iv: "1d", f1: 0.99 } };
    a.eq(linePriceAt(dtr, E("2026-11-12"), us), 99 + 5 * 8 / 4, "the first anchor drawn at 99 (100 x 0.99)");
    a.eq(linePriceAt({ type: "hray", t: E("2026-11-02"), price: 100, drawnOn: { iv: "1d", f1: 0.98 } }, E("2026-11-12"), us), 98, "a horizontal ray where it is drawn");
    // the stored form
    a.eq(J(cleanDrawnOn({ iv: "5m", open: 14400, slots: 192, log: true, f1: 0.99, f2: 1, x: 1 })), J({ iv: "5m", open: 14400, slots: 192, log: true, f1: 0.99 }));
    for(const bad of [null, [], "5m", { iv: "7m" }, { iv: "constructor" }]) a.eq(cleanDrawnOn(bad), null, J(bad));
    a.eq(J(cleanDrawnOn({ iv: "5m", open: -1, slots: 10, log: 1, f1: -2, f2: Infinity })), J({ iv: "5m" }), "a bad open, log, factors dropped");
    a.eq(J(cleanDrawnOn({ iv: "1h", open: 0, slots: 25 })), J({ iv: "1h" }), "more bars than a day holds");
    a.eq(J(cleanDrawnOn({ iv: "1d", open: 0, slots: 1 })), J({ iv: "1d" }), "no day shape on D");
    a.eq(J(cleanStyle({ id: "d1", type: "ray", drawnOn: { iv: "15m", open: 34200, slots: 26 } }).drawnOn), J({ iv: "15m", open: 34200, slots: 26 }));
    a.eq("drawnOn" in cleanStyle({ id: "d1", type: "ray", drawnOn: { iv: "?" } }), false, "an unusable one is dropped");
    // the alert dialog says which line it follows
    a.eq(J([lineAsDrawn({ type: "ray", drawnOn: xOn }), lineAsDrawn(dl), lineAsDrawn(dtr), lineAsDrawn({ type: "trend", drawnOn: { iv: "60m", log: true, f2: 0.9 } }), lineAsDrawn(cpi), lineAsDrawn({ type: "ray" }), lineAsDrawn(null)]),
         J(["as drawn on 5m", "as drawn on D, log scale", "as drawn on D, total return", "as drawn on 1h, log scale, total return", "as drawn on 5m", "", ""]));
  });

  t.test("final audit A1: a line's alert counts the bars a full day of its chart really holds (Yahoo's extended hours: 177-180 5m bars from 04:00 to 18:55, not 192 to 20:00), the chart's projection past its bars counts the early closes and a future's trade dates as the alert does, a total-return line follows the dividends gone ex since it was drawn, a horizontal ray is named at the level measured", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6;
    const hm = x => new Date(x * 1000).toISOString().slice(11, 16);
    /** Bars of `step` s from hour h0 to h1 (exclusive) on `day`, without those at the times `miss` ("HH:MM"). */
    const grid = (day, h0, h1, step, miss = []) => { const out = []; for(let x = H(day, h0); x < H(day, h1); x += step) if(!miss.includes(hm(x))) out.push(x); return out; };
    const extS = { open: 4 * 3600, close: 20 * 3600 }, regS = { open: 9.5 * 3600, close: 16 * 3600 };
    // (1) shapes measured on this app's server on 2026-11-28 (range 5d, EXT on): AAPL 5m 180 / 178 / 178 / 179 bars,
    // Friday's half day to 16:55; SPY 177 every day (09:15-09:25 never trade); 15m 60 a day; 60m 16 a day (09:30 and
    // 15:30 among them); EXT off 78 5m and 7 60m bars
    const AAPL = [...grid("2026-11-20", 4, 19, 300), ...grid("2026-11-23", 4, 19, 300, ["17:10", "17:25"]), ...grid("2026-11-24", 4, 19, 300, ["05:30", "18:10"]),
                  ...grid("2026-11-25", 4, 19, 300, ["17:55"]), ...grid("2026-11-27", 4, 17, 300, ["05:40"])];
    const spyMiss = ["09:15", "09:20", "09:25"], SPYD = ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25"];
    const SPY = [...SPYD.flatMap(d => grid(d, 4, 19, 300, spyMiss)), ...grid("2026-11-27", 4, 17, 300, spyMiss)];
    a.eq(J(dayShapeOf(AAPL, "5m", extS)), J({ open: 14400, slots: 179, len: 54000 }), "AAPL: the median of its full days (the half day and the last day left out), 04:00 to 19:00 (was 192 to 20:00)");
    a.eq(J(dayShapeOf(SPY, "5m", extS)), J({ open: 14400, slots: 177, len: 54000, grid: [[14400, 63], [34200, 114]] }), "SPY: 177, where they are (fix round 1: 09:15-09:25 never trade)");
    a.eq(shapeDays(SPY, "5m", extS), 4, "measured on its four full days");
    const odd = [...grid("2026-11-20", 4, 19, 300, ["09:15", "09:25"]), ...SPY.filter(x => x >= H("2026-11-23", 0))];
    a.eq(J(dayShapeOf(odd, "5m", extS).grid), J([[14400, 63], [34200, 114]]), "fix round 1: a 09:20 trade on one day of four is no bar of the grid (at least half the days)");
    const midHalf = [...grid("2026-11-25", 4, 19, 300, ["17:55"]), ...grid("2026-11-27", 4, 17, 300, ["05:40"]), ...grid("2026-11-30", 4, 19, 300), ...grid("2026-12-01", 4, 9, 300)];
    a.eq(J(dayShapeOf(midHalf, "5m", extS)), J({ open: 14400, slots: 180 }), "a half day between full days is no day's measure (179, 180; with it the median would be 179 of 155, 179, 180)");
    a.eq(J(dayShapeOf(SPYD.flatMap(d => grid(d, 4, 19, 900)), "15m", extS)), J({ open: 14400, slots: 60 }), "15m: 60 (was 64)");
    const h60 = d => [4, 5, 6, 7, 8, 9, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16, 17, 18].map(h => H(d, h));
    a.eq(J(dayShapeOf(SPYD.flatMap(h60), "60m", extS)), J({ open: 14400, slots: 16, len: 54000, grid: [[14400, 6], [34200, 7], [57600, 3]] }), "60m: 16 bars over 15 hours (04:00-09:00, the session's 09:30-15:30, 16:00-18:00)");
    // the app's SPY 60m history (126 days) reaches back into the summer, whose days ran to 19:00 (17 bars: Yahoo's
    // extended bars end near 00:00 UTC): the latest 10 full days decide
    const summer = Array.from({ length: 30 }, (_, k) => dateStr(E("2026-09-01") + k * 86400)).filter(d => new Date(E(d) * 1000).getUTCDay() % 6), autumn = Array.from({ length: 16 }, (_, k) => dateStr(E("2026-11-09") + k * 86400)).filter(d => new Date(E(d) * 1000).getUTCDay() % 6);
    a.eq(J(dayShapeOf([...summer.flatMap(d => [...h60(d), H(d, 19)]), ...autumn.flatMap(h60)], "60m", extS)), J({ open: 14400, slots: 16, len: 54000, grid: [[14400, 6], [34200, 7], [57600, 3]] }), `${summer.length} days of 17 bars, then ${autumn.length}: the latest`);
    a.eq(J(dayShapeOf([...SPYD.flatMap(d => grid(d, 9.5, 16, 300)), ...grid("2026-11-27", 9.5, 13, 300)], "5m", regS)), J({ open: 34200, slots: 78 }), "EXT off: 78, as before");
    a.eq(J(dayShapeOf(SPYD.flatMap(d => [9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5].map(h => H(d, h))), "60m", regS)), J({ open: 34200, slots: 7 }), "EXT off 60m: 7, as before");
    a.eq(J(dayShapeOf(grid("2026-11-25", 4, 10, 300), "5m", extS)), J({ open: 14400, slots: 192 }), "one day so far: still widened to the meta's session");
    a.eq(shapeDays(grid("2026-11-25", 4, 10, 300), "5m", extS), 0);
    // the alert's clock = the chart's own bars: a SPY ray drawn on its EXT 5m chart Mon 10:00 -> 11:00 (+1 an hour)
    const us = lineCalendar({ symbol: "SPY", type: "ETF", tz: "America/New_York" }), opt = { cal: us, session: extS };
    const ray = { type: "ray", t1: H("2026-11-23", 10), p1: 600, t2: H("2026-11-23", 11), p2: 601, drawnOn: { iv: "5m", ...dayShapeOf(SPY, "5m", extS) } };
    // the chart's line by its bars' own indexes, also on the days to come (the same shape: 11-30 to 12-07)
    const later = ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-07"].flatMap(d => grid(d, 4, 19, 300, spyMiss)), ALL = [...SPY, ...later];
    const iOf = t => ALL.indexOf(t), chart = t => 600 + (iOf(t) - iOf(ray.t1)) / (iOf(ray.t2) - iOf(ray.t1));
    for(const t of [H("2026-11-24", 10), H("2026-11-25", 15), H("2026-11-27", 12), H("2026-11-30", 10), H("2026-12-07", 15)])
      a.eq(R6(linePriceAt(ray, t, us)), R6(chart(t)), `= the chart's line at ${dateStr(t)} ${hm(t)} (the half day's 153 bars too)`);
    // the chart's projection past Friday's last bar (16:55, two places after its half day's 153 by the clock: the three
    // pre-market bars SPY never has) is within those bars of where the bars will put it
    // (fix round 1: with the grid, where the bars will be; Mon 04:00 one bar after Friday's last, not on it)
    for(const t of [H("2026-11-30", 4), H("2026-11-30", 10), H("2026-12-07", 15)])
      a.eq(anchorIndex(t, SPY, "5m", opt), iOf(t), `the projection to ${dateStr(t)} ${hm(t)}`);
    a.eq(indexTime(SPY.length, SPY, "5m", opt), H("2026-11-30", 4), "the first slot past Friday's last bar: Mon 04:00");
    // fix round 1: anchors on either side of the gap every SPY day has (08:30 -> 10:30: 21 bars on the chart, 24 by the
    // clock from 04:00) and of 1h's 09:00 / 09:30 (08:00 -> 11:30: 4 bars, 3.5 by the clock): the alert = the chart's line
    const gRay = { ...ray, t1: H("2026-11-24", 8.5), t2: H("2026-11-24", 10.5) }, gChart = t => 600 + (iOf(t) - iOf(gRay.t1)) / (iOf(gRay.t2) - iOf(gRay.t1));
    for(const t of [H("2026-11-25", 15), H("2026-11-27", 16 + 55 / 60), H("2026-11-30", 9), H("2026-12-07", 15)])
      a.eq(R6(linePriceAt(gRay, t, us)), R6(gChart(t)), `across the gap, at ${dateStr(t)} ${hm(t)}`);
    const noGrid = { ...gRay, drawnOn: { iv: "5m", open: 14400, slots: 177, len: 54000 } };
    a.ok(gChart(H("2026-12-07", 15)) - linePriceAt(noGrid, H("2026-12-07", 15), us) > 5, "without the grid: well behind the drawn line by 12-07 (a slope of 21/24)");
    const old = { ...ray, drawnOn: { iv: "5m", open: 14400, slots: 192 } };
    // (final audit A3: a stored day ending at 20:00 is summer's; a winter day holds an hour less: 180, not 192)
    a.ok(linePriceAt(old, H("2026-11-25", 15), us) - chart(H("2026-11-25", 15)) > 0.4, "the old 192-bar day, 180 in winter: 6 bars (0.5) ahead by Wednesday");
    // AAPL's scattered missing bars: within 3 bars of the chart by Wednesday (the old day: 27 or more ahead)
    const aRay = { ...ray, drawnOn: { iv: "5m", ...dayShapeOf(AAPL, "5m", extS) } }, aIdx = t => AAPL.indexOf(t);
    const aClock = t => (linePriceAt(aRay, t, us) - 600) * 12, aBars = t => aIdx(t) - aIdx(ray.t1);
    for(const t of [H("2026-11-24", 10), H("2026-11-25", 15)]) a.ok(Math.abs(aClock(t) - aBars(t)) <= 3, `AAPL at ${dateStr(t)}: ${aClock(t)} vs ${aBars(t)} bars`);
    a.ok((linePriceAt({ ...aRay, drawnOn: old.drawnOn }, H("2026-11-25", 15), us) - 600) * 12 - aBars(H("2026-11-25", 15)) >= 3, "the old day (final audit A3: 180 in winter; it was 27 or more ahead at 192)");
    // 60m with EXT on: a regular-hours ray read in regular hours = the chart's 16 bars a day
    const S60 = SPYD.flatMap(h60), r60 = { type: "ray", t1: H("2026-11-23", 10.5), p1: 600, t2: H("2026-11-23", 11.5), p2: 601, drawnOn: { iv: "60m", ...dayShapeOf(S60, "60m", extS) } };
    a.eq(R6(linePriceAt(r60, H("2026-11-25", 14.5), us)), R6(600 + S60.indexOf(H("2026-11-25", 14.5)) - S60.indexOf(r60.t1)), "60m: 36 bars on, as drawn");
    const g60 = { ...r60, t1: H("2026-11-24", 8), t2: H("2026-11-24", 11.5) }, c60 = t => 600 + (S60.indexOf(t) - S60.indexOf(g60.t1)) / (S60.indexOf(g60.t2) - S60.indexOf(g60.t1));
    for(const t of [H("2026-11-24", 17), H("2026-11-25", 9), H("2026-11-25", 18)]) a.eq(R6(linePriceAt(g60, t, us)), R6(c60(t)), `60m across 09:00 / 09:30, at ${dateStr(t)} ${hm(t)}`);
    a.eq(R6(linePriceAt({ ...g60, drawnOn: { iv: "60m", open: 14400, slots: 16, len: 54000 } }, H("2026-11-25", 18), us)), R6(600 + 26 / 3.5), "(without the grid: 3.5 bars between them, 26 on where the chart has 27 and 4: 10% ahead)");
    // fix round 1: a 1m chart of 2 days after a half day (Fri to 16:59, Mon so far): no full day, widened to Yahoo's
    // 19:00 (sessionHours), not the meta's 20:00 (960: the day the shape fix removed)
    const m1 = [...grid("2026-11-27", 4, 17, 60), ...grid("2026-11-30", 4, 10, 60)];
    a.eq(J(dayShapeOf(m1, "1m", { open: 4 * 3600, close: 19 * 3600 })), J({ open: 14400, slots: 900 }), "1m after the half day: 900");

    // (4) the chart's projection past its loaded bars on the alert's clock: Monday's 78 regular 5m bars only
    const aapl = lineCalendar({ symbol: "AAPL", type: "EQUITY", tz: "America/New_York" }), M = grid("2026-11-23", 9.5, 16, 300), mo = { cal: aapl, session: regS };
    const mRay = { type: "ray", t1: H("2026-11-23", 10), p1: 200, t2: H("2026-11-23", 11), p2: 201, drawnOn: { iv: "5m", ...dayShapeOf(M, "5m", regS) } };
    const proj = t => 200 + (anchorIndex(t, M, "5m", mo) - anchorIndex(mRay.t1, M, "5m", mo)) / 12;
    for(const t of [H("2026-11-27", 12), H("2026-11-27", 15), H("2026-11-30", 9.5 + 5 / 60), H("2026-12-07", 12), H("2026-12-24", 12.5), H("2026-12-28", 10)])
      a.eq(R6(proj(t)), R6(linePriceAt(mRay, t, aapl)), `the projection = the alert at ${dateStr(t)} ${hm(t)} (the half days' 42 bars)`);
    a.eq(anchorIndex(H("2026-11-30", 9.5), M, "5m", mo) - 77, 78 + 78 + 42 + 1, "Mon 11-30 09:30: Tue, Wed, Friday's 42 (was 78), then Monday's first bar");
    a.eq(indexTime(77 + 78 + 78 + 42 + 1, M, "5m", mo), H("2026-11-30", 9.5), "and back"); a.eq(indexTime(77 + 78 + 78 + 42, M, "5m", mo), H("2026-11-27", 12 + 55 / 60), "Friday's last bar 12:55");
    for(const k of [80, 156, 197, 198, 199, 400, -5, -78, -200]) a.eq(anchorIndex(indexTime(k, M, "5m", mo), M, "5m", mo), k, `round trip ${k}`);
    // fix round 1: a last bar the clock puts at its day's end (Yahoo's half day: 12:45, then a 13:00 bar, no 12:50 or
    // 12:55; AAPL's extended half day to 16:55 with a bar left out earlier): the next day's first bar is one bar after it
    const half = [...grid("2026-11-25", 9.5, 16, 300), ...grid("2026-11-27", 9.5, 13 + 5 / 60, 300, ["12:50", "12:55"])], ho = { cal: aapl, session: regS };
    a.eq(anchorIndex(H("2026-11-30", 9.5), half, "5m", ho), half.length, "Mon 09:30 one bar after Friday's 13:00 bar (was on it)");
    a.eq(indexTime(half.length, half, "5m", ho), H("2026-11-30", 9.5), "the first slot past it: Mon 09:30 (was 09:35)"); a.eq(indexTime(half.length + 1, half, "5m", ho), H("2026-11-30", 9.5 + 5 / 60));
    a.eq(anchorIndex(H("2026-11-30", 4), AAPL, "5m", opt), AAPL.length, "AAPL 5m EXT: Mon 04:00 one bar after Friday's 16:55");
    a.eq(indexTime(AAPL.length, AAPL, "5m", opt), H("2026-11-30", 4));
    // a future: CL=F 1h bars to Fri 11-20 16:00, the projection over the weekend on its trade dates (Sun 18:00 is Monday's)
    const cl = lineCalendar({ symbol: "CL=F", type: "FUTURE", tz: "America/New_York" }), CL = [];
    for(const d of ["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20"]){
      const w = new Date(E(d) * 1000).getUTCDay();
      for(let h = 0; h < 24; h++) if(h !== 17 && !(w === 0 && h < 18) && !(w === 5 && h > 16)) CL.push(H(d, h));
    }
    const n = CL.length, co = { cal: cl, rollWeekend: true };
    a.eq(indexTime(n, CL, "1h", co), H("2026-11-22", 18), "one bar past Friday 16:00: Sunday 18:00 (was Monday 00:00)");
    a.eq(anchorIndex(H("2026-11-23", 10), CL, "1h", co) - (n - 1), 17, "Mon 10:00: Sunday's six evening bars, then 00:00-10:00 (was 18)");
    a.eq(anchorIndex(H("2026-11-22", 19), CL, "1h", co) - (n - 1), 2, "Sun 19:00: the second bar after Friday's last (Monday's trade date)");
    a.eq(anchorIndex(H("2026-11-22", 19), CL, "1h", { rollWeekend: true }) - (n - 1), 7, "without the calendar: midnight to midnight, Sunday none (Monday's 00:00)");
    const fRay = { type: "ray", t1: H("2026-11-20", 14), p1: 80, t2: H("2026-11-20", 15), p2: 81, drawnOn: { iv: "1h", ...dayShapeOf(CL, "1h") } };
    for(const t of [H("2026-11-22", 18), H("2026-11-23", 10), H("2026-11-23", 16), H("2026-11-23", 18), H("2026-11-27", 10)])
      a.eq(80 + anchorIndex(t, CL, "1h", co) - CL.indexOf(fRay.t1), linePriceAt(fRay, t, cl), `the projection = the alert at ${dateStr(t)} ${hm(t)}`);
    a.eq(anchorIndex(E("2026-11-30"), ["2026-11-23", "2026-11-24", "2026-11-25"], "1d", co), 4, "CL=F on D: Thanksgiving out (Fri 27, Mon 30), as its alert");

    // (2) total return: a line drawn on D with TR stores the day its factors are relative to (fd); a dividend gone ex
    // later lowers the chart's factors by the same ratio, and the alert follows (factorSince on the daily bars)
    const bars = [{ time: "2026-11-02", af: 0.98 }, { time: "2026-11-05", af: 0.99 }, { time: "2026-11-06" }];
    a.eq(J(["2026-11-04", "2026-11-05", "2026-11-07", "2026-10-01"].map(fd => factorSince(bars, fd))), J([0.98, 0.99, 1, null]));
    a.eq(factorSince([], "2026-11-04"), null); a.eq(factorSince(bars, null), null);
    const tr = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-06"), p2: 104, drawnOn: { iv: "1d", f1: 0.99, fd: "2026-11-06" } };
    a.eq(R6(linePriceAt(tr, E("2026-11-12"), us)), R6(99 + (104 - 99) * 8 / 4), "no dividend since: as stored");
    const g = 0.995;                                       // a dividend of 0.5% gone ex on 11-09
    a.eq(R6(linePriceAt(tr, E("2026-11-12"), us, null, g)), R6(99 * g + (104 * g - 99 * g) * 8 / 4), "both anchors lowered by it, as the chart draws them now");
    a.eq(R6(linePriceAt({ ...tr, drawnOn: { iv: "1d", f1: 0.99 } }, E("2026-11-12"), us, null, g)), R6(99 + 5 * 2), "a line without fd (drawn before): its stored factors");
    a.eq(J(lineFactors({ drawnOn: { iv: "1d", fd: "2026-11-06" } }, g)), J({ f1: g, f2: g }), "drawn after the last ex-date (factors 1) but on TR: lowered too");
    // (3) a horizontal ray is named at the level its alert measures
    const hr = { id: "d7", type: "hray", t: E("2026-11-02"), price: 100, drawnOn: { iv: "1d", f1: 0.98, fd: "2026-11-06" } };
    a.eq(lineWords(hr, 2), "the horizontal ray at 98.00", "100 as traded, drawn at 98 under total return");
    a.eq(lineWords(hr, 2, 0.99), "the horizontal ray at 97.02", "a dividend since: 97.02");
    a.eq(rayLevel(hr, 0.99), linePriceAt(hr, E("2026-11-12"), us, null, 0.99), "= what it measures");
    a.eq(lineWords({ ...hr, drawnOn: undefined }, 2), "the horizontal ray at 100.00", "drawn as traded: its price");
    a.eq(lineAsDrawn({ type: "hray", drawnOn: { iv: "1d", fd: "2026-11-27" } }), "as drawn on D, total return", "fix round 1: drawn on TR after the latest ex-date (fd alone)");
    a.eq(lineAsDrawn({ type: "hray", drawnOn: { iv: "1d" } }), "as drawn on D");
    a.eq(condText({ kind: "line", value: 1, params: { drawing: "d7" } }, { lineName: () => lineWords(hr, 2) }), "Within 1% of the horizontal ray at 98.00");
    // the stored form
    a.eq(J(cleanDrawnOn({ iv: "5m", open: 14400, slots: 177, len: 54000, fd: "2026-11-27" })), J({ iv: "5m", open: 14400, slots: 177, len: 54000, fd: "2026-11-27" }));
    a.eq(J(cleanDrawnOn({ iv: "5m", open: 34200, slots: 78, len: 23400 })), J({ iv: "5m", open: 34200, slots: 78 }), "len = slots x 5m: none");
    for(const len of [0, 299, 86400, 1.5, "54000"]) a.eq("len" in cleanDrawnOn({ iv: "5m", open: 14400, slots: 177, len }), false, `len ${J(len)}`);
    for(const fd of ["2026-11-2", 20261127, "x", null]) a.eq("fd" in cleanDrawnOn({ iv: "1d", fd }), false, `fd ${J(fd)}`);
    a.eq(J(cleanDrawnOn({ iv: "60m", open: 14400, slots: 16, len: 54000, grid: [[14400, 6], [34200, 7], [57600, 3]] }).grid), J([[14400, 6], [34200, 7], [57600, 3]]), "fix round 1: the grid");
    for(const grid of [[[14400, 63]], [[14400, 63], [33000, 114]], [[14000, 63], [34200, 114]], [[14400, 63], [34200, 0]], [[14400, 63], [34200, 114.5]], [[14400, 63], [80000, 114]], "x", Array.from({ length: 9 }, (_, k) => [14400 + k * 3600, 1])])
      a.eq("grid" in cleanDrawnOn({ iv: "5m", open: 14400, slots: 177, grid }), false, `grid ${J(grid)}`);
  });

  t.test("final audit A1 fix round 2: a sloped line's alert climbs by the chart's bars between its anchors (drawnOn.n) where Yahoo leaves extended-hours bars out on some days only (AAPL's scattered pre-market), the clock only beyond them; each anchor of a total-return line gains its own dividends; 1m and 2m extended days run to the meta's end", a => {
    const H = (day, h) => E(day) + h * 3600, hm = x => new Date(x * 1000).toISOString().slice(11, 16);
    const grid = (day, h0, h1, step, miss = []) => { const out = []; for(let x = H(day, h0); x < H(day, h1); x += step) if(!miss.includes(hm(x))) out.push(x); return out; };
    const extS = { open: 4 * 3600, close: 20 * 3600 }, us = lineCalendar({ symbol: "AAPL", type: "EQUITY", tz: "America/New_York" }), opt = { cal: us, session: extS };
    // AAPL-shaped 5m bars with the extended hours (04:00-18:55), bars missing on some days only, as Yahoo's were on
    // 2026-11-16 to 11-27 (11-18 lacks 04:50, 05:40, 06:00, 06:10, 06:35 and 06:55), Friday's half day to 16:55
    const miss = { "2026-11-16": ["04:35", "05:05"], "2026-11-17": ["17:10"], "2026-11-18": ["04:50", "05:40", "06:00", "06:10", "06:35", "06:55"], "2026-11-19": ["05:40", "06:05"],
                   "2026-11-20": [], "2026-11-23": ["17:10", "17:25"], "2026-11-24": ["05:30", "18:10"], "2026-11-25": ["17:55"] };
    const AAPL = [...Object.entries(miss).flatMap(([d, m]) => grid(d, 4, 19, 300, m)), ...grid("2026-11-27", 4, 17, 300, ["05:40"])];
    const sh = dayShapeOf(AAPL, "5m", extS), iLast = AAPL.length - 1, tLast = AAPL[iLast];
    a.eq(sh.grid, undefined, "no gap every day has: no grid");
    const idx = t => anchorIndex(t, AAPL, "5m", opt);
    for(const [name, t1, p1, t2, p2] of [["ray B (11-18 04:45 -> 07:00)", H("2026-11-18", 4.75), 350.75, H("2026-11-18", 7), 351.055], ["ray A (11-19 05:30 -> 06:30)", H("2026-11-19", 5.5), 353.96, H("2026-11-19", 6.5), 354.12]]){
      const i1 = idx(t1), i2 = idx(t2), n = i2 - i1, slope = (p2 - p1) / n, chart = p1 + slope * (iLast - i1);
      const ray = { type: "ray", t1, p1, t2, p2, drawnOn: { iv: "5m", ...sh, n } };
      const off = d => (linePriceAt(d, tLast, us) - chart) / slope;           // in the chart's bars
      a.ok(Math.abs(off(ray)) <= 6, `${name}: ${n} bars between the anchors on the chart; the alert at the last bar ${off(ray).toFixed(1)} bars from the drawn line`);
      const bare = { ...ray, drawnOn: { iv: "5m", ...sh } };
      a.ok(Math.abs(off(bare)) >= 100, `without n the clock's slope: ${off(bare).toFixed(1)} bars off (the earlier finding: -269 / -174)`);
      a.near(linePriceAt(ray, t2, us), p2, 1e-9, "exact at the second anchor"); a.near(linePriceAt({ ...ray, type: "trend" }, t1, us), p1, 1e-9, "and at the first");
      const mid = (t1 + t2) / 2, c1 = linePriceAt(ray, mid, us);
      a.ok(c1 > Math.min(p1, p2) && c1 < Math.max(p1, p2), "between them, between their prices");
    }
    // a second anchor before the first (n < 0), the extended line before its first anchor; n of the other sign is ignored
    const back = { type: "extended", t1: H("2026-11-18", 7), p1: 351.055, t2: H("2026-11-18", 4.75), p2: 350.75, drawnOn: { iv: "5m", ...sh, n: -21 } };
    const fwd = { ...back, t1: back.t2, p1: back.p2, t2: back.t1, p2: back.p1, drawnOn: { ...back.drawnOn, n: 21 } };
    a.near(linePriceAt(back, tLast, us), linePriceAt(fwd, tLast, us), 1e-9, "the same line either way round");
    a.near(linePriceAt(back, H("2026-11-17", 12), us), linePriceAt(fwd, H("2026-11-17", 12), us), 1e-9, "also before both anchors");
    a.eq(linePriceAt({ ...fwd, drawnOn: { ...fwd.drawnOn, n: -21 } }, tLast, us), linePriceAt({ ...fwd, drawnOn: { iv: "5m", ...sh } }, tLast, us), "n of the wrong sign: the clock's");
    // a D line: n = the clock's trading days changes nothing
    const dray = { type: "ray", t1: E("2026-11-02"), p1: 100, t2: E("2026-11-06"), p2: 104, drawnOn: { iv: "1d", n: 4 } };
    a.eq(linePriceAt(dray, E("2026-11-23"), us), linePriceAt({ ...dray, drawnOn: { iv: "1d" } }, E("2026-11-23"), us), "D: the clock's 4 trading days, the same");
    a.eq(J(cleanDrawnOn({ iv: "5m", open: 14400, slots: 178, n: 10.5 })), J({ iv: "5m", open: 14400, slots: 178, n: 10.5 }), "stored");
    for(const n of [0, "10", true, 2e7, NaN]) a.eq("n" in cleanDrawnOn({ iv: "1d", n }), false, `n ${J(n)}`);
    // total return: each anchor its own gain (an anchor after the day the factors were read was placed past the last bar
    // then, with the last bar's factor: only the dividends gone ex after ITS day lower it)
    const bars = [{ time: "2026-11-02", af: 0.98 }, { time: "2026-11-05", af: 0.99 }, { time: "2026-11-06" }, { time: "2026-11-09" }];
    const tr = { type: "trend", t1: E("2026-10-20"), p1: 100, t2: E("2026-12-31"), p2: 110, drawnOn: { iv: "1d", fd: "2026-11-03" } };
    a.eq(J(lineGains(tr, bars)), J([0.98, 1]), "the first anchor the dividends since 11-03 (0.98), the second (still past the bars) none");
    a.eq(J(lineGains({ ...tr, t2: E("2026-11-05") }, bars)), J([0.98, 0.99]), "its day now on the bars: the dividends ex after it (11-05's factor)");
    a.eq(J(lineFactors(tr, [0.98, 1])), J({ f1: 0.98, f2: 1 }), "per anchor"); a.eq(J(lineFactors(tr, 0.98)), J({ f1: 0.98, f2: 0.98 }), "one for both, as before");
    a.eq(lineGains({ ...tr, drawnOn: { iv: "1d" } }, bars), null, "no fd: none"); a.eq(lineGains(tr, [{ time: "2026-11-04" }]), null, "bars after fd only: unknown");
    // sessionHours: Yahoo's 1m and 2m extended bars run to 19:59 / 19:58 (the meta's 20:00), 5m and longer end at 00:00 UTC
    const ny = E("2026-11-27") + 5 * 3600, at = h => ny + h * 3600;
    const meta = { gmtoffset: -18000, currentTradingPeriod: { pre: { start: at(4), end: at(9.5), gmtoffset: -18000 }, regular: { start: at(9.5), end: at(16), gmtoffset: -18000 }, post: { start: at(16), end: at(20), gmtoffset: -18000 } } };
    a.eq(J(["1m", "2m", "5m", "15m", "60m", null].map(iv => sessionHours(meta, true, iv).close / 3600)), J([20, 20, 19, 19, 19, 19]), "1m / 2m to 20:00, the rest to 19:00");
    const one1m = grid("2026-11-30", 4, 10, 60);
    a.eq(J(dayShapeOf(one1m, "1m", sessionHours(meta, true, "1m"))), J({ open: 14400, slots: 960 }), "a 1m chart of one day so far: widened to 20:00 (fix round 1's 900 was 30-37 bars short of Yahoo's 927-937)");
  });

  t.test("final audit A2: a sloped line whose anchors the alert's clock puts on one place (two bars in the clamped post-market tail of a day longer than the stored one, or that tail and the next pre-market open) climbs by drawnOn.n, not flat", a => {
    const H = (day, h) => E(day) + h * 3600, us = lineCalendar({ symbol: "AAPL", type: "EQUITY", tz: "America/New_York" });
    // AAPL 5m EXT as stored: the median day, 178 bars over 04:00-19:00; Tue 11-24 held 180 (04:00 ... 18:55), so its
    // 18:50 and 18:55 bars, and Wed's 04:00 open, share the clock's place 178 (a day's place is clamped at its slots)
    const x5 = { iv: "5m", open: 14400, slots: 178, len: 54000 };
    const ray = (h1, d1, h2, d2, on, type = "ray") => ({ type, t1: H(d1, h1), p1: 350, t2: H(d2, h2), p2: 351, drawnOn: { ...x5, ...on } });
    const wed10 = H("2026-11-25", 10), fri12 = H("2026-11-27", 12);
    // both anchors in the tail, one bar apart on the chart: from Wed 04:00 on, 72 bars to 10:00 (the chart: 350 + 74)
    const tail = ray(18 + 50 / 60, "2026-11-24", 18 + 55 / 60, "2026-11-24", { n: 1 });
    a.eq(linePriceAt(tail, wed10, us), 423, "climbs a dollar a bar (the chart's 424: 18:55 and 04:00 share a place, the clock's one bar)");
    a.ok(linePriceAt(tail, fri12, us) > 423, "and on");
    a.eq(linePriceAt(tail, tail.t2, us), 351, "at its second anchor");
    a.eq(linePriceAt({ ...tail, type: "trend" }, tail.t1, us), 351, "at its first the second's price: the clock has one place for both (a bar off, until the next bar)");
    // from the tail to the next pre-market open, one bar on the chart: exact
    const over = ray(18 + 55 / 60, "2026-11-24", 4, "2026-11-25", { n: 1 });
    a.eq(linePriceAt(over, wed10, us), 423, "73 bars from its first anchor, as the chart draws it");
    a.eq(linePriceAt(over, over.t2, us), 351);
    // the other way round (an extended line from its later anchor), and n of the wrong sign: the clock's flat line, as before
    const back = { ...over, type: "extended", t1: over.t2, p1: 351, t2: over.t1, p2: 350, drawnOn: { ...x5, n: -1 } };
    a.eq(linePriceAt(back, wed10, us), 423, "the same line either way round");
    a.eq(linePriceAt({ ...over, drawnOn: { ...x5, n: -1 } }, wed10, us), 351, "n of the wrong sign is ignored");
    a.eq(linePriceAt({ ...tail, drawnOn: x5 }, wed10, us), 351, "no n (a line saved before A1 fix round 2): the clock's one place, P2");
  });

  t.test("final audit A3: Yahoo's extended-hours day of 5m and longer ends at 00:00 UTC, an hour later in summer: a line's alert and the chart's projection count each day at its own season's length across the March and November changes (SPY 60m: 17 bars to 19:00 EDT, 16 to 18:00 EST, measured on this app's server)", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6;
    const us = lineCalendar({ symbol: "SPY", type: "ETF", tz: "America/New_York" }), noSeason = { ...us, utcEnd: undefined };
    const weekdays = (from, to) => { const out = []; for(let x = E(from); x <= E(to); x += 86400){ const w = new Date(x * 1000).getUTCDay(); if(w && w < 6) out.push(dateStr(x)); } return out; };
    const w60 = d => [4, 5, 6, 7, 8, 9, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16, 17, 18].map(h => H(d, h)), s60 = d => [...w60(d), H(d, 19)];
    const winter60 = { iv: "60m", open: 14400, slots: 16, len: 54000, grid: [[14400, 6], [34200, 7], [57600, 3]] };
    const summer60 = { iv: "60m", open: 14400, slots: 17, len: 57600, grid: [[14400, 6], [34200, 7], [57600, 4]] };
    // March 2027 (summer time from Sun 03-14): a line drawn on a winter chart, read after the change
    const MAR = [...weekdays("2027-03-08", "2027-03-12").flatMap(w60), ...weekdays("2027-03-15", "2027-03-22").flatMap(s60)];
    const ray = { type: "ray", t1: H("2027-03-08", 10.5), p1: 600, t2: H("2027-03-08", 11.5), p2: 601, drawnOn: winter60 };
    const chart = (times, d, t) => d.p1 + (times.indexOf(t) - times.indexOf(d.t1)) * (d.p2 - d.p1) / (times.indexOf(d.t2) - times.indexOf(d.t1));
    for(const t of [H("2027-03-12", 18), H("2027-03-15", 4), H("2027-03-15", 19), H("2027-03-19", 19), H("2027-03-22", 15.5)])
      a.eq(R6(linePriceAt(ray, t, us)), R6(chart(MAR, ray, t)), `a winter line in March = the chart at ${dateStr(t)} ${t % 86400 / 3600}h`);
    a.eq(R6(chart(MAR, ray, H("2027-03-22", 15.5)) - linePriceAt(ray, H("2027-03-22", 15.5), noSeason)), 5, "without the season: a bar short each summer day (5 by 03-22)");
    // November 2026 (winter time from Sun 11-01): a line drawn on a summer chart, read after the change
    const NOV = [...weekdays("2026-10-26", "2026-10-30").flatMap(s60), ...weekdays("2026-11-02", "2026-11-06").flatMap(w60)];
    const sray = { ...ray, t1: H("2026-10-26", 10.5), t2: H("2026-10-26", 11.5), drawnOn: summer60 };
    for(const t of [H("2026-10-30", 19), H("2026-11-02", 4), H("2026-11-02", 18), H("2026-11-06", 15.5)])
      a.eq(R6(linePriceAt(sray, t, us)), R6(chart(NOV, sray, t)), `a summer line in November = the chart at ${dateStr(t)} ${t % 86400 / 3600}h`);
    a.eq(R6(linePriceAt({ ...sray, drawnOn: winter60 }, H("2026-11-06", 15.5), us)), R6(chart(NOV, sray, H("2026-11-06", 15.5))), "the same line stored in winter's shape (re-measured since): the same");
    // 5m, SPY's gap (09:15-09:25 never trade): 177 bars to 18:55 in winter, 189 to 19:55 in summer
    const g5 = (d, end) => { const out = []; for(let x = H(d, 4); x < H(d, end); x += 300){ const m = (x % 86400) / 60; if(m < 555 || m >= 570) out.push(x); } return out; };
    const M5S = [...g5("2027-03-12", 19), ...weekdays("2027-03-15", "2027-03-16").flatMap(d => g5(d, 20))];
    const ray5 = { type: "ray", t1: H("2027-03-12", 10), p1: 600, t2: H("2027-03-12", 11), p2: 601, drawnOn: { iv: "5m", open: 14400, slots: 177, len: 54000, grid: [[14400, 63], [34200, 114]] } };
    for(const t of [H("2027-03-15", 19 + 55 / 60), H("2027-03-16", 4), H("2027-03-16", 19.5)])
      a.eq(R6(linePriceAt(ray5, t, us)), R6(chart(M5S, ray5, t)), `5m in March = the chart at ${dateStr(t)}`);
    // left alone: a 1m day (it runs to 20:00 in both seasons), a regular-hours day, a line drawn before (no measured day)
    for(const d of [{ ...ray, drawnOn: { iv: "1m", open: 14400, slots: 960, len: 57600 } }, { ...ray, drawnOn: { iv: "60m", open: 34200, slots: 7 } }, { ...ray, drawnOn: { iv: "60m" } }])
      a.eq(linePriceAt(d, H("2027-03-22", 15.5), us), linePriceAt(d, H("2027-03-22", 15.5), noSeason), J(d.drawnOn));
    // the chart's projection past winter's bars counts summer's days (bars loaded to Fri 03-12)
    const loaded = MAR.filter(x => x < H("2027-03-13", 0)), opt = { cal: us, holidays: "us", session: { open: 14400, close: 68400 } };
    for(const t of [H("2027-03-15", 4), H("2027-03-15", 19), H("2027-03-16", 4), H("2027-03-22", 15.5)]){
      a.eq(anchorIndex(t, loaded, "60m", opt), MAR.indexOf(t), `the projection to ${dateStr(t)} ${t % 86400 / 3600}h`);
      a.eq(indexTime(MAR.indexOf(t), loaded, "60m", opt), t, "and back");
    }
  });

  t.test("final audit A3 fix round 1: in the days after a US clock change a chart's extended-hours day is measured on one season's full days only (its count, end and grid one season's; fix round 2: the season most of the last 10 are in), so the alert of a line drawn on it and the chart's projection count the chart's bars (SPY 60m and 5m with EXT, the last 10 full days across 2026-11-01 and 2026-03-08)", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6, at = t => `${dateStr(t)} ${R6((t % 86400) / 3600)}h`;
    const us = lineCalendar({ symbol: "SPY", type: "ETF", tz: "America/New_York" }), opt = { cal: us, holidays: "us", session: { open: 14400, close: 68400 } };
    const summer = d => d >= "2026-03-08" && d < "2026-11-01";                 // trade dates of US summer time in 2026
    const weekdays = (from, to) => { const out = []; for(let x = E(from); x <= E(to); x += 86400){ const w = new Date(x * 1000).getUTCDay(); if(w && w < 6 && !isUsMarketHoliday(x)) out.push(dateStr(x)); } return out; };
    // as entry 9 measured: 60m 04:00-18:00 EST (16 bars), to 19:00 EDT (17); 5m to 18:55 / 19:55, SPY's 09:15-09:25 left out
    const w60 = d => [4, 5, 6, 7, 8, 9, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16, 17, 18].map(h => H(d, h)), d60 = d => summer(d) ? [...w60(d), H(d, 19)] : w60(d);
    const d5 = d => { const out = []; for(let x = H(d, 4); x < H(d, summer(d) ? 20 : 19); x += 300){ const m = (x % 86400) / 60; if(m < 555 || m >= 570) out.push(x); } return out; };
    const chartAt = (times, d, t) => d.p1 + (times.indexOf(t) - times.indexOf(d.t1)) * (d.p2 - d.p1) / (times.indexOf(d.t2) - times.indexOf(d.t1));
    // fix round 2: the season measured is the one most of the last 10 full days are in (a tie: the latest one's), no
    // longer the latest full day's: `hot` (true: summer) says which
    const cases = [["60m", d60, "2026-10-01", "2026-11-12", "2026-11-25", false],    // 8 winter full days and 2 summer ones: 16 bars ending 20:00 before
                   ["60m", d60, "2026-10-01", "2026-11-10", "2026-11-25", false],    // 6 and 4
                   ["5m", d5, "2026-10-19", "2026-11-11", "2026-11-20", false],      // 7 and 3: 177 ending 20:00 before
                   ["60m", d60, "2026-02-02", "2026-03-10", "2026-03-27", false],    // 1 summer full day and 9 winter ones (fix round 2: winter's)
                   ["60m", d60, "2026-02-02", "2026-03-12", "2026-03-27", false],    // 3 and 7 (fix round 2: winter's)
                   ["5m", d5, "2026-02-16", "2026-03-12", "2026-03-20", false],      // 3 and 7 (fix round 2: winter's)
                   ["60m", d60, "2026-02-02", "2026-03-16", "2026-03-27", true],     // fix round 2: 5 and 5, the latest's: summer's
                   ["5m", d5, "2026-02-16", "2026-03-17", "2026-03-24", true]];      // fix round 2: 6 and 4
    for(const [iv, dayOf, from, to, until, hot] of cases){
      const days = weekdays(from, to), loaded = days.flatMap(dayOf), chart = weekdays(from, until).flatMap(dayOf), name = `${iv} to ${to}`;
      const own = days.slice(0, -1).filter(d => summer(d) === hot);
      const sh = dayShapeOf(loaded, iv, null, us);
      a.eq(sh.open + sh.len, hot ? 72000 : 68400, `${name}: the day ends where the measured season ends it`);
      a.eq(sh.slots, dayOf(own[own.length - 1]).length, `${name}: that season's count`);
      a.eq(shapeDays(loaded, iv, null, us), Math.min(10, own.length), `${name}: measured on that season's full days only`);
      // a ray drawn on the first loaded day (the other season) and read on the loaded bars and past them
      const ray = { type: "ray", t1: H(days[0], 10.5), p1: 600, t2: H(days[0], 11.5), p2: 601, drawnOn: { iv, ...sh } };
      const n = loaded.length, ts = [loaded[n - 1], chart[n], chart[n + 3 * chart.length >> 2] ?? chart[chart.length - 1], chart[chart.length - 1]];
      for(const t of ts) a.eq(R6(linePriceAt(ray, t, us)), R6(chartAt(chart, ray, t)), `${name}: the alert = the chart at ${at(t)}`);
      for(const t of ts.slice(1)){
        a.eq(anchorIndex(t, loaded, iv, opt), chart.indexOf(t), `${name}: the projection to ${at(t)}`);
        a.eq(indexTime(chart.indexOf(t), loaded, iv, opt), t, `${name}: and back from ${at(t)}`);
      }
    }
    // the finding's case: 16 bars after Thu 11-12 18:00 is Fri 18:00 (it was Mon 11-16 04:00)
    const nov = weekdays("2026-10-01", "2026-11-12").flatMap(d60);
    a.eq(indexTime(nov.length - 1 + 16, nov, "60m", opt), H("2026-11-13", 18), "16 bars past Thu 11-12 18:00");
    // left alone: no calendar (the last 10 full days, as before), a regular-hours day (its days are the same in both
    // seasons: all 10 measured), a 1m day (to 20:00 in both seasons)
    a.eq(shapeDays(nov, "60m", opt.session), 10, "no calendar (the same bars and hours as the projection just measured: kept apart)");
    const reg = weekdays("2026-10-01", "2026-11-12").flatMap(d => [9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5].map(h => H(d, h)));
    a.eq(J([shapeDays(reg, "60m", null, us), dayShapeOf(reg, "60m", null, us)]), J([10, { open: 34200, slots: 7 }]), "regular hours");
    const m1 = ["2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03"].flatMap(d => { const out = []; for(let x = H(d, 4); x < H(d, 20); x += 60) out.push(x); return out; });
    a.eq(shapeDays(m1, "1m", null, us), 3, "1m: every full day");
  });

  t.test("final audit A3 fix round 2: Yahoo leaves the first trading day after a US clock change short (Mon 2026-11-02 and 2025-11-03: no 09:00 1h bar, SPY's 5m without 08:30-09:10; Mon 2025-03-10: the 1h day from 05:00), so a chart cut on the next days measures its extended-hours day on the season most of its last 10 full days are in (the old one's then), and the alert of a line drawn there and the chart's projection count the chart's bars", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6, at = t => `${dateStr(t)} ${R6((t % 86400) / 3600)}h`;
    const us = lineCalendar({ symbol: "SPY", type: "ETF", tz: "America/New_York" }), opt = { cal: us, holidays: "us", session: { open: 14400, close: 68400 } };
    const summer = d => (d >= "2025-03-09" && d < "2025-11-02") || (d >= "2026-03-08" && d < "2026-11-01");
    const weekdays = (from, to) => { const out = []; for(let x = E(from); x <= E(to); x += 86400){ const w = new Date(x * 1000).getUTCDay(); if(w && w < 6 && !isUsMarketHoliday(x)) out.push(dateStr(x)); } return out; };
    // SPY's EXT bars as Yahoo answered them on 2026-11-29: 60m 04:00-18:00 EST, to 19:00 EDT; 5m to 18:55 / 19:55
    // without 09:15-09:25; the change's Monday as Yahoo left it
    const gone60 = { "2026-11-02": 9, "2025-11-03": 9, "2025-03-10": 4 };
    const d60 = d => [4, 5, 6, 7, 8, 9, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16, 17, 18, ...(summer(d) ? [19] : [])].filter(h => h !== gone60[d]).map(h => H(d, h));
    const d5 = d => { const out = []; for(let x = H(d, 4); x < H(d, summer(d) ? 20 : 19); x += 300){ const m = (x % 86400) / 60; if((m < 555 || m >= 570) && !(d === "2026-11-02" && m >= 510 && m < 555)) out.push(x); } return out; };
    a.eq(J([d60("2026-11-02").length, d60("2025-03-10").length, at(d60("2025-03-10")[0]), d5("2026-11-02").length, d5("2026-11-03").length, d5("2026-10-30").length]),
         J([15, 16, "2025-03-10 5h", 168, 177, 189]), "the fixture: Yahoo's counts");
    const chartAt = (times, d, t) => d.p1 + (times.indexOf(t) - times.indexOf(d.t1)) * (d.p2 - d.p1) / (times.indexOf(d.t2) - times.indexOf(d.t1));
    const s60 = { open: 14400, slots: 17, len: 57600, grid: [[14400, 6], [34200, 7], [57600, 4]] }, w60 = { open: 14400, slots: 16, len: 54000, grid: [[14400, 6], [34200, 7], [57600, 3]] };
    const s5 = { open: 14400, slots: 189, len: 57600, grid: [[14400, 63], [34200, 126]] };
    // [interval, its days, the first loaded day, the chart's day (its bars to 12:00), the chart's later bars to, the day measured, its full days]
    const cases = [["60m", d60, "2026-10-01", "2026-11-03", "2026-11-25", s60, 10],    // fix round 1: 15 bars from that Monday alone
                   ["60m", d60, "2026-10-01", "2026-11-04", "2026-11-25", s60, 10],    // 2 winter full days of 10
                   ["5m", d5, "2026-10-19", "2026-11-03", "2026-11-20", s5, 10],       // fix round 1: 168 from that Monday alone
                   ["60m", d60, "2025-10-01", "2025-11-04", "2025-11-26", s60, 10],
                   ["60m", d60, "2025-02-03", "2025-03-11", "2025-03-28", w60, 10],    // fix round 1: 16 from 05:00 (no line refreshed then)
                   ["60m", d60, "2025-02-03", "2025-03-12", "2025-03-28", w60, 10],
                   ["60m", d60, "2026-10-01", "2026-11-09", "2026-11-25", w60, 5]];    // 5 and 5: the latest's season, that Monday one of five
    for(const [iv, dayOf, from, cut, until, want, full] of cases){
      const loaded = weekdays(from, cut).flatMap(dayOf).filter(t => t <= H(cut, 12)), chart = weekdays(from, until).flatMap(dayOf), name = `${iv} cut ${cut}`;
      const sh = dayShapeOf(loaded, iv, null, us);
      a.eq(J(sh), J(want), `${name}: the day measured`);
      a.eq(shapeDays(loaded, iv, null, us), full, `${name}: on that season's full days`);
      // a ray drawn on the chart's day, read on the loaded bars and past them a week or more on
      const h1 = iv === "60m" ? 10.5 : 10, ray = { type: "ray", t1: H(cut, h1), p1: 600, t2: H(cut, h1 + 1), p2: 601, drawnOn: { iv, ...sh } };
      const n = loaded.length, ts = [loaded[n - 1], chart[n], chart[(n + chart.length) >> 1], chart[chart.length - 1]];
      for(const t of ts) a.eq(R6(linePriceAt(ray, t, us)), R6(chartAt(chart, ray, t)), `${name}: the alert = the chart at ${at(t)}`);
      for(const t of ts.slice(1)){
        a.eq(anchorIndex(t, loaded, iv, opt), chart.indexOf(t), `${name}: the projection to ${at(t)}`);
        a.eq(indexTime(chart.indexOf(t), loaded, iv, opt), t, `${name}: and back from ${at(t)}`);
      }
    }
    // a tie of fewer than two days each goes to the old season (the new one's day is that short Monday); of two each to
    // the latest's (its median and grid hold the full day)
    const one = ["2026-10-30", "2026-11-02", "2026-11-03"].flatMap(d60), two = ["2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03", "2026-11-04"].flatMap(d60);
    a.eq(J([dayShapeOf(one, "60m", null, us), shapeDays(one, "60m", null, us)]), J([s60, 1]), "one full day of each: the summer Friday's");
    a.eq(J([dayShapeOf(two, "60m", null, us), shapeDays(two, "60m", null, us)]), J([w60, 2]), "two of each: winter's, 16 bars with the 09:00 one");
    a.eq(J(dayShapeOf(["2026-11-02", "2026-11-03"].flatMap(d60), "60m", null, us)), J({ open: 14400, slots: 15, grid: [[14400, 5], [34200, 7], [57600, 3]] }), "that Monday the only full day: its own (nothing else to measure)");
  });

  t.test("final audit A3: an American future's half day as Yahoo's bars show it (CL=F, GC=F, ES=F, NQ=F: 09:30 to the bar stamped 13:00 New York on the US exchanges' early closes, the evening session before it unless the day before was a holiday; none after a holiday): the alert's clock and the chart's projection", a => {
    const H = (day, h) => E(day) + h * 3600, R6 = v => Math.round(v * 1e6) / 1e6;
    const cl = lineCalendar({ symbol: "CL=F", type: "FUTURE", tz: "America/New_York" }), old = { ...cl, half: undefined };
    const chart = (times, d, t) => d.p1 + (times.indexOf(t) - times.indexOf(d.t1)) * (d.p2 - d.p1) / (times.indexOf(d.t2) - times.indexOf(d.t1));
    const day60 = (d, eve = true) => [...(eve ? [18, 19, 20, 21, 22, 23].map(h => H(d, h - 24)) : []), ...Array.from({ length: 17 }, (_, h) => H(d, h))];
    // Christmas Eve 2026 (Thu): Wed 18:00-23:00, then 09:30, 10:30, 11:30, 12:30 and 13:00; Christmas (Fri) none; Monday from Sunday 18:00
    const XM = [...["2026-12-21", "2026-12-22", "2026-12-23"].flatMap(d => day60(d)), ...[18, 19, 20, 21, 22, 23].map(h => H("2026-12-23", h)),
                ...[9.5, 10.5, 11.5, 12.5, 13].map(h => H("2026-12-24", h)), ...day60("2026-12-28")];
    const ray = { type: "ray", t1: H("2026-12-22", 10), p1: 60, t2: H("2026-12-22", 11), p2: 61, drawnOn: { iv: "60m" } };
    for(const t of [H("2026-12-23", 20), H("2026-12-24", 9.5), H("2026-12-24", 12.5), H("2026-12-24", 13), H("2026-12-27", 18), H("2026-12-28", 10)])
      a.eq(R6(linePriceAt(ray, t, cl)), R6(chart(XM, ray, t)), `= the 1h chart at ${new Date(t * 1000).toISOString().slice(5, 16)}`);
    a.eq(R6(linePriceAt(ray, H("2026-12-24", 15), cl)), R6(chart(XM, ray, H("2026-12-24", 13)) + 1), "after 13:00: the half day's end (the 13:00 bar's)");
    a.eq(R6(chart(XM, ray, H("2026-12-28", 10)) - linePriceAt(ray, H("2026-12-28", 10), old)), -12, "the old clock ran Thursday as a whole trade date (23 bars, to 16:00): 12 bars ahead");
    // the day after Thanksgiving 2026 (Fri 11-27): no evening session (Thanksgiving), 43 5m bars 09:30-13:00, then Sunday 18:00
    const F5 = Array.from({ length: 43 }, (_, i) => H("2026-11-27", 9.5) + i * 300);
    const r5 = { type: "ray", t1: F5[0], p1: 80, t2: F5[1], p2: 81, drawnOn: { iv: "5m" } };
    a.eq(J([linePriceAt(r5, H("2026-11-27", 13), cl), linePriceAt(r5, H("2026-11-27", 14.75), cl), linePriceAt(r5, H("2026-11-29", 18), cl), linePriceAt(r5, H("2026-11-29", 18 + 1 / 12), cl)]),
         J([122, 123, 123, 124]), "13:00 is its 43rd bar; then Sunday 18:00, Monday's first");
    // Monday 11-30 after a normal weekend keeps its Sunday evening; the Tuesday after Labor Day loses Monday evening's
    const lab = { type: "ray", t1: H("2026-09-04", 10), p1: 70, t2: H("2026-09-04", 11), p2: 71, drawnOn: { iv: "60m" } };
    a.eq(linePriceAt(lab, H("2026-09-08", 10), cl), 70 + 7 + 0 + 10, "Fri 10:00 to 17:00 (7), Labor Day none, Tuesday from 00:00 (10)");
    a.eq(linePriceAt(lab, H("2026-09-08", 10), old) - linePriceAt(lab, H("2026-09-08", 10), cl), 6, "the old clock counted Monday evening's 6 bars");
    a.eq(linePriceAt(lab, H("2026-09-09", 10), cl), 70 + 7 + 0 + 17 + 16, "and Wednesday: Tuesday's 17 bars, then Wednesday from Tuesday 18:00 (16)");
    // the chart's projection: one bar past the half day's 13:00 is Sunday 18:00 (it was 14:00 on 1h / 13:05 on 5m)
    const opt = { cal: cl, rollWeekend: true };
    a.eq(indexTime(F5.length, F5, "5m", opt), H("2026-11-29", 18), "5m: Sunday 18:00");
    a.eq(indexTime(F5.length, F5, "5m", { ...opt, cal: old }), H("2026-11-27", 13 + 1 / 12), "(the old clock: 13:05)");
    a.eq(anchorIndex(H("2026-11-29", 18), F5, "5m", opt), F5.length, "and back");
    const XL = XM.filter(x => x <= H("2026-12-24", 13));
    a.eq(indexTime(XL.length, XL, "60m", opt), H("2026-12-27", 18), "1h, Christmas Eve: Sunday 18:00 (it was 14:00)");
    a.eq(anchorIndex(H("2026-12-28", 10), XL, "60m", opt), XM.indexOf(H("2026-12-28", 10)), "Monday 10:00 = the chart's");
    // projected onto the half day from Wednesday's bars: its evening session, then 09:30 (not 00:00)
    const XW = XM.filter(x => x <= H("2026-12-23", 16));
    for(const t of [H("2026-12-23", 18), H("2026-12-24", 9.5), H("2026-12-24", 12.5), H("2026-12-24", 13)])
      a.eq(indexTime(XM.indexOf(t), XW, "60m", opt), t, `the projection onto Christmas Eve: ${new Date(t * 1000).toISOString().slice(5, 16)}`);
    // the half days are the US exchanges' early closes (July 3 2025 too, as Yahoo's bars show); GC=F and ES=F (Chicago) alike
    a.eq(J(lineCalendar({ symbol: "ES=F", type: "FUTURE", tz: "America/Chicago" }).half), J({ from: 30600, last: 43200 }), "Chicago: 08:30-12:00");
    a.eq(J(lineCalendar({ symbol: "GC=F" }).half), J({ from: 34200, last: 46800 }));
    a.eq(lineCalendar({ symbol: "EURUSD=X" }).half, undefined, "FX: none");
    a.ok(usEarlyCloses(2025).has(E("2025-07-03")) && usEarlyCloses(2026).has(E("2026-11-27")) && usEarlyCloses(2026).has(E("2026-12-24")));
  });
}
