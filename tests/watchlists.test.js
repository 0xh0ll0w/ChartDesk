/* Item 32: watchlists (several lists, sections, sorting, flags, the fourth column, pasting many
   symbols) and the table / heatmap views, pure parts: js/watchlists-model.js, js/watch-table-model.js
   and watch-model.js fourthCell. The DOM wiring is in tests/hotpath-dom.test.js. */
import { SECTION_SEEDS, seedKind, isFlat, needsSeed, seedSections, newId, cleanName, uniqueName, NAME_MAX, listOf, activeOf,
         createList, duplicateList, renameList, deleteList, restoreList, findSymbol, removeSymbol, insertSymbol, sectionForKind,
         addSymbol, moveSymbol, stepTarget, addSection, renameSection, removeSection, setCollapsed, listLayout, FOURTH, normColumn,
         SORT_KEYS, normSort, nextSort, sortSymbols, shownSections, FLAGS, normFlag, flagOf, setFlag, nearestSlot, looksLikeList,
         parseTickers, searchConfirms, bulkReport, listView } from "../js/watchlists-model.js";
import { TABLE_COLUMNS, TABLE_COL_IDS, TABLE_HISTORY, zoneFallback, dailyBars, tableRow, tableOrder, nextTableSort, HEAT_PERIODS,
         HEAT_STEPS, tileChange, heatFor, tileWeights, squarify, heatTile, tileLabel, labelWidth, TILE_TYPE } from "../js/watch-table-model.js";
import { fourthCell, rowPlan, sameRow, rowCells } from "../js/watch-model.js";
import { defaultDoc, normalizeDoc, stateFromDoc, flatSymbols, writeStateToDoc } from "../js/userdata.js";
import { DEFAULT_WATCH } from "../js/state.js";
import { keyFigures } from "../js/keystats-model.js";
import { periodReturn, adjustedCloses, trendState } from "../js/metrics.js";
import { fmtPct } from "../js/format.js";

const QT = { SPY: "ETF", QQQ: "ETF", DIA: "ETF", IWM: "ETF", AAPL: "EQUITY", MSFT: "EQUITY", NVDA: "EQUITY", AMZN: "EQUITY", GOOGL: "EQUITY",
             META: "EQUITY", TSLA: "EQUITY", "BTC-USD": "CRYPTOCURRENCY", "ETH-USD": "CRYPTOCURRENCY", "GC=F": "FUTURE", "CL=F": "FUTURE",
             "^TNX": "INDEX", "EURUSD=X": "CURRENCY" };
const list3 = () => ({ id: "w1", name: "Main", seeded: true, sort: null, flags: {}, column: null, sections: [
  { id: "s1", name: "Indices", kind: "indices", symbols: ["SPY", "QQQ"], collapsed: false },
  { id: "s2", name: "Stocks", kind: "stocks", symbols: ["AAPL", "MSFT", "NVDA"], collapsed: false },
  { id: "s3", name: "Crypto", kind: "crypto", symbols: ["BTC-USD"], collapsed: false } ] });
const syms = l => l.sections.map(s => s.name + ":" + s.symbols.join(",")).join(" | ");

/** Daily bars from `start` ("YYYY-MM-DD") for `n` weekdays, closes from f(i). */
function weekdayBars(start, n, f){
  const out = []; let t = Date.UTC(+start.slice(0, 4), +start.slice(5, 7) - 1, +start.slice(8, 10)) / 1000;
  while(out.length < n){
    const d = new Date(t * 1000), wd = d.getUTCDay();
    if(wd !== 0 && wd !== 6){ const c = f(out.length); out.push({ time: d.toISOString().slice(0, 10), open: c, high: c, low: c, close: c, volume: 0, ts: t + 14.5 * 3600 }); }
    t += 86400;
  }
  return out;
}

export default function(t){
  t.test("item 32 (item 10's deferred piece): the migrated flat list is split once into Indices / Stocks / Crypto / Futures & FX by quoteType", a => {
    a.eq(SECTION_SEEDS.map(s => s.name).join(), "Indices,Stocks,Crypto,Futures & FX");
    // the quote's type first; ETFs and funds go with the indices (plan 4.3 lists SPY and QQQ there)
    a.eq(seedKind("SPY", "ETF"), "indices"); a.eq(seedKind("VFIAX", "MUTUALFUND"), "indices"); a.eq(seedKind("^TNX", "INDEX"), "indices");
    a.eq(seedKind("AAPL", "EQUITY"), "stocks"); a.eq(seedKind("BTC-USD", "CRYPTOCURRENCY"), "crypto");
    a.eq(seedKind("GC=F", "FUTURE"), "futures-fx"); a.eq(seedKind("EURUSD=X", "CURRENCY"), "futures-fx");
    // no quote: the symbol's form
    a.eq(seedKind("^GSPC"), "indices"); a.eq(seedKind("DX-Y.NYB"), "indices"); a.eq(seedKind("CL=F"), "futures-fx"); a.eq(seedKind("JPY=X"), "futures-fx");
    a.eq(seedKind("ETH-USD"), "crypto"); a.eq(seedKind("BRK-B"), "stocks", "a share class is not a coin"); a.eq(seedKind("SPY"), "stocks", "an ETF looks like a stock without its quote");
    // the default / migrated document: one unnamed section of the 17 symbols
    const doc = defaultDoc(), l = activeOf(doc);
    a.ok(isFlat(l) && needsSeed(l), "flat, never seeded");
    a.eq(seedSections(l, s => seedKind(s, QT[s])), true);
    a.eq(syms(l), "Indices:SPY,QQQ,DIA,IWM,^TNX | Stocks:AAPL,MSFT,NVDA,AMZN,GOOGL,META,TSLA | Crypto:BTC-USD,ETH-USD | Futures & FX:GC=F,CL=F,EURUSD=X");
    a.eq(l.sections.map(s => s.kind).join(), "indices,stocks,crypto,futures-fx"); a.eq(l.sections.map(s => s.id).join(), "s1,s2,s3,s4");
    a.eq(flatSymbols(l).length, DEFAULT_WATCH.length, "no symbol lost or repeated");
    a.eq(l.seeded, true); a.eq(needsSeed(l), false); a.eq(seedSections(l, () => "stocks"), false, "never twice");
    // one kind only: stays flat (marked, so a list made flat again is not split later)
    const one = { id: "w1", name: "Main", sections: [{ id: "s1", name: "", symbols: ["AAPL", "MSFT"], collapsed: false }] };
    a.eq(seedSections(one, () => "stocks"), false); a.ok(isFlat(one) && one.seeded === true && !needsSeed(one));
    // an empty flat list needs nothing; a list made by createList is born seeded
    a.eq(needsSeed({ sections: [{ id: "s1", name: "", symbols: [] }] }), false);
    const d2 = defaultDoc(); a.eq(needsSeed(createList(d2, "Tech")), false);
    // the split survives the document's normalisation (sections' kind and the list's seeded flag kept)
    const n = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    a.eq(syms(activeOf(n)), syms(l)); a.eq(activeOf(n).seeded, true); a.eq(activeOf(n).sections[2].kind, "crypto");
    a.eq(stateFromDoc(n).watch.join(), flatSymbols(l).join(), "state.watch: the sections in order");
  });

  t.test("item 32: lists: create (unique name, made active), duplicate, rename (blank refused), delete (never the last; the neighbour becomes active) and Undo", a => {
    const doc = defaultDoc();
    a.eq(newId("w", ["w1", "w2"]), "w3"); a.eq(newId("s", new Set(["s2"])), "s1");
    a.eq(cleanName("  Big   Tech  "), "Big Tech"); a.eq(cleanName("x".repeat(60)).length, NAME_MAX); a.eq(cleanName("   "), "");
    a.eq(uniqueName("Main", ["main", "Main 2"]), "Main 3", "case-insensitive");
    const t1 = createList(doc, "Tech");
    a.eq(t1.id, "w2"); a.eq(doc.activeWatchlist, "w2"); a.ok(isFlat(t1) && t1.sections[0].symbols.length === 0);
    const t2 = createList(doc, "tech"); a.eq(t2.name, "tech 2", "made unique"); a.eq(createList(doc, "").name, "New list");
    const cp = duplicateList(doc, "w1");
    a.eq(cp.name, "Main copy"); a.eq(doc.watchlists.indexOf(cp), 1, "right after its source"); a.eq(doc.activeWatchlist, cp.id);
    a.eq(flatSymbols(cp).join(), flatSymbols(listOf(doc, "w1")).join()); a.ok(cp.sections !== listOf(doc, "w1").sections, "a deep copy");
    a.eq(renameList(doc, "w2", "   "), false, "blank refused"); a.eq(renameList(doc, "w2", "Main"), true); a.eq(listOf(doc, "w2").name, "Main 2");
    // delete: the active one -> the list after it (else before it) becomes active; Undo puts it back, active
    doc.activeWatchlist = "w2";
    const ids = () => doc.watchlists.map(w => w.id).join();
    const before = ids();
    const rec = deleteList(doc, "w2");
    a.ok(rec && rec.list.id === "w2"); a.eq(doc.activeWatchlist, doc.watchlists[rec.index].id, "the next one");
    a.eq(restoreList(doc, rec), true); a.eq(ids(), before); a.eq(doc.activeWatchlist, "w2");
    a.eq(restoreList(doc, rec), false, "not twice");
    const solo = defaultDoc(); a.eq(deleteList(solo, "w1"), null, "the last list stays");
    // the document keeps every list and the active one through normalisation
    const n = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    a.eq(n.watchlists.map(w => w.name).join(), doc.watchlists.map(w => w.name).join()); a.eq(n.activeWatchlist, "w2");
  });

  t.test("item 32: symbols in sections: add by kind or section, move within and across (drop just above / below itself changes nothing), remove and put back, Alt+arrow targets", a => {
    const l = list3();
    a.eq(addSymbol(l, "amd", { kind: "stocks" }), "s2"); a.eq(syms(l).includes("Stocks:AAPL,MSFT,NVDA,AMD"), true, "upper case, into its kind's section");
    a.eq(addSymbol(l, "ETH-USD", { kind: "crypto" }), "s3"); a.eq(addSymbol(l, "GC=F", { kind: "futures-fx" }), "s3", "no such section: the last");
    a.eq(addSymbol(l, "IWM", { secId: "s1", kind: "stocks" }), "s1", "the section asked for wins");
    a.eq(addSymbol(l, "AAPL", { kind: "stocks" }), null, "listed already"); a.eq(addSymbol(l, "bad sym!", {}), null, "not a symbol");
    a.eq(sectionForKind(l, "indices").id, "s1"); a.eq(sectionForKind(l, null).id, "s3");
    a.eq(moveSymbol(l, "NVDA", "s2", "AAPL"), true); a.eq(l.sections[1].symbols.slice(0, 2).join(), "NVDA,AAPL");
    a.eq(moveSymbol(l, "NVDA", "s2", "AAPL"), false, "dropped just above its next row: nothing");
    a.eq(moveSymbol(l, "NVDA", "s2", "NVDA"), false);
    a.eq(moveSymbol(l, "MSFT", "s3", null), true); a.eq(l.sections[2].symbols.at(-1), "MSFT", "into another section's end");
    const at = removeSymbol(l, "AAPL"); a.eq(at.secId, "s2"); a.eq(at.index, 1); a.eq(findSymbol(l, "AAPL"), null);
    a.eq(insertSymbol(l, "AAPL", at.secId, at.index), true); a.eq(l.sections[1].symbols.indexOf("AAPL"), 1, "back at its place");
    a.eq(insertSymbol(l, "AAPL", "s1", 0), false, "never twice in a list");
    // Alt+Up / Alt+Down over the rows shown
    const shown = [{ id: "a", syms: ["A1", "A2"] }, { id: "b", syms: [] }, { id: "c", syms: ["C1"] }];
    a.eq(JSON.stringify(stepTarget(shown, "A1", 1)), JSON.stringify({ secId: "a", before: null, after: "A2" }), "below A2: the section's end");
    a.eq(JSON.stringify(stepTarget(shown, "A2", 1)), JSON.stringify({ secId: "b", before: null }), "past the edge into the next section (empty)");
    a.eq(JSON.stringify(stepTarget(shown, "C1", -1)), JSON.stringify({ secId: "b", before: null }), "up into the previous section's end");
    a.eq(stepTarget(shown, "A1", -1), null, "the top"); a.eq(stepTarget(shown, "C1", 1), null, "the bottom");
    a.eq(JSON.stringify(stepTarget(shown, "A2", -1)), JSON.stringify({ secId: "a", before: "A1" }));
    // fix round 1: into a folded section (no row shown) going down: its start, not its end; going up: its end
    const folded = [{ id: "a", syms: ["A1", "A2"], all: ["A1", "A2"] }, { id: "b", syms: [], all: ["B1", "B2", "B3"], collapsed: true }, { id: "c", syms: ["C1"], all: ["C1"] }];
    a.eq(JSON.stringify(stepTarget(folded, "A2", 1)), JSON.stringify({ secId: "b", before: "B1" }), "down into a folded section: before its first member");
    a.eq(JSON.stringify(stepTarget(folded, "C1", -1)), JSON.stringify({ secId: "b", before: null }), "up into it: its end");
    const l3 = { id: "w", name: "L", sections: [{ id: "a", name: "A", symbols: ["A1", "A2"] }, { id: "b", name: "B", symbols: ["B1", "B2", "B3"], collapsed: true }, { id: "c", name: "C", symbols: ["C1"] }] };
    const t3 = stepTarget(folded, "A2", 1);
    a.eq(moveSymbol(l3, "A2", t3.secId, t3.before), true);
    a.eq(l3.sections.map(s => s.name + ":" + s.symbols.join(",")).join(" | "), "A:A1 | B:A2,B1,B2,B3 | C:C1", "A2 at the top of B");
    // a section whose rows the flag filter hides all: its start too (the row is then the first one shown)
    a.eq(JSON.stringify(stepTarget([{ id: "a", syms: ["A1"], all: ["A1"] }, { id: "b", syms: [], all: ["B1"] }], "A1", 1)), JSON.stringify({ secId: "b", before: "B1" }));
  });

  t.test("item 32: sections: a new one (a flat list's own section gets a name first), rename, remove (its symbols join the one above; the first's the one below), fold", a => {
    const flat = { id: "w2", name: "Tech", sections: [{ id: "s1", name: "", symbols: ["AAPL", "MSFT"], collapsed: false }] };
    const s = addSection(flat, "Chips");
    a.eq(flat.sections.map(x => x.name).join(), "Symbols,Chips"); a.eq(s.id, "s2"); a.ok(!isFlat(flat));
    a.eq(addSection(flat, "chips").name, "chips 2");
    a.eq(renameSection(flat, "s2", "  "), false); a.eq(renameSection(flat, "s2", "Semis"), true); a.eq(flat.sections[1].name, "Semis");
    const l = list3();
    a.eq(removeSection(l, "s2"), true); a.eq(syms(l), "Indices:SPY,QQQ,AAPL,MSFT,NVDA | Crypto:BTC-USD");
    a.eq(removeSection(l, "s1"), true); a.eq(syms(l), "Crypto:SPY,QQQ,AAPL,MSFT,NVDA,BTC-USD", "the first one's symbols go to the top of the next");
    a.eq(removeSection(l, "s3"), false, "the last section stays");
    const m = list3();
    a.eq(setCollapsed(m, "s2", true), true); a.eq(setCollapsed(m, "s2", true), false); a.eq(m.sections[1].collapsed, true);
  });

  t.test("item 32: what is drawn: a flat list in state.watch's order; sections in theirs, a stray member in the last; the flag filter, the sort inside each section, a folded one shows nothing", a => {
    let lay = listLayout(null, ["B", "A", "B"]);
    a.eq(lay.flat, true); a.eq(lay.sections[0].syms.join(), "B,A");
    lay = listLayout({ sections: [{ id: "s1", name: "", symbols: ["X"] }] }, ["A", "C"]);
    a.eq(lay.flat, true); a.eq(lay.sections[0].syms.join(), "A,C", "a flat list follows state.watch");
    const l = list3();
    lay = listLayout(l, ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "BTC-USD", "ZZZ"]);
    a.eq(lay.flat, false); a.eq(lay.sections.map(s => s.syms.join(",")).join(" | "), "SPY,QQQ | AAPL,MSFT,NVDA | BTC-USD,ZZZ");
    const lay2 = listLayout(l, ["SPY", "AAPL"]);
    a.eq(lay2.sections.map(s => s.syms.join(",")).join(" | "), "SPY | AAPL | ", "only members");
    // sort: change % descending inside each section; unknown last
    const chg = { SPY: -1, QQQ: 2, AAPL: 0.5, MSFT: null, NVDA: 3, "BTC-USD": 1, ZZZ: -4 };
    l.sections[1].collapsed = true;
    lay = listLayout(l, ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "BTC-USD", "ZZZ"]);
    const secs = shownSections(lay, { sort: { key: "chg", dir: "desc" }, valueOf: (s, k) => k === "chg" ? chg[s] : null,
                                      flagOf: s => ({ AAPL: "red", NVDA: "red", ZZZ: "red" })[s] || null, filter: null });
    a.eq(secs.map(s => s.matched.join(",")).join(" | "), "QQQ,SPY | NVDA,AAPL,MSFT | BTC-USD,ZZZ");
    a.eq(secs[1].shown.length, 0, "folded (the layout's own flag)");
    const lay3 = listLayout(l, ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "BTC-USD", "ZZZ"]);
    const red = shownSections(lay3, { sort: null, flagOf: s => ({ AAPL: "red", NVDA: "red", ZZZ: "red" })[s] || null, filter: "red" });
    a.eq(red.map(s => s.matched.join(",")).join(" | "), " | AAPL,NVDA | ZZZ", "the filter keeps the flagged rows in their order");
  });

  t.test("item 32: sorting: a column sorts descending (the symbol ascending), again reverses; unknown values last both ways; ties keep the order made by hand; Custom = null", a => {
    a.eq(SORT_KEYS.join(), "sym,last,chg,vol,rvol,ext,w52,mcap");
    a.eq(JSON.stringify(nextSort(null, "chg")), '{"key":"chg","dir":"desc"}'); a.eq(JSON.stringify(nextSort(null, "sym")), '{"key":"sym","dir":"asc"}');
    a.eq(JSON.stringify(nextSort({ key: "chg", dir: "desc" }, "chg")), '{"key":"chg","dir":"asc"}');
    a.eq(JSON.stringify(nextSort({ key: "chg", dir: "asc" }, "last")), '{"key":"last","dir":"desc"}');
    a.eq(normSort({ key: "nope", dir: "asc" }), null); a.eq(normSort(null), null); a.eq(normSort({ key: "vol" }).dir, "desc");
    const v = { A: 3, B: null, C: 3, D: -1, E: NaN, F: 10 };
    const by = (dir) => sortSymbols(["A", "B", "C", "D", "E", "F"], { key: "x", dir }, s => v[s]).join();
    a.eq(by("desc"), "F,A,C,D,B,E", "ties A, C in their order; unknown last"); a.eq(by("asc"), "D,A,C,F,B,E", "unknown still last");
    a.eq(sortSymbols(["b", "a"], null, () => 0).join(), "b,a", "no sort: as given");
    a.eq(sortSymbols(["MSFT", "AAPL", "^TNX"], { key: "sym", dir: "asc" }, s => s).join(), "^TNX,AAPL,MSFT");
    // 50 symbols sort in well under a millisecond each (the Accept's "instantly")
    const many = Array.from({ length: 50 }, (_, i) => "S" + i), val = Object.fromEntries(many.map((s, i) => [s, Math.sin(i) * 100]));
    const t0 = Date.now(); for(let k = 0; k < 200; k++) sortSymbols(many, { key: "x", dir: k % 2 ? "asc" : "desc" }, s => val[s]);
    a.ok((Date.now() - t0) / 200 < 2, "a sort of 50 takes under 2 ms");
    // the list's view settings, cleaned
    a.eq(JSON.stringify(listView({ sort: { key: "chg", dir: "asc" }, column: "rvol", flagFilter: "red" })), '{"sort":{"key":"chg","dir":"asc"},"column":"rvol","filter":"red"}');
    a.eq(JSON.stringify(listView({ sort: { key: "?" }, column: "x", flagFilter: "pink" })), '{"sort":null,"column":null,"filter":null}');
    a.eq(FOURTH.map(c => c.id).join(), "vol,rvol,ext,w52,mcap"); a.eq(normColumn("mcap"), "mcap"); a.eq(normColumn("pe"), null);
  });

  t.test("item 32: flags (five colours, stored per list) and their survival through the document; the drop place nearest the pointer", a => {
    a.eq(FLAGS.map(f => f.id).join(), "red,orange,green,blue,purple");
    const l = list3();
    a.eq(setFlag(l, "AAPL", "red"), true); a.eq(setFlag(l, "AAPL", "red"), false); a.eq(flagOf(l, "AAPL"), "red");
    a.eq(setFlag(l, "AAPL", "pink"), true, "unknown: no flag"); a.eq(flagOf(l, "AAPL"), null); a.eq("AAPL" in l.flags, false);
    a.eq(normFlag("blue"), "blue"); a.eq(normFlag(""), null);
    setFlag(l, "NVDA", "green"); l.sort = { key: "chg", dir: "asc" }; l.column = "vol"; l.flagFilter = "green"; l.table = { view: "heat", sort: null, period: "y1", size: "mcap" };
    const doc = defaultDoc(); doc.watchlists = [l];
    const n = activeOf(normalizeDoc(JSON.parse(JSON.stringify(doc))));
    a.eq(flagOf(n, "NVDA"), "green"); a.eq(JSON.stringify(n.sort), '{"key":"chg","dir":"asc"}'); a.eq(n.column, "vol"); a.eq(n.flagFilter, "green");
    a.eq(n.table.view, "heat", "the table's choices too"); a.eq(n.sections[1].collapsed, false);
    // a removal through state.watch (the + / ✕ paths of a flat list) keeps the sections, flags and sort
    const d3 = defaultDoc(); d3.watchlists = [JSON.parse(JSON.stringify(l))];
    writeStateToDoc(d3, { watch: ["SPY", "AAPL", "NVDA", "BTC-USD"] }, ["watch"]);
    a.eq(syms(d3.watchlists[0]), "Indices:SPY | Stocks:AAPL,NVDA | Crypto:BTC-USD"); a.eq(flagOf(d3.watchlists[0], "NVDA"), "green");
    const slots = [{ y: 0, secId: "a", before: "X" }, { y: 40, secId: "a", before: null }, { y: 70, secId: "b", before: null }];
    a.eq(nearestSlot(slots, 15).before, "X"); a.eq(nearestSlot(slots, 25).y, 40); a.eq(nearestSlot(slots, 60).secId, "b"); a.eq(nearestSlot([], 5), null);
  });

  t.test("item 32: pasting several tickers into the add box: a list or a search, the symbols and the rest, the search's confirmation, the report", a => {
    a.eq(looksLikeList("AAPL"), false); a.eq(looksLikeList("apple inc"), false, "words in lower case are a search");
    a.eq(looksLikeList("Bank of America"), false); a.eq(looksLikeList("AAPL MSFT"), true); a.eq(looksLikeList("aapl, msft"), true);
    a.eq(looksLikeList("AAPL\nMSFT"), true); a.eq(looksLikeList("AAPL,"), false, "one symbol and a comma: a search");
    const p = parseTickers("nvda, AMD\nAVGO; $TSM  AMD bad!sym\t^GSPC");
    a.eq(p.symbols.join(), "NVDA,AMD,AVGO,TSM,^GSPC", "upper case, $ dropped, each once"); a.eq(p.invalid.join(), "bad!sym");
    const ans = { quotes: [{ symbol: "AMDL" }, { symbol: "AMD", quoteType: "EQUITY" }] };
    a.eq(searchConfirms(ans, "amd").quoteType, "EQUITY"); a.eq(searchConfirms(ans, "AMDX"), null); a.eq(searchConfirms(null, "AMD"), null);
    a.eq(bulkReport({ added: ["NVDA", "AMD"], listed: ["SPY"], missing: ["XYZQ"], invalid: ["bad!sym"], failed: [] }),
         "Added 2: NVDA, AMD. Already listed: SPY. Not found: XYZQ. Not symbols: bad!sym.");
    a.eq(bulkReport({ added: [], failed: ["A"] }), "Nothing added. Could not check: A.");
    a.eq(bulkReport({ added: "ABCDEFGH".split("") }), "Added 8: A, B, C, D, E, F and 2 more.");
  });

  t.test("item 32: the fourth column's cell from the quote (volume, relative volume, extended-hours %, 52-week position, market cap at the row's price); in the row's paint and its zero-draw compare", a => {
    const q = { regularMarketPrice: 100, regularMarketVolume: 80450240, averageDailyVolume3Month: 42969748, fiftyTwoWeekLow: 50, fiftyTwoWeekHigh: 150,
                marketCap: 2e12, marketState: "POST", postMarketPrice: 101, postMarketChange: 1, postMarketChangePercent: 1, postMarketTime: 1795222798, regularMarketTime: 1795208402 };
    a.eq(fourthCell("vol", q).text, "80.5M"); a.eq(fourthCell("vol", q).v, 80450240);
    a.eq(fourthCell("rvol", q).text, "1.9×"); a.near(fourthCell("rvol", q).v, 80450240 / 42969748, 1e-12);
    a.eq(fourthCell("w52", q).text, "50%"); a.eq(fourthCell("w52", q, 150).text, "100%"); a.eq(fourthCell("w52", q, 200).v, 1, "clamped");
    a.eq(fourthCell("mcap", q, 110).text, "2.20T", "at the row's price, as the Details tab");
    const x = fourthCell("ext", q);
    a.eq(x.text, "+1.00%"); a.eq(x.cls, "up"); a.eq(x.label, "AH"); a.eq(x.v, 1);
    a.eq(fourthCell("ext", q, null, { ext: null }).v, null, "the row's own move wins (dropped: unknown)");
    a.eq(fourthCell("vol", null).text, "—"); a.eq(fourthCell("vol", null).v, null); a.eq(fourthCell("nope", q), null);
    // the row: a changed cell is a write, an unchanged one none
    const d = { price: 100, chg: 1, closes: [], name: "A", c4: fourthCell("vol", q) };
    const shown = { price: "100.00", chg: "+1.00%", cls: "up", name: "A", value: 100, c4: rowCells(d).c4.key };
    a.eq(rowPlan(shown, d).c4, false, "unchanged");
    a.eq(rowPlan(shown, { ...d, c4: fourthCell("vol", { ...q, regularMarketVolume: 81e6 }) }).c4, true);
    a.eq(sameRow(d, { ...d, c4: fourthCell("vol", q) }), true); a.eq(sameRow(d, { ...d, c4: fourthCell("rvol", q) }), false); a.eq(sameRow(d, { ...d, c4: null }), false);
  });

  t.test("item 32: the table's daily closes: one exchange-local day per bar (London's midnight in summer, New York's open, UTC coins), one per day", a => {
    a.eq(TABLE_HISTORY.range, "2y", "1y would start after its own 1-year anchor"); a.eq(TABLE_HISTORY.interval, "1d");
    a.eq(zoneFallback("BTC-USD"), "UTC"); a.eq(zoneFallback("EURUSD=X"), "Europe/London"); a.eq(zoneFallback("AAPL"), "America/New_York");
    // EURUSD=X: 2026-07-01 00:00 BST is 2026-06-30 23:00 UTC; 2026-11-20 00:00 GMT (live answer, 2026-11-22)
    const fx = dailyBars({ timestamp: [1782860400, 1795132800], close: [1.17, 1.097] }, "Europe/London");
    a.eq(fx.map(b => b.time).join(), "2026-07-01,2026-11-20");
    // SPY: the 09:30 New York stamps of the live answer; a null close left out; a second row of a day replaces the first
    const spy = dailyBars({ timestamp: [1795098600, 1795185000, 1795190000, 1795200000], close: [715.87, null, 690, 689.81] }, "America/New_York");
    a.eq(spy.map(b => `${b.time}:${b.close}`).join(), "2026-11-19:715.87,2026-11-20:689.81");
    a.eq(dailyBars(null, "UTC").length, 0);
  });

  t.test("item 32: a table row: price and day from the watchlist row, 1W..1Y and RSI by item 14's rules on the daily closes with today's price, the rest as the Details tab (keyFigures)", a => {
    const bars = weekdayBars("2024-11-01", 540, i => 100 + i * 0.1 + Math.sin(i / 5) * 3);
    const last = bars[bars.length - 1];
    const quote = { symbol: "QQA", quoteType: "EQUITY", regularMarketPrice: 160, regularMarketChangePercent: 1.25, regularMarketTime: last.ts,
                    fiftyDayAverage: 150, twoHundredDayAverage: 140, fiftyTwoWeekHigh: 170, fiftyTwoWeekLow: 100, trailingPE: 25.5,
                    marketCap: 3e12, dividendYield: 0.5, exchangeTimezoneName: "America/New_York", earningsTimestamp: last.ts + 30 * 86400,
                    isEarningsDateEstimate: true, longName: "QQA Corp" };
    const row = { price: 161, chg: 1.5, prec: 2, priceAt: last.ts };
    const r = tableRow({ sym: "QQA", row, quote, bars, now: last.ts * 1000 });
    a.eq(r.cells.price.text, "161.00", "the row's price (the header's for the chart symbol)"); a.eq(r.cells.day.text, "+1.50%");
    // by hand: today's bar takes the row's price, each period from the last bar on or before its anchor
    const live = bars.slice(0, -1).concat([{ ...last, close: 161 }]), pts = adjustedCloses(live);
    for(const [col, id] of [["w1", "1w"], ["m1", "1m"], ["ytd", "ytd"], ["y1", "1y"]]){
      const want = periodReturn(pts, id).ret;
      a.near(r.cells[col].v, want, 1e-12, col); a.eq(r.cells[col].text, fmtPct(want, { sign: true }));
    }
    a.near(r.cells.rsi.v, trendState(live).rsi, 1e-12, "RSI 14 as the Performance tab's trend");
    // the Details tab's figures (keyFigures from the same quote): % from them
    const f = keyFigures({ sym: "QQA", quote, meta: null, summary: null, now: last.ts * 1000 });
    a.near(r.cells.vs50.v, 161 / f.avg50 - 1, 1e-12); a.near(r.cells.vs200.v, 161 / f.avg200 - 1, 1e-12); a.near(r.cells.high.v, 161 / f.w52Hi - 1, 1e-12);
    a.eq(r.cells.pe.text, "25.50"); a.eq(r.cells.yield.text, "0.50%", "Yahoo's percent field as the Details tab shows it"); a.eq(r.cells.mcap.v, f.mcap);
    a.ok(/ est\.$/.test(r.cells.earn.text), r.cells.earn.text); a.eq(r.cells.earn.v, quote.earningsTimestamp);
    a.eq(r.name, "QQA Corp"); a.eq(r.kind, "equity");
    // no history yet: the periods and RSI unknown, the rest there
    const r2 = tableRow({ sym: "QQA", row, quote, bars: null, now: last.ts * 1000 });
    a.eq(r2.cells.y1.v, null); a.eq(r2.cells.y1.text, "—"); a.eq(r2.cells.rsi.text, "—"); a.eq(r2.cells.pe.text, "25.50");
    // an index or a future has no P/E, yield or earnings
    const idx = tableRow({ sym: "^QQ", row, quote: { ...quote, quoteType: "INDEX", trailingPE: 20 }, bars, now: last.ts * 1000 });
    a.eq(idx.cells.pe.v, null); a.eq(idx.cells.yield.v, null); a.eq(idx.cells.earn.v, null);
    a.eq(TABLE_COLUMNS.length, 15); a.eq(TABLE_COL_IDS.join(), "sym,price,day,w1,m1,ytd,y1,rsi,vs50,vs200,high,pe,yield,mcap,earn");
  });

  t.test("item 32: the table sorts (descending, ascending, the list's order) 50 rows instantly; the heatmap's tints per period, its weights and the squarified treemap", a => {
    const syms = Array.from({ length: 50 }, (_, i) => "S" + i);
    const rows = new Map(syms.map((s, i) => [s, { sym: s, cells: { y1: { v: i % 7 === 0 ? null : Math.cos(i) }, sym: { v: s } } }]));
    let s = nextTableSort(null, "y1"); a.eq(s.dir, "desc"); s = nextTableSort(s, "y1"); a.eq(s.dir, "asc"); a.eq(nextTableSort(s, "y1"), null, "then the list's order");
    a.eq(nextTableSort(null, "sym").dir, "asc");
    const t0 = Date.now(); let o;
    for(let k = 0; k < 100; k++) o = tableOrder(syms, rows, { key: "y1", dir: "desc" });
    a.ok((Date.now() - t0) / 100 < 3, "under 3 ms per sort of 50 rows (pure part)");
    a.eq(o[0], "S44", "the largest first"); a.ok(o.slice(-8).every(x => rows.get(x).cells.y1.v === null), "unknown last");
    a.eq(tableOrder(syms, rows, null).join(), syms.join()); a.eq(tableOrder(syms, rows, { key: "zzz", dir: "asc" }).join(), syms.join());
    // heat
    a.eq(HEAT_PERIODS.map(p => p.id).join(), "day,w1,m1,ytd,y1"); a.eq(HEAT_STEPS.day.join(), "0.5,1.5");
    a.eq(JSON.stringify(heatFor(0.3, "day")), '{"dir":"up","level":1}'); a.eq(JSON.stringify(heatFor(-2, "day")), '{"dir":"down","level":3}');
    a.eq(JSON.stringify(heatFor(4, "y1")), '{"dir":"up","level":1}', "a year's 4% is a light tint"); a.eq(heatFor(0.001, "day").dir, "flat"); a.eq(heatFor(null, "day").dir, "none");
    const row = { sym: "AAPL", name: "Apple Inc.", cells: { day: { v: -1.9 }, y1: { v: 0.2866 } } };
    a.eq(tileChange(row, "day"), -1.9); a.near(tileChange(row, "y1"), 28.66, 1e-9);
    const tile = heatTile(row, "y1");
    a.eq(tile.chg, "+28.66%"); a.eq(tile.level, 3); a.eq(tile.aria, "AAPL (Apple Inc.), 1Y up 28.66%", "the sign and words, never colour alone");
    a.eq(heatTile({ sym: "X", cells: {} }, "day").chg, "—");
    const w = tileWeights(["A", "B", "C", "D"], s => ({ A: 4e12, B: 1e12, C: null, D: 2e12 })[s]);
    a.eq(w.get("C"), 2e12, "unknown: the median of the known"); a.eq(tileWeights(["A"], () => null).get("A"), 1);
    const rects = squarify([{ key: "a", w: 6 }, { key: "b", w: 6 }, { key: "c", w: 4 }, { key: "d", w: 3 }, { key: "e", w: 2 }, { key: "f", w: 2 }, { key: "g", w: 1 }], { x: 0, y: 0, w: 600, h: 400 });
    a.eq(rects.length, 7);
    const area = r => r.w * r.h, total = 600 * 400, sumW = 24;
    for(const r of rects) a.near(area(r), total * ({ a: 6, b: 6, c: 4, d: 3, e: 2, f: 2, g: 1 })[r.key] / sumW, 1e-6, "area of " + r.key);
    a.ok(rects.every(r => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 600 + 1e-6 && r.y + r.h <= 400 + 1e-6), "inside the box");
    const ratio = r => Math.max(r.w / r.h, r.h / r.w);
    a.ok(Math.max(...rects.map(ratio)) < 3.5, "close to square (squarified)");
    a.eq(squarify([], { x: 0, y: 0, w: 10, h: 10 }).length, 0); a.eq(squarify([{ key: "a", w: 1 }], { x: 0, y: 0, w: 0, h: 10 }).length, 0);
    // fix round 1: a tile's label fits its room: the symbol stays, the figure goes first (the checker's tiles)
    const fit = (w, h, sym, chg) => { const f = tileLabel(w, h, sym, chg); return (f.small ? "small " : "") + f.layout; };
    a.eq(fit(120, 60, "AAPL", "+1.23%"), "two", "room enough: symbol over figure, 12 px");
    a.eq(fit(60, 32, "AAPL", "+1.23%"), "small two");
    a.eq(fit(81, 16, "ETH-USD", "+2.28%"), "small sym", "ETH-USD 81 x 16: too short for two lines, too narrow for both on one: the symbol");
    a.eq(fit(110, 16, "ETH-USD", "+2.28%"), "small one", "wide enough: side by side");
    for(const [w, h, sym] of [[33, 43, "PEP"], [30, 35, "CRM"], [27, 36, "ACN"], [31, 43, "ABT"], [32, 35, "DHR"], [35, 19, "CMCSA"]])
      a.eq(fit(w, h, sym, "+1.23%"), "small sym", `${sym} ${w} x ${h}: the symbol, not a cut figure`);
    // whatever it picks, what it shows fits (the width estimate of the type it uses)
    for(const [w, h] of [[200, 80], [70, 40], [50, 30], [90, 20], [40, 12]]){
      const f = tileLabel(w, h, "MSFT", "-12.34%"), t = f.small ? TILE_TYPE.small : TILE_TYPE.normal;
      if(f.layout === "two") a.ok(w >= t.padX + labelWidth("-12.34%", t.px) && h >= t.padY + 2 * t.line, `${w}x${h} two`);
      if(f.layout === "one") a.ok(w >= t.padX + labelWidth("MSFT", t.px) + 4 + labelWidth("-12.34%", t.px), `${w}x${h} one`);
    }
    a.ok(labelWidth("WWW", 10) > labelWidth("III", 10) && labelWidth("+1.23%", 10) > 30, "wide letters count more; a figure is ~35 px at 10 px");
  });
}
