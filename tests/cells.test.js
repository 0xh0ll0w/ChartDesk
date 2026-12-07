/* Item 39 (part 2 of 2): multi-chart layouts, the pure parts (js/cells-model.js) and the document's side of them
   (js/userdata.js: a cell's spec <-> its model, the layout on screen in doc.view.layout, the saved layouts as merge
   units of their own), and the state facade that makes `state` the active chart's model (js/state.js). No clock: every
   time here is a fixed bar time. */
import { LAYOUT_KINDS, CELL_IDS, normKind, cellCount, SYNC_KEYS, SYNC_DEFAULTS, normSync, cleanCellSpec, cleanLayoutState,
         cleanSavedLayouts, saveLayout, removeLayout, nextLayoutId, MULTI_TF, reshape, barSeconds, barIndexAt, syncedRange,
         ivSeconds, layoutImagePlan, cellLabel, LAYOUT_NAME_MAX, SAVED_MAX, syncBasis, isIntradayIv, dayAt, srcEnd } from "../js/cells-model.js";
import { periodEnds } from "../js/extended.js";
import { normalizeDoc, defaultDoc, cellSpecOf, cellFieldsOf, unitsOf, reconcile, writeStateToDoc, stateFromDoc } from "../js/userdata.js";
import { state, pageModel, createChartModel, setChartFocus, focusModel, CHART_KEYS, PAGE_KEYS } from "../js/state.js";

const spec = (symbol, interval = "1d", extra = {}) => ({ view: { symbol, interval, range: "1y", ...extra }, indicators: [] });
const DAY = 86400;
/* bar times as a chart has them: daily "YYYY-MM-DD" strings, intraday numbers (exchange-local seconds) */
const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 10, from + i)).toISOString().slice(0, 10));
const mins = (startSec, n, step) => Array.from({ length: n }, (_, i) => startSec + i * step);

export default function(t){
  t.test("item 39 part 2: the five arrangements, their cell counts, the cell ids; anything else is one chart", a => {
    a.eq(LAYOUT_KINDS.map(k => `${k.id}:${k.cells}`).join(), "1:1,2h:2,2v:2,3:3,4:4");
    a.eq(CELL_IDS.join(), "main,c2,c3,c4", "the page's chart is the first cell");
    for(const bad of [null, "5", "", 4, undefined]) a.eq(normKind(bad), "1", String(bad));
    a.eq(cellCount("3"), 3); a.eq(cellCount("nope"), 1);
  });

  t.test("item 39 part 2: the sync switches: five booleans, a missing or wrong one at its default (crosshair and drawings on, the rest off)", a => {
    a.eq(SYNC_KEYS.join(), "symbol,interval,crosshair,time,drawings");
    a.eq(JSON.stringify(normSync(null)), JSON.stringify(SYNC_DEFAULTS));
    a.eq(JSON.stringify(SYNC_DEFAULTS), JSON.stringify({ symbol: false, interval: false, crosshair: true, time: false, drawings: true }));
    const s = normSync({ symbol: true, interval: "yes", time: 1, extra: true });
    a.eq(JSON.stringify(s), JSON.stringify({ symbol: true, interval: false, crosshair: true, time: false, drawings: true }), "only real booleans count");
    a.eq(MULTI_TF.kind, "4"); a.eq(MULTI_TF.intervals.join(), "1wk,1d,60m,5m"); a.ok(MULTI_TF.sync.symbol && !MULTI_TF.sync.interval, "symbol sync on");
  });

  t.test("item 39 part 2: a cell's spec keeps the view's chart fields only; the layout on screen is cleaned to its arrangement", a => {
    a.eq(cleanCellSpec(null), null); a.eq(cleanCellSpec({ view: { interval: "1d" } }), null, "no symbol"); a.eq(cleanCellSpec({ view: { symbol: "  " } }), null);
    const c = cleanCellSpec({ view: { symbol: "AAPL", interval: "5m", sidebarWidth: 300, layout: { kind: "4" }, paneHeights: { rsi: 90 } }, indicators: [{ id: "vol" }, 7] });
    a.eq(Object.keys(c.view).sort().join(), "interval,paneHeights,symbol", "the page's fields and a nested layout are not a cell's");
    a.eq(c.indicators.length, 1, "entries that are objects");
    const L = cleanLayoutState({ kind: "2h", sync: { symbol: true }, active: 5, cells: [spec("QQQ"), spec("IWM"), { view: {} }], from: "l3" });
    a.eq(L.kind, "2h"); a.eq(L.cells.length, 1, "2 charts: one cell after the page's"); a.eq(L.cells[0].view.symbol, "QQQ");
    a.eq(L.active, 0, "an index past the cells"); a.eq(L.sync.symbol, true); a.eq(L.from, "l3");
    const L4 = cleanLayoutState({ kind: "4", cells: [spec("A"), null, spec("B")], active: 2 });
    a.eq(L4.cells.map(x => x.view.symbol).join(), "A,B", "a bad spec is dropped"); a.eq(L4.active, 2);
    a.eq(JSON.stringify(cleanLayoutState(undefined)), JSON.stringify({ kind: "1", sync: SYNC_DEFAULTS, active: 0, cells: [], from: null }));
  });

  t.test("final audit A4 fix round 2: the layout on screen keeps the synced choices its cells could not take (`unmet`): one per cell shown, the symbol and / or interval kinds in their order, the choice's view and each kind's reason; anything else dropped, and none: no field (the document unchanged)", a => {
    const u = (cell, by, view, why) => ({ cell, by, view, why });
    const v = (symbol, interval = "60m", range = "3mo", prepost) => ({ symbol, interval, range, ...(prepost === undefined ? {} : { prepost }) });
    const L = cleanLayoutState({ kind: "3", sync: { symbol: true, interval: true }, cells: [spec("LYA"), spec("LYB")], unmet: [
      u(1, ["interval", "symbol", "symbol", "time"], v(" LYR ", "5m", "5d", true), { interval: "  Yahoo said no  ", symbol: 7, time: "x" }),
      u(1, ["symbol"], v("DUP")),                                         // a second one for cell 1
      u(3, ["symbol"], v("PAST")),                                        // no such cell (3 shown: 0..2)
      u(0, [], v("NOKIND")), u(0, ["symbol"], v("")), u(0, ["symbol"], v("X", "2h")), u(0, ["symbol"], v("X", "constructor")),
      u(0, ["symbol"], v("X", "1d", "1 year")), u(0, ["symbol"], { symbol: "X".repeat(41), interval: "1d", range: "1y" }), u(1.5, ["symbol"], v("X")),
      u(2, ["symbol"], v("LYS", "1d", "1y"), { symbol: "Z".repeat(400) }),
    ] });
    a.eq(JSON.stringify(L.unmet), JSON.stringify([
      { cell: 1, by: ["interval", "symbol"], view: { symbol: "LYR", interval: "5m", range: "5d", prepost: true }, why: { interval: "Yahoo said no" } },
      { cell: 2, by: ["symbol"], view: { symbol: "LYS", interval: "1d", range: "1y", prepost: false }, why: { symbol: "Z".repeat(300) } } ]));
    a.ok(!("unmet" in cleanLayoutState({ kind: "2h", cells: [spec("A")], unmet: [u(5, ["symbol"], v("X"))] })), "none left: no field");
    a.ok(!("unmet" in cleanLayoutState({ kind: "2h", cells: [spec("A")], unmet: "nope" })));
    // the document's normalisation keeps it (a reload reads it back)
    const d = normalizeDoc({ view: { symbol: "LYR", layout: { kind: "2h", sync: { symbol: true }, cells: [spec("LYA", "60m")], unmet: [u(1, ["symbol"], v("LYR"), { symbol: "Yahoo Finance answered with an error (HTTP 502)" })] } } });
    a.eq(JSON.stringify(d.view.layout.unmet), JSON.stringify([{ cell: 1, by: ["symbol"], view: { symbol: "LYR", interval: "60m", range: "3mo", prepost: false }, why: { symbol: "Yahoo Finance answered with an error (HTTP 502)" } }]));
  });

  t.test("item 39 part 2: saved layouts: named (trimmed, 40 characters), a name saved again replaces it with its id, built-in names refused, ids unique, the menu's order", a => {
    const rec = (kind, ...syms) => ({ kind, sync: { symbol: true }, cells: syms.map(s => spec(s)) });
    let r = saveLayout([], "  Morning   scan ", rec("2h", "SPY", "QQQ"));
    a.ok(r.ok); a.eq(r.layout.name, "Morning scan"); a.eq(r.layout.id, "l1"); a.eq(r.layout.cells.length, 2); a.eq(r.replaced, false);
    let list = r.list;
    r = saveLayout(list, "crypto", rec("4", "BTC-USD", "ETH-USD", "SOL-USD", "BTC-USD", "extra")); list = r.list;
    a.eq(r.layout.cells.length, 4, "at most the arrangement's cells"); a.eq(list.map(x => x.name).join(), "crypto,Morning scan", "by name");
    r = saveLayout(list, "MORNING SCAN", rec("1", "DIA")); list = r.list;
    a.ok(r.replaced); a.eq(r.layout.id, "l1", "the same id"); a.eq(list.length, 2); a.eq(list.find(x => x.id === "l1").kind, "1");
    a.eq(saveLayout(list, "   ", rec("1", "A")).ok, false, "no name");
    a.ok(/built-in/.test(saveLayout(list, "multi-timeframe", rec("1", "A")).why), "the shipped layout's name");
    a.eq(saveLayout(list, "x", { kind: "1", cells: [] }).ok, false, "no cell");
    a.eq(saveLayout([], "y".repeat(80), rec("1", "A")).layout.name.length, LAYOUT_NAME_MAX);
    a.eq(nextLayoutId([{ id: "l1" }, { id: "l3" }]), "l2");
    a.eq(removeLayout(list, "l1").map(x => x.id).join(), "l2");
    const many = Array.from({ length: SAVED_MAX }, (_, i) => ({ id: "l" + (i + 1), name: "n" + String(i).padStart(2, "0"), kind: "1", cells: [spec("A")] }));
    a.ok(/delete one/.test(saveLayout(many, "new one", rec("1", "B")).why), "full");
    a.ok(saveLayout(many, "N00", rec("1", "B")).ok, "a name already there can still be replaced");
    const clean = cleanSavedLayouts([{ id: "l1", name: "a", cells: [spec("A")] }, { id: "l1", name: "b", cells: [spec("B")] }, { id: "builtin:mtf", name: "x", cells: [spec("C")] },
                                    { id: "l2", name: "", cells: [spec("D")] }, { id: "l3", name: "c", cells: [] }, "junk"]);
    a.eq(clean.map(x => x.id + ":" + x.name).join(), "l1:a", "a repeated id, a built-in id, no name, no cell: dropped");
  });

  t.test("item 39 part 2: fewer cells: the first ones stay, the active one never goes (its chart takes the last kept cell's place)", a => {
    a.eq(JSON.stringify(reshape(4, 1, 2)), JSON.stringify({ keep: 1, move: { from: 2, to: 0 }, active: 0 }));
    a.eq(JSON.stringify(reshape(4, 2, 1)), JSON.stringify({ keep: 2, move: null, active: 1 }));
    a.eq(JSON.stringify(reshape(3, 2, 2)), JSON.stringify({ keep: 2, move: { from: 2, to: 1 }, active: 1 }));
    a.eq(JSON.stringify(reshape(1, 4, 0)), JSON.stringify({ keep: 1, move: null, active: 0 }), "more cells: all stay");
    a.eq(reshape(2, 1, 9).active, 0, "a wrong active index is the first");
  });

  t.test("item 39 part 2: bar times on one line: a daily bar is its midnight, an intraday bar its own number", a => {
    a.eq(barSeconds("2026-11-27"), Date.UTC(2026, 10, 27) / 1000);
    a.eq(barSeconds(1795000000), 1795000000);
    a.eq(barSeconds({ year: 2026, month: 11, day: 27 }), Date.UTC(2026, 10, 27) / 1000);
    a.ok(Number.isNaN(barSeconds("27/11/2026")) && Number.isNaN(barSeconds(null)) && Number.isNaN(barSeconds(Infinity)));
    a.eq(ivSeconds("60m"), 3600); a.eq(ivSeconds("1wk"), 7 * DAY); a.eq(ivSeconds("??"), 0);
  });

  t.test("item 39 part 2: the crosshair's bar in another cell: the bar holding the moment on a coarser interval, the first bar inside it on a finer one", a => {
    const d = days(23, 5).map(barSeconds);                                       // Mon 23 .. Fri 27 Nov
    const open = Date.UTC(2026, 10, 24) / 1000 + 9.5 * 3600;                     // Tue 09:30 exchange time
    const m5 = mins(open, 78, 300);                                              // Tuesday's 5-minute bars
    a.eq(barIndexAt(d, open + 3 * 3600), 1, "a 5-minute bar on Tuesday: the daily chart's Tuesday");
    a.eq(barIndexAt(d, d[2]), 2, "the same moment: that bar");
    a.eq(barIndexAt(d, d[0] - 60), -1, "before the first bar: none");
    a.eq(barIndexAt(m5, d[1], { finer: true, span: DAY }), 0, "the daily Tuesday on 5-minute bars: its first bar");
    a.eq(barIndexAt(m5, d[2], { finer: true, span: DAY }), -1, "Wednesday: no 5-minute bar inside it");
    a.eq(barIndexAt(m5, d[0], { finer: true, span: DAY }), -1, "Monday: none either (the bars start on Tuesday)");
    a.eq(barIndexAt(m5, open + 302), 1, "the same interval: the bar holding it");
    a.eq(barIndexAt([], 5), -1); a.eq(barIndexAt(m5, NaN), -1);
  });

  t.test("item 39 part 2: time-range sync: the same dates on the same interval; another interval keeps its width and ends at the same moment, with the same space after the last bar", a => {
    const dA = days(1, 20).map(barSeconds), dB = days(3, 20).map(barSeconds);      // B starts two days later
    // the same interval: both edges by date
    let r = syncedRange({ secs: dA, range: { from: 4.5, to: 10.25 }, iv: "1d" }, { secs: dB, range: { from: 0, to: 19 }, iv: "1d" });
    a.near(r.from, 2.5, 1e-9, "Nov 5 is B's bar 2"); a.near(r.to, 8.25, 1e-9);
    // past the last bar: the same space after the target's last bar
    r = syncedRange({ secs: dA, range: { from: 10, to: 22 }, iv: "1d" }, { secs: dB, range: { from: 5, to: 15 }, iv: "1d" });
    a.near(r.to, 19 + 3, 1e-9, "3 bars of space"); a.near(r.from, 8, 1e-9, "Nov 11 is B's bar 8");
    // another interval: the target keeps its 30-bar width, its right edge at the source's
    const open = Date.UTC(2026, 10, 12) / 1000 + 9.5 * 3600, m5 = mins(open, 60, 300);
    r = syncedRange({ secs: m5, range: { from: 10, to: 40 }, iv: "5m" }, { secs: dA, range: { from: 0, to: 15 }, iv: "1d" });
    a.eq(r.to, 11, "the daily bar of Nov 12"); a.eq(r.from, -4, "15 bars wide");
    // fix round 2: a finer target ends where the source's edge bar ends (it ended at that day's FIRST 5-minute bar, the
    // session the daily chart shows off screen), with the source's fraction past that bar's centre
    r = syncedRange({ secs: dA, range: { from: 5, to: 11 }, iv: "1d" }, { secs: m5, range: { from: 20, to: 50 }, iv: "5m" });
    a.eq(r.to, 59, "Nov 12 on 5-minute bars: its last bar (the whole session in view)"); a.eq(r.from, 29, "30 bars wide");
    r = syncedRange({ secs: dA, range: { from: 5, to: 11.3 }, iv: "1d" }, { secs: m5, range: { from: 20, to: 50 }, iv: "5m" });
    a.near(r.to, 59.3, 1e-9, "0.3 of a bar past it, as the daily chart"); a.near(r.from, 29.3, 1e-9);
    const wk = ["2026-11-02", "2026-11-09", "2026-11-16"].map(barSeconds);
    const wd = days(2, 19).filter(d => ![0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay())).map(barSeconds);   // Mon 2 .. Fri 20, 15 bars
    a.eq(syncedRange({ secs: wk, range: { from: -2, to: 1 }, iv: "1wk" }, { secs: wd, range: { from: 0, to: 6 }, iv: "1d" }).to, 9,
         "the week of Nov 9 on daily bars: its Friday (Nov 13), not its Monday");
    a.eq(syncedRange({ secs: wk, range: { from: -1, to: 2 }, iv: "1wk" }, { secs: wd, range: { from: 0, to: 6 }, iv: "1d" }).to, 14,
         "the last week: its span (Friday Nov 20)");
    const fri = mins(Date.UTC(2026, 10, 13) / 1000 + 9.5 * 3600, 78, 300);          // Fri Nov 13's session only
    a.eq(syncedRange({ secs: dA, range: { from: 8, to: 13 }, iv: "1d" }, { secs: fri, range: { from: 0, to: 40 }, iv: "5m" }).to, 77,
         "Saturday Nov 14 (a 24/7 daily chart) on a weekday 5-minute chart: Friday's last bar, not nothing");
    a.eq(syncedRange({ secs: dA, range: { from: 0, to: 3 }, iv: "1d" }, { secs: m5, range: null, iv: "5m" }), null, "Nov 4: no 5-minute bar by then");
    a.eq(barIndexAt(m5, dA[11], { finer: true, span: DAY }), 0, "(the crosshair keeps the first bar inside: Nov 12 09:30)");
    a.eq(syncedRange({ secs: [], range: { from: 0, to: 1 }, iv: "1d" }, { secs: dB, range: null, iv: "1d" }), null, "no bars");
  });

  t.test("final audit A4 (item 39 part 2): time-range sync onto a finer target that trades in the source's gap shows the same span of real time: a stock's Wednesday ends that day on a 24/7 hourly chart (not at Thursday's last bar), its Friday before the weekend; its 15:30 hourly bar ends at the 16:00 close on a 5-minute chart (crypto, or the same stock with extended hours), not at the next morning's bar", a => {
    const H = 3600;
    // the stock's daily bars around Thanksgiving: Fri 20, Mon 23 .. Wed 25, Fri 27 (no Thursday)
    const sd = ["2026-11-20", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-27"].map(barSeconds);
    // a 24/7 hourly chart in UTC (its wall clock): Fri 20 00:00 .. Fri 27 23:00, 192 bars
    const fri20 = Date.UTC(2026, 10, 20) / 1000, h24 = mins(fri20, 192, H);
    const idx = (secs, s) => secs.indexOf(s), at = (d, h) => Date.UTC(2026, 10, d, h) / 1000;
    let r = syncedRange({ secs: sd, range: { from: 0, to: 3 }, iv: "1d" }, { secs: h24, range: { from: 0, to: 48 }, iv: "60m" });
    a.eq(r.to, idx(h24, at(25, 23)), "Wednesday on the 24/7 chart: Wed 23:00 (was Thu 23:00, the end of the stock's gap)");
    a.eq(r.from, r.to - 48, "its own width");
    r = syncedRange({ secs: sd, range: { from: -3, to: 0.25 }, iv: "1d" }, { secs: h24, range: { from: 0, to: 48 }, iv: "60m" });
    a.near(r.to, idx(h24, at(20, 23)) + 0.25, 1e-9, "Friday: Fri 23:00 (was Sun 23:00), with the source's fraction");
    a.eq(syncedRange({ secs: sd, range: { from: 0, to: 4 }, iv: "1d" }, { secs: h24, range: { from: 0, to: 48 }, iv: "60m" }).to, idx(h24, at(27, 23)),
         "the last bar: its own day, as before");
    // the stock's hourly bars, real instants (New York UTC-5): 09:30 .. 15:30 on Wed 25 (7), 09:30 .. 12:30 on Fri 27 (half day)
    const wed = mins(at(25, 14) + 1800, 7, H), fri = mins(at(27, 14) + 1800, 4, H), s1h = [...wed, ...fri];
    const periods = { tradingPeriods: [[{ start: at(25, 14) + 1800, end: at(25, 21) }], [{ start: at(27, 14) + 1800, end: at(27, 18) }]] };
    const endAt = periodEnds(periods);
    a.eq(endAt(wed[6]), at(25, 21), "fixture: the 15:30 bar's session ends at 16:00 New York"); a.ok(Number.isNaN(endAt(at(26, 12))), "(none on Thursday)");
    // a 24/7 5-minute chart (real instants): Wed 25 00:00 .. Fri 27 23:55
    const m5 = mins(at(25, 0), 864, 300);
    r = syncedRange({ secs: s1h, range: { from: 0, to: 6 }, iv: "60m" }, { secs: m5, range: { from: 0, to: 60 }, iv: "5m" }, { endAt });
    a.eq(r.to, idx(m5, at(25, 20) + 3300), "Wed's 15:30 bar on 5-minute crypto bars: 15:55 New York (20:55 UTC; was Fri 09:25)");
    a.eq(syncedRange({ secs: s1h, range: { from: 0, to: 6 }, iv: "60m" }, { secs: m5, range: { from: 0, to: 60 }, iv: "5m" }).to, idx(m5, at(25, 21) + 1500),
         "without its trading periods: its own hour (16:25 New York), never the next morning");
    a.eq(syncedRange({ secs: s1h, range: { from: 0, to: 10 }, iv: "60m" }, { secs: m5, range: { from: 0, to: 60 }, iv: "5m" }, { endAt }).to,
         idx(m5, at(27, 17) + 3300), "Friday's 12:30 bar of the half day: 12:55 New York (the 13:00 close)");
    // EXT on in the target only: the stock's own 5-minute bars 04:00 .. 20:00 New York (09:00 .. 01:00 UTC), Wed and Fri
    const ext = [...mins(at(25, 9), 192, 300), ...mins(at(27, 9), 192, 300)];
    r = syncedRange({ secs: s1h, range: { from: 0, to: 6 }, iv: "60m" }, { secs: ext, range: { from: 0, to: 60 }, iv: "5m" }, { endAt });
    a.eq(ext[r.to], at(25, 20) + 3300, "the regular session's last bar, 15:55 (was Friday's 09:25 pre-market bar)");
    // the source's bar ends before the next bar when that comes first: a month of 30 days, an extended part's half bar
    a.eq(srcEnd([barSeconds("2026-11-01"), barSeconds("2026-12-01")], 0, ivSeconds("1mo")), barSeconds("2026-12-01"), "November ends on Dec 1");
    a.eq(srcEnd([at(25, 14), at(25, 14) + 1800], 0, H), at(25, 14) + 1800, "a pre-market 09:00 bar ends at 09:30");
    a.eq(srcEnd(sd, 3, DAY), barSeconds("2026-11-26"), "Wednesday ends at its midnight, not at Friday's");
    // the trading periods: an extended answer's three parts, the current period added, nothing outside
    const em = { tradingPeriods: { pre: [[{ start: 100, end: 200 }]], regular: [[{ start: 200, end: 300 }]], post: [[{ start: 300, end: 400 }]] },
                 currentTradingPeriod: { regular: { start: 1200, end: 1300 }, pre: { start: 1100, end: 1200 }, post: { start: 1300, end: 1400 } } };
    const ee = periodEnds(em);
    a.eq([150, 250, 399, 1150, 1250, 1350].map(ee).join(), "200,300,400,1200,1300,1400");
    a.ok([50, 400, 500, NaN].map(ee).every(Number.isNaN), "outside every period");
    a.ok(periodEnds(em) === ee, "kept per meta"); a.ok(Number.isNaN(periodEnds(null)(150)));
    const rm = periodEnds({ tradingPeriods: [[{ start: 200, end: 300 }]], currentTradingPeriod: { pre: { start: 100, end: 200 }, regular: { start: 900, end: 990 } } });
    a.eq(`${rm(250)} ${rm(950)} ${rm(150)}`, "300 990 NaN", "a regular-only answer: its sessions and the current one, not the current pre-market");
  });

  t.test("item 39 part 2 fix round 1: intraday cells of two exchanges are compared by the real instant, daily ones by date, an intraday instant onto a daily target by its date in the target's zone", a => {
    a.eq(JSON.stringify(syncBasis("5m", "60m")), JSON.stringify({ src: "instant", dst: "instant", toDate: false }));
    a.eq(JSON.stringify(syncBasis("1d", "1wk")), JSON.stringify({ src: "local", dst: "local", toDate: false }));
    a.eq(JSON.stringify(syncBasis("5m", "1d")), JSON.stringify({ src: "instant", dst: "local", toDate: true }));
    a.eq(JSON.stringify(syncBasis("1wk", "5m")), JSON.stringify({ src: "local", dst: "local", toDate: false }));
    a.ok(isIntradayIv("60m") && !isIntradayIv("1d") && !isIntradayIv("??"));
    // Tue 24 Nov 2026: New York is UTC-5. SPY's 5m bars from 09:30 New York (14:30 UTC), BTC-USD's from 00:00 UTC
    const nyOpen = Date.UTC(2026, 10, 24, 14, 30) / 1000, utc0 = Date.UTC(2026, 10, 24) / 1000;
    const spyTs = mins(nyOpen, 78, 300), btcTs = mins(utc0, 288, 300);
    const spyWall = spyTs.map(s => s - 5 * 3600);                // what an intraday bar's `time` is: New York's wall clock
    const at10 = spyTs[6];                                       // SPY's 10:00 New York bar = 15:00 UTC
    a.eq(barIndexAt(btcTs, at10), 180, "BTC's 15:00 UTC bar (180 five-minute bars after midnight)");
    a.eq(barIndexAt(btcTs, spyWall[6]), 120, "(the wall clock found BTC's 10:00 UTC bar: 05:00 New York, the bug)");
    // an instant onto a daily target: its date in the target's zone
    const ny = s => dayAt(s, -5 * 3600), d = days(23, 5).map(barSeconds);          // New York daily bars Mon 23 .. Fri 27
    const btc2am = Date.UTC(2026, 10, 25, 2, 0) / 1000;                            // Wed 02:00 UTC = Tue 21:00 New York
    a.eq(barIndexAt(d, ny(btc2am)), 1, "BTC's Wednesday 02:00 UTC bar is New York's Tuesday");
    a.eq(barIndexAt(d, dayAt(btc2am, 0)), 2, "(by UTC's date: Wednesday)");
    a.eq(dayAt(Date.UTC(2026, 10, 25, 23, 30) / 1000, 3600), Date.UTC(2026, 10, 26) / 1000, "London-style +1 h past midnight: the next day");
    a.ok(Number.isNaN(dayAt(NaN, 0)));
    // time-range sync between them, same interval: both edges at the same instants
    let r = syncedRange({ secs: spyTs, range: { from: 6, to: 30 }, iv: "5m" }, { secs: btcTs, range: { from: 0, to: 100 }, iv: "5m" });
    a.eq(r.to, 204, "SPY's 12:00 New York bar = BTC's 17:00 UTC bar"); a.eq(r.from, 180);
    // an intraday source onto a daily target through `map`
    r = syncedRange({ secs: btcTs.map(s => s + DAY), range: { from: 0, to: 24 }, iv: "5m" }, { secs: d, range: { from: 0, to: 3 }, iv: "1d" }, { map: ny });
    a.eq(r.to, 1, "Wednesday 02:00 UTC: New York's Tuesday"); a.eq(r.from, -2, "the target keeps its 3-bar width");
  });

  t.test("item 39 part 2: the layout's image: each arrangement places the cells' images, every column as wide and every row as tall as its largest", a => {
    const z = (w, h) => ({ w, h });
    let p = layoutImagePlan("2h", [z(100, 80), z(120, 90)], 2);
    a.eq(`${p.width}x${p.height}`, "222x90"); a.eq(JSON.stringify(p.rects.map(r => [r.x, r.y])), "[[0,0],[102,0]]");
    p = layoutImagePlan("2v", [z(100, 80), z(120, 90)], 2);
    a.eq(`${p.width}x${p.height}`, "120x172"); a.eq(p.rects[1].y, 82);
    p = layoutImagePlan("3", [z(200, 160), z(100, 70), z(110, 80)], 1);
    a.eq(`${p.width}x${p.height}`, "311x160"); a.eq(JSON.stringify(p.rects.map(r => [r.x, r.y])), "[[0,0],[201,0],[201,71]]");
    p = layoutImagePlan("4", [z(100, 80), z(90, 85), z(105, 70), z(80, 60)], 1);
    a.eq(`${p.width}x${p.height}`, "196x156"); a.eq(JSON.stringify(p.rects.map(r => [r.x, r.y])), "[[0,0],[106,0],[0,86],[106,86]]");
    p = layoutImagePlan("1", [z(300, 200)]); a.eq(`${p.width}x${p.height}`, "300x200");
    a.eq(layoutImagePlan("4", []).rects.length, 0);
    a.eq(cellLabel(1, 4, "AAPL", "1 hour"), "Chart 2 of 4: AAPL, 1 hour"); a.eq(cellLabel(0, 2), "Chart 1 of 2");
  });

  t.test("item 39 part 2: a cell's spec from its model and back (the document's own reading: defaults, checks, the view on screen while a load is out)", a => {
    const m = createChartModel({ symbol: "AAPL", interval: "60m", range: "3mo", type: "line", scaleLog: true, compares: ["QQQ"],
                                 compareBase: { type: "candles", scalePct: false, scaleLog: false, scaleIdx: false },
                                 indicators: [{ id: "i1", kind: "ema", params: { n: 9 }, tone: "ema9" }], ind: { vol: false, events: true, earnings: true, rs: false, news: true, levels: false, targets: false },
                                 indHidden: { i1: true }, loadSeq: 1, loadedSeq: 1 });
    const s = cellSpecOf(m);
    a.eq(s.view.symbol, "AAPL"); a.eq(s.view.interval, "60m"); a.eq(s.view.type, "line"); a.eq(s.view.scaleLog, true); a.eq(s.view.compares.join(), "QQQ");
    a.ok(!("sidebarOpen" in s.view) && !("layout" in s.view), "the page's fields stay out");
    const f = cellFieldsOf(s);
    a.eq(f.symbol, "AAPL"); a.eq(f.interval, "60m"); a.eq(f.range, "3mo"); a.eq(f.type, "line"); a.eq(f.ind.vol, false); a.eq(f.ind.news, true);
    a.eq(f.indicators.map(x => `${x.id}:${x.kind}:${x.params.n}`).join(), "i1:ema:9"); a.eq(f.indHidden.i1, true, "the eye");
    a.ok(!("candles" in f) && !("meta" in f), "no bars: they come with its load");
    // a load of another view out: the spec keeps the view on screen (as the page chart's saved view)
    m.symbol = "MSFT"; m.loadSeq = 2; m.shownView = { symbol: "AAPL", interval: "60m", range: "3mo", prepost: false };
    a.eq(cellSpecOf(m, s).view.symbol, "AAPL", "MSFT is saved once its bars are on screen");
    m.loadedSeq = 2; a.eq(cellSpecOf(m, s).view.symbol, "MSFT");
    a.eq(cellFieldsOf(null), null); a.eq(cellFieldsOf({ view: { symbol: "BAD SYMBOL!" } }).symbol, "SPY", "an unreadable symbol: the default");
  });

  t.test("item 39 part 2: the document: view.layout cleaned (absent when there is none), saved layouts one merge unit each (two tabs saving two layouts keep both)", a => {
    const d = normalizeDoc({ view: { symbol: "SPY", layout: { kind: "3", cells: [spec("QQQ"), spec("IWM")], active: 2, sync: { time: true } } } });
    a.eq(d.view.layout.kind, "3"); a.eq(d.view.layout.cells.length, 2); a.eq(d.view.layout.active, 2); a.eq(d.view.layout.sync.time, true);
    a.ok(!("layout" in normalizeDoc({ view: { symbol: "SPY" } }).view), "no layout key added to a document without one");
    a.ok(!("layout" in normalizeDoc({ view: { symbol: "SPY", layout: "x" } }).view), "a bad one dropped");
    // writeStateToDoc's view keeps the layout (it is written by js/cells.js's writer)
    const w = writeStateToDoc(normalizeDoc(d), { ...stateFromDoc(d) }, ["view"]);
    a.eq(w.view.layout.kind, "3", "a view save keeps it");
    const one = l => ({ id: l, name: "n" + l, kind: "1", sync: {}, cells: [spec("A" + l)] });
    const base = normalizeDoc({ layouts: [one("l1")] });
    const u = unitsOf(base);
    a.ok(("layouts\nl1") in u, "a unit per saved layout");
    const local = normalizeDoc({ ...base, layouts: [one("l1"), one("l2")] }), server = normalizeDoc({ ...base, layouts: [one("l1"), one("l3")] });
    const r = reconcile({ local, server, base: u });
    a.eq(r.doc.layouts.map(x => x.id).join(), "l1,l2,l3", "both new ones kept"); a.eq(r.conflicts.length, 0);
    a.eq(defaultDoc().layouts.length, 0);
  });

  t.test("item 39 part 2: `state`'s chart fields are the active chart's model, its page fields the page's; a chart model reads and writes the page's fields through", async a => {
    const CI = await import("../js/chart-instance.js");
    a.ok(CHART_KEYS.includes("symbol") && CHART_KEYS.includes("indicators") && !CHART_KEYS.includes("theme"));
    a.ok(PAGE_KEYS.includes("theme") && PAGE_KEYS.includes("watch") && !PAGE_KEYS.includes("symbol"));
    const m = createChartModel({ symbol: "CELL" });
    a.eq(m.theme, state.theme, "the page's theme");
    a.ok(!Object.keys(m).includes("theme"), "not one of its own fields");
    const was = state.theme;
    try{ m.theme = "gold"; a.eq(state.theme, "gold", "written through"); }finally{ state.theme = was; }
    setChartFocus(() => m);
    try{
      a.ok(focusModel() === m);
      a.eq(state.symbol, "CELL", "state reads the active chart's model");
      state.interval = "5m"; a.eq(m.interval, "5m", "and writes it");
      a.ok(pageModel.symbol !== "CELL" || pageModel === m, "the page chart's model is another");
      setChartFocus(() => state); a.ok(focusModel() === pageModel, "never itself: the page chart's model");
      setChartFocus(() => null); a.ok(focusModel() === pageModel, "no chart: the page chart's model");
    }finally{
      setChartFocus(() => CI.activeChart()?.model ?? null);      // chart-instance.js's own rule back (the active chart's model)
    }
  });
}
