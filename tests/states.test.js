/* Item 45: loading, empty and error states (the pure parts). Runs in Node and in the self-test page.
   - load-model.js: what a failed load is (kind), the toast's reason and what it names, the view to
     go back to and the one its Retry goes to, the full-pane message, what the chart area shows, and
     the load indicator's clock (the spinner only after 400 ms);
   - the in-app "server isn't running" message says what offline.html says (item 53), word for word;
   - empty-state.js: the shared empty states' words;
   - state.js viewOnScreen / userdata.js savedView: the saved view is the one whose bars are on screen;
   - css/app.css and index.html: transitions 120-160 ms, none with reduced motion (and no endless
     animation then), the loading layer never dims the chart, the skeleton is in the first paint. */
import { loadFailKind, loadFailReason, failLabel, failToastText, revertPlan, retryState, failPane, chartAreaState,
         createLoadIndicator, posixLauncher, yahooWords, rangeLabel, SERVER_DOWN, stillDownText, SPINNER_DELAY_MS,
         FAIL_TOAST_MS, HEALTH_PROBE_MS } from "../js/load-model.js";
import { EMPTY_STATES, emptyStateModel } from "../js/empty-state.js";
import { viewOnScreen } from "../js/state.js";
import { savedView, writeStateToDoc, defaultDoc } from "../js/userdata.js";
import { SERVER_DOWN_HINT, RETRY_HINT } from "../js/staleness.js";
import { APP_CSS, INDEX_HTML, OFFLINE_HTML } from "./css-tokens.js";

const fetchFailed = () => new TypeError("Failed to fetch");
const httpErr = (status, extra = {}) => Object.assign(new Error("HTTP " + status), { status }, extra);
const timeoutErr = () => Object.assign(new Error("timeout after 12000 ms"), { timeout: true });
const v = (symbol, interval = "1d", range = "1y", prepost = false) => ({ symbol, interval, range, prepost });

/** Fake timers: set/clear, and advance(ms) runs what is due in order. */
function clockTimers(){
  let now = 0, seq = 0; const q = new Map();
  return {
    setTimer: (f, ms) => { const id = ++seq; q.set(id, { at: now + ms, f }); return id; },
    clearTimer: id => { q.delete(id); },
    advance(ms){
      const end = now + ms;
      for(;;){
        const due = [...q.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if(!due) break;
        q.delete(due[0]); now = due[1].at; due[1].f();
      }
      now = end;
    },
    pending: () => q.size,
  };
}

/* tiny CSS readers (the app's own stylesheet) */
function atBlocks(css){
  const out = []; let top = "", i = 0;
  css = css.replace(/\/\*[\s\S]*?\*\//g, "");
  while(i < css.length){
    const j = css.indexOf("@", i);
    if(j < 0){ top += css.slice(i); break; }
    top += css.slice(i, j);
    const open = css.indexOf("{", j), semi = css.indexOf(";", j);
    if(open < 0 || (semi >= 0 && semi < open)){ i = semi < 0 ? css.length : semi + 1; continue; }
    let depth = 0, k = open;
    for(; k < css.length; k++){ if(css[k] === "{") depth++; else if(css[k] === "}" && --depth === 0) break; }
    out.push({ prelude: css.slice(j, open).trim(), inner: css.slice(open + 1, k) });
    i = k + 1;
  }
  return { top, at: out };
}
const rulesOf = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim().replace(/\s+/g, " "), body: m[2] }));
const ms = t => t.endsWith("ms") ? parseFloat(t) : parseFloat(t) * 1000;

export default function(t){
  t.test("load-model: a failed load's kind (server not answering, Yahoo not answering, no data, refused, other)", a => {
    a.eq(loadFailKind(fetchFailed()), "server", "the fetch TypeError: nothing answered");
    a.eq(loadFailKind(fetchFailed(), true), "other", "a TypeError after the answer is a fault, not the server being down");
    a.eq(loadFailKind(timeoutErr()), "upstream", "the browser's timeout: a slow upstream");
    for(const s of [502, 503, 504, 500, 429, 408]) a.eq(loadFailKind(httpErr(s)), "upstream", "HTTP " + s);
    a.eq(loadFailKind(httpErr(404)), "nodata");
    a.eq(loadFailKind(Object.assign(new Error("x"), { noData: true }), true), "nodata", "a 200 with no bars / chart.error");
    a.eq(loadFailKind(httpErr(400)), "invalid");
    a.eq(loadFailKind(httpErr(401)), "other"); a.eq(loadFailKind(new Error("boom")), "other");
  });

  t.test("load-model: the toast's reason and what it names ('Couldn't load XYZ: reason')", a => {
    a.eq(loadFailReason("server", fetchFailed()), "the local ChartDesk server is not answering");
    a.eq(loadFailReason("upstream", timeoutErr()), "Yahoo Finance did not answer in time");
    a.eq(loadFailReason("upstream", httpErr(429)), "Yahoo Finance is limiting requests; try again in a minute");
    a.eq(loadFailReason("upstream", httpErr(502, { code: "upstream_unreachable" })), "the ChartDesk server cannot reach Yahoo Finance (is this computer online?)");
    a.eq(loadFailReason("upstream", httpErr(503)), "Yahoo Finance answered with an error (HTTP 503)");
    a.eq(loadFailReason("nodata", httpErr(404)), "Yahoo Finance has no data for this symbol");
    a.eq(loadFailReason("nodata", httpErr(404), { symbolChanged: false }), "Yahoo Finance has no data for this interval and range");
    a.eq(loadFailReason("nodata", httpErr(404, { description: "No data found, symbol may be delisted" })), "Yahoo Finance has no data for this symbol",
         "a 404 (Yahoo's 'No data found, symbol may be delisted', as the server passes it on): said plainly");
    const e422 = httpErr(422, { description: "1m data not available for startTime=1 and endTime=2. Only 8 days worth of 1m granularity data are allowed to be fetched per request." });
    a.eq(loadFailKind(e422), "nodata", "Yahoo's refusal with its words");
    a.ok(loadFailReason("nodata", e422).startsWith("1m data not available for startTime=1 and endTime=2"), "in Yahoo's words");
    a.eq(loadFailReason("nodata", Object.assign(new Error("x"), { noData: true, description: "Data doesn't exist" })), "data doesn't exist", "a 200 with chart.error: Yahoo's words");
    a.eq(loadFailReason("nodata", Object.assign(new Error("x"), { noData: true, noBars: true })), "Yahoo Finance has no bars for this interval and range");
    a.eq(loadFailReason("invalid", httpErr(400)), "it is not a symbol ChartDesk can look up");
    a.eq(loadFailReason("other", new Error("Unexpected token")), "Unexpected token");
    a.eq(yahooWords("  Data doesn't exist for startDate = 1, endDate = 2.  "), "data doesn't exist for startDate = 1, endDate = 2");
    a.eq(yahooWords("x".repeat(200)).length, 120, "kept short"); a.eq(yahooWords(null), "");
    a.eq(failToastText("ZZZQXV", "Yahoo Finance has no data for this symbol"), "Couldn't load ZZZQXV: Yahoo Finance has no data for this symbol");
    // what it names
    a.eq(failLabel(v("ZZZQXV"), v("SPY")), "ZZZQXV", "another symbol: the symbol");
    a.eq(failLabel(v("AAPL", "1m", "1d"), v("AAPL", "1d", "1y")), "AAPL 1m · 1D", "interval and range (a range button)");
    a.eq(failLabel(v("AAPL", "1m", "1y"), v("AAPL", "1d", "1y")), "AAPL 1m");
    a.eq(failLabel(v("AAPL", "1d", "6mo"), v("AAPL", "1d", "1y")), "AAPL 6M");
    a.eq(failLabel(v("AAPL", "5m", "5d", true), v("AAPL", "5m", "5d", false)), "AAPL with extended hours");
    a.eq(failLabel(v("AAPL", "5m", "5d", false), v("AAPL", "5m", "5d", true)), "AAPL without extended hours");
    a.eq(failLabel(v("AAPL"), null), "AAPL", "nothing on screen");
    a.eq(rangeLabel("ytd"), "YTD"); a.eq(rangeLabel("2y"), "2Y", "item 18: 2Y has a button"); a.eq(rangeLabel("max"), "Max");
    a.eq(rangeLabel("10d"), "10d", "a range with no button (a span): itself");
    a.eq(FAIL_TOAST_MS, 8000); a.eq(SPINNER_DELAY_MS, 400); a.eq(HEALTH_PROBE_MS, 5000);
  });

  t.test("load-model: the view goes back to the bars on screen (an intraday view with its own EXT flag, a D/W/M view keeping the toggle); Retry goes to the failed view", a => {
    a.eq(JSON.stringify(revertPlan(v("ZZZ", "5m", "5d", true), v("AAPL", "5m", "5d", true), true)),
         JSON.stringify({ symbol: "AAPL", interval: "5m", range: "5d", prepost: true }), "a symbol change: the toggle stays");
    a.eq(revertPlan(v("AAPL", "5m", "5d", true), v("AAPL", "5m", "5d", false), true).prepost, false, "the EXT toggle failed: it goes back");
    a.eq(revertPlan(v("AAPL", "5m", "5d", false), v("AAPL", "5m", "5d", true), false).prepost, true, "turned off and failed: back on");
    a.eq(revertPlan(v("AAPL", "1m", "1d", true), v("AAPL", "5m", "5d", true), true).prepost, true, "an interval change keeps it");
    const back = revertPlan(v("AAPL", "5m", "5d", true), v("AAPL", "1d", "1y", false), true);
    a.eq(back.interval, "1d"); a.eq(back.prepost, true, "D on screen: the saved toggle (for the next intraday view) stays");
    // fix round 1: EXT turned on, then another symbol before that load landed; the second load fails:
    // the regular-hours bars on screen take their own flag back (the live ticks follow the toggle)
    a.eq(revertPlan(v("ZZZQXV", "5m", "5d", true), v("AAPL", "5m", "5d", false), true).prepost, false, "EXT + symbol change failed: off again");
    a.eq(revertPlan(v("AAPL", "1m", "1d", false), v("AAPL", "5m", "5d", true), false).prepost, true, "EXT off + interval change failed: on again");
    a.eq(revertPlan(v("ZZZQXV", "1d", "1y", false), v("AAPL", "1d", "1y", false), true).prepost, true, "D on screen, symbol change: the toggle stays");
    a.eq(JSON.stringify(retryState(v("ZZZ", "5m", "5d", true), false)), JSON.stringify({ symbol: "ZZZ", interval: "5m", range: "5d", prepost: true }));
    a.eq(retryState(v("ZZZ", "1d", "1y", false), true).prepost, true, "a D view: the toggle is not touched");
  });

  t.test("load-model: the full-pane message for each kind (only with nothing to show)", a => {
    const s = failPane("server", { posix: false });
    a.eq(s.title, SERVER_DOWN.title); a.eq(s.lines.join(), SERVER_DOWN.intro); a.eq(s.how, SERVER_DOWN.howWindows);
    a.eq(s.note, SERVER_DOWN.reconnect); a.eq(s.status, ""); a.eq(s.actions.join(), "retry"); a.eq(s.primary, "retry");
    a.eq(failPane("server", { posix: true }).how, SERVER_DOWN.howPosix);
    a.eq(failPane("server", { checked: "10:15:03 AM" }).status, "Still not running (checked 10:15:03 AM). Trying again every few seconds.");
    const u = failPane("upstream", { e: httpErr(502, { code: "upstream_unreachable" }) });
    a.eq(u.title, "ChartDesk can't reach Yahoo Finance"); a.ok(/internet connection/.test(u.lines[0]), u.lines[0]);
    a.eq(u.status, RETRY_HINT, "the scheduler retries it by itself"); a.eq(u.how, null);
    a.eq(failPane("upstream", { e: timeoutErr() }).title, "Yahoo Finance isn't answering");
    a.ok(/HTTP 503/.test(failPane("upstream", { e: httpErr(503) }).lines[0]));
    a.eq(failPane("upstream", { e: timeoutErr(), checked: "9:00:00 AM" }).status, RETRY_HINT + " Last try 9:00:00 AM.");
    const n = failPane("nodata", { label: "ZZZQXV", reason: "Yahoo Finance has no data for this symbol" });
    a.eq(n.title, "Couldn't load ZZZQXV"); a.eq(n.lines[0], "Yahoo Finance has no data for this symbol.");
    a.ok(/start typing/.test(n.lines[1]), "how to pick another"); a.eq(n.actions.join(), "search,retry"); a.eq(n.primary, "search");
    const o = failPane("other", { label: "AAPL", reason: "Unexpected token" });
    a.eq(o.lines.join("|"), "Unexpected token."); a.eq(o.primary, "retry");
    a.eq(SERVER_DOWN_HINT.includes("Retry"), true, "item 7's hint, still exported for its tests");
  });

  t.test("load-model: the chart area (bar, blocker, spinner, skeleton, pane)", a => {
    const S = o => JSON.stringify(chartAreaState(o));
    a.eq(S({}), JSON.stringify({ bar: false, blocker: false, spinner: false, skeleton: true, pane: false }), "before anything: the skeleton");
    a.eq(S({ busy: true }), JSON.stringify({ bar: true, blocker: true, spinner: false, skeleton: true, pane: false }), "first load: skeleton + bar");
    a.eq(S({ busy: true, hasBars: true }), JSON.stringify({ bar: true, blocker: true, spinner: false, skeleton: false, pane: false }),
         "a load over bars: the bars stay, the bar runs, no spinner yet");
    a.eq(S({ busy: true, slow: true, hasBars: true }), JSON.stringify({ bar: true, blocker: true, spinner: true, skeleton: false, pane: false }), "slow: the spinner");
    a.eq(S({ hasBars: true }), JSON.stringify({ bar: false, blocker: false, spinner: false, skeleton: false, pane: false }), "loaded: nothing over the chart");
    a.eq(S({ pane: true }), JSON.stringify({ bar: false, blocker: false, spinner: false, skeleton: false, pane: true }), "nothing to show: the pane");
    a.eq(S({ pane: true, busy: true, slow: true }), JSON.stringify({ bar: true, blocker: false, spinner: false, skeleton: false, pane: true }),
         "its Retry being tried: the pane stays (no flash of the skeleton), the bar runs");
    a.eq(chartAreaState({ pane: true, hasBars: true }).pane, false, "never a pane over bars");
  });

  t.test("load-model: the load indicator: the spinner only after 400 ms; a newer load takes over; a spinner shown stays through it", a => {
    const tm = clockTimers(), seen = [];
    const ind = createLoadIndicator({ paint: s => seen.push(`${s.busy ? "B" : "-"}${s.slow ? "S" : "-"}`), setTimer: tm.setTimer, clearTimer: tm.clearTimer });
    ind.start(1);
    a.eq(seen.join(), "B-", "at once: the bar, no spinner"); a.ok(ind.busy()); a.ok(!ind.slow());
    tm.advance(399); a.ok(!ind.slow(), "399 ms: still none");
    tm.advance(1); a.ok(ind.slow(), "400 ms: the spinner"); a.eq(seen.at(-1), "BS");
    a.eq(ind.stop(1), true); a.eq(seen.at(-1), "--"); a.eq(tm.pending(), 0, "nothing left running");
    // answered at 250 ms: never a spinner
    seen.length = 0; ind.start(2); tm.advance(250); ind.stop(2); tm.advance(1000);
    a.eq(seen.join(), "B-,--", "a quick load: the bar only");
    // a newer load at 300 ms: its own 400 ms; the older load's end changes nothing
    seen.length = 0; ind.start(3); tm.advance(300); ind.start(4);
    a.eq(ind.stop(3), false, "the superseded load's end is ignored"); a.ok(ind.busy());
    tm.advance(399); a.ok(!ind.slow(), "4 at 399 ms: none (switching on and on shows no spinner)");
    tm.advance(1); a.ok(ind.slow());
    // already showing: a newer load keeps it (no flicker)
    ind.start(5); a.ok(ind.slow(), "kept through a newer load"); a.eq(ind.token(), 5);
    ind.stop(); a.ok(!ind.busy() && !ind.slow(), "stop() with no token: whatever was shown (a cached paint landed)");
    a.eq(ind.stop(), false, "nothing to stop"); const n = seen.length; ind.stop(9); a.eq(seen.length, n, "no paint for nothing");
  });

  t.test("load-model: the in-app 'server isn't running' message says what offline.html says (item 53), word for word", a => {
    const h = OFFLINE_HTML;
    a.eq(/<h1>([^<]*)<\/h1>/.exec(h)[1], SERVER_DOWN.title, "the title");
    a.ok(h.includes(`<p>${SERVER_DOWN.intro}</p>`), "the first sentence");
    a.eq(/<p id="how">([\s\S]*?)<\/p>/.exec(h)[1], SERVER_DOWN.howWindows, "how to start it (Windows)");
    a.ok(h.includes(`innerHTML = "${SERVER_DOWN.howPosix}"`), "how to start it (macOS / Linux)");
    a.ok(h.includes(`<p>${SERVER_DOWN.reconnect}</p>`), "it reconnects by itself");
    a.ok(h.includes(`"${SERVER_DOWN.checking}"`), "Checking…");
    const [pre, post] = stillDownText("§").split("§");
    a.ok(h.includes(`"${pre}" + clock() + "${post}"`), "the status line after a failed check");
    a.ok(h.includes("/Mac OS X|Macintosh/.test(ua) || /Linux|X11|CrOS/.test(ua) && !/Windows/.test(ua)"), "the same platform rule");
    a.ok(/EVERY = 5000/.test(h) && HEALTH_PROBE_MS === 5000, "it checks every 5 s, as the app's pane does");
    a.eq(posixLauncher("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36 Edg/157.0.0.0"), false);
    a.eq(posixLauncher("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"), true);
    a.eq(posixLauncher("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"), true);
    a.eq(posixLauncher("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)"), true);
  });

  t.test("empty states: one set of words for every list (watchlist and search now; drawings, alerts, transactions, notes, news for their items)", a => {
    for(const id of ["watchlist", "searchSet", "searchAdd", "searchFailed", "searchFailedAdd", "drawings", "alerts", "transactions", "notes", "news"]){
      const s = EMPTY_STATES[id];
      a.ok(s && s.title && s.text, id + ": a title and a line of guidance");
      a.ok(!/\n/.test(s.text) && s.text.length <= 110, id + ": one line: " + s.text);
    }
    const m = emptyStateModel("searchSet", { q: "zzzqxv", sym: "ZZZQXV" });
    a.eq(m.title, "No matches for “zzzqxv”"); a.eq(m.text, "Press Enter to open ZZZQXV as a symbol anyway, or try a company name.");
    a.eq(m.action, null);
    // fix round 1: a failed search in add mode says Enter adds it (pickSymbol adds in that mode)
    a.eq(emptyStateModel("searchFailedAdd", { sym: "ZZZQXV" }).text, "Press Enter to add ZZZQXV to the watchlist anyway, or try again in a moment.");
    a.ok(/\bopen\b/.test(EMPTY_STATES.searchFailed.text) && !/\bopen\b/.test(EMPTY_STATES.searchFailedAdd.text), "set mode opens, add mode adds");
    a.eq(emptyStateModel("watchlist").action, "Add a symbol");
    a.eq(emptyStateModel("notes", { sym: "AAPL" }).title, "No notes for AAPL");
    a.eq(emptyStateModel("notes").title, "No notes for {sym}", "a value not given stays visible (never 'undefined')");
    a.eq(emptyStateModel({ title: "T {x}", text: "y" }, { x: 1 }).title, "T 1", "a spec of its own");
    let threw = false; try{ emptyStateModel("nope"); }catch(e){ threw = true; } a.ok(threw, "an unknown id is an error, not a blank box");
  });

  t.test("the saved view is the one whose bars are on screen (state.js viewOnScreen, userdata.js savedView)", a => {
    const st = { symbol: "ZZZ", interval: "1d", range: "1y", prepost: true, loadSeq: 5, loadedSeq: 4,
                 shownView: { symbol: "SPY", interval: "1d", range: "1y", prepost: false } };
    a.eq(viewOnScreen(st), st.shownView, "a load of another view is out: the one on screen");
    a.eq(JSON.stringify(savedView(st)), JSON.stringify({ symbol: "SPY", interval: "1d", range: "1y", prepost: true }),
         "saved: SPY; a D view keeps the state's EXT toggle");
    const ext = { ...st, symbol: "SPY", interval: "5m", range: "5d", prepost: true, shownView: { symbol: "SPY", interval: "5m", range: "5d", prepost: false } };
    a.eq(savedView(ext).prepost, false, "the EXT toggle's load is out: the flag of the bars on screen");
    const done = { ...st, loadedSeq: 5 };
    a.eq(viewOnScreen(done), done, "loaded: the state's own view"); a.eq(savedView(done).symbol, "ZZZ");
    a.eq(savedView({ ...st, shownView: null }).symbol, "ZZZ", "nothing on screen yet and nothing saved before: the state's");
    // fix round 1: nothing on screen (the full pane after a failed first load) and another symbol
    // picked: the view saved last stays until a load lands
    const prev = { symbol: "TSLA", interval: "5m", range: "5d", prepost: true, type: "line" };
    a.eq(JSON.stringify(savedView({ ...st, shownView: null }, prev)), JSON.stringify({ symbol: "TSLA", interval: "5m", range: "5d", prepost: true }),
         "nothing on screen, a load out or failed: the last saved view");
    a.eq(savedView({ ...st, shownView: null, loadedSeq: 5 }, prev).symbol, "ZZZ", "it landed: the state's");
    a.eq(savedView({ ...st, shownView: null, loadSeq: 0, loadedSeq: 0 }, prev).symbol, "ZZZ", "before any load (boot, first run): the state's");
    a.eq(savedView({ ...st, shownView: null }, { symbol: "bad sym!", interval: "1d", range: "1y" }).symbol, "ZZZ", "a malformed saved symbol: the state's");
    a.eq(savedView(st, prev).symbol, "SPY", "bars on screen: theirs, whatever was saved");
    const failedBoot = defaultDoc(); failedBoot.view.symbol = "TSLA";
    writeStateToDoc(failedBoot, { ...st, shownView: null, type: "line", ind: {}, watch: ["SPY"] }, ["view"]);
    a.eq(failedBoot.view.symbol, "TSLA", "writeStateToDoc keeps the document's symbol"); a.eq(failedBoot.view.type, "line", "the rest is the state's");
    a.eq(savedView({ ...st, shownView: { symbol: "bad sym!", interval: "1d", range: "1y" } }).symbol, "ZZZ", "never a malformed symbol");
    const doc = defaultDoc();
    writeStateToDoc(doc, { ...st, type: "line", ind: {}, watch: ["SPY"] }, ["view"]);
    a.eq(doc.view.symbol, "SPY", "writeStateToDoc writes it"); a.eq(doc.view.type, "line", "the rest of the view is the state's");
    writeStateToDoc(doc, { ...done, type: "line", ind: {}, watch: ["SPY"] }, ["view"]);
    a.eq(doc.view.symbol, "ZZZ", "once ZZZ's bars are on screen");
  });

  t.test("css: transitions 120-160 ms; none with reduced motion, where no endless animation runs; the loading layer never dims; the skeleton is in the markup", a => {
    const { top, at } = atBlocks(APP_CSS);
    const reduce = at.find(b => /prefers-reduced-motion:\s*reduce/.test(b.prelude));
    const outside = top + at.filter(b => b !== reduce).map(b => b.inner).join("\n");
    const durs = [];
    for(const m of outside.matchAll(/transition(?:-duration)?\s*:\s*([^;}]+)/g))
      for(const item of m[1].split(",")){
        const times = item.trim().split(/\s+/).filter(x => /^[\d.]+m?s$/.test(x));
        const prop = item.trim().split(/\s+/)[0];
        if(times.length) durs.push([prop, ms(times[0])]);
      }
    a.ok(durs.length >= 12, "transitions found: " + durs.length);
    const off = durs.filter(([p, d]) => !(d >= 120 && d <= 160) && !(d === 0 && p === "pointer-events"));
    a.eq(JSON.stringify(off), "[]", "every transition is 120-160 ms (a 0 s one only for the ✕'s pointer-events delay)");
    const rr = rulesOf(reduce.inner);
    const all = rr.find(r => r.sel.split(",").map(s => s.trim()).join("|") === "*|*::before|*::after");
    a.ok(all, "reduced motion: one rule for every element and pseudo-element");
    a.ok(/transition-duration\s*:\s*\.01ms\s*!important/.test(all.body), "every transition instant");
    a.ok(/animation-duration\s*:\s*\.01ms\s*!important/.test(all.body), "every animation instant");
    a.ok(/animation-iteration-count\s*:\s*1\s*!important/.test(all.body), "and run once (an endless pulse would flicker every frame)");
    a.ok(rr.some(r => r.sel === "#loadBar i" && /animation\s*:\s*none/.test(r.body)), "the loading bar holds still");
    const topRules = rulesOf(top);
    const box = topRules.filter(r => r.sel.split(",").map(s => s.trim()).includes("#loadBox"));
    a.ok(box.length && box.every(r => !/background/.test(r.body)), "#loadBox has no background: the chart is never dimmed");
    a.ok(topRules.some(r => r.sel === "#loadBox .spinner" && /display\s*:\s*none/.test(r.body)) &&
         topRules.some(r => r.sel === "#loadBox.slow .spinner" && /display\s*:\s*block/.test(r.body)), "the spinner only with .slow");
    a.ok(at.some(b => b.prelude === "@starting-style" && /\.menu\.open/.test(b.inner)), "menus fade in");
    a.ok(at.some(b => b.prelude === "@starting-style" && /#setWrap/.test(b.inner) && /#modalWrap\.open/.test(APP_CSS)), "dialogs and the search fade in");
    a.ok(at.some(b => b.prelude === "@starting-style" && /\.side-tab/.test(b.inner)), "a sidebar tab change fades in");
    // markup: the bar first in the chart column, the skeleton in the main pane from the first paint
    // (item 46: the chart column is the main landmark, role and name on its tag)
    a.ok(/<div id="chartCol"[^>]*>\s*(<!--[\s\S]*?-->\s*)?<div id="loadBar" hidden aria-hidden="true">/.test(INDEX_HTML), "#loadBar opens the chart column");
    a.ok(/<div id="paneMain" class="pane">\s*(<!--[\s\S]*?-->\s*)?<div id="chartSkel" aria-hidden="true">/.test(INDEX_HTML), "the skeleton, shown before any script");
    const sk = /<div id="chartSkel"[\s\S]*?<\/svg>/.exec(INDEX_HTML)[0];
    a.ok((sk.match(/z?M[\d.]+ [\d.]+h/g) || []).length >= 30, "grey candles in it");
    a.ok(/class="sk-grid"/.test(sk) && /sk-yaxis/.test(INDEX_HTML) && /sk-xaxis/.test(INDEX_HTML), "and axis lines and labels");
    a.ok(/<div id="toasts" aria-live="polite"><\/div>/.test(INDEX_HTML), "toasts are read out");
    for(const id of ["errTitle", "errWhy", "errHow", "errNote", "errSearch", "retryBtn", "errState"]) a.ok(INDEX_HTML.includes(`id="${id}"`), "#" + id);
  });
}
