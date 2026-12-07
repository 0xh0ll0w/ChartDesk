/* Item 6: localhost -> 127.0.0.1 settings carry-over (js/carry.js). */
import { readCarry, applyCarry, acceptCarry, isCarryHash, CARRY_PREFIX, CARRY_FLAG, CARRY_STASH, CARRY_DONE } from "../js/carry.js";

const hashOf = obj => CARRY_PREFIX + encodeURIComponent(JSON.stringify(obj));
function memStore(init = {}){
  const m = new Map(Object.entries(init));
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), map: m };
}

export default function(t){
  t.test("readCarry accepts only this port's localhost referrer", a => {
    const h = hashOf({ v: 1, keys: { "cd.symbol": '"AAPL"' } });
    a.eq(readCarry(h, "http://localhost:8186/", "8186")?.keys["cd.symbol"], '"AAPL"');
    a.eq(readCarry(h, "http://localhost:8086/", "8186"), null);   // other port
    a.eq(readCarry(h, "https://evil.test/", "8186"), null);       // another site's link
    a.eq(readCarry(h, "http://127.0.0.1:8186/", "8186"), null);
    a.eq(readCarry(h, "", "8186"), null);                         // typed / bookmarked
    a.eq(readCarry(h, "http://localhost/", "")?.keys["cd.symbol"], '"AAPL"'); // default port
  });
  t.test("readCarry rejects malformed payloads and filters keys", a => {
    const ref = "http://localhost:8186/";
    a.eq(readCarry("#other", ref, "8186"), null);
    a.eq(readCarry(CARRY_PREFIX + "%E0%A4%A", ref, "8186"), null);     // bad URI encoding
    a.eq(readCarry(CARRY_PREFIX + "not-json", ref, "8186"), null);
    a.eq(readCarry(hashOf({ v: 2, keys: {} }), ref, "8186"), null);
    a.eq(readCarry(hashOf({ v: 1, keys: ["cd.x"] }), ref, "8186"), null);
    const got = readCarry(hashOf({ v: 1, keys: { "cd.watch": "[]", "other": "x", "cd.n": 5,
      [CARRY_FLAG]: "t", [CARRY_STASH]: "{}", [CARRY_DONE]: "t" } }), ref, "8186");
    a.eq(JSON.stringify(got.keys), JSON.stringify({ "cd.watch": "[]" }));
    a.ok(isCarryHash(CARRY_PREFIX) && !isCarryHash(null) && !isCarryHash("#x"));
  });
  t.test("applyCarry writes missing keys, never overwrites, stashes conflicts", a => {
    const s = memStore({ "cd.symbol": '"MSFT"', "cd.theme": '"dark"' });
    const r = applyCarry(s, { "cd.symbol": '"AAPL"', "cd.theme": '"dark"', "cd.drawings": '{"AAPL":[]}' },
                         new Date("2026-11-14T12:00:00Z"));
    a.eq(r.written.join(), "cd.drawings"); a.eq(r.kept.join(), "cd.symbol");
    a.eq(s.getItem("cd.symbol"), '"MSFT"'); a.eq(s.getItem("cd.drawings"), '{"AAPL":[]}');
    a.eq(s.getItem(CARRY_STASH), JSON.stringify({ at: "2026-11-14T12:00:00.000Z", keys: { "cd.symbol": '"AAPL"' } }));
    const again = applyCarry(s, { "cd.drawings": '{"AAPL":[]}' });     // second run is a no-op
    a.eq(again.written.length + again.kept.length, 0);
  });
  t.test("acceptCarry marks done only after applying, then ignores later payloads", a => {
    const h = hashOf({ v: 1, keys: { "cd.watch": '["SPY"]', [CARRY_DONE]: "forged" } });
    const ref = "http://localhost:8186/", now = new Date("2026-11-14T12:00:00Z");
    const s = memStore({});
    a.eq(acceptCarry(s, h, "", "8186", now), null);                 // referrer stripped: nothing,
    a.eq(s.getItem(CARRY_DONE), null);                              // and not marked, so it retries
    a.eq(acceptCarry(s, "#cd-carry=junk", ref, "8186", now), null);
    a.eq(s.getItem(CARRY_DONE), null);
    a.eq(acceptCarry(s, h, ref, "8186", now).written.join(), "cd.watch");
    a.eq(s.getItem(CARRY_DONE), "2026-11-14T12:00:00.000Z");
    a.eq(s.getItem("cd.watch"), '["SPY"]');
    s.setItem("cd.watch", '["QQQ"]');                               // user edits on 127.0.0.1
    a.eq(acceptCarry(s, h, ref, "8186", now), null);                // repeat visit: ignored,
    a.eq(s.getItem(CARRY_STASH), null);                             // no conflict noise either
    const boom = { getItem: k => null, setItem: () => { throw new Error("quota"); } };
    let threw = false; try{ acceptCarry(boom, h, ref, "8186", now); }catch{ threw = true; }
    a.ok(threw);                                                    // carry-boot catches it; not marked
  });
}
