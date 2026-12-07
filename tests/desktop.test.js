/* Item 53: js/desktop-logic.js ("Get the desktop app" rules). Runs in Node and in the browser. */
import { appWindowState, detectBrowser, detectOs, installHelp, createdText, removedText, existingText,
         hasShortcut, madeAlready, shortcutError, shortcutCopy, pythonNote, desktopOffer, PYTHON_MAC_URL } from "../js/desktop-logic.js";

// real user-agent strings (desktop, 2025-2026 versions) and their UA-CH brands
const UA = {
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
  chrome: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
  opera: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 OPR/125.0.0.0",
  firefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
  firefoxLinux: "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0",
  safari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  chromiumLinux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
};
const B = (...names) => names.map(brand => ({ brand, version: "142" }));

export default function(t){
  t.test("app window: ?app=1 sets the flag once, is taken out of the address, and survives a reload", assert => {
    let s = appWindowState({ search: "?app=1" });
    assert.eq(s.inApp, true); assert.eq(s.via, "launcher"); assert.eq(s.remember, true); assert.eq(s.cleanSearch, "");
    s = appWindowState({ search: "?x=2&app=1&y=3" });
    assert.eq(s.cleanSearch, "?x=2&y=3", "other parameters kept");
    s = appWindowState({ search: "", sessionFlag: true });
    assert.eq(s.inApp, true, "reload: the session flag"); assert.eq(s.remember, false); assert.eq(s.cleanSearch, null);
    s = appWindowState({ search: "" });
    assert.eq(s.inApp, false); assert.eq(s.via, null); assert.eq(s.cleanSearch, null, "a plain tab: address untouched");
    s = appWindowState({ search: "?app=0" });
    assert.eq(s.inApp, false, "only app=1 counts"); assert.eq(s.cleanSearch, "", "but the stray parameter goes");
    s = appWindowState({ standalone: true });
    assert.eq(s.inApp, true); assert.eq(s.via, "standalone");
    s = appWindowState({ search: "?app=1", standalone: true });
    assert.eq(s.via, "standalone", "installed window wins the label"); assert.eq(s.remember, true);
    s = appWindowState({ search: "?app=1&app=1" });
    assert.eq(s.cleanSearch, "", "every copy removed");
  });

  t.test("browser detection from the UA string and UA-CH brands", assert => {
    assert.eq(detectBrowser({ ua: UA.edge, brands: B("Microsoft Edge", "Not_A Brand", "Chromium") }), "edge");
    assert.eq(detectBrowser({ ua: UA.edge }), "edge", "UA string alone");
    assert.eq(detectBrowser({ ua: UA.chrome, brands: B("Chromium", "Google Chrome", "Not_A Brand") }), "chrome");
    assert.eq(detectBrowser({ ua: UA.chrome }), "chrome");
    assert.eq(detectBrowser({ ua: UA.chrome, brands: B("Brave", "Chromium", "Not_A Brand") }), "brave");
    assert.eq(detectBrowser({ ua: UA.chrome, brave: true }), "brave", "navigator.brave");
    assert.eq(detectBrowser({ ua: UA.chromiumLinux, brands: B("Chromium", "Not_A Brand") }), "chromium");
    assert.eq(detectBrowser({ ua: UA.opera, brands: B("Opera", "Chromium") }), "opera");
    assert.eq(detectBrowser({ ua: UA.firefox }), "firefox");
    assert.eq(detectBrowser({ ua: UA.safari }), "safari");
    assert.eq(detectBrowser({ ua: "curl/8" }), "other");
    assert.eq(detectOs({ ua: UA.chrome, platform: "Windows" }), "windows");
    assert.eq(detectOs({ ua: UA.chromeMac, platform: "macOS" }), "mac");
    assert.eq(detectOs({ ua: UA.safari, platform: "MacIntel" }), "mac");
    assert.eq(detectOs({ ua: UA.firefoxLinux, platform: "Linux x86_64" }), "linux");
    assert.eq(detectOs({ ua: UA.firefox }), "windows");
  });

  t.test("install help names the exact menu path for the detected browser", assert => {
    const edge = installHelp("edge", "windows");
    assert.ok(edge.can && /… menu \(Settings and more\) > Apps > Install ChartDesk/.test(edge.steps), edge.steps);
    assert.ok(/Open in ChartDesk/.test(edge.steps), "already-installed case");
    const chrome = installHelp("chrome", "windows");
    assert.ok(chrome.can && /⋮ menu > Cast, save, and share > Install ChartDesk…/.test(chrome.steps), chrome.steps);
    assert.ok(/install icon at the right end of the address bar/.test(chrome.steps));
    assert.ok(/^In Chromium,/.test(installHelp("chromium").steps));
    const ff = installHelp("firefox", "windows");
    assert.eq(ff.can, false);
    assert.ok(/Create desktop shortcut/.test(ff.steps) && /Edge or Chrome/.test(ff.steps), ff.steps);
    const saf = installHelp("safari", "mac");
    assert.ok(saf.can && /File > Add to Dock…/.test(saf.steps), saf.steps);
    assert.eq(installHelp("safari", "ios").can, false);
    assert.ok(/≡ menu/.test(installHelp("brave").steps));
    assert.eq(installHelp("opera").can, false);
    assert.ok(/Create desktop shortcut/.test(installHelp("other").steps));
    assert.eq(installHelp("nonsense").name, "this browser");
  });

  t.test("what the dialog says after create / remove / status", assert => {
    // made-up folders on D: (item 52: the guest build's privacy scan refuses a Windows user-folder path in a shipped file)
    const w = "D:\\Profiles\\a\\Desktop\\ChartDesk.lnk", m = "D:\\Profiles\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\ChartDesk.lnk";
    let s = createdText({ created: [{ where: "desktop", path: w }, { where: "startMenu", path: m }], skipped: [] }, "Start menu");
    assert.eq(s, "Created ChartDesk.lnk on the Desktop and in the Start menu. Double-click it to open ChartDesk in its own window; it starts the server when needed.");
    s = createdText({ created: [{ where: "desktop", path: "/home/a/Desktop/ChartDesk.desktop", replaced: true }],
                      skipped: [{ where: "startMenu", reason: "this system has no Start menu folder for it" }] }, "applications menu");
    assert.ok(s.startsWith("Created ChartDesk.desktop on the Desktop (the old ChartDesk shortcut was replaced)."), s);
    assert.ok(s.endsWith("No applications menu shortcut: this system has no Start menu folder for it."), s);
    assert.eq(createdText({ created: [] }), "Nothing was created.");
    assert.eq(removedText({ removed: [{ where: "desktop", path: w }, { where: "startMenu", path: m }], kept: [] }, "Start menu"),
      "Removed the ChartDesk shortcut from the Desktop and the Start menu.");
    assert.eq(removedText({ removed: [], kept: [] }), "There was no ChartDesk shortcut to remove.");
    assert.eq(removedText({ removed: [], kept: [{ where: "desktop", path: w, reason: "not made by ChartDesk" }] }),
      `Left ${w} alone: not made by ChartDesk.`);
    const st = { supported: true, startMenuLabel: "Start menu", desktop: { path: w, exists: true }, startMenu: { path: m, exists: false } };
    assert.eq(existingText(st), "A ChartDesk shortcut is already on the Desktop.");
    assert.eq(hasShortcut(st), true);
    assert.eq(existingText({ ...st, desktop: { path: w, exists: false } }), "");
    assert.eq(hasShortcut({ ...st, desktop: { exists: false }, startMenu: null }), false);
    assert.eq(existingText({ supported: false }), "");
  });

  t.test("a file of the shortcut's name that ChartDesk did not make is not called a ChartDesk shortcut", assert => {
    const w = "D:\\Profiles\\a\\Desktop\\ChartDesk.lnk", m = "D:\\Profiles\\a\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\ChartDesk.lnk";
    const base = { supported: true, startMenuLabel: "Start menu" };
    const ours = { path: w, exists: true, ours: true }, none = { path: m, exists: false, ours: false };
    // foreign file on the Desktop only: no Remove / "Create it again", and the conflict is explained up front
    let st = { ...base, desktop: { path: w, exists: true, ours: false }, startMenu: none };
    assert.eq(hasShortcut(st), false, "nothing ChartDesk made is there");
    let s = existingText(st);
    assert.ok(!/A ChartDesk shortcut is already/.test(s), s);
    assert.ok(s.startsWith("A different ChartDesk.lnk that ChartDesk did not make is on the Desktop"), s);
    assert.ok(/leaves it alone/.test(s) && /renamed/.test(s), s);
    // ours on the Desktop, foreign in the Start menu: Remove applies, the Start-menu file is explained
    st = { ...base, desktop: ours, startMenu: { path: m, exists: true, ours: false } };
    assert.eq(hasShortcut(st), true);
    assert.eq(existingText(st), "A ChartDesk shortcut is already on the Desktop. A different ChartDesk.lnk that ChartDesk did not make " +
      "is in the Start menu. ChartDesk leaves it alone and adds only the Desktop shortcut.");
    // foreign in both places
    st = { ...base, desktop: { path: w, exists: true, ours: false }, startMenu: { path: m, exists: true, ours: false } };
    assert.eq(hasShortcut(st), false);
    s = existingText(st);
    assert.ok(/is in the Start menu\. ChartDesk leaves it alone\.$/.test(s), s);
    // Linux names the menu and its own file
    st = { supported: true, startMenuLabel: "applications menu", desktop: { path: "/h/Desktop/ChartDesk.desktop", exists: false, ours: false },
           startMenu: { path: "/h/.local/share/applications/chartdesk.desktop", exists: true, ours: false } };
    assert.ok(existingText(st).startsWith("A different chartdesk.desktop that ChartDesk did not make is in the applications menu."), existingText(st));
    // a server older than the page sends no `ours`: an existing file counts as ChartDesk's, as before
    st = { ...base, desktop: { path: w, exists: true }, startMenu: { path: m, exists: false } };
    assert.eq(hasShortcut(st), true);
    assert.eq(existingText(st), "A ChartDesk shortcut is already on the Desktop.");
    // POST skipped the foreign Start-menu spot: said after Created
    s = createdText({ created: [{ where: "desktop", path: w }],
                      skipped: [{ where: "startMenu", path: m, reason: "a ChartDesk.lnk that ChartDesk did not make is already there, and ChartDesk leaves it alone" }] }, "Start menu");
    assert.ok(s.startsWith("Created ChartDesk.lnk on the Desktop."), s);
    assert.ok(s.endsWith("No Start menu shortcut: a ChartDesk.lnk that ChartDesk did not make is already there, and ChartDesk leaves it alone."), s);
  });

  t.test("release review 6a: the launcher's own window (what every starter opens) still offers the shortcut: the top-bar button while none exists, Settings > About and the palette always; a browser-installed window offers nothing; a tab everything", assert => {
    const none = { platform: "windows", supported: true, desktop: { exists: false }, startMenu: { exists: false } };
    const made = { platform: "windows", supported: true, desktop: { exists: true, ours: true, path: "C:\d\ChartDesk.lnk" } };
    const tab = { inApp: false, via: null }, launcher = { inApp: true, via: "launcher" }, installed = { inApp: true, via: "standalone" };
    assert.ok(!hasShortcut(none) && hasShortcut(made), "the two answers");
    for(const st of [null, none, made]) assert.eq(JSON.stringify(desktopOffer(tab, st)), JSON.stringify({ entry: true, button: true, install: true }), "a browser tab: as before");
    for(const st of [null, none, made]) assert.eq(JSON.stringify(desktopOffer(installed, st)), JSON.stringify({ entry: false, button: false, install: false }), "installed by the browser: nothing");
    assert.eq(JSON.stringify(desktopOffer(launcher, null)), JSON.stringify({ entry: true, button: false, install: false }), "before the server's answer: no button yet (no flash)");
    assert.eq(JSON.stringify(desktopOffer(launcher, none)), JSON.stringify({ entry: true, button: true, install: false }), "no shortcut yet: the button");
    assert.eq(JSON.stringify(desktopOffer(launcher, made)), JSON.stringify({ entry: true, button: false, install: false }), "a shortcut exists: the button goes, the entry (Remove shortcut) stays");
    assert.eq(desktopOffer(launcher, { ...none, supported: false }).button, false, "a system ChartDesk cannot make shortcuts on: no button");
    const mac = { platform: "macos", supported: true, applications: { exists: false }, desktop: { exists: false } };
    assert.eq(desktopOffer(launcher, mac).button, true, "a Mac without ChartDesk in Applications: the button");
    assert.eq(desktopOffer(launcher, { ...mac, applications: { exists: true, ours: true, path: "/Users/x/Applications/ChartDesk.app" } }).button, false);
    assert.eq(desktopOffer(undefined, null).button, true, "no mode: a tab");
    for(const p of ["windows", "macos"]) assert.ok(/own window/.test(shortcutCopy(p).introApp) && !/browser tab/.test(shortcutCopy(p).introApp), p);
  });

  t.test("final audit MAC: on a Mac (the server's platform) choice 1 is Add ChartDesk to Applications; Windows and Linux keep item 53's words", assert => {
    // Windows / Linux / an unknown platform: item 53's words, unchanged
    const item53 = {
      intro: "ChartDesk runs in this browser tab. As a desktop app it opens in its own window, with its own icon in the taskbar.",
      introApp: "ChartDesk is open in its own window. A desktop shortcut opens it like this next time.",
      title: "Create desktop shortcut",
      text: "Puts a ChartDesk icon on your desktop. Double-clicking it starts ChartDesk's local server if it isn't running, then opens the app in its own window (Edge or Chrome; otherwise your default browser). Nothing else is installed.",
      firstOpen: "", create: "Create shortcut", again: "Create it again", busy: "Creating…", remove: "Remove shortcut",
      createdToast: "Desktop shortcut created", removedToast: "Desktop shortcut removed",
      installText: "Your browser installs ChartDesk as an app with its own window. The local server must already be running when you open it (the desktop shortcut starts it for you).",
      promptHelp: "Your browser asks you to confirm, then adds ChartDesk to the Start menu and the desktop.",
      installedToast: "ChartDesk is installed. Open it from the Start menu, the desktop or the taskbar; start ChartDesk's server first (the desktop shortcut does that for you).",
      inApp: "You are using the ChartDesk desktop app. To open it again later, use its desktop shortcut or the Start menu.",
      // the two ways in (MAC fix round 1): index.html's and Settings > About's words before the part
      tip: "Get the desktop app: a desktop shortcut, or install from the browser",
      about: "Open ChartDesk in its own window from a desktop shortcut, or install it from the browser.",
    };
    for(const p of ["windows", "linux", "other", null, undefined]) assert.eq(JSON.stringify(shortcutCopy(p)), JSON.stringify(item53), String(p));
    const mac = shortcutCopy("macos");
    assert.eq(mac.title, "Add ChartDesk to Applications");
    assert.eq(mac.create, "Add to Applications");
    assert.ok(/Applications folder, with a link to it on the Desktop/.test(mac.text), mac.text);
    assert.eq(mac.firstOpen, "The first time you open it, macOS may ask once whether to open it: choose Open.");
    assert.ok(!/Start menu|taskbar|desktop shortcut/i.test(Object.values(mac).join(" ")), "no Windows words on a Mac");
    assert.ok(/double-click ChartDesk in Applications or on the Desktop/.test(mac.inApp), mac.inApp);
    // MAC fix round 1: the top-bar button's tooltip and Settings > About's row point to Applications too
    assert.eq(mac.tip, "Get the desktop app: add ChartDesk to Applications, or install from the browser");
    assert.eq(mac.about, "Open ChartDesk in its own window from your Applications folder or the Desktop, or install it from the browser.");
    for(const k of Object.keys(item53)) assert.ok(k in mac, "every word has a Mac version: " + k);
    shortcutCopy("macos").title = "changed";
    assert.eq(shortcutCopy("macos").title, "Add ChartDesk to Applications", "a copy, never the table itself");

    // the Python 3 line: only on a Mac, only for Apple's Python or one older than 3.9
    const st = python => ({ platform: "macos", supported: true, python });
    assert.eq(pythonNote(st({ version: "3.12.8", apple: false, tooOld: false, minimum: "3.9" })), null, "python.org's Python: no line");
    assert.eq(pythonNote({ platform: "windows", python: { version: "3.8.10", apple: false, tooOld: true } }), null, "never off a Mac");
    assert.eq(pythonNote({ platform: "linux", python: { version: "3.9.6", apple: true } }), null);
    assert.eq(pythonNote(null), null);
    assert.eq(pythonNote({ platform: "macos" }), null, "an older server sends no python");
    let n = pythonNote(st({ version: "3.9.6", apple: true, tooOld: false, minimum: "3.9" }));
    assert.eq(n.text, "Install Python 3 for macOS from python.org first, then start ChartDesk with it: this server runs on Apple's built-in Python 3.9.6 (Xcode's command line tools), which the app should not rely on.");
    assert.eq(n.href, "https://www.python.org/downloads/macos/");
    assert.eq(PYTHON_MAC_URL, n.href);
    assert.eq(n.lead + n.link + n.tail, n.text);
    n = pythonNote(st({ version: "3.8.10", apple: false, tooOld: true, minimum: "3.9" }));
    assert.eq(n.text, "Install Python 3 for macOS from python.org first, then start ChartDesk with it: this server runs on Python 3.8.10, and ChartDesk needs 3.9 or newer.");
    assert.ok(!/\n/.test(n.text), "one line");
  });

  t.test("final audit MAC: what the dialog says on a Mac after add / remove / status", assert => {
    const app = "/Users/a/Applications/ChartDesk.app", link = "/Users/a/Desktop/ChartDesk.app", cmd = "/Users/a/Desktop/ChartDesk.command";
    const first = "The first time you open it, macOS may ask once whether to open it: choose Open.";
    let s = createdText({ platform: "macos", created: [{ where: "applications", path: app, replaced: false }, { where: "desktop", path: link }], skipped: [], retired: [] });
    assert.eq(s, `Added ChartDesk to Applications and the Desktop. Double-click it to open ChartDesk in its own window; it starts the server when needed. ${first}`);
    s = createdText({ platform: "macos", created: [{ where: "applications", path: app, replaced: true }, { where: "desktop", path: link, replaced: true }],
                      skipped: [], retired: [{ where: "desktop", path: cmd }] });
    assert.ok(s.startsWith("Added ChartDesk to Applications and the Desktop (the old ChartDesk app was replaced)."), s);
    assert.ok(s.endsWith(`${first} The old ChartDesk.command on the Desktop was removed.`), s);
    s = createdText({ platform: "macos", created: [{ where: "applications", path: app }],
                      skipped: [{ where: "desktop", path: link, reason: "a ChartDesk.app that ChartDesk did not make is already there, and ChartDesk leaves it alone" }], retired: [] });
    assert.ok(s.startsWith("Added ChartDesk to Applications. "), s);
    assert.ok(s.endsWith("No Desktop entry: a ChartDesk.app that ChartDesk did not make is already there, and ChartDesk leaves it alone."), s);
    assert.eq(createdText({ platform: "macos", created: [] }), "Nothing was created.");

    const base = { platform: "macos", supported: true, startMenu: null, startMenuLabel: null, legacy: null };
    const ours = p => ({ path: p, exists: true, ours: true }), none = p => ({ path: p, exists: false, ours: false }), foreign = p => ({ path: p, exists: true, ours: false });
    let st = { ...base, applications: none(app), desktop: none(link) };
    assert.eq(existingText(st), ""); assert.eq(hasShortcut(st), false);
    st = { ...base, applications: ours(app), desktop: ours(link) };
    assert.eq(existingText(st), "ChartDesk is already in Applications and on the Desktop."); assert.eq(hasShortcut(st), true);
    st = { ...base, applications: ours(app), desktop: none(link) };
    assert.eq(existingText(st), "ChartDesk is already in Applications.");
    st = { ...base, applications: foreign(app), desktop: none(link) };
    assert.eq(hasShortcut(st), false, "a ChartDesk.app ChartDesk did not make (a Safari web app, say) is not ours");
    assert.ok(/^A different ChartDesk\.app that ChartDesk did not make is in your Applications folder \(it may be a web app that Safari/.test(existingText(st)), existingText(st));
    assert.ok(/leaves it alone/.test(existingText(st)) && /renamed or moved/.test(existingText(st)));
    st = { ...base, applications: ours(app), desktop: foreign(link) };
    assert.eq(existingText(st), "ChartDesk is already in Applications. A different ChartDesk.app that ChartDesk did not make is on the Desktop. ChartDesk leaves it alone and adds only the app in Applications.");
    assert.eq(madeAlready({ ...base, applications: ours(app), desktop: none(link) }), true, "Add it again: the app is there");
    assert.eq(madeAlready({ ...base, applications: foreign(app), desktop: none(link) }), false);
    st = { ...base, applications: none(app), desktop: none(link), legacy: { path: cmd, exists: true, ours: true } };
    assert.eq(hasShortcut(st), true, "an earlier version's .command can be removed");
    assert.eq(madeAlready(st), false, "but the button still says Add to Applications: the app is not there");
    assert.eq(madeAlready({ supported: true, desktop: { path: "C:\\d\\ChartDesk.lnk", exists: true, ours: true }, startMenu: null }), true,
      "Windows / Linux: as hasShortcut (item 53)");
    assert.eq(existingText(st), "The ChartDesk.command an earlier ChartDesk put on the Desktop is replaced when you add the app.");
    st = { ...base, applications: none(app), desktop: none(link), legacy: { path: cmd, exists: true, ours: false } };
    assert.eq(hasShortcut(st), false, "someone else's ChartDesk.command is not ours");
    assert.eq(existingText(st), "");

    assert.eq(removedText({ platform: "macos", removed: [{ where: "desktop", path: link }, { where: "applications", path: app }, { where: "desktop", path: cmd }], kept: [] }),
      "Removed ChartDesk from Applications and the Desktop.");
    assert.eq(removedText({ platform: "macos", removed: [], kept: [] }), "ChartDesk was not in Applications or on the Desktop.");
    assert.eq(removedText({ platform: "macos", removed: [], kept: [{ where: "applications", path: app, reason: "not made by ChartDesk" }] }),
      `Left ${app} alone: not made by ChartDesk.`);
    // the same answers without platform "macos" read as item 53's (Windows / Linux unchanged)
    assert.ok(createdText({ created: [{ where: "desktop", path: "C:\\x\\ChartDesk.lnk" }] }).startsWith("Created ChartDesk.lnk on the Desktop."));
  });

  t.test("failed answers become one plain sentence", assert => {
    assert.eq(shortcutError({ status: 200, data: {} }), null);
    assert.eq(shortcutError(null), "The ChartDesk server is not answering.");
    assert.eq(shortcutError({ status: 409, data: { error: "not_ours", detail: "C:\\x exists" } }), "C:\\x exists");
    assert.ok(/older than the page/.test(shortcutError({ status: 404, data: { error: "unknown_route" } })));
    assert.ok(/older than the page/.test(shortcutError({ status: 405, data: null })));
    assert.ok(/Install from the browser/.test(shortcutError({ status: 501, data: {} })));
    assert.ok(/refused/.test(shortcutError({ status: 403, data: {} })));
    assert.eq(shortcutError({ status: 500, data: { error: "shortcut_failed", detail: "PowerShell said no" } }), "PowerShell said no");
    assert.eq(shortcutError({ status: 502, data: null }), "The server answered HTTP 502.");
  });
}
