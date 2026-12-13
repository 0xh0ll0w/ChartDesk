// Item 3: request channels, abort-vs-timeout, "latest wins" search counter, live-merge guard.
// Item 8: getJson (X-CD-Cache / X-CD-Age, error detail), the reference-counted de-duplicator and
// the /api-first data source with its /yahoo/ fallback.
import { createChannels, withTimeout, abortError, isAbortError, createLatest,
         viewKey, liveMergeAllowed, createRequester, getJson, createDeduper, createSource } from "../js/requests.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** A fake fetch(url, init) driven by `route(url)` → {ms, status=200, body, headers} or {hang:true}
    or {refuse:true} (rejects with the TypeError fetch gives when nothing answers).
    Honours init.signal like the real fetch. Records every call in `calls`. */
function fakeFetchImpl(route){
  const calls = [];
  const impl = (url, init = {}) => new Promise((resolve, reject) => {
    calls.push(url);
    const r = route(url) || { hang: true };
    const sig = init.signal;
    const onAbort = () => { clearTimeout(t); const e = new Error("The operation was aborted."); e.name = "AbortError"; reject(e); };
    const t = r.hang ? null : setTimeout(() => {
      sig?.removeEventListener("abort", onAbort);
      if(r.refuse){ reject(new TypeError("Failed to fetch")); return; }
      const status = r.status ?? 200, hdrs = r.headers || {};
      resolve({ ok: status >= 200 && status < 300, status, json: async () => r.body,
                headers: { get: n => hdrs[n] ?? null } });
    }, r.ms ?? 0);
    if(sig){ if(sig.aborted) onAbort(); else sig.addEventListener("abort", onAbort, { once: true }); }
  });
  impl.calls = calls;
  return impl;
}
const BODY = { chart: { result: [{ meta: { symbol: "AAPL" } }] } };
const HEALTHY = { ok: true, version: "2.0.0", edition: "owner", crumb: true };

/** A fake fetch that resolves after `ms` unless its signal aborts first (rejects AbortError, like fetch). */
function fakeFetch(value, ms, signal){
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(value), ms);
    const onAbort = () => { clearTimeout(t); const e = new Error("The operation was aborted."); e.name = "AbortError"; reject(e); };
    if(signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort, { once: true });
  });
}

export default function(t){
  t.test("FRED has its own timeout and keeps the provider on first and subsequent reads", async a => {
    const f = fakeFetchImpl(url => url === "/api/health" ? { body: HEALTHY } : {
      ms: 50, body: [], headers: { "X-CD-FRED": url.includes("DGS10") ? "api" : "csv-fallback" },
    });
    const src = createSource({ fetchImpl: f, timeout: 20, fredTimeout: 500 });
    a.eq((await src.request({ api: "fred?id=DGS10" })).source, "FRED API");
    a.eq((await src.request({ api: "fred?id=DGS2" })).source, "FRED CSV (API unavailable)");
    a.ok((await src.request({ api: "quote?symbols=SPY" }).catch(e => e)).timeout);
  });

  t.test("isAbortError recognises abortError() and fetch-style AbortError only", a => {
    a.ok(isAbortError(abortError()), "abortError()");
    const dom = new Error("x"); dom.name = "AbortError";
    a.ok(isAbortError(dom), "name AbortError");
    a.ok(!isAbortError(new Error("HTTP 500")), "ordinary error");
    a.ok(!isAbortError(new Error("timeout after 12000 ms")), "timeout is a failure");
    a.ok(!isAbortError(null) && !isAbortError(undefined), "nullish");
  });

  t.test("channel: starting a request aborts the previous one on the same channel only", a => {
    const ch = createChannels();
    const s1 = ch.start("chart"), w1 = ch.start("watch");
    const s2 = ch.start("chart");
    a.ok(s1.aborted, "first chart request aborted");
    a.ok(!s2.aborted, "new chart request live");
    a.ok(!w1.aborted, "other channel untouched");
    ch.abort("chart");
    a.ok(s2.aborted, "abort(name) aborts the current one");
    a.ok(!ch.busy("chart"), "channel idle after abort");
    ch.abort("nothing");   // no-op, must not throw
  });

  t.test("channel: done() forgets only the current controller", a => {
    const ch = createChannels();
    const s1 = ch.start("live");
    const s2 = ch.start("live");
    ch.done("live", s1);                       // stale settle must not clear the newer request
    a.ok(ch.busy("live"), "still busy with s2");
    ch.done("live", s2);
    a.ok(!ch.busy("live"), "idle after s2 settled");
    ch.abort("live");
    a.ok(!s2.aborted, "a settled request is not aborted later");
  });

  t.test("five rapid requests on one channel: only the last completes", async a => {
    const ch = createChannels();
    const settled = [];
    const ps = ["SPY","QQQ","AAPL","MSFT","NVDA"].map((sym, i) => {
      const sig = ch.start("chart");
      // earlier requests are slower, so without aborts they would land last and win
      return fakeFetch(sym, 60 - i * 10, sig)
        .then(v => { settled.push(["ok", v]); ch.done("chart", sig); })
        .catch(e => { settled.push([isAbortError(e) ? "abort" : "fail", sym]); });
    });
    await Promise.all(ps);
    a.eq(settled.filter(s => s[0] === "ok").length, 1, "completed");
    a.eq(settled.find(s => s[0] === "ok")[1], "NVDA", "the completed one");
    a.eq(settled.filter(s => s[0] === "abort").length, 4, "aborted");
    a.eq(settled.filter(s => s[0] === "fail").length, 0, "no failures reported");
  });

  t.test("withTimeout: outer abort is an abort, the timer is a timeout", async a => {
    const outer = new AbortController();
    const t1 = withTimeout(outer.signal, 1000);
    outer.abort();
    a.ok(t1.signal.aborted, "outer abort propagates");
    a.ok(!t1.timedOut(), "not a timeout");
    t1.cleanup();

    const t2 = withTimeout(new AbortController().signal, 5);
    await sleep(25);
    a.ok(t2.signal.aborted, "timer aborts");
    a.ok(t2.timedOut(), "reported as timeout");
    t2.cleanup();

    const t3 = withTimeout(null, 5);           // no outer signal (callers without a channel)
    t3.cleanup();
    await sleep(15);
    a.ok(!t3.signal.aborted, "cleanup cancels the timer");

    const pre = new AbortController(); pre.abort();
    const t4 = withTimeout(pre.signal, 1000);
    a.ok(t4.signal.aborted && !t4.timedOut(), "already-aborted outer signal");
    t4.cleanup();
  });

  t.test("createLatest: a slow early search reply is dropped", async a => {
    const seq = createLatest();
    const shown = [];
    const run = async (q, ms) => { const tok = seq.next(); await sleep(ms); if(seq.isLatest(tok)) shown.push(q); };
    await Promise.all([run("A", 40), run("AA", 5), run("AAP", 15)]);
    a.eq(shown.join(","), "AAP", "only the newest query renders");
    const tok = seq.next(); seq.cancel();
    a.ok(!seq.isLatest(tok), "cancel() invalidates the outstanding token");
  });

  t.test("liveMergeAllowed: blocks a merge across a symbol/interval/range change or a pending load", a => {
    const st = { loadSeq: 3, loadedSeq: 3, symbol: "SPY", interval: "1d", range: "1y" };
    const key = viewKey(st);
    a.ok(liveMergeAllowed(st, key), "same view, bars loaded");
    a.ok(!liveMergeAllowed({ ...st, symbol: "AAPL" }, key), "symbol changed");
    a.ok(!liveMergeAllowed({ ...st, interval: "1wk" }, key), "interval changed");
    a.ok(!liveMergeAllowed({ ...st, range: "5y" }, key), "range changed");
    a.ok(!liveMergeAllowed({ ...st, loadSeq: 4 }, key), "newer load started");
    // setSymbol -> loadChart bumped loadSeq but the new bars have not arrived: candles are still SPY's
    const pending = { loadSeq: 4, loadedSeq: 3, symbol: "AAPL", interval: "1d", range: "1y" };
    a.ok(!liveMergeAllowed(pending, viewKey(pending)), "load in flight");
    // switched away and back to the same symbol while the tick was out: loadSeq differs, still blocked
    a.ok(!liveMergeAllowed({ ...st, loadSeq: 5, loadedSeq: 5 }, key), "A -> B -> A");
  });

  /* ---- item 8: getJson, the de-duplicator and the data source ---- */

  t.test("getJson: cache headers, error status + server detail, timeout, abort", async a => {
    const f = fakeFetchImpl(url => ({
      "/ok": { body: BODY, headers: { "X-CD-Cache": "hit", "X-CD-Age": "3" } },
      "/plain": { body: BODY },
      "/bad": { status: 400, body: { error: "bad_request", detail: "symbol: 1-20 characters" } },
      "/crumb": { status: 503, body: { error: "crumb_unavailable" } },
      "/nf": { status: 404, body: { chart: { error: { code: "Not Found" } } } },
      // the server's replacement for a non-JSON upstream error page (server/api.py _load)
      "/up500": { status: 500, body: { error: "upstream_error", detail: "Yahoo answered with an error" } },
      "/slow": { hang: true },
    })[url]);
    const r = await getJson(f, "/ok", 100, null);
    a.eq(JSON.stringify(r), JSON.stringify({ data: BODY, cache: "hit", age: 3 }), "data + headers");
    const p = await getJson(f, "/plain", 100, null);
    a.ok(p.cache === null && p.age === null, "no headers: nulls (the /yahoo/ passthrough of an older server)");
    // item 38 fix round 1: a good answer's headers are handed over (a refused one's are not)
    const seen = [], note = get => seen.push(get("X-CD-Cache"));
    await getJson(f, "/ok", 100, null, note); await getJson(f, "/plain", 100, null, note); await getJson(f, "/bad", 100, null, note).catch(e => e);
    a.eq(JSON.stringify(seen), JSON.stringify(["hit", null]));
    const heard = [], src = createSource({ fetchImpl: fakeFetchImpl(() => ({ body: { ok: true }, headers: { "X-CD-Cache": "miss" } })), onAnswer: get => heard.push(get("X-CD-Cache")) });
    await src.request({ api: "chart?symbol=A", yahoo: null }); a.eq(heard.join(), "miss", "a data answer's");
    const e400 = await getJson(f, "/bad", 100, null).catch(e => e);
    a.eq(e400.status, 400); a.eq(e400.message, "HTTP 400: symbol: 1-20 characters", "server detail in the message");
    const e503 = await getJson(f, "/crumb", 100, null).catch(e => e);
    a.eq(e503.message, "HTTP 503: crumb_unavailable");
    const e404 = await getJson(f, "/nf", 100, null).catch(e => e);
    a.eq(e404.message, "HTTP 404", "Yahoo's own error body: status only, as before");
    const e500 = await getJson(f, "/up500", 100, null).catch(e => e);
    a.eq(e500.message, "HTTP 500: Yahoo answered with an error", "the status once (was \"HTTP 500: HTTP 500\")");
    a.eq(e500.message.split("500").length - 1, 1, "500 appears once");
    const te = await getJson(f, "/slow", 20, null).catch(e => e);
    a.ok(te.timeout === true && te.message === "timeout after 20 ms", "timeout marked");
    const ctrl = new AbortController();
    const pa = getJson(f, "/slow", 1000, ctrl.signal); ctrl.abort();
    a.ok(isAbortError(await pa.catch(e => e)), "caller's abort is an AbortError");
  });

  t.test("dedupe: identical requests share one fetch, each caller gets its own copy", async a => {
    const f = fakeFetchImpl(() => ({ ms: 30, body: { n: 1 } }));
    const dd = createDeduper((url, signal) => getJson(f, url, 1000, signal));
    const [x, y, z] = await Promise.all([dd.get("/a", null), dd.get("/a", new AbortController().signal), dd.get("/b", null)]);
    a.eq(f.calls.join(","), "/a,/b", "one fetch per distinct URL");
    a.eq(x.data.n, 1); a.eq(y.data.n, 1);
    a.ok(x.data !== y.data, "a joiner gets a copy, so a caller's mutation cannot reach another");
    a.eq(dd.size(), 0, "nothing left in flight");
    await dd.get("/a", null);
    a.eq(f.calls.length, 3, "a settled request is not reused (that is item 50's cache, not de-duplication)");
  });

  t.test("dedupe: one channel's abort never cancels a request another caller still waits on", async a => {
    let aborted = 0;
    const f = fakeFetchImpl(() => ({ ms: 40, body: BODY }));
    const run = (url, signal) => { signal.addEventListener("abort", () => aborted++); return getJson(f, url, 1000, signal); };
    const dd = createDeduper(run);
    const chart = new AbortController(), prefetch = new AbortController();
    const pc = dd.get("/c", chart.signal), pp = dd.get("/c", prefetch.signal);
    await sleep(5); chart.abort();                         // the chart channel moved on (new symbol)
    a.ok(isAbortError(await pc.catch(e => e)), "the leaving caller is told AbortError at once");
    const r = await pp;
    a.eq(r.data, BODY, "the other caller still gets the answer");
    a.eq(aborted, 0, "the shared fetch was never aborted");
    a.eq(f.calls.length, 1);
    // when every caller has left, the fetch is aborted and the next caller starts afresh
    const c1 = new AbortController(), c2 = new AbortController();
    const q1 = dd.get("/d", c1.signal), q2 = dd.get("/d", c2.signal);
    await sleep(5); c1.abort(); c2.abort();
    a.ok(isAbortError(await q1.catch(e => e)) && isAbortError(await q2.catch(e => e)), "both left");
    await sleep(1);
    a.eq(aborted, 1, "aborted once the last caller left");
    a.eq(dd.size(), 0);
    const again = await dd.get("/d", null);
    a.eq(again.data, BODY, "a later request is not handed the abandoned one");
    a.eq(f.calls.filter(u => u === "/d").length, 2);
    // errors reach every caller
    const g = createDeduper(() => Promise.reject(Object.assign(new Error("HTTP 502"), { status: 502 })));
    const errs = await Promise.all([g.get("/e", null).catch(e => e), g.get("/e", null).catch(e => e)]);
    a.ok(errs.every(e => e.status === 502), "the failure is shared");
  });

  t.test("source: /api first after one shared health check; X-CD-Cache passed through", async a => {
    const f = fakeFetchImpl(url => url === "/api/health" ? { ms: 5, body: HEALTHY }
      : url.startsWith("/api/") ? { ms: 5, body: BODY, headers: { "X-CD-Cache": "miss", "X-CD-Age": "0" } } : { status: 500 });
    const src = createSource({ fetchImpl: f });
    a.eq(src.mode(), null, "not asked yet");
    const [r1, r2] = await Promise.all([
      src.request({ api: "chart?symbol=AAPL&interval=1d&range=1y", yahoo: "v8/finance/chart/AAPL?range=1y" }, null),
      src.request({ api: "spark?symbols=SPY", yahoo: "v8/finance/spark?symbols=SPY" }, null)]);
    a.eq(f.calls.filter(u => u === "/api/health").length, 1, "one health check for both");
    a.eq(r1.source, "local server"); a.eq(r1.cache, "miss"); a.eq(r1.age, 0); a.eq(r1.data, BODY);
    a.eq(r2.source, "local server");
    a.eq(src.mode(), true); a.eq(src.info().edition, "owner", "health answer kept for later items");
    a.ok(!f.calls.some(u => u.startsWith("/yahoo/")), "no passthrough used");
    const q = await src.request({ api: "quote?symbols=AAPL", yahoo: null }, null);
    a.eq(q.data, BODY, "crumb route through /api");
  });

  t.test("source: /yahoo/ fallback while /api/health fails, quote unavailable, re-probe later", async a => {
    let t = 1000, apiUp = false;
    const f = fakeFetchImpl(url => {
      if(url.startsWith("/api/")) return apiUp ? { body: url === "/api/health" ? HEALTHY : BODY } : { status: 404, body: { x: 1 } };
      return { body: BODY };
    });
    const src = createSource({ fetchImpl: f, now: () => t, reprobeMs: 15000 });
    const r = await src.request({ api: "chart?symbol=A&interval=1d&range=1y", yahoo: "v8/finance/chart/A?range=1y" }, null);
    a.eq(r.source, "local proxy"); a.eq(r.cache, null);
    a.eq(src.mode(), false);
    const q = await src.request({ api: "quote?symbols=A", yahoo: null }, null).catch(e => e);
    a.ok(q.status === 503 && /server v2/.test(q.message), "quote has no fallback: 503 (not a crash)");
    apiUp = true; t += 5000;
    await src.request({ api: "spark?symbols=A", yahoo: "v8/finance/spark?symbols=A" }, null);
    a.eq(f.calls.filter(u => u === "/api/health").length, 1, "not asked again within reprobeMs");
    t += 11000;
    const r2 = await src.request({ api: "spark?symbols=A", yahoo: "v8/finance/spark?symbols=A" }, null);
    a.eq(r2.source, "local server", "a server that gained /api is used once re-probed");
    // reset() (Retry) re-probes at once
    const src2 = createSource({ fetchImpl: fakeFetchImpl(u => u === "/api/health" ? { refuse: true } : { body: BODY }), now: () => t });
    await src2.request({ api: "x", yahoo: "y" }, null);
    a.eq(src2.mode(), false, "server down at boot: fallback");
    src2.reset();
    await src2.request({ api: "x", yahoo: "y" }, null);
    a.eq(src2.mode(), false, "asked again after reset (still down)");
  });

  /* Item 41 part 3 (section 7.8's network check, found live): welcome.js asked /api/health with a fetch of its own at
     every boot whose welcome was not done, at the same moment as the source's probe the first chart request waits for:
     two concurrent GETs of one URL. health() joins the probe. */
  t.test("item 41 part 3: source.health() joins the probe in flight (one GET of /api/health for a request and the welcome's edition), answers a known answer at once, and null for a server with no /api", async a => {
    const f = fakeFetchImpl(url => url === "/api/health" ? { ms: 20, body: HEALTHY } : { ms: 5, body: BODY });
    const src = createSource({ fetchImpl: f });
    const [r, h] = await Promise.all([src.request({ api: "chart?symbol=AAPL", yahoo: "v8/x" }, null), src.health()]);
    a.eq(r.source, "local server");
    a.eq(h && h.edition, "owner", "the probe's answer");
    a.eq(f.calls.filter(u => u === "/api/health").length, 1, "one GET of /api/health for both (was two)");
    const again = await src.health();
    a.eq(again, h, "a known answer: no request");
    a.eq(f.calls.filter(u => u === "/api/health").length, 1);
    // health() first, the request joining it
    const g = fakeFetchImpl(url => url === "/api/health" ? { ms: 20, body: HEALTHY } : { ms: 5, body: BODY });
    const src2 = createSource({ fetchImpl: g });
    const p = src2.health();
    await src2.request({ api: "spark?symbols=SPY", yahoo: "v8/y" }, null);
    a.eq((await p).edition, "owner");
    a.eq(g.calls.filter(u => u === "/api/health").length, 1, "the request joined the health() probe");
    // no /api: null, never a rejection
    const src3 = createSource({ fetchImpl: fakeFetchImpl(u => u === "/api/health" ? { refuse: true } : { body: BODY }) });
    a.eq(await src3.health(), null, "server down: null");
    a.eq(src3.mode(), false);
  });

  t.test("source: abort while waiting for the health check sends nothing; network failure stays a TypeError", async a => {
    const f = fakeFetchImpl(url => url === "/api/health" ? { ms: 30, body: HEALTHY } : { refuse: true });
    const src = createSource({ fetchImpl: f });
    const ctrl = new AbortController();
    const p = src.request({ api: "chart?x", yahoo: "v8/x" }, ctrl.signal);
    await sleep(5); ctrl.abort();
    a.ok(isAbortError(await p.catch(e => e)), "AbortError");
    await sleep(40);
    a.eq(f.calls.join(","), "/api/health", "only the shared health check went out");
    const e = await src.request({ api: "chart?x", yahoo: "v8/x" }, null).catch(err => err);
    a.ok(e instanceof TypeError, "server stopped after the health check: the fetch TypeError reaches the caller");
    a.eq(src.mode(), true, "a failed request does not switch /api off");
  });

  t.test("requester: a poll slower than its period still finishes (ticks skip, not abort)", async a => {
    // 300 ms, not 50: three 15 ms sleeps can take > 50 ms on Windows timers (seen in item 4's runs)
    const fetchImpl = fakeFetchImpl(() => ({ ms: 300, body: BODY }));
    const rq = createRequester((path, signal) => fetchImpl(path, { signal }).then(r => r.json()));
    const outcomes = [];
    const tick = () => rq.request("live", { channel: "live", poll: true })
      .then(() => outcomes.push("ok"), e => outcomes.push(isAbortError(e) ? "skip" : "fail"));
    const ps = [tick()];
    for(let i = 0; i < 3; i++){ await sleep(15); ps.push(tick()); }   // period 15 ms < 300 ms request
    await Promise.all(ps);
    a.eq(outcomes.filter(o => o === "ok").length, 1, "the first poll completed");
    a.eq(outcomes.filter(o => o === "skip").length, 3, "later ticks skipped");
    a.eq(fetchImpl.calls.length, 1, "only one request ever sent");
    a.ok(!rq.busy("live"), "channel idle afterwards");
    await tick();
    a.eq(outcomes[outcomes.length - 1], "ok", "next tick runs once idle");
  });

  t.test("requester: user requests supersede, abort() cancels a poll, channels are separate", async a => {
    const fetchImpl = fakeFetchImpl(url => ({ ms: 20, body: url }));
    const rq = createRequester((path, signal) => fetchImpl(path, { signal }).then(r => r.json()));
    const res = [];
    const go = (path, opts) => rq.request(path, opts).then(v => res.push(v), e => res.push(isAbortError(e) ? "abort:" + path : "fail"));
    const ps = [go("w1", { channel: "watch", poll: true }), go("c1", { channel: "chart" }), go("l1", { channel: "live", poll: true })];
    await sleep(5);
    ps.push(go("w2", { channel: "watch" }));            // list changed: supersedes the poll
    ps.push(go("c2", { channel: "chart" }));            // new symbol: supersedes the load
    rq.abort("live");                                  // loadChart cancels the old view's tick
    await Promise.all(ps);
    a.eq(res.slice().sort().join(","), "abort:c1,abort:l1,abort:w1,c2,w2", "outcomes");
  });
}
