"""Item 53 tests ("Get the desktop app"): `python tests/desktop_test.py` (stdlib unittest, exit 1 on
failure).

Never creates a real Desktop or Start-menu shortcut and never opens a browser: every shortcut goes
into a scratch folder through a Shortcuts object or a server started with allow_test_dirs (which
refuses any request without a target_dir), and every launcher run either uses --dry-run or
replaces the browser with a recorder script through CHARTDESK_TEST_BROWSER. Servers get
CHARTDESK_TEST_CRUMB=fail (no Yahoo traffic) and scratch data folders; processes are stopped by id.

  ShortcutText        what the shortcut holds: launcher options, wscript quoting, the .lnk fields,
                      macOS .command and Linux .desktop text (Exec quoting parsed back by the
                      spec's rules; the .command run by sh with a stand-in Python), XDG folder
  ShortcutRoutes      Shortcuts.handle(): target_dir only with the test switch (and then always),
                      strict query/body, 404/405, create/replace/remove, foreign files left alone,
                      GET's {exists, ours}, a foreign menu file skipped (Desktop still made),
                      .command/.desktop files written into a scratch folder
  WindowsShortcut     a real ChartDesk.lnk in a scratch folder, read back with WScript.Shell
                      (TargetPath, Arguments, IconLocation, WorkingDirectory); a foreign .lnk is
                      refused (409) and kept, reported as not ours by GET, and skipped in the
                      Start menu; double-clicking it (wscript.exe + its arguments)
                      cold-starts the server and opens the app window (recorder), a second
                      double-click starts no second server
  LiveRoutes          over HTTP: every method needs X-ChartDesk + same origin (403, nothing
                      written), a normal server refuses target_dir, HEAD 405, 413, --help
  OfflinePage         offline.html: its CSP allows exactly its inline script, with the hash the
                      browser computes (newlines normalized, so a CRLF copy works); served with it (200
                      and 304); sw.js served as JavaScript; OFFLINE_REV matches offline.html; the
                      app CSP lets the worker register
  LauncherOpen        launch.py open_app(): ?app=1 once, Edge then Chrome discovery (Windows App
                      Paths and known folders, macOS bundles, Linux commands), the test override,
                      dry-run line, fallbacks; end to end with a recorder as the browser
  MacApp              final audit, part MAC, with the macOS platform injected (this PC runs
                      Windows): ~/Applications/ChartDesk.app through the routes into a target_dir
                      (Info.plist read back with plistlib, the script's text and its executable bit,
                      the .icns's header / chunk table / PNGs), the Desktop link, the MARK rules (a
                      foreign app is a 409 and untouched, a foreign Desktop entry is skipped, a
                      marked ChartDesk.command of an earlier version is removed and an unmarked one
                      kept), replace and remove; the script run by sh (Git's sh here) with a
                      stand-in Python; python_info's Apple / too-old report; launch.py's `open -na`
                      on macOS, its fall-through and its osascript alert; the owner's zip script
"""
import base64
import hashlib
import http.client
import importlib.util
import json
import os
import plistlib
import re
import shlex
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WINDOWS = os.name == "nt"
SYS32 = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32")


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


srv = _load("cd_server53", os.path.join(ROOT, "start-server.py"))          # puts ROOT on sys.path
launch = _load("cd_launch53", os.path.join(ROOT, "launch", "launch.py"))
from server import desktop as sd           # noqa: E402
from server import offline as so           # noqa: E402
from server import probe as cdprobe        # noqa: E402
from server.guards import APP_CSP          # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import token_helper                         # noqa: E402  (requests with X-ChartDesk: 1 also carry the access token)


def without_ticket(test, opened):
    """Security pass: every argument list a launcher run recorded, its single-use unlock ticket
    (#cd-ticket=<ticket>, server/access.py) checked to be there and cut off. Each run gets its own."""
    out, seen = [], set()
    for args in opened:
        test.assertRegex(args[-1], r"#cd-ticket=[A-Za-z0-9_-]{20,}$")
        base, _, ticket = args[-1].partition("#cd-ticket=")
        test.assertNotIn(ticket, seen, "a new ticket for every start")
        seen.add(ticket)
        out.append([*args[:-1], base])
    return out

ENV = {**os.environ, "CHARTDESK_TEST_CRUMB": "fail", "CHARTDESK_TEST_NO_DIALOG": "1"}
ENV.pop("CHARTDESK_TEST_NO_REGISTRY", None)
SCRATCH = tempfile.mkdtemp(prefix="chartdesk-desktop-test-")
STARTED = set()
SYSTEM_PROXY = bool(urllib.request.getproxies()) and not urllib.request.proxy_bypass("127.0.0.1")
REAL_DESKTOP_BEFORE = None


def scratch_dir():
    return tempfile.mkdtemp(dir=SCRATCH)


# Safety net: for this whole test process the "real" Desktop and Start menu are scratch stand-ins.
# Every Shortcuts object, including the one inside each server these tests start, looks them up
# through server.desktop.real_folders at call time, so even broken code under test (say, a server
# that ignores target_dir) writes only here. They must still be empty at the end (tearDownModule).
# The genuine lookup is kept for the before/after check of the real folders.
REAL_FOLDERS = sd.real_folders
STAND_IN = {"desktop": scratch_dir(), "startMenu": scratch_dir(), "applications": scratch_dir()}


def _stand_in_folders(kind, env=None, home=None):
    if kind == "macos":
        return {"desktop": STAND_IN["desktop"], "startMenu": None, "applications": STAND_IN["applications"]}
    return {"desktop": STAND_IN["desktop"], "startMenu": STAND_IN["startMenu"]}


sd.real_folders = _stand_in_folders


def free_port():
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def kill_tree(pid):
    if WINDOWS:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True)
    else:
        try:
            os.kill(pid, 9)
        except OSError:
            pass
    STARTED.discard(pid)


def pids_with(text):
    """Processes whose command line contains `text` (a unique scratch path), by id."""
    if not WINDOWS:
        return []
    ps = ("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*" + text.replace("'", "''")
          + "*' } | ForEach-Object { $_.ProcessId }")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True,
                         timeout=60).stdout
    return [int(x) for x in out.split()]


def real_shortcut_state():
    """(exists, mtime) of the real Desktop / Start-menu ChartDesk shortcuts: must never change here."""
    if not WINDOWS:
        return None
    folders = REAL_FOLDERS("windows")
    out = []
    for p in sd.shortcut_paths("windows", folders).values():
        out.append((p, os.path.exists(p), os.path.getmtime(p) if os.path.exists(p) else None))
    return out


def read_lnk(path):
    """A .lnk's fields, read with WScript.Shell independently of server/desktop.py."""
    ps = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:CD_TEST_LNK); "
          "[pscustomobject]@{TargetPath=$s.TargetPath; Arguments=$s.Arguments; IconLocation=$s.IconLocation; "
          "WorkingDirectory=$s.WorkingDirectory; Description=$s.Description} | ConvertTo-Json -Compress")
    p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                       text=True, timeout=60, env={**os.environ, "CD_TEST_LNK": path})
    return json.loads(p.stdout)


def read_lnk_unicode(path):
    """A .lnk's fields through Shell.Application (Unicode, unlike WScript.Shell, which converts to
    the ANSI code page), independently of server/desktop.py. Output is ASCII-escaped JSON."""
    ps = ("$f = (New-Object -ComObject Shell.Application).NameSpace([IO.Path]::GetDirectoryName($env:CD_TEST_LNK)).ParseName("
          "[IO.Path]::GetFileName($env:CD_TEST_LNK)); $l = $f.GetLink; $p = ''; $i = $l.GetIconLocation([ref]$p); "
          "$j = [pscustomobject]@{Path=$l.Path; Arguments=$l.Arguments; WorkingDirectory=$l.WorkingDirectory; IconLocation=\"$p,$i\"} "
          "| ConvertTo-Json -Compress; [regex]::Replace($j, '[^\\x00-\\x7F]', { param($m) '\\u{0:x4}' -f [int][char]$m.Value })")
    p = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                       timeout=60, env={**os.environ, "CD_TEST_LNK": path})
    return json.loads(p.stdout.decode("ascii"))


def recorded(record):
    """How many app windows the recorder 'browser' has logged so far (0 before its first run);
    whole lines only, so a line still being written is not read half."""
    try:
        with open(record, encoding="utf-8") as f:
            return f.read().count("\n")
    except FileNotFoundError:
        return 0


# The recorder that stands in for the browser runs on the BASE interpreter. launch.py starts the
# browser with DETACHED_PROCESS (no console), and a venv's Scripts\python.exe is a console redirector
# that starts the base python.exe as its child: with no console to hand down, Windows makes a new one
# for it (conhost.exe), which took 3.5-8 s here and more under load. That was the recorder's start,
# not the launcher's: a real browser is a GUI program. The base interpreter starts in about 0.05 s
# detached and opens no console. `-I -S`: no user site or site-packages, nothing from the environment.
RECORDER_PYTHON = next((p for p in (getattr(sys, "_base_executable", None), sys.executable)
                        if p and os.path.isfile(p)), sys.executable)
RECORD_WAIT_S = 60          # how long a test waits for the recorder's line (the real condition)


def recorder(rec_dir):
    """(record file, the CHARTDESK_TEST_BROWSER command) of a recorder 'browser' in rec_dir."""
    record = os.path.join(rec_dir, "opened.jsonl")
    fake = os.path.join(rec_dir, "fake_browser.py")
    with open(fake, "w", encoding="utf-8") as f:
        f.write("import json, sys\nwith open(sys.argv[1], 'a', encoding='utf-8') as f:\n"
                "    f.write(json.dumps(sys.argv[2:]) + '\\n')\n")
    return record, [RECORDER_PYTHON, "-I", "-S", fake, record]


def wait_recorded(record, n, t0, limit=RECORD_WAIT_S):
    """Wait until the recorder has logged n windows (or `limit` s from t0 passed); the lines."""
    while recorded(record) < n and time.monotonic() - t0 < limit:
        time.sleep(0.02)
    try:
        with open(record, encoding="utf-8") as f:
            text = f.read()
    except FileNotFoundError:
        return []
    return [json.loads(x) for x in text[:text.rfind("\n") + 1].splitlines()]


def write_foreign_lnk(path, target):
    ps = ("$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:CD_TEST_LNK); "
          "$s.TargetPath = $env:CD_TEST_TARGET; $s.Description = 'someone else'; $s.Save()")
    subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                   timeout=60, env={**os.environ, "CD_TEST_LNK": path, "CD_TEST_TARGET": target}, check=True)


# What item 53's macOS branch wrote on the Desktop before part MAC (server/desktop.py
# command_file_text at 3946ecb, for python /usr/local/bin/python3, root /Users/al/ChartDesk, no options)
OLD_COMMAND = ("#!/bin/sh\n"
               "# ChartDesk shortcut, made by ChartDesk (X-ChartDesk-Shortcut=1).\n"
               "# Starts the ChartDesk server if it is not running, then opens the app in its own window.\n"
               "cd /Users/al/ChartDesk || exit 1\n"
               "exec /usr/local/bin/python3 /Users/al/ChartDesk/launch/launch.py\n")


def parse_desktop_exec(value):
    """Undo desktop_string + desktop_exec_arg by the Desktop Entry Specification's rules: string
    escapes first, then the Exec quoting (backslash escapes inside double quotes), then %%."""
    s, i, unesc = value, 0, []
    while i < len(s):                                   # string-level: \\ \s \n \t \r
        if s[i] == "\\" and i + 1 < len(s):
            unesc.append({"\\": "\\", "s": " ", "n": "\n", "t": "\t", "r": "\r"}.get(s[i + 1], "\\" + s[i + 1]))
            i += 2
        else:
            unesc.append(s[i])
            i += 1
    s = "".join(unesc)
    args, cur, i, quoted, have = [], [], 0, False, False
    while i < len(s):
        c = s[i]
        if quoted:
            if c == "\\" and i + 1 < len(s) and s[i + 1] in '"`$\\':
                cur.append(s[i + 1])
                i += 2
                continue
            if c == '"':
                quoted = False
            else:
                cur.append(c)
        elif c == '"':
            quoted, have = True, True
        elif c == " ":
            if cur or have:
                args.append("".join(cur))
            cur, have = [], False
        else:
            cur.append(c)
        i += 1
    if cur or have:
        args.append("".join(cur))
    return [a.replace("%%", "%") for a in args]


# ==== what the shortcut holds =====================================================================

class ShortcutText(unittest.TestCase):
    def test_launcher_options(self):
        d = os.path.join(ROOT, "userdata")
        self.assertEqual(sd.launcher_options(8086, d, d), [], "the defaults need no options")
        self.assertEqual(sd.launcher_options(8086, None, d), [])
        self.assertEqual(sd.launcher_options(8090, d, d), ["--port", "8090"])
        other = os.path.join(SCRATCH, "data folder")
        self.assertEqual(sd.launcher_options(8186, other, d), ["--port", "8186", "--userdata", os.path.abspath(other)])
        self.assertEqual(sd.launcher_options(8086, d + os.sep, d), [], "the same folder spelled with a slash")

    def test_wsh_quote_and_windows_spec(self):
        self.assertEqual(sd.wsh_quote("C:\\a\\b.vbs"), "C:\\a\\b.vbs")
        self.assertEqual(sd.wsh_quote("C:\\my folder\\b.vbs"), '"C:\\my folder\\b.vbs"')
        self.assertEqual(sd.wsh_quote(""), '""')
        with self.assertRaises(ValueError):
            sd.wsh_quote('C:\\a"b')
        spec = sd.windows_spec("C:\\Apps\\Chart Desk", ["--port", "8090", "--userdata", "D:\\My Data"],
                               system_root="C:\\Windows")
        self.assertEqual(spec["target"], "C:\\Windows\\System32\\wscript.exe")
        self.assertEqual(spec["arguments"], '"C:\\Apps\\Chart Desk\\launch\\ChartDesk.vbs" --port 8090 --userdata "D:\\My Data"')
        self.assertEqual(spec["workingDirectory"], "C:\\Apps\\Chart Desk")
        self.assertEqual(spec["icon"], "C:\\Apps\\Chart Desk\\icons\\chartdesk.ico,0")
        self.assertEqual(spec["description"], sd.DESCRIPTION)
        self.assertTrue(os.path.isfile(os.path.join(ROOT, "launch", "ChartDesk.vbs")), "the target exists")
        self.assertTrue(os.path.isfile(os.path.join(ROOT, "icons", "chartdesk.ico")), "the icon exists")

    def test_desktop_entry_round_trip(self):
        tricky = ["/usr/bin/python3", "/home/al $x/Chart \"Desk\"/launch/launch.py", "--port", "8090",
                  "--userdata", "/data/100% `cool`\\dir", "plain"]
        for a in tricky[1:]:
            self.assertNotEqual(sd.desktop_exec_arg(a), "", a)
        line = " ".join(sd.desktop_exec_arg(a) for a in tricky)
        self.assertEqual(parse_desktop_exec(sd.desktop_string(line)), tricky)
        self.assertEqual(sd.desktop_exec_arg("--port"), "--port", "no quotes when not needed")
        self.assertEqual(sd.desktop_exec_arg("50%"), "50%%")
        with self.assertRaises(ValueError):
            sd.desktop_exec_arg("a\nb")
        text = sd.desktop_entry_text("/usr/bin/python3", "/opt/chart desk", ["--port", "8090"])
        lines = dict(ln.split("=", 1) for ln in text.splitlines()[1:] if "=" in ln)
        self.assertEqual(text.splitlines()[0], "[Desktop Entry]")
        self.assertEqual((lines["Type"], lines["Name"], lines["Terminal"]), ("Application", "ChartDesk", "false"))
        self.assertEqual(parse_desktop_exec(lines["Exec"]),
                         ["/usr/bin/python3", "/opt/chart desk/launch/launch.py", "--port", "8090"])
        self.assertEqual(lines["Icon"], "/opt/chart desk/icons/chartdesk-512.png")
        self.assertEqual(lines["Path"], "/opt/chart desk")
        self.assertIn(sd.MARK, text.splitlines())
        self.assertTrue(text.endswith("\n"))

    def test_xdg_desktop_dir(self):
        self.assertEqual(sd.xdg_desktop_dir("/home/a"), "/home/a/Desktop")
        cfg = '# comment\nXDG_DOWNLOAD_DIR="$HOME/Downloads"\nXDG_DESKTOP_DIR="$HOME/Escritorio"\n'
        self.assertEqual(sd.xdg_desktop_dir("/home/a", cfg), "/home/a/Escritorio")
        self.assertEqual(sd.xdg_desktop_dir("/home/a", 'XDG_DESKTOP_DIR="/mnt/desk"'), "/mnt/desk")
        self.assertEqual(sd.xdg_desktop_dir("/home/a", 'XDG_DESKTOP_DIR="relative"'), "/home/a/Desktop")

    def test_is_ours_and_paths(self):
        self.assertTrue(sd.is_ours("windows", {"exists": True, "description": sd.DESCRIPTION}))
        self.assertTrue(sd.is_ours("windows", {"exists": True, "target": "C:\\Windows\\System32\\wscript.exe",
                                               "arguments": "\"D:\\Old ChartDesk\\launch\\ChartDesk.vbs\""}),
                        "an older ChartDesk copy's shortcut is replaced too")
        self.assertFalse(sd.is_ours("windows", {"exists": True, "target": "C:\\Windows\\notepad.exe"}))
        self.assertFalse(sd.is_ours("windows", {"exists": False, "description": sd.DESCRIPTION}))
        self.assertTrue(sd.is_ours("linux", {"exists": True, "text": "x\n" + sd.MARK + "\n"}))
        self.assertFalse(sd.is_ours("macos", {"exists": True, "text": "#!/bin/sh\necho hi\n"}))
        self.assertTrue(sd.is_ours("macos", {"exists": True, "text": OLD_COMMAND}), "an earlier version's .command")
        self.assertEqual(sd.platform_kind("win32"), "windows")
        self.assertEqual(sd.platform_kind("darwin"), "macos")
        self.assertEqual(sd.platform_kind("linux"), "linux")
        self.assertEqual(sd.platform_kind("emscripten"), "other")
        p = sd.shortcut_paths("windows", {"desktop": "D", "startMenu": "S"})
        self.assertEqual(p, {"desktop": os.path.join("D", "ChartDesk.lnk"), "startMenu": os.path.join("S", "ChartDesk.lnk")})
        self.assertEqual(sd.shortcut_paths("macos", sd.test_folders("macos", "T"))["startMenu"], None)
        self.assertEqual(sd.shortcut_paths("linux", sd.test_folders("linux", "T"))["startMenu"],
                         os.path.join("T", "start-menu", "chartdesk.desktop"))
        self.assertEqual(sd.shortcut_paths("other", {"desktop": "D"}), {"desktop": None, "startMenu": None})


# ==== the routes, in process =========================================================================

def handle(s, method, query="", body=b"", port=8186):
    status, out, headers = s.handle(method, sd.PATH, query, body, port)
    return status, json.loads(out), headers


class ShortcutRoutes(unittest.TestCase):
    def test_target_dir_only_with_the_test_switch(self):
        d = scratch_dir()
        normal = sd.Shortcuts(ROOT, kind="linux", folders={"desktop": scratch_dir(), "startMenu": None})
        for method, body in (("GET", b""), ("POST", b"{}"), ("DELETE", b"")):
            st, out, _ = handle(normal, method, "target_dir=" + d, body)
            self.assertEqual((st, out["error"]), (400, "bad_request"), method)
            self.assertIn("--allow-test-dirs", out["detail"])
        self.assertEqual(os.listdir(d), [], "nothing written where the client pointed")
        test = sd.Shortcuts(ROOT, kind="linux", test_dirs=True, folders={"desktop": "/never", "startMenu": None})
        for method, body in (("GET", b""), ("POST", b"{}"), ("DELETE", b"")):
            st, out, _ = handle(test, method, "", body)
            self.assertEqual(st, 400, method)
            self.assertIn("must name a target_dir", out["detail"])
        for bad in ("target_dir=relative/dir", "target_dir=" + os.path.join(d, "missing"), "target_dir=",
                    f"target_dir={d}&target_dir={d}"):
            self.assertEqual(handle(test, "GET", bad)[0], 400, bad)
        self.assertEqual(handle(test, "GET", "target_dir=" + d)[0], 200)

    def test_strict_requests(self):
        d = scratch_dir()
        s = sd.Shortcuts(ROOT, kind="linux", test_dirs=True)
        q = "target_dir=" + d
        cases = [("GET", q + "&x=1", b""), ("GET", q, b"{}"), ("POST", q, b"[]"), ("POST", q, b"nope"),
                 ("POST", q, b'{"startMenu": "yes"}'), ("POST", q, b'{"startMenu": true, "path": "C:\\\\x"}'),
                 ("POST", q, b'{"desktop": "/tmp"}'), ("DELETE", q, b'{"x": 1}'), ("GET", "a=1&&", b"")]
        for method, query, body in cases:
            self.assertEqual(handle(s, method, query, body)[0], 400, (method, query, body))
        self.assertEqual(os.listdir(d), [], "a refused request writes nothing")
        st, out, h = s.handle("PUT", sd.PATH, q, b"{}", 8186)
        self.assertEqual((st, h.get("Allow")), (405, "GET, POST, DELETE"))
        self.assertEqual(s.handle("GET", sd.PATH + "/x", q, b"", 8186)[0], 404)
        other = sd.Shortcuts(ROOT, kind="other", test_dirs=True)
        self.assertEqual(handle(other, "POST", q, b"{}")[0], 501)
        st, out, _ = handle(other, "GET", q)
        self.assertEqual((st, out["supported"]), (200, False))

    def test_linux_files(self):
        d = scratch_dir()
        ud = scratch_dir()
        s = sd.Shortcuts(ROOT, userdata_dir=ud, kind="linux", test_dirs=True, python="/usr/bin/python3")
        q = "target_dir=" + d
        st, out, _ = handle(s, "GET", q, port=8090)
        self.assertEqual((st, out["platform"], out["startMenuLabel"], out["desktop"]["exists"]), (200, "linux", "applications menu", False))
        self.assertEqual(out["options"], ["--port", "8090", "--userdata", os.path.abspath(ud)])
        st, out, _ = handle(s, "POST", q, b'{"startMenu": true}', port=8090)
        self.assertEqual(st, 200, out)
        self.assertEqual([c["where"] for c in out["created"]], ["desktop", "startMenu"])
        desk, menu = os.path.join(d, "ChartDesk.desktop"), os.path.join(d, "start-menu", "chartdesk.desktop")
        for p in (desk, menu):
            with open(p, encoding="utf-8") as f:
                text = f.read()
            self.assertEqual(text, sd.desktop_entry_text("/usr/bin/python3", ROOT, ["--port", "8090", "--userdata", os.path.abspath(ud)]))
        self.assertFalse([n for n in os.listdir(d) if n.endswith(".tmp")], "no temp file left")
        st, out, _ = handle(s, "POST", q, b"{}", port=8090)
        self.assertEqual([(c["where"], c["replaced"]) for c in out["created"]], [("desktop", True)])
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["desktop"]["exists"], out["startMenu"]["exists"]), (True, True))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(sorted(r["where"] for r in out["removed"]), ["desktop", "startMenu"])
        self.assertFalse(os.path.exists(desk) or os.path.exists(menu))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual((st, out["removed"], out["kept"]), (200, [], []))

    def test_foreign_files_are_left_alone(self):
        """A Desktop file of the shortcut's name that ChartDesk did not make: 409 on create,
        kept on remove, untouched; once it is gone, ChartDesk's own is made (Linux here; the Mac
        app's rules are MacApp's)."""
        d = scratch_dir()
        s = sd.Shortcuts(ROOT, kind="linux", test_dirs=True, python="/usr/bin/python3")
        q = "target_dir=" + d
        foreign = os.path.join(d, "ChartDesk.desktop")
        with open(foreign, "w") as f:
            f.write("[Desktop Entry]\nName=mine\n")
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual((st, out["error"], out["path"]), (409, "not_ours", foreign))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual((st, out["removed"], [k["reason"] for k in out["kept"]]), (200, [], ["not made by ChartDesk"]))
        with open(foreign) as f:
            self.assertEqual(f.read(), "[Desktop Entry]\nName=mine\n", "untouched")
        os.remove(foreign)
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual(st, 200, out)
        self.assertEqual([c["where"] for c in out["created"]], ["desktop"])
        with open(foreign) as f:
            self.assertIn(sd.MARK, f.read())

    def test_status_tells_ours_from_a_foreign_file(self):
        """GET decides ownership the way POST/DELETE do; a foreign file in the optional menu spot
        is skipped (left alone) and the Desktop shortcut is still made; a foreign Desktop file is a
        409 and nothing at all is written."""
        d = scratch_dir()
        s = sd.Shortcuts(ROOT, kind="linux", test_dirs=True, python="/usr/bin/python3")
        q = "target_dir=" + d
        desk, menu = os.path.join(d, "ChartDesk.desktop"), os.path.join(d, "start-menu", "chartdesk.desktop")
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["desktop"], out["startMenu"]), ({"path": desk, "exists": False, "ours": False},
                                                              {"path": menu, "exists": False, "ours": False}))
        os.makedirs(os.path.dirname(menu))
        other = "[Desktop Entry]\nType=Application\nName=ChartDesk\nExec=/opt/browser --app-id=x\n"
        with open(menu, "w", encoding="utf-8", newline="\n") as f:
            f.write(other)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["startMenu"], {"path": menu, "exists": True, "ours": False})
        st, out, _ = handle(s, "POST", q, b'{"startMenu": true}')
        self.assertEqual(st, 200, out)
        self.assertEqual([c["where"] for c in out["created"]], ["desktop"], "the Desktop shortcut is still made")
        self.assertEqual([(k["where"], k["path"]) for k in out["skipped"]], [("startMenu", menu)])
        self.assertIn("did not make", out["skipped"][0]["reason"])
        with open(menu, encoding="utf-8") as f:
            self.assertEqual(f.read(), other, "the other file is untouched")
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["desktop"]["ours"], out["startMenu"]["ours"]), (True, False))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(([r["where"] for r in out["removed"]], [k["where"] for k in out["kept"]]), (["desktop"], ["startMenu"]))
        # a foreign file on the Desktop: 409 up front, and the menu spot is not written either
        os.remove(menu)
        with open(desk, "w", encoding="utf-8", newline="\n") as f:
            f.write(other)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["desktop"], {"path": desk, "exists": True, "ours": False})
        st, out, _ = handle(s, "POST", q, b'{"startMenu": true}')
        self.assertEqual((st, out["error"], out["where"]), (409, "not_ours", "desktop"))
        self.assertIn("leaves it alone", out["detail"])
        self.assertNotIn("delete", out["detail"].lower(), "never invites deleting another program's file")
        self.assertFalse(os.path.exists(menu), "a refused create writes nothing")
        with open(desk, encoding="utf-8") as f:
            self.assertEqual(f.read(), other)


# ==== a real .lnk (Windows) ============================================================================

@unittest.skipUnless(WINDOWS, "Windows shortcuts")
class WindowsShortcut(unittest.TestCase):
    def tearDown(self):
        for pid in list(STARTED):
            kill_tree(pid)

    def test_create_read_back_replace_remove(self):
        d, ud = scratch_dir(), scratch_dir()
        s = sd.Shortcuts(ROOT, userdata_dir=ud, default_userdata=os.path.join(ROOT, "userdata"), test_dirs=True)
        self.assertEqual(s.kind, "windows")
        q = "target_dir=" + d
        st, out, _ = handle(s, "POST", q, b'{"startMenu": true}', port=8186)
        self.assertEqual(st, 200, out)
        q_ = lambda a: f'"{a}"' if " " in a else a          # how wscript.exe reads one argument
        args = f'{q_(os.path.join(ROOT, "launch", "ChartDesk.vbs"))} --port 8186 --userdata {q_(ud)}'
        for c, path in zip(out["created"], (os.path.join(d, "ChartDesk.lnk"), os.path.join(d, "start-menu", "ChartDesk.lnk"))):
            self.assertEqual(c["path"], path)
            lnk = read_lnk(path)
            self.assertEqual(lnk["TargetPath"].lower(), os.path.join(SYS32, "wscript.exe").lower(), "target: the hidden launcher's host")
            self.assertEqual(lnk["Arguments"], args, "the launcher, with this server's port and data folder")
            self.assertEqual(lnk["IconLocation"], os.path.join(ROOT, "icons", "chartdesk.ico") + ",0", "the app icon")
            self.assertEqual(lnk["WorkingDirectory"], ROOT)
            self.assertEqual(lnk["Description"], sd.DESCRIPTION)
            self.assertEqual((c["target"], c["arguments"], c["icon"]), (lnk["TargetPath"], lnk["Arguments"], lnk["IconLocation"]),
                             "the route reports what is on disk")
        st, out, _ = handle(s, "POST", q, b"{}", port=8186)
        self.assertEqual([(c["where"], c["replaced"]) for c in out["created"]], [("desktop", True)])
        st, out, _ = handle(s, "GET", q, port=8186)
        self.assertEqual((out["desktop"]["exists"], out["startMenu"]["exists"]), (True, True))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(sorted(r["where"] for r in out["removed"]), ["desktop", "startMenu"])
        self.assertEqual(os.listdir(d), ["start-menu"])
        self.assertEqual(os.listdir(os.path.join(d, "start-menu")), [])

    def test_non_ascii_and_spaced_paths(self):
        """A Desktop and a data folder with spaces and letters outside the ANSI code page (Greek,
        CJK). WScript.Shell turned those into "?" (or could not save at all); the IShellLinkW
        writer keeps them, and PowerShell's answer is ASCII-escaped JSON."""
        base = scratch_dir()
        d = os.path.join(base, "Área de trabajo ñ 桌面")
        ud = os.path.join(base, "Données 数据 Δεδομένα")
        os.makedirs(d)
        s = sd.Shortcuts(ROOT, userdata_dir=ud, default_userdata=os.path.join(ROOT, "userdata"), test_dirs=True)
        st, out, _ = handle(s, "POST", "target_dir=" + urllib.parse.quote(d), b"{}", port=8086)
        self.assertEqual(st, 200, out)
        path = os.path.join(d, "ChartDesk.lnk")
        self.assertEqual(out["created"][0]["path"], path)
        self.assertTrue(os.path.isfile(path))
        lnk = read_lnk_unicode(path)
        self.assertTrue(lnk["Arguments"].endswith(f' --userdata "{ud}"'), ascii(lnk["Arguments"]))
        self.assertNotIn("--port", lnk["Arguments"], "8086 is the default")
        self.assertEqual(out["created"][0]["arguments"], lnk["Arguments"])
        self.assertEqual(lnk["Path"].lower(), os.path.join(SYS32, "wscript.exe").lower())
        self.assertEqual(lnk["IconLocation"], os.path.join(ROOT, "icons", "chartdesk.ico") + ",0")
        st, out, _ = handle(s, "GET", "target_dir=" + urllib.parse.quote(d))
        self.assertTrue(out["desktop"]["exists"])
        st, out, _ = handle(s, "DELETE", "target_dir=" + urllib.parse.quote(d))
        self.assertEqual([r["path"] for r in out["removed"]], [path], "read back as ours through the escaped JSON")

    def test_a_foreign_lnk_is_refused_and_kept(self):
        d = scratch_dir()
        s = sd.Shortcuts(ROOT, test_dirs=True)
        foreign = os.path.join(d, "ChartDesk.lnk")
        write_foreign_lnk(foreign, os.path.join(SYS32, "notepad.exe"))
        before = read_lnk(foreign)
        st, out, _ = handle(s, "POST", "target_dir=" + d, b"{}")
        self.assertEqual((st, out["error"]), (409, "not_ours"))
        st, out, _ = handle(s, "DELETE", "target_dir=" + d)
        self.assertEqual((st, out["removed"], len(out["kept"])), (200, [], 1))
        self.assertEqual(read_lnk(foreign), before, "the other program's shortcut is untouched")

    def test_status_and_a_foreign_start_menu_lnk(self):
        """GET reads each .lnk back (one PowerShell run, only when a file is there) and says whether
        ChartDesk made it; a foreign Start-menu ChartDesk.lnk (ticked box) no longer blocks the
        Desktop shortcut; a file that is not a shortcut at all counts as foreign."""
        d = scratch_dir()
        s = sd.Shortcuts(ROOT, test_dirs=True)
        q = "target_dir=" + d
        desk, menu = os.path.join(d, "ChartDesk.lnk"), os.path.join(d, "start-menu", "ChartDesk.lnk")
        calls = []
        real_ps = s.powershell
        s.powershell = lambda op, jobs: calls.append(op) or real_ps(op, jobs)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["desktop"]["exists"], out["desktop"]["ours"], out["startMenu"]["exists"]), (False, False, False))
        self.assertEqual(calls, [], "nothing there: no PowerShell run")
        os.makedirs(os.path.dirname(menu))
        write_foreign_lnk(menu, os.path.join(SYS32, "notepad.exe"))
        before = read_lnk(menu)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["startMenu"], {"path": menu, "exists": True, "ours": False})
        self.assertEqual(calls, ["read"])
        st, out, _ = handle(s, "POST", q, b'{"startMenu": true}')
        self.assertEqual(st, 200, out)
        self.assertEqual([c["path"] for c in out["created"]], [desk])
        self.assertEqual([k["path"] for k in out["skipped"]], [menu])
        self.assertEqual(read_lnk(menu), before, "the foreign Start-menu shortcut is untouched")
        self.assertEqual(read_lnk(desk)["Description"], sd.DESCRIPTION)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["desktop"]["ours"], out["startMenu"]["ours"]), (True, False))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(([r["path"] for r in out["removed"]], [k["path"] for k in out["kept"]]), ([desk], [menu]))
        with open(desk, "wb") as f:
            f.write(b"not a shortcut")
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["desktop"], {"path": desk, "exists": True, "ours": False}, "unreadable = not ours")
        self.assertEqual(handle(s, "POST", q, b"{}")[0], 409)

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_double_clicking_the_shortcut(self):
        """Accept: the shortcut's own command (wscript.exe + its Arguments, what Explorer runs on a
        double-click) cold-starts the server and opens the app window; a second double-click
        opens another window and starts no second server. The browser is a recorder."""
        d, ud, rec_dir = scratch_dir(), scratch_dir(), scratch_dir()
        port = free_port()
        s = sd.Shortcuts(ROOT, userdata_dir=ud, default_userdata=os.path.join(ROOT, "userdata"), test_dirs=True)
        st, out, _ = handle(s, "POST", "target_dir=" + d, b"{}", port=port)
        self.assertEqual(st, 200, out)
        lnk = read_lnk(out["created"][0]["path"])
        record, browser = recorder(rec_dir)
        env = {**ENV, "CHARTDESK_TEST_BROWSER": json.dumps(browser)}
        cmdline = f'"{lnk["TargetPath"]}" {lnk["Arguments"]}'
        try:
            for run in (1, 2):
                t0 = time.monotonic()
                subprocess.run(cmdline, env=env, cwd=lnk["WorkingDirectory"], timeout=60)
                opened = wait_recorded(record, run, t0)
                took = time.monotonic() - t0
                self.assertEqual(len(opened), run, f"run {run}: after {took:.1f} s the recorder logged {opened}")
                self.assertEqual(without_ticket(self, opened)[-1], [f"--app=http://127.0.0.1:{port}/?app=1"],
                                 "its own window, flagged once")
                self.assertLess(took, 6.0, f"run {run}: the app window was asked for after {took:.1f} s")
                h = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5).read())
                self.assertEqual(h["app"], "ChartDesk")
            with open(os.path.join(ud, "server.log"), encoding="utf-8") as f:
                self.assertEqual(f.read().count("=== "), 1, "the second double-click started no server")
        finally:
            for pid in pids_with(ud):
                kill_tree(pid)


# ==== over HTTP ==========================================================================================

def start_server(**kw):
    httpd = srv.build(port=0, root=ROOT, userdata=scratch_dir(), warm_crumb=False, **kw)
    token_helper.register(httpd.server_address[1], httpd.app.store.dir)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
class LiveRoutes(unittest.TestCase):
    def req(self, port, method, path, body=None, headers=None, header=True):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
        h = {"Host": f"127.0.0.1:{port}", **({"X-ChartDesk": "1"} if header else {}), **(headers or {})}
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        b = r.read()
        c.close()
        return r, b

    def test_guards(self):
        httpd = start_server(allow_test_dirs=True)
        port = httpd.server_address[1]
        d = scratch_dir()
        path = sd.PATH + "?target_dir=" + urllib.parse.quote(d)
        try:
            refusals = [({}, False), ({"X-ChartDesk": "yes"}, False), ({"Origin": "https://evil.test"}, True),
                        ({"Origin": f"http://localhost:{port}"}, True), ({"Sec-Fetch-Site": "cross-site"}, True),
                        ({"Sec-Fetch-Site": "same-site"}, True), ({"Sec-Fetch-Site": "none"}, True)]
            for method in ("GET", "POST", "DELETE", "HEAD", "PUT", "OPTIONS"):
                for extra, with_header in refusals:
                    r, b = self.req(port, method, path, body=b"{}" if method == "POST" else None, headers=extra, header=with_header)
                    self.assertEqual(r.status, 403, (method, extra))
            self.assertEqual(os.listdir(d), [], "a refused request writes nothing")
            r, b = self.req(port, "GET", path, headers={"Origin": f"http://127.0.0.1:{port}", "Sec-Fetch-Site": "same-origin"})
            self.assertEqual(r.status, 200, b)
            self.assertEqual(json.loads(b)["testDirs"], True)
            for method in ("HEAD", "PUT", "PATCH"):
                r, b = self.req(port, method, path)
                self.assertEqual((r.status, r.getheader("Allow")), (405, "GET, POST, DELETE"), method)
            r, b = self.req(port, "POST", path, body=b"x" * 5000)
            self.assertEqual(r.status, 413)
            r, b = self.req(port, "GET", sd.PATH)
            self.assertEqual(r.status, 400, "the test server insists on target_dir")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_a_normal_server_refuses_target_dir(self):
        httpd = start_server()
        port = httpd.server_address[1]
        d = scratch_dir()
        try:
            r, b = self.req(port, "POST", sd.PATH + "?target_dir=" + urllib.parse.quote(d), body=b"{}")
            self.assertEqual((r.status, json.loads(b)["error"]), (400, "bad_request"))
            r, b = self.req(port, "DELETE", sd.PATH + "?target_dir=" + urllib.parse.quote(d))
            self.assertEqual(r.status, 400)
            self.assertEqual(os.listdir(d), [])
            self.assertEqual(os.listdir(STAND_IN["desktop"]), [], "nor anywhere else")
            r, b = self.req(port, "GET", sd.PATH)          # read-only status of the "real" folders
            out = json.loads(b)
            self.assertEqual((r.status, out["testDirs"], out["options"]), (200, False, ["--port", str(port), "--userdata", httpd.app.desktop.userdata_dir]))
            self.assertEqual(os.path.dirname(out["desktop"]["path"]), STAND_IN["desktop"],
                             "the safety net is in effect: the server's 'real' Desktop is a scratch stand-in")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_help_lists_the_switch(self):
        out = subprocess.run([sys.executable, os.path.join(ROOT, "start-server.py"), "--help"],
                             capture_output=True, text=True, timeout=30)
        self.assertIn("--allow-test-dirs", out.stdout)
        self.assertIn("TESTS ONLY", out.stdout)


# ==== offline page and worker ==============================================================================

def browser_hash(script_bytes, normalize=True):
    """The CSP source a browser accepts for an inline script: SHA-256 of its text after the HTML
    parser's newline normalization (written independently of server/offline.py)."""
    text = re.sub(rb"\r\n?", b"\n", script_bytes) if normalize else script_bytes
    return "'sha256-" + base64.b64encode(hashlib.sha256(text).digest()).decode("ascii") + "'"


class OfflinePage(unittest.TestCase):
    def page(self):
        with open(os.path.join(ROOT, "offline.html"), "rb") as f:
            return f.read()

    def test_csp_allows_exactly_its_script(self):
        html = self.page()
        scripts = re.findall(rb"<script>(.*?)</script>", html, re.S)
        self.assertEqual(len(scripts), 1)
        self.assertNotIn(b"<script ", html, "no external or attribute-carrying script")
        csp = so.offline_csp(html)
        self.assertIn(f"script-src {browser_hash(scripts[0])};", csp)
        self.assertIn("default-src 'none'", csp)
        self.assertIn("connect-src 'self'", csp)
        self.assertEqual(so.offline_csp(b"<p>no script</p>").split("script-src ")[1].split(";")[0], "'none'")
        for needle in (b"isn't running", b"desktop shortcut", b"Retry", b'href=""', b"/api/health"):
            self.assertIn(needle, html)
        links = re.findall(rb"<link [^>]*>", html)
        self.assertEqual(len(links), 1)
        self.assertIn(b'rel="icon" href="data:', links[0], "nothing to load while the server is down "
                      "(an inline icon, so the browser does not ask the stopped server for /favicon.ico)")
        self.assertNotIn(b" src=", html)

    def test_csp_hash_is_the_browsers_whatever_the_line_endings(self):
        """The browser hashes the script after the HTML parser turned CR LF / lone CR into LF, so a
        CRLF copy of offline.html (git with core.autocrlf=true) must get the LF file's hash, not the
        hash of its raw bytes (seen in Edge: the raw-byte hash blocked the page's only script)."""
        lf = self.page()
        self.assertNotIn(b"\r", lf, "offline.html is LF in this checkout (.gitattributes eol=lf)")
        script = re.findall(rb"<script>(.*?)</script>", lf, re.S)[0]
        self.assertIn(b"\n", script, "the script spans lines, so the line endings matter")
        want = so.offline_csp(lf)
        self.assertIn(f"script-src {browser_hash(script)};", want)
        for name, copy in (("CRLF", lf.replace(b"\n", b"\r\n")), ("CR", lf.replace(b"\n", b"\r"))):
            self.assertNotEqual(copy, lf)
            self.assertEqual(so.offline_csp(copy), want, f"a {name} copy gets the hash the browser computes")
        self.assertNotIn(browser_hash(script.replace(b"\n", b"\r\n"), normalize=False), want,
                         "the raw CRLF bytes' hash is not what is sent")
        if not os.path.isfile(os.path.join(ROOT, ".gitattributes")):
            return                                # the guest package (item 52) has no git files
        with open(os.path.join(ROOT, ".gitattributes"), encoding="utf-8") as f:
            rules = [ln.split() for ln in f.read().splitlines() if ln.strip() and not ln.startswith("#")]
        for name in ("offline.html", "sw.js"):
            self.assertIn([name, "text", "eol=lf"], rules, f"{name} is checked out with LF everywhere")

    def test_logo_is_the_owners(self):
        """Final audit LOGO: the page's favicon is icons/chartdesk.svg percent-encoded byte for byte, and its head
        shows the same drawing inline (nothing to load while the server is down), element for element; the
        drawing's gradient ids once each; no trace of the old icon (its 32-unit box, the accent square)."""
        import xml.etree.ElementTree as ET
        html = self.page().decode("utf-8")
        with open(os.path.join(ROOT, "icons", "chartdesk.svg"), encoding="utf-8") as f:
            logo = f.read()
        href = re.search(r'<link rel="icon" href="data:image/svg\+xml,([^"]*)">', html)
        self.assertIsNotNone(href, "the favicon is an inline SVG")
        self.assertEqual(urllib.parse.unquote(href.group(1)), logo, "the favicon is the logo file, byte for byte")
        inline = re.findall(r"<svg\b.*?</svg>", html, re.S)
        self.assertEqual(len(inline), 1, "one inline drawing, the head's")
        self.assertIn('<div class="head">', html[:html.index(inline[0])][-400:], "in the card's head")
        tree = lambda el: (el.tag, sorted(el.attrib.items()), [tree(c) for c in el])
        shown, drawn = ET.fromstring(inline[0]), ET.fromstring(logo)
        self.assertEqual({k: v for k, v in shown.attrib.items() if k not in ("width", "height", "aria-hidden")},
                         {k: v for k, v in drawn.attrib.items() if k not in ("role", "aria-label")})
        self.assertEqual((shown.get("width"), shown.get("height"), shown.get("aria-hidden")), ("26", "26", "true"),
                         "26 px as before, decorative (the heading says ChartDesk)")
        self.assertEqual([tree(c) for c in shown], [tree(c) for c in drawn], "the owner's drawing, element for element")
        ids = re.findall(r'\bid="(cd\w+)"', html)
        self.assertEqual(sorted(ids), ["cdBg", "cdCandle", "cdF1", "cdF2", "cdF3", "cdF4", "cdRim"], "each gradient id once")
        self.assertNotIn('viewBox="0 0 32 32"', html, "no old icon")

    def test_rev_in_sw_matches_the_page(self):
        with open(os.path.join(ROOT, "sw.js"), encoding="utf-8") as f:
            sw = f.read()
        rev = re.search(r'const OFFLINE_REV = "([0-9a-f]{12})";', sw)
        self.assertIsNotNone(rev)
        self.assertEqual(rev.group(1), hashlib.sha256(self.page()).hexdigest()[:12],
                         "offline.html changed: set OFFLINE_REV in sw.js to the new hash so browsers re-cache it")

    def test_app_csp_lets_the_worker_register(self):
        self.assertIn("script-src 'self'", APP_CSP)
        self.assertNotIn("worker-src", APP_CSP, "worker-src falls back to script-src 'self'")
        self.assertIn("connect-src 'self'", APP_CSP)

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_served(self):
        httpd = start_server()
        port = httpd.server_address[1]
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/offline.html", timeout=5) as r:
                body, csp, lm = r.read(), r.headers["Content-Security-Policy"], r.headers["Last-Modified"]
                self.assertEqual(r.headers["Content-Type"], "text/html; charset=utf-8")
            self.assertEqual(body, self.page())
            self.assertEqual(csp, so.offline_csp(body), "its own CSP, not the app's")
            req = urllib.request.Request(f"http://127.0.0.1:{port}/offline.html", headers={"If-Modified-Since": lm})
            try:
                urllib.request.urlopen(req, timeout=5)
                self.fail("expected 304")
            except urllib.error.HTTPError as e:
                self.assertEqual((e.code, e.headers["Content-Security-Policy"]), (304, csp), "a 304 keeps the page's CSP")
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/sw.js", timeout=5) as r:
                self.assertEqual(r.headers["Content-Type"], "text/javascript; charset=utf-8")
                self.assertEqual(r.headers["Content-Security-Policy"], APP_CSP)
                self.assertEqual(r.headers["Cache-Control"], "no-cache", "browsers re-check the worker")
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=5) as r:
                self.assertEqual(r.headers["Content-Security-Policy"], APP_CSP, "the app keeps its CSP")
        finally:
            httpd.shutdown()
            httpd.server_close()


# ==== the launcher's open step ===============================================================================

class Capture:
    def __init__(self):
        self.out, self.err, self.gui = [], [], False

    def info(self, t):
        self.out.append(t)

    def error(self, t):
        self.err.append(t)


class FakeProc:
    pid = 4242


class LauncherOpen(unittest.TestCase):
    def test_app_window_url(self):
        self.assertEqual(launch.app_window_url("http://127.0.0.1:8086/"), "http://127.0.0.1:8086/?app=1")
        self.assertEqual(launch.app_window_url("http://127.0.0.1:1/?x=2"), "http://127.0.0.1:1/?x=2&app=1")
        self.assertEqual(launch.app_window_url("http://127.0.0.1:1/?app=1"), "http://127.0.0.1:1/?app=1", "once")
        self.assertEqual(launch.app_window_url("http://127.0.0.1:1/#h"), "http://127.0.0.1:1/?app=1#h")

    def test_windows_discovery(self):
        edge86 = r"C:\PF86\Microsoft\Edge\Application\msedge.exe"
        chrome = r"C:\PF\Google\Chrome\Application\chrome.exe"
        env = {"ProgramFiles(x86)": r"C:\PF86", "ProgramFiles": r"C:\PF", "LOCALAPPDATA": r"C:\L"}
        found = {edge86, chrome}
        c = launch.browser_candidates("win32", env, isfile=lambda p: p in found, app_path=lambda n: None)
        self.assertEqual(c, [("Edge", [edge86]), ("Chrome", [chrome])], "Edge first, then Chrome")
        reg = {"chrome.exe": r"D:\Chrome\chrome.exe"}
        found2 = {reg["chrome.exe"], chrome}
        c = launch.browser_candidates("win32", env, isfile=lambda p: p in found2, app_path=reg.get)
        self.assertEqual(c, [("Chrome", [reg["chrome.exe"]])], "App Paths first; no Edge installed")
        self.assertEqual(launch.browser_candidates("win32", {}, isfile=lambda p: True, app_path=lambda n: None), [],
                         "unset %ProgramFiles% is never guessed")

    def test_mac_and_linux_discovery(self):
        edge = "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"
        chrome = "/Users/a/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        c = launch.browser_candidates("darwin", {}, isfile=lambda p: p in (edge, chrome), home="/Users/a")
        # final audit MAC: through Launch Services (`open -na <bundle> --args`), not the binary
        self.assertEqual(c, [("Edge", ["/usr/bin/open", "-na", "/Applications/Microsoft Edge.app", "--args"]),
                             ("Chrome", ["/usr/bin/open", "-na", "/Users/a/Applications/Google Chrome.app", "--args"])])
        self.assertEqual(launch.browser_candidates("darwin", {}, isfile=lambda p: False, home="/Users/a"), [])
        paths = {"google-chrome-stable": "/usr/bin/google-chrome-stable", "chromium": "/usr/bin/chromium"}
        c = launch.browser_candidates("linux", {}, which=paths.get)
        self.assertEqual(c, [("Chrome", ["/usr/bin/google-chrome-stable"]), ("Chromium", ["/usr/bin/chromium"])])

    @unittest.skipUnless(WINDOWS, "this machine's real Windows browsers")
    def test_real_discovery_here(self):
        c = launch.browser_candidates()
        for name, cmd in c:
            self.assertIn(name, ("Edge", "Chrome"))
            self.assertTrue(os.path.isfile(cmd[0]), cmd)
        names = [n for n, _ in c]
        self.assertEqual(names, sorted(names, key=("Edge", "Chrome").index))

    def test_override(self):
        self.assertIsNone(launch.browser_override({}))
        self.assertEqual(launch.browser_override({"CHARTDESK_TEST_BROWSER": "none"}), [])
        self.assertEqual(launch.browser_override({"CHARTDESK_TEST_BROWSER": '["x", "--y"]'}), [("Test browser", ["x", "--y"])])
        for bad in ("[]", "{}", "x", '[""]', "[1]"):
            with self.assertRaises(launch.UsageError, msg=bad):
                launch.browser_override({"CHARTDESK_TEST_BROWSER": bad})

    def test_open_app(self):
        url = "http://127.0.0.1:1/"
        edge, chrome = ("Edge", [r"C:\E\msedge.exe"]), ("Chrome", [r"C:\C h\chrome.exe"])
        cap = Capture()
        self.assertTrue(launch.open_app(url, True, cap, candidates=[edge, chrome]))
        want = launch.describe_command([r"C:\E\msedge.exe", "--app=http://127.0.0.1:1/?app=1"])
        self.assertEqual(cap.out, ["OPEN " + want], "the dry run names the exact command")
        cap = Capture()
        self.assertTrue(launch.open_app(url, True, cap, candidates=[]))
        self.assertEqual(cap.out, ["OPEN http://127.0.0.1:1/"], "no app-window browser: the URL")
        ran, opened = [], []
        cap = Capture()
        self.assertTrue(launch.open_app(url, False, cap, [edge, chrome], spawn=lambda c: ran.append(c) or FakeProc(),
                                        fallback=opened.append))
        self.assertEqual(ran, [[r"C:\E\msedge.exe", "--app=http://127.0.0.1:1/?app=1"]])
        self.assertEqual(opened, [])
        self.assertIn("Edge app window (process 4242)", cap.out[0])

        def broken(c):
            ran.append(c)
            if "msedge" in c[0]:
                raise OSError("gone")
            return FakeProc()
        ran.clear()
        cap = Capture()
        self.assertTrue(launch.open_app(url, False, cap, [edge, chrome], spawn=broken, fallback=opened.append))
        self.assertEqual([c[0] for c in ran], [r"C:\E\msedge.exe", r"C:\C h\chrome.exe"], "Edge failed: Chrome")
        ran.clear()
        cap = Capture()
        self.assertTrue(launch.open_app(url, False, cap, [edge], spawn=lambda c: (_ for _ in ()).throw(OSError("no")),
                                        fallback=lambda u: opened.append(u) or True))
        self.assertEqual(opened, [url], "nothing could start: the default browser, without ?app=1")
        self.assertFalse(launch.open_app(url, False, Capture(), [], fallback=lambda u: False))
        self.assertFalse(launch.open_app(url, False, Capture(), [], fallback=lambda u: 1 / 0))

    @unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
    def test_launcher_end_to_end_with_a_recorder(self):
        """launch.py (no --dry-run) cold-starts a server, then runs the 'browser' with
        --app=http://127.0.0.1:<port>/?app=1; a second run starts nothing and opens again."""
        port, ud, rec_dir = free_port(), scratch_dir(), scratch_dir()
        record, browser = recorder(rec_dir)
        env = {**ENV, "CHARTDESK_TEST_BROWSER": json.dumps(browser)}
        try:
            for run in (1, 2):
                p = subprocess.run([sys.executable, os.path.join(ROOT, "launch", "launch.py"), "--port", str(port),
                                    "--userdata", ud], capture_output=True, text=True, env=env, timeout=60,
                                   stdin=subprocess.DEVNULL)
                self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
                self.assertIn("Opened ChartDesk in a Test browser app window", p.stdout)
                opened = wait_recorded(record, run, time.monotonic())
                self.assertEqual(without_ticket(self, opened), [[f"--app=http://127.0.0.1:{port}/?app=1"]] * run)
                self.assertNotIn(opened[-1][-1].partition("#cd-ticket=")[2], p.stdout + p.stderr,
                                 "the ticket is never written to the launcher's output")
                self.assertIn("#cd-ticket=...", p.stdout)
            self.assertIn("already running", p.stdout)
            p = subprocess.run([sys.executable, os.path.join(ROOT, "launch", "launch.py"), "--dry-run", "--port", str(port),
                                "--userdata", ud], capture_output=True, text=True, env=env, timeout=60)
            self.assertEqual(p.stdout.strip().splitlines()[-1],
                             "OPEN " + launch.describe_command([*browser, f"--app=http://127.0.0.1:{port}/?app=1"]))
            bad = {**env, "CHARTDESK_TEST_BROWSER": "[1]"}
            p = subprocess.run([sys.executable, os.path.join(ROOT, "launch", "launch.py"), "--port", str(port),
                                "--userdata", ud], capture_output=True, text=True, env=bad, timeout=60)
            self.assertEqual(p.returncode, launch.EXIT_NO_BROWSER)
            self.assertIn("CHARTDESK_TEST_BROWSER must be", p.stderr)
        finally:
            for pid in pids_with(ud):
                kill_tree(pid)


# ==== the Mac app (final audit, part MAC) =====================================================================

def _can_symlink():
    d = scratch_dir()
    try:
        os.symlink(os.path.join(d, "target"), os.path.join(d, "link"))
        return True
    except (OSError, NotImplementedError, AttributeError):
        return False


class FileLinks:
    """sd.Links' stand-in where a symbolic link needs a privilege (Windows without Developer Mode):
    a 'link' is a small file naming its target. Everything else is the server's real code."""
    PREFIX = "chartdesk-test-link -> "

    def exists(self, path):
        return os.path.lexists(path)

    def read(self, path):
        try:
            with open(path, encoding="utf-8") as f:
                text = f.read(4096)
        except (OSError, UnicodeDecodeError):
            return None
        return text[len(self.PREFIX):] if text.startswith(self.PREFIX) else None

    def make(self, target, path):
        with open(path, "w", encoding="utf-8") as f:
            f.write(self.PREFIX + target)

    def remove(self, path):
        os.remove(path)


REAL_LINKS = _can_symlink()
LINKS = sd.Links() if REAL_LINKS else FileLinks()
MAC_PY = "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3"


class Chmod:
    """Records every chmod (an executable bit cannot be seen on a Windows file system) and does it."""
    def __init__(self):
        self.calls = []

    def __call__(self, path, mode):
        self.calls.append((path, mode))
        os.chmod(path, mode)


def png_info(data):
    """(width, height, bit depth, colour type) of a whole, valid PNG: signature, IHDR first, IEND
    last, every chunk's CRC, and the image data inflating to exactly the rows it should."""
    import zlib
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "PNG signature"
    i, kinds, idat = 8, [], b""
    while i < len(data):
        n = struct.unpack(">I", data[i:i + 4])[0]
        kind, body = data[i + 4:i + 8], data[i + 8:i + 8 + n]
        crc = struct.unpack(">I", data[i + 8 + n:i + 12 + n])[0]
        assert crc == zlib.crc32(kind + body) & 0xFFFFFFFF, f"CRC of {kind}"
        kinds.append(kind)
        if kind == b"IHDR":
            ihdr = struct.unpack(">IIBB", body[:10])
        elif kind == b"IDAT":
            idat += body
        i += 12 + n
    assert i == len(data) and kinds[0] == b"IHDR" and kinds[-1] == b"IEND", kinds
    w, h, depth, ctype = ihdr
    assert len(zlib.decompress(idat)) == h * (1 + w * 4), "rows of RGBA"
    return w, h, depth, ctype


def icns_chunks(data):
    """[(type, body)] of an .icns file, checking the header's total length and every chunk's."""
    assert data[:4] == b"icns", "icns magic"
    assert struct.unpack(">I", data[4:8])[0] == len(data), "the header's length is the file's"
    i, out = 8, []
    while i < len(data):
        kind, n = data[i:i + 4], struct.unpack(">I", data[i + 4:i + 8])[0]
        assert n >= 8 and i + n <= len(data), f"chunk {kind} length {n}"
        out.append((kind, data[i + 8:i + n]))
        i += n
    assert i == len(data), "chunks fill the file exactly"
    return out


ICNS_SIZES = {b"ic07": 128, b"ic08": 256, b"ic09": 512, b"ic10": 1024, b"ic11": 32, b"ic12": 64,
              b"ic13": 256, b"ic14": 512}


def tree(path):
    """{relative path: bytes} of every file under path (to show a folder was left untouched)."""
    out = {}
    for base, _, files in os.walk(path):
        for name in files:
            p = os.path.join(base, name)
            with open(p, "rb") as f:
                out[os.path.relpath(p, path)] = f.read()
    return out


def write_foreign_app(path, plist=None):
    """A ChartDesk.app another program made (Safari's "Add to Dock" puts web apps in ~/Applications)."""
    os.makedirs(os.path.join(path, "Contents", "MacOS"))
    with open(os.path.join(path, "Contents", "Info.plist"), "wb") as f:
        f.write(plistlib.dumps(plist or {"CFBundleName": "ChartDesk", "CFBundleIdentifier": "com.apple.Safari.WebApp.X",
                                         "CFBundleExecutable": "ChartDesk"}))
    with open(os.path.join(path, "Contents", "MacOS", "ChartDesk"), "wb") as f:
        f.write(b"\xcf\xfa\xed\xfe not a script")


class MacApp(unittest.TestCase):
    def mac(self, **kw):
        chmod = Chmod()
        s = sd.Shortcuts(ROOT, kind="macos", test_dirs=True, python=MAC_PY, links=LINKS, chmod=chmod, **kw)
        return s, chmod

    def test_icns_header_chunks_and_pngs(self):
        """icons/chartdesk.icns: the header's length, a TOC naming every chunk, the eight PNG
        chunks at their sizes (each a whole PNG), the same drawing as the other icons."""
        with open(os.path.join(ROOT, "icons", "chartdesk.icns"), "rb") as f:
            data = f.read()
        chunks = icns_chunks(data)
        self.assertEqual(chunks[0][0], b"TOC ", "a table of contents first, as iconutil writes")
        toc = chunks[0][1]
        listed = [(toc[i:i + 4], struct.unpack(">I", toc[i + 4:i + 8])[0]) for i in range(0, len(toc), 8)]
        self.assertEqual(listed, [(k, 8 + len(b)) for k, b in chunks[1:]], "the TOC lists every chunk and its length")
        self.assertEqual(sorted(k for k, _ in chunks[1:]), sorted(ICNS_SIZES), "ic07-ic14, no other chunk")
        for kind, body in chunks[1:]:
            size = ICNS_SIZES[kind]
            self.assertEqual(png_info(body), (size, size, 8, 6), kind)
        bodies = dict(chunks[1:])
        with open(os.path.join(ROOT, "icons", "chartdesk-512.png"), "rb") as f:
            self.assertEqual(bodies[b"ic09"], f.read(), "the 512 px chunk is the same render as chartdesk-512.png")
        self.assertEqual(bodies[b"ic14"], bodies[b"ic09"], "256@2x is the 512 render")
        self.assertEqual(bodies[b"ic13"], bodies[b"ic08"], "128@2x is the 256 render")

    def test_bundle_through_the_routes(self):
        """POST (target_dir) makes <target>/Applications/ChartDesk.app and the Desktop entry; every
        file read back: Info.plist through plistlib, the script's text and executable bit, the icon."""
        d, ud = scratch_dir(), scratch_dir()
        s, chmod = self.mac(userdata_dir=ud, default_userdata=os.path.join(ROOT, "userdata"))
        q = "target_dir=" + d
        st, out, _ = handle(s, "GET", q, port=8090)
        app, desk = os.path.join(d, "Applications", "ChartDesk.app"), os.path.join(d, "ChartDesk.app")
        self.assertEqual((st, out["platform"], out["startMenu"], out["legacy"]), (200, "macos", None, None))
        self.assertEqual(out["applications"], {"path": app, "exists": False, "ours": False})
        self.assertEqual(out["desktop"], {"path": desk, "exists": False, "ours": False})
        self.assertFalse(os.path.exists(os.path.join(d, "Applications")), "a GET writes nothing")
        st, out, _ = handle(s, "POST", q, b"{}", port=8090)
        self.assertEqual(st, 200, out)
        self.assertEqual([(c["where"], c["path"], c["replaced"]) for c in out["created"]],
                         [("applications", app, False), ("desktop", desk, False)])
        self.assertEqual((out["skipped"], out["retired"]), ([], []))
        opts = ["--port", "8090", "--userdata", os.path.abspath(ud)]
        # Contents/Info.plist: valid XML that plistlib reads back
        with open(os.path.join(app, "Contents", "Info.plist"), "rb") as f:
            raw = f.read()
        self.assertTrue(raw.startswith(b'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist'), raw[:80])
        pl = plistlib.loads(raw, fmt=plistlib.FMT_XML)
        want = {"CFBundleName": "ChartDesk", "CFBundleDisplayName": "ChartDesk", "CFBundleIdentifier": "local.chartdesk.app",
                "CFBundleExecutable": "ChartDesk", "CFBundleIconFile": "chartdesk.icns", "CFBundlePackageType": "APPL",
                "LSMinimumSystemVersion": "10.13", "NSHighResolutionCapable": True, "ChartDeskMark": sd.MARK,
                "ChartDeskFolder": ROOT, "CFBundleInfoDictionaryVersion": "6.0"}
        self.assertEqual({k: pl.get(k) for k in want}, want)
        # Contents/MacOS/ChartDesk: the script, executable
        script = os.path.join(app, "Contents", "MacOS", "ChartDesk")
        self.assertEqual(out["created"][0]["script"], script)
        with open(script, "rb") as f:
            text = f.read().decode("utf-8")
        self.assertNotIn("\r", text, "LF line ends: /bin/sh would read a CR into every word")
        self.assertEqual(text, sd.app_script_text(MAC_PY, ROOT, opts, 8090))
        # made executable while the bundle is built beside the old one, then moved in with it
        tail = os.path.join("ChartDesk.app", "Contents", "MacOS", "ChartDesk")
        self.assertEqual([(os.path.dirname(os.path.dirname(p[:-len(tail)])), m) for p, m in chmod.calls],
                         [(os.path.join(d, "Applications"), 0o755)], "the executable bit is set (rwxr-xr-x)")
        self.assertTrue(all(p.endswith(tail) for p, _ in chmod.calls))
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(os.stat(script).st_mode) & 0o111, 0o111)
        # Contents/Resources/chartdesk.icns: the repository's icon, byte for byte
        with open(os.path.join(app, "Contents", "Resources", "chartdesk.icns"), "rb") as f, \
                open(os.path.join(ROOT, "icons", "chartdesk.icns"), "rb") as g:
            self.assertEqual(f.read(), g.read())
        self.assertEqual(sorted(tree(app)), sorted([os.path.join("Contents", "Info.plist"), os.path.join("Contents", "MacOS", "ChartDesk"),
                                                    os.path.join("Contents", "Resources", "chartdesk.icns")]))
        self.assertEqual(sorted(os.listdir(os.path.join(d, "Applications"))), ["ChartDesk.app"], "no temporary folder left")
        # the Desktop entry: a link to the app
        self.assertEqual(LINKS.read(desk), app)
        if REAL_LINKS:
            self.assertTrue(os.path.islink(desk))
            self.assertEqual(os.path.realpath(desk), os.path.realpath(app))
        st, out, _ = handle(s, "GET", q, port=8090)
        self.assertEqual((out["applications"]["ours"], out["desktop"]["ours"], out["options"]), (True, True, opts))

    def test_script_text(self):
        root = "/Users/al/it's Chart Desk"
        text = sd.app_script_text(MAC_PY, root, ["--port", "8090", "--userdata", "/Users/al/my data"], 8090)
        lines = text.splitlines()
        self.assertEqual(lines[0], "#!/bin/sh")
        self.assertIn(sd.MARK, lines[1], "the MARK, in the script too")
        self.assertIn("ROOT='/Users/al/it'\"'\"'s Chart Desk'", lines, "a quote in the folder's name")
        self.assertIn(f"PYTHON={MAC_PY}", lines)
        self.assertIn('LOG="$LOG_DIR/launch.log"', lines)
        self.assertIn('LOG_DIR="$HOME/Library/Logs/ChartDesk"', lines)
        self.assertEqual(lines[-1], 'exec "$PYTHON" "$ROOT/launch/launch.py" --gui --port 8090 '
                                    "--userdata '/Users/al/my data' >> \"$LOG\" 2>&1")
        self.assertNotIn("Terminal.app", text)
        self.assertNotIn("open -a", text, "never a Terminal window or another app")
        self.assertIn("http://127.0.0.1:8090/", text, "the dialogs name this server's address")
        self.assertTrue(text.endswith("\n"))

    @unittest.skipUnless(shutil.which("sh"), "no sh on this machine")
    def test_script_runs_under_sh(self):
        """The app's script under sh (Git's here) with HOME a scratch folder and a stand-in Python
        that prints its arguments: every argument arrives intact, the output lands in
        ~/Library/Logs/ChartDesk/launch.log, a log past 1 MB is rotated, and a ChartDesk folder
        that moved stops with its message (exit 1)."""
        base = scratch_dir()
        root = os.path.join(base, "it's a $folder")
        os.makedirs(os.path.join(root, "launch"))
        with open(os.path.join(root, "launch", "launch.py"), "w") as f:
            f.write("# stand-in\n")
        echo = os.path.join(base, "echo args")
        with open(echo, "w", newline="\n") as f:
            f.write('#!/bin/sh\nfor a in "$@"; do printf "[%s]\\n" "$a"; done\n')
        os.chmod(echo, 0o700)       # the generated launcher checks -x before exec
        home = os.path.join(base, "home")
        os.makedirs(home)
        sh = shutil.which("sh")
        posix = lambda p: subprocess.run([sh, "-c", 'cd "$1" && pwd', "_", p], capture_output=True, text=True).stdout.strip()
        proot, pecho, phome = posix(root), posix(base) + "/echo args", posix(home)
        text = sd.app_script_text(pecho, proot, ["--userdata", "/x y/z"], 8090)
        # Exercise the failure path without opening a blocking system alert on a real Mac.
        text = text.replace("/usr/bin/osascript ", "true ")
        self.assertIn('exec "$PYTHON" ', text)
        text = text.replace('exec "$PYTHON" ', 'exec sh "$PYTHON" ', 1)     # Git's sh runs no #! file by itself
        script = os.path.join(base, "ChartDesk")
        with open(script, "w", newline="\n") as f:
            f.write(text)
        log = os.path.join(home, "Library", "Logs", "ChartDesk", "launch.log")
        env = {**os.environ, "HOME": phome}
        p = subprocess.run([sh, script], capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual((p.returncode, p.stdout, p.stderr), (0, "", ""), "nothing on a terminal: all in the log")
        with open(log, encoding="utf-8") as f:
            lines = f.read().splitlines()
        self.assertTrue(lines[0].startswith("=== 20"), lines)
        self.assertEqual(lines[1:], [f"[{proot}/launch/launch.py]", "[--gui]", "[--userdata]", "[/x y/z]"])
        with open(log, "a", encoding="utf-8") as f:
            f.write("x" * 1_000_001)
        p = subprocess.run([sh, script], capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertGreater(os.path.getsize(log + ".1"), 1_000_000, "the old log kept as launch.log.1")
        self.assertLess(os.path.getsize(log), 2000)
        shutil.rmtree(root)
        p = subprocess.run([sh, script], capture_output=True, text=True, timeout=30, env=env)
        self.assertEqual(p.returncode, 1)
        with open(log, encoding="utf-8") as f:
            self.assertIn(f"The ChartDesk folder is no longer at {proot}. Start ChartDesk from its folder", f.read())

    def test_foreign_app_is_a_409_and_untouched(self):
        """A ChartDesk.app in Applications that ChartDesk did not make (a Safari web app, another
        program, a link): never replaced or removed; GET says so; nothing at all is written."""
        # a link at the app's path is never ChartDesk's, even one to a marked app: never followed,
        # never replaced or deleted through (checked here without a real link, which this machine
        # may not be allowed to make; the loop below makes one where it can)
        marked = {"exists": True, "plist": {"ChartDeskMark": sd.MARK}, "script": "# " + sd.MARK}
        self.assertTrue(sd.is_our_app({**marked, "isLink": False}))
        self.assertFalse(sd.is_our_app({**marked, "isLink": True}))
        self.assertFalse(sd.is_our_app({"exists": True, "isLink": False, "plist": {"CFBundleName": "ChartDesk"}, "script": "x"}))
        self.assertFalse(sd.is_our_app({"exists": False, "plist": {"ChartDeskMark": sd.MARK}}))
        for kind in ("safari web app", "link", "file"):
            d = scratch_dir()
            s, _ = self.mac()
            q = "target_dir=" + d
            app = os.path.join(d, "Applications", "ChartDesk.app")
            os.makedirs(os.path.dirname(app))
            if kind == "safari web app":
                write_foreign_app(app)
            elif kind == "link":
                other = os.path.join(d, "elsewhere")
                write_foreign_app(other, {"ChartDeskMark": sd.MARK})       # even a link to a marked app
                if not REAL_LINKS:
                    continue
                os.symlink(other, app)
            else:
                with open(app, "w") as f:
                    f.write("a file")
            before = tree(d)
            st, out, _ = handle(s, "GET", q)
            self.assertEqual(out["applications"], {"path": app, "exists": True, "ours": False}, kind)
            st, out, _ = handle(s, "POST", q, b"{}")
            self.assertEqual((st, out["error"], out["where"], out["path"]), (409, "not_ours", "applications", app), kind)
            self.assertIn("leaves it alone", out["detail"])
            self.assertIn("Safari", out["detail"])
            st, out, _ = handle(s, "DELETE", q)
            self.assertEqual((st, out["removed"], [(k["where"], k["path"]) for k in out["kept"]]),
                             (200, [], [("applications", app)]), kind)
            self.assertEqual(tree(d), before, f"{kind}: untouched, and no Desktop entry made")
            self.assertFalse(LINKS.exists(os.path.join(d, "ChartDesk.app")))

    def test_foreign_desktop_entry_is_skipped(self):
        """A Desktop ChartDesk.app that is not ChartDesk's link: the app is still made, the Desktop
        file is left alone (skipped on create, kept on remove)."""
        d = scratch_dir()
        s, _ = self.mac()
        q = "target_dir=" + d
        desk = os.path.join(d, "ChartDesk.app")
        write_foreign_app(desk)
        before = tree(desk)
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual(st, 200, out)
        self.assertEqual([c["where"] for c in out["created"]], ["applications"])
        self.assertEqual([(k["where"], k["path"]) for k in out["skipped"]], [("desktop", desk)])
        st, out, _ = handle(s, "GET", q)
        self.assertEqual((out["applications"]["ours"], out["desktop"]), (True, {"path": desk, "exists": True, "ours": False}))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(([r["where"] for r in out["removed"]], [k["where"] for k in out["kept"]]), (["applications"], ["desktop"]))
        self.assertEqual(tree(desk), before)

    def test_an_earlier_command_is_removed_only_when_marked(self):
        d = scratch_dir()
        s, _ = self.mac()
        q = "target_dir=" + d
        cmd = os.path.join(d, "ChartDesk.command")
        with open(cmd, "w", newline="\n") as f:
            f.write(OLD_COMMAND)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["legacy"], {"path": cmd, "exists": True, "ours": True})
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual((st, out["retired"]), (200, [{"where": "desktop", "path": cmd}]))
        self.assertFalse(os.path.exists(cmd), "the old .command carried the MARK: removed")
        st, out, _ = handle(s, "GET", q)
        self.assertIsNone(out["legacy"])
        # someone else's ChartDesk.command: left alone by create and by remove
        mine = "#!/bin/sh\necho someone else's\n"
        with open(cmd, "w", newline="\n") as f:
            f.write(mine)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["legacy"], {"path": cmd, "exists": True, "ours": False})
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual((st, out["retired"]), (200, []))
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(sorted(r["where"] for r in out["removed"]), ["applications", "desktop"])
        with open(cmd) as f:
            self.assertEqual(f.read(), mine)
        # a marked .command alone: DELETE removes it (Remove is offered for it)
        with open(cmd, "w", newline="\n") as f:
            f.write(OLD_COMMAND)
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(out["removed"], [{"where": "desktop", "path": cmd}])
        self.assertFalse(os.path.exists(cmd))

    def test_replace_and_remove(self):
        """Add again: one app, rebuilt (new options), the link kept; Remove: the app, the link, nothing else."""
        d = scratch_dir()
        s, _ = self.mac()
        q = "target_dir=" + d
        app = os.path.join(d, "Applications", "ChartDesk.app")
        self.assertEqual(handle(s, "POST", q, b"{}", port=8186)[0], 200)
        keep = os.path.join(d, "Applications", "Other.app")
        os.makedirs(keep)
        st, out, _ = handle(s, "POST", q, b"{}", port=8090)
        self.assertEqual([(c["where"], c["replaced"]) for c in out["created"]], [("applications", True), ("desktop", True)])
        with open(os.path.join(app, "Contents", "MacOS", "ChartDesk"), encoding="utf-8") as f:
            self.assertIn("--gui --port 8090 >>", f.read(), "rebuilt for this server")
        self.assertEqual(sorted(os.listdir(os.path.join(d, "Applications"))), ["ChartDesk.app", "Other.app"])
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual(sorted(r["where"] for r in out["removed"]), ["applications", "desktop"])
        self.assertEqual(sorted(os.listdir(d)), ["Applications"])
        self.assertEqual(os.listdir(os.path.join(d, "Applications")), ["Other.app"], "only ChartDesk's app removed")
        st, out, _ = handle(s, "DELETE", q)
        self.assertEqual((st, out["removed"], out["kept"]), (200, [], []))

    def test_a_link_to_the_app_is_ours_another_link_is_not(self):
        d = scratch_dir()
        s, _ = self.mac()
        q = "target_dir=" + d
        handle(s, "POST", q, b"{}")
        desk = os.path.join(d, "ChartDesk.app")
        LINKS.remove(desk)
        elsewhere = os.path.join(d, "Other.app")
        os.makedirs(elsewhere)
        LINKS.make(elsewhere, desk)
        st, out, _ = handle(s, "GET", q)
        self.assertEqual(out["desktop"]["ours"], False, "a link to some other app is not ChartDesk's")
        st, out, _ = handle(s, "POST", q, b"{}")
        self.assertEqual([k["where"] for k in out["skipped"]], ["desktop"])
        self.assertEqual(LINKS.read(desk), elsewhere, "left pointing where it pointed")

    def test_real_folders_and_test_folders(self):
        f = REAL_FOLDERS("macos", env={}, home="/Users/al")      # the genuine lookup (the module's is the safety net)
        self.assertEqual(f, {"desktop": os.path.join("/Users/al", "Desktop"), "startMenu": None,
                             "applications": os.path.join("/Users/al", "Applications")}, "the user's own Applications folder")
        self.assertEqual(sd.test_folders("macos", "T"), {"desktop": "T", "startMenu": None, "applications": os.path.join("T", "Applications")})
        self.assertEqual(sd.mac_paths({"desktop": "D", "applications": "A"}),
                         {"applications": os.path.join("A", "ChartDesk.app"), "desktop": os.path.join("D", "ChartDesk.app"),
                          "legacy": os.path.join("D", "ChartDesk.command")})
        s = sd.Shortcuts(ROOT, kind="macos", folders={"desktop": scratch_dir(), "startMenu": None}, links=LINKS)
        st, out, _ = handle(s, "POST", "", b"{}")
        self.assertEqual((st, out["error"]), (500, "shortcut_failed"), "no Applications folder known: nothing written")

    def test_python_info(self):
        clt = "/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/3.9"
        same = lambda p: p
        cases = [  # (executable, base_prefix, version) -> apple
            (("/usr/bin/python3", "/usr", (3, 9, 6)), True),
            (("/Library/Developer/CommandLineTools/usr/bin/python3", clt, (3, 9, 6)), True),
            (("/Applications/Xcode.app/Contents/Developer/usr/bin/python3", "/Applications/Xcode.app/x", (3, 9, 6)), True),
            (("/Users/al/venv/bin/python", clt, (3, 9, 6)), True),      # a venv made from Apple's Python
            (("/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
              "/Library/Frameworks/Python.framework/Versions/3.12", (3, 12, 8)), False),
            (("/opt/homebrew/bin/python3", "/opt/homebrew/Cellar/python@3.12/x", (3, 12, 8)), False),
            (("/usr/local/bin/python3", "/usr/local/Cellar/x", (3, 13, 1)), False),
        ]
        for (exe, prefix, v), apple in cases:
            info = sd.python_info("macos", exe, v, prefix, realpath=same)
            self.assertEqual(info["apple"], apple, exe)
            self.assertEqual((info["executable"], info["tooOld"], info["minimum"]), (exe, False, "3.9"))
        self.assertFalse(sd.python_info("linux", "/usr/bin/python3", (3, 12, 3), "/usr", realpath=same)["apple"],
                         "/usr/bin/python3 on Linux is the distribution's own Python")
        self.assertFalse(sd.python_info("windows", r"C:\Python\python.exe", (3, 12, 3), r"C:\Python")["apple"])
        self.assertTrue(sd.python_info("macos", "/usr/local/bin/python3", (3, 8, 10), "/x", realpath=same)["tooOld"])
        self.assertEqual(sd.python_info("macos", "/x/python3", (3, 8, 10), "/x", realpath=same)["version"], "3.8.10")
        self.assertTrue(sd.python_info("macos", "/usr/local/bin/python3", (3, 9, 6), "/x",
                                       realpath=lambda p: "/Library/Developer/CommandLineTools/usr/bin/python3")["apple"],
                        "a link to the command line tools' Python")
        self.assertEqual(sd.MIN_PYTHON, launch.MIN_PYTHON, "the server's floor is the launcher's")
        st, out, _ = handle(sd.Shortcuts(ROOT, kind="linux", test_dirs=True), "GET", "target_dir=" + scratch_dir())
        self.assertEqual(set(out["python"]), {"executable", "version", "apple", "tooOld", "minimum"}, "every GET reports it")

    # ---- launch.py on macOS ----
    def test_open_on_macos(self):
        url = "http://127.0.0.1:8086/"
        found = {"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
                 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
        cands = launch.browser_candidates("darwin", {}, isfile=found.__contains__, home="/Users/al")
        cap = Capture()
        self.assertTrue(launch.open_app(url, True, cap, candidates=cands))
        expected = ["/usr/bin/open", "-na", "/Applications/Microsoft Edge.app", "--args",
                    "--app=http://127.0.0.1:8086/?app=1"]
        if WINDOWS:
            self.assertEqual(cap.out, ["OPEN " + subprocess.list2cmdline(expected)])
        else:
            self.assertEqual([shlex.split(line) for line in cap.out], [["OPEN", *expected]])
        ran = []

        def fake_run(cmd, **kw):
            ran.append(cmd)
            self.assertEqual(kw.get("timeout"), launch.OPEN_TIMEOUT, "`open` is waited for, never forever")
            failed = "Microsoft Edge" in cmd[2]
            return subprocess.CompletedProcess(cmd, 1 if failed else 0, b"", b"Unable to find application named 'Microsoft Edge'\n" if failed else b"")
        cap, opened = Capture(), []
        self.assertTrue(launch.open_app(url, False, cap, cands, spawn=lambda c: launch.spawn_browser(c, run=fake_run),
                                        fallback=opened.append))
        self.assertEqual(ran, [["/usr/bin/open", "-na", "/Applications/Microsoft Edge.app", "--args", "--app=http://127.0.0.1:8086/?app=1"],
                               ["/usr/bin/open", "-na", "/Applications/Google Chrome.app", "--args", "--app=http://127.0.0.1:8086/?app=1"]])
        self.assertIn("Edge could not be started (open exited with code 1: Unable to find application named 'Microsoft Edge')", cap.out[0])
        self.assertTrue(cap.out[1].startswith("Opened ChartDesk in a Chrome app window: "), cap.out[1])
        self.assertEqual(opened, [], "Chrome opened it: no default browser")

        def timeout_run(cmd, **kw):
            raise subprocess.TimeoutExpired(cmd, kw.get("timeout"))
        cap, opened = Capture(), []
        self.assertTrue(launch.open_app(url, False, cap, cands, spawn=lambda c: launch.spawn_browser(c, run=timeout_run),
                                        fallback=lambda u: opened.append(u) or True))
        self.assertEqual(opened, [url], "no browser answered: Safari / the default browser gets the plain URL")

    def test_error_dialog_on_macos(self):
        calls = []
        saved = os.environ.pop("CHARTDESK_TEST_NO_DIALOG", None)
        # safety net: with the test switch lifted, broken code that falls through to the Windows
        # branch must never put a real MessageBoxW on the screen (a mutant once did, blocking)
        user32 = None
        if WINDOWS:
            import ctypes
            user32 = ctypes.windll.user32
            real_box = user32.MessageBoxW
            user32.MessageBoxW = lambda *a: calls.append(["MessageBoxW", *a[1:3]]) or 1
        try:
            text = 'Port 8086 is used by "another" program; it\'s \\ odd'
            launch.message_box(text, platform="darwin", run=lambda cmd, **kw: calls.append(cmd))
            self.assertEqual(calls, [["/usr/bin/osascript", "-e", "on run argv", "-e",
                                      'display alert "ChartDesk" message (item 1 of argv) as critical', "-e", "end run", text]],
                             "the text is an argument, never pasted into the AppleScript")
            launch.message_box("x", platform="darwin", run=lambda cmd, **kw: (_ for _ in ()).throw(OSError("no osascript")))
            os.environ["CHARTDESK_TEST_NO_DIALOG"] = "1"
            launch.message_box("y", platform="darwin", run=lambda cmd, **kw: calls.append(cmd))
            self.assertEqual(len(calls), 1, "the test switch still suppresses it")
        finally:
            if user32 is not None:
                user32.MessageBoxW = real_box
            os.environ.pop("CHARTDESK_TEST_NO_DIALOG", None)
            if saved is not None:
                os.environ["CHARTDESK_TEST_NO_DIALOG"] = saved
        import contextlib
        import io
        rep = launch.Reporter(gui=True)
        seen = []
        real, launch.message_box = launch.message_box, seen.append
        try:
            with contextlib.redirect_stderr(io.StringIO()):
                rep.error("boom")
        finally:
            launch.message_box = real
        self.assertEqual(seen, ["boom"], "--gui (the app passes it) routes errors to the dialog")

    # ---- the owner's zip for the Mac test ----
    @unittest.skipUnless(shutil.which("git") and os.path.isdir(os.path.join(ROOT, ".git"))
                         and os.path.isfile(os.path.join(ROOT, "scripts", "make_mac_test_zip.py")),
                         "needs git, the repository and scripts/make_mac_test_zip.py")
    def test_make_mac_test_zip(self):
        out = scratch_dir()
        p = subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "make_mac_test_zip.py"), "--out", out],
                           capture_output=True, text=True, timeout=120)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        zips = [n for n in os.listdir(out) if n.endswith(".zip")]
        self.assertEqual(len(zips), 1, zips)
        self.assertIn(os.path.join(out, zips[0]), p.stdout, "it says where it wrote the zip")
        with zipfile.ZipFile(os.path.join(out, zips[0])) as z:
            names = [n for n in z.namelist() if not n.endswith("/")]
            self.assertIsNone(z.testzip())
        self.assertTrue(all(n.startswith("ChartDesk/") for n in names), "one ChartDesk folder")
        rel = {n[len("ChartDesk/"):] for n in names}
        head = set(subprocess.run(["git", "-C", ROOT, "ls-tree", "-r", "--name-only", "HEAD"], capture_output=True,
                                  text=True, check=True).stdout.splitlines())
        left_out = lambda n: n.startswith(("docs/orchestration/", "scripts/", "userdata/"))
        self.assertEqual(rel, {n for n in head if not left_out(n)}, "HEAD's files, minus the owner-only folders")
        self.assertFalse([n for n in rel if left_out(n)])
        for must in ("start-server.py", "launch/launch.py", "server/desktop.py", "index.html"):
            self.assertIn(must, rel)
        with zipfile.ZipFile(os.path.join(out, zips[0])) as z:     # the Mac's double-click start, runnable and LF
            info = z.getinfo("ChartDesk/Start ChartDesk (Mac).command")
            self.assertEqual((info.external_attr >> 16) & 0o777, 0o755, "Finder runs it only when it is executable")
            data = z.read(info)
        self.assertTrue(data.startswith(b"#!/bin/sh\n"))
        self.assertNotIn(b"\r", data)


def setUpModule():
    global REAL_DESKTOP_BEFORE
    REAL_DESKTOP_BEFORE = real_shortcut_state()


def tearDownModule():
    for pid in list(STARTED):
        kill_tree(pid)
    after = real_shortcut_state()
    written = [os.path.join(d, n) for d in STAND_IN.values() for n in os.listdir(d)]
    shutil.rmtree(SCRATCH, ignore_errors=True)
    if after != REAL_DESKTOP_BEFORE:
        raise AssertionError(f"the real Desktop / Start-menu shortcuts changed: {REAL_DESKTOP_BEFORE} -> {after}")
    if written:
        raise AssertionError(f"a request without (or ignoring) target_dir reached the user's folders: {written}")


if __name__ == "__main__":
    result = unittest.main(exit=False, verbosity=1).result
    sys.exit(0 if result.wasSuccessful() else 1)
