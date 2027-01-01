/* Item 10: the schema-2 user-data document (js/userdata.js): defaults, normalisation, the legacy
   cd.* migration, live state <-> document, hashing and the three-way merge, backup checks. */
import { defaultDoc, normalizeDoc, migrateLocal, readLegacy, localhostVariant, stateFromDoc,
         writeStateToDoc, setFlatSymbols, flatSymbols, activeList, contentHash, sameContent, unitsOf,
         reconcile, checkBackup, summaryOf, backupFileName, IND_SPEC, LEGACY_DATA_KEYS, SCHEMA } from "../js/userdata.js";
import { DEFAULT_WATCH } from "../js/state.js";

const clone = v => JSON.parse(JSON.stringify(v));
function memStore(init = {}){
  const m = new Map(Object.entries(init));
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), map: m };
}
const legacyStore = extra => memStore({
  "cd.symbol": '"AAPL"', "cd.interval": '"1wk"', "cd.range": '"5y"', "cd.type": '"line"',
  "cd.ind": JSON.stringify({ vol: false, sma20: true, sma50: false, rsi: true, macd: true }),
  "cd.theme": '"light"', "cd.watch": JSON.stringify(["SPY", "AAPL", "BTC-USD", "bad sym", "AAPL"]),
  "cd.scaleLog": "true", "cd.scalePct": "false", "cd.watchOpen": "false",
  "cd.drawings": JSON.stringify({ "AAPL|1d": [{ type: "hline", price: 330 }, { type: "trend", t1: "2026-09-02", p1: 300, t2: "2026-11-03", p2: 340 }],
                                  "AAPL|1wk": [{ type: "hline", price: 330.02 }], "MSFT": [{ id: "d7", type: "hline", price: 400, color: "#2962ff" }] }),
  ...extra });

export default function(t){
  t.test("schema 2 holds every section items 28-35 need, all with their types", a => {
    const d = defaultDoc();
    a.eq(d.schema, 2); a.eq(SCHEMA, 2);
    for(const k of ["settings", "view", "drawings", "portfolio", "notes", "theses"]) a.ok(d[k] && typeof d[k] === "object" && !Array.isArray(d[k]), k);
    for(const k of ["indicators", "watchlists", "alerts", "alertLog", "layouts"]) a.ok(Array.isArray(d[k]), k);
    a.ok(Array.isArray(d.portfolio.accounts) && Array.isArray(d.portfolio.transactions) && Array.isArray(d.portfolio.importMappings));
    for(const k of ["theme", "timezone", "upColor", "downColor", "polling", "sound", "defaultInterval", "defaultRange", "privacy", "benchmark"])
      a.ok(k in d.settings, "settings." + k);
    for(const k of ["symbol", "interval", "range", "type", "scaleLog", "scalePct", "totalReturn", "prepost", "sidebarOpen", "sidebarTab", "sidebarWidth", "paneHeights"])
      a.ok(k in d.view, "view." + k);
    const w = d.watchlists[0];
    a.eq(d.activeWatchlist, w.id);
    for(const k of ["id", "name", "sections", "sort", "flags", "column"]) a.ok(k in w, "watchlist." + k);
    for(const k of ["id", "name", "symbols", "collapsed"]) a.ok(k in w.sections[0], "section." + k);
    a.eq(flatSymbols(w).join(), DEFAULT_WATCH.join());
    // item 36: the fixed toggles, then the instances (SMA 20 and SMA 50, the old defaults)
    a.eq(d.indicators.map(x => x.id).join(), [...IND_SPEC.map(x => x[0]), "sma20", "sma50"].join());
    a.ok(d.indicators.filter(x => IND_SPEC.some(s => s[0] === x.id)).every(x => "kind" in x && "params" in x && "color" in x && typeof x.visible === "boolean"));
    a.eq(JSON.stringify(d.indicators.slice(-2)), JSON.stringify([{ id: "sma20", kind: "sma", params: { n: 20 }, tone: "sma20", visible: true },
                                                                  { id: "sma50", kind: "sma", params: { n: 50 }, tone: "sma50", visible: true }]));
  });
  t.test("normalizeDoc fills defaults, keeps unknown sections, drops keys/backup, is idempotent", a => {
    const raw = { schema: 2, updatedAt: "2026-11-14T10:00:00Z", settings: { theme: "light", extra: 5 },
      view: { symbol: "QQQ", paneHeights: { rsi: 150 } }, watchlists: [{ name: "A", sections: [{ symbols: ["SPY", "", 3, "SPY", "QQQ"] }] }, 7],
      activeWatchlist: "nope", drawings: "bad", alerts: { x: 1 }, futureSection: { a: [1, 2] }, keys: { telegram: { token: "x" } },
      backup: { kind: "browser" }, indicators: [{ id: "mine", kind: "kama", visible: 1 }, { id: "rsi", visible: true }] };
    const d = normalizeDoc(raw);
    a.eq(d.settings.theme, "light"); a.eq(d.settings.extra, 5); a.eq(d.settings.sound, true);
    a.eq(d.view.symbol, "QQQ"); a.eq(d.view.interval, "1d"); a.eq(d.view.paneHeights.rsi, 150); a.eq(d.view.paneHeights.macd, 118);
    a.eq(d.watchlists.length, 1); a.eq(d.watchlists[0].id, "w1"); a.eq(flatSymbols(d.watchlists[0]).join(), "SPY,QQQ");
    a.eq(d.activeWatchlist, "w1");
    a.eq(JSON.stringify(d.drawings), "{}"); a.ok(Array.isArray(d.alerts) && !d.alerts.length);
    a.eq(JSON.stringify(d.futureSection), JSON.stringify({ a: [1, 2] }));
    a.ok(!("keys" in d) && !("backup" in d));
    // item 36: the toggles first; an entry of a kind this version does not know is kept (last) for the version that
    // wrote it; an old toggle's entry without a kind is dropped
    const mine = d.indicators.find(x => x.id === "mine");
    a.ok(mine && mine.visible === true && mine.kind === "kama" && d.indicators[d.indicators.length - 1] === mine);
    a.ok(!d.indicators.some(x => x.id === "rsi"), "an old toggle without its kind: nothing to keep");
    a.ok(d.indicators.find(x => x.id === "rs") && !d.indicators.find(x => x.id === "rs").visible, "missing toggles appended off");
    a.eq(JSON.stringify(normalizeDoc(d)), JSON.stringify(d), "idempotent");
    a.eq(JSON.stringify(normalizeDoc(null)), JSON.stringify(defaultDoc()));
  });
  t.test("item 16: the Earnings toggle is in schema 2's indicators, on in a document written before it existed, and kept when turned off", a => {
    a.eq(JSON.stringify(defaultDoc().indicators.find(x => x.id === "earnings")), JSON.stringify({ id: "earnings", kind: "earnings", params: {}, color: null, visible: true }));
    // a document saved by the build before item 16: every toggle but earnings
    const old = defaultDoc(); old.indicators = old.indicators.filter(x => x.id !== "earnings");
    old.indicators.find(x => x.id === "rs").visible = false;
    const d = normalizeDoc(old);
    a.eq(d.indicators.find(x => x.id === "earnings").visible, true, "added on, as the user would have had it");
    a.eq(d.indicators.find(x => x.id === "rs").visible, false);
    a.eq(stateFromDoc(d).ind.earnings, true);
    // turned off and saved: stays off through every later normalisation
    const st = { ...stateFromDoc(d) }; st.ind = { ...st.ind, earnings: false };
    const off = normalizeDoc(writeStateToDoc(clone(d), st, ["ind"]));
    a.eq(off.indicators.find(x => x.id === "earnings").visible, false);
    a.eq(stateFromDoc(off).ind.earnings, false, "off after a reload");
    a.eq(stateFromDoc(normalizeDoc(off)).ind.earnings, false);
  });
  t.test("migrateLocal: the old cd.* keys become one schema-2 document", a => {
    const L = readLegacy(legacyStore());
    a.ok(L.present);
    a.eq(Object.keys(L.raw).length, LEGACY_DATA_KEYS.length);
    const d = migrateLocal(L.get);
    a.eq(d.view.symbol, "AAPL"); a.eq(d.view.interval, "1wk"); a.eq(d.view.range, "5y"); a.eq(d.view.type, "line");
    a.eq(d.view.scaleLog, true); a.eq(d.view.scalePct, false); a.eq(d.view.sidebarOpen, false);
    a.eq(d.settings.theme, "light");
    const vis = Object.fromEntries(d.indicators.map(x => [x.id, x.visible]));
    a.eq(vis.vol, false); a.eq(vis.events, true);
    // item 36: the old toggles that were on are instances of their ids (SMA 50 was off: none)
    a.eq(d.indicators.filter(x => x.tone).map(x => `${x.id}:${x.kind}:${JSON.stringify(x.params)}`).join(), 'sma20:sma:{"n":20},rsi:rsi:{"n":14},macd:macd:{"f":12,"s":26,"sig":9}');
    a.eq(flatSymbols(activeList(d)).join(), "SPY,AAPL,BTC-USD");          // the bad and the repeated one dropped
    // drawings: item 5's migration (SYM|interval -> SYM, hline 330.02 de-duplicated, D trend keeps legacyIv)
    a.eq(Object.keys(d.drawings).sort().join(), "AAPL,MSFT");
    a.eq(d.drawings.AAPL.filter(x => x.type === "hline").length, 1);
    const tr = d.drawings.AAPL.find(x => x.type === "trend");
    a.ok(tr && tr.legacyIv === "1d" && Number.isFinite(tr.t1));
    a.eq(d.drawings.MSFT[0].id, "d7");
    const s = stateFromDoc(d);
    a.eq(s.symbol, "AAPL"); a.eq(s.watchOpen, false); a.eq(s.indicators.map(x => x.id).join(), "sma20,rsi,macd"); a.eq(s.theme, "light");
    // bad values fall back; a range without an interval follows the interval's default
    const bad = migrateLocal(readLegacy(memStore({ "cd.symbol": '"a b"', "cd.interval": '"5m"', "cd.range": '"forever"', "cd.type": '"heikin"', "cd.theme": '"blue"' })).get);
    a.eq(bad.view.symbol, "SPY"); a.eq(bad.view.interval, "5m"); a.eq(bad.view.range, "5d"); a.eq(bad.view.type, "candles"); a.eq(bad.settings.theme, "dark");
    a.ok(!readLegacy(memStore({ "cd.proxyIdx": "2", "cd.carryDone": '"x"', "cd.userdata": "{}", "cd.someLaterKey": "1" })).present,
      "proxyIdx alone, device keys and unknown keys are not legacy data");
  });
  t.test("localhostVariant: carryConflicts become their own document", a => {
    const L = readLegacy(legacyStore({ "cd.carryConflicts": JSON.stringify({ at: "2026-11-14T00:00:00Z", keys: { "cd.symbol": '"MSFT"', "cd.watch": '["QQQ"]' } }) }));
    const v = localhostVariant(L);
    a.eq(v.view.symbol, "MSFT"); a.eq(flatSymbols(activeList(v)).join(), "QQQ"); a.eq(v.view.interval, "1wk", "other keys from this browser");
    a.eq(localhostVariant(readLegacy(legacyStore())), null);
    a.eq(localhostVariant(readLegacy(legacyStore({ "cd.carryConflicts": '{"at":"x","keys":{"cd.other":"1"}}' }))), null);
  });
  t.test("live state <-> document, watchlist sections kept", a => {
    const d = defaultDoc();
    const st = { ...stateFromDoc(d), symbol: "NVDA", interval: "5m", range: "5d", type: "area", scaleLog: false, scalePct: true,
                 watchOpen: false, theme: "light", ind: { ...stateFromDoc(d).ind, vol: false }, watch: ["SPY", "NVDA"],
                 // item 36: the instances, in their order, with their own looks
                 indicators: [...stateFromDoc(d).indicators, { id: "i1", kind: "bb", params: { n: 10, mult: 1.5 }, tone: "bb", colors: { mid: "#ff9800" }, width: 2, style: "dotted", tf: ["min", "hour"] }] };
    writeStateToDoc(d, st, ["view", "theme", "ind", "watch"]);
    const back = stateFromDoc(d);
    for(const k of ["symbol", "interval", "range", "type", "scaleLog", "scalePct", "watchOpen", "theme"]) a.eq(back[k], st[k], k);
    a.eq(JSON.stringify(back.ind), JSON.stringify(st.ind)); a.eq(back.watch.join(), "SPY,NVDA");
    a.eq(JSON.stringify(back.indicators), JSON.stringify(st.indicators), "item 36: the instances round-trip");
    const list = { id: "w1", name: "M", sections: [{ id: "s1", name: "Idx", symbols: ["SPY", "QQQ"] }, { id: "s2", name: "Stk", symbols: ["AAPL", "MSFT"] }] };
    setFlatSymbols(list, ["QQQ", "AAPL", "MSFT", "TSLA"]);
    a.eq(list.sections[0].symbols.join(), "QQQ"); a.eq(list.sections[1].symbols.join(), "AAPL,MSFT,TSLA");
    a.eq(flatSymbols(list).join(), "QQQ,AAPL,MSFT,TSLA");
    const only = stateFromDoc(normalizeDoc({ schema: 2, view: { interval: "1wk", range: "zzz", type: "renko", symbol: "x y" } }));
    a.eq(only.range, "5y"); a.eq(only.type, "candles"); a.eq(only.symbol, "SPY");
  });
  t.test("item 42: theme and up/down scheme in schema-2 settings; the system preference on the first run only", a => {
    const d = defaultDoc();
    a.eq(d.schema, 2, "no schema bump");
    a.eq(d.settings.theme, null, "a new document has no theme chosen yet");
    a.eq(d.settings.scheme, "green-red");
    // first run: the system's light/dark; the caller (main.js) saves it, so it is no longer a first run
    a.eq(stateFromDoc(d, { prefers: "light" }).theme, "light"); a.eq(stateFromDoc(d, { prefers: "dark" }).theme, "dark");
    a.eq(stateFromDoc(d).theme, "dark", "no preference given: dark");
    const st = { ...stateFromDoc(d, { prefers: "light" }) };
    writeStateToDoc(d, st, ["theme"]);
    a.eq(d.settings.theme, "light", "saved");
    a.eq(stateFromDoc(d, { prefers: "dark" }).theme, "light", "the saved choice wins over a later system change");
    // every theme and scheme round-trips; unknown values fall back
    for(const theme of ["dark", "light", "midnight", "gold"]) for(const scheme of ["green-red", "blue-orange", "mono"]){
      const x = defaultDoc();
      writeStateToDoc(x, { ...stateFromDoc(x), theme, scheme }, ["theme"]);
      const back = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(x))), { prefers: "light" });
      a.eq(back.theme + "/" + back.scheme, theme + "/" + scheme, "round trip");
    }
    const odd = normalizeDoc({ schema: 2, settings: { theme: "sepia", scheme: "rainbow" } });
    a.eq(stateFromDoc(odd, { prefers: "light" }).theme, "dark", "an unknown saved theme is dark, not the system's");
    a.eq(stateFromDoc(odd).scheme, "green-red");
    a.eq(odd.settings.theme, "sepia", "the document itself keeps what it holds");
    // a document saved before item 42 (theme always set, no scheme) keeps its theme
    const old = normalizeDoc({ schema: 2, settings: { theme: "dark" } });
    a.eq(stateFromDoc(old, { prefers: "light" }).theme, "dark"); a.eq(old.settings.scheme, "green-red");
    // old per-key data was dark unless switched: never a first run
    a.eq(migrateLocal(readLegacy(memStore({ "cd.symbol": '"AAPL"' })).get).settings.theme, "dark");
    // the scheme is its own unit for the three-way merge (settings are merged per key)
    const u = unitsOf(d);
    a.ok("settings\nscheme" in u && "settings\ntheme" in u);
  });
  t.test("contentHash ignores updatedAt and key order; unitsOf splits map sections per key", a => {
    const x = defaultDoc(), y = clone(x);
    y.updatedAt = "2030-01-01T00:00:00Z";
    a.ok(sameContent(x, y));
    const z = { ...clone(x), settings: Object.fromEntries(Object.entries(x.settings).reverse()) };
    a.eq(contentHash(z), contentHash(x));
    y.drawings = { AAPL: [{ id: "d1", type: "hline", price: 1 }] };
    a.ok(!sameContent(x, y));
    const u = unitsOf(y);
    a.ok("drawings\nAAPL" in u && "settings\ntheme" in u && "watchlists" in u && !("updatedAt" in u) && !("schema" in u));
  });
  t.test("reconcile: no server copy, no local copy, never-synced copies", a => {
    const loc = defaultDoc(); loc.view.symbol = "AAPL";
    let r = reconcile({ local: null, server: null, base: null });
    a.eq(r.action, "none"); a.ok(sameContent(r.doc, defaultDoc()));
    r = reconcile({ local: loc, server: null, base: null });
    a.eq(r.action, "upload"); a.eq(r.doc.view.symbol, "AAPL");
    r = reconcile({ local: loc, server: null, base: unitsOf(defaultDoc()) });     // file deleted on disk: re-upload, nothing lost
    a.eq(r.action, "upload"); a.eq(r.doc.view.symbol, "AAPL");
    const srv = defaultDoc(); srv.watchlists[0].sections[0].symbols.push("ZZZ");
    r = reconcile({ local: null, server: srv, base: null });
    a.eq(r.action, "adopt"); a.ok(sameContent(r.doc, srv));
    r = reconcile({ local: loc, server: srv, base: null });                        // differs, never synced: keep then replace
    a.eq(r.action, "adopt"); a.ok(r.keepLocal); a.ok(sameContent(r.doc, srv));
    r = reconcile({ local: clone(srv), server: srv, base: null });                 // the same: nothing to keep
    a.ok(!r.keepLocal); a.eq(r.action, "adopt");
    r = reconcile({ local: defaultDoc(), server: srv, base: null });               // just the defaults: nothing to keep
    a.ok(!r.keepLocal);
  });
  t.test("reconcile: three-way merge per unit, conflicts go to this browser", a => {
    const b = defaultDoc();
    b.drawings = { AAPL: [{ id: "d1", type: "hline", price: 300 }], MSFT: [{ id: "d2", type: "hline", price: 400 }] };
    const base = unitsOf(b);
    // not dirty, server moved on -> adopt it
    const srv = clone(b); srv.watchlists[0].sections[0].symbols.push("NFLX"); srv.settings.theme = "light";
    let r = reconcile({ local: clone(b), server: srv, base });
    a.eq(r.action, "adopt"); a.ok(sameContent(r.doc, srv)); a.eq(r.conflicts.length, 0);
    // local-only change -> upload it
    const loc = clone(b); loc.drawings.AAPL.push({ id: "d3", type: "hline", price: 310 });
    r = reconcile({ local: loc, server: clone(b), base });
    a.eq(r.action, "upload"); a.eq(r.doc.drawings.AAPL.length, 2);
    // disjoint changes merge: AAPL drawings here, MSFT drawings + theme + watchlist there
    const s2 = clone(srv); s2.drawings.MSFT = [{ id: "d2", type: "hline", price: 401 }];
    r = reconcile({ local: loc, server: s2, base });
    a.eq(r.action, "upload"); a.eq(r.conflicts.length, 0);
    a.eq(r.doc.drawings.AAPL.length, 2); a.eq(r.doc.drawings.MSFT[0].price, 401);
    a.eq(r.doc.settings.theme, "light"); a.ok(flatSymbols(activeList(r.doc)).includes("NFLX"));
    // a symbol's drawings deleted on one side, untouched on the other -> deleted
    const s3 = clone(b); delete s3.drawings.MSFT;
    r = reconcile({ local: loc, server: s3, base });
    a.ok(!("MSFT" in r.doc.drawings)); a.eq(r.doc.drawings.AAPL.length, 2);
    // the same unit changed differently on both sides -> conflict, this browser's version wins
    const s4 = clone(b); s4.drawings.AAPL = [{ id: "d9", type: "hline", price: 999 }];
    r = reconcile({ local: loc, server: s4, base });
    a.eq(r.conflicts.join(), "drawings\nAAPL"); a.eq(r.action, "upload"); a.eq(r.doc.drawings.AAPL.length, 2);
    // both sides made the same change -> no conflict
    r = reconcile({ local: loc, server: clone(loc), base });
    a.eq(r.action, "adopt"); a.eq(r.conflicts.length, 0);
    // per-setting merge: theme here, sound there
    const l5 = clone(b); l5.settings.theme = "light"; const s5 = clone(b); s5.settings.sound = false;
    r = reconcile({ local: l5, server: s5, base });
    a.eq(r.doc.settings.theme, "light"); a.eq(r.doc.settings.sound, false); a.eq(r.conflicts.length, 0);
    // converges: after this browser uploads, the other side (not dirty) adopts it
    const after = reconcile({ local: clone(s5), server: r.doc, base: unitsOf(s5) });
    a.eq(after.action, "adopt"); a.ok(sameContent(after.doc, r.doc));
  });
  t.test("item 37 fix round 2: the highest drawing id given out (drawSeq) travels with the document; drawn on both sides it is the higher one, never a conflict; a bad value is dropped", a => {
    const b = defaultDoc(); b.drawings = { AAPL: [{ id: "d1", type: "hline", price: 300 }] }; b.drawSeq = 4;
    const base = unitsOf(b);
    a.ok("drawSeq" in base, "a unit of its own");
    const loc = clone(b); loc.drawSeq = 6; loc.drawings.AAPL.push({ id: "d6", type: "hline", price: 310 });
    const srv = clone(b); srv.drawSeq = 9; srv.drawings.MSFT = [{ id: "d9", type: "hline", price: 400 }];
    let r = reconcile({ local: loc, server: srv, base });
    a.eq(r.conflicts.length, 0, "no conflict"); a.eq(r.doc.drawSeq, 9, "the higher of the two"); a.eq(r.action, "upload");
    r = reconcile({ local: srv, server: loc, base }); a.eq(r.doc.drawSeq, 9, "whichever side has it");
    const only = clone(b); only.drawSeq = 7;
    r = reconcile({ local: clone(b), server: only, base }); a.eq(r.action, "adopt"); a.eq(r.doc.drawSeq, 7, "only the other side drew: taken");
    a.eq(normalizeDoc({ ...clone(b), drawSeq: 12 }).drawSeq, 12, "kept by normalizeDoc");
    for(const bad of ["7", -1, 2.5, null, 1e300]) a.ok(!("drawSeq" in normalizeDoc({ ...clone(b), drawSeq: bad })), "dropped: " + bad);
    a.ok(!("drawSeq" in defaultDoc()), "none in a new document");
  });
  t.test("checkBackup: validation errors, keys, summary", a => {
    a.ok(!checkBackup(null).ok); a.ok(!checkBackup([]).ok);
    a.ok(/no schema/.test(checkBackup({ watchlists: [] }).error));
    a.ok(/newer ChartDesk/.test(checkBackup({ schema: 3 }).error));
    a.ok(!checkBackup({ schema: 1 }).ok); a.ok(!checkBackup({ schema: "2" }).ok);
    a.ok(/watchlists/.test(checkBackup({ schema: 2, watchlists: {} }).error));
    a.ok(/settings/.test(checkBackup({ schema: 2, settings: [] }).error));
    a.ok(/drawings of AAPL/.test(checkBackup({ schema: 2, drawings: { AAPL: {} } }).error));
    a.ok(!checkBackup({ schema: 2, keys: "x" }).ok);
    const raw = defaultDoc(); raw.updatedAt = "2026-11-14T12:00:00Z";
    raw.drawings = { AAPL: [{ id: "d1", type: "hline", price: 1 }, { id: "d2", type: "hline", price: 2 }], MSFT: [{ id: "d3", type: "hline", price: 3 }] };
    raw.portfolio.transactions = [{ id: "t1" }]; raw.notes = { AAPL: [{ id: "n1" }, { id: "n2" }] };
    const d = normalizeDoc(raw);                               // hlines get their default colour
    a.eq(d.drawings.AAPL[0].color, "#2962ff");
    const ok = checkBackup({ ...clone(d), keys: { telegram: { token: "123:abc", chatId: "" }, fred: {} } });
    a.ok(ok.ok); a.ok(sameContent(ok.doc, d)); a.ok(!("keys" in ok.doc));
    a.eq(JSON.stringify(ok.keys), JSON.stringify({ telegram: { token: "123:abc" } }));
    const s = ok.summary;
    a.eq([s.lists, s.symbols, s.drawingSymbols, s.drawings, s.transactions, s.notes, s.alerts].join(), `1,${DEFAULT_WATCH.length},2,3,1,2,0`);
    a.eq(JSON.stringify(summaryOf(d)), JSON.stringify(s));
    a.eq(checkBackup(clone(d)).keys, null);
    const wl = normalizeDoc({ schema: 2, watchlists: [{ id: "w1", name: "Main", sections: [{ id: "s1", name: "", symbols: ["aapl", "AAPL", " msft ", "reliance.ns"] }] }] });
    a.eq(wl.watchlists[0].sections[0].symbols.join(), "AAPL,MSFT,RELIANCE.NS", "upper-cased before dedupe");
    const lay = checkBackup({ schema: 2, layouts: [
      { id: "l1", name: "One", kind: "1", cells: [{ view: { symbol: "AAPL" }, indicators: [] }] },
      { id: "l1", name: "Dup", kind: "1", cells: [{ view: { symbol: "MSFT" }, indicators: [] }] },
      { name: "No id", kind: "1", cells: [{ view: { symbol: "MSFT" }, indicators: [] }] }, "junk"] });
    a.ok(lay.ok); a.eq(lay.summary.layouts, 1); a.eq(lay.summary.layoutsDropped, 3, "dropped layouts are counted for the import summary");
  });
  t.test("export -> reset -> import restores the same content", a => {
    const d = migrateLocal(readLegacy(legacyStore()).get);
    d.updatedAt = "2026-11-14T12:00:00Z";
    const file = JSON.parse(JSON.stringify(d, null, 1));       // what Export writes
    const reset = defaultDoc();
    a.ok(!sameContent(reset, d));
    const back = checkBackup(file);
    a.ok(back.ok); a.ok(sameContent(back.doc, d));
    a.eq(JSON.stringify(normalizeDoc(back.doc)), JSON.stringify(back.doc));
  });
  t.test("backup file names use the local date", a => {
    a.eq(backupFileName(new Date(2026, 10, 4, 23, 59)), "chartdesk-backup-2026-11-04.json");
    a.eq(backupFileName(new Date(2026, 0, 31), true), "chartdesk-backup-2026-01-31-with-keys.json");
  });
}
