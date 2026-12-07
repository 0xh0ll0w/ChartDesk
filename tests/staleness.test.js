// Item 7: feed health, backoff, stale threshold, pill/banner view, range carry-over, wake.
import { createFeedHealth, isFeedFailure, nextPollDelay, staleThreshold, needsFullReload, fmtAge,
         streamStatus, feedView, carryLogicalRange, looksLikeWake, recoveredElsewhere, BANNER_AFTER,
         chartAction, chartStreamActive, chartViewLoaded, bannerText, feedAnnouncement, clockAt,
         FEED_STREAMS, loadErrorHint, isNoAnswer, SERVER_DOWN_HINT, RETRY_HINT, createAnnouncer,
         servedStaleError, cacheLine, chartAsOf, staleNotOlder, chartLoadAction, chartLoadStep,
         sameChartView, staleCopyAt, streamDataAt } from "../js/staleness.js";
import { abortError, getJson, createSource } from "../js/requests.js";
import { clockOffText, CLOCK_SAY_MS } from "../js/clock.js";
import { parseCandles, mergeLive } from "../js/candles.js";

const httpErr = s => { const e = new Error("HTTP " + s); e.status = s; return e; };
const netErr = () => new TypeError("Failed to fetch");
const T0 = 1794600000000;   // 2026-11-14 ms epoch
const PERIODS = { chart: 60000, watch: 30000 };

export default function(t){
  t.test("isFeedFailure: network/timeout/5xx/408/429 count, other 4xx are neutral", a => {
    a.ok(isFeedFailure(netErr()), "network error");
    a.ok(isFeedFailure(new Error("timeout after 12000 ms")), "timeout");
    for(const s of [500, 502, 503, 408, 429]) a.ok(isFeedFailure(httpErr(s)), "HTTP " + s);
    for(const s of [400, 403, 404]) a.ok(!isFeedFailure(httpErr(s)), "HTTP " + s + " neutral");
    a.ok(!isFeedFailure(null), "null");
  });

  t.test("backoff ladder 15 -> 30 -> 60 -> 120 s cap, reset on success, never faster than the period", a => {
    a.eq(nextPollDelay(15000, 0), 15000, "healthy intraday");
    a.eq([1,2,3,4,5,9].map(f => nextPollDelay(15000, f)).join(","), "15000,30000,60000,120000,120000,120000", "intraday ladder");
    a.eq([0,1,2,3,4].map(f => nextPollDelay(60000, f)).join(","), "60000,60000,60000,60000,120000", "daily: period floor");
    a.eq([1,2,3,4].map(f => nextPollDelay(30000, f)).join(","), "30000,30000,60000,120000", "watchlist");
    a.eq(nextPollDelay(300000, 3), 300000, "a period longer than the cap is kept (item 49 closed-market watchlist)");
    const h = createFeedHealth();
    h.fail("live", T0, netErr()); h.fail("live", T0 + 1, netErr()); h.fail("chart", T0 + 2, netErr());
    a.eq(h.failures("chart"), 3, "chart + live share the chart stream");
    a.eq(nextPollDelay(15000, h.failures("chart")), 60000, "third failure -> 60 s");
    h.ok("live", T0 + 3);
    a.eq(h.failures("chart"), 0, "success resets");
    a.eq(nextPollDelay(15000, h.failures("chart")), 15000, "back to the normal period");
  });

  t.test("health: aborts are ignored, 404 is neutral, per-channel lastOkAt", a => {
    const h = createFeedHealth();
    a.eq(h.fail("live", T0, abortError()), "ignored", "abort");
    a.eq(h.fail("chart", T0, httpErr(404)), "neutral", "404");
    a.eq(h.failures("chart"), 0, "neither counts");
    h.ok("chart", T0, { source: "local proxy" });
    h.ok("watch", T0 + 5000);
    a.eq(h.channel("chart").lastOkAt, T0, "chart channel");
    a.eq(h.channel("live").lastOkAt, null, "live channel untouched");
    a.eq(h.lastOkAt("chart"), T0, "chart stream");
    a.eq(h.lastOkAt("watch"), T0 + 5000, "watch stream");
    a.eq(h.source(), "local proxy", "source");
    h.fail("search", T0, netErr());
    a.eq(h.failures("chart") + h.failures("watch"), 0, "search failures stay in their own stream");
    h.fail("watch", T0, netErr()); h.resetBackoff();
    a.eq(h.failures("watch"), 0, "resetBackoff");
  });

  t.test("stale threshold: 3 polling periods, capped at 10 minutes", a => {
    a.eq(staleThreshold(15000), 45000, "intraday");
    a.eq(staleThreshold(60000), 180000, "daily");
    a.eq(staleThreshold(300000), 600000, "5 min watchlist -> 10 min cap");
    a.ok(!needsFullReload(T0, T0 + 180000, 60000), "exactly 3 periods: not yet");
    a.ok(needsFullReload(T0, T0 + 180001, 60000), "just over");
    a.ok(needsFullReload(T0 - 7 * 86400000, T0, 60000), "7 days old");
    a.ok(!needsFullReload(null, T0, 60000), "never loaded: not a catch-up");
  });

  t.test("fmtAge counts up s, m, h, d", a => {
    a.eq([0, 999, 45000, 59999, 60000, 179000, 3599999, 3600000, 47*3600000, 48*3600000, 7*86400000, -5].map(fmtAge).join(","),
         "0s,0s,45s,59s,1m,2m,59m,1h,47h,2d,7d,0s");
  });

  t.test("streamStatus: connecting, live, stale (failing or old), delayed hook, offline", a => {
    const s = o => ({ lastOkAt: null, failures: 0, delayMin: null, ...o });
    a.eq(streamStatus(s({}), T0, 60000).kind, "connecting");
    a.eq(streamStatus(s({ failures: 1 }), T0, 60000).kind, "offline", "failed, never succeeded");
    a.eq(streamStatus(s({ lastOkAt: T0 - 5000 }), T0, 60000).kind, "live");
    const st = streamStatus(s({ lastOkAt: T0 - 75000, failures: 1 }), T0, 60000);
    a.eq(st.kind, "stale", "failing"); a.eq(st.age, 75000, "age");
    a.eq(streamStatus(s({ lastOkAt: T0 - 181000 }), T0, 60000).kind, "stale", "no failure but older than 3 periods");
    a.eq(streamStatus(s({ lastOkAt: T0 - 5000, delayMin: 10 }), T0, 60000).kind, "delayed", "item 8 delayMin");
    a.eq(streamStatus(s({ lastOkAt: T0 - 5000 }), T0, 60000, false).kind, "offline", "navigator offline");
  });

  t.test("feedView: pill text/class, tooltip, banner after 3 consecutive failures, cleared on success", a => {
    const h = createFeedHealth();
    let v = feedView(h, { now: T0, periods: PERIODS });
    a.eq(v.text, "connecting…"); a.eq(v.cls, "");
    h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0);
    v = feedView(h, { now: T0 + 2000, periods: PERIODS });
    a.eq(v.kind, "live"); a.eq(v.cls, "ok"); a.eq(v.text, "LIVE · local proxy");
    a.ok(/Source: local proxy/.test(v.title) && /Chart: last update/.test(v.title) && /Cache: n\/a/.test(v.title), "tooltip lines");
    a.eq(v.banner, null, "no banner");
    // server stopped: the daily chart poll fails at +60 s, the watchlist at +30/+60/+90 s
    h.fail("watch", T0 + 30000, netErr());
    v = feedView(h, { now: T0 + 30000, periods: PERIODS });
    a.eq(v.kind, "stale", "first failed poll"); a.eq(v.text, "STALE 30s"); a.eq(v.cls, "warn");
    a.ok(/1 failed attempt/.test(v.title) && /Last error: Failed to fetch/.test(v.title), "tooltip names the failure");
    h.fail("live", T0 + 60000, netErr()); h.fail("watch", T0 + 60000, netErr());
    a.eq(feedView(h, { now: T0 + 61000, periods: PERIODS }).text, "STALE 1m", "age rises");
    a.eq(feedView(h, { now: T0 + 61000, periods: PERIODS }).banner, null, "2 failures: no banner yet");
    h.fail("watch", T0 + 90000, netErr());
    v = feedView(h, { now: T0 + 90000, periods: PERIODS });
    a.ok(v.banner && v.banner.stream === "watch" && v.banner.failures === BANNER_AFTER && v.banner.since === T0, "banner at 3");
    h.ok("watch", T0 + 120000);
    v = feedView(h, { now: T0 + 120000, periods: PERIODS });
    a.eq(v.banner, null, "watch success clears its banner");
    a.eq(v.kind, "stale", "chart still failing (1)");
    h.ok("live", T0 + 125000);
    v = feedView(h, { now: T0 + 125000, periods: PERIODS });
    a.eq(v.kind, "live", "both recovered"); a.eq(v.text, "LIVE · local proxy");
    // item 8 hooks
    h.note("chart", { delayMin: 10, cache: "hit" });
    v = feedView(h, { now: T0 + 126000, periods: PERIODS });
    a.eq(v.text, "DELAYED 10m"); a.eq(v.cls, "warn"); a.ok(/Cache: hit/.test(v.title), "cache in tooltip");
    a.eq(feedView(h, { now: T0 + 126000, periods: PERIODS, online: false }).text, "OFFLINE");
    a.eq(feedView(h, { now: T0 + 126000, periods: PERIODS, online: false }).cls, "bad");
    // empty watchlist does not count
    const h2 = createFeedHealth(); h2.ok("chart", T0);
    for(let i = 0; i < 3; i++) h2.fail("watch", T0, netErr());
    a.eq(feedView(h2, { now: T0, periods: PERIODS, active: { watch: false } }).kind, "live", "inactive watchlist ignored");
  });

  t.test("carryLogicalRange: right edge stays pinned when bars fill a gap; mid-history view keeps its bars", a => {
    const days = n => Array.from({ length: n }, (_, i) => 1790000000 + i * 86400);
    const old = days(100);
    // 7-day gap filled: 5 new trading bars appended, 5 dropped at the left (range=1y window moved)
    const fresh = days(105).slice(5);
    const r1 = carryLogicalRange({ from: 60.5, to: 103 }, old, fresh);   // right edge in view (rightOffset 4)
    a.near(r1.to, 103, 1e-9, "same right offset from the new last bar"); a.near(r1.from, 60.5, 1e-9, "same width");
    const r2 = carryLogicalRange({ from: 20.25, to: 50.25 }, old, fresh); // looking at history
    a.near(r2.from, 15.25, 1e-9, "the view is now 5 indices earlier"); a.near(r2.to, 45.25, 1e-9);
    a.eq(fresh[Math.floor(r2.from)], old[20], "same bar on the left edge");
    a.eq(fresh[Math.floor(r2.to)], old[50], "same bar on the right edge");
    const r3 = carryLogicalRange({ from: 10, to: 40 }, old, days(100).concat([1790000000 + 100 * 86400]));
    a.near(r3.from, 10, 1e-9, "only appended: history view unchanged");
    const s = ["2026-11-02","2026-11-03","2026-11-04"], s2 = ["2026-11-03","2026-11-04","2026-11-05","2026-11-06"];
    const r4 = carryLogicalRange({ from: 0, to: 1 }, s, s2);
    a.near(r4.from, -1, 1e-9, "string times: left bar 2026-11-02 is gone, view stays on the same dates");
    a.near(r4.to, 0, 1e-9, "right edge still 2026-11-03");
    a.eq(carryLogicalRange(null, old, fresh), null, "no range");
    a.eq(carryLogicalRange({ from: 0, to: 1 }, [], fresh), null, "no old bars");
  });

  t.test("recoveredElsewhere: a stream backing off retries once another stream gets through", a => {
    const h = createFeedHealth();
    h.ok("chart", T0); h.ok("watch", T0);
    h.fail("live", T0 + 60000, netErr()); h.fail("watch", T0 + 90000, netErr());
    a.eq(recoveredElsewhere(h).join(","), "", "both failing: nothing to kick");
    h.ok("watch", T0 + 100000);
    a.eq(recoveredElsewhere(h).join(","), "chart", "watch back -> retry chart now");
    h.fail("live", T0 + 100500, netErr());
    a.eq(recoveredElsewhere(h).join(","), "", "the retry failed again: no loop");
    h.ok("live", T0 + 101000);
    a.eq(recoveredElsewhere(h).join(","), "", "all healthy");
  });

  t.test("looksLikeWake: heartbeat gaps", a => {
    a.ok(!looksLikeWake(null, T0, 1000), "first beat");
    a.ok(!looksLikeWake(T0, T0 + 1200, 1000), "normal");
    a.ok(!looksLikeWake(T0, T0 + 30000, 1000), "throttled timer, under the slack");
    a.ok(looksLikeWake(T0, T0 + 3600000, 1000), "an hour asleep");
  });

  /* ---- fix round 1 ---- */
  const sp = s => s.replace(/\s/g, " ");     // ICU may put U+202F before AM/PM
  const LOADED = { loadedSeq: 4, loadSeq: 4, hasCandles: true, hasChart: true, busy: false };

  t.test("health: lastOutcome per channel (ok / failure / neutral; an abort leaves it)", a => {
    const h = createFeedHealth();
    a.eq(h.channel("chart").lastOutcome, null, "nothing yet");
    h.fail("chart", T0, netErr()); a.eq(h.channel("chart").lastOutcome, "failure");
    h.fail("chart", T0 + 1, abortError()); a.eq(h.channel("chart").lastOutcome, "failure", "abort ignored");
    h.fail("chart", T0 + 2, httpErr(404)); a.eq(h.channel("chart").lastOutcome, "neutral");
    h.ok("chart", T0 + 3); a.eq(h.channel("chart").lastOutcome, "ok");
    h.fail("live", T0 + 4, netErr());
    a.eq(h.channel("chart").lastOutcome, "ok", "per channel"); a.eq(h.channel("live").lastOutcome, "failure");
  });

  t.test("chartAction: live / quiet on a loaded view, nothing while a load is in flight", a => {
    const h = createFeedHealth(); h.ok("chart", T0);
    a.ok(chartViewLoaded(LOADED), "loaded");
    a.eq(chartAction(LOADED, h, T0 + 5000, 15000), "live");
    a.eq(chartAction(LOADED, h, T0 + 46000, 15000), "quiet", "older than 3 intraday periods");
    a.eq(chartAction({ ...LOADED, busy: true }, h, T0 + 46000, 15000), "none", "a request is out on the chart channel");
    a.eq(chartAction({ ...LOADED, loadSeq: 5, busy: true }, h, T0 + 5000, 15000), "none", "a user load is in flight");
  });

  t.test("chartAction, item 27 fix round 2: a saved copy shorter than the view's span on screen (`short`) is reloaded quietly, open or closed, fresh or not; nothing while a load is out", a => {
    const h = createFeedHealth(); h.ok("chart", T0);
    const S = { ...LOADED, short: true };
    a.eq(chartAction(S, h, T0 + 5000, 15000), "quiet", "fresh data: still the span's load, not a live tick");
    a.eq(chartAction(S, h, T0 + 5000, 15000, { current: true }), "quiet", "a closed market current as of its close too");
    a.eq(chartAction({ ...S, busy: true }, h, T0 + 5000, 15000), "none");
    a.eq(chartAction({ ...LOADED, short: false }, h, T0 + 5000, 15000, { current: true }), "none", "(a covered copy: as before)");
  });

  t.test("chartAction: a load the feed failed is retried (first load at page open, click during an outage)", a => {
    // A: server up, network down when the page opens: the first load gets HTTP 502, no bars
    const hA = createFeedHealth(); hA.fail("chart", T0, httpErr(502));
    const boot = { loadedSeq: 0, loadSeq: 1, hasCandles: false, hasChart: false, busy: false };
    a.ok(!chartViewLoaded(boot));
    a.eq(chartAction(boot, hA, T0 + 15000, 15000), "reload", "the poll sends a real request");
    a.eq(chartAction({ ...boot, busy: true }, hA, T0 + 15000, 15000), "none", "but not while one is out");
    hA.ok("watch", T0 + 20000);                                   // network back: the watchlist gets through
    a.eq(recoveredElsewhere(hA).join(","), "chart", "the chart is kicked");
    a.eq(chartAction(boot, hA, T0 + 20000, 15000), "reload", "and the kicked run reloads (it used to send nothing)");
    hA.ok("chart", T0 + 20100);                                   // the retried load succeeds
    a.eq(chartAction({ loadedSeq: 2, loadSeq: 2, hasCandles: true, hasChart: true, busy: false }, hA, T0 + 21000, 15000), "live");
    // B: server stopped, the user clicks another symbol: the old bars stay, loadedSeq !== loadSeq
    const hB = createFeedHealth(); hB.ok("chart", T0);
    for(let i = 1; i <= 5; i++) hB.fail("live", T0 + i * 15000, netErr());
    hB.fail("chart", T0 + 90000, netErr());
    const clicked = { loadedSeq: 3, loadSeq: 4, hasCandles: true, hasChart: true, busy: false };
    a.eq(chartAction(clicked, hB, T0 + 91000, 15000), "reload");
    a.eq(nextPollDelay(15000, hB.failures("chart")), 120000, "on the backoff schedule (6 failures: cap)");
    hB.fail("chart", T0 + 210000, netErr());
    a.eq(chartAction(clicked, hB, T0 + 211000, 15000), "reload", "a failed retry keeps retrying");
  });

  t.test("chartAction / chartStreamActive, item 39 part 2 fix round 1: a layout cell's failed load is judged by its own chart channel (chart:c2), not the page chart's", a => {
    const h = createFeedHealth();
    h.ok("chart", T0);                                            // the page chart's load: fine
    h.fail("chart:c2", T0 + 1000, httpErr(502));                  // cell c2's first load: Yahoo did not answer
    const boot = { loadedSeq: 0, loadSeq: 1, hasCandles: false, hasChart: false, busy: false };
    a.eq(chartAction(boot, h, T0 + 20000, 15000, null, "chart:c2"), "reload", "c2 is retried by the scheduler");
    a.eq(chartAction(boot, h, T0 + 20000, 15000), "none", "(the page chart's channel: its load was fine)");
    a.eq(chartStreamActive(boot, h, "chart:c2"), true, "c2 being retried counts for the pill");
    a.eq(chartStreamActive(boot, h), false);
    h.fail("chart:c3", T0 + 2000, httpErr(404));                  // an unknown symbol in c3: nothing polls it
    a.eq(chartAction(boot, h, T0 + 20000, 15000, null, "chart:c3"), "none");
    h.ok("chart:c2", T0 + 30000);
    a.eq(chartAction(boot, h, T0 + 31000, 15000, null, "chart:c2"), "none", "a success on it: no retry");
  });

  t.test("chartAction: a view that failed without a feed outage is not polled (404, 200 with no bars)", a => {
    const hC = createFeedHealth(); hC.ok("chart", T0); hC.fail("chart", T0 + 1000, httpErr(404));
    const failed = { loadedSeq: 3, loadSeq: 4, hasCandles: true, hasChart: true, busy: false };
    a.eq(chartAction(failed, hC, T0 + 200000, 60000), "none", "unknown symbol");
    const hD = createFeedHealth(); hD.ok("chart", T0);       // the request answered, the parse found no bars
    a.eq(chartAction({ loadedSeq: 5, loadSeq: 5, hasCandles: false, hasChart: true, busy: false }, hD, T0 + 999999, 60000), "none", "no bars");
    a.eq(chartAction({ ...failed, loadedSeq: 4 }, createFeedHealth(), T0, 60000), "live", "loaded view, nothing recorded yet");
  });

  t.test("chartStreamActive: a 404 view drops the chart out of the pill, so a healthy feed never reads STALE", a => {
    const h = createFeedHealth(); h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0);
    h.fail("chart", T0 + 1000, httpErr(404));
    for(let ms = 30000; ms <= 180000; ms += 30000) h.ok("watch", T0 + ms);   // watchlist keeps working
    const view = { loadedSeq: 3, loadSeq: 4, hasCandles: true, hasChart: true, busy: false };
    a.ok(!chartStreamActive(view, h), "inactive");
    a.eq(feedView(h, { now: T0 + 190000, periods: PERIODS }).kind, "stale", "control: the frozen chart age alone reads STALE");
    const v = feedView(h, { now: T0 + 190000, periods: PERIODS, active: { chart: chartStreamActive(view, h) } });
    a.eq(v.text, "LIVE · local proxy", "pill follows the watchlist");
    a.ok(!/Chart:/.test(v.title), "no chart line in the tooltip");
    a.ok(!chartStreamActive({ ...view, busy: true }, h), "the next symbol's load in flight: still out (no STALE flash)");
    a.ok(chartStreamActive({ ...view, loadedSeq: 4 }, h), "a loaded view counts");
    a.ok(chartStreamActive({ ...view, loadedSeq: 4, busy: true }, h), "a quiet catch-up in flight (view stays loaded) counts");
    const hF = createFeedHealth(); hF.ok("chart", T0); hF.fail("chart", T0 + 1000, netErr());
    a.ok(chartStreamActive(view, hF), "a feed failure keeps it in: it is retried and must show STALE");
    a.ok(chartStreamActive({ ...view, busy: true }, hF), "also while that retry is out");
    // D -> 5m: the daily data is 50 s old, the 5m threshold is 45 s; during the 5m load the pill must not read STALE
    const hI = createFeedHealth(); hI.ok("chart", T0, { source: "local proxy" }); hI.ok("watch", T0 + 40000);
    const switching = { loadedSeq: 6, loadSeq: 7, hasCandles: true, hasChart: true, busy: true };
    a.eq(feedView(hI, { now: T0 + 50000, periods: { chart: 15000, watch: 30000 },
      active: { chart: chartStreamActive(switching, hI) } }).kind, "live", "interval switch in flight");
    const hN = createFeedHealth(); hN.ok("chart", T0);
    a.ok(!chartStreamActive({ loadedSeq: 5, loadSeq: 5, hasCandles: false, hasChart: true, busy: false }, hN), "200 with no bars");
  });

  t.test("feedView tooltip: each stream that is behind names its own next try", a => {
    const h = createFeedHealth(); h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0);
    h.ok("live", T0 + 60000);                                       // chart polls fine
    h.fail("watch", T0 + 30000, netErr()); h.fail("watch", T0 + 60000, netErr());
    const v = feedView(h, { now: T0 + 61000, periods: { chart: 15000, watch: 30000 }, nextIn: { chart: 14000, watch: 59000 } });
    a.eq(v.text, "STALE 1m", "the watchlist makes the pill stale");
    const lines = v.title.split("\n");
    const w = lines.find(l => l.startsWith("Watchlist:")), c = lines.find(l => l.startsWith("Chart:"));
    a.ok(/· 2 failed attempts · next try in 59s$/.test(w), "watchlist countdown: " + w);
    a.ok(!/next try/.test(c), "healthy chart line has none: " + c);
    a.ok(!/^Next try/m.test(v.title), "no stream-less countdown line");
  });

  t.test("bannerText: the count belongs to the stream it names, age and date on the last update", a => {
    const at = new Date(2026, 10, 14, 15, 42, 5).getTime(), now = new Date(2026, 10, 14, 15, 45, 5).getTime();
    const h = createFeedHealth(); h.ok("chart", at); h.ok("watch", at);
    h.fail("live", at + 60000, netErr());
    for(let i = 1; i <= 4; i++) h.fail("watch", at + i * 30000, netErr());
    let v = feedView(h, { now, periods: PERIODS });
    a.eq(sp(bannerText(v, now, 30000)),
      "Watchlist quotes are not updating: 4 failed attempts in a row (last update 3:42:05 PM, 3m ago). Chart: 1 failed attempt. Next try in 30s.");
    const h2 = createFeedHealth(); h2.ok("chart", at); h2.ok("watch", at);
    for(let i = 1; i <= 3; i++) h2.fail("live", at + i * 15000, netErr());
    v = feedView(h2, { now, periods: PERIODS });
    a.eq(sp(bannerText(v, now, 60000)),
      "Chart data is not updating: 3 failed attempts in a row (last update 3:42:05 PM, 3m ago). Next try in 1m.", "chart only");
    const h3 = createFeedHealth(); for(let i = 0; i < 3; i++) h3.fail("chart", at, netErr());
    v = feedView(h3, { now, periods: PERIODS });
    a.eq(sp(bannerText(v, now, 15000)), "Chart data is not updating: 3 failed attempts in a row (no data received yet). Next try in 15s.");
    a.eq(bannerText(feedView(createFeedHealth(), { now, periods: PERIODS }), now, 0), "", "no banner, no text");
    // an outage that spans days
    const yday = new Date(2026, 10, 13, 15, 42, 5).getTime();
    a.eq(sp(clockAt(at, now)), "3:42:05 PM", "today: time only");
    a.eq(sp(clockAt(yday, now)), "Nov 13, 3:42:05 PM", "another day: with the date");
    a.eq(sp(clockAt(new Date(2025, 11, 31, 23, 0, 0).getTime(), now)), "Dec 31, 2025, 11:00:00 PM", "another year");
    const h4 = createFeedHealth(); h4.ok("chart", yday); h4.ok("watch", now);
    for(let i = 0; i < 3; i++) h4.fail("chart", now - 1000, netErr());
    a.ok(/last update Nov 13, 3:42:05 PM, 24h ago/.test(sp(bannerText(feedView(h4, { now, periods: PERIODS }), now, 0))), "date and age in the banner");
  });

  t.test("final audit A3: with the PC's clock 81 s slow (feedView / bannerText `clock`) the pill's 'as of', its tooltip's times and the banner's last update read the data source's time; the ages stand; clockOffText", a => {
    const at = new Date(2026, 10, 14, 15, 59, 39).getTime(), now = at + 3 * 3600000;   // the data fetched at the PC's 3:59:39 PM
    const h = createFeedHealth(); h.ok("chart", at); h.ok("watch", now - 1000);
    const opts = { now, periods: { chart: Infinity, watch: 30000 }, active: { chart: true, watch: true }, closed: { chart: true } };
    const v0 = feedView(h, opts), v = feedView(h, { ...opts, clock: 81000 });
    a.eq(sp(v0.text), "CLOSED · as of 3:59 PM", "the PC's own clock (clock 0)");
    a.eq(sp(v.text), "CLOSED · as of 4:01 PM", "by the source's clock");
    a.ok(/Chart: .*last update 4:01:00 PM \(3h ago\)/.test(sp(v.title)), v.title);
    a.eq(feedView(h, { ...opts, closed: {}, manual: true, clock: 81000 }).text.replace(/\s/g, " "), "MANUAL · as of 4:01 PM");
    const f = createFeedHealth(); f.ok("chart", at); for(let i = 1; i <= 3; i++) f.fail("live", at + i * 15000, netErr());
    const vb = feedView(f, { now: at + 180000, periods: PERIODS, clock: 81000 });
    a.eq(sp(bannerText(vb, at + 180000, 60000, 81000)), "Chart data is not updating: 3 failed attempts in a row (last update 4:01:00 PM, 3m ago). Next try in 1m.");
    a.ok(/last update 3:59:39 PM/.test(sp(bannerText(vb, at + 180000, 60000))), "without it, the PC's");
    const lw = createFeedHealth(); lw.ok("watch", at);                  // no stream counted: the last answer's line
    a.ok(/Last answer from the feed: 4:01:00 PM \(5s ago\)/.test(sp(feedView(lw, { now: at + 5000, active: { chart: false, watch: false }, clock: 81000 }).title)));
    a.eq([clockOffText(0), clockOffText(4999), clockOffText(-4999), clockOffText(81320), clockOffText(-12000), clockOffText(125000), clockOffText(180000), clockOffText(NaN)].join("|"),
         "|||81 s slow|12 s fast|2 min 5 s slow|3 min slow|", "said from CLOCK_SAY_MS on");
    a.eq(CLOCK_SAY_MS, 5000);
  });

  t.test("feedAnnouncement: changes with the state, never with the ticking age or count", a => {
    a.eq(feedAnnouncement(feedView(createFeedHealth(), { now: T0, periods: PERIODS })), "", "connecting: silent");
    const h = createFeedHealth(); h.ok("chart", T0); h.ok("watch", T0);
    a.eq(feedAnnouncement(feedView(h, { now: T0 + 1000, periods: PERIODS })), "Data feed live.");
    h.fail("watch", T0 + 30000, netErr());
    const s1 = feedAnnouncement(feedView(h, { now: T0 + 31000, periods: PERIODS }));
    const s2 = feedAnnouncement(feedView(h, { now: T0 + 59000, periods: PERIODS }));
    a.eq(s1, "Data feed stale."); a.eq(s2, s1, "age 31s -> 59s: same announcement");
    h.fail("watch", T0 + 60000, netErr()); h.fail("watch", T0 + 90000, netErr());
    const b3 = feedAnnouncement(feedView(h, { now: T0 + 91000, periods: PERIODS }));
    a.eq(b3, "Data feed stale. Watchlist quotes are not updating; Retry is above the chart.", "banner appears");
    h.fail("watch", T0 + 150000, netErr());
    a.eq(feedAnnouncement(feedView(h, { now: T0 + 151000, periods: PERIODS })), b3, "4th failure: unchanged");
    h.ok("watch", T0 + 200000); h.ok("live", T0 + 200000);
    a.eq(feedAnnouncement(feedView(h, { now: T0 + 201000, periods: PERIODS })), "Data feed live.", "recovery is announced");
  });

  t.test("data source: a stopped server is a feed failure and a restarted one is used again", async a => {
    let up = true, calls = 0;
    const ok = body => ({ ok: true, status: 200, json: async () => body, headers: { get: () => null } });
    const src = createSource({ fetchImpl: async url => {
      calls++;
      if(!up) throw netErr();
      return ok(url === "/api/health" ? { ok: true } : { chart: {} });
    } });
    a.ok((await src.request({ api: "chart?x", yahoo: "v8/x" }, null)).data.chart, "running");
    up = false;
    let err = null;
    try{ await src.request({ api: "chart?x", yahoo: "v8/x" }, null); }catch(e){ err = e; }
    a.ok(err instanceof TypeError && isFeedFailure(err), "the network error reaches the caller (counted as a feed failure)");
    up = true;
    const d = await src.request({ api: "chart?x", yahoo: "v8/x" }, null);
    a.ok(d.data.chart && d.source === "local server", "restarted server is used again");
    a.eq(calls, 4, "health once, then one attempt each");
    const s404 = createSource({ fetchImpl: async url => url === "/api/health" ? ok({ ok: true })
      : { ok: false, status: 404, json: async () => ({}), headers: { get: () => null } } });
    const e404 = await s404.request({ api: "chart?x", yahoo: null }, null).catch(e => e);
    a.eq(e404.status, 404, "HTTP status carried on the error");
  });

  t.test("item 8: an answer served stale is a failure with its age; cache line in the tooltip", a => {
    const e = servedStaleError(185);
    a.ok(isFeedFailure(e) && e.status === 503 && e.stale, "counts like the 5xx it replaced");
    a.eq(e.message, "Yahoo is not answering; the server sent its last good copy (3m old)");
    a.eq(servedStaleError(null).message, "Yahoo is not answering; the server sent its last good copy");
    a.ok(!isNoAnswer(e), "the server answered: never 'start the server again'");
    a.eq(loadErrorHint(e, false), RETRY_HINT);
    a.eq(cacheLine(null), "Cache: n/a");
    a.eq(cacheLine({ cache: null }), "Cache: n/a", "the /yahoo/ passthrough of an older server");
    a.eq(cacheLine({ cache: "miss", cacheAge: 0 }), "Cache: miss");
    a.eq(cacheLine({ cache: "hit", cacheAge: 2 }), "Cache: hit (2s old)");
    a.eq(cacheLine({ cache: "stale", cacheAge: 3600 }), "Cache: stale (served copy 1h old)");
    a.eq(cacheLine({ cache: "stale" }), "Cache: stale");
    // the way api.js records it: the data is used, the stream counts a failure, the pill reads STALE
    const h = createFeedHealth();
    h.ok("chart", T0, { source: "local server" }); h.note("chart", { cache: "miss", cacheAge: 0 });
    h.fail("live", T0 + 15000, servedStaleError(15)); h.note("live", { cache: "stale", cacheAge: 15 });
    const v = feedView(h, { now: T0 + 16000, periods: { chart: 15000, watch: 30000 } });
    a.eq(v.kind, "stale"); a.eq(v.text, "STALE 16s", "age from the last fresh answer");
    a.ok(/Cache: stale \(served copy 15s old\)/.test(v.title), "tooltip names the stale copy");
    a.ok(/Last error: Yahoo is not answering/.test(v.title));
    h.ok("live", T0 + 30000, { source: "local server" }); h.note("live", { cache: "hit", cacheAge: 1 });
    const v2 = feedView(h, { now: T0 + 30500, periods: { chart: 15000, watch: 30000 } });
    a.eq(v2.text, "LIVE · local server"); a.ok(/Cache: hit \(1s old\)/.test(v2.title));
  });

  // ---- item 8, fix round 2: a stale copy can be older than what is on screen ----
  // AAPL 5m as the server sees it: the view's full-range copy (range=5d) is from its first load at
  // S0; live ticks (range=1d) moved the screen on for 2 hours to S1. In an outage the quiet reload
  // of range=5d is answered with the S0 copy (X-CD-Cache: stale, X-CD-Age 7260).
  const S0 = 1794700800, S1 = S0 + 7200;                     // seconds
  const yahoo5m = (endTs, n) => {
    const ts = Array.from({ length: n }, (_, i) => endTs - (n - 1 - i) * 300);
    const px = ts.map(x => 100 + (x % 997) / 100);
    return { meta: { symbol: "AAPL", exchangeTimezoneName: "America/New_York", gmtoffset: -18000,
                     regularMarketTime: endTs + 77, regularMarketPrice: px[px.length - 1] },
             timestamp: ts, indicators: { quote: [{ open: px, high: px.map(p => p + 1), low: px.map(p => p - 1), close: px, volume: ts.map(() => 1000) }] } };
  };
  const VIEW = { symbol: "AAPL", interval: "5m", range: "5d", prepost: false };

  t.test("fix round 2: a quiet reload answered with an older stale copy keeps the candles and meta; a fresh answer replaces them", a => {
    const first = yahoo5m(S0, 1441);                          // the S0 body the server still holds
    const screen = { meta: { ...first.meta }, candles: parseCandles(first, "5m"), view: VIEW };
    // 24 live ticks merged since: 24 more bars, and Object.assign(state.meta, liveMeta)
    const tick = yahoo5m(S1, 288);
    mergeLive(screen.candles, parseCandles(tick, "5m"));
    Object.assign(screen.meta, tick.meta);
    a.eq(screen.candles.length, 1465, "screen has the 24 merged bars");
    // loader.js loadChart's decision: chartLoadAction, then chartLoadStep (the same two calls);
    // only "apply" replaces the screen's candles/meta ("keep" returns, "screen" rebuilds from them)
    const load = (ans, quiet) => {
      const cs = parseCandles(ans.body, "5m");
      const shown = screen.candles.length ? { view: screen.view, asOf: chartAsOf(screen.meta, screen.candles) } : null;
      const act = chartLoadAction(VIEW, shown, ans.cache, chartAsOf(ans.body.meta, cs));
      if(chartLoadStep(quiet, act) === "apply"){ screen.meta = ans.body.meta; screen.candles = cs; screen.view = VIEW; }
      return act;
    };
    const before = { n: screen.candles.length, last: screen.candles.at(-1).ts, price: screen.meta.regularMarketPrice, rmt: screen.meta.regularMarketTime };
    a.eq(load({ body: first, cache: "stale" }, true), "older", "the S0 copy is older than the screen");
    for(let i = 0; i < 5; i++) load({ body: first, cache: "stale" }, true);   // every backoff tick of the outage
    a.eq(screen.candles.length, before.n, "no bars dropped");
    a.eq(screen.candles.at(-1).ts, before.last, "last bar kept");
    a.eq(screen.meta.regularMarketPrice, before.price, "header price kept");
    a.eq(screen.meta.regularMarketTime, before.rmt, "quote time kept");
    a.eq(load({ body: first, cache: "stale" }, false), "older", "a theme/chart-type rebuild of the same view keeps the screen's bars too");
    a.eq(screen.candles.length, before.n);
    // the same body answered fresh (hit, miss, or the /yahoo/ fallback with no header) replaces
    for(const cache of ["miss", "hit", null]) a.eq(chartLoadAction(VIEW, { view: VIEW, asOf: chartAsOf(screen.meta, screen.candles) }, cache, chartAsOf(first.meta, parseCandles(first, "5m"))), "apply", `fresh (${cache})`);
    const newer = yahoo5m(S1 + 300, 1441);
    a.eq(load({ body: newer, cache: "miss" }, true), "apply");
    a.eq(screen.candles.at(-1).ts, S1 + 300, "a fresh answer still replaces the bars");
    a.eq(screen.meta.regularMarketTime, S1 + 377, "and the meta");
    // a stale copy that is not older is used: equal (the normal outage tick) or newer (another tab fetched it)
    const asOf = chartAsOf(screen.meta, screen.candles);
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", asOf), "same", "equal: the normal outage answer");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { ...asOf }), "same", "equal markers, another object");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { lastTs: asOf.lastTs, marketTime: asOf.marketTime + 1 }), "apply", "same bar, newer quote");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf: { lastTs: asOf.lastTs, marketTime: null } }, "stale", asOf), "apply", "the copy has a quote time the screen lacks");
    // a quiet load answered with the same stale copy keeps the very same arrays (no rebuild); a rebuild applies it
    const keep = screen.candles, keepMeta = screen.meta;
    const same = { body: newer, cache: "stale" };
    for(let i = 0; i < 5; i++) a.eq(load(same, true), "same", `outage tick ${i}`);
    a.ok(screen.candles === keep && screen.meta === keepMeta, "quiet + same: the screen's objects are untouched");
    a.eq(load(same, false), "same");
    a.ok(screen.candles !== keep, "a theme/chart-type rebuild of the same view uses the equal copy");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { lastTs: asOf.lastTs + 300, marketTime: asOf.marketTime + 300 }), "apply", "newer");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { lastTs: asOf.lastTs, marketTime: asOf.marketTime - 1 }), "older", "same last bar, older quote");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { lastTs: asOf.lastTs - 300, marketTime: asOf.marketTime + 9 }), "older", "older last bar");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", chartAsOf(first.meta, [])), "older", "a stale copy with no bars");
    a.eq(chartLoadAction(VIEW, { view: VIEW, asOf }, "stale", { lastTs: asOf.lastTs + 300, marketTime: null }), "older", "missing quote time cannot prove it is not older");
    // another view's bars on screen (symbol/interval/range/prepost change), or none: the stale copy beats an empty chart
    for(const other of [{ ...VIEW, symbol: "MSFT" }, { ...VIEW, interval: "15m" }, { ...VIEW, range: "1mo" }, { ...VIEW, prepost: true }])
      a.eq(chartLoadAction(other, { view: VIEW, asOf }, "stale", chartAsOf(first.meta, parseCandles(first, "5m"))), "apply", JSON.stringify(other));
    a.eq(chartLoadAction(VIEW, null, "stale", { lastTs: 1, marketTime: 1 }), "apply", "nothing on screen");
    a.eq(chartLoadAction(VIEW, { view: null, asOf }, "stale", { lastTs: 1, marketTime: 1 }), "apply", "screen view unknown");
    a.ok(sameChartView(VIEW, { ...VIEW }) && !sameChartView(VIEW, null) && sameChartView({ ...VIEW, prepost: undefined }, VIEW), "sameChartView");
  });

  t.test("fix round 3: chartLoadStep, the loader's branch on chartLoadAction's verdict", a => {
    // quiet catch-up (outage backoff ticks): only a usable newer/fresh answer touches the chart
    a.eq(chartLoadStep(true, "apply"), "apply", "quiet + apply: replace and rebuild");
    a.eq(chartLoadStep(true, "same"), "keep", "quiet + same: the chart is not destroyed and rebuilt");
    a.eq(chartLoadStep(true, "older"), "keep", "quiet + older: the newer screen stays");
    // any other load of the view (theme, chart type, Retry) always rebuilds
    a.eq(chartLoadStep(false, "apply"), "apply");
    a.eq(chartLoadStep(false, "same"), "apply", "a rebuild uses the equal copy");
    a.eq(chartLoadStep(false, "older"), "screen", "a rebuild from an older copy keeps the screen's bars");
  });

  t.test("fix round 2: live ticks and watchlist rows skip a stale copy older than the screen (staleNotOlder)", a => {
    // the rarer variant: the live-range copy is from an earlier visit to this view, older than its fresh load
    const fresh = yahoo5m(S1, 1441), old = yahoo5m(S0, 288);
    const scr = chartAsOf(fresh.meta, parseCandles(fresh, "5m"));
    a.ok(!staleNotOlder(scr, chartAsOf(old.meta, parseCandles(old, "5m"))), "older live copy: no meta assign, no merge");
    a.ok(staleNotOlder(scr, chartAsOf(yahoo5m(S1, 288).meta, parseCandles(yahoo5m(S1, 288), "5m"))), "the normal outage tick (same as the screen) still merges");
    a.eq(JSON.stringify(chartAsOf({}, [])), JSON.stringify({ lastTs: null, marketTime: null }));
    a.eq(chartAsOf({ regularMarketTime: "x" }, [{ ts: 5 }]).marketTime, null, "non-numbers are missing");
    // watchlist rows: {lastTs: last spark timestamp}
    a.ok(!staleNotOlder({ lastTs: 1000 }, { lastTs: 900 }), "older row skipped");
    a.ok(staleNotOlder({ lastTs: 1000 }, { lastTs: 1000 }) && staleNotOlder({ lastTs: 1000 }, { lastTs: 1300 }), "equal / newer used");
    a.ok(staleNotOlder({ lastTs: undefined }, { lastTs: 900 }), "row painted before rows kept a time");
    a.ok(!staleNotOlder({ lastTs: 1000 }, { lastTs: null }), "no timestamp in the copy");
    a.ok(staleNotOlder(null, { lastTs: null }), "new row");
  });

  t.test("fix round 2: the pill's age is the age of the data on screen (a stale copy shown for a new view)", a => {
    const P = { chart: 15000, watch: 30000 };
    const h = createFeedHealth();
    h.ok("live", T0, { source: "local server" });             // the previous view's last fresh tick
    // the user opens another view in the outage: answered with a 2 h old copy, which is shown
    h.fail("chart", T0 + 5000, servedStaleError(7260));
    h.note("chart", { cache: "stale", cacheAge: 7260 });
    const ctrl = feedView(h, { now: T0 + 6000, periods: P });
    a.eq(ctrl.text, "STALE 6s", "control: without the shown copy the pill counts from the old view's tick");
    a.eq(chartAction(LOADED, h, T0 + 20000, 15000), "live", "control: and a live tick would leave a 2 h hole");
    h.staleCopyShown("chart", T0 + 5000, 7260, false);
    a.eq(h.dataAt("chart"), T0 + 5000 - 7260000);
    a.eq(h.lastOkAt("chart"), T0, "lastOkAt itself is unchanged (scheduling, recovery)");
    const v = feedView(h, { now: T0 + 6000, periods: P });
    a.eq(v.text, "STALE 2h", "age of the copy on screen");
    a.ok(/Chart: last update .* \(2h ago\)/.test(v.title), v.title);
    a.eq(chartAction(LOADED, h, T0 + 20000, 15000), "quiet", "the next tick reloads the whole view");
    // a quiet reload answered with the same copy again (same view, not older): the age never moves back
    h.staleCopyShown("chart", T0 + 20000, 7275, true);
    a.eq(h.dataAt("chart"), T0 + 5000 - 7260000, "same copy, same time");
    // a fresh answer clears it
    h.ok("chart", T0 + 40000, { source: "local server" });
    a.eq(h.dataAt("chart"), T0 + 40000);
    a.eq(feedView(h, { now: T0 + 41000, periods: P }).text, "LIVE · local server");
    // same view, a copy a little older than the last fresh tick (market closed: same quote time): no jump back
    h.staleCopyShown("live", T0 + 55000, 20, true);
    a.eq(h.dataAt("chart"), T0 + 40000, "max(screen, copy) for the same view");
    h.staleCopyShown("live", T0 + 55000, 20, false);
    a.eq(h.dataAt("chart"), T0 + 35000, "a new view takes the copy's own time");
    h.staleCopyShown("chart", T0 + 56000, null, false);
    a.eq(h.dataAt("chart"), T0 + 35000, "unknown age: nothing recorded");
    a.eq(staleCopyAt(T0, 2), T0 - 2000); a.eq(staleCopyAt(T0, undefined), null);
    a.eq(streamDataAt({ lastOkAt: 5, shownAt: null }), 5); a.eq(streamDataAt({ lastOkAt: 5, shownAt: 3 }), 3);
    // a page opened during an outage that shows a stale copy reads STALE <age>, not OFFLINE
    const h2 = createFeedHealth();
    h2.fail("chart", T0, servedStaleError(600)); h2.staleCopyShown("chart", T0, 600, false);
    const v2 = feedView(h2, { now: T0 + 1000, periods: P, active: { watch: false } });
    a.eq(v2.text, "STALE 10m");
  });

  /* ---- fix round 2 ---- */

  // feed.js's schedule during an outage: dueAt = max(lastRun, lastOkAt, lastFailAt) + nextPollDelay,
  // the chart polls on "live", the watchlist on "watch". Returns every change of the live-region text
  // and of the banner's stream. `sticky` threads the previous banner stream back in, as render() does.
  function outage(chartPeriodMs, stopAt, minutes, sticky){
    const h = createFeedHealth(), period = { chart: chartPeriodMs, watch: 30000 };
    const lastRun = { chart: T0, watch: T0 };
    h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0 + 400);
    const dueAt = n => { const s = h.stream(n); return Math.max(lastRun[n], s.lastOkAt || 0, s.lastFailAt || 0) + nextPollDelay(period[n], s.failures); };
    let bannerStream = null, ann = null, shown = null;
    const anns = [], banners = [];
    for(let t = T0 + 1000; t <= T0 + minutes * 60000; t += 1000){
      for(const n of FEED_STREAMS) if(t >= dueAt(n)){
        const channel = n === "chart" ? "live" : "watch";
        if(t < T0 + stopAt) h.ok(channel, t); else h.fail(channel, t, netErr());
        lastRun[n] = t;
      }
      const v = feedView(h, { now: t, periods: period, ...(sticky ? { bannerStream } : {}) });
      bannerStream = v.banner ? v.banner.stream : null;
      const x = feedAnnouncement(v);
      if(x !== ann){ anns.push(x); ann = x; }
      if(bannerStream !== shown){ banners.push(bannerStream); shown = bannerStream; }
    }
    return { anns, banners };
  }

  t.test("banner keeps its stream through a long outage: the live region speaks 3 times, not every minute", a => {
    // the checker's runs: default daily chart (60 s) with the server stopped 10 s / 37 s after a good poll
    for(const stop of [10000, 37000]){
      const r = outage(60000, stop, 15, true);
      a.eq(r.anns.length, 3, `stop at +${stop / 1000}s: live, stale, banner — ${JSON.stringify(r.anns)}`);
      a.eq(r.anns[0], "Data feed live.");
      a.eq(r.anns[1], "Data feed stale.");
      a.ok(/not updating; Retry is above the chart\.$/.test(r.anns[2]), "then the banner, once");
      a.eq(r.banners.length, 1, `the banner never changes subject (${r.banners.join(",")})`);
    }
    const intraday = outage(15000, 10000, 15, true);
    a.eq(intraday.anns.length, 3, "intraday chart: " + JSON.stringify(intraday.anns));
    a.eq(intraday.banners.join(","), "chart", "the chart reaches 3 first and keeps the banner");
    // control: without the carry-over the subject flips about once a minute (the bug)
    a.ok(outage(60000, 10000, 15, false).anns.length >= 10, "control reproduces the flip");
  });

  t.test("banner stream: most failures first (tie: chart), kept while it qualifies, switches only when it recovers", a => {
    const h = createFeedHealth(); h.ok("chart", T0); h.ok("watch", T0);
    for(let i = 1; i <= 3; i++) h.fail("watch", T0 + i * 30000, netErr());
    let v = feedView(h, { now: T0 + 91000, periods: PERIODS });
    a.eq(v.banner.stream, "watch", "the first to reach 3");
    for(let i = 1; i <= 5; i++) h.fail("live", T0 + 90000 + i * 1000, netErr());
    a.eq(feedView(h, { now: T0 + 96000, periods: PERIODS }).banner.stream, "chart", "fresh pick: most failures");
    v = feedView(h, { now: T0 + 96000, periods: PERIODS, bannerStream: "watch" });
    a.eq(v.banner.stream, "watch", "kept: still 3 or more failures");
    a.eq(sp(bannerText(v, T0 + 96000, 0)).replace(/ \(.*?\)/, ""), "Watchlist quotes are not updating: 3 failed attempts in a row. Chart: 5 failed attempts. Next try in 0s.",
      "the other stream's count is still in the sentence");
    const before = feedAnnouncement(v);
    h.ok("watch", T0 + 100000);
    v = feedView(h, { now: T0 + 100000, periods: PERIODS, bannerStream: "watch" });
    a.eq(v.banner.stream, "chart", "the named stream recovered, the other is still failing");
    a.ok(feedAnnouncement(v) !== before && /^Data feed stale\. Chart data/.test(feedAnnouncement(v)), "a real change is announced");
    const tie = createFeedHealth(); tie.ok("chart", T0); tie.ok("watch", T0);
    for(let i = 0; i < 3; i++){ tie.fail("live", T0 + 1, netErr()); tie.fail("watch", T0 + 1, netErr()); }
    a.eq(feedView(tie, { now: T0 + 2, periods: PERIODS }).banner.stream, "chart", "tie: chart");
    a.eq(feedView(tie, { now: T0 + 2, periods: PERIODS, bannerStream: "watch", active: { watch: false } }).banner.stream, "chart",
      "a kept stream that is no longer active is dropped");
  });

  t.test("feedView with no active stream (empty watchlist and a 404 view or a new view loading): the feed's last word", a => {
    const OFF = { chart: false, watch: false };
    a.eq(feedView(createFeedHealth(), { now: T0, periods: PERIODS, active: OFF }).text, "connecting…", "nothing recorded yet");
    // the checker's case: every watchlist symbol removed, then ZZZZQQX9 + Enter -> HTTP 404
    const h = createFeedHealth(); h.ok("chart", T0, { source: "local proxy" }); h.ok("watch", T0);
    h.fail("chart", T0 + 5000, httpErr(404));
    const view404 = { loadedSeq: 3, loadSeq: 4, hasCandles: true, hasChart: true, busy: false };
    const act = { chart: chartStreamActive(view404, h), watch: false };
    a.ok(!act.chart, "the 404 view is not polled");
    let v = feedView(h, { now: T0 + 6000, periods: PERIODS, active: act });
    a.eq(v.text, "LIVE · local proxy", "the server answered: LIVE, not connecting…"); a.eq(v.cls, "ok");
    a.ok(/Last answer from the feed: .+ \(1s ago\)/.test(v.title), "tooltip says when the feed last answered: " + v.title);
    a.eq(v.banner, null);
    v = feedView(h, { now: T0 + 3600000, periods: PERIODS, active: act });
    a.eq(v.kind, "live", "an hour later: still LIVE (nothing polls it; no STALE-forever)");
    a.eq(feedAnnouncement(v), "Data feed live.");
    a.eq(feedView(h, { now: T0 + 6000, periods: PERIODS, active: act, online: false }).text, "OFFLINE", "browser offline");
    a.eq(h.stream("chart").lastOutcome, "neutral", "the stream records the 404 as its last word");
    a.eq(h.stream("chart").lastAt, T0 + 5000);
    // a new view's first load with an empty watchlist and a healthy feed stays LIVE (was "connecting…")
    const loading = { loadedSeq: 4, loadSeq: 5, hasCandles: true, hasChart: true, busy: true };
    const h2 = createFeedHealth(); h2.ok("chart", T0, { source: "local proxy" });
    const I = { chart: 15000, watch: 30000 };
    a.eq(feedView(h2, { now: T0 + 50000, periods: I, active: { chart: chartStreamActive(loading, h2), watch: false }, chartLoading: true }).text,
         "LIVE · local proxy", "D -> 5m switch: no STALE flash, no connecting…");
    // ... but after a long silence (a switch right after waking from a 7-day sleep) the old bars behind the spinner are not LIVE
    a.eq(feedView(h2, { now: T0 + 7 * 86400000, periods: I, active: OFF, chartLoading: true }).kind, "connecting", "7 days without an answer");
    a.eq(feedView(h2, { now: T0 + 7 * 86400000, periods: I, active: OFF }).kind, "live", "nothing loading: the last answer stands");
    // during an outage the last word is a failure: STALE with its age, banner and next try, never LIVE
    const h3 = createFeedHealth(); h3.ok("chart", T0, { source: "local proxy" });
    for(let i = 1; i <= 3; i++) h3.fail("live", T0 + i * 15000, netErr());
    a.ok(!chartStreamActive(loading, h3), "switching symbol during the outage: chart inactive");
    v = feedView(h3, { now: T0 + 50000, periods: I, active: OFF, chartLoading: true, nextIn: { chart: 9000 } });
    a.eq(v.text, "STALE 50s"); a.eq(v.cls, "warn");
    a.ok(v.banner && v.banner.stream === "chart" && v.banner.failures === 3, "the banner stays up");
    a.ok(/Chart: last update .* · 3 failed attempts · next try in 9s/.test(v.title), "tooltip: " + v.title);
    const h3b = createFeedHealth(); h3b.fail("chart", T0, netErr());
    a.eq(feedView(h3b, { now: T0 + 1000, periods: I, active: OFF }).text, "OFFLINE", "failing and never succeeded");
    // the latest outcome decides: watchlist failures before it was emptied, then a 404 on the chart
    const h4 = createFeedHealth(); h4.ok("chart", T0); h4.ok("watch", T0);
    for(let i = 1; i <= 3; i++) h4.fail("watch", T0 + i * 30000, netErr());
    h4.fail("chart", T0 + 100000, httpErr(404));
    a.eq(feedView(h4, { now: T0 + 101000, periods: PERIODS, active: OFF }).kind, "live", "the 404 came last: the server is up");
  });

  t.test("createAnnouncer: a state is spoken once it held 2 s; the recovery blip is never spoken", a => {
    const an = createAnnouncer(2000);
    const LIVE = "Data feed live.", STALE = "Data feed stale.";
    const WB = "Data feed stale. Watchlist quotes are not updating; Retry is above the chart.";
    const CB = "Data feed stale. Chart data is not updating; Retry is above the chart.";
    a.eq(an.step(LIVE, T0), null, "held 0 s");
    a.eq(an.step(LIVE, T0 + 1000), null, "held 1 s");
    const first = an.step(LIVE, T0 + 2000);
    a.ok(first && first.text === LIVE && first.prev === "", "page load: committed with prev '' (feed.js keeps it silent)");
    a.eq(an.step(LIVE, T0 + 3000), null, "unchanged: nothing to write");
    a.eq(an.step(STALE, T0 + 30000), null); a.eq(an.step(STALE, T0 + 31000), null);
    a.eq(an.step(STALE, T0 + 32000).text, STALE, "first failed poll: spoken after 2 s");
    an.step(WB, T0 + 90000);
    a.eq(an.step(WB, T0 + 92000).text, WB, "banner appears");
    // recovery seen live: the watchlist gets through at 609.0 s, the kicked chart retry at 609.3 s
    a.eq(an.step(CB, T0 + 609000), null, "banner switches to the chart for 300 ms");
    a.eq(an.step(LIVE, T0 + 609300), null);
    a.eq(an.step(LIVE, T0 + 610000), null);
    const rec = an.step(LIVE, T0 + 611300);
    a.ok(rec && rec.text === LIVE && rec.prev === WB, "only 'live' is spoken, straight after the watchlist banner");
    // a flicker back to the spoken state cancels the pending one
    an.step(STALE, T0 + 700000);
    a.eq(an.step(LIVE, T0 + 701000), null, "back to the spoken state within the hold");
    a.eq(an.step(LIVE, T0 + 705000), null, "nothing was spoken for the 1 s of STALE");
  });

  t.test("loadErrorHint: 'server not answering' only when nothing answered; a browser timeout says retrying", async a => {
    const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(abortError("aborted"))));
    const te = await getJson(hang, "/api/x", 20, null).catch(e => e);
    a.ok(te.timeout === true && te.message === "timeout after 20 ms", "getJson marks its timeout");
    a.ok(isFeedFailure(te), "still a feed failure (STALE, backoff)");
    a.ok(!isNoAnswer(te), "not 'no answer'");
    a.eq(loadErrorHint(te, false), RETRY_HINT, "slow or hung upstream: never 'start the server again'");
    const healthy = { ok: true, status: 200, json: async () => ({ ok: true }), headers: { get: () => null } };
    const viaSource = await createSource({ fetchImpl: (url, init) => url === "/api/health" ? Promise.resolve(healthy) : hang(url, init),
                                           timeout: 20 }).request({ api: "chart?x", yahoo: "v8/x" }, null).catch(e => e);
    a.eq(loadErrorHint(viaSource, false), RETRY_HINT, "the same through the app's data source");
    const refused = await createSource({ fetchImpl: async () => { throw netErr(); } })
      .request({ api: "chart?x", yahoo: "v8/x" }, null).catch(e => e);
    a.eq(loadErrorHint(refused, false), SERVER_DOWN_HINT, "connection refused: the server is not running");
    a.eq(loadErrorHint(httpErr(502), false), RETRY_HINT, "502 from the server");
    a.eq(loadErrorHint(httpErr(429), false), RETRY_HINT, "429");
    a.eq(loadErrorHint(httpErr(404), false), "", "unknown symbol: not retried");
    a.eq(loadErrorHint(new SyntaxError("Unexpected token '<'"), false), RETRY_HINT, "unreadable body: something answered");
    a.eq(loadErrorHint(new Error("no data for this symbol/interval"), true), "", "the request was answered");
  });

  t.test("item 49: a closed market whose data is current reads CLOSED with the data's time, never STALE, no banner", a => {
    const h = createFeedHealth();
    h.ok("chart", T0); h.ok("watch", T0 + 3 * 3600000);
    const now = T0 + 3 * 3600000 + 5000;                 // the chart's data is 3 h old: polling stopped
    const opts = { now, periods: { chart: Infinity, watch: 30000 }, active: { chart: true, watch: true } };
    let v = feedView(h, { ...opts, closed: { chart: true }, notes: { chart: "opens Mon 1:00 AM", watch: "2 of 17 in session" } });
    a.eq(v.kind, "closed"); a.eq(v.cls, "closed"); a.eq(v.per.chart.kind, "closed"); a.eq(v.banner, null);
    a.ok(/^CLOSED · as of /.test(v.text), v.text);
    a.ok(v.text.endsWith(new Date(T0).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })), "the time of the chart's data");
    a.ok(/Chart: market closed, data current as of the close · last update .* \(3h ago\) · opens Mon 1:00 AM/.test(v.title), v.title);
    a.ok(/Watchlist: last update .* · 2 of 17 in session/.test(v.title));
    a.eq(feedAnnouncement(v), "Market closed; the chart shows data as of the close.");
    a.eq(feedView(h, opts).per.chart.kind, "stale", "the control: without the closed flag a 3 h old chart is STALE");
    // still failing streams win: a watchlist outage while the chart's market is closed
    for(let i = 0; i < 3; i++) h.fail("watch", now + i, netErr());
    v = feedView(h, { ...opts, now: now + 10, closed: { chart: true } });
    a.eq(v.kind, "stale", "the outage shows"); a.eq(v.banner.stream, "watch"); a.eq(v.per.chart.kind, "closed");
    // a chart failure (a user load during an outage) is STALE even while closed
    const h2 = createFeedHealth(); h2.ok("chart", T0); h2.fail("chart", T0 + 1000, netErr());
    a.eq(streamStatus(h2.stream("chart"), T0 + 2000, Infinity, true, true).kind, "stale");
    a.eq(streamStatus(h2.stream("chart"), T0 + 2000, Infinity, false, true).kind, "offline", "browser offline wins");
    // a delayed feed whose market is closed reads CLOSED, not DELAYED
    const h3 = createFeedHealth(); h3.ok("chart", T0); h3.note("chart", { delayMin: 10 });
    a.eq(streamStatus(h3.stream("chart"), T0 + 1000, Infinity, true, true).kind, "closed");
    a.eq(streamStatus(h3.stream("chart"), T0 + 1000, 10000, true, false).kind, "delayed");
  });

  t.test("item 49 fix round 2: a closed watchlist reads CLOSED when the chart stream does not count, never over a counted chart", a => {
    const h = createFeedHealth();
    h.ok("chart", T0); h.ok("watch", T0 + 3600000);
    const now = T0 + 3600000 + 1500;
    const base = { now, periods: { chart: Infinity, watch: 300000 } };
    // a new view's load is out, or the chart shows an unknown symbol's 404: only the watchlist counts
    let v = feedView(h, { ...base, active: { chart: false, watch: true }, closed: { watch: true } });
    a.eq(v.kind, "closed", "every member closed and current: CLOSED, not LIVE"); a.eq(v.cls, "closed"); a.eq(v.banner, null);
    a.ok(v.text.endsWith(new Date(T0 + 3600000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })), "as of the watchlist's data: " + v.text);
    a.ok(/Watchlist: market closed, data current as of the close · last update/.test(v.title), v.title);
    a.eq(feedView(h, { ...base, active: { chart: false, watch: true } }).kind, "live", "the control: a member in session (or not current) reads LIVE");
    // the chart counts: its state shows, a closed watchlist never overrides it
    v = feedView(h, { ...base, periods: { chart: 10000, watch: 300000 }, now: T0 + 5000, active: { chart: true, watch: true }, closed: { watch: true } });
    a.eq(v.kind, "live", "a live chart (BTC-USD on a weekend) with an equities-only list stays LIVE"); a.eq(v.per.watch.kind, "closed");
    v = feedView(h, { ...base, active: { chart: true, watch: true }, closed: { chart: true, watch: true } });
    a.eq(v.kind, "closed"); a.ok(v.text.endsWith(new Date(T0).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })), "both closed: the chart's time");
    // a failing watchlist is STALE, closed or not
    h.fail("watch", now + 1, netErr());
    v = feedView(h, { ...base, now: now + 2, active: { chart: false, watch: true }, closed: { watch: true } });
    a.eq(v.kind, "stale");
  });

  t.test("item 49: chartAction for a closed market: nothing when current, one quiet reload when not", a => {
    const h = createFeedHealth(); h.ok("chart", T0);
    const view = { loadedSeq: 3, loadSeq: 3, hasCandles: true, hasChart: true, busy: false };
    a.eq(chartAction(view, h, T0 + 86400000, Infinity, { current: true }), "none", "current as of the close: no request");
    a.eq(chartAction(view, h, T0 + 86400000, Infinity, { current: false }), "quiet", "slept through the close: reload once");
    a.eq(chartAction({ ...view, busy: true }, h, T0, Infinity, { current: false }), "none", "a load is out");
    h.fail("chart", T0 + 5, netErr());
    a.eq(chartAction({ ...view, loadedSeq: 2 }, h, T0 + 10, Infinity, { current: true }), "reload", "a failed user load is retried, market or not");
    a.eq(chartAction(view, h, T0 + 10, 10000, null), "live", "in session: as before");
  });

  t.test("item 49 fix round 1: a closed market whose stream failed after its data became current is retried until one success, then CLOSED again", a => {
    const h = createFeedHealth();
    const view = { loadedSeq: 3, loadSeq: 3, hasCandles: true, hasChart: true, busy: false };
    h.ok("live", T0);                                    // a settle poll after the close: current
    h.fail("live", T0 + 60000, httpErr(502));            // the next one: a 5xx
    const sat = T0 + 86400000;
    const opts = { now: sat, periods: { chart: Infinity }, active: { chart: true, watch: false }, closed: { chart: true } };
    a.eq(chartAction(view, h, sat, Infinity, { current: true }), "live", "retried (on the backoff schedule), not left failing");
    let v = feedView(h, { ...opts, nextIn: { chart: 15000 } });
    a.eq(v.kind, "stale", "STALE while it fails"); a.ok(/next try in 15s/.test(v.title), "and the next try is a real request");
    h.fail("live", sat + 1, servedStaleError(600));      // a stale copy is a failure too: still retried
    a.eq(chartAction(view, h, sat + 2, Infinity, { current: true }), "live");
    h.ok("live", sat + 30000);
    a.eq(chartAction(view, h, sat + 31000, Infinity, { current: true }), "none", "one success: no more requests");
    v = feedView(h, { ...opts, now: sat + 31000 });
    a.eq(v.kind, "closed", "and the pill reads CLOSED again"); a.ok(/^CLOSED · as of /.test(v.text));
    h.fail("live", sat + 40000, netErr());
    a.eq(chartAction(view, h, sat + 41000, Infinity, { current: false }), "quiet", "not current: the quiet reload, failing or not");
  });

  t.test("item 49: markCurrent moves the data time forward only; setLastOk (the test hook) clears it", a => {
    const h = createFeedHealth(); h.ok("chart", T0);
    h.markCurrent("chart", T0 + 60000);
    a.eq(h.dataAt("chart"), T0 + 60000, "current through the open");
    h.markCurrent("chart", T0 + 30000);
    a.eq(h.dataAt("chart"), T0 + 60000, "never back");
    h.ok("chart", T0 + 90000);
    a.eq(h.dataAt("chart"), T0 + 90000, "a fresh answer is later");
    a.eq(streamDataAt({ lastOkAt: null, shownAt: null, currentAt: 5 }), 5);
    a.eq(streamDataAt({ lastOkAt: 9, shownAt: 7, currentAt: 8 }), 8, "a stale copy's time, but not before currentAt");
    h.setLastOk("chart", T0 - 7 * 86400000);
    a.eq(h.dataAt("chart"), T0 - 7 * 86400000, "simulateStale still back-dates the data");
    a.eq(feedView(h, { now: T0, periods: { chart: Infinity }, active: { chart: true, watch: false } }).per.chart.kind, "stale",
         "an Infinity period (closed spell since) caps the threshold at 10 min");
  });
  t.test("item 27: a cached copy (memory or disk) the server has not answered for reads OFFLINE while nothing answers at all; STALE when the server answers but Yahoo does not; LIVE once it answers", a => {
    const now = 20_000_000, base = { now, periods: { chart: 60000, watch: 30000 }, active: { chart: true, watch: false } };
    // the server was stopped: the copy's revalidation (and the retries) got no answer at all
    const h = createFeedHealth();
    h.ok("chart", now - 600000);
    h.staleCopyShown("chart", now, 3 * 86400, false);              // a three-day-old disk copy painted
    h.fail("chart", now, netErr());
    let v = feedView(h, { ...base, copy: { chart: true } });
    a.eq(v.kind, "offline"); a.eq(v.text, "OFFLINE"); a.eq(v.cls, "bad");
    a.ok(/saved copy shown, the local server is not answering/.test(v.title), v.title);
    a.ok(/last update .* \(3d ago\)/.test(v.title), "with the copy's own age: " + v.title);
    a.eq(feedAnnouncement(v), "Data feed offline.");
    a.eq(feedView(h, base).kind, "stale", "the view that was live when the server stopped: STALE, as item 7 decided");
    // the server answers, Yahoo does not (a 502, a copy served stale): STALE, not OFFLINE
    const h2 = createFeedHealth(); h2.ok("chart", now - 600000); h2.staleCopyShown("chart", now, 3600, false); h2.fail("chart", now, httpErr(502));
    a.eq(feedView(h2, { ...base, copy: { chart: true } }).kind, "stale");
    const h3 = createFeedHealth(); h3.fail("chart", now, servedStaleError(60));
    a.eq(feedView(h3, { ...base, copy: { chart: true } }).kind, "offline", "never succeeded and failing: OFFLINE as before (item 7)");
    // a timeout is not "the server is stopped"
    const h4 = createFeedHealth(); h4.ok("chart", now - 1000); const to = new Error("timeout"); to.timeout = true; h4.fail("chart", now, to);
    a.eq(feedView(h4, { ...base, copy: { chart: true } }).kind, "stale");
    // back: one answer clears it
    h.ok("chart", now + 1000);
    a.eq(feedView(h, { ...base, now: now + 1500, copy: { chart: true } }).kind, "live");
  });
}
