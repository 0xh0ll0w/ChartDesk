// Node-only helper for tests/server_test.py: runs start-server.py's MOVE_SCRIPT (the localhost
// carry-over page) against a fake location and localStorage, then the 127.0.0.1 side through
// js/carry.js acceptCarry, exactly as carry-boot.js does.
// stdin: {"script": MOVE_SCRIPT, "localhost": {k: v}, "target": {k: v},
//         "visits": [{"href": "http://localhost:8186/?x=1#h", "referrer": "http://localhost:8186/"}]}
// stdout: {"visits": [{"replaced": url, "result": acceptCarry result | null}], "localhost": {...}, "target": {...}}
import vm from "node:vm";
import { acceptCarry, isCarryHash } from "../js/carry.js";

function store(init){
  const m = new Map(Object.entries(init || {}));
  return {
    get length(){ return m.size; },
    key: i => [...m.keys()][i] ?? null,
    getItem: k => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    dump: () => Object.fromEntries(m),
  };
}

const input = JSON.parse(await new Promise(res => {
  let s = ""; process.stdin.setEncoding("utf8");
  process.stdin.on("data", d => { s += d; }); process.stdin.on("end", () => res(s));
}));
const local = store(input.localhost), target = store(input.target);
const out = [];
for(const v of input.visits){
  const u = new URL(v.href);
  let replaced = null;
  const location = { port: u.port, pathname: u.pathname, search: u.search, hash: u.hash,
                     replace: x => { replaced = x; } };
  vm.runInNewContext(input.script, { location, window: { localStorage: local } });
  let result = null;
  if(replaced){
    const t = new URL(replaced);
    if(isCarryHash(t.hash)) result = acceptCarry(target, t.hash, v.referrer, t.port);
  }
  out.push({ replaced, result });
}
process.stdout.write(JSON.stringify({ visits: out, localhost: local.dump(), target: target.dump() }));
