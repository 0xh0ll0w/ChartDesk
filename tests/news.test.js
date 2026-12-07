/* Item 21: the News tab's model (js/news-model.js, pure), the "news" marker kind (js/events.js)
   and the chart view's N markers (js/chart.js createChartView on the fake library of
   tests/chart.test.js). Fixtures: the first three headlines of Yahoo's live AAPL answer through
   /api/news?symbol=AAPL&count=20 on 2026-11-22 (19 items came back), as sent. */
import { NEWS_COUNT, NEWS_MAX_AGE, NEWS_SLOW_AGE, RETRY_MS, WATCH_NEWS_MAX, NEWS_SHOWN_MAX, CHIPS_MAX, THUMB_HOST,
         cleanText, safeLink, thumbUrl, tickerList, cryptoWord, newsQuery, newsSymbols, newsPeriod, parseNews, mergeNews,
         relTime, absTime, isoTime, updatedText, chipsFor, newsMarkItems, entryStatus, newsModel, copyTime, takeNews, keepOlder } from "../js/news-model.js";
import { KIND_ORDER, KIND_TEXT, markSide, markColorKey, tipLine, tipLines, groupMarks, placeOnBars, thinStride, MENU_TIPS, NEWS_TIP_MAX,
         newsPlace, thinned } from "../js/events.js";
import { EMPTY_STATES, emptyStateModel } from "../js/empty-state.js";
import { newsReq } from "../js/api-routes.js";
import { normPrefs, PREF_DEFAULTS, NEWS_SCOPES } from "../js/prefs.js";
import { IND_SPEC, defaultDoc } from "../js/userdata.js";
import { createChartView, IND_DEFS } from "../js/chart.js";
import { dateStr, offsetFnFor } from "../js/time.js";
import { fakeLwc, frames, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";

async function read(rel){
  const url = new URL(rel, import.meta.url);
  if(globalThis.process?.versions?.node){
    const { readFileSync } = await import("node:fs");
    return readFileSync(url, "utf8");
  }
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
  return r.text();
}
const TAB_SRC = await read("../js/news.js");

const THUMB = (id, img) => ({ resolutions: [
  { url: `https://media.zenfs.com/en/${img}`, width: 3840, height: 2560, tag: "original" },
  { url: `https://s.yimg.com/lo/mysterio/api/${id}/subgraphmysterio/resizefill_w140_h140/https:%2F%2Fmedia.zenfs.com%2Fen%2F${img}`, width: 140, height: 140, tag: "140x140" }] });
/** Yahoo's live AAPL answer (2026-11-22), its first three headlines. The thumbnails' long hex ids are cut
    to 16 digits (item 52: the guest build's privacy scan takes a run of 32 or more for a possible key). */
export const AAPL_NEWS = { count: 19, totalTime: 39, timeTakenForNews: 600, news: [
  { uuid: "a01ad607-2c00-31c0-8648-393a7c6b7b39", title: "GTA 6's $3.79 billion debut sends Apple stock investors an unmistakable signal", publisher: "TheStreet",
    link: "https://finance.yahoo.com/markets/stocks/articles/gta-6s-3-79-billion-041700009.html", providerPublishTime: 1795321020, type: "STORY",
    thumbnail: THUMB("84670A3A0E13E38C", "thestreet_881%2F6586f0d36f1bfdf8.jpg"), relatedTickers: ["AAPL", "TTWO"] },
  { uuid: "25b2cf43-77b9-36ba-8597-00ef2079e6a2", title: "Intuit vs. Oracle: Which Technology Stock Is a Better Buy for 2027?", publisher: "Motley Fool",
    link: "https://finance.yahoo.com/markets/stocks/articles/intuit-vs-oracle-technology-stock-000025706.html", providerPublishTime: 1795305625, type: "STORY",
    thumbnail: THUMB("0F37760882846D4E", "motleyfool.com%2F13b923be5f243ad2.jpg"), relatedTickers: ["INTU", "ORCL", "AAPL"] },
  { uuid: "9ef9da98-bccf-3565-9a30-9bc3e57ad4b9", title: "Dow Jones Futures: After Nvidia, Anthropic Fuel Worst Week Since Covid, Look For These 'Absolute Losers'",
    publisher: "Investor's Business Daily", link: "https://finance.yahoo.com/m/9ef9da98-bccf-3565-9a30-9bc3e57ad4b9/dow-jones-futures%3A-after.html",
    providerPublishTime: 1795288729, type: "STORY", thumbnail: THUMB("1AF30FAA15687794", "ibd.com%2F5f62bcb78f92eedc.jpg_up.jpg"),
    relatedTickers: ["^DJI", "ANT", "NVDA", "^VIX", "^GSPC", "^IXIC", "GKOS", "AAPL", "AMZN", "TGT", "NTSK", "CRWD", "ZS"] },
] };
const NOW = 1795325400 * 1000;                  // Sun 22 Nov 2026 05:30 UTC (00:30 EST)
const NY = { symbol: "AAPL", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, currency: "USD", longName: "Apple Inc." };
const item = (uuid, ts, tickers = [], from = []) => ({ uuid, title: "T " + uuid, publisher: "P", link: "https://finance.yahoo.com/" + uuid, ts, tickers, thumb: null, from });

export default function(t){
  t.test("item 21: parseNews on Yahoo's live AAPL answer: text, link, time, tickers, Yahoo's own 140 px thumbnail; newest first", a => {
    const xs = parseNews(AAPL_NEWS, { sym: "aapl" });
    a.eq(xs.length, 3);
    a.eq(xs.map(x => x.ts).join(), "1795321020,1795305625,1795288729", "newest first");
    const x = xs[0];
    a.eq(x.uuid, "a01ad607-2c00-31c0-8648-393a7c6b7b39");
    a.eq(x.title, "GTA 6's $3.79 billion debut sends Apple stock investors an unmistakable signal");
    a.eq(x.publisher, "TheStreet"); a.eq(x.link, "https://finance.yahoo.com/markets/stocks/articles/gta-6s-3-79-billion-041700009.html");
    a.eq(x.tickers.join(), "AAPL,TTWO"); a.eq(x.from.join(), "AAPL");
    a.ok(x.thumb.startsWith(`https://${THUMB_HOST}/lo/mysterio/api/84670A3A`), "the s.yimg.com 140 px copy");
    a.ok(xs.every(y => new URL(y.thumb).hostname === THUMB_HOST), "never the original on media.zenfs.com");
    a.eq(xs[2].tickers.length, 13);
    // final audit NEWS: 50 headlines (the owner's request; was 20), one count everywhere: the route's default is NEWS_COUNT
    a.eq(NEWS_COUNT, 50); a.eq(newsReq("AAPL", NEWS_COUNT).api, "news?symbol=AAPL&count=50"); a.eq(newsReq("GC=F").api, "news?symbol=GC%3DF&count=50");
    a.eq(newsReq("MSFT").api, newsReq("MSFT", NEWS_COUNT).api, "newsReq's default count is NEWS_COUNT");
    a.eq(newsReq("^GSPC").yahoo, null, "/api only");
  });

  t.test("item 21: network strings are cleaned and checked: no javascript: links, no third-party thumbnails, no private tickers, no repeats", a => {
    a.eq(cleanText("  Apple\u0000 <b>beats</b>\n\testimates  "), "Apple <b>beats</b> estimates", "control characters and runs of space: one space (HTML stays text)");
    a.eq(cleanText("x".repeat(400)).length, 300); a.ok(cleanText("x".repeat(400)).endsWith("…"));
    a.eq(cleanText(42), ""); a.eq(cleanText(null), "");
    a.eq(safeLink("javascript:alert(1)"), null); a.eq(safeLink("data:text/html,x"), null); a.eq(safeLink("/relative"), null);
    // (written in two parts so that the guest build's privacy scan does not take "pw", the "@" and the host for an email address)
    a.eq(safeLink("https://user:pw" + "@finance.yahoo.com/x"), null, "no credentials in a link");
    a.eq(safeLink("http://example.com/a b"), "http://example.com/a%20b"); a.eq(safeLink(5), null);
    a.eq(thumbUrl({ resolutions: [{ url: "https://media.zenfs.com/x.jpg", width: 140 }] }), null, "a third-party host: none");
    a.eq(thumbUrl({ resolutions: [{ url: "http://s.yimg.com/x", width: 140 }] }), null, "Yahoo's host over http: none");
    a.eq(thumbUrl({ resolutions: [{ url: "https://s.yimg.com.evil.test/x", width: 140 }] }), null, "a look-alike host: none");
    a.eq(thumbUrl({ resolutions: [{ url: "https://s.yimg.com/big", width: 800 }, { url: "https://s.yimg.com/small", width: 140 }] }), "https://s.yimg.com/small", "the size nearest 140");
    a.eq(thumbUrl(null), null); a.eq(thumbUrl({ resolutions: "x" }), null);
    a.eq(tickerList(["aapl", "AAPL", "OPAI.PVT", "BRK-B", "bad sym", 7, "^GSPC", "GC=F"]).join(), "AAPL,BRK-B,^GSPC,GC=F");
    const odd = { news: [
      { uuid: "u1", title: "<img src=x onerror=alert(1)>", publisher: "<script>", link: "https://finance.yahoo.com/a", providerPublishTime: 1795300000, relatedTickers: ["X"] },
      { uuid: "u1", title: "again", link: "https://finance.yahoo.com/b", providerPublishTime: 1795300001 },
      { uuid: "u2", title: "bad link", link: "javascript:alert(1)", providerPublishTime: 1795300000 },
      { uuid: "u3", title: "", link: "https://finance.yahoo.com/c", providerPublishTime: 1795300000 },
      { uuid: "u4", title: "no time", link: "https://finance.yahoo.com/d" },
      { title: "no uuid", link: "https://finance.yahoo.com/e", providerPublishTime: 1795290000 },
      null, "x",
    ] };
    const xs = parseNews(odd);
    a.eq(xs.map(x => x.uuid).join(), "u1,https://finance.yahoo.com/e", "the first copy of a uuid; a missing uuid: its link");
    a.eq(xs[0].title, "<img src=x onerror=alert(1)>", "kept as plain text (the tab writes it with textContent)");
    a.eq(xs[0].thumb, null);
    a.eq(parseNews(null).length, 0); a.eq(parseNews({ news: "x" }).length, 0);
  });

  t.test("item 21: what is asked: a symbol by itself, a coin by its name with only the headlines tagged with it (Yahoo answers none for BTC-USD), nothing for a ratio", a => {
    a.eq(JSON.stringify(newsQuery("aapl", "equity")), JSON.stringify({ q: "AAPL", filter: null }));
    a.eq(JSON.stringify(newsQuery("^GSPC", "index")), JSON.stringify({ q: "^GSPC", filter: null }));
    a.eq(JSON.stringify(newsQuery("GC=F", "future")), JSON.stringify({ q: "GC=F", filter: null }));
    a.eq(JSON.stringify(newsQuery("EURUSD=X", "fx")), JSON.stringify({ q: "EURUSD=X", filter: null }));
    a.eq(JSON.stringify(newsQuery("BTC-USD", "crypto", "Bitcoin USD")), JSON.stringify({ q: "Bitcoin", filter: "BTC-USD" }), "the quote's name");
    a.eq(JSON.stringify(newsQuery("ETH-USD", "crypto")), JSON.stringify({ q: "Ethereum", filter: "ETH-USD" }), "no name held: the built-in one");
    a.eq(JSON.stringify(newsQuery("ETH-USD", null)), JSON.stringify({ q: "Ethereum", filter: "ETH-USD" }), "kind unknown: the pair's spelling says crypto");
    a.eq(JSON.stringify(newsQuery("ZZZ-USD", "crypto")), JSON.stringify({ q: "ZZZ-USD", filter: null }), "an unknown coin: by its symbol");
    a.eq(cryptoWord("SOL-USD", "SOL-USD"), "Solana", "a name that is the symbol: the built-in name");
    a.eq(cryptoWord("XRP-USD", "XRP USD"), "XRP");
    a.eq(newsQuery("AAPL/SPY", "equity"), null, "a ratio has no news of its own");
    a.eq(newsQuery("", null), null);
    // the coin's own headlines only: Bitcoin's answer carries IBIT / BLK stories without BTC-USD
    const btc = { news: [
      { uuid: "b1", title: "BlackRock ETF", link: "https://finance.yahoo.com/1", providerPublishTime: 1795300000, relatedTickers: ["IBIT", "BLK", "SOSO-USD"] },
      { uuid: "b2", title: "Bitcoin breaks below $60,000", link: "https://finance.yahoo.com/2", providerPublishTime: 1795300100, relatedTickers: ["BTC-USD", "BLK", "IBIT"] } ] };
    a.eq(parseNews(btc, { sym: "BTC-USD", filter: "BTC-USD" }).map(x => x.uuid).join(), "b2");
  });

  t.test("item 21: the watchlist view merges the first 15 watchlist symbols' headlines, one per uuid, newest first", a => {
    const watch = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "BTC-USD", "ETH-USD", "GC=F", "CL=F", "^TNX", "EURUSD=X"];
    const ws = newsSymbols("watchlist", "AAPL", watch);
    a.eq(WATCH_NEWS_MAX, 15); a.eq(ws.length, 15); a.eq(ws[14], "CL=F", "the first 15"); a.ok(!ws.includes("^TNX"));
    a.eq(newsSymbols("watchlist", "AAPL", ["spy", "SPY", "AAPL/SPY", "", "msft"]).join(), "SPY,MSFT", "upper case, no repeats, no ratio");
    a.eq(newsSymbols("symbol", "aapl", watch).join(), "AAPL"); a.eq(newsSymbols("symbol", "AAPL/SPY", watch).length, 0);
    const spy = [item("x", 300, ["SPY", "QQQ"], ["SPY"]), item("y", 100, ["SPY"], ["SPY"])];
    const qqq = [item("x", 300, ["SPY", "QQQ"], ["QQQ"]), item("z", 200, ["QQQ"], ["QQQ"])];
    const m = mergeNews([spy, qqq]);
    a.eq(m.map(x => x.uuid).join(), "x,z,y", "de-duplicated by uuid, newest first");
    a.eq(m[0].from.join(), "SPY,QQQ", "a shared headline knows every symbol it came with");
    a.eq(spy[0].from.join(), "SPY", "the inputs are not changed");
    a.eq(mergeNews([[item("b", 5), item("a", 5)]]).map(x => x.uuid).join(), "a,b", "same time: by uuid (a stable order)");
    // final audit NEWS: the merged watchlist view shows up to 150 (was 60), newest first
    a.eq(NEWS_SHOWN_MAX, 150);
    const many = Array.from({ length: 200 }, (_, i) => item("n" + i, i));
    a.eq(mergeNews([many]).length, 150); a.eq(mergeNews([many])[0].uuid, "n199"); a.eq(mergeNews([many])[149].uuid, "n50", "the newest 150");
  });

  t.test("item 21: refresh cadence by the polling choice; relative and full times; chips", a => {
    a.eq(newsPeriod("auto"), NEWS_MAX_AGE); a.eq(NEWS_MAX_AGE, 300000, "every 5 minutes (plan)"); a.eq(newsPeriod("fast"), NEWS_MAX_AGE);
    a.eq(newsPeriod("slow"), NEWS_SLOW_AGE); a.eq(newsPeriod("manual"), null); a.eq(RETRY_MS, 60000);
    a.eq(relTime(1795325400 - 30, NOW), "just now"); a.eq(relTime(1795325400 + 120, NOW), "just now", "a clock a little ahead");
    a.eq(relTime(1795321020, NOW), "1h ago"); a.eq(relTime(1795305625, NOW), "5h ago"); a.eq(relTime(1795325400 - 5 * 60, NOW), "5m ago");
    a.eq(relTime(1795325400 - 3 * 86400, NOW), "3d ago"); a.eq(relTime(1795325400 - 8 * 86400, NOW, "America/New_York"), "Nov 14");
    a.eq(relTime(1767000000, NOW, "America/New_York"), "Dec 29, 2025", "another year");
    a.eq(absTime(1795321020, "America/New_York"), "Sat 21 Nov 2026 23:17 EST");
    a.eq(absTime(1786368600, "America/New_York"), "Mon 10 Aug 2026 09:30 EDT");
    a.eq(absTime(1795321020, "UTC"), "Sun 22 Nov 2026 04:17 UTC");
    a.eq(isoTime(1795321020), "2026-11-22T04:17:00Z");
    a.eq(updatedText(NOW - 20000, NOW), "Updated just now"); a.eq(updatedText(NOW - 180000, NOW), "Updated 3m ago"); a.eq(updatedText(0, NOW), "");
    const big = { tickers: ["^DJI", "ANT", "NVDA", "^VIX", "^GSPC", "^IXIC", "GKOS", "AAPL", "AMZN"] };
    const s = chipsFor(big, { scope: "symbol", chartSym: "AAPL" });
    a.eq(s.chips.map(c => c.sym).join(), "^DJI,ANT,NVDA,^VIX,^GSPC", "the symbol view leaves the chart's own symbol out"); a.eq(s.more, 3);
    a.eq(CHIPS_MAX, 5);
    const w = chipsFor(big, { scope: "watchlist", chartSym: "AAPL", watch: ["NVDA", "AMZN", "AAPL"] });
    a.eq(w.chips.map(c => c.sym + (c.current ? "*" : "")).join(), "NVDA,AAPL*,AMZN,^DJI,ANT", "the watchlist's own first, the chart's marked"); a.eq(w.more, 4);
    a.eq(chipsFor({ tickers: ["AAPL"] }, { chartSym: "AAPL" }).chips.length, 0);
  });

  t.test("item 21: the tab's model: loading, the headlines with their words, a failure, empty states (shared helper's words), the watchlist's progress, thumbnails only when on", a => {
    const ok = { items: parseNews(AAPL_NEWS, { sym: "AAPL" }), at: NOW - 60000, status: "ok", inflight: false };
    const base = { scope: "symbol", sym: "AAPL", name: "Apple Inc.", syms: ["AAPL"], watch: [], zone: "America/New_York", now: NOW };
    let m = newsModel({ ...base, entries: new Map() });
    a.eq(m.status, "pending"); a.eq(m.loading, "Loading headlines…"); a.eq(m.title, "AAPL · Apple Inc.");
    m = newsModel({ ...base, entries: new Map([["AAPL", ok]]) });
    a.eq(m.status, "ok"); a.eq(m.count, 3); a.eq(m.sub, "Updated 1m ago · Yahoo Finance");
    const r = m.items[0];
    a.eq(r.when, "1h ago"); a.eq(r.whenTip, "Sat 21 Nov 2026 23:17 EST"); a.eq(r.datetime, "2026-11-22T04:17:00Z");
    a.eq(r.chips.map(c => c.sym).join(), "TTWO"); a.eq(r.thumb, null, "thumbnails off: none");
    a.eq(m.items[2].more, 7);
    a.ok(newsModel({ ...base, thumbs: true, entries: new Map([["AAPL", ok]]) }).items[0].thumb.startsWith("https://s.yimg.com/"), "on: Yahoo's copy");
    // a refetch failed: the headlines stay, with a note (fix round 1: the note was never shown)
    m = newsModel({ ...base, entries: new Map([["AAPL", { ...ok, status: "failed" }]]) });
    a.eq(m.status, "ok", "headlines held whatever a refetch answered"); a.eq(m.notes.join(), "Could not refresh the headlines; tries again in a minute.");
    a.eq(m.count, 3); a.eq(m.sub, "Updated 1m ago · Yahoo Finance", "the held copy's time");
    m = newsModel({ ...base, entries: new Map([["AAPL", { ...ok, status: "failed", inflight: true }]]) });
    a.eq(m.notes.join(), "Could not refresh the headlines; tries again in a minute.", "kept while the retry is out (no flicker)");
    a.eq(newsModel({ ...base, entries: new Map([["AAPL", { ...ok, status: "nodata" }]]) }).notes.join(), "", "an empty refetch: no note");
    m = newsModel({ ...base, entries: new Map([["AAPL", { items: null, status: "failed", inflight: false }]]) });
    a.eq(m.status, "failed"); a.eq(m.notes[0], "Headlines unavailable right now; tries again in a minute.");
    m = newsModel({ ...base, sym: "ZZZQX", name: "", syms: ["ZZZQX"], entries: new Map([["ZZZQX", { items: [], status: "nodata" }]]) });
    a.eq(m.status, "empty"); a.eq(JSON.stringify(m.empty), JSON.stringify({ id: "news", vars: { sym: "ZZZQX" }, action: "watchlist" }));
    a.eq(emptyStateModel("news", { sym: "ZZZQX" }).title, "No news for ZZZQX"); a.eq(emptyStateModel("news").action, "Show watchlist news");
    m = newsModel({ ...base, sym: "AAPL/SPY", syms: [], entries: new Map() });
    a.eq(m.empty.id, "newsRatio"); a.eq(emptyStateModel("newsRatio", m.empty.vars).text, "AAPL/SPY is two symbols divided; open one of them, or show your watchlist's headlines.");
    m = newsModel({ ...base, scope: "watchlist", syms: [], entries: new Map() });
    a.eq(m.title, "Watchlist · 0 symbols"); a.eq(m.empty.id, "newsWatchEmpty"); a.eq(emptyStateModel("newsWatchEmpty", m.empty.vars).action, "Show AAPL news");
    for(const id of ["news", "newsWatch", "newsWatchEmpty", "newsRatio"]){
      const e = emptyStateModel(id, { sym: "AAPL/SPY", n: 15 });
      a.ok(e.title && e.text.length <= 110 && !/\{/.test(e.text), id + ": one filled line");
    }
    // the watchlist view: progress while symbols are out, merged headlines, a failed symbol's note
    const w = { ...base, scope: "watchlist", syms: ["SPY", "QQQ", "IWM"], watch: ["SPY", "QQQ", "IWM"] };
    const sp = { items: [item("x", 1795320000, ["SPY", "QQQ"], ["SPY"])], at: NOW - 5000, status: "ok" };
    const qq = { items: [item("x", 1795320000, ["SPY", "QQQ"], ["QQQ"]), item("z", 1795310000, ["QQQ"], ["QQQ"])], at: NOW - 9000, status: "ok" };
    m = newsModel({ ...w, entries: new Map([["SPY", sp], ["QQQ", { inflight: true }]]) });
    a.eq(m.count, 1); a.eq(m.loading, "Loading 1 of 3 symbols…"); a.eq(m.title, "Watchlist · 3 symbols");
    m = newsModel({ ...w, entries: new Map([["SPY", sp], ["QQQ", qq], ["IWM", { items: null, status: "failed" }]]) });
    a.eq(m.items.map(x => x.uuid).join(), "x,z"); a.eq(m.loading, "");
    a.eq(m.notes[0], "Headlines for 1 of 3 symbols could not be read; tries again in a minute.");
    a.eq(newsModel({ ...w, entries: new Map([["SPY", { ...sp, status: "failed" }], ["QQQ", qq], ["IWM", { items: null, status: "failed" }]]) }).notes[0],
         "Headlines for 2 of 3 symbols could not be read; tries again in a minute.", "a held symbol whose refetch failed counts too");
    a.eq(m.items[0].chips.map(c => c.sym).join(), "SPY,QQQ");
    a.eq(m.sub, "Updated just now · Yahoo Finance", "the newest answer's time");
    m = newsModel({ ...w, entries: new Map([["SPY", { items: [], status: "nodata" }], ["QQQ", { items: [], status: "nodata" }], ["IWM", { items: [], status: "nodata" }]]) });
    a.eq(m.empty.id, "newsWatch"); a.eq(emptyStateModel("newsWatch", m.empty.vars).text, "Yahoo Finance has no recent headlines for its first 3 symbols; this list fills in when there are some.");
    a.eq(entryStatus(undefined), "pending"); a.eq(entryStatus({ inflight: true }), "pending"); a.eq(entryStatus({ items: [], status: "nodata" }), "nodata");
  });

  t.test("item 21 fix round 1: an answer's time is its copy's (a server cache hit, a stale copy), a stale copy is a failure with its headlines shown, an older or empty answer never replaces what is held", a => {
    const got = NOW;
    a.eq(copyTime({ cache: "miss", age: 0 }, got), got); a.eq(copyTime({ cache: "hit", age: 240 }, got), got - 240000, "a hit 4 minutes old");
    a.eq(copyTime({ cache: "stale", age: 7200 }, got), got - 7200000); a.eq(copyTime({ cache: null, age: null }, got), got, "no age: now");
    a.eq(copyTime(null, got), got); a.eq(copyTime({ age: -5 }, got), got); a.eq(copyTime({ age: NaN }, got), got);
    const items = parseNews(AAPL_NEWS, { sym: "AAPL" });
    const base = { scope: "symbol", sym: "AAPL", name: "Apple Inc.", syms: ["AAPL"], watch: [], zone: "America/New_York", now: NOW };
    // a reload 4 minutes after the server fetched AAPL: "Updated 4m ago", the next refresh a minute later
    let e = takeNews({ items: null, at: 0, status: null }, items, copyTime({ cache: "hit", age: 240 }, got), false);
    a.eq(e.status, "ok"); a.eq(e.at, got - 240000); a.eq(e.items.length, 3);
    a.eq(newsModel({ ...base, entries: new Map([["AAPL", e]]) }).sub, "Updated 4m ago · Yahoo Finance");
    // Yahoo down, the server's last good copy 2 hours old: shown with its age and the note, as a failure
    e = takeNews({ items: null, at: 0, status: null }, items, copyTime({ cache: "stale", age: 7200 }, got), true);
    a.eq(e.status, "failed", "asked again after RETRY_MS"); a.eq(e.items.length, 3, "its headlines shown"); a.eq(e.at, got - 7200000);
    let m = newsModel({ ...base, entries: new Map([["AAPL", e]]) });
    a.eq(m.status, "ok"); a.eq(m.sub, "Updated 2h ago · Yahoo Finance"); a.eq(m.notes.join(), "Could not refresh the headlines; tries again in a minute.");
    // headlines held from a minute ago; a stale copy 2 hours old does not replace them
    const fresh = items.slice(0, 1);
    e = takeNews({ items: fresh, at: got - 60000, status: "ok" }, items, got - 7200000, true);
    a.eq(e.items, fresh, "the newer headlines stay"); a.eq(e.at, got - 60000); a.eq(e.status, "failed");
    // the next fresh answer: the note goes, its headlines and time taken
    e = takeNews(e, items, got, false);
    a.eq(e.items.length, 3); a.eq(e.at, got); a.eq(e.status, "ok");
    a.eq(newsModel({ ...base, entries: new Map([["AAPL", e]]) }).notes.join(), "");
    // an empty refetch keeps the headlines and their time; status "nodata"
    e = takeNews({ items: fresh, at: got - 60000, status: "ok" }, [], got, false);
    a.eq(e.items, fresh); a.eq(e.at, got - 60000); a.eq(e.status, "nodata");
    // nothing held and nothing came: [] with that answer's time ("recheck" since fix round 2: asked
    // once more before it is "nodata"); a stale empty copy is a failure
    e = takeNews({ items: null, at: 0, status: null }, [], got, false);
    a.eq(e.items.length, 0); a.eq(e.at, got); a.eq(e.status, "recheck");
    e = takeNews({ items: null, at: 0, status: null }, [], got - 5000, true);
    a.eq(entryStatus(e), "failed"); a.eq(newsModel({ ...base, entries: new Map([["AAPL", e]]) }).notes[0], "Headlines unavailable right now; tries again in a minute.");
  });

  t.test("item 21 fix round 2: a first empty answer with nothing held is not \"No news\" yet (asked once more); the second empty one is; headlines held or a refusal are never rechecked", a => {
    const got = NOW, items = parseNews(AAPL_NEWS, { sym: "SPY" });
    const base = { scope: "symbol", sym: "SPY", name: "SPDR S&P 500 ETF Trust", syms: ["SPY"], watch: [], zone: "America/New_York", now: NOW };
    const view = e => newsModel({ ...base, entries: new Map([["SPY", e]]) });
    // Yahoo's fast empty answer (SPY live: none in 41 ms, 19 a minute later)
    let e = takeNews({ items: null, at: 0, status: null }, [], got, false);
    a.eq(e.status, "recheck"); a.eq(entryStatus(e), "recheck");
    let m = view(e);
    a.eq(m.status, "pending", "not the empty state"); a.eq(m.empty, null); a.eq(m.loading, "No headlines yet; tries again in a minute."); a.eq(m.notes.length, 0);
    a.eq(view({ ...e, inflight: true }).loading, "Loading headlines…", "while the second try is out");
    // the second try brings the headlines
    const e2 = takeNews({ ...e }, items, got + 61000, false);
    a.eq(e2.status, "ok"); a.eq(e2.items.length, 3); a.eq(e2.at, got + 61000);
    a.eq(newsModel({ ...base, now: got + 61000, entries: new Map([["SPY", e2]]) }).sub, "Updated just now · Yahoo Finance");
    // ... or is empty too: really no news, the shared empty state
    e = takeNews(e, [], got + 61000, false);
    a.eq(e.status, "nodata"); m = view(e);
    a.eq(m.status, "empty"); a.eq(m.empty.id, "news"); a.eq(m.loading, "");
    // the next refresh 5 minutes on, empty again: still "nodata" (one recheck per symbol, not one per refresh)
    a.eq(takeNews(e, [], got + 361000, false).status, "nodata");
    // headlines held: an empty refetch keeps them, "nodata", no recheck (they stay shown, refreshed at the age)
    a.eq(takeNews({ items: items.slice(), at: got - 60000, status: "ok" }, [], got, false).status, "nodata");
    // a failure with nothing held, then an empty answer: rechecked once like a first answer
    a.eq(takeNews({ items: null, at: 0, status: "failed" }, [], got, false).status, "recheck");
    // a stale empty copy: a failure, as before
    a.eq(takeNews({ items: null, at: 0, status: "recheck" }, [], got, true).status, "failed");
    // the watchlist view: a rechecking symbol has answered (no lingering "Loading 2 of 3"), its gap
    // fills in at the retry; with nothing shown at all the tab says it asks again
    const w = { ...base, scope: "watchlist", syms: ["SPY", "QQQ", "IWM"], watch: ["SPY", "QQQ", "IWM"] };
    const qq = { items: [item("z", 1795310000, ["QQQ"], ["QQQ"])], at: NOW - 9000, status: "ok" };
    m = newsModel({ ...w, entries: new Map([["SPY", { items: [], status: "recheck" }], ["QQQ", qq], ["IWM", { items: [], status: "nodata" }]]) });
    a.eq(m.status, "ok"); a.eq(m.count, 1); a.eq(m.loading, ""); a.eq(m.notes.length, 0);
    m = newsModel({ ...w, entries: new Map([["SPY", { items: [], status: "recheck" }], ["QQQ", { items: [], status: "nodata" }], ["IWM", { items: [], status: "nodata" }]]) });
    a.eq(m.status, "pending"); a.eq(m.empty, null); a.eq(m.loading, "No headlines yet; tries again in a minute.");
  });

  t.test("item 21: prefs, the saved document and the Indicators entry: the watchlist view and thumbnails off by default, News markers off", a => {
    a.eq(PREF_DEFAULTS.newsScope, "symbol"); a.eq(PREF_DEFAULTS.newsThumbs, false);
    a.eq(NEWS_SCOPES.join(), "symbol,watchlist");
    a.eq(normPrefs({ newsScope: "everything", newsThumbs: "yes" }).newsScope, "symbol");
    a.eq(normPrefs({ newsScope: "watchlist", newsThumbs: true }).newsThumbs, true);
    a.eq(normPrefs({ newsThumbs: "yes" }).newsThumbs, false, "only a boolean turns it on");
    const d = defaultDoc();
    a.eq(d.settings.newsScope, "symbol"); a.eq(d.settings.newsThumbs, false);
    a.eq(JSON.stringify(d.indicators.find(x => x.id === "news")), JSON.stringify({ id: "news", kind: "news", params: {}, color: null, visible: false }));
    a.ok(IND_SPEC.some(x => x[0] === "news" && x[4] === false));
    a.eq(JSON.stringify(IND_DEFS.find(x => x.key === "news")), JSON.stringify({ key: "news", name: "News", kind: "events" }));
    a.ok(MENU_TIPS.news.startsWith("N over the bar"));
    // the tab's source: no innerHTML; links open a new tab with rel noopener noreferrer; images only from the thumb URL
    a.ok(!/innerHTML/.test(TAB_SRC), "news.js writes network text with textContent only");
    a.ok(/setAttribute\("rel", "noopener noreferrer"\)/.test(TAB_SRC) && /setAttribute\("target", "_blank"\)/.test(TAB_SRC));
    a.ok(/setAttribute\("referrerpolicy", "no-referrer"\)/.test(TAB_SRC) && /setAttribute\("crossorigin", "anonymous"\)/.test(TAB_SRC),
         "a thumbnail sends no referrer and no cookies");
    a.ok(!/setInterval/.test(TAB_SRC), "no interval: one timer armed to the next due time while the tab is seen");
  });

  t.test("item 21: the news marker kind: N over the bar, never thinned, its tooltip lists the bar's headlines newest first (at most 4 and a count)", a => {
    a.eq(KIND_TEXT.news, "N"); a.ok(KIND_ORDER.news > KIND_ORDER.earn); a.eq(markSide("news"), "above"); a.eq(markSide("div"), "below");
    a.eq(markColorKey({ kind: "news", items: [] }), "newsMark");
    const xs = newsMarkItems(parseNews(AAPL_NEWS));
    a.eq(JSON.stringify(Object.keys(xs[0])), JSON.stringify(["kind", "ts", "title", "publisher", "uuid"]));
    const off = offsetFnFor(NY, xs.map(x => x.ts));
    const loc = xs.map(x => ({ ...x, local: x.ts + off(x.ts) }));
    a.eq(tipLine(loc[0]).main, "GTA 6's $3.79 billion debut sends Apple stock investors an unmistakable signal");
    a.eq(tipLine(loc[0]).sub, "TheStreet · 2026-11-21 23:17", "the source and the exchange-local time");
    a.eq(tipLine(loc[2]).main.length, 104, "a long title is kept under 110 characters");
    const long = { kind: "news", local: loc[2].local, title: "y".repeat(200), publisher: "" };
    a.eq(tipLine(long).main.length, 110); a.ok(tipLine(long).main.endsWith("…")); a.eq(tipLine(long).sub, "2026-11-21 14:18");
    const g = { kind: "news", i: 4, items: Array.from({ length: 6 }, (_, k) => ({ ...loc[0], ts: loc[0].ts - k * 60, title: "h" + k })) };
    const lines = tipLines([{ kind: "div", i: 4, items: [{ kind: "div", local: loc[0].local, amount: 0.27 }] }, g]);
    a.eq(NEWS_TIP_MAX, 4);
    a.eq(lines.map(l => l.main.split(" ")[0]).join(), "Dividend,h0,h1,h2,h3,+2", "the dividend, then the 4 newest headlines and a count");
    a.eq(lines[5].main, "+2 more headlines in the News tab");
    // placed on the bar holding their time (D: Saturday's headlines on Friday's bar), one N per bar, kept by the thinning
    const days = []; for(let d = Date.UTC(2026, 9, 1) / 1000; d <= Date.UTC(2026, 10, 20) / 1000; d += 86400){ const w = new Date(d * 1000).getUTCDay(); if(w && w < 6) days.push({ time: dateStr(d) }); }
    a.eq(placeOnBars(loc, days, false, "1d").length, 0, "as dividends: nothing past the last bar's day by itself");
    const placed = placeOnBars(newsPlace(loc, days[days.length - 1].time), days, false, "1d");
    a.eq(placed.map(x => days[x.i].time).join(), "2026-11-20,2026-11-20,2026-11-20", "newsPlace: Saturday's headlines on the last (Friday) bar");
    a.eq(placed[0].local, loc[0].local, "the tooltip keeps the headline's own time");
    const mid = [{ ...loc[0], local: Date.UTC(2026, 10, 14, 12) / 1000 }];       // Sat Nov 14, inside the bars
    a.eq(days[placeOnBars(newsPlace(mid, days[days.length - 1].time), days, false, "1d")[0].i].time, "2026-11-13", "a weekend inside the bars: the Friday before");
    // intraday: a Saturday headline on Friday's last 5m bar; one at 10:02 on its own bar
    const fri = []; for(let s = Date.UTC(2026, 10, 20, 9, 30) / 1000; s < Date.UTC(2026, 10, 20, 16) / 1000; s += 300) fri.push({ time: s });
    a.eq(new Date(fri[placeOnBars(newsPlace(loc.slice(0, 1), fri[fri.length - 1].time), fri, true, "5m")[0].i].time * 1000).toISOString().slice(11, 16), "15:55");
    const ten = [{ kind: "news", ts: 0, local: Date.UTC(2026, 10, 20, 10, 2) / 1000 }];
    a.eq(new Date(fri[placeOnBars(newsPlace(ten, fri[fri.length - 1].time), fri, true, "5m")[0].i].time * 1000).toISOString().slice(11, 16), "10:00");
    // final audit A3: intraday, a headline of a day without bars (Saturday, Thanksgiving) goes on the next bar after it, as
    // TradingView does; one before the first bar loaded is left out; other kinds (a dividend, an earnings date) as before
    const wk = [];                                                     // 5m bars of Wed 11-25, Fri 11-27 (half day) and Mon 11-30
    for(const [d, end] of [[25, 16], [27, 13], [30, 16]]) for(let s = Date.UTC(2026, 10, d, 9, 30) / 1000; s < Date.UTC(2026, 10, d, end) / 1000; s += 300) wk.push({ time: s });
    const on = (local, kind = "news") => { const p = placeOnBars(newsPlace([{ kind, ts: 0, local }], wk[wk.length - 1].time), wk, true, "5m");
      return p.length ? new Date(wk[p[0].i].time * 1000).toISOString().slice(5, 16) : null; };
    a.eq(on(Date.UTC(2026, 10, 28, 14, 5) / 1000), "11-30T09:30", "Saturday's headline: Monday's first bar");
    a.eq(on(Date.UTC(2026, 10, 26, 11) / 1000), "11-27T09:30", "Thanksgiving's: Friday's first bar");
    a.eq(on(Date.UTC(2026, 10, 27, 15, 30) / 1000), "11-27T12:55", "the half day's afternoon: its last bar, as before (its own day)");
    a.eq(on(Date.UTC(2026, 10, 30, 7) / 1000), "11-30T09:30", "before the open: the day's first bar, as before");
    a.eq(on(Date.UTC(2026, 11, 5, 12) / 1000), "11-30T15:55", "after the last bar: the last bar, as before (newsPlace)");
    a.eq(on(Date.UTC(2026, 10, 22, 12) / 1000), null, "before the bars loaded: left out");
    a.eq(on(Date.UTC(2026, 10, 28, 14, 5) / 1000, "div"), null, "a dividend of a day without bars: left out, as before");
    const groups = groupMarks([...placed.map(x => ({ ...x, i: 69 })), ...Array.from({ length: 70 }, (_, k) => ({ kind: "div", i: k }))]);
    a.eq(groups.filter(x => x.kind === "news").length, 1, "three headlines on one bar: one N");
    const k = thinStride(groups, 0, 69);
    a.eq(k, 2, "70 dividend markers and an N in view: the dividends thin");
    a.ok(thinned(groups, k).some(x => x.kind === "news"), "the N is kept");
  });

  t.test("final audit NEWS: 50 headlines a symbol: the symbol view shows all of them, the merged watchlist view the newest 150 of 15 symbols (one row per uuid); the N markers stay one per bar, the newest 20's exactly as before, the rest only on earlier bars", a => {
    const NOW = Date.UTC(2026, 11, 2, 2, 30), S = Math.floor(NOW / 1000);           // Tue 2026-12-01 21:30 New York
    const story = (sym, i, ts, tickers = [sym]) => ({ uuid: `${sym}-${i}`, title: `${sym} story ${i}`, publisher: "Wire", link: `https://finance.yahoo.com/${sym}/${i}`,
                                                       ts, tickers, thumb: null, from: [sym] });
    // AAPL as measured 2026-12-01: 48 headlines over 17.3 hours (one every ~21.6 minutes)
    const aapl = Array.from({ length: 48 }, (_, i) => story("AAPL", i, S - Math.round(i * 17.3 * 3600 / 47)));
    const ent = items => ({ items, at: NOW - 60000, status: "ok", inflight: false });
    const one = newsModel({ scope: "symbol", sym: "AAPL", name: "Apple Inc.", syms: ["AAPL"], entries: new Map([["AAPL", ent(aapl)]]), now: NOW, zone: "America/New_York" });
    a.eq(one.count, 48, "the symbol view: every headline of the symbol"); a.eq(one.items[47].when, "17h ago");
    const fifty = Array.from({ length: NEWS_COUNT }, (_, i) => story("CAT", i, S - i * 4 * 3600));
    a.eq(newsModel({ scope: "symbol", sym: "CAT", syms: ["CAT"], entries: new Map([["CAT", ent(fifty)]]), now: NOW }).count, 50, "50 of 50");
    // 15 symbols x 50, three headlines shared by every symbol: the newest 150, one row each, newest first
    const syms = ["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA", "BTC-USD", "ETH-USD", "GC=F", "CL=F"];
    const entries = new Map(syms.map((s, k) => [s, ent([...[0, 1, 2].map(j => story("ALL", j, S - j, syms)),
                                                        ...Array.from({ length: 47 }, (_, i) => story(s, i, S - 600 - i * 900 - k * 37))])]));
    const w = newsModel({ scope: "watchlist", sym: "AAPL", syms, entries, watch: syms, now: NOW });
    a.eq(w.count, NEWS_SHOWN_MAX); a.eq(w.count, 150); a.eq(new Set(w.items.map(x => x.uuid)).size, 150, "one row per uuid");
    a.eq(w.items.slice(0, 3).map(x => x.uuid).join(), "ALL-0,ALL-1,ALL-2", "the shared headlines once, first");
    const ts = w.items.map(x => Number(new Date(x.datetime)));
    a.ok(ts.every((t, i) => !i || ts[i - 1] >= t), "newest first");
    // the N markers on AAPL 5m (regular hours, Mon 11-30 and Tue 12-01) and on D: one N per bar whatever the count; the
    // newest 20 sit exactly where they sat when the app asked for 20; the other 28 only on bars before the oldest of them
    const off = offsetFnFor(NY, aapl.map(x => x.ts));
    const marks = items => newsMarkItems(items).map(x => ({ ...x, local: x.ts + off(x.ts) }));
    const bars5 = []; for(const [m, d] of [[10, 30], [11, 1]]) for(let s = Date.UTC(2026, m, d, 9, 30) / 1000; s < Date.UTC(2026, m, d, 16) / 1000; s += 300) bars5.push({ time: s });
    const daysD = []; for(let d = Date.UTC(2026, 8, 1) / 1000; d <= Date.UTC(2026, 11, 1) / 1000; d += 86400){ const wd = new Date(d * 1000).getUTCDay(); if(wd && wd < 6) daysD.push({ time: dateStr(d) }); }
    for(const [bars, intra, iv] of [[bars5, true, "5m"], [daysD, false, "1d"]]){
      const groupsOf = items => groupMarks(placeOnBars(newsPlace(marks(items), bars[bars.length - 1].time), bars, intra, iv)).filter(g => g.kind === "news");
      const g50 = groupsOf(aapl), g20 = groupsOf(aapl.slice(0, 20));
      a.eq(new Set(g50.map(g => g.i)).size, g50.length, iv + ": one N per bar");
      a.eq(g50.reduce((n, g) => n + g.items.length, 0), 48, iv + ": every headline on a bar");
      const first20 = Math.min(...g20.map(g => g.i));
      a.eq(JSON.stringify(g50.filter(g => g.i > first20).map(g => [g.i, g.items.length])), JSON.stringify(g20.filter(g => g.i > first20).map(g => [g.i, g.items.length])),
           iv + ": after the newest 20's oldest bar, the same markers as with 20");
      const newest = new Set(aapl.slice(0, 20).map(x => x.uuid));
      a.ok(g50.filter(g => g.i < first20).every(g => g.items.every(x => !newest.has(x.uuid))), iv + ": the other headlines only on earlier bars");
      if(iv === "1d") a.eq(g50.length, 1, "D: AAPL's 17 hours are one bar (Tuesday's; the evening's on it too)");
      else a.ok(g50.length <= 1 + 78, "5m: at most one N on each bar of the day and the last");
    }
  });

  t.test("final audit NEWS fix round 1: a refresh the server answers from its fallback to 20 (fewer headlines than held) keeps the held ones older than it: the list never shortens; a full answer, a gap or a headline gone inside the answer's span as before", a => {
    const NOW = Date.UTC(2026, 11, 2, 2, 35), S = Math.floor(NOW / 1000);
    const story = (i, ts) => ({ uuid: `AAPL-${i}`, title: `AAPL story ${i}`, publisher: "Wire", link: `https://finance.yahoo.com/AAPL/${i}`,
                                ts, tickers: ["AAPL"], thumb: null, from: ["AAPL"] });
    const step = Math.round(17.3 * 3600 / 47);
    // 48 held from the 21:30 answer (17.3 hours); the 21:35 refresh ran out of Yahoo's time at 50: the server's 20 gave
    // 18, two of them new since 21:30, the other 16 the newest held
    const held = Array.from({ length: 48 }, (_, i) => story(i, S - 300 - i * step));
    const fresh = [story(-2, S - 30), story(-1, S - 120), ...held.slice(0, 16).map(x => ({ ...x }))];
    let e = takeNews({ items: held, at: NOW - 300000, status: "ok" }, fresh, NOW, false);
    a.eq(e.items.length, 48, "still 48 (was cut to 18)"); a.eq(e.at, NOW, "the answer's time"); a.eq(e.status, "ok");
    a.eq(e.items.slice(0, 3).map(x => x.uuid).join(), "AAPL--2,AAPL--1,AAPL-0", "the new ones on top");
    a.eq(e.items[47].uuid, "AAPL-45", "the oldest two of the 48 give way to the two new: the count held");
    a.ok(e.items.every((x, i) => !i || e.items[i - 1].ts >= x.ts), "newest first");
    a.eq(new Set(e.items.map(x => x.uuid)).size, 48, "each once");
    a.eq(e.items.find(x => x.uuid === "AAPL-0"), fresh[2], "a headline in both: the answer's copy");
    // the watchlist view merges these, and the N markers get all 48
    a.eq(newsMarkItems(e.items).length, 48);
    // the next good answer at 50 (48 headlines) replaces them as before
    const full = [story(-3, S + 200), ...e.items.slice(0, 47).map(x => ({ ...x }))];
    e = takeNews(e, full, NOW + 300000, false);
    a.eq(e.items, full, "a full answer (as many as held) replaces: never added to");
    // a held headline inside the answer's span that the answer no longer carries is dropped (Yahoo is the truth there)
    const gone = takeNews({ items: held, at: NOW - 300000, status: "ok" }, [fresh[0], ...held.slice(1, 16).map(x => ({ ...x }))], NOW, false);
    a.ok(!gone.items.some(x => x.uuid === "AAPL-0"), "AAPL-0 inside the 16's span, not in them: gone");
    a.eq(gone.items.length, 48, "the older ones still fill the list");
    // held from before a gap (its newest older than the answer's oldest): replaced, no hole hidden inside the list
    const old = Array.from({ length: 48 }, (_, i) => story(100 + i, S - 3 * 86400 - i * step));
    a.eq(takeNews({ items: old, at: NOW - 3 * 86400000, status: "ok" }, fresh, NOW, false).items, fresh, "spans apart: the answer alone");
    // an older answer (a stale copy) still never replaces; an empty one keeps what is held
    e = takeNews({ items: held, at: NOW, status: "ok" }, fresh, NOW - 7200000, true);
    a.eq(e.items, held); a.eq(e.status, "failed");
    a.eq(takeNews({ items: held, at: NOW - 300000, status: "ok" }, [], NOW, false).items, held);
    // nothing held: the answer as it came
    a.eq(takeNews({ items: null, at: 0, status: null }, fresh, NOW, false).items, fresh);
    // keepOlder alone: more or as many as held: the answer; fewer: up to the count held
    const same = held.map(x => ({ ...x }));
    a.eq(keepOlder(held, same), same, "as many as held: the answer");
    a.eq(keepOlder(held.slice(0, 5), fresh), fresh, "more than held: the answer");
    const two = [fresh[0], { ...held[0] }];
    a.eq(keepOlder(held, two).length, 48, "one new headline and the held newest (the spans meet there): 2 + 46 older");
    const newOnly = fresh.slice(0, 2);
    a.eq(keepOlder(held, newOnly), newOnly, "only headlines newer than all held (a gap may lie between): the answer alone");
    a.eq(keepOlder([], fresh), fresh); a.eq(keepOlder(null, fresh), fresh);
  });

  t.test("item 21 view: N markers over the bars of the chart symbol's headlines only while News is on; the D below, the N above; the hit test takes the pointer's side", a => {
    const raf = frames(), f = fakeLwc({ raf });
    const days = [];
    for(let d = Date.UTC(2026, 9, 1) / 1000; d <= Date.UTC(2026, 10, 20) / 1000; d += 86400){
      const w = new Date(d * 1000).getUTCDay();
      if(w && w < 6){ const c = 300 + days.length; days.push({ time: dateStr(d), ts: d + 18000 + 34200, open: c, high: c + 2, low: c - 2, close: c + 1, volume: 1 }); }
    }
    const m = model({ candles: days, meta: { ...NY, chartPreviousClose: 299 }, interval: "1d" });
    m.ind = { ...m.ind, events: true, earnings: false, news: false };
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf, now: () => NOW });
    // a dividend ex-date on Fri Nov 20 (09:30 New York)
    v.setEvents({ dividends: { a: { amount: 0.27, date: Date.UTC(2026, 10, 20, 14, 30) / 1000 } } }, NY);
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0].series[0];
    const xs = newsMarkItems(parseNews(AAPL_NEWS));
    v.setNews("AAPL", xs);
    a.eq(main.markers.filter(x => x.text === "N").length, 0, "News off: no N");
    m.ind = { ...m.ind, news: true }; v.syncIndicators();
    const ns = main.markers.filter(x => x.text === "N");
    a.eq(ns.length, 1, "three Saturday headlines: one N on Friday's bar"); a.eq(ns[0].time, "2026-11-20");
    a.eq(ns[0].position, "aboveBar"); a.eq(ns[0].color, pal("dark").newsMark); a.eq(ns[0].id, "ev:news:2026-11-20");
    a.ok(main.markers.filter(x => x.text !== "N").every(x => x.position === "belowBar"), "the others stay under the bar");
    a.ok(main.markers.every((x, i) => i === 0 || main.markers[i - 1].time <= x.time), "time order");
    a.eq(v.markInfo().news, 1); a.eq(v.markInfo().newsItems, 3); a.eq(v.markInfo().newsSym, "AAPL");
    // the fake library maps a price to its own number: "under the bar" is y >= low - 4, "over it" y <= high + 4
    const i = days.length - 1, b = days[i];
    const over = v.eventHit({ time: b.time, point: { x: 5, y: b.low - 30 } });
    a.eq(over.lines.length, 3, "over the bar: its headlines"); a.eq(over.lines[0].main, AAPL_NEWS.news[0].title);
    a.ok(over.key.includes("|above|"));
    const under = v.eventHit({ time: b.time, point: { x: 5, y: b.low + 10 } });
    a.ok(under && under.lines.length === 1 && under.lines[0].main.startsWith("Dividend $0.27"), "under the bar: the dividend");
    a.eq(v.eventHit({ time: days[i - 1].time, point: { x: 5, y: b.low - 30 } }), null, "a bar without markers");
    const late = v.eventHit({ time: days[i - 3].time, point: { x: 5, y: b.low - 30 }, hoveredObjectId: "ev:news:2026-11-20" });
    a.ok(late === null || late.lines.length === 3, "the library's own hit on the N (when within 12 px)");
    // another symbol's headlines are not drawn on these bars; none: no N
    v.setNews("MSFT", xs);
    a.eq(main.markers.filter(x => x.text === "N").length, 0, "MSFT's headlines on AAPL's bars: none");
    v.setNews("AAPL", null);
    a.eq(main.markers.filter(x => x.text === "N").length, 0);
    v.setNews("aapl", xs);
    a.eq(main.markers.filter(x => x.text === "N").length, 1);
    m.ind = { ...m.ind, news: false }; v.syncIndicators();
    a.eq(main.markers.filter(x => x.text === "N").length, 0, "off again"); a.eq(main.markers.filter(x => x.text === "D").length, 1);
  });
}
