#!/bin/sh
# Start ChartDesk (Mac).command - start ChartDesk on a Mac. The sure way ("How to start on Mac.txt"):
# open Terminal, type  sh  and a space, drag this file into the window, press Return.
#
# A double-click in Finder works too while the file keeps its "runnable" mark (Google Drive, email
# and Windows zips often remove it): macOS opens a file ending in .command in Terminal and runs it.
# Either way, this starts ChartDesk's small
# local server when it is not already running, opens ChartDesk in its own window (Google Chrome or
# Microsoft Edge with no address bar; otherwise your default browser) and ends. The server keeps
# running in the background (its messages go to userdata/server.log), so the Terminal window may be
# closed. Opening this again only opens another ChartDesk window.
#
# The first time, macOS may refuse to open a file that came from the internet or another computer:
# right-click (or Control-click) it, choose Open, then Open again. After that a double-click works.
# Inside ChartDesk, "Get the desktop app" then adds ChartDesk to your Applications folder, so it can
# start from there too (Cmd+Space, ChartDesk, Return).
#
# ChartDesk needs Python 3.9 or newer (python3; the one from https://www.python.org/downloads/, with
# its "Install Certificates.command" run once). When there is none, this says where to get it and
# stops (exit code 6). It also works from Terminal: sh "Start ChartDesk (Mac).command" [launcher options].

PYTHON_URL="https://www.python.org/downloads/"
here=$(cd "$(dirname "$0")" && pwd) || exit 1

# Started as  sh "Start ChartDesk (Mac).command"  because Google Drive, email or Windows removed this file's
# runnable mark: put the mark back, so a double-click can work next time (see "How to start on Mac.txt")
[ -x "$0" ] || chmod +x "$0" 2>/dev/null || true

# Finder starts .command files with a short PATH: add the places python.org's and Homebrew's Python live
PATH="$PATH:/Library/Frameworks/Python.framework/Versions/Current/bin:/usr/local/bin:/opt/homebrew/bin"
export PATH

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
  echo "Install it from $PYTHON_URL, then open this file again." >&2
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
    echo "then open this file again." >&2
  fi
fi

cd "$here" || exit 1
"$py" "$here/launch/launch.py" "$@"
status=$?
if [ "$status" -eq 0 ]; then
  echo "ChartDesk is running. You can close this Terminal window."
fi
exit "$status"
