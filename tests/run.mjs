// Node runner: `node tests/run.mjs` runs every pure-logic test and exits non-zero on failure.
// The same suites run in the browser at /tests/indicators.html.
// NODE_SUITES run here only: they replace browser globals (window, document, fetch, timers) with
// fakes for the duration of each case, which a page cannot do for its own window.
// hotpath-dom.test.js stays last: it starts the shared js/sync.js once (local only, nothing sent)
// and draws on the shared chart view, which no suite before it uses.
import { runSuites } from "./harness.js";
import { SUITES } from "./all.js";
import sync from "./sync.test.js";
import sw from "./sw.test.js";
import hotpathDom from "./hotpath-dom.test.js";

const NODE_SUITES = [["sync.test.js", sync], ["sw.test.js", sw], ["hotpath-dom.test.js", hotpathDom]];

const { passed, failed, results } = await runSuites([...SUITES, ...NODE_SUITES]);
for(const r of results){
  console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.file} :: ${r.name}${r.ok ? "" : "\n      " + r.error}`);
}
console.log(`\n${passed} passed, ${failed} failed, ${results.length} total`);
process.exitCode = failed || !results.length ? 1 : 0;
