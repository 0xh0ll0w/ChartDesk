/* Item 42: the contrast check of css/tokens.css.
   `node tools/contrast.mjs`         prints every pair for every theme and scheme (markdown) and
                                     exits 1 when one is below its target;
   `node tools/contrast.mjs --json`  the same rows as JSON.
   tests/tokens.test.js imports the same functions, so a pair that drops below its target fails
   `node tests/run.mjs` (and the self-test page).

   The file is parsed and its cascade simulated for an element with a given theme and scheme:
   either <html> (it also matches :root) or the hidden probe js/theme.js reads the chart colours
   from (it does not). Only the selector forms tokens.css allows are understood (see its header). */
import { parseColor, mixColors, composite, contrast, libLabelText } from "../js/color.js";
import { THEME_IDS, SCHEME_IDS } from "../js/theme.js";

const stripComments = s => s.replace(/\/\*[\s\S]*?\*\//g, "");
const PART = /:root|\[data-(theme|scheme)(?:="([^"]+)")?\]/y;

/** One selector -> its parts ({kind: "root"} | {kind: "theme"|"scheme", value|null}), or null when
    it uses anything else. */
function parseSelector(sel){
  const s = sel.trim(), parts = [];
  PART.lastIndex = 0;
  while(PART.lastIndex < s.length){
    const at = PART.lastIndex, m = PART.exec(s);
    if(!m || m.index !== at) return null;
    parts.push(m[0] === ":root" ? { kind: "root" } : { kind: m[1], value: m[2] ?? null });
  }
  return parts.length ? parts : null;
}

/** css text -> {rules: [{selectors: [parts], decls: {--name: value}, order}]}. strict: a rule with
    any other selector throws (tokens.css); otherwise such rules are skipped (offline.html's style). */
export function parseTokenCss(text, { strict = true } = {}){
  const rules = [], src = stripComments(String(text));
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m, order = 0;
  while((m = re.exec(src))){
    const sels = m[1].split(",").map(parseSelector);
    if(sels.some(x => !x)){
      if(strict) throw new Error("tokens.css: unsupported selector: " + m[1].trim());
      continue;
    }
    const decls = {};
    for(const d of m[2].split(";")){
      const i = d.indexOf(":");
      if(i < 0) continue;
      const name = d.slice(0, i).trim(), value = d.slice(i + 1).trim();
      if(name.startsWith("--")) decls[name] = value;
    }
    rules.push({ selectors: sels, decls, order: order++ });
  }
  return { rules };
}

const matchParts = (parts, el) => parts.every(p =>
  p.kind === "root" ? !!el.root
  : p.kind === "theme" ? (p.value == null ? el.theme != null : el.theme === p.value)
  : (p.value == null ? el.scheme != null : el.scheme === p.value));

/** The declared (unresolved) tokens of an element {theme, scheme, root}, by the cascade:
    specificity (number of parts), then source order. */
export function declaredTokens(parsed, el){
  const hits = [];
  for(const r of parsed.rules){
    let spec = -1;
    for(const parts of r.selectors) if(matchParts(parts, el)) spec = Math.max(spec, parts.length);
    if(spec >= 0) hits.push({ spec, order: r.order, decls: r.decls });
  }
  hits.sort((a, b) => a.spec - b.spec || a.order - b.order);
  const out = {};
  for(const h of hits) Object.assign(out, h.decls);
  return out;
}

/** Split at top-level commas. */
function splitArgs(s){
  const out = []; let depth = 0, cur = "";
  for(const ch of s){
    if(ch === "(") depth++;
    if(ch === ")") depth--;
    if(ch === "," && depth === 0){ out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if(cur.trim()) out.push(cur.trim());
  return out;
}
/** var() substituted everywhere (as a custom property's computed value is). */
export function resolveTokens(declared){
  const out = {}, busy = new Set();
  const sub = (v, name) => v.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_, ref, fb) => {
    const r = get(ref);
    if(r == null){ if(fb != null) return fb.trim(); throw new Error(`token ${name}: var(${ref}) is not defined`); }
    return r;
  });
  function get(name){
    if(name in out) return out[name];
    if(!(name in declared)) return null;
    if(busy.has(name)) throw new Error("token cycle at " + name);
    busy.add(name);
    let v = declared[name];
    for(let i = 0; i < 10 && /var\(/.test(v); i++) v = sub(v, name);
    busy.delete(name);
    return out[name] = v;
  }
  for(const name of Object.keys(declared)) get(name);
  return out;
}
/** The resolved tokens of an element {theme, scheme, root}. */
export const tokensFor = (parsed, el) => resolveTokens(declaredTokens(parsed, el));

/** A colour value as the browser would compute it: a colour, or color-mix(in srgb, A p%, B). */
export function evalColor(v){
  const s = String(v ?? "").trim();
  const m = /^color-mix\(\s*in\s+srgb\s*,(.*)\)$/i.exec(s);
  if(!m) return parseColor(s);
  const [a, b] = splitArgs(m[1]);
  const pa = /^(.*?)\s+(\d+(?:\.\d+)?)%$/.exec(a);
  const ca = evalColor(pa ? pa[1] : a), cb = evalColor(b);
  return ca && cb ? mixColors(ca, cb, pa ? parseFloat(pa[2]) / 100 : 0.5) : null;
}

/** A token source for js/theme.js setTokenSource (tests): the probe's resolved tokens. */
export function tokenSourceFrom(parsed){
  return (theme, scheme) => { const t = tokensFor(parsed, { theme, scheme, root: false }); return name => t[name]; };
}

/* ---------------- the pairs and their targets ----------------
   fg / bg: a token, or {mix: [token, percent, overToken]} (a tint as app.css paints it), or
   (item 43) {layer: [top, ...under]}: translucent layers painted over --chart-bg, the last one
   first (e.g. the legend backing over a candle body; a transparent body leaves the chart).
   Targets (plan item 42): body and secondary text 4.5; tertiary text and icons 3; up/down text
   4.5 on every surface it is shown on; selected controls 4.5 for their label. Added: the status
   colours used as text (4.5), the focus ring and the candle/sparkline colours (3, WCAG 1.4.11
   non-text), the crosshair label the library letters in black or white (4.5). */
const SURFACES = ["--bg", "--surface-1", "--surface-2", "--hover", "--selected"];
/** Item 43: the indicator colours as text (css/tokens.css --ind-<key>-text), one per indicator token. */
export const IND_TEXT = ["sma20", "sma50", "sma200", "ema9", "ema21", "bb", "vwap", "rsi", "macd", "macd-signal", "rs", "rs-avg", "up", "down"].map(k => `--ind-${k}-text`);
/** Item 20: the compare lines' legend text (one per compare colour) and the lines themselves. */
export const CMP_TEXT = [1, 2, 3, 4].map(k => `--cmp-${k}-text`);
export const CMP_LINES = [1, 2, 3, 4].map(k => `--cmp-${k}`);
/** Item 32: the watchlist's flag colours. */
export const FLAG_TOKENS = ["red", "orange", "green", "blue", "purple"].map(k => `--flag-${k}`);
/** Item 43: what can lie under a legend line: the chart, an up or a down candle body. */
const LEGEND_UNDER = ["--chart-bg", "--candle-up-body", "--candle-down-body"];
const on = (fgs, bgs, target, group, note = "") => fgs.flatMap(fg => bgs.map(bg => ({ fg, bg, target, group, note })));
export const PAIRS = [
  ...on(["--text"], SURFACES, 4.5, "body text"),
  ...on(["--text-2"], SURFACES, 4.5, "secondary text"),
  ...on(["--text-3"], ["--bg", "--surface-1", "--surface-2"], 3, "tertiary text and icons"),
  ...on(["--chart-text"], ["--chart-bg"], 4.5, "chart axis text"),
  ...on(["--up-text", "--down-text"], SURFACES, 4.5, "up/down text"),
  ...on(["--up-text", "--down-text"], [{ mix: ["--warn", 14, "--bg"] }], 4.5, "up/down text", "on the feed banner"),
  ...on(["--accent-text"], ["--selected", "--surface-1", "--bg", "--hover"], 4.5, "selected controls", "accent label"),
  // item 21: a News tab chip (the related ticker on its --surface-2 fill; the chart's own on --selected)
  ...on(["--accent-text"], ["--surface-2"], 4.5, "selected controls", "news ticker chip"),
  ...on(["--text"], ["--selected"], 4.5, "selected controls", "news chip of the chart symbol"),
  ...on(["--accent-contrast"], ["--accent", "--accent-hover"], 4.5, "selected controls", "label on accent fill"),
  ...on(["--danger-contrast"], ["--danger"], 4.5, "status text", "danger button"),
  ...on(["--danger", "--ok", "--warn"], ["--bg", "--surface-1", "--surface-2"], 4.5, "status text"),
  ...on(["--ok"], [{ mix: ["--ok", 15, "--surface-1"] }], 4.5, "status text", "chip"),
  ...on(["--danger"], [{ mix: ["--danger", 15, "--surface-1"] }], 4.5, "status text", "chip"),
  ...on(["--warn"], [{ mix: ["--warn", 15, "--surface-1"] }], 4.5, "status text", "chip"),
  ...on(["--text"], [{ mix: ["--warn", 14, "--bg"] }], 4.5, "body text", "on the feed banner"),
  ...on(["--focus"], ["--bg", "--surface-1", "--surface-2", "--selected"], 3, "focus ring"),
  ...on(["--up", "--down"], ["--chart-bg"], 3, "candles and sparklines"),
  // item 16: the event markers' letters (D, S, E) under the bars, in their own colours (text), and
  // the next earnings date's dashed line and label border; item 21: the news markers' N over the bars
  ...on(["--info", "--warn", "--up-text", "--down-text", "--earn-mark", "--news-mark"], ["--chart-bg"], 4.5, "chart labels", "event marker letter"),
  // item 34: the count in a pinned note's speech bubble (the chart's background on the bubble's fill)
  { fg: "--chart-bg", bg: "--note-mark", target: 4.5, group: "chart labels", note: "note bubble's count" },
  // item 23: Auto levels / Analyst targets: the grey label's text (on the price axis and beside it)
  // and the dashed line over the chart (a line: 3:1)
  { fg: "--level-label-text", bg: "--level-label", target: 4.5, group: "chart labels", note: "auto level / analyst target label" },
  ...on(["--level-line"], ["--chart-bg"], 3, "candles and sparklines", "auto level / analyst target line"),
  // item 24: the implied-move band's dashed edges and its label's border (its words are --chart-text on --chart-bg)
  ...on(["--move-line"], ["--chart-bg"], 3, "candles and sparklines", "implied-move band's edge"),
  // item 38: the optional price lines (their labels are the levels' above)
  ...on(["--ref-line", "--bid-line", "--ask-line"], ["--chart-bg"], 3, "candles and sparklines", "optional price line (bid, ask)"),
  // item 30: an alert's level: the dashed line and its bell title beside it (drawn in the line's
  // colour over the chart: text, 4.5:1), and the Alerts tab's bell marks on the panel (icons, 3:1)
  ...on(["--alert-line"], ["--chart-bg"], 4.5, "chart labels", "alert line and its title"),
  // fix round 1: the digits of the alert's axis label on its --alert-line fill
  { fg: "--alert-label-text", bg: "--alert-line", target: 4.5, group: "chart labels", note: "alert level's axis label" },
  ...on(["--alert-line"], ["--surface-1", "--hover"], 3, "tertiary text and icons", "alert bell in the Alerts tab"),
  // item 33: the Calendar tab's kind rings (E, D, P; the letter in them is --text) and the bell of a set reminder, on a row
  // plain, hovered and the chart symbol's
  ...on(["--info", "--ok", "--accent-text"], ["--surface-1", "--hover", "--selected"], 3, "tertiary text and icons", "calendar row's ring"),
  ...on(["--alert-line"], ["--selected"], 3, "tertiary text and icons", "reminder bell in the Calendar tab"),
  // fix round 1: the watchlist sparklines are drawn over the row (--surface-1), the hovered row and the active row
  ...on(["--up", "--down"], ["--surface-1", "--hover", "--selected"], 3, "candles and sparklines", "sparkline on a watchlist row"),
  // item 13: the amber delay clock beside a watchlist symbol (an icon: 3:1 on the row, hovered or active)
  ...on(["--warn"], ["--surface-1", "--hover", "--selected"], 3, "tertiary text and icons", "delay clock on a watchlist row"),
  { fg: { label: "--chart-cross-label" }, bg: "--chart-cross-label", target: 4.5, group: "chart labels", note: "crosshair label; the library letters it black or white" },
  // item 43: the legend and the RSI/MACD pane labels sit on --legend-bg (translucent, blurred) over
  // the chart; the worst case under a text line is a solid candle body (up or down; a hollow
  // monochrome up body is the chart itself). Its values: --text, up/down, the indicator colours as text.
  ...on(["--text", "--text-2", "--up-text", "--down-text", "--accent-text", ...IND_TEXT, ...CMP_TEXT],
        LEGEND_UNDER.map(u => ({ layer: ["--legend-bg", u] })), 4.5, "legend"),
  // item 20: the compare lines over the chart (a line: 3:1, WCAG 1.4.11 non-text)
  ...on(CMP_LINES, ["--chart-bg"], 3, "candles and sparklines", "compare line"),
  // item 25: the Macro tab's line swatches on the panel (their lines are on the chart background: above)
  ...on(["--chart-line", "--cmp-4", "--level-line"], ["--surface-1"], 3, "candles and sparklines", "yield curve swatch"),
  ...on(["--text-3"], LEGEND_UNDER.map(u => ({ layer: ["--legend-bg", u] })), 3, "legend", "time, hidden rows"),
  // item 43: the quote block's change pill (the up/down colour at 15% over the top bar)
  ...on(["--up-text"], [{ mix: ["--up", 15, "--surface-1"] }], 4.5, "up/down text", "change pill"),
  ...on(["--down-text"], [{ mix: ["--down", 15, "--surface-1"] }], 4.5, "up/down text", "change pill"),
  // item 32: the watchlist's flag stripes (graphics: 3:1 on the row, hovered and chosen) and the
  // sort bar / confirm text (--text-2, --accent-text on --surface-2: listed above)
  ...on(FLAG_TOKENS, ["--surface-1", "--hover", "--selected"], 3, "candles and sparklines", "watchlist flag stripe"),
  // item 29: the Portfolio tab's expected-dividend bars (graphics on the panel)
  ...on(["--div-bar"], ["--surface-1", "--surface-2"], 3, "candles and sparklines", "dividend month bar"),
  // item 22: the Markets tab's sector heat tiles: their name and signed change in --text over the
  // up / down colour at the three heat levels (app.css .mk-tile[data-level]), solid over --surface-1
  ...[12, 22, 32].flatMap(p => on(["--text"], [{ mix: ["--up", p, "--surface-1"] }, { mix: ["--down", p, "--surface-1"] }], 4.5, "body text", `sector heat tile ${p}%`)),
  // item 44: the watchlist's change pill (an option) is painted SOLID, the up/down colour at 15% over
  // --surface-1 whatever the row's own background (app.css), so it is the pair above on every row:
  // a translucent tint over the hovered / active row read 4.0-4.5:1 in Dark, Light and Gold. The
  // rail's count badge is --accent-contrast on --accent; the watchlist header and "No data" are
  // --text-2 / --text-3 on --surface-1 (all listed above).
];

const nameOf = x => typeof x === "string" ? x : x.mix ? `${x.mix[0]} ${x.mix[1]}% over ${x.mix[2]}`
  : x.layer ? x.layer.join(" over ") : "label text";
function colorFor(spec, t){
  if(typeof spec === "string") return evalColor(t[spec]);
  if(spec.mix){ const [a, p, over] = spec.mix; return mixColors(evalColor(t[a]), evalColor(t[over]), p / 100); }
  if(spec.layer){
    let c = evalColor(t["--chart-bg"]);
    for(const name of [...spec.layer].reverse()){ const x = evalColor(t[name]); if(!x) return null; c = composite(x, c); }
    return c;
  }
  return parseColor(libLabelText(evalColor(t[spec.label])));
}

/** Every pair for every theme and scheme: [{theme, scheme, fg, bg, ratio, target, ok, group, note}]. */
export function contrastRows(parsed){
  const rows = [];
  for(const theme of THEME_IDS) for(const scheme of SCHEME_IDS){
    const t = tokensFor(parsed, { theme, scheme, root: true });
    for(const p of PAIRS){
      const f = colorFor(p.fg, t), b = colorFor(p.bg, t);
      if(!f || !b) throw new Error(`${theme}/${scheme}: ${nameOf(p.fg)} on ${nameOf(p.bg)}: not a colour`);
      const ratio = contrast(f, b);
      rows.push({ theme, scheme, fg: nameOf(p.fg), bg: nameOf(p.bg), ratio, target: p.target,
                  ok: ratio + 1e-9 >= p.target, group: p.group, note: p.note });
    }
  }
  return rows;
}

const r2 = x => (Math.floor(x * 100) / 100).toFixed(2);   // rounded down: never shows a pass that is not
/** A markdown report: pairs that do not depend on the scheme once per theme, up/down pairs per theme and scheme. */
export function contrastReport(rows){
  const key = r => `${r.fg} on ${r.bg}`;
  const pairKeys = [...new Set(rows.map(key))];
  const schemeDep = k => { const xs = rows.filter(r => key(r) === k);
    return THEME_IDS.some(th => new Set(xs.filter(r => r.theme === th).map(r => r.ratio.toFixed(6))).size > 1); };
  const lines = [];
  const fail = rows.filter(r => !r.ok);
  lines.push(`Contrast of css/tokens.css (WCAG 2 ratio, rounded down): ${rows.length} checks, ${fail.length} below target.`, "");
  lines.push(`| pair | target | ${THEME_IDS.join(" | ")} |`, `|---|---|${THEME_IDS.map(() => "---").join("|")}|`);
  for(const k of pairKeys.filter(k => !schemeDep(k))){
    const xs = rows.filter(r => key(r) === k);
    lines.push(`| ${k}${xs[0].note ? " (" + xs[0].note + ")" : ""} | ${xs[0].target} | ${THEME_IDS.map(th => {
      const r = xs.find(x => x.theme === th); return r2(r.ratio) + (r.ok ? "" : " FAIL"); }).join(" | ")} |`);
  }
  lines.push("", `Up/down pairs per scheme (${SCHEME_IDS.join(" / ")}):`, "");
  lines.push(`| pair | target | ${THEME_IDS.join(" | ")} |`, `|---|---|${THEME_IDS.map(() => "---").join("|")}|`);
  for(const k of pairKeys.filter(schemeDep)){
    const xs = rows.filter(r => key(r) === k);
    lines.push(`| ${k}${xs[0].note ? " (" + xs[0].note + ")" : ""} | ${xs[0].target} | ${THEME_IDS.map(th =>
      SCHEME_IDS.map(sc => { const r = xs.find(x => x.theme === th && x.scheme === sc); return r2(r.ratio) + (r.ok ? "" : "!"); }).join(" / ")).join(" | ")} |`);
  }
  if(fail.length){
    lines.push("", "Below target:");
    for(const r of fail) lines.push(`- ${r.theme}/${r.scheme}: ${key(r)} ${r2(r.ratio)} < ${r.target}`);
  }
  return lines.join("\n");
}

/* CLI */
const isMain = typeof process !== "undefined" && process.argv && process.argv[1]
  && import.meta.url === (await import("node:url")).pathToFileURL(process.argv[1]).href;
if(isMain){
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../css/tokens.css", import.meta.url), "utf8");
  const rows = contrastRows(parseTokenCss(css));
  if(process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 1));
  else console.log(contrastReport(rows));
  process.exitCode = rows.some(r => !r.ok) ? 1 : 0;
}
