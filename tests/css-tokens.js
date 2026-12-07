/* Item 42 test fixture: the real css/tokens.css (and offline.html), read from disk under Node and
   fetched in the self-test page, parsed with tools/contrast.mjs, and installed as js/theme.js's
   token source. Every suite that draws with the chart palette imports this module, so tests
   check the colours the app really uses (no copy of them in the tests). */
import { parseTokenCss, tokenSourceFrom } from "../tools/contrast.mjs";
import { setTokenSource, chartPalette } from "../js/theme.js";

async function read(rel){
  const url = new URL(rel, import.meta.url);
  if(globalThis.process?.versions?.node){
    const { readFileSync } = await import("node:fs");
    return readFileSync(url, "utf8");
  }
  const r = await fetch(url, { cache: "no-store" });
  if(!r.ok) throw new Error(`${rel}: HTTP ${r.status}`);
  return r.text();
}

export const TOKENS_CSS = await read("../css/tokens.css");
export const OFFLINE_HTML = await read("../offline.html");
/** Item 43 fix round 1: the app's own stylesheet (a few of its rules are checked: tests/topbar.test.js). */
export const APP_CSS = await read("../css/app.css");
/** Item 44 fix round 1: the page's markup (the watchlist's header and rows share one scroller: tests/layout.test.js). */
export const INDEX_HTML = await read("../index.html");
export const parsedTokens = parseTokenCss(TOKENS_CSS);
export const cssTokenSource = tokenSourceFrom(parsedTokens);
/** (Re)install the css/tokens.css source (a test that replaced it puts it back with this). */
export function useCssTokens(){ setTokenSource(cssTokenSource); }
useCssTokens();
/** The app's palette of a theme + scheme, from css/tokens.css. */
export const pal = (theme = "dark", scheme = "green-red") => chartPalette(theme, scheme);
