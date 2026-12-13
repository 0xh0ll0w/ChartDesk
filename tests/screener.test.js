import { screenSymbols, screenTable, metricValue, breadth } from "../js/screener-model.js";
import { tableRow, dailyBars } from "../js/watch-table-model.js";
import { csvText } from "../js/export-model.js";

const symbols = ["AAA", "BBB", "CCC", "ZZZ"];
const rows = new Map(symbols.map((sym,i) => {
  const row = tableRow({ sym, row: { price: [10,20,150,null][i], chg: [-1.5,2,0.0001,null][i] } });
  row.name = ["First Company", "Second & Third", "=formula", "Unknown"][i];
  for(const [key, values] of Object.entries({ w1: [.12,.0474,-.015], m1: [.08,-.12,.009], rsi: [30,70.6,29.3],
    high: [-.05,-.08,-.003], vs50: [.2,.17,-.3], vs200: [-.2,.2,.04], yield: [.001,.02], mcap: [1e9,2e10] })){
    row.cells[key].v = values[i] ?? null;
  }
  return [sym, row];
}));
const selected = controls => screenSymbols(symbols, rows, controls).matches.join(",");
export default function(t){
  t.test("screening joins search, movement and inclusive ranges without changing the source order", a => {
    a.eq(selected({ query: " company " }), "AAA");
    a.eq(selected({ query: "bB", preset: "up", metric: "w1", min: 4.74, max: "4.74" }), "BBB");
    a.eq(selected({ metric: "mcap", min: 1, max: 20 }), "AAA,BBB");
    a.eq(selected({ metric: "day", max: 0 }), "AAA,CCC");
    a.eq(selected({ metric: "yield", max: 0.1 }), "AAA");
    a.eq(metricValue(rows.get("BBB"), "rsi"), 70.6);
    a.eq(selected({}), "AAA,BBB,CCC,ZZZ");
  });
  t.test("preset boundaries exclude unknowns and agree with rounded daily moves", a => {
    for(const [preset, expected] of Object.entries({ up: "BBB", down: "AAA", positive: "AAA", above: "BBB",
      near: "AAA,CCC", low: "CCC", high: "BBB", missing: "ZZZ" })) a.eq(selected({preset}), expected, preset);
    a.eq(JSON.stringify(breadth(symbols, s => rows.get(s).cells.day.v)),
      '{"up":1,"flat":1,"down":1,"missing":1,"total":4}');
    a.eq(breadth([], () => 1).total, 0);
  });
  t.test("invalid ranges have a reason, no rows and a working reset", a => {
    for(const pair of [[3,1],["oops",""],[Infinity,5]]){
      const r = screenSymbols(symbols, rows, { min: pair[0], max: pair[1] });
      a.ok(r.active && r.error); a.eq(r.matches.length, 0);
    }
    a.eq(screenSymbols(symbols, rows, {min:"",max:""}).active, false);
  });
  t.test("filtered CSV preserves sort, raw caps, units, zeros, blanks and the formula guard", a => {
    const result = screenTable(["AAA","CCC","ZZZ"], rows, { key:"price", dir:"desc" });
    a.eq(result.rows.map(r => r[0]).join(), "CCC,AAA,ZZZ");
    a.eq(result.rows[1][3], "-1.5");
    a.eq(result.rows[1][4], "12");
    a.eq(result.rows[1][14], "1000000000");
    a.eq(result.rows[0][3], "0");
    a.ok(result.rows[2].slice(2).every(v => v === ""));
    a.ok(result.rows.every(row => row.length === result.header.length));
    a.ok(csvText(result).includes("'=formula"));
  });
  t.test("the alternate spark response and the flat response give identical close histories", a => {
    const timestamp = [100000, 200000, 300000], close = [1, null, 3];
    const flat = dailyBars({timestamp,close}, "UTC");
    a.eq(flat.length, 2);
    a.eq(JSON.stringify(dailyBars({timestamp,indicators:{quote:[{close}]}}, "UTC")), JSON.stringify(flat));
  });
}
