// Final audit, part STOP: "Stop ChartDesk" (js/stop-model.js): the question's words and the start-again words per
// platform and edition (the server's own platform first), the guidance shown AT ONCE after the server's answer, and
// the other windows told on the channel. Runs in Node and in the browser (fakes only; no globals replaced).
// The owner's Windows / Linux words are load-model.js SERVER_DOWN's, which the guest package's build rewrites, so
// they are compared with SERVER_DOWN, never with a literal launcher name (this file ships in the guest package).
import { START_WORDS, startWords, startAgainHtml, stopPlatform, stopEdition, stopQuestion, stoppedPage, stopRefusal,
         createStopFlow, STOP_ROUTE, STOP_CHANNEL, STOP_LABEL, STOP_COMMAND, FLUSH_WAIT_MS, PLATFORMS } from "../js/stop-model.js";
import { SERVER_DOWN } from "../js/load-model.js";

const UA = {
  windows: { ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36 Edg/157.0.0.0" },
  mac: { ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36" },
  linux: { ua: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36" },
};
const plain = html => html.replace(/<[^>]+>/g, "");
// the guest build's rewrites (tools/build_guest.py TRANSFORMS): a no-op inside the guest package, whose
// SERVER_DOWN already says them
const guestOf = html => html.replace("double-click <code>launch\\ChartDesk.vbs</code>", "double-click <code>Start ChartDesk (Windows).vbs</code>")
  .replace("run <code>python3 launch/launch.py</code> there", "run <code>sh start.sh</code> there");

/** Fakes for the flow: a log of what happened in order, a save and a stop that answer when told to. */
function world({ info = null, health = null, post = { status: 200, data: { ok: true, stopping: true, platform: "windows", edition: "owner" } },
                 dirty = false, checker = false, nav = UA.windows, flushHangs = false, bus = null } = {}){
  const log = [], views = [];
  let isDirty = dirty, waitFire = null;
  const w = {
    log, views, sent: [],
    setDirty: v => { isDirty = v; },
    fireWait: () => waitFire && waitFire(),
    deps: {
      known: () => info,
      health: async () => { log.push("health"); return health; },
      flush: () => { log.push("flush"); return flushHangs ? new Promise(() => {}) : Promise.resolve().then(() => { isDirty = false; log.push("saved"); }); },
      dirty: () => isDirty,
      post: async () => { log.push("post"); if(post instanceof Error) throw post; return post; },
      send: msg => { w.sent.push(msg); log.push("send"); if(bus) bus(msg); },
      paint: v => { views.push(v); log.push("paint:" + v.state + (v.status ? ":" + v.status : "")); },
      checker: () => checker,
      nav,
      wait: () => new Promise(r => { waitFire = r; }),
    },
  };
  w.flow = createStopFlow(w.deps);
  return w;
}

export default function(t){
  t.test("final audit STOP: the start-again words per platform and edition; the owner's Windows / Linux words are the existing guidance (SERVER_DOWN), the guest's its own launchers", a => {
    a.eq(startWords("windows", "owner"), SERVER_DOWN.howWindows, "Windows: the desktop shortcut or launch\\ChartDesk.vbs (the existing guidance)");
    a.eq(startWords("linux", "owner"), "Open ChartDesk from its <b>desktop shortcut</b>, or start it from the ChartDesk folder: run <code>python3 launch/launch.py</code> there.", "Linux: the desktop entry or launch.py");
    a.ok(SERVER_DOWN.howPosix.includes("<code>Start ChartDesk (Mac).command</code>") && /run <code>(python3 launch\/launch\.py|sh start\.sh)<\/code> there/.test(SERVER_DOWN.howPosix), "the offline page names the Mac's starter and Linux's launcher (launch.py; start.sh in the guest copy)");
    a.ok(/desktop shortcut/.test(plain(SERVER_DOWN.howWindows)) && /\.vbs/.test(SERVER_DOWN.howWindows));
    const macOwner = startWords("macos", "owner");
    a.ok(macOwner.includes("Applications folder") && macOwner.includes("<code>Start ChartDesk (Mac).command</code>"), macOwner);
    a.ok(!/desktop shortcut|\.vbs/.test(macOwner), "no Windows words on a Mac");
    a.eq(START_WORDS.guest.windows, guestOf(SERVER_DOWN.howWindows), "guest Windows: the guest build's own rewrite of the existing guidance");
    a.ok(START_WORDS.guest.windows.includes("<code>Start ChartDesk (Windows).vbs</code>") && !START_WORDS.guest.windows.includes("launch\\"));
    a.eq(START_WORDS.guest.linux, guestOf(startWords("linux", "owner")), "guest Linux: start.sh, as the guest build rewrites it");
    a.ok(START_WORDS.guest.linux.includes("<code>sh start.sh</code>") && START_WORDS.guest.linux.includes("desktop shortcut"));
    const macGuest = startWords("macos", "guest");
    a.ok(macGuest.includes("Applications folder") && macGuest.includes("<code>Start ChartDesk (Mac).command</code>") && !macGuest.includes("launch.py"), macGuest);
    for(const ed of ["owner", "guest"]) for(const p of PLATFORMS){
      const h = startWords(p, ed);
      a.ok(/^Open /.test(h) && h.endsWith("."), `${ed} ${p}: one sentence`);
      a.ok(!/<(?!\/?(b|code)>)/.test(h), `${ed} ${p}: only <b> and <code> markup`);
      a.eq(startAgainHtml(p, ed), "To start it again, o" + h.slice(1));
    }
    a.eq(startWords(null, "owner"), SERVER_DOWN.howWindows, "no platform known: Windows' words");
    a.eq(startWords("other", "guest"), START_WORDS.guest.windows);
    a.eq(STOP_ROUTE, "/api/shutdown"); a.eq(STOP_LABEL, "Stop ChartDesk"); a.eq(STOP_COMMAND, "Stop ChartDesk (shut down its local server)");
    a.ok(STOP_CHANNEL !== "chartdesk", "not sync.js's channel");
  });

  t.test("final audit STOP: the platform is the server's own when it said one (never guessed then), else this browser's; the edition is the server's", a => {
    a.eq(stopPlatform({ platform: "macos" }, UA.windows), "macos", "the server's platform wins over a Windows browser");
    a.eq(stopPlatform({ platform: "linux" }, UA.mac), "linux");
    a.eq(stopPlatform({ platform: "windows" }, UA.linux), "windows");
    a.eq(stopPlatform({ platform: "other" }, UA.mac), "macos", "a platform it has no words for: the browser's guess");
    a.eq(stopPlatform(null, UA.linux), "linux"); a.eq(stopPlatform(null, UA.windows), "windows");
    a.eq(stopPlatform(null, { platform: "MacIntel" }), "macos");
    a.eq(stopPlatform(null, {}), null); a.eq(stopPlatform(null, undefined), null);
    a.eq(stopEdition({ edition: "guest" }), "guest"); a.eq(stopEdition({ edition: "owner" }), "owner"); a.eq(stopEdition(null), "owner");
  });

  t.test("final audit STOP: the question says once what stopping means and how to start again; the background checker only in the owner's edition, when it ran", a => {
    const q = stopQuestion({ platform: "windows", edition: "owner" });
    a.eq(q.state, "ask"); a.eq(q.title, "Stop ChartDesk?");
    a.ok(q.lines[0].includes("shuts down ChartDesk's local server on this computer"), q.lines[0]);
    a.ok(q.lines[0].includes("charts, live prices and the alerts checked in open ChartDesk windows stop"), "what stops, until it is started again");
    a.ok(/[Uu]ntil it is started again/.test(q.lines[0]));
    a.eq(q.lines[1], "Your data is saved.");
    a.eq(q.how, startAgainHtml("windows", "owner"));
    a.eq(q.actions.map(x => x.id + ":" + x.label).join(), "stop:Stop ChartDesk,cancel:Cancel");
    a.eq(stopQuestion({ dirty: true }).lines[1], "Your data is saved: the latest change first.");
    const withChecker = stopQuestion({ platform: "windows", edition: "owner", checker: true });
    a.eq(withChecker.lines[2], "The background alert checker is a separate program: it keeps running.");
    a.eq(stopQuestion({ platform: "windows", edition: "owner", checker: false }).lines.length, 2, "no checker known: not named");
    for(const p of PLATFORMS){
      const g = stopQuestion({ platform: p, edition: "guest", checker: true });
      const words = [g.title, ...g.lines, plain(g.how)].join(" ");
      a.ok(!/background|checker/i.test(words), `guest ${p}: says nothing about a background checker`);
      a.eq(g.how, startAgainHtml(p, "guest"));
    }
    a.eq(stopQuestion({ platform: "macos", edition: "owner" }).how, "To start it again, o" + START_WORDS.owner.macos.slice(1));
    a.eq(stopRefusal({ status: 403, data: { error: "refused: x" } }), "ChartDesk did not stop (HTTP 403: refused: x).");
    a.eq(stopRefusal({ status: 404, data: null }), "ChartDesk did not stop (HTTP 404).");
  });

  t.test("final audit STOP: the page once stopped is the 'server isn't running' guidance: its title and reconnect line, how to start it here, Retry", a => {
    const s = stoppedPage({ platform: "macos", edition: "guest", by: "here" });
    a.eq(s.state, "stopped"); a.eq(s.title, SERVER_DOWN.title); a.eq(s.note, SERVER_DOWN.reconnect);
    a.eq(s.lines.join(), "You stopped it with Stop ChartDesk. Your data is saved.");
    a.eq(s.how, startAgainHtml("macos", "guest"));
    a.eq(s.actions.map(x => x.id).join(), "retry");
    a.eq(stoppedPage({ by: "elsewhere" }).lines.join(), "It was stopped from another ChartDesk window. Your data is saved.");
    a.eq(stoppedPage({ by: "gone" }).lines.join(), "It is not answering. Your data is saved.");
    a.eq(stoppedPage({ unsaved: true }).lines.join(),
         "You stopped it with Stop ChartDesk. Changes this window could not save yet are kept in this browser and saved when ChartDesk starts again.");
  });

  t.test("final audit STOP: Stop saves first, then asks the server; its answer shows the guidance AT ONCE (no failed check first) in the server's own words, and tells the other windows", async a => {
    const w = world({ info: { platform: "windows", edition: "owner", ok: true }, health: { ok: true, platform: "macos", edition: "guest" }, dirty: true });
    await w.flow.open();
    a.eq(w.flow.state(), "ask");
    a.eq(w.views[0].how, startAgainHtml("windows", "owner"), "painted at once with what the app knew");
    a.eq(w.views[1].how, startAgainHtml("macos", "guest"), "then with the server's fresh answer");
    a.eq(w.views[1].lines[1], "Your data is saved: the latest change first.");
    const p = w.flow.confirm();
    a.eq(await w.flow.confirm(), false, "a second press while it runs does nothing");
    await p;
    a.eq(w.log.join(" "), "paint:ask health paint:ask paint:ask:Saving your changes… flush saved paint:ask:Stopping ChartDesk… post paint:stopped send",
         "the save, then the stop, then the guidance at once, then the other windows");
    const v = w.flow.view();
    a.eq(v.state, "stopped"); a.eq(v.title, SERVER_DOWN.title);
    a.eq(v.lines.join(), "You stopped it with Stop ChartDesk. Your data is saved.", "the save went through");
    a.eq(v.how, startAgainHtml("windows", "owner"), "the stop's own answer (platform, edition) decides the words");
    a.eq(JSON.stringify(w.sent), JSON.stringify([{ type: "stopped", platform: "windows", edition: "owner" }]));
    a.eq(w.views.filter(x => x.busy).length, 2, "the buttons were off while saving and stopping");
    a.eq(await w.flow.confirm(), false, "stopped: nothing more to do"); a.eq(w.flow.cancel(), false, "and the guidance cannot be cancelled");
    a.eq(w.log.filter(x => x === "post").length, 1, "asked once");
  });

  t.test("final audit STOP: a save that does not finish is waited for at most FLUSH_WAIT_MS and then said; no answer at all is 'not answering'; a refusal keeps the question with its reason", async a => {
    a.eq(FLUSH_WAIT_MS, 4000);
    const w = world({ dirty: true, flushHangs: true });
    await w.flow.open();
    const p = w.flow.confirm();
    await Promise.resolve(); await Promise.resolve();
    a.ok(!w.log.includes("post"), "waits for the save first");
    w.fireWait();
    await p;
    a.eq(w.flow.view().lines.join(), "You stopped it with Stop ChartDesk. Changes this window could not save yet are kept in this browser and saved when ChartDesk starts again.");
    const gone = world({ post: new TypeError("Failed to fetch") });
    await gone.flow.open(); await gone.flow.confirm();
    a.eq(gone.flow.state(), "stopped"); a.eq(gone.flow.view().lines.join(), "It is not answering. Your data is saved.");
    a.eq(gone.sent.length, 0, "nothing to tell the others: it did not answer");
    const refused = world({ post: { status: 403, data: { error: "refused: only the ChartDesk page may stop the server" } } });
    await refused.flow.open();
    a.eq(await refused.flow.confirm(), false);
    a.eq(refused.flow.state(), "ask"); a.ok(refused.flow.view().error.startsWith("ChartDesk did not stop (HTTP 403"), refused.flow.view().error);
    a.eq(refused.flow.view().busy, false, "the buttons back"); a.eq(refused.sent.length, 0);
    a.eq(refused.flow.cancel(), true, "Cancel still closes it"); a.eq(refused.flow.state(), "idle");
    const winding = world({ post: { status: 503, data: { error: "stopping" } } });
    await winding.flow.open(); await winding.flow.confirm();
    a.eq(winding.flow.state(), "stopped", "already stopping (another window's stop): the same guidance");
  });

  t.test("final audit STOP: the other windows show the same guidance at once, in the stopping server's words, even before they knew its platform", async a => {
    let other = null;
    const here = world({ info: { platform: "macos", edition: "guest" }, post: { status: 200, data: { ok: true, stopping: true, platform: "macos", edition: "guest" } },
                         bus: msg => other.flow.receive(msg) });
    other = world({ info: null, nav: UA.windows, dirty: true });
    const third = world({ info: null });
    a.eq(other.flow.state(), "idle");
    await here.flow.open(); await here.flow.confirm();
    a.eq(other.flow.state(), "stopped", "told at once");
    const v = other.flow.view();
    a.eq(v.title, SERVER_DOWN.title);
    a.eq(v.how, startAgainHtml("macos", "guest"), "the stopping server's platform and edition, not this Windows browser's guess");
    a.eq(v.lines.join(), "It was stopped from another ChartDesk window. Changes this window could not save yet are kept in this browser and saved when ChartDesk starts again.");
    a.eq(other.flow.receive(here.sent[0]), false, "once");
    a.eq(other.log.filter(x => x === "post" || x === "health" || x === "flush").length, 0, "the other window asks nothing itself");
    a.eq(third.flow.receive({ type: "saved", etag: "x" }), false, "sync.js's messages are not this");
    a.eq(third.flow.receive({ type: "stopped", platform: "beos", edition: "x" }), true);
    a.eq(third.flow.view().how, startAgainHtml("windows", "owner"), "unknown words in a message are ignored (this browser's guess)");
    // a window asking the question when the word comes: it shows the guidance; its own Stop then does nothing
    const asking = world({});
    await asking.flow.open();
    a.eq(asking.flow.receive({ type: "stopped", platform: "linux", edition: "owner" }), true);
    a.eq(asking.flow.view().how, startAgainHtml("linux", "owner"));
    a.eq(await asking.flow.confirm(), false); a.eq(asking.log.includes("post"), false);
  });
}
