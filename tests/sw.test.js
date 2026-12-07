/* Item 53: sw.js, the offline-fallback service worker, run in a Node vm sandbox with a fake
   worker scope (self, caches, fetch, clients, registration). It must cache exactly one URL
   (/offline.html, past the HTTP cache), answer only top-level same-origin GET navigations outside
   /api/ and /yahoo/, give the network's answer whenever there is one (any status), use the
   navigation-preload answer when there is one, show the cached page only when the network gives
   no answer, and delete only its own older caches.
   Node only (tests/run.mjs NODE_SUITES): it reads the file and uses node:vm. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = readFileSync(fileURLToPath(new URL("../sw.js", import.meta.url)), "utf8");
const ORIGIN = "http://127.0.0.1:8186";

function makeWorker({ network, preload } = {}){
  const handlers = {};
  const stores = new Map();              // cache name -> Map(url -> response)
  const log = { fetched: [], added: [], deleted: [], skipWaiting: 0, claimed: 0, preloadEnabled: 0 };
  class Req {
    constructor(url, init = {}){
      this.url = new URL(typeof url === "string" ? url : url.url, ORIGIN + "/sw.js").href;
      this.cache = init.cache || "default";
      this.mode = init.mode || "cors";
      this.method = init.method || "GET";
    }
  }
  const resp = (body, status = 200) => ({ body, status, ok: status >= 200 && status < 300, isResp: true });
  const caches = {
    async open(name){
      if(!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name);
      return {
        async add(req){ log.added.push({ cacheName: name, url: req.url, cache: req.cache }); m.set(req.url, resp("OFFLINE PAGE")); },
      };
    },
    async keys(){ return [...stores.keys()]; },
    async delete(name){ log.deleted.push(name); return stores.delete(name); },
    async match(url, opts = {}){
      const abs = new URL(url, ORIGIN).href;
      const names = opts.cacheName ? [opts.cacheName] : [...stores.keys()];
      for(const n of names){ const m = stores.get(n); if(m && m.has(abs)) return m.get(abs); }
      return undefined;
    },
  };
  const self = {
    location: new URL(ORIGIN + "/sw.js"),
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: async () => { log.skipWaiting++; },
    clients: { claim: async () => { log.claimed++; } },
    registration: { navigationPreload: { enable: async () => { log.preloadEnabled++; } } },
  };
  const ctx = {
    self, caches, Request: Req, URL, console,
    Response: { error: () => ({ type: "error", isResp: true }) },
    fetch: async req => { log.fetched.push(req.url); return network(req); },
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: "sw.js" });
  const run = async (type, extra = {}) => {
    const waits = [];
    let responded = null;
    const ev = { ...extra, waitUntil: p => waits.push(p), respondWith: p => { responded = p; } };
    handlers[type](ev);
    await Promise.all(waits);
    return responded ? await responded : undefined;
  };
  return { handlers, stores, log, run, Req, resp, ctx, preload };
}

const nav = (w, path, init = {}) => new w.Req(ORIGIN + path, { mode: "navigate", ...init });

export default function(t){
  t.test("install caches exactly /offline.html past the HTTP cache; activate claims and cleans only its own old caches", async assert => {
    const w = makeWorker({ network: async () => { throw new TypeError("offline"); } });
    await w.run("install");
    assert.eq(w.log.added.length, 1);
    assert.eq(w.log.added[0].url, ORIGIN + "/offline.html");
    assert.eq(w.log.added[0].cache, "reload", "bypasses the HTTP cache");
    const name = w.log.added[0].cacheName;
    assert.ok(/^chartdesk-offline-[0-9a-f]{12}$/.test(name), name);
    assert.eq(w.log.skipWaiting, 1);
    w.stores.set("chartdesk-offline-000000000000", new Map());
    w.stores.set("someone-else", new Map());
    await w.run("activate");
    assert.eq(w.log.deleted.join(","), "chartdesk-offline-000000000000", "only its own older copy");
    assert.ok(w.stores.has(name) && w.stores.has("someone-else"));
    assert.eq(w.log.claimed, 1); assert.eq(w.log.preloadEnabled, 1);
    assert.eq([...w.stores.values()].reduce((n, m) => n + m.size, 0), 1, "one cached response in all");
  });

  t.test("only top-level same-origin GET navigations outside /api/ and /yahoo/ are answered", async assert => {
    const w = makeWorker({ network: async () => w.resp("NET") });
    await w.run("install");
    const untouched = [
      new w.Req(ORIGIN + "/js/main.js"),                                   // app code
      new w.Req(ORIGIN + "/api/chart?symbol=SPY"),                         // data
      new w.Req(ORIGIN + "/yahoo/v8/finance/chart/SPY"),
      new w.Req(ORIGIN + "/manifest.webmanifest"),
      nav(w, "/api/health"), nav(w, "/yahoo/v1/finance/search?q=a"),     // navigations to data
      new w.Req("https://example.com/", { mode: "navigate" }),             // another origin
      new w.Req("http://localhost:8186/", { mode: "navigate" }),           // item 6's carry-over host
      nav(w, "/", { method: "POST" }),
    ];
    for(const req of untouched){
      const r = await w.run("fetch", { request: req, preloadResponse: Promise.resolve(undefined) });
      assert.eq(r, undefined, "no respondWith for " + req.url + " " + req.mode + " " + req.method);
    }
    assert.eq(w.log.fetched.length, 0, "the worker itself fetched nothing for them");
    for(const path of ["/", "/?app=1", "/index.html", "/tests/indicators.html", "/offline.html"]){
      const r = await w.run("fetch", { request: nav(w, path), preloadResponse: Promise.resolve(undefined) });
      assert.eq(r && r.body, "NET", path);
    }
  });

  t.test("the network's answer always wins (any status); the offline page only when nothing answers", async assert => {
    let mode = "ok";
    const w = makeWorker({ network: async req => {
      if(mode === "down") throw new TypeError("Failed to fetch");
      return w.resp(mode === "404" ? "NOT FOUND" : "APP", mode === "404" ? 404 : mode === "500" ? 500 : 200);
    } });
    await w.run("install");
    const go = () => w.run("fetch", { request: nav(w, "/?x=1"), preloadResponse: Promise.resolve(undefined) });
    assert.eq((await go()).body, "APP");
    mode = "404"; assert.eq((await go()).status, 404, "an HTTP error is the server's answer, passed on");
    mode = "500"; assert.eq((await go()).status, 500);
    mode = "down";
    const r = await go();
    assert.eq(r.body, "OFFLINE PAGE", "server not running: the offline page");
    mode = "ok"; assert.eq((await go()).body, "APP", "recovers as soon as the server answers (Retry)");
    // never served from the cache while the network answers, even for /offline.html's own URL
    w.log.fetched.length = 0;
    const own = await w.run("fetch", { request: nav(w, "/offline.html"), preloadResponse: Promise.resolve(undefined) });
    assert.eq(own.body, "APP"); assert.eq(w.log.fetched.length, 1);
  });

  t.test("navigation preload: its answer is used (no second request); a failed preload shows the page", async assert => {
    const w = makeWorker({ network: async () => w.resp("SECOND") });
    await w.run("install");
    let r = await w.run("fetch", { request: nav(w, "/"), preloadResponse: Promise.resolve(w.resp("PRELOADED")) });
    assert.eq(r.body, "PRELOADED"); assert.eq(w.log.fetched.length, 0, "no duplicate request");
    r = await w.run("fetch", { request: nav(w, "/"), preloadResponse: Promise.reject(new TypeError("net::ERR_CONNECTION_REFUSED")) });
    assert.eq(r.body, "OFFLINE PAGE");
  });

  t.test("no cached page (install never finished): the browser's own error, never something else", async assert => {
    const w = makeWorker({ network: async () => { throw new TypeError("offline"); } });
    const r = await w.run("fetch", { request: nav(w, "/"), preloadResponse: Promise.resolve(undefined) });
    assert.eq(r.type, "error");
  });
}
