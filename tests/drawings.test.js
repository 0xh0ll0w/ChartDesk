/* Item 5: drawings per symbol. Anchor re-projection across intervals (js/time.js) and the storage
   model + one-time migration from the old "SYM|interval" keys (js/drawing-store.js). */
import { dayToEpoch, toLocalEpoch, projectAnchor, rollsWeekend } from "../js/time.js";
import { migrateDrawings, legacyAnchor, visibleOn, nextId, saveOffsets, fixLegacyTrend,
         fixLegacyDrawings, isLegacyKey } from "../js/drawing-store.js";

const E = dayToEpoch;
const H = 3600;
/* AAPL-like daily bars: two weeks of trading days around a weekend, plus the 1st of November. */
const D_TIMES = ["2026-10-26","2026-10-27","2026-10-28","2026-10-29","2026-10-30",
                 "2026-11-02","2026-11-03","2026-11-04","2026-11-05","2026-11-06",
                 "2026-11-09","2026-11-10","2026-11-11","2026-11-12","2026-11-13"];
const W_TIMES = ["2026-10-19","2026-10-26","2026-11-02","2026-11-09"];
const M_TIMES = ["2026-09-01","2026-10-01","2026-11-01"];
/* 1h exchange-local bar times (09:30 ... 15:30) for Oct 30, Nov 2 and Nov 13. */
const sessionHours = day => [0,1,2,3,4,5,6].map(k => E(day) + 9.5*H + k*H);
const H_TIMES = [...sessionHours("2026-10-30"), ...sessionHours("2026-11-02"), ...sessionHours("2026-11-13")];

const NY = { tz: "America/New_York", gmtoffset: -18000, now: 1794600000 };   // Sat 2026-11-14

export default function(t){
  t.test("toLocalEpoch accepts every chart time form", a => {
    a.eq(toLocalEpoch(1793352600), 1793352600);
    a.eq(toLocalEpoch("2026-11-13"), Date.UTC(2026,10,13)/1000);
    a.eq(toLocalEpoch({year:2026, month:11, day:13}), Date.UTC(2026,10,13)/1000);
    a.eq(toLocalEpoch("13/11/2026"), null); a.eq(toLocalEpoch(NaN), null); a.eq(toLocalEpoch(null), null);
    a.eq(dayToEpoch("2026-11-01"), 1793491200);
  });

  t.test("projectAnchor: daily anchor on D / W / M picks the bar whose bucket holds it", a => {
    const wed = E("2026-11-04");
    a.eq(projectAnchor(wed, D_TIMES, "1d"), "2026-11-04");
    a.eq(projectAnchor(wed, W_TIMES, "1wk"), "2026-11-02");
    a.eq(projectAnchor(wed, M_TIMES, "1mo"), "2026-11-01");
    a.eq(projectAnchor(E("2026-10-30"), M_TIMES, "1mo"), "2026-10-01", "Fri Oct 30 is in October");
    a.eq(projectAnchor(E("2026-11-07"), D_TIMES, "1d"), "2026-11-09", "a Saturday maps to the next bar");
    // futures / FX: weekends roll forward to Monday on W / M (the Sunday-evening session is Monday's trade date)
    const roll = { rollWeekend: true };
    a.eq(projectAnchor(E("2026-11-08"), W_TIMES, "1wk", roll), "2026-11-09", "Sunday -> Monday's week, like D");
    a.eq(projectAnchor(E("2026-11-08") + 18*H, W_TIMES, "1wk", roll), "2026-11-09", "GC=F Sunday 18:00 session open");
    a.eq(projectAnchor(E("2026-11-08") + 18*H, D_TIMES, "1d"), "2026-11-09", "same bar week on D");
    a.eq(projectAnchor(E("2026-10-31"), M_TIMES, "1mo", roll), "2026-11-01", "Sat Oct 31 -> Mon Nov 2 -> November");
    // everything else (crypto; Sunday-Thursday equities such as 2222.SR, whose Yahoo weekly bar runs
    // Monday to Sunday) keeps the plain bucket rule: Monday weeks, calendar months
    a.eq(projectAnchor(E("2026-11-08"), W_TIMES, "1wk"), "2026-11-02", "Sunday: the week of the Monday before");
    a.eq(projectAnchor(E("2026-11-05"), W_TIMES, "1wk"), "2026-11-02"); a.eq(projectAnchor(E("2026-11-09"), W_TIMES, "1wk"), "2026-11-09");
    a.eq(projectAnchor(E("2026-10-31"), M_TIMES, "1mo"), "2026-10-01", "Oct 31 is in October");
    a.eq(projectAnchor(E("2026-05-31"), ["2026-05-01","2026-06-01"], "1mo"), "2026-05-01", "Sunday month-end stays in its month");
    a.eq(projectAnchor(E("2026-05-31"), ["2026-05-01","2026-06-01"], "1mo", roll), "2026-06-01");
    a.ok(rollsWeekend({ instrumentType: "FUTURE" })); a.ok(rollsWeekend({ instrumentType: "CURRENCY" }));
    for(const it of ["EQUITY", "ETF", "INDEX", "CRYPTOCURRENCY", "MUTUALFUND", undefined]) a.ok(!rollsWeekend({ instrumentType: it }), String(it));
    a.ok(!rollsWeekend(null));
    // bars of the other kind (the previous view's, while a load is in flight): nothing, never the first bar
    a.eq(projectAnchor(E("2026-10-28"), D_TIMES, "60m"), null, "daily bars, intraday interval");
    a.eq(projectAnchor(E("2026-10-30"), D_TIMES, "60m"), null);
    a.eq(projectAnchor(E("2026-11-02") + 11.5*H, H_TIMES, "1d"), null, "intraday bars, daily interval");
    a.eq(projectAnchor(E("2026-12-01"), H_TIMES, "1wk"), null);
    a.eq(projectAnchor(E("2026-10-01"), D_TIMES, "1d"), null, "before the loaded data");
    a.eq(projectAnchor(E("2026-11-16"), D_TIMES, "1d"), null, "after the loaded data");
    a.eq(projectAnchor(E("2026-08-03"), M_TIMES, "1mo"), null);
  });

  t.test("projectAnchor: daily anchor on intraday is the session's first bar; intraday anchors map to the containing bar", a => {
    a.eq(projectAnchor(E("2026-11-02"), H_TIMES, "60m"), E("2026-11-02") + 9.5*H, "midnight -> 09:30");
    a.eq(projectAnchor(E("2026-11-02") + 15*H + 55*60, H_TIMES, "60m"), E("2026-11-02") + 14.5*H + H, "a 15:55 (5m) anchor -> the 15:30 1h bar");
    a.eq(projectAnchor(E("2026-11-02") + 10*H, H_TIMES, "60m"), E("2026-11-02") + 9.5*H, "10:00 is inside the 09:30 bar");
    a.eq(projectAnchor(E("2026-10-31"), H_TIMES, "60m"), E("2026-11-02") + 9.5*H, "weekend -> next session");
    a.eq(projectAnchor(E("2026-10-29"), H_TIMES, "60m"), null, "a day before the first bar");
    a.eq(projectAnchor(E("2026-10-30"), H_TIMES, "60m"), E("2026-10-30") + 9.5*H, "midnight of the first loaded day");
    a.eq(projectAnchor(E("2026-11-14"), H_TIMES, "60m"), null, "after the last bar's end");
    a.eq(projectAnchor(E("2026-11-13") + 16*H + 10*60, H_TIMES, "60m"), E("2026-11-13") + 15.5*H, "inside the last bar");
    // intraday anchor seen on D / W
    a.eq(projectAnchor(E("2026-11-02") + 11.5*H, D_TIMES, "1d"), "2026-11-02");
    a.eq(projectAnchor(E("2026-11-13") + 15.5*H, W_TIMES, "1wk"), "2026-11-09");
  });

  t.test("acceptance shape: a trend line drawn on D lands on the right bars of W, M and 1h", a => {
    const t1 = toLocalEpoch("2026-10-30"), t2 = toLocalEpoch("2026-11-13");
    a.eq(projectAnchor(t1, W_TIMES, "1wk"), "2026-10-26"); a.eq(projectAnchor(t2, W_TIMES, "1wk"), "2026-11-09");
    a.eq(projectAnchor(t1, M_TIMES, "1mo"), "2026-10-01"); a.eq(projectAnchor(t2, M_TIMES, "1mo"), "2026-11-01");
    a.eq(projectAnchor(t1, H_TIMES, "60m"), E("2026-10-30") + 9.5*H); a.eq(projectAnchor(t2, H_TIMES, "60m"), E("2026-11-13") + 9.5*H);
    a.eq(projectAnchor(t1, D_TIMES, "1d"), "2026-10-30", "round trip on D");
  });

  t.test("visibleOn / nextId / isLegacyKey", a => {
    a.ok(visibleOn({type:"hline"}, "1d")); a.ok(visibleOn({tf:"all"}, "5m"));
    a.ok(visibleOn({tf:"this:1wk"}, "1wk")); a.ok(!visibleOn({tf:"this:1wk"}, "1d"));
    a.eq(nextId({}), "d1"); a.eq(nextId({AAPL:[{id:"d3"},{id:"x"}], SPY:[{id:"d7"}]}), "d8");
    a.eq(nextId({AAPL:[{id:"d2"}]}, ["d9", "x", null, "d4"]), "d10", "item 37 fix round 1: past the ids still referred to (history, alerts)");
    a.ok(isLegacyKey("AAPL|1d")); a.ok(!isLegacyKey("AAPL")); a.ok(!isLegacyKey("GC=F"));
  });

  t.test("legacyAnchor fixes old W Sunday and M last-day labels", a => {
    a.eq(legacyAnchor("2026-11-08", "1wk"), E("2026-11-09"), "Sunday -> the week starting next day");
    a.eq(legacyAnchor("2026-11-09", "1wk"), E("2026-11-09"), "Monday kept");
    a.eq(legacyAnchor("2026-10-31", "1mo"), E("2026-11-01"), "last day -> following month");
    a.eq(legacyAnchor("2026-02-28", "1mo"), E("2026-03-01"));
    a.eq(legacyAnchor("2026-11-01", "1mo"), E("2026-11-01"), "already the 1st");
    a.eq(legacyAnchor("2026-11-13", "1mo"), E("2026-11-13"), "phantom mid-month label kept (bucket holds it)");
    a.eq(legacyAnchor("2026-11-13", "1d"), E("2026-11-13"));
    a.eq(legacyAnchor(1793349000, "60m"), 1793349000);
    a.eq(legacyAnchor("junk", "1d"), null);
  });

  t.test("migrateDrawings merges SYM|interval lists into SYM, dedupes hlines within 0.01 %", a => {
    const raw = {
      "AAPL|1d":  [{type:"hline", price:330}, {type:"trend", t1:"2026-10-30", p1:340, t2:"2026-11-13", p2:356}],
      "AAPL|1wk": [{type:"hline", price:330.02}, {type:"hline", price:331}, {type:"trend", t1:"2026-10-25", p1:330, t2:"2026-11-08", p2:350}],
      "AAPL|1mo": [{type:"trend", t1:"2026-09-30", p1:320, t2:"2026-10-31", p2:355}],
      "AAPL|60m": [{type:"trend", t1:1793349000, p1:341, t2:1793619000, p2:345}, {type:"hline", price:"bad"}],
      "GC=F|1d":  [{type:"hline", price:3900}],
      "SPY|5m":   [],
    };
    const { store, changed, migrated } = migrateDrawings(JSON.parse(JSON.stringify(raw)));
    a.ok(changed); a.eq(migrated, 7);
    a.eq(Object.keys(store).join(","), "AAPL,GC=F", "per-symbol keys only, empty lists dropped");
    const aapl = store.AAPL;
    a.eq(aapl.filter(d => d.type === "hline").map(d => d.price).join(","), "330,331", "330.02 is within 0.01 % of 330");
    const tr = aapl.filter(d => d.type === "trend");
    a.eq(tr.length, 4);
    a.eq(tr[0].t1, E("2026-10-30")); a.eq(tr[0].t2, E("2026-11-13")); a.eq(tr[0].legacyIv, "1d");
    a.eq(tr[1].t1, E("2026-10-26")); a.eq(tr[1].t2, E("2026-11-09")); a.eq(tr[1].legacyIv, undefined, "W fixed without bars");
    a.eq(tr[2].t1, E("2026-10-01")); a.eq(tr[2].t2, E("2026-11-01"));
    a.eq(tr[3].t1, 1793349000); a.eq(tr[3].legacyIv, "60m");
    const ids = Object.values(store).flat().map(d => d.id);
    a.eq(new Set(ids).size, ids.length, "unique ids"); a.ok(ids.every(id => /^d\d+$/.test(id)));
    a.ok(aapl.filter(d => d.type === "hline").every(d => d.color === "#2962ff"));
    // idempotent
    const again = migrateDrawings(JSON.parse(JSON.stringify(store)));
    a.ok(!again.changed, "second run changes nothing"); a.eq(JSON.stringify(again.store), JSON.stringify(store));
  });

  t.test("migrateDrawings keeps current lists first and merges a stray legacy list into them", a => {
    const raw = { AAPL: [{id:"d4", type:"hline", price:300, color:"#2962ff"}],
                  "AAPL|1d": [{type:"hline", price:300.01}, {type:"hline", price:310}] };
    const { store, migrated } = migrateDrawings(raw);
    a.eq(migrated, 1); a.eq(store.AAPL.length, 2); a.eq(store.AAPL[0].id, "d4"); a.eq(store.AAPL[1].id, "d5");
    a.eq(JSON.stringify(migrateDrawings(null).store), "{}");
    a.ok(!migrateDrawings({}).changed);
  });

  /* Deferred from item 2: AAPL|60m Fri 2026-10-30 13:30 UTC (ts 1793367000) was stored as 1793349000
     (08:30, constant gmtoffset -18000 after the clock change) and is now bar time 1793352600 (09:30). */
  const OCT30 = 1793367000, NOV2 = 1793629800;
  const hourBars = [...[0,1,2,3,4,5,6].map(k => ({ ts: OCT30 + k*H, time: OCT30 + k*H - 14400 })),
                    ...[0,1,2,3,4,5,6].map(k => ({ ts: NOV2 + k*H, time: NOV2 + k*H - 18000 }))];

  t.test("saveOffsets: only offsets possible between the newest anchor and now", a => {
    a.eq(saveOffsets(NOV2, NY).join(","), "-18000", "no clock change since Nov 2");
    a.eq(saveOffsets(OCT30, NY).join(","), "-18000,-14400", "change on Nov 1 in between; now first");
    a.eq(saveOffsets(OCT30, { gmtoffset: -18000 }).join(","), "-18000", "zone unknown");
  });

  t.test("fixLegacyTrend intraday: cross-DST anchor is re-projected to its real bar", a => {
    const d = { id:"d1", type:"trend", t1:1793349000, p1:341, t2:NOV2 - 18000 + H, p2:345, legacyIv:"60m" };
    const f = fixLegacyTrend(d, { ...NY, interval:"60m", bars: hourBars });
    a.eq(f.t1, 1793352600, "08:30 (no bar) -> 09:30 Oct 30 bar"); a.eq(f.t2, NOV2 - 18000 + H, "same-side anchor unchanged");
    a.eq(f.legacyIv, undefined); a.eq(f.id, "d1");
    // newest anchor after the last clock change: the save offset is certain, so no bars are needed
    const f5 = fixLegacyTrend(d, { ...NY, interval:"1d", bars: [] });
    a.eq(f5.t1, 1793352600, "fixed on any interval"); a.eq(f5.t2, NOV2 - 18000 + H); a.eq(f5.legacyIv, undefined);
    a.eq(fixLegacyTrend({ ...d, legacyIv: undefined }, { ...NY, interval:"60m", bars: hourBars }), null);
    // an anchor far outside the loaded bars, save offset certain: it is the instant that is recovered
    const old = { ...d, t1: 1780000000 };                       // May 2026 (EDT), saved under EST
    const fo = fixLegacyTrend(old, { ...NY, interval:"60m", bars: hourBars });
    a.eq(fo.t1, 1780000000 + 3600, "ts 1780018000 is 1780003600 local under EDT"); a.eq(fo.t2, NOV2 - 18000 + H);
    // all or nothing: two possible offsets and one anchor outside the bars -> the in-range one is NOT touched either
    const fo2 = fixLegacyTrend({ ...old, t2: 1793349000 }, { ...NY, interval:"60m", bars: hourBars });
    a.eq(fo2, null, "partially resolvable line left as is, still marked");
    // an anchor matching no bar keeps its instant (projectAnchor puts it in the containing bar)
    const f2 = fixLegacyTrend({ ...d, t1: 1793349000 + 7*60 }, { ...NY, interval:"60m", bars: hourBars });
    a.eq(f2.t1, OCT30 - 14400 + 7*60);
    a.eq(projectAnchor(f2.t1, hourBars.map(b => b.time), "60m"), OCT30 - 14400, "the Oct 30 09:30 bar");
  });

  t.test("fixLegacyTrend: a 5m line saved after the clock change is fixed without its own bars", a => {
    // stored Oct 29 10:00 (really the 11:00 bar: ts 15:00 UTC, saved Nov 2 under EST) and Nov 2 10:00
    const d = { id:"d3", type:"trend", t1: E("2026-10-29") + 10*H, p1:1, t2: E("2026-11-02") + 10*H, p2:2, legacyIv:"5m" };
    a.eq(saveOffsets(E("2026-11-02") + 15*H, NY).join(","), "-18000", "save offset not in doubt");
    for(const [iv, bars] of [["60m", hourBars], ["1d", [{ ts: 1793367000, time: "2026-10-30" }]], ["5m", []]]){
      const f = fixLegacyTrend(d, { ...NY, interval: iv, bars });
      a.eq(f.t1, E("2026-10-29") + 11*H, iv + ": 11:00"); a.eq(f.t2, E("2026-11-02") + 10*H, iv); a.eq(f.legacyIv, undefined);
    }
    // the corrected anchor sits in the 10:30 1h bar, not the 09:30 one
    const oct29 = [0,1,2,3,4,5,6].map(k => E("2026-10-29") + 9.5*H + k*H);
    a.eq(projectAnchor(E("2026-10-29") + 11*H, oct29, "60m"), E("2026-10-29") + 10.5*H);
    // two possible offsets (newest anchor before Nov 1): only its own bars may decide
    const amb = { ...d, t2: E("2026-10-29") + 14*H };
    a.eq(fixLegacyTrend(amb, { ...NY, interval:"60m", bars: hourBars }), null, "other interval: untouched");
    a.eq(fixLegacyTrend(amb, { ...NY, interval:"5m", bars: [] }), null, "no bars");
    // zone unknown: never guessed without bars
    a.eq(fixLegacyTrend(d, { gmtoffset: -18000, now: NY.now, interval:"60m", bars: [] }), null);
  });

  t.test("fixLegacyTrend daily: summer label of a local-midnight FX row moves to the right day", a => {
    // EURUSD=X 1d: rows stamped 23:00 UTC (00:00 BST); old code read them with gmtoffset 0 in winter
    const bars = [{ ts:1783983600, time:"2026-07-14" }, { ts:1784070000, time:"2026-07-15" }, { ts:1784156400, time:"2026-07-16" }];
    const ctx = { tz:"Europe/London", gmtoffset:0, now:1794600000, interval:"1d", bars };
    // Tue/Wed labels fit both save offsets: the save time is unknowable, the line is left as drawn
    const d = { id:"d2", type:"trend", t1:E("2026-07-14"), p1:1.1, t2:E("2026-07-15"), p2:1.2, legacyIv:"1d" };
    const f = fixLegacyTrend(d, ctx);
    a.eq(f.t1, E("2026-07-14")); a.eq(f.t2, E("2026-07-15")); a.eq(f.legacyIv, undefined);
    // AAPL-style 13:30 UTC rows: label unchanged, marker cleared
    const ab = [{ ts:1793367000, time:"2026-10-30" }, { ts:1793629800, time:"2026-11-02" }];
    const g = fixLegacyTrend({ ...d, t1:E("2026-10-30"), t2:E("2026-11-02") }, { ...NY, interval:"1d", bars: ab });
    a.eq(g.t1, E("2026-10-30")); a.eq(g.t2, E("2026-11-02")); a.eq(g.legacyIv, undefined);
    const all = fixLegacyDrawings([{ id:"d9", type:"hline", price:1 }, d], ctx);
    a.ok(all.changed); a.eq(all.list[0].id, "d9"); a.eq(all.list[1].t1, E("2026-07-14")); a.eq(all.list[1].legacyIv, undefined);
    a.ok(!fixLegacyDrawings(all.list, ctx).changed, "second pass is a no-op");
  });

  /* Realistic bars for the save-offset cases. EURUSD=X 1d: weekday rows at local midnight
     (23:00 UTC the day before under BST, 00:00 UTC under GMT). AAPL 60m: 09:30..15:30 sessions. */
  const BST_END = 1792890000;                                   // 2026-10-25 01:00 UTC
  const fxBars = (from, to) => {
    const out = [];
    for(let e = E(from); e <= E(to); e += 86400){
      const dow = new Date(e*1000).getUTCDay(); if(dow === 0 || dow === 6) continue;
      out.push({ ts: e < BST_END ? e - 3600 : e, time: new Date(e*1000).toISOString().slice(0,10) });
    }
    return out;
  };
  const session = (day, off) => [0,1,2,3,4,5,6].map(k => ({ ts: E(day) + 9.5*H + k*H - off, time: E(day) + 9.5*H + k*H }));
  const aaplHours = [...session("2026-10-26",-14400), ...session("2026-10-27",-14400), ...session("2026-10-28",-14400),
                     ...session("2026-10-29",-14400), ...session("2026-10-30",-14400), ...session("2026-11-02",-18000)];
  const LON = { tz:"Europe/London", gmtoffset:0, now:1794600000, interval:"1d" };
  const trend = (t1, t2, iv) => ({ id:"d5", type:"trend", t1, p1:1, t2, p2:2, legacyIv: iv });

  t.test("fixLegacyTrend: one save offset per line; an anchor only one offset explains decides it", a => {
    const fx = { ...LON, bars: fxBars("2026-06-01", "2026-11-13") };
    // a Friday label can only come from a BST save (a GMT save would have read it as Thursday): unchanged
    let f = fixLegacyTrend(trend(E("2026-07-07"), E("2026-08-14"), "1d"), fx);
    a.eq(f.t1, E("2026-07-07"), "Tue end stays"); a.eq(f.t2, E("2026-08-14"), "Fri end stays"); a.eq(f.legacyIv, undefined);
    // no disambiguating end: left as drawn, not shifted whole
    f = fixLegacyTrend(trend(E("2026-07-07"), E("2026-08-12"), "1d"), fx);
    a.eq(f.t1, E("2026-07-07")); a.eq(f.t2, E("2026-08-12"));
    // a Sunday label can only come from a GMT save: the whole line moves one day
    f = fixLegacyTrend(trend(E("2026-07-05"), E("2026-08-13"), "1d"), fx);
    a.eq(f.t1, E("2026-07-06")); a.eq(f.t2, E("2026-08-14"));
    // AAPL 60m saved on Oct 30 under EDT: 10:30 and 15:30 (no 16:30 bar exists) -> unchanged
    const ny = { ...NY, interval:"60m", bars: aaplHours };
    f = fixLegacyTrend(trend(1793097000, 1793287800, "60m"), ny);
    a.eq(f.t1, 1793097000, "Oct 27 10:30 stays"); a.eq(f.t2, 1793287800, "Oct 29 15:30 stays");
    f = fixLegacyTrend(trend(1793097000, E("2026-10-29") + 13.5*H, "60m"), ny);
    a.eq(f.t1, 1793097000, "ambiguous 10:30 stays"); a.eq(f.t2, E("2026-10-29") + 13.5*H, "ambiguous 13:30 stays");
    // saved after the change (EST): the 08:30 anchor fits only -18000, so its partner shifts with it
    f = fixLegacyTrend(trend(E("2026-10-27") + 9.5*H, 1793349000, "60m"), ny);
    a.eq(f.t1, E("2026-10-27") + 10.5*H); a.eq(f.t2, 1793352600, "Oct 30 08:30 -> the 09:30 bar");
  });

  t.test("fixLegacyTrend is idempotent and never half-applies when an anchor is outside the bars", a => {
    const ny = { ...NY, interval:"60m", bars: hourBars };
    let list = [trend(1780000000, 1793349000, "60m")];
    for(let k = 0; k < 7; k++){ const r = fixLegacyDrawings(list, ny); a.ok(!r.changed, "pass " + (k+1)); list = r.list; }
    a.eq(list[0].t2, 1793349000); a.eq(list[0].legacyIv, "60m");
    const fx = { ...LON, bars: fxBars("2026-06-01", "2026-11-13") };
    let fl = [trend(E("2026-03-02"), E("2026-07-13"), "1d")];
    for(let k = 0; k < 4; k++){ const r = fixLegacyDrawings(fl, fx); a.ok(!r.changed); fl = r.list; }
    a.eq(fl[0].t2, E("2026-07-13"));
    // once both anchors are loaded it is fixed exactly once
    const full = { ...LON, bars: fxBars("2026-02-01", "2026-11-13") };
    const once = fixLegacyDrawings(fl, full); a.ok(once.changed); a.eq(once.list[0].legacyIv, undefined);
    a.ok(!fixLegacyDrawings(once.list, full).changed, "then a no-op");
  });

  t.test("fixLegacyTrend: an anchor just outside the loaded bars is unresolved, not snapped", a => {
    // AAPL 60m bars from Tue Oct 27 09:30; old anchor Mon Oct 26 15:30 (two possible offsets) just rolled out
    const tue = [...session("2026-10-27",-14400), ...session("2026-10-28",-14400)];
    const d = trend(E("2026-10-26") + 15.5*H, E("2026-10-28") + 10.5*H, "60m");
    a.eq(fixLegacyTrend(d, { ...NY, interval:"60m", bars: tue }), null);
    // EURUSD=X 1d bars from Jul 15; old label Jul 13 (meant the Jul 14 bar) is not loaded
    const fx = { ...LON, bars: fxBars("2026-07-15", "2026-08-31") };
    a.eq(fixLegacyTrend(trend(E("2026-07-13"), E("2026-07-15"), "1d"), fx), null);
  });

  t.test("fixLegacyTrend: an anchor outside under ONE offset but exact under the other is not decided", a => {
    // EURUSD=X 1d, BST save, labels correct; the Jul 14 bar is one bar before the loaded range
    const from15 = { ...LON, bars: fxBars("2026-07-15", "2026-11-13") };
    const from14 = { ...LON, bars: fxBars("2026-07-14", "2026-11-13") };
    let line = [trend(E("2026-07-14"), E("2026-08-12"), "1d")];
    for(let k = 0; k < 3; k++){ const r = fixLegacyDrawings(line, from15); a.ok(!r.changed, "pass " + (k+1)); line = r.list; }
    a.eq(line[0].t1, E("2026-07-14")); a.eq(line[0].t2, E("2026-08-12")); a.eq(line[0].legacyIv, "1d", "still marked");
    const f = fixLegacyTrend(line[0], from14);
    a.eq(f.t1, E("2026-07-14")); a.eq(f.t2, E("2026-08-12"), "left as drawn once the bar is loaded"); a.eq(f.legacyIv, undefined);
    // a Friday label proves a BST save: must not end up with one end moved and the other not
    a.eq(fixLegacyTrend(trend(E("2026-07-14"), E("2026-08-14"), "1d"), from15), null);
    const g = fixLegacyTrend(trend(E("2026-07-14"), E("2026-08-14"), "1d"), from14);
    a.eq(g.t1, E("2026-07-14")); a.eq(g.t2, E("2026-08-14"));
    // EURUSD=X 60m (24h), BST save: first loaded bar Tue Oct 20 10:00, anchors 09:00 and Wed 06:00
    const fxHours = start => { const out = [];
      for(let h = start; h <= E("2026-10-23") + 20*H; h += H) out.push({ time: h, ts: h - 3600 }); return out; };
    const ctx = { ...LON, interval:"60m" };
    const hl = trend(E("2026-10-20") + 9*H, E("2026-10-21") + 6*H, "60m");
    a.eq(fixLegacyTrend(hl, { ...ctx, bars: fxHours(E("2026-10-20") + 10*H) }), null, "untouched and still marked");
    const h = fixLegacyTrend(hl, { ...ctx, bars: fxHours(E("2026-10-20") + 9*H) });
    a.eq(h.t1, hl.t1, "09:00 kept once its bar is loaded"); a.eq(h.t2, hl.t2); a.eq(h.legacyIv, undefined);
  });
}
