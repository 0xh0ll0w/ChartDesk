/* Item 27: a small in-memory IndexedDB for the store's tests (tests/bar-store.test.js), Node and browser alike.
   What js/bar-store.js uses and no more: open(name, version) with onupgradeneeded / onsuccess / onerror / onblocked,
   versionchange on the other connections (blocked while one stays open), VersionError for a lower version;
   createObjectStore / deleteObjectStore / objectStoreNames.contains; transaction(stores, mode) with get / put / delete /
   clear / getAll requests answered one at a time in macrotasks (the requests a success handler or its promise callbacks
   make join the same transaction, as in a browser), oncomplete / onabort / onerror, and a rollback on abort. Values are
   structured clones (structuredClone) both ways.
   Faults: `quota` (bytes, about: the JSON length of a put value; over it a put fails with a QuotaExceededError
   DOMException and the transaction aborts), `failOpen` (an error name: the next open fails with it), `missing` (no
   factory at all is the caller's own case). */
const clone = v => structuredClone(v);
const later = fn => setTimeout(fn, 0);
const domErr = (name, msg = name) => (typeof DOMException === "function" ? new DOMException(msg, name) : Object.assign(new Error(msg), { name }));
const sizeOf = v => { try{ return JSON.stringify(v, (k, x) => ArrayBuffer.isView(x) ? Array.from(x) : x).length; }catch(e){ return 0; } };

export function fakeIndexedDB(){
  const dbs = new Map();                 // name -> {version, stores: Map(name -> {keyPath, data: Map})}
  const factory = { quota: Infinity, failOpen: null, opens: 0, dbs };
  function usage(){ let n = 0; for(const d of dbs.values()) for(const s of d.stores.values()) for(const v of s.data.values()) n += sizeOf(v); return n; }

  class Conn {
    constructor(name, rec){ this.name = name; this.rec = rec; this.closed = false; this.onversionchange = null; this.onclose = null;
      this.version = rec.version; }
    get objectStoreNames(){ const names = [...this.rec.stores.keys()]; return { contains: n => names.includes(n), length: names.length, item: i => names[i] }; }
    createObjectStore(name, { keyPath } = {}){ this.rec.stores.set(name, { keyPath, data: new Map() }); return {}; }
    deleteObjectStore(name){ this.rec.stores.delete(name); }
    close(){ if(this.closed) return; this.closed = true; this.rec.conns.delete(this); for(const w of [...this.rec.waiting]) w(); }
    transaction(names, mode = "readonly"){
      if(this.closed) throw domErr("InvalidStateError", "the connection is closed");
      const list = Array.isArray(names) ? names : [names];
      for(const n of list) if(!this.rec.stores.has(n)) throw domErr("NotFoundError", "no store " + n);
      return new Tx(this.rec, list, mode);
    }
  }
  class Req { constructor(){ this.result = undefined; this.error = null; this.onsuccess = null; this.onerror = null; this.readyState = "pending"; } }
  class Tx {
    constructor(rec, names, mode){
      this.rec = rec; this.names = names; this.mode = mode; this.ops = []; this.done = false; this.error = null;
      this.oncomplete = null; this.onabort = null; this.onerror = null;
      this.snap = mode === "readwrite" ? new Map(names.map(n => [n, new Map(rec.stores.get(n).data)])) : null;
      later(() => this.step());
    }
    objectStore(name){
      if(!this.names.includes(name)) throw domErr("NotFoundError", "not in this transaction: " + name);
      const st = this.rec.stores.get(name), tx = this;
      const op = (fn, write) => {
        if(tx.done) throw domErr("TransactionInactiveError", "the transaction has finished");
        if(write && tx.mode !== "readwrite") throw domErr("ReadOnlyError", "read-only transaction");
        const r = new Req(); tx.ops.push({ r, fn }); return r;
      };
      return {
        get: key => op(() => st.data.has(key) ? clone(st.data.get(key)) : undefined),
        getAll: () => op(() => [...st.data.values()].map(clone)),
        put: value => op(() => {
          const v = clone(value), key = v[st.keyPath];
          if(key == null) throw domErr("DataError", "no key");
          if(usage() + sizeOf(v) > factory.quota) throw domErr("QuotaExceededError", "quota exceeded");
          st.data.set(key, v); return key;
        }, true),
        delete: key => op(() => { st.data.delete(key); }, true),
        clear: () => op(() => { st.data.clear(); }, true),
      };
    }
    abort(err = null){
      if(this.done) return;
      this.done = true; this.error = err || domErr("AbortError", "aborted");
      if(this.snap) for(const [n, m] of this.snap) this.rec.stores.get(n).data = m;
      later(() => this.onabort?.({ target: this }));
    }
    step(){
      if(this.done) return;
      const o = this.ops.shift();
      if(!o){ this.done = true; this.onCommit?.(); later(() => this.oncomplete?.({ target: this })); return; }
      try{ o.r.result = o.fn(); o.r.readyState = "done"; o.r.onsuccess?.({ target: o.r }); }
      catch(e){
        o.r.error = e; o.r.readyState = "done";
        let prevented = false;
        o.r.onerror?.({ target: o.r, preventDefault(){ prevented = true; } });
        this.onerror?.({ target: o.r, preventDefault(){} });
        // a failed put aborts the transaction (a browser does so unless preventDefault; QuotaExceededError always)
        if(!prevented || e.name === "QuotaExceededError"){ this.abort(e); return; }
      }
      later(() => this.step());
    }
  }

  factory.open = (name, version = 1) => {
    factory.opens++;
    const req = new Req(); req.onupgradeneeded = null; req.onblocked = null;
    later(() => {
      if(factory.failOpen){ const n = factory.failOpen; factory.failOpen = null; req.error = domErr(n); req.onerror?.({ target: req, preventDefault(){} }); return; }
      let rec = dbs.get(name);
      if(!rec){ rec = { version: 0, stores: new Map(), conns: new Set(), waiting: new Set() }; dbs.set(name, rec); }
      if(version < rec.version){ req.error = domErr("VersionError", "lower version"); req.onerror?.({ target: req, preventDefault(){} }); return; }
      const finish = () => {
        const conn = new Conn(name, rec);
        if(version > rec.version){
          const old = rec.version; rec.version = version; conn.version = version;
          req.result = conn;
          req.onupgradeneeded?.({ target: req, oldVersion: old, newVersion: version });
        }
        rec.conns.add(conn);
        req.result = conn; req.readyState = "done";
        req.onsuccess?.({ target: req });
      };
      if(version > rec.version && rec.conns.size){
        for(const c of [...rec.conns]) c.onversionchange?.({ oldVersion: rec.version, newVersion: version });
        if(rec.conns.size){
          req.onblocked?.({ target: req });
          const w = () => { if(!rec.conns.size){ rec.waiting.delete(w); later(finish); } };
          rec.waiting.add(w);
          return;
        }
      }
      finish();
    });
    return req;
  };
  factory.deleteDatabase = name => { const req = new Req(); later(() => { dbs.delete(name); req.onsuccess?.({ target: req }); }); return req; };
  return factory;
}
