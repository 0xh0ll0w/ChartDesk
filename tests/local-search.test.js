import { localSymbols } from "../js/local-search.js";

export default function(t){
  const watch = ["SPY","MSFT","AAPL","AAL"];
  const names = s => ({ MSFT:"Microsoft Corporation", AAPL:"Apple Inc.", SPY:"SPDR S&P 500" })[s];
  const history = ["msft","MSFT","A","AAPL/SPY","FRED:DGS10","^GSPC","X,Y","bad symbol"].map(sym => ({sym}));
  t.test("combine saved timeframes and watchlist rows in order without issuing a lookup", a => {
    const all = localSymbols("",watch,names,history);
    a.eq(all.map(r=>r.symbol).join(),"SPY,MSFT,AAPL,AAL,A,AAPL/SPY,FRED:DGS10,^GSPC");
    a.eq(all[1].typeDisp,"Watchlist + saved");
    a.eq(all.at(-1).typeDisp,"Saved");
    a.eq(localSymbols("",watch,names,history,2).length,2);
  });
  t.test("rank exact tickers over prefixes and match company or macro names", a => {
    const results = text => localSymbols(text,watch,names,history).map(r=>r.symbol);
    a.eq(results("a")[0],"A");
    a.eq(results("aa").slice(0,2).join(),"AAPL,AAL");
    a.eq(results("pplE").join(),"AAPL");
    a.eq(results("Microsoft").join(),"MSFT");
    a.eq(results("Treasury").join(),"FRED:DGS10");
    a.eq(results("unlisted").length,0);
    a.eq(results("spy").join(),"SPY,AAPL/SPY");
  });
}
