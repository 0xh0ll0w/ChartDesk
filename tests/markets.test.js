/* Item 22: the market strip and the Markets tab (pure parts: js/markets-model.js, the prefs keys,
   the phone tab bar's overflow). The screener / trending samples are trimmed from Yahoo's live
   answers through /api/screener?id=day_gainers and /api/trending on 2026-11-22. */
import { SYMBOL_RE, STRIP_DEFAULT, STRIP_MAX, SHORT_NAMES, shortName, normStripSymbols, sameList, editStrip, chartRow, pickFigures,
         changeWords, chipModel, SECTORS, SECTOR_SYMS, heatLevel, sectorTile, MOVERS_LISTS, MOVERS_IDS, normMoversList,
         moversPeriod, MOVERS_MAX_AGE, MOVERS_SLOW_AGE, parseScreener, parseTrending, moverRows, cleanText } from "../js/markets-model.js";
import { SYMBOL_RE as USERDATA_SYMBOL_RE, defaultDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { normPrefs, changedPrefs, PREF_DEFAULTS } from "../js/prefs.js";
import { rowCells, quoteRow } from "../js/watch-model.js";
import { tabBarItems, tabBarOverflow, tabBarBudget, TABBAR_BTN_MIN } from "../js/responsive.js";
import { EMPTY_STATES } from "../js/empty-state.js";
import { screenerReq, trendingReq } from "../js/api-routes.js";
import { classifySession, watchCadence, WATCH_MS, STALE_REGULAR_S } from "../js/market.js";

export const GAINERS = { finance: { result: [{ id: "ec5bebb9-b7b2-4474-9e5c-3e258b61cbe6", title: "Day Gainers", count: 25, quotes: [
  { symbol: "GAP", shortName: "Gap, Inc. (The)", longName: "The Gap, Inc.", quoteType: "EQUITY", marketState: "CLOSED", regularMarketPrice: 20.94,
    regularMarketChange: 2.15, regularMarketChangePercent: 11.4423, regularMarketTime: 1795208403, regularMarketPreviousClose: 18.79, priceHint: 2,
    exchangeDataDelayedBy: 20, quoteSourceName: "Nasdaq Real Time Price", exchangeTimezoneName: "America/New_York" },
  { symbol: "GPN", shortName: "Global Payments Inc.", longName: "Global Payments Inc.", quoteType: "EQUITY", marketState: "CLOSED", regularMarketPrice: 91.83,
    regularMarketChange: 8.31001, regularMarketChangePercent: 9.94972, regularMarketTime: 1795208403, regularMarketPreviousClose: 83.52, priceHint: 2,
    exchangeDataDelayedBy: 20, quoteSourceName: "Nasdaq Real Time Price", exchangeTimezoneName: "America/New_York" },
  { symbol: "BKE", shortName: "Buckle, Inc. (The)", longName: "The Buckle, Inc.", quoteType: "EQUITY", marketState: "CLOSED", regularMarketPrice: 44.15,
    regularMarketChange: 2.37, regularMarketChangePercent: 5.67258, regularMarketTime: 1795208402, regularMarketPreviousClose: 41.78, priceHint: 2,
    exchangeDataDelayedBy: 20, quoteSourceName: "Delayed Quote", exchangeTimezoneName: "America/New_York" },
] }], error: null } };
export const TRENDING = { finance: { result: [{ count: 6, quotes: [{ symbol: "V" }, { symbol: "APP" }, { symbol: "AXP" }, { symbol: "NFLX" }, { symbol: "TTWO" }, { symbol: "^TWII" }],
  jobTimestamp: 1795330986066, startInterval: 202611220600, keyVersion: "v3" }], error: null } };

export default function(t){
  t.test("item 22: the strip's list: the plan's ten by default, cleaned (rule, case, repeats, at most 20), edits (add, move, remove) with their messages", a => {
    a.eq(STRIP_DEFAULT.join(), "^GSPC,^IXIC,^DJI,^RUT,^VIX,^TNX,DX-Y.NYB,GC=F,CL=F,BTC-USD", "the plan's list, in its order");
    a.eq(SYMBOL_RE.source, USERDATA_SYMBOL_RE.source, "the server's symbol rule (userdata.js)");
    a.eq(normStripSymbols(undefined).join(), STRIP_DEFAULT.join(), "a document from before item 22: the default");
    a.eq(normStripSymbols([]).length, 0, "an emptied list stays empty");
    a.eq(normStripSymbols([" ^gspc", "^GSPC", "aapl/spy", "<b>", 7, "gc=f"]).join(), "^GSPC,GC=F", "upper case, no repeat, no ratio, no junk");
    a.eq(normStripSymbols(Array.from({ length: 30 }, (_, i) => "S" + i)).length, STRIP_MAX);
    for(const s of STRIP_DEFAULT) a.ok(SHORT_NAMES[s], s + " has a short name");
    a.eq(shortName("^gspc"), "S&P 500"); a.eq(shortName("NVDA"), "NVDA", "any other symbol shows itself");
    let r = editStrip(STRIP_DEFAULT, { add: " ^n225 " });
    a.eq(r.error, ""); a.eq(r.list.at(-1), "^N225");
    a.ok(/already/.test(editStrip(r.list, { add: "^N225" }).error), "a repeat is refused with a reason");
    a.ok(/Not a symbol/.test(editStrip(r.list, { add: "AAPL/SPY" }).error));
    a.ok(/Type a symbol/.test(editStrip(r.list, { add: "  " }).error));
    a.ok(/at most 20/.test(editStrip(Array.from({ length: 20 }, (_, i) => "S" + i), { add: "X" }).error));
    r = editStrip(STRIP_DEFAULT, { move: "^DJI", by: -1 });
    a.eq(r.list.slice(0, 3).join(), "^GSPC,^DJI,^IXIC", "moved one place left");
    a.eq(editStrip(STRIP_DEFAULT, { move: "^GSPC", by: -1 }).list.join(), STRIP_DEFAULT.join(), "the first cannot go further left");
    a.eq(editStrip(STRIP_DEFAULT, { move: "BTC-USD", by: 1 }).list.join(), STRIP_DEFAULT.join());
    a.eq(editStrip(STRIP_DEFAULT, { remove: "^VIX" }).list.includes("^VIX"), false);
    a.ok(sameList(["A", "B"], ["A", "B"]) && !sameList(["A", "B"], ["B", "A"]) && !sameList(["A"], null));
  });

  t.test("item 22: prefs: stripOn, stripSymbols, moversList; schema-2 round trip; changedPrefs compares the list by its items", a => {
    const d = normPrefs(undefined);
    a.eq(d.stripOn, true); a.eq(d.stripSymbols.join(), STRIP_DEFAULT.join()); a.eq(d.moversList, "day_gainers");
    a.eq(normPrefs({ stripOn: "no" }).stripOn, true, "a broken value: the default");
    a.eq(normPrefs({ moversList: "everything" }).moversList, "day_gainers");
    a.eq(normPrefs({ moversList: "trending" }).moversList, "trending");
    a.eq(changedPrefs({}, {}).length, 0, "two default lists (two arrays) are no change");
    a.eq(changedPrefs({ stripSymbols: ["^GSPC"] }, { stripSymbols: ["^gspc"] }).length, 0, "the same symbols");
    a.eq(changedPrefs({ stripSymbols: ["^GSPC", "^DJI"] }, { stripSymbols: ["^DJI", "^GSPC"] }).join(), "stripSymbols", "another order is a change");
    const doc = defaultDoc();
    a.eq(doc.settings.stripSymbols.join(), STRIP_DEFAULT.join()); a.ok(doc.settings.stripSymbols !== STRIP_DEFAULT, "a copy, never the frozen list");
    const st = stateFromDoc(doc);
    st.prefs = normPrefs({ ...st.prefs, stripOn: false, stripSymbols: ["^N225", "SI=F"], moversList: "most_actives" });
    writeStateToDoc(doc, st, ["prefs"]);
    a.eq(doc.settings.stripOn, false); a.eq(doc.settings.stripSymbols.join(), "^N225,SI=F"); a.eq(doc.settings.moversList, "most_actives");
    a.eq(stateFromDoc(doc).prefs.stripSymbols.join(), "^N225,SI=F", "read back");
    a.eq(PREF_DEFAULTS.stripOn, true);
  });

  t.test("item 22: pickFigures: a member's row exactly (so the strip equals the watchlist), the header's for the chart symbol, else the newest quote, the spark close when it is newer", a => {
    const row = { price: 3515.4, chg: -4.62, prec: 2, priceAt: 1795200000, name: "Gold", ext: null, delay: 10, src: "quote", closes: [1, 2], prev: 1, at: 1 };
    const q = { symbol: "GC=F", regularMarketPrice: 3600, regularMarketChange: 10, regularMarketChangePercent: 0.28, regularMarketTime: 1795300000, priceHint: 2 };
    a.eq(pickFigures({ row, quotes: [q] }), row, "the row itself, even with a newer quote held (the row will take it on its own)");
    const chart = chartRow({ price: 117.98, abs: -2.27, pct: -1.89, prec: 2, at: 1795208402 }, "Walt Disney");
    a.eq(chart.src, "chart"); a.eq(chart.chg, -1.89); a.eq(chart.name, "Walt Disney");
    a.eq(pickFigures({ chart, quotes: [q] }), chart, "the chart symbol outside the list: the header's figures");
    a.eq(chartRow(null), null); a.eq(chartRow({ price: NaN }), null);
    const older = { ...q, regularMarketPrice: 3500, regularMarketTime: 1795200000 };
    a.eq(pickFigures({ quotes: [older, q] }).price, 3600, "the newest quote by Yahoo's time");
    a.eq(pickFigures({ quotes: [q, older] }).price, 3600, "whatever the order");
    a.eq(pickFigures({ quotes: [{ symbol: "X" }] }), null, "a quote without a price: nothing");
    const spark = { price: 3610, chg: 0.5, prec: 2, priceAt: null, at: 1795300300, src: "spark" };
    a.eq(pickFigures({ quotes: [q], spark }).src, "spark", "a spark close after the quote's time (no crumb since)");
    a.eq(pickFigures({ quotes: [q], spark: { ...spark, at: 1795299000 } }).price, 3600, "an older spark close: the quote");
    a.eq(pickFigures({ spark }).src, "spark", "nothing else: the spark close");
    a.eq(pickFigures({}), null);
    // the texts are the watchlist's own
    const qr = quoteRow(GAINERS.finance.result[0].quotes[0]);
    a.eq(rowCells(qr).chg, "+11.44%"); a.eq(rowCells(qr).cls, "up");
  });

  t.test("item 22: a strip chip: short name, the watchlist's price and signed change texts, the direction in words, the tooltip; no figures yet / no data", a => {
    const fig = { price: 6910.39, chg: -3.7012, prec: 2, priceAt: 1, src: "quote", delay: 0 };
    const m = chipModel("^gspc", fig, { quote: { shortName: "S&P 500 <index>" }, current: false });
    a.eq(m.sym, "^GSPC"); a.eq(m.label, "S&P 500"); a.eq(m.price, rowCells(fig).price); a.eq(m.chg, "-3.70%", "the sign, not colour alone");
    a.eq(m.cls, "down"); a.eq(m.aria, "S&P 500, 6,910.39, down 3.70%");
    a.ok(m.tip.startsWith("^GSPC · S&P 500 <index>"), m.tip); a.ok(/Click to open its chart/.test(m.tip));
    const cur = chipModel("GC=F", { ...fig, delay: 10 }, { current: true });
    a.eq(cur.current, true); a.ok(cur.aria.endsWith(", on the chart")); a.ok(/Delayed 10 min/.test(cur.tip)); a.ok(/On the chart/.test(cur.tip));
    const sp = chipModel("BTC-USD", { price: 59598.66, chg: 3.3, prec: 2, src: "spark" });
    a.ok(/last 5-minute close \(quotes unavailable\)/.test(sp.tip));
    const none = chipModel("ZZQX", null, {});
    a.eq(none.price, "—"); a.eq(none.chg, ""); a.eq(none.aria, "ZZQX, no price yet"); a.ok(/Waiting for its quote/.test(none.tip));
    a.eq(chipModel("ZZQX", null, { noData: true }).aria, "ZZQX, no data");
    a.eq(changeWords(0.001), "unchanged"); a.eq(changeWords(1.234), "up 1.23%"); a.eq(changeWords(null), "");
    a.eq(cleanText("a\n\tb  <c>", 4), "a b…");
  });

  t.test("item 22: the sector heat row: the 11 SPDR ETFs; heat levels by size each way (sign always written); a tile's words", a => {
    a.eq(SECTOR_SYMS.length, 11); a.eq(new Set(SECTOR_SYMS).size, 11);
    a.eq([...SECTOR_SYMS].sort().join(), "XLB,XLC,XLE,XLF,XLI,XLK,XLP,XLRE,XLU,XLV,XLY", "the plan's eleven");
    a.eq(JSON.stringify(heatLevel(null)), '{"dir":"none","level":0}');
    a.eq(JSON.stringify(heatLevel(0.004)), '{"dir":"flat","level":0}');
    a.eq(JSON.stringify(heatLevel(0.3)), '{"dir":"up","level":1}');
    a.eq(JSON.stringify(heatLevel(-0.5)), '{"dir":"down","level":2}', "0.5% starts level 2");
    a.eq(JSON.stringify(heatLevel(1.49)), '{"dir":"up","level":2}');
    a.eq(JSON.stringify(heatLevel(-7.27)), '{"dir":"down","level":3}');
    const tile = sectorTile(SECTORS[0], { price: 230.5, chg: -7.27, prec: 2 });
    a.eq(tile.label, "Tech"); a.eq(tile.chg, "-7.27%"); a.eq(tile.dir, "down"); a.eq(tile.level, 3);
    a.eq(tile.aria, "Technology (XLK), down 7.27%"); a.ok(/XLK · Technology Select Sector SPDR/.test(tile.tip));
    const none = sectorTile(SECTORS[1], null);
    a.eq(none.chg, "—"); a.eq(none.dir, "none"); a.eq(none.aria, "Financials (XLF), no price yet");
  });

  t.test("item 22: the movers lists: screener and trending answers parsed (rule, repeats, caps), rows with the newest figures, the watchlist's ✓, the chart symbol; cadence; requests", a => {
    a.eq(MOVERS_IDS.join(), "day_gainers,day_losers,most_actives,trending");
    a.eq(MOVERS_LISTS.map(l => l.label).join(), "Gainers,Losers,Active,Trending");
    a.eq(normMoversList("x"), "day_gainers");
    a.eq(moversPeriod("auto"), MOVERS_MAX_AGE); a.eq(MOVERS_MAX_AGE, 60000, "the plan's 60 s");
    a.eq(moversPeriod("fast"), MOVERS_MAX_AGE); a.eq(moversPeriod("slow"), MOVERS_SLOW_AGE); a.eq(moversPeriod("manual"), null, "manual: no timed refresh");
    const items = parseScreener(GAINERS);
    a.eq(items.map(x => x.sym).join(), "GAP,GPN,BKE");
    a.eq(items[0].q.regularMarketPrice, 20.94);
    a.eq(parseScreener({}), null); a.eq(parseScreener({ finance: { result: [{}] } }), null);
    const junk = { finance: { result: [{ quotes: [{ symbol: "AAPL" }, { symbol: "aapl" }, { symbol: "<x>" }, {}, ...Array.from({ length: 40 }, (_, i) => ({ symbol: "Q" + i }))] }] } };
    a.eq(parseScreener(junk).length, 25, "at most 25"); a.eq(parseScreener(junk)[0].sym, "AAPL"); a.eq(parseScreener(junk)[1].sym, "Q0", "repeat and junk left out");
    const tr = parseTrending(TRENDING);
    a.eq(tr.map(x => x.sym).join(), "V,APP,AXP,NFLX,TTWO,^TWII"); a.ok(tr.every(x => x.q === null), "symbols only");
    a.eq(parseTrending({ finance: { result: [] } }), null);
    // rows: the screener's quote unless a newer one is held; a member shows its row
    const held = { GPN: { ...GAINERS.finance.result[0].quotes[1], regularMarketPrice: 92.5, regularMarketChangePercent: 10.75, regularMarketTime: 1795208500 } };
    const memberRow = { BKE: { price: 44.2, chg: 5.79, prec: 2, priceAt: 1795208402, src: "quote", name: "Buckle" } };
    const figuresOf = (sym, q) => pickFigures({ row: memberRow[sym] || null, quotes: [held[sym], q].filter(Boolean) });
    const rows = moverRows(items, { figuresOf, watch: ["BKE"], chartSym: "gap" });
    a.eq(rows.map(r => `${r.sym} ${r.price} ${r.chg} ${r.cls} ${r.inWatch ? "✓" : "+"}${r.current ? " *" : ""}`).join(" | "),
      "GAP 20.94 +11.44% up + * | GPN 92.50 +10.75% up + | BKE 44.20 +5.79% up ✓");
    a.eq(rows[0].name, "Gap, Inc. (The)"); a.eq(rows[0].aria, "GAP, Gap, Inc. (The), 20.94, up 11.44%"); a.ok(/On the chart/.test(rows[0].tip));
    const trows = moverRows(tr, { figuresOf: () => null, nameOf: s => s === "V" ? "Visa" : "" });
    a.eq(trows[0].price, "—"); a.eq(trows[0].name, "Visa"); a.eq(trows[0].aria, "V, Visa, no price yet");
    a.eq(screenerReq("day_losers", 25).api, "screener?id=day_losers&count=25"); a.eq(screenerReq("x").yahoo, null, "/api only");
    a.eq(trendingReq(20).api, "trending?count=20");
    const es = EMPTY_STATES.movers;
    a.ok(es && es.text.length <= 110 && !/\n/.test(es.text), "the empty list's words, one line");
  });

  t.test("item 22: a strip index Yahoo calls REGULAR all weekend (DX-Y.NYB: no trading periods, last trade Friday) counts as closed once its last trade is 2 h old", a => {
    const fri = 1795211999;                                   // Fri 2026-11-20 17:59:59 New York, its last trade
    const sunMs = Date.UTC(2026, 10, 22, 8, 40);              // Sun 03:40 New York
    const info = { type: "INDEX", tz: "America/New_York", marketState: "REGULAR", marketStateAt: sunMs - 60000, lastDataTs: fri };
    a.eq(classifySession(info, sunMs, "DX-Y.NYB").state, "closed", "Sunday: closed (polled every 5 min, not 30 s)");
    a.eq(watchCadence(classifySession(info, sunMs, "DX-Y.NYB"), { now: sunMs }), WATCH_MS.closed);
    // a regular session with a recent trade stays regular; a 10-min delayed feed is far inside the 2 h
    const tue = Date.UTC(2026, 10, 24, 15, 0) / 1000;
    a.eq(classifySession({ ...info, marketStateAt: tue * 1000 - 1000, lastDataTs: tue - 600 }, tue * 1000, "DX-Y.NYB").state, "regular");
    a.eq(classifySession({ ...info, marketStateAt: tue * 1000 - 1000, lastDataTs: tue - 7300 }, tue * 1000, "DX-Y.NYB").state, "closed", "no trade for over 2 h");
    a.eq(classifySession({ ...info, marketStateAt: tue * 1000 - 1000, lastDataTs: null }, tue * 1000, "DX-Y.NYB").state, "regular", "no trade time known: as Yahoo says");
    a.eq(STALE_REGULAR_S, 7200);
  });

  t.test("item 22 (item 46's deferred piece): the phone's tab bar holds as many buttons as the width gives each label room for; the rest are listed in the More view", a => {
    const tabs = ["watch", "details", "performance", "financials", "news", "markets"].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1), icon: "" }));
    a.eq(TABBAR_BTN_MIN, 68);
    a.eq(tabBarBudget(375), 5, "375 px: Chart, three tabs, More (75 px each: 'Performance' fits)");
    a.eq(tabBarBudget(430), 6); a.eq(tabBarBudget(320), 5, "never fewer than five"); a.eq(tabBarBudget(NaN), 5);
    const max = tabBarBudget(375);
    a.eq(tabBarItems(tabs, { max }).map(x => x.id).join(), "chart,side:watch,side:details,side:performance,more");
    a.eq(tabBarOverflow(tabs, { max }).map(x => x.id).join(), "side:financials,side:news,side:markets");
    // a tab shown from the More view's list keeps More marked; its list entry is the current one
    const it = tabBarItems(tabs, { view: "side", tab: "markets", max });
    a.eq(it.find(x => x.current).id, "more");
    a.eq(tabBarOverflow(tabs, { view: "side", tab: "markets", max }).find(x => x.current).id, "side:markets");
    a.eq(tabBarItems(tabs, { view: "side", tab: "details", max }).find(x => x.current).id, "side:details");
    // without a budget (and with room) nothing overflows: the old behaviour
    a.eq(tabBarItems(tabs).length, 8); a.eq(tabBarOverflow(tabs).length, 0);
    a.eq(tabBarOverflow(tabs.slice(0, 3), { max }).length, 0, "three tabs fit five buttons");
  });
}
