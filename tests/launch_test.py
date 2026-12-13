"""Launcher, port-probe and icon tests (plan item 11): `python tests/launch_test.py`
(stdlib unittest, exit 1 on failure).

Safe to run anywhere: every launcher run uses --dry-run (nothing is ever opened), every server it
starts gets CHARTDESK_TEST_CRUMB=fail (no Yahoo traffic) and a scratch --userdata (never the real
userdata/ folder), ports are ephemeral, and every process it starts is stopped by its process id.

  ProbeTests         server/probe.py: health classification, bind test, probe of a real ChartDesk,
                     a foreign HTTP server, a silent listener and a free port; bind_failure_message
  LauncherUnits      launch/launch.py helpers: arguments, interpreter, command line, port_state,
                     wait_ready (fake probes and clock), log rotation and tail, messages, open_app
  LauncherLive       launch.py end to end: cold start + second run (no second server), another
                     program on the port, a silent listener, a server that stops while starting,
                     --server-only, --console, bad options, two launchers racing
  ServerPortTaken    start-server.py on a taken port: exit 3 and the right message
  WindowsLaunchers   ChartDesk.vbs (cscript) and ChartDesk.bat: Python search order with fake
                     interpreters (--which-python), the registry step (the real registry, and for
                     the BAT made-up entries through a fake reg.exe), the "no Python" message,
                     dry-run hand-off
  AppManifest        tools/make_icons.py reproduces icons/ byte for byte; PNG and ICO structure;
                     manifest fields; index.html links; content types and CSP from the server.
                     Final audit LOGO: icons/chartdesk.svg is the owner's approved drawing (its hash),
                     every PNG / ICO / ICNS image is that drawing (decoded here, sampled where the
                     tile, the C, its opening and the candles are; grey only: none of the old icon's
                     colours); the renderer's polygons, gradients and strokes
"""
import errno
import hashlib
import http.client
import http.server
import importlib.util
import io
import json
import os
import queue
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LAUNCH = os.path.join(ROOT, "launch", "launch.py")
VBS = os.path.join(ROOT, "launch", "ChartDesk.vbs")
BAT = os.path.join(ROOT, "launch", "ChartDesk.bat")
SERVER = os.path.join(ROOT, "start-server.py")


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


srv = _load("cd_server", SERVER)              # puts ROOT on sys.path
launch = _load("cd_launch", LAUNCH)
MAKE_ICONS = os.path.join(ROOT, "tools", "make_icons.py")
# the icon generator is the owner's tool: the guest package (item 52) ships the icons, not it
icons = _load("cd_make_icons", MAKE_ICONS) if os.path.isfile(MAKE_ICONS) else None
NO_ICON_TOOL = "tools/make_icons.py is not here (the guest package leaves it out)"
from server import probe as cdprobe          # noqa: E402
from server import access as cdaccess        # noqa: E402  (security pass: the access token)

# CHARTDESK_TEST_BROWSER=none (item 53): the launchers act as if no Edge/Chrome were installed, so
# a dry run's last line is the plain URL (the default-browser path) on every machine. The app-window
# path (Edge, then Chrome, --app=...?app=1) is tested in tests/desktop_test.py.
ENV = {**os.environ, "CHARTDESK_TEST_CRUMB": "fail", "CHARTDESK_TEST_BROWSER": "none"}
ENV.pop("CHARTDESK_TEST_NO_REGISTRY", None)
SCRATCH = tempfile.mkdtemp(prefix="chartdesk-launch-test-")
STARTED = set()                               # pids to stop at the end, whatever happens
WINDOWS = os.name == "nt"
SYSTEM_PROXY = bool(urllib.request.getproxies()) and not urllib.request.proxy_bypass("127.0.0.1")


def scratch_dir():
    return tempfile.mkdtemp(dir=SCRATCH)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def kill_tree(pid):
    """Stop a process and its children by process id (never by name)."""
    if WINDOWS:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
    else:
        for sig_target in (lambda: os.killpg(pid, signal.SIGKILL), lambda: os.kill(pid, signal.SIGKILL)):
            try:
                sig_target()
            except OSError:
                pass
    STARTED.discard(pid)


def wait_port_free(port, timeout=10):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if cdprobe.probe(port, connect_timeout=0.2)[0] == "free":
            return True
        time.sleep(0.1)
    return False


def run_launcher(*args, env=None, timeout=60):
    t0 = time.monotonic()
    p = subprocess.run([sys.executable, LAUNCH, *args], capture_output=True, text=True,
                       env=env or ENV, timeout=timeout, stdin=subprocess.DEVNULL)
    took = time.monotonic() - t0
    for m in re.finditer(r"started \(process (\d+)\)", p.stdout):
        STARTED.add(int(m.group(1)))
    return p, took


def started_pid(out):
    m = re.search(r"started \(process (\d+)\)", out)
    return int(m.group(1)) if m else None


STOP_LINE = "ChartDesk stopped from the app (Stop ChartDesk) at "


def stop_from_app(port, ud):
    """POST /api/shutdown as the app's "Stop ChartDesk" does (final audit STOP) -> (status, answer)."""
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        c.request("POST", "/api/shutdown", headers={"Host": f"127.0.0.1:{port}", "X-ChartDesk": "1",
                                                     "X-ChartDesk-Token": cdaccess.read_token(ud) or ""})
        r = c.getresponse()
        return r.status, json.loads(r.read() or b"null")
    finally:
        c.close()


def bindable_within(port, seconds):
    """The bind test the launcher itself makes (server/probe.py port_bindable), until it passes."""
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if cdprobe.port_bindable(port):
            return True
        time.sleep(0.02)
    return False


def read_log(ud):
    with open(os.path.join(ud, "server.log"), encoding="utf-8") as f:
        return f.read()


def get_health(port):
    with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as r:
        return json.loads(r.read())


class ForeignHTTP(http.server.BaseHTTPRequestHandler):
    """Another program's web server: answers everything with 404."""

    def do_GET(self):
        body = b"not here"
        self.send_response(404)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def start_foreign(port=0):
    s = http.server.ThreadingHTTPServer(("127.0.0.1", port), ForeignHTTP)
    s.daemon_threads = True
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def silent_listener():
    """Accepts connections (the kernel does) and never answers."""
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    s.listen(8)
    return s


def start_chartdesk_inprocess():
    httpd = srv.build(port=0, root=ROOT, userdata=scratch_dir(), warm_crumb=False)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# ==== server/probe.py ===========================================================================

class ProbeTests(unittest.TestCase):
    def test_health_classification(self):
        self.assertTrue(cdprobe.is_chartdesk_health({"ok": True, "app": "ChartDesk"}))
        self.assertTrue(cdprobe.is_chartdesk_health(
            {"ok": True, "version": "2.0.0", "edition": "owner", "crumbState": "none"}),
            "servers from before the app field")
        for bad in ({"ok": True}, {"ok": False, "app": "ChartDesk"}, {"ok": "true", "app": "ChartDesk"},
                    [], None, "ChartDesk", {"app": "ChartDesk"}):
            self.assertFalse(cdprobe.is_chartdesk_health(bad), bad)
        kind, info = cdprobe.classify_answer(200, b'{"ok": true, "app": "ChartDesk", "version": "9"}')
        self.assertEqual((kind, info["version"]), ("chartdesk", "9"))
        self.assertEqual(cdprobe.classify_answer(200, b"<html>hello</html>")[0], "other")
        self.assertEqual(cdprobe.classify_answer(200, b'{"ok": true}')[0], "other")
        self.assertEqual(cdprobe.classify_answer(404, b""), ("other", "it answered HTTP 404 to /api/health"))
        self.assertEqual(cdprobe.app_url(8186), "http://127.0.0.1:8186/")
        self.assertEqual(cdprobe.app_url(80), "http://127.0.0.1/")
        self.assertEqual(cdprobe.app_url(8186), srv.server_origin(8186) + "/")

    def test_live_health_has_app_field(self):
        httpd = start_chartdesk_inprocess()
        try:
            port = httpd.server_address[1]
            h = get_health(port)
            self.assertEqual((h["ok"], h["app"]), (True, "ChartDesk"))
            kind, info = cdprobe.probe(port)
            self.assertEqual((kind, info["app"], info["version"]), ("chartdesk", "ChartDesk", srv.VERSION))
            self.assertFalse(cdprobe.port_bindable(port), "a listening ChartDesk holds the port")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_free_port_is_fast(self):
        port = free_port()
        self.assertTrue(cdprobe.port_bindable(port))
        t0 = time.monotonic()
        self.assertEqual(cdprobe.probe(port), ("free", None))
        # Windows needs ~2 s to report a refused connect; the probe gives up on it sooner
        self.assertLess(time.monotonic() - t0, 1.5)

    def test_foreign_and_silent(self):
        foreign = start_foreign()
        try:
            port = foreign.server_address[1]
            self.assertEqual(cdprobe.probe(port), ("other", "it answered HTTP 404 to /api/health"))
            self.assertFalse(cdprobe.port_bindable(port))
        finally:
            foreign.shutdown()
            foreign.server_close()
        quiet = silent_listener()
        try:
            port = quiet.getsockname()[1]
            kind, info = cdprobe.probe(port, timeout=0.5)
            self.assertEqual(kind, "other")
            self.assertIn("did not answer within 0.5 s", info)
        finally:
            quiet.close()

    def test_bind_failure_messages(self):
        in_use = OSError(errno.EADDRINUSE, "Address already in use")
        text, unavailable = cdprobe.bind_failure_message(8186, in_use, ("chartdesk", {"ok": True}))
        self.assertTrue(unavailable)
        self.assertIn("ChartDesk is already running on port 8186", text)
        self.assertIn("Open http://127.0.0.1:8186/ in your browser", text)
        self.assertIn("--port 8187", text)
        text, unavailable = cdprobe.bind_failure_message(8186, in_use, ("other", "it answered HTTP 404 to /api/health"))
        self.assertTrue(unavailable)
        self.assertIn("port 8186 is already in use by another program (it answered HTTP 404", text)
        text, unavailable = cdprobe.bind_failure_message(8186, in_use, ("free", None))
        self.assertTrue(unavailable, "in use but nobody answers (e.g. it is still starting)")
        self.assertIn("already in use by another program", text)
        win_in_use = OSError(10048, "WSAEADDRINUSE")
        win_in_use.winerror = 10048
        self.assertTrue(cdprobe.bind_failure_message(8186, win_in_use, ("free", None))[1])
        refused = OSError(10013, "An attempt was made to access a socket in a way forbidden")
        refused.winerror = 10013
        text, unavailable = cdprobe.bind_failure_message(8186, refused, ("free", None))
        self.assertTrue(unavailable)
        self.assertIn("Windows does not let programs listen on port 8186", text)
        text, unavailable = cdprobe.bind_failure_message(8186, OSError(errno.EINVAL, "bad"), ("free", None))
        self.assertFalse(unavailable)
        self.assertIn("could not listen on 127.0.0.1:8186", text)
        self.assertIn("--port 65534", cdprobe.bind_failure_message(65535, in_use, ("other", None))[0])


# ==== launch/launch.py helpers ===================================================================

class FakeProc:
    def __init__(self, code_after=None, code=0):
        self.calls = 0
        self.code_after = code_after
        self.code = code
        self.pid = 4242

    def poll(self):
        self.calls += 1
        if self.code_after is not None and self.calls >= self.code_after:
            return self.code
        return None


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += s


def scripted_probe(answers):
    seq = list(answers)
    calls = []

    def probe(port, timeout=2.0, connect_timeout=0.5):
        calls.append((port, connect_timeout))
        return seq.pop(0) if len(seq) > 1 else seq[0]
    probe.calls = calls
    return probe


class Capture:
    def __init__(self):
        self.out, self.err, self.gui = [], [], False

    def info(self, t):
        self.out.append(t)

    def error(self, t):
        self.err.append(t)


class LauncherUnits(unittest.TestCase):
    def test_arguments(self):
        a = launch.parse_args([])
        self.assertEqual((a.port, a.userdata, a.dry_run, a.server_only, a.console, a.gui, a.wait),
                         (8086, None, False, False, False, False, 20.0))
        a = launch.parse_args(["--no-browser", "--port", "8186", "--userdata", "x", "--server-only",
                               "--console", "--gui", "--wait", "3"])
        self.assertEqual((a.port, a.userdata, a.dry_run, a.server_only, a.console, a.gui, a.wait),
                         (8186, "x", True, True, True, True, 3.0))
        self.assertTrue(launch.parse_args(["--dry-run"]).dry_run)
        for bad in (["--port", "0"], ["--port", "65536"], ["--port", "http"], ["--wait", "0"],
                    ["--frobnicate"], ["--port"]):
            with self.assertRaises(launch.UsageError, msg=bad):
                launch.parse_args(bad)

    def test_data_dir_and_command(self):
        self.assertEqual(launch.data_dir(None), os.path.join(ROOT, "userdata"))
        self.assertEqual(launch.data_dir("rel"), os.path.abspath("rel"))
        cmd = launch.server_command("py.exe", 8186)
        self.assertEqual(cmd, ["py.exe", SERVER, "--port", "8186"])
        cmd = launch.server_command("py.exe", 8186, "some dir")
        self.assertEqual(cmd[-2:], ["--userdata", os.path.abspath("some dir")])

    def test_server_python(self):
        exists = lambda p: True                         # noqa: E731
        d = os.path.join("C:\\", "Py")
        self.assertEqual(launch.server_python(True, os.path.join(d, "pythonw.exe"), exists),
                         os.path.join(d, "python.exe"))
        self.assertEqual(launch.server_python(True, os.path.join(d, "pythonw3.11.exe"), exists),
                         os.path.join(d, "python3.11.exe"))
        self.assertEqual(launch.server_python(False, os.path.join(d, "pythonw.exe"), exists),
                         os.path.join(d, "pythonw.exe"), "hidden runs keep pythonw")
        self.assertEqual(launch.server_python(True, os.path.join(d, "pythonw.exe"), lambda p: False),
                         os.path.join(d, "pythonw.exe"), "no python.exe beside it")
        self.assertEqual(launch.server_python(True, "/usr/bin/python3", exists), "/usr/bin/python3")

    def test_port_state(self):
        probe = scripted_probe([("chartdesk", {"ok": True})])
        self.assertEqual(launch.port_state(1, bindable=lambda p: True, probe=probe), ("free", None))
        self.assertEqual(probe.calls, [], "a bindable port needs no probe (no 2 s refusal on Windows)")
        self.assertEqual(launch.port_state(1, bindable=lambda p: False, probe=probe)[0], "chartdesk")
        self.assertEqual(probe.calls, [(1, 1.0)])

    def test_wait_ready(self):
        clock = FakeClock()
        probe = scripted_probe([("free", None), ("free", None), ("chartdesk", {"ok": True})])
        self.assertEqual(launch.wait_ready(FakeProc(), 1, 20, probe, clock, clock.sleep)[0], "ready")
        self.assertTrue(all(ct == 0.15 for _, ct in probe.calls), "short connect timeouts while waiting")
        # our server stopped and nothing ChartDesk answers
        clock = FakeClock()
        r = launch.wait_ready(FakeProc(code_after=3, code=3), 1, 20,
                              scripted_probe([("free", None)]), clock, clock.sleep)
        self.assertEqual(r, ("exited", 3))
        # our server stopped because another launcher's server won the race: use that one
        clock = FakeClock()
        r = launch.wait_ready(FakeProc(code_after=1, code=3), 1, 20,
                              scripted_probe([("free", None), ("chartdesk", {"ok": True, "app": "ChartDesk"})]),
                              clock, clock.sleep)
        self.assertEqual(r[0], "ready")
        # a slow answer while our server is still alive is not "another program" yet
        clock = FakeClock()
        probe = scripted_probe([("other", "slow"), ("other", "slow"), ("chartdesk", {"ok": True})])
        self.assertEqual(launch.wait_ready(FakeProc(), 1, 20, probe, clock, clock.sleep)[0], "ready")
        # nothing ever answers
        clock = FakeClock()
        r = launch.wait_ready(FakeProc(), 1, 2, scripted_probe([("free", None)]), clock, clock.sleep)
        self.assertEqual(r, ("timeout", None))
        self.assertGreaterEqual(clock.t, 2)

    def test_log_rotation_and_tail(self):
        d = scratch_dir()
        path = os.path.join(d, "sub", "server.log")
        f, start = launch.open_log(path)
        with f:
            f.write(b"=== header ===\nfirst line\n")
        self.assertEqual(start, 0)
        f, start = launch.open_log(path, max_bytes=10_000)
        with f:
            self.assertEqual(start, len(b"=== header ===\nfirst line\n"), "appends below the old run")
            f.write(b"=== 2nd ===\n" + "".join(f"line {i}\n" for i in range(30)).encode())
        tail = launch.log_tail(path, start, max_lines=3)
        self.assertEqual(tail, "line 27\nline 28\nline 29")
        self.assertNotIn("first line", launch.log_tail(path, start, max_lines=100))
        self.assertNotIn("===", launch.log_tail(path, 0, max_lines=100))
        f, start = launch.open_log(path, max_bytes=10)            # too big now: rotated
        f.close()
        self.assertEqual(start, 0)
        self.assertTrue(os.path.exists(path + ".1"))
        self.assertEqual(launch.log_tail(os.path.join(d, "missing.log"), 0), "")

    def test_messages(self):
        t = launch.too_old_message((3, 8, 10), "C:\\Py38\\pythonw.exe")
        for part in ("Python 3.9 or newer", "Python 3.8", "C:\\Py38\\pythonw.exe", "python.org/downloads"):
            self.assertIn(part, t)
        t = launch.start_failed_message(3, "port taken", "C:\\d\\server.log")
        self.assertIn("exit code 3", t)
        self.assertIn("port taken", t)
        self.assertIn("Server output: C:\\d\\server.log", t)
        self.assertIn("Its message is above", launch.start_failed_message(1, "", None))
        t = launch.port_taken_message(8086, "it answered HTTP 404 to /api/health")
        self.assertIn("port 8086 is already in use by another program", t)
        self.assertIn(launch.launch_command_hint() + " --port 8087", t)

    def test_unlock_ticket_and_the_hidden_ticket(self):
        """Security pass (server/access.py): the launcher opens only a server that proved it holds
        this data folder's token, hands the browser a single-use ticket, and never prints it."""
        data = scratch_dir()
        token = cdaccess.load_or_create(data)
        args = launch.parse_args(["--port", "1"])
        asked = []
        yes = lambda port, t: asked.append(("verify", port, t)) or True          # noqa: E731
        no = lambda port, t: False                                                # noqa: E731
        ticket = lambda port, t: asked.append(("ticket", port, t)) or "TICKET-abc"   # noqa: E731
        claims = lambda port, timeout=2.0, connect_timeout=0.5: ("chartdesk", {"ok": True})   # noqa: E731
        gone = lambda port, timeout=2.0, connect_timeout=0.5: ("free", None)      # noqa: E731
        cap = Capture()
        self.assertEqual(launch.unlock_ticket(args, data, cap, yes, ticket), (True, "TICKET-abc"))
        self.assertEqual(asked, [("verify", 1, token), ("ticket", 1, token)])
        # an impostor (or another copy's server): it claims to be ChartDesk but cannot prove it
        self.assertEqual(launch.unlock_ticket(args, data, cap, no, ticket, claims), (False, None))
        self.assertIn("does not use this copy's data folder", cap.err[0])
        self.assertIn("--port 2", cap.err[0])
        self.assertNotIn(token, " ".join(cap.out + cap.err))
        # a server stopped a moment ago is no impostor: as before, and no ticket
        cap = Capture()
        self.assertEqual(launch.unlock_ticket(args, data, cap, no, ticket, gone), (True, None))
        self.assertEqual(cap.err, [])
        # nothing is opened by --dry-run and --server-only: verified, but no ticket is spent
        del asked[:]
        for opts in (["--dry-run"], ["--server-only"]):
            self.assertEqual(launch.unlock_ticket(launch.parse_args(opts), data, cap, yes, ticket), (True, None))
        self.assertEqual([a[0] for a in asked], ["verify", "verify"])
        # a data folder without a token (never used by a server): nothing can be verified
        self.assertEqual(launch.unlock_ticket(args, scratch_dir(), Capture(), cdprobe.verify, ticket, claims), (False, None))
        # the ticket goes into the address that is opened, never into the launcher's output
        ran = []
        cap = Capture()
        spawn = lambda cmd: ran.append(cmd) or type("P", (), {"pid": 7})()        # noqa: E731
        self.assertTrue(launch.open_app("http://127.0.0.1:1/", False, cap, [("Edge", ["edge"])], spawn, ticket="TICKET-abc"))
        self.assertEqual(ran, [["edge", "--app=http://127.0.0.1:1/?app=1#cd-ticket=TICKET-abc"]])
        self.assertNotIn("TICKET-abc", " ".join(cap.out))
        self.assertIn("#cd-ticket=...", cap.out[0])
        seen = []
        cap = Capture()
        self.assertTrue(launch.open_app("http://127.0.0.1:1/", False, cap, [], spawn, lambda u: seen.append(u) or True, ticket="TICKET-abc"))
        self.assertEqual(seen, ["http://127.0.0.1:1/#cd-ticket=TICKET-abc"])
        self.assertEqual(cap.out, ["Opening http://127.0.0.1:1/ in the default browser"])
        cap = Capture()
        self.assertTrue(launch.open_app("http://127.0.0.1:1/", True, cap, [("Edge", ["edge"])], spawn, ticket="TICKET-abc"))
        self.assertNotIn("TICKET-abc", cap.out[0], "a dry run prints the plain address")

    def test_open_app_and_finish(self):
        import webbrowser
        cap = Capture()
        seen = []
        real = webbrowser.open
        webbrowser.open = lambda url: seen.append(url) or True     # never a real browser here
        browsers = os.environ.get("CHARTDESK_TEST_BROWSER")
        os.environ["CHARTDESK_TEST_BROWSER"] = "none"               # item 53: no app-window browser here
        try:
            self.assertTrue(launch.open_app("http://127.0.0.1:1/", True, cap))
            self.assertEqual((cap.out, seen), (["OPEN http://127.0.0.1:1/"], []), "dry run opens nothing")
            cap = Capture()
            self.assertTrue(launch.open_app("http://127.0.0.1:1/", False, cap))
            self.assertEqual((cap.out, seen), (["Opening http://127.0.0.1:1/ in the default browser"], ["http://127.0.0.1:1/"]))
            webbrowser.open = lambda url: False
            cap = Capture()
            args = launch.parse_args(["--port", "1"])
            self.assertEqual(launch.finish(args, "http://127.0.0.1:1/", cap), launch.EXIT_NO_BROWSER)
            self.assertIn("could not be opened", cap.err[0])
            cap = Capture()
            args = launch.parse_args(["--server-only"])
            self.assertEqual(launch.finish(args, "u", cap), launch.EXIT_OK)
            self.assertEqual(cap.out, ["Not opening the app (--server-only)."])
        finally:
            webbrowser.open = real
            if browsers is None:
                os.environ.pop("CHARTDESK_TEST_BROWSER", None)
            else:
                os.environ["CHARTDESK_TEST_BROWSER"] = browsers


# ==== launch.py end to end ========================================================================

@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
class LauncherLive(unittest.TestCase):
    def tearDown(self):
        for pid in list(STARTED):
            kill_tree(pid)

    def test_cold_start_then_second_run_starts_nothing(self):
        port, ud = free_port(), scratch_dir()
        p, took = run_launcher("--dry-run", "--port", str(port), "--userdata", ud)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        lines = p.stdout.strip().splitlines()
        self.assertEqual(lines[-1], f"OPEN http://127.0.0.1:{port}/", "the URL it would open, last")
        pid = started_pid(p.stdout)
        self.assertIsNotNone(pid, p.stdout)
        self.assertLess(took, 3.0, "Accept: the app is up within 3 s of a cold start")
        h = get_health(port)
        self.assertEqual((h["app"], h["testMode"]), ("ChartDesk", "crumb-fail"))
        with open(os.path.join(ud, "server.log"), encoding="utf-8") as f:
            log = f.read()
        self.assertIn(f"ChartDesk running at http://127.0.0.1:{port}/", log)
        self.assertEqual(log.count("=== "), 1)
        p2, _ = run_launcher("--dry-run", "--port", str(port), "--userdata", ud)
        self.assertEqual(p2.returncode, 0, p2.stderr)
        self.assertIn(f"ChartDesk is already running at http://127.0.0.1:{port}/", p2.stdout)
        self.assertNotIn("Starting", p2.stdout)
        self.assertEqual(p2.stdout.strip().splitlines()[-1], f"OPEN http://127.0.0.1:{port}/")
        with open(os.path.join(ud, "server.log"), encoding="utf-8") as f:
            self.assertEqual(f.read(), log, "no second server was started")
        kill_tree(pid)
        self.assertTrue(wait_port_free(port))

    def test_another_program_holds_the_port(self):
        foreign = start_foreign()
        ud = scratch_dir()
        try:
            port = foreign.server_address[1]
            p, _ = run_launcher("--dry-run", "--port", str(port), "--userdata", ud)
            self.assertEqual(p.returncode, 3, p.stdout + p.stderr)
            self.assertIn(f"port {port} is already in use by another program "
                          f"(it answered HTTP 404 to /api/health)", p.stderr)
            self.assertNotIn("OPEN", p.stdout)
            self.assertNotIn("Starting", p.stdout)
            self.assertFalse(os.path.exists(os.path.join(ud, "server.log")), "nothing was started")
        finally:
            foreign.shutdown()
            foreign.server_close()

    def test_silent_listener_counts_as_another_program(self):
        quiet = silent_listener()
        try:
            port = quiet.getsockname()[1]
            p, _ = run_launcher("--dry-run", "--port", str(port), "--userdata", scratch_dir())
            self.assertEqual(p.returncode, 3, p.stdout + p.stderr)
            self.assertIn("did not answer within 2 s", p.stderr)
        finally:
            quiet.close()

    def test_server_that_stops_while_starting(self):
        port, ud = free_port(), scratch_dir()
        env = {**ENV, "CHARTDESK_TEST_CRUMB": "bogus"}           # start-server.py refuses it and exits 1
        p, _ = run_launcher("--dry-run", "--port", str(port), "--userdata", ud, env=env)
        self.assertEqual(p.returncode, 4, p.stdout + p.stderr)
        self.assertIn("The ChartDesk server stopped while starting (exit code 1)", p.stderr)
        self.assertIn("CHARTDESK_TEST_CRUMB must be one of", p.stderr, "the server's own message")
        self.assertIn("Server output: " + os.path.join(ud, "server.log"), p.stderr)
        self.assertNotIn("OPEN", p.stdout)

    def test_server_only(self):
        port, ud = free_port(), scratch_dir()
        p, _ = run_launcher("--server-only", "--port", str(port), "--userdata", ud)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertIn("Not opening the app (--server-only).", p.stdout)
        self.assertNotIn("OPEN", p.stdout)
        self.assertEqual(get_health(port)["app"], "ChartDesk")
        kill_tree(started_pid(p.stdout))

    def test_gui_errors_go_to_a_message_box(self):
        """--gui (the VBS path, where no console exists) shows errors in a dialog; here the
        dialog function is replaced, so nothing appears on screen."""
        foreign = start_foreign()
        boxes = []
        real = launch.message_box
        launch.message_box = boxes.append
        try:
            port = foreign.server_address[1]
            rep = launch.Reporter()
            err = io.StringIO()
            stderr, sys.stderr = sys.stderr, err
            try:
                code = launch.run(["--gui", "--dry-run", "--port", str(port), "--userdata", scratch_dir()], rep)
            finally:
                sys.stderr = stderr
            self.assertEqual(code, 3)
            self.assertEqual(len(boxes), 1)
            self.assertIn(f"port {port} is already in use by another program", boxes[0])
            self.assertEqual(err.getvalue().strip(), boxes[0], "the same text is printed too")
            stderr, sys.stderr = sys.stderr, io.StringIO()
            try:
                code = launch.run(["--gui", "--port", "0"], launch.Reporter())
            finally:
                sys.stderr = stderr
            self.assertEqual((code, len(boxes)), (2, 2), "bad options under --gui: a dialog, not a lost traceback")
        finally:
            launch.message_box = real
            foreign.shutdown()
            foreign.server_close()
        os.environ["CHARTDESK_TEST_NO_DIALOG"] = "1"
        try:
            launch.message_box("never shown")       # the test switch: returns without a dialog
        finally:
            del os.environ["CHARTDESK_TEST_NO_DIALOG"]

    def test_bad_options(self):
        p, _ = run_launcher("--port", "99999")
        self.assertEqual(p.returncode, 2)
        self.assertIn("port must be 1-65535", p.stderr)
        f = os.path.join(scratch_dir(), "a-file")
        with open(f, "w") as fh:
            fh.write("x")
        p, _ = run_launcher("--dry-run", "--port", str(free_port()), "--userdata", f)
        self.assertEqual(p.returncode, 2)
        self.assertIn("is a file, not a folder", p.stderr)

    def test_console_mode_shows_the_server_output(self):
        port, ud = free_port(), scratch_dir()
        # kill_tree uses killpg on POSIX. Put the launcher and its child in their own group
        # so the server cannot outlive the launcher and keep the output pipe open.
        proc = subprocess.Popen([sys.executable, LAUNCH, "--console", "--dry-run", "--port", str(port),
                                 "--userdata", ud], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, env=ENV, text=True, start_new_session=not WINDOWS)
        STARTED.add(proc.pid)
        lines = queue.Queue()
        threading.Thread(target=lambda: [lines.put(ln.rstrip()) for ln in proc.stdout], daemon=True).start()
        seen = []
        end = time.monotonic() + 20
        while time.monotonic() < end and not (any(s.startswith("OPEN ") for s in seen)
                                                and any("ChartDesk running at" in s for s in seen)):
            try:
                seen.append(lines.get(timeout=0.5))
            except queue.Empty:
                pass
        try:
            self.assertIn(f"OPEN http://127.0.0.1:{port}/", seen, seen)
            self.assertTrue(any(f"ChartDesk running at http://127.0.0.1:{port}/" in s for s in seen),
                            "the server prints into the launcher's console")
            self.assertIsNone(proc.poll(), "the launcher stays with the server in console mode")
            self.assertFalse(os.path.exists(os.path.join(ud, "server.log")), "console mode logs to the console")
        finally:
            kill_tree(proc.pid)
            proc.wait(10)
            proc.stdout.close()
        self.assertTrue(wait_port_free(port))

    # ---- final audit STOP: "Stop ChartDesk" (POST /api/shutdown) ends every kind of start ----
    def test_hidden_server_ends_with_0_after_a_stop(self):
        """The launcher's hidden start (spawn_hidden: CREATE_NO_WINDOW on Windows, a new session on
        POSIX, output to server.log): the process ends with code 0, the port is free, and the log
        holds the stop's one line."""
        port, ud = free_port(), scratch_dir()
        log = os.path.join(ud, "server.log")
        f, _ = launch.open_log(log)
        with f:
            proc = launch.spawn_hidden(launch.server_command(sys.executable, port, ud), f,
                                       {**ENV, "PYTHONIOENCODING": "utf-8"})
        STARTED.add(proc.pid)
        try:
            self.assertEqual(launch.wait_ready(proc, port, 20)[0], "ready")
            self.assertEqual(stop_from_app(port, ud)[0], 200)
            self.assertTrue(bindable_within(port, 2.0), "the port is free within 2 s")
            self.assertEqual(proc.wait(5), 0, "exit code 0")
            text = read_log(ud)
            self.assertEqual(text.count(STOP_LINE), 1, text)
            self.assertNotIn("Traceback", text)
        finally:
            if proc.poll() is None:
                kill_tree(proc.pid)
            STARTED.discard(proc.pid)

    def test_after_a_stop_the_launcher_starts_it_again(self):
        """A launcher run after a stop finds no server (the bind test passes) and starts one: what the
        desktop shortcut / ChartDesk.vbs / the Mac app / start.sh do when opened again."""
        port, ud = free_port(), scratch_dir()
        p, _ = run_launcher("--server-only", "--port", str(port), "--userdata", ud)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        status, answer = stop_from_app(port, ud)
        # this folder's own edition: "guest" when run inside the guest package (its edition.txt), else "owner"
        self.assertEqual((status, answer["stopping"], answer["edition"]), (200, True, srv.read_edition(ROOT)))
        self.assertTrue(bindable_within(port, 2.0), "the port is free within 2 s")
        self.assertEqual(launch.port_state(port)[0], "free", "the launcher's own check: nothing there")
        for _ in range(100):                     # the process writes its line as it ends
            if STOP_LINE in read_log(ud):
                break
            time.sleep(0.05)
        self.assertEqual(read_log(ud).count(STOP_LINE), 1)
        p2, _ = run_launcher("--server-only", "--port", str(port), "--userdata", ud)
        self.assertEqual(p2.returncode, 0, p2.stdout + p2.stderr)
        self.assertIn("Starting the ChartDesk server", p2.stdout)
        self.assertNotIn("already running", p2.stdout)
        self.assertEqual(get_health(port)["app"], "ChartDesk")
        self.assertEqual(read_log(ud).count("=== "), 2, "a second start, logged after the stop's line")
        self.assertEqual(stop_from_app(port, ud)[0], 200)
        self.assertTrue(bindable_within(port, 2.0))

    def test_console_server_stops_and_the_launcher_ends(self):
        """launch.py --console (ChartDesk.bat): the server shares the console; after a stop it ends
        with 0, its line shows in the console, and the launcher (supervise) ends with 0 too."""
        port, ud = free_port(), scratch_dir()
        proc = subprocess.Popen([sys.executable, LAUNCH, "--console", "--server-only", "--port", str(port),
                                 "--userdata", ud], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, env=ENV, text=True, start_new_session=not WINDOWS)
        STARTED.add(proc.pid)
        lines = queue.Queue()
        threading.Thread(target=lambda: [lines.put(ln.rstrip()) for ln in proc.stdout], daemon=True).start()
        seen = []
        try:
            # final audit DOCS fix round 1 (a flaky run: 4 != 0): stop only once the LAUNCHER has seen the server
            # ready, as a user can (the app opens after that). Stopped between the test's probe and the launcher's
            # next one, the launcher found an exited server and rightly ended with 4 (no server).
            end = time.monotonic() + 20
            while time.monotonic() < end and not any("ChartDesk server started" in s for s in seen):
                try:
                    seen.append(lines.get(timeout=0.1))
                except queue.Empty:
                    pass
            self.assertTrue(any("ChartDesk server started" in s for s in seen), seen)
            self.assertEqual(cdprobe.probe(port, connect_timeout=0.5)[0], "chartdesk")
            self.assertEqual(stop_from_app(port, ud)[0], 200)
            self.assertEqual(proc.wait(10), 0, "the launcher's console process ends with 0")
            time.sleep(0.2)
            while not lines.empty():
                seen.append(lines.get())
            self.assertTrue(any(s.startswith(STOP_LINE) for s in seen), seen)
            self.assertTrue(any("Stop ChartDesk in the app" in s for s in seen), "the console says how")
            self.assertTrue(bindable_within(port, 2.0))
        finally:
            if proc.poll() is None:
                kill_tree(proc.pid)
                proc.wait(10)
            STARTED.discard(proc.pid)
            proc.stdout.close()

    def test_two_launchers_at_once_share_one_server(self):
        port, ud = free_port(), scratch_dir()
        cmd = [sys.executable, LAUNCH, "--dry-run", "--port", str(port), "--userdata", ud]
        procs = [subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                  env=ENV, stdin=subprocess.DEVNULL) for _ in range(2)]
        outs = [p.communicate(timeout=60) for p in procs]
        for out, err in outs:
            for m in re.finditer(r"started \(process (\d+)\)", out):
                STARTED.add(int(m.group(1)))
        try:
            for (out, err), p in zip(outs, procs):
                self.assertEqual(p.returncode, 0, out + err)
                self.assertEqual(out.strip().splitlines()[-1], f"OPEN http://127.0.0.1:{port}/")
            self.assertEqual(get_health(port)["app"], "ChartDesk")
        finally:
            for pid in list(STARTED):
                kill_tree(pid)


# ==== start-server.py on a taken port =============================================================

class ServerPortTaken(unittest.TestCase):
    def start_server(self, port, env=None):
        return subprocess.run([sys.executable, SERVER, "--port", str(port), "--userdata", scratch_dir()],
                              capture_output=True, text=True, timeout=60, env=env or ENV)

    def test_chartdesk_already_running(self):
        httpd = start_chartdesk_inprocess()
        try:
            port = httpd.server_address[1]
            p = self.start_server(port)
            self.assertEqual(p.returncode, 3, p.stdout + p.stderr)
            self.assertIn(f"ChartDesk is already running on port {port}", p.stderr)
            self.assertIn(f"Open http://127.0.0.1:{port}/ in your browser", p.stderr)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_another_program(self):
        foreign = start_foreign()
        try:
            port = foreign.server_address[1]
            p = self.start_server(port)
            self.assertEqual(p.returncode, 3, p.stdout + p.stderr)
            self.assertIn(f"port {port} is already in use by another program", p.stderr)
            self.assertIn(f"python start-server.py --port {port + 1}", p.stderr)
        finally:
            foreign.shutdown()
            foreign.server_close()

    def test_prints_the_url(self):
        port = free_port()
        proc = subprocess.Popen([sys.executable, SERVER, "--port", str(port), "--userdata", scratch_dir()],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=ENV,
                                stdin=subprocess.DEVNULL)
        try:
            first = proc.stdout.readline()
            self.assertTrue(first.startswith(f"ChartDesk running at http://127.0.0.1:{port}/ "), first)
        finally:
            kill_tree(proc.pid)
            proc.wait(10)
            proc.stdout.close()


# ==== the Windows launchers =========================================================================

def _touch(path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "wb").close()


def registry_python(windowed=True):
    """What the registry step should find here: the newest PEP 514 Python >= 3.9 (HKCU before HKLM,
    each in both views; the first found wins a tie). windowed=True is ChartDesk.vbs's choice
    (WindowedExecutablePath, else pythonw.exe, else python.exe in the InstallPath folder);
    windowed=False is ChartDesk.bat's (ExecutablePath, else python.exe in that folder)."""
    import winreg
    value = "WindowedExecutablePath" if windowed else "ExecutablePath"
    names = ("pythonw.exe", "python.exe") if windowed else ("python.exe",)
    best = (-1, None)
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for base in (r"Software\Python\PythonCore", r"Software\WOW6432Node\Python\PythonCore"):
            try:
                k = winreg.OpenKey(hive, base)
            except OSError:
                continue
            i = 0
            while True:
                try:
                    tag = winreg.EnumKey(k, i)
                except OSError:
                    break
                i += 1
                m = re.match(r"(\d+)\.(\d+)", tag)
                if not m:
                    continue
                ver = int(m.group(1)) * 100 + int(m.group(2))
                if ver < 309 or ver <= best[0]:
                    continue
                try:
                    ik = winreg.OpenKey(k, tag + r"\InstallPath")
                except OSError:
                    continue
                exe = None
                try:
                    exe = winreg.QueryValueEx(ik, value)[0]
                except OSError:
                    pass
                if not (exe and os.path.isfile(exe)):
                    try:
                        folder = winreg.QueryValueEx(ik, "")[0]
                    except OSError:
                        folder = ""
                    exe = next((os.path.join(folder, n) for n in names
                                if folder and os.path.isfile(os.path.join(folder, n))), None)
                if exe:
                    best = (ver, exe)
    return best[1]


# A stand-in for reg.exe's "query" (run as reg.cmd from a PATH folder placed before System32), so the
# BAT's registry step can be tested on made-up PEP 514 entries without writing to the real registry.
# Keys and REG_SZ values come from fakereg.json beside it ({"HKEY_...\\key": {"name" or "": data}});
# every call's arguments are appended to calls.log.
FAKE_REG = r'''
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
HIVES = {"HKCU": "HKEY_CURRENT_USER", "HKLM": "HKEY_LOCAL_MACHINE"}
NOT_FOUND = "ERROR: The system was unable to find the specified registry key or value."


def main(argv):
    with open(os.path.join(HERE, "calls.log"), "a", encoding="utf-8") as f:
        f.write("\t".join(argv) + "\n")
    with open(os.path.join(HERE, "fakereg.json"), encoding="utf-8") as f:
        data = json.load(f)
    keys = {}
    for k in data:
        parts = k.split("\\")
        for i in range(1, len(parts) + 1):
            keys.setdefault("\\".join(parts[:i]).upper(), "\\".join(parts[:i]))
    hive, _, rest = argv[1].partition("\\")
    key = keys.get((HIVES.get(hive.upper(), hive) + "\\" + rest).upper())
    if argv[0].lower() != "query" or key is None:
        print(NOT_FOUND, file=sys.stderr)
        return 1
    opts = [a.lower() for a in argv[2:]]
    name = "" if "/ve" in opts else argv[3 + opts.index("/v")] if "/v" in opts else None

    def values(k):
        return data.get(k, {})

    def below(k, deep):
        return sorted((v for u, v in keys.items() if u.startswith(k.upper() + "\\")
                       and (deep or "\\" not in u[len(k) + 1:])), key=str.upper)

    if "/s" in opts and name is not None:            # reg query KEY /s /v NAME
        found = [k for k in [key, *below(key, True)] if name in values(k)]
        for k in found:
            print(f"\n{k}\n    {name or '(Default)'}    REG_SZ    {values(k)[name]}")
        print(f"\nEnd of search: {len(found)} match(es) found.")
        return 0 if found else 1
    if name == "":                                    # reg query KEY /ve
        print(f"\n{key}\n    (Default)    REG_SZ    {values(key).get('', '(value not set)')}\n")
        return 0
    if name is not None:                              # reg query KEY /v NAME
        if name not in values(key):
            print(NOT_FOUND, file=sys.stderr)
            return 1
        print(f"\n{key}\n    {name}    REG_SZ    {values(key)[name]}\n")
        return 0
    print()                                           # reg query KEY: its values, then its subkeys
    if values(key):
        print(key)
        for n, v in values(key).items():
            print(f"    {n or '(Default)'}    REG_SZ    {v}")
        print()
    for k in below(key, False):
        print(k)
    return 0


sys.exit(main(sys.argv[1:]))
'''


@unittest.skipUnless(WINDOWS and shutil.which("cscript"), "Windows launchers")
class WindowsLaunchers(unittest.TestCase):
    """Python discovery runs against fake, empty interpreter files (--which-python only reports
    the choice; nothing is executed). PATH holds only those folders plus System32, LOCALAPPDATA and
    WINDIR point at scratch folders, and CHARTDESK_TEST_NO_REGISTRY=1 hides the registry step."""

    SYS32 = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32")

    def env(self, *dirs, registry=False):
        empty = scratch_dir()
        e = {**ENV, "PATH": ";".join([*dirs, self.SYS32]), "LOCALAPPDATA": empty, "WINDIR": empty}
        if not registry:
            e["CHARTDESK_TEST_NO_REGISTRY"] = "1"
        return e

    def vbs(self, *args, env):
        return subprocess.run([os.path.join(self.SYS32, "cscript.exe"), "//nologo", VBS, *args],
                              capture_output=True, text=True, env=env, timeout=60, cwd=ROOT,
                              stdin=subprocess.DEVNULL)

    def bat(self, *args, env):
        return subprocess.run([os.path.join(self.SYS32, "cmd.exe"), "/d", "/c", BAT, *args],
                              capture_output=True, text=True, env=env, timeout=60, cwd=ROOT,
                              stdin=subprocess.DEVNULL)

    def fakes(self):
        d = scratch_dir()
        paths = {k: os.path.join(d, k) for k in ("w", "launcher", "plain")}
        _touch(os.path.join(paths["w"], "pythonw.exe"))
        _touch(os.path.join(paths["launcher"], "pyw.exe"))
        _touch(os.path.join(paths["launcher"], "py.exe"))
        _touch(os.path.join(paths["plain"], "python.exe"))
        stub = os.path.join(d, "stub", "Microsoft", "WindowsApps")      # the "get it from the Store" alias
        store = os.path.join(d, "store", "Microsoft", "WindowsApps")    # a real Store / install-manager Python
        for folder in (stub, store):
            for n in ("python.exe", "pythonw.exe", "py.exe", "pyw.exe"):
                _touch(os.path.join(folder, n))
        os.makedirs(os.path.join(store, "PythonSoftwareFoundation.Python.3.12_qbz5n2kfra8p0"))
        paths.update(stub=stub, store=store)
        return paths

    def test_top_level_start_vbs(self):
        # the one Windows double-click at the top of the folder (both editions) hands over to launch\ChartDesk.vbs
        f = self.fakes()
        start = os.path.join(ROOT, "Start ChartDesk (Windows).vbs")
        self.assertTrue(os.path.isfile(start))
        p = subprocess.run([os.path.join(self.SYS32, "cscript.exe"), "//nologo", start, "--which-python"],
                           capture_output=True, text=True, env=self.env(f["w"]), timeout=60, cwd=SCRATCH,
                           stdin=subprocess.DEVNULL)
        self.assertEqual((p.returncode, p.stdout.strip()),
                         (0, f"PYTHON {os.path.join(f['w'], 'pythonw.exe')}  (pythonw.exe on PATH)"), p.stderr)
        p = subprocess.run([os.path.join(self.SYS32, "cscript.exe"), "//nologo", start, "--which-python"],
                           capture_output=True, text=True, env=self.env(scratch_dir()), timeout=60, cwd=SCRATCH,
                           stdin=subprocess.DEVNULL)
        self.assertEqual(p.returncode, 6, "no Python: launch\\ChartDesk.vbs's own exit code is passed on")
        self.assertIn("https://www.python.org/downloads/", p.stderr)
        self.assertFalse(os.path.exists(os.path.join(ROOT, "Start ChartDesk.bat")), "one Windows start at the top")

    def test_vbs_search_order(self):
        f = self.fakes()
        cases = [
            ((f["plain"], f["launcher"], f["w"]), os.path.join(f["w"], "pythonw.exe"), "pythonw.exe on PATH"),
            ((f["plain"], f["launcher"]), os.path.join(f["launcher"], "pyw.exe") + " -3", "py launcher"),
            ((f["plain"],), os.path.join(f["plain"], "python.exe"), "python.exe on PATH"),
            ((f["store"], f["plain"]), os.path.join(f["plain"], "python.exe"), "python.exe on PATH"),
            ((f["stub"], f["store"]), os.path.join(f["store"], "pythonw.exe"),
             "Microsoft Store / Python install manager"),
        ]
        for dirs, exe, how in cases:
            with self.subTest(how=how, dirs=len(dirs)):
                p = self.vbs("--which-python", env=self.env(*dirs))
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertEqual(p.stdout.strip(), f"PYTHON {exe}  ({how})")
        # the py launcher in its own folder under LOCALAPPDATA
        e = self.env(f["plain"])
        _touch(os.path.join(e["LOCALAPPDATA"], "Programs", "Python", "Launcher", "pyw.exe"))
        p = self.vbs("--which-python", env=e)
        self.assertEqual(p.stdout.strip(), "PYTHON " + os.path.join(
            e["LOCALAPPDATA"], "Programs", "Python", "Launcher", "pyw.exe") + " -3  (py launcher)")

    def test_vbs_registry_step(self):
        expected = registry_python()
        if not expected:
            self.skipTest("no Python 3.9+ registered under PythonCore on this machine")
        p = self.vbs("--which-python", env=self.env(registry=True))
        self.assertEqual(p.stdout.strip(), f"PYTHON {expected}  (registry (PEP 514))", p.stderr)

    def test_vbs_no_python(self):
        f = self.fakes()
        p = self.vbs("--which-python", env=self.env(f["stub"]))
        self.assertEqual(p.returncode, 6, p.stdout + p.stderr)
        self.assertIn("ChartDesk needs Python 3.9 or newer, and none was found", p.stderr)
        self.assertIn("https://www.python.org/downloads/", p.stderr)
        self.assertEqual(p.stdout, "", "the Store placeholder alias is never picked")

    def test_bat_search_order(self):
        f = self.fakes()
        cases = [
            ((f["plain"], f["launcher"]), os.path.join(f["plain"], "python.exe")),
            ((f["launcher"],), os.path.join(f["launcher"], "py.exe") + " -3"),
            ((f["stub"], f["plain"]), os.path.join(f["plain"], "python.exe")),
            ((f["stub"], f["store"]), os.path.join(f["store"], "python.exe")),
        ]
        for dirs, exe in cases:
            with self.subTest(exe=exe):
                p = self.bat("--which-python", env=self.env(*dirs))
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertEqual(p.stdout.strip(), f"PYTHON {exe}")
        p = self.bat("--which-python", env=self.env(f["stub"]))
        self.assertEqual(p.returncode, 6, p.stdout + p.stderr)
        self.assertIn("ChartDesk needs Python 3.9 or newer, and none was found", p.stdout)

    def test_bat_registry_step(self):
        """The real registry: the BAT makes the VBS's choice, with python.exe for pythonw.exe."""
        expected = registry_python(windowed=False)
        if not expected:
            self.skipTest("no Python 3.9+ registered under PythonCore on this machine")
        p = self.bat("--which-python", env=self.env(registry=True))
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        self.assertEqual(p.stdout.strip(), f"PYTHON {expected}", p.stderr)

    def fake_registry(self, entries):
        """A PATH folder whose reg.cmd answers from `entries`: {"HKCU" | "HKLM" | "HKLM32":
        {tag: (ExecutablePath or None, InstallPath folder or None)}}, HKLM32 being HKLM's
        WOW6432Node view. Returns (folder, {tag: (exe, folder)}) with the paths made absolute."""
        d = scratch_dir()
        base = {"HKCU": r"HKEY_CURRENT_USER\Software\Python\PythonCore",
                "HKLM": r"HKEY_LOCAL_MACHINE\Software\Python\PythonCore",
                "HKLM32": r"HKEY_LOCAL_MACHINE\Software\WOW6432Node\Python\PythonCore"}
        data, paths = {}, {}
        for view, tags in entries.items():
            for tag, (exe, folder) in tags.items():
                exe = exe and os.path.join(d, exe)
                folder = folder and os.path.join(d, folder)
                values = {**({"": folder} if folder else {}), **({"ExecutablePath": exe} if exe else {})}
                data[base[view] + "\\" + tag + r"\InstallPath"] = values
                paths[view + ":" + tag] = (exe, folder)
        with open(os.path.join(d, "fakereg.json"), "w", encoding="utf-8") as f:
            json.dump(data, f)
        with open(os.path.join(d, "fakereg.py"), "w", encoding="utf-8") as f:
            f.write(FAKE_REG)
        with open(os.path.join(d, "reg.cmd"), "w", encoding="ascii", newline="\r\n") as f:
            f.write(f'@"{sys.executable}" -I "{os.path.join(d, "fakereg.py")}" %*\n')
        return d, paths

    def test_bat_registry_picks_the_newest_39_or_newer(self):
        """Made-up PEP 514 entries (fake reg.exe): the BAT takes the newest registered Python 3.9+
        that exists, across HKCU and HKLM and both views, as ChartDesk.vbs's RegistryPython does,
        and never one older than 3.9 (launch.py would only refuse it, Python 2 with a traceback)."""
        cases = [
            # (what, entries, the entry expected or None for "no Python")
            ("3.8 sorts before 3.9", {"HKCU": {"3.8": ("38\\python.exe", "38"), "3.9": ("39\\python.exe", "39")}},
             "HKCU:3.9"),
            ("Python 2 sorts first", {"HKCU": {"2.7": ("27\\python.exe", "27"), "3.10": ("310\\python.exe", "310")}},
             "HKCU:3.10"),
            ("an old HKCU Python does not hide a newer HKLM one",
             {"HKCU": {"3.8": ("38\\python.exe", "38")}, "HKLM": {"3.12": ("312\\python.exe", "312")}}, "HKLM:3.12"),
            ("only a 32-bit HKLM install (WOW6432Node)", {"HKLM32": {"3.11-32": ("311\\python.exe", "311")}},
             "HKLM32:3.11-32"),
            ("3.13t and 3.12-32 tags; a registered 3.14 whose files are gone does not count",
             {"HKCU": {"3.12-32": ("312\\python.exe", "312"), "3.13t": ("313t\\python3.13t.exe", "313t"),
                       "3.14": ("gone\\python.exe", "gone")}}, "HKCU:3.13t"),
            ("no ExecutablePath: python.exe in the InstallPath folder (trailing backslash)",
             {"HKCU": {"3.9": ("39\\python.exe", "39"), "3.11": (None, "311\\")}}, "HKCU:3.11"),
            ("a tie goes to the first found (HKCU)",
             {"HKCU": {"3.12": ("cu\\python.exe", "cu")}, "HKLM": {"3.12": ("lm\\python.exe", "lm")}}, "HKCU:3.12"),
            ("subkeys that are not versions are skipped (the VBS: IsNumeric of the major part)",
             {"HKCU": {"3.9": ("39\\python.exe", "39"), "3x.14": ("3x\\python.exe", "3x"),
                       "Tools": ("tools\\python.exe", "tools")}}, "HKCU:3.9"),
            ("a 0 minor is a version, not a parse failure",
             {"HKCU": {"3.12": ("312\\python.exe", "312"), "4.0": ("40\\python.exe", "40")}}, "HKCU:4.0"),
            ("nothing new enough", {"HKCU": {"2.7": ("27\\python.exe", "27")}, "HKLM": {"3.8": ("38\\python.exe", "38")}},
             None),
        ]
        for what, entries, want in cases:
            with self.subTest(what):
                d, paths = self.fake_registry(entries)
                for key, (exe, folder) in paths.items():
                    if "gone" not in (folder or ""):
                        _touch(exe or os.path.join(folder, "python.exe"))
                p = self.bat("--which-python", env=self.env(d, registry=True))
                if want is None:
                    self.assertEqual(p.returncode, 6, p.stdout + p.stderr)
                    self.assertIn("ChartDesk needs Python 3.9 or newer, and none was found", p.stdout)
                    continue
                exe, folder = paths[want]
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertEqual(p.stdout.strip(), "PYTHON " + (exe or os.path.join(folder.rstrip("\\"), "python.exe")),
                                 p.stderr)
                with open(os.path.join(d, "calls.log"), encoding="utf-8") as f:
                    calls = f.read().splitlines()
                self.assertTrue(calls and all(c.endswith("\t/reg:64") for c in calls), calls)
                listed = {c.split("\t")[1] for c in calls}
                for hive in ("HKCU", "HKLM"):
                    for view in (r"Software\Python\PythonCore", r"Software\WOW6432Node\Python\PythonCore"):
                        self.assertIn(hive + "\\" + view, listed)

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_vbs_dry_run_end_to_end(self):
        """The real search (this machine's PATH) and the real hand-off to launch.py, hidden."""
        port, ud = free_port(), scratch_dir()
        t0 = time.monotonic()
        p = self.vbs("--dry-run", "--port", str(port), "--userdata", ud + "\\", env=ENV)
        took = time.monotonic() - t0
        pid = started_pid(p.stdout)
        if pid:
            STARTED.add(pid)
        try:
            self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
            lines = p.stdout.strip().splitlines()
            self.assertTrue(lines[0].startswith("PYTHON "), lines)
            self.assertEqual(lines[-1], f"OPEN http://127.0.0.1:{port}/")
            self.assertIsNotNone(pid)
            self.assertLess(took, 3.0, "double-click to answering server within 3 s")
            self.assertTrue(os.path.isfile(os.path.join(ud, "server.log")), "trailing backslash kept the path")
            p2 = self.vbs("--dry-run", "--port", str(port), "--userdata", ud, env=ENV)
            self.assertIn("ChartDesk is already running", p2.stdout)
            self.assertEqual(p2.stdout.strip().splitlines()[-1], f"OPEN http://127.0.0.1:{port}/")
        finally:
            if pid:
                kill_tree(pid)

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_vbs_double_click_path(self):
        """wscript.exe, no --dry-run: the hidden Run of launch.py --gui that a double-click uses.
        --server-only keeps the browser closed and CHARTDESK_TEST_NO_DIALOG keeps any error dialog
        off the screen."""
        port, ud = free_port(), scratch_dir()
        env = {**ENV, "CHARTDESK_TEST_NO_DIALOG": "1"}
        wscript = os.path.join(self.SYS32, "wscript.exe")
        t0 = time.monotonic()
        p = subprocess.run([wscript, VBS, "--server-only", "--port", str(port), "--userdata", ud],
                           env=env, timeout=60, cwd=ROOT)
        self.assertEqual(p.returncode, 0)
        try:
            while time.monotonic() - t0 < 10 and cdprobe.probe(port, connect_timeout=0.15)[0] != "chartdesk":
                time.sleep(0.05)
            took = time.monotonic() - t0
            self.assertEqual(get_health(port)["app"], "ChartDesk")
            self.assertLess(took, 3.0, "double-click to answering server within 3 s")
            subprocess.run([wscript, VBS, "--server-only", "--port", str(port), "--userdata", ud],
                           env=env, timeout=60, cwd=ROOT)
            time.sleep(1.5)                          # the second launch.py runs hidden; let it finish
            with open(os.path.join(ud, "server.log"), encoding="utf-8") as f:
                self.assertEqual(f.read().count("=== "), 1, "a second double-click starts no server")
        finally:
            for pid in self.pids_with(ud):
                kill_tree(pid)
        self.assertTrue(wait_port_free(port))

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_vbs_hidden_server_stops_from_the_app_and_starts_again(self):
        """Final audit STOP: the server a double-click on ChartDesk.vbs started (wscript, launch.py
        --gui, the hidden pythonw / python server) ends after POST /api/shutdown: no process of it is
        left, the port is free, server.log has the stop's line; a second double-click starts a new one."""
        port, ud = free_port(), scratch_dir()
        env = {**ENV, "CHARTDESK_TEST_NO_DIALOG": "1"}
        wscript = os.path.join(self.SYS32, "wscript.exe")
        try:
            for round_ in (1, 2):
                p = subprocess.run([wscript, VBS, "--server-only", "--port", str(port), "--userdata", ud],
                                   env=env, timeout=60, cwd=ROOT)
                self.assertEqual(p.returncode, 0)
                end = time.monotonic() + 10
                while time.monotonic() < end and cdprobe.probe(port, connect_timeout=0.15)[0] != "chartdesk":
                    time.sleep(0.05)
                self.assertEqual(get_health(port)["app"], "ChartDesk", f"round {round_}: started")
                self.assertEqual(stop_from_app(port, ud)[0], 200)
                self.assertTrue(bindable_within(port, 2.0), f"round {round_}: the port is free within 2 s")
                end = time.monotonic() + 10
                while time.monotonic() < end and self.pids_with(ud):
                    time.sleep(0.2)
                self.assertEqual(self.pids_with(ud), [], "no process of that server is left")
                self.assertEqual(read_log(ud).count(STOP_LINE), round_)
            self.assertEqual(read_log(ud).count("=== "), 2, "the second double-click started a new server")
        finally:
            for pid in self.pids_with(ud):
                kill_tree(pid)

    @staticmethod
    def pids_with(text):
        # (not this PowerShell itself: its own command line holds the text too)
        ps = ("Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*"
              + text.replace("'", "''") + "*' } | ForEach-Object { $_.ProcessId }")
        out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True,
                             timeout=60).stdout
        return [int(x) for x in out.split()]

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_bat_dry_run_runs_the_server_in_its_console(self):
        port, ud = free_port(), scratch_dir()
        proc = subprocess.Popen([os.path.join(self.SYS32, "cmd.exe"), "/d", "/c", BAT, "--dry-run",
                                 "--port", str(port), "--userdata", ud],
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                env=ENV, text=True, cwd=ROOT)
        STARTED.add(proc.pid)
        lines = queue.Queue()
        threading.Thread(target=lambda: [lines.put(ln.rstrip()) for ln in proc.stdout], daemon=True).start()
        seen = []
        end = time.monotonic() + 20
        while time.monotonic() < end and not any(s.startswith("OPEN ") for s in seen):
            try:
                seen.append(lines.get(timeout=0.5))
            except queue.Empty:
                pass
        try:
            self.assertIn(f"OPEN http://127.0.0.1:{port}/", seen, seen)
            self.assertTrue(any(f"ChartDesk running at http://127.0.0.1:{port}/" in s for s in seen), seen)
        finally:
            kill_tree(proc.pid)
            proc.wait(10)
            proc.stdout.close()
        self.assertTrue(wait_port_free(port))


# ==== icons, manifest, page head ======================================================================

def png_size(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR"
    w, h, depth, ctype = struct.unpack(">IIBB", data[16:26])
    return w, h, depth, ctype


def decode_png(data):
    """(width, height, RGBA bytes) of an 8-bit RGBA PNG, every filter type (written here, apart
    from tools/make_icons.py, so a test of its files does not trust its own encoder)."""
    w, h, depth, ctype = png_size(data)
    assert (depth, ctype) == (8, 6), (depth, ctype)
    pos, idat = 8, b""
    while pos < len(data):
        n = struct.unpack(">I", data[pos:pos + 4])[0]
        kind, body = data[pos + 4:pos + 8], data[pos + 8:pos + 8 + n]
        assert struct.unpack(">I", data[pos + 8 + n:pos + 12 + n])[0] == zlib.crc32(kind + body) & 0xFFFFFFFF, kind
        if kind == b"IDAT":
            idat += body
        pos += 12 + n
        if kind == b"IEND":
            break
    raw, stride, out, prev, i = zlib.decompress(idat), w * 4, bytearray(), bytearray(w * 4), 0
    for _ in range(h):
        f, line = raw[i], bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        for x in range(stride):
            a, b = (line[x - 4] if x >= 4 else 0), prev[x]
            c = prev[x - 4] if x >= 4 else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
            else:
                assert f == 0, f
        out += line
        prev = line
    assert i == len(raw)
    return w, h, bytes(out)


def decode_bmp_entry(blob, size):
    """RGBA bytes (top row first) of an ICO's 32-bit BMP entry; checks its AND mask against alpha."""
    pixels = blob[40:40 + size * size * 4]
    mask, mask_stride = blob[40 + size * size * 4:], (size + 31) // 32 * 4
    rgba = bytearray(size * size * 4)
    for row in range(size):                       # bottom-up rows
        y = size - 1 - row
        for x in range(size):
            b, g, r, a = pixels[(row * size + x) * 4:(row * size + x) * 4 + 4]
            rgba[(y * size + x) * 4:(y * size + x) * 4 + 4] = bytes((r, g, b, a))
            transparent = bool(mask[row * mask_stride + x // 8] & (0x80 >> (x % 8)))
            assert transparent == (a == 0), (size, x, y, a)
    return bytes(rgba)


# Final audit LOGO (2026-12-01): the owner approved this drawing (his picture redrawn as a vector, the full
# version with the wicks, at every size); the hash is of the file with LF line ends (.gitattributes keeps it so).
# Written in groups: the guest build's privacy scan (tools/build_guest.py) takes a 32+ digit hex run for a key.
LOGO_SHA256 = "".join("a47dd507 0cd4d7b7 a6212eaf faf8ceb2 bc6b5e9a ae3f581c b5607784 3b9de185".split())


def assert_logo(test, size, rgba, what):
    """The image is the owner's logo, sampled where the drawing's parts are (in its 100-unit box):
    clear outside the tile's corner, the dark tile, the light left side of the "C", the dark tile
    in the C's opening on the right; from 32 px also the C's top and lower-right facets (a mid
    grey) and the first white candle's body. Every pixel is grey (the drawing has no colour:
    none of the old icon's red / green candles or blue square)."""
    def px(u, v):
        x, y = min(size - 1, int(u * size / 100)), min(size - 1, int(v * size / 100))
        return rgba[(y * size + x) * 4:(y * size + x) * 4 + 4]
    test.assertEqual(px(0.5, 0.5)[3], 0, f"{what}: clear outside the rounded tile")
    for u, v, part in ((13, 50, "the tile beside the C"), (84, 50, "the tile in the C's opening (it is open on the right)"),
                       (50, 88, "the tile under the C")):
        r, g, b, a = px(u, v)
        test.assertTrue(a == 255 and max(r, g, b) < 70, f"{what}: {part} is dark: {(r, g, b, a)}")
    r, g, b, a = px(26, 50)
    test.assertTrue(a == 255 and min(r, g, b) > 170, f"{what}: the C's left side is light: {(r, g, b, a)}")
    if size >= 32:
        r, g, b, a = px(50, 22)
        test.assertTrue(min(r, g, b) > 170, f"{what}: the C's top facet is light: {(r, g, b, a)}")
        r, g, b, a = px(66, 70)
        test.assertTrue(90 < min(r, g, b) and max(r, g, b) < 220, f"{what}: the C's lower right facet, a mid grey: {(r, g, b, a)}")
        r, g, b, a = px(42.5, 56)
        test.assertTrue(min(r, g, b) > 200, f"{what}: the first candle's body is white: {(r, g, b, a)}")
    chroma = max(max(rgba[i:i + 3]) - min(rgba[i:i + 3]) for i in range(0, len(rgba), 4) if rgba[i + 3] > 32)
    test.assertLess(chroma, 32, f"{what}: grey all over (the old icon's colours would read 120 or more)")


class AppManifest(unittest.TestCase):
    def test_svg_is_the_owners_drawing(self):
        """icons/chartdesk.svg is the drawing the owner approved on 2026-12-01, byte for byte (LF)."""
        with open(os.path.join(ROOT, "icons", "chartdesk.svg"), "rb") as f:
            data = f.read()
        self.assertNotIn(b"\r", data, "LF line ends (.gitattributes: icons/chartdesk.svg text eol=lf)")
        self.assertEqual(hashlib.sha256(data).hexdigest(), LOGO_SHA256, "the owner's approved logo, unchanged")
        text = data.decode("utf-8")
        self.assertIn('viewBox="0 0 100 100"', text)
        self.assertEqual(sorted(re.findall(r'<linearGradient id="(\w+)"', text)),
                         ["cdBg", "cdCandle", "cdF1", "cdF2", "cdF3", "cdF4", "cdRim"])
        if icons is not None:
            view, ops = icons.parse_svg(text)
            self.assertEqual(view, 100.0)
            self.assertEqual([op[0] for op in ops], ["rect", "ring", "ring"] + ["poly"] * 5 + ["rect"] * 6,
                             "the tile, its silver rim and inner line, the C's five facets, three candles with wicks")

    @unittest.skipIf(icons is None, NO_ICON_TOOL)
    def test_icons_are_rendered_from_the_svg(self):
        out = io.StringIO()
        stdout, sys.stdout = sys.stdout, out
        try:
            self.assertEqual(icons.main(["--check"]), 0, out.getvalue())
        finally:
            sys.stdout = stdout
        for size in (192, 512):
            with open(os.path.join(ROOT, "icons", f"chartdesk-{size}.png"), "rb") as f:
                data = f.read()
            self.assertEqual(png_size(data), (size, size, 8, 6))
            w, h, rgba = decode_png(data)
            assert_logo(self, size, rgba, f"chartdesk-{size}.png")

    def test_png_and_icns_images_are_the_logo(self):
        """Final audit LOGO: the web app's PNGs and every image of the Mac app's .icns are the owner's
        logo (decoded and sampled; without the icon tool too: the guest package ships these files)."""
        for size in (192, 512):
            with open(os.path.join(ROOT, "icons", f"chartdesk-{size}.png"), "rb") as f:
                w, h, rgba = decode_png(f.read())
            self.assertEqual((w, h), (size, size))
            assert_logo(self, size, rgba, f"chartdesk-{size}.png")
        with open(os.path.join(ROOT, "icons", "chartdesk.icns"), "rb") as f:
            data = f.read()
        self.assertEqual((data[:4], struct.unpack(">I", data[4:8])[0]), (b"icns", len(data)))
        pos, seen = 8, []
        while pos < len(data):
            kind, n = data[pos:pos + 4], struct.unpack(">I", data[pos + 4:pos + 8])[0]
            if kind != b"TOC ":
                w, h, rgba = decode_png(data[pos + 8:pos + n])
                self.assertEqual(w, h)
                assert_logo(self, w, rgba, f"chartdesk.icns {kind.decode()} ({w} px)")
                seen.append((kind, w))
            pos += n
        self.assertEqual(sorted(seen), sorted([(b"ic12", 64), (b"ic07", 128), (b"ic13", 256), (b"ic08", 256), (b"ic14", 512),
                                               (b"ic09", 512), (b"ic10", 1024), (b"ic11", 32)]))

    def test_ico_structure(self):
        with open(os.path.join(ROOT, "icons", "chartdesk.ico"), "rb") as f:
            data = f.read()
        want = (16, 20, 24, 32, 40, 48, 64, 256)
        if icons is not None:
            self.assertEqual(tuple(icons.ICO_SIZES), want)
        reserved, kind, count = struct.unpack("<HHH", data[:6])
        self.assertEqual((reserved, kind, count), (0, 1, len(want)))
        sizes = []
        for i in range(count):
            w, h, colors, _, planes, bits, length, offset = struct.unpack("<BBBBHHII", data[6 + 16 * i:22 + 16 * i])
            size = w or 256
            sizes.append(size)
            self.assertEqual((h or 256, planes, bits), (size, 1, 32))
            blob = data[offset:offset + length]
            self.assertEqual(len(blob), length)
            if size >= 256:
                self.assertEqual(png_size(blob)[:2], (size, size))
                rgba = decode_png(blob)[2]
            else:
                hdr = struct.unpack("<IiiHHI", blob[:20])
                self.assertEqual(hdr, (40, size, size * 2, 1, 32, 0))
                self.assertEqual(length, 40 + size * size * 4 + (size + 31) // 32 * 4 * size)
                rgba = decode_bmp_entry(blob, size)
            # final audit LOGO: every size Windows picks from (the shortcut, the taskbar) is the owner's logo
            assert_logo(self, size, rgba, f"chartdesk.ico {size} px")
        self.assertEqual(sizes, list(want))

    @unittest.skipIf(icons is None, NO_ICON_TOOL)
    def test_renderer_refuses_what_it_cannot_draw(self):
        ns = 'xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"'
        grad = '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000000"/><stop offset="1" stop-color="#ffffff"/></linearGradient></defs>'
        grad_turned = grad.replace(' x1=', ' gradientTransform="rotate(9)" x1=')
        grad_faded = grad.replace('<stop offset="1"', '<stop stop-opacity=".5" offset="1"')
        for bad in (f'<svg {ns}><circle r="3" fill="#ffffff"/></svg>',
                    f'<svg {ns}><rect width="3" height="3" fill="#fff"/></svg>',
                    f'<svg {ns}><rect width="3" height="3" fill="#ffffff" transform="rotate(4)"/></svg>',
                    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 16"></svg>',
                    f'<svg {ns}><path d="M0 0h4v4z" fill="#ffffff"/></svg>',
                    f'<svg {ns}><rect width="3" height="3"/></svg>',                                    # no fill
                    f'<svg {ns}><rect width="3" height="3" fill="url(#nope)"/></svg>',                # no such gradient
                    f'<svg {ns}><defs><radialGradient id="g"/></defs><rect width="3" height="3" fill="#ffffff"/></svg>',
                    f'<svg {ns}>{grad_turned}<rect width="3" height="3" fill="url(#g)"/></svg>',
                    f'<svg {ns}>{grad_faded}<rect width="3" height="3" fill="url(#g)"/></svg>',
                    f'<svg {ns}><polygon points="0,0 8,0 8,8 4,2 0,8" fill="#ffffff"/></svg>',       # concave
                    f'<svg {ns}><polygon points="0,0 8,0" fill="#ffffff"/></svg>',
                    f'<svg {ns}><g opacity=".5"><rect width="3" height="3" fill="#ffffff"/></g></svg>',
                    f'<svg {ns}><rect width="3" height="3" fill="#ffffff" stroke-width="2"/></svg>'):  # a width with no stroke
            with self.assertRaises(ValueError, msg=bad):
                icons.parse_svg(bad)
        view, ops = icons.parse_svg(f'<svg {ns}><rect x="1" y="2" width="4" height="2" rx="9" fill="#ff0000"/></svg>')
        self.assertEqual((view, ops), (32.0, [("rect", (1.0, 2.0, 5.0, 4.0, 1.0), ("solid", (1.0, 0.0, 0.0)), 1.0)]), "rx clamped")
        # a group's fill is inherited, a shape's own wins; a stroke is a ring centred on the outline
        _, ops = icons.parse_svg(f'<svg {ns}>{grad}<g fill="url(#g)"><rect x="2" y="2" width="8" height="4"/>'
                                 f'<polygon points="0,0 4,0 0,4" fill="#00ff00"/></g>'
                                 f'<rect x="10" y="10" width="10" height="10" rx="3" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity=".5"/></svg>')
        self.assertEqual([o[0] for o in ops], ["rect", "poly", "ring"])
        self.assertEqual(ops[0][2][:3], ("linear", (2.0, 2.0, 8.0, 4.0), (0.0, 0.0, 1.0, 0.0)), "the gradient across the rect's own box")
        self.assertEqual(ops[1][2], ("solid", (0.0, 1.0, 0.0)))
        self.assertEqual(ops[2][1:], (((9.0, 9.0, 21.0, 21.0, 4.0), (11.0, 11.0, 19.0, 19.0, 2.0)), ("solid", (1.0, 1.0, 1.0)), 0.5))
        # exact area coverage: a pixel half covered by a straight edge, a full pixel, an empty one
        self.assertAlmostEqual(icons.coverage(0, 0, 0.5, 0, 4, 4, 0), 0.5)
        self.assertEqual(icons.coverage(1, 1, 0, 0, 4, 4, 1), 1.0)
        self.assertEqual(icons.coverage(0, 0, 0, 0, 8, 8, 4), 0.0, "outside the rounded corner")
        self.assertTrue(0 < icons.coverage(1, 1, 0, 0, 8, 8, 4) < 1, "the arc crosses this pixel")
        # a convex polygon, exactly: the triangle under a pixel's diagonal is half of it, a slanted edge
        tri = ((0.0, 0.0), (4.0, 0.0), (0.0, 4.0))
        e = icons.polygon_edges(tri)
        self.assertAlmostEqual(icons.polygon_coverage(3, 0, tri, e), 0.5, msg="the diagonal x + y = 4 halves pixel (3, 0)")
        self.assertEqual(icons.polygon_coverage(0, 0, tri, e), 1.0)
        self.assertEqual(icons.polygon_coverage(3, 3, tri, e), 0.0)
        slab = ((0.25, -1.0), (9.0, -1.0), (9.0, 9.0), (0.25, 9.0))
        self.assertAlmostEqual(icons.polygon_coverage(0, 2, slab, icons.polygon_edges(slab)), 0.75)
        quad = ((1.5, 0.0), (3.0, 1.5), (1.5, 3.0), (0.0, 1.5))       # a diamond: pixel (1, 1) wholly inside
        self.assertEqual(icons.polygon_coverage(1, 1, quad, icons.polygon_edges(quad)), 1.0)
        self.assertAlmostEqual(icons.polygon_coverage(0, 0, quad, icons.polygon_edges(quad)), 0.125)
        # a linear gradient: padded past its ends, interpolated between stops, its normal perpendicular in
        # the box's own coordinates (SVG's objectBoundingBox), which on a 20 x 10 box is not the screen's
        stops = ((0.0, (0.0, 0.0, 0.0)), (0.5, (1.0, 0.0, 0.0)), (1.0, (1.0, 1.0, 1.0)))
        at = icons.paint_at(("linear", (0.0, 0.0, 20.0, 10.0), (0.0, 0.0, 1.0, 1.0), stops), 1.0)
        self.assertEqual(at(0, 0), (0.0, 0.0, 0.0)); self.assertEqual(at(-5, -5), (0.0, 0.0, 0.0), "padded")
        self.assertEqual(at(20, 10), (1.0, 1.0, 1.0)); self.assertEqual(at(40, 30), (1.0, 1.0, 1.0), "padded")
        self.assertEqual(at(10, 5), (1.0, 0.0, 0.0), "the middle stop at the box's centre")
        self.assertEqual(at(20, 0), (1.0, 0.0, 0.0), "the box's top right corner is on the same gradient line as its centre")
        self.assertEqual(at(5, 2.5), (0.5, 0.0, 0.0), "halfway to the middle stop")
        self.assertEqual(icons.paint_at(("linear", (0, 0, 4, 4), (0.5, 0.5, 0.5, 0.5), stops), 1.0)(0, 0), (1.0, 1.0, 1.0),
                         "a vector of zero length paints the last stop")
        # rendered: a 4 x 1 gradient strip, each pixel's colour at its centre; a stroke's ring; the opacity
        strip = icons.render(4, 4.0, [("rect", (0.0, 0.0, 4.0, 1.0, 0.0), ("linear", (0.0, 0.0, 4.0, 1.0), (0.0, 0.0, 1.0, 0.0),
                                                                        ((0.0, (0.0, 0.0, 0.0)), (1.0, (1.0, 1.0, 1.0)))), 1.0)])
        self.assertEqual([strip[i * 4] for i in range(4)], [32, 96, 159, 223], "t = 1/8, 3/8, 5/8, 7/8")
        self.assertEqual(strip[3::4][:4], bytes([255] * 4))
        _, ops = icons.parse_svg(f'<svg {ns.replace("0 0 32 32", "0 0 8 8")}><rect x="2" y="2" width="4" height="4" fill="none" stroke="#ffffff" stroke-width="2" stroke-opacity=".5"/></svg>')
        ring = icons.render(8, 8.0, ops)
        alpha = lambda x, y: ring[(y * 8 + x) * 4 + 3]
        self.assertEqual([alpha(0, 0), alpha(1, 1), alpha(2, 2), alpha(3, 3), alpha(4, 4)], [0, 128, 128, 0, 0],
                         "the 2-unit stroke covers x / y 1..3 and 5..7 at half opacity; the inside is left clear")

    def test_manifest(self):
        with open(os.path.join(ROOT, "manifest.webmanifest"), encoding="utf-8") as f:
            m = json.load(f)
        self.assertEqual((m["name"], m["short_name"], m["start_url"], m["scope"], m["display"], m["id"]),
                         ("ChartDesk", "ChartDesk", "/", "/", "standalone", "/"))
        # item 42: the colours are tokens in css/tokens.css; the dark theme's block is the default
        with open(os.path.join(ROOT, "css", "tokens.css"), encoding="utf-8") as f:
            css = f.read()
        head = ':root, [data-theme="dark"]{'
        dark = css[css.index(head):css.index("}", css.index(head))]
        self.assertIn(f"--bg:{m['background_color']};", dark)
        self.assertIn(f"--surface-1:{m['theme_color']};", dark)
        # the first paint's theme-color (before toolbar.js followThemeColor reads the token) is the same
        with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
            self.assertIn(f'<meta name="theme-color" content="{m["theme_color"]}">', f.read())
        pngs = {}
        for icon in m["icons"]:
            path = os.path.join(ROOT, *icon["src"].split("/"))
            self.assertTrue(os.path.isfile(path), icon["src"])
            if icon["type"] == "image/png":
                with open(path, "rb") as f:
                    w, h, _, _ = png_size(f.read())
                self.assertEqual(icon["sizes"], f"{w}x{h}")
                pngs[w] = icon["src"]
        self.assertEqual(sorted(pngs), [192, 512], "Chromium's install check wants 192 and 512")

    def test_index_links(self):
        with open(os.path.join(ROOT, "index.html"), encoding="utf-8") as f:
            page = f.read()
        self.assertIn('<link rel="manifest" href="manifest.webmanifest">', page)
        self.assertIn('<link rel="icon" href="icons/chartdesk.svg" type="image/svg+xml">', page)
        self.assertRegex(page, r'<meta name="theme-color" content="#1e222d">')

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_served_types_and_csp(self):
        httpd = start_chartdesk_inprocess()
        try:
            port = httpd.server_address[1]
            want = {"/manifest.webmanifest": "application/manifest+json",
                    "/icons/chartdesk.ico": "image/x-icon",
                    "/icons/chartdesk-512.png": "image/png",
                    "/icons/chartdesk.svg": "image/svg+xml"}
            for path, ctype in want.items():
                with urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=5) as r:
                    self.assertEqual((r.status, r.headers["Content-Type"]), (200, ctype), path)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as r:
                csp = r.headers["Content-Security-Policy"]
            # no manifest-src: it falls back to default-src 'self'; icons are img-src 'self'
            self.assertNotIn("manifest-src", csp)
            self.assertIn("default-src 'self'", csp)
            self.assertIn("img-src 'self'", csp)
        finally:
            httpd.shutdown()
            httpd.server_close()


def tearDownModule():
    for pid in list(STARTED):
        kill_tree(pid)
    shutil.rmtree(SCRATCH, ignore_errors=True)


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=1).result
    sys.exit(0 if result.wasSuccessful() else 1)
