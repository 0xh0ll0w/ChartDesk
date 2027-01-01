"""ChartDesk launcher core (plan item 11). Standard library only.

launch/ChartDesk.vbs runs this hidden (with --gui); launch/ChartDesk.bat runs it in a console
window (with --console). It also runs directly: python launch/launch.py [options].

  1. Is ChartDesk already running on the port? A bind test says "free" at once; otherwise
     GET /api/health tells ChartDesk (open it, start nothing) from another program (say so and
     stop, exit 3). See server/probe.py.
  2. Free: start start-server.py with this Python and wait until /api/health answers.
     Hidden (default): no window; the server's output is appended to <data folder>/server.log.
     --console: the server runs attached to this console until the window is closed or Ctrl+C.
     Either way it also ends when the app's "Stop ChartDesk" asks it to (POST /api/shutdown; final
     audit STOP); running this launcher again then starts a new server.
     If the server stops while starting, its own message is reported (exit 4).
  3. Open the app: open_app() below is the one place that does it (item 53): an app window with
     no browser chrome (Edge, then Chrome, --app=http://127.0.0.1:<port>/?app=1), else the
     default browser. The desktop shortcut that "Get the desktop app" creates runs this launcher
     (on macOS, ~/Applications/ChartDesk.app runs it with --gui; its output goes to
     ~/Library/Logs/ChartDesk/launch.log).

Options (the defaults are what a double-click uses):
  --port N          port (default 8086)
  --userdata DIR    data folder for the server (default: the server's own, userdata/ in the
                    ChartDesk folder). Tests always pass a scratch folder.
  --dry-run         do everything except opening the app: print "OPEN <what would be opened>"
                    instead (the browser command line, or the URL for the default browser;
                    alias --no-browser). The server is still started if needed.
  --server-only     start the server if needed and open nothing (for a Startup-folder shortcut)
  --console         run the server in this console (ChartDesk.bat)
  --gui             also show errors in a message box (ChartDesk.vbs and the Mac app: there is
                    no console)
  --wait SECONDS    how long a new server may take to answer (default 20)
Exit codes: 0 ok, 2 bad arguments / unusable data folder / Python too old, 3 the port is used by
another program, 4 the server did not start or did not answer in time, 5 the browser could not
be opened.
Test-only environment variables: CHARTDESK_TEST_NO_DIALOG=1 never shows the --gui message box;
CHARTDESK_TEST_BROWSER ("none", or a JSON list: the browser command to use) see open_app().
"""
import argparse
import json
import os
import re
import shlex
import subprocess
import sys
import time

MIN_PYTHON = (3, 9)
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SERVER_SCRIPT = os.path.join(ROOT, "start-server.py")
DEFAULT_PORT = 8086
DEFAULT_WAIT = 20.0
LOG_NAME = "server.log"
LOG_MAX_BYTES = 1_000_000
TITLE = "ChartDesk"
PYTHON_URL = "https://www.python.org/downloads/"
EXIT_OK, EXIT_USAGE, EXIT_PORT_TAKEN, EXIT_NO_SERVER, EXIT_NO_BROWSER = 0, 2, 3, 4, 5

# Windows process creation flags (literal values: the subprocess constants exist only on Windows)
CREATE_NEW_PROCESS_GROUP = 0x00000200
CREATE_NO_WINDOW = 0x08000000
CREATE_BREAKAWAY_FROM_JOB = 0x01000000

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
if sys.version_info >= MIN_PYTHON:
    from server import probe as cdprobe   # noqa: E402  (shared with start-server.py)
    from server import access as cdaccess  # noqa: E402  (security pass: the data folder's token)


# ---- reporting ------------------------------------------------------------------------------
def _write(text, stream):
    if stream is None:                       # pythonw without redirection: nowhere to write
        return
    try:
        print(text, file=stream, flush=True)
    except (OSError, ValueError):
        pass


MAC_OSASCRIPT = "/usr/bin/osascript"
# the message is the script's argument (item 1 of argv), never pasted into the AppleScript text
MAC_ALERT = ("on run argv", 'display alert "ChartDesk" message (item 1 of argv) as critical', "end run")


def mac_alert_command(text):
    cmd = [MAC_OSASCRIPT]
    for line in MAC_ALERT:
        cmd += ["-e", line]
    return cmd + [text]


def message_box(text, platform=None, run=None):
    """An error dialog: Windows MessageBoxW; macOS an osascript alert (the Mac app has no
    Terminal window, final audit part MAC). Elsewhere --gui only prints. Test-only environment
    variable CHARTDESK_TEST_NO_DIALOG=1 suppresses it, so tests can run the real double-click path."""
    if os.environ.get("CHARTDESK_TEST_NO_DIALOG") == "1":
        return
    if (platform or sys.platform) == "darwin":
        try:          # waits for OK, so the launcher (and the app in the Dock) stays until it is read
            (run or subprocess.run)(mac_alert_command(text), stdin=subprocess.DEVNULL,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            pass
        return
    if os.name != "nt":
        return
    try:
        import ctypes
        MB_ICONERROR, MB_SETFOREGROUND = 0x10, 0x10000
        ctypes.windll.user32.MessageBoxW(None, text, TITLE, MB_ICONERROR | MB_SETFOREGROUND)
    except (OSError, AttributeError, ImportError):
        pass


class Reporter:
    def __init__(self, gui=False):
        self.gui = gui

    def info(self, text):
        _write(text, sys.stdout)

    def error(self, text):
        _write(text, sys.stderr)
        if self.gui:
            message_box(text)


# ---- arguments ------------------------------------------------------------------------------
class UsageError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message):                # report through Reporter (a message box in --gui)
        raise UsageError(message)


def port_number(s):
    try:
        n = int(s)
    except ValueError:
        raise argparse.ArgumentTypeError(f"not a port number: {s!r}") from None
    if not 1 <= n <= 65535:
        raise argparse.ArgumentTypeError(f"port must be 1-65535, not {n}")
    return n


def parse_args(argv):
    p = _Parser(prog="launch.py", description="Start the ChartDesk server if needed, then open the app.")
    p.add_argument("--port", type=port_number, default=DEFAULT_PORT, help=f"port (default {DEFAULT_PORT})")
    p.add_argument("--userdata", metavar="DIR", help="data folder for the server (default: its own)")
    p.add_argument("--dry-run", "--no-browser", dest="dry_run", action="store_true",
                   help='print "OPEN <url>" instead of opening the app (the server is still started)')
    p.add_argument("--server-only", action="store_true", help="start the server if needed, open nothing")
    p.add_argument("--console", action="store_true", help="run the server in this console")
    p.add_argument("--gui", action="store_true", help="also show errors in a message box")
    p.add_argument("--wait", type=float, default=DEFAULT_WAIT, metavar="SECONDS",
                   help=f"how long a new server may take to answer (default {DEFAULT_WAIT:g})")
    args = p.parse_args(argv)
    import math
    if not math.isfinite(args.wait) or not 0 < args.wait <= 600:
        raise UsageError("--wait must be a finite number of seconds between 0 and 600")
    return args


# ---- pure helpers (tests/launch_test.py) ------------------------------------------------------
def data_dir(userdata, root=ROOT):
    """The data folder the server will use: --userdata, else userdata/ next to start-server.py."""
    return os.path.abspath(userdata) if userdata else os.path.join(root, "userdata")


def server_python(console, executable=None, exists=os.path.isfile):
    """The interpreter for the server: this one, except that a console run swaps pythonw.exe for
    the python.exe beside it (pythonw has no console to print to)."""
    exe = executable or sys.executable
    folder, name = os.path.split(exe)
    if console and name.lower().startswith("pythonw"):
        alt = os.path.join(folder, "python" + name[len("pythonw"):])
        if exists(alt):
            return alt
    return exe


def server_command(python, port, userdata=None, script=SERVER_SCRIPT):
    cmd = [python, script, "--port", str(port)]
    if userdata:
        cmd += ["--userdata", os.path.abspath(userdata)]
    return cmd


def port_state(port, bindable=None, probe=None):
    """("free", None) | ("chartdesk", health) | ("other", detail) for the port right now. The
    bind test answers "free" without waiting for Windows' slow connection refusal."""
    bindable = bindable or cdprobe.port_bindable
    probe = probe or cdprobe.probe
    if bindable(port):
        return "free", None
    return probe(port, timeout=2.0, connect_timeout=1.0)


def wait_ready(proc, port, wait_s, probe=None, clock=time.monotonic, sleep=time.sleep):
    """Wait for a freshly started server. ("ready", health) once ChartDesk answers on the port
    (ours, or another launcher's that won the race); ("exited", code) when our server stopped and
    nothing ChartDesk answers; ("timeout", None) after wait_s. Short connect timeouts keep the
    check fast on Windows, where a refused connect takes ~2 s."""
    probe = probe or cdprobe.probe
    deadline = clock() + wait_s
    while True:
        kind, info = probe(port, timeout=2.0, connect_timeout=0.15)
        if kind == "chartdesk":
            return "ready", info
        code = proc.poll()
        if code is not None:
            kind, info = probe(port, timeout=2.0, connect_timeout=0.5)
            return ("ready", info) if kind == "chartdesk" else ("exited", code)
        if clock() >= deadline:
            return "timeout", None
        sleep(0.05)


def open_log(path, max_bytes=LOG_MAX_BYTES):
    """Open <data folder>/server.log for appending (the previous one becomes server.log.1 once
    it passes max_bytes). Returns (file, offset where this run starts)."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # Audit fix: never follow a planted symlink for the log, create it owner-only.
    if os.path.islink(path):
        os.remove(path)
    try:
        if os.path.getsize(path) > max_bytes:
            os.replace(path, path + ".1")
    except OSError:
        pass
    flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    f = os.fdopen(os.open(path, flags, 0o600), "ab")
    return f, f.tell()


def log_tail(path, start, max_lines=12):
    """The server's own lines written since `start` (the launcher's === header lines left out)."""
    try:
        with open(path, "rb") as f:
            f.seek(start)
            data = f.read(200_000)
    except OSError:
        return ""
    lines = [ln.rstrip() for ln in data.decode("utf-8", "replace").splitlines()]
    lines = [ln for ln in lines if ln.strip() and not ln.startswith("=== ")]
    return "\n".join(lines[-max_lines:])


def launch_command_hint():
    return r"launch\ChartDesk.bat" if os.name == "nt" else "python3 launch/launch.py"


def port_taken_message(port, detail):
    text, _ = cdprobe.bind_failure_message(port, None, ("other", detail), command=launch_command_hint())
    return text


def start_failed_message(code, tail, log):
    head = f"The ChartDesk server stopped while starting (exit code {code})."
    if log is None:
        return head + " Its message is above."
    body = f"\n\n{tail}" if tail else ""
    return f"{head}{body}\n\nServer output: {log}"


def too_old_message(version=None, executable=None):
    v = version or sys.version_info
    return (f"ChartDesk needs Python {MIN_PYTHON[0]}.{MIN_PYTHON[1]} or newer; this is Python "
            f"{v[0]}.{v[1]} ({executable or sys.executable}). Install a current Python from "
            f"{PYTHON_URL}, then start ChartDesk again.")


# ---- starting the server ------------------------------------------------------------------------
def spawn_hidden(cmd, log_file, env):
    """No window, no console, survives this launcher; stdin closed, output to the log."""
    kw = dict(stdin=subprocess.DEVNULL, stdout=log_file, stderr=subprocess.STDOUT, cwd=ROOT,
              env=env, close_fds=True)
    if os.name == "nt":
        flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
        try:
            return subprocess.Popen(cmd, creationflags=flags | CREATE_BREAKAWAY_FROM_JOB, **kw)
        except OSError:          # started inside a job that does not allow breaking away
            return subprocess.Popen(cmd, creationflags=flags, **kw)
    return subprocess.Popen(cmd, start_new_session=True, **kw)


def spawn_console(cmd, env):
    """Attached to this console: its output shows here, Ctrl+C reaches it."""
    return subprocess.Popen(cmd, cwd=ROOT, env=env)


def supervise(proc, rep):
    rep.info("The server runs in this window. To stop it, close the window, press Ctrl+C, or use "
             "Stop ChartDesk in the app (Settings > About).")
    try:
        return proc.wait()           # also ends when the app stops the server (POST /api/shutdown: code 0)
    except KeyboardInterrupt:                  # the server got the Ctrl+C too and is stopping
        try:
            return proc.wait(10)
        except (subprocess.TimeoutExpired, KeyboardInterrupt):
            proc.kill()
            return proc.wait()


# ============================================================================================
# OPEN THE APP: the only place that decides how ChartDesk is shown (item 53).
# An app window with no browser chrome: Edge, then Chrome (then Chromium on Linux), started with
# --app=<url>?app=1 (the page then hides "Get the desktop app" and remembers it for the window's
# session). When none is installed, or none can be started, the default browser opens <url>.
# --dry-run prints exactly what would be run, on one line that starts with "OPEN " (the command
# line of the first app-window browser, or the bare URL for the default browser).
# The browser runs with the user's own profile everywhere (no --user-data-dir), so the app window
# has the user's sign-ins and extensions, as on Windows.
# macOS (final audit, part MAC): through Launch Services, `open -na "<bundle>" --args --app=<url>`
# (-n: a new instance even when the browser runs, else `open` only brings it forward and drops the
# arguments; that instance hands the window to the running browser and quits). Not the bundle's
# binary directly: a browser started as a child of ChartDesk.app would count ChartDesk as its
# "responsible" app, so its privacy prompts (Downloads folder, camera, ...) would name ChartDesk.
# `open` is waited for (OPEN_TIMEOUT) and a non-zero exit tries the next browser.
# Test-only environment variable CHARTDESK_TEST_BROWSER: "none" = act as if no Edge/Chrome were
# installed; a JSON list = use that command instead of the browsers found (the --app=... argument
# is appended), e.g. a fake browser that records its arguments, or a real one with a throwaway
# --user-data-dir.
# ============================================================================================
APP_WINDOW_PARAM = "app=1"
TEST_BROWSER_ENV = "CHARTDESK_TEST_BROWSER"
DETACHED_PROCESS = 0x00000008

WINDOWS_BROWSERS = (   # (name, App Paths key, known install locations)
    ("Edge", "msedge.exe", (r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe",
                            r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
                            r"%LOCALAPPDATA%\Microsoft\Edge\Application\msedge.exe")),
    ("Chrome", "chrome.exe", (r"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
                              r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
                              r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe")),
)
MAC_BROWSERS = (("Edge", "Microsoft Edge"), ("Chrome", "Google Chrome"))
MAC_OPEN = "/usr/bin/open"
OPEN_TIMEOUT = 30
LINUX_BROWSERS = (("Edge", ("microsoft-edge", "microsoft-edge-stable")),
                  ("Chrome", ("google-chrome", "google-chrome-stable")),
                  ("Chromium", ("chromium", "chromium-browser")))


def app_window_url(url):
    """The URL for an app window: ?app=1 added once."""
    base, _, frag = url.partition("#")
    if APP_WINDOW_PARAM in base.partition("?")[2].split("&"):
        return url
    base += ("&" if "?" in base else "?") + APP_WINDOW_PARAM
    return base + ("#" + frag if frag else "")


def _expand(path, env):
    """%NAME% from env (left as it is when unset, so the caller can skip the path)."""
    return re.sub(r"%([^%]+)%", lambda m: env.get(m.group(1), m.group(0)), path)


def windows_app_path(exe_name):
    """The App Paths registry entry for exe_name (HKCU, then HKLM), or None."""
    try:
        import winreg
    except ImportError:
        return None
    key = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths" + "\\" + exe_name
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(hive, key) as k:
                value, _ = winreg.QueryValueEx(k, None)
        except OSError:
            continue
        if isinstance(value, str) and value.strip():
            return value.strip().strip('"')
    return None


def browser_candidates(platform=None, env=None, isfile=os.path.isfile, which=None, app_path=None,
                       home=None):
    """[(name, command)] of the app-window browsers installed here, Edge first; the command is
    [executable] (Windows, Linux) or [open, -na, <bundle>, --args] (macOS); --app=... is appended."""
    import shutil
    platform = platform or sys.platform
    env = os.environ if env is None else env
    which = which or shutil.which
    app_path = app_path or windows_app_path
    out, seen = [], set()

    def add(name, exe, cmd=None):
        key = os.path.normcase(exe)
        if key not in seen:
            seen.add(key)
            out.append((name, cmd or [exe]))

    if platform.startswith("win"):
        for name, exe_name, known in WINDOWS_BROWSERS:
            hits = [p for p in [app_path(exe_name), *(_expand(k, env) for k in known)]
                    if p and "%" not in p and isfile(p)]
            if hits:
                add(name, hits[0])
    elif platform == "darwin":
        home = home or os.path.expanduser("~")
        for name, app in MAC_BROWSERS:
            for base in ("/Applications", home.rstrip("/") + "/Applications"):
                bundle = f"{base}/{app}.app"
                if isfile(f"{bundle}/Contents/MacOS/{app}"):
                    add(name, bundle, [MAC_OPEN, "-na", bundle, "--args"])
                    break
    else:
        for name, commands in LINUX_BROWSERS:
            for c in commands:
                exe = which(c)
                if exe:
                    add(name, exe)
                    break
    return out


def browser_override(env=None):
    """CHARTDESK_TEST_BROWSER (tests only): None when unset, else [] or [("Test browser", command)]."""
    env = os.environ if env is None else env
    raw = (env.get(TEST_BROWSER_ENV) or "").strip()
    if not raw:
        return None
    if raw.lower() == "none":
        return []
    try:
        cmd = json.loads(raw)
    except ValueError:
        cmd = None
    if not (isinstance(cmd, list) and cmd and all(isinstance(a, str) and a for a in cmd)):
        raise UsageError(f'{TEST_BROWSER_ENV} must be "none" or a JSON list of strings')
    return [("Test browser", cmd)]


def app_commands(url, candidates):
    """[(name, command)] that open `url` as an app window, in the order they are tried."""
    target = app_window_url(url)
    return [(name, [*cmd, f"--app={target}"]) for name, cmd in candidates]


def describe_command(cmd):
    return subprocess.list2cmdline(cmd) if os.name == "nt" else " ".join(shlex.quote(a) for a in cmd)


def spawn_browser(cmd, run=None):
    """Start the browser so it outlives this launcher: no console, no inherited handles. macOS's
    `open` hands the start to Launch Services and returns: it is waited for (`run`, tests pass a
    stand-in), and its failure (no such app, ...) raises OSError so open_app() tries the next."""
    if cmd and cmd[0] == MAC_OPEN:
        try:
            p = (run or subprocess.run)(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.PIPE, timeout=OPEN_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise OSError(f"open did not answer within {OPEN_TIMEOUT} s") from None
        if p.returncode != 0:
            err = (p.stderr or b"").decode("utf-8", "replace").strip().splitlines()
            raise OSError(f"open exited with code {p.returncode}" + (f": {err[-1]}" if err else ""))
        return p
    kw = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
              close_fds=True)
    if os.name == "nt":
        flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        try:
            return subprocess.Popen(cmd, creationflags=flags | CREATE_BREAKAWAY_FROM_JOB, **kw)
        except OSError:          # started inside a job that does not allow breaking away
            return subprocess.Popen(cmd, creationflags=flags, **kw)
    return subprocess.Popen(cmd, start_new_session=True, **kw)


def default_browser_open(url):
    import webbrowser
    return webbrowser.open(url)


def open_app(url, dry_run, rep, candidates=None, spawn=None, fallback=None, ticket=None):
    """Show ChartDesk: an app window when Edge or Chrome is installed, else the default browser.
    ticket (security pass): a single-use unlock ticket; it goes into the opened address as
    #cd-ticket=<ticket> and is never written to the launcher's output."""
    shown = url
    if ticket and not dry_run:
        url = url + cdaccess.TICKET_PREFIX + ticket

    def hide(text):
        return text.replace(ticket, "...") if ticket else text
    if candidates is None:
        try:
            candidates = browser_override()
        except UsageError as e:
            rep.error(str(e))
            return False
        if candidates is None:
            candidates = browser_candidates()
    cmds = app_commands(url, candidates)
    if dry_run:
        rep.info("OPEN " + (describe_command(cmds[0][1]) if cmds else url))
        return True
    for name, cmd in cmds:
        try:
            proc = (spawn or spawn_browser)(cmd)
        except OSError as e:
            rep.info(f"{name} could not be started ({e}); trying the next way to open ChartDesk")
            continue
        pid = getattr(proc, "pid", None)          # none for macOS's `open` (it has finished)
        rep.info(f"Opened ChartDesk in a {name} app window" + (f" (process {pid})" if pid else "")
                 + f": {hide(describe_command(cmd))}")
        return True
    rep.info(f"Opening {shown} in the default browser")
    try:
        return bool((fallback or default_browser_open)(url))
    except Exception:  # noqa: BLE001 - report it instead of a traceback nobody sees
        return False


def not_this_copy_message(port):
    return (f"Port {port} is answered by a ChartDesk that does not use this copy's data folder: "
            f"another copy, an older version still running, or another program posing as ChartDesk. "
            f"Nothing was opened. Stop that one first (in its window: Settings > About > Stop "
            f"ChartDesk; or restart the computer), then start ChartDesk again. To run this copy "
            f"beside it, give it another port: {launch_command_hint()} --port {cdprobe.other_port(port)}")


def unlock_ticket(args, data, rep, verify=None, request=None, probe=None):
    """Security pass (server/access.py). (True, ticket or None) once the server on the port has
    proved it holds this data folder's access token; (False, None), after saying so, when it has
    not. The ticket lets the browser about to open fetch the token once (none for --dry-run and
    --server-only, which open nothing)."""
    token = cdaccess.read_token(data)
    if not (verify or cdprobe.verify)(args.port, token):
        # Refuse only what still claims to be ChartDesk and cannot prove it. A server that has
        # just been stopped (nothing answers, or it answers 503 while it winds down) is no
        # impostor: go on as before the token existed, without a ticket (nothing secret is sent).
        if (probe or cdprobe.probe)(args.port, timeout=2.0, connect_timeout=0.5)[0] != "chartdesk":
            return True, None
        rep.error(not_this_copy_message(args.port))
        return False, None
    if args.dry_run or args.server_only:
        return True, None
    return True, (request or cdprobe.request_ticket)(args.port, token)


def finish(args, url, rep, data=None):
    ticket = None
    if data is not None:
        ok, ticket = unlock_ticket(args, data, rep)
        if not ok:
            return EXIT_PORT_TAKEN
    if args.server_only:
        rep.info("Not opening the app (--server-only).")
        return EXIT_OK
    if open_app(url, args.dry_run, rep, ticket=ticket):
        return EXIT_OK
    rep.error(f"ChartDesk is running, but the browser could not be opened. Open {url} yourself.")
    return EXIT_NO_BROWSER


# ---- main ---------------------------------------------------------------------------------------
def run(argv, rep):
    rep.gui = rep.gui or "--gui" in argv      # before parsing: a bad option must reach the dialog too
    if sys.version_info < MIN_PYTHON:
        rep.error(too_old_message())
        return EXIT_USAGE
    try:
        args = parse_args(argv)
    except UsageError as e:
        rep.error(f"ChartDesk launcher: {e}. Options: --port N, --userdata DIR, --dry-run, "
                  f"--server-only, --console, --wait SECONDS.")
        return EXIT_USAGE
    rep.gui = args.gui
    url = cdprobe.app_url(args.port)
    data = data_dir(args.userdata)
    if os.path.exists(data) and not os.path.isdir(data):
        rep.error(f"ChartDesk's data folder {data} is a file, not a folder.")
        return EXIT_USAGE

    state, info = port_state(args.port)
    if state == "chartdesk":
        rep.info(f"ChartDesk is already running at {url}")
        if args.console:
            rep.info("It was started elsewhere, so its output is not shown in this window.")
        return finish(args, url, rep, data)
    if state == "other":
        rep.error(port_taken_message(args.port, info))
        return EXIT_PORT_TAKEN

    cmd = server_command(server_python(args.console), args.port, args.userdata)
    env = dict(os.environ)
    log = start = None
    rep.info(f"Starting the ChartDesk server: {subprocess.list2cmdline(cmd)}")
    t0 = time.monotonic()
    if args.console:
        try:
            proc = spawn_console(cmd, env)
        except OSError as e:
            rep.error(f"ChartDesk could not start its server ({e}).")
            return EXIT_USAGE
    else:
        env["PYTHONIOENCODING"] = "utf-8"       # a non-ASCII data folder path must not crash a print
        log = os.path.join(data, LOG_NAME)
        try:
            f, start = open_log(log)
        except OSError:
            # Audit fix: a locked/read-only log must not stop the app; run without a log file.
            import io
            f, start = io.BytesIO(), 0
            log = None
        with f:
            f.write(f"=== {time.strftime('%Y-%m-%d %H:%M:%S')} launcher: "
                    f"{subprocess.list2cmdline(cmd)} ===\n".encode("utf-8"))
            f.flush()
            try:
                proc = spawn_hidden(cmd, f, env)
            except OSError as e:
                rep.error(f"ChartDesk could not start its server ({e}).")
                return EXIT_USAGE
        if log:
            rep.info(f"Server output: {log}")
    result, detail = wait_ready(proc, args.port, args.wait)
    ms = round((time.monotonic() - t0) * 1000)
    if result == "ready":
        if proc.poll() is None:
            rep.info(f"ChartDesk server started (process {proc.pid}); it answered after {ms} ms")
        else:
            rep.info(f"Another copy of ChartDesk started on port {args.port} at the same time; using it")
        code = finish(args, url, rep, data)
        if args.console and proc.poll() is None:
            return supervise(proc, rep) or code
        return code
    if result == "exited":
        rep.error(start_failed_message(detail, log_tail(log, start) if log else "", log))
        return EXIT_NO_SERVER
    where = f" Server output: {log}" if log else ""
    rep.error(f"The ChartDesk server did not answer within {args.wait:g} s. It may still be "
              f"starting: try {url} in a moment.{where}")
    return EXIT_NO_SERVER


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    for s in (sys.stdout, sys.stderr):
        if s is not None and hasattr(s, "reconfigure"):
            try:
                s.reconfigure(errors="backslashreplace")
            except (OSError, ValueError):
                pass
    rep = Reporter(gui="--gui" in argv)
    code = run(argv, rep)
    # a console window opened by a double-click must not vanish before the message is read
    if (code not in (EXIT_OK,) and "--console" in argv and "--dry-run" not in argv
            and "--no-browser" not in argv and sys.stdin is not None and sys.stdin.isatty()):
        try:
            input("Press Enter to close this window.")
        except (EOFError, KeyboardInterrupt):
            pass
    return code


if __name__ == "__main__":
    sys.exit(main())
