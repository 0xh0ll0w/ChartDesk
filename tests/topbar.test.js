/* Item 43: top bar and legend polish.
   - timezone.js: the display zone (Exchange / Local / UTC): modes, zones, wall-clock conversion
     across a clock change, the legend's bar time, the library's own label formats re-created
     (Exchange mode prints exactly what lightweight-charts 4.2 prints), clock and "as of" texts;
   - topbar-model.js: the symbol's exchange and type badges for the default watchlist's kinds (the
     metas Yahoo sent on 2026-11-19), the session badge, the extended-hours line (item 12's hook);
   - legend-model.js: "+N more" after six rows, and the bar time through the display zone;
   - userdata.js: settings.timezone, indicators[].hidden (only while on) and view.legendCollapsed
     are saved and read back;
   - chart.js (the fake library of chart.test.js): one corner mark (the main pane; a maximised pane
     takes it; final audit A9: the ChartDesk mark, no chart shows the library's logo: tests/mark.test.js),
     the time formatters (Exchange = the library's labels, UTC / Local = each bar's instant; the label
     cache is cleared when bar times change meaning), hidden indicators (series kept, not drawn;
     applyOptions only on a change), a maximised pane (time axis, corner mark, the column's data-max;
     removing it restores).
   Runs in Node and in the self-test page. */
import { TZ_IDS, normTz, zoneFor, wallAt, convertsBars, instantOf, wallText, barTimeText, crossLabel, tickLabel,
         clockText, asOfText, hhmmText, zoneAbbrev, browserOffset, browserZone, dayTimeTick, sameWallDay } from "../js/timezone.js";
import { symbolBadges, sessionBadge, extLine } from "../js/topbar-model.js";
import { legendFold, legendReadout, legendLayout, LEGEND_ROWS } from "../js/legend-model.js";
import { defaultDoc, normalizeDoc, stateFromDoc, writeStateToDoc } from "../js/userdata.js";
import { legacyInstance } from "../js/indicator-model.js";          // item 36
import { createChartView, createOptions, IND_DEFS } from "../js/chart.js";
import { offsetFnFor } from "../js/time.js";
import { fmtTime } from "../js/format.js";
import { shotHeader } from "../js/shot-layout.js";
import { paneOf, paneSeries, fakeLwc, frames, model, bars } from "./chart.test.js";
import { pal, parsedTokens, APP_CSS } from "./css-tokens.js";
import { PAIRS, IND_TEXT, contrastRows } from "../tools/contrast.mjs";

const NY = "America/New_York";
const LOCALE = "en-US";

export default function(t){
  t.test("timezone: modes, zones and the wall clock of an instant", a => {
    a.eq(TZ_IDS.join(), "exchange,local,utc");
    a.eq(normTz("utc"), "utc"); a.eq(normTz("UTC"), "exchange", "unknown spelling: the default"); a.eq(normTz(undefined), "exchange");
    a.eq(zoneFor("exchange", { exchangeTimezoneName: "Europe/London" }), "Europe/London");
    a.eq(zoneFor("exchange", null), NY, "before any data: New York (the old clock's zone)");
    a.eq(zoneFor("utc", { exchangeTimezoneName: NY }), "UTC");
    a.eq(zoneFor("local", {}, { local: "Asia/Tokyo" }), "Asia/Tokyo");
    a.ok(convertsBars("utc") && convertsBars("local") && !convertsBars("exchange"), "only UTC and Local re-time intraday bars");
    // 2026-11-01 06:00 UTC: New York fell back at 06:00 UTC (02:00 EDT -> 01:00 EST)
    const ny = ts => offsetFnFor({ exchangeTimezoneName: NY })(ts);
    const before = 1793512800 - 600, after = 1793512800 + 600;
    a.eq(wallText(wallAt(before, "local", ny)), "2026-11-01 01:50", "10 min before the change: 01:50 EDT");
    a.eq(wallText(wallAt(after, "local", ny)), "2026-11-01 01:10", "10 min after: 01:10 EST (the hour repeats)");
    a.eq(wallText(wallAt(after, "utc", ny)), "2026-11-01 06:10", "UTC never moves");
    // a shifted exchange time back to its instant (a time that is not a bar on screen)
    for(const ts of [1794939000, 1793512800 + 3600, 1772953200 + 7200]) a.eq(instantOf(ts + ny(ts), ny), ts, `instant of ${ts}`);
    a.eq(instantOf(123, null), 123, "no offset function: the time itself");
    a.eq(browserOffset(1794939000), -new Date(1794939000 * 1000).getTimezoneOffset() * 60, "the browser's own offset");
  });

  t.test("timezone: the legend's bar time in each mode; dates are never converted", a => {
    // AAPL 5m bar of Tue 2026-11-17 13:10 New York: time = ts + (-18000)
    const bar = { time: 1794921000, ts: 1794939000 };
    const la = () => -8 * 3600;                       // a fixed "local" zone (Los Angeles in winter)
    a.eq(barTimeText(bar, "exchange", la), "2026-11-17 13:10", "Exchange: the bar's own (exchange) time");
    a.eq(barTimeText(bar, "exchange", la), fmtTime(bar.time), "...exactly what the legend showed before item 43");
    a.eq(barTimeText(bar, "utc", la), "2026-11-17 18:10");
    a.eq(barTimeText(bar, "local", la), "2026-11-17 10:10");
    a.eq(barTimeText({ time: "2026-11-13", ts: 1794925800 }, "utc"), "2026-11-13", "a daily bar is a trading day: as it is");
    a.eq(barTimeText({ time: 1794921000 }, "utc"), "2026-11-17 13:10", "no ts: shown as it is rather than guessed");
    // the legend readout takes the formatter (the extended-hours label is kept after it)
    const layout = legendLayout({ overlays: [], panes: [], vol: false }, IND_DEFS);
    const r = legendReadout({ ...bar, open: 1, high: 2, low: 0.5, close: 1.5, ext: "post" }, null, 0, {}, layout, () => null, 1, b => barTimeText(b, "utc", la));
    a.eq(r.time, "2026-11-17 18:10 · After hours");
    a.eq(legendReadout({ ...bar, open: 1, high: 2, low: 0.5, close: 1.5 }, null, 0, {}, layout, () => null).time, "2026-11-17 13:10", "default: as before");
  });

  t.test("timezone: the library's labels re-created (crosshair: dd MMM 'yy, three spaces, HH:mm; ticks per type)", a => {
    a.eq(crossLabel(1794921000, true, LOCALE), "17 Nov '26   13:10", "intraday: lightweight-charts 4.2's default label");
    a.eq(crossLabel("2026-11-13", false, LOCALE), "13 Nov '26", "a daily bar: the date only");
    a.eq(crossLabel({ year: 2026, month: 1, day: 5 }, false, LOCALE), "05 Jan '26", "a BusinessDay object");
    a.eq(crossLabel(Date.UTC(2009, 6, 4, 0, 5) / 1000, true, LOCALE), "04 Jul '09   00:05", "zero padding");
    const w = Date.UTC(2026, 10, 17, 9, 5, 7) / 1000;
    a.eq(tickLabel(w, 0, LOCALE), "2026"); a.eq(tickLabel(w, 1, LOCALE), "Nov"); a.eq(tickLabel(w, 2, LOCALE), "17");
    a.ok(/^0?9:05$/.test(tickLabel(w, 3, LOCALE)), "time: " + tickLabel(w, 3, LOCALE));
    a.ok(/^0?9:05:07$/.test(tickLabel(w, 4, LOCALE)), "time with seconds: " + tickLabel(w, 4, LOCALE));
    // fix round 1: a date tick that also says its time, within the library's 8-character tick width
    const d = Date.UTC(2026, 10, 16, 16, 0) / 1000;
    a.ok(/^16 16:00$/.test(dayTimeTick(d, LOCALE)) && dayTimeTick(d, LOCALE).length <= 8, "date and time: " + dayTimeTick(d, LOCALE));
    a.eq(dayTimeTick(d, LOCALE, 2), dayTimeTick(d, LOCALE), "type 2 is the day tick");
    // fix round 2: a month or year tick keeps the month's name
    const eom = Date.UTC(2026, 10, 30, 16, 0) / 1000, eoy = Date.UTC(2026, 11, 31, 16, 0) / 1000;
    a.eq(dayTimeTick(eom, LOCALE, 1), "Nov 30 16:00", "month tick"); a.eq(dayTimeTick(eoy, LOCALE, 0), "Dec 31 16:00", "year tick");
    a.ok(/^30 Nov 16:00$/.test(dayTimeTick(eom, "en-GB", 1)), "the locale's order: " + dayTimeTick(eom, "en-GB", 1));
    a.ok(sameWallDay(Date.UTC(2026, 10, 16, 0, 0) / 1000, Date.UTC(2026, 10, 16, 23, 59) / 1000), "the same date");
    a.ok(!sameWallDay(Date.UTC(2026, 10, 16, 23, 55) / 1000, Date.UTC(2026, 10, 17, 0, 0) / 1000), "over a midnight");
  });

  t.test("timezone: clock, 'as of' and the extended-hours time in a zone", a => {
    const ts = Date.UTC(2026, 10, 19, 21, 0, 1) / 1000;     // Thu 2026-11-19 21:00:01 UTC = 16:00:01 EST
    a.eq(clockText(ts * 1000, NY), "16:00:01 EST");
    a.eq(clockText(ts * 1000, "UTC"), "21:00:01 UTC");
    a.eq(asOfText(ts, NY), "Thu 19 Nov 16:00:01 EST");
    a.ok(/^Thu 19 Nov 21:00:01 GMT(\+0)?$/.test(asOfText(ts, "Europe/London")), "London (Node prints GMT, Chromium GMT+0): " + asOfText(ts, "Europe/London"));
    a.eq(asOfText(undefined, NY), "", "no market time: no text");
    a.eq(hhmmText(ts, NY), "16:00"); a.eq(hhmmText(NaN, NY), "");
    a.eq(zoneAbbrev(NY, Date.UTC(2026, 6, 1)), "EDT", "summer"); a.eq(zoneAbbrev("UTC"), "UTC");
    a.ok(clockText(ts * 1000, "Not/AZone").endsWith("UTC"), "an unknown zone falls back to UTC instead of throwing");
  });

  t.test("top bar: exchange and type badges for the default watchlist's kinds; only for the meta of the symbol shown", a => {
    const m = (symbol, full, ex, type, extra = {}) => ({ symbol, fullExchangeName: full, exchangeName: ex, instrumentType: type, ...extra });
    const cases = [
      [m("SPY", "NYSEArca", "PCX", "ETF"), "NYSEArca", "ETF"], [m("AAPL", "NasdaqGS", "NMS", "EQUITY"), "NasdaqGS", "Stock"],
      [m("BTC-USD", "CCC", "CCC", "CRYPTOCURRENCY"), "", "Crypto"], [m("^GSPC", "SNP", "SNP", "INDEX"), "S&P", "Index"],
      [m("GC=F", "COMEX", "CMX", "FUTURE"), "COMEX", "Futures"], [m("EURUSD=X", "CCY", "CCY", "CURRENCY"), "", "FX"],
      [m("^TNX", "Cboe Indices", "CGI", "INDEX"), "Cboe Indices", "Index"], [m("CL=F", "NY Mercantile", "NYM", "FUTURE"), "NY Mercantile", "Futures"],
    ];
    for(const [meta, exch, type] of cases){
      const b = symbolBadges(meta, meta.symbol);
      a.eq(b.exch + "|" + b.type, exch + "|" + type, meta.symbol);
    }
    a.eq(symbolBadges(m("SPY", "NYSEArca", "PCX", "ETF", { longName: "SPDR S&P 500" }), "SPY").title, "SPDR S&P 500 · NYSEArca · ETF");
    a.eq(JSON.stringify(symbolBadges(m("SPY", "NYSEArca", "PCX", "ETF"), "AAPL")), JSON.stringify({ exch: "", type: "", title: "" }),
         "mid-load (the meta on screen is the previous symbol's): no badges");
    a.eq(symbolBadges(null, "SPY").type, ""); a.eq(symbolBadges(m("X", "", "", "WARRANT"), "X").type, "", "an unknown type: no badge");
  });

  t.test("top bar: session badge words and the extended-hours line (item 12's hook)", a => {
    const s = l => sessionBadge({ label: l, cls: "x" });
    a.eq(["Market open", "Pre-market", "After hours", "Market closed", "Open 24/7"].map(l => s(l).text).join(), "Open,Pre,After,Closed,Open");
    a.eq(s("After hours").title, "After hours", "the full label in the tooltip"); a.eq(s("Open 24/7").title, "Open 24/7 (crypto)");
    a.eq(s("").text, ""); a.eq(sessionBadge(null).cls, "closed");
    a.eq(extLine(null), null, "nothing from the quote feed: no line");
    a.eq(extLine({ session: "regular", price: 1 }), null, "only pre-market / after hours");
    const l = extLine({ session: "post", price: 357.1, change: 0.83, changePct: 0.2330, time: Date.UTC(2026, 10, 19, 20, 59) / 1000 }, ts => hhmmText(ts, NY));
    a.eq(`${l.label} ${l.price} ${l.chg} ${l.time}`, "After hours 357.10 +0.83 (+0.23%) 15:59", "the plan's example line");
    a.eq(l.cls, "up");
    const p = extLine({ session: "pre", price: 0.5123, change: -0.01, changePct: -1.9 });
    a.eq(p.label + " " + p.price + " " + p.cls + " " + p.time, "Pre-market 0.5123 down ", "precision follows the price; no time: empty");
  });

  t.test("legend: more than six indicator rows fold behind '+N more'", a => {
    a.eq(LEGEND_ROWS, 6);
    a.eq(JSON.stringify(legendFold(6, false)), JSON.stringify({ limit: 6, more: 0, fold: false }), "six: all shown, no button");
    a.eq(JSON.stringify(legendFold(7, false)), JSON.stringify({ limit: 6, more: 1, fold: true }), "seven: +1 more");
    a.eq(JSON.stringify(legendFold(9, true)), JSON.stringify({ limit: 9, more: 3, fold: false }), "opened: all, the button says Show less");
    a.eq(legendFold(0, false).more, 0);
  });

  t.test("css (fix round 1): only the legend's controls are hidden until hover; the dialogs' button rows (.acts) are not; a phone sees them", a => {
    const css = APP_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim(), body: m[2] }));
    const hiding = rules.filter(r => /(^|;|\s)opacity\s*:\s*0(\s*;|\s*$)/.test(r.body));
    const bareActs = /(^|[\s,>+~])\.acts(?![\w-])/;
    a.eq(hiding.filter(r => bareActs.test(r.sel)).map(r => r.sel).join(" | "), "",
         "no opacity:0 rule reaches .acts (Settings' Reset / key cards, the desktop dialog's buttons)");
    a.ok(hiding.some(r => r.sel.split(",").map(s => s.trim()).includes(".lg-acts")), "the legend's controls (.lg-acts) start invisible");
    a.ok(/@media\s*\(hover:\s*none\)\s*\{\s*\.lg-acts\s*\{\s*opacity\s*:\s*1/.test(css), "where nothing can hover they are always shown");
    for(const sel of [".set-confirm .acts", ".key-card .acts", ".desk-card .acts"])
      a.ok(rules.some(r => r.sel.split(",").map(s => s.trim()).includes(sel) && !/opacity/.test(r.body)), sel + " is laid out, never faded");
  });

  t.test("chart image (fix round 1): the header's 'as of' is the display zone's and names it, as the image's legend and axis", a => {
    const meta = { symbol: "AAPL", exchangeTimezoneName: NY, regularMarketPrice: 268.1, chartPreviousClose: 267, currency: "USD", fullExchangeName: "NasdaqGS" };
    const last = { time: 1794921000, ts: 1794939000, open: 268, high: 269, low: 267, close: 268.1 };    // Tue 17 Nov 13:10 New York
    const hdr = tz => shotHeader({ symbol: "AAPL", meta, candles: [last], range: "5d", intervalLabel: "5m", interval: "5m", timezone: tz }).detail;
    a.eq(hdr("exchange"), "5m · NasdaqGS · USD · as of 2026-11-17 13:10 EST", "Exchange: the bar's own clock, named");
    a.eq(hdr("utc"), "5m · NasdaqGS · USD · as of 2026-11-17 18:10 UTC");
    a.eq(hdr("local"), `5m · NasdaqGS · USD · as of ${barTimeText(last, "local")} ${zoneAbbrev(browserZone() || undefined, last.ts * 1000)}`,
         "Local: this computer's clock, as the legend shows it");
    a.eq(hdr(undefined), hdr("exchange"), "no zone given: Exchange");
    const daily = shotHeader({ symbol: "AAPL", meta, candles: [{ ...last, time: "2026-11-17" }], range: "1y", intervalLabel: "1D", interval: "1d", timezone: "utc" });
    a.eq(daily.detail, "1D · NasdaqGS · USD · as of 2026-11-17", "a daily bar: its date, never converted");
  });

  t.test("userdata: the display time zone, hidden indicators and the folded legend are saved and read back", a => {
    const d = defaultDoc();
    a.eq(d.settings.timezone, "exchange"); a.eq(d.view.legendCollapsed, false);
    const s0 = stateFromDoc(d);
    a.eq(s0.timezone, "exchange"); a.eq(JSON.stringify(s0.indHidden), "{}"); a.eq(s0.legendCollapsed, false);
    // item 36: SMA 20 and RSI are instances (MACD off: none); an eye of a toggle (volume) is kept as before
    const st = { ...s0, timezone: "utc", legendCollapsed: true, indicators: [legacyInstance("sma20"), legacyInstance("rsi")],
                 indHidden: { sma20: true, macd: true } };
    writeStateToDoc(d, st, ["view", "ind", "timezone"]);
    a.eq(d.settings.timezone, "utc"); a.eq(d.view.legendCollapsed, true);
    a.eq(d.indicators.find(x => x.id === "sma20").hidden, true, "on and hidden: saved");
    a.ok(!d.indicators.some(x => x.id === "macd"), "off: not in the list (a later add shows it)");
    a.ok(!("hidden" in d.indicators.find(x => x.id === "rsi")), "on and shown: no field");
    const back = stateFromDoc(normalizeDoc(JSON.parse(JSON.stringify(d))));
    a.eq(back.timezone, "utc"); a.eq(back.legendCollapsed, true); a.eq(JSON.stringify(back.indHidden), '{"sma20":true}');
    writeStateToDoc(d, { ...st, indHidden: {} }, ["ind"]);
    a.ok(!("hidden" in d.indicators.find(x => x.id === "sma20")), "shown again: the field goes");
    a.eq(stateFromDoc({ ...d, settings: { ...d.settings, timezone: "mars" } }).timezone, "exchange", "an unknown zone mode: Exchange");
    // "theme" does not touch the zone, "timezone" does not touch the theme
    const e = defaultDoc(); writeStateToDoc(e, { ...stateFromDoc(e), timezone: "local", theme: "gold" }, ["timezone"]);
    a.eq(e.settings.timezone, "local"); a.eq(e.settings.theme, null);
  });

  t.test("tokens: the legend's text pairs (indicator values as text) are checked in every theme and scheme", a => {
    a.eq(IND_TEXT.length, 14);                       // item 20: rs, rs-avg; item 36 part 2: up, down
    for(const tok of IND_TEXT) a.ok(PAIRS.some(p => p.fg === tok && p.group === "legend"), tok + " is a listed legend pair");
    const rows = contrastRows(parsedTokens).filter(r => r.group === "legend");
    a.ok(rows.length >= 4 * 3 * 3 * 16, "every legend pair over the chart, an up and a down candle body");
    a.eq(rows.filter(r => !r.ok).map(r => `${r.theme}/${r.scheme} ${r.fg} on ${r.bg} ${r.ratio.toFixed(2)}`).join("; "), "");
    // the indicator series colours themselves would not do as text on the dark themes (why the tokens exist)
    const dark = contrastRows(parsedTokens).find(r => r.theme === "dark" && r.fg === "--ind-rsi-text" && r.bg === "--legend-bg over --chart-bg");
    a.ok(dark.ratio >= 4.5, "RSI value text on the dark chart: " + dark.ratio.toFixed(2));
  });

  /* ---- the chart view ---- */
  const hostsWithCol = () => ({ main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true }, col: { dataset: {} } });
  function setup(over){
    const raf = frames(), f = fakeLwc({ raf }), m = { timezone: "exchange", indHidden: {}, ...model(over) }, h = hostsWithCol();
    const v = createChartView({ hosts: h, model: m, handlers: {}, lwc: f.lwc, raf });
    return { f, raf, m, h, v };
  }

  t.test("chart: one corner mark, the main pane's, with RSI and MACD open (final audit A9: the ChartDesk mark; no chart shows the library's logo)", a => {
    const lwc = { CrosshairMode: { Normal: 0 }, LineStyle: { LargeDashed: 3 } };
    a.eq(createOptions(lwc, pal(), false).layout.attributionLogo, false, "final audit A9: off (4.2's default is on)");
    a.eq(createOptions(lwc, pal(), false, { logo: true }).layout.attributionLogo, false, "item 43's option is gone: nothing turns it on");
    const { f, raf, v } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(f.charts.length, 1, "item 41 part 2: one chart");
    a.eq(f.charts[0].panes().length, 3, "its three panes");
    a.eq(f.charts.map(c => c.options.layout.attributionLogo).join(), "false", "no logo of the library (5.x would put it on the chart's last pane)");
    a.eq(v.markOwner(), "main", "the corner mark is the main pane's");
  });

  t.test("chart: time labels: Exchange mode is the library's own; UTC / Local show each bar's instant; the label cache is refreshed", a => {
    const cs = bars(120, { intraday: true }).map(b => ({ ...b, ts: b.time + 18000 }));   // New York winter: time = ts - 5 h
    const { f, raf, m, v } = setup({ candles: cs, interval: "5m", meta: { exchangeTimezoneName: NY, gmtoffset: -18000 } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const loc = globalThis.navigator?.language || LOCALE;
    const t0 = cs[10].time;
    a.eq(v.timeLabel(t0), crossLabel(t0, true, loc), "Exchange: the bar time itself, in the library's format");
    a.eq(v.tickLabel(t0, 3, loc), null, "Exchange: ticks are the library's own (null)");
    a.eq(v.timeLabel("2026-11-13"), crossLabel("2026-11-13", false, loc), "a date: the date label");
    const localized = () => f.charts[0].applied.filter(o => "localization" in o).length;
    const n0 = localized();
    m.timezone = "utc"; v.applyTimeDisplay();
    a.eq(localized(), n0 + 1, "a new mode: the formatters are applied again (clears the library's label cache)");
    a.eq(v.timeLabel(t0), crossLabel(cs[10].ts, true, loc), "UTC: the bar's instant");
    a.eq(v.tickLabel(t0, 3, loc), tickLabel(cs[10].ts, 3, loc));
    a.eq(v.tickLabel("2026-11-13", 2, loc), null, "dates are never converted");
    v.applyTimeDisplay(); a.eq(localized(), n0 + 1, "the same mode again: nothing applied");
    // a time not on screen: its instant from the exchange offset
    a.eq(v.timeLabel(t0 + 7), crossLabel(t0 + 7 + 18000, true, loc), "off the bars: instant from the meta's zone");
    // new bars while converting: applied again (the same bar time can be another instant)
    m.candles = bars(100, { intraday: true }).map(b => ({ ...b, ts: b.time })); m.meta = { exchangeTimezoneName: "UTC" };
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(localized(), n0 + 2, "new bars in UTC mode: refreshed");
    a.eq(v.timeLabel(m.candles[3].time), crossLabel(m.candles[3].ts, true, loc));
    m.timezone = "local"; v.applyTimeDisplay();
    const ts3 = m.candles[3].ts;
    a.eq(v.timeLabel(m.candles[3].time), crossLabel(ts3 + browserOffset(ts3), true, loc), "Local: this computer's zone");
    m.timezone = "exchange"; v.applyTimeDisplay();
    m.candles = bars(90, { intraday: true }); v.setData({ prec: 2, range: "fit" }); raf.flush();
    const k = localized();
    m.candles = bars(80, { intraday: true }); v.setData({ prec: 2, range: "fit" }); raf.flush();
    a.eq(localized(), k, "Exchange mode: new bars need no refresh (a label is a function of the time)");
  });

  t.test("chart (fix round 1): in UTC / Local a date tick whose exchange day runs over a display-zone midnight says its time; one inside a date keeps the date alone; live bars refresh it once", a => {
    const ET = -18000, utc = (d, h, mi = 0) => Date.UTC(2026, 10, d, h, mi) / 1000;
    const mk = ts => ({ time: ts + ET, ts, open: 100, high: 101, low: 99, close: 100.5, volume: 1000 });
    const cs = [];
    for(let ts = utc(16, 5); ts < utc(17, 5); ts += 300) cs.push(mk(ts));        // Mon 16 Nov: 24 h of New York (CL=F-like)
    const day2 = cs.length;
    for(let ts = utc(17, 14, 30); ts < utc(17, 21); ts += 300) cs.push(mk(ts));   // Tue 17 Nov: 09:30-16:00 New York only (a stock)
    const day3 = cs.length;
    for(let ts = utc(18, 5); ts < utc(19, 0); ts += 300) cs.push(mk(ts));         // Wed 18 Nov 00:00-18:55 New York: one UTC date so far
    const { f, raf, m, v } = setup({ candles: cs, interval: "5m", meta: { exchangeTimezoneName: NY, gmtoffset: ET } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const localized = () => f.charts[0].applied.filter(o => "localization" in o).length;
    const at = i => wallAt(cs[i].ts, "utc");
    a.eq(v.tickLabel(cs[0].time, 2, LOCALE), null, "Exchange: the library's own label");
    m.timezone = "utc"; v.applyTimeDisplay();
    a.eq(v.tickLabel(cs[0].time, 2, LOCALE), dayTimeTick(at(0), LOCALE), "the New York day from 05:00 UTC to 04:55 the next day: date and time");
    a.ok(/^16 0?5:00$/.test(v.tickLabel(cs[0].time, 2, LOCALE)), v.tickLabel(cs[0].time, 2, LOCALE));
    // fix round 2: a month or year tick there keeps naming its month (the date and time with the month's name)
    a.ok(/^Nov 16 0?5:00$/.test(v.tickLabel(cs[0].time, 1, LOCALE)), "a month tick at such a start: " + v.tickLabel(cs[0].time, 1, LOCALE));
    a.ok(/^Nov 16 0?5:00$/.test(v.tickLabel(cs[0].time, 0, LOCALE)), "a year tick too: " + v.tickLabel(cs[0].time, 0, LOCALE));
    // fix round 2: 00:00-04:55 UTC on the 17th (the 24-hour day before) lie left of this tick: the date alone would misdate them
    a.ok(/^17 14:30$/.test(v.tickLabel(cs[day2].time, 2, LOCALE)), "bars of the same UTC date on its left: date and time: " + v.tickLabel(cs[day2].time, 2, LOCALE));
    a.eq(v.tickLabel(cs[1].time, 3, LOCALE), tickLabel(at(1), 3, LOCALE), "time ticks: the time, as before");
    a.eq(v.tickLabel(cs[day3].time, 2, LOCALE), "18", "the day still forming: one UTC date so far");
    a.eq(v.tickLabel(utc(20, 5) + ET, 2, LOCALE), dayTimeTick(utc(20, 5), LOCALE), "a time that is no bar: a 24-hour day is assumed");
    // live: 19:00 New York is 00:00 UTC on the 19th, inside the same exchange day
    const n0 = localized();
    const b1 = mk(utc(19, 0)); m.candles.push(b1); v.tickBars([b1]);
    a.eq(localized(), n0 + 1, "the day now runs over a UTC midnight: the formatters (and the library's label cache) refreshed");
    a.eq(v.tickLabel(cs[day3].time, 2, LOCALE), dayTimeTick(at(day3), LOCALE), "...and its tick says its time");
    const b2 = mk(utc(19, 0, 5)); m.candles.push(b2); v.tickBars([b2]);
    a.eq(localized(), n0 + 1, "the next bar: not again");
    // Exchange mode: the same live crossing refreshes nothing (a label there depends on the bar time alone)
    m.timezone = "exchange"; v.applyTimeDisplay();
    m.candles = cs.filter(b => b.ts < utc(19, 0)); v.setData({ prec: 2, range: "fit" }); raf.flush();   // again up to 18:55 New York
    const n1 = localized();
    const e1 = mk(utc(19, 0)); m.candles.push(e1); v.tickBars([e1]);
    a.eq(localized(), n1, "Exchange: nothing re-applied");
    a.eq(v.tickLabel(cs[day3].time, 2, LOCALE), null, "and its labels are the library's own");
  });

  t.test("chart (fix round 2): the forming day of a 24-hour market says its time as soon as it starts; a stock's day keeps the date alone; month ticks keep their month", a => {
    const ET = -18000, utc = (d, h, mi = 0) => Date.UTC(2026, 10, d, h, mi) / 1000;
    const bar = off => ts => ({ time: ts + off, ts, open: 100, high: 101, low: 99, close: 100.5, volume: 1000 });
    // CL=F-like (New York, 23 h a day: 18:00-17:00 with the hour's break): 16 and 17 Nov whole, 18 Nov forming up to 14:00
    const cl = [], mkCl = bar(ET);
    const clSession = (from, to) => { for(let ts = from; ts < to; ts += 300){ const h = new Date((ts + ET) * 1000).getUTCHours(); if(h !== 17) cl.push(mkCl(ts)); } };
    clSession(utc(15, 23), utc(18, 19));                     // Sun 18:00 New York (23:00 UTC) to Wed 14:00 New York (19:00 UTC)
    const clDay = d => cl.findIndex(b => b.time >= Date.UTC(2026, 10, d) / 1000);   // the first bar of New York's date d
    const s1 = setup({ candles: cl, interval: "5m", meta: { exchangeTimezoneName: NY, gmtoffset: ET } });
    s1.v.setData({ prec: 2, range: "fit" }); s1.raf.flush();
    s1.m.timezone = "utc"; s1.v.applyTimeDisplay();
    const lab = (s, i, type = 2) => s.v.tickLabel(s.m.candles[i].time, type, LOCALE);
    a.ok(/^15 23:00$/.test(lab(s1, 0)), "Sunday's open runs over a UTC midnight: " + lab(s1, 0));
    a.ok(/^16 0?5:00$/.test(lab(s1, clDay(16))), "16 Nov: " + lab(s1, clDay(16)));
    a.ok(/^17 0?5:00$/.test(lab(s1, clDay(17))), "17 Nov: " + lab(s1, clDay(17)));
    a.ok(/^18 0?5:00$/.test(lab(s1, clDay(18))),
         "the forming 18 Nov (still inside one UTC date) after a 24-hour day: its 00:00-04:55 UTC lie to the left, so date and time: " + lab(s1, clDay(18)));
    a.ok(/^Nov 18 0?5:00$/.test(lab(s1, clDay(18), 1)), "a month tick there: the month's name, date and time: " + lab(s1, clDay(18), 1));
    a.ok(lab(s1, clDay(18), 1).length <= 12, "within 12 characters");
    // the same in Local: 21:00 the evening before on the US west coast; any zone but New York's own gives a time
    s1.m.timezone = "local"; s1.v.applyTimeDisplay();
    const w18 = wallAt(cl[clDay(18)].ts, "local");
    if(browserOffset(cl[clDay(18)].ts) !== ET) a.eq(lab(s1, clDay(18)), dayTimeTick(w18, LOCALE), "Local: date and time");
    else a.eq(lab(s1, clDay(18)), tickLabel(w18, 2, LOCALE), "Local on a New York computer: the exchange's own dates");
    if(browserZone() === "America/Los_Angeles") a.eq(lab(s1, clDay(18)), "17 21:00", "Seattle: the New York day starts at 21:00");

    // BTC-USD-like (exchange zone UTC, every 5 min): 15-18 Nov whole, 19 Nov forming for 7 hours
    const btc = [], mkB = bar(0);
    for(let ts = utc(15, 0); ts < utc(19, 7); ts += 300) btc.push(mkB(ts));
    const s2 = setup({ candles: btc, interval: "5m", meta: { exchangeTimezoneName: "UTC", gmtoffset: 0 } });
    s2.v.setData({ prec: 2, range: "fit" }); s2.raf.flush();
    const b19 = btc.findIndex(b => b.ts === utc(19, 0));
    s2.m.timezone = "utc"; s2.v.applyTimeDisplay();
    a.eq(lab(s2, b19), "19", "UTC: BTC-USD's day starts at a UTC midnight: the date alone");
    a.eq(lab(s2, b19, 1), "Nov", "...and a month tick names the month alone");
    s2.m.timezone = "local"; s2.v.applyTimeDisplay();
    const wb = wallAt(btc[b19].ts, "local");
    if(browserOffset(btc[b19].ts) !== 0){
      a.eq(lab(s2, b19), dayTimeTick(wb, LOCALE), "Local: the forming day (inside one local date so far) says its time");
      a.eq(lab(s2, b19 - 288), dayTimeTick(wallAt(btc[b19 - 288].ts, "local"), LOCALE), "as every whole day before it");
    } else a.eq(lab(s2, b19), "19", "Local on a UTC computer: midnight, the date alone");
    if(browserZone() === "America/Los_Angeles"){
      a.eq(lab(s2, b19), "18 16:00", "Seattle: 16:00 the day before");
      a.eq(lab(s2, b19, 1), "Nov 18 16:00", "a month tick there");
    }

    // AAPL-like (New York, 09:30-16:00): every day keeps its date alone, in UTC and in Local
    const st = [], mkS = bar(ET);
    for(const d of [16, 17, 18]) for(let ts = utc(d, 14, 30); ts < utc(d, 21); ts += 300) st.push(mkS(ts));
    const s3 = setup({ candles: st, interval: "5m", meta: { exchangeTimezoneName: NY, gmtoffset: ET } });
    s3.v.setData({ prec: 2, range: "fit" }); s3.raf.flush();
    const sd = d => st.findIndex(b => b.ts === utc(d, 14, 30));
    // Local: where the session sits inside one local date with the evening before on an earlier one (the Americas and Europe)
    const inOneDate = mode => [17, 18].every(d => { const i = sd(d), w = x => wallAt(st[x].ts, mode);
      return sameWallDay(w(i), w(i + 77)) && !sameWallDay(w(i - 1), w(i)); });
    for(const mode of ["utc", "local"]){
      s3.m.timezone = mode; s3.v.applyTimeDisplay();
      if(!inOneDate(mode)){ a.ok(mode === "local", "UTC always has the session inside one date"); continue; }
      for(const d of [17, 18]){
        const w = wallAt(st[sd(d)].ts, mode);
        a.eq(lab(s3, sd(d)), tickLabel(w, 2, LOCALE), `${mode}: ${d} Nov, regular hours inside one date: the date alone`);
        a.eq(lab(s3, sd(d), 1), tickLabel(w, 1, LOCALE), `${mode}: a month tick: the month alone`);
      }
    }
  });

  t.test("chart: an indicator hidden by its eye keeps its series, undrawn; applyOptions only on a change", a => {
    const { f, raf, m, v } = setup({ ind: { ...model().ind, bb: true, rsi: true }, indHidden: { sma20: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0], rsi = paneOf(main, 1);                      // item 41 part 2: RSI is the chart's pane 1
    const line = key => paneSeries(main, 0).find(s => s.kind === "Line" && s.options.color === pal().ind[key]);
    a.eq(line("sma20").options.visible, false, "created hidden");
    a.eq(line("sma50").options.visible, true);
    a.ok(v.values("sma20"), "its values are still computed (the legend lists it)");
    m.indHidden = { bb: true, rsi: true }; v.applyHidden();
    a.eq(line("sma20").options.visible, true, "shown again");
    const bb = paneSeries(main, 0).filter(s => s.options.color === pal().ind.bb);
    a.eq(bb.length, 3); a.ok(bb.every(s => s.options.visible === false), "all three Bollinger lines");
    a.eq(rsi.series[0].options.visible, false, "the RSI pane's line");
    let calls = 0; for(const s of main.series){ const o = s.applyOptions; s.applyOptions = x => { if("visible" in x) calls++; return o.call(s, x); }; }
    v.applyHidden(); v.applyHidden();
    a.eq(calls, 0, "unchanged: no applyOptions");
    // a pane turned on while its indicator is hidden (another tab's eye, an Import) comes up undrawn
    m.indHidden = { ...m.indHidden, macd: true }; m.ind = { ...m.ind, macd: true }; v.syncIndicators(); raf.flush();
    const macd = paneOf(main, 2);
    a.ok(macd && macd.series.length === 3 && macd.series.every(s => s.options.visible === false), "MACD's histogram, line and signal undrawn");
    // a chart-type swap re-adds the overlays: they keep their state
    m.type = "line"; v.setType("line");
    a.eq(paneSeries(main, 0).filter(s => s.options.color === pal().ind.bb).every(s => s.options.visible === false), true, "BB still hidden after a type swap");
  });

  t.test("chart: a maximised sub-pane takes the corner mark (item 41 part 2: the panes' heights are js/panes.js's; the one time axis stays under the last pane, the separators are off); removing it restores the main pane", a => {
    const { f, raf, m, h, v } = setup({ ind: { ...model().ind, rsi: true, macd: true } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = f.charts[0];
    a.eq(main.options.timeScale.visible, true, "the one time axis");
    v.setMaximised("rsi");
    a.eq(v.maximised(), "rsi"); a.eq(h.col.dataset.max, "rsi", "the column is told (app.css covers the other panes)");
    a.eq(v.markOwner(), "rsi", "the maximised pane has the corner mark");
    a.eq(main.options.layout.panes.enableResize, false, "the library's separators cannot be dragged meanwhile");
    a.eq(main.options.layout.attributionLogo, false, "final audit A9: never the library's logo");
    v.setMaximised("nope"); a.eq(v.maximised(), null, "an unknown key restores");
    a.ok(!("max" in h.col.dataset)); a.eq(v.markOwner(), "main");
    a.eq(main.options.layout.panes.enableResize, true);
    v.setMaximised("macd"); m.ind = { ...m.ind, macd: false }; v.syncIndicators(); raf.flush();
    a.eq(v.maximised(), null, "the maximised pane removed: restored");
    a.ok(!("max" in h.col.dataset)); a.eq(v.markOwner(), "main");
    a.eq(main.panes().length, 2, "RSI the last pane now");
    v.setMaximised("rsi"); v.dispose();
    a.ok(!("max" in h.col.dataset), "dispose clears it");
  });
}
