import { localTable } from "../js/local-series.js";
import { plotData } from "../js/series-preview.js";
import { jsonData, rangeSummary, selectRows } from "../js/explorer-model.js";
import { csvText, tsvText } from "../js/export-model.js";
import { parseCsv } from "../js/csv.js";

export default function(t){
  t.test("CSV limits apply to the last value with or without a final newline", a => {
    const limits = { rows:2, cols:2, length:3, cells:4 };
    for(const end of ["","\n","\r\n"]){
      a.eq(parseCsv("a,b\n1,123"+end,limits)[1][1],"123");
      a.eq(parseCsv("a,b\n1,"+end,limits)[1][1],"");
      let failed = false;
      try{ parseCsv("a,b\n1,1234"+end,limits); }catch{ failed = true; }
      a.ok(failed);
    }
  });
  t.test("open exported bar data in reverse order with indicators, missing fields and zero volume", a => {
    const source = { header:["date","open","high","low","close","adj_close","volume","sma_8"],
      rows:[["2024-02-29 09:35","10","11","9","10.5","","0","10"],["2024-02-29 09:30","11","12","9","10","","500",""]] };
    for(const text of [csvText(source),tsvText(source)]){
      const data = localTable(text);
      a.eq(data.primary,4); a.eq(data.zone,"file time");
      a.eq(data.header.join(),source.header.join());
      a.eq(data.rows[0].join(),source.rows[1].join());
      a.eq(data.rows[1].join(),source.rows[0].join());
      a.eq(rangeSummary(data).percent,5);
      a.eq(rangeSummary(data,7).missing,1);
    }
  });
  t.test("open macro files with blank observations, negatives, decimals and scientific notation", a => {
    const data = localTable('"observation_date";RATE\n2024-02-28;.\n2024-02-29;-.5\n2024-03-01;+2.1e-2');
    a.eq(data.zone,"Observation dates"); a.eq(data.rows[2][1],"0.021");
    a.eq(JSON.parse(jsonData({},data)).rows[0][1],null);
    a.eq(rangeSummary(data).min,-0.5);
    a.eq(rangeSummary(data).missing,1);
  });
  t.test("preserve observation times, distinguish dates from UTC and choose a named value", a => {
    const data = localTable("timestamp,a,value\n2026-01-01T00:00:27Z,8,0\n2026-01-01T00:00Z,9,-2");
    a.eq(data.rows[0][0],"2026-01-01T00:00:00Z"); a.eq(data.zone,"UTC");
    a.eq(localTable(csvText(data)).zone,"UTC");
    a.eq(rangeSummary(selectRows(data)).delta,2);
    a.eq(rangeSummary(data,1).delta,-1);
    a.eq(rangeSummary(localTable("Date,Close\n2026-03-01,8")).max,8);
  });
  t.test("refuse invalid rows, duplicates, formula text, malformed CSV, impossible OHLC and mixed times", a => {
    for(const text of ["","date,close\n2026-01-01,","date,=1+2\n2026-04-01,1",
      "date,close,Close\n2026-04-01,1,2","date,a\n2026-04-01,1,2",
      "date,a\n2026-04-01,1\n2026-04-01,2","date,a\n2026-04-01 15:30,1\n2026-04-01 15:30:00,2",
      "date,a\n2026-04-01,1\n2026-04-02 00:00,2","date,a\n2026-04-01 24:00,1","date,a\n2026-02-29,1",
      "date,open,high,low,close\n2026-01-01,1,4,2,3","date,volume\n2026-01-01,-10",
      ...["=1+1","NaN","1e999","1e-888","1,000","<script>","0xAA","1+2",'"1','"2"x'].map(v=>"date,x\n2026-01-01,"+v)]){
      let failed = false;
      try{ localTable(text); }catch{ failed = true; }
      a.ok(failed,text);
    }
  });
  t.test("plot preserves spikes and breaks at missing observations even in one bucket", a => {
    const rows = ["1","4","-9","6","1","","7"].map((v,i)=>[String(i),v]);
    const p = plotData(rows,1,1);
    a.eq(p.min,-9); a.eq(p.max,7);
    a.eq(p.path.split("M").length,3);
    a.ok(p.path.includes("333.33 96.000")); a.ok(p.path.includes("500.00"));
    a.eq(p.x(0),0); a.eq(p.y(7),4);
    a.eq(plotData([["x",""]],1).path,"");
    a.eq(plotData([["x","0"]],1).y(0),50);
  });
}
