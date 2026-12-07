/* Item 30: the alert rule cases as plain JSON data (no functions), so item 31's Python port of the
   evaluator can run exactly these: for each case start from normAlert(alert), then for each step
   m = measure(alert, step.inputs), {fire, patch, stale} = stepAlert(alert, m, {now: step.now, day:
   step.day, at: step.at, session: step.session}), check `fire` (and `stale` when the step names it) and every other field
   the step names on the alert after the patch. A step with "reload": true first round-trips the
   alert through JSON (a page reload reads it from the file). `at` (fix round 1) is the time of the
   data measured (a quote's fetched time): data not newer than the stored zone's (zoneAt, else
   stateAt) is skipped. `session` (fix round 2) is {day, base}: the session the data belongs to (its
   exchange-local day, the previous close its change is measured from). Every expected value is worked out by hand in the comments. Times are ms. */
const MIN = 60000;
const bars = (closes, start = "2026-01-01") => closes.map((c, i) => {
  const d = new Date(Date.parse(start + "T00:00:00Z") + i * 864e5).toISOString().slice(0, 10);
  return { time: d, open: c, high: c, low: c, close: c, volume: 1000 };
});
// 30 daily bars with highs 100..129 (lows 50..79), then today's bar (the last, live)
const HILO = Array.from({ length: 31 }, (_, i) => ({ time: new Date(Date.parse("2026-10-01T00:00:00Z") + i * 864e5).toISOString().slice(0, 10),
  open: 90, high: 100 + i, low: 50 + i, close: 90, volume: 1000 }));

export const ALERT_CASES = [
  { name: "price crosses above: fires once on the crossing (with its log), then is off; a reload does not fire it again",
    alert: { id: "a1", symbol: "BTC-USD", kind: "price", value: 63100, params: { dir: "above" }, repeat: "once", zone: "below" },
    steps: [
      { now: 1000, day: "2026-11-22", inputs: { price: 63050 }, fire: false, zone: "below", enabled: true, armed: true },
      { now: 31000, day: "2026-11-22", inputs: { price: 63112.4 }, fire: true, zone: "above", enabled: false, armed: false, lastFiredAt: 31000, fireCount: 1 },
      { now: 61000, day: "2026-11-22", inputs: { price: 63150 }, fire: false, enabled: false, lastFiredAt: 31000 },
      { reload: true, now: 91000, day: "2026-11-22", inputs: { price: 63020 }, fire: false, enabled: false, fireCount: 1 },
    ] },
  { name: "price crosses below: equality counts as crossed",
    alert: { id: "a2", symbol: "AAPL", kind: "price", value: 270, params: { dir: "below" }, repeat: "once", zone: "above" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 270.01 }, fire: false, zone: "above" },
      { now: 2000, day: "2026-11-20", inputs: { price: 270 }, fire: true, zone: "below", enabled: false },
    ] },
  { name: "already beyond when created: no firing until it has been on the other side",
    alert: { id: "a3", symbol: "SPY", kind: "price", value: 600, params: { dir: "above" }, repeat: "once", zone: "above" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 610 }, fire: false, zone: "above" },
      { now: 2000, day: "2026-11-20", inputs: { price: 620 }, fire: false, zone: "above" },
      { now: 3000, day: "2026-11-20", inputs: { price: 599 }, fire: false, zone: "below" },
      { now: 4000, day: "2026-11-20", inputs: { price: 601 }, fire: true, zone: "above", enabled: false },
    ] },
  { name: "fire immediately if already true: a first evaluation inside fires",
    alert: { id: "a4", symbol: "SPY", kind: "price", value: 600, params: { dir: "above" }, repeat: "once", immediate: true, zone: null },
    steps: [ { now: 1000, day: "2026-11-20", inputs: { price: 610 }, fire: true, zone: "above", enabled: false } ] },
  { name: "not immediate and never evaluated: the first evaluation only records the side",
    alert: { id: "a5", symbol: "SPY", kind: "price", value: 600, params: { dir: "above" }, repeat: "once", zone: null },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 610 }, fire: false, zone: "above", enabled: true },
      { now: 2000, day: "2026-11-20", inputs: {}, fire: false, zone: "above", note: "no price: nothing changes" },
    ] },
  { name: "every, cooldown 15 min: re-arms only once false again AND cooled",
    alert: { id: "a6", symbol: "ETH-USD", kind: "price", value: 3000, params: { dir: "above" }, repeat: "every", cooldownMin: 15, zone: "below" },
    steps: [
      { now: 0, day: "2026-11-22", inputs: { price: 3001 }, fire: true, zone: "above", armed: false, enabled: true },
      { now: 5 * MIN, day: "2026-11-22", inputs: { price: 2990 }, fire: false, zone: "below", armed: false, note: "false but not cooled (5 min < 15)" },
      { now: 6 * MIN, day: "2026-11-22", inputs: { price: 3010 }, fire: false, zone: "above", armed: false, note: "crossed while disarmed: no firing" },
      { now: 16 * MIN, day: "2026-11-22", inputs: { price: 3020 }, fire: false, zone: "above", armed: false, note: "cooled but still true: stays disarmed" },
      { now: 20 * MIN, day: "2026-11-22", inputs: { price: 2995 }, fire: false, zone: "below", armed: true, note: "false and cooled: re-armed" },
      { now: 21 * MIN, day: "2026-11-22", inputs: { price: 3005 }, fire: true, zone: "above", armed: false, fireCount: 2 },
    ] },
  { name: "daily: at most once a session; re-armed when the exchange-local day changes",
    alert: { id: "a7", symbol: "AAPL", kind: "price", value: 280, params: { dir: "above" }, repeat: "daily", zone: "below" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 281 }, fire: true, armed: false, firedDay: "2026-11-20", enabled: true },
      { now: 2000, day: "2026-11-20", inputs: { price: 279 }, fire: false, zone: "below", armed: false },
      { now: 3000, day: "2026-11-20", inputs: { price: 282 }, fire: false, zone: "above", armed: false, note: "the same session: no second firing" },
      { now: 4000, day: "2026-11-23", inputs: { price: 283 }, fire: false, zone: "above", armed: true, note: "next session: armed, but already above (not immediate)" },
      { now: 5000, day: "2026-11-23", inputs: { price: 279 }, fire: false, zone: "below", armed: true },
      { now: 6000, day: "2026-11-23", inputs: { price: 281 }, fire: true, armed: false, firedDay: "2026-11-23", fireCount: 2 },
    ] },
  { name: "daily with fire immediately: a session that opens already true fires",
    alert: { id: "a8", symbol: "AAPL", kind: "price", value: 280, params: { dir: "above" }, repeat: "daily", immediate: true, zone: "below" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 281 }, fire: true, firedDay: "2026-11-20" },
      { now: 2000, day: "2026-11-23", inputs: { price: 285 }, fire: true, firedDay: "2026-11-23", fireCount: 2 },
    ] },
  { name: "moving average either way (SMA 3, cooldown 0): every change of side fires",
    // closes 10, 10, 10 then the live price: SMA 3 = (10 + 10 + p) / 3; p = 13 -> 11 (above); p = 7 -> 9 (below)
    alert: { id: "a9", symbol: "QQQ", kind: "ma", params: { dir: "either", type: "sma", n: 3 }, repeat: "every", cooldownMin: 0, zone: null },
    steps: [
      { now: 1000, day: "2026-01-04", inputs: { price: 13, bars: bars([10, 10, 10, 13]) }, fire: false, zone: "above", note: "first: records the side" },
      { now: 2000, day: "2026-01-04", inputs: { price: 7, bars: bars([10, 10, 10, 7]) }, fire: true, zone: "below" },
      { now: 3000, day: "2026-01-04", inputs: { price: 13, bars: bars([10, 10, 10, 13]) }, fire: true, zone: "above", fireCount: 2 },
    ] },
  { name: "EMA 3 crossed above: [1, 2, 3, 4] -> 1, 1.5, 2.25, 3.125; price 4 > 3.125",
    alert: { id: "a10", symbol: "IWM", kind: "ma", params: { dir: "above", type: "ema", n: 3 }, repeat: "once", zone: "below" },
    steps: [ { now: 1000, day: "2026-01-04", inputs: { price: 4, bars: bars([1, 2, 3, 4]) }, fire: true, zone: "above", input: 4, ref: 3.125 } ] },
  { name: "RSI 2 above 70: closes 10, 11, 10, 12 -> Wilder averages 0.5 / 0.5 then 1.25 / 0.25 -> RSI 83.33",
    alert: { id: "a11", symbol: "MSFT", kind: "rsi", value: 70, params: { dir: "above", n: 2 }, repeat: "once", zone: "below" },
    steps: [
      { now: 1000, day: "2026-01-03", inputs: { price: 10, bars: bars([10, 11, 10]) }, fire: false, zone: "below", input: 50 },
      { now: 2000, day: "2026-01-04", inputs: { price: 12, bars: bars([10, 11, 10, 12]) }, fire: true, zone: "above", input: 83.33333333333333 },
    ] },
  { name: "RSI without enough closes: not measured, nothing changes",
    alert: { id: "a12", symbol: "MSFT", kind: "rsi", value: 30, params: { dir: "below", n: 14 }, repeat: "once", zone: "above" },
    steps: [ { now: 1000, day: "2026-01-03", inputs: { price: 10, bars: bars([10, 11, 10]) }, fire: false, zone: "above", ok: false } ] },
  { name: "new 52-week high: beyond the highest high before today (the prior 30 bars: 129)",
    alert: { id: "a13", symbol: "NVDA", kind: "hilo", params: { dir: "high" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-10-31", inputs: { price: 129, bars: HILO }, fire: false, zone: "out", ref: 129 },
      { now: 2000, day: "2026-10-31", inputs: { price: 129.5, bars: HILO }, fire: true, zone: "in", ref: 129 },
    ] },
  { name: "new 52-week low: below the lowest low before today (50)",
    alert: { id: "a14", symbol: "NVDA", kind: "hilo", params: { dir: "low" }, repeat: "once", zone: "out" },
    steps: [ { now: 1000, day: "2026-10-31", inputs: { price: 49.9, bars: HILO }, fire: true, zone: "in", ref: 50 } ] },
  { name: "day change up 3%: 2.5% is out, 3.2% fires",
    alert: { id: "a15", symbol: "TSLA", kind: "change", value: 3, params: { dir: "up" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { changePct: 2.5 }, fire: false, zone: "out" },
      { now: 2000, day: "2026-11-20", inputs: { changePct: 3.2 }, fire: true, zone: "in" },
    ] },
  { name: "day change either way 3%: -3.5% fires; down only: +4% is out",
    alert: { id: "a16", symbol: "TSLA", kind: "change", value: 3, params: { dir: "either" }, repeat: "once", zone: "out" },
    steps: [ { now: 1000, day: "2026-11-20", inputs: { changePct: -3.5 }, fire: true, zone: "in" } ] },
  { name: "day change down 3%: +4% is out, -3% fires (equality)",
    alert: { id: "a17", symbol: "TSLA", kind: "change", value: 3, params: { dir: "down" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { changePct: 4 }, fire: false, zone: "out" },
      { now: 2000, day: "2026-11-20", inputs: { changePct: -3 }, fire: true, zone: "in" },
    ] },
  { name: "volume 2x its average: 1.9 M of 1 M is out, 2.5 M fires",
    alert: { id: "a18", symbol: "AMD", kind: "volume", value: 2, params: { dir: "above" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { volume: 1900000, avgVolume: 1000000 }, fire: false, zone: "out" },
      { now: 2000, day: "2026-11-20", inputs: { volume: 2500000, avgVolume: 1000000 }, fire: true, zone: "in", ratio: 2.5 },
      { now: 3000, day: "2026-11-20", inputs: { volume: 2600000 }, fire: false, ok: false, note: "no average: not measured" },
    ] },
  { name: "within 0.5% of a drawn line at 100: 101 is out (1%), 100.4 fires (0.4%); a deleted line is not measured",
    alert: { id: "a19", symbol: "GC=F", kind: "line", value: 0.5, params: { dir: "near", drawing: "d3" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-20", inputs: { price: 101, line: 100 }, fire: false, zone: "out" },
      { now: 2000, day: "2026-11-20", inputs: { price: 100.4, line: 100 }, fire: true, zone: "in" },
    ] },
  { name: "a drawn line that is gone: not measured",
    alert: { id: "a20", symbol: "GC=F", kind: "line", value: 0.5, params: { dir: "near", drawing: "d9" }, repeat: "once", zone: "out" },
    steps: [ { now: 1000, day: "2026-11-20", inputs: { price: 100 }, fire: false, zone: "out", ok: false } ] },
  { name: "an alert that is off never fires",
    alert: { id: "a21", symbol: "SPY", kind: "price", value: 600, params: { dir: "above" }, repeat: "every", enabled: false, zone: "below" },
    steps: [ { now: 1000, day: "2026-11-20", inputs: { price: 610 }, fire: false, zone: "below", enabled: false } ] },
  // fix round 1: data never older than the stored zone (a tab taking over the evaluation with the
  // quotes it held while hidden)
  { name: "a takeover with an old quote: an older price on the other side is no crossing; newer data is",
    // created at 61,141 (zone below, measured on data of time 50 000) while the other tab held 61,400 from 10 000
    alert: { id: "a22", symbol: "BTC-USD", kind: "price", value: 61155, params: { dir: "above" }, repeat: "once", zone: "below", zoneAt: 50000, stateAt: 50500 },
    steps: [
      // 61,400 >= 61,155 would read "above" (a crossing), but its data (10 000) is older than the zone's (50 000): skipped
      { now: 60000, at: 10000, day: "2026-11-22", inputs: { price: 61400 }, fire: false, stale: true, zone: "below", zoneAt: 50000, enabled: true },
      // data of the zone's own time: skipped too (at <= zoneAt)
      { now: 61000, at: 50000, day: "2026-11-22", inputs: { price: 61400 }, fire: false, stale: true, zone: "below" },
      // the resumed poll: 61,141 < 61,155 is below, the same zone: nothing stored, zoneAt stays 50 000
      { now: 62000, at: 61900, day: "2026-11-22", inputs: { price: 61141 }, fire: false, stale: false, zone: "below", zoneAt: 50000 },
      // a real crossing on newer data: 61,160 >= 61,155 fires, the zone's time is that data's (91 900)
      { now: 92000, at: 91900, day: "2026-11-22", inputs: { price: 61160 }, fire: true, zone: "above", zoneAt: 91900, enabled: false },
    ] },
  { name: "every: the zone's data time moves with each change of zone; an older copy after it is skipped",
    alert: { id: "a23", symbol: "ETH-USD", kind: "price", value: 3000, params: { dir: "above" }, repeat: "every", cooldownMin: 0, zone: "below", zoneAt: 1000 },
    steps: [
      // 3,010 >= 3,000: fires (armed, from below), zoneAt 2 000
      { now: 2100, at: 2000, inputs: { price: 3010 }, fire: true, zone: "above", zoneAt: 2000, armed: false },
      // 2,990: false again, cooldown 0 passed: re-armed, below, zoneAt 3 000
      { now: 3100, at: 3000, inputs: { price: 2990 }, fire: false, zone: "below", zoneAt: 3000, armed: true },
      // a copy fetched at 2 500 (older than 3 000) at 3,020: skipped, no second firing from it
      { now: 3200, at: 2500, inputs: { price: 3020 }, fire: false, stale: true, zone: "below", zoneAt: 3000 },
      // the same price on data of 4 000: fires
      { now: 4100, at: 4000, inputs: { price: 3020 }, fire: true, zone: "above", zoneAt: 4000 },
    ] },
  { name: "an alert stored before zoneAt: its stateAt stands for the zone's time",
    // crosses below 60,878, zone above, stored at 500 000 (no zoneAt)
    alert: { id: "a24", symbol: "BTC-USD", kind: "price", value: 60878, params: { dir: "below" }, repeat: "once", zone: "above", stateAt: 500000 },
    steps: [
      // 60,865.07 <= 60,878 would be a crossing, but its data (350 000) predates the state (500 000): skipped
      { now: 600000, at: 350000, inputs: { price: 60865.07 }, fire: false, stale: true, zone: "above", enabled: true },
      // the same price on data of 600 500: fires
      { now: 601000, at: 600500, inputs: { price: 60865.07 }, fire: true, zone: "below", zoneAt: 600500, enabled: false },
    ] },
  { name: "fire immediately: no zone is stored, so the data held, of any time, is evaluated",
    alert: { id: "a25", symbol: "SPY", kind: "price", value: 600, params: { dir: "above" }, repeat: "once", immediate: true, zone: null, stateAt: 9000 },
    steps: [ { now: 9100, at: 1000, inputs: { price: 610 }, fire: true, zone: "above", zoneAt: 1000 } ] },
  // fix round 2: "every" re-arms when the condition was false AND the cooldown passed, in either order
  { name: "every: false during the cooldown and inside again at the first evaluation after it: that crossing fires",
    alert: { id: "a26", symbol: "AAPL", kind: "price", value: 340, params: { dir: "below" }, repeat: "every", cooldownMin: 15, zone: "above" },
    steps: [
      { now: 0, day: "2026-11-23", inputs: { price: 339.9 }, fire: true, zone: "below", armed: false },
      { now: 5 * MIN, day: "2026-11-23", inputs: { price: 341 }, fire: false, zone: "above", armed: false, note: "false, not cooled (5 min < 15)" },
      { now: 14.5 * MIN, day: "2026-11-23", inputs: { price: 342 }, fire: false, zone: "above", armed: false },
      // the laptop slept; the first price of the next morning is below: from 342 (above) to 333, cooled long ago
      { now: 16 * 60 * MIN, day: "2026-11-24", inputs: { price: 333 }, fire: true, zone: "below", armed: false, fireCount: 2 },
      { now: 16 * 60 * MIN + 1000, day: "2026-11-24", inputs: { price: 331 }, fire: false, zone: "below", armed: false, note: "still below: once" },
    ] },
  // fix round 2: what restarts with each session (day change, volume, the highs before today)
  { name: "day change either way 3%, once per session: a gap open beyond it the other way fires; Monday's zone says nothing about Tuesday",
    alert: { id: "a27", symbol: "NVDA", kind: "change", value: 3, params: { dir: "either" }, repeat: "daily", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-23", session: { day: "2026-11-23", base: 100 }, inputs: { changePct: 2 }, fire: false, zone: "out" },
      { now: 2000, day: "2026-11-23", session: { day: "2026-11-23", base: 100 }, inputs: { changePct: 3.5 }, fire: true, zone: "in", zoneDay: "2026-11-23", zoneBase: 100 },
      { now: 3000, day: "2026-11-23", session: { day: "2026-11-23", base: 100 }, inputs: { changePct: 4 }, fire: false, zone: "in" },
      // Tuesday opens -5% from Monday's close 104: |−5| >= 3, a new session: fires (it was silent: in to in)
      { now: 4000, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: -5 }, fire: true, zone: "in", zoneDay: "2026-11-24", zoneBase: 104, fireCount: 2 },
      { now: 5000, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: -6 }, fire: false, armed: false, note: "the same session: once" },
    ] },
  { name: "day change, every with no cooldown: once per stay beyond it in a session, not at each evaluation of the new session",
    alert: { id: "a28", symbol: "NVDA", kind: "change", value: 3, params: { dir: "up" }, repeat: "every", cooldownMin: 0, zone: "in", zoneDay: "2026-11-23", zoneBase: 100, armed: false, lastFiredAt: 500 },
    steps: [
      { now: 4000, at: 3900, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 3.2 }, fire: true, zoneAt: 3900, zoneDay: "2026-11-24", armed: false },
      { now: 5000, at: 4900, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 3.3 }, fire: false, armed: false, zoneAt: 3900 },
    ] },
  { name: "day change, every with a day's cooldown: a new session that opens beyond it while it cools down does not fire when the cooldown ends",
    alert: { id: "a36", symbol: "NVDA", kind: "change", value: 3, params: { dir: "up" }, repeat: "every", cooldownMin: 1440, zone: "in", zoneDay: "2026-11-23", zoneBase: 100, armed: false, lastFiredAt: 0 },
    steps: [
      { now: 1100 * MIN, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 3.2 }, fire: false, armed: false, zone: "in", zoneDay: "2026-11-24", zoneBase: 104 },
      { now: 1441 * MIN, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 3.3 }, fire: false, armed: false, note: "in all this session: no crossing when it cooled" },
      { now: 1450 * MIN, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 2.9 }, fire: false, armed: true, zone: "out" },
      { now: 1460 * MIN, day: "2026-11-24", session: { day: "2026-11-24", base: 104 }, inputs: { changePct: 3 }, fire: true },
    ] },
  { name: "a futures session crosses midnight with the same previous close: not a new session; the 18:00 one is",
    alert: { id: "a29", symbol: "CL=F", kind: "change", value: 3, params: { dir: "up" }, repeat: "daily", zone: "out" },
    steps: [
      { now: 1000, day: "2026-11-23", session: { day: "2026-11-23", base: 60 }, inputs: { changePct: 3.5 }, fire: true, zone: "in" },
      // past midnight: the day moved on (daily re-arms), the previous close did not: still the same move
      { now: 2000, day: "2026-11-24", session: { day: "2026-11-24", base: 60 }, inputs: { changePct: 3.6 }, fire: false, armed: true, zone: "in", zoneDay: "2026-11-23" },
      // 18:00: measured from 62.2 now, and already +3.2%
      { now: 3000, day: "2026-11-24", session: { day: "2026-11-24", base: 62.2 }, inputs: { changePct: 3.2 }, fire: true, zoneDay: "2026-11-24", zoneBase: 62.2 },
    ] },
  { name: "a crypto's midnight: while Yahoo's change is still the old day's nothing fires; the new day starts at its own close",
    alert: { id: "a30", symbol: "BTC-USD", kind: "change", value: 3, params: { dir: "up" }, repeat: "daily", zone: "in", zoneDay: "2026-11-23", zoneBase: 61000, armed: false, firedDay: "2026-11-23", lastFiredAt: 500 },
    steps: [
      { now: 1000, day: "2026-11-24", session: { day: "2026-11-24", base: 61000 }, inputs: { changePct: 4 }, fire: false, armed: true, zone: "in", note: "still the old day's +4%" },
      { now: 2000, day: "2026-11-24", session: { day: "2026-11-24", base: 63440 }, inputs: { changePct: 0.1 }, fire: false, zone: "out" },
      { now: 3000, day: "2026-11-24", session: { day: "2026-11-24", base: 63440 }, inputs: { changePct: 3.1 }, fire: true, zone: "in" },
    ] },
  { name: "volume 2x: a stock's volume beyond it in another session fires (the page was closed); a rolling 24 h volume (no session) never restarts",
    alert: { id: "a31", symbol: "AMD", kind: "volume", value: 2, params: { dir: "above" }, repeat: "daily", zone: "in", zoneDay: "2026-11-23", zoneBase: 200, armed: true },
    steps: [
      { now: 1000, day: "2026-11-24", session: null, inputs: { volume: 2500000, avgVolume: 1000000 }, fire: false, zone: "in" },
      { now: 2000, day: "2026-11-24", session: { day: "2026-11-24", base: 210 }, inputs: { volume: 2500000, avgVolume: 1000000 }, fire: true, zoneDay: "2026-11-24" },
    ] },
  { name: "an alert stored before its session was: the first evaluation learns it (no firing), the next session is a new one",
    alert: { id: "a32", symbol: "TSLA", kind: "change", value: 3, params: { dir: "up" }, repeat: "once", zone: "in" },
    steps: [
      { now: 1000, day: "2026-11-24", session: { day: "2026-11-24", base: 300 }, inputs: { changePct: 4 }, fire: false, zone: "in", zoneDay: "2026-11-24", zoneBase: 300 },
      { now: 2000, day: "2026-11-25", session: { day: "2026-11-25", base: 312 }, inputs: { changePct: 3.1 }, fire: true, enabled: false },
    ] },
  { name: "a price level has no session: a new day never fires it again",
    alert: { id: "a33", symbol: "AAPL", kind: "price", value: 280, params: { dir: "above" }, repeat: "daily", zone: "above", zoneDay: "2026-11-23", zoneBase: 270 },
    steps: [ { now: 1000, day: "2026-11-24", session: { day: "2026-11-24", base: 282 }, inputs: { price: 285 }, fire: false, zone: "above" } ] },
  { name: "new 52-week high on 32-bit bars: at the old high (360.83 = 360.8299865722656 as a float) is not beyond it, a cent more is",
    alert: { id: "a34", symbol: "AAPL", kind: "hilo", params: { dir: "high" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-10-31", inputs: { price: 360.83, bars: HILO.map(b => ({ ...b, high: 360.8299865722656 })) }, fire: false, zone: "out" },
      { now: 2000, day: "2026-10-31", inputs: { price: 360.84, bars: HILO.map(b => ({ ...b, high: 360.8299865722656 })) }, fire: true, zone: "in" },
    ] },
  { name: "new 52-week low on 32-bit bars: 50.0699 against 50.06990051 (the same price as a float) is at it, 50.06 below it",
    alert: { id: "a35", symbol: "AAPL", kind: "hilo", params: { dir: "low" }, repeat: "once", zone: "out" },
    steps: [
      { now: 1000, day: "2026-10-31", inputs: { price: 50.0699, bars: HILO.map(b => ({ ...b, low: 50.06990051269531 })) }, fire: false, zone: "out" },
      { now: 2000, day: "2026-10-31", inputs: { price: 50.06, bars: HILO.map(b => ({ ...b, low: 50.06990051269531 })) }, fire: true, zone: "in" },
    ] },
  // item 33: reminders (kind "date"): inputs.today / inputs.minute are the computer's own day and minute of the day (480 = 8:00 AM)
  { name: "a reminder fires once from 8:00 AM of its day; a reload and the days after it do not fire it again",
    alert: { id: "a37", symbol: "CRM", kind: "date", params: { day: "2026-12-01", event: "earnings", eventDay: "2026-12-02" }, repeat: "once" },
    steps: [
      { now: 1000, day: "2026-11-30", inputs: { today: "2026-11-30", minute: 1439 }, fire: false, zone: "out", enabled: true },
      { now: 2000, day: "2026-12-01", inputs: { today: "2026-12-01", minute: 479 }, fire: false, zone: "out", note: "7:59 AM" },
      { now: 3000, day: "2026-12-01", inputs: { today: "2026-12-01", minute: 480 }, fire: true, zone: "in", enabled: false, armed: false, lastFiredAt: 3000, fireCount: 1 },
      { reload: true, now: 4000, day: "2026-12-01", inputs: { today: "2026-12-01", minute: 481 }, fire: false, enabled: false, fireCount: 1 },
      { now: 5000, day: "2026-12-02", inputs: { today: "2026-12-02", minute: 0 }, fire: false, fireCount: 1 },
    ] },
  { name: "a reminder whose time passed while ChartDesk was closed fires at the next start (never evaluated before, or last seen before its day)",
    alert: { id: "a38", symbol: "KO", kind: "date", params: { day: "2026-11-30" }, repeat: "once", zone: null },
    steps: [ { now: 1000, day: "2026-12-03", inputs: { today: "2026-12-03", minute: 10 }, fire: true, zone: "in", enabled: false } ] },
  { name: "a reminder that can repeat only once whatever its file says; without a day it is not measured",
    alert: { id: "a39", symbol: "KO", kind: "date", params: { day: "2026-02-30" }, repeat: "every" },
    steps: [ { now: 1000, day: "2026-12-03", inputs: { today: "2026-12-03", minute: 600 }, fire: false, ok: false, enabled: true } ] },
];
