/* Item 34: notes and the thesis journal: the pure model (js/notes-model.js), the merge of the document's
   notes entry by entry (js/userdata.js), the pinned notes' marker kind (js/events.js) and their speech
   bubbles in the chart view (js/chart.js createChartView on the fake library of tests/chart.test.js).
   Expected values are worked out by hand. */
import { NOTE_MAX, PIN_MAX, NOTE_PAGE, THESIS_FIELDS, noteSym, cleanText, cleanNotes, cleanTheses, noteOrder, entriesOf, findEntry, makeEntry,
         putEntry, removeEntry, editEntry, thesisOf, hasThesis, setThesis, thesisText, noteWords, journalView, whenText, pinText, pinFrom,
         pinItems, cleanDrafts, mergeDrafts, pinTimed, setEntryPrice, EXT_WORDS, pinnedEntries, setPinHidden } from "../js/notes-model.js";
import { normalizeDoc, defaultDoc, unitsOf, reconcile, contentHash, sameContent, checkBackup, summaryOf, DEVICE_KEYS, ENTRY_SECTIONS } from "../js/userdata.js";
import { KIND_ORDER, KIND_TEXT, markSide, markShape, markColorKey, tipLine, tipLines, groupMarks, placeOnBars, notePlace, thinned, NOTE_TIP_MAX, NOTE_TIP_CHARS } from "../js/events.js";
import { createChartView, createNotePrimitive, NOTE_BUBBLE } from "../js/chart.js";
import { NOTES_SCOPES, PREF_DEFAULTS, normPrefs } from "../js/prefs.js";
import { EMPTY_STATES, emptyStateModel } from "../js/empty-state.js";
import { dateStr, dayToEpoch } from "../js/time.js";
import { fakeLwc, frames, bars, model } from "./chart.test.js";
import { pal } from "./css-tokens.js";

const J = JSON.stringify;
const clone = v => JSON.parse(J(v));
const ch = n => String.fromCharCode(n);
const at = (day, hh = 0, mm = 0) => dayToEpoch(day) + hh * 3600 + mm * 60;
const docWith = (notes = {}, theses = {}) => normalizeDoc({ ...defaultDoc(), notes, theses });
const E = (id, ts, text, x = {}) => ({ id, ts, text, price: 100, ...x });
/** The regular 30-minute bars (09:30-15:30) of New York days, as exchange-local seconds. */
const halfHours = days => days.flatMap(d => Array.from({ length: 13 }, (_, k) => ({ time: at(d, 9, 30) + k * 1800 })));
const weekdays = (from, to) => { const out = []; for(let t = dayToEpoch(from); t <= dayToEpoch(to); t += 86400){ const w = new Date(t * 1000).getUTCDay(); if(w && w < 6) out.push({ time: dateStr(t) }); } return out; };
/** A canvas target for the primitive: what it filled (paths as their points), boxes and texts. */
function target(width, height){
  const calls = { paths: [], rects: [], text: [], saved: 0 };
  let path = [];
  const ctx = { font: "", fillStyle: "", textAlign: "", textBaseline: "", save(){ calls.saved++; }, restore(){ calls.saved--; },
    beginPath(){ path = []; }, moveTo(x, y){ path.push([x, y]); }, lineTo(x, y){ path.push([x, y]); }, quadraticCurveTo(a, b, x, y){ path.push([x, y]); }, closePath(){},
    fill(){ calls.paths.push({ color: this.fillStyle, pts: path.slice() }); }, fillRect(x, y, w, h){ calls.rects.push([x, y, w, h]); }, fillText(s, x, y){ calls.text.push(s); } };
  return { calls, useMediaCoordinateSpace: fn => fn({ context: ctx, mediaSize: { width, height } }) };
}

export default function(t){
  t.test("item 34: plain text as stored: line breaks kept, control characters and odd line ends gone, never half a character, markup untouched", a => {
    a.eq(cleanText("one\r\ntwo\rthree\nfour"), "one\ntwo\nthree\nfour");
    a.eq(cleanText("a" + ch(0x2028) + "b" + ch(0x2029) + "c"), "a\nb\nc", "the Unicode line and paragraph separators");
    a.eq(cleanText("a" + ch(0) + ch(7) + "\tb" + ch(0x1b) + ch(0x7f)), "a\tb", "control characters go, the tab stays");
    a.eq(cleanText("\n \n  indented\n\n\nkept blank lines   \n\n"), "  indented\n\n\nkept blank lines");
    a.eq(cleanText("<b>x</b> & <img src=x onerror=1>"), "<b>x</b> & <img src=x onerror=1>", "text, not markup: nothing is changed or escaped in storage");
    a.eq(cleanText("   \n\t "), ""); a.eq(cleanText(null), ""); a.eq(cleanText(undefined), "");
    a.eq(cleanText("x".repeat(NOTE_MAX + 5)).length, NOTE_MAX);
    const smile = ch(0xd83d) + ch(0xde00);
    a.eq(cleanText("ab" + smile, 3), "ab", "a surrogate pair is not cut in half"); a.eq(cleanText("ab" + smile, 4), "ab" + smile);
    a.eq(cleanText("ab  cd", 3), "ab", "no space left at the cut");
    a.eq(noteSym(" brk-b "), "BRK-B"); a.eq(noteSym(null), "");
  });

  t.test("item 34: the stored form: upper-case symbols, every entry with its own id, oldest first; junk dropped, later fields kept; idempotent", a => {
    const raw = { aapl: [{ id: "b", ts: 20, text: "two", price: 2, mood: "x" }, null, "junk", { id: "a", ts: 10, text: "one", price: "9" }], AAPL: [{ id: "a", ts: 5, text: "other case" }],
                  MSFT: [], GOOG: "nope", " ": [{ id: "q", ts: 1, text: "no symbol" }], TSLA: [{ text: 5, pin: { t: "x" }, prec: 12, edited: "no" }, { ts: 3, id: "", text: "t", pin: { t: 7, note: 1 }, prec: 4, edited: 9 }] };
    const n = cleanNotes(raw);
    a.eq(Object.keys(n).join(), "AAPL,TSLA", "a symbol without entries, one that is no list and one without a name are left out");
    a.eq(n.AAPL.map(e => e.id + "@" + e.ts).join(), "a~@5,a@10,b@20", "both spellings together, the second \"a\" renamed, oldest first");
    a.eq(n.AAPL[1].price, null, "a price that is no number"); a.eq(n.AAPL[2].mood, "x", "a later version's field");
    a.eq(J(n.TSLA), J([{ text: "", ts: 0, id: "x0-0", price: null }, { ts: 3, id: "x3-1", text: "t", pin: { t: 7, note: 1 }, prec: 4, edited: 9, price: null }]));
    a.eq(J(normalizeDoc({ schema: 2, notes: raw, theses: { aapl: { text: "w" } } }).notes), J(n), "every document that is read"); a.eq(Object.keys(normalizeDoc({ theses: { aapl: { text: "w" } } }).theses).join(), "AAPL");
    a.eq(J(cleanNotes(n)), J(n), "idempotent"); a.eq(J(cleanNotes(clone(raw))), J(n), "the same ids on every reading");
    for(const bad of [null, 5, "x", []]) a.eq(J(cleanNotes(bad)), "{}");
    const proto = cleanNotes(JSON.parse('{"__proto__": [{"id": "a", "ts": 1, "text": "x"}]}'));
    a.eq(Object.getPrototypeOf(proto), Object.prototype, "no key reaches the prototype"); a.eq(Object.keys(proto).join(), "__PROTO__");
    const th = cleanTheses({ aapl: { text: "why", updatedAt: 5 }, MSFT: { text: " ", target: "", exit: "\n" }, KO: { exit: "sell", target: 7, extra: 1 }, X: null, Y: [] });
    a.eq(J(th), J({ AAPL: { text: "why", updatedAt: 5, target: "", exit: "" }, KO: { exit: "sell", target: "", extra: 1, text: "", updatedAt: null } }));
    a.eq(J(cleanTheses(th)), J(th));
    a.eq([noteOrder({ ts: 1, id: "b" }, { ts: 1, id: "a" }), noteOrder({ ts: 1, id: "a" }, { ts: 2, id: "a" }), noteOrder({ ts: 1, id: "a" }, { ts: 1, id: "a" })].join(), "1,-1,0");
    const d = defaultDoc(); a.eq(J([d.notes, d.theses]), "[{},{}]");
  });

  t.test("item 34: an entry's life: written with its price and time, edited (both stay), pinned and unpinned, deleted and put back; newest first", a => {
    const d = defaultDoc();
    const e1 = makeEntry({ text: " first\r\nline ", price: 351.115, prec: 2, now: 1795539527.6, rand: () => 0.5 });
    a.eq(J(e1), J({ id: "n" + (1795539527600).toString(36) + "i00", ts: 1795539527, text: " first\nline", price: 351.115, prec: 2 }));
    a.eq(makeEntry({ text: " \n ", price: 1, now: 1 }), null, "no words, no entry");
    a.eq(J(makeEntry({ text: "x", price: null, prec: 2, now: 1, rand: () => 0 })), J({ id: "nrs000", ts: 1, text: "x", price: null }), "no price known: null, no decimals");
    a.eq(makeEntry({ text: "y".repeat(400), now: 1, max: PIN_MAX }).text.length, 280); a.eq(makeEntry({ text: "x", price: NaN, now: 1 }).price, null);
    a.eq(J(makeEntry({ text: "x", now: 2, pin: { t: 1787184000.9 }, rand: () => 0 }).pin), J({ t: 1787184000 })); a.ok(!("pin" in makeEntry({ text: "x", now: 2, pin: { t: null } })));
    a.ok(putEntry(d, "aapl", e1)); putEntry(d, "AAPL", E("z", 50, "older")); putEntry(d, "AAPL", E("y", 1795539600, "newer"));
    a.eq(d.notes.AAPL.map(e => e.ts).join(), "50,1795539527,1795539600", "stored oldest first"); a.eq(entriesOf(d, "aapl").map(e => e.text.trim().split("\n")[0]).join(), "newer,first,older", "shown newest first");
    a.eq(putEntry(d, "", e1), false); a.eq(entriesOf(d, "MSFT").length, 0); a.eq(entriesOf(null, "AAPL").length, 0);
    const before = clone(findEntry(d, "AAPL", e1.id));
    a.eq(editEntry(d, "AAPL", e1.id, { text: "first\nline  ", now: 1795540000.4 }), true, "the space before it was dropped: changed");
    a.eq(editEntry(d, "AAPL", e1.id, { text: "first\r\nline", now: 1795540000 }), false, "the same words again: nothing written");
    const ed = findEntry(d, "AAPL", e1.id);
    a.eq(J([ed.ts, ed.price, ed.prec, ed.edited]), J([before.ts, before.price, before.prec, 1795540000]), "its time and price stay those it was written with");
    a.eq(editEntry(d, "AAPL", e1.id, { text: "  ", now: 5 }), false, "never emptied by an edit"); a.eq(ed.text, "first\nline");
    a.eq(editEntry(d, "AAPL", e1.id, { pin: { t: 86400.5 }, now: 1795540001 }), true); a.eq(J(ed.pin), J({ t: 86400 })); a.eq(editEntry(d, "AAPL", e1.id, { pin: { t: 86400 }, now: 9 }), false);
    a.eq(editEntry(d, "AAPL", e1.id, { pin: null, now: 1795540002 }), true); a.ok(!("pin" in ed)); a.eq(ed.edited, 1795540002); a.eq(editEntry(d, "AAPL", "nope", { text: "x", now: 1 }), false);
    const gone = removeEntry(d, "aapl", "z");
    a.eq(gone.text, "older"); a.eq(removeEntry(d, "AAPL", "z"), null); putEntry(d, "AAPL", gone); a.eq(d.notes.AAPL[0].id, "z", "back in its place");
    for(const e of [...d.notes.AAPL]) removeEntry(d, "AAPL", e.id);
    a.eq(J(d.notes), "{}", "a symbol's last entry takes its list with it");
  });

  t.test("item 34: the thesis: why, target and exit conditions, its own time; the words on a watchlist row; the journal of every symbol and its search", a => {
    const d = defaultDoc();
    a.eq(THESIS_FIELDS.map(f => f.key).join(), "text,target,exit");
    a.eq(J(thesisOf(d, "AAPL")), J({ updatedAt: null, text: "", target: "", exit: "" })); a.eq(hasThesis(thesisOf(d, "AAPL")), false); a.eq(hasThesis(null), false);
    a.eq(setThesis(d, "aapl", { text: "  ", exit: "" }, 10), false, "nothing written"); a.eq(J(d.theses), "{}");
    a.eq(setThesis(d, "aapl", { text: "Services\r\nmargin " }, 10.9), true);
    a.eq(J(d.theses), J({ AAPL: { text: "Services\nmargin", target: "", exit: "", updatedAt: 10 } }));
    a.eq(setThesis(d, "AAPL", { target: "400", text: "Services\nmargin   " }, 20), true, "one field changed (a space typed at another's end is no change)"); a.eq(thesisOf(d, "AAPL").updatedAt, 20);
    a.eq(setThesis(d, "AAPL", { target: "400" }, 30), false); a.eq(thesisOf(d, "AAPL").updatedAt, 20);
    a.eq(thesisText(thesisOf(d, "AAPL")), "Services\nmargin\nTarget: 400"); a.eq(setThesis(d, "AAPL", { target: "x".repeat(300) }, 31), true); a.eq(d.theses.AAPL.target.length, 200);
    a.eq(noteWords(d, "aapl"), "A thesis"); putEntry(d, "AAPL", E("1", 100, "Bought the dip")); a.eq(noteWords(d, "AAPL"), "A thesis and 1 note");
    a.eq(setThesis(d, "AAPL", { text: "", target: "" }, 40), true); a.eq(J(d.theses), "{}", "emptied: gone"); a.eq(noteWords(d, "AAPL"), "1 note"); putEntry(d, "AAPL", E("2", 300, "Azure is <b>not</b> Apple's")); a.eq(noteWords(d, "AAPL"), "2 notes");
    a.eq(noteWords(d, "KO"), ""); a.eq(noteWords(null, "KO"), "");
    putEntry(d, "MSFT", E("1", 200, "Watching AZURE\ngrowth")); setThesis(d, "KO", { exit: "a cut dividend", text: "azure bottles" }, 50); setThesis(d, "BRK-B", { text: "float" }, 51);
    const names = v => v.entries.map(x => x.sym + x.entry.id).join() + "|" + v.theses.map(x => x.sym).join() + "|" + v.total;
    a.eq(names(journalView(d)), "AAPL2,MSFT1,AAPL1||3", "every symbol's, newest first"); a.eq(names(journalView(d, "   ")), "AAPL2,MSFT1,AAPL1||3");
    a.eq(names(journalView(d, "azure")), "AAPL2,MSFT1|KO|3", "any case, in the text; theses that match beside them");
    a.eq(names(journalView(d, "growth  azure")), "MSFT1||3", "every word, over line breaks, in any order"); a.eq(names(journalView(d, "msft azure")), "MSFT1||3", "the symbol counts too");
    a.eq(names(journalView(d, "<b>")), "AAPL2||3"); a.eq(names(journalView(d, "brk-b")), "|BRK-B|3"); a.eq(names(journalView(d, "cut")), "|KO|3"); a.eq(names(journalView(d, "zzz")), "||3");
    a.eq(names(journalView(null)), "||0"); a.eq(names(journalView({ notes: { A: "x" }, theses: 3 }, "q")), "||0");
    // equal times: one order, whatever the document's
    const s = docWith({ B: [E("1", 5, "b")], A: [E("1", 5, "a")] }); a.eq(journalView(s).entries.map(x => x.sym).join(), "A,B"); a.ok(NOTE_PAGE >= 20);
    const J2 = docWith({ A: [E("1", 5, "a"), E("2", 5, "a2")] }); a.eq(journalView(J2).entries.map(x => x.entry.id).join(), "2,1");
  });

  t.test("item 34: the words of times and bars; the pin a date box stands for; drafts of this device", a => {
    a.eq(whenText(Date.UTC(2026, 10, 24, 16, 5) / 1000), new Date(Date.UTC(2026, 10, 24, 16, 5)).toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(new RegExp(ch(0x202f), "g"), " "));
    a.ok(/^Nov 2[345], 2026(?:,| at) \d{1,2}:\d\d (AM|PM)$/.test(whenText(Date.UTC(2026, 10, 24, 16, 5) / 1000)), "by this computer's clock"); a.eq(whenText(0), "Date unknown"); a.eq(whenText(null), "Date unknown");
    a.eq(pinText(at("2026-08-10")), "Aug 10, 2026", "a daily bar"); a.eq(pinText(at("2026-08-10", 9, 30)), "Aug 10, 2026, 09:30", "an intraday bar"); a.eq(pinText(null), "");
    const T = "2026-11-25";
    a.eq(J(pinFrom("", { t: 5 }, T)), J({ pin: null })); a.eq(J(pinFrom(" 2026-08-10 ", null, T)), J({ pin: { t: at("2026-08-10") } }));
    a.eq(J(pinFrom("2026-08-10", { t: at("2026-08-10", 9, 30) }, T)), J({ pin: { t: at("2026-08-10", 9, 30) } }), "the day was not changed: the bar's time stays");
    a.eq(J(pinFrom("2026-08-11", { t: at("2026-08-10", 9, 30) }, T)), J({ pin: { t: at("2026-08-11") } }));
    a.eq(pinFrom("2026-11-26", null, T).error, "That day has not come yet"); a.eq(J(pinFrom(T, null, T)), J({ pin: { t: at(T) } })); a.eq(J(pinFrom("2026-11-26", { t: at("2026-11-26", 18) }, T)), J({ pin: { t: at("2026-11-26", 18) } }), "a bar of tomorrow's trade date (futures) it already has");
    for(const bad of ["2026-02-30", "x", "26-1-1", "1899-12-31"]) a.eq(pinFrom(bad, null, T).error, "Choose a date", bad);
    a.eq(J(pinItems([E("1", 5, "a"), E("2", 6, "b", { pin: { t: 9 } }), null, E("3", 7, "c", { pin: {} })])), J([{ kind: "note", id: "2", ts: 6, local: 9, text: "b" }])); a.eq(pinItems(undefined).length, 0);
    a.eq(J(cleanDrafts({ aapl: "half", MSFT: "  ", KO: 5, X: "y".repeat(NOTE_MAX + 9) })), J({ AAPL: "half", X: "y".repeat(NOTE_MAX) })); a.eq(J(cleanDrafts(null)), "{}"); a.eq(Object.keys(cleanDrafts(Object.fromEntries(Array.from({ length: 80 }, (_, i) => ["S" + i, "x"])))).length, 50);
    a.ok(DEVICE_KEYS.includes("cd.noteDrafts"), "device-local, never user data");
    a.eq(NOTES_SCOPES.join(), "symbol,journal"); a.eq(PREF_DEFAULTS.notesScope, "symbol"); a.eq(normPrefs({ notesScope: "journal" }).notesScope, "journal"); a.eq(normPrefs({ notesScope: "x" }).notesScope, "symbol"); a.eq(defaultDoc().settings.notesScope, "symbol");
    for(const id of ["notes", "journal", "journalSearch"]) a.ok(EMPTY_STATES[id].action && EMPTY_STATES[id].text.length <= 110, id);
    a.eq(emptyStateModel("journalSearch", { q: "<b>" }).title, "No entries match “<b>”");
  });

  t.test("item 34: two windows: entries written for one symbol in both stay, with no conflict; an entry deleted here and one added there; only one entry changed in both is a conflict", a => {
    a.eq(ENTRY_SECTIONS.join(), "notes");
    const base0 = docWith({ AAPL: [E("1", 10, "one"), E("2", 20, "two")], KO: [E("1", 5, "k")] }, { AAPL: { text: "why" } });
    const units = unitsOf(base0);
    a.eq(Object.keys(units).filter(k => k.startsWith("notes")).map(k => k.split("\n").join("/")).sort().join(), "notes/AAPL/1,notes/AAPL/2,notes/KO/1", "one unit per entry"); a.ok("theses\nAAPL" in units);
    const mine = clone(base0), theirs = clone(base0);
    putEntry(mine, "AAPL", E("3", 30, "written here")); putEntry(theirs, "AAPL", E("4", 25, "written there")); removeEntry(mine, "KO", "1"); editEntry(theirs, "AAPL", "1", { text: "one, edited there", now: 99 });
    setThesis(mine, "AAPL", { target: "400" }, 60); putEntry(theirs, "MSFT", E("9", 7, "new symbol"));
    let r = reconcile({ local: mine, server: theirs, base: units });
    a.eq(r.conflicts.length, 0); a.eq(r.action, "upload");
    a.eq(r.doc.notes.AAPL.map(e => e.id + ":" + e.text).join("; "), "1:one, edited there; 2:two; 4:written there; 3:written here", "in the journal's order");
    a.ok(!("KO" in r.doc.notes), "its last entry deleted here: gone"); a.eq(r.doc.notes.MSFT[0].text, "new symbol"); a.eq(r.doc.theses.AAPL.target, "400");
    const back = reconcile({ local: theirs, server: r.doc, base: unitsOf(theirs) });
    a.eq(back.action, "adopt", "the other window just takes it"); a.ok(sameContent(back.doc, r.doc)); a.eq(contentHash(normalizeDoc(r.doc)), contentHash(r.doc), "the merged form is the stored form");
    // the order does not matter
    const r2 = reconcile({ local: theirs, server: mine, base: units }); a.ok(sameContent(r2.doc, r.doc)); a.eq(r2.conflicts.length, 0);
    // an entry written there earlier (its window was offline) goes into its place, and this window just takes the copy
    const late = clone(base0); putEntry(late, "AAPL", E("0", 15, "between"));
    r = reconcile({ local: clone(base0), server: late, base: units }); a.eq(r.action, "adopt"); a.eq(r.doc.notes.AAPL.map(e => e.id).join(), "1,0,2");
    // deleted there while untouched here: gone; deleted there and edited here: this window's words stay and the other's version is kept as a backup
    const del = clone(base0); removeEntry(del, "AAPL", "2");
    a.eq(reconcile({ local: clone(base0), server: del, base: units }).doc.notes.AAPL.map(e => e.id).join(), "1");
    const ed = clone(base0); editEntry(ed, "AAPL", "2", { text: "edited here", now: 70 });
    r = reconcile({ local: ed, server: del, base: units }); a.eq(r.conflicts.map(x => x.split("\n").join("/")).join(), "notes/AAPL/2"); a.eq(findEntry(r.doc, "AAPL", "2").text, "edited here");
    const ed2 = clone(base0); editEntry(ed2, "AAPL", "2", { text: "edited there", now: 71 });
    r = reconcile({ local: ed, server: ed2, base: units }); a.eq(r.conflicts.length, 1); a.eq(findEntry(r.doc, "AAPL", "2").text, "edited here"); a.eq(findEntry(r.doc, "AAPL", "1").text, "one");
    // a whole journal deleted on both sides; a base of an older build (one unit a symbol) is no trouble
    const none = clone(base0); for(const e of [...none.notes.AAPL]) removeEntry(none, "AAPL", e.id);
    a.eq(J(reconcile({ local: none, server: clone(none), base: units }).doc.notes), J(none.notes));
    const oldBase = { ...units, "notes\nAAPL": "abc" }; a.eq(reconcile({ local: clone(base0), server: theirs, base: oldBase }).conflicts.length, 0);
    // the same id for two symbols is two entries
    const two = docWith({ A: [E("1", 1, "a")], B: [E("1", 2, "b")] }), edA = clone(two); editEntry(edA, "A", "1", { text: "a2", now: 5 });
    r = reconcile({ local: edA, server: two, base: unitsOf(two) }); a.eq(r.doc.notes.A[0].text + r.doc.notes.B[0].text, "a2b");
    // a backup with them: counted, restored as it was; a damaged one is refused
    const c = checkBackup(clone(theirs)); a.ok(c.ok); a.eq(J([c.summary.notes, c.summary.theses]), J([5, 1])); a.ok(sameContent(c.doc, theirs)); a.eq(summaryOf(defaultDoc()).theses, 0);
    a.eq(checkBackup({ ...clone(theirs), notes: { AAPL: "x" } }).error, "The file is damaged: the notes of AAPL should be a list."); a.eq(checkBackup({ ...clone(theirs), notes: [] }).ok, false);
  });

  t.test("item 34 fix round 1: an extended-hours price is kept as one; an intraday pin's time on another clock; the drafts of two windows; a pinned note's whole text on hover", a => {
    // the price with its session; only with a price, only the two sessions
    const mk = x => makeEntry({ text: "x", now: 1, rand: () => 0, ...x });
    a.eq(J(mk({ price: 195, prec: 2, ext: "post" })), J({ id: "nrs000", ts: 1, text: "x", price: 195, prec: 2, ext: "post" })); a.eq(mk({ price: 195, ext: "pre" }).ext, "pre");
    for(const x of [{ price: 195, ext: "regular" }, { price: 195, ext: null }, { price: null, ext: "post" }, { price: 195 }, { price: 195, ext: ["pre"] }]) a.ok(!("ext" in mk(x)), J(x));
    a.eq(J(EXT_WORDS), J({ pre: "pre-market", post: "after hours" }));
    const n = cleanNotes({ A: [E("1", 1, "a", { ext: "post" }), E("2", 2, "b", { ext: "x" }), E("3", 3, "c", { price: null, ext: "pre" }), E("4", 4, "d", { ext: ["pre"] })] }).A;
    a.eq(n.map(e => e.ext ?? "-").join(), "post,-,-,-", "stored form"); const d = docWith({ A: n }); a.eq(d.notes.A[0].ext, "post", "kept in the document");
    editEntry(d, "A", "1", { text: "a2", now: 9 }); a.eq(findEntry(d, "A", "1").ext, "post", "an edit leaves it");
    // the answer of its quote: price, decimals and session together
    const e = mk({ price: 180, prec: 2 });
    a.eq(setEntryPrice(e, { price: 180, ext: null }, 2), false, "the same"); a.eq(setEntryPrice(e, { price: 195, ext: "post" }, 4), true); a.eq(J([e.price, e.prec, e.ext]), J([195, 4, "post"]));
    a.eq(setEntryPrice(e, { price: 195, ext: "post" }, 4), false); a.eq(setEntryPrice(e, { price: 195, ext: null }, 2), true, "the same number, another session"); a.ok(!("ext" in e)); a.eq(setEntryPrice(e, { price: NaN }, 2), false); a.eq(setEntryPrice(null, { price: 1 }, 2), false);
    // the pin's words on the display zone's clock; a day is never converted
    const t = at("2026-11-21", 2, 30);
    a.eq(pinTimed(t), true); a.eq(pinTimed(at("2026-11-21")), false); a.eq(pinTimed(null), false);
    a.eq(pinText(t, t - 8 * 3600), "Nov 20, 2026, 18:30"); a.eq(pinText(t, t), "Nov 21, 2026, 02:30"); a.eq(pinText(t, NaN), "Nov 21, 2026, 02:30"); a.eq(pinText(t, at("2026-11-21")), "Nov 21, 2026, 00:00", "midnight there is a time");
    a.eq(pinText(at("2026-11-21"), at("2026-11-20", 16)), "Nov 21, 2026");
    a.eq(tipLine({ kind: "note", local: t, text: "x" }, { wall: s => s - 8 * 3600 }).sub, "Note · 2026-11-20 18:30"); a.eq(tipLine({ kind: "note", local: t, text: "x" }, { wall: () => at("2026-11-21") }).sub, "Note · 2026-11-21 00:00");
    a.eq(tipLine({ kind: "note", local: at("2026-11-21"), text: "x" }, { wall: s => s - 8 * 3600 }).sub, "Note · 2026-11-21", "a daily bar's date stays"); a.eq(tipLine({ kind: "note", local: t, text: "x" }).sub, "Note · 2026-11-21 02:30");
    // drafts: this window's changes over what is stored now, nothing else touched
    const m = (stored, mine, ...dirty) => J(mergeDrafts(stored, mine, new Set(dirty)));
    a.eq(m({ AAPL: "theirs" }, { MSFT: "mine" }, "MSFT"), J({ MSFT: "mine", AAPL: "theirs" }), "another window's stays");
    a.eq(m({}, { AAPL: "old", MSFT: "mine" }, "MSFT"), J({ MSFT: "mine" }), "one added there is not brought back"); a.eq(m({ AAPL: "x", KO: "k" }, {}, "AAPL"), J({ KO: "k" }), "emptied here");
    a.eq(m({ AAPL: "theirs" }, { AAPL: "mine" }, "AAPL"), J({ AAPL: "mine" })); a.eq(m({ AAPL: "theirs" }, { AAPL: "mine" }), J({ AAPL: "theirs" })); a.eq(m(null, { A: "x" }, "A"), J({ A: "x" })); a.eq(m("junk", {}), "{}");
    const full = Object.fromEntries(Array.from({ length: 50 }, (_, i) => ["S" + i, "d"])), f = mergeDrafts(full, { NEW: "typed now" }, new Set(["NEW"])); a.eq(f.NEW, "typed now", "at the limit the one typed now is kept"); a.eq(Object.keys(f).length, 50);
    // a note pinned on the chart is never cut in its tooltip
    a.ok(NOTE_TIP_CHARS >= PIN_MAX); a.eq(tipLine({ kind: "note", local: 0, text: "p".repeat(PIN_MAX) }).main, "p".repeat(PIN_MAX));
  });

  t.test("item 34 fix round 1 view: the hover text of an intraday pin reads the bar's time as the axis and the crosshair label do, in every display time zone", a => {
    const raf = frames(), f = fakeLwc({ raf }), B = bars(40, { intraday: true }).map(b => ({ ...b, ts: b.time + 5 * 3600 }));       // New York winter: UTC-5
    const m = model({ candles: B, interval: "5m", meta: { symbol: "AAPL", exchangeTimezoneName: "America/New_York", gmtoffset: -18000 } });
    m.ind = { ...m.ind, events: false, earnings: false }; m.timezone = "exchange";
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf, handlers: {} });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    v.setNotes("AAPL", [{ kind: "note", id: "a", ts: 1, local: B[10].time, text: "n" }]); v.notePrimitive().renderer().draw(target(900, 400));
    const b = v.notePrimitive().boxes()[0], sub = () => v.eventHit({ time: B[10].time, point: { x: b.x + 8, y: b.y + 6 } }).lines[0].sub, utc = new Date(B[10].ts * 1000).toISOString();
    a.eq(sub(), "Note · " + new Date(B[10].time * 1000).toISOString().slice(0, 16).replace("T", " "), "Exchange: the bar's own time");
    m.timezone = "utc"; a.eq(sub(), "Note · " + utc.slice(0, 16).replace("T", " "));
    m.timezone = "local"; const l = new Date(B[10].ts * 1000), p = n => String(n).padStart(2, "0"); a.eq(sub(), `Note · ${l.getFullYear()}-${p(l.getMonth() + 1)}-${p(l.getDate())} ${p(l.getHours())}:${p(l.getMinutes())}`);
    v.dispose();
  });

  t.test("item 34: the note marker kind: over the bar, nearest to it, never thinned; its tooltip is the note's text with its bar, newest first, 4 at most", a => {
    a.ok(KIND_ORDER.note > KIND_ORDER.earn && KIND_ORDER.note < KIND_ORDER.news && KIND_ORDER.news < KIND_ORDER.buy); a.eq(KIND_TEXT.note, ""); a.eq(markSide("note"), "above"); a.eq(markShape("note"), "square"); a.eq(markColorKey({ kind: "note", items: [] }), "noteMark");
    a.eq(J(tipLine({ kind: "note", local: at("2026-08-10"), text: "a <b>\nline two" })), J({ main: "a <b>\nline two", sub: "Note · 2026-08-10" }));
    a.eq(tipLine({ kind: "note", local: at("2026-08-10", 9, 30), text: "x" }).sub, "Note · 2026-08-10 09:30", "an intraday bar's time");
    const long = tipLine({ kind: "note", local: 0, text: "y".repeat(400) }).main; a.eq(long.length, NOTE_TIP_CHARS); a.ok(long.endsWith("…"));
    const g = { kind: "note", i: 3, items: Array.from({ length: 6 }, (_, k) => ({ kind: "note", local: 0, ts: 100 + k, text: "n" + k })) };
    const lines = tipLines([g, { kind: "news", i: 3, items: [{ kind: "news", local: 0, ts: 1, title: "headline" }] }]).map(l => l.main);
    a.eq(NOTE_TIP_MAX, 4); a.eq(lines.join(), "n5,n4,n3,n2,+2 more notes in the Notes tab,headline"); a.eq(tipLines([{ ...g, items: g.items.slice(0, 5) }])[4].main, "+1 more note in the Notes tab");
    const gs = groupMarks([{ kind: "news", i: 1 }, { kind: "note", i: 1 }, { kind: "sell", i: 1 }, { kind: "note", i: 1 }, ...Array.from({ length: 70 }, (_, k) => ({ kind: "div", i: k }))]);
    a.eq(gs.filter(x => x.i === 1 && x.kind !== "div").map(x => x.kind + x.items.length).join(), "note2,news1,sell1", "stacked from the bar up"); a.ok(thinned(gs, 4).some(x => x.kind === "note"));
  });

  t.test("item 34: a pinned note on every interval: its bar, the bar that holds its day, its day's first bar; a day without bars, the weekend, after hours; outside the bars it is not drawn", a => {
    const on = (local, bs, intraday, iv, roll) => { const p = placeOnBars(notePlace([{ kind: "note", local }], bs, intraday, iv, roll), bs, intraday, iv); return p.length ? bs[p[0].i].time : null; };
    const D = weekdays("2026-08-03", "2026-11-20").filter(b => b.time !== "2026-09-07");          // Labor Day: no bar
    const W = [...new Set(D.map(b => dateStr(dayToEpoch(b.time) - ((new Date(dayToEpoch(b.time) * 1000).getUTCDay() + 6) % 7) * 86400)))].map(time => ({ time }));
    const M = ["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"].map(time => ({ time }));
    const H = halfHours(["2026-08-10", "2026-08-11", "2026-08-12"]);
    const day = at("2026-08-11"), bar = at("2026-08-11", 10, 30);
    a.eq(on(day, D, false, "1d"), "2026-08-11"); a.eq(on(day, W, false, "1wk"), "2026-08-10"); a.eq(on(day, M, false, "1mo"), "2026-08-01"); a.eq(on(day, H, true, "30m"), at("2026-08-11", 9, 30), "a daily pin: its day's first bar");
    a.eq(on(bar, H, true, "30m"), bar); a.eq(on(bar, D, false, "1d"), "2026-08-11"); a.eq(on(bar + 900, H, true, "30m"), bar, "a finer interval's pin: the bar that holds it"); a.eq(on(bar, W, false, "1wk"), "2026-08-10"); a.eq(on(bar, M, false, "1mo"), "2026-08-01");
    // pinned on the W bar of Labor Day's week (its Monday has no bar) and on the M bar of November (the 1st is a Sunday): the next bar, not the week or month before
    a.eq(on(at("2026-09-07"), W, false, "1wk"), "2026-09-07"); a.eq(on(at("2026-09-07"), D, false, "1d"), "2026-09-08"); a.eq(on(at("2026-11-01"), D, false, "1d"), "2026-11-02"); a.eq(on(at("2026-11-01"), M, false, "1mo"), "2026-11-01");
    const L = halfHours(["2026-09-04", "2026-09-08"]); a.eq(on(at("2026-09-07"), L, true, "30m"), at("2026-09-08", 9, 30));
    // after the last bar: that bar for 4 days (a Saturday typed in; an after-hours bar's while extended hours are off), then not drawn
    a.eq(on(at("2026-11-21"), D, false, "1d"), "2026-11-20"); a.eq(on(at("2026-11-24"), D, false, "1d"), "2026-11-20"); a.eq(on(at("2026-11-25"), D, false, "1d"), null);
    a.eq(on(at("2026-08-12", 17), H, true, "30m"), at("2026-08-12", 15, 30)); a.eq(on(at("2026-08-11", 17), H, true, "30m"), at("2026-08-11", 15, 30), "its own day's last bar, not the next day's first"); a.eq(on(at("2026-08-15"), H, true, "30m"), at("2026-08-12", 15, 30));
    a.eq(on(at("2026-08-02"), D, false, "1d"), null, "before the first bar"); a.eq(on(at("2026-08-09"), H, true, "30m"), null); a.eq(on(at("2026-07-31"), M, false, "1mo"), null); a.eq(on(at("2026-08-10", 4), H, true, "30m"), at("2026-08-10", 9, 30), "before the first bar of its own day");
    // futures: a Sunday-evening bar's pin belongs to Monday's trade date
    a.eq(on(at("2026-08-16", 18), W, false, "1wk", true), "2026-08-17"); a.eq(on(at("2026-08-16", 18), W, false, "1wk", false), "2026-08-10");
    a.eq(notePlace([{ local: null }, null], D, false, "1d").length, 0); a.eq(notePlace([{ local: day }], [], false, "1d").length, 0); a.eq(notePlace(null, D, false, "1d").length, 0);
    const x = { kind: "note", local: at("2026-09-07"), text: "t", id: "1" }; a.eq(J(notePlace([x], D, false, "1d")), J([{ ...x, place: at("2026-09-08") }]), "its own bar's time stays (the tooltip's)"); a.ok(!("place" in x));
  });

  t.test("item 34 view: the bubbles: a transparent marker keeps their room over the bar, on their own symbol's bars only; kept through a type swap, a theme and new bars; the hover and click hit tests", a => {
    const raf = frames(), f = fakeLwc({ raf }), D = bars(60), m = model({ candles: D, meta: { symbol: "AAPL", chartPreviousClose: 99, exchangeTimezoneName: "UTC", gmtoffset: 0 } });
    m.ind = { ...m.ind, events: true, earnings: false, news: true };
    let told = 0;
    const v = createChartView({ hosts: { main: { id: "main" }, rsi: { id: "rsi", hidden: true }, macd: { id: "macd", hidden: true } }, model: m, lwc: f.lwc, raf, handlers: { marksChanged: () => told++ } });
    v.setData({ prec: 2, range: "fit" }); raf.flush();
    const main = () => f.charts[0].series[0], vol = () => f.charts[0].series.find(s => s.kind === "Histogram"), prim = v.notePrimitive();
    a.ok(vol().primitives.includes(prim), "on the volume series: over the candles, in the image"); const idle = vol().primitiveUpdates;
    v.setNotes("AAPL", null); a.eq(vol().primitiveUpdates, idle, "no notes: nothing asked of the library"); a.eq(main().markers?.length || 0, 0);
    const day = i => D[i].time, item = (i, id, text, ts = i) => ({ kind: "note", id, ts, local: at(day(i)), text });
    v.setNotes("aapl", [item(10, "a", "first"), item(40, "b", "second", 400), item(40, "c", "third", 300)]);
    const ms = main().markers; a.eq(ms.map(x => x.time).join(), [day(10), day(40)].join(), "one per bar");
    a.eq(J([ms[0].position, ms[0].color, ms[0].shape, ms[0].text, ms[0].id]), J(["aboveBar", "rgba(0,0,0,0)", "square", "", "ev:note:" + day(10)])); a.ok(ms[0].size > 1 && vol().primitiveUpdates > idle);
    a.eq(J(v.markInfo().notes), J([{ time: day(10), n: 1 }, { time: day(40), n: 2 }])); a.eq(v.markInfo().notesSym, "AAPL");
    // the primitive: the fake places bar l at l * 10 px and a price at its own number
    const tg = target(900, 400); prim.renderer().draw(tg);
    a.eq(tg.calls.paths.length, 2); a.eq(tg.calls.paths[0].color, pal("dark").noteMark); a.eq(tg.calls.saved, 0, "the context is given back as it was");
    const B = prim.boxes(), hi = D[10].high;
    a.eq(J(B[0]), J({ i: 10, x: 100 - 8, y: Math.round(hi) - 4 - 4 - 12, w: 17, h: 16 }), "over its bar's high, its tail pointing at it"); a.eq(NOTE_BUBBLE.w + NOTE_BUBBLE.h + NOTE_BUBBLE.tail + NOTE_BUBBLE.gap, 17 + 12 + 4 + 4);
    a.ok(tg.calls.paths[0].pts.some(p => p[0] === 100 && p[1] === B[0].y + 16), "the tail's tip over the bar"); a.eq(tg.calls.rects.length, 2, "two lines of text in the first"); a.eq(tg.calls.text.join(), "2", "the count in the second");
    // hover: anywhere on the bubble, whichever bar the crosshair snapped to; click: the notes' ids, newest first
    const mid = b => ({ x: b.x + 8, y: b.y + 6 });
    const hit = v.eventHit({ time: day(11), point: mid(B[0]) }); a.eq(hit.lines[0].main, "first"); a.eq(hit.note, true);
    const two = v.eventHit({ time: day(40), point: mid(B[1]) }); a.eq(two.lines.map(l => l.main).join(), "second,third"); a.eq(J(v.notesAt(mid(B[1]).x, mid(B[1]).y, 2)), J(["b", "c"])); a.eq(J(v.notesAt(B[0].x - 2, B[0].y + 3, 2)), J(["a"])); a.eq(v.notesAt(B[0].x - 3, B[0].y + 3, 2), null);
    a.eq(v.notesAt(B[0].x - 10, B[0].y + 3, 12)[0], "a", "a finger's wider reach"); a.eq(v.notesAt(500, 5, 2), null);
    a.eq(v.eventHit({ time: day(10), point: { x: 100, y: D[10].low + 20 } }), null, "under the bar: nothing"); const col = v.eventHit({ time: day(10), point: { x: 100, y: 20 } }); a.eq(col.lines[0].main, "first", "over its bar, as the other markers over a bar"); a.ok(!col.note);
    // a text that changed: no new markers, the resting tooltip is told; the same bars with one note less: the bubble is drawn again
    const sets = J(main().markers), t0 = told; v.setNotes("AAPL", [item(10, "a", "changed"), item(40, "b", "second", 400)]);
    a.eq(J(main().markers), sets); a.ok(told > t0); const tg2 = target(900, 400); prim.renderer().draw(tg2); a.eq(tg2.calls.text.length, 0, "one note there now"); a.eq(v.eventHit({ time: day(10), point: mid(B[0]) }).lines[0].main, "changed");
    // with a headline on the bar: the note is nearest to it
    v.setNews("AAPL", [{ kind: "news", ts: at(day(10), 12), title: "headline", publisher: "", uuid: "u" }]);
    a.eq(main().markers.filter(x => x.time === day(10)).map(x => x.id.split(":")[1]).join(), "note,news"); a.eq(v.eventHit({ time: day(10), point: mid(B[0]) }).lines.map(l => l.main).join(), "changed,headline"); v.setNews("AAPL", null);
    // off the pane: not drawn, not hit (its bar past the right edge, or its price below the view)
    const low = target(900, 60); prim.renderer().draw(low); a.eq(low.calls.paths.length + prim.boxes().length, 0);
    const small = target(60, 400); prim.renderer().draw(small); a.eq(small.calls.paths.length, 0); a.eq(prim.boxes().length, 0); a.eq(v.notesAt(mid(B[0]).x, mid(B[0]).y, 2), null);
    // a type swap moves the primitive with the volume series; a line chart's bubble sits over the close
    m.type = "line"; v.setType("line"); raf.flush(); a.eq(vol().primitives.filter(p => p === prim).length, 1); a.ok(!f.charts[0].removedWithPrimitive); a.eq(f.charts[0].series.find(s => s.kind === "Line").markers.length, 2);
    const tl = target(900, 400); prim.renderer().draw(tl); a.eq(prim.boxes()[0].y, Math.round(D[10].close) - 20);
    m.theme = "light"; v.applyTheme(); const tt = target(900, 400); prim.renderer().draw(tt); a.eq(tt.calls.paths[0].color, pal("light").noteMark, "the theme's colour at the next draw");
    // another symbol's bars: not drawn, kept; back: drawn again
    m.meta = { ...m.meta, symbol: "MSFT" }; v.setData({ prec: 2, range: "fit" }); raf.flush(); a.eq(v.markInfo().notes.length, 0); const tn = target(900, 400); prim.renderer().draw(tn); a.eq(tn.calls.paths.length + prim.boxes().length, 0);
    m.meta = { ...m.meta, symbol: "AAPL" }; v.setData({ prec: 2, range: "fit" }); raf.flush(); a.eq(v.markInfo().notes.length, 2);
    v.setNotes("AAPL", []); a.eq(v.markInfo().notes.length, 0); a.eq(prim.boxes().length, 0); a.eq(f.charts[0].series.find(s => s.kind === "Line").markers.length, 0);
    v.dispose(); a.ok(!vol() || !vol().primitives.includes(prim), "detached with the view");
    // the primitive alone: nothing without a chart or marks
    const bare = createNotePrimitive(() => ({ marks: [], yOf: () => 1, t: {} })); const tb = target(10, 10); bare.renderer().draw(tb); a.eq(tb.calls.paths.length, 0);
  });

  t.test("item 37 part 2: a pinned note's bubble hidden from the Drawings tab: its pin keeps its day, the chart leaves it out, the list keeps it; moved while hidden it stays hidden", a => {
    const d = { notes: { AAA: [{ id: "a", ts: 5, text: "x", price: null, pin: { t: 86400 * 3 } }, { id: "b", ts: 6, text: "y", price: null }] } };
    a.eq(JSON.stringify(pinnedEntries(d.notes.AAA)), JSON.stringify([{ id: "a", t: 86400 * 3, text: "x", hidden: false }]), "only the pinned ones");
    a.ok(setPinHidden(d, "aaa", "a", true)); a.eq(d.notes.AAA[0].pin.hidden, true); a.eq(d.notes.AAA[0].pin.t, 86400 * 3, "its day kept");
    a.eq(setPinHidden(d, "AAA", "a", true), false, "hidden already: nothing changed"); a.eq(setPinHidden(d, "AAA", "b", true), false, "not pinned: nothing");
    a.eq(pinItems(d.notes.AAA).length, 0, "the chart leaves it out"); a.eq(pinnedEntries(d.notes.AAA)[0].hidden, true, "the list keeps it");
    a.ok(editEntry(d, "AAA", "a", { pin: { t: 86400 * 5 }, now: 9 })); a.eq(JSON.stringify(d.notes.AAA[0].pin), JSON.stringify({ t: 86400 * 5, hidden: true }), "moved: still hidden");
    a.ok(setPinHidden(d, "AAA", "a", false)); a.eq(JSON.stringify(d.notes.AAA[0].pin), JSON.stringify({ t: 86400 * 5 }), "shown again: the flag gone");
    a.eq(pinItems(d.notes.AAA).length, 1);
    a.eq(JSON.stringify(cleanNotes({ AAA: [{ id: "a", ts: 1, text: "x", pin: { t: 7, hidden: true } }] }).AAA[0].pin), JSON.stringify({ t: 7, hidden: true }), "kept by the document's cleaning");
  });
}
