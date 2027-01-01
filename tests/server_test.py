"""Server tests: `python tests/server_test.py` (stdlib unittest, exit 1 on failure).

Never contacts Yahoo or FRED. Item 6's guards are tested as pure functions and through a real
server on an ephemeral port. Item 8's pieces (crumb manager, cache, routes, validation,
reductions, health) are unit-tested against an injected fake upstream, and end to end against a
stub HTTP server on another ephemeral 127.0.0.1 port that plays Yahoo (cookie on a 404, crumb,
401 for a wrong crumb, gzip, slow and failing answers).

Run it twice, once per upstream HTTP client:
    python tests/server_test.py                         (requests when importable)
    CHARTDESK_HTTP=urllib python tests/server_test.py   (stdlib urllib client)
UpstreamClients also exercises both clients directly in every run."""
import atexit
import functools
import gzip
import http.client
import http.server
import importlib.util
import json
import os
import shutil
import socket
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.parse
import urllib.request
from email.utils import formatdate

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location("cd_server", os.path.join(ROOT, "start-server.py"))
srv = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(srv)

from server import api as sapi          # noqa: E402  (start-server.py put ROOT on sys.path)
from server import cache as scache      # noqa: E402
from server import upstream as sup      # noqa: E402
from server.handler import CLOSE_WAIT_S  # noqa: E402  (final audit STOP fix round 1)

# (item 31's background-checker tests are owner-only: not in the guest package)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))   # security pass: tests/token_helper.py
import token_helper                     # noqa: E402  (requests with X-ChartDesk: 1 also carry the access token)

HTTP_KIND = os.environ.get("CHARTDESK_HTTP") or "auto"
try:
    import requests  # noqa: F401
    HAVE_REQUESTS = True
except ImportError:
    HAVE_REQUESTS = False
SYSTEM_PROXY = bool(urllib.request.getproxies()) and not urllib.request.proxy_bypass("127.0.0.1")


class PureGuards(unittest.TestCase):
    def test_classify_host(self):
        self.assertEqual(srv.classify_host("127.0.0.1:8186", 8186), "ok")
        self.assertEqual(srv.classify_host("LOCALHOST:8186", 8186), "redirect")
        for bad in ("evil.test", "evil.test:8186", "127.0.0.1:8086", "localhost", "",
                    None, "127.0.0.1", "[::1]:8186", "localhost.:8186", "127.0.0.1:8186.evil"):
            self.assertEqual(srv.classify_host(bad, 8186), "forbidden", bad)
        self.assertEqual(srv.classify_host("127.0.0.1", 80), "ok")

    def test_canonical_url_keeps_path_and_query(self):
        self.assertEqual(srv.canonical_url(8186, "/tests/indicators.html?x=1&y=2"),
                         "http://127.0.0.1:8186/tests/indicators.html?x=1&y=2")
        self.assertEqual(srv.canonical_url(8186, "http://evil.test/x"), "http://127.0.0.1:8186/")
        self.assertEqual(srv.canonical_url(80, "/"), "http://127.0.0.1/")

    def test_yahoo_allowlist(self):
        ok = ["v8/finance/chart/SPY?range=1y&interval=1d", "v8/finance/chart/%5EGSPC",
              "v8/finance/chart/GC%3DF?x=1", "v8/finance/chart/BRK-B", "v8/finance/chart/M%26M.NS",
              "v8/finance/spark?symbols=A,B&range=1d", "v1/finance/search?q=apple",
              "v7/finance/quote?symbols=AAPL", "v10/finance/quoteSummary/AAPL?modules=x",
              "v7/finance/options/AAPL", "v1/finance/trending/US?count=5",
              "v6/finance/recommendationsbysymbol/AAPL",
              "ws/fundamentals-timeseries/v1/finance/timeseries/AAPL?type=a",
              "ws/insights/v1/finance/insights?symbol=AAPL",
              "v1/finance/screener/predefined/saved?scrIds=day_gainers"]
        bad = ["", "v1/test/getcrumb", "v8/finance/chart/", "v8/finance/chart/../../x",
               "v8/finance/chart/%2E%2E", "v8/finance/chart/a/b", "v8/finance/chart/a%2Fb",
               "v8/finance/chart/a%5Cb", "v8/finance/chart/a%0Ab", "v8/finance/chartx/SPY",
               "v8/finance/sparkle", "v8/finance/spark/x", "v1/finance/searchx?q=1",
               "/v8/finance/chart/SPY", "v8/finance/chart/" + "A" * 33, "https://evil.test/"]
        for p in ok:
            self.assertTrue(srv.yahoo_path_allowed(p), p)
        for p in bad:
            self.assertFalse(srv.yahoo_path_allowed(p), p)

    def test_cross_site(self):
        self.assertFalse(srv.cross_site_blocked({}, 8186))
        self.assertFalse(srv.cross_site_blocked({"Sec-Fetch-Site": "same-origin"}, 8186))
        self.assertFalse(srv.cross_site_blocked({"Sec-Fetch-Site": "none"}, 8186))
        self.assertFalse(srv.cross_site_blocked({"Origin": "http://127.0.0.1:8186"}, 8186))
        self.assertTrue(srv.cross_site_blocked({"Origin": "https://evil.test"}, 8186))
        self.assertTrue(srv.cross_site_blocked({"Origin": "null"}, 8186))
        self.assertTrue(srv.cross_site_blocked({"Origin": "http://127.0.0.1:3000"}, 8186))
        self.assertTrue(srv.cross_site_blocked({"Sec-Fetch-Site": "same-site"}, 8186))
        self.assertTrue(srv.cross_site_blocked({"Sec-Fetch-Site": "cross-site"}, 8186))

    def test_state_change_rule(self):
        ok = {"X-ChartDesk": "1"}
        self.assertTrue(srv.state_change_allowed(ok, 8186))
        self.assertTrue(srv.state_change_allowed({**ok, "Origin": "http://127.0.0.1:8186",
                                                  "Sec-Fetch-Site": "same-origin"}, 8186))
        self.assertFalse(srv.state_change_allowed({}, 8186))
        self.assertFalse(srv.state_change_allowed({"X-ChartDesk": "yes"}, 8186))
        self.assertFalse(srv.state_change_allowed({**ok, "Origin": "https://evil.test"}, 8186))
        self.assertFalse(srv.state_change_allowed({**ok, "Origin": "http://localhost:8186"}, 8186))
        self.assertFalse(srv.state_change_allowed({**ok, "Sec-Fetch-Site": "cross-site"}, 8186))

    def test_static_paths(self):
        for p in ("/", "/index.html", "/js/main.js?v=1", "/tests/indicators.html", "/vendor/x.js",
                  "/js/main.js?a=b:c~d."):
            self.assertTrue(srv.static_path_allowed(p), p)
        for p in ("/.git/config", "/%2Egit/HEAD", "/js/.hidden", "/userdata/keys.json",
                  "/UserData/userdata.json", "/__pycache__/x.pyc", "/.claude/launch.json",
                  "/js/../.git/config", "/%5C.git%5Cconfig",
                  # other Windows spellings of the same folders
                  "/GIT~1/config", "/__PYCA~1/", "/USERDA~1/keys.json", "/userdata./keys.json",
                  "/USERDATA./keys.json", "/userdata%20/keys.json", "/__pycache__./",
                  "/userdata::$INDEX_ALLOCATION/keys.json", "/__pycache__::$INDEX_ALLOCATION/",
                  "/js::$INDEX_ALLOCATION/main.js", "/index.html::$DATA", "/js./main.js",
                  "/%55SERDATA%2E/keys.json"):
            self.assertFalse(srv.static_path_allowed(p), p)

    def test_static_file_resolved(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "userdata"))
            os.makedirs(os.path.join(root, "js"))
            os.makedirs(os.path.join(root, ".git"))
            for rel in ("userdata/keys.json", "js/main.js", ".git/config"):
                with open(os.path.join(root, rel), "w") as f:
                    f.write("x")
            j = functools.partial(os.path.join, root)
            self.assertTrue(srv.static_file_allowed(root, root))
            self.assertTrue(srv.static_file_allowed(j("js", "main.js"), root))
            self.assertTrue(srv.static_file_allowed(j("JS", "MAIN.JS"), root))
            for p in (j("userdata", "keys.json"), j("USERDATA", "keys.json"),
                      j(".git", "config"), j("..", "x"), os.path.dirname(root)):
                self.assertFalse(srv.static_file_allowed(p, root), p)
            if os.name == "nt":  # aliases the URL check also blocks; realpath must see through them
                for p in (j("userdata.", "keys.json"), j("USERDATA.", "keys.json"),
                          j(".git.", "config")):
                    self.assertFalse(srv.static_file_allowed(p, root), p)

    def test_move_script_offers_until_accepted(self):
        """MOVE_SCRIPT itself, run under Node against a fake location and storage, then the
        127.0.0.1 side through js/carry.js (tests/move_script_sim.mjs)."""
        node = shutil.which("node")
        if not node:
            self.skipTest("node not on PATH")
        ref = "http://localhost:8186/"
        visits = [
            {"href": "http://localhost:8186/?x=1", "referrer": ""},           # referrer stripped
            {"href": "http://localhost:8186/index.html?y=2", "referrer": ref},
            {"href": "http://localhost:8186/", "referrer": ref},              # after it is done
            {"href": "http://localhost:8186/#cd-carry=%7B%22v%22%3A1%7D", "referrer": ref},
            {"href": "http://localhost:8186/#keep", "referrer": ref},
        ]
        data = {"script": srv.MOVE_SCRIPT, "visits": visits,
                "localhost": {"cd.watch": '["SPY"]', "cd.drawings": "{}", "other": "z",
                              "cd.carriedTo127": "2026-11-14T00:00:00Z"},
                "target": {"cd.theme": '"dark"'}}
        p = subprocess.run([node, os.path.join(ROOT, "tests", "move_script_sim.mjs")],
                           input=json.dumps(data), capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        out = json.loads(p.stdout)
        v = out["visits"]
        for i, visit in enumerate(v[:4]):                 # the payload is offered on every visit
            self.assertIn("#cd-carry=", visit["replaced"], i)
            payload = json.loads(urllib.parse.unquote(visit["replaced"].split("#cd-carry=", 1)[1]))
            self.assertEqual(payload, {"v": 1, "keys": {"cd.watch": '["SPY"]', "cd.drawings": "{}"}})
        self.assertTrue(v[0]["replaced"].startswith("http://127.0.0.1:8186/?x=1#"))
        self.assertTrue(v[1]["replaced"].startswith("http://127.0.0.1:8186/index.html?y=2#"))
        self.assertIsNone(v[0]["result"])                 # rejected first time ...
        self.assertEqual(sorted(v[1]["result"]["written"]), ["cd.drawings", "cd.watch"])  # ... lands later
        self.assertIsNone(v[2]["result"])                 # done: later payloads ignored
        self.assertIsNone(v[3]["result"])                 # a crafted incoming hash is replaced, not forwarded
        self.assertEqual(out["target"]["cd.theme"], '"dark"')
        self.assertIn("cd.carryDone", out["target"])
        self.assertNotIn("cd.carriedTo127", out["target"])
        self.assertEqual(out["localhost"], data["localhost"])     # the localhost page writes nothing
        # nothing to carry: a plain redirect that keeps an unrelated fragment
        data2 = {**data, "localhost": {}, "visits": [visits[4], visits[3]]}
        p = subprocess.run([node, os.path.join(ROOT, "tests", "move_script_sim.mjs")],
                           input=json.dumps(data2), capture_output=True, text=True, timeout=30)
        self.assertEqual(p.returncode, 0, p.stderr)
        v = json.loads(p.stdout)["visits"]
        self.assertEqual(v[0]["replaced"], "http://127.0.0.1:8186/#keep")
        self.assertEqual(v[1]["replaced"], "http://127.0.0.1:8186/")

    def test_move_page_only_for_document_navigation(self):
        nav = {"Sec-Fetch-Dest": "document"}
        self.assertTrue(srv.wants_move_page("GET", "/", nav))
        self.assertTrue(srv.wants_move_page("GET", "/index.html?a=1", nav))
        self.assertFalse(srv.wants_move_page("GET", "/", {}))                 # curl
        self.assertFalse(srv.wants_move_page("GET", "/js/main.js", nav))
        self.assertFalse(srv.wants_move_page("HEAD", "/", nav))
        self.assertFalse(srv.wants_move_page("GET", "/", {"Sec-Fetch-Dest": "script"}))

    def test_move_page_csp_hash_matches_script(self):
        body, csp = srv.localhost_move_page(8186, '/?q="><x>')
        text = body.decode("utf-8")
        self.assertIn("<script>" + srv.MOVE_SCRIPT + "</script>", text)
        self.assertIn("script-src 'sha256-", csp)
        self.assertNotIn('"><x>', text)                       # the request path is escaped
        self.assertIn("http://127.0.0.1:8186/?q=&quot;&gt;&lt;x&gt;", text)


# ==== item 8: unit tests against an injected fake upstream (no sockets) =========================

class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


class FakeClient:
    """Stands in for the upstream client: `route(url, accept)` -> Response (or raises)."""
    name = "fake"

    def __init__(self, route):
        self.route = route
        self.calls = []
        self.agents = []          # (url, ua) per call; ua None = the client's browser UA
        self.lock = threading.Lock()

    def get(self, url, accept="application/json", timeout=None, ua=None):
        with self.lock:
            self.calls.append((url, accept))
            self.agents.append((url, ua))
        return self.route(url, accept)


def resp(status, body=b"{}", headers=None):
    if isinstance(body, (dict, list)):
        body = json.dumps(body).encode("utf-8")
    elif isinstance(body, str):
        body = body.encode("utf-8")
    return sup.Response(status, body, headers or {})


GOOD_CRUMB = "AbCd3fGh1/k"     # 11 characters like Yahoo's; '/' must be URL-encoded when sent


class FakeYahoo:
    """A programmable Yahoo for App tests: crumb flow, chart/quote/spark/summary/insights/fred."""

    def __init__(self):
        self.crumb = GOOD_CRUMB
        self.crumb_body = GOOD_CRUMB
        self.cookie_ok = True
        self.chart_status = 200
        self.chart_body = None
        self.down = False
        self.calls = []

    def __call__(self, url, accept):
        self.calls.append(url)
        if self.down:
            raise sup.UpstreamError("ConnectionError: refused")
        u = urllib.parse.urlsplit(url)
        q = dict(urllib.parse.parse_qsl(u.query))
        if u.netloc == "fc.test":
            return resp(404, "<html>not found</html>")
        if u.path == "/v1/test/getcrumb":
            if accept.startswith("application/json"):
                return resp(406, '{"error":"not acceptable"}')
            return resp(200, self.crumb_body)
        if u.path.startswith("/v7/finance/quote") or u.path.startswith("/v10/") or u.path.startswith("/v7/finance/options"):
            if q.get("crumb") != self.crumb:
                return resp(401, {"finance": {"result": None, "error": {"code": "Unauthorized"}}})
            if u.path.startswith("/v7/finance/quote"):
                return resp(200, {"quoteResponse": {"result": [
                    {"symbol": s, "regularMarketPrice": 1.0, "exchangeDataDelayedBy": 0}
                    for s in q["symbols"].split(",")], "error": None}})
            if u.path.startswith("/v10/"):
                return resp(200, {"quoteSummary": {"result": [{
                    "summaryDetail": {"beta": {"raw": 1.25, "fmt": "1.25"}, "pegRatio": {},
                                      "maxAge": 1, "exDividendDate": {"raw": 1762732800, "fmt": "2025-11-10"}},
                    "calendarEvents": {"earnings": {"earningsDate": [{"raw": 1793000000, "fmt": "x", "longFmt": "y"}],
                                                    "isEarningsDateEstimate": True}}}], "error": None}})
            return resp(200, {"optionChain": {"result": [{"underlyingSymbol": "AAPL"}]}})
        if u.path.startswith("/v8/finance/chart/"):
            if self.chart_body is not None:
                return resp(self.chart_status, self.chart_body)
            sym = urllib.parse.unquote(u.path.rsplit("/", 1)[1])
            return resp(self.chart_status, {"chart": {"result": [{"meta": {"symbol": sym}, "q": q}], "error": None}})
        if u.path == "/v8/finance/spark":
            syms = q["symbols"].split(",")
            if len(syms) > 20:
                return resp(400, {"spark": {"result": None, "error": {"description": "Number of symbols needs to be less than or equal to 20"}}})
            if any(s.startswith("DOWN") for s in syms):                 # Yahoo failing on this call
                return resp(502, {"error": "bad gateway"})
            # live Yahoo: a symbol without data is left out; a call where none has data is a 404
            syms = [s for s in syms if not s.startswith("BAD")]
            if not syms:
                return resp(404, {"spark": {"result": None, "error": {"code": "Not Found",
                                                                      "description": "No data found for spark symbols"}}})
            return resp(200, {s: {"symbol": s, "close": [1, 2]} for s in syms})
        if u.path == "/ws/insights/v1/finance/insights":
            return resp(200, {"finance": {"result": {
                "symbol": q["symbol"],
                "instrumentInfo": {
                    "technicalEvents": {"provider": "Trading Central", "shortTerm": "up", "midTerm": "up",
                                        "longTerm": "NONE", "extra": 1},
                    "keyTechnicals": {"provider": "Trading Central", "support": 271.41, "resistance": 359.37,
                                      "stopLoss": 329.7},
                    "valuation": {"color": 0.0, "description": "Overvalued", "discount": "8%",
                                  "relativeValue": "Premium", "provider": "Trading Central"},
                    "recommendation": {"targetPrice": 400.0, "provider": "Argus Research", "rating": "BUY"}},
                "reports": [{"x": "y" * 1000}] * 20,
                "companySnapshot": {"sectorInfo": "Technology"}}}})
        if u.path == "/graph/fredgraph.csv":
            if q.get("id") == "HTML":
                return resp(200, "<!doctype html><title>FRED</title>")
            if q.get("id") == "DOWN":                                   # FRED's own HTML error page
                return resp(500, "<!doctype html><title>500 Internal Server Error</title>")
            return resp(200, "observation_date,DGS10\n2026-11-10,4.12\n2026-11-11,.\n2026-11-12,\n2026-11-13,4.15\n")
        if u.path == "/v1/finance/search":
            return resp(200, {"quotes": [{"symbol": q["q"].upper()}], "news": []})
        return resp(200, {"path": u.path, "q": q})


def make_app(fake=None, clock=None, warm_crumb=False, **kw):
    fake = fake or FakeYahoo()
    client = FakeClient(fake)
    lines = []
    app = sapi.App(client, root=None, yahoo_base="https://yahoo.test/", cookie_url="https://fc.test/",
                   fred_base="https://fred.test/", verbose=True, log=lines.append,
                   clock=clock or time.time, warm_crumb=warm_crumb, **kw)
    return app, fake, client, lines


def call(app, route, qs=""):
    status, body, headers = app.handle(route, qs)
    return status, json.loads(body), headers


class CrumbManagerTests(unittest.TestCase):
    def manager(self, route, clock=None, **kw):
        client = FakeClient(route)
        lines = []
        m = sup.CrumbManager(client, "https://fc.test/", "https://yahoo.test/v1/test/getcrumb",
                             clock=clock or Clock(), log=lines.append, **kw)
        return m, client, lines

    def test_lazy_single_acquisition_with_cookie_first(self):
        fake = FakeYahoo()
        m, client, lines = self.manager(fake)
        self.assertEqual(client.calls, [])                          # lazy: nothing at construction
        self.assertEqual(m.get(), GOOD_CRUMB)
        self.assertEqual([u for u, _ in client.calls], ["https://fc.test/", "https://yahoo.test/v1/test/getcrumb"])
        self.assertEqual(client.calls[1][1], "*/*")                 # Yahoo answers 406 to Accept: application/json
        self.assertEqual(m.get(), GOOD_CRUMB)
        self.assertEqual(len(client.calls), 2)                      # cached
        self.assertEqual(m.state()["crumbState"], "ok")
        self.assertFalse(any(GOOD_CRUMB in line for line in lines))  # never logged

    def test_concurrent_callers_share_one_acquisition(self):
        fake = FakeYahoo()

        def slow(url, accept):
            time.sleep(0.05)
            return fake(url, accept)
        m, client, _ = self.manager(slow)
        got = []
        threads = [threading.Thread(target=lambda: got.append(m.get())) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(got, [GOOD_CRUMB] * 8)
        self.assertEqual(m.acquisitions, 1)
        self.assertEqual(len(client.calls), 2)

    def test_crumb_body_validation(self):
        self.assertTrue(sup.valid_crumb("abcdefgh"))
        self.assertTrue(sup.valid_crumb("a" * 20))
        self.assertTrue(sup.valid_crumb(GOOD_CRUMB))
        for bad in ("abcdefg", "a" * 21, "<html>xx</html>", '{"finance":1}', "abc def12", "", None,
                    "abcdefg\n", "abcdéfgh"):
            self.assertFalse(sup.valid_crumb(bad), repr(bad))
        for body in ('{"finance":{"error":"x"}}', "<html>Too Many Requests</html>", "short"):
            fake = FakeYahoo()
            fake.crumb_body = body
            clock = Clock()
            m, client, lines = self.manager(fake, clock=clock)
            self.assertIsNone(m.get(), body)
            st = m.state()
            self.assertEqual(st["crumbState"], "crumbless")
            self.assertEqual(st["crumbRetryIn"], 600)
            n = len(client.calls)
            clock.t += 599
            self.assertIsNone(m.get())
            self.assertEqual(len(client.calls), n, "crumbless: no upstream call for 10 minutes")
            clock.t += 2
            fake.crumb_body = GOOD_CRUMB
            self.assertEqual(m.get(), GOOD_CRUMB, "tried again after 10 minutes")

    def test_non_200_getcrumb_is_a_failure(self):
        def route(url, accept):
            if "getcrumb" in url:
                return resp(429, "abcdefgh123")                     # well-formed body, wrong status
            return resp(404)
        m, _, _ = self.manager(route)
        self.assertIsNone(m.get())
        self.assertEqual(m.state()["crumbRetryIn"], 600)

    def test_network_failure_retries_after_a_minute(self):
        fake = FakeYahoo()
        fake.down = True
        clock = Clock()
        m, client, lines = self.manager(fake, clock=clock)
        self.assertIsNone(m.get())
        self.assertEqual(m.state()["crumbRetryIn"], 60)
        self.assertIn("no answer", m.state()["crumbReason"])
        clock.t += 61
        fake.down = False
        self.assertEqual(m.get(), GOOD_CRUMB)

    def test_refresh_once_and_reuse_a_newer_crumb(self):
        fake = FakeYahoo()
        m, client, _ = self.manager(fake)
        first = m.get()
        fake.crumb_body = "NewCrumb9999"
        self.assertEqual(m.refresh(first), "NewCrumb9999")
        n = len(client.calls)
        self.assertEqual(m.refresh(first), "NewCrumb9999")          # another thread already replaced it
        self.assertEqual(len(client.calls), n)
        m.rejected("NewCrumb9999")
        self.assertIsNone(m.get())
        self.assertEqual(m.state()["crumbState"], "crumbless")

    def test_rejecting_an_old_crumb_keeps_a_newer_one(self):
        """A got 401 with X, refreshed to Y and retries with Y; meanwhile B sent Y, got 401,
        refreshed to Z and Z works. A's retry with Y is refused: rejected(Y) must keep Z."""
        fake = FakeYahoo()
        fake.crumb_body = "CrumbYyyy001"
        m, client, lines = self.manager(fake)
        y = m.get()
        fake.crumb_body = "CrumbZzzz002"
        z = m.refresh(y)
        self.assertEqual(z, "CrumbZzzz002")
        n = len(client.calls)
        m.rejected(y)
        self.assertEqual(m.get(), z, "the newer crumb survives a verdict about the old one")
        self.assertEqual(m.state()["crumbState"], "ok")
        self.assertEqual(len(client.calls), n, "and nothing was acquired again")
        self.assertFalse(any("unavailable" in line for line in lines))
        m.rejected(z)                                          # the current crumb refused: crumbless
        self.assertIsNone(m.get())
        self.assertEqual(m.state()["crumbState"], "crumbless")

    def test_concurrent_rotation_through_the_app_keeps_the_working_crumb(self):
        """The same race end to end: two quote requests in flight while Yahoo rotates the crumb."""
        fake = FakeYahoo()
        app, fake, client, _ = make_app(fake)
        self.assertEqual(call(app, "quote", "symbols=AAPL")[0], 200)     # holds GOOD_CRUMB (X)
        fake.crumb = "CrumbZzzz002"                                    # Yahoo now accepts only Z
        bodies = iter(["CrumbYyyy001", "CrumbZzzz002"])                # but hands out Y first
        a_retry_sent, b_done = threading.Event(), threading.Event()
        real = fake.__call__

        def route(url, accept):
            if "getcrumb" in url:
                return resp(200, next(bodies))
            if "crumb=CrumbYyyy001" in url and "symbols=AAPL2" in url:  # A's retry with Y ...
                b_done.wait(5)                                         # ... is answered after B is done
                return real(url, accept)
            return real(url, accept)
        client.route = route
        out = {}
        ta = threading.Thread(target=lambda: out.update(a=call(app, "quote", "symbols=AAPL2")))
        ta.start()
        deadline = time.time() + 5
        while app.crumbs.acquisitions < 2 and time.time() < deadline:   # A has refreshed to Y
            time.sleep(0.005)
        out["b"] = call(app, "quote", "symbols=SPY2")                   # B: Y -> 401 -> Z -> 200
        b_done.set()
        ta.join(5)
        self.assertEqual(out["b"][0], 200)
        self.assertEqual((out["a"][0], out["a"][1]["error"]), (503, "crumb_unavailable"), "A gave up after one retry")
        self.assertEqual(app.crumbs.state()["crumbState"], "ok", "Z is kept")
        before = len([u for u, _ in client.calls if "getcrumb" in u])
        self.assertEqual(call(app, "quote", "symbols=QQQ2")[0], 200, "the next quote uses Z")
        self.assertEqual(len([u for u, _ in client.calls if "getcrumb" in u]), before)

    def test_test_modes(self):
        fake = FakeYahoo()
        m, client, _ = self.manager(fake, test_mode="fail")
        self.assertIsNone(m.get())
        self.assertEqual(client.calls, [], "fail mode never contacts the upstream")
        m, client, _ = self.manager(fake, test_mode="invalid")
        self.assertEqual(m.get(), sup.TEST_BAD_CRUMB)
        self.assertEqual(len(client.calls), 2, "invalid mode acquires for real first")

    def test_scrub_hides_crumb_parameters(self):
        text = "ConnectionError: Max retries exceeded with url: /v7/finance/quote?symbols=A&crumb=Ab%2Fcd123 (x)"
        self.assertNotIn("Ab%2Fcd123", sup.scrub(text))
        self.assertIn("crumb=<hidden>", sup.scrub(text))


class CacheTests(unittest.TestCase):
    def test_hit_within_ttl_then_miss(self):
        clock = Clock()
        c = scache.TTLCache(clock=clock)
        calls = []
        loader = lambda: (calls.append(1), (200, b'{"a":1}'))[1]   # noqa: E731
        s = c.fetch("k", 4, loader)
        self.assertEqual((s.status, s.cache, s.age), (200, "miss", 0.0))
        clock.t += 3.5
        s = c.fetch("k", 4, loader)
        self.assertEqual((s.cache, round(s.age, 1)), ("hit", 3.5))
        self.assertEqual(len(calls), 1)
        clock.t += 1
        self.assertEqual(c.fetch("k", 4, loader).cache, "miss")
        self.assertEqual(len(calls), 2)

    def test_concurrent_identical_misses_wait_for_one_upstream_call(self):
        c = scache.TTLCache()
        release = threading.Event()
        calls = []

        def loader():
            calls.append(1)
            release.wait(5)
            return 200, b'{"x":1}'
        out = []
        threads = [threading.Thread(target=lambda: out.append(c.fetch("k", 60, loader))) for _ in range(10)]
        for t in threads:
            t.start()
        time.sleep(0.15)
        other = c.fetch("other", 60, lambda: (200, b"{}"))         # another key is not blocked
        self.assertEqual(other.cache, "miss")
        release.set()
        for t in threads:
            t.join()
        self.assertEqual(len(calls), 1)
        self.assertEqual(sorted(s.cache for s in out), ["hit"] * 9 + ["miss"])
        self.assertTrue(all(s.body == b'{"x":1}' and s.status == 200 for s in out))
        self.assertEqual(c.stats["joined"], 9)

    def test_stale_on_failure_with_a_body_of_any_age(self):
        clock = Clock()
        c = scache.TTLCache(clock=clock)
        c.fetch("k", 4, lambda: (200, b'{"good":1}'))
        clock.t += 10 * 86400                                     # ten days later
        for failure in (lambda: (_ for _ in ()).throw(sup.UpstreamError("down")),
                        lambda: (503, b'{"e":1}'), lambda: (502, b"{}"), lambda: (429, b"{}"),
                        lambda: (408, b"{}")):
            clock.t += 6                                          # past the 5 s error TTL
            s = c.fetch("k", 4, failure)
            self.assertEqual((s.status, s.body, s.cache), (200, b'{"good":1}', "stale"))
            self.assertGreater(s.age, 10 * 86400)
        clock.t += 6
        s = c.fetch("k", 4, lambda: (404, b'{"nf":1}'))           # an answer, not a failure
        self.assertEqual((s.status, s.cache), (404, "miss"))
        clock.t += 6
        s = c.fetch("k", 4, lambda: (500, b"{}"))                 # the good body survives the 404
        self.assertEqual(s.cache, "stale")

    def test_errors_are_cached_for_at_most_five_seconds(self):
        clock = Clock()
        c = scache.TTLCache(clock=clock)
        calls = []
        nf = lambda: (calls.append(1), (404, b'{"nf":1}'))[1]     # noqa: E731
        self.assertEqual(c.fetch("k", 600, nf).cache, "miss")
        clock.t += 4.9
        s = c.fetch("k", 600, nf)
        self.assertEqual((s.status, s.cache), (404, "hit"))
        self.assertEqual(len(calls), 1)
        clock.t += 0.2
        c.fetch("k", 600, nf)
        self.assertEqual(len(calls), 2, "a 404 is not kept for the route's 600 s")
        # a failure with a good body: served stale for the 5 s without calling the upstream again
        c.fetch("g", 4, lambda: (200, b"{}"))
        clock.t += 5
        down = []
        s = c.fetch("g", 4, lambda: (down.append(1), (500, b"{}"))[1])
        self.assertEqual(s.cache, "stale")
        clock.t += 2
        s = c.fetch("g", 4, lambda: (down.append(1), (500, b"{}"))[1])
        self.assertEqual((s.cache, len(down)), ("stale", 1))
        # with no good body a failure is returned as it came
        s = c.fetch("none", 4, lambda: (_ for _ in ()).throw(sup.CrumbUnavailable("x")))
        self.assertEqual((s.status, s.cache), (503, "miss"))
        self.assertEqual(json.loads(s.body)["error"], "crumb_unavailable")

    def test_a_loader_may_keep_a_good_answer_shorter(self):
        """Item 21 fix round 2: (status, body, keep) keeps a 2xx min(ttl, keep) seconds; never
        longer than the route's TTL, and an error's keep changes nothing (ERROR_TTL)."""
        clock = Clock()
        c = scache.TTLCache(clock=clock)
        calls = []
        brief = lambda: (calls.append(1), (200, b'{"news":[]}', 30))[1]   # noqa: E731
        self.assertEqual(c.fetch("k", 300, brief).cache, "miss")
        clock.t += 29
        s = c.fetch("k", 300, brief)
        self.assertEqual((s.status, s.body, s.cache, len(calls)), (200, b'{"news":[]}', "hit", 1))
        clock.t += 1.5
        self.assertEqual(c.fetch("k", 300, brief).cache, "miss")
        self.assertEqual(len(calls), 2, "kept 30 s, not the route's 300")
        c.fetch("t", 4, lambda: (200, b"{}", 30))
        clock.t += 4.5
        self.assertEqual(c.fetch("t", 4, lambda: (200, b"{}")).cache, "miss", "never longer than the route's TTL")
        c.fetch("e", 300, lambda: (404, b"{}", 600))
        clock.t += 5.5
        self.assertEqual(c.fetch("e", 300, lambda: (404, b"{}")).cache, "miss", "an error: ERROR_TTL whatever keep says")
        c.fetch("b", 300, lambda: (200, b"{}", True))            # not a number: the route's TTL
        clock.t += 200
        self.assertEqual(c.fetch("b", 300, lambda: (200, b"{}")).cache, "hit")

    def test_bounded_by_entries_and_bytes(self):
        c = scache.TTLCache(max_entries=3)
        for k in "abcd":
            c.fetch(k, 60, lambda: (200, b"{}"))
        self.assertEqual(len(c), 3)
        calls = []
        c.fetch("a", 60, lambda: (calls.append(1), (200, b"{}"))[1])
        self.assertEqual(len(calls), 1, "the oldest entry was evicted")
        c = scache.TTLCache(max_bytes=100)
        for k in "abc":
            c.fetch(k, 60, lambda: (200, b"x" * 40))
        self.assertEqual(len(c), 2)
        self.assertLessEqual(c.bytes, 100)
        c.fetch("big", 60, lambda: (200, b"x" * 200))
        self.assertNotIn("big", c._entries, "an answer bigger than the whole cache is not kept")

    def test_a_loader_bug_releases_the_waiters(self):
        c = scache.TTLCache()
        s = c.fetch("k", 60, lambda: 1 / 0)
        self.assertEqual((s.status, json.loads(s.body)["error"]), (502, "internal_error"))
        self.assertEqual(c._inflight, {})


class RouteTests(unittest.TestCase):
    def test_fred_only_complete_series_can_replace_history(self):
        clock = Clock()
        good = b"observation_date,DGS10\n2026-01-01,-0.5\n2026-01-02,.\n2026-01-03,0\n"
        body = good
        app, _, _, _ = make_app(lambda *_: resp(200, body), clock=clock, cache=scache.TTLCache(clock=clock))
        status, rows, _ = call(app, "fred", "id=DGS10")
        self.assertEqual((status, [r["value"] for r in rows]), (200, [-0.5, None, 0]))
        clock.t += sapi.TTL_FRED + 1
        for body in (b"DATE,DGS10\n", b"DATE,DGS10\n2026-02-30,1\n",
                     b"DATE,DGS10\n2026-01-01,.\n", good.replace(b"-0.5", b"NaN"),
                     good.replace(b"DGS10", b"DGS2"), good + b"bad", good + b"2026-01-02,2\n"):
            status, answer, h = call(app, "fred", "id=DGS10")
            self.assertEqual((status, answer, h["X-CD-Cache"]), (200, rows, "stale"))
            clock.t += scache.ERROR_TTL + 1

    def test_fred_falls_back_on_key_error_or_incomplete_json_and_never_logs_keys(self):
        payload = {"observations": [{"date": "2026-01-01", "value": "4.2"}]}
        def upstream(url, accept):
            if "api_key=" in url:
                if "FAIL" in url:
                    raise sup.UpstreamError("no answer from " + url)
                return resp(200, dict(payload, count=2) if "SHORT" in url else payload)
            sid = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["id"][0]
            return resp(200, f"DATE,{sid}\n2026-01-01,3.2\n")
        app, _, client, lines = make_app(upstream, userdata_dir=scratch_dir(), fred_api_base="https://fredapi.test/")
        app.store.keys.set("fred", json.dumps({"apiKey": STUB_FRED_KEY}).encode())
        for sid, expected in (("DGS10", "api"), ("SHORT", "csv-fallback"), ("FAIL", "csv-fallback")):
            status, body, h = app.handle("fred", "id=" + sid, allow_fred_key=True)
            self.assertEqual((status, h["X-CD-FRED"]), (200, expected))
            self.assertEqual(json.loads(body)[0]["value"], 4.2 if expected == "api" else 3.2)
            self.assertNotIn(STUB_FRED_KEY, str((body, h, lines, app.health(), list(app.cache._entries))))
        n = len(client.calls)
        self.assertEqual(app.handle("fred", "id=DGS10", allow_fred_key=True)[2]["X-CD-Cache"], "hit")
        self.assertEqual(n, len(client.calls))

    NOW = 1794600000

    def test_symbol_validation(self):
        for good in ("AAPL", "M&M.NS", "BRK-B", "^GSPC", "GC=F", "EURUSD=X", "BTC-USD", "0700.HK", "a" * 20):
            plan = sapi.r_chart(urllib.parse.urlencode({"symbol": good, "interval": "1d", "range": "1y"}), self.NOW)
            self.assertIn("/" + sapi.qsym(good) + "?", plan.path, good)
        for bad in ("", "A A", "a" * 21, "../x", "A/B", "A\\B", "A%B", "A?B", "A#B", "<b>", "A\nB", "AAPL;"):
            with self.assertRaises(sapi.BadRequest, msg=bad):
                sapi.r_chart(urllib.parse.urlencode({"symbol": bad, "interval": "1d", "range": "1y"}), self.NOW)

    def test_chart_url_ttl_and_parameter_rules(self):
        p = sapi.r_chart("symbol=M%26M.NS&interval=1d&range=1y", self.NOW)
        self.assertEqual(p.path, "v8/finance/chart/M%26M.NS?range=1y&interval=1d&includePrePost=false&events=div%2Csplit")
        self.assertEqual(p.ttl, sapi.TTL_CHART_LIVE)
        self.assertIn("includePrePost=true", sapi.r_chart("symbol=A&interval=5m&range=5d&prepost=1", self.NOW).path)
        p = sapi.r_chart(f"symbol=A&interval=1d&period1=0&period2={self.NOW - 3 * 86400}", self.NOW)
        self.assertEqual((p.ttl, p.path.split("?")[1].split("&")[:2]),
                         (sapi.TTL_CHART_PAST, ["period1=0", f"period2={self.NOW - 3 * 86400}"]))
        self.assertEqual(sapi.r_chart(f"symbol=A&interval=1d&period1=0&period2={self.NOW - 3600}", self.NOW).ttl,
                         sapi.TTL_CHART_LIVE, "today's daily bar is still forming")
        self.assertEqual(sapi.r_chart(f"symbol=A&interval=5m&period1=0&period2={self.NOW - 3600}", self.NOW).ttl,
                         sapi.TTL_CHART_PAST, "5m bars an hour old are final")
        # item 18: the chart's spans ask for session counts ("2d" ... "60d"); the spark route does not take them
        for rng in ("2d", "7d", "10d", "20d", "30d", "60d"):
            self.assertIn(f"range={rng}&", sapi.r_chart(f"symbol=A&interval=5m&range={rng}", self.NOW).path, rng)
        # item 18 fix round 1: a window from before 1970 (Yahoo's bars of ^GSPC from 1927), down to 1900-01-01
        p = sapi.r_chart("symbol=%5EGSPC&interval=1d&period1=-2208988800&period2=9999999999", self.NOW)
        self.assertTrue(p.path.startswith("v8/finance/chart/%5EGSPC?period1=-2208988800&period2=9999999999&"), p.path)
        self.assertIn("period2=-1324000000", sapi.r_chart("symbol=A&interval=1wk&period1=-2208988800&period2=-1324000000", self.NOW).path)
        self.assertEqual(sapi.r_chart("symbol=A&interval=1d&period1=-1325583000&period2=-1324000000", self.NOW).ttl, sapi.TTL_CHART_PAST)
        for qs in ("symbol=A&interval=1d&period1=-2208988801&period2=5", "symbol=A&interval=1d&period1=--5&period2=5",
                   "symbol=A&interval=1d&period1=-&period2=5", "symbol=A&interval=1d&period1=5-&period2=9"):
            with self.assertRaises(sapi.BadRequest, msg=qs):
                sapi.r_chart(qs, self.NOW)
        with self.assertRaises(sapi.BadRequest):
            sapi.r_timeseries("symbol=AAPL&types=annualDilutedEPS&period1=-5", self.NOW)   # only the chart route goes before 1970
        for qs in ("symbol=A&interval=1d", "symbol=A&interval=7m&range=1y", "symbol=A&interval=1d&range=3y",
                   "symbol=A&interval=1d&range=9d", "symbol=A&interval=1d&range=2dd",
                   "symbol=A&interval=1d&range=1y&period1=0", "symbol=A&interval=1d&period1=5&period2=5",
                   "symbol=A&interval=1d&period1=x&period2=5", "symbol=A&interval=1d&range=1y&foo=1",
                   "symbol=A&symbol=B&interval=1d&range=1y", "symbol=A&interval=1d&range=1y&prepost=yes",
                   "symbol=A&range=1y"):
            with self.assertRaises(sapi.BadRequest, msg=qs):
                sapi.r_chart(qs, self.NOW)

    def test_other_routes_urls_and_ttls(self):
        cases = [
            (sapi.r_quote, "symbols=AAPL,SPY,BTC-USD,GC%3DF", "v7/finance/quote?symbols=AAPL,SPY,BTC-USD,GC%3DF", 4, True),
            (sapi.r_summary, "symbol=AAPL&modules=summaryDetail,assetProfile",
             "v10/finance/quoteSummary/AAPL?modules=assetProfile,summaryDetail", 6 * 3600, True),
            (sapi.r_summary, "symbol=AAPL&modules=calendarEvents", None, 3600, True),
            (sapi.r_timeseries, "symbol=AAPL&types=quarterlyTotalRevenue,annualDilutedEPS&period1=0",
             f"ws/fundamentals-timeseries/v1/finance/timeseries/AAPL?symbol=AAPL&type=annualDilutedEPS,quarterlyTotalRevenue&period1=0&period2={(self.NOW // 86400 + 1) * 86400}",
             12 * 3600, False),
            (sapi.r_search, "q=m%26m&count=12", "v1/finance/search?q=m%26m&quotesCount=12&newsCount=0&listsCount=0", 60, False),
            (sapi.r_news, "symbol=AAPL&count=5", "v1/finance/search?q=AAPL&quotesCount=0&newsCount=5&listsCount=0", 300, False),
            (sapi.r_insights, "symbol=AAPL", "ws/insights/v1/finance/insights?symbol=AAPL", 6 * 3600, False),
            (sapi.r_options, "symbol=AAPL&date=1795000000", "v7/finance/options/AAPL?date=1795000000", 60, True),
            (sapi.r_options, "symbol=AAPL", "v7/finance/options/AAPL", 60, True),
            (sapi.r_screener, "id=day_gainers&count=10", "v1/finance/screener/predefined/saved?scrIds=day_gainers&count=10", 60, False),
            (sapi.r_trending, "", "v1/finance/trending/US?count=20", 300, False),
            (sapi.r_similar, "symbol=%5EGSPC", "v6/finance/recommendationsbysymbol/%5EGSPC", 86400, False),
            (sapi.r_fred, "id=DGS10", "graph/fredgraph.csv?id=DGS10", 6 * 3600, False),
            (sapi.r_spark, "symbols=SPY,%5ETNX&range=1d&interval=5m", "v8/finance/spark?symbols=SPY,%5ETNX&range=1d&interval=5m",
             sapi.TTL_SPARK, False),
        ]
        for fn, qs, path, ttl, crumb in cases:
            p = fn(qs, self.NOW)
            if path:
                self.assertEqual(p.path, path, qs)
            self.assertEqual((p.ttl, p.crumb), (ttl, crumb), qs)
        self.assertEqual(sapi.r_fred("id=DGS10", self.NOW).base, "fred")

    def test_keystats_summary_modules_allowed(self):
        """Item 12: the modules js/keystats-model.js asks /api/summary for are all in the server's
        fixed set (a module outside it would make every Details request a 400), at most 20."""
        import re
        with open(os.path.join(ROOT, "js", "keystats-model.js"), encoding="utf-8") as f:
            src = f.read()
        m = re.search(r"export const SUMMARY_MODULES = \[([^\]]*)\]", src)
        self.assertIsNotNone(m, "SUMMARY_MODULES not found in js/keystats-model.js")
        mods = re.findall(r'"([A-Za-z]+)"', m.group(1))
        self.assertGreaterEqual(len(mods), 6)
        self.assertLessEqual(len(mods), 20)
        for mod in mods:
            self.assertIn(mod, sapi.SUMMARY_MODULES, mod)
        # the query js/api-routes.js summaryReq builds (^GSPC encoded as the client encodes it)
        p = sapi.r_summary("symbol=%5EGSPC&modules=" + ",".join(mods), self.NOW)
        self.assertTrue(p.crumb)
        self.assertEqual(p.ttl, sapi.TTL_SUMMARY_CALENDAR, "calendarEvents is asked: 1 h")
        self.assertTrue(p.path.startswith("v10/finance/quoteSummary/%5EGSPC?modules="), p.path)

    def test_spark_cache_life_is_the_clients(self):
        """Final audit A2: js/alerts.js paces its own spark calls by how long the server keeps a spark
        answer (js/api-routes.js SPARK_CACHE_S); it must be TTL_SPARK, the route's TTL too."""
        import re
        with open(os.path.join(ROOT, "js", "api-routes.js"), encoding="utf-8") as f:
            m = re.search(r"export const SPARK_CACHE_S = (\d+);", f.read())
        self.assertIsNotNone(m, "SPARK_CACHE_S not found in js/api-routes.js")
        self.assertEqual(int(m.group(1)), sapi.TTL_SPARK)
        self.assertEqual(sapi.r_spark("symbols=SPY,QQQ&range=1d&interval=5m", self.NOW).ttl, sapi.TTL_SPARK)

    def test_bad_requests(self):
        bad = [(sapi.r_quote, "symbols=" + ",".join(f"S{i}" for i in range(51))), (sapi.r_quote, "symbols="),
               (sapi.r_quote, "symbols=A,B%20C"), (sapi.r_spark, "symbols=" + ",".join(f"S{i}" for i in range(101))),
               (sapi.r_spark, "symbols=A&range=2d"), (sapi.r_summary, "symbol=A&modules=summaryDetail,bogus"),
               (sapi.r_summary, "symbol=A"), (sapi.r_timeseries, "symbol=A&types=a-b"),
               (sapi.r_search, "q="), (sapi.r_search, "q=" + "x" * 65), (sapi.r_search, "q=a%0Ab"),
               (sapi.r_search, "q=a&count=99"), (sapi.r_news, "symbol=A&count=0"),
               (sapi.r_screener, "id=everything"), (sapi.r_trending, "region=XX"),
               (sapi.r_fred, "id=DGS10;x"), (sapi.r_fred, ""), (sapi.r_options, "symbol=A&date=-1"),
               (sapi.r_quote, "symbols=A&" + "&".join(f"x{i}=1" for i in range(40)))]
        for fn, qs in bad:
            with self.assertRaises(sapi.BadRequest, msg=qs[:60]):
                fn(qs, self.NOW)

    def test_spark_chunks_at_twenty(self):
        app, fake, client, _ = make_app()
        syms = [f"S{i}" for i in range(45)]
        status, body, headers = call(app, "spark", "symbols=" + ",".join(syms) + "&range=1d&interval=5m")
        self.assertEqual(status, 200)
        self.assertEqual(sorted(body), sorted(syms))
        sparks = [u for u, _ in client.calls if "/v8/finance/spark" in u]
        self.assertEqual(len(sparks), 3)
        self.assertEqual(headers["X-CD-Cache"], "miss")
        status, body, headers = call(app, "spark", "symbols=" + ",".join(syms) + "&range=1d&interval=5m")
        self.assertEqual((headers["X-CD-Cache"], len(client.calls)), ("hit", 3))

    def test_spark_overlaps_two_chunks_and_preserves_order_and_cache_keys(self):
        lock = threading.Lock()
        both = threading.Event()
        fake = FakeYahoo()
        counts = {"active": 0, "peak": 0, "started": 0}

        def route(url, accept):
            with lock:
                counts["started"] += 1
                counts["active"] += 1
                counts["peak"] = max(counts["peak"], counts["active"])
                if counts["active"] == 2:
                    both.set()
            both.wait(1)
            try:
                return fake(url, accept)
            finally:
                with lock:
                    counts["active"] -= 1

        app, _, _, _ = make_app(route)
        symbols = [f"T{i}" for i in range(100)]
        qs = "symbols=" + ",".join(symbols)
        status, body, _ = call(app, "spark", qs)
        self.assertEqual((status, list(body)), (200, symbols))
        self.assertEqual(counts, {"active": 0, "peak": 2, "started": 5})
        self.assertEqual(call(app, "spark", qs)[2]["X-CD-Cache"], "hit")
        self.assertEqual(counts["started"], 5)

    def test_rate_limit_stops_queued_spark_chunks(self):
        app, _, client, _ = make_app(lambda url, accept: resp(429, {"error": "slow down"}))
        qs = "symbols=" + ",".join(f"T{i}" for i in range(100))
        self.assertEqual(call(app, "spark", qs)[0], 429)
        self.assertLessEqual(len(client.calls), 2)

    def test_spark_chunk_without_data_does_not_sink_the_others(self):
        """Yahoo answers a spark call 404 only when none of its symbols has data; a delisted ticker
        alone in the last chunk must not turn the whole watchlist into that 404."""
        good = [f"S{i}" for i in range(20)]
        spark = lambda app, syms: call(app, "spark", "symbols=" + ",".join(syms) + "&range=1d&interval=5m")  # noqa: E731
        app, fake, client, _ = make_app()
        status, body, headers = spark(app, good + ["BADX"])                     # 21: chunk 2 is all bad
        self.assertEqual(status, 200)
        self.assertEqual(sorted(body), sorted(good))
        self.assertEqual(headers["X-CD-Cache"], "miss")
        self.assertEqual(len([u for u, _ in client.calls if "/v8/finance/spark" in u]), 2)
        status, body, headers = spark(app, ["BADA"] + good + ["BADB"])          # 19 good + 1 bad, then 1 + 1
        self.assertEqual((status, sorted(body)), (200, sorted(good)))
        status, body, headers = spark(app, [f"BAD{i}" for i in range(20)] + good[:5])   # the FIRST chunk all bad
        self.assertEqual((status, sorted(body)), (200, sorted(good[:5])), "an all-bad chunk anywhere is skipped")
        status, body, headers = spark(app, [f"BAD{i}" for i in range(25)])      # nothing has data: Yahoo's 404
        self.assertEqual((status, body["spark"]["error"]["code"]), (404, "Not Found"))
        self.assertEqual(status, call(app, "spark", "symbols=BADQ&range=1d&interval=5m")[0], "same as one chunk")
        # a chunk Yahoo FAILED on (no cached copy) still decides the answer: the outage stays visible
        status, body, headers = spark(app, good + ["DOWN1"])
        self.assertEqual(status, 502)
        status, body, headers = spark(app, [f"BAD{i}" for i in range(20)] + ["DOWN2"])
        self.assertEqual(status, 502, "a failure outranks a chunk without data")

    def test_combine_spark_labels(self):
        S = scache.Served
        ok = lambda *syms, cache="miss", age=0.0: S(200, json.dumps({s: {"close": [1]} for s in syms}).encode(), cache, age)  # noqa: E731
        nf = S(404, b'{"spark":{"result":null,"error":{"code":"Not Found"}}}', "hit", 4.0)
        s = sapi.combine_spark([ok("A", cache="hit", age=3.0), nf])
        self.assertEqual((s.status, json.loads(s.body), s.cache, s.age), (200, {"A": {"close": [1]}}, "hit", 3.0),
                         "the skipped chunk's age is not the data's age")
        s = sapi.combine_spark([ok("A", cache="stale", age=90.0), ok("B"), nf])
        self.assertEqual((s.status, sorted(json.loads(s.body)), s.cache, s.age), (200, ["A", "B"], "stale", 90.0))
        down = S(502, b'{"error":"upstream_unreachable"}', "miss", 0.0)
        self.assertIs(sapi.combine_spark([ok("A"), nf, down]), down)
        self.assertIs(sapi.combine_spark([nf, S(404, b"{}", "miss", 0.0)]), nf)

    TS_BASE = "ws/fundamentals-timeseries/v1/finance/timeseries/AAPL?symbol=AAPL&type=annualTotalRevenue,quarterlyTotalRevenue&period1=0&period2="

    def test_timeseries_asks_an_older_window_too(self):
        """Item 15 fix round 1: without a window of its own the route asks the same types for the
        current window and one ending TIMESERIES_BACK (440 days) earlier, both cached 12 h, no
        crumb; a window the client names is asked as it is."""
        end = (self.NOW // 86400 + 1) * 86400
        m = sapi.r_timeseries("symbol=AAPL&types=quarterlyTotalRevenue,annualTotalRevenue", self.NOW)
        self.assertIsInstance(m, sapi.Multi)
        self.assertEqual([p.path for p in m.plans], [self.TS_BASE + str(end), self.TS_BASE + str(end - 440 * 86400)])
        self.assertEqual([(p.ttl, p.crumb) for p in m.plans], [(sapi.TTL_TIMESERIES, False)] * 2)
        self.assertIs(m.combine, sapi.combine_timeseries)
        self.assertEqual(sapi.TIMESERIES_BACK, 440 * 86400)
        for qs in ("period1=0", f"period2={end}", f"period1=5&period2={end - 86400}"):
            p = sapi.r_timeseries("symbol=AAPL&types=quarterlyTotalRevenue,annualTotalRevenue&" + qs, self.NOW)
            self.assertIsInstance(p, sapi.Plan, qs)

    @staticmethod
    def ts_body(points, extra=None):
        """Yahoo's timeseries JSON: {type: [(asOfDate, value), ...]} (+ raw result rows)."""
        res = [{"meta": {"symbol": ["AAPL"], "type": [t]}, "timestamp": [len(d) for d, _ in pts],
                t: [{"asOfDate": d, "reportedValue": {"raw": v, "fmt": str(v)}} for d, v in pts]}
               for t, pts in points.items()]
        return json.dumps({"timeseries": {"result": res + (extra or []), "error": None}}).encode()

    def test_combine_timeseries(self):
        S = scache.Served
        cur = S(200, self.ts_body({"quarterlyTotalRevenue": [("2025-09-30", 3), ("2026-09-30", 5)],
                                   "annualTotalRevenue": [("2026-09-30", 50)]}), "hit", 30.0)
        old = S(200, self.ts_body({"quarterlyTotalRevenue": [("2025-06-30", 1), ("2025-09-30", 3)],
                                   "annualTotalRevenue": [("2022-09-30", 30)], "annualNetIncome": [("2022-09-30", 9)]},
                                  extra=[{"meta": {"type": ["quarterlyDilutedEPS"]}, "timestamp": None}]), "miss", 0.0)
        s = sapi.combine_timeseries([cur, old])
        self.assertEqual((s.status, s.cache, s.age), (200, "miss", 30.0))
        res = {r["meta"]["type"][0]: r for r in json.loads(s.body)["timeseries"]["result"]}
        pts = lambda t: [x["asOfDate"] for x in res[t][t]]     # noqa: E731
        self.assertEqual(pts("quarterlyTotalRevenue"), ["2025-06-30", "2025-09-30", "2025-09-30", "2026-09-30"],
                         "the older window's points first (the client keeps one per date)")
        self.assertEqual(pts("annualTotalRevenue"), ["2022-09-30", "2026-09-30"])
        self.assertEqual(pts("annualNetIncome"), ["2022-09-30"], "a type only the older window has is added")
        self.assertNotIn("quarterlyDilutedEPS", res, "a row without points adds nothing")
        self.assertEqual(res["quarterlyTotalRevenue"]["timestamp"], [10], "timestamps without repeats")
        self.assertEqual(json.loads(s.body)["timeseries"]["error"], None)
        # the current window decides a failure or a 4xx; an older window that is not a 2xx is left out
        down = S(502, b'{"error":"upstream_unreachable"}', "miss", 0.0)
        nf = S(404, b'{"timeseries":{"result":null,"error":{"code":"Not Found"}}}', "hit", 2.0)
        self.assertIs(sapi.combine_timeseries([down, old]), down)
        self.assertIs(sapi.combine_timeseries([nf, old]), nf)
        self.assertIs(sapi.combine_timeseries([cur, down]), cur)
        self.assertIs(sapi.combine_timeseries([cur, S(429, b"{}", "miss", 0.0)]), cur)
        self.assertIs(sapi.combine_timeseries([cur, S(404, old.body, "hit", 99.0)]), cur, "a 4xx older window adds nothing, whatever its body")
        self.assertIs(sapi.combine_timeseries([cur, S(200, b"<html>", "miss", 0.0)]), cur, "not Yahoo's shape: left out")
        self.assertIs(sapi.combine_timeseries([cur]), cur)
        # final audit A3: an empty current window (a 200 without a single point) decides too: the older window's
        # points alone would replace the statements the client shows with the older quarters only
        for empty in (b'{"timeseries":{"result":[],"error":null}}',
                      self.ts_body({"quarterlyTotalRevenue": []}),
                      self.ts_body({}, extra=[{"meta": {"type": ["quarterlyTotalRevenue"]}, "timestamp": None}])):
            e = S(200, empty, "hit", 4.0)
            self.assertIs(sapi.combine_timeseries([e, old]), e, empty)
        some = S(200, self.ts_body({"quarterlyTotalRevenue": [], "annualTotalRevenue": [("2026-09-30", 50)]}), "hit", 4.0)
        res2 = {r["meta"]["type"][0]: r for r in json.loads(sapi.combine_timeseries([some, old]).body)["timeseries"]["result"]}
        self.assertEqual([x["asOfDate"] for x in res2["quarterlyTotalRevenue"]["quarterlyTotalRevenue"]], ["2025-06-30", "2025-09-30"],
                         "one point in the current window: merged as before")
        stale = sapi.combine_timeseries([S(200, cur.body, "stale", 9000.0), S(200, old.body, "hit", 5.0)])
        self.assertEqual((stale.cache, stale.age), ("stale", 9000.0))

    def test_timeseries_through_the_app(self):
        """One /api/timeseries is two upstream calls on a miss, none on the next ask (12 h)."""
        windows = []

        def route(url, accept):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            windows.append(int(q["period2"][0]))
            older = len(windows) == 2
            return resp(200, self.ts_body({"quarterlyTotalRevenue": [("2025-06-30", 1)] if older else [("2026-06-30", 2)]}))
        clock = Clock(self.NOW)
        app = sapi.App(FakeClient(route), root=None, yahoo_base="https://yahoo.test/", cookie_url="https://fc.test/",
                       fred_base="https://fred.test/", clock=clock, warm_crumb=False, cache=scache.TTLCache(clock=clock))
        status, body, headers = call(app, "timeseries", "symbol=AAPL&types=quarterlyTotalRevenue")
        self.assertEqual(status, 200)
        r = body["timeseries"]["result"][0]
        self.assertEqual([x["asOfDate"] for x in r["quarterlyTotalRevenue"]], ["2025-06-30", "2026-06-30"])
        end = (self.NOW // 86400 + 1) * 86400
        self.assertEqual(windows, [end, end - 440 * 86400])
        self.assertEqual(headers["X-CD-Cache"], "miss")
        clock.t += 3600
        status, body2, headers = call(app, "timeseries", "symbol=AAPL&types=quarterlyTotalRevenue")
        self.assertEqual((status, body2, len(windows), headers["X-CD-Cache"], headers["X-CD-Age"]), (200, body, 2, "hit", "3600"))

    def test_summary_keeps_the_newest_upgrades(self):
        """Item 15: upgradeDowngradeHistory (971 entries for AAPL live) is cut to the newest
        UPGRADES_KEEP by epochGradeDate, flattened like every other module; others untouched."""
        hist = [{"epochGradeDate": {"raw": 1700000000 + i * 86400, "fmt": "x"}, "firm": f"F{i}", "action": "main",
                 "toGrade": "Buy", "fromGrade": "Hold", "currentPriceTarget": {"raw": 100 + i}}
                for i in range(30)]
        hist = hist[::3] + hist[1::3] + hist[2::3] + ["junk", {"firm": "no date"}]     # not in date order
        body = json.dumps({"quoteSummary": {"result": [{
            "upgradeDowngradeHistory": {"history": hist, "maxAge": 86400},
            "recommendationTrend": {"trend": [{"period": "0m", "strongBuy": 6, "buy": 20, "hold": 13, "sell": 3, "strongSell": 3}]},
            "financialData": {"targetMeanPrice": {"raw": 345.6, "fmt": "345.60"}}}], "error": None}}).encode()
        d = json.loads(sapi.reduce_summary("AAPL")(body))
        h = d["modules"]["upgradeDowngradeHistory"]["history"]
        self.assertEqual(sapi.UPGRADES_KEEP, 20)
        self.assertEqual(len(h), 20)
        self.assertEqual([x["firm"] for x in h[:3]], ["F29", "F28", "F27"], "newest first")
        self.assertEqual(h[-1]["firm"], "F10")
        self.assertEqual((h[0]["epochGradeDate"], h[0]["currentPriceTarget"]), (1700000000 + 29 * 86400, 129), "flattened")
        self.assertEqual(d["modules"]["upgradeDowngradeHistory"]["maxAge"], 86400)
        self.assertEqual(d["modules"]["recommendationTrend"]["trend"][0]["buy"], 20)
        self.assertEqual(d["modules"]["financialData"]["targetMeanPrice"], 345.6)
        # a short history keeps every dated entry; no module, or an odd shape, passes untouched
        short = json.dumps({"quoteSummary": {"result": [{"upgradeDowngradeHistory": {"history": hist[:3]}}]}}).encode()
        self.assertEqual(len(json.loads(sapi.reduce_summary("AAPL")(short))["modules"]["upgradeDowngradeHistory"]["history"]), 3)
        odd = json.dumps({"quoteSummary": {"result": [{"upgradeDowngradeHistory": {"history": None}, "summaryDetail": {}}]}}).encode()
        self.assertEqual(json.loads(sapi.reduce_summary("AAPL")(odd))["modules"],
                         {"upgradeDowngradeHistory": {"history": None}, "summaryDetail": None})

    def test_news_lookup_out_of_time_is_a_failure(self):
        """Item 21: an empty `news` list whose totalTime reached timeTakenForNews (Yahoo's news
        lookup ran out of time: q=Ethereum live, 613 vs 600 ms) is a 504, kept ERROR_TTL only, with
        an earlier good answer served stale; a fast empty answer (q=BTC-USD live, 50 ms: a real
        none, but SPY / AMZN answered the same in ~40 ms and 19 headlines a minute later) passes
        unchanged and is kept TTL_NEWS_EMPTY only (fix round 2); headlines pass through byte for
        byte, cached TTL_NEWS."""
        slow = json.dumps({"count": 0, "news": [], "totalTime": 613, "timeTakenForNews": 600}).encode()
        fast = json.dumps({"count": 0, "news": [], "totalTime": 50, "timeTakenForNews": 600}).encode()
        good = json.dumps({"count": 1, "news": [{"uuid": "u1", "title": "T"}], "totalTime": 640, "timeTakenForNews": 600}).encode()
        with self.assertRaises(sapi.NewsTimedOut):
            sapi.reduce_news(slow)

        def kept(body):
            k = sapi.reduce_news(body)
            self.assertIsInstance(k, sapi.Keep)
            return k.body, k.ttl
        self.assertEqual(kept(fast), (fast, sapi.TTL_NEWS_EMPTY), "an empty answer: unchanged, kept briefly")
        self.assertLess(sapi.TTL_NEWS_EMPTY, 60, "below the client's RETRY_MS, so its second try reaches Yahoo")
        self.assertEqual(sapi.reduce_news(good), good, "headlines: unchanged, whatever the time")
        self.assertEqual(kept(json.dumps({"quotes": [], "news": []}).encode()), (json.dumps({"quotes": [], "news": []}).encode(), sapi.TTL_NEWS_EMPTY),
                         "no timing fields: passed through")
        self.assertEqual(kept(json.dumps({"news": [], "totalTime": True, "timeTakenForNews": True}).encode())[0],
                         json.dumps({"news": [], "totalTime": True, "timeTakenForNews": True}).encode(), "booleans are not times")
        with self.assertRaises(ValueError):
            sapi.reduce_news(b"[]")
        self.assertIs(sapi.r_news("symbol=ETH-USD", self.NOW).reduce, sapi.reduce_news)
        # through the App and its cache
        answers = {"Ethereum": [good, slow], "BTC-USD": [fast]}
        base = FakeYahoo()

        def route(url, accept):
            u = urllib.parse.urlparse(url)
            q = dict(urllib.parse.parse_qsl(u.query))
            if u.path == "/v1/finance/search" and q.get("q") in answers:
                lst = answers[q["q"]]
                return sup.Response(200, lst.pop(0) if len(lst) > 1 else lst[0])
            return base(url, accept)
        clock = Clock(1000.0)
        app, _, client, _ = make_app(fake=route, clock=clock, cache=scache.TTLCache(clock=clock))
        status, d, h = call(app, "news", "symbol=Ethereum&count=20")
        self.assertEqual((status, len(d["news"])), (200, 1))
        clock.t += sapi.TTL_NEWS + 1
        status, d, h = call(app, "news", "symbol=Ethereum&count=20")
        self.assertEqual((status, h["X-CD-Cache"], len(d["news"])), (200, "stale", 1), "out of time: the last good copy, stale")
        clock.t += 6                                                 # past ERROR_TTL: asked again
        n = len(client.calls)
        status, d, h = call(app, "news", "symbol=Ethereum&count=20")
        self.assertEqual(len(client.calls), n + 1, "the failure was not cached for TTL_NEWS")
        # never answered before: the 504 itself
        app2, _, client2, _ = make_app(fake=lambda url, accept: sup.Response(200, slow) if "/v1/finance/search" in url else base(url, accept), clock=Clock(1000.0))
        status, d, h = call(app2, "news", "symbol=Ethereum&count=20")
        self.assertEqual((status, d.get("error")), (504, "upstream_timeout"))
        # a fast empty answer: a 200 with no headlines, kept TTL_NEWS_EMPTY (not TTL_NEWS), so the
        # client's second try a minute later asks Yahoo again (fix round 2)
        status, d, h = call(app, "news", "symbol=BTC-USD&count=20")
        self.assertEqual((status, d["news"], h["X-CD-Cache"]), (200, [], "miss"))
        n = len(client.calls)
        clock.t += sapi.TTL_NEWS_EMPTY - 5
        status, d, h = call(app, "news", "symbol=BTC-USD&count=20")
        self.assertEqual((len(client.calls), h["X-CD-Cache"], d["news"]), (n, "hit", []), "the symbol view and the watchlist share it meanwhile")
        clock.t += 10
        call(app, "news", "symbol=BTC-USD&count=20")
        self.assertEqual(len(client.calls), n + 1, "past TTL_NEWS_EMPTY: asked again")
        # an answer with headlines is still kept TTL_NEWS
        answers["SPY"] = [good]
        call(app, "news", "symbol=SPY&count=20")
        n = len(client.calls)
        clock.t += sapi.TTL_NEWS - 10
        status, d, h = call(app, "news", "symbol=SPY&count=20")
        self.assertEqual((len(client.calls), h["X-CD-Cache"], len(d["news"])), (n, "hit", 1))

    def test_news_out_of_time_at_50_asks_20_once(self):
        """Final audit NEWS: the app asks 50 headlines. An answer at 50 that ran out of Yahoo's time
        (NewsTimedOut: no headlines) is asked ONCE more at 20 (NEWS_FALLBACK_COUNT) and that answer
        is served for the same request, cached under the request's key (TTL_NEWS with headlines,
        TTL_NEWS_EMPTY for a fast empty one); both out of time: item 21's path (the last good copy
        stale, else the 504, kept ERROR_TTL), never a third request; 20 or fewer never falls back."""
        slow = lambda: json.dumps({"count": 0, "news": [], "totalTime": 612, "timeTakenForNews": 600}).encode()   # noqa: E731
        fast_empty = json.dumps({"count": 0, "news": [], "totalTime": 41, "timeTakenForNews": 600}).encode()
        heads = lambda n: json.dumps({"count": n, "news": [{"uuid": f"u{i}", "title": f"T{i}"} for i in range(n)],   # noqa: E731
                                      "totalTime": 39, "timeTakenForNews": 600}).encode()
        script = {}            # (q, newsCount) -> list of bodies, served in order (the last one repeats)
        base = FakeYahoo()

        def route(url, accept):
            u = urllib.parse.urlparse(url)
            q = dict(urllib.parse.parse_qsl(u.query))
            key = (q.get("q"), q.get("newsCount"))
            if u.path == "/v1/finance/search" and key in script:
                lst = script[key]
                return sup.Response(200, lst.pop(0) if len(lst) > 1 else lst[0])
            return base(url, accept)

        def counts(client, sym):
            return [dict(urllib.parse.parse_qsl(urllib.parse.urlparse(u).query)).get("newsCount")
                    for u, _ in client.calls if "/v1/finance/search" in u and f"q={sym}&" in u]

        # the plans: 50 carries a fallback at 20 (no fallback of its own); 20 and fewer carry none
        p = sapi.r_news("symbol=AAPL&count=50", self.NOW)
        self.assertEqual(p.fallback.path, "v1/finance/search?q=AAPL&quotesCount=0&newsCount=20&listsCount=0")
        self.assertIsNone(p.fallback.fallback, "no loop: the smaller ask has no fallback")
        self.assertEqual((p.fallback.ttl, p.fallback.reduce), (sapi.TTL_NEWS, sapi.reduce_news))
        self.assertIsNone(sapi.r_news("symbol=AAPL&count=20", self.NOW).fallback)
        self.assertIsNone(sapi.r_news("symbol=AAPL&count=5", self.NOW).fallback)
        self.assertEqual(sapi.r_news("symbol=AAPL&count=21", self.NOW).fallback.path.split("newsCount=")[1][:3], "20&")

        clock = Clock(1000.0)
        app, _, client, lines = make_app(fake=route, clock=clock, cache=scache.TTLCache(clock=clock))
        # (1) 50 runs out of time -> one request at 20 -> its headlines served for the same request
        script[("AAPL", "50")] = [slow()]
        script[("AAPL", "20")] = [heads(18)]
        status, d, h = call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual((status, len(d["news"]), h["X-CD-Cache"]), (200, 18, "miss"))
        self.assertEqual(counts(client, "AAPL"), ["50", "20"], "exactly one extra request, at 20")
        self.assertTrue(any("ms: asked again with" in x and "(out of time after " in x and "newsCount=20" in x for x in lines), lines)
        # cached under the request's own key for TTL_NEWS, like any answer with headlines
        clock.t += sapi.TTL_NEWS - 10
        status, d, h = call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual((h["X-CD-Cache"], len(d["news"]), len(counts(client, "AAPL"))), ("hit", 18, 2))
        # the next refresh (past TTL_NEWS) asks the full count again, and its 50 replace the 18
        script[("AAPL", "50")] = [heads(48)]
        clock.t += 20
        status, d, h = call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual((h["X-CD-Cache"], len(d["news"])), ("miss", 48))
        self.assertEqual(counts(client, "AAPL"), ["50", "20", "50"], "a good answer at 50: no fallback")
        # (2) both out of time: item 21's path. With a good copy: served stale (the 48), kept ERROR_TTL
        script[("AAPL", "50")] = [slow()]
        script[("AAPL", "20")] = [slow()]
        clock.t += sapi.TTL_NEWS + 1
        status, d, h = call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual((status, h["X-CD-Cache"], len(d["news"])), (200, "stale", 48))
        self.assertEqual(counts(client, "AAPL")[3:], ["50", "20"], "one fallback, no third request")
        clock.t += 6                                                 # past ERROR_TTL: asked again (50, then 20)
        call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual(counts(client, "AAPL")[5:], ["50", "20"], "the failure was kept ERROR_TTL only")
        # ... without a copy: the 504 itself, after exactly two requests
        script[("MSFT", "50")] = [slow()]
        script[("MSFT", "20")] = [slow()]
        status, d, h = call(app, "news", "symbol=MSFT&count=50")
        self.assertEqual((status, d.get("error")), (504, "upstream_timeout"))
        self.assertEqual(counts(client, "MSFT"), ["50", "20"])
        # (3) 50 out of time, 20 a fast empty answer: served as item 21 serves one (unchanged, kept
        # TTL_NEWS_EMPTY so the client's recheck a minute later reaches Yahoo)
        script[("SPY", "50")] = [slow()]
        script[("SPY", "20")] = [fast_empty]
        status, d, h = call(app, "news", "symbol=SPY&count=50")
        self.assertEqual((status, d["news"], h["X-CD-Cache"]), (200, [], "miss"))
        clock.t += sapi.TTL_NEWS_EMPTY + 1
        script[("SPY", "50")] = [heads(50)]
        status, d, h = call(app, "news", "symbol=SPY&count=50")
        self.assertEqual((h["X-CD-Cache"], len(d["news"])), ("miss", 50), "past TTL_NEWS_EMPTY: the full count again")
        self.assertEqual(counts(client, "SPY"), ["50", "20", "50"])
        # (4) a fast empty answer at 50 is not "out of time": no fallback, unchanged, kept TTL_NEWS_EMPTY
        script[("QQQ", "50")] = [fast_empty]
        status, d, h = call(app, "news", "symbol=QQQ&count=50")
        self.assertEqual((status, d["news"]), (200, []))
        self.assertEqual(counts(client, "QQQ"), ["50"], "a fast empty answer asks nothing more")
        clock.t += sapi.TTL_NEWS_EMPTY - 5
        call(app, "news", "symbol=QQQ&count=50")
        self.assertEqual(counts(client, "QQQ"), ["50"], "kept TTL_NEWS_EMPTY")
        clock.t += 10
        call(app, "news", "symbol=QQQ&count=50")
        self.assertEqual(counts(client, "QQQ"), ["50", "50"])
        # (5) a request at 20 that runs out of time never falls back (item 21 unchanged)
        script[("IWM", "20")] = [slow()]
        status, d, h = call(app, "news", "symbol=IWM&count=20")
        self.assertEqual((status, counts(client, "IWM")), (504, ["20"]))
        # (6) the 50 failing outright (5xx): no fallback (only Yahoo's out-of-time answer has one)
        script[("DIA", "50")] = [None]

        def route5xx(url, accept):
            if "/v1/finance/search" in url and "q=DIA&" in url:
                return sup.Response(502, b'{"error":"bad gateway"}')
            return route(url, accept)
        client.route = route5xx
        status, d, h = call(app, "news", "symbol=DIA&count=50")
        self.assertEqual((status, counts(client, "DIA")), (502, ["50"]))

    def test_news_fallback_log_shows_the_whole_time(self):
        """Final audit NEWS fix round 1: the verbose line of a request that fell back to 20 shows the whole request's
        time (both asks) in its time column and the first ask's in its note. The inner ask overwrote the time with its
        own, so a 700 ms ask at 50 that ran out of time was logged as the 51 ms of the ask at 20."""
        slow = json.dumps({"count": 0, "news": [], "totalTime": 612, "timeTakenForNews": 600}).encode()
        heads = json.dumps({"count": 2, "news": [{"uuid": "u1", "title": "T1"}, {"uuid": "u2", "title": "T2"}],
                            "totalTime": 39, "timeTakenForNews": 600}).encode()
        base = FakeYahoo()

        def route(url, accept):
            if "/v1/finance/search" in url and "newsCount=50" in url:
                time.sleep(0.25)
                return sup.Response(200, slow if "q=AAPL&" in url else heads)
            if "/v1/finance/search" in url and "newsCount=20" in url:
                time.sleep(0.05)
                return sup.Response(200, heads)
            return base(url, accept)
        app, _, client, lines = make_app(fake=route)
        status, d, h = call(app, "news", "symbol=AAPL&count=50")
        self.assertEqual((status, len(d["news"])), (200, 2))
        line = [x for x in lines if x.startswith("[upstream] news")][-1]
        head, sep, tail = line.partition(" ms miss ")
        self.assertTrue(sep and "newsCount=50" in tail and "newsCount=20" in tail, line)
        total = int(head.split()[-1])
        first = int(tail.split("(out of time after ")[1].split(" ms: asked again with ")[0])
        self.assertGreaterEqual(first, 250, line)
        self.assertGreaterEqual(total, first + 40, "the whole request: both asks (" + line + ")")
        # a request that did not fall back: its one time, no note
        call(app, "news", "symbol=MSFT&count=50")
        line = [x for x in lines if x.startswith("[upstream] news")][-1]
        self.assertTrue("q=MSFT&" in line and "out of time" not in line, line)
        self.assertGreaterEqual(int(line.partition(" ms miss ")[0].split()[-1]), 250, line)

    def test_empty_search_kept_briefly(self):
        """Item 32 fix round 1: Yahoo's search answered q=MSFT with no quotes once (live, while a
        pasted list was checked) and MSFT first a minute later. An answer with no quotes passes
        unchanged but is kept TTL_SEARCH_EMPTY only, so the next try reaches Yahoo; an answer with
        quotes is kept TTL_SEARCH, byte for byte."""
        empty = json.dumps({"count": 0, "quotes": [], "news": []}).encode()
        good = json.dumps({"count": 1, "quotes": [{"symbol": "MSFT", "quoteType": "EQUITY"}], "news": []}).encode()
        k = sapi.reduce_search(empty)
        self.assertIsInstance(k, sapi.Keep)
        self.assertEqual((k.body, k.ttl), (empty, sapi.TTL_SEARCH_EMPTY))
        self.assertLess(sapi.TTL_SEARCH_EMPTY, sapi.TTL_SEARCH)
        self.assertEqual(sapi.reduce_search(good), good)
        with self.assertRaises(ValueError):
            sapi.reduce_search(b"[]")
        self.assertIs(sapi.r_search("q=MSFT", self.NOW).reduce, sapi.reduce_search)
        answers = {"MSFT": [empty, good]}
        base = FakeYahoo()

        def route(url, accept):
            u = urllib.parse.urlparse(url)
            q = dict(urllib.parse.parse_qsl(u.query))
            if u.path == "/v1/finance/search" and q.get("q") in answers:
                lst = answers[q["q"]]
                return sup.Response(200, lst.pop(0) if len(lst) > 1 else lst[0])
            return base(url, accept)
        clock = Clock(1000.0)
        app, _, client, _ = make_app(fake=route, clock=clock, cache=scache.TTLCache(clock=clock))
        status, d, h = call(app, "search", "q=MSFT")
        self.assertEqual((status, d["quotes"], h["X-CD-Cache"]), (200, [], "miss"))
        n = len(client.calls)
        status, d, h = call(app, "search", "q=MSFT")
        self.assertEqual((len(client.calls), h["X-CD-Cache"]), (n, "hit"), "the same moment: from the cache")
        clock.t += sapi.TTL_SEARCH_EMPTY + 1
        status, d, h = call(app, "search", "q=MSFT")
        self.assertEqual((len(client.calls), d["quotes"][0]["symbol"]), (n + 1, "MSFT"), "past TTL_SEARCH_EMPTY: Yahoo again, MSFT found")
        clock.t += sapi.TTL_SEARCH - 5
        status, d, h = call(app, "search", "q=MSFT")
        self.assertEqual((len(client.calls), h["X-CD-Cache"]), (n + 1, "hit"), "an answer with quotes: kept TTL_SEARCH")

    def test_reductions(self):
        app, fake, client, _ = make_app()
        status, d, h = call(app, "summary", "symbol=AAPL&modules=summaryDetail,calendarEvents")
        self.assertEqual(status, 200)
        sd = d["modules"]["summaryDetail"]
        self.assertEqual((sd["beta"], sd["pegRatio"], sd["maxAge"], sd["exDividendDate"]), (1.25, None, 1, 1762732800))
        self.assertEqual(d["modules"]["calendarEvents"]["earnings"]["earningsDate"], [1793000000])
        self.assertEqual(d["symbol"], "AAPL")
        status, d, h = call(app, "insights", "symbol=AAPL")
        self.assertEqual(set(d), {"symbol", "instrumentInfo", "companySnapshot"})
        self.assertEqual(d["instrumentInfo"]["technicalEvents"],
                         {"provider": "Trading Central", "shortTerm": "up", "midTerm": "up", "longTerm": "NONE"})
        self.assertEqual(d["instrumentInfo"]["keyTechnicals"]["stopLoss"], 329.7)
        self.assertEqual(d["instrumentInfo"]["valuation"],
                         {"provider": "Trading Central", "description": "Overvalued", "discount": "8%", "relativeValue": "Premium"})
        self.assertEqual(d["instrumentInfo"]["recommendation"]["rating"], "BUY")
        self.assertNotIn("reports", json.dumps(d))
        status, d, h = call(app, "fred", "id=DGS10")
        self.assertEqual(d, [{"date": "2026-11-10", "value": 4.12}, {"date": "2026-11-11", "value": None},
                             {"date": "2026-11-12", "value": None}, {"date": "2026-11-13", "value": 4.15}])
        self.assertEqual(sapi.parse_fred_csv(b"DATE,X\r\n2020-01-01,1.5\r\n"), [{"date": "2020-01-01", "value": 1.5}])
        status, d, h = call(app, "fred", "id=HTML")                       # an HTML page is not data
        self.assertEqual((status, d["error"]), (502, "upstream_unreachable"))
        self.assertIn("FRED sent a body", d.get("detail", ""))
        # FRED stalls a browser User-Agent until the read times out: its calls send TOOL_UA,
        # every Yahoo call keeps the client's browser UA (ua None)
        agents = [(u, ua) for u, ua in client.agents]
        fred = [ua for u, ua in agents if "fredgraph" in u]
        self.assertTrue(fred and all(ua == sup.TOOL_UA for ua in fred), fred)
        self.assertTrue(sup.TOOL_UA.startswith("Python-urllib/") and "Mozilla" not in sup.TOOL_UA)
        self.assertTrue(all(ua is None for u, ua in agents if "fredgraph" not in u))

    def test_non_json_answer_is_not_cached_as_data(self):
        fake = FakeYahoo()
        fake.chart_body = "<html>Will be right back</html>"
        app, fake, client, _ = make_app(fake)
        status, d, h = call(app, "chart", "symbol=SPY&interval=1d&range=1y")
        self.assertEqual(status, 502)
        fake.chart_body, fake.chart_status = "<html>oops</html>", 503
        app2, _, _, _ = make_app(fake)
        status, d, h = call(app2, "chart", "symbol=SPY&interval=1d&range=1y")
        self.assertEqual((status, d["error"]), (503, "upstream_error"), "a non-JSON error body is replaced by ours")
        # the client prefixes "HTTP <status>": the detail names the source and never repeats the
        # status (the error box read "HTTP 500: HTTP 500." before fix round 3)
        self.assertEqual(d["detail"], "Yahoo answered with an error")
        status, d, h = call(app2, "fred", "id=DOWN")
        self.assertEqual((status, d["error"], d["detail"]), (500, "upstream_error", "FRED answered with an error"))
        self.assertEqual(h["X-CD-Cache"], "miss")
        # a JSON error body from upstream is passed through unchanged (no detail of ours added)
        fake.chart_body, fake.chart_status = {"chart": {"result": None, "error": {"code": "Not Found"}}}, 404
        app3, _, _, _ = make_app(fake)
        status, d, h = call(app3, "chart", "symbol=SPY&interval=1d&range=1y")
        self.assertEqual((status, d), (404, {"chart": {"result": None, "error": {"code": "Not Found"}}}))


class ClockOffsetTests(unittest.TestCase):
    """Item 38 fix round 1: how far this PC's clock is off, from the answers' Date headers. `true` is
    the data source's time; the PC's wall clock is true + `pc_off`; the monotonic one counts from 0."""

    def make(self, pc_off=0.0, true=1795562400.0):
        self.true = true
        self.pc_off = pc_off
        self.start = true
        return sup.ClockOffset(wall=lambda: self.true + self.pc_off, mono=lambda: self.true - self.start)

    def answer(self, o, took=0.2, age=None, kept=0.0):
        """One answer: asked for now, made half way through (or `kept` seconds earlier, by a cache)."""
        sent = o.now()
        made = int(self.true + took / 2 - kept)
        self.true += took
        h = {"date": formatdate(made, usegmt=True)}
        if age is not None:
            h["age"] = str(age)
        o.note(h, sent)

    def test_nothing_known_a_right_clock_and_a_wrong_one(self):
        o = self.make()
        self.assertIsNone(o.seconds())
        for step in (0.0, 0.31, 0.77, 3.4, 8.9):
            self.true += step
            self.answer(o)
            self.assertEqual(o.seconds(), 0.0, "as right as whole seconds tell")
        for off in (-81.47, 81.47, -1.6, 3.0, -86400.0):
            o = self.make(pc_off=off)
            self.answer(o)
            self.assertLess(abs(o.seconds() + off), 1.2, "one answer: within a second")
            for step in (0.13, 0.29, 0.41, 0.63, 0.83, 0.97, 10.1, 10.37):
                self.true += step
                self.answer(o, took=0.15)
            self.assertLess(abs(o.seconds() + off), 0.25, "nine of them: a fraction of one")

    def test_an_answer_a_cache_kept(self):
        o = self.make(pc_off=-81.47)
        for step in (0.13, 0.29, 0.41, 0.63, 0.83, 9.7, 10.2):
            self.true += step
            self.answer(o, age=9, kept=7.9)                # Date is when it was made, Age more than how long ago
        self.assertLess(abs(o.seconds() - (81.47 - 8.2)), 1.2, "only such ones: at least that much")
        self.answer(o, age=0)
        self.assertLess(abs(o.seconds() - 81.47), 0.8, "a fresh one")
        for step in (0.13, 0.29, 0.41, 5.83):
            self.true += step
            self.answer(o, age=2, kept=0.1)
            self.answer(o)
        self.assertLess(abs(o.seconds() - 81.47), 0.3, "an Age that says too much moves nothing")
        self.answer(o, kept=40.0)                          # ... nor one kept without saying so
        self.assertLess(abs(o.seconds() - 81.47), 0.5)
        o = self.make()                                    # the right clock, kept answers only
        self.answer(o, age=9, kept=8.0)
        self.assertEqual(o.seconds(), 0.0)

    def test_a_clock_put_right_meanwhile_and_old_answers(self):
        o = self.make(pc_off=-81.47)
        for step in (0.3, 0.7, 5.1):
            self.true += step
            self.answer(o)
        self.assertLess(abs(o.seconds() - 81.47), 0.6)
        self.pc_off = 0.0                                   # the time service ran
        self.assertLess(abs(o.seconds()), 0.6, "no answer needed")
        self.true += o.KEEP_S + 1
        self.assertIsNone(o.seconds(), "nothing of late")

    def test_headers_that_say_nothing(self):
        o = self.make()
        for h in ({}, {"date": ""}, {"date": "soon"}, {"age": "3"}):
            o.note(h, o.now())
            self.assertIsNone(o.seconds(), h)

    def test_the_app_says_so_on_every_data_answer(self):
        ahead = 100
        base = FakeYahoo()

        def route(url, accept):
            r = base(url, accept)
            r.headers["date"] = formatdate(int(time.time()) + (ahead if "yahoo.test" in url else 5000), usegmt=True)
            return r
        app, _, client, _ = make_app(fake=route)
        self.assertNotIn("X-CD-Clock", call(app, "health")[2])
        self.assertNotIn("X-CD-Clock", call(app, "fred", "id=DGS10")[2], "only Yahoo's clock counts")
        for _ in range(2):                                  # fresh, then from the cache
            h = call(app, "quote", "symbols=AAPL")[2]
            self.assertRegex(h["X-CD-Clock"], r"^\d+\.\d\d$")
            self.assertLess(abs(float(h["X-CD-Clock"]) - 100), 3)
        self.assertNotIn("X-CD-Clock", call(app, "quote", "symbols=$$")[2])
        ahead = 0
        app2, _, _, _ = make_app(fake=route)
        self.assertEqual(call(app2, "chart", "symbol=SPY&interval=1d&range=1y")[2]["X-CD-Clock"], "0.00", "a right clock is said to be right")


class AppTests(unittest.TestCase):
    def test_quote_with_crumb_then_cache_hit(self):
        app, fake, client, lines = make_app()
        status, d, h = call(app, "quote", "symbols=AAPL,SPY,BTC-USD")
        self.assertEqual(status, 200)
        self.assertEqual([q["symbol"] for q in d["quoteResponse"]["result"]], ["AAPL", "SPY", "BTC-USD"])
        self.assertEqual((h["X-CD-Cache"], h["X-CD-Age"]), ("miss", "0"))
        quote_calls = [u for u, _ in client.calls if "/v7/finance/quote" in u]
        self.assertEqual(len(quote_calls), 1)
        self.assertIn("crumb=" + urllib.parse.quote(GOOD_CRUMB, safe=""), quote_calls[0])
        n = len(client.calls)
        status, d, h = call(app, "quote", "symbols=AAPL,SPY,BTC-USD")
        self.assertEqual((status, h["X-CD-Cache"], len(client.calls)), (200, "hit", n))
        self.assertEqual(list(app.cache._entries)[0], "https://yahoo.test/v7/finance/quote?symbols=AAPL,SPY,BTC-USD",
                         "cache key has no crumb")
        self.assertFalse(any(GOOD_CRUMB in line or urllib.parse.quote(GOOD_CRUMB, safe="") in line for line in lines))
        self.assertTrue(any(line.startswith("[upstream] quote") and " miss " in line for line in lines))
        self.assertTrue(app.health()["crumb"])

    def test_401_refreshes_once_and_retries_once(self):
        app, fake, client, lines = make_app()
        call(app, "quote", "symbols=AAPL")
        fake.crumb = fake.crumb_body = "Rotated12345"           # Yahoo invalidates our crumb
        status, d, h = call(app, "quote", "symbols=SPY")
        self.assertEqual(status, 200)
        self.assertEqual(app.crumbs.acquisitions, 2)
        fake.crumb = "NeverValid99"                             # and now refuses even a fresh one
        fake.crumb_body = "Fresh9999999"
        before = len(client.calls)
        status, d, h = call(app, "quote", "symbols=QQQ")
        self.assertEqual((status, d["error"]), (503, "crumb_unavailable"))
        self.assertEqual(len(client.calls) - before, 4, "quote 401, cookie + getcrumb, retry 401")
        self.assertEqual(app.health()["crumbState"], "crumbless")
        before = len(client.calls)
        for route, qs in (("quote", "symbols=IWM"), ("summary", "symbol=AAPL&modules=price"), ("options", "symbol=AAPL")):
            status, d, h = call(app, route, qs)
            self.assertEqual((status, d["error"]), (503, "crumb_unavailable"), route)
        self.assertEqual(len(client.calls), before, "crumbless: answered without contacting Yahoo")
        self.assertTrue(any(line.startswith("[no call]  quote") for line in lines), "the log says nothing was sent")
        self.assertFalse(any(line.startswith("[upstream] options") for line in lines))
        status, d, h = call(app, "chart", "symbol=SPY&interval=1d&range=1y")   # the chart still works
        self.assertEqual(status, 200)
        status, d, h = call(app, "spark", "symbols=SPY,QQQ&range=1d&interval=5m")
        self.assertEqual(status, 200)

    def test_forced_invalid_crumb_gives_503_but_chart_and_spark_work(self):
        app, fake, client, lines = make_app(test_crumb="invalid")
        for route, qs in (("quote", "symbols=AAPL,SPY,BTC-USD"), ("summary", "symbol=AAPL&modules=price")):
            status, d, h = call(app, route, qs)
            self.assertEqual((status, d["error"]), (503, "crumb_unavailable"), route)
        self.assertEqual(app.health()["testMode"], "crumb-invalid")
        self.assertEqual(app.health()["crumbState"], "crumbless")
        self.assertEqual(call(app, "chart", "symbol=SPY&interval=1d&range=1y")[0], 200)
        self.assertEqual(call(app, "spark", "symbols=SPY&range=1d&interval=5m")[0], 200)
        self.assertEqual(call(app, "search", "q=spy")[0], 200)
        self.assertFalse(any(sup.TEST_BAD_CRUMB in u for u, _ in client.calls if "getcrumb" in u))

    def test_invalid_success_does_not_replace_cached_chart_quote_or_spark(self):
        for route, query, invalid in (
                ("chart", "symbol=SPY&interval=1d&range=1y", {"chart": {"result": []}}),
                ("quote", "symbols=SPY", {"finance": {"error": "temporary"}}),
                ("spark", "symbols=SPY", {"SPY": {"close": "invalid"}}),
                ("spark", "symbols=SPY", '{"SPY":{"close":[NaN]}}')):
            with self.subTest(route=route, invalid=invalid):
                clock = Clock(1_700_000_000)
                app, _, client, _ = make_app(clock=clock, cache=scache.TTLCache(clock=clock))
                status, previous, _ = call(app, route, query)
                self.assertEqual(status, 200)
                clock.t += 90
                client.route = lambda url, accept: resp(200, invalid)
                status, body, headers = call(app, route, query)
                self.assertEqual((status, headers["X-CD-Cache"], body), (200, "stale", previous))

    def test_stale_served_when_yahoo_fails(self):
        clock = Clock(1000.0)
        cache = scache.TTLCache(clock=clock)
        app, fake, client, _ = make_app(cache=cache)
        status, d, h = call(app, "chart", "symbol=SPY&interval=1d&range=1y")
        self.assertEqual((status, h["X-CD-Cache"]), (200, "miss"))
        clock.t += 3
        self.assertEqual(call(app, "chart", "symbol=SPY&interval=1d&range=1y")[2]["X-CD-Cache"], "hit")
        clock.t += 120
        fake.down = True
        status, d2, h = call(app, "chart", "symbol=SPY&interval=1d&range=1y")
        self.assertEqual((status, h["X-CD-Cache"], h["X-CD-Age"]), (200, "stale", "123"))
        self.assertEqual(d2, d)
        fake.down = False
        fake.chart_status = 500
        clock.t += 10
        self.assertEqual(call(app, "chart", "symbol=SPY&interval=1d&range=1y")[2]["X-CD-Cache"], "stale")
        fake.chart_status = 200
        clock.t += 10
        self.assertEqual(call(app, "chart", "symbol=SPY&interval=1d&range=1y")[2]["X-CD-Cache"], "miss")
        # no cached copy and no answer: a 502 the client counts as a feed failure
        fake.down = True
        status, d, h = call(app, "chart", "symbol=QQQ&interval=1d&range=1y")
        self.assertEqual((status, d["error"], h["X-CD-Cache"]), (502, "upstream_unreachable", "miss"))

    def test_unknown_route_and_bad_input_are_json(self):
        app, fake, client, _ = make_app()
        self.assertEqual(call(app, "nosuch")[:2], (404, {"error": "unknown_route", "detail": "/api/nosuch"}))
        status, d, h = call(app, "chart", "symbol=bad%20sym&interval=1d&range=1y")
        self.assertEqual((status, d["error"]), (400, "bad_request"))
        self.assertIn("symbol", d["detail"])
        self.assertEqual(client.calls, [], "refused before any upstream call")

    def test_health_fields_edition_and_warm_up(self):
        app, fake, client, _ = make_app(warm_crumb=True)
        h = app.health()
        for k in ("ok", "app", "version", "edition", "http", "crumb", "crumbState", "cacheEntries",
                  "lastUpstreamMs", "upstreamCalls", "testMode"):
            self.assertIn(k, h)
        self.assertEqual((h["ok"], h["version"], h["edition"], h["http"]), (True, srv.VERSION, "owner", "fake"))
        self.assertEqual(h["app"], "ChartDesk", "item 11's launcher tells ChartDesk from other programs by it")
        for _ in range(100):                                  # the warm-up runs in the background
            if app.health()["crumb"]:
                break
            time.sleep(0.01)
        h = app.health()
        self.assertTrue(h["crumb"])
        self.assertNotIn(GOOD_CRUMB, json.dumps(h))
        with tempfile.TemporaryDirectory() as root:
            self.assertEqual(sapi.read_edition(root), "owner")
            with open(os.path.join(root, srv.EDITION_FILE), "w") as f:
                f.write(" Guest\n")
            self.assertEqual(sapi.read_edition(root), "guest")
            with open(os.path.join(root, srv.EDITION_FILE), "w") as f:
                f.write("something else")
            self.assertEqual(sapi.read_edition(root), "owner")


# ==== a stub Yahoo on a real socket, for both upstream clients and the live handler =============

STUB_COOKIE = "A3=stub-session"
# obviously fake credentials: the stub accepts exactly these, nothing real is ever used. Put together
# here, not written out whole: this file is in the guest package, whose privacy scan (item 52,
# tools/build_guest.py) fails on anything shaped like a bot token or a 32-digit key.
STUB_TG_TOKEN = "123456789:" + "FAKE-not-a-real-token-" + "0" * 12
STUB_TG_CHAT = "987654321"
STUB_FRED_KEY = "0123456789abcdef" * 2


class StubUpstream(http.server.BaseHTTPRequestHandler):
    """Stands in for query1.finance.yahoo.com. Records each request on server.hits. Sends its
    own ACAO header, which the proxy must not pass on. Also: /fc sets a cookie on a 404,
    /v1/test/getcrumb needs that cookie (406 for Accept: application/json), /v7/finance/quote
    needs cookie + crumb (else 401), GZIP/SLOW/BOOM in the path give a gzip body, a 2 s delay, 500."""

    @staticmethod
    def success(path):
        payload = {"stub": True, "path": path}
        if path.startswith("/v8/finance/chart/"):
            payload["chart"] = {"result": [{"meta": {"symbol": path.split("?")[0].split("/")[-1]}}]}
        if path.startswith("/v8/finance/spark?"):
            payload = {"SPY": {"symbol": "SPY", "close": [1.0]}}
        return payload

    def do_GET(self):
        self.server.hits.append({"path": self.path,
                                 "headers": {k.lower(): v for k, v in self.headers.items()}})
        u = urllib.parse.urlsplit(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        has_cookie = STUB_COOKIE in (self.headers.get("Cookie") or "")
        extra = {}
        ctype = "application/json"
        if u.path == "/fc":
            status, body = 404, b"<html>404</html>"
            extra["Set-Cookie"] = STUB_COOKIE + "; Path=/"
            ctype = "text/html"
        elif u.path == "/v1/test/getcrumb":
            if (self.headers.get("Accept") or "").startswith("application/json"):
                status, body = 406, b'{"error":"406"}'
            elif not has_cookie:
                status, body = 401, b'{"error":"no cookie"}'
            else:
                status, body, ctype = 200, self.server.crumb.encode(), "text/plain"
        elif u.path == "/v7/finance/quote":
            if has_cookie and q.get("crumb") == self.server.crumb:
                status, body = 200, json.dumps({"quoteResponse": {"result": [
                    {"symbol": s} for s in q["symbols"].split(",")], "error": None}}).encode()
            else:
                status, body = 401, b'{"finance":{"result":null,"error":{"code":"Unauthorized"}}}'
        elif u.path.startswith("/bot") and u.path.endswith("/getMe"):       # Telegram (item 10 key test)
            if u.path[len("/bot"):-len("/getMe")] == STUB_TG_TOKEN:
                status, body = 200, b'{"ok":true,"result":{"id":1,"is_bot":true,"username":"stub_bot"}}'
            else:
                status, body = 401, b'{"ok":false,"error_code":401,"description":"Unauthorized"}'
        elif u.path.startswith("/bot") and u.path.endswith("/sendMessage"):  # Telegram (item 52 delivery)
            if u.path[len("/bot"):-len("/sendMessage")] == STUB_TG_TOKEN and q.get("chat_id") == STUB_TG_CHAT:
                status, body = 200, b'{"ok":true,"result":{"message_id":7}}'
            else:
                status, body = 400, b'{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}'
        elif u.path == "/redirect":
            status, body = 302, b""
            extra["Location"] = "/graph/fredgraph.csv?id=DGS10"
        elif u.path == "/graph/fredgraph.csv":
            status, body = 200, b"DATE,DGS10\n2026-11-13,4.00\n"
        elif u.path == "/fred/series/observations":                         # FRED API (item 10 key test)
            if q.get("api_key") == STUB_FRED_KEY:
                status, body = 200, b'{"observations":[{"date":"2026-11-13","value":"4.15"}]}'
            else:
                status, body = 400, (b'{"error_code":400,"error_message":"Bad Request.  The value for '
                                     b'variable api_key is not registered."}')
        elif "NOSUCH" in self.path:
            status, body = 404, b'{"chart":{"result":null,"error":{"code":"Not Found"}}}'
        elif "BOOM" in self.path:
            status, body = 500, b'{"error":"boom"}'
        else:
            if "SLOW" in self.path:
                time.sleep(2)
            status, body = 200, json.dumps(self.success(self.path)).encode("utf-8")
            if "GZIP" in self.path:
                body = gzip.compress(body)
                extra["Content-Encoding"] = "gzip"
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        for k, v in extra.items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass


class QuietTCPServer(socketserver.ThreadingTCPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):   # the SLOW case's client gave up
            super().handle_error(request, client_address)


def start_stub():
    stub = QuietTCPServer(("127.0.0.1", 0), StubUpstream)
    stub.hits = []
    stub.crumb = "StubCrumb12"
    threading.Thread(target=stub.serve_forever, daemon=True).start()
    return stub, f"http://127.0.0.1:{stub.server_address[1]}/"


# Item 10: every server a test starts gets its own scratch data folder (never the real userdata/).
SCRATCH = tempfile.mkdtemp(prefix="chartdesk-test-")
atexit.register(shutil.rmtree, SCRATCH, True)


def scratch_dir():
    return tempfile.mkdtemp(dir=SCRATCH)


def start_app_server(root, stub_base, userdata=None, **kw):
    httpd = srv.build(port=0, root=root, http_kind=HTTP_KIND, yahoo_base=stub_base,
                      cookie_url=stub_base + "fc", fred_base=stub_base, warm_crumb=False,
                      userdata=userdata or scratch_dir(), telegram_base=stub_base,
                      fred_api_base=stub_base, **kw)
    token_helper.register(httpd.server_address[1], httpd.app.store.dir)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class UpstreamClients(unittest.TestCase):
    """Both clients against the stub: cookie jar (cookie set on a 404 comes back), gzip, HTTP
    errors as answers, no answer as UpstreamError."""

    @classmethod
    def setUpClass(cls):
        cls.stub, cls.base = start_stub()

    @classmethod
    def tearDownClass(cls):
        cls.stub.shutdown()
        cls.stub.server_close()

    def clients(self):
        out = [sup.UrllibClient(timeout=0.5)]
        if HAVE_REQUESTS:
            out.append(sup.RequestsClient(timeout=0.5))
        return out

    def test_keyed_series_stays_at_configured_endpoint(self):
        for client in self.clients():
            with self.subTest(client=client.name):
                url = self.base + "redirect?series_id=DGS10&api_key=" + STUB_FRED_KEY
                self.assertNotIn(STUB_FRED_KEY, sup.scrub(url))
                start = len(self.stub.hits)
                self.assertEqual(client.get(url).status, 302)
                self.assertEqual(len(self.stub.hits), start + 1)
                self.assertEqual(client.get(self.base + "redirect").status, 200)

    def test_cookie_gzip_errors_and_timeouts(self):
        for client in self.clients():
            with self.subTest(client=client.name):
                r = client.get(self.base + "fc", accept="text/html,*/*")
                self.assertEqual(r.status, 404)
                self.assertEqual(client.cookie_count(), 1)
                r = client.get(self.base + "v1/test/getcrumb", accept="*/*")
                self.assertEqual((r.status, r.body), (200, b"StubCrumb12"), "cookie from the 404 was sent")
                self.assertEqual(client.get(self.base + "v1/test/getcrumb").status, 406)
                r = client.get(self.base + "v8/finance/chart/GZIP")
                self.assertEqual(json.loads(r.body)["path"], "/v8/finance/chart/GZIP")
                self.assertEqual(client.get(self.base + "v8/finance/chart/BOOM").status, 500)
                self.assertEqual(client.get(self.base + "v8/finance/chart/NOSUCH").status, 404)
                self.assertEqual(self.stub.hits[-1]["headers"].get("user-agent"), srv.UA)
                client.get(self.base + "graph/fredgraph.csv?id=DGS10", accept="text/csv,*/*",
                           ua=sup.TOOL_UA)                       # a per-call agent (FRED)
                self.assertEqual(self.stub.hits[-1]["headers"].get("user-agent"), sup.TOOL_UA)
                client.get(self.base + "v8/finance/chart/AFTER")  # ... and only for that call
                self.assertEqual(self.stub.hits[-1]["headers"].get("user-agent"), srv.UA)
                with self.assertRaises(sup.UpstreamError):
                    client.get(self.base + "v8/finance/chart/SLOW")
                with socket.socket() as s:                       # a port nobody listens on
                    s.bind(("127.0.0.1", 0))
                    dead = s.getsockname()[1]
                with self.assertRaises(sup.UpstreamError):
                    client.get(f"http://127.0.0.1:{dead}/x")

    @unittest.skipUnless(HAVE_REQUESTS, "only requests keeps connections")
    def test_a_dropped_idle_connection_is_asked_once_more(self):
        # item 25: the connection of an earlier answer is dead when the next request is sent on it
        class Dropper(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                self.server.hits.append(self.path)
                self.n = getattr(self, "n", 0) + 1
                if "never" in self.path or (self.n > 1 and "dies" in self.path):
                    self.close_connection = True          # gone without a word
                    return
                body = b"ok"
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, fmt, *args):
                pass

        stub = QuietTCPServer(("127.0.0.1", 0), Dropper)
        stub.hits = []
        threading.Thread(target=stub.serve_forever, daemon=True).start()
        try:
            base = f"http://127.0.0.1:{stub.server_address[1]}/"
            client = sup.RequestsClient(timeout=2)
            self.assertEqual(client.get(base + "first").body, b"ok")
            self.assertEqual(client.get(base + "dies").body, b"ok", "asked again on a fresh connection")
            self.assertEqual(stub.hits, ["/first", "/dies", "/dies"])
            stub.hits.clear()
            with self.assertRaises(sup.UpstreamError) as cm:
                client.get(base + "never")
            self.assertIn("ConnectionError", str(cm.exception))
            self.assertEqual(stub.hits, ["/never", "/never"], "once more, not for ever")
        finally:
            stub.shutdown()
            stub.server_close()

    def test_make_client(self):
        self.assertEqual(sup.make_client("urllib").name, "urllib")
        self.assertEqual(sup.make_client("auto").name, "requests" if HAVE_REQUESTS else "urllib")
        with self.assertRaises(ValueError):
            sup.make_client("curl")


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class LiveHandler(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stub, base = start_stub()
        cls.httpd = start_app_server(ROOT, base)
        cls.port = cls.httpd.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.stub.shutdown()
        cls.stub.server_close()

    def req(self, method, path, host=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        h = {"Host": host or f"127.0.0.1:{self.port}", **(headers or {})}
        c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        for k, v in h.items():
            c.putheader(k, v)
        c.endheaders()
        r = c.getresponse()
        body = r.read()
        c.close()
        return r, body

    def test_app_served_with_csp_and_no_acao(self):
        r, body = self.req("GET", "/")
        self.assertEqual(r.status, 200)
        self.assertIn(b'type="module"', body)
        self.assertIn("script-src 'self'", r.getheader("Content-Security-Policy"))
        # item 26: the page may reach itself and Coinbase's public WebSocket feed, nothing else
        connect = [d.strip() for d in r.getheader("Content-Security-Policy").split(";") if d.strip().startswith("connect-src")]
        self.assertEqual(connect, ["connect-src 'self' wss://ws-feed.exchange.coinbase.com"])
        self.assertEqual(r.getheader("X-Content-Type-Options"), "nosniff")
        self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
        self.assertEqual(r.version, 11)                                  # HTTP/1.1 to the browser

    def test_bad_host_403_everywhere(self):
        hits = len(self.stub.hits)
        for path in ("/", "/js/main.js", "/yahoo/v8/finance/chart/SPY", "/api/health",
                     "/api/chart?symbol=SPY&interval=1d&range=1y"):
            r, _ = self.req("GET", path, host="evil.test")
            self.assertEqual(r.status, 403, path)
        r, _ = self.req("GET", "/", host="127.0.0.1:8086" if self.port != 8086 else "127.0.0.1:1")
        self.assertEqual(r.status, 403)
        r, _ = self.req("POST", "/", host="evil.test")
        self.assertEqual(r.status, 403)
        self.assertEqual(len(self.stub.hits), hits)          # never reached the upstream

    def test_localhost_redirect_uses_bound_port(self):
        r, _ = self.req("GET", "/tests/indicators.html?a=1&b=2", host=f"localhost:{self.port}")
        self.assertEqual(r.status, 301)
        self.assertEqual(r.getheader("Location"),
                         f"http://127.0.0.1:{self.port}/tests/indicators.html?a=1&b=2")
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        r, body = self.req("GET", "/?x=1", host=f"localhost:{self.port}",
                           headers={"Sec-Fetch-Dest": "document"})
        self.assertEqual(r.status, 200)
        self.assertEqual(r.getheader("Referrer-Policy"), "origin")
        self.assertIn(b"location.replace", body)

    def test_yahoo_guards_refuse_before_upstream(self):
        hits = len(self.stub.hits)
        r, _ = self.req("GET", "/yahoo/v1/test/getcrumb")
        self.assertEqual(r.status, 403)
        r, _ = self.req("GET", "/yahoo/v8/finance/chart/../../../etc")
        self.assertEqual(r.status, 403)
        r, _ = self.req("GET", "/yahoo/v8/finance/chart/SPY", headers={"Origin": "https://evil.test"})
        self.assertEqual(r.status, 403)
        self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
        r, _ = self.req("GET", "/yahoo/v8/finance/chart/SPY", headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(r.status, 403)
        for m in ("POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"):
            r, _ = self.req(m, "/yahoo/v8/finance/chart/SPY")
            self.assertEqual(r.status, 405, m)
            self.assertEqual(r.getheader("Allow"), "GET", m)   # HEAD is refused here too
            self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
        self.assertEqual(len(self.stub.hits), hits)          # none of these reached the upstream

    def test_static_405_allows_get_and_head(self):
        for m in ("POST", "PUT", "DELETE", "OPTIONS"):
            r, _ = self.req(m, "/index.html")
            self.assertEqual(r.status, 405, m)
            self.assertEqual(r.getheader("Allow"), "GET, HEAD", m)
        r, _ = self.req("HEAD", "/index.html")
        self.assertEqual(r.status, 200)

    def test_allowed_yahoo_get_is_forwarded(self):
        """The app's fallback data source: an allowed same-origin (or curl) GET reaches the
        upstream with the same path and query, and comes back without ACAO."""
        me = f"http://127.0.0.1:{self.port}"
        spy = "v8/finance/chart/SPY?range=5d&interval=1d"
        cases = [
            (spy, {"Sec-Fetch-Site": "same-origin", "Sec-Fetch-Mode": "cors"}),  # the app's fetch
            (spy, {}),                                                           # curl
            (spy, {"Sec-Fetch-Site": "none"}),                                   # typed in the URL bar
            (spy, {"Sec-Fetch-Site": "same-origin", "Origin": me}),
            ("v8/finance/chart/%5EGSPC?range=5d&interval=1d", {"Sec-Fetch-Site": "same-origin"}),
            ("v8/finance/chart/M%26M.NS?range=5d&interval=1d", {"Sec-Fetch-Site": "same-origin"}),
            ("v8/finance/chart/GC%3DF?range=1d&interval=5m", {}),
            ("v8/finance/spark?symbols=SPY,%5EGSPC&range=1d&interval=5m", {}),
            ("v1/finance/search?q=m%26m&quotesCount=8&newsCount=0", {}),
        ]
        for rest, headers in cases:
            label = f"{rest} {headers}"
            before = len(self.stub.hits)
            r, body = self.req("GET", "/yahoo/" + rest, headers={**headers, "Cookie": "cd=1"})
            self.assertEqual(r.status, 200, label)
            self.assertEqual(r.getheader("Content-Type"), "application/json; charset=utf-8", label)
            self.assertEqual(r.getheader("Cache-Control"), "no-store", label)
            self.assertIsNone(r.getheader("Access-Control-Allow-Origin"), label)
            self.assertEqual(len(self.stub.hits), before + 1, label)        # exactly one upstream call
            hit = self.stub.hits[-1]
            self.assertEqual(hit["path"], "/" + rest, label)                # path and query unchanged
            self.assertEqual(json.loads(body), StubUpstream.success("/" + rest), label)
            for h in ("cookie", "origin", "sec-fetch-site", "referer"):     # browser headers stay here
                self.assertNotIn(h, hit["headers"], label)
            self.assertEqual(hit["headers"].get("user-agent"), srv.UA, label)
        # the upstream's own status reaches the client (the app treats a 404 as an answer)
        r, body = self.req("GET", "/yahoo/v8/finance/chart/NOSUCH?range=5d&interval=1d")
        self.assertEqual(r.status, 404)
        self.assertIn(b"Not Found", body)
        self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))

    def test_private_paths_404(self):
        for path in ("/.git/config", "/userdata/userdata.json", "/__pycache__/", "/%2Egit/HEAD",
                     "/GIT~1/config", "/GIT~1/HEAD", "/.git./config", "/__pycache__./",
                     "/__PYCA~1/", "/__pycache__::$INDEX_ALLOCATION/",
                     "/js::$INDEX_ALLOCATION/main.js", "/index.html::$DATA"):
            r, _ = self.req("GET", path)
            self.assertEqual(r.status, 404, path)
        r, body = self.req("GET", "/js/main.js")
        self.assertEqual(r.status, 200)
        self.assertIn(b"import", body)

    def test_userdata_aliases_404_on_scratch_root(self):
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, "userdata"))
            with open(os.path.join(root, "userdata", "keys.json"), "w") as f:
                f.write('{"secret":"scratch-only"}')
            with open(os.path.join(root, "index.html"), "w") as f:
                f.write("<!doctype html>ok")
            httpd = start_app_server(root, "http://127.0.0.1:9/")
            port = httpd.server_address[1]
            try:
                for path, want in (("/", 200), ("/userdata/keys.json", 404),
                                   ("/userdata./keys.json", 404), ("/USERDATA./keys.json", 404),
                                   ("/userdata::$INDEX_ALLOCATION/keys.json", 404),
                                   ("/USERDA~1/keys.json", 404), ("/userdata%20/keys.json", 404),
                                   ("/userdata/", 404), ("/userdata", 404)):
                    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    c.request("GET", path, headers={"Host": f"127.0.0.1:{port}"})
                    r = c.getresponse()
                    body = r.read()
                    c.close()
                    self.assertEqual(r.status, want, path)
                    self.assertNotIn(b"scratch-only", body, path)
            finally:
                httpd.shutdown()
                httpd.server_close()

    # ---- item 8 over real sockets ----

    def test_api_chart_cache_headers_and_guards(self):
        path = "/api/chart?symbol=LIVE1&interval=1d&range=5d"
        before = len(self.stub.hits)
        r, body = self.req("GET", path, headers={"Sec-Fetch-Site": "same-origin"})
        self.assertEqual(r.status, 200)
        self.assertEqual((r.getheader("X-CD-Cache"), r.getheader("X-CD-Age")), ("miss", "0"))
        self.assertEqual(r.getheader("Content-Type"), "application/json; charset=utf-8")
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        self.assertIsNone(r.getheader("Access-Control-Allow-Origin"))
        self.assertEqual(json.loads(body)["path"],
                         "/v8/finance/chart/LIVE1?range=5d&interval=1d&includePrePost=false&events=div%2Csplit")
        r, body2 = self.req("GET", path)
        self.assertEqual((r.status, r.getheader("X-CD-Cache"), body2), (200, "hit", body))
        self.assertEqual(len(self.stub.hits), before + 1)
        for headers in ({"Origin": "https://evil.test"}, {"Sec-Fetch-Site": "cross-site"}):
            r, b = self.req("GET", "/api/chart?symbol=LIVE2&interval=1d&range=5d", headers=headers)
            self.assertEqual(r.status, 403, headers)
            r, b = self.req("GET", "/api/health", headers=headers)
            self.assertEqual(r.status, 403, headers)
        for m in ("HEAD", "POST", "PUT", "DELETE", "OPTIONS"):
            r, b = self.req(m, "/api/chart?symbol=LIVE2&interval=1d&range=5d")
            self.assertEqual((r.status, r.getheader("Allow")), (405, "GET"), m)
        self.assertEqual(len(self.stub.hits), before + 1, "refusals never reach the upstream")
        r, b = self.req("GET", "/api/nosuch")
        self.assertEqual((r.status, json.loads(b)["error"]), (404, "unknown_route"))
        r, b = self.req("GET", "/api/../index.html")
        self.assertEqual(r.status, 404)
        r, b = self.req("GET", "/api/chart?symbol=M%26M.NS&interval=1d&range=5d")
        self.assertEqual(r.status, 200)
        self.assertIn("/v8/finance/chart/M%26M.NS?", json.loads(b)["path"])
        r, b = self.req("GET", "/api/chart?symbol=bad%20sym&interval=1d&range=5d")
        self.assertEqual((r.status, json.loads(b)["error"]), (400, "bad_request"))
        r, b = self.req("GET", "/api/chart?symbol=GZIPSYM&interval=1d&range=5d")
        self.assertEqual((r.status, json.loads(b)["stub"]), (200, True), "gzip decoded upstream side")
        r, b = self.req("GET", "/api/chart?symbol=BOOM&interval=1d&range=5d")
        self.assertEqual(r.status, 500)

    def test_keep_alive_every_response_has_content_length(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            c.request("GET", "/js/main.js")
            r = c.getresponse()
            r.read()
            lm = r.getheader("Last-Modified")
            seq = [("GET", "/", {}, 200), ("GET", "/js/main.js", {"If-Modified-Since": lm}, 304),
                   ("HEAD", "/index.html", {}, 200), ("GET", "/nope.js", {}, 404),
                   ("GET", "/tests", {}, 404), ("GET", "/tests/", {}, 404),  # audit fix: static allowlist ("GET", "/js/", {}, 404),
                   ("GET", "/.git/config", {}, 404), ("POST", "/index.html", {}, 405),
                   ("GET", "/api/health", {}, 200), ("GET", "/api/nosuch", {}, 404),
                   ("GET", "/api/chart?symbol=a%20b&interval=1d&range=1y", {}, 400),
                   ("HEAD", "/api/health", {}, 405),
                   ("GET", "/yahoo/v8/finance/chart/KA?range=5d&interval=1d", {}, 200),
                   ("GET", "/yahoo/v1/test/getcrumb", {}, 403),
                   ("GET", "/index.html", {}, 200)]
            sock = None
            for method, path, headers, want in seq:
                c.request(method, path, headers=headers)
                r = c.getresponse()
                body = r.read()
                self.assertEqual(r.status, want, path)
                self.assertIsNotNone(r.getheader("Content-Length"), f"{method} {path}")
                if want != 304 and method != "HEAD":
                    self.assertEqual(int(r.getheader("Content-Length")), len(body), path)
                self.assertFalse(r.will_close, f"{method} {path} kept the connection open")
                sock = sock or c.sock
                self.assertIs(c.sock, sock, f"{method} {path}: same connection")
        finally:
            c.close()
        # the refusals that close the connection still say how long their body is
        for host, want in (("evil.test", 403), (f"localhost:{self.port}", 301)):
            r, body = self.req("GET", "/", host=host)
            self.assertEqual(r.status, want)
            self.assertEqual(int(r.getheader("Content-Length")), len(body))
        r, body = self.req("GET", "/", host=f"localhost:{self.port}", headers={"Sec-Fetch-Dest": "document"})
        self.assertEqual(int(r.getheader("Content-Length")), len(body))

    def test_many_parallel_keep_alive_clients_never_stall(self):
        paths = ["/", "/js/main.js", "/js/api.js", "/js/chart.js", "/css/app.css", "/js/state.js",
                 "/vendor/lightweight-charts-5.3.0.standalone.production.js", "/api/health"]   # item 41: the library index.html loads
        errors = []

        def client():
            try:
                c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                for p in paths * 3:
                    c.request("GET", p)
                    r = c.getresponse()
                    r.read()
                    if r.status != 200:
                        errors.append((p, r.status))
                c.close()
            except Exception as e:  # noqa: BLE001
                errors.append(repr(e))
        t0 = time.perf_counter()
        threads = [threading.Thread(target=client) for _ in range(24)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(20)
        self.assertEqual(errors, [])
        self.assertFalse(any(t.is_alive() for t in threads), "a client stalled")
        self.assertLess(time.perf_counter() - t0, 15)


def get_json(port, path):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    c.request("GET", path, headers={"Host": f"127.0.0.1:{port}"})
    r = c.getresponse()
    b = r.read()
    c.close()
    return r.status, json.loads(b), r


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class LiveCrumb(unittest.TestCase):
    """Real cookie jar and crumb over sockets (its own stub and server, so the session cookie
    never leaks into LiveHandler's passthrough checks)."""

    def test_quote_crumb_end_to_end_with_the_real_client(self):
        stub, base = start_stub()
        httpd = start_app_server(ROOT, base)
        port = httpd.server_address[1]
        try:
            status, d, r = get_json(port, "/api/quote?symbols=AAPL,SPY,BTC-USD")
            self.assertEqual(status, 200, d)
            self.assertEqual([q["symbol"] for q in d["quoteResponse"]["result"]], ["AAPL", "SPY", "BTC-USD"])
            paths = [h["path"] for h in stub.hits]
            self.assertEqual(paths[:2], ["/fc", "/v1/test/getcrumb"], "cookie first, then the crumb")
            self.assertEqual(stub.hits[1]["headers"].get("accept"), "*/*")
            self.assertIn(STUB_COOKIE, stub.hits[2]["headers"].get("cookie", ""), "the 404's cookie came back")
            status, h, r = get_json(port, "/api/health")
            self.assertTrue(h["crumb"])
            self.assertEqual(h["http"], httpd.app.client.name)
            self.assertNotIn("StubCrumb12", json.dumps(h))
            t0 = time.perf_counter()
            status, d, r = get_json(port, "/api/quote?symbols=AAPL,SPY,BTC-USD")
            self.assertEqual(r.getheader("X-CD-Cache"), "hit")
            self.assertLess(time.perf_counter() - t0, 0.5)
            self.assertEqual(len(stub.hits), 3)
            stub.crumb = "Rotated9999"                     # Yahoo rotates the crumb: 401, refresh, retry
            status, d, r = get_json(port, "/api/quote?symbols=QQQ")
            self.assertEqual(status, 200)
            self.assertEqual([h["path"].split("?")[0] for h in stub.hits[3:]],
                             ["/v7/finance/quote", "/fc", "/v1/test/getcrumb", "/v7/finance/quote"])
        finally:
            httpd.shutdown()
            httpd.server_close()
            stub.shutdown()
            stub.server_close()


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class LiveForcedInvalidCrumb(unittest.TestCase):
    """The acceptance case over sockets: CHARTDESK_TEST_CRUMB=invalid -> crumb routes 503,
    chart, spark and search still 200."""

    def test_crumb_routes_503_others_fine(self):
        stub, base = start_stub()
        httpd = start_app_server(ROOT, base, test_crumb="invalid")
        port = httpd.server_address[1]
        try:
            def get(path):
                return get_json(port, path)[:2]
            self.assertEqual(get("/api/quote?symbols=AAPL,SPY"), (503, {"error": "crumb_unavailable",
                                                                       "detail": "Yahoo refused a fresh crumb"}))
            quote_hits = [h for h in stub.hits if h["path"].startswith("/v7/finance/quote")]
            self.assertEqual(len(quote_hits), 2, "one try, one retry after refreshing")
            self.assertTrue(all("crumb=" + sup.TEST_BAD_CRUMB in h["path"] for h in quote_hits))
            self.assertEqual(get("/api/summary?symbol=AAPL&modules=price")[0], 503)
            self.assertEqual(get("/api/options?symbol=AAPL")[0], 503)
            self.assertEqual(get("/api/chart?symbol=SPY&interval=1d&range=1y")[0], 200)
            self.assertEqual(get("/api/spark?symbols=SPY,QQQ&range=1d&interval=5m")[0], 200)
            self.assertEqual(get("/api/search?q=spy")[0], 200)
            status, h = get("/api/health")
            self.assertEqual((h["crumb"], h["crumbState"], h["testMode"]), (False, "crumbless", "crumb-invalid"))
        finally:
            httpd.shutdown()
            httpd.server_close()
            stub.shutdown()
            stub.server_close()


# ==== item 10: user data on disk, backups, the key store (item 52's first two bullets) =========

from server import storage as sst     # noqa: E402
from server import keys as skeys      # noqa: E402


def doc2(**kw):
    d = {"schema": 2, "updatedAt": "2026-11-14T12:00:00Z", "watchlists": [
        {"id": "w1", "name": "Main", "sections": [{"id": "s1", "name": "", "symbols": ["SPY"]}]}]}
    d.update(kw)
    return json.dumps(d).encode("utf-8")


class DayClock:
    """time.time stand-in that can jump whole days (backup names use the local date)."""

    def __init__(self):
        self.t = time.mktime((2026, 11, 14, 12, 0, 0, 0, 0, -1))

    def __call__(self):
        return self.t

    def days(self, n):
        self.t += n * 86400


class UserDataStoreTests(unittest.TestCase):
    def setUp(self):
        self.dir = scratch_dir()
        self.clock = DayClock()
        self.st = sst.UserDataStore(self.dir, clock=self.clock)

    def backups(self):
        p = os.path.join(self.dir, "backups")
        return sorted(os.listdir(p)) if os.path.isdir(p) else []

    def test_missing_file_reads_as_none_and_nothing_is_created(self):
        data, tag, rec = self.st.read()
        self.assertEqual((data, tag, rec), (None, "none", None))
        self.assertEqual(os.listdir(self.dir), [], "reading never creates files")

    def test_if_match_is_required_and_a_stale_tab_gets_412_with_the_current_copy(self):
        with self.assertRaises(sst.StoreError) as c:
            self.st.write(doc2(), None)
        self.assertEqual(c.exception.status, 428)
        r1 = self.st.write(doc2(view={"symbol": "AAPL"}), "none")
        self.assertTrue(r1["ok"])
        self.assertEqual(self.st.read()[1], r1["etag"])
        with self.assertRaises(sst.StoreError) as c:               # a tab that still thinks there is no file
            self.st.write(doc2(view={"symbol": "MSFT"}), "none")
        e = c.exception
        self.assertEqual((e.status, e.code, e.extra["etag"]), (412, "conflict", r1["etag"]))
        self.assertEqual(e.extra["doc"]["view"]["symbol"], "AAPL")
        r2 = self.st.write(doc2(view={"symbol": "MSFT"}), r1["etag"])
        self.assertNotEqual(r2["etag"], r1["etag"])
        self.assertEqual(json.loads(self.st.read()[0])["view"]["symbol"], "MSFT")

    def test_validation(self):
        bad = [(b"not json", "not valid JSON"), (b"[1,2]", "JSON object"), (b"\xff\xfe", "UTF-8"),
               (json.dumps({"watchlists": []}).encode(), "schema must be 2"),
               (json.dumps({"schema": 3}).encode(), "schema must be 2"),
               (json.dumps({"schema": True}).encode(), "schema must be 2"),
               (doc2(keys={"telegram": {"token": "x"}}), "key store"),
               (doc2(settings=[]), "settings"), (doc2(drawings={"AAPL": {}}), "drawings"),
               (doc2(watchlists=[{"sections": {}}]), "watchlist"), (doc2(alerts={}), "alerts")]
        for body, why in bad:
            with self.assertRaises(sst.StoreError, msg=why) as c:
                self.st.write(body, "none")
            self.assertEqual(c.exception.status, 400, why)
            self.assertIn(why, c.exception.detail)
        self.assertFalse(os.path.exists(os.path.join(self.dir, "userdata.json")))
        r = self.st.write(doc2(futureSection={"x": 1}, drawings={"AAPL": []}), "none")   # unknown sections kept
        self.assertEqual(json.loads(self.st.read()[0])["futureSection"], {"x": 1})
        self.assertTrue(r["ok"])

    def test_one_dated_copy_per_day_keeping_30(self):
        tag = self.st.write(doc2(n=0), "none")["etag"]
        self.assertEqual(self.backups(), [], "the first write has nothing to keep")
        tag = self.st.write(doc2(n=1), tag)["etag"]
        tag = self.st.write(doc2(n=2), tag)["etag"]
        self.assertEqual(self.backups(), ["userdata-2026-11-14.json"], "one per day")
        with open(os.path.join(self.dir, "backups", "userdata-2026-11-14.json"), "rb") as f:
            self.assertEqual(json.loads(f.read())["n"], 0, "the state as the day began")
        for i in range(35):
            self.clock.days(1)
            tag = self.st.write(doc2(n=100 + i), tag)["etag"]
        days = self.backups()
        self.assertEqual(len(days), 30)
        self.assertEqual(days[-1], time.strftime("userdata-%Y-%m-%d.json", time.localtime(self.clock())))
        self.assertNotIn("userdata-2026-11-14.json", days, "the oldest are removed")
        self.assertFalse([n for n in os.listdir(self.dir) if sst.TMP_MARK in n], "no temp file left behind")

    def test_event_backups_are_numbered_and_deduplicated(self):
        tag = self.st.write(doc2(n=1), "none")["etag"]
        r = self.st.write(doc2(n=2), tag, "before-import")
        self.assertEqual(r["backup"], "before-import-2026-11-14-1.json")
        r = self.st.write(doc2(n=3), r["etag"], "before-reset")
        self.assertEqual(r["backup"], "before-reset-2026-11-14-1.json")
        with open(os.path.join(self.dir, "backups", r["backup"]), "rb") as f:
            self.assertEqual(json.loads(f.read())["n"], 2, "the version that was replaced")
        r = self.st.write(doc2(n=4), r["etag"], "conflict")
        self.assertEqual(r["backup"], "conflict-2026-11-14-1.json")
        with self.assertRaises(sst.StoreError):
            self.st.write(doc2(n=5), r["etag"], "whatever")
        b1 = self.st.save_backup("browser", doc2(n=10))
        b2 = self.st.save_backup("browser", doc2(n=11))
        b3 = self.st.save_backup("browser", doc2(n=11))       # the same again: not stored twice
        self.assertEqual((b1["name"], b2["name"], b3["name"]),
                         ("browser-2026-11-14-1.json", "browser-2026-11-14-2.json", "browser-2026-11-14-2.json"))
        # fix round 2: the browser stores the server's version of a conflict before its PUT
        c1 = self.st.save_backup("conflict", doc2(n=12))
        self.assertEqual(c1["name"], "conflict-2026-11-14-2.json", "numbered after the PUT's conflict copy")
        with open(os.path.join(self.dir, "backups", c1["name"]), "rb") as f:
            self.assertEqual(json.loads(f.read())["n"], 12)
        for kind, body in (("before-reset", doc2()), ("before-import", doc2()), ("unreadable", doc2()),
                           ("conflict", doc2(keys={"a": {}})), ("browser", doc2(keys={"a": {}})), ("browser", b"[]")):
            with self.assertRaises(sst.StoreError):
                self.st.save_backup(kind, body)
        info = self.st.info()
        self.assertTrue(info["exists"])
        self.assertEqual(info["file"], os.path.join(self.st.dir, "userdata.json"))
        self.assertEqual(info["backupCount"], len(self.backups()))

    def test_an_unreadable_file_is_set_aside_never_deleted(self):
        path = os.path.join(self.dir, "userdata.json")
        with open(path, "wb") as f:
            f.write(b'{"schema": 2, "watchlists": [ truncated')
        data, tag, rec = self.st.read()
        self.assertEqual((data, tag, rec), (None, "none", "unreadable-2026-11-14-1.json"))
        with open(os.path.join(self.dir, "backups", rec), "rb") as f:
            self.assertIn(b"truncated", f.read())
        self.assertFalse(os.path.exists(path))
        self.assertTrue(self.st.write(doc2(), "none")["ok"])

    def test_concurrent_writers_with_the_same_version_exactly_one_wins(self):
        tag = self.st.write(doc2(n=0), "none")["etag"]
        results = []

        def put(i):
            try:
                results.append(self.st.write(doc2(n=i), tag)["ok"])
            except sst.StoreError as e:
                results.append(e.status)
        ts = [threading.Thread(target=put, args=(i,)) for i in range(1, 9)]
        for t in ts:
            t.start()
        for t in ts:
            t.join(10)
        self.assertEqual(sorted(results, key=str), sorted([True] + [412] * 7, key=str))
        json.loads(self.st.read()[0])

    def test_stale_temp_files_are_cleaned_only_when_old(self):
        old = os.path.join(self.dir, "userdata.json.tmp-1-2")
        new = os.path.join(self.dir, "userdata.json.tmp-3-4")
        for p in (old, new):
            with open(p, "wb") as f:
                f.write(b"partial")
        os.utime(old, (time.time() - 7200, time.time() - 7200))
        sst.UserDataStore(self.dir)
        self.assertEqual((os.path.exists(old), os.path.exists(new)), (False, True))

    def test_stale_temp_files_in_backups_are_cleaned_too(self):
        bdir = os.path.join(self.dir, "backups")
        os.makedirs(bdir)
        old = os.path.join(bdir, "userdata-2026-11-14.json.tmp-1-2")      # a backup write a kill cut short
        new = os.path.join(bdir, "conflict-2026-11-14-1.json.tmp-3-4")
        for p in (old, new):
            with open(p, "wb") as f:
                f.write(b"partial")
        os.utime(old, (time.time() - 7200, time.time() - 7200))
        sst.UserDataStore(self.dir)
        self.assertEqual((os.path.exists(old), os.path.exists(new)), (False, True))

    def _helper(self, code):
        """A second Python process on the same data folder (item 31's script, another server)."""
        return subprocess.Popen([sys.executable, "-c", code, ROOT, self.dir], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def test_a_change_waits_while_another_process_holds_the_folder_lock(self):
        tag = self.st.write(doc2(n=0), "none")["etag"]
        p = self._helper("import sys, time\nsys.path.insert(0, sys.argv[1])\nfrom server import storage as s\n"
                         "with s.FolderLock(sys.argv[2]):\n    print('locked', flush=True)\n    time.sleep(1.0)\n")
        try:
            self.assertEqual(p.stdout.readline().strip(), "locked", p.stderr.read() if p.poll() is not None else "")
            t0 = time.monotonic()
            r = self.st.write(doc2(n=1), tag)
            waited = time.monotonic() - t0
            self.assertTrue(r["ok"])
            self.assertGreater(waited, 0.5, "the write waited for the other process")
            self.assertEqual(p.wait(10), 0)
        finally:
            if p.poll() is None:
                p.kill()
            p.stdout.close()
            p.stderr.close()
            p.stdin.close()
        with sst.FolderLock(self.dir, timeout=0.2):       # released when the holder is done
            pass

    def test_a_script_update_applies_to_the_latest_copy_and_the_stale_browser_gets_412(self):
        # The trace of the item-31 case: the script reads the file, fetches quotes for a while, then
        # records lastFiredAt. A browser save that lands in between must survive, and the browser's
        # next save (with the version it had) must be told to merge.
        alerts = [{"id": "a1", "symbol": "SPY", "kind": "priceAbove", "value": 600, "lastFiredAt": None}]
        e1 = self.st.write(doc2(alerts=alerts), "none")["etag"]
        p = self._helper("import sys, json\nsys.path.insert(0, sys.argv[1])\nfrom server import storage as s\n"
                         "st = s.UserDataStore(sys.argv[2])\n"
                         "seen = json.loads(st.read()[0])\n"
                         "print('read', flush=True)\n"
                         "sys.stdin.readline()                     # 'fetching quotes'\n"
                         "fired = [a['id'] for a in seen['alerts']]\n"
                         "def apply(doc):\n"
                         "    for a in doc['alerts']:\n"
                         "        if a['id'] in fired: a['lastFiredAt'] = '2026-11-14T15:00:00Z'\n"
                         "    return doc\n"
                         "print(st.update(apply)['etag'], flush=True)\n")
        try:
            self.assertEqual(p.stdout.readline().strip(), "read", p.stderr.read() if p.poll() is not None else "")
            browser = doc2(alerts=alerts, watchlists=[{"id": "w1", "name": "Main", "sections": [
                {"id": "s1", "name": "", "symbols": ["SPY", "NFLX"]}]}])
            e2 = self.st.write(browser, e1)["etag"]                    # the browser saves meanwhile
            p.stdin.write("go\n")
            p.stdin.flush()
            e3 = p.stdout.readline().strip()
            self.assertEqual(p.wait(10), 0, p.stderr.read())
        finally:
            if p.poll() is None:
                p.kill()
            p.stdout.close()
            p.stderr.close()
            p.stdin.close()
        data, tag, _ = self.st.read()
        self.assertEqual(tag, e3)
        doc = json.loads(data)
        self.assertEqual(doc["watchlists"][0]["sections"][0]["symbols"], ["SPY", "NFLX"], "the browser's change survived")
        self.assertEqual(doc["alerts"][0]["lastFiredAt"], "2026-11-14T15:00:00Z", "the script's change is there")
        with self.assertRaises(sst.StoreError) as c:                       # the browser, still on e2
            self.st.write(browser, e2)
        self.assertEqual((c.exception.status, c.exception.extra["etag"]), (412, e3))
        self.assertIsNone(self.st.update(lambda d: None), "fn returning None writes nothing")
        self.assertEqual(self.st.read()[1], e3)
        with self.assertRaises(sst.StoreError) as c:
            self.st.update(lambda d: {**d, "schema": 3})
        self.assertEqual(c.exception.status, 400)
        self.assertEqual(self.st.read()[1], e3, "an invalid result is not stored")


def key_route(url, accept):
    u = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(u.query))
    if u.netloc == "down.test":
        raise sup.UpstreamError(f"ConnectionError: HTTPSConnectionPool(host='x'): Max retries exceeded with url: "
                                f"{u.path}?{u.query}")
    if u.path.endswith("/getMe"):
        if u.path == f"/bot{STUB_TG_TOKEN}/getMe":
            return resp(200, {"ok": True, "result": {"username": "stub_bot"}})
        return resp(401, {"ok": False, "error_code": 401, "description": "Unauthorized"})
    if u.path.endswith("/sendMessage"):                  # item 52
        if u.path == f"/bot{STUB_TG_TOKEN}/sendMessage" and q.get("chat_id") == STUB_TG_CHAT:
            return resp(200, {"ok": True, "result": {"message_id": 7}})
        return resp(400, {"ok": False, "error_code": 400, "description": f"Bad Request: chat {q.get('chat_id')} not found"})
    if u.path == "/fred/series/observations":
        if q.get("api_key") == STUB_FRED_KEY:
            return resp(200, {"observations": [{"date": "2026-11-13", "value": "4.15"}]})
        return resp(400, {"error_code": 400, "error_message": "Bad Request.  The value for variable api_key is not registered."})
    return resp(500, "<html>")


class KeyStoreTests(unittest.TestCase):
    def setUp(self):
        self.dir = scratch_dir()
        self.client = FakeClient(key_route)
        self.ks = skeys.KeyStore(self.dir, self.client, telegram_base="https://tg.test/",
                                 fred_api_base="https://fredapi.test/")

    def file_text(self):
        with open(os.path.join(self.dir, "keys.json"), encoding="utf-8") as f:
            return f.read()

    def test_mask(self):
        self.assertEqual(skeys.mask(""), "")
        self.assertEqual(skeys.mask("1234567"), skeys.MASK)
        self.assertEqual(skeys.mask("987654321"), skeys.MASK + "21")
        self.assertEqual(skeys.mask(STUB_FRED_KEY), skeys.MASK + "cdef")

    def test_registry_and_nothing_set(self):
        pub = self.ks.public()["providers"]
        self.assertEqual([p["id"] for p in pub], ["telegram", "fred"])
        tg = pub[0]
        self.assertEqual([f["id"] for f in tg["fields"]], ["token", "chatId"])
        self.assertEqual((tg["status"], tg["configured"], tg["masked"]), ("unset", False, ""))
        for p in pub:
            for k in ("name", "unlocks", "help", "fields", "status", "testDoes"):
                self.assertIn(k, p)
            self.assertTrue(p["help"].startswith("https://"))
        self.assertFalse(os.path.exists(os.path.join(self.dir, "keys.json")))

    def test_values_never_come_back_and_errors_never_echo_them(self):
        e = self.ks.set("telegram", json.dumps({"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT}).encode())
        self.assertEqual((e["status"], e["configured"]), ("untested", True))
        self.assertIn(STUB_TG_TOKEN, self.file_text(), "stored in keys.json ...")
        out = json.dumps([e, self.ks.public()])
        for secret in (STUB_TG_TOKEN, STUB_TG_CHAT, STUB_TG_TOKEN.split(":")[1]):
            self.assertNotIn(secret, out, "... and never in an answer")
        self.assertEqual(e["masked"], skeys.MASK + "0000")
        for body, why in ((json.dumps({"token": "not a token"}), "Bot token"),
                          (json.dumps({"nope": "x"}), "unknown field"), (json.dumps({"chatId": 5}), "text"),
                          (json.dumps({}), "at least one"), ("[]", "JSON object")):
            with self.assertRaises(sst.StoreError) as c:
                self.ks.set("telegram", body.encode())
            self.assertEqual(c.exception.status, 400)
            self.assertIn(why, c.exception.detail)
            self.assertNotIn("not a token", c.exception.detail)
        with self.assertRaises(sst.StoreError) as c:            # a half-set provider is refused
            self.ks.set("fred", b'{}')
        with self.assertRaises(sst.StoreError) as c:
            skeys.KeyStore(scratch_dir(), self.client).set("telegram", json.dumps({"token": STUB_TG_TOKEN}).encode())
        self.assertIn("Chat id", c.exception.detail)
        e = self.ks.set("telegram", json.dumps({"chatId": "-1001234567890"}).encode())   # one field changed, other kept
        self.assertEqual(self.ks.secrets("telegram"), {"token": STUB_TG_TOKEN, "chatId": "-1001234567890"})
        with self.assertRaises(sst.StoreError) as c:
            self.ks.set("nosuch", b'{"a":"b"}')
        self.assertEqual(c.exception.status, 404)

    def test_delete_removes_it_from_the_file(self):
        self.ks.set("telegram", json.dumps({"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT}).encode())
        self.ks.set("fred", json.dumps({"apiKey": STUB_FRED_KEY}).encode())
        r = self.ks.delete("telegram")
        self.assertEqual((r["removed"], r["provider"]["status"]), (True, "unset"))
        text = self.file_text()
        self.assertNotIn(STUB_TG_TOKEN, text)
        self.assertNotIn(STUB_TG_CHAT, text)
        self.assertIn(STUB_FRED_KEY, text)
        self.assertFalse(self.ks.delete("telegram")["removed"])
        self.assertEqual(self.ks.export(), {"fred": {"apiKey": STUB_FRED_KEY}})

    def test_test_calls_report_the_provider_answer_without_the_key(self):
        with self.assertRaises(sst.StoreError) as c:
            self.ks.test("telegram")
        self.assertEqual(c.exception.status, 409)
        self.ks.set("telegram", json.dumps({"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT}).encode())
        r = self.ks.test("telegram")
        self.assertEqual((r["ok"], r["message"], r["provider"]["status"]), (True, "Connected as @stub_bot", "ok"))
        self.assertEqual(self.client.calls[-1][0], f"https://tg.test/bot{STUB_TG_TOKEN}/getMe")
        self.assertEqual(self.ks.public()["providers"][0]["status"], "ok", "the outcome is remembered")
        bad = "123456789:" + "FAKE-but-wrong-token-" + "0" * 11
        self.ks.set("telegram", json.dumps({"token": bad}).encode())
        r = self.ks.test("telegram")
        self.assertEqual((r["ok"], r["message"]), (False, "Telegram: Unauthorized (HTTP 401)"))
        self.assertNotIn(bad, json.dumps(r))
        self.ks.set("fred", json.dumps({"apiKey": STUB_FRED_KEY}).encode())
        r = self.ks.test("fred")
        self.assertEqual((r["ok"], r["message"]), (True, "FRED accepted the key"))
        url, ua = self.client.agents[-1]
        self.assertEqual(ua, sup.TOOL_UA, "FRED stalls browser User-Agents (item 8)")
        self.assertTrue(url.startswith("https://fredapi.test/fred/series/observations?series_id=DGS10"))
        self.ks.set("fred", json.dumps({"apiKey": "deadbeef" * 4}).encode())
        r = self.ks.test("fred")
        self.assertFalse(r["ok"])
        self.assertIn("not registered", r["message"])
        self.assertNotIn("deadbeef", json.dumps(r))
        self.assertTrue(all(ua == sup.TOOL_UA for _, ua in self.client.agents))
        down = skeys.KeyStore(self.dir, self.client, telegram_base="https://down.test/",
                              fred_api_base="https://down.test/")
        for pid in ("telegram", "fred"):
            r = down.test(pid)
            self.assertFalse(r["ok"])
            self.assertIn("No answer from", r["message"])
            for secret in (bad, bad.split(":")[1], "deadbeef" * 4):
                self.assertNotIn(secret, r["message"], pid)

    def test_item52_send_one_telegram_message(self):
        clock = [1_800_000_000.0]
        ks = skeys.KeyStore(self.dir, self.client, clock=lambda: clock[0], telegram_base="https://tg.test/")
        with self.assertRaises(sst.StoreError) as c:
            ks.send("telegram", b'{"text": "hi"}')
        self.assertEqual((c.exception.status, c.exception.code), (409, "not_set"))
        ks.set("telegram", json.dumps({"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT}).encode())
        r = ks.send("telegram", json.dumps({"text": "\U0001F514 BTC-USD crossed above 60,600.00 · 8:01 AM"}).encode())
        self.assertTrue(r["ok"])
        u = urllib.parse.urlsplit(self.client.calls[-1][0])
        q = dict(urllib.parse.parse_qsl(u.query))
        self.assertEqual((u.netloc, u.path), ("tg.test", f"/bot{STUB_TG_TOKEN}/sendMessage"))
        self.assertEqual((q["chat_id"], q["text"]), (STUB_TG_CHAT, "\U0001F514 BTC-USD crossed above 60,600.00 · 8:01 AM"))
        self.assertNotIn(STUB_TG_TOKEN, json.dumps(r))
        # the browser sends the text only: a token, a chat id or any other field is refused
        n = len(self.client.calls)
        for body in ({"text": "x", "token": "1:2"}, {"text": "x", "chatId": "5"}, {"chat_id": "5"}, {"text": ""},
                     {"text": 5}, {"text": "x" * (skeys.SEND_TEXT_MAX + 1)}, {"text": "a\x07b"}):
            with self.assertRaises(sst.StoreError) as c:
                ks.send("telegram", json.dumps(body).encode())
            self.assertEqual(c.exception.status, 400, body)
        with self.assertRaises(sst.StoreError) as c:
            ks.send("fred", b'{"text": "x"}')
        self.assertEqual(c.exception.status, 404)
        self.assertEqual(len(self.client.calls), n, "nothing refused reaches Telegram")
        self.assertTrue(ks.send("telegram", b'{"text": "two\\nlines"}')["ok"])
        # rate limit: SEND_MAX a minute, then 429 until the oldest is a minute old
        for _ in range(skeys.SEND_MAX - 2):
            ks.send("telegram", b'{"text": "x"}')
        with self.assertRaises(sst.StoreError) as c:
            ks.send("telegram", b'{"text": "x"}')
        self.assertEqual((c.exception.status, c.exception.code), (429, "rate_limited"))
        self.assertEqual(len(self.client.calls), n + skeys.SEND_MAX - 1)
        clock[0] += 61
        self.assertTrue(ks.send("telegram", b'{"text": "x"}')["ok"])
        # Telegram's refusal and no answer at all: said without the token or the chat id
        other = "-100987654321"
        ks.set("telegram", json.dumps({"chatId": other}).encode())
        with self.assertRaises(sst.StoreError) as c:
            ks.send("telegram", b'{"text": "x"}')
        self.assertEqual((c.exception.status, c.exception.code), (502, "send_failed"))
        self.assertIn("chat", c.exception.detail)
        self.assertNotIn(other, c.exception.detail)
        down = skeys.KeyStore(self.dir, self.client, clock=lambda: clock[0], telegram_base="https://down.test/")
        with self.assertRaises(sst.StoreError) as c:
            down.send_text("x")
        self.assertIn("No answer from Telegram", c.exception.detail)
        for secret in (STUB_TG_TOKEN, STUB_TG_TOKEN.split(":")[1], other):
            self.assertNotIn(secret, c.exception.detail)

    def test_scrub(self):
        s = skeys.scrub("GET https://x/bot123:abc-DEF/getMe?x=1 api_key=SECRET&b=2 and 'the-key'", ["the-key"])
        self.assertNotIn("123:abc", s)
        self.assertNotIn("SECRET", s)
        self.assertNotIn("the-key", s)

    def test_an_unreadable_keys_file_is_moved_aside(self):
        with open(os.path.join(self.dir, "keys.json"), "w") as f:
            f.write("{broken")
        self.assertEqual(self.ks.public()["providers"][0]["status"], "unset")
        self.assertTrue([n for n in os.listdir(self.dir) if n.startswith("keys.unreadable-")])


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class LiveStore(unittest.TestCase):
    """The store routes over real sockets: guards, ETags, 304/412/411/413, keys, export."""

    @classmethod
    def setUpClass(cls):
        cls.stub, cls.base = start_stub()

    @classmethod
    def tearDownClass(cls):
        cls.stub.shutdown()
        cls.stub.server_close()

    def setUp(self):                    # a fresh server and data folder per test
        self.data = scratch_dir()
        self.httpd = start_app_server(ROOT, self.base, userdata=self.data)
        self.port = self.httpd.server_address[1]

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def req(self, method, path, body=None, headers=None, ok_header=True):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": f"127.0.0.1:{self.port}", **({"X-ChartDesk": "1"} if ok_header else {}), **(headers or {})}
        c.request(method, path, body=body, headers=h)
        r = c.getresponse()
        b = r.read()
        c.close()
        return r, b

    def test_only_unlocked_fred_requests_use_saved_key(self):
        path = "/api/fred?id=DGS10"
        self.assertEqual(self.req("GET", path)[0].getheader("X-CD-FRED"), "csv")
        self.assertEqual(self.req("PUT", "/api/keys/fred", json.dumps({"apiKey": STUB_FRED_KEY}))[0].status, 200)
        n = len(self.stub.hits)
        for _ in range(2):
            public, b = self.req("GET", path, ok_header=False)
            self.assertEqual((public.getheader("X-CD-FRED"), json.loads(b)[0]["value"]), ("csv", 4))
            private, b = self.req("GET", path)
            self.assertEqual((private.getheader("X-CD-FRED"), json.loads(b)[0]["value"]), ("api", 4.15))
        self.assertEqual(len(self.stub.hits), n + 1)
        self.assertNotIn("x-chartdesk-token", self.stub.hits[-1]["headers"])
        self.assertEqual(self.req("DELETE", "/api/keys/fred")[0].status, 200)
        self.assertEqual(self.req("GET", path)[0].getheader("X-CD-FRED"), "csv")

    def test_every_store_route_needs_the_header_and_the_same_origin(self):
        routes = [("GET", "/api/userdata"), ("PUT", "/api/userdata"), ("GET", "/api/userdata/info"),
                  ("GET", "/api/userdata/export?keys=1"), ("POST", "/api/userdata/backup?kind=browser"),
                  ("POST", "/api/userdata/alerts-heartbeat"), ("GET", "/api/userdata/alerts-heartbeat"), ("GET", "/api/keys"), ("PUT", "/api/keys/telegram"), ("DELETE", "/api/keys/telegram"),
                  ("POST", "/api/keys/telegram/test"), ("POST", "/api/keys/telegram/send"),
                  ("OPTIONS", "/api/userdata"), ("HEAD", "/api/keys")]
        refusals = [({}, False), ({"X-ChartDesk": "yes"}, False), ({"Origin": "https://evil.test"}, True),
                    ({"Origin": "http://localhost:%d" % self.port}, True), ({"Sec-Fetch-Site": "cross-site"}, True),
                    ({"Sec-Fetch-Site": "same-site"}, True), ({"Sec-Fetch-Site": "none"}, True)]
        hits = len(self.stub.hits)
        for method, path in routes:
            for extra, with_header in refusals:
                r, b = self.req(method, path, body=b"{}" if method in ("PUT", "POST") else None,
                                headers=extra, ok_header=with_header)
                self.assertEqual(r.status, 403, (method, path, extra))
        self.assertEqual(len(self.stub.hits), hits, "a refused key test never reaches the provider")
        self.assertFalse(os.path.exists(os.path.join(self.data, "userdata.json")))
        r, b = self.req("GET", "/api/userdata", headers={"Sec-Fetch-Site": "same-origin",
                                                        "Origin": f"http://127.0.0.1:{self.port}"})
        self.assertEqual(r.status, 200)
        for method, path, allow in (("DELETE", "/api/userdata", "GET, PUT"), ("POST", "/api/userdata/info", "GET"),
                                    ("GET", "/api/keys/telegram", "PUT, DELETE"), ("GET", "/api/keys/fred/test", "POST"),
                                    ("PUT", "/api/userdata/alerts-heartbeat", "GET, POST"),
                                    ("HEAD", "/api/userdata", "GET, PUT")):
            r, b = self.req(method, path)
            self.assertEqual((r.status, r.getheader("Allow")), (405, allow), (method, path))
        r, b = self.req("GET", "/api/userdata/nope")
        self.assertEqual((r.status, json.loads(b)["error"]), (404, "unknown_route"))
        r, b = self.req("GET", "/api/userdata?x=1")
        self.assertEqual(r.status, 400)

    def test_a_refused_body_never_costs_the_answer(self):
        """Final audit A2 (the WinError 10053 flake of the test above): a request refused before its
        body is read (403 guard, 405, 413) must still deliver its answer when the body reaches the
        server after the request line and headers were read. Without the server's lingering close
        (handler.py ChartDeskServer.shutdown_request) Windows resets the socket over the unread
        body and the client loses the answer it has not read yet: every round here, not 3 in 60."""
        cases = [("PUT", "/api/userdata", b"{}", "", 403), ("POST", "/api/desktop-shortcut", b"{}", "", 403),
                 ("POST", "/api/quote", b"{}", "X-ChartDesk: 1\r\n", 405),
                 ("POST", "/api/userdata/alerts-heartbeat", b"x" * 300_000,
                  f"X-ChartDesk: 1\r\nX-ChartDesk-Token: {token_helper.token_for(self.port)}\r\n", 413),
                 # security pass: the right header but no access token: 401, the body unread too
                 ("PUT", "/api/userdata", b"{}", "X-ChartDesk: 1\r\n", 401)]
        for method, path, body, extra, want in cases:
            for _ in range(3):
                s = socket.create_connection(("127.0.0.1", self.port), timeout=10)
                try:
                    s.sendall(f"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\n{extra}"
                              f"Content-Length: {len(body)}\r\n\r\n".encode())
                    time.sleep(0.02)            # the server reads the head, refuses, answers ...
                    try:
                        s.sendall(body)         # ... and only then does the body arrive
                    except OSError:
                        pass                    # (413: the server may stop reading part way)
                    time.sleep(0.05)            # the server has closed before the answer is read
                    data = b""
                    try:
                        while True:
                            chunk = s.recv(65536)
                            if not chunk:
                                break
                            data += chunk
                    except OSError as e:
                        self.fail(f"{method} {path}: the answer was lost to {e!r}")
                finally:
                    s.close()
                self.assertTrue(data.startswith(f"HTTP/1.1 {want} ".encode()), (method, path, data[:60]))
        self.assertFalse(os.path.exists(os.path.join(self.data, "userdata.json")))

    def test_linger_reads_until_the_client_closes(self):
        class FakeSock:
            def __init__(self, chunks):
                self.chunks, self.timeouts = list(chunks), []

            def settimeout(self, t):
                self.timeouts.append(t)

            def recv(self, n):
                c = self.chunks.pop(0)
                if isinstance(c, BaseException):
                    raise c
                return c
        from server import handler as shandler
        s = FakeSock([b"ab", b"cd", b""])
        self.assertEqual(shandler.linger(s, seconds=2.0), 4, "dropped until EOF")
        self.assertTrue(all(0 < t <= 2.0 for t in s.timeouts))
        self.assertEqual(shandler.linger(FakeSock([b"x" * 10, TimeoutError()]), seconds=2.0), 10, "a timeout ends it")
        self.assertEqual(shandler.linger(FakeSock([ConnectionResetError()]), seconds=2.0), 0, "a reset ends it")
        self.assertEqual(shandler.linger(FakeSock([b"x" * 6, b"y" * 6, b"z"]), max_bytes=10), 12, "the byte cap")
        t = iter([0.0, 0.5, 3.0])
        s = FakeSock([b"x", b"y"])
        self.assertEqual(shandler.linger(s, seconds=2.0, clock=lambda: next(t)), 1, "the time cap")
        self.assertEqual(s.timeouts, [1.5])

    def test_alerts_heartbeat(self):
        """Item 31: the evaluating tab's heartbeat, stored in the data folder for the background checker."""
        path = "/api/userdata/alerts-heartbeat"
        r, b = self.req("GET", path)
        self.assertEqual((r.status, json.loads(b)), (200, {"ok": True, "checker": None}), "fix round 1: GET before any run")
        self.assertFalse(os.path.exists(os.path.join(self.data, "alerts-heartbeat.json")), "a GET is not a heartbeat")
        r, b = self.req("POST", path, b'{"tab": "k3x9", "prices": true}')
        d = json.loads(b)
        self.assertEqual((r.status, d["ok"], d["pricesAt"] == d["at"], d["checker"]), (200, True, True, None))
        with open(os.path.join(self.data, "alerts-heartbeat.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"at": d["at"], "pricesAt": d["at"], "tab": "k3x9"})
        self.assertFalse(os.path.exists(os.path.join(self.data, "userdata.json")), "the document is not touched")
        r, b = self.req("POST", path, b'{"tab": "k3x9", "prices": false}')
        d2 = json.loads(b)
        self.assertEqual((r.status, d2["pricesAt"]), (200, d["pricesAt"]), "Manual: the last prices heartbeat stays")
        with open(os.path.join(self.data, "alert-check.json"), "w", encoding="utf-8") as f:
            json.dump({"lastRun": 1795000000000, "lastChecked": 1795000000000, "fired": 0}, f)
        r, b = self.req("POST", path, b'{"tab": "k3x9", "prices": true}')
        self.assertEqual(json.loads(b)["checker"], {"lastRun": 1795000000000, "lastChecked": 1795000000000})
        with open(os.path.join(self.data, "alerts-heartbeat.json"), "rb") as f:
            stored = f.read()
        r, b = self.req("GET", path)
        self.assertEqual((r.status, json.loads(b)), (200, {"ok": True, "checker": {"lastRun": 1795000000000, "lastChecked": 1795000000000}}),
                         "fix round 1: a tab that sends no heartbeat learns the checker")
        with open(os.path.join(self.data, "alerts-heartbeat.json"), "rb") as f:
            self.assertEqual(f.read(), stored, "GET leaves the stored heartbeat as it was")
        r, b = self.req("GET", path + "?x=1")
        self.assertEqual(r.status, 400)
        for bad in (b'{"tab": "", "prices": true}', b'{"tab": "k3x9"}', b"nope", b'{"tab": "k3x9", "prices": true, "x": "' + b"y" * 600 + b'"}'):
            r, b = self.req("POST", path, bad)
            self.assertIn(r.status, (400, 413), bad[:40])
        r, b = self.req("POST", path + "?x=1", b'{"tab": "k3x9", "prices": true}')
        self.assertEqual(r.status, 400)

    def test_put_get_conditional_get_and_conflict(self):
        path = "/api/userdata"
        r, b = self.req("GET", path)
        self.assertEqual((r.status, b, r.getheader("ETag")), (200, b"{}", '"none"'))
        r, b = self.req("PUT", path, doc2(view={"symbol": "AAPL"}))
        self.assertEqual(r.status, 428)
        r, b = self.req("PUT", path, doc2(view={"symbol": "AAPL"}), {"If-Match": '"none"'})
        self.assertEqual(r.status, 200, b)
        tag = r.getheader("ETag")
        self.assertEqual(json.loads(b)["etag"], tag.strip('"'))
        r, b = self.req("GET", path, headers={"If-None-Match": tag})
        self.assertEqual((r.status, b, r.getheader("ETag")), (304, b"", tag))
        r, b = self.req("GET", path, headers={"If-None-Match": '"other"'})
        self.assertEqual((r.status, json.loads(b)["view"]["symbol"]), (200, "AAPL"))
        r, b = self.req("PUT", path, doc2(view={"symbol": "MSFT"}), {"If-Match": '"none"'})
        d = json.loads(b)
        self.assertEqual((r.status, d["error"], '"%s"' % d["etag"], d["doc"]["view"]["symbol"]), (412, "conflict", tag, "AAPL"))
        r, b = self.req("PUT", path, doc2(view={"symbol": "MSFT"}), {"If-Match": tag, "X-CD-Backup": "before-import"})
        self.assertEqual((r.status, json.loads(b)["backup"]), (200, "before-import-%s-1.json" % time.strftime("%Y-%m-%d")))
        r, b = self.req("PUT", path, b'{"schema": 2', {"If-Match": r.getheader("ETag")})
        self.assertEqual((r.status, json.loads(b)["error"]), (400, "bad_request"))
        r, b = self.req("GET", "/api/userdata/info")
        info = json.loads(b)
        self.assertEqual((info["exists"], info["dir"]), (True, os.path.abspath(self.data)))
        self.assertGreaterEqual(info["backupCount"], 1)

    def test_bodies_need_a_length_and_have_a_cap(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.putrequest("PUT", "/api/userdata", skip_host=True)
        for k, v in (("Host", f"127.0.0.1:{self.port}"), ("X-ChartDesk", "1"), ("If-Match", '"none"')):
            c.putheader(k, v)
        c.endheaders()
        r = c.getresponse()
        r.read()
        c.close()
        self.assertEqual(r.status, 411)
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.putrequest("PUT", "/api/userdata", skip_host=True)
        for k, v in (("Host", f"127.0.0.1:{self.port}"), ("X-ChartDesk", "1"), ("If-Match", '"none"'),
                     ("Content-Length", str(sst.MAX_BYTES + 1))):
            c.putheader(k, v)
        c.endheaders()                  # the body is never sent: refused on the announced length alone
        r = c.getresponse()
        body = r.read()
        c.close()
        self.assertEqual((r.status, json.loads(body)["error"]), (413, "too_large"))
        big = json.dumps({"schema": 2, "pad": "x" * (sst.MAX_BYTES - 100)}).encode()
        self.assertLessEqual(len(big), sst.MAX_BYTES)
        r, b = self.req("PUT", "/api/userdata", big, {"If-Match": self.req("GET", "/api/userdata")[0].getheader("ETag")})
        self.assertEqual(r.status, 200, "a body right under 5 MB is accepted")
        self.req("PUT", "/api/userdata", doc2(), {"If-Match": r.getheader("ETag")})

    def test_keys_over_http_and_export(self):
        r, b = self.req("PUT", "/api/keys/telegram", json.dumps({"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT}).encode())
        self.assertEqual(r.status, 200, b)
        r, b = self.req("POST", "/api/keys/telegram/test")
        d = json.loads(b)
        self.assertEqual((r.status, d["ok"], d["message"]), (200, True, "Connected as @stub_bot"))
        tg = [h for h in self.stub.hits if h["path"].endswith("/getMe")][-1]
        self.assertEqual(tg["path"], f"/bot{STUB_TG_TOKEN}/getMe")
        # item 52: one alert message through the stored bot (the stub stands in for Telegram)
        r, b = self.req("POST", "/api/keys/telegram/send", json.dumps({"text": "\U0001F514 AAPL crossed above 250.00"}).encode())
        self.assertEqual((r.status, json.loads(b)["ok"]), (200, True), b)
        sent = [urllib.parse.urlsplit(h["path"]) for h in self.stub.hits if "/sendMessage" in h["path"]][-1]
        self.assertEqual(sent.path, f"/bot{STUB_TG_TOKEN}/sendMessage")
        self.assertEqual(dict(urllib.parse.parse_qsl(sent.query))["text"], "\U0001F514 AAPL crossed above 250.00")
        self.assertNotIn(STUB_TG_TOKEN.encode(), b)
        r, b = self.req("POST", "/api/keys/telegram/send", json.dumps({"text": "x", "token": "1:x"}).encode())
        self.assertEqual(r.status, 400, "a token from the browser is refused")
        r, b = self.req("GET", "/api/keys/telegram/send")
        self.assertEqual((r.status, r.getheader("Allow")), (405, "POST"))
        r, b = self.req("POST", "/api/keys/fred/send", b'{"text": "x"}')
        self.assertEqual(r.status, 404)
        r, b = self.req("PUT", "/api/keys/fred", json.dumps({"apiKey": STUB_FRED_KEY}).encode())
        r, b = self.req("POST", "/api/keys/fred/test")
        self.assertTrue(json.loads(b)["ok"])
        fred = [h for h in self.stub.hits if h["path"].startswith("/fred/")][-1]
        self.assertEqual(fred["headers"]["user-agent"], sup.TOOL_UA)
        r, b = self.req("GET", "/api/keys")
        for s in (STUB_TG_TOKEN, STUB_TG_CHAT, STUB_FRED_KEY):
            self.assertNotIn(s.encode(), b)
        self.assertEqual([p["status"] for p in json.loads(b)["providers"]], ["ok", "ok"])
        cur = self.req("GET", "/api/userdata")[0].getheader("ETag")
        self.req("PUT", "/api/userdata", doc2(view={"symbol": "NVDA"}), {"If-Match": cur})
        r, b = self.req("GET", "/api/userdata/export")
        self.assertEqual(r.status, 200)
        self.assertIn('attachment; filename="chartdesk-backup-', r.getheader("Content-Disposition"))
        d = json.loads(b)
        self.assertEqual(d["view"]["symbol"], "NVDA")
        self.assertNotIn("keys", d)
        for s in (STUB_TG_TOKEN, STUB_FRED_KEY):
            self.assertNotIn(s.encode(), b, "keys only when asked")
        r, b = self.req("GET", "/api/userdata/export?keys=1")
        d = json.loads(b)
        self.assertIn("-with-keys.json", r.getheader("Content-Disposition"))
        self.assertEqual(d["keys"], {"telegram": {"token": STUB_TG_TOKEN, "chatId": STUB_TG_CHAT},
                                     "fred": {"apiKey": STUB_FRED_KEY}})
        r, b = self.req("PUT", "/api/userdata", json.dumps(d).encode(), {"If-Match": cur})
        self.assertEqual(r.status, 400, "an export with keys cannot be stored as userdata.json")
        r, b = self.req("DELETE", "/api/keys/telegram")
        self.assertEqual(json.loads(b)["provider"]["status"], "unset")
        with open(os.path.join(self.data, "keys.json"), encoding="utf-8") as f:
            self.assertNotIn(STUB_TG_TOKEN, f.read())
        r, b = self.req("POST", "/api/userdata/backup?kind=browser", doc2(n=1))
        self.assertTrue(json.loads(b)["name"].startswith("browser-"))
        r, b = self.req("POST", "/api/userdata/backup?kind=conflict", doc2(n=1))
        self.assertEqual(r.status, 200)
        self.assertTrue(json.loads(b)["name"].startswith("conflict-"))
        for kind in ("before-reset", "before-import", "unreadable", "x"):
            r, b = self.req("POST", "/api/userdata/backup?kind=" + kind, doc2(n=1))
            self.assertEqual(r.status, 400, kind)

    def test_a_data_folder_inside_the_app_root_is_never_served(self):
        root = scratch_dir()
        with open(os.path.join(root, "index.html"), "w") as f:
            f.write("<!doctype html>ok")
        data = os.path.join(root, "mydata")
        httpd = start_app_server(root, self.base, userdata=data)
        port = httpd.server_address[1]
        try:
            def get(path, h=None):
                c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                c.request("PUT" if h else "GET", path, body=doc2() if h else None,
                          headers={"Host": f"127.0.0.1:{port}", **(h or {})})
                r = c.getresponse()
                body = r.read()
                c.close()
                return r.status, body
            self.assertEqual(get("/api/userdata", {"X-ChartDesk": "1", "If-Match": '"none"'})[0], 200)
            self.assertTrue(os.path.exists(os.path.join(data, "userdata.json")))
            for path in ("/mydata/userdata.json", "/MYDATA/userdata.json", "/mydata/", "/mydata"):
                self.assertEqual(get(path)[0], 404, path)
            sibling = os.path.join(root, "mydata-public")
            os.mkdir(sibling)
            with open(os.path.join(sibling, "index.html"), "w") as f:
                f.write("public")
            self.assertEqual(get("/mydata-public/")[0], 404)  # audit fix: not in static allowlist
            if os.name == "posix":
                linked = os.path.join(root, "linked")
                os.mkdir(linked)
                os.symlink(os.path.join(data, "userdata.json"), os.path.join(linked, "index.html"))
                self.assertEqual(get("/linked/")[0], 404)
                self.assertEqual(get("/linked/index.html")[0], 404)
            self.assertEqual(get("/")[0], 200)
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_no_data_folder_means_503_not_the_real_userdata(self):
        httpd = srv.build(port=0, root=ROOT, http_kind=HTTP_KIND, yahoo_base=self.base,
                          cookie_url=self.base + "fc", fred_base=self.base, warm_crumb=False)
        self.assertIsNone(httpd.app.store, "build() without userdata never defaults to the real folder")
        status, body, _ = httpd.app.handle_store("GET", "/api/userdata", "", {}, b"")
        self.assertEqual((status, json.loads(body)["error"]), (503, "no_userdata"))
        httpd.server_close()


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept the 127.0.0.1 stub")
class LiveShutdown(unittest.TestCase):
    """Final audit STOP: POST /api/shutdown, the app's "Stop ChartDesk". Refused (403) from another
    site or without the header, for every method; then POST only. It answers first, then stops:
    every later request 503, idle kept-alive connections closed, a request being answered
    finished, the port free within 2 s, and a real start-server.py process ends with exit code 0
    and one line in its output; a second start on the same port works."""

    @classmethod
    def setUpClass(cls):
        cls.stub, cls.base = start_stub()

    @classmethod
    def tearDownClass(cls):
        cls.stub.shutdown()
        cls.stub.server_close()

    @staticmethod
    def req(port, method, path, headers=None, body=None, host=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        try:
            c.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
            for k, v in {"Host": host or f"127.0.0.1:{port}", **(headers or {})}.items():
                c.putheader(k, v)
            if body is not None:
                c.putheader("Content-Length", str(len(body)))
            c.endheaders(body)
            r = c.getresponse()
            return r, r.read()
        finally:
            c.close()

    @staticmethod
    def port_free_within(port, seconds):
        from server import probe as sprobe
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if sprobe.port_bindable(port):
                return True
            time.sleep(0.02)
        return False

    def test_refused_from_another_site_or_without_the_header(self):
        httpd = start_app_server(ROOT, self.base)
        port = httpd.server_address[1]
        try:
            ok = {"X-ChartDesk": "1"}
            refusals = [{}, {"X-ChartDesk": "yes"}, {"X-ChartDesk": "0"}, {"Origin": "https://evil.test"},
                        {**ok, "Origin": "https://evil.test"}, {**ok, "Origin": f"http://localhost:{port}"},
                        {**ok, "Origin": "null"}, {**ok, "Sec-Fetch-Site": "cross-site"},
                        {**ok, "Sec-Fetch-Site": "same-site"}, {**ok, "Sec-Fetch-Site": "none"}]
            for method in ("POST", "GET", "HEAD", "OPTIONS", "PUT", "DELETE", "PATCH"):
                for h in refusals:
                    r, b = self.req(port, method, "/api/shutdown", h)
                    self.assertEqual(r.status, 403, (method, h, b))
                    if method != "HEAD":         # (a GET from another site meets the /api/ cross-site rule first)
                        self.assertTrue(b"only the ChartDesk page may stop the server" in b
                                        or b"cross-site request refused" in b, b)
            # a cross-site form or link: no custom header possible, a site's Origin
            r, _ = self.req(port, "POST", "/api/shutdown", {"Origin": "https://evil.test",
                            "Content-Type": "application/x-www-form-urlencoded"}, body=b"x=1")
            self.assertEqual(r.status, 403)
            # another host name in the address (DNS rebinding, localhost): never reaches the route
            r, _ = self.req(port, "POST", "/api/shutdown", ok, host=f"evil.test:{port}")
            self.assertEqual(r.status, 403)
            r, _ = self.req(port, "POST", "/api/shutdown", ok, host=f"localhost:{port}")
            self.assertEqual(r.status, 301)
            # the right header and origin, but not a plain POST
            for method in ("GET", "HEAD", "PUT", "DELETE", "PATCH", "OPTIONS"):
                r, _ = self.req(port, method, "/api/shutdown", ok)
                self.assertEqual((r.status, r.getheader("Allow")), (405, "POST"), method)
            r, b = self.req(port, "POST", "/api/shutdown?now=1", ok)
            self.assertEqual(r.status, 400, b)
            r, b = self.req(port, "POST", "/api/shutdown", ok, body=b"{}")
            self.assertEqual(r.status, 413, b)
            r, b = self.req(port, "POST", "/api/shutdown/", ok)
            self.assertEqual(r.status, 405, "not the route: the generic /api/ answer")
            time.sleep(0.6)                      # longer than serve_forever's poll: a stop would show
            self.assertFalse(httpd.stopping)
            r, b = self.req(port, "GET", "/api/health")
            self.assertEqual(r.status, 200, "still running after every refusal")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_health_says_the_platform(self):
        httpd = start_app_server(ROOT, self.base)
        try:
            r, b = self.req(httpd.server_address[1], "GET", "/api/health")
            d = json.loads(b)
            self.assertEqual(d["platform"], httpd.app.desktop.kind)
            self.assertIn(d["platform"], ("windows", "macos", "linux", "other"))
            self.assertEqual(d["platform"], {"nt": "windows"}.get(os.name, d["platform"]))
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_answers_then_stops_closes_connections_and_frees_the_port(self):
        httpd = start_app_server(ROOT, self.base)
        port = httpd.server_address[1]
        loop = [t for t in threading.enumerate() if getattr(t, "_target", None) == httpd.serve_forever]
        H = {"Host": f"127.0.0.1:{port}"}
        idle = http.client.HTTPConnection("127.0.0.1", port, timeout=5)     # a browser's kept-alive connection
        idle.request("GET", "/api/health", headers=H)
        idle.getresponse().read()
        slow = {}
        # fix round 1: when server_close() returns in the stop's own thread. In this test process a handler thread
        # outlives server_close() (nothing ends the process), so the slow request's 200 alone would not show the
        # wait; start-server.py's process ends right after server_close() returns, so the request must be answered
        # before that (and the real-process test below has a save under way).
        closed = []
        real_close = httpd.server_close

        def timed_close():
            real_close()
            closed.append((threading.current_thread().name, time.perf_counter()))   # (monotonic: 15.6 ms ticks on Windows)
        httpd.server_close = timed_close

        def busy():                              # a request being answered when the stop comes (2 s upstream)
            c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            try:
                c.request("GET", "/api/chart?symbol=SLOW&interval=1d&range=1mo", headers=H)
                r = c.getresponse()
                slow["status"], slow["body"] = r.status, r.read()
                slow["at"] = time.perf_counter()  # its whole answer read (before this client closes)
            except (OSError, http.client.HTTPException) as e:
                slow["error"] = repr(e)
            finally:
                c.close()
        bt = threading.Thread(target=busy, daemon=True)
        bt.start()
        time.sleep(0.6)                          # its answer comes about 1.4 s after the stop: inside CLOSE_WAIT_S
        t0, p0 = time.monotonic(), time.perf_counter()
        r, b = self.req(port, "POST", "/api/shutdown", {"X-ChartDesk": "1", "Origin": f"http://127.0.0.1:{port}",
                                                         "Sec-Fetch-Site": "same-origin"})
        self.assertEqual(r.status, 200, b)
        self.assertEqual(r.getheader("Connection"), "close")
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        d = json.loads(b)
        # this folder's own edition: "guest" when run inside the guest package (its edition.txt), else "owner"
        self.assertEqual((d["ok"], d["stopping"], d["app"], d["edition"]),
                         (True, True, "ChartDesk", sapi.read_edition(ROOT)))
        self.assertEqual(d["platform"], httpd.app.desktop.kind)
        self.assertTrue(httpd.stopping and httpd.stopped_from_app)
        # the idle connection is ended by the server (EOF), not left to its 60 s timeout
        idle.sock.settimeout(3)
        try:
            self.assertEqual(idle.sock.recv(16), b"", "the server half-closed the idle connection")
        finally:
            idle.close()
        self.assertTrue(self.port_free_within(port, 2.0), "the port is free within 2 s")
        took = time.monotonic() - t0
        self.assertLess(took, 2.0)
        for t in loop:
            t.join(2)
            self.assertFalse(t.is_alive(), "serve_forever returned")
        bt.join(5)
        self.assertEqual(slow.get("status"), 200, f"the request being answered finished: {slow}")
        end = time.monotonic() + 5
        while not any(n == "chartdesk-stop" for n, _ in closed) and time.monotonic() < end:
            time.sleep(0.02)
        at = [t for n, t in closed if n == "chartdesk-stop"]
        self.assertTrue(at, f"the stop's own thread closed the server: {closed}")
        # (the client reads the whole answer, then closes; only that close ends the server's linger on the connection)
        self.assertLessEqual(slow["at"], at[0], "server_close() returned only after the request under way had its "
                                                "whole answer (was untested: a close that does not wait passed)")
        self.assertLess(at[0] - p0, CLOSE_WAIT_S + 1.0, "and within CLOSE_WAIT_S of the stop")
        # a second stop or any request now: nobody answers (refused)
        with self.assertRaises(OSError):
            self.req(port, "GET", "/api/health")
        httpd.server_close()                     # safe a second time

    def test_while_it_winds_down_every_request_gets_503(self):
        httpd = start_app_server(ROOT, self.base)
        port = httpd.server_address[1]
        try:
            self.assertTrue(httpd.stop_from_app(None))       # stopping, but no answer's connection to wait for
            self.assertFalse(httpd.stop_from_app(None), "asked once")
            for method, path in (("GET", "/api/health"), ("GET", "/"), ("POST", "/api/shutdown"),
                                 ("PUT", "/api/userdata")):
                r, b = self.req(port, method, path, {"X-ChartDesk": "1"})
                self.assertEqual((r.status, r.getheader("Connection")), (503, "close"), (method, path))
                self.assertEqual(json.loads(b)["error"], "stopping")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_a_real_server_process_ends_with_0_and_starts_again(self):
        port, data = free_port(), scratch_dir()
        env = {**os.environ, "CHARTDESK_TEST_CRUMB": "fail"}
        cmd = [sys.executable, os.path.join(ROOT, "start-server.py"), "--port", str(port), "--userdata", data]
        token_helper.register(port, data)
        for round_ in (1, 2):                    # the second start on the same port works, and stops too
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True)
            try:
                for _ in range(200):
                    try:
                        if self.req(port, "GET", "/api/health")[0].status == 200:
                            break
                    except OSError:
                        time.sleep(0.05)
                # the browser's idle connection, open while it stops
                keep = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                keep.request("GET", "/", headers={"Host": f"127.0.0.1:{port}"})
                keep.getresponse().read()
                # fix round 1: a save under way when the stop comes: its request line and headers read, half of its
                # body sent, the handler reading the rest. server_close() must wait for it (CLOSE_WAIT_S): the
                # process ends once server_close() returns, and that would cut the save off (no answer, not written)
                tag = self.req(port, "GET", "/api/userdata", {"X-ChartDesk": "1"})[0].getheader("ETag")
                doc = json.dumps({"schema": 2, "view": {"symbol": f"STOP{round_}"}}).encode()
                save = socket.create_connection(("127.0.0.1", port), timeout=10)
                answer = b""
                try:
                    save.sendall(f"PUT /api/userdata HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-ChartDesk: 1\r\n"
                                 f"X-ChartDesk-Token: {token_helper.token_for(port)}\r\n"
                                 f"If-Match: {tag}\r\nContent-Type: application/json\r\n"
                                 f"Content-Length: {len(doc)}\r\n\r\n".encode() + doc[:10])
                    time.sleep(0.3)              # read by the server: the save is under way before the stop
                    t0 = time.monotonic()
                    r, b = self.req(port, "POST", "/api/shutdown", {"X-ChartDesk": "1"})
                    self.assertEqual(r.status, 200, b)
                    self.assertTrue(self.port_free_within(port, 2.0), f"round {round_}: the port is free within 2 s")
                    keep.close()                 # as a browser does once it sees the server's close
                    # past serve_forever's 0.5 s poll: a close that did not wait would have ended the process by now
                    time.sleep(max(0.0, t0 + 1.0 - time.monotonic()))
                    self.assertIsNone(p.poll(), f"round {round_}: still running while the save is under way")
                    save.sendall(doc[10:])
                    while True:
                        chunk = save.recv(65536)
                        if not chunk:
                            break
                        answer += chunk
                except OSError as e:
                    answer += f" [{e!r}]".encode()
                finally:
                    save.close()
                self.assertRegex(answer[:40], rb"^HTTP/1\.[01] 200 ", f"round {round_}: the save under way had its "
                                 f"answer (was untested: a close that does not wait passed): {answer[:200]!r}")
                with open(os.path.join(data, "userdata.json"), encoding="utf-8") as f:
                    self.assertEqual(json.load(f)["view"]["symbol"], f"STOP{round_}", "and it was written")
                code = p.wait(5)
                self.assertEqual(code, 0, "exit code 0")
                self.assertLess(time.monotonic() - t0, 3.0, "the process ended within 3 s")
                out = p.stdout.read()
                self.assertEqual(out.count("ChartDesk stopped from the app (Stop ChartDesk) at "), 1, out)
                self.assertNotIn("Traceback", out)
            finally:
                if p.poll() is None:
                    p.kill()
                    p.wait(10)
                p.stdout.close()


class CommandLine(unittest.TestCase):
    def test_userdata_flag(self):
        self.assertEqual(srv.DEFAULT_USERDATA, os.path.join(ROOT, "userdata"))
        out = subprocess.run([sys.executable, os.path.join(ROOT, "start-server.py"), "--help"],
                             capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 0)
        self.assertIn("--userdata DIR", out.stdout)
        f = os.path.join(scratch_dir(), "a-file")
        with open(f, "w") as fh:
            fh.write("x")
        out = subprocess.run([sys.executable, os.path.join(ROOT, "start-server.py"), "--port", "0",
                              "--userdata", f], capture_output=True, text=True, timeout=30)
        self.assertNotEqual(out.returncode, 0)
        self.assertIn("is a file", out.stderr)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
class KillMidWrite(unittest.TestCase):
    """Accept: killing the server mid-write never leaves a truncated file. A real server process
    on a scratch data folder; threads PUT ~4 MB documents as fast as they can; the process is
    killed (TerminateProcess / SIGKILL) at a random moment; userdata.json must parse and be one of
    the documents sent. Repeated, and the next start must still read it."""

    CYCLES = 6

    def start(self, data, port):
        token_helper.register(port, data)
        p = subprocess.Popen([sys.executable, os.path.join(ROOT, "start-server.py"), "--port", str(port),
                              "--userdata", data], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(200):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    return p
            except OSError:
                time.sleep(0.05)
        p.kill()
        self.fail("server did not start")

    def test_the_file_always_parses(self):
        import random
        data = scratch_dir()
        sent = set()
        lock = threading.Lock()
        pad = "x" * 4_000_000
        writes_total = 0
        for cycle in range(self.CYCLES):
            port = free_port()
            proc = self.start(data, port)
            stop = threading.Event()
            done = [0]

            def hammer(tid):
                n = 0
                while not stop.is_set():
                    c = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        h = {"Host": f"127.0.0.1:{port}", "X-ChartDesk": "1"}
                        c.request("GET", "/api/userdata", headers=h)
                        r = c.getresponse()
                        r.read()
                        tag = r.getheader("ETag")
                        marker = f"c{cycle}-t{tid}-n{n}"
                        n += 1
                        with lock:
                            sent.add(marker)
                        body = json.dumps({"schema": 2, "marker": marker, "pad": pad}).encode()
                        c.request("PUT", "/api/userdata", body=body, headers={**h, "If-Match": tag})
                        r = c.getresponse()
                        r.read()
                        if r.status == 200:
                            with lock:
                                done[0] += 1
                    except (OSError, http.client.HTTPException):
                        return              # the server was killed under us
                    finally:
                        c.close()
            ts = [threading.Thread(target=hammer, args=(i,), daemon=True) for i in range(3)]
            for t in ts:
                t.start()
            time.sleep(random.uniform(0.6, 1.6))
            proc.kill()                     # no shutdown, no flush: like a crash or a power cut
            proc.wait(10)
            stop.set()
            for t in ts:
                t.join(10)
            writes_total += done[0]
            path = os.path.join(data, "userdata.json")
            if os.path.exists(path):
                with open(path, "rb") as f:
                    doc = json.loads(f.read().decode("utf-8"))       # raises if truncated
                self.assertEqual(doc["schema"], 2)
                self.assertIn(doc["marker"], sent)
                self.assertEqual(len(doc["pad"]), len(pad))
        self.assertGreater(writes_total, self.CYCLES, "the hammer really wrote")
        port = free_port()
        proc = self.start(data, port)
        try:
            status, d, _ = get_json_h(port, "/api/userdata")
            self.assertEqual((status, d["schema"]), (200, 2))
        finally:
            proc.kill()
            proc.wait(10)


def get_json_h(port, path):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    c.request("GET", path, headers={"Host": f"127.0.0.1:{port}", "X-ChartDesk": "1"})
    r = c.getresponse()
    b = r.read()
    c.close()
    return r.status, json.loads(b), r


# ==== security pass (2026-12-05): access token, unlock tickets, framing, private folders ==========

from server import access as sacc      # noqa: E402
from server import guards as sguards   # noqa: E402
from server import probe as sprobe2    # noqa: E402


class AccessUnits(unittest.TestCase):
    def test_token_file_is_made_once_and_read_back(self):
        d = os.path.join(scratch_dir(), "data")
        self.assertIsNone(sacc.read_token(d))
        t = sacc.load_or_create(d)
        self.assertRegex(t, r"^[A-Za-z0-9_-]{32,128}$")
        self.assertEqual(sacc.load_or_create(d), t, "the same token on every later start")
        self.assertEqual(sacc.read_token(d), t)
        if os.name != "nt":
            self.assertEqual(os.stat(sacc.token_path(d)).st_mode & 0o777, 0o600)
            self.assertEqual(os.stat(d).st_mode & 0o777, 0o700)
        with open(sacc.token_path(d), "w") as f:
            f.write("not a token")
        self.assertIsNone(sacc.read_token(d))
        t2 = sacc.load_or_create(d)
        self.assertNotEqual(t2, t, "a damaged file is replaced")
        self.assertEqual(sacc.read_token(d), t2)

    def test_token_ok_and_proof(self):
        self.assertTrue(sacc.token_ok({}, None), "a server without a data folder has no token to ask for")
        t = "a" * 43
        self.assertTrue(sacc.token_ok({sacc.HEADER: t}, t))
        for bad in ({}, {sacc.HEADER: ""}, {sacc.HEADER: "b" * 43}, {sacc.HEADER: t + "x"}, {sacc.HEADER: "é"}):
            self.assertFalse(sacc.token_ok(bad, t), bad)
        n = sacc.new_nonce()
        self.assertTrue(sacc.valid_nonce(n))
        for bad in ("", "xyz", "A" * 32, "a" * 31, "a" * 65, None):
            self.assertFalse(sacc.valid_nonce(bad), bad)
        self.assertTrue(sacc.proof_ok(t, n, sacc.health_proof(t, n)))
        self.assertFalse(sacc.proof_ok(t, n, sacc.health_proof("c" * 43, n)), "another folder's token")
        self.assertFalse(sacc.proof_ok(t, n, sacc.health_proof(t, sacc.new_nonce())), "another nonce")
        self.assertFalse(sacc.proof_ok(t, n, None))

    def test_tickets_work_once_and_expire(self):
        now = [100.0]
        tk = sacc.Tickets(clock=lambda: now[0])
        a = tk.issue()
        self.assertFalse(tk.redeem("nope"))
        self.assertFalse(tk.redeem(None))
        self.assertTrue(tk.redeem(a))
        self.assertFalse(tk.redeem(a), "single use")
        b = tk.issue(ttl=10)
        now[0] += 11
        self.assertFalse(tk.redeem(b), "too old")
        many = [tk.issue() for _ in range(sacc.MAX_TICKETS + 5)]
        self.assertFalse(tk.redeem(many[0]), "the oldest make room")
        self.assertTrue(tk.redeem(many[-1]))

    def test_private_folders_at_any_depth(self):
        self.assertFalse(sguards.static_path_allowed("/server/__pycache__/api.cpython-311.pyc"))
        self.assertFalse(sguards.static_path_allowed("/js/userdata/x.json"))
        self.assertFalse(sguards.static_path_allowed("/userdata/access-token"))
        self.assertTrue(sguards.static_path_allowed("/js/userdata.js"))
        self.assertFalse(sguards.static_path_allowed("/server/api.py"))  # audit fix: allowlist

    def test_deeply_nested_json_is_a_400(self):
        with self.assertRaises(sst.StoreError) as cm:
            sst.parse_json_object(b"[" * 200000)
        self.assertEqual(cm.exception.status, 400)

    def test_data_files_are_owner_only(self):
        d = scratch_dir()
        path = os.path.join(d, "x.json")
        sst.atomic_write(path, b"{}")
        sst.atomic_write(path, b'{"a": 1}')
        with open(path, "rb") as f:
            self.assertEqual(f.read(), b'{"a": 1}')
        if os.name != "nt":
            self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        self.assertEqual([n for n in os.listdir(d) if n != "x.json"], [], "no temp file left")


@unittest.skipIf(SYSTEM_PROXY, "a configured HTTP proxy would intercept 127.0.0.1")
class LiveAccess(unittest.TestCase):
    """The private routes over HTTP: the header rule first (403), then the token (401)."""

    def setUp(self):
        self.data = scratch_dir()
        self.httpd = srv.build(port=0, root=ROOT, userdata=self.data, warm_crumb=False)
        self.port = self.httpd.server_address[1]          # not registered with token_helper: no token added
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.token = sacc.read_token(self.data)

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()

    def req(self, method, path, headers=None, body=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        c.cd_no_token = True
        c.request(method, path, body=body, headers={"Host": f"127.0.0.1:{self.port}", **(headers or {})})
        r = c.getresponse()
        b = r.read()
        c.close()
        return r, b

    def test_every_private_route_needs_the_token(self):
        self.assertTrue(self.token)
        ok = {"X-ChartDesk": "1"}
        routes = [("GET", "/api/userdata"), ("PUT", "/api/userdata"), ("GET", "/api/userdata/info"),
                  ("GET", "/api/userdata/export?keys=1"), ("GET", "/api/keys"), ("DELETE", "/api/keys/fred"),
                  ("POST", "/api/keys/telegram/send"), ("GET", "/api/desktop-shortcut"),
                  ("POST", "/api/desktop-shortcut"), ("POST", "/api/shutdown"), ("POST", "/api/access/ticket")]
        for method, path in routes:
            body = b"{}" if method in ("PUT", "POST") else None
            for h in (ok, {**ok, sacc.HEADER: "x" * 43}, {**ok, sacc.HEADER: self.token[:-1]}):
                r, b = self.req(method, path, h, body)
                self.assertEqual(r.status, 401, (method, path, b))
                self.assertEqual(json.loads(b)["error"], "locked")
                self.assertNotIn(self.token.encode(), b)
            r, b = self.req(method, path, {sacc.HEADER: self.token}, body)
            self.assertEqual(r.status, 403, "the token alone is not enough: the header rule comes first")
        r, b = self.req("GET", "/api/userdata", {**ok, sacc.HEADER: self.token})
        self.assertEqual(r.status, 200, b)
        self.assertFalse(self.httpd.stopping, "no refused request stopped the server")
        r, b = self.req("GET", "/api/health")
        h = json.loads(b)
        self.assertEqual((r.status, h["locked"]), (200, True))
        self.assertNotIn("proof", h)
        self.assertNotIn(self.token.encode(), b)

    def test_ticket_then_unlock_once(self):
        ok = {"X-ChartDesk": "1"}
        r, b = self.req("POST", "/api/access/ticket", {**ok, sacc.HEADER: self.token})
        self.assertEqual(r.status, 200, b)
        ticket = json.loads(b)["ticket"]
        # another site's page cannot trade it; nor can a request without the app's header
        for h in ({}, {**ok, "Origin": "https://evil.test"}, {**ok, "Sec-Fetch-Site": "cross-site"}):
            r, b = self.req("POST", "/api/access/unlock", h, json.dumps({"ticket": ticket}).encode())
            self.assertEqual(r.status, 403, b)
        r, b = self.req("GET", "/api/access/unlock", ok)
        self.assertEqual((r.status, r.getheader("Allow")), (405, "POST"))
        for bad in (b"", b"{}", b"[]", b"not json", json.dumps({"ticket": "x" * 32}).encode(), b"[" * 200):
            r, b = self.req("POST", "/api/access/unlock", ok, bad)
            self.assertEqual(r.status, 403, (bad[:20], b))
        r, b = self.req("POST", "/api/access/unlock", ok, json.dumps({"ticket": ticket}).encode())
        self.assertEqual(r.status, 200, b)
        self.assertEqual(json.loads(b), {"token": self.token})
        self.assertEqual(r.getheader("Cache-Control"), "no-store")
        r, b = self.req("POST", "/api/access/unlock", ok, json.dumps({"ticket": ticket}).encode())
        self.assertEqual((r.status, json.loads(b)["error"]), (403, "bad_ticket"), "single use")
        r, b = self.req("POST", "/api/access/unlock", ok, b"x" * (sacc.MAX_BODY + 1))
        self.assertEqual(r.status, 413)

    def test_health_proof_and_the_launchers_check(self):
        nonce = sacc.new_nonce()
        r, b = self.req("GET", f"/api/health?nonce={nonce}")
        self.assertTrue(sacc.proof_ok(self.token, nonce, json.loads(b).get("proof")))
        r, b = self.req("GET", "/api/health?nonce=short")
        self.assertNotIn("proof", json.loads(b))
        self.assertTrue(sprobe2.verify(self.port, self.token))
        self.assertFalse(sprobe2.verify(self.port, "z" * 43), "a copy with another data folder")
        self.assertFalse(sprobe2.verify(self.port, None))
        ticket = sprobe2.request_ticket(self.port, self.token)
        self.assertRegex(ticket, r"^[A-Za-z0-9_-]{20,}$")
        self.assertIsNone(sprobe2.request_ticket(self.port, "z" * 43))

    def test_an_impostor_on_the_port_is_not_verified(self):
        class Fake(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                body = b'{"ok": true, "app": "ChartDesk", "proof": "00"}'
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass
        fake = http.server.HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=fake.serve_forever, daemon=True).start()
        try:
            port = fake.server_address[1]
            self.assertEqual(sprobe2.probe(port)[0], "chartdesk", "it does claim to be ChartDesk")
            self.assertFalse(sprobe2.verify(port, self.token), "but cannot prove it")
        finally:
            fake.shutdown()
            fake.server_close()

    def test_never_framed_and_data_answers_carry_a_policy(self):
        for path in ("/", "/index.html", "/js/main.js", "/api/health", "/nothing-here"):
            r, b = self.req("GET", path)
            self.assertEqual(r.getheader("X-Frame-Options"), "DENY", path)
            csp = r.getheader("Content-Security-Policy")
            self.assertIn("frame-ancestors 'none'", csp, path)
            if path.startswith("/api/"):
                self.assertEqual(csp, sguards.DATA_CSP)
        r, b = self.req("GET", "/api/userdata", {"X-ChartDesk": "1"})
        self.assertEqual((r.status, r.getheader("X-Frame-Options")), (401, "DENY"))
        for path in ("/server/__pycache__/x.pyc", "/userdata/access-token"):
            self.assertEqual(self.req("GET", path)[0].status, 404, path)

    def test_a_deeply_nested_body_gets_an_answer(self):
        h = {"X-ChartDesk": "1", sacc.HEADER: self.token, "If-Match": '"none"'}
        r, b = self.req("PUT", "/api/userdata", h, b"[" * 100000)
        self.assertEqual((r.status, json.loads(b)["error"]), (400, "bad_request"), b)
        r, b = self.req("PUT", "/api/keys/fred", h, b"[" * 100000)
        self.assertIn(r.status, (400, 413), b)


class AuditFixes2027(unittest.TestCase):
    """Regression tests for the 2027-01-01 deep-check fixes (Sonu: "if found anything fix it")."""

    def test_static_allowlist_blocks_source_and_dropped_files(self):
        for path in ("/server/api.py", "/tests/server_test.py", "/launch/launch.py",
                     "/backup-with-keys.json", "/docs/Whats-new-2.1.md", "/images/x.png",
                     "/README.md", "/edition.txt"):
            self.assertFalse(srv.static_path_allowed(path), path)
        for path in ("/", "/index.html", "/offline.html", "/sw.js", "/manifest.webmanifest",
                     "/css/tokens.css", "/js/main.js", "/vendor/x.js", "/icons/a.png",
                     "/tests/indicators.html"):
            self.assertTrue(srv.static_path_allowed(path), path)

    def test_proof_ok_rejects_non_ascii_without_crashing(self):
        self.assertFalse(sacc.proof_ok("t" * 64, "a" * 32, "é" * 64))
        self.assertFalse(sacc.proof_ok("t" * 64, "a" * 32, None))

    def test_redirect_allowlist(self):
        self.assertTrue(sup.redirect_allowed("https://query1.finance.yahoo.com/x",
                                             "https://fc.yahoo.com/"))
        self.assertFalse(sup.redirect_allowed("http://127.0.0.1:9999/x",
                                              "https://query1.finance.yahoo.com/"))
        self.assertFalse(sup.redirect_allowed("https://evil.example/x",
                                              "https://query1.finance.yahoo.com/"))

    def test_corrupt_keys_shape_quarantined_not_500(self):
        d = scratch_dir()
        with open(os.path.join(d, "keys.json"), "w") as f:
            f.write('{"providers": {"telegram": "x"}}')
        ks = skeys.KeyStore(d, FakeClient(key_route))
        self.assertEqual([p["id"] for p in ks.public()["providers"]], ["telegram", "fred"])
        self.assertTrue(any(n.startswith("keys.unreadable-") for n in os.listdir(d)))

    def test_deeply_nested_userdata_quarantined(self):
        d = scratch_dir()
        with open(os.path.join(d, "userdata.json"), "w") as f:
            f.write("[" * 20000 + "]" * 20000)
        store = srv.UserDataStore(d) if hasattr(srv, "UserDataStore") else None
        if store is None:
            from server import storage as sstorage
            store = sstorage.UserDataStore(d)
        data, _etag, rec = store.read()
        self.assertIsNone(data)
        self.assertIsNotNone(rec)


if __name__ == "__main__":
    print(f"upstream client for the live tests: {sup.make_client(HTTP_KIND).name}", flush=True)
    result = unittest.main(exit=False, verbosity=1).result
    sys.exit(0 if result.wasSuccessful() else 1)
