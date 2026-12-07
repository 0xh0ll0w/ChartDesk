#!/bin/sh
# start.sh - start ChartDesk on macOS or Linux (the guest edition, plan item 52).
#
#     sh start.sh            in Terminal, in the ChartDesk folder (or: ./start.sh)
#
# It starts ChartDesk's small local server when it is not already running, opens ChartDesk in its
# own window (Google Chrome or Microsoft Edge with no address bar; otherwise your default browser)
# and returns. The server keeps running in the background (its messages go to userdata/server.log),
# so this Terminal window may be closed. Running it again only opens another window.
# Options are passed on to launch/launch.py, for example
#     sh start.sh --port 8090     another port (the default is 8086)
#     sh start.sh --console       keep the server in this window instead (Ctrl+C stops it)
# On a Mac, "Get the desktop app" inside ChartDesk then adds ChartDesk to your Applications folder,
# so later it starts with a double-click.
#
# ChartDesk needs Python 3.9 or newer (python3). When there is none, this says where to get it
# (https://www.python.org/downloads/) and stops (exit code 6). On a Mac it also says when the
# Python it found cannot check web certificates yet (python.org's Python before its "Install
# Certificates.command" has run): ChartDesk would then get no prices.

PYTHON_URL="https://www.python.org/downloads/"
here=$(cd "$(dirname "$0")" && pwd) || exit 1

py=""
for name in python3 python; do
  cand=$(command -v "$name" 2>/dev/null) || continue
  if "$cand" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' >/dev/null 2>&1; then
    py=$cand
    break
  fi
done

if [ -z "$py" ]; then
  echo "ChartDesk needs Python 3.9 or newer, and none was found on this computer (python3)." >&2
  echo "Install it from $PYTHON_URL, then run this again." >&2
  if [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
    echo "On a Mac, after installing it, open Applications > Python 3.x and double-click" >&2
    echo "\"Install Certificates.command\" once." >&2
  fi
  exit 6
fi

if [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
  # web certificates: the "requests" package brings its own; otherwise Python's ssl module needs a
  # certificate file (python.org's macOS Python has one only after "Install Certificates.command")
  if ! "$py" -c '
import os, ssl, sys
try:
    import requests  # noqa: F401
    sys.exit(0)
except Exception:
    pass
p = ssl.get_default_verify_paths()
ok = (p.cafile and os.path.isfile(p.cafile)) or (p.capath and os.path.isdir(p.capath) and os.listdir(p.capath))
sys.exit(0 if ok else 1)
' >/dev/null 2>&1; then
    echo "Note: this Python cannot check web certificates yet, so ChartDesk would get no prices." >&2
    echo "Open Applications > Python 3.x and double-click \"Install Certificates.command\" once," >&2
    echo "then start ChartDesk again." >&2
  fi
fi

cd "$here" || exit 1
exec "$py" "$here/launch/launch.py" "$@"
