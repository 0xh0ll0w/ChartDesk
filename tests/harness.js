/* Minimal test harness shared by tests/run.mjs (Node) and tests/indicators.html (browser).
   No dependencies. A test file exports `default function(t)` and registers cases with t.test(). */

export class AssertionError extends Error {}

function fmt(v){ try{ return JSON.stringify(v); }catch(e){ return String(v); } }

export const assert = {
  ok(cond, msg){ if(!cond) throw new AssertionError(msg || "expected truthy"); },
  eq(actual, expected, msg){
    if(actual !== expected) throw new AssertionError(`${msg ? msg + ": " : ""}expected ${fmt(expected)}, got ${fmt(actual)}`);
  },
  near(actual, expected, tol = 1e-9, msg){
    if(typeof actual !== "number" || !isFinite(actual) || Math.abs(actual - expected) > tol)
      throw new AssertionError(`${msg ? msg + ": " : ""}expected ${expected} ±${tol}, got ${fmt(actual)}`);
  },
  /** Compare a [{time, value}] series against expected times and values. */
  series(actual, expTimes, expValues, tol = 1e-9, msg = "series"){
    if(!Array.isArray(actual)) throw new AssertionError(`${msg}: not an array`);
    if(actual.length !== expValues.length) throw new AssertionError(`${msg}: length ${actual.length}, expected ${expValues.length}`);
    actual.forEach((p, i) => {
      if(p.time !== expTimes[i]) throw new AssertionError(`${msg}[${i}].time: expected ${fmt(expTimes[i])}, got ${fmt(p.time)}`);
      assert.near(p.value, expValues[i], tol, `${msg}[${i}].value`);
    });
  },
};

/** Run every registered test from the given suite modules. Returns {passed, failed, results}. */
export async function runSuites(suites){
  const cases = [];
  for(const [file, register] of suites){
    register({ test: (name, fn) => cases.push({ file, name, fn }) });
  }
  const results = [];
  for(const c of cases){
    try{ await c.fn(assert); results.push({ file: c.file, name: c.name, ok: true }); }
    catch(e){ results.push({ file: c.file, name: c.name, ok: false, error: e && e.message ? e.message : String(e) }); }
  }
  const passed = results.filter(r => r.ok).length;
  return { passed, failed: results.length - passed, results };
}
