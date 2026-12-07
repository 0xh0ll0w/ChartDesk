/* Item 1: exchange-local bucket normalisation for W/M bars, the live-refresh range and merge.
   Fixtures are the exact raw AAPL rows Yahoo returned on Saturday 2026-11-14 (plan item 1).
   Item 2 appends its DST-resolver tests to this file. */
import { dateStr, tzOffsetAt, offsetFnFor, localDateStr, weekStart, monthStart, bucketStart,
         makeOffsetResolver, eventLocalDays, snapDaysToBars, tradeDateRule, FUTURES_OPEN_NY } from "../js/time.js";
import { parseCandles, liveRangeFor, mergeLive, sanitizeTrailing } from "../js/candles.js";
import { smaOf, vwapOf } from "../js/indicators.js";

const NY_META = { gmtoffset: -18000, exchangeTimezoneName: "America/New_York", regularMarketTime: 1794603601 };
const result = (meta, ts, o, h, l, c, v) =>
  ({ meta: { ...meta }, timestamp: ts, indicators: { quote: [{ open: o, high: h, low: l, close: c, volume: v }] } });

/* AAPL range=1y&interval=1wk, last 24 raw rows (23 week rows + the trailing regularMarketTime row). */
const WK_TS = [1780891200, 1781496000, 1782100800, 1782705600, 1783310400, 1783915200, 1784520000, 1785124800, 1785729600, 1786334400, 1786939200, 1787544000, 1788148800, 1788753600, 1789358400, 1789963200, 1790568000, 1791172800, 1791777600, 1792382400, 1792987200, 1793595600, 1794200400, 1794603601];
const WK_O = [308.739990234375, 294.1199951171875, 297.30999755859375, 286.7300109863281, 307.3599853515625, 317.0199890136719, 333.510009765625, 334.5400085449219, 309.5799865722656, 306.8299865722656, 306.2099914550781, 311.4700012207031, 319.6000061035156, 317.1000061035156, 334.7900085449219, 335.2799987792969, 340.3699951171875, 332.82000732421875, 338.2200012207031, 340.7799987792969, 343.9200134277344, 342.6700134277344, 345.0, 357.9649963378906];
const WK_H = [317.3999938964844, 302.07000732421875, 302.4200134277344, 309.4200134277344, 316.9100036621094, 334.989990234375, 334.3699951171875, 344.57000732421875, 316.2900085449219, 309.9700012207031, 320.2799987792969, 322.3699951171875, 330.80999755859375, 336.2200012207031, 338.489990234375, 345.3399963378906, 342.989990234375, 341.57000732421875, 348.1499938964844, 351.7300109863281, 351.42999267578125, 355.3800048828125, 360.8299865722656, 360.8299865722656];
const WK_L = [287.3800048828125, 291.70001220703125, 273.75, 279.8500061035156, 307.0, 311.9100036621094, 319.3500061035156, 300.0, 301.32000732421875, 300.57000732421875, 302.94000244140625, 308.2099914550781, 312.79998779296875, 309.8999938964844, 328.3500061035156, 333.04998779296875, 325.80999755859375, 330.6199951171875, 337.6000061035156, 338.70001220703125, 334.3500061035156, 325.3299865722656, 344.7799987792969, 355.7578125];
const WK_C = [291.1300048828125, 298.010009765625, 283.7799987792969, 308.6300048828125, 315.32000732421875, 333.739990234375, 333.0199890136719, 308.9100036621094, 313.3299865722656, 305.92999267578125, 309.3500061035156, 319.70001220703125, 319.9700012207031, 332.2699890136719, 336.1300048828125, 341.07000732421875, 333.69000244140625, 336.6400146484375, 343.4599914550781, 347.7300109863281, 344.6300048828125, 342.3699951171875, 356.2699890136719, 356.2699890136719];
const WK_V = [282165800, 214314300, 518761900, 257044200, 219660300, 266929900, 221893000, 364861000, 273068900, 192525700, 229935400, 165636500, 205019200, 221845900, 230286700, 162105400, 190872300, 172211400, 214659200, 192477300, 228866000, 337938100, 184823000, 39099985];
const weekly = () => result(NY_META, WK_TS, WK_O, WK_H, WK_L, WK_C, WK_V);

/* AAPL range=3mo&interval=1mo (Sep, Oct, Nov period rows + trailing row). */
const monthly3mo = () => result(NY_META, [1788235200, 1790827200, 1793505600, 1794603601],
  [316.9800109863281, 330.0, 342.6700134277344, 357.9649963378906],
  [345.3399963378906, 351.7300109863281, 360.8299865722656, 360.8299865722656],
  [309.8999938964844, 325.80999755859375, 325.3299865722656, 355.7578125],
  [333.0199890136719, 344.6300048828125, 356.2699890136719, 356.2699890136719],
  [899301900, 877798800, 522761100, 39099985]);
/* AAPL range=5d&interval=1mo: Yahoo returns ONLY the one-day duplicate row. */
const monthly5d = () => result(NY_META, [1794603601], [357.9649963378906], [360.8299865722656], [355.7578125], [356.2699890136719], [39099985]);

export default function(t){
  t.test("weekStart / monthStart / bucketStart", a => {
    a.eq(weekStart("2026-11-13"), "2026-11-09");   // Friday -> Monday
    a.eq(weekStart("2026-11-09"), "2026-11-09");   // Monday stays
    a.eq(weekStart("2026-11-15"), "2026-11-09");   // Sunday belongs to the week that started Monday
    a.eq(weekStart("2026-03-01"), "2026-02-23");   // across a month end
    a.eq(weekStart("2027-01-01"), "2026-12-28");   // across a year end
    a.eq(monthStart("2026-11-13"), "2026-11-01");
    a.eq(bucketStart("2026-11-13", "1wk"), "2026-11-09");
    a.eq(bucketStart("2026-11-13", "1mo"), "2026-11-01");
    a.eq(bucketStart("2026-11-13", "1d"), "2026-11-13");
  });
  t.test("tzOffsetAt follows New York daylight saving; unknown zones give null", a => {
    a.eq(tzOffsetAt(1793505600, "America/New_York"), -14400);   // Nov 1 04:00 UTC = 00:00 EDT
    a.eq(tzOffsetAt(1794603601, "America/New_York"), -18000);   // Nov 13 21:00 UTC = 16:00 EST
    a.eq(tzOffsetAt(1794603601, "UTC"), 0);
    a.eq(tzOffsetAt(1794603601, "Not/AZone"), null);
    a.eq(tzOffsetAt(1794603601, undefined), null);
  });
  t.test("local dates: month row Nov 1 04:00 UTC is Nov 1 locally (gmtoffset alone says Oct 31)", a => {
    a.eq(localDateStr(1793505600, offsetFnFor(NY_META)), "2026-11-01");
    a.eq(localDateStr(1793505600, offsetFnFor({ gmtoffset: -18000 })), "2026-10-31");  // fallback = old behaviour
  });

  t.test("AAPL 1wk: trailing duplicate folded in as a no-op, last bar = week of 2026-11-09 with the period row's OHLCV", a => {
    const cs = parseCandles(weekly(), "1wk");
    a.eq(cs.length, 23, "one bar per distinct week");
    const last = cs[cs.length - 1];
    a.eq(last.time, "2026-11-09");
    a.eq(last.open, 345.0); a.eq(last.high, 360.8299865722656); a.eq(last.low, 344.7799987792969);
    a.eq(last.close, 356.2699890136719); a.eq(last.volume, 184823000);
    a.eq(cs[cs.length - 2].time, "2026-11-02");
    // pre-DST week rows (04:00 UTC) must still land on Monday, not Sunday
    a.eq(cs[cs.length - 3].time, "2026-10-26");
    a.ok(cs.every(c => new Date(c.time + "T00:00:00Z").getUTCDay() === 1), "every week bar is a Monday");
    a.eq(new Set(cs.map(c => c.time)).size, cs.length, "times are distinct");
  });
  t.test("AAPL 1wk: SMA 20 equals the hand mean of the last 20 week closes", a => {
    const cs = parseCandles(weekly(), "1wk");
    const sma = smaOf(cs, 20), lastSma = sma[sma.length - 1];
    const hand = WK_C.slice(3, 23).reduce((s, v) => s + v, 0) / 20;   // rows 3..22: 20 distinct weeks, no duplicate
    a.eq(lastSma.time, "2026-11-09"); a.near(lastSma.value, hand, 1e-9);
    const withDup = WK_C.slice(4, 24).reduce((s, v) => s + v, 0) / 20; // what the phantom bar used to produce
    a.ok(Math.abs(lastSma.value - withDup) > 1e-6, "differs from the double-counted value");
  });
  t.test("AAPL 1mo (3mo range): 3 bars stamped on the 1st, November keeps the month's high/low", a => {
    const cs = parseCandles(monthly3mo(), "1mo");
    a.eq(cs.map(c => c.time).join(","), "2026-09-01,2026-10-01,2026-11-01");
    const nov = cs[2];
    a.eq(nov.high, 360.8299865722656); a.eq(nov.low, 325.3299865722656); a.eq(nov.volume, 522761100);
  });
  t.test("AAPL range=5d&interval=1mo returns only the duplicate row: it is kept, stamped 2026-11-01", a => {
    const cs = parseCandles(monthly5d(), "1mo");
    a.eq(cs.length, 1); a.eq(cs[0].time, "2026-11-01"); a.eq(cs[0].low, 355.7578125);
  });
  t.test("first day of a new week with no period row yet: kept and stamped with the bucket start", a => {
    // Monday 2026-11-16 16:00 EST: Yahoo has the Nov 9 week row, then only the regularMarketTime row
    const rmt = 1794603601 + 3 * 86400;
    const r = result({ ...NY_META, regularMarketTime: rmt }, [1794200400, rmt], [345, 357], [360.83, 359], [344.78, 354], [356.27, 358], [184823000, 41000000]);
    const cs = parseCandles(r, "1wk");
    a.eq(cs.map(c => c.time).join(","), "2026-11-09,2026-11-16"); a.eq(cs[1].close, 358);
  });
  t.test("a same-bucket row that is not the trailing regularMarketTime row still replaces (old merge rule)", a => {
    const r = result({ ...NY_META, regularMarketTime: 1 }, [1794200400, 1794200400 + 3600], [1, 2], [1, 2], [1, 2], [1, 2], [1, 2]);
    const cs = parseCandles(r, "1wk");
    a.eq(cs.length, 1); a.eq(cs[0].close, 2);
  });
  t.test("missing exchangeTimezoneName falls back to gmtoffset", a => {
    const r = result({ gmtoffset: 0, regularMarketTime: 0 }, [Date.UTC(2026, 10, 9) / 1000], [1], [1], [1], [1], [1]);
    a.eq(parseCandles(r, "1wk")[0].time, "2026-11-09");
  });

  /* Fix round 1: live/FX instruments, where Yahoo's period row stops at the previous day and the
     trailing regularMarketTime row is the only one with today's range and the live close.
     Exact rows fetched 2026-11-14 ~17:03 UTC. */
  const UTC_META = { gmtoffset: 0, exchangeTimezoneName: "UTC" };
  const btcWeekly = () => result({ ...UTC_META, regularMarketTime: 1794675808 }, [1794182400, 1794675808],
    [74584.6484375, 68238.2109375], [75505.3359375, 68360.7109375], [67653.0703125, 65136.09765625],
    [68249.2734375, 65178.18], [149320019400, 33336672256]);
  const btcMonthly = () => result({ ...UTC_META, regularMarketTime: 1794676440 }, [1793491200, 1794676440],
    [77434.75, 68238.2109375], [81079.7890625, 68360.7109375], [67653.0703125, 65136.09765625],
    [68249.2734375, 65154.69140625], [351426953693, 33605898240]);
  const eurWeekly = () => result({ gmtoffset: 0, exchangeTimezoneName: "Europe/London", regularMarketTime: 1794608986 }, [1794182400, 1794608986],
    [1.1148520708084106, 1.1059499979019165], [1.1250618696212769, 1.107419729232788], [1.102657437324524, 1.102292776107788],
    [1.1050212383270264, 1.1027790307998657], [0, 0]);

  t.test("BTC-USD 1wk: trailing row folded in (live close, lower low, volume added)", a => {
    const cs = parseCandles(btcWeekly(), "1wk");
    a.eq(cs.length, 1); const w = cs[0];
    a.eq(w.time, "2026-11-09"); a.eq(w.open, 74584.6484375); a.eq(w.high, 75505.3359375);
    a.eq(w.low, 65136.09765625); a.eq(w.close, 65178.18); a.eq(w.volume, 149320019400 + 33336672256);
  });
  t.test("BTC-USD 1mo: trailing row folded into the November bar", a => {
    const m = parseCandles(btcMonthly(), "1mo")[0];
    a.eq(m.time, "2026-11-01"); a.eq(m.open, 77434.75); a.eq(m.high, 81079.7890625);
    a.eq(m.low, 65136.09765625); a.eq(m.close, 65154.69140625); a.eq(m.volume, 351426953693 + 33605898240);
  });
  t.test("EURUSD=X 1wk (market closed): close and low come from the trailing row", a => {
    const w = parseCandles(eurWeekly(), "1wk")[0];
    a.eq(w.time, "2026-11-09"); a.eq(w.close, 1.1027790307998657); a.eq(w.low, 1.102292776107788);
    a.eq(w.high, 1.1250618696212769); a.eq(w.open, 1.1148520708084106);
  });
  t.test("BTC-USD W refresh: mergeLive moves the last bar to the new live close", a => {
    const cs = parseCandles(btcWeekly(), "1wk");
    const later = btcWeekly(); later.meta.regularMarketTime = later.timestamp[1] = 1794676435;
    later.indicators.quote[0].close[1] = 65140.9296875; later.indicators.quote[0].volume[1] = 33605898240;
    const applied = mergeLive(cs, parseCandles(later, "1wk"));
    a.eq(applied.length, 1); a.eq(cs.length, 1);
    a.eq(cs[0].close, 65140.9296875); a.eq(cs[0].low, 65136.09765625); a.eq(cs[0].volume, 149320019400 + 33605898240);
  });

  /* Fix round 2: ^TNX's trailing regularMarketTime row has O=H=L=0 and only a real close.
     Exact rows from range=5y&interval=1wk fetched 2026-11-14 (rows 260 and 261). */
  const TNX_META = { gmtoffset: -21600, exchangeTimezoneName: "America/Chicago", regularMarketTime: 1794599994 };
  const tnxWeekly = () => result(TNX_META, [1794204000, 1794599994],
    [4.839000225067139, 0], [5.173999786376953, 0], [4.830999851226807, 0],
    [5.1539998054504395, 5.154000282287598], [0, 0]);

  t.test("^TNX 1wk: zero O/H/L on the trailing row do not pull the week's low to 0", a => {
    const cs = parseCandles(tnxWeekly(), "1wk");
    a.eq(cs.length, 1); const w = cs[0];
    a.eq(w.time, "2026-11-09"); a.eq(w.open, 4.839000225067139);
    a.eq(w.high, 5.173999786376953); a.eq(w.low, 4.830999851226807); a.eq(w.close, 5.154000282287598);
  });
  t.test("^TNX 1wk refresh (range=1mo, same rows) keeps the sane low", a => {
    const cs = parseCandles(tnxWeekly(), "1wk");
    mergeLive(cs, parseCandles(tnxWeekly(), "1wk"));
    a.eq(cs.length, 1); a.eq(cs[0].low, 4.830999851226807); a.eq(cs[0].high, 5.173999786376953);
  });
  t.test("^TNX trailing row opening a new bucket: no zero open/high/low", a => {
    const rmt = 1794599994 + 3 * 86400;   // the following Monday, no period row yet
    const r = result({ ...TNX_META, regularMarketTime: rmt }, [1794204000, rmt],
      [4.839000225067139, 0], [5.173999786376953, 0], [4.830999851226807, 0],
      [5.1539998054504395, 5.2], [0, 0]);
    const cs = parseCandles(r, "1wk");
    a.eq(cs.map(c => c.time).join(","), "2026-11-09,2026-11-16");
    const b = cs[1];
    a.eq(b.open, 5.2); a.eq(b.high, 5.2); a.eq(b.low, 5.2); a.eq(b.close, 5.2);
    const m = parseCandles({ ...r, meta: { ...r.meta, regularMarketTime: 1794599994 }, timestamp: [1794599994],
      indicators: { quote: [{ open: [0], high: [0], low: [0], close: [5.154000282287598], volume: [0] }] } }, "1mo");
    a.eq(m.length, 1); a.eq(m[0].time, "2026-11-01"); a.eq(m[0].low, 5.154000282287598); a.eq(m[0].open, 5.154000282287598);
  });
  t.test("sanitizeTrailing keeps positive values and replaces 0 / null / NaN with the close", a => {
    a.eq(JSON.stringify(sanitizeTrailing(1, 2, 0.5, 1.5)), JSON.stringify({ o: 1, h: 2, l: 0.5 }));
    a.eq(JSON.stringify(sanitizeTrailing(0, null, NaN, 3)), JSON.stringify({ o: 3, h: 3, l: 3 }));
  });

  t.test("liveRangeFor is interval-aware", a => {
    a.eq(liveRangeFor("1wk"), "1mo"); a.eq(liveRangeFor("1mo"), "3mo"); a.eq(liveRangeFor("1d"), "5d");
    a.eq(liveRangeFor("5m"), "1d"); a.eq(liveRangeFor("60m"), "1d");
    // item 19: extended hours too (range=1d with includePrePost is the whole last session, 04:00-20:00)
    a.eq(liveRangeFor("1m", true), "1d"); a.eq(liveRangeFor("5m", true), "1d"); a.eq(liveRangeFor("1d", true), "5d");
  });
  t.test("refresh with the 3mo response keeps the November bar's period high/low", a => {
    const cs = parseCandles(monthly3mo(), "1mo");
    const applied = mergeLive(cs, parseCandles(monthly3mo(), "1mo"));
    a.eq(applied.length, 1, "only buckets at or after the last loaded one are applied");
    a.eq(cs.length, 3); a.eq(cs[2].time, "2026-11-01");
    a.eq(cs[2].high, 360.8299865722656); a.eq(cs[2].low, 325.3299865722656);
  });
  t.test("refresh with the 1mo weekly response keeps the week bar's period high/low", a => {
    const cs = parseCandles(weekly(), "1wk");
    const n = WK_TS.length, fresh = result(NY_META, WK_TS.slice(n - 3), WK_O.slice(n - 3), WK_H.slice(n - 3), WK_L.slice(n - 3), WK_C.slice(n - 3), WK_V.slice(n - 3));
    mergeLive(cs, parseCandles(fresh, "1wk"));
    a.eq(cs.length, 23); a.eq(cs[22].time, "2026-11-09");
    a.eq(cs[22].high, 360.8299865722656); a.eq(cs[22].low, 344.7799987792969);
  });
  t.test("mergeLive appends a new bucket and ignores older ones", a => {
    const cs = [{ time: "2026-11-02", close: 1 }, { time: "2026-11-09", close: 2 }];
    const applied = mergeLive(cs, [{ time: "2026-11-02", close: 9 }, { time: "2026-11-09", close: 3 }, { time: "2026-11-16", close: 4 }]);
    a.eq(applied.length, 2); a.eq(cs.length, 3); a.eq(cs[0].close, 1); a.eq(cs[1].close, 3); a.eq(cs[2].close, 4);
    a.eq(mergeLive([], [{ time: "x" }]).length, 0);
    const num = [{ time: 100 }, { time: 160 }]; mergeLive(num, [{ time: 160, v: 1 }, { time: 220 }]);   // intraday epoch times
    a.eq(num.length, 3); a.eq(num[1].v, 1);
  });
  t.test("dateStr is unchanged", a => { a.eq(dateStr(1794603601 - 18000), "2026-11-13"); });

  /* ---------------- Item 2: DST-aware offsets ----------------
     US clocks fell back 2026-11-01 06:00 UTC (02:00 EDT -> 01:00 EST) and sprang forward
     2026-03-08 07:00 UTC; London fell back 2026-10-25 01:00 UTC. */
  const NY = "America/New_York", US_FALL = 1793512800, US_SPRING = 1772953200, UK_FALL = 1792890000;

  t.test("resolver: the 2026-11-01 US change is found to the second", a => {
    a.eq(tzOffsetAt(US_FALL - 1, NY), -14400); a.eq(tzOffsetAt(US_FALL, NY), -18000);
    const r = makeOffsetResolver([1793367000, 1793651400], NY, -18000);   // Fri Oct 30 09:30 EDT .. Mon Nov 2 15:30 EST
    a.eq(JSON.stringify(r.transitions), JSON.stringify([[US_FALL, -18000]]));
    a.eq(r(1793367000), -14400); a.eq(r(US_FALL - 1), -14400); a.eq(r(US_FALL), -18000); a.eq(r(1793651400), -18000);
    a.eq(localDateStr(1793505600, r), "2026-11-01", "Nov month row (04:00 UTC) is local midnight Nov 1");
  });
  t.test("resolver: spring-forward boundary 2026-03-08", a => {
    const r = makeOffsetResolver([US_SPRING - 3 * 86400, US_SPRING + 3 * 86400], NY, -18000);
    a.eq(JSON.stringify(r.transitions), JSON.stringify([[US_SPRING, -14400]]));
    a.eq(r(US_SPRING - 1), -18000); a.eq(r(US_SPRING), -14400);
    // first 60m bar of Mon 2026-03-09 (13:30 UTC) reads 09:30 local; of Fri 2026-03-06 (14:30 UTC) too
    a.eq(new Date((1773063000 + r(1773063000)) * 1000).toISOString().slice(11, 16), "09:30");
    a.eq(new Date((1772807400 + r(1772807400)) * 1000).toISOString().slice(11, 16), "09:30");
  });
  t.test("resolver: a winter-to-winter span still finds both changes in between; summer-only is constant", a => {
    const r = makeOffsetResolver([Date.UTC(2026, 0, 5) / 1000, Date.UTC(2027, 0, 4) / 1000], NY, -18000);
    a.eq(JSON.stringify(r.transitions), JSON.stringify([[US_SPRING, -14400], [US_FALL, -18000]]));
    a.eq(r(Date.UTC(2026, 6, 1) / 1000), -14400);
    const s = makeOffsetResolver([Date.UTC(2026, 4, 1) / 1000, Date.UTC(2026, 8, 1) / 1000], NY, -18000);
    a.eq(s.transitions.length, 0); a.eq(s(Date.UTC(2026, 5, 1) / 1000), -14400);
    a.eq(s(Date.UTC(2026, 11, 1) / 1000), -18000, "outside the span: exact direct lookup");
    const ten = makeOffsetResolver([1478000000, 1794600000], NY, -18000);   // ~10 years of daily bars
    a.eq(ten.transitions.length, 21);
  });
  t.test("resolver: missing or unknown zone falls back to the constant gmtoffset", a => {
    const r = makeOffsetResolver([US_FALL - 86400, US_FALL + 86400], undefined, -18000);
    a.eq(r(US_FALL - 3600), -18000); a.eq(r.transitions.length, 0);
    a.eq(makeOffsetResolver([1, 2], "Not/AZone", 3600)(1), 3600);
    a.eq(offsetFnFor({ gmtoffset: -18000 }, [1, 2])(US_FALL - 3600), -18000);
  });

  /* AAPL range=3mo&interval=60m, exact rows of the last session before the change (Fri Oct 30)
     and the first after it (Mon Nov 2), fetched 2026-11-14. */
  const AAPL60_TS = [1793367000,1793370600,1793374200,1793377800,1793381400,1793385000,1793388600,1793629800,1793633400,1793637000,1793640600,1793644200,1793647800,1793651400];
  const AAPL60_O = [348.32501220703125,346.32000732421875,347.69000244140625,347.4949951171875,346.5400085449219,343.125,343.5199890136719,342.9100036621094,340.3299865722656,341.2049865722656,337.25,337.1300048828125,336.8900146484375,338.9649963378906];
  const AAPL60_H = [348.76959228515625,349.19000244140625,347.8800048828125,347.9700012207031,346.6899108886719,343.8599853515625,346,343.7300109863281,342.32000732421875,341.264404296875,338.760009765625,337.79998779296875,339.19000244140625,339.1400146484375];
  const AAPL60_L = [344.1300048828125,346.19000244140625,345.6711120605469,346.2449951171875,342.8999938964844,342.3500061035156,343.1400146484375,339.6099853515625,340.05999755859375,337.2300109863281,336.5205993652344,335.8399963378906,336.5,337.5799865722656];
  const AAPL60_C = [346.3299865722656,347.69000244140625,347.5,346.54998779296875,343.1341857910156,343.5199890136719,344.7900085449219,340.3299865722656,341.19000244140625,337.2900085449219,337.1300048828125,336.8599853515625,338.9700012207031,339.1300048828125];
  const AAPL60_V = [11349474,5147942,4661066,4717632,8261695,5202322,8558790,10151137,4310100,5578139,5035775,4658534,5569766,7537392];
  const aapl60 = () => result(NY_META, AAPL60_TS, AAPL60_O, AAPL60_H, AAPL60_L, AAPL60_C, AAPL60_V);
  const hm = t => new Date(t * 1000).toISOString().slice(11, 16);

  t.test("AAPL 60m across 2026-11-01: both sessions open at 09:30 and close at 15:30 local (gmtoffset alone said 08:30)", a => {
    const cs = parseCandles(aapl60(), "60m");
    a.eq(cs.length, 14);
    a.eq(dateStr(cs[0].time), "2026-10-30"); a.eq(hm(cs[0].time), "09:30"); a.eq(hm(cs[6].time), "15:30");
    a.eq(dateStr(cs[7].time), "2026-11-02"); a.eq(hm(cs[7].time), "09:30"); a.eq(hm(cs[13].time), "15:30");
    a.eq(hm(AAPL60_TS[0] - 18000), "08:30", "the old constant shift");
    a.ok(cs.every((c, i) => c.ts === AAPL60_TS[i]), "each bar keeps its raw UTC timestamp as c.ts");
    a.ok(cs.every((c, i) => i === 0 || c.time > cs[i - 1].time), "strictly ascending");
  });
  t.test("VWAP resets at the first bar of each local session across the change", a => {
    const cs = parseCandles(aapl60(), "60m"), v = vwapOf(cs);
    a.eq(v.length, 14);
    a.near(v[7].value, (AAPL60_H[7] + AAPL60_L[7] + AAPL60_C[7]) / 3, 1e-9, "Nov 2 first bar = its own typical price");
    a.ok(Math.abs(v[6].value - (AAPL60_H[6] + AAPL60_L[6] + AAPL60_C[6]) / 3) > 1e-6, "Oct 30 last bar accumulates the day");
  });
  t.test("VWAP day key follows London summer time (00:30 BST is the next day, constant gmtoffset 0 said the previous)", a => {
    const t0 = Date.UTC(2026, 9, 20, 22, 30) / 1000;   // 23:30 BST Oct 20, then 00:30 BST Oct 21
    const r = result({ gmtoffset: 0, exchangeTimezoneName: "Europe/London" }, [t0, t0 + 3600], [1, 3], [1, 3], [1, 3], [1, 3], [10, 10]);
    const cs = parseCandles(r, "60m"), v = vwapOf(cs);
    a.eq(dateStr(cs[0].time), "2026-10-20"); a.eq(dateStr(cs[1].time), "2026-10-21");
    a.eq(v[1].value, 3, "reset at local midnight");
  });
  t.test("AAPL 1mo: bars stamped on the 1st from the resolver, each keeps c.ts", a => {
    const cs = parseCandles(monthly3mo(), "1mo");
    a.eq(cs.map(c => c.time).join(","), "2026-09-01,2026-10-01,2026-11-01");
    a.eq(cs[1].ts, 1790827200); a.eq(cs[2].ts, 1793505600, "the folded trailing row keeps the period row's ts");
  });
  t.test("BTC-USD (UTC): no shift at all, times equal raw timestamps, no transitions", a => {
    const ts = [US_FALL - 7200, US_FALL - 3600, US_FALL, US_FALL + 3600];
    const r = result({ gmtoffset: 0, exchangeTimezoneName: "UTC" }, ts, [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 1, 1, 1]);
    const cs = parseCandles(r, "60m");
    a.eq(cs.length, 4); a.ok(cs.every((c, i) => c.time === ts[i] && c.ts === ts[i]));
    a.eq(makeOffsetResolver(ts, "UTC", 0).transitions.length, 0);
    a.eq(parseCandles(r, "1d")[0].time, "2026-11-01");
  });
  t.test("EURUSD=X (Europe/London) 1d across 2026-10-25: summer rows at 23:00 UTC get the next day, no Sundays", a => {
    const ts = [1792623600, 1792710000, 1792972800, 1793059200, 1793145600, 1793232000, 1793318400];
    const c = [1.1234692335128784, 1.1221455335617065, 1.1217553615570068, 1.1173808574676514, 1.1129660606384277, 1.1155734062194824, 1.1182805299758911];
    const cs = parseCandles(result({ gmtoffset: 0, exchangeTimezoneName: "Europe/London" }, ts, c, c, c, c, c.map(() => 0)), "1d");
    a.eq(cs.map(b => b.time).join(","), "2026-10-22,2026-10-23,2026-10-26,2026-10-27,2026-10-28,2026-10-29,2026-10-30");
    a.eq(dateStr(ts[0] + 0), "2026-10-21", "the old constant shift put the bar on the previous day");
    a.eq(makeOffsetResolver(ts, "Europe/London", 0).transitions[0][0], UK_FALL);
  });
  t.test("London fall-back repeated hour on a 24h feed: merged, times stay strictly ascending", a => {
    // 00:00 UTC = 01:00 BST, 01:00 UTC = 01:00 GMT (same local label), 02:00 UTC = 02:00 GMT
    const ts = [UK_FALL - 3600, UK_FALL, UK_FALL + 3600];
    const r = result({ gmtoffset: 0, exchangeTimezoneName: "Europe/London" }, ts, [1, 2, 3], [1.5, 2.5, 3.5], [0.5, 1.5, 2.5], [1.2, 2.2, 3.2], [10, 20, 30]);
    const cs = parseCandles(r, "60m");
    a.eq(cs.length, 2);
    a.eq(hm(cs[0].time), "01:00"); a.eq(hm(cs[1].time), "02:00");
    a.eq(cs[0].open, 1); a.eq(cs[0].high, 2.5); a.eq(cs[0].low, 0.5); a.eq(cs[0].close, 2.2); a.eq(cs[0].volume, 30); a.eq(cs[0].ts, ts[0]);
  });
  t.test("item 36 fix round 1: trade dates by instrument: futures of an American exchange from 18:00 New York the evening before, futures and FX roll the weekend, the rest calendar days", a => {
    a.eq(FUTURES_OPEN_NY, 18 * 3600);
    // CL=F's meta as Yahoo sends it (NYM, New York); a winter and a summer time: 18:00 local either way
    for(const at of [1795800000, 1784000000])
      a.eq(JSON.stringify(tradeDateRule({ instrumentType: "FUTURE", exchangeName: "NYM", exchangeTimezoneName: "America/New_York", gmtoffset: -18000, regularMarketTime: at })),
           JSON.stringify({ open: 18 * 3600, roll: true }), "New York " + at);
    a.eq(tradeDateRule({ instrumentType: "FUTURE", exchangeTimezoneName: "America/Chicago", regularMarketTime: 1784000000 }).open, 17 * 3600, "a Chicago-time future: 17:00 local");
    a.eq(tradeDateRule({ instrumentType: "FUTURE", gmtoffset: -18000, regularMarketTime: 1795800000 }).open, 18 * 3600, "no zone name: its offset (winter)");
    a.eq(tradeDateRule({ instrumentType: "FUTURE", exchangeTimezoneName: "Europe/Berlin", regularMarketTime: 1795800000 }).open, null, "a European future: no evening session to move");
    a.eq(JSON.stringify(tradeDateRule({ instrumentType: "CURRENCY", exchangeTimezoneName: "Europe/London" })), JSON.stringify({ open: null, roll: true }), "FX: midnight London, the weekend rolled");
    for(const it of ["EQUITY", "ETF", "INDEX", "CRYPTOCURRENCY", "MUTUALFUND", undefined]) a.eq(tradeDateRule({ instrumentType: it, exchangeTimezoneName: "America/New_York" }), null, String(it));
    a.eq(tradeDateRule(null), null); a.eq(tradeDateRule(undefined), null);
  });

  t.test("markers: event days through the resolver, snapped to the bar that holds them", a => {
    // AAPL dividend 1794493800 = Thu Nov 12 14:30 UTC; a midnight-local event Oct 1 04:00 UTC (EDT)
    const days = eventLocalDays([1794493800, 1790827200], NY_META);
    a.eq(days.join(","), "2026-11-12,2026-10-01");
    a.eq(localDateStr(1790827200, () => -18000), "2026-09-30", "constant gmtoffset put it on Sep 30");
    a.eq(snapDaysToBars(days, ["2026-09-28", "2026-10-26", "2026-11-02", "2026-11-09"]).join(","), "2026-11-09,2026-09-28");
    a.eq(snapDaysToBars(days, ["2026-09-01", "2026-10-01", "2026-11-01"]).join(","), "2026-11-01,2026-10-01");
    a.eq(snapDaysToBars(["2026-01-01"], ["2026-09-01"])[0], null, "before the first bar");
  });
  t.test("markers: an event without a numeric date gets no marker and does not throw (fix round 1)", a => {
    const days = eventLocalDays([1794493800, undefined, NaN, null], NY_META);
    a.eq(JSON.stringify(days), JSON.stringify(["2026-11-12", null, null, null]));
    a.eq(JSON.stringify(eventLocalDays([undefined], NY_META)), "[null]");
    a.eq(JSON.stringify(snapDaysToBars(days, ["2026-11-09"])), JSON.stringify(["2026-11-09", null, null, null]));
    const r = makeOffsetResolver([US_FALL - 86400, US_FALL + 86400], NY, -18000);
    a.eq(r(NaN), -18000); a.eq(r(undefined), -18000);
    a.eq(makeOffsetResolver([], NY, -18000)(NaN), -18000, "span-less resolver too");
  });
  t.test("London fall-back with 30m bars: backwards shifted times merged, strictly ascending (fix round 1)", a => {
    // UTC 23:00 .. 03:00 around UK_FALL (01:00 UTC). Local: 00:00 00:30 01:00 01:30 BST, then
    // 01:00 01:30 GMT (repeated hour: 01:00 equal, 01:30 going back), 02:00 02:30 03:00 GMT.
    const ts = []; for(let k = -4; k <= 4; k++) ts.push(UK_FALL + k * 1800);
    const n = ts.length, ones = ts.map(() => 1), close = ts.map((_, i) => 10 + i);
    const hi = ts.map((_, i) => 20 + i), lo = ts.map((_, i) => 5 - i * 0.1);
    const r = result({ gmtoffset: 0, exchangeTimezoneName: "Europe/London" }, ts, close, hi, lo, close, ones);
    const cs = parseCandles(r, "30m");
    a.eq(n, 9);
    a.eq(cs.length, 7);
    a.eq(cs.map(c => hm(c.time)).join(","), "00:00,00:30,01:00,01:30,02:00,02:30,03:00");
    a.ok(cs.every((c, i) => i === 0 || c.time > cs[i - 1].time), "strictly ascending");
    // 01:30 BST bar absorbs 01:00 GMT (t < prev.time) and 01:30 GMT (equal time, different ts)
    a.eq(cs[3].ts, ts[3]); a.eq(cs[3].volume, 3); a.eq(cs[3].open, close[3]); a.eq(cs[3].close, close[5]);
    a.eq(cs[3].high, hi[5]); a.eq(cs[3].low, lo[5]);
    a.eq(cs[4].ts, ts[6]); a.eq(cs[5].ts, ts[7]); a.eq(cs[6].ts, ts[8]);
    a.eq(cs.reduce((s, c) => s + c.volume, 0), n, "no row's volume is lost");
  });
  t.test("final audit A3: today's D / W / M row without a close takes the quote's price when the quote is of that day (TSLA 1y D, 2026-11-24 21:00 New York)", a => {
    // TSLA-shaped 1d rows (09:30 New York stamps); the 11-24 row has open, high, low and volume, close null.
    const meta = { ...NY_META, regularMarketTime: 1795554000, regularMarketPrice: 417.78 };     // 11-24 16:00 New York
    const ts = [1795185000, 1795444200, 1795530600];
    const d = parseCandles(result(meta, ts, [400, 404, 410], [405, 412, 418], [398, 401, 409], [403, 410, null], [9e7, 8e7, 7e7]), "1d");
    a.eq(d.length, 3, "the day is kept");
    a.eq(d[2].time, "2026-11-24"); a.eq(d[2].close, 417.78); a.eq(d[2].open, 410); a.eq(d[2].volume, 7e7);
    a.eq(d[2].high, 418); a.eq(d[2].low, 409);
    // a price outside the row's range widens it (a bar holds its close)
    const w = parseCandles(result({ ...meta, regularMarketPrice: 420 }, ts, [400, 404, 410], [405, 412, 418], [398, 401, 409], [403, 410, null], [1, 1, 1]), "1d");
    a.eq(w[2].close, 420); a.eq(w[2].high, 420);
    // the quote of another day (a stale meta from the day before) gives that row nothing: dropped as before
    const old = parseCandles(result({ ...meta, regularMarketTime: 1795467600 }, ts, [400, 404, 410], [405, 412, 418], [398, 401, 409], [403, 410, null], [1, 1, 1]), "1d");
    a.eq(old.length, 2); a.eq(old[1].close, 410);
    // nor a meta without a price, nor a row with nothing but volume
    a.eq(parseCandles(result({ ...meta, regularMarketPrice: undefined }, ts, [400, 404, 410], [405, 412, 418], [398, 401, 409], [403, 410, null], [1, 1, 1]), "1d").length, 2);
    a.eq(parseCandles(result(meta, ts, [400, 404, null], [405, 412, null], [398, 401, null], [403, 410, null], [1, 1, 5]), "1d").length, 2);
    // an earlier day without a close is not given today's price
    const mid = parseCandles(result(meta, ts, [400, 404, 410], [405, 412, 418], [398, 401, 409], [403, null, 415], [1, 1, 1]), "1d");
    a.eq(mid.map(b => b.time).join(","), "2026-11-20,2026-11-24");
    // W: the week's period row without a close, then the trailing row of the quote's time without one either
    const wk = parseCandles(result(meta, [1794805200, 1795410000, 1795554000], [380, 404, 410], [402, 418, 418], [377, 401, 409], [403, null, null], [4e8, 1.5e8, 7e7]), "1wk");
    a.eq(wk.length, 2); a.eq(wk[1].time, "2026-11-23"); a.eq(wk[1].close, 417.78); a.eq(wk[1].open, 404);
    a.eq(wk[1].high, 418); a.eq(wk[1].low, 401);
    // M: the month's period row without a close, no trailing row
    const mo = parseCandles(result(meta, [1790827200, 1793505600], [330, 342], [351, 418], [325, 330], [344, null], [8e8, 6e8]), "1mo");
    a.eq(mo.length, 2); a.eq(mo[1].time, "2026-11-01"); a.eq(mo[1].close, 417.78);
    // an intraday answer is left alone (its rows are not the quote's day)
    a.eq(parseCandles(result(meta, [1795551300, 1795551600], [417, 417.5], [418, 418], [416, 417], [417.5, null], [1, 1]), "5m").length, 1);
  });
}
