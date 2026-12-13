/* Item 27: the local history cache: the pure record model (js/bar-store-model.js) and the IndexedDB store
   (js/bar-store.js) over the small fake of tests/fake-idb.js (Node and browser alike); in a browser one more case runs
   the store over the real IndexedDB (a database of its own name, deleted at the end). Every case has its own clock. */
import { diskKey, parseDiskKey, packBars, unpackBars, formingFrom, spanStartIndex, coversSpan, sliceForView, sliceMeta, tailPlan,
         splitAfterTail, trimBars, joinBars, mergeRecord, olderFromRecord, recordBytes, evictPlan, packRows, unpackRows,
         TAIL_BARS, TAIL_END, MAX_RECORD_BARS, FORMAT, STORE_BARS } from "../js/bar-store-model.js";
import { createBarStore } from "../js/bar-store.js";
import { fakeIndexedDB } from "./fake-idb.js";
import { parseCandles } from "../js/candles.js";

const json = JSON.stringify;
const DAY = 86400;
const utc = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi) / 1000;
const ymd = t => new Date(t * 1000).toISOString().slice(0, 10);
/** n weekday daily bars ending on `last`, 14:30 UTC; prices by the day (two runs agree on a common day), times `k`
    (k = 0.25: the same days after a 4:1 split) */
function dailyBars(n, last = "2026-11-25", { af = null, k = 1 } = {}){
  const out = []; let t = utc(+last.slice(0, 4), +last.slice(5, 7), +last.slice(8, 10), 14, 30);
  while(out.length < n){
    const dow = new Date(t * 1000).getUTCDay();
    if(dow !== 0 && dow !== 6) out.unshift({ time: ymd(t), open: 0, high: 0, low: 0, close: 0, volume: 1000, ts: t });
    t -= DAY;
  }
  out.forEach((b, i) => { const p = 100 + (Math.floor(b.ts / DAY) - 20000) / 10; b.open = p * k; b.close = (p + 0.5) * k; b.high = b.close + k; b.low = b.open - k;
                          if(af){ const f = af(i); if(f != null) b.af = f; } });
  return out;
}
const sorted = x => JSON.stringify(x, (k, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(n => [n, v[n]])) : v);
/** 5m bars of regular US sessions (14:30-21:00 UTC) on the given days; time = ts - 5 h. */
function fiveMin(days, ext = false){
  const out = [];
  for(const d of days){
    const t0 = utc(+d.slice(0, 4), +d.slice(5, 7), +d.slice(8, 10), 14, 30);
    for(let k = 0; k < 78; k++){ const ts = t0 + k * 300; const b = { time: ts - 18000, open: 100 + k / 100, high: 101, low: 99, close: 100.5 + k / 100, volume: 10, ts }; if(ext && k > 75) b.ext = "post"; out.push(b); }
  }
  return out;
}
const tick = () => new Promise(r => setTimeout(r, 0));

export default function(t){
  t.test("item 27: record keys: symbol, interval and extended hours (intraday only); total return shares the record", a => {
    a.eq(diskKey("aapl", "1d"), "AAPL|1d");
    a.eq(diskKey("AAPL", "1d", true), "AAPL|1d", "D bars are regular-session: EXT changes nothing");
    a.eq(diskKey("AAPL", "5m", true), "AAPL|5m|ext");
    a.eq(diskKey("FRED:DGS10", "1wk"), "FRED:DGS10|1wk");
    a.eq(json(parseDiskKey("AAPL/SPY|60m|ext")), json({ sym: "AAPL/SPY", interval: "60m", ext: true }));
  });

  t.test("item 27: bars by columns: every field comes back (af, ext, partial, fill, live, prevClose, a later item's), string and number times", a => {
    const d = dailyBars(4, "2026-11-25", { af: i => i < 2 ? 0.98 : null });
    d[0].prevClose = 99.1; d[3].partial = "2026-11-25"; d[3].fill = { bucket: "2026-11-24", open: 1, high: 2, low: 0.5, volume: 9, ts: 1, upTo: "2026-11-25" };
    d[2].someLater = { x: [1, 2] };
    const back = unpackBars(packBars(d));
    a.eq(json(back), json(d), "daily, with factors and extras");
    const m = fiveMin(["2026-11-24"], true).slice(70); m[m.length - 1].live = true;
    const p = packBars(m);
    a.ok(p.time instanceof Float64Array && p.close instanceof Float64Array && p.ext instanceof Uint8Array && !p.af, "typed columns, no factor column intraday");
    a.eq(json(unpackBars(p)), json(m), "intraday, ext marks and the live row");
    const odd = [{ time: "2026-01-02", open: 1, high: 2, low: 0.5, close: 1.5, volume: null, ts: 5, af: "x", ext: "weird" }];
    a.eq(sorted(unpackBars(packBars(odd))), sorted(odd), "a value that is no number rides along as it is");
    a.eq(json(unpackBars(packBars([]))), "[]"); a.eq(json(unpackBars(null)), "[]");
  });

  t.test("item 27: what may still be forming: the last bars whose period had not passed, Yahoo's live row, a W/M bar of one day", a => {
    const d = dailyBars(10, "2026-11-25");
    const lastTs = d[9].ts;
    a.eq(formingFrom(d, "1d", lastTs + 3600), 9, "today's bar an hour after its open");
    a.eq(formingFrom(d, "1d", lastTs + DAY + 1), 10, "a day later: every bar final");
    a.eq(formingFrom(d, "1d", null), 9, "no time: the last one");
    const w = d.slice(); w[9] = { ...w[9], partial: "2026-11-25" };
    a.eq(formingFrom(w, "1d", lastTs + 5 * DAY), 9, "a partial bar is never final");
    const m = fiveMin(["2026-11-24"]); m[77] = { ...m[77], live: true };
    a.eq(formingFrom(m, "5m", m[77].ts + 600), 77, "the live row");
    a.eq(formingFrom([], "1d", 1), 0);
  });

  t.test("item 27: a span's window counted back from the record's last bar; does the record hold it; what a view paints", a => {
    const d = dailyBars(600, "2026-11-25");
    const i2y = spanStartIndex(d, "2y", "1d");
    a.ok(d[i2y].time >= "2024-11-25" && d[i2y - 1].time < "2024-11-25", "2y: from the same day two years back: " + d[i2y].time);
    a.eq(spanStartIndex(d, "max", "1d"), 0);
    a.eq(spanStartIndex(d, "5d", "1d"), 595, "Nd on D: N bars");
    a.ok(coversSpan(d, "2y", "1d") && !coversSpan(d, "5y", "1d") && !coversSpan(d, "max", "1d") && coversSpan(d, "max", "1d", true));
    a.ok(coversSpan(d.slice(3), "2y", "1d"), "a first bar a few days after the span's first day still covers it");
    const m = fiveMin(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-23", "2026-11-24"]);
    a.eq(spanStartIndex(m, "2d", "5m"), 3 * 78, "2d: two sessions");
    a.ok(coversSpan(m, "5d", "5m") && !coversSpan(m, "10d", "5m"));
    // the slice: the first bar carries the close before it, the meta says what is painted
    const v = { symbol: "AAPL", interval: "1d", span: "2y" };
    const s = sliceForView(d, v);
    a.eq(s.from, i2y); a.eq(s.bars.length, 600 - i2y); a.eq(s.prevClose, d[i2y - 1].close);
    a.eq(s.bars[0].prevClose, d[i2y - 1].close); a.ok(!("prevClose" in d[i2y]), "the record's own bar is not changed");
    a.eq(s.bars[1], d[i2y + 1], "the other bars are the record's");
    const meta = sliceMeta({ range: "max", chartPreviousClose: 1, regularMarketPrice: 5, dataGranularity: "1d" }, v, s.prevClose);
    a.eq(meta.range, "2y"); a.eq(meta.chartPreviousClose, d[i2y - 1].close); a.eq(meta.regularMarketPrice, 5);
    const all = sliceForView(d, { symbol: "AAPL", interval: "1d", span: "max" });
    a.eq(all.from, 0); a.eq(all.bars.length, 600); a.eq(all.prevClose, null, "the record's start: nothing before");
  });

  t.test("item 27: the tail: one final bar of overlap before the last five (or the first that may be forming); none past Yahoo's limits, for FRED, or when it would be as long as the span", a => {
    const d = dailyBars(300, "2026-11-20"), nowS = utc(2026, 11, 26, 15);
    const v = { symbol: "AAPL", interval: "1d", span: "2y" };
    const p = tailPlan(d, v, { nowS, forming: 299 });
    a.eq(p.overlap, 300 - TAIL_BARS - 1, "the bar before the last five"); a.eq(p.period1, d[294].ts); a.eq(p.period2, TAIL_END); a.eq(p.overlapTime, d[294].time);
    a.eq(tailPlan(d, v, { nowS, forming: 290 }).overlap, 289, "a bar that may have been forming earlier is asked again too");
    a.eq(tailPlan(d.slice(0, 6), v, { nowS }), null, "too few bars");
    a.eq(tailPlan(d, { ...v, symbol: "FRED:DGS10" }, { nowS }), null, "a FRED series comes whole");
    a.eq(tailPlan(d, v, { nowS: d[294].ts + 600 * DAY }), null, "a tail of more than most of the span: the span itself");
    a.ok(tailPlan(d, { ...v, span: "max" }, { nowS: d[294].ts + 600 * DAY }), "Max: always the tail");
    const m = fiveMin(["2026-11-23", "2026-11-24"]);
    const v5 = { symbol: "AAPL", interval: "5m", span: "10d" };
    a.ok(tailPlan(m, v5, { nowS: m[150].ts + DAY }), "5m: within 60 days");
    a.eq(tailPlan(m, v5, { nowS: m[150].ts + 61 * DAY }), null, "5m: past Yahoo's 60 days");
    const v1 = { symbol: "AAPL", interval: "1m", span: "7d" };
    const m1 = m.map(b => ({ ...b }));
    a.ok(tailPlan(m1, v1, { nowS: m1[150].ts + 3 * DAY }), "1m: three days back is one request");
    a.eq(tailPlan(m1, v1, { nowS: m1[150].ts + 7 * DAY }), null, "1m: a request spans at most seven days");
  });

  t.test("item 27: a split since the copy: an event dated after it, or the bar of overlap on another price basis; then the span again", a => {
    const d = dailyBars(30, "2026-11-20"), dataAtMs = (d[29].ts + 3600) * 1000;
    const tail = d.slice(23).map(b => ({ ...b }));
    a.eq(splitAfterTail({ shown: d, tail, events: null, dataAtMs, overlapTime: d[23].time }), false, "the same basis");
    a.eq(splitAfterTail({ shown: d, tail, events: { splits: { [d[29].ts + DAY]: { date: d[29].ts + DAY, numerator: 4, denominator: 1 } } }, dataAtMs, overlapTime: d[23].time }), true, "a split after the copy's data");
    a.eq(splitAfterTail({ shown: d, tail, events: { splits: { [d[10].ts]: { date: d[10].ts, numerator: 4, denominator: 1 } } }, dataAtMs, overlapTime: d[23].time }), false, "one the copy already had");
    const split = tail.map(b => ({ ...b, open: b.open / 4, high: b.high / 4, low: b.low / 4, close: b.close / 4 }));
    a.eq(splitAfterTail({ shown: d, tail: split, events: null, dataAtMs, overlapTime: d[23].time }), true, "the bar of overlap at a quarter: a split Yahoo already applied");
    a.eq(splitAfterTail({ shown: d, tail: tail.slice(2), events: null, dataAtMs, overlapTime: d[23].time }), true, "they do not meet: nothing proves the same basis");
  });

  t.test("item 27: joining a record and newer bars: the factor seam moves, a split or a gap keeps only the newer bars", a => {
    const old = dailyBars(20, "2026-11-20", { af: () => 0.99 });
    const fresh = dailyBars(8, "2026-11-25", { af: i => i < 3 ? 0.97 : null });   // a dividend went ex in between
    const j = joinBars(old, fresh);
    const k = old.findIndex(b => b.time === fresh[0].time);
    a.eq(j.length, k + fresh.length, "the record's older bars, then every newer one");
    a.eq(j[k + 1], fresh[1], "after the common bar: the newer bars'");
    a.eq(json(j[k]), json(fresh[0]), "the common bar: the record's (fix round 1), on the newer factor basis");
    a.near(j[0].af, 0.99 * 0.97 / 0.99, 1e-12, "older factors on the newer basis (the seam's ratio)");
    a.eq(joinBars(old, dailyBars(8, "2026-11-25", { k: 0.25 })), null, "a split between them: null (never rescaled)");
    a.eq(joinBars(old.slice(0, 5), fresh), null, "no common bar");
    a.eq(json(joinBars(fresh, fresh)), json(fresh), "the same bars");
    a.eq(json(trimBars(fiveMin(["2026-09-01", "2026-11-24"]), "5m", utc(2026, 11, 26)).map(b => ymd(b.ts)).filter((x, i, l) => l.indexOf(x) === i)), json(["2026-11-24"]), "an intraday record keeps Yahoo's limit");
    a.eq(trimBars(dailyBars(50), "1d", utc(2026, 11, 26), 30).length, 30, "at most MAX_RECORD_BARS, the newest");
    a.ok(MAX_RECORD_BARS >= 25000, "room for a century of daily bars (^GSPC from 1927)");
  });

  t.test("item 27 fix round 1: where two runs meet, the stored whole week stays: a W range answer's first week cut short to its last day never replaces it", a => {
    const nowS = utc(2026, 11, 26, 20);
    // W bars from 2015 (Mondays), the whole history as a W Max visit or a backfill stores it
    const mon = []; for(let t = utc(2015, 1, 5, 14, 30); t <= utc(2026, 11, 23, 14, 30); t += 7 * DAY) mon.push(t);
    const week = (t, i) => ({ time: ymd(t), open: 100 + i, high: 110 + i, low: 90 + i, close: 105 + i, volume: 5000, ts: t });
    const full = mon.map(week);
    const rec = mergeRecord(null, { bars: full, meta: { regularMarketTime: nowS }, dataAt: nowS * 1000 - 7200000, atStart: true }, "1wk", nowS);
    // W 5Y loads range=10y: its first week starts on the range's first day (a Thursday), the same close, one day's range
    const k = mon.findIndex(t => t >= utc(2016, 11, 21)), cut = { ...full[k], open: 104 + k, high: 106 + k, low: 103 + k, volume: 900, ts: full[k].ts + 3 * DAY };
    const span = [cut, ...full.slice(k + 1).map(b => ({ ...b }))];
    const j = joinBars(full, span);
    a.eq(j.length, full.length); a.eq(json(j[k]), json(full[k]), "the stored week, whole");
    a.eq(j[k + 1], span[1], "the answer's bars after it");
    const m = mergeRecord(rec, { bars: span, meta: { regularMarketTime: nowS + 60 }, dataAt: nowS * 1000 }, "1wk", nowS);
    a.eq(m.bars.length, full.length); a.eq(json(m.bars[k]), json(full[k]), "written over the record: the whole week kept (O/H/L/V)");
    a.eq(m.atStart, true);
    // an older copy reaching further back meets the record at ITS first bar: that copy's whole week too
    const rec2 = mergeRecord(null, { bars: span, meta: { regularMarketTime: nowS }, dataAt: nowS * 1000 }, "1wk", nowS);
    const m2 = mergeRecord(rec2, { bars: full.slice(0, k + 5), meta: { regularMarketTime: utc(2017, 1, 1) }, dataAt: 1 }, "1wk", nowS);
    a.eq(m2.bars.length, full.length); a.eq(json(m2.bars[k]), json(full[k]), "the cut-short first week replaced by the whole one");
    // the stored LAST bar (it may have been forming) and a lone newer bar (a forming one updating it) take the newer copy
    const live = { ...full[full.length - 1], close: 999, high: 1000 };
    a.eq(joinBars(full, [live]).at(-1), live, "a lone newer bar updates the stored one");
    const lone = { ...full[k], close: full[k].close + 0.02 };
    a.eq(joinBars(full, [lone]).at(-1), lone, "a lone newer bar is the newer copy wherever it meets (it says nothing settled)");
    const last2 = [{ ...full[full.length - 1], close: full[full.length - 1].close + 0.01 }, { ...week(mon[mon.length - 1] + 7 * DAY, mon.length), time: "2026-11-30" }];
    a.eq(joinBars(full, last2).at(-2), last2[0], "the stored last bar: the newer copy");
  });

  t.test("item 27: writing a copy over the record: the newest wins from its first bar, older bars stay in front; an older copy only reaches back", a => {
    const nowS = utc(2026, 11, 26), meta = t => ({ regularMarketTime: t, symbol: "AAPL" });
    const long = dailyBars(100, "2026-11-20");
    const rec = mergeRecord(null, { bars: long, meta: meta(long[99].ts), events: { dividends: { 1: { amount: 0.2, date: 1 } } }, dataAt: 5000, atStart: true }, "1d", nowS);
    a.eq(rec.bars.length, 100); a.eq(rec.atStart, true);
    const newer = dailyBars(30, "2026-11-25");
    const m1 = mergeRecord(rec, { bars: newer, meta: meta(newer[29].ts), events: null, dataAt: 9000 }, "1d", nowS);
    a.eq(m1.bars[0], long[0], "the backfilled history kept"); a.eq(m1.bars[m1.bars.length - 1], newer[29]);
    a.eq(m1.atStart, true, "it still starts at the start of the data"); a.ok(m1.events?.dividends?.[1], "the older events kept");
    a.eq(m1.dataAt, 9000);
    // an older copy (another tab wrote since): no newer bar is replaced, it may reach further back only
    const older = dailyBars(150, "2026-11-10");
    const m2 = mergeRecord(m1, { bars: older, meta: meta(older[149].ts), events: null, dataAt: 100 }, "1d", nowS);
    a.eq(m2.bars[0], older[0], "further back"); a.eq(m2.bars[m2.bars.length - 1], newer[29], "the newest bars stay"); a.eq(m2.dataAt, 9000);
    a.eq(mergeRecord(m1, { bars: dailyBars(20, "2026-11-10"), meta: meta(1), dataAt: 1 }, "1d", nowS), null, "older and not further back: nothing to write");
    // a split: the newer bars alone
    const split = dailyBars(30, "2026-11-25", { k: 0.25 });
    const m3 = mergeRecord(m1, { bars: split, meta: meta(split[29].ts), dataAt: 9500 }, "1d", nowS);
    a.eq(m3.bars.length, 30, "the old basis is dropped"); a.eq(m3.atStart, false);
    // an equal copy keeps the later data time
    const m4 = mergeRecord(m1, { bars: newer, meta: meta(newer[29].ts), dataAt: 10 }, "1d", nowS);
    a.eq(m4.dataAt, 9000);
    a.eq(mergeRecord(m1, { bars: [] }, "1d", nowS), null);
  });

  t.test("item 27: a W/M bar completed from its earlier days (item 18's fill, the first day's ts) is newer than the trailing-row-only copy it replaces", a => {
    const nowS = utc(2026, 11, 26, 20);
    const months = ["2026-08-01", "2026-09-01", "2026-10-01"].map((d, i) => ({ time: d, open: 10 + i, high: 12 + i, low: 9 + i, close: 11 + i, volume: 5, ts: utc(+d.slice(0, 4), +d.slice(5, 7), 3, 13) }));
    const partial = { time: "2026-11-01", open: 3619.8, high: 3634.7, low: 3578.8, close: 3593.4, volume: 81328, ts: utc(2026, 11, 26, 4), partial: "2026-11-26" };
    const fill = { bucket: "2026-11-01", open: 3890, high: 4157.7, low: 3425.2, volume: 3681637, ts: utc(2026, 11, 2, 23), upTo: "2026-11-26" };
    const done = { time: "2026-11-01", open: 3890, high: 4157.7, low: 3425.2, close: 3593.4, volume: 3762965, ts: fill.ts, fill };
    const meta = { regularMarketTime: utc(2026, 11, 26, 18) };
    const rec = mergeRecord(null, { bars: [...months, partial], meta, dataAt: 1, atStart: true }, "1mo", nowS);
    const m = mergeRecord(rec, { bars: [...months, done], meta, dataAt: 2 }, "1mo", nowS);
    a.ok(m, "written"); a.eq(m.bars[3], done, "the completed bar replaces the one-day bar"); a.eq(m.atStart, true);
    a.eq(mergeRecord(m, { bars: months, meta: { regularMarketTime: utc(2026, 11, 1) }, dataAt: 3 }, "1mo", nowS), null, "fewer periods: an older copy");
  });

  t.test("item 27: the backfill's chunk from the record: the bars before the first on screen, with the bar of overlap", a => {
    const d = dailyBars(100, "2026-11-20");
    const o = olderFromRecord(d, d[60].ts, d[20].ts);
    a.eq(o.bars.length, 41); a.eq(o.bars[0], d[20]); a.eq(o.bars[40], d[60], "the overlap bar last");
    a.eq(o.prevClose, d[19].close); a.eq(o.complete, true, "the whole window");
    const p = olderFromRecord(d, d[60].ts, d[0].ts - 30 * DAY);
    a.eq(p.bars[0], d[0]); a.eq(p.complete, false, "the record starts after the window: more may come from the network");
    a.eq(olderFromRecord(d, d[60].ts, d[0].ts - 30 * DAY, true).complete, true, "unless it is the start of the data");
    a.eq(olderFromRecord(d, d[0].ts, null), null, "nothing older");
    a.eq(olderFromRecord(d, d[60].ts + 1, null), null, "no common bar");
  });

  t.test("item 27: eviction: least recently used symbols first, above 60 or above the bytes; the one being written stays", a => {
    const syms = [{ sym: "A", usedAt: 3, bytes: 10 }, { sym: "B", usedAt: 1, bytes: 10 }, { sym: "C", usedAt: 2, bytes: 10 }];
    a.eq(json(evictPlan(syms, { max: 2 })), json(["B"]));
    a.eq(json(evictPlan(syms, { max: 5, maxBytes: 15 })), json(["B", "C"]));
    a.eq(json(evictPlan(syms, { max: 2, keep: "B" })), json(["C"]), "B is being written");
    a.eq(json(evictPlan(syms, { max: 3 })), "[]");
    const p = packBars(dailyBars(1000));
    a.ok(recordBytes(p, {}, null) > 1000 * 50, "about the columns' bytes");
    const rows = [{ date: "2026-01-02", value: 4.1 }, { date: "2026-01-05", value: null }];
    a.eq(json(unpackRows(packRows(rows))), json(rows), "FRED rows by columns");
  });

  t.test("cached data index lists intervals, sessions and FRED observations without unpacking chart data", async a => {
    const store = createBarStore({ idb: fakeIndexedDB() });
    await store.put("ABC|1d", {bars:dailyBars(3)});
    await store.put("XYZ|5m|ext", {bars:dailyBars(4)});
    await store.putFred("DGS10", { rows: [{date:"2024-05-01", value:0}], at:10 });
    const list = await store.inventory();
    a.eq(list.length, 3); a.eq(store.stats.reads, 0);
    a.ok(list.every(x => x.bytes > 0));
    a.ok(list.find(x => x.key === "XYZ|5m|ext").ext);
    a.eq(list.find(x => x.observations).sym, "FRED:DGS10");
    await store.clear();
    a.eq((await store.inventory()).length, 0);
    store.close();
  });

  t.test("clearing the cache settles even coalesced queued writes", async a => {
    const store = createBarStore({ idb: fakeIndexedDB() });
    await store.open();
    const writes = ["A|1d", "B|1d", "B|1d"].map(k => store.put(k, {bars:dailyBars(2)}));
    writes.push(store.putFred("DGS10", { rows:[{date:"2024-05-01", value:1}] }));
    const cleared = store.clear();
    const answers = await Promise.race([Promise.all(writes), new Promise(r => setTimeout(() => r([]), 1000))]);
    a.eq(answers.length, 4);
    a.eq(answers.slice(1).join(), "false,false,false");
    a.ok(await cleared);
    a.eq((await store.inventory()).length, 0);
    store.close();
  });

  t.test("item 27: the store over IndexedDB (fake): write, read, merge in one transaction, the 60-symbol cap, the size, clear", async a => {
    const idb = fakeIndexedDB(); let now = utc(2026, 11, 20, 15, 30) * 1000;     // an hour after the last bar's open
    const s = createBarStore({ idb, name: "t1", now: () => now, maxSymbols: 3 });
    a.eq(await s.open(), true); a.ok(s.available());
    const d = dailyBars(50, "2026-11-20");
    a.eq(await s.put("AAPL|1d", { bars: d, meta: { regularMarketTime: d[49].ts }, events: null, dataAt: now, fetchedAt: now, atStart: true }), true);
    const r = await s.get("AAPL|1d");
    a.eq(r.bars.length, 50); a.eq(json(r.bars), json(d)); a.eq(r.atStart, true); a.eq(r.fetchedAt, now); a.eq(r.forming, 49, "its last bar may still have been forming");
    a.eq(await s.get("NONE|1d"), null);
    // a newer copy is merged into it
    const n = dailyBars(10, "2026-11-25"); now += 1000;
    await s.put("AAPL|1d", { bars: n, meta: { regularMarketTime: n[9].ts }, dataAt: now });
    const r2 = await s.get("AAPL|1d");
    a.eq(r2.bars[0].time, d[0].time); a.eq(r2.bars[r2.bars.length - 1].time, n[9].time); a.eq(r2.atStart, true);
    // more than 3 symbols: the least recently used goes (AAPL was read since, so MSFT goes first)
    for(const sym of ["MSFT", "SPY"]){ now += 1000; await s.put(`${sym}|1d`, { bars: d, meta: {}, dataAt: now }); }
    now += 1000; await s.get("AAPL|1d");
    now += 1000; await s.put("QQQ|1d", { bars: d, meta: {}, dataAt: now });
    a.eq(await s.get("MSFT|1d"), null, "evicted: the least recently used"); a.ok(await s.get("AAPL|1d"), "read since: kept");
    a.ok(await s.get("SPY|1d") && await s.get("QQQ|1d"));
    const size = await s.size();
    a.eq(size.symbols, 3); a.eq(size.records, 3); a.ok(size.bytes > 0);
    // two records of one symbol count once
    now += 1000; await s.put("AAPL|5m", { bars: fiveMin(["2026-11-24"]), meta: {}, dataAt: now });
    a.eq((await s.size()).symbols, 3); a.eq((await s.size()).records, 4);
    a.eq(await s.clear(), true); a.eq((await s.size()).symbols, 0); a.eq(await s.get("AAPL|1d"), null);
    // FRED rows
    a.eq(await s.putFred("dgs10", { rows: [{ date: "2026-11-20", value: 4.1 }], at: 5 }), true);
    a.eq(json(await s.getFred("DGS10")), json({ rows: [{ date: "2026-11-20", value: 4.1 }], at: 5 }));
    a.eq(await s.putFred("DGS10", { rows: [{ date: "2026-11-19", value: 4 }], at: 1 }), false, "an older copy is not written over a newer one");
  });

  t.test("item 27: the store fails quietly: no IndexedDB, a refused open, a write over the quota (the oldest third goes, then once more), another format", async a => {
    const none = createBarStore({ idb: null });
    a.eq(await none.open(), false); a.eq(await none.get("A|1d"), null); a.eq(await none.put("A|1d", { bars: dailyBars(5) }), false); a.eq(await none.size(), null);
    const idb = fakeIndexedDB(); idb.failOpen = "UnknownError";
    const s = createBarStore({ idb, name: "t2" });
    a.eq(await s.open(), false); a.eq(await s.get("A|1d"), null, "a failed open: null, the network goes on");
    // quota: room for about two records; the third write drops the oldest third and is tried once more
    const q = fakeIndexedDB(); let now = 1;
    const st = createBarStore({ idb: q, name: "t3", now: () => now });
    const d = dailyBars(300);
    for(const sym of ["A", "B"]){ now++; await st.put(`${sym}|1d`, { bars: d, meta: {}, dataAt: now }); }
    const used = JSON.stringify([...q.dbs.get("t3").stores.get(STORE_BARS).data.values()], (k, x) => ArrayBuffer.isView(x) ? Array.from(x) : x).length;
    q.quota = used * 1.3;
    now++;
    a.eq(await st.put("C|1d", { bars: d, meta: {}, dataAt: now }), true, "written after the oldest symbol went");
    a.eq(st.stats.quota, 1); a.eq(await st.get("A|1d"), null, "A, the oldest, went"); a.ok(await st.get("C|1d"));
    q.quota = 10;
    a.eq(await st.put("D|1d", { bars: d, meta: {}, dataAt: now }), false, "no room even then: given up quietly");
    // a record of another format is not read
    q.quota = Infinity;
    q.dbs.get("t3").stores.get(STORE_BARS).data.set("X|1d", { key: "X|1d", format: FORMAT + 1, bars: packBars(d) });
    a.eq(await st.get("X|1d"), null);
  });

  t.test("item 27: a second tab upgrading the database: this one closes its connection at once (versionchange) and works without the cache; an older version refused; a blocked open falls back", async a => {
    const idb = fakeIndexedDB();
    const one = createBarStore({ idb, name: "t4", version: 1 });
    a.eq(await one.open(), true);
    await one.put("A|1d", { bars: dailyBars(10), meta: {}, dataAt: 1 });
    // a newer build (version 2) opens: the old tab's connection closes, the upgrade is not blocked
    const two = createBarStore({ idb, name: "t4", version: 2 });
    a.eq(await two.open(), true, "not blocked by the older tab");
    a.eq(one.stats.versionChanges, 1); a.eq(one.available(), false, "the older tab closed its connection");
    a.eq(await one.get("A|1d"), null, "and works without the cache (its version is refused now)");
    a.eq(one.state().failed, true);
    // a tab that does not let go (no versionchange handler of ours): the open is blocked, the caller is answered at once
    const third = fakeIndexedDB();
    const reqOld = third.open("t5", 1); await new Promise(r => { reqOld.onsuccess = r; reqOld.onupgradeneeded = ev => { ev.target.result.createObjectStore("x", { keyPath: "k" }); }; });
    const blocked = createBarStore({ idb: third, name: "t5", version: 2 });
    a.eq(await blocked.open(), false, "blocked: no cache for now");
    a.eq(blocked.state().blocked, true);
    reqOld.result.close(); for(let i = 0; i < 5; i++) await tick();
    a.eq(blocked.available(), true, "once the other tab let go, the upgrade ran and the cache is there");
  });

  if(typeof indexedDB !== "undefined" && typeof window !== "undefined"){
    t.test("item 27 (browser): the store over the real IndexedDB: write, merge, read back, clear (a database of its own, deleted)", async a => {
      const name = "chartdesk-history-selftest-" + Math.random().toString(36).slice(2);
      const s = createBarStore({ idb: indexedDB, name });
      try{
        a.eq(await s.open(), true);
        const d = dailyBars(400, "2026-11-20", { af: i => i < 100 ? 0.95 : null });
        a.eq(await s.put("AAPL|1d", { bars: d, meta: { regularMarketTime: d[399].ts }, dataAt: 1, atStart: true }), true);
        const n = dailyBars(10, "2026-11-25");
        await s.put("AAPL|1d", { bars: n, meta: { regularMarketTime: n[9].ts }, dataAt: 2 });
        const r = await s.get("AAPL|1d");
        a.eq(r.bars[0].time, d[0].time); a.eq(r.bars[r.bars.length - 1].time, n[9].time); a.near(r.bars[0].af, 0.95, 1e-12);
        a.eq((await s.size()).records, 1);
        await s.clear(); a.eq(await s.get("AAPL|1d"), null);
      } finally {
        s.close();
        await new Promise(res => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => res(); });
      }
    });
  }

  t.test("item 27: a parsed Yahoo answer survives the columns unchanged (the bars a disk paint draws are the bars a load draws)", a => {
    const ts = [utc(2026, 11, 24, 14, 30), utc(2026, 11, 25, 14, 30)];
    const res = { meta: { gmtoffset: -18000, exchangeTimezoneName: "America/New_York", regularMarketTime: ts[1] + 3600 }, timestamp: ts,
                  indicators: { quote: [{ open: [1, 2], high: [2, 3], low: [0.5, 1.5], close: [1.5, 2.5], volume: [10, 20] }], adjclose: [{ adjclose: [1.4, 2.5] }] } };
    const bars = parseCandles(res, "1d");
    a.eq(json(unpackBars(packBars(bars))), json(bars));
  });
}
