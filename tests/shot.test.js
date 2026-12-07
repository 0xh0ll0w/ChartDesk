/* Item 4: chart-image layout, header text, file name, ellipsis; quoteFigures shared with the quote box. */
import { shotLayout, shotHeader, shotFileName, ellipsize, shotFooter, shotStamp, captureBlocker, shotAsOf, overlayScale,
         SHOT_HEADER_H, SHOT_FOOTER_H, SHOT_CREDIT, SHOT_CREDIT_SHORT } from "../js/shot-layout.js";
import { quoteFigures } from "../js/format.js";

const AAPL_META = { symbol: "AAPL", shortName: "Apple Inc.", fullExchangeName: "NasdaqGS", currency: "USD",
  regularMarketPrice: 356.27, previousClose: 357.13, chartPreviousClose: 300 };
const bars = [{ time: "2026-11-12", open: 1, high: 2, low: 1, close: 357.13 },
              { time: "2026-11-13", open: 357.96, high: 360.83, low: 355.76, close: 356.27 }];

export default function(t){
  t.test("shotLayout stacks header, main, each sub-pane after a separator, footer", a => {
    const L = shotLayout({ width: 1100.4, mainH: 600, panes: [{ key: "rsi", h: 117 }, { key: "macd", h: 117 }] });
    a.eq(L.width, 1100);
    a.eq(L.header.y, 0); a.eq(L.header.h, SHOT_HEADER_H);
    a.eq(L.main.y, SHOT_HEADER_H); a.eq(L.main.h, 600);
    a.eq(L.panes.length, 2);
    a.eq(L.panes[0].key, "rsi"); a.eq(L.panes[0].sepY, SHOT_HEADER_H + 600); a.eq(L.panes[0].y, SHOT_HEADER_H + 601); a.eq(L.panes[0].h, 117);
    a.eq(L.panes[1].key, "macd"); a.eq(L.panes[1].sepY, SHOT_HEADER_H + 718); a.eq(L.panes[1].y, SHOT_HEADER_H + 719);
    a.eq(L.footer.y, SHOT_HEADER_H + 836); a.eq(L.footer.h, SHOT_FOOTER_H);
    a.eq(L.height, SHOT_HEADER_H + 836 + SHOT_FOOTER_H);
  });
  t.test("shotLayout without sub-panes puts the footer right under the main pane", a => {
    const L = shotLayout({ width: 800, mainH: 500 });
    a.eq(L.panes.length, 0); a.eq(L.footer.y, SHOT_HEADER_H + 500); a.eq(L.height, SHOT_HEADER_H + 500 + SHOT_FOOTER_H);
  });
  t.test("quoteFigures matches the quote box rules", a => {
    const q = quoteFigures(AAPL_META, bars, "1y");
    a.eq(q.price, 356.27); a.eq(q.prec, 2); a.near(q.abs, -0.86, 1e-9); a.near(q.pct, -0.86 / 357.13 * 100, 1e-9);
    // chartPreviousClose is only a day reference on a 1d range
    const noPrev = { regularMarketPrice: 10, chartPreviousClose: 8 };
    a.eq(quoteFigures(noPrev, [], "1y").abs, null);
    a.near(quoteFigures(noPrev, [], "1d").abs, 2, 1e-12); a.near(quoteFigures(noPrev, [], "1d").pct, 25, 1e-12);
    // percent given, previous close missing: abs derived from the percent
    a.near(quoteFigures({ regularMarketPrice: 110, regularMarketChangePercent: 10 }, [], "1y").abs, 10, 1e-9);
    // no meta price: last close; nothing at all: null
    a.eq(quoteFigures({}, bars, "1y").price, 356.27);
    a.eq(quoteFigures({}, [], "1y"), null);
  });
  t.test("shotHeader carries symbol, name, interval, exchange, currency, as-of date, price and change", a => {
    const h = shotHeader({ symbol: "AAPL", meta: AAPL_META, candles: bars, range: "1y", intervalLabel: "1D" });
    a.eq(h.symbol, "AAPL"); a.eq(h.name, "Apple Inc.");
    a.eq(h.detail, "1D · NasdaqGS · USD · as of 2026-11-13");
    a.eq(h.price, "356.27"); a.eq(h.change, "-0.86 (-0.24%)"); a.eq(h.up, false);
    const i = shotHeader({ symbol: "BTC-USD", meta: { regularMarketPrice: 65000, exchangeName: "CCC" },
      candles: [{ time: 1794000000, close: 65000 }], range: "5d", intervalLabel: "5m" });
    a.eq(i.detail, "5m · CCC · as of 2026-11-06 21:20"); a.eq(i.change, ""); a.eq(i.up, true); a.eq(i.name, "");
    const e = shotHeader({ symbol: "X", meta: null, candles: [], range: "1y", intervalLabel: "1D" });
    a.eq(e.price, ""); a.eq(e.detail, "1D");
  });
  t.test("shotFileName keeps the old pattern and makes awkward symbols file-safe", a => {
    const d = new Date(2026, 10, 14, 15, 0);        // local time
    a.eq(shotFileName("AAPL", "1D", d), "AAPL_1D_2026-11-14.png");
    a.eq(shotFileName("^GSPC", "W", d), "GSPC_W_2026-11-14.png");
    a.eq(shotFileName("GC=F", "1h", d), "GC_F_1h_2026-11-14.png");
    a.eq(shotFileName("BRK-B", "M", d), "BRK-B_M_2026-11-14.png");
    a.eq(shotFileName("", "1D", d), "chart_1D_2026-11-14.png");
  });
  t.test("shotLayout is whole device pixels at dpr 1, 1.25, 1.5 and 2; width is the bitmap width", a => {
    // bitmap sizes the library hands back: chart width floored to even CSS px, times dpr
    for(const [dpr, W, mainH, subH] of [[1, 1124, 600, 116], [1, 1124, 584, 117], [1.25, 1405, 750, 145],
                                         [1.5, 1446, 900, 174], [1.5, 966, 426, 175], [2, 748, 992, 232]]){
      const L = shotLayout({ width: W, mainH, panes: [{ key: "rsi", h: subH }, { key: "macd", h: subH }], dpr });
      a.eq(L.width, W, `width = bitmap width at dpr ${dpr}`);
      a.eq(L.main.h, mainH); a.eq(L.dpr, dpr);
      const nums = [L.height, L.header.y, L.header.h, L.main.y, L.footer.y, L.footer.h,
                    ...L.panes.flatMap(p => [p.y, p.h, p.sepY])];
      a.ok(nums.every(Number.isInteger), `all integers at dpr ${dpr}: ${nums.join(",")}`);
      a.eq(L.header.h, Math.round(SHOT_HEADER_H * dpr)); a.eq(L.footer.h, Math.round(SHOT_FOOTER_H * dpr));
      a.eq(L.panes[0].h, subH); a.eq(L.panes[0].y - L.panes[0].sepY, Math.max(1, Math.round(dpr)));
      a.eq(L.panes[1].sepY, L.panes[0].y + subH); a.eq(L.footer.y, L.panes[1].y + subH);
    }
    // the checker's case: dpr 1.5, 52 CSS header + 600 main: RSI starts at device row 979 / 980, never 979.5
    const L = shotLayout({ width: 1446, mainH: 900, panes: [{ key: "rsi", h: 174 }], dpr: 1.5 });
    a.eq(L.main.y, 78); a.eq(L.panes[0].sepY, 978); a.eq(L.panes[0].y, 980);
  });
  t.test("as-of on W and M is the quote's exchange-local date, not the bucket start", a => {
    const meta = { ...AAPL_META, exchangeTimezoneName: "America/New_York", gmtoffset: -18000,
                   regularMarketTime: 1794603601 };      // 2026-11-13 21:00:01 UTC = 16:00 New York
    const wk = [{ time: "2026-11-09", ts: 1794200400, close: 356.27 }];
    const mo = [{ time: "2026-11-01", ts: 1793505600, close: 356.27 }];
    a.eq(shotHeader({ symbol: "AAPL", meta, candles: wk, range: "5y", intervalLabel: "W", interval: "1wk" }).detail,
         "W · NasdaqGS · USD · as of 2026-11-13");
    a.eq(shotHeader({ symbol: "AAPL", meta, candles: mo, range: "10y", intervalLabel: "M", interval: "1mo" }).detail,
         "M · NasdaqGS · USD · as of 2026-11-13");
    // a late-evening UTC quote is still the exchange's own day (BTC 23:30 UTC on Nov 13, UTC zone)
    a.eq(shotAsOf({ exchangeTimezoneName: "UTC", regularMarketTime: 1794612600 }, wk[0], "1wk"), "as of 2026-11-13");
    // no quote time: name the bucket instead of passing the bucket start off as a date
    a.eq(shotAsOf({}, wk[0], "1wk"), "week of 2026-11-09");
    a.eq(shotAsOf({}, mo[0], "1mo"), "month of 2026-11");
    // daily and intraday keep their bar label
    a.eq(shotAsOf(meta, bars[1], "1d"), "as of 2026-11-13");
    a.eq(shotAsOf(meta, null, "1wk"), null);
  });
  t.test("file name and footer stamp use the same local clock", a => {
    const evening = new Date(2026, 10, 14, 23, 30);   // local; in US zones this is already the 15th in UTC
    a.eq(shotFileName("AAPL", "D", evening), "AAPL_D_2026-11-14.png");
    a.eq(shotStamp(evening), "Captured 2026-11-14 23:30");
    a.eq(shotFileName("AAPL", "D", new Date(2026, 0, 2, 0, 5)), "AAPL_D_2026-01-02.png");
  });
  t.test("shotFooter never overprints: full, short, credit-only, ellipsized", a => {
    const w = s => s.length * 5.5;                   // ~10.5 px UI font
    const stamp = "Captured 2026-11-14 13:13";
    const fits = (f, W) => w(f.left) + (f.right ? 12 + w(f.right) : 0) <= W - 24;
    let f = shotFooter(1124, stamp, w); a.eq(f.left, SHOT_CREDIT); a.eq(f.right, stamp);
    f = shotFooter(w(SHOT_CREDIT_SHORT) + w(stamp) + 36, stamp, w); a.eq(f.left, SHOT_CREDIT_SHORT); a.eq(f.right, stamp);
    f = shotFooter(420, stamp, w); a.eq(f.right, ""); a.eq(f.left, SHOT_CREDIT); a.ok(fits(f, 420));
    f = shotFooter(374, stamp, w); a.eq(f.right, ""); a.ok(fits(f, 374), JSON.stringify(f));
    f = shotFooter(200, stamp, w); a.eq(f.right, ""); a.ok(f.left.endsWith("…")); a.ok(fits(f, 200));
    for(let W = 120; W <= 1400; W += 7) a.ok(fits(shotFooter(W, stamp, w), W), `fits at ${W}`);
  });
  t.test("captureBlocker refuses mid-load, after a failed load and with no bars", a => {
    const ok = { loadSeq: 4, loadedSeq: 4, candles: bars };
    a.eq(captureBlocker(ok, false), null);
    a.eq(captureBlocker({ ...ok, loadSeq: 5 }, false), "Chart is still loading");      // setSymbol / theme rebuild in flight
    a.eq(captureBlocker({ ...ok, loadSeq: 5 }, true), "Chart data failed to load");   // fetch failed, old chart under the error
    a.eq(captureBlocker(ok, true), "Chart data failed to load");                      // loaded but no bars
    a.eq(captureBlocker({ ...ok, candles: [] }, false), "No chart to capture");
  });
  t.test("overlayScale blits the trend-line layer 1:1 at the live ratio, even when its width was truncated", a => {
    // 150 % with a 965 px column: canvas width floor(1447.5) = 1447; the old width quotient gave 1.000345
    for(const d of [1, 1.25, 1.5, 1.75, 2, 2.5, 1.100000023841858]) a.eq(overlayScale(d, d), 1, `dpr ${d}`);
    a.eq(overlayScale(2, 1), 2); a.eq(overlayScale(1.5, 1), 1.5); a.eq(overlayScale(1, 2), 0.5);
    a.eq(overlayScale(1, 0), 1); a.eq(overlayScale(1, undefined), 1);   // missing ratio treated as 1
  });
  t.test("ellipsize shortens to the longest prefix that fits", a => {
    const w = s => s.length * 10;            // 10 px per character
    a.eq(ellipsize("Apple Inc.", 100, w), "Apple Inc.");
    a.eq(ellipsize("Apple Inc.", 60, w), "Apple…");
    a.eq(ellipsize("Apple Inc.", 5, w), "");
    a.eq(ellipsize("Apple Inc.", 0, w), "");
    a.eq(ellipsize(null, 50, w), "");
  });
}
