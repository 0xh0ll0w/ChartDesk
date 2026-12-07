/* Item 40, pure: the shortcut registry (js/shortcuts-model.js), the keys that move the chart (js/chart-keys.js),
   the palette's matching and order (js/fuzzy.js, js/palette-model.js). The app's own commands, the key handler, the
   overlay and the palette on a page: tests/hotpath-dom.test.js. No clock is read anywhere here. */
import { createRegistry, parseCombo, comboId, comboText, comboParts, matchCombo, isLetterKey, ariaKeys, keysText, typedCode, isTyping, scrollsHere,
         RESERVED, GROUPS } from "../js/shortcuts-model.js";
import { keepInView, panRange, endRange, zoomRange, ZOOM_STEP } from "../js/chart-keys.js";
import { fuzzyScore, STRONG } from "../js/fuzzy.js";
import { paletteRows, choices, selectionAfter, waitsForSearch, runsAfterSearch, tickerLike, calls, names, MAX_SYMBOLS, MAX_WEAK } from "../js/palette-model.js";
import { ratioQuery, ratioResult, ratioResults } from "../js/compare-model.js";
import { PREF_DEFAULTS, normPrefs } from "../js/prefs.js";
import { defaultDoc } from "../js/userdata.js";
import { APP_CSS } from "./css-tokens.js";

const ev = (key, mods = {}) => ({ key, code: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
const json = x => JSON.stringify(x);

export default function(t){
  t.test("item 40 combos: parsed, compared, written for the eye and for aria-keyshortcuts", a => {
    a.eq(json(parseCombo("Ctrl+ArrowLeft")), json({ ctrl: true, alt: false, shift: false, key: "ArrowLeft" }));
    a.eq(json(parseCombo("Ctrl++")), json({ ctrl: true, alt: false, shift: false, key: "+" }));
    a.eq(json(parseCombo("Shift+ ")), json({ ctrl: false, alt: false, shift: true, key: " " }));
    a.eq(parseCombo(""), null); a.eq(parseCombo("Foo+Bar"), null);
    a.eq(comboId("Alt+i"), "Alt+I", "either case"); a.eq(comboId("l"), "L"); a.eq(comboId("Ctrl+Alt+Shift+x"), "Ctrl+Alt+Shift+X");
    a.eq(comboText("Ctrl+ArrowLeft"), "Ctrl+←"); a.eq(comboText("Escape"), "Esc"); a.eq(comboText("l"), "L"); a.eq(comboText("Shift+ "), "Shift+Space");
    a.eq(comboParts("Alt+ArrowUp").join("|"), "Alt|↑");
    a.ok(isLetterKey("L") && isLetterKey("t")); a.ok(!isLetterKey("Alt+L") && !isLetterKey("Shift+L") && !isLetterKey("?") && !isLetterKey("5"));
    a.eq(ariaKeys({ keys: ["Ctrl+K"] }), "Control+K"); a.eq(ariaKeys({ keys: ["ArrowLeft", "Alt+ArrowUp"] }), "ArrowLeft Alt+ArrowUp"); a.eq(ariaKeys({ keys: ["Shift+ "] }), "Shift+Space");
    a.eq(ariaKeys({ typed: ["5"] }), "", "a typed code is a sequence: none"); a.eq(ariaKeys(null), "");
    a.eq(keysText({ keys: ["Alt+I", "X"] }), "Alt+I"); a.eq(keysText({ keys: [], typed: ["5", "5m"] }), "5 then Enter"); a.eq(keysText({ keys: [] }), ""); a.eq(keysText(null), "");
  });
  t.test("item 40 matchCombo: the modifiers exactly; letters in either case, by place where Alt types another sign; Alt with the number pad never; a sign says its own Shift", a => {
    a.ok(matchCombo("Alt+I", ev("i", { altKey: true }))); a.ok(matchCombo("Alt+I", ev("I", { altKey: true })), "caps lock");
    a.ok(!matchCombo("Alt+I", ev("i"))); a.ok(!matchCombo("Alt+I", ev("i", { altKey: true, ctrlKey: true })), "AltGr"); a.ok(!matchCombo("Alt+I", ev("i", { altKey: true, shiftKey: true })));
    a.ok(!matchCombo("Alt+I", ev("i", { altKey: true, metaKey: true })));
    a.ok(matchCombo("Alt+I", ev("ˆ", { altKey: true, code: "KeyI" })), "by place"); a.ok(!matchCombo("Alt+I", ev("o", { altKey: true, code: "KeyI" })), "what it types wins (Dvorak)");
    a.ok(matchCombo("Alt+1", ev("1", { altKey: true, code: "Digit1" }))); a.ok(matchCombo("Alt+1", ev("&", { altKey: true, code: "Digit1" })), "AZERTY");
    a.ok(!matchCombo("Alt+1", ev("1", { altKey: true, code: "Numpad1" })), "Alt and the number pad type characters");
    a.ok(matchCombo("?", ev("?", { shiftKey: true, code: "Slash" }))); a.ok(matchCombo("?", ev("?", { code: "KeyM" })), "wherever the layout has it");
    a.ok(matchCombo(",", ev(","))); a.ok(!matchCombo(",", ev("<", { shiftKey: true }))); a.ok(!matchCombo(",", ev(",", { ctrlKey: true })));
    a.ok(matchCombo("ArrowLeft", ev("ArrowLeft"))); a.ok(!matchCombo("ArrowLeft", ev("ArrowLeft", { shiftKey: true }))); a.ok(!matchCombo("ArrowLeft", ev("ArrowLeft", { altKey: true })), "Alt+Left is the browser's Back");
    a.ok(matchCombo("Ctrl+ArrowLeft", ev("ArrowLeft", { ctrlKey: true }))); a.ok(matchCombo("Ctrl+K", ev("k", { ctrlKey: true }))); a.ok(!matchCombo("Ctrl+K", ev("k", { metaKey: true })));
    a.ok(matchCombo("L", ev("l"))); a.ok(!matchCombo("L", ev("L", { shiftKey: true }))); a.ok(!matchCombo("L", ev("ˆ", { code: "KeyL" })), "a plain letter is what it types");
    a.ok(!matchCombo("nonsense+", ev("x"))); a.ok(!matchCombo("L", {})); a.ok(!matchCombo("L", null));
  });
  t.test("item 40 typedCode: 5 and 5m, 60, 1h, D / W / M in either case, 1M is the month and 1m the minute; nothing else is a code", a => {
    const same = (...xs) => { const c = xs.map(typedCode); a.ok(c.every(x => x && x === c[0]), xs + " -> " + c); };
    same("5"); same("5m", " 5m ", "5M"); same("60"); same("1h", "1H"); same("D", "d", "1D", "1d"); same("W", "w", "1w", "1W"); same("M", "m", "1M", "1mo", "1MO");
    a.ok(typedCode("1m") !== typedCode("1M"), "a minute and a month");
    for(const x of ["", "AAPL", "0700.HK", "7203.T", "12345", "DD", "^GSPC", "BTC-USD", "1.5", "5 m x", null]) a.eq(typedCode(x), "", String(x));
    a.eq(typedCode("F"), "f", "another letter is a code nobody has"); a.eq(typedCode("7"), "7");
  });
  t.test("item 40 registry: find, letters and codes; when(); what the palette lists; replaced by id; broken specs refused", a => {
    const r = createRegistry(), ran = [];
    let on = true;
    r.register({ id: "a.b", label: "A", group: "Chart", keys: ["Alt+A"], run: () => ran.push("a") });
    r.register({ id: "log", label: "Log", group: "Chart", keys: ["L"], run: () => ran.push("log"), when: () => on });
    r.register({ id: "iv", label: "5-minute bars", group: "Interval", typed: ["5", "5m"], run: () => ran.push("5") });
    r.register({ id: "doc", label: "Remove", group: "Watchlist", scope: "watchlist", keys: ["Alt+A", "Delete"] });
    r.register({ id: "no.key", label: "Plain", group: "View", order: 1, run(){}, why: () => on ? "" : "not now" });
    r.register({ id: "hid", label: "Hidden", group: "View", palette: false, keys: ["Ctrl+K"], run(){} });
    a.eq(r.find(ev("a", { altKey: true })).id, "a.b", "the page's, not the scoped entry"); a.eq(r.find(ev("Delete")), null, "an entry without run is only told about");
    a.eq(r.find(ev("l")), null, "a letter key is not found here"); a.eq(r.letterFor("L").id, "log"); a.eq(r.letterFor("l").id, "log"); a.eq(r.letterFor("5"), null); a.eq(r.letterFor("x"), null); a.eq(r.letterFor(null), null);
    a.eq(r.typedFor("5").id, "iv"); a.eq(r.typedFor("5M").id, "iv"); a.eq(r.typedFor("50"), null); a.eq(r.typedFor("L"), null, "a letter key has no code");
    a.eq(r.runnable().map(c => c.id).join(), "no.key,a.b,log,iv", "order first, then as registered; not the ones kept out");
    on = false; a.eq(r.letterFor("L"), null, "when() false: no key"); a.eq(r.runnable().map(c => c.id).join(), "a.b,iv", "and off the palette (why() too)");
    const v = r.version(); r.register({ id: "a.b", label: "A2", group: "Chart", keys: ["Alt+B"], run(){} });
    a.eq(r.find(ev("a", { altKey: true })), null, "replaced"); a.eq(r.get("a.b").label, "A2"); a.ok(r.version() > v); a.eq(r.list().filter(c => c.id === "a.b").length, 1);
    r.unregister("a.b"); a.eq(r.get("a.b"), null);
    for(const bad of [null, {}, { id: "x" }, { id: "x", label: "X" }, { id: "x", label: "X", group: "G", keys: ["Foo+Bar"] }, { id: "x", label: "X", group: "G", run: 1 }, { id: "9x", label: "X", group: "G" }]){
      let threw = false; try{ r.register(bad); }catch(e){ threw = true; } a.ok(threw, json(bad)); }
  });
  t.test("item 40 registry problems: two commands on one key or code, a key the browser keeps, a letter key that is a code's letter; a scoped entry may shadow the page's", a => {
    const r = createRegistry();
    const C = (id, spec) => r.register({ id, label: id, group: "Chart", run(){}, ...spec });
    C("a", { keys: ["ArrowUp", "L"] }); C("iv", { typed: ["D"] });
    r.register({ id: "w", label: "Row up", group: "Watchlist", scope: "watchlist", keys: ["ArrowUp"] });
    a.eq(r.problems().join(), "", "a watchlist row's own arrow is no collision");
    C("b", { keys: ["l"] }); a.eq(r.problems().join(), "b and a both take L"); r.unregister("b");
    C("b", { typed: ["1D"] }); a.eq(r.problems().join(), "b and iv both take the code 1D"); r.unregister("b");
    C("b", { keys: ["D"] }); a.eq(r.problems().join(), "b: the letter D is iv's code"); r.unregister("b");
    for(const k of ["Ctrl+W", "Ctrl+t", "Ctrl+N", "Ctrl+L", "Alt+F", "Alt+E", "Alt+D", "Alt+ArrowLeft", "F5", "Tab", "Enter"]){ C("b", { keys: [k] }); a.ok(/is the browser's$/.test(r.problems().join()), k); r.unregister("b"); }
    C("b", { typed: ["nonsense"] }); a.ok(/is not a code/.test(r.problems().join()));
    a.ok(RESERVED.every(k => parseCombo(k)), "every reserved key parses");
  });
  t.test("item 40 help(): groups in the overlay's order; a key, a code, a gesture each; commands without any are left to the palette", a => {
    const r = createRegistry();
    r.register({ id: "m", label: "Zoom", group: "Mouse and touch", gesture: "Scroll wheel" });
    r.register({ id: "x", label: "Later", group: "Of a later item", keys: ["Alt+X"], run(){} });
    r.register({ id: "c", label: "Pan", help: "Pan one bar", group: "Chart", keys: ["ArrowLeft", "Alt+Z"], run(){} });
    r.register({ id: "iv", label: "Daily bars", group: "Interval", typed: ["D", "1D"], run(){} });
    r.register({ id: "e", label: "Help", group: "Everywhere", keys: ["?"], run(){} });
    r.register({ id: "p", label: "Palette only", group: "View", run(){} });
    const h = r.help();
    a.eq(h.map(g => g.group).join("|"), "Everywhere|Interval|Chart|Mouse and touch|Of a later item"); a.eq(GROUPS[0], "Everywhere");
    a.eq(json(h[2].rows[0]), json({ id: "c", label: "Pan one bar", caps: [["←"], ["Alt", "Z"]], typed: [], gesture: "" }));
    a.eq(json(h[1].rows[0].typed), json(["D"])); a.eq(h[3].rows[0].gesture, "Scroll wheel");
  });
  t.test("item 40 isTyping / scrollsHere: a box, a choice, an editable element; a panel that scrolls keeps its arrows and Home / End", a => {
    for(const tag of ["INPUT", "SELECT", "TEXTAREA"]) a.ok(isTyping({ tagName: tag }), tag);
    a.ok(isTyping({ tagName: "DIV", isContentEditable: true })); a.ok(!isTyping({ tagName: "BUTTON" })); a.ok(!isTyping(null));
    const el = (o, parent = null) => ({ nodeType: 1, tagName: "DIV", scrollHeight: 100, clientHeight: 100, scrollWidth: 100, clientWidth: 100, parentElement: parent, ...o });
    const body = { nodeType: 1, tagName: "BODY", scrollHeight: 900, clientHeight: 100, parentElement: null };
    const panel = el({ scrollHeight: 500, over: { overflowY: "auto" } }, body), btn = el({ tagName: "BUTTON" }, panel), st = x => x.over || { overflowY: "visible", overflowX: "visible" };
    for(const k of ["ArrowUp", "ArrowDown", "Home", "End"]) a.ok(scrollsHere(btn, k, st), k);
    a.ok(!scrollsHere(btn, "ArrowLeft", st), "it scrolls up and down only"); a.ok(!scrollsHere(btn, "l", st)); a.ok(!scrollsHere(el({}, body), "ArrowUp", st), "the page itself does not count");
    const strip = el({ scrollWidth: 900, over: { overflowX: "scroll", overflowY: "visible" } }, body); a.ok(scrollsHere(strip, "ArrowRight", st)); a.ok(!scrollsHere(strip, "ArrowUp", st));
    a.ok(!scrollsHere(el({ scrollHeight: 500, over: { overflowY: "hidden" } }, body), "ArrowUp", st), "hidden is not scrolling"); a.ok(!scrollsHere(btn, "ArrowUp", null));
  });
  t.test("item 40 chart keys: a bar, a page (stops at the first and last bar), Home / End, zoom with the right edge kept; two bars always stay in view", a => {
    const r = { from: 48, to: 103 }, n = 100;                 // 56 bars wide, 4 empty at the right
    a.eq(json(panRange(r, -1, n)), json({ from: 47, to: 102 })); a.eq(json(panRange(r, 1, n)), json({ from: 49, to: 104 }));
    a.eq(json(panRange(r, -1, n, { page: true, offset: 4 })), json({ from: 0, to: 55 }), "a page back stops at the first bar");
    a.eq(json(panRange({ from: 80, to: 89 }, -1, n, { page: true, offset: 4 })), json({ from: 71, to: 80 }), "a page leaves one bar in sight");
    a.eq(json(panRange({ from: 80, to: 89 }, 1, n, { page: true, offset: 4 })), json({ from: 89, to: 98 }));
    a.eq(json(panRange({ from: 89, to: 98 }, 1, n, { page: true, offset: 4 })), json({ from: 94, to: 103 }), "forward: the last bar with its space");
    const at = { from: 94, to: 103 }; a.eq(panRange(at, 1, n, { page: true, offset: 4 }), at, "already there: unchanged"); const out = { from: -3, to: 6 }; a.eq(panRange(out, -1, n, { page: true, offset: 4 }), out);
    a.eq(json(panRange({ from: -8, to: 1 }, -5, n)), json({ from: -8, to: 1 }), "two bars stay: the oldest"); a.eq(json(panRange({ from: 98, to: 107 }, 9, n)), json({ from: 98, to: 107 }), "and the latest");
    a.eq(json(keepInView({ from: 300, to: 310 }, 1)), json({ from: 0, to: 10 }), "a single bar");
    a.eq(json(endRange({ from: 40, to: 59 }, "first", n, 4)), json({ from: 0, to: 19 })); a.eq(json(endRange({ from: 0, to: 19 }, "last", n, 4)), json({ from: 84, to: 103 }));
    a.eq(json(endRange({ from: -46, to: 103 }, "first", n, 4)), json({ from: -46, to: 103 }), "wider than the bars: as after a fit");
    const z = zoomRange(r, 1, n, 1120); a.near(z.to - z.from + 1, 56 / ZOOM_STEP, 1e-9); a.eq(z.to, 103, "the right edge stays"); a.near(zoomRange(z, -1, n, 1120).from, 48, 1e-9, "and back");
    const two = { from: 98, to: 99 }; a.eq(zoomRange(two, 1, n, 1120), two, "two bars are the most"); const wide = { from: 99 - 112000 + 1, to: 99 }; a.eq(zoomRange(wide, -1, n, 1120), wide, "item 18: a hundredth of a px per bar the least (Max on D fits)");
    a.eq(json(zoomRange({ from: -2140, to: 99 }, -1, n, 1120, 0.5)), json(keepInView({ from: 99 - 2240 + 1, to: 99 }, n)), "another limit: its own");
    a.ok(zoomRange(r, -1, n, 0).from < r.from, "an unknown width: no limit");
  });
  t.test("item 40 fuzzy: by name, by words, by initials and abbreviation; keywords count less; a ticker does not name a command", a => {
    const s = (q, l, m) => fuzzyScore(q, l, m);
    a.ok(s("log", "Log scale") > s("scale", "Log scale") && s("scale", "Log scale") > s("cale", "Log scale"), "start, word, inside");
    a.ok(s("log sc", "Log scale") >= STRONG && s("scale log", "Log scale") >= STRONG, "words in any order"); a.eq(s("log xyz", "Log scale"), 0, "every word must match"); a.eq(s("", "Log scale"), 0); a.eq(s("  ", "x"), 0);
    a.ok(s("ls", "Log scale") >= STRONG, "initials"); a.ok(s("ftps", "Fit the price scale to the bars in view") >= STRONG);
    const ab = s("bband", "Bollinger bands"); a.ok(ab > 0 && ab < STRONG, "an abbreviation is a weak match"); a.eq(s("xq", "Bollinger bands"), 0);
    const mix = s("log bband", "Log of bollinger bands"); a.ok(mix > 0 && mix < STRONG, "one word that only abbreviates: weak as a whole");
    a.ok(s("dark", "Next theme", "dark light") >= STRONG && s("dark", "Next theme", "dark light") < s("dark", "Dark theme"), "a keyword, less than the name");
    a.eq(s("ark", "Next theme", "dark light"), 0, "a keyword only from its start");
    a.ok(s("rsi", "RSI (14)") > 80); a.ok(s("macd", "MACD (12, 26, 9)") > 80); a.ok(s("add rsi", "RSI (14)", "indicator add remove") >= STRONG);
    a.ok(s("SMA 20", "SMA 20") > s("SMA 20", "SMA 200"), "the whole label over a longer one"); a.ok(s("sma", "SMA 20") > s("sma", "SMA 200"), "of two alike the shorter");
    a.eq(s("a{", "Log scale"), 0, "signs are plain text");
  });
  t.test("item 40 paletteRows: groups with nothing typed; names, related, symbols, weak; an exact symbol goes up; what Enter waits for", a => {
    const it = (id, label, group, keywords = "") => ({ id, label, group, keywords });
    const items = [it("log", "Log scale", "Price scale"), it("fit", "Fit the bars", "Price scale"), it("rsi", "RSI (14)", "Indicators", "indicator"), it("bb", "Bollinger bands", "Indicators")];
    const show = rows => rows.map(r => r.head ? `[${r.head}]` : r.id).join(" ");
    a.eq(show(paletteRows({ items })), "[Price scale] c:log c:fit [Indicators] c:rsi c:bb"); a.eq(show(paletteRows({ items: [] })), "");
    a.eq(show(paletteRows({ query: "scale", items })), "[Commands] c:log c:fit", "by name first, then by its group");
    const sym = [{ symbol: "SCALE" }, { symbol: "SCA" }];
    a.eq(show(paletteRows({ query: "scale", items, symbols: sym })), "[Symbols] s:SCALE [Commands] c:log [More symbols] s:SCA [More commands] c:fit", "fix round 1: a ticker's letters: the exact symbol over the command a word of which it starts");
    a.eq(show(paletteRows({ query: "scales", items: [it("x", "The scales", "G"), it("y", "Other", "Scales of it")], symbols: [{ symbol: "SC" }, { symbol: "SCALES" }] })), "[Commands] c:x [Symbols] s:SC s:SCALES [More commands] c:y", "six letters are no ticker: by name first, the exact symbol above what is only related");
    a.eq(show(paletteRows({ query: "scale", items, symbols: [{ symbol: "SCA" }] })), "[Commands] c:log c:fit [Symbols] s:SCA");
    a.eq(show(paletteRows({ query: "bband", items, symbols: [{ symbol: "BBAND" }] })), "[Symbols] s:BBAND [Commands] c:bb", "a weak match under the symbols");
    a.eq(show(paletteRows({ query: "qxz", items, symbols: [], typed: "QXZ" })), "[Symbols] s:QXZ", "nothing found: the text as a symbol"); a.ok(paletteRows({ query: "qxz", items, symbols: [], typed: "QXZ" })[1].symbol.typed);
    a.eq(show(paletteRows({ query: "qxz", items, symbols: null, typed: "QXZ" })), "", "not before the search answered"); a.eq(show(paletteRows({ query: "rsi", items, symbols: [], typed: "RSI" })), "[Commands] c:rsi", "nor where a command is found");
    a.eq(choices(paletteRows({ query: "x", items: [], symbols: Array.from({ length: 30 }, (_, i) => ({ symbol: "X" + i })) })).length, MAX_SYMBOLS);
    a.ok(choices(paletteRows({ query: "ab", items: Array.from({ length: 30 }, (_, i) => it("w" + i, `Alpha zz beta ${i}`, "G")).map(x => ({ ...x, label: x.label.replace("beta", "x b") })) })).length <= 30 + MAX_WEAK);
    const rows = paletteRows({ query: "scale", items, symbols: sym });
    a.eq(selectionAfter(rows, "c:log", true), 1, "the row moved to is kept"); a.eq(selectionAfter(rows, "c:log", false), 0, "not moved: the first"); a.eq(selectionAfter(rows, "gone", true), 0); a.eq(selectionAfter([], "x", true), -1);
    a.ok(waitsForSearch(null, true) && waitsForSearch({ id: "c:log" }, true) && waitsForSearch({ id: "s:A/B", symbol: {} }, true), "only a command surely meant runs before the answer"); a.ok(!waitsForSearch({ sure: true }, true) && !waitsForSearch(null, false) && !waitsForSearch({ id: "c:log" }, false));
    a.ok(!runsAfterSearch(null, true) && runsAfterSearch({ id: "c", named: true }, true) && !runsAfterSearch({ id: "c", named: true }, false) && runsAfterSearch({ sure: true }, false) && runsAfterSearch({ symbol: {} }, false));
    a.ok(!runsAfterSearch({ id: "c" }, true) && !runsAfterSearch({ id: "c" }, false), "fix round 2: what is only related to a ticker's letters never by itself"); a.ok(runsAfterSearch({ later: true }, true) && runsAfterSearch({ later: true }, false));
  });
  t.test("item 40 fix round 1: a ticker's letters in the palette: the exact symbol over every command a word of which starts with them; not over the one called exactly that; nothing found: the text as a symbol over what is only related", a => {
    const it = (id, label, group = "G", keywords = "", typed = []) => ({ id, label, group, keywords, typed });
    const show = rows => rows.map(r => r.head ? `[${r.head}]` : r.id + (r.sure ? "!" : "")).join(" ");
    for(const [x, yes] of [["ALL", true], ["o", true], ["GOOGL", true], ["GOOGLE", false], ["BRK-B", false], ["5m", false], ["log sc", false], ["", false]]) a.eq(tickerLike(x), yes, x);
    for(const [q, label, yes] of [["rsi", "RSI (14)", true], ["MACD", "MACD (12, 26, 9)", true], ["sma", "SMA 200", true], ["sma 200", "SMA 200", true], ["notes", "Notes", true], ["log", "Log scale", false], ["all", "Clear all drawings", false], ["sm", "SMA 20", false], ["", "Notes", false], ["", "14", false]]) a.eq(calls(q, it("x", label)), yes, q + " / " + label);
    a.ok(calls("D", it("iv", "Daily bars", "G", "", ["D", "1D"])) && calls("1d", it("iv", "Daily bars", "G", "", ["D"])) && !calls("W", it("iv", "Daily bars", "G", "", ["D"]))); a.ok(calls("1M", it("mo", "Monthly bars", "G", "", ["M"])) && !calls("1m", it("mo", "Monthly bars", "G", "", ["M"])), "a month is no minute");
    const items = [it("clear", "Clear all drawings for this symbol"), it("ally", "Allow"), it("rsi", "RSI (14)", "Indicators"), it("rs", "RSI settings"), it("pers", "Hide personal data", "G", "all"), it("day", "Daily bars", "Interval", "", ["D"]), it("list", "Main")];
    const ALL = { symbol: "ALL", name: "Allstate" }, ALLY = { symbol: "ALLY" };
    a.eq(show(paletteRows({ query: "all", items })), "[Commands] c:ally c:clear c:pers", "before the answer: none is sure");
    a.eq(show(paletteRows({ query: "All", items, symbols: [ALL, ALLY] })), "[Symbols] s:ALL [Commands] c:ally c:clear [More symbols] s:ALLY [More commands] c:pers");
    a.eq(show(paletteRows({ query: "all", items, symbols: [ALLY] })), "[Commands] c:ally c:clear c:pers [Symbols] s:ALLY", "without it: by name first");
    a.eq(show(paletteRows({ query: "all", items, symbols: [], typed: "ALL" })), "[Commands] c:ally c:clear [Symbols] s:ALL [More commands] c:pers", "nothing found: the text as a symbol under the names, over the related"); a.ok(!runsAfterSearch(choices(paletteRows({ query: "all", items, symbols: [], typed: "ALL" }))[0], false), "and no name runs by itself");
    a.eq(show(paletteRows({ query: "pers", items: [it("pers", "X", "Personal")], symbols: [], typed: "PERS" })), "[Symbols] s:PERS [Commands] c:pers"); a.eq(show(paletteRows({ query: "pep", items: [it("w", "Ppp every place", "G"), it("r", "Xpepx", "G")], symbols: [], typed: "PEP" })).split(" ")[1], "s:PEP", "an inside match is only related");
    a.eq(show(paletteRows({ query: "rsi", items, symbols: [{ symbol: "RSIX" }, { symbol: "RSI" }] })), "[Commands] c:rsi! [Symbols] s:RSIX s:RSI [More commands] c:rs","called exactly that: first, and Enter need not wait"); a.eq(show(paletteRows({ query: "rsi", items })), "[Commands] c:rsi! c:rs");
    a.eq(show(paletteRows({ query: "d", items, symbols: [{ symbol: "D" }] })).split(" ").slice(0, 4).join(" "), "[Commands] c:day! [Symbols] s:D", "an interval's code"); a.eq(show(paletteRows({ query: "main", items, symbols: [{ symbol: "MAIN" }] })), "[Commands] c:list! [Symbols] s:MAIN");
    a.eq(show(paletteRows({ query: "1w", items: [...Array.from({ length: 40 }, (_, i) => it("n" + i, `1w ${i} things`)), it("wk", "Weekly bars", "G", "", ["W"])] })).split(" ")[1], "c:wk!", "it is never among the ones too many to list");
    a.eq(show(paletteRows({ query: "qqq", items, symbols: [{ symbol: "QQQ" }, { symbol: "QQQM" }] })), "[Symbols] s:QQQ s:QQQM", "no command: one group");
    a.eq(show(paletteRows({ query: "clear all", items })), "[Commands] c:clear!", "two words are no ticker"); a.eq(show(paletteRows({ query: "personal", items, symbols: [], typed: "PERSONAL" })), "[Commands] c:pers!", "nor eight letters");
    const shot = [it("shot", "Save the chart image", "Chart", "screenshot png")], first = (q, symbols) => choices(paletteRows({ query: q, items: shot, symbols, typed: q.toUpperCase() }))[0];
    a.ok(first("screenshot", null).item && waitsForSearch(first("screenshot", null), true) && first("screenshot", []).item && runsAfterSearch(first("screenshot", []), false), "a keyword too long for a ticker waits (it may be a company), then runs whatever the search found"); a.eq(first("png", []).symbol.symbol, "PNG");
  });
  t.test("item 40 fix round 2: the palette and the symbol search open the same symbol for a ticker's letters: the symbols stay in the search's order (btc: BTC-USD before the ETF called BTC), and go over the commands down to the one the text names, with Yahoo's marks too (ADA-USD, ^VIX, GC=F); a command that only has the letters inside a word is under them, and never runs by itself", a => {
    for(const [q, sym, yes] of [["ada", "ADA-USD", true], ["ADA", "ada", true], ["uni", "UNI7083-USD", true], ["sui", "SUI20947-USD", true], ["vix", "^VIX", true], ["gc", "GC=F", true], ["jpy", "JPY=X", true], ["btc", "BTC", true], ["BRK-B", "brk-b", true], ["gc=f", "GC=F", true], ["eurusd", "EURUSD=X", true],
      ["ada", "ADA-EUR", false], ["ada", "ADAM", false], ["ad", "ADA-USD", false], ["adau", "ADA-USD", false], ["brk", "BRK-B", false], ["png", "PNG.V", false], ["es", "MES=F", false], ["eur", "EURUSD=X", false], ["b", "B0=F", false], ["", "", false], ["x", null, false]]) a.eq(names(q, sym), yes, q + " / " + sym);
    const it = (id, label, group = "G", keywords = "") => ({ id, label, group, keywords }), show = rows => rows.map(r => r.head ? `[${r.head}]` : r.id).join(" "), S = (...l) => l.map(symbol => ({ symbol })), E = q => choices(q)[0];
    const items = [it("vwap", "VWAP (intraday)", "Indicators", "indicator"), it("opts", "Price scale options", "Price scale"), it("dark", "Dark theme", "Theme"), it("gold", "Gold theme", "Theme"), it("shot", "Save the chart image", "Chart", "screenshot png"), it("sell", "Add a transaction", "Portfolio", "buy sell")];
    // the search's own order, whatever the exact one's place (these are Yahoo's answers)
    a.eq(show(paletteRows({ query: "btc", items, symbols: S("BTC-USD", "BTC=F", "BTCV=F", "GBTC", "BTC") })), "[Symbols] s:BTC-USD s:BTC=F s:BTCV=F s:GBTC s:BTC");
    a.eq(show(paletteRows({ query: "gold", items, symbols: S("GC=F", "GOLD", "MGC=F", "GLD") })), "[Symbols] s:GC=F s:GOLD [Commands] c:gold [More symbols] s:MGC=F s:GLD", "over the command its name starts: down to the one the text names");
    // a crypto code inside a word, or at the start of one
    const ada = paletteRows({ query: "ada", items, symbols: S("ADA-USD", "MCA=F", "ADA=F", "ADAM"), typed: "ADA" });
    a.eq(show(ada), "[Symbols] s:ADA-USD s:MCA=F s:ADA=F s:ADAM [Commands] c:vwap c:sell", "(the last one a weak match: \"ad\" of add, a)"); a.ok(runsAfterSearch(E(ada), true));
    a.eq(show(paletteRows({ query: "op", items, symbols: S("OP-USD", "OPEN") })), "[Symbols] s:OP-USD [Commands] c:opts [More symbols] s:OPEN");
    a.eq(show(paletteRows({ query: "ARK", items, symbols: S("ARKK", "ARKG") })), "[Symbols] s:ARKK s:ARKG [Commands] c:dark", "no symbol is called that: a command with the letters inside a word is under the symbols all the same");
    a.eq(show(paletteRows({ query: "ada", items })), "[Commands] c:vwap c:sell", "listed while the search is out"); a.ok(waitsForSearch(E(paletteRows({ query: "ada", items })), true));
    // a name's start, or a keyword's: over the symbols where none of them is the text's own; only the name runs by itself
    const png = paletteRows({ query: "png", items, symbols: S("PNG.V", "PNGAY") }), opt = paletteRows({ query: "optio", items, symbols: S("XYZ") });
    a.eq(show(png), "[Commands] c:shot [Symbols] s:PNG.V s:PNGAY"); a.ok(!E(png).named && !runsAfterSearch(E(png), true), "a keyword: Enter again");
    a.eq(show(opt), "[Commands] c:opts [Symbols] s:XYZ"); a.ok(E(opt).named && runsAfterSearch(E(opt), true) && !runsAfterSearch(E(opt), false));
    a.eq(show(paletteRows({ query: "sell", items, symbols: S("SELL", "X") })), "[Symbols] s:SELL s:X [Commands] c:sell", "its own symbol: over a keyword");
    a.eq(show(paletteRows({ query: "intraday", items, symbols: S("INTR") })), "[Commands] c:vwap [Symbols] s:INTR", "eight letters are no ticker: by name"); a.eq(show(paletteRows({ query: "ntraday", items, symbols: S("INTR") })), "[Commands] c:vwap [Symbols] s:INTR", "nor seven");
  });
  t.test("item 40 fix round 1: a typed share class means the same in the search and in the palette:the class is asked for and comes first where Yahoo lists it, the ratio stays otherwise", a => {
    const q = ratioQuery("brk/b"); a.eq(q.ratio.symbol, "BRK/B"); a.eq(q.cls, "BRK-B"); a.eq(ratioQuery("AAPL/SPY").cls, null); a.eq(ratioQuery("AAPL").ratio, null); a.eq(ratioQuery("").ratio, null);
    const rows = quotes => ratioResults(q, quotes).map(r => r.symbol).join();
    a.eq(rows([{ symbol: "BRK-A" }, { symbol: "brk-b" }]), "brk-b,BRK/B,BRK-A"); a.eq(rows([{ symbol: "BRK-A" }]), "BRK/B"); a.eq(rows([]), "BRK/B"); a.eq(ratioResult(q.ratio).shortname, "Ratio: BRK ÷ B");
  });
  t.test("item 40: the single-letter setting; css/app.css: the palette's button in the bar only where it fits, 44 px rows under a finger", a => {
    a.eq(PREF_DEFAULTS.letterKeys, true); a.eq(normPrefs({ letterKeys: false }).letterKeys, false); a.eq(normPrefs({ letterKeys: "no" }).letterKeys, true); a.eq(defaultDoc().settings.letterKeys, true);
    a.ok(APP_CSS.includes("#topbar #palBtn{display:none}") && APP_CSS.includes("@media (min-width: 1400px) and (not (pointer: coarse)){ #topbar #palBtn{display:flex} }"));
    const coarse = APP_CSS.slice(APP_CSS.indexOf("@media (pointer: coarse){")); a.ok(/\.menu \.mi, \.res, \.pal-row\{min-height:44px\}/.test(coarse) && /#palInput\{min-height:40px\}/.test(coarse));
    a.ok(/\.hlp-wrap\{[^}]*z-index:130/.test(APP_CSS) && /#setWrap\{[^}]*z-index:110/.test(APP_CSS), "the overlay opens over Settings");
  });
}
