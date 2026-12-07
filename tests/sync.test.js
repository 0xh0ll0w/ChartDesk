/* Item 10 (fix round 1): js/sync.js, the save and sync state machine, against an in-memory data
   folder with the server's rules (If-Match -> 412 with the current copy, If-None-Match -> 304,
   X-CD-Backup and POST /backup keep copies) and a fake localStorage, window, document,
   BroadcastChannel, fetch and clock. Every case imports a fresh copy of sync.js
   ("../js/sync.js?case=N"), so module state never leaks between cases; two tabs are two copies
   over one storage and one channel.

   Node only (tests/run.mjs): the cases replace browser globals for their duration, which a page
   cannot do for its own window. The fakes are installed at the start of each case and the real
   globals are put back at its end; every timer sync.js sets goes to the case's fake clock, so
   nothing it schedules can fire after the case. */
import { hashStr, defaultDoc, flatSymbols, activeList, LS_DOC, LS_SYNC, LS_PEER } from "../js/userdata.js";

const BLOCKED = "blocked";                       // a window whose localStorage getter throws
const GLOBALS = ["window", "document", "fetch", "BroadcastChannel", "setTimeout", "clearTimeout", "localStorage"];
let cur = null, saved = null, caseNo = 0;
const realImmediate = typeof setImmediate === "function" ? setImmediate : fn => Promise.resolve().then(fn);
/** Let every pending promise chain run (the fake fetch answers without timers). */
const settle = async (n = 4) => { for(let i = 0; i < n; i++) await new Promise(r => realImmediate(r)); };

function install(){
  saved = { now: Date.now };
  for(const k of GLOBALS) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const def = (k, get) => Object.defineProperty(globalThis, k, { configurable: true, get });
  def("window", () => cur.window);
  def("document", () => cur.document);
  def("fetch", () => cur.server.fetch);
  def("BroadcastChannel", () => cur.BC);
  def("localStorage", () => cur.window.localStorage);
  def("setTimeout", () => cur.clock.setTimeout);
  def("clearTimeout", () => cur.clock.clearTimeout);
  Date.now = () => cur.clock.epoch + cur.clock.now;
}
function uninstall(){
  for(const k of GLOBALS){ const d = saved[k]; if(d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  Date.now = saved.now;
  saved = null; cur = null;
}

function memStorage(init = {}){
  const m = new Map(Object.entries(init));
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { m.set(k, String(v)); },
           removeItem: k => { m.delete(k); }, keys: () => [...m.keys()], map: m };
}
function fakeClock(){
  const q = new Map();
  let seq = 0;
  const c = {
    now: 0, epoch: 1_794_600_000_000,
    setTimeout: (fn, ms = 0) => { const id = ++seq; q.set(id, { fn, at: c.now + Math.max(0, Number(ms) || 0) }); return id; },
    clearTimeout: id => { q.delete(id); },
    /** Move time on by `ms`, running each timer that falls due (in order) and what it starts. */
    async advance(ms){
      const end = c.now + ms;
      for(;;){
        let id = null, t = null;
        for(const [k, v] of q) if(v.at <= end && (!t || v.at < t.at)){ id = k; t = v; }
        if(!t) break;
        q.delete(id); c.now = t.at;
        t.fn();
        await settle();
      }
      c.now = end;
      await settle();
    },
  };
  return c;
}
function fakeWindow(storage){
  const w = new EventTarget();
  Object.defineProperty(w, "localStorage", { get(){
    if(storage === BLOCKED) throw new DOMException("Access is denied for this document.", "SecurityError");
    return storage;
  } });
  return w;
}
function fakeDocument(toasts){
  const d = new EventTarget();
  d.hidden = false;
  d.createElement = () => ({ className: "", textContent: "", href: "", download: "", remove(){}, click(){} });
  const host = { appendChild: el => { if(el.className === "toast") toasts.push(el.textContent); } };
  d.querySelector = sel => sel === "#toasts" ? host : null;
  d.body = { appendChild(){} };
  return d;
}
function fakeBus(){
  const chans = new Set();
  return class FakeBroadcastChannel {
    constructor(name){ this.name = name; this.onmessage = null; chans.add(this); }
    postMessage(data){
      const msg = JSON.parse(JSON.stringify(data));
      for(const c of chans) if(c !== this && c.name === this.name) Promise.resolve().then(() => c.onmessage && c.onmessage({ data: msg }));
    }
    close(){ chans.delete(this); }
  };
}

const quote = t => `"${t}"`;
const unquote = v => v ? String(v).replace(/^W\//, "").replace(/"/g, "").trim() : null;
function resp(status, body, headers = {}){
  const text = body == null ? "" : typeof body === "string" ? body : JSON.stringify(body);
  return { status, ok: status >= 200 && status < 300, headers: { get: k => headers[k.toLowerCase()] ?? null },
           text: async () => text, blob: async () => new Blob([text]) };
}
/** The data folder routes with the server's rules (server/storage.py, server/store_routes.py). */
function fakeServer(){
  const S = { data: null, backups: [], log: [], down: false, routes: true, hooks: [], failBackup: false, recovered: null };
  S.etag = () => S.data == null ? "none" : "e" + hashStr(S.data);
  S.doc = () => S.data == null ? null : JSON.parse(S.data);
  /** Another browser or program saves `obj` (bypassing If-Match, as if it had read the latest). */
  S.put = obj => { S.data = JSON.stringify(obj); return S.etag(); };
  S.edit = fn => { const d = S.doc(); fn(d); d.updatedAt = new Date().toISOString(); return S.put(d); };
  S.requests = (method, path = "/api/userdata") => S.log.filter(r => r.method === method && r.path === path);
  S.fetch = async (url, init = {}) => {
    const method = (init.method || "GET").toUpperCase(), path = String(url).split("?")[0];
    const h = {};
    for(const [k, v] of Object.entries(init.headers || {})) h[k.toLowerCase()] = String(v);
    const e = { method, path, url: String(url), headers: h, body: init.body, keepalive: !!init.keepalive, status: null };
    S.log.push(e);
    const answer = (status, body, headers) => { e.status = status; return resp(status, body, headers); };
    if(S.down) throw new TypeError("Failed to fetch");
    if(!S.routes) return answer(404, { error: "not_found" });
    if(h["x-chartdesk"] !== "1") return answer(403, { error: "forbidden" });
    if(path === "/api/userdata" && method === "GET"){
      const tag = S.etag();
      if(h["if-none-match"] && unquote(h["if-none-match"]) === tag) return answer(304, null, { etag: quote(tag) });
      const hd = { etag: quote(tag) };
      if(S.recovered){ hd["x-cd-recovered"] = S.recovered; S.recovered = null; }
      return answer(200, S.data ?? "{}", hd);
    }
    if(path === "/api/userdata" && method === "PUT"){
      // a hook runs just before this PUT is handled: another save lands (S.edit), the request is
      // lost (throw: a network error) or the server answers something else (return {status, body})
      const hook = S.hooks.shift();
      const out = hook ? hook(S) : null;
      if(out && out.status) return answer(out.status, out.body ?? null);
      if(!h["if-match"]) return answer(428, { error: "precondition_required" });
      const tag = S.etag();
      if(unquote(h["if-match"]) !== tag) return answer(412, { error: "conflict", etag: tag, doc: S.doc() });
      const kind = h["x-cd-backup"] || null;
      let backup = null;
      if(kind && S.data != null){ backup = `${kind}-${S.backups.length + 1}.json`; S.backups.push({ name: backup, kind, doc: S.doc() }); }
      S.data = init.body;
      return answer(200, { ok: true, etag: S.etag(), backup }, { etag: quote(S.etag()) });
    }
    if(path === "/api/userdata/backup" && method === "POST"){
      const kind = new URL(String(url), "http://127.0.0.1").searchParams.get("kind");
      if(kind !== "browser" && kind !== "conflict") return answer(400, { error: "bad_request", detail: "kind" });
      if(S.failBackup) return answer(S.failBackup === true ? 500 : S.failBackup, { error: "disk_full" });
      const name = `${kind}-${S.backups.length + 1}.json`;
      S.backups.push({ name, kind, doc: JSON.parse(init.body) });
      return answer(200, { ok: true, name });
    }
    return answer(404, { error: "not_found" });
  };
  return S;
}

/** Run `fn(env)` with the fakes installed; the real globals are always put back. */
async function withCase({ storage = memStorage(), server = fakeServer() } = {}, fn){
  install();
  const toasts = [];
  cur = { clock: fakeClock(), server, storage, toasts, document: fakeDocument(toasts), BC: fakeBus(), window: null };
  try{
    cur.window = fakeWindow(storage);
    const env = cur;
    /** A fresh sync.js in its own window over this case's storage (a tab, or a reload). */
    env.tab = async (opts) => {
      const w = fakeWindow(env.storage);
      env.window = w;
      const S = await import(`../js/sync.js?case=${++caseNo}`);
      const remote = [];
      const doc = await S.initUserData(opts);
      S.onRemoteChange((prev, next, o) => remote.push({ prev, next, full: o.full }));
      await settle();
      return { S, w, doc, remote };
    };
    await fn(env);
    await settle();
  }finally{ uninstall(); }
}

const docWith = fn => { const d = defaultDoc(); d.updatedAt = "2026-11-14T10:00:00.000Z"; if(fn) fn(d); return d; };
const syms = d => flatSymbols(activeList(d)).join();
const setSyms = (d, list) => { activeList(d).sections[0].symbols = [...list]; };
const editSyms = (d, fn) => setSyms(d, fn(flatSymbols(activeList(d))));
const baseDoc = () => docWith(d => setSyms(d, ["SPY", "DIA", "QQQ"]));

export default function(t){
  t.test("boot with localStorage blocked (SecurityError) runs from the data folder's copy and saves to it", async a => {
    await withCase({ storage: BLOCKED }, async env => {
      env.server.put(docWith(d => { d.view.symbol = "QQQ"; setSyms(d, ["QQQ", "SPY"]); }));
      const { S, doc } = await env.tab();
      a.eq(doc.view.symbol, "QQQ"); a.eq(syms(doc), "QQQ,SPY");
      a.eq(S.syncStatus().state, "saved");
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit();
      await env.clock.advance(800);
      a.eq(syms(env.server.doc()), "QQQ,SPY,IWM", "saved without localStorage");
      a.eq(env.server.requests("PUT")[0].status, 200);
    });
  });

  t.test("first boot with old cd.* keys and no server copy: verbatim snapshot first, then the upload", async a => {
    const raw = { "cd.symbol": '"AAPL"', "cd.watch": '["AAPL","MSFT"]', "cd.theme": '"light"', "cd.proxyIdx": "1",
                  "cd.drawings": JSON.stringify({ AAPL: [{ id: "d1", type: "hline", price: 200 }] }), "cd.other": "kept" };
    await withCase({ storage: memStorage(raw) }, async env => {
      const { doc } = await env.tab();
      a.eq(env.server.log.map(r => r.method + " " + r.path).join(),
           "GET /api/userdata,POST /api/userdata/backup,PUT /api/userdata", "snapshot before the upload");
      const snap = env.server.backups[0];
      a.eq(snap.kind, "browser");
      for(const [k, v] of Object.entries(raw)) if(k !== "cd.other") a.eq(snap.doc.backup.legacy[k], v, k + " kept verbatim");
      const up = env.server.doc();
      a.eq(up.view.symbol, "AAPL"); a.eq(syms(up), "AAPL,MSFT"); a.eq(up.settings.theme, "light");
      a.eq(up.drawings.AAPL.length, 1); a.ok(!("backup" in up), "the upload is not marked as a backup");
      a.eq(env.storage.keys().sort().join(), [LS_DOC, LS_SYNC, "cd.other"].sort().join(), "old keys removed, others left alone");
      a.ok(env.toasts.some(x => /now saved in the data folder/.test(x)), "toast");
      a.eq(doc.view.symbol, "AAPL");
    });
  });

  t.test("a never-synced browser copy that differs is kept in backups/ before the server's copy replaces it", async a => {
    const mine = docWith(d => setSyms(d, ["XOM"]));
    await withCase({ storage: memStorage({ [LS_DOC]: JSON.stringify(mine) }) }, async env => {
      env.server.put(docWith(d => setSyms(d, ["QQQ"])));
      env.server.failBackup = true;                     // the copy cannot be kept yet: nothing is replaced
      const { S } = await env.tab();
      a.eq(syms(S.getDoc()), "XOM", "not replaced while it could not be kept");
      a.eq(env.server.requests("PUT").length, 0);
      env.server.failBackup = false;
      await S.checkServer("focus", true);
      a.eq(syms(S.getDoc()), "QQQ", "then the server's copy is shown");
      const b = env.server.backups[0];
      a.eq(b.kind, "browser"); a.eq(syms(b.doc), "XOM");
      a.eq(env.server.requests("PUT").length, 0, "the server's copy is not rewritten");
      a.ok(env.toasts.some(x => x.includes("backups/" + b.name)), "the toast names the file");
    });
  });

  t.test("a 412 with a change to a different unit merges both, with no conflict backup", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S, remote } = await env.tab();
      env.server.edit(d => { d.settings.theme = "light"; });            // another browser
      editSyms(S.getDoc(), l => [...l, "NFLX"]); S.commit();
      await env.clock.advance(800);
      const puts = env.server.requests("PUT");
      a.eq(puts.map(p => p.status).join(), "412,200");
      a.ok(!puts[1].headers["x-cd-backup"], "no conflict");
      const fin = env.server.doc();
      a.eq(fin.settings.theme, "light"); a.eq(syms(fin), "SPY,DIA,QQQ,NFLX");
      a.eq(S.getDoc().settings.theme, "light", "the other change is applied here");
      a.eq(remote.length, 1); a.eq(remote[0].full, false);
      a.eq(env.server.backups.length, 0);
      a.ok(!env.toasts.some(x => /Another window/.test(x)));
    });
  });

  t.test("the same unit changed on both sides: this tab wins and the server's version is kept as a conflict backup", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.edit(d => editSyms(d, l => [...l, "INTC"]));
      const other = env.server.doc();
      editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
      await env.clock.advance(800);
      const puts = env.server.requests("PUT");
      a.eq(puts.map(p => p.status).join(), "412,200");
      a.eq(env.server.log.slice(1).map(r => r.method + " " + r.url + " " + r.status).join(),
           "PUT /api/userdata 412,POST /api/userdata/backup?kind=conflict 200,PUT /api/userdata 200",
           "the other version is on disk before the PUT that replaces it");
      a.ok(!puts[1].headers["x-cd-backup"], "and is not copied a second time by the PUT");
      a.eq(syms(env.server.doc()), "SPY,QQQ");
      a.eq(env.server.backups.length, 1);
      const kept = env.server.backups[0];
      a.eq(kept.kind, "conflict");
      a.eq(syms(kept.doc), "SPY,DIA,QQQ,INTC", "the other version is kept");
      a.eq(kept.doc.backup.units.join(), "watchlists", "naming what both changed");
      const { backup, ...rest } = kept.doc;
      a.eq(JSON.stringify(rest), JSON.stringify(other), "the server's version exactly as it was stored");
      a.eq(env.toasts.filter(x => /Another window changed/.test(x) && x.includes("backups/" + env.server.backups[0].name)).length, 1);
    });
  });

  t.test("412 -> 412 -> 200: the conflict backup is still made when another save lands during the merge", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.edit(d => editSyms(d, l => [...l, "INTC"]));
      env.server.hooks = [null, s => { s.edit(d => { d.settings.theme = "light"; }); }];   // a third save before the conflict PUT
      editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
      await env.clock.advance(800);
      const puts = env.server.requests("PUT");
      a.eq(puts.map(p => p.status).join(), "412,412,200");
      a.eq(env.server.requests("POST", "/api/userdata/backup").length, 1, "one copy, made when the conflict was found");
      const fin = env.server.doc();
      a.eq(syms(fin), "SPY,QQQ"); a.eq(fin.settings.theme, "light");
      const kept = env.server.backups.filter(b => b.kind === "conflict");
      a.eq(kept.length, 1);
      a.ok(syms(kept[0].doc).includes("INTC"), "the other writer's version of the list is on disk");
      const told = env.toasts.filter(x => /Another window changed/.test(x));
      a.eq(told.length, 1, "told once: " + JSON.stringify(env.toasts));
      a.ok(told[0].includes("backups/" + kept[0].name), "naming the file");
    });
  });

  // fix round 2: the PUT that replaces the other writer's version can fail in many ways after the
  // merge (network, the 10 s timeout, a 5xx such as FolderLock's 503 busy, the tab closing); the
  // retry then sees the unit as changed by this tab only. The other version must already be on disk.
  for(const [label, fail] of [
    ["a network error", () => { throw new TypeError("Failed to fetch"); }],
    ["503 busy (another program holds the data folder)",
     () => ({ status: 503, body: { error: "busy", detail: "another program is changing the data folder; try again" } })],
  ]){
    t.test(`the PUT after a conflict fails with ${label}: after the retry the other writer's version is still on disk`, async a => {
      await withCase({}, async env => {
        env.server.put(baseDoc());
        const { S } = await env.tab();
        env.server.edit(d => editSyms(d, l => [...l, "INTC"]));           // another browser
        env.server.hooks = [null, fail];                                    // the PUT after the merge fails
        editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
        await env.clock.advance(800);
        a.eq(S.syncStatus().state, "offline");
        await env.clock.advance(2000);                                      // the first retry
        a.eq(syms(env.server.doc()), "SPY,QQQ", "this tab's change is saved");
        a.eq(S.syncStatus().state, "saved");
        const kept = env.server.backups.filter(b => b.kind === "conflict");
        a.eq(kept.length, 1, "backups: " + JSON.stringify(env.server.backups.map(b => b.name)));
        a.ok(kept.length && syms(kept[0].doc).includes("INTC"), "the other writer's version of the list is on disk");
        a.eq(env.toasts.filter(x => /Another window changed/.test(x) && kept.length && x.includes("backups/" + kept[0].name)).length, 1,
             "told once, naming the file: " + JSON.stringify(env.toasts));
      });
    });
  }

  t.test("the PUT after a conflict fails and the page is reloaded before the retry: the other writer's version is still on disk", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.edit(d => editSyms(d, l => [...l, "INTC"]));
      env.server.hooks = [null, () => { throw new TypeError("Failed to fetch"); }];
      editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
      await env.clock.advance(800);
      const R = await env.tab();                                            // reload: same storage, fresh module
      a.eq(syms(R.S.getDoc()), "SPY,QQQ", "the unsent change survived the reload");
      a.eq(syms(env.server.doc()), "SPY,QQQ", "and was saved at boot");
      const kept = env.server.backups.filter(b => b.kind === "conflict");
      a.eq(kept.length, 1, "backups: " + JSON.stringify(env.server.backups.map(b => b.name)));
      a.ok(kept.length && syms(kept[0].doc).includes("INTC"), "the other writer's version of the list is on disk");
    });
  });

  t.test("412 five times in a row (other saves keep landing first): saving is retried shortly, GET first", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.hooks = [0, 1, 2, 3, 4].map(i => s => { s.edit(d => { d.settings.theme = i % 2 ? "dark" : "light"; }); });
      editSyms(S.getDoc(), l => [...l, "NFLX"]); S.commit();
      await env.clock.advance(800);
      a.eq(env.server.requests("PUT").map(p => p.status).join(), "412,412,412,412,412");
      a.ok(S.syncStatus().dirty, "not saved yet");
      a.ok(S.syncStatus().state !== "error", "not left in an error: " + S.syncStatus().state);
      const n0 = env.server.log.length;
      await env.clock.advance(2000);
      a.eq(env.server.log.slice(n0).map(r => r.method + " " + r.status).join(), "GET 200,PUT 200");
      a.eq(syms(env.server.doc()), "SPY,DIA,QQQ,NFLX");
      a.eq(env.server.doc().settings.theme, "light", "the last other save is kept too");
      a.eq(env.server.backups.length, 0, "no conflict: different units");
      a.eq(S.syncStatus().state, "saved");
    });
  });

  t.test("the other writer's version cannot be kept yet (the backup gets 503): nothing is replaced until it can", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.edit(d => editSyms(d, l => [...l, "INTC"]));
      env.server.failBackup = 503;
      editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
      await env.clock.advance(800);
      a.eq(syms(env.server.doc()), "SPY,DIA,QQQ,INTC", "the other writer's version is not replaced");
      a.eq(env.server.requests("PUT").map(p => p.status).join(), "412", "no PUT without the copy");
      a.eq(syms(S.getDoc()), "SPY,QQQ", "this tab keeps its change (unsaved)");
      a.ok(S.syncStatus().dirty);
      env.server.failBackup = false;
      await env.clock.advance(2000);                                        // the retry: GET, merge, copy, PUT
      a.eq(syms(env.server.doc()), "SPY,QQQ");
      const kept = env.server.backups.filter(b => b.kind === "conflict");
      a.eq(kept.length, 1);
      a.ok(kept.length && syms(kept[0].doc).includes("INTC"));
      a.eq(S.syncStatus().state, "saved");
    });
  });

  t.test("server down: changes stay local; the retry asks the server first and never PUTs blind", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.down = true;
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit();
      await env.clock.advance(800);
      a.eq(S.syncStatus().state, "offline");
      a.ok(S.syncStatus().dirty);
      a.ok(env.toasts.some(x => /Couldn't save/.test(x)));
      a.ok(JSON.parse(env.storage.getItem(LS_DOC)).watchlists[0].sections[0].symbols.includes("IWM"), "kept in localStorage");
      env.server.down = false;
      const newer = env.server.edit(d => { d.settings.theme = "light"; });     // another browser saved meanwhile
      const n0 = env.server.log.length;
      await env.clock.advance(2000);
      const after = env.server.log.slice(n0);
      a.eq(after.map(r => r.method).join(), "GET,PUT", "GET first");
      a.eq(unquote(after[1].headers["if-match"]), newer, "the PUT is made against the version just read");
      a.eq(after[1].status, 200);
      const fin = env.server.doc();
      a.eq(fin.settings.theme, "light"); a.ok(syms(fin).includes("IWM"));
      a.eq(S.syncStatus().state, "saved");
    });
  });

  t.test("a newer-schema server copy makes this tab read-only: it is never overwritten", async a => {
    await withCase({}, async env => {
      env.server.put({ schema: 3, view: { symbol: "TSLA" }, future: true });
      const before = env.server.data;
      const { S } = await env.tab();
      const st = S.syncStatus();
      a.ok(st.readOnly); a.eq(st.state, "error");
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit();
      await env.clock.advance(70000);
      a.eq(env.server.requests("PUT").length, 0);
      a.eq(env.server.data, before);
    });
  });

  t.test("a server without the data routes (404) means local-only mode", async a => {
    await withCase({}, async env => {
      env.server.routes = false;
      const { S } = await env.tab();
      a.ok(S.syncStatus().localOnly); a.eq(S.syncStatus().state, "local");
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit();
      await env.clock.advance(70000);
      a.eq(env.server.requests("PUT").length, 0);
      a.ok(env.storage.getItem(LS_DOC).includes("IWM"), "kept in this browser");
      let err = null;
      try{ await S.replaceAll(defaultDoc(), "before-reset"); }catch(e){ err = e; }
      a.ok(err && /does not save data to disk/.test(err.message));
    });
  });

  t.test("Reset while changes are unsent (after an outage): they are kept as a backup before anything is replaced", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      env.server.down = true;
      editSyms(S.getDoc(), l => l.filter(x => x !== "DIA")); S.commit();
      await env.clock.advance(800);                                    // the PUT failed: offline, retry pending
      let err = null;
      try{ await S.replaceAll(defaultDoc(), "before-reset"); }catch(e){ err = e; }
      a.ok(err, "server still down: refused");
      a.eq(syms(S.getDoc()), "SPY,QQQ", "nothing replaced");
      a.eq(env.server.backups.length, 0);
      env.server.down = false;                                         // back, before the retry tick
      const reply = await S.replaceAll(defaultDoc(), "before-reset");
      a.eq(env.server.backups.map(b => b.kind).join(), "browser,before-reset");
      a.eq(syms(env.server.backups[0].doc), "SPY,QQQ", "the unsent change is on disk");
      a.eq(syms(env.server.backups[1].doc), "SPY,DIA,QQQ", "the server's own copy too");
      a.eq(reply.unsaved, env.server.backups[0].name);
      a.eq(syms(env.server.doc()), syms(defaultDoc()));
      a.eq(syms(S.getDoc()), syms(defaultDoc()));
    });
  });

  t.test("Import right after a change (save still waiting): the change is sent first, then kept by the server", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S, remote } = await env.tab();
      editSyms(S.getDoc(), l => [...l, "NFLX"]); S.commit();           // 800 ms debounce not run yet
      const imp = docWith(d => { setSyms(d, ["XOM"]); d.view.symbol = "XOM"; });
      const reply = await S.replaceAll(imp, "before-import");
      a.eq(env.server.backups.map(b => b.kind).join(), "before-import", "no extra copy needed");
      a.ok(syms(env.server.backups[0].doc).includes("NFLX"), "the change was saved before being replaced");
      a.eq(reply.unsaved, null);
      a.eq(syms(env.server.doc()), "XOM");
      a.eq(remote[remote.length - 1].full, true);
    });
  });

  t.test("two tabs: a save in one reaches the other through BroadcastChannel; a cleared browser reloads it all", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const A = await env.tab(), B = await env.tab();
      editSyms(A.S.getDoc(), l => [...l, "NFLX"]); A.S.commit();
      await env.clock.advance(800);
      a.ok(syms(B.S.getDoc()).includes("NFLX"), "arrived without a reload");
      a.eq(B.remote.length, 1);
      a.eq(env.server.requests("PUT").length, 1, "B did not write it back");
      env.storage.map.clear();                                          // "delete site data", or another browser
      const C = await env.tab();
      a.ok(syms(C.S.getDoc()).includes("NFLX"));
      a.eq(env.toasts.filter(x => /kept/.test(x)).length, 0, "nothing to keep");
    });
  });

  t.test("focus: another browser's change is fetched once; an unchanged copy is a 304 and nothing is written", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S, w, remote } = await env.tab();
      env.server.edit(d => { d.settings.theme = "light"; editSyms(d, l => [...l, "AMD"]); });
      await env.clock.advance(1500);
      w.dispatchEvent(new Event("focus"));
      await settle();
      a.eq(S.getDoc().settings.theme, "light"); a.ok(syms(S.getDoc()).includes("AMD"));
      a.eq(S.getDoc().updatedAt, env.server.doc().updatedAt, "updatedAt follows the server's copy");
      a.eq(remote.length, 1);
      const tag = env.server.etag();
      await env.clock.advance(1500);
      env.document.dispatchEvent(new Event("visibilitychange"));
      await settle();
      const last = env.server.log[env.server.log.length - 1];
      a.eq(last.method + " " + last.status, "GET 304");
      a.eq(env.server.requests("PUT").length, 0);
      a.eq(env.server.etag(), tag);
    });
  });

  t.test("another tab's unsent copy is parked while the server is down and kept in backups/ when it answers", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const A = await env.tab(), B = await env.tab();
      env.server.down = true;
      editSyms(B.S.getDoc(), l => [...l, "B1"]); B.S.commit();
      await env.clock.advance(800);                                    // B now knows the server is down
      editSyms(A.S.getDoc(), l => [...l, "A1"]); A.S.commit();         // A writes the shared copy
      editSyms(B.S.getDoc(), l => [...l, "B2"]); B.S.commit();         // B must not overwrite A's unsent copy
      a.ok(env.storage.getItem(LS_PEER) && env.storage.getItem(LS_PEER).includes("A1"), "parked");
      env.server.down = false;
      await B.S.checkServer("online", true);
      const peer = env.server.backups.find(b => syms(b.doc).includes("A1"));
      a.ok(peer, "A's copy is on disk");
      a.eq(env.storage.getItem(LS_PEER), null);
      a.ok(env.toasts.some(x => x.includes("backups/" + peer.name)));
    });
  });

  t.test("page hide sends a waiting save with keepalive", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S, w } = await env.tab();
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit();
      w.dispatchEvent(new Event("pagehide"));
      await settle();
      const p = env.server.requests("PUT")[0];
      a.ok(p && p.keepalive); a.eq(p.status, 200);
      a.ok(syms(env.server.doc()).includes("IWM"));
    });
  });

  t.test("an unreadable data file set aside by the server is reported", async a => {
    await withCase({}, async env => {
      env.server.recovered = "unreadable-2026-11-14-1.json";
      await env.tab();
      a.ok(env.toasts.some(x => x.includes("backups/unreadable-2026-11-14-1.json")));
    });
  });

  t.test("localhost carry-over into a browser that already has saved data: kept as a backup, not 'brought over'", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      await env.tab();                                                  // this browser has cd.userdata + cd.sync now
      env.storage.setItem("cd.watch", '["LHOST","SPY"]');               // what item 6's carry wrote on this load
      env.storage.setItem("cd.theme", '"light"');
      env.toasts.length = 0;
      const { S } = await env.tab({ carried: true });
      a.ok(!syms(S.getDoc()).includes("LHOST"), "the saved data is shown");
      const b = env.server.backups[0];
      a.eq(b.doc.backup.legacy["cd.watch"], '["LHOST","SPY"]');
      a.eq(env.toasts.length, 1, "one message: " + JSON.stringify(env.toasts));
      a.ok(/localhost/.test(env.toasts[0]) && env.toasts[0].includes("backups/" + b.name), env.toasts[0]);
      a.ok(!/brought over/.test(env.toasts[0]));
    });
  });

  t.test("localhost carry-over into a fresh browser with no saved data anywhere: brought over and saved", async a => {
    await withCase({ storage: memStorage({ "cd.watch": '["LHOST","SPY"]', "cd.theme": '"light"', "cd.carryDone": "x" }) }, async env => {
      const { S } = await env.tab({ carried: true });
      a.eq(syms(S.getDoc()), "LHOST,SPY");
      a.eq(syms(env.server.doc()), "LHOST,SPY");
      a.eq(env.toasts.length, 1, JSON.stringify(env.toasts));
      a.ok(/localhost/.test(env.toasts[0]) && /brought over/.test(env.toasts[0]) && /data folder/.test(env.toasts[0]));
      a.eq(env.storage.getItem("cd.carryDone"), "x", "the device-local carry marker stays");
    });
  });

  /* Item 52 fix round 1: freshStart() decides when the first-run welcome opens by itself (welcome.js prepareWelcome /
     initWelcome): only a start that KNOWS there is no saved data anywhere: the data folder answered with no file
     (200 with no file, 404 a server without the data routes, 503 no_userdata), nothing in this browser, no old per-key data.
     A server that did not answer is not "no data". */
  const userdataAnswers = (env, status, body) => {
    const real = env.server.fetch;
    env.server.fetch = async (url, init = {}) => String(url).split("?")[0] === "/api/userdata" ? resp(status, body) : real(url, init);
  };
  t.test("item 52 fix round 1: freshStart: the data folder answered with no file and this browser has nothing: a fresh start; the reload after the first save is not", async a => {
    await withCase({}, async env => {
      const { S } = await env.tab();
      a.eq(env.server.requests("GET")[0].status, 200, "fixture: 200, no file (ETag none)");
      a.eq(S.freshStart(), true);
      editSyms(S.getDoc(), l => [...l, "IWM"]); S.commit(); await env.clock.advance(800);
      a.ok(env.server.doc(), "saved: the data file exists now");
      const again = await env.tab();
      a.eq(again.S.freshStart(), false, "a reload: saved data (the welcome relies on settings.welcome = pending, not on this)");
    });
    await withCase({ storage: BLOCKED }, async env => {
      const { S } = await env.tab();
      a.eq(S.freshStart(), true, "a browser that blocks site data: nothing in it, no file: fresh");
    });
  });
  t.test("item 52 fix round 1: freshStart: a server without the data routes (404) or without a data folder (503 no_userdata) and nothing in this browser is fresh", async a => {
    await withCase({}, async env => {
      env.server.routes = false;
      const { S } = await env.tab();
      a.ok(S.syncStatus().localOnly, "fixture: local only"); a.eq(S.freshStart(), true, "404");
    });
    await withCase({}, async env => {
      userdataAnswers(env, 503, { error: "no_userdata" });
      const { S } = await env.tab();
      a.ok(S.syncStatus().localOnly, "fixture: local only"); a.eq(S.freshStart(), true, "503 no_userdata");
    });
  });
  t.test("item 52 fix round 1: freshStart: a data file, a copy in this browser, old per-key data, a server that did not answer (offline, another 503, a 500) are never fresh, not even when the server later answers with no file", async a => {
    await withCase({}, async env => {
      env.server.put(baseDoc());
      const { S } = await env.tab();
      a.eq(S.freshStart(), false, "200 with a file");
    });
    await withCase({ storage: memStorage({ [LS_DOC]: JSON.stringify(docWith(d => setSyms(d, ["XOM"]))) }) }, async env => {
      const { S } = await env.tab();
      a.eq(S.freshStart(), false, "a copy in this browser (the folder had no file)");
      a.eq(syms(env.server.doc()), "XOM", "fixture: that copy was uploaded");
    });
    await withCase({ storage: memStorage({ "cd.watch": '["AAPL","MSFT"]', "cd.symbol": '"AAPL"' }) }, async env => {
      const { S } = await env.tab();
      a.eq(S.freshStart(), false, "old per-key data (the folder had no file)");
    });
    await withCase({}, async env => {
      env.server.down = true;
      const { S } = await env.tab();
      a.eq(S.syncStatus().state, "offline", "fixture: nothing answered");
      a.eq(S.freshStart(), false, "offline: not known to be empty (was untested: a real user's start marked fresh would show the welcome)");
      env.server.down = false;
      await S.checkServer("focus", true);
      a.eq(env.server.requests("GET").at(-1).status, 200, "fixture: the server answers now, with no file");
      a.eq(S.freshStart(), false, "decided at the start: a later answer does not make it fresh");
    });
    for(const [status, body] of [[503, { error: "crumb_unavailable" }], [500, { error: "internal" }]]){
      await withCase({}, async env => {
        userdataAnswers(env, status, body);
        const { S } = await env.tab();
        a.eq(S.freshStart(), false, `${status} ${body.error}: the server did not say there is no data`);
      });
    }
  });
}
