/* Final audit NEWS: the watchlist on screen exported on its own (js/watch-export-model.js): the CSV (its columns, the
   list's own order, the figures the rows hold, blank without them, the formula guard and quoting of export-model.js),
   TradingView's plain-text watchlist ("###Section,SYM,..."), the file names (safe on Windows and macOS, any script),
   and the round trip of that text through the paste path (watchlists-model.js parseTickers skips the "###" markers).
   Fixed data, no clock, no network. The menu and the download are driven in tests/hotpath-dom.test.js. */
import { exportSections, listTable, listCsv, listText, listCount, listLeft, listFileName, dayChange, markerName, LIST_COLS, FOURTH_CSV,
         UNTITLED } from "../js/watch-export-model.js";
import { parseTickers, looksLikeList, createList, addSymbol, seedKind, seedSections, setFlag } from "../js/watchlists-model.js";
import { defaultDoc, flatSymbols } from "../js/userdata.js";
import { DEFAULT_WATCH } from "../js/state.js";
import { tvSymbol } from "../js/tv-symbols.js";                     // final audit TVSYM

const BOM = "\ufeff";
const QT = { SPY: "ETF", QQQ: "ETF", DIA: "ETF", IWM: "ETF", AAPL: "EQUITY", MSFT: "EQUITY", NVDA: "EQUITY", AMZN: "EQUITY", GOOGL: "EQUITY",
             META: "EQUITY", TSLA: "EQUITY", "BTC-USD": "CRYPTOCURRENCY", "ETH-USD": "CRYPTOCURRENCY", "GC=F": "FUTURE", "CL=F": "FUTURE",
             "^TNX": "INDEX", "EURUSD=X": "CURRENCY" };
/** The default watchlist after its first-run split (Indices / Stocks / Crypto / Futures & FX), as the owner has it. */
function seededDefault(){
  const d = defaultDoc(), l = d.watchlists[0];
  seedSections(l, s => seedKind(s, QT[s]));
  return { d, l };
}
const flat = (name, symbols, extra = {}) => ({ id: "w9", name, seeded: true, sort: null, flags: {}, column: null,
                                              sections: [{ id: "s1", name: "", symbols, collapsed: false }], ...extra });
const lines = csv => csv.replace(BOM, "").split("\r\n");

export default function(t){
  t.test("final audit NEWS: the list's text is TradingView's plain-text watchlist: one line, commas, each section started by ###Name; a flat list has no marker; an empty list is empty", a => {
    const { l } = seededDefault();
    a.eq(l.sections.map(s => s.name).join("|"), "Indices|Stocks|Crypto|Futures & FX", "the owner's default list, split by kind");
    // final audit TVSYM: in TradingView's spellings (tv-symbols.js), none left in Yahoo's
    a.eq(listText(l), "###Indices,SPY,QQQ,DIA,IWM,TVC:TNX,###Stocks,AAPL,MSFT,NVDA,AMZN,GOOGL,META,TSLA,###Crypto,CRYPTO:BTCUSD,CRYPTO:ETHUSD,###Futures & FX,COMEX:GC1!,NYMEX:CL1!,FX_IDC:EURUSD");
    a.eq(listCount(l), 17); a.eq(listLeft(l).length, 0, "the default list: every symbol known");
    a.eq(listText(flat("Tech", ["NVDA", "AMD", "AVGO"])), "NVDA,AMD,AVGO", "a flat list: no section marker");
    a.eq(listText(flat("Empty", [])), "", "an empty list"); a.eq(listCount(flat("Empty", [])), 0);
    // the list's own order: not the sort on screen, not the flag filter; a folded section is still in it; a repeat once
    const sorted = { ...l, sort: { key: "chg", dir: "desc" }, flagFilter: "red", flags: { AAPL: "red" },
                     sections: l.sections.map((s, i) => ({ ...s, collapsed: i === 1, symbols: i === 3 ? [...s.symbols, "SPY"] : s.symbols })) };
    a.eq(listText(sorted), listText(l), "sort, filter and folding change nothing; SPY repeated in a later section is written once");
    // a marker never holds the format's separators (so the line reads back the same); an unnamed section has a name
    const odd = { ...flat("Odd", []), sections: [{ id: "s1", name: "Rates, FX; and\tmore", symbols: ["^TNX"] }, { id: "s2", name: "", symbols: ["GC=F"] }, { id: "s3", name: "Empty", symbols: [] }] };
    a.eq(listText(odd), `###Rates FX and more,TVC:TNX,###${UNTITLED},COMEX:GC1!,###Empty`);
    a.eq(markerName(" a,,b "), "a b"); a.eq(markerName(""), UNTITLED);
    a.eq(exportSections(odd).map(s => `${s.name}:${s.named}:${s.syms.join("+")}`).join("|"), "Rates, FX; and\tmore:true:^TNX|Untitled:true:GC=F|Empty:true:");
    a.eq(JSON.stringify(exportSections(flat("Tech", ["A"]))), JSON.stringify([{ name: "", named: false, syms: ["A"] }]));
    a.eq(JSON.stringify(exportSections(null)), "[]");
  });

  t.test("final audit NEWS: the round trip: the list's text pasted into the add box (the paste path) gives the same symbols in the same order; the ### markers are skipped, never read as symbols ('Futures & FX' is three symbol-shaped words)", a => {
    const { d, l } = seededDefault();
    const text = listText(l);
    a.ok(looksLikeList(text), "the paste is taken as a list");
    const p = parseTickers(text);
    a.eq(p.symbols.join(), flatSymbols(l).join(), "the same 17 symbols, in the list's order");
    a.eq(p.invalid.join(), "", "nothing reported as 'not a symbol'");
    a.eq(p.sections.join("|"), "Indices|Stocks|Crypto|Futures & FX", "the markers, skipped");
    a.ok(!p.symbols.includes("&") && !p.symbols.includes("FX") && !p.symbols.includes("FUTURES"), "a marker's words are not symbols");
    // added as the paste path adds them (search.js addMany -> watchlist.js addToWatch -> addSymbol by kind) into a new list
    const nl = createList(d, "Back");
    for(const s of p.symbols) a.ok(addSymbol(nl, s, { kind: seedKind(s, QT[s]) }) != null, s);
    a.eq(flatSymbols(nl).join(), flatSymbols(l).join(), "the new list holds the same symbols in the same order (a new list is flat: the markers do not make sections)");
    a.eq([...flatSymbols(nl)].sort().join(), [...DEFAULT_WATCH].sort().join(), "the default watchlist's 17");
    a.eq(listText(nl), flatSymbols(l).map(tvSymbol).join(","), "and exports as one plain line (final audit TVSYM: in TradingView's spellings)");
    // pasted into the default list itself: every one already listed (nothing new)
    a.eq(p.symbols.filter(s => addSymbol(l, s, { kind: seedKind(s, QT[s]) }) != null).length, 0);
    // other spellings still parse as before; a marker in the middle of other separators
    a.eq(parseTickers("nvda, AMD\nAVGO; $TSM  AMD bad!sym\t^GSPC").symbols.join(), "NVDA,AMD,AVGO,TSM,^GSPC", "item 32's paste unchanged");
    a.eq(parseTickers("nvda, AMD\nAVGO; $TSM  AMD bad!sym\t^GSPC").invalid.join(), "bad!sym");
    // fix round 1: a marker only in TradingView's shape, its comma right after it, or at the end with a comma right
    // before it; a "###" heading ended by a line break, a semicolon or a tab, or the last line of hand-written text,
    // is split at whitespace as before this part, so the symbols on its line are added and its words reported (it had
    // swallowed AAPL and MSFT without a word)
    const h = parseTickers("### Tech: AAPL MSFT\nNVDA");
    a.eq(h.symbols.join(), "AAPL,MSFT,NVDA", "the symbols on the heading's line"); a.eq(h.invalid.join(), "###,Tech:", "the heading's words: not symbols");
    a.eq(h.sections.length, 0);
    a.eq(parseTickers([...h.symbols, ...h.invalid].join(", ")).symbols.join(), "AAPL,MSFT,NVDA", "the box's text after the paste (search.js onSearchPaste) keeps them");
    const q = parseTickers("###My picks\nAAPL MSFT\n###Hedges;GC=F\t###  ,TLT,###Last");
    a.eq(q.symbols.join(), "PICKS,AAPL,MSFT,GC=F,TLT", "headings ended by a line break or a semicolon: split as any text");
    a.eq(q.invalid.join(), "###My,###Hedges"); a.eq(q.sections.join("|"), "Last", "a bare ###, and a marker at the end: skipped");
    const tv = parseTickers("###Indices,\r\nSPY,QQQ\r\n###Futures & FX,GC=F,###Empty\r\n");
    a.eq(tv.symbols.join(), "SPY,QQQ,GC=F", "TradingView's shape across line ends"); a.eq(tv.sections.join("|"), "Indices|Futures & FX|Empty");
    a.eq(tv.invalid.join(), "", "a marker at the end after its comma, with a line end after it, is still one");
    a.eq(parseTickers("SPY,###Empty,").sections.join(), "Empty", "a marker at the end with its own comma after it");
    a.eq(parseTickers("###Tech;AAPL").symbols.join(), "AAPL"); a.eq(parseTickers("###Tech;AAPL").invalid.join(), "###Tech");
    // the heading as the LAST line (no comma before it): hand-written text too, so its symbols are added, never swallowed
    for(const t of ["NVDA\n### Tech: AAPL MSFT", "NVDA\r\n### Tech: AAPL MSFT\r\n", "NVDA;### Tech: AAPL MSFT", "NVDA,\n### Tech: AAPL MSFT"]){
      const e = parseTickers(t);
      a.eq(e.symbols.join(), "NVDA,AAPL,MSFT", JSON.stringify(t)); a.eq(e.invalid.join(), "###,Tech:", JSON.stringify(t)); a.eq(e.sections.length, 0, JSON.stringify(t));
    }
    // the app's own text of a list whose last section is empty reads back with its markers skipped
    a.eq(JSON.stringify(parseTickers("###Rates FX and more,^TNX,###Untitled,GC=F,###Empty")),
         JSON.stringify({ symbols: ["^TNX", "GC=F"], invalid: [], sections: ["Rates FX and more", "Untitled", "Empty"] }));
    a.eq(JSON.stringify(parseTickers("")), JSON.stringify({ symbols: [], invalid: [], sections: [] }));
  });

  t.test("final audit TVSYM: the text in TradingView's spellings reads back through the paste path: the default list's text, with and without the EXCHANGE: prefixes, adds the same 17 symbols; TradingView's own export works; a symbol the mapping does not know is written in Yahoo's spelling and listLeft names it", a => {
    const { d, l } = seededDefault();
    const text = listText(l);
    a.ok(!/[\^=]|-USD/.test(text), "no Yahoo-only spelling left in the default list's text");
    const p = parseTickers(text);
    a.eq(p.symbols.join(), flatSymbols(l).join(), "the same 17 Yahoo symbols, in the list's order"); a.eq(p.invalid.join(), "");
    a.eq(p.sections.join("|"), "Indices|Stocks|Crypto|Futures & FX");
    // the prefixes taken off (TradingView's bare names): the same 17
    const bare = text.split(",").map(x => x.startsWith("###") ? x : x.slice(x.indexOf(":") + 1)).join(",");
    a.eq(bare, "###Indices,SPY,QQQ,DIA,IWM,TNX,###Stocks,AAPL,MSFT,NVDA,AMZN,GOOGL,META,TSLA,###Crypto,BTCUSD,ETHUSD,###Futures & FX,GC1!,CL1!,EURUSD");
    a.eq(parseTickers(bare).symbols.join(), flatSymbols(l).join(), "without the prefixes: the same 17"); a.eq(parseTickers(bare).invalid.join(), "");
    // added as the paste path adds them into a new list: the default watchlist's 17
    const nl = createList(d, "Back");
    for(const s of p.symbols) a.ok(addSymbol(nl, s, { kind: seedKind(s, QT[s]) }) != null, s);
    a.eq([...flatSymbols(nl)].sort().join(), [...DEFAULT_WATCH].sort().join());
    // either spelling of one symbol is added once; Yahoo's spellings parse as before
    a.eq(parseTickers("TVC:TNX, ^TNX\nTNX;tvc:tnx").symbols.join(), "^TNX");
    a.eq(parseTickers("^GSPC,GC=F,EURUSD=X,JPY=X,BTC-USD,BRK-B,VOD.L,SIG.V,DX-Y.NYB").symbols.join(), "^GSPC,GC=F,EURUSD=X,JPY=X,BTC-USD,BRK-B,VOD.L,SIG.V,DX-Y.NYB");
    // a watchlist exported from TradingView itself (its prefixes on every symbol)
    const tv = parseTickers("###INDICES,SP:SPX,TVC:DXY,TVC:VIX,###STOCKS,NASDAQ:AAPL,NYSE:BRK.B,AMEX:SPY,LSE:BP.,###OTHER,COINBASE:BTCUSD,FX:EURUSD,NYMEX:CL1!,TVC:US10Y,BINANCE:BTCUSDT");
    a.eq(tv.symbols.join(), "^GSPC,DX-Y.NYB,^VIX,AAPL,BRK-B,SPY,BP.L,BTC-USD,EURUSD=X,CL=F", "TVSYM fix round 1: TVC:VIX, LSE:BP. read too");
    a.eq(tv.invalid.join(), "TVC:US10Y,BINANCE:BTCUSDT", "what the mapping does not know is reported, never added as something else");
    a.eq(tv.sections.join("|"), "INDICES|STOCKS|OTHER");
    // a list with symbols the mapping does not know: written in Yahoo's spelling, never dropped, named by listLeft
    const odd = flat("Odd", ["^SOX", "AAPL", "ZC=F", "BRK-B", "UNI7083-USD"]);
    a.eq(listText(odd), "^SOX,AAPL,ZC=F,BRK.B,UNI7083-USD"); a.eq(listLeft(odd).join(), "^SOX,ZC=F,UNI7083-USD"); a.eq(listCount(odd), 5);
    a.eq(parseTickers(listText(odd)).symbols.join(), "^SOX,AAPL,ZC=F,BRK-B,UNI7083-USD", "and they read back as themselves");
    // TVSYM fix round 1: the checkers' list (a class letter that is a Yahoo suffix, Brent, a two-letter London code)
    const fix = flat("Fix", ["MKC-V", "BZ=F", "^SOX", "BRK-B", "BP.L"]);
    a.eq(listText(fix), "NYSE:MKC.V,NYMEX:BZ1!,^SOX,BRK.B,LSE:BP."); a.eq(listLeft(fix).join(), "^SOX");
    a.eq(parseTickers(listText(fix)).symbols.join(), "MKC-V,BZ=F,^SOX,BRK-B,BP.L", "and they read back as themselves");
    a.eq(parseTickers(listText(fix)).invalid.join(), "");
    a.eq(listLeft(flat("Empty", [])).length, 0);
    // the add box: a TradingView spelling is a list item; one alone with a prefix (a one-symbol list's copy) is the "Add 1" result
    a.ok(looksLikeList("SP:SPX TVC:TNX")); a.ok(looksLikeList("TVC:TNX")); a.ok(looksLikeList("COMEX:GC1!")); a.ok(looksLikeList("GC1!"));
    a.ok(looksLikeList("AAPL BRK.B")); a.ok(looksLikeList("AAPL MSFT"));
    a.ok(!looksLikeList("EURUSD"), "a bare word alone is still a search"); a.ok(!looksLikeList("BRK.B")); a.ok(!looksLikeList("apple inc"));
    a.ok(!looksLikeList("FRED:DGS10"), "a FRED series is not a TradingView spelling"); a.ok(!looksLikeList("FOO:BAR")); a.ok(!looksLikeList("tvc:tnx"), "as typed: upper case");
    a.eq(JSON.stringify(parseTickers("TVC:TNX")), JSON.stringify({ symbols: ["^TNX"], invalid: [], sections: [] }));
  });

  t.test("final audit NEWS: the CSV: header, one row per symbol in the list's order with its section, the figures held (blank without), the flag and the fourth column; numbers plain; export-model.js's mark, CRLF, quoting and formula guard", a => {
    const { l } = seededDefault();
    setFlag(l, "AAPL", "red"); setFlag(l, "GC=F", "blue");
    const figs = {
      SPY: { name: "SPDR S&P 500 ETF Trust", price: 683.39, pct: 0.2448, abs: 1.67, prec: 2 },
      AAPL: { name: "Apple Inc.", price: 283.1, pct: -0.4636, abs: null, prec: 2 },              // no change of its own: derived
      "EURUSD=X": { name: "EUR/USD", price: 1.05432, pct: 0.1, abs: 0.00106, prec: 4 },
      "BTC-USD": { name: "Bitcoin USD", price: 1234567.891, pct: -2.5, abs: -31655.587, prec: 2 }, // never "1,234,567.89"
      "^TNX": { name: "CBOE Interest Rate 10 Year T No", price: 4.0549998, pct: 0.0, abs: 0, prec: 3 },
      META: { name: "Meta Platforms, Inc." },                                                      // a name, no price yet
    };
    const csv = listCsv(l, s => figs[s] || null);
    a.ok(csv.startsWith(BOM), "the UTF-8 mark (Excel)"); a.ok(csv.endsWith("\r\n")); a.ok(!/[^\r]\n/.test(csv), "CRLF only");
    const L = lines(csv);
    a.eq(L[0], "Section,Symbol,Name,Last,Change,Change %,Flag");
    a.eq(L.length, 1 + 17 + 1, "a header, 17 rows, the last line end");
    a.eq(L[1], "Indices,SPY,SPDR S&P 500 ETF Trust,683.39,1.67,0.24,");
    const row = sym => L.find(x => x.split(",")[1] === sym);
    a.eq(row("AAPL"), "Stocks,AAPL,Apple Inc.,283.1,-1.32,-0.46,Red", "the change from the price and percent shown; the flag's colour");
    a.eq(row("EURUSD=X"), "Futures & FX,EURUSD=X,EUR/USD,1.05432,0.0011,0.1,", "four decimals for a pair");
    a.eq(row("BTC-USD"), "Crypto,BTC-USD,Bitcoin USD,1234567.89,-31655.59,-2.5,", "no thousands separators");
    a.eq(row("^TNX"), "Indices,^TNX,CBOE Interest Rate 10 Year T No,4.055,0,0,", "float noise dropped (export-model.js cellPrice)");
    a.eq(row("META"), "Stocks,META,\"Meta Platforms, Inc.\",,,,", "a name with a comma is quoted; no price: blank cells");
    a.eq(row("GC=F"), "Futures & FX,GC=F,,,,,Blue", "nothing held: blank (nothing is fetched for an export)");
    a.eq(L.slice(1, -1).map(x => x.split(",")[1]).join(), flatSymbols(l).join(), "the list's own order");
    // a formula-looking name and section, quotes and line breaks in a name (export-model.js cell)
    const evil = { ...flat("x", []), sections: [{ id: "s1", name: "=SUM(A1:A9)", symbols: ["AAA", "BBB", "CCC"] }, { id: "s2", name: "B", symbols: [] }] };
    const E = lines(listCsv(evil, s => ({ AAA: { name: '=HYPERLINK("http://x.test","click")', price: 1, pct: 0, prec: 2 },
                                          BBB: { name: "+1 Inc\nline two", price: -0.5, pct: -50, abs: -0.5, prec: 2 }, CCC: { name: "@risk", price: 2, prec: 2 } })[s]));
    a.eq(E[1], `'=SUM(A1:A9),AAA,"'=HYPERLINK(""http://x.test"",""click"")",1,0,0,`, "a leading quote: never a formula; quotes doubled");
    a.eq(E[2], `'=SUM(A1:A9),BBB,"'+1 Inc\nline two",-0.5,-0.5,-50,`, "a negative number is a number, a + name is guarded");
    a.eq(E[3], `'=SUM(A1:A9),CCC,'@risk,2,,,`, "no percent: no change either");
    // fix round 1: free text that starts with "-" and a digit is guarded too (only a whole plain number is exempt)
    const neg = { ...flat("x", []), sections: [{ id: "s1", name: "-5% losers", symbols: ["AAA", "BBB"] }, { id: "s2", name: "B", symbols: [] }] };
    const G = lines(listCsv(neg, s => ({ AAA: { name: "-2+3+cmd|' /C calc'!A0", price: -1.25, pct: -3.5, abs: -0.05, prec: 2 },
                                         BBB: { name: "-12.5", price: 2, prec: 2 } })[s]));
    a.eq(G[1], `'-5% losers,AAA,'-2+3+cmd|' /C calc'!A0,-1.25,-0.05,-3.5,`, "the section and the name guarded; the negative figures plain");
    a.eq(G[2], `'-5% losers,BBB,-12.5,2,,,`, "a name that is a plain number is a number");
    // a flat list: the section column is blank; the fourth column when the list shows one (its long name, its value)
    const tech = flat("Tech", ["NVDA", "AMD"], { column: "mcap", flags: { AMD: "green" } });
    const T = lines(listCsv(tech, s => s === "NVDA" ? { name: "NVIDIA Corporation", price: 177.5, pct: 1, prec: 2, c4: 4312000000000 } : null));
    a.eq(T[0], "Section,Symbol,Name,Last,Change,Change %,Flag,Market cap"); a.eq(T[1], ",NVDA,NVIDIA Corporation,177.5,1.76,1,,4312000000000");
    a.eq(T[2], ",AMD,,,,,Green,");
    a.eq(FOURTH_CSV.w52.cell(0.7349), "73.5"); a.eq(FOURTH_CSV.vol.cell(51234567.2), "51234567"); a.eq(FOURTH_CSV.rvol.cell(1.234), "1.23");
    a.eq(Object.keys(FOURTH_CSV).join(), "vol,rvol,ext,w52,mcap", "every fourth column has a CSV column");
    a.eq(listTable({ ...tech, column: "nope" }).header.join(), LIST_COLS.join(), "an unknown column: none");
    // an empty list: the header only; a list with no quotes held at all: every figure blank
    a.eq(listCsv(flat("Empty", []), () => null), BOM + "Section,Symbol,Name,Last,Change,Change %,Flag\r\n");
    const bare = lines(listCsv(flat("Bare", ["SPY", "QQQ"])));
    a.eq(bare.slice(1, 3).join("|"), ",SPY,,,,,|,QQQ,,,,,");
    // the day change: the source's own, else from the price and the percent, else none
    a.eq(dayChange({ price: 100, pct: 1, abs: 0.9 }), 0.9); a.near(dayChange({ price: 101, pct: 1 }), 1, 1e-12);
    a.eq(dayChange({ price: 0, pct: -100 }), null); a.eq(dayChange({ price: 5 }), null); a.eq(dayChange(), null);
  });

  t.test("final audit NEWS: file names: ChartDesk-<list name>-<YYYY-MM-DD>.csv / .txt, safe on Windows and macOS, letters of any script and emoji kept, never cut inside a character", a => {
    const day = new Date(2026, 11, 1, 21, 45);
    a.eq(listFileName("Main", "csv", day), "ChartDesk-Main-2026-12-01.csv");
    a.eq(listFileName("Main", "txt", day), "ChartDesk-Main-2026-12-01.txt");
    a.eq(listFileName("Futures & FX picks", "csv", day), "ChartDesk-Futures & FX picks-2026-12-01.csv", "spaces and & are fine on both");
    a.eq(listFileName('a/b\\c:d*e?f"g<h>i|j', "csv", day), "ChartDesk-a_b_c_d_e_f_g_h_i_j-2026-12-01.csv", "Windows' and macOS's forbidden characters");
    a.eq(listFileName("Été 株 Ünïcödé 🚀", "csv", day), "ChartDesk-Été 株 Ünïcödé 🚀-2026-12-01.csv", "any script, emoji");
    a.eq(listFileName("E\u0301te\u0301", "csv", day), "ChartDesk-Été-2026-12-01.csv", "composed (NFC)");
    a.eq(listFileName("evil\u202etxt.exe", "csv", day), "ChartDesk-eviltxt.exe-2026-12-01.csv", "no direction override to disguise the extension");
    a.eq(listFileName("tab\there\nnew\u0007bell", "csv", day), "ChartDesk-tab_here_new_bell-2026-12-01.csv", "control characters");
    a.eq(listFileName("   ", "csv", day), "ChartDesk-Watchlist-2026-12-01.csv"); a.eq(listFileName(null, "csv", day), "ChartDesk-Watchlist-2026-12-01.csv");
    const long = "🚀".repeat(59) + "ab" + "c".repeat(20);
    const cut = listFileName(long, "csv", day).slice("ChartDesk-".length, -"-2026-12-01.csv".length);
    a.eq(Array.from(cut).length, 60, "60 characters"); a.eq(cut, "🚀".repeat(59) + "a", "whole emoji (never half a surrogate pair)");
    a.eq(listFileName("x", "csv", new Date(2027, 0, 9)), "ChartDesk-x-2027-01-09.csv", "this computer's day, zero-padded");
  });
}
