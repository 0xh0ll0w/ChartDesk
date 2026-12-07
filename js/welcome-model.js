/* ---------------- item 52: the first-run welcome and the guest edition (pure) ----------------
   The edition comes from /api/health ("owner" | "guest"; the guest build writes edition.txt).
   The welcome's own state is one setting of the saved document, settings.welcome:
     absent     never shown (an owner's existing data: it stays closed unless asked for)
     "pending"  a start with no saved data marked it: it opens at every start until closed
     "done"     closed once (any step's close, or Done): it opens again only from Settings > About
   A guest edition shows it at every start until it is closed, whatever its data. */
export const WELCOME_SETTING = "welcome";
export const WELCOME_STATES = ["pending", "done"];

/** The guest edition's default watchlist: the generic seed list (index ETFs, the largest US stocks,
    the two largest coins). The owner's edition keeps state.js DEFAULT_WATCH, whose futures, FX and
    rates are the owner's own instruments. */
export const GUEST_WATCH = Object.freeze(["SPY", "QQQ", "DIA", "IWM", "AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "TSLA",
                                          "BTC-USD", "ETH-USD"]);

export const isGuest = info => !!info && typeof info === "object" && info.edition === "guest";

/** The stored state of the welcome (anything else reads as absent). */
export function welcomeState(doc){
  const v = doc && doc.settings && typeof doc.settings === "object" ? doc.settings[WELCOME_SETTING] : undefined;
  return WELCOME_STATES.includes(v) ? v : null;
}

/** Does the welcome open by itself at this start? `fresh`: the start found no saved data anywhere. */
export function welcomeDue({ state = null, fresh = false, guest = false } = {}){
  if(state === "done") return false;
  return state === "pending" || !!fresh || !!guest;
}

/** A start with no saved data: what the document gets before the app reads it (mutates `doc`).
    Marks the welcome pending, and a guest's untouched default list becomes the generic seed list.
    -> the setting keys changed ([] when nothing was). */
export function prepareFreshDoc(doc, { fresh = false, guest = false, defaultWatch = null } = {}){
  if(!doc || typeof doc !== "object" || !fresh) return [];
  const out = [];
  if(!doc.settings || typeof doc.settings !== "object") doc.settings = {};
  if(welcomeState(doc) == null){ doc.settings[WELCOME_SETTING] = "pending"; out.push(WELCOME_SETTING); }
  const lists = Array.isArray(doc.watchlists) ? doc.watchlists : [];
  const sec = lists.length === 1 && Array.isArray(lists[0].sections) && lists[0].sections.length === 1 ? lists[0].sections[0] : null;
  const untouched = sec && Array.isArray(sec.symbols) && Array.isArray(defaultWatch)
    && sec.symbols.length === defaultWatch.length && sec.symbols.every((s, i) => s === defaultWatch[i]);
  if(guest && untouched){ sec.symbols = [...GUEST_WATCH]; out.push("watchlists"); }
  return out;
}

/** The three steps (plan 52): what ChartDesk is and where its data comes from; optional keys
    ("Skip, I'll do this later" is the primary button); the desktop app (item 53). */
export const WELCOME_STEPS = Object.freeze([
  { id: "about", title: "Welcome to ChartDesk",
    lines: ["ChartDesk is a charting app that runs on this computer: charts with indicators and drawings, watchlists, alerts, a portfolio and notes.",
            "Market data comes from Yahoo Finance's free, unofficial feed: some exchanges are delayed, and the feed can change or stop without notice. A crypto pair's trades on the chart come from Coinbase's public feed.",
            "Your watchlists, drawings, alerts and notes are saved in a data folder on this computer, not online.",
            "ChartDesk is not financial advice and is not affiliated with Yahoo, Coinbase or TradingView."],
    primary: "Next", secondary: null },
  { id: "keys", title: "Optional keys",
    lines: ["ChartDesk works without any keys. Keys you add stay in a file on this computer and are only sent to the service they belong to.",
            "A Telegram bot lets alerts reach your phone; a FRED key is optional for the macro panel. You can add them any time in Settings > Keys & connections."],
    primary: "Skip, I'll do this later", secondary: "Back" },
  { id: "desktop", title: "Get the desktop app",
    lines: ["ChartDesk can open in its own window like any other app, and starts its local server by itself."],
    primary: "Done", secondary: "Back" },
]);

/** The step after `i` in direction `dir` (+1 / -1), or null past either end. */
export function stepAfter(i, dir){
  const n = i + (dir < 0 ? -1 : 1);
  return n >= 0 && n < WELCOME_STEPS.length ? n : null;
}
