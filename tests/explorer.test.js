import { pageOf, selectRows, rangeSummary, savedTable, jsonData, dataName } from "../js/explorer-model.js";
const table = {header:["date","open","high","low","close","volume"], rows:[
  ["2026-01-05 09:35","10","12","9","11","1200"],
  ["2026-01-05 09:40","11","13","8","12","2100"],
  ["2026-01-06 09:35","12","12","10","11","0"]
]};
export default function(t){
  t.test("date filters include full exchange days, chart scope includes only the bars visible", a => {
    a.eq(selectRows(table,{scope:"dates",from:"2026-01-05",to:"2026-01-05"}).rows.length,2);
    a.eq(selectRows(table,{scope:"dates",from:"2026-01-06"}).rows.length,1);
    a.eq(selectRows(table,{scope:"view",visible:{from:1,to:1}}).rows[0][0],table.rows[1][0]);
    a.ok(selectRows(table,{scope:"dates",from:"2026-01-07",to:"2026-01-05"}).error);
    a.ok(selectRows(table,{scope:"view",visible:null}).error);
    a.eq(table.rows.length,3);
  });
  t.test("pagination never reverses the exported dataset and clamps after filtering", a => {
    const rows = Array.from({length:123},(_,i)=>[i]);
    a.eq(pageOf(rows).items[0][0],122);
    a.eq(pageOf(rows,1).items[0][0],72);
    a.eq(pageOf(rows,90).items.length,23);
    a.eq(pageOf(rows,2,false).items[0][0],100);
    a.eq(rows[0][0],0);
    a.eq(pageOf([],10).first,0);
  });
  t.test("range summary uses highs and lows and preserves zero changes", a => {
    const s = rangeSummary(table);
    a.eq(s.min,8); a.eq(s.max,13); a.eq(s.percent,0);
    const cut = selectRows(table,{scope:"dates",to:"2026-01-05"});
    a.near(rangeSummary(cut).percent,100/11);
    const one = rangeSummary({header:["date","value"],rows:[["x","0"]]});
    a.eq(one.last,0); a.eq(one.delta,null);
  });
  t.test("raw macro rows preserve missing, negative and zero values, JSON contains only listed fields", a => {
    const rows = [{date:"2025-01-01",value:-1},{date:"2025-01-02",value:null},{date:"2025-01-03",value:0}];
    const view = savedTable({observations:true},{rows});
    const meta = {symbol:"FRED:DGS10",interval:"observations",extra:"private"};
    const out = JSON.parse(jsonData(meta,view));
    a.eq(out.rows[1][1],null); a.eq(out.rows[2][1],0); a.eq(out.extra,undefined);
    a.eq(rangeSummary(view).missing,1); a.eq(rangeSummary(view).delta,1);
    a.eq(rangeSummary(view).percent,null);
    a.eq(dataName(meta,view,"json"),"FRED_DGS10_observations_2025-01-01_2025-01-03.json");
  });
  t.test("saved history checks record identity and preserves one-value ratios", a => {
    const e = {key:"AAA/BBB|1d",sym:"AAA/BBB",interval:"1d"};
    const r = {key:e.key,bars:[{time:"2026-01-02",close:0.125}]};
    a.eq(savedTable(e,r).rows[0].join(),"2026-01-02,0.125");
    a.eq(savedTable(e,{...r,key:"X"}),null);
    a.eq(savedTable(e,null),null);
  });
}
