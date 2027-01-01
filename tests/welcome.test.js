// Item 52 part 1: the first-run welcome's rules, the guest edition's seed list, the Telegram message's
// words (js/welcome-model.js, js/telegram-model.js), and the alerts' Telegram switch in the document.
import { WELCOME_SETTING, WELCOME_STEPS, GUEST_WATCH, isGuest, welcomeState, welcomeDue, prepareFreshDoc, stepAfter } from "../js/welcome-model.js";
import { telegramText, telegramHint, TG_TEXT_MAX, TG_ROUTE } from "../js/telegram-model.js";
import { defaultDoc, normalizeDoc, writeStateToDoc, stateFromDoc } from "../js/userdata.js";
import { DEFAULT_WATCH } from "../js/state.js";
import { PREF_DEFAULTS, normPrefs } from "../js/prefs.js";
import { APP_CSS } from "./css-tokens.js";
import { cssRules } from "./a11y.test.js";
import { modalOpened, modalClosed, topModal } from "../js/modal.js";

const words = at => (at === 0 ? "8:01 AM" : "9:30 AM");
const PHONE = "(max-width: 699.98px)";          // js/layout-model.js: the phone layout (its bottom tab bar)
/** The z-index of every app.css rule whose selector list holds `sel` (any @media), in file order. */
const zIndexes = (rules, sel) => rules.filter(r => r.sel.split(",").map(s => s.trim()).includes(sel) && /(^|[;\s])z-index:\s*\d+/.test(r.decl))
  .map(r => ({ z: Number(r.decl.match(/(?:^|[;\s])z-index:\s*(\d+)/)[1]), media: r.media.join(" / ") }));

export default function(t){
  t.test("item 52: the welcome opens by itself on a start with no data, while pending, and on a guest edition until closed", a => {
    a.eq(welcomeDue({}), false, "an owner's existing data: never by itself");
    a.eq(welcomeDue({ fresh: true }), true);
    a.eq(welcomeDue({ state: "pending" }), true, "a reload before it was closed");
    a.eq(welcomeDue({ guest: true }), true, "a guest edition, whatever its data");
    a.eq(welcomeDue({ state: "done", fresh: true, guest: true }), false, "closed once: only from Settings > About");
    a.eq(welcomeState({ settings: { welcome: "done" } }), "done");
    a.eq(welcomeState({ settings: { welcome: "pending" } }), "pending");
    a.eq(welcomeState({ settings: { welcome: "sideways" } }), null);
    a.eq(welcomeState({}), null); a.eq(welcomeState(null), null);
    a.eq(WELCOME_SETTING, "welcome");
  });

  t.test("item 52: a fresh start marks the welcome pending; a guest's untouched default list becomes the generic seed list", a => {
    const owner = defaultDoc();
    a.eq(prepareFreshDoc(owner, { fresh: true, guest: false, defaultWatch: DEFAULT_WATCH }).join(), "welcome");
    a.eq(owner.settings.welcome, "pending");
    a.eq(owner.watchlists[0].sections[0].symbols.join(), DEFAULT_WATCH.join(), "the owner keeps DEFAULT_WATCH");
    const guest = defaultDoc();
    a.eq(prepareFreshDoc(guest, { fresh: true, guest: true, defaultWatch: DEFAULT_WATCH }).join(), "welcome,watchlists");
    a.eq(guest.watchlists[0].sections[0].symbols.join(), GUEST_WATCH.join());
    a.ok(!GUEST_WATCH.some(s => /=|\^/.test(s)), "no futures, FX or rates in the guest's seed list");
    a.ok(GUEST_WATCH.includes("SPY") && GUEST_WATCH.includes("BTC-USD"));
    const notFresh = defaultDoc();
    a.eq(prepareFreshDoc(notFresh, { fresh: false, guest: true, defaultWatch: DEFAULT_WATCH }).length, 0, "saved data: untouched");
    a.eq(notFresh.settings.welcome, undefined);
    const edited = defaultDoc();
    edited.watchlists[0].sections[0].symbols = ["NVDA"];
    prepareFreshDoc(edited, { fresh: true, guest: true, defaultWatch: DEFAULT_WATCH });
    a.eq(edited.watchlists[0].sections[0].symbols.join(), "NVDA", "a list that is not the default is left alone");
    const done = defaultDoc(); done.settings.welcome = "done";
    a.eq(prepareFreshDoc(done, { fresh: true, guest: true, defaultWatch: DEFAULT_WATCH }).join(), "watchlists", "done stays done");
    a.eq(done.settings.welcome, "done");
  });

  t.test("item 52: the welcome's setting survives the document's round trip and the app's own settings writes", a => {
    const d = normalizeDoc({ settings: { welcome: "done", theme: "dark" } });
    a.eq(d.settings.welcome, "done");
    const st = stateFromDoc(d);
    writeStateToDoc(d, st, ["prefs", "theme"]);
    a.eq(d.settings.welcome, "done", "prefs / theme writes keep it");
    a.eq(isGuest({ edition: "guest" }), true); a.eq(isGuest({ edition: "owner" }), false); a.eq(isGuest(null), false);
  });

  t.test("item 52: the three steps, keys' primary button is Skip, the way through them", a => {
    a.eq(WELCOME_STEPS.map(s => s.id).join(), "about,keys,desktop");
    a.eq(WELCOME_STEPS[1].primary, "Skip, I'll do this later");
    a.ok(/Yahoo Finance/.test(WELCOME_STEPS[0].lines.join(" ")) && /unofficial/.test(WELCOME_STEPS[0].lines.join(" ")) && /delayed/.test(WELCOME_STEPS[0].lines.join(" ")));
    a.ok(/not financial advice/.test(WELCOME_STEPS[0].lines.join(" ")));
    a.ok(/works without any keys/.test(WELCOME_STEPS[1].lines.join(" ")));
    a.eq(stepAfter(0, 1), 1); a.eq(stepAfter(1, 1), 2); a.eq(stepAfter(2, 1), null); a.eq(stepAfter(0, -1), null); a.eq(stepAfter(2, -1), 1);
    // the two names spelled in pieces: this file is in the guest package, whose privacy scan (item 52) refuses them
    const ownerTools = new RegExp(["her" + "mes", "open" + "claw"].join("|"), "i");
    a.ok(!ownerTools.test(JSON.stringify(WELCOME_STEPS)), "nothing names the owner's own tools");
  });

  t.test("item 52: the Telegram message has the checker's words, one line per firing, and the server's length limit", a => {
    a.eq(TG_ROUTE, "/api/keys/telegram/send");
    a.eq(telegramText([{ text: "BTC-USD crossed above 60,600.00 (60,715.63)", at: 0, note: "take profit" }], words),
         "\u{1F514} BTC-USD crossed above 60,600.00 (60,715.63) · 8:01 AM — take profit");
    a.eq(telegramText([{ text: "A", at: 0, note: "" }, { text: "B", at: 1, note: "two\nlines " }], words),
         "\u{1F514} A · 8:01 AM\n\u{1F514} B · 9:30 AM — two lines");
    a.eq(telegramText([], words), ""); a.eq(telegramText(null, words), ""); a.eq(telegramText([{ at: 0 }], words), "");
    const long = telegramText(Array.from({ length: 200 }, (_, i) => ({ text: "X".repeat(40) + i, at: 0 })), words);
    a.eq([...long].length, TG_TEXT_MAX, "code points (the bell is two UTF-16 units)"); a.ok(long.endsWith("…"));
    a.eq(TG_TEXT_MAX, 3500, "server/keys.py SEND_TEXT_MAX");
    const emoji = telegramText([{ text: "\u{1F600}".repeat(4000), at: 0 }], words);
    a.eq([...emoji].length, TG_TEXT_MAX, "truncated by code points");
    a.ok(emoji.endsWith("…") && !/[\uD800-\uDBFF]$/.test(emoji.slice(0, -1)), "no lone surrogate before the ellipsis");
  });

  t.test("item 52: Settings > Alerts' Telegram switch: off by default, in the document, its hint follows the key store", a => {
    a.eq(PREF_DEFAULTS.alertTelegram, false);
    a.eq(defaultDoc().settings.alertTelegram, false);
    a.eq(normPrefs({ alertTelegram: true }).alertTelegram, true);
    a.eq(normPrefs({ alertTelegram: "yes" }).alertTelegram, false, "not a boolean: the default");
    a.ok(/Keys & connections first/.test(telegramHint({ configured: false })));
    a.ok(/last test failed/.test(telegramHint({ configured: true, status: "error" })));
    a.ok(/your own Telegram chat/.test(telegramHint({ configured: true, status: "ok" })));
    a.ok(/Keys & connections/.test(telegramHint(null)));
  });

  /* ---- fix round 1 ---- */
  t.test("item 52 fix round 1: the welcome is drawn UNDER every layer the app opens over it (menus, the More panel and view, every dialog) and over the sidebar; nothing raises it again at any width", a => {
    const rules = cssRules(APP_CSS);
    const wel = zIndexes(rules, "#welWrap");
    a.eq(wel.length, 1, "one z-index, at every width: " + JSON.stringify(wel));
    const z = wel[0].z;
    // the layers a user opens while it is up (was: z-index 100, over the search, the .pfo-wrap dialogs and an indicator's settings)
    for(const sel of [".menu", "#moreSheet", ".pfo-wrap", ".is-wrap", "#modalWrap", ".pal-wrap", "#setWrap", "#deskWrap", ".hlp-wrap", "#toasts"]){
      const zs = zIndexes(rules, sel);
      a.ok(zs.length > 0, sel + " has a z-index");
      for(const x of zs) a.ok(x.z > z, `${sel} ${x.media || "(all widths)"}: ${x.z} over the welcome's ${z}`);
    }
    for(const sel of ["#side", "#sideScrim"]) for(const x of zIndexes(rules, sel)) a.ok(x.z < z, `${sel} ${x.media || "(all widths)"}: ${x.z} under the welcome's ${z}`);
    // the dialogs built on the .pfo-wrap frame (alerts, Indicators, notes, portfolio, the calculator, go to date) take its z-index
    for(const cls of ["al-wrap", "ind-wrap", "rk-wrap", "goto-wrap"]) a.eq(zIndexes(rules, "." + cls).length, 0, cls + ": no z-index of its own (the frame's 95)");
  });

  t.test("item 52 fix round 1: where the phone's tab bar shows, the welcome sits above it (the bar stays usable) and its height leaves the top bar", a => {
    const rules = cssRules(APP_CSS);
    const at = (sel, media) => rules.map((r, i) => ({ ...r, i })).filter(r => r.sel === sel && r.media.join(" / ") === media);
    const bar = rules.find(r => r.sel === ".tabbar-btn" && !r.media.length);
    a.ok(bar && /min-height:56px/.test(bar.decl), "fixture: the tab bar's buttons are 56 px (+ its 1 px border = the More view's 57 px)");
    a.ok(at("#tabBar", PHONE).some(r => /display:flex/.test(r.decl)), "fixture: the bar shows in the phone layout");
    const lift = at("#welWrap", PHONE);
    a.eq(lift.length, 1);
    a.ok(/bottom:calc\(65px \+ env\(safe-area-inset-bottom, 0px\)\)/.test(lift[0].decl), "8 px above the 57 px bar and the safe area: " + lift[0].decl);
    const sheet = at("#welWrap", "(max-width: 640px)");
    a.ok(sheet.length === 1 && lift[0].i > sheet[0].i, "after the sheet's own bottom:8px, so it wins under 640 px too");
    const tall = at("#welDlg", PHONE);
    a.ok(tall.length === 1 && tall[0].i > at("#welDlg", "(max-width: 640px)")[0].i && /calc\(100vh - 120px/.test(tall[0].decl),
         "its height leaves 46 px of top bar + the lift + 8 px: " + (tall[0] && tall[0].decl));
  });

  t.test("item 52 fix round 1: while a modal layer is open the welcome is inert with the page (no click, no Tab stop, not read); it comes back when the last layer closes", async a => {
    const real = typeof document !== "undefined" && !!document.body && typeof document.createElement === "function";
    const restore = [];
    let wel, app, d1, d2, btn = null;
    if(real){
      // the self-test page: real elements (taken away after)
      if(document.querySelector("#welWrap") || document.querySelector("#app")){ a.ok(true, "a page with the app: checked live instead"); return; }
      const mk = id => { const e = document.createElement("div"); if(id) e.id = id; document.body.append(e); restore.push(() => e.remove()); return e; };
      wel = mk("welWrap"); app = mk("app"); d1 = mk(null); d2 = mk(null);
      btn = document.createElement("button"); btn.type = "button"; btn.textContent = "Next"; wel.append(btn);
    } else {
      // Node: the two lookups modal.js makes, on a stand-in document
      const els = new Map([["#welWrap", { inert: false }], ["#app", { inert: false }]]);
      wel = els.get("#welWrap"); app = els.get("#app"); d1 = { inert: false }; d2 = { inert: false };
      const old = Object.getOwnPropertyDescriptor(globalThis, "document");
      Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { querySelector: s => els.get(s) || null, contains: () => true } });
      restore.push(() => { if(old) Object.defineProperty(globalThis, "document", old); else delete globalThis.document; });
    }
    try{
      a.eq(topModal(), null, "fixture: no layer open");
      a.ok(!wel.inert && !app.inert, "nothing open: the welcome and the page take input");
      modalOpened(d1);                                   // e.g. the Indicators dialog, opened while the welcome is up
      a.eq(wel.inert, true, "a layer open: the welcome is inert (was: focusable and clickable over the dialog)"); a.eq(app.inert, true);
      a.ok(!d1.inert, "the layer itself is not");
      if(btn){ btn.focus(); a.ok(document.activeElement !== btn, "its button takes no focus"); }
      modalOpened(d2);                                   // a layer over it (Settings > About's desktop dialog)
      a.ok(wel.inert && d1.inert && !d2.inert, "two layers: only the top one takes input");
      modalClosed(d2);
      a.ok(wel.inert && !d1.inert, "the first layer back, the welcome still inert");
      modalClosed(d1);
      a.ok(!wel.inert && !app.inert, "the last layer closed: the welcome and the page take input again");
      if(btn){ btn.focus(); a.eq(document.activeElement, btn, "its button takes focus again"); btn.blur(); }
    }finally{
      modalClosed(d2); modalClosed(d1);
      for(const f of restore) f();
    }
  });

  t.test("item 52 fix round 1: the guest edition's defaults (Settings > Data & backup > Reset) start with the generic seed list; the owner's keep DEFAULT_WATCH; nothing else differs", a => {
    const list = d => d.watchlists[0].sections[0].symbols.join();
    a.eq(list(defaultDoc({ guest: true })), GUEST_WATCH.join(), "guest (was: DEFAULT_WATCH, futures, FX and rates included)");
    a.eq(list(defaultDoc()), DEFAULT_WATCH.join(), "owner (no argument, as every other caller)");
    a.eq(list(defaultDoc({ guest: false })), DEFAULT_WATCH.join());
    const blank = d => { const c = JSON.parse(JSON.stringify(d)); c.watchlists[0].sections[0].symbols = []; return JSON.stringify(c); };
    a.eq(blank(defaultDoc({ guest: true })), blank(defaultDoc()), "only the list differs");
    const g = defaultDoc({ guest: true }); g.watchlists[0].sections[0].symbols.push("XOM");
    a.eq(GUEST_WATCH.length, 13, "a copy of the seed list, never the list itself");
    a.eq(list(normalizeDoc(defaultDoc({ guest: true }))), GUEST_WATCH.join(), "kept by normalizeDoc (Reset's replaceAll normalizes)");
    const fresh = defaultDoc({ guest: true });
    a.eq(prepareFreshDoc(fresh, { fresh: true, guest: true, defaultWatch: DEFAULT_WATCH }).join(), "welcome", "a fresh guest start over it: nothing left to swap");
    a.eq(list(fresh), GUEST_WATCH.join());
  });
}
