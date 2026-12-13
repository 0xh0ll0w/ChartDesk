/* Security pass (2026-12-05): js/access.js (the access token and the launcher's single-use
   ticket) and the prototype-name guard of js/userdata.js. */
import { unlock, watchTickets, ticketOf, isLocked, validToken, storeHeaders, accessReady,
         ACCESS_KEY, ACCESS_HEADER, TICKET_PREFIX, UNLOCK_ROUTE } from "../js/access.js";
import { STORE_HEADERS } from "../js/sync.js";
import { normalizeDoc, reconcile, unitsOf } from "../js/userdata.js";

const TOKEN = "T".repeat(43), OTHER = "U".repeat(43), TICKET = "k".repeat(32);
function memStore(init = {}){
  const m = new Map(Object.entries(init));
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), map: m };
}
function env({ stored, hash = "", answer } = {}){
  const calls = [], cleared = [];
  return {
    calls, cleared,
    storage: memStore(stored ? { [ACCESS_KEY]: stored } : {}),
    hash,
    clearHash: () => cleared.push(1),
    fetch: async (url, init) => {
      calls.push({ url, init });
      if(answer === "throw") throw new Error("no server");
      return { ok: answer?.status === 200, status: answer?.status ?? 500, json: async () => answer?.data };
    },
  };
}

export default function(t){
  t.test("access: ticketOf reads only a well-formed #cd-ticket= fragment", a => {
    a.eq(ticketOf(TICKET_PREFIX + TICKET), TICKET);
    a.eq(ticketOf("#other"), null);
    a.eq(ticketOf(TICKET_PREFIX + "short"), null);
    a.eq(ticketOf(TICKET_PREFIX + TICKET + "&x=<script>"), null);
    a.eq(ticketOf(null), null);
    a.ok(validToken(TOKEN) && !validToken("x") && !validToken(null) && !validToken(TOKEN + " "));
    a.ok(isLocked({ status: 401, data: { error: "locked" } }));
    a.ok(!isLocked({ status: 401, data: { error: "other" } }) && !isLocked({ status: 403, data: { error: "locked" } }) && !isLocked(null));
  });

  t.test("access: outside a browser nothing is asked, and sync.js shares the one header object", async a => {
    const mode = await accessReady;
    if(typeof location === "undefined" || !/^https?:$/.test(location.protocol)) a.eq(mode, "none");
    else {
      a.ok(["none","stored","ticket"].includes(mode));
      a.eq(validToken(storeHeaders[ACCESS_HEADER]), mode !== "none", "the browser may already be unlocked");
    }
    a.ok(STORE_HEADERS === storeHeaders, "sync.js sends what access.js holds");
    a.eq(STORE_HEADERS["X-ChartDesk"], "1");
  });

  t.test("access: a stored token is sent; no ticket, no request", async a => {
    const e = env({ stored: TOKEN });
    try{
      a.eq(await unlock(e), "stored");
      a.eq(storeHeaders[ACCESS_HEADER], TOKEN);
      a.eq(e.calls.length, 0);
      a.eq(e.cleared.length, 0, "an address without a ticket is left alone");
    }finally{ delete storeHeaders[ACCESS_HEADER]; }
  });

  t.test("access: a ticket is traded once for the token, stored, and the fragment is removed first", async a => {
    const e = env({ hash: TICKET_PREFIX + TICKET, answer: { status: 200, data: { token: TOKEN } } });
    try{
      a.eq(await unlock(e), "ticket");
      a.eq(e.cleared.length, 1);
      a.eq(e.calls.length, 1);
      a.eq(e.calls[0].url, UNLOCK_ROUTE);
      a.eq(e.calls[0].init.method, "POST");
      a.eq(e.calls[0].init.headers["X-ChartDesk"], "1");
      a.eq(e.calls[0].init.body, JSON.stringify({ ticket: TICKET }));
      a.eq(e.storage.getItem(ACCESS_KEY), TOKEN);
      a.eq(storeHeaders[ACCESS_HEADER], TOKEN);
      a.ok(!ACCESS_KEY.startsWith("cd."), "never carried over from localhost, never in the data document");
    }finally{ delete storeHeaders[ACCESS_HEADER]; }
  });

  t.test("access: a new ticket replaces the token of another data folder", async a => {
    const e = env({ stored: OTHER, hash: TICKET_PREFIX + TICKET, answer: { status: 200, data: { token: TOKEN } } });
    try{
      a.eq(await unlock(e), "ticket");
      a.eq(e.storage.getItem(ACCESS_KEY), TOKEN);
      a.eq(storeHeaders[ACCESS_HEADER], TOKEN);
    }finally{ delete storeHeaders[ACCESS_HEADER]; }
  });

  t.test("access: a refused, used or unanswered ticket keeps what was stored and never throws", async a => {
    try{
      for(const answer of [{ status: 403, data: { error: "bad_ticket" } }, { status: 200, data: { token: "bad" } }, { status: 200, data: null }, "throw"]){
        let e = env({ stored: TOKEN, hash: TICKET_PREFIX + TICKET, answer });
        a.eq(await unlock(e), "stored");
        a.eq(storeHeaders[ACCESS_HEADER], TOKEN);
        a.eq(e.cleared.length, 1, "the fragment goes either way");
        e = env({ hash: TICKET_PREFIX + TICKET, answer });
        a.eq(await unlock(e), "none");
        a.ok(!(ACCESS_HEADER in storeHeaders), "no token: the header is not sent at all");
        a.eq(e.storage.getItem(ACCESS_KEY), null);
      }
      // a malformed ticket is never sent, but its fragment is still removed
      const e = env({ hash: TICKET_PREFIX + "<img src=x>" });
      a.eq(await unlock(e), "none");
      a.eq(e.calls.length, 0);
      a.eq(e.cleared.length, 1);
      // storage that throws (private mode) is survived
      const broken = { storage: { getItem(){ throw new Error("denied"); }, setItem(){ throw new Error("denied"); } },
        hash: TICKET_PREFIX + TICKET, clearHash(){}, fetch: async () => ({ ok: true, status: 200, json: async () => ({ token: TOKEN }) }) };
      a.eq(await unlock(broken), "ticket");
      a.eq(storeHeaders[ACCESS_HEADER], TOKEN, "used for this visit even when it cannot be kept");
    }finally{ delete storeHeaders[ACCESS_HEADER]; }
  });

  t.test("access: a ticket arriving in an open tab (only the fragment changes) is traded, then the page reloads", async a => {
    try{
      for(const [answer, reloads] of [[{ status: 200, data: { token: TOKEN } }, 1], [{ status: 403, data: { error: "bad_ticket" } }, 0]]){
        let handler = null, reloaded = 0;
        const win = { location: { hash: "", reload: () => { reloaded++; } }, addEventListener: (type, fn) => { if(type === "hashchange") handler = fn; } };
        const made = [];
        watchTickets(win, () => { const e = env({ hash: win.location.hash, answer }); made.push(e); return e; });
        win.location.hash = "#somewhere-else";
        await handler();
        a.eq(made.length, 0, "another fragment is none of its business");
        win.location.hash = TICKET_PREFIX + TICKET;
        await handler();
        a.eq(made.length, 1);
        a.eq(made[0].cleared.length, 1);
        a.eq(reloaded, reloads);
      }
    }finally{ delete storeHeaders[ACCESS_HEADER]; }
  });

  t.test("userdata: prototype names and line breaks are never kept as sections of an imported file", a => {
    const raw = JSON.parse('{"schema":2,"__proto__":{"polluted":1},"constructor":{"x":1},"prototype":{"y":1},'
      + '"__proto__\\ntoString":{"z":1},"bad\\nname":1,"myExtra":{"kept":true}}');
    const d = normalizeDoc(raw);
    a.eq(JSON.stringify(d.myExtra), JSON.stringify({ kept: true }), "an ordinary unknown section is still kept");
    for(const k of ["constructor", "prototype", "__proto__\ntoString", "bad\nname"]) a.ok(!Object.hasOwn(d, k), k);
    a.ok(!Object.hasOwn(d, "__proto__"));
    a.eq(({}).polluted, undefined);
    a.eq(Object.getPrototypeOf(d), Object.prototype);
  });

  t.test("userdata: a merge over a crafted document changes no prototype and does not throw", a => {
    // the server's copy as a hostile file would have it (not normalized: the guard in the merge itself)
    const local = normalizeDoc({ schema: 2, view: { symbol: "AAPL" } });
    const server = { ...normalizeDoc({ schema: 2 }), ...JSON.parse('{"__proto__\\ntoString":{"z":1},"constructor":{"x":1}}') };
    const before = Object.prototype.toString;
    let out = null, err = null;
    try{ out = reconcile({ local, server, base: unitsOf(normalizeDoc({ schema: 2 })) }); }catch(e){ err = e; }
    a.eq(err, null, "no exception");
    a.ok(out !== null && out.action === "upload" && !Object.hasOwn(out.doc, "constructor"));
    a.ok(Object.prototype.toString === before);
    a.eq(({}).z, undefined);
  });
}
