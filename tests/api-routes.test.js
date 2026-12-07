// Item 8: request descriptions for /api/* (and the /yahoo/ fallback), quote picking, exchange delay.
import { chartReq, sparkReq, searchReq, quoteReq, pickQuote, delayMinutes, SEARCH_MAX } from "../js/api-routes.js";

export default function(t){
  t.test("chartReq: /api form and the unchanged /yahoo/ fallback path", a => {
    const r = chartReq({ symbol: "M&M.NS", range: "1y", interval: "1d" });
    a.eq(r.api, "chart?symbol=M%26M.NS&interval=1d&range=1y");
    a.eq(r.yahoo, "v8/finance/chart/M%26M.NS?range=1y&interval=1d&includePrePost=false&events=div%2Csplit",
         "same path the app requested before item 8");
    a.eq(chartReq({ symbol: "^GSPC", range: "5d", interval: "5m", prepost: true }).api,
         "chart?symbol=%5EGSPC&interval=5m&range=5d&prepost=1");
    a.ok(chartReq({ symbol: "GC=F", range: "5d", interval: "5m", prepost: true }).yahoo.includes("GC%3DF?range=5d&interval=5m&includePrePost=true"));
    const p = chartReq({ symbol: "BRK-B", interval: "1d", period1: 0, period2: 1794600000 });
    a.eq(p.api, "chart?symbol=BRK-B&interval=1d&period1=0&period2=1794600000");
    a.eq(p.yahoo, "v8/finance/chart/BRK-B?period1=0&period2=1794600000&interval=1d&includePrePost=false&events=div%2Csplit");
  });

  t.test("sparkReq / searchReq / quoteReq", a => {
    a.eq(sparkReq(["SPY", "^TNX", "EURUSD=X"]).api, "spark?symbols=SPY,%5ETNX,EURUSD%3DX&range=1d&interval=5m");
    a.eq(sparkReq(["SPY"], "1d", "5m").yahoo, "v8/finance/spark?symbols=SPY&range=1d&interval=5m");
    a.eq(searchReq("m&m").api, "search?q=m%26m&count=12");
    a.eq(searchReq(" apple ").yahoo, "v1/finance/search?q=apple&quotesCount=12&newsCount=0&listsCount=0");
    a.eq(decodeURIComponent(searchReq("x".repeat(100)).api.split("q=")[1].split("&")[0]).length, SEARCH_MAX,
         "clamped to what the server accepts");
    const q = quoteReq(["AAPL", "BTC-USD", "GC=F"]);
    a.eq(q.api, "quote?symbols=AAPL,BTC-USD,GC%3DF");
    a.eq(q.yahoo, null, "needs the crumb: no passthrough form");
  });

  t.test("pickQuote and delayMinutes (live shapes of 2026-11-14)", a => {
    const d = { quoteResponse: { result: [
      { symbol: "AAPL", exchangeDataDelayedBy: 15, quoteSourceName: "Nasdaq Real Time Price" },
      { symbol: "SPY", exchangeDataDelayedBy: 0, quoteSourceName: "Delayed Quote" },
      { symbol: "BTC-USD", exchangeDataDelayedBy: 0, quoteSourceName: "CoinMarketCap" },
      { symbol: "GC=F", exchangeDataDelayedBy: 10, quoteSourceName: "Delayed Quote" }] } };
    a.eq(pickQuote(d, "gc=f").symbol, "GC=F", "case-insensitive");
    a.eq(pickQuote(d, "MSFT"), null);
    a.eq(pickQuote({}, "AAPL"), null);
    a.eq(delayMinutes(pickQuote(d, "GC=F")), 10, "GC=F: DELAYED 10m");
    a.eq(delayMinutes(pickQuote(d, "AAPL")), 0, "AAPL: real-time source wins over exchangeDataDelayedBy 15");
    a.eq(delayMinutes(pickQuote(d, "SPY")), 0);
    a.eq(delayMinutes(pickQuote(d, "BTC-USD")), 0);
    a.eq(delayMinutes({ symbol: "X" }), 0, "field missing: real time");
    a.eq(delayMinutes(null), null, "no quote: unknown");
  });
}
