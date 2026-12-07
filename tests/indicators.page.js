// Browser runner for tests/indicators.html. Results are also exposed on window.__testResults
// so an automated check can read them.
import { runSuites } from "./harness.js";
import { SUITES } from "./all.js";

const sum = document.getElementById("summary"), rows = document.getElementById("rows");
try{
  const res = await runSuites(SUITES);
  window.__testResults = res;
  for(const r of res.results){
    const tr = document.createElement("tr");
    const st = document.createElement("td"); st.className = "st " + (r.ok ? "ok" : "bad"); st.textContent = r.ok ? "PASS" : "FAIL";
    const f = document.createElement("td"); f.className = "file"; f.textContent = r.file;
    const n = document.createElement("td"); n.textContent = r.name;
    if(!r.ok){ const e = document.createElement("div"); e.className = "err"; e.textContent = r.error; n.appendChild(e); }
    tr.append(st, f, n); rows.appendChild(tr);
  }
  const allOk = res.failed === 0 && res.results.length > 0;
  sum.className = allOk ? "pass" : "fail";
  sum.textContent = `${res.passed} passed, ${res.failed} failed, ${res.results.length} total`;
  document.title = (allOk ? "PASS" : "FAIL") + " · ChartDesk self-test";
}catch(e){
  window.__testResults = { passed: 0, failed: 1, results: [], error: String(e) };
  sum.className = "fail"; sum.textContent = "Test runner crashed: " + (e && e.message || e);
}
