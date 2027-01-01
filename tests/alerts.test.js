/* Item 30: price and indicator alerts (js/alerts-model.js), pure: the rule table, normalising and
   checking, the measurements and the crossing semantics (the JSON cases of tests/alert-cases.js,
   which item 31's Python port runs too), the words, the chart's alert lines (chart.js on the fake
   library) and the per-alert merge of item 10's document (userdata.js). Expected values are worked
   out by hand. */
import { ALERT_RULES, KIND_IDS, ALERT_SYMBOL_RE, ALERT_LOG_MAX, ALERT_MAX, normAlert, cleanAlertList, cleanAlertLog, appendLog, newAlertId,
         alertErrors, dayKeyOf, liveBars, lastMa, lastRsi, prior52, linePriceAt, measure, stepAlert, armedState, targetZones,
         bidirectional, condText, firedText, statusOf, alertLines, quickAlert, distancePct, logEntry, alertSymbols, dailySymbols,
         historyDue, HISTORY_MIN_MS, HISTORY_MAX_MS, REPEATS, BELL, nowWords, zoneTime, staleInput, createHistoryQueue,
         sessionRestarted, pickSource, SPARK_BAR_S, CHART_LEAD_MS, STATE_FIELDS, logKey, joinState,
         CHECKER, coverStep, heartbeatStep, knownChecker } from "../js/alerts-model.js";
import { createRequester, abortError, isAbortError } from "../js/requests.js";
import { ALERT_CASES } from "./alert-cases.js";
import { SYMBOL_RE, normalizeDoc, defaultDoc, reconcile, unitsOf, contentHash, sameContent, adoptAlerts, ID_LIST_SECTIONS, DEVICE_KEYS } from "../js/userdata.js";
import { storeQuotes, heldQuote, clearQuotes, noteQuoteError, quoteOut, quotesFailed, quotesDownAt } from "../js/quote-store.js";
import { createChartView, alertLineOptions, levelLineOptions, posLineOptions } from "../js/chart.js";
import { fakeLwc, frames, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";
import { EMPTY_STATES } from "../js/empty-state.js";
import { contrast } from "../js/color.js";
import { PREF_DEFAULTS } from "../js/prefs.js";

const clone = v => JSON.parse(JSON.stringify(v));
const MIN = 60000;

export default function(t){
  t.test("item 30: the rule table is plain JSON data, every kind complete; the symbol rule is the server's", a => {
    a.eq(JSON.stringify(JSON.parse(JSON.stringify(ALERT_RULES))), JSON.stringify(ALERT_RULES), "round-trips through JSON (item 31 reads it)");
    a.eq(KIND_IDS.join(), "price,change,ma,rsi,hilo,volume,line,date", "the plan's seven kinds and item 33's reminder");
    for(const k of KIND_IDS){
      const r = ALERT_RULES.kinds[k];
      a.ok(typeof r.label === "string" && r.label, k + " label");
      a.ok(Array.isArray(r.needs) && r.needs.includes("quote") || k === "rsi" || k === "date", k + " needs");
      a.ok(["cross", "band", "beyond", "ratio", "near", "date"].includes(r.test), k + " test");
      a.ok(Array.isArray(r.dirs) && r.dirs.length, k + " dirs");
    }
    a.eq(ALERT_RULES.repeats.join(), "once,daily,every");
    a.eq(REPEATS.map(r => r.id).join(), ALERT_RULES.repeats.join(), "the dialog's choices are the table's");
    a.eq(ALERT_SYMBOL_RE.source, SYMBOL_RE.source, "= userdata.js SYMBOL_RE (the server's /api rule)");
    a.eq(targetZones("price", "below").join(), "below"); a.eq(targetZones("ma", "either").join(), "above,below");
    a.eq(targetZones("hilo", "low").join(), "in"); a.eq(targetZones("nope", "x").length, 0);
    a.ok(bidirectional(normAlert({ kind: "ma", params: { dir: "either" } }))); a.ok(!bidirectional(normAlert({ kind: "change", params: { dir: "either" } })), "a band is not a crossing");
  });

  t.test("item 31: taking turns with the background checker: when the evaluating tab may evaluate, when it says it is watching", a => {
    const T = 1_800_000_000_000, { heartbeatMs: HB, gapMs: GAP, freshMs: FRESH, knownMs: KNOWN } = CHECKER;
    a.ok(GAP + 10000 < FRESH, "a heartbeat that waited for the folder's lock (10 s at most) is never taken for a recent one");
    a.ok(Math.ceil(HB / 60000) * 60000 * 2 < FRESH, "a hidden tab slowed to one timer a minute can miss one beat and still be recent");
    const c = (o = {}) => ({ ack: null, pricesAck: null, failedAt: null, sentAt: null, pending: null, ...o });
    // never told the checker: send one and read the data folder first, for either scope
    a.eq(coverStep(c(), "prices", T), "renew"); a.eq(coverStep(c(), "clock", T), "renew");
    a.eq(coverStep(c({ pending: {} }), "prices", T), "wait", "one under way: it evaluates when that is done");
    // a recent heartbeat that said prices covers both; one that did not (Manual) covers the reminders only
    a.eq(coverStep(c({ ack: T - GAP, pricesAck: T - GAP }), "prices", T), "go");
    a.eq(coverStep(c({ ack: T - GAP - 1, pricesAck: T - GAP - 1 }), "prices", T), "renew", "frozen or asleep past gapMs");
    a.eq(coverStep(c({ ack: T - 1000, pricesAck: T - GAP - 1 }), "clock", T), "go");
    a.eq(coverStep(c({ ack: T - 1000, pricesAck: T - GAP - 1 }), "prices", T), "renew");
    a.eq(coverStep(c({ ack: T + 5000, pricesAck: T + 5000 }), "prices", T), "renew", "a time ahead of the clock (set back): long ago");
    // the folder could not store one: that covers nothing (each evaluation reads the folder first)
    a.eq(coverStep(c({ failedAt: T - 1000 }), "prices", T), "renew"); a.eq(coverStep(c({ ack: T - GAP - 1, failedAt: T - 1 }), "clock", T), "renew");
    // the 15 s check: nothing before heartbeatMs, a plain one while the last stored is recent, else renew
    a.eq(heartbeatStep(c({ sentAt: T - HB + 1, ack: T - 1000, pricesAck: T - 1000 }), true, T), null);
    a.eq(heartbeatStep(c({ sentAt: T - HB, ack: T - HB, pricesAck: T - HB }), true, T), "plain");
    a.eq(heartbeatStep(c({ sentAt: T - HB, ack: T - HB, pricesAck: T - GAP - 1 }), true, T), "renew", "a prices heartbeat after a gap: read the folder");
    a.eq(heartbeatStep(c({ sentAt: T - HB, ack: T - HB, pricesAck: T - GAP - 1 }), false, T), "plain", "Manual: the reminders' heartbeat");
    a.eq(heartbeatStep(c({ sentAt: T - HB, ack: T - GAP - 1, failedAt: T - 1000 }), true, T), "renew", "after a failure the next one that is stored reads the folder");
    a.eq(heartbeatStep(c({ pending: {} }), true, T), null);
    // the checker the Alerts tab names: one that ran within knownMs
    a.eq(knownChecker({ lastRun: T - KNOWN }, T)?.lastRun, T - KNOWN); a.eq(knownChecker({ lastRun: T - KNOWN - 1 }, T), null);
    a.eq(knownChecker(null, T), null); a.eq(knownChecker({ lastRun: "x" }, T), null);
  });

  t.test("item 31: the browser's next save merges what the background checker wrote (state fields and a history entry only) without a conflict, and keeps its own change", a => {
    const base = normalizeDoc({ ...defaultDoc(), alerts: [normAlert({ id: "a1", symbol: "BTC-USD", kind: "price", value: 61000, params: { dir: "above" },
                                                                        zone: "below", zoneAt: 1000, createdAt: 1, stateAt: 1000 })], alertLog: [] });
    // the checker (scripts/chartdesk_alert_check.py): stepAlert on its own fetch, the patch and the history entry
    const server = clone(base), al = normAlert(server.alerts[0]), m = measure(al, { price: 61200 });
    const r = stepAlert(al, m, { now: 5000, day: "2026-11-23", at: 5000 });
    a.eq(r.fire, true);
    Object.assign(server.alerts[0], r.patch);
    server.alertLog = appendLog([], [logEntry({ ...al, ...r.patch }, m, firedText(al, m), 5000)]); server.updatedAt = "2026-11-23T15:00:05.000Z";
    // the browser meanwhile: an unsent change of its own (a symbol added)
    const local = clone(base); local.watchlists[0].sections[0].symbols.push("AMD");
    const res = reconcile({ local: normalizeDoc(local), server: normalizeDoc(server), base: unitsOf(base) });
    a.eq(res.conflicts.length, 0, "no conflict"); a.eq(res.action, "upload");
    a.eq(JSON.stringify([res.doc.alerts[0].enabled, res.doc.alerts[0].zone, res.doc.alerts[0].lastFiredAt, res.doc.alertLog.length]), JSON.stringify([false, "above", 5000, 1]));
    a.ok(res.doc.watchlists[0].sections[0].symbols.includes("AMD"), "its own change kept");
    // and the alert as merged does not fire again on the browser's next quote
    const again = stepAlert(normAlert(res.doc.alerts[0]), measure(normAlert(res.doc.alerts[0]), { price: 61300 }), { now: 6000, at: 6000 });
    a.eq(again.fire, false);
  });

  t.test("item 30: the JSON cases (crossing only, once / daily / every, cooldown, fire immediately, each kind; a reload never re-fires)", a => {
    a.ok(ALERT_CASES.length >= 20, "the case list");
    for(const c of ALERT_CASES){
      let al = normAlert(clone(c.alert));
      c.steps.forEach((s, i) => {
        if(s.reload) al = normAlert(JSON.parse(JSON.stringify(al)));
        const m = measure(al, s.inputs);
        const { fire, patch, stale } = stepAlert(al, m, { now: s.now, day: s.day, at: s.at, session: s.session });
        const where = `${c.name} [step ${i + 1}]`;
        a.eq(fire, s.fire, where + " fire");
        if("stale" in s) a.eq(!!stale, s.stale, where + " stale");
        if(stale) a.eq(patch, null, where + ": stale data changes nothing");
        al = normAlert({ ...al, ...(patch || {}) });
        for(const k of ["zone", "zoneAt", "zoneDay", "zoneBase", "armed", "enabled", "lastFiredAt", "fireCount", "firedDay"]) if(k in s) a.eq(al[k], s[k], `${where} ${k}`);
        if("ok" in s) a.eq(m.ok, s.ok, where + " ok");
        for(const k of ["input", "ref", "ratio"]) if(k in s) a.near(m[k], s[k], 1e-9, `${where} ${k}`);
      });
    }
  });

  t.test("item 30: normAlert fills and clamps; the document's list: unique ids, canonical order; the log keeps 200", a => {
    const n = normAlert({ symbol: " btc-usd ", kind: "ma", params: { dir: "sideways", n: "300.4", type: "wma" }, cooldownMin: 5000, note: "x".repeat(300), extra: 1 });
    a.eq(n.symbol, "BTC-USD"); a.eq(n.params.dir, "above", "an unknown direction: the kind's first");
    a.eq(n.params.n, 200, "clamped to the spec max (was 300, which alertErrors then refused)"); a.eq(n.params.type, "sma");
    a.eq(n.cooldownMin, 1440); a.eq(n.note.length, 200); a.eq(n.extra, 1, "unknown fields kept");
    a.eq(n.repeat, "once"); a.eq(n.enabled, true); a.eq(n.armed, true); a.eq(n.zone, null); a.eq(n.value, null, "a moving average has no value");
    a.eq(normAlert({ kind: "rsi" }).value, 70); a.eq(normAlert({ kind: "rsi" }).params.n, 14); a.eq(normAlert({ kind: "volume" }).value, 2);
    a.eq(normAlert({ kind: "bogus" }).kind, "price");
    const l = cleanAlertList([{ id: "b", createdAt: 5 }, "junk", { createdAt: 1 }, { id: "b", createdAt: 2 }, { id: "a", createdAt: 5 }]);
    a.eq(l.map(x => x.id + "@" + x.createdAt).join(), "a1@1,a2@2,a@5,b@5", "ids made unique (a1, a2), ordered by createdAt then id");
    a.eq(JSON.stringify(cleanAlertList(l)), JSON.stringify(l), "idempotent");
    const log = Array.from({ length: 205 }, (_, i) => ({ at: i }));
    a.eq(cleanAlertLog(log).length, ALERT_LOG_MAX); a.eq(cleanAlertLog(log)[0].at, 5, "the oldest go");
    const l2 = appendLog(log.slice(0, 199), [{ at: 1000 }, { at: 1001 }]);
    a.eq(l2.length, 200); a.eq(l2[199].at, 1001); a.eq(l2[0].at, 1);
    // the cap cannot be bypassed by import: over ALERT_MAX, the newest by (createdAt, id) are kept
    const many = cleanAlertList(Array.from({ length: ALERT_MAX + 5 }, (_, i) => ({ id: "x" + i, createdAt: i })));
    a.eq(many.length, ALERT_MAX); a.eq(many[0].createdAt, 5, "the five oldest go"); a.eq(many[many.length - 1].createdAt, ALERT_MAX + 4);
    a.eq(normAlert({ kind: "rsi", value: 150, params: { n: 999 } }).value, 99, "value clamped to spec max");
    a.eq(normAlert({ kind: "rsi", value: -5, params: { n: 1 } }).value, 1, "value clamped to spec min");
    a.eq(normAlert({ kind: "rsi", params: { n: 1 } }).params.n, 2, "param clamped to spec min");
    a.eq(lastMa([{ close: 1 }], "sma", 0), null); a.eq(lastMa([{ close: 1 }], "sma", -3), null); a.eq(lastRsi([{ close: 1 }], 0), null);
    const flatBars = Array.from({ length: 20 }, () => ({ close: 10 }));
    a.eq(lastRsi(flatBars, 14), null, "a flat series has no RSI (was 100)");
    a.eq(measure(normAlert({ symbol: "AAPL", kind: "rsi", value: 70 }), { bars: flatBars }).ok, false, "an RSI alert on a flat series does not fire");
    const id = newAlertId(["x"], 1794600000000, () => 0.5);
    a.ok(/^al[0-9a-z]+$/.test(id), id);
    a.ok(newAlertId([id], 1794600000000, () => 0.5) !== id, "never one taken");
  });

  t.test("item 30: alertErrors: symbol, ratio, level, ranges, the drawn line, cooldown, note", a => {
    const ok = { symbol: "AAPL", kind: "price", value: 280, params: { dir: "above" }, repeat: "once", cooldownMin: 15, note: "" };
    a.eq(Object.keys(alertErrors(ok)).length, 0);
    a.ok(alertErrors({ ...ok, symbol: "" }).symbol); a.ok(/ratio/.test(alertErrors({ ...ok, symbol: "AAPL/SPY" }).symbol));
    a.ok(alertErrors({ ...ok, symbol: "A B" }).symbol);
    a.ok(alertErrors({ ...ok, value: 0 }).value, "a level above 0"); a.ok(alertErrors({ ...ok, value: "abc" }).value);
    a.eq(Object.keys(alertErrors({ ...ok, value: "280.5" })).length, 0, "numeric text");
    a.ok(alertErrors({ ...ok, params: { dir: "up" } }).dir, "price has above / below only");
    a.ok(alertErrors({ symbol: "AAPL", kind: "change", value: 0, params: { dir: "up" }, repeat: "once" }).value, "at least 0.1%");
    a.ok(alertErrors({ symbol: "AAPL", kind: "ma", params: { dir: "above", type: "sma", n: 201 }, repeat: "once" }).n, "SMA up to 200");
    a.ok(alertErrors({ symbol: "AAPL", kind: "ma", params: { dir: "above", type: "sma", n: 2.5 }, repeat: "once" }).n, "whole days");
    a.ok(alertErrors({ symbol: "AAPL", kind: "rsi", value: 100, params: { dir: "above", n: 14 }, repeat: "once" }).value, "RSI 1..99");
    const line = { symbol: "AAPL", kind: "line", value: 0.5, params: { dir: "near", drawing: "d2" }, repeat: "once" };
    a.ok(/no longer/.test(alertErrors(line, { drawings: [{ id: "d1", type: "hline" }] }).drawing));
    a.eq(Object.keys(alertErrors(line, { drawings: [{ id: "d2", type: "trend" }] })).length, 0);
    a.ok(/Draw a line/.test(alertErrors({ ...line, params: { dir: "near", drawing: null } }).drawing));
    a.ok(alertErrors({ ...ok, repeat: "every", cooldownMin: -1 }).cooldownMin); a.ok(alertErrors({ ...ok, repeat: "every", cooldownMin: 1.5 }).cooldownMin);
    a.eq(Object.keys(alertErrors({ ...ok, repeat: "once", cooldownMin: -1 })).length, 0, "the cooldown matters only for every");
    a.ok(alertErrors({ ...ok, note: "x".repeat(201) }).note);
  });

  t.test("item 30: the inputs: exchange-local day, today's live bar, SMA / EMA / RSI at the last bar, the prior 52 weeks, a drawn line now", a => {
    // 2026-11-20 21:00 UTC is 16:00 in New York (EST, -5 h): still the 20th there; 2026-11-21 02:00 UTC is the 20th too
    a.eq(dayKeyOf(1795208400, -5 * 3600), "2026-11-20"); a.eq(dayKeyOf(1795226400, -5 * 3600), "2026-11-20"); a.eq(dayKeyOf(1795226400, 0), "2026-11-21");
    a.eq(dayKeyOf(null), null);
    const b = [{ time: "2026-11-19", open: 9, high: 11, low: 8, close: 10, volume: 5 }, { time: "2026-11-20", open: 10, high: 12, low: 9, close: 11, volume: 6 }];
    const same = liveBars(b, { price: 13, day: "2026-11-20", high: 12.5, low: 9.5, volume: 9 });
    a.eq(same.length, 2); a.eq(same[1].close, 13); a.eq(same[1].high, 13, "widened by the live price"); a.eq(same[1].low, 9); a.eq(same[1].volume, 9);
    a.eq(b[1].close, 11, "the held bars are not changed");
    const next = liveBars(b, { price: 12, day: "2026-11-21", open: 11.5 });
    a.eq(next.length, 3); a.eq(next[2].time, "2026-11-21"); a.eq(next[2].open, 11.5); a.eq(next[2].close, 12);
    a.eq(liveBars(b, null).length, 2);
    const cs = [1, 2, 3, 4].map((c, i) => ({ time: "2026-01-0" + (i + 1), close: c }));
    a.near(lastMa(cs, "sma", 3), 3); a.near(lastMa(cs, "ema", 3), 3.125); a.eq(lastMa(cs, "sma", 5), null, "too few closes");
    a.near(lastRsi([10, 11, 10, 12].map((c, i) => ({ time: "2026-01-0" + (i + 1), close: c })), 2), 83.33333333333333);
    a.eq(lastRsi(cs, 14), null);
    // 400 daily bars: only the last 52 weeks (364 days) before the last bar count
    const many = Array.from({ length: 400 }, (_, i) => ({ time: new Date(Date.parse("2025-01-01T00:00:00Z") + i * 864e5).toISOString().slice(0, 10),
                                                          high: i < 30 ? 1000 : 100 + (i % 7), low: i < 30 ? 1 : 50 + (i % 5), close: 90 }));
    const p = prior52(many);
    a.eq(p.high, 106, "the 1000 highs of a year and more ago are left out"); a.eq(p.low, 50); a.eq(p.bars, 364);
    a.eq(prior52(many.slice(0, 15)), null, "too short");
    a.eq(linePriceAt({ type: "hline", price: 342.1 }, 0), 342.1);
    const tr = { type: "trend", t1: 1000, p1: 100, t2: 2000, p2: 110 };
    a.eq(linePriceAt(tr, 1500), 105); a.eq(linePriceAt(tr, 3000), 120, "extended beyond its second anchor"); a.eq(linePriceAt({ type: "x" }, 1), null);
  });

  t.test("item 30: armedState, the words, the status, the chart's lines, a quick alert, the distance, the log entry, the symbols polled", a => {
    const al = normAlert({ id: "a1", symbol: "BTC-USD", kind: "price", value: 63100, params: { dir: "above" } });
    const m = measure(al, { price: 63000 });
    a.eq(JSON.stringify(armedState(al, m, 5)), JSON.stringify({ enabled: true, armed: true, zone: "below", zoneAt: null, zoneDay: null, zoneBase: null, firedDay: null, stateAt: 5 }));
    a.eq(armedState({ ...al, immediate: true }, m, 5).zone, null, "immediate: no zone, so a first evaluation inside fires");
    a.eq(armedState(al, { ok: false }, 5).zone, null);
    // fix round 1: the starting zone carries the time of the data it was measured on
    a.eq(armedState(al, m, 5, 3).zoneAt, 3, "zoneAt = the measured quote's time");
    a.eq(armedState({ ...al, immediate: true }, m, 5, 3).zoneAt, null, "no zone, no zone time");
    a.eq(armedState(al, { ok: false }, 5, 3).zoneAt, null);
    // fix round 2: a kind that restarts each session starts with the session it was measured in; a level has none
    const ch = normAlert({ ...al, kind: "change", value: 3, params: { dir: "up" } }), ses = { day: "2026-11-23", base: 100 };
    const st = armedState(ch, measure(ch, { changePct: 4 }), 5, 3, ses);
    a.eq(JSON.stringify([st.zone, st.zoneDay, st.zoneBase]), JSON.stringify(["in", "2026-11-23", 100]));
    a.eq(armedState(al, m, 5, 3, ses).zoneDay, null); a.eq(armedState({ ...ch, immediate: true }, measure(ch, { changePct: 4 }), 5, 3, ses).zoneDay, null);
    const at = (day, base) => sessionRestarted(normAlert({ ...ch, zone: "in", zoneDay: "2026-11-23", zoneBase: 100 }), { day, base });
    a.ok(at("2026-11-24", 104)); a.ok(!at("2026-11-24", 100.00005), "the same previous close (a float apart): the same session"); a.ok(!at("2026-11-23", 104), "the same day: not a new session");
    a.ok(!at("2026-11-20", 99), "older data"); a.ok(at("2026-11-24", null), "no previous close known: the day decides");
    a.ok(!sessionRestarted(normAlert({ ...ch, zone: "in" }), ses), "its session is not known yet"); a.ok(!sessionRestarted(normAlert({ ...ch, zone: "in", zoneDay: "2026-11-20" }), null));
    a.eq(Object.entries(ALERT_RULES.kinds).filter(([, r]) => r.session).map(([k]) => k).join(), "change,hilo,volume");
    a.eq(zoneTime(normAlert({ ...al, zone: "below", zoneAt: 7, stateAt: 9 })), 7); a.eq(zoneTime(normAlert({ ...al, zone: "below", stateAt: 9 })), 9, "an older alert: stateAt");
    a.eq(zoneTime(normAlert({ ...al, zone: null, zoneAt: 7 })), null, "no zone: nothing to compare with");
    a.ok(staleInput(normAlert({ ...al, zone: "below", zoneAt: 7 }), 7) && !staleInput(normAlert({ ...al, zone: "below", zoneAt: 7 }), 8));
    a.ok(!staleInput(normAlert({ ...al, zone: "below", zoneAt: 7 }), null), "data of unknown time: evaluated");
    a.eq(condText(al, { prec: 2 }), "Crosses above 63,100.00");
    a.eq(firedText(al, measure(al, { price: 63112.4 }), { prec: 2 }), "BTC-USD crossed above 63,100.00 (63,112.40)");
    a.eq(condText(normAlert({ kind: "change", value: 3, params: { dir: "either" } })), "Day change beyond ±3%");
    a.eq(condText(normAlert({ kind: "ma", params: { dir: "below", type: "ema", n: 21 } })), "Crosses below EMA 21 (daily)");
    a.eq(condText(normAlert({ kind: "rsi", value: 30, params: { dir: "below", n: 14 } })), "RSI 14 crosses below 30 (daily)");
    a.eq(condText(normAlert({ kind: "volume", value: 2.5 })), "Volume ≥ 2.5× its 3-month average");
    a.eq(condText(normAlert({ kind: "line", value: 0.5, params: { drawing: "d1" } }), { lineName: () => "the price line at 342.10" }), "Within 0.5% of the price line at 342.10");
    a.eq(firedText(normAlert({ symbol: "TSLA", kind: "change", value: 3, params: { dir: "up" } }), { ok: true, input: 3.21 }), "TSLA day change +3.21% is beyond +3%");
    a.eq(firedText(normAlert({ symbol: "AMD", kind: "volume", value: 2 }), { ok: true, input: 2.5e6, ratio: 2.5 }), "AMD volume is 2.5× its 3-month average (alert at 2×)");
    a.eq(nowWords(normAlert({ kind: "rsi" }), { ok: true, input: 46.4463 }), "RSI 46.4");
    a.eq(nowWords(normAlert({ kind: "ma", params: { type: "sma", n: 50 } }), { ok: true, input: 342.56, ref: 341.8072 }, { prec: 2 }), "SMA 50 341.81");
    a.eq(nowWords(normAlert({ kind: "line", value: 0.5 }), { ok: true, dist: 0.2044 }), "0.20% from the line");
    a.eq(nowWords(normAlert({ kind: "change" }), { ok: true, input: -1.9043 }), "day -1.90%");
    a.eq(nowWords(normAlert({ kind: "rsi" }), { ok: false, why: "waiting for daily closes" }), "waiting for daily closes");
    a.eq(nowWords(al, { ok: true, input: 1 }), "", "a price alert's row gives its distance instead");
    a.eq(statusOf(al).text, "Active");
    a.eq(statusOf({ ...al, enabled: false, lastFiredAt: 1 }).text, "Fired · off");
    a.eq(statusOf({ ...al, armed: false, repeat: "daily" }).text, "Fired · re-arms next session");
    a.eq(statusOf({ ...al, armed: false, repeat: "every", cooldownMin: 15, lastFiredAt: 0 }, 5 * MIN).text, "Fired · re-arms in 10 min");
    a.eq(statusOf({ ...al, armed: false, repeat: "every", cooldownMin: 15, lastFiredAt: 0 }, 20 * MIN).text, "Fired · re-arms when false");
    // fix round 2: cooled and false again: it is active (the next evaluation re-arms it), not "re-arms when false"
    a.eq(statusOf({ ...al, armed: false, repeat: "every", cooldownMin: 15, lastFiredAt: 0, zone: "below" }, 20 * MIN).text, "Active");
    a.eq(statusOf({ ...al, armed: false, repeat: "every", cooldownMin: 15, lastFiredAt: 0, zone: "above" }, 20 * MIN).text, "Fired · re-arms when false");
    a.eq(statusOf({ ...al, armed: false, repeat: "every", cooldownMin: 15, lastFiredAt: 0, zone: "below" }, 5 * MIN).text, "Fired · re-arms in 10 min", "not cooled yet");
    const list = [al, normAlert({ id: "a2", symbol: "btc-usd", kind: "price", value: 60000, params: { dir: "below" } }),
                  normAlert({ id: "a3", symbol: "BTC-USD", kind: "price", value: 61000, enabled: false }),
                  normAlert({ id: "a4", symbol: "BTC-USD", kind: "rsi" }), normAlert({ id: "a5", symbol: "ETH-USD", kind: "price", value: 3000 })];
    a.eq(JSON.stringify(alertLines(list, "BTC-USD")), JSON.stringify([{ id: "a1", price: 63100, dir: "above", title: `${BELL} above` }, { id: "a2", price: 60000, dir: "below", title: `${BELL} below` }]),
         "only that symbol's price alerts that are on");
    a.eq(quickAlert({ symbol: "BTC-USD", level: 63100, last: 63000, now: 7 }).params.dir, "above", "a level over the price: crosses above");
    a.eq(quickAlert({ symbol: "BTC-USD", level: 62900, last: 63000, now: 7 }).params.dir, "below");
    a.eq(quickAlert({ symbol: "BTC-USD", level: 62900, last: null, now: 7 }).repeat, "once");
    a.near(distancePct(al, 63000), 0.15873015873015872); a.eq(distancePct(normAlert({ kind: "rsi" }), 1), null);
    const e = logEntry(al, measure(al, { price: 63112.4 }), "text", 9);
    a.eq(JSON.stringify(e), JSON.stringify({ at: 9, alertId: "a1", symbol: "BTC-USD", kind: "price", text: "text", price: 63112.4, value: 63112.4, note: "" }));
    a.eq(alertSymbols(list).join(), "BTC-USD,ETH-USD", "the enabled alerts' symbols, each once");
    a.eq(dailySymbols(list).join(), "BTC-USD", "only the indicator alerts need daily closes");
    // daily closes: asked again only once the day changed, at most every 5 minutes
    a.ok(historyDue(null)); a.ok(!historyDue({ inflight: true }));
    a.ok(!historyDue({ bars: [1], day: "2026-11-20", at: 0, tried: 0 }, { now: HISTORY_MIN_MS - 1, day: "2026-11-21" }), "not within 5 minutes of a try");
    a.ok(historyDue({ bars: [1], day: "2026-11-20", at: 0, tried: 0 }, { now: HISTORY_MIN_MS, day: "2026-11-21" }), "a new day: again");
    a.ok(!historyDue({ bars: [1], day: "2026-11-21", at: 0, tried: 0 }, { now: HISTORY_MIN_MS * 3, day: "2026-11-21" }), "the same day: kept");
    a.ok(historyDue({ bars: [1], day: "2026-11-21", at: 0, tried: 0 }, { now: HISTORY_MAX_MS, day: "2026-11-21" }), "6 h at most");
    a.ok(historyDue({ bars: null, tried: 0 }, { now: HISTORY_MIN_MS }), "a failure: again after 5 minutes");
    a.ok(!historyDue({ queued: true, bars: null, tried: 0 }, { now: HISTORY_MIN_MS }), "queued: not asked a second time");
  });

  t.test("item 30 fix round 1: daily histories one symbol at a time on one channel: two symbols get one request each and both their bars; every try counts, an aborted one too", async a => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    // final audit A3 fix round 1: wait for what the fake requests settle, not a fixed time (a browser tab's timers can be
    // throttled: the second 4 ms request had not settled within a 40 ms sleep there)
    const until = async (done, ms = 3000) => { for(const end = Date.now() + ms; !done() && Date.now() < end;) await sleep(5); };
    const day = "2026-11-20";
    // the project's own request layer: a new request on a channel aborts the one in flight there
    const calls = [];
    const req = createRequester((path, signal) => new Promise((resolve, reject) => {
      calls.push(path);
      const t = setTimeout(() => resolve({ bars: [{ time: day, close: path.length }], day }), 4);
      signal?.addEventListener("abort", () => { clearTimeout(t); reject(abortError()); }, { once: true });
    }));
    let clock = 1e9;
    const settled = [];
    const q = createHistoryQueue({
      ask: k => req.request(k, { channel: "alerthist" }), isAbort: isAbortError, now: () => clock,
      // as alerts.js does: an answer evaluates, and evaluating (or a repaint) asks for every symbol's bars again
      onSettled(k, status){ settled.push(`${k}:${status}`); q.want("AAPL", day); q.want("MSFT", day); },
    });
    // the checker's case: RSI alerts on AAPL and MSFT, the first quote answer evaluates both
    a.eq(q.want("AAPL", day), null, "nothing held yet"); a.eq(q.want("MSFT", day), null);
    a.eq(q.want("AAPL", day), null); a.eq(q.want("MSFT", day), null);
    a.eq(q.pending().join(), "AAPL,MSFT", "each queued once");
    await until(() => settled.length >= 2);
    a.eq(calls.join(), "AAPL,MSFT", "one request per symbol, the second only after the first (none aborted)");
    a.eq(settled.join(), "AAPL:ok,MSFT:ok");
    a.eq(q.want("AAPL", day)?.bars.length, 1, "AAPL holds its bars"); a.eq(q.want("MSFT", day)?.bars.length, 1, "MSFT holds its bars");
    await sleep(10);
    a.eq(calls.length, 2, "asked again the same day within 5 minutes: nothing");
    clock += HISTORY_MIN_MS; q.want("AAPL", "2026-11-21"); await until(() => settled.length >= 3);
    a.eq(calls.join(), "AAPL,MSFT,AAPL", "the next day, after 5 minutes: once more");
    // an abort (anything else on the channel) is a try all the same: no re-ask until 5 minutes later
    const asks = [];
    let mode = "abort";
    const q2 = createHistoryQueue({ now: () => clock, isAbort: isAbortError,
      ask: k => { asks.push(k); return mode === "abort" ? Promise.reject(abortError()) : mode === "fail" ? Promise.reject(Object.assign(new Error("HTTP 500"), { status: 500 })) : Promise.resolve({ nodata: true }); },
      onSettled: k => { q2.want(k, day); q2.want("NVDA", day); } });
    q2.want("NVDA", day); await sleep(10);
    a.eq(asks.length, 1, "aborted: not asked again at once (it used to be asked again in a loop)");
    a.eq(q2.entry("NVDA").tried, clock, "the try is kept"); a.eq(q2.entry("NVDA").inflight, false);
    clock += HISTORY_MIN_MS - 1; q2.want("NVDA", day); await sleep(5); a.eq(asks.length, 1, "within 5 minutes: nothing");
    clock += 1; mode = "fail"; q2.want("NVDA", day); await sleep(5); a.eq(asks.length, 2, "5 minutes later: again");
    a.eq(q2.entry("NVDA").status, "failed"); q2.want("NVDA", day); await sleep(5); a.eq(asks.length, 2, "a failure waits 5 minutes too");
    clock += HISTORY_MIN_MS; mode = "nodata"; q2.want("NVDA", day); await sleep(5);
    a.eq(q2.entry("NVDA").status, "nodata"); a.eq(asks.length, 3);
    // a copy from elsewhere (item 14's full history) put in place while a symbol waits: not asked
    let release;
    const q3asks = [];
    const q3 = createHistoryQueue({ now: () => clock, ask: k => { q3asks.push(k); return k === "SPY" ? new Promise(r => { release = r; }) : Promise.resolve({ bars: [1], day }); } });
    q3.want("SPY", day); q3.want("QQQ", day); await sleep(0);
    a.eq(q3asks.join(), "SPY", "QQQ waits for SPY's answer");
    q3.adopt("QQQ", { bars: [1, 2], day, at: clock, tried: clock, from: "performance" });
    release({ bars: [3], day }); await sleep(5);
    a.eq(q3asks.join(), "SPY", "the adopted QQQ is not asked");
    a.eq(q3.want("QQQ", day).bars.length, 2); a.eq(q3.want("SPY", day).bars.length, 1);
  });

  t.test("item 30 fix round 2: a new day: no copy that ends on an earlier day is handed out until the answer asked for that day is in (a partial last bar, missing days); a failed one waits, nothing fires across the rollover", async a => {
    const tick = () => new Promise(r => setTimeout(r, 2));
    let clock = 1e9, answer = null;
    const asks = [];
    const q = createHistoryQueue({ now: () => clock, ask: k => { asks.push(k); return new Promise((res, rej) => { answer = { res, rej }; }); } });
    const d1 = "2026-11-22", d2 = "2026-11-23", d3 = "2026-11-24";
    q.want("BTC-USD", d1); await tick(); answer.res({ bars: [{ time: d1, close: 60000 }], day: d1 }); await tick();
    a.eq(q.want("BTC-USD", d1).bars[0].close, 60000);
    a.eq(q.want("BTC-USD", null)?.day, d1, "no day known: what is held");
    clock += 4 * 3600e3;                                       // 4 h later the UTC day changes
    a.eq(q.want("BTC-USD", d2), null, "the new day: not the copy whose last bar is yesterday's part (it was handed out)");
    a.eq(q.pending().join(), "BTC-USD", "asked again"); await tick();
    a.eq(q.want("BTC-USD", d2), null, "while it is out"); a.eq(q.want("BTC-USD", d1)?.day, d1, "data of the old day still reads the copy");
    answer.rej(Object.assign(new Error("HTTP 502"), { status: 502 })); await tick();
    a.eq(q.want("BTC-USD", d2), null, "it failed: not measured"); a.eq(asks.length, 2, "and not asked again within 5 minutes");
    clock += HISTORY_MIN_MS; q.want("BTC-USD", d2); await tick(); a.eq(asks.length, 3);
    answer.res({ bars: [{ time: d1, close: 64900 }, { time: d2, close: 64950 }], day: d2 }); await tick();
    a.eq(q.want("BTC-USD", d2).bars[0].close, 64900, "yesterday's final close");
    // Yahoo's chart still says the old day to a request made on the new one: that copy's last bar is over, so it is whole
    clock += HISTORY_MIN_MS; a.eq(q.want("BTC-USD", d3), null); await tick();
    answer.res({ bars: [{ time: d2, close: 65000 }], day: d2 }); await tick();
    a.eq(q.want("BTC-USD", d3)?.bars[0].close, 65000, "asked for the new day: used"); a.eq(q.want("BTC-USD", "2026-11-25"), null, "not for the day after");
    // an adopted copy (item 14's full history) of an earlier day is no better
    q.adopt("SPY", { bars: [1], day: d1, at: clock, tried: clock }); a.eq(q.want("SPY", d2), null); a.ok(q.want("SPY", d1));
    // RSI 2 of 10, 11, 10 then yesterday 12 (held while it was still 10.2): on the held copy today's 10.4 reads
    // 10, 11, 10, 10.2, 10.4; on the whole one 10, 11, 10, 12, 10.4. "crosses below 60" was above (83.33) before
    // midnight; nothing may be measured on the first
    const al = normAlert({ id: "r", symbol: "X", kind: "rsi", value: 60, params: { dir: "below", n: 2 }, repeat: "once", zone: "above", zoneAt: 1 });
    const none = measure(al, { price: 10.4 });
    a.eq(none.ok, false); a.eq(none.why, "waiting for daily closes");
    a.eq(JSON.stringify(stepAlert(al, none, { now: 9, at: 8, day: d2 })), JSON.stringify({ fire: false, patch: null }), "nothing fires, nothing is stored");
  });

  t.test("item 30 fix round 3: a history the server served stale (its last good copy, of any age) is the new day's answer only when it ends on that day; otherwise the try failed and the next one waits 5 minutes", async a => {
    const tick = () => new Promise(r => setTimeout(r, 2));
    let clock = 1e9, answer = null;
    const asks = [], settled = [], d1 = "2026-11-23", d2 = "2026-11-24";
    const q = createHistoryQueue({ now: () => clock, ask: k => { asks.push(k); return new Promise(res => { answer = res; }); }, onSettled: (k, st) => settled.push(st) });
    q.want("AAPL", d1); await tick(); answer({ bars: [{ time: d1, close: 80 }], day: d1 }); await tick();
    clock += 3600e3;
    a.eq(q.want("AAPL", d2), null); await tick(); a.eq(asks.length, 2);
    answer({ bars: [{ time: d1, close: 80 }], day: d1, stale: true }); await tick();
    a.eq(settled.join(), "ok,failed"); a.eq(q.want("AAPL", d2), null, "yesterday's copy again, served stale: still not measured (it was taken as the new day's)");
    a.eq(q.want("AAPL", d1)?.day, d1, "data of the old day still reads it");
    clock += HISTORY_MIN_MS - 1; q.want("AAPL", d2); await tick(); a.eq(asks.length, 2, "5 minutes between tries");
    clock += 1; q.want("AAPL", d2); await tick(); a.eq(asks.length, 3);
    answer({ bars: [{ time: d1, close: 120 }, { time: d2, close: 112 }], day: d2, stale: true }); await tick();
    a.eq(q.want("AAPL", d2)?.bars[0].close, 120, "a stale copy of the same day: every earlier bar is final");
    // with nothing held, a stale copy of an earlier day is no history either; a fresh answer that still ends on it is (fix round 2)
    q.want("MSFT", d2); await tick(); answer({ bars: [1], day: d1, stale: true }); await tick(); a.eq(q.want("MSFT", d2), null);
    clock += HISTORY_MIN_MS; q.want("MSFT", d2); await tick(); answer({ bars: [1], day: d1 }); await tick(); a.ok(q.want("MSFT", d2));
    // and with no day on either side a stale copy says nothing
    q.want("SPY", d2); await tick(); answer({ bars: [1], day: null, stale: true }); await tick(); a.eq(q.want("SPY", d2), null);
  });

  t.test("item 30 fix round 3: quoteOut: a symbol's quote is out after a copy served stale, a 503 / 404, a 429, a 5xx or a timeout, until one fetched since; not for a refused request or a local server that does not answer", a => {
    clearQuotes();
    const Q = (sym, p) => ({ symbol: sym, regularMarketPrice: p, regularMarketTime: 1 }), T = 1795284000000;
    a.eq(quoteOut("BTC-USD"), false, "never asked");
    storeQuotes([Q("BTC-USD", 60900)], T, T); a.eq(quoteOut("btc-usd"), false); a.ok(!("stale" in heldQuote("BTC-USD")));
    storeQuotes([Q("BTC-USD", 60900)], T + 30000, null);
    a.eq(quoteOut("BTC-USD"), true, "the server served its last good copy"); a.eq(quoteOut("SPY"), false, "that symbol only");
    a.eq(heldQuote("BTC-USD").at, T, "the fresh one is kept"); a.eq(quotesDownAt(), null, "the rows' rule (quoteSpeaks) is not touched");
    storeQuotes([Q("BTC-USD", 61200)], T + 60000, T + 29000); a.eq(quoteOut("BTC-USD"), true, "fetched before that: still the last word");
    storeQuotes([Q("BTC-USD", 61200)], T + 60000, T + 60000); a.eq(quoteOut("BTC-USD"), false, "a fresh one");
    // half an hour on, the stale copy replaces the held quote (the store counts it as 30 minutes old): marked, still out
    storeQuotes([Q("BTC-USD", 60900)], T + 60000 + 31 * 60000, null);
    a.eq(heldQuote("BTC-USD").q.regularMarketPrice, 60900); a.eq(heldQuote("BTC-USD").stale, true); a.eq(quoteOut("BTC-USD"), true);
    clearQuotes();
    const timeout = Object.assign(new Error("timeout"), { timeout: true });
    for(const e of [{ status: 503 }, { status: 404 }, { status: 429 }, { status: 502 }, timeout]) a.eq(quotesFailed(e), true, String(e.status));
    for(const e of [{ status: 400 }, new TypeError("Failed to fetch"), null]) a.eq(quotesFailed(e), false);
    noteQuoteError({ status: 429 }, T, ["SPY", "qqq"]); a.eq(quoteOut("SPY"), true); a.eq(quoteOut("QQQ"), true); a.eq(quoteOut("DIA"), false); a.eq(quotesDownAt(), null);
    noteQuoteError({ status: 400 }, T, ["DIA"]); noteQuoteError(new TypeError("x"), T, ["DIA"]); a.eq(quoteOut("DIA"), false);
    storeQuotes([Q("SPY", 1)], T + 5, T + 5); a.eq(quoteOut("SPY"), false);
    noteQuoteError({ status: 503 }, T + 10, []); a.eq(quoteOut("DIA"), true, "no crumb: every symbol"); a.eq(quoteOut("SPY"), true);
    storeQuotes([Q("SPY", 1)], T + 10, T + 10); a.eq(quoteOut("SPY"), false); a.eq(quoteOut("DIA"), true);
    clearQuotes(); a.eq(quoteOut("DIA"), false, "cleared with the store");
  });

  t.test("item 30 fix round 2: pickSource: the quote; while quotes are unavailable the newest by when it was fetched (the spark close, the chart's tick), never older data over newer", a => {
    const held = { q: { regularMarketPrice: 60900, regularMarketTime: 1000 }, at: 1005000 };
    const sp = (at, fetched, price = 61200) => ({ price, at, fetched }), ct = (at, fetched, price = 61210) => ({ price, at, fetched });
    a.eq(pickSource({}), null); a.eq(pickSource({ held }), "quote"); a.eq(pickSource({ held: { q: {}, at: 5 } }), null, "a quote without a price");
    a.eq(pickSource({ spark: sp(900, 5) }), "spark", "no quote held"); a.eq(pickSource({ chart: ct(900, 5) }), "chart");
    a.eq(pickSource({ held, spark: sp(900, 1065000) }), "spark", "fetched after it, its bar (900..1200) runs past the quote's trade (1000)");
    a.eq(pickSource({ held, spark: sp(900, 1005000) }), "quote", "fetched when it was: the quote"); a.eq(pickSource({ held, spark: sp(900, 900000) }), "quote", "an older fetch");
    // after the close: the last bar 15:55 (700..1000) ended by the quote's official close at 1000
    a.eq(pickSource({ held, spark: sp(1000 - SPARK_BAR_S, 1065000) }), "quote", "the official close stands over the last bar's close");
    a.eq(pickSource({ held, spark: sp(null, 1065000) }), "quote", "a spark with no bar (its price is the previous close)");
    a.eq(pickSource({ held, chart: ct(1060, 1065000) }), "chart"); a.eq(pickSource({ held, chart: ct(1000, 1065000) }), "quote", "the same trade: the quote itself");
    a.eq(pickSource({ held, chart: ct(1060, null) }), "quote", "no fetch time");
    a.eq(pickSource({ held, spark: sp(900, 1100000), chart: ct(1030, 1100000 - CHART_LEAD_MS) }), "chart", "the price the user sees, up to a minute older");
    a.eq(pickSource({ held, spark: sp(900, 1100000), chart: ct(1030, 1100000 - CHART_LEAD_MS - 1) }), "spark", "a chart that stopped ticking");
    a.eq(pickSource({ held: { ...held, at: 1066000 }, spark: sp(900, 1065000), chart: ct(1060, 1065000) }), "quote", "quotes are back");
    a.ok(DEVICE_KEYS.includes("cd.alertSeen"), "the evaluated times are device-local, never user data");
  });

  t.test("item 30: the empty state, the prefs, the alert line apart from the drawings, the levels and the average cost", a => {
    a.eq(EMPTY_STATES.alerts.action, "Create an alert");
    a.ok(EMPTY_STATES.alerts.text.length <= 110);
    a.eq(PREF_DEFAULTS.sound, true); a.eq(PREF_DEFAULTS.alertVolume, 60); a.eq(PREF_DEFAULTS.alertNotify, true); a.eq(PREF_DEFAULTS.alertFlash, true);
    a.eq(defaultDoc().settings.sound, true, "item 10's key"); a.eq(defaultDoc().settings.alertVolume, 60);
    const lw = { LineStyle: { Solid: 0, Dotted: 1, Dashed: 2, LargeDashed: 3 } };
    for(const th of ["dark", "light", "midnight", "gold"]){
      const p = pal(th);
      const o = alertLineOptions({ price: 100, title: `${BELL} above` }, p, lw);
      a.eq(o.lineStyle, 2, "dashed"); a.eq(o.color, p.alertLine); a.eq(o.axisLabelColor, p.alertLine); a.eq(o.title, `${BELL} above`);
      // fix round 1: the label's digits are the token's (4.5:1 on the purple), not the library's white
      a.eq(o.axisLabelTextColor, p.alertText, th + ": the label's digits in --alert-label-text");
      a.ok(contrast(p.alertText, p.alertLine) >= 4.5, th + ": label text 4.5:1 on the label");
      a.ok(o.color !== p.draw, th + ": not the drawing colour");
      a.ok(o.color !== levelLineOptions({ price: 1, title: "" }, p, lw).color, th + ": not the levels' grey");
      a.ok(o.color !== posLineOptions({ price: 1 }, p, lw).color, th + ": not the average cost's amber");
    }
  });

  t.test("item 30: the chart view's setAlerts: that symbol's bars only, apart from the user's lines, moved by a drag, hit within the tolerance, kept across a type swap, recoloured", a => {
    const raf = frames(), f = fakeLwc({ raf }), m = model({ symbol: "BTC-USD", meta: { symbol: "BTC-USD", chartPreviousClose: 99 } });
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf });
    v.setAlerts("BTC-USD", [{ id: "a1", price: 105, title: `${BELL} above` }, { id: "a2", price: 95, title: `${BELL} below` }, { id: "bad", price: -1 }]);
    v.setData({ prec: 2 }); raf.flush();
    const main = () => f.charts[0].series.find(s => !s.removed && s.kind === "Candlestick");
    const D = pal("dark");
    a.eq(v.alertInfo().map(x => `${x.id}@${x.price}:${x.title}`).join("|"), `a1@105:${BELL} above|a2@95:${BELL} below`, "a price of 0 or less is no line");
    a.ok(v.alertInfo().every(x => x.color === D.alertLine && x.style === 2));
    v.setPriceLines([100]);                                 // item 37: the user's line is the drawing overlay's; its label the view's
    a.eq(main().lines.length, 2, "the user's line beside them is no price line"); a.eq(v.alertInfo().length, 2); a.eq(v.linePriceInfo().length, 1);
    v.setPriceLines([]);
    a.eq(main().lines.length, 2, "removing the user's lines leaves the alert lines");
    // the fake library's price -> y is the identity: 105 is at y 105
    a.eq(v.alertLineAt(108, 6)?.id, "a1"); a.eq(v.alertLineAt(112, 6), null, "7 px away: no hit"); a.eq(v.alertLineAt(98, 6)?.id, "a2");
    a.ok(v.moveAlertLine("a1", 107.5, `${BELL} above`)); a.eq(v.alertInfo().find(x => x.id === "a1").price, 107.5, "a drag moves the line");
    a.eq(v.alertLineAt(107, 2)?.id, "a1", "hit where it is now");
    a.ok(!v.moveAlertLine("nope", 1));
    // the auto-scale takes the levels in (the bars 96..104 widened to 107.5 by the nearest)
    const prov = main().options.autoscaleInfoProvider;
    a.eq(prov(() => ({ priceRange: { minValue: 96, maxValue: 104 } })).priceRange.maxValue, 107.5);
    // a drag that is given up: the same list again puts the line back where the alert is
    v.setAlerts("btc-usd", [{ id: "a1", price: 105, title: `${BELL} above` }, { id: "a2", price: 95, title: `${BELL} below` }]);
    a.eq(v.alertInfo().find(x => x.id === "a1").price, 105, "after a moved line, the stored level is drawn again");
    // the same list once more: nothing redrawn
    const before = main().lines.slice();
    v.setAlerts("BTC-USD", [{ id: "a1", price: 105, title: `${BELL} above` }, { id: "a2", price: 95, title: `${BELL} below` }]);
    a.ok(main().lines.length === 2 && main().lines.every((l, i) => l === before[i]), "the same levels: not set again");
    m.type = "line"; v.setType("line"); raf.flush();
    a.eq(v.alertInfo().length, 2, "moved to the new main series");
    m.theme = "light"; v.applyTheme();
    a.ok(v.alertInfo().every(x => x.color === pal("light").alertLine), "recoloured");
    a.ok(v.alertInfo().every(x => x.labelText === pal("light").alertText), "the label's digits recoloured too");
    m.type = "candles"; v.setType("candles"); m.theme = "dark"; v.applyTheme(); raf.flush();
    m.symbol = "ETH-USD"; m.meta = { symbol: "ETH-USD", chartPreviousClose: 99 }; v.setData({ prec: 2 }); raf.flush();
    a.eq(v.alertInfo().length, 0, "BTC-USD's alerts never on ETH-USD's bars");
    v.setAlerts("ETH-USD", [{ id: "e1", price: 3000, title: "x" }]);
    a.eq(v.alertInfo().map(x => x.id).join(), "e1");
    v.setAlerts("ETH-USD", null);
    a.eq(v.alertInfo().length, 0);
  });

  t.test("item 30: one merge unit per alert: a firing recorded by one tab and an edit in another both survive; the same alert changed on both sides is a conflict", a => {
    a.eq(ID_LIST_SECTIONS.join(), "alerts,alertLog,layouts");   // item 39 part 2: each saved layout is a unit too
    const A = normAlert({ id: "a1", symbol: "BTC-USD", kind: "price", value: 63100, params: { dir: "above" }, createdAt: 1, zone: "below" });
    const B = normAlert({ id: "a2", symbol: "AAPL", kind: "price", value: 280, params: { dir: "above" }, createdAt: 2, zone: "below" });
    const base = normalizeDoc({ ...defaultDoc(), alerts: [A, B] });
    const u = unitsOf(base);
    a.ok(("alerts\na1" in u) && ("alerts\na2" in u) && !("alerts" in u), "a unit per alert id");
    // the evaluating tab fired a1 (server); this tab edited a2's level
    const server = clone(base); Object.assign(server.alerts[0], { armed: false, enabled: false, lastFiredAt: 50, fireCount: 1, stateAt: 50 }); server.alertLog = [{ at: 50, alertId: "a1", text: "fired" }];
    const local = clone(base); local.alerts[1].value = 285;
    const r = reconcile({ local, server, base: unitsOf(base) });
    a.eq(r.conflicts.length, 0, "no conflict");
    const m = r.doc.alerts;
    a.eq(m.find(x => x.id === "a1").enabled, false, "the firing kept (it is not fired again)");
    a.eq(m.find(x => x.id === "a1").lastFiredAt, 50);
    a.eq(m.find(x => x.id === "a2").value, 285, "the edit kept");
    a.eq(r.doc.alertLog.length, 1, "the log entry kept");
    // an alert added here, another deleted there
    const C = normAlert({ id: "a3", symbol: "SPY", kind: "price", value: 600, createdAt: 3 });
    const l2 = clone(base); l2.alerts.push(C);
    const s2 = clone(base); s2.alerts = s2.alerts.filter(x => x.id !== "a1");
    const r2 = reconcile({ local: l2, server: s2, base: unitsOf(base) });
    a.eq(r2.doc.alerts.map(x => x.id).join(), "a2,a3", "the new one in, the deleted one out, in order");
    a.eq(r2.conflicts.length, 0);
    // the same alert changed differently on both sides: a conflict, this browser's version wins
    const l3 = clone(base); l3.alerts[0].value = 64000;
    const s3 = clone(base); s3.alerts[0].note = "there";
    const r3 = reconcile({ local: l3, server: s3, base: unitsOf(base) });
    a.eq(r3.conflicts.join(), "alerts\na1"); a.eq(r3.doc.alerts[0].value, 64000);
    // a base from before item 30 (the whole list one unit) still merges: added on one side only
    const oldBase = { ...unitsOf(defaultDoc()), alerts: "old" }; delete oldBase["alerts\na1"];
    const r4 = reconcile({ local: normalizeDoc({ ...defaultDoc(), alerts: [A] }), server: normalizeDoc(defaultDoc()), base: oldBase });
    a.eq(r4.doc.alerts.length, 1, "this browser's new alert kept");
    // the order is canonical, so equal alerts in two orders are the same document
    const x = normalizeDoc({ ...defaultDoc(), alerts: [B, A] }), y = normalizeDoc({ ...defaultDoc(), alerts: [A, B] });
    a.eq(contentHash(x), contentHash(y));
  });

  t.test("item 30 fix round 3: the same alert moved on both sides (two browsers detect one crossing) joins without a conflict; the history entry by entry; an edit, a deletion or a switch outweighs a moved state; only two different edits conflict", a => {
    const A = normAlert({ id: "a1", symbol: "ETH-USD", kind: "price", value: 2605, params: { dir: "above" }, createdAt: 1, updatedAt: 1, zone: "below", zoneAt: 10, stateAt: 10 });
    const L0 = { at: 5, alertId: "old", text: "before" };
    const base = normalizeDoc({ ...defaultDoc(), alerts: [A], alertLog: [L0] }), B = unitsOf(base);
    a.ok(("alertLog\nold:5" in B) && !("alertLog" in B), "a unit per history entry");
    const al = r => r.doc.alerts.find(x => x.id === "a1") || null;
    const side = (patch, log = []) => { const d = clone(base); if(patch) Object.assign(d.alerts[0], patch); else d.alerts = []; d.alertLog.push(...log); return d; };
    const merge = (local, server, b = B) => reconcile({ local, server, base: b });
    const fired = at => ({ zone: "above", zoneAt: at, armed: false, enabled: false, lastFiredAt: at, fireCount: 1, stateAt: at });
    const entry = (at, p) => ({ at, alertId: "a1", text: "fired " + p });
    // two browsers fired the same crossing 3 s apart: both entries, one firing, no conflict (it was a conflict each time)
    let r = merge(side(fired(100), [entry(100, 2606)]), side(fired(103), [entry(103, 2606.5)]));
    a.eq(r.conflicts.length, 0); a.eq(r.action, "upload");
    a.eq(r.doc.alertLog.map(e => e.at).join(), "5,100,103", "both records"); a.eq(JSON.stringify([al(r).enabled, al(r).fireCount, al(r).lastFiredAt]), "[false,1,103]");
    const back = merge(side(fired(103), [entry(103, 2606.5)]), side(fired(100), [entry(100, 2606)]));
    a.ok(sameContent(back.doc, r.doc), "either side merging first ends with the same document");
    a.eq(reconcile({ local: side(fired(103), [entry(103, 2606.5)]), server: r.doc, base: unitsOf(side(fired(103), [entry(103, 2606.5)])) }).action, "adopt", "the other browser then takes it as it is");
    // one fired, the other only moved its zone later: the firing stands (it is not fired a second time)
    r = merge(side({ zone: "below", zoneAt: 200, stateAt: 200 }), side(fired(150), [entry(150, 1)]));
    a.eq(r.conflicts.length, 0); a.eq(JSON.stringify([al(r).enabled, al(r).armed, al(r).lastFiredAt, al(r).zoneAt]), "[false,false,150,200]");
    r = merge(side(fired(150), [entry(150, 1)]), side({ zone: "below", zoneAt: 200, stateAt: 200 }));
    a.eq(JSON.stringify([r.conflicts.length, al(r).enabled, al(r).armed, al(r).lastFiredAt]), "[0,false,false,150]");
    // switched off here, its zone moved there later: off; switched on there (it was off): on
    r = merge(side({ enabled: false, stateAt: 100 }), side({ zone: "above", zoneAt: 200, stateAt: 200 }));
    a.eq(JSON.stringify([r.conflicts.length, al(r).enabled, al(r).zone]), '[0,false,"above"]');
    const off = normalizeDoc({ ...defaultDoc(), alerts: [{ ...A, enabled: false }] }), offB = unitsOf(off), on = clone(off), moved = clone(off);
    Object.assign(on.alerts[0], { enabled: true, stateAt: 50 }); Object.assign(moved.alerts[0], { lastFiredAt: 60, stateAt: 60 });
    r = merge(on, moved, offB); a.eq(JSON.stringify([r.conflicts.length, al(r).enabled]), "[0,true]");
    // the rule edited there, its state moved here by the old rule: the edit with its own state
    r = merge(side({ zone: "above", zoneAt: 120, stateAt: 120, lastFiredAt: 120, fireCount: 1 }), side({ value: 2700, updatedAt: 110, zone: "below", zoneAt: 110, stateAt: 110 }));
    a.eq(JSON.stringify([r.conflicts.length, al(r).value, al(r).zone, al(r).zoneAt, al(r).stateAt]), '[0,2700,"below",110,110]'); a.eq(al(r).lastFiredAt, 120, "what fired stays known");
    r = merge(side({ value: 2700, updatedAt: 110, zone: "below", zoneAt: 110, stateAt: 110 }), side({ zone: "above", zoneAt: 120, stateAt: 120 }));
    a.eq(JSON.stringify([r.conflicts.length, al(r).value, al(r).zone]), '[0,2700,"below"]');
    // deleted on one side, its state moved on the other: deleted; its rule edited on the other: a conflict, this browser's version wins (as before)
    r = merge(side({ stateAt: 90, zone: "above" }), side(null)); a.eq(JSON.stringify([r.conflicts.length, r.doc.alerts.length]), "[0,0]");
    r = merge(side(null), side({ stateAt: 90, zone: "above" })); a.eq(JSON.stringify([r.conflicts.length, r.doc.alerts.length]), "[0,0]");
    r = merge(side({ value: 9, updatedAt: 90 }), side(null)); a.eq(r.conflicts.join(), "alerts\na1"); a.eq(al(r).value, 9);
    r = merge(side({ value: 9, updatedAt: 90 }), side({ value: 8, updatedAt: 95 })); a.eq(r.conflicts.join(), "alerts\na1"); a.eq(al(r).value, 9);
    // the history cleared here while one was added there: only the new one; added here, cleared there: the same
    const cleared = side({}); cleared.alertLog = [];
    r = merge(cleared, side(fired(100), [entry(100, 1)])); a.eq(r.doc.alertLog.map(logKey).join(), "a1:100"); a.eq(r.conflicts.length, 0);
    r = merge(side(fired(100), [entry(100, 1)]), cleared); a.eq(r.doc.alertLog.map(logKey).join(), "a1:100");
    // 200 at most, the oldest gone, in order
    const many = (from, n) => Array.from({ length: n }, (_, i) => entry(from + 2 * i, i)), full = normalizeDoc({ ...defaultDoc(), alerts: [A], alertLog: many(1000, 199) });
    const f1 = clone(full), f2 = clone(full); f1.alertLog.push(entry(9001, 1), entry(9003, 1)); f2.alertLog.push(entry(9000, 2), entry(9002, 2));
    r = merge(normalizeDoc(f1), normalizeDoc(f2), unitsOf(full));
    a.eq(r.doc.alertLog.length, ALERT_LOG_MAX); a.eq(r.doc.alertLog.slice(-4).map(e => e.at).join(), "9000,9001,9002,9003"); a.eq(r.conflicts.length, 0);
    // a base from before this round (one hash per alert, the history one unit): a moved state joins, two rules conflict, the histories unite
    const old = { ...B, "alerts\na1": "abc123", alertLog: "def" }; delete old["alertLog\nold:5"];
    r = merge(side(fired(100), [entry(100, 1)]), side(fired(103), [entry(103, 1)]), old); a.eq(r.conflicts.length, 0); a.eq(r.doc.alertLog.map(e => e.at).join(), "5,100,103"); a.eq(al(r).enabled, false);
    r = merge(side({ value: 9 }), side({ value: 8 }), old); a.eq(r.conflicts.join(), "alerts\na1");
    // an alert neither side's base knows (a tab took it over from another one, then both went on): the rule edited last
    const none = { ...B }; delete none["alerts\na1"];
    r = merge(side({ zone: "above", stateAt: 300 }), side({ value: 2800, updatedAt: 200 }), none); a.eq(JSON.stringify([r.conflicts.length, al(r).value]), "[0,2800]");
    r = merge(side({ value: 2800, updatedAt: 200 }), side({ zone: "above", stateAt: 300 }), none); a.eq(JSON.stringify([r.conflicts.length, al(r).value]), "[0,2800]");
    // the two parts: every state field the evaluation writes is one (armedState, stepAlert), nothing the user types
    for(const k of Object.keys(armedState(A, { ok: true, zone: "below" }, 1))) a.ok(STATE_FIELDS.includes(k), k);
    for(const k of ["symbol", "kind", "value", "params", "note", "repeat", "cooldownMin", "immediate", "createdAt", "updatedAt"]) a.ok(!STATE_FIELDS.includes(k), k);
    const x = { ...A, enabled: true, stateAt: 5 }, y = { ...A, enabled: false, stateAt: 6 };
    a.eq(joinState(x, y).enabled, false, "no known start: the later state's switch"); a.eq(joinState({ ...x, stateAt: 7 }, y).enabled, true);
  });

  t.test("item 30 fix round 3: adoptAlerts: a tab that takes over takes whole alerts from the shared copy (an edit with its state, a new one, a deletion, the history), never an older one, and knows what it deleted itself", a => {
    const mk = (id, extra = {}) => normAlert({ id, symbol: "ALB-USD", kind: "price", value: 61000, params: { dir: "above" }, createdAt: +id.slice(1), updatedAt: 10, zone: "above", zoneAt: 10, stateAt: 10, ...extra });
    const doc = (alerts, alertLog = []) => normalizeDoc({ ...defaultDoc(), alerts, alertLog });
    const start = doc([mk("a1"), mk("a2")], [{ at: 1, alertId: "a1", text: "old" }]), base = unitsOf(start);
    const id = (g, k) => g.alerts.find(x => x.id === k) || null;
    a.eq(adoptAlerts(start, clone(start), base), null, "the same: nothing to do");
    // an edited level with its new zone (it was: the old level with the new zone)
    let g = adoptAlerts(start, doc([mk("a1", { value: 62000, note: "edited", zone: "below", zoneAt: 20, stateAt: 20, updatedAt: 20 }), mk("a2")], start.alertLog), base);
    a.eq(JSON.stringify([id(g, "a1").value, id(g, "a1").note, id(g, "a1").zone, id(g, "a1").zoneAt]), '[62000,"edited","below",20]'); a.eq(id(g, "a2").value, 61000);
    // a moved state alone; a firing
    g = adoptAlerts(start, doc([mk("a1", { zone: "below", zoneAt: 30, stateAt: 30 }), mk("a2", { enabled: false, armed: false, lastFiredAt: 25, fireCount: 1, stateAt: 25 })], [...start.alertLog, { at: 25, alertId: "a2", text: "fired" }]), base);
    a.eq(id(g, "a1").zone, "below"); a.eq(JSON.stringify([id(g, "a2").enabled, id(g, "a2").armed, id(g, "a2").fireCount]), "[false,false,1]"); a.eq(g.alertLog.map(e => e.at).join(), "1,25");
    // this tab is ahead (it merged a later edit, a later firing): nothing older comes back
    const ahead = doc([mk("a1", { value: 64000, updatedAt: 40, stateAt: 40 }), mk("a2", { enabled: false, armed: false, lastFiredAt: 41, fireCount: 1, stateAt: 41 })], [...start.alertLog, { at: 41, alertId: "a2", text: "fired" }]);
    a.eq(adoptAlerts(ahead, clone(start), base), null);
    g = adoptAlerts(ahead, doc([mk("a1", { zone: "below", stateAt: 60 }), mk("a2", { stateAt: 60, zone: "below" })], start.alertLog), base);
    a.eq(id(g, "a1").value, 64000, "its rule is older"); a.eq(JSON.stringify([id(g, "a2").enabled, id(g, "a2").lastFiredAt, id(g, "a2").zone]), '[false,41,"below"]', "the firing stands beside a later zone");
    // new there (its writer's base lacks it) with its firing: taken; there since its base but not here: deleted here, it stays so
    g = adoptAlerts(start, doc([mk("a1"), mk("a2"), mk("a3", { fireCount: 1, lastFiredAt: 50, enabled: false })], [...start.alertLog, { at: 50, alertId: "a3", text: "fired" }]), base);
    a.eq(g.alerts.map(x => x.id).join(), "a1,a2,a3"); a.eq(g.alertLog.length, 2);
    a.eq(adoptAlerts(doc([mk("a1")], []), clone(start), base), null, "deleted / cleared here and not known there yet");
    // deleted (the history cleared) there and not sent yet: gone here too; made here and not known there: kept
    g = adoptAlerts(doc([mk("a1"), mk("a2"), mk("a4")], [...start.alertLog, { at: 70, alertId: "a4", text: "fired" }]), doc([mk("a1")], []), base);
    a.eq(g.alerts.map(x => x.id).join(), "a1,a4"); a.eq(g.alertLog.map(logKey).join(), "a4:70");
    // nothing known about what that tab agreed on: both kept
    g = adoptAlerts(doc([mk("a1")]), doc([mk("a2")]), null); a.eq(g.alerts.map(x => x.id).join(), "a1,a2");
    // the copies are the caller's own
    const sh = doc([mk("a1", { note: "n", updatedAt: 20 })], []); g = adoptAlerts(start, sh, base); id(g, "a1").note = "x"; a.eq(sh.alerts[0].note, "n"); a.eq(start.alerts[0].note, "");
    // taken over, sent by the other tab, merged: the same document, no conflict; with a state this tab moved since: no conflict either
    const edited = doc([mk("a1", { value: 62000, zone: "below", zoneAt: 20, stateAt: 20, updatedAt: 20 }), mk("a2"), mk("a3")], start.alertLog);
    const took = { ...clone(start), ...adoptAlerts(start, edited, base) };
    let r = reconcile({ local: normalizeDoc(took), server: edited, base }); a.eq(JSON.stringify([r.action, r.conflicts.length]), '["adopt",0]');
    Object.assign(took.alerts.find(x => x.id === "a1"), { zone: "above", zoneAt: 90, stateAt: 90 });
    r = reconcile({ local: normalizeDoc(took), server: edited, base }); a.eq(r.conflicts.length, 0); a.eq(JSON.stringify([r.doc.alerts[0].value, r.doc.alerts[0].zone, r.doc.alerts.length]), '[62000,"above",3]');
  });
}
