# Test helper for the access token (server/access.py, security pass 2026-12-05).
#
# The private routes need X-ChartDesk-Token besides X-ChartDesk: 1. The suites written before the
# token send only the latter, in dozens of places. Importing this module makes every http.client
# request that carries "X-ChartDesk: 1" to a REGISTERED port also carry that data folder's token,
# so those tests keep saying what they test. A test about the token itself sets
# `connection.cd_no_token = True`, or leaves its port unregistered.
#
#   register(port, data_folder)   the folder whose access-token the server on `port` uses
#   token_for(port)               that token (None when unregistered or not created yet)
#   headers(port)                 {"X-ChartDesk": "1", "X-ChartDesk-Token": ...} for raw sockets
import http.client
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from server import access   # noqa: E402

DIRS = {}


def register(port, directory):
    DIRS[int(port)] = directory
    return port


def token_for(port):
    d = DIRS.get(int(port))
    return access.read_token(d) if d else None


def headers(port):
    h = {"X-ChartDesk": "1"}
    t = token_for(port)
    if t:
        h[access.HEADER] = t
    return h


_putheader = http.client.HTTPConnection.putheader


def _putheader_with_token(self, header, *values):
    _putheader(self, header, *values)
    name = header.decode("ascii") if isinstance(header, bytes) else header
    if (name.lower() == "x-chartdesk" and values in (("1",), (b"1",))
            and not getattr(self, "cd_no_token", False)):
        t = token_for(self.port)
        if t:
            _putheader(self, access.HEADER, t)


if getattr(http.client.HTTPConnection.putheader, "__name__", "") != "_putheader_with_token":
    http.client.HTTPConnection.putheader = _putheader_with_token
