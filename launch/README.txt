ChartDesk launchers
===================

To start ChartDesk on Windows, double-click "Start ChartDesk (Windows).vbs" at the top of the
ChartDesk folder. It runs ChartDesk.vbs below; nothing else needs to be run.
On a Mac: open Terminal, type  sh  (with a space), drag "Start ChartDesk (Mac).command" from the
top of the ChartDesk folder into the window and press Return ("How to start on Mac.txt" there shows
the same). It runs launch.py in this folder, as the files below do.

ChartDesk.vbs   What "Start ChartDesk (Windows).vbs" runs (double-clicking it here works the same). No console window appears. It starts the
                ChartDesk server if it is not already running, then opens the app in its own
                window: Microsoft Edge, else Google Chrome, in app mode (no address bar or
                tabs). When neither is installed it opens your default browser instead.
                Double-clicking it again only opens another window; it never starts a second
                server. Problems are shown in a message box.

ChartDesk.bat   The same, in a visible console window, for troubleshooting: the server's
                messages appear in that window, and closing the window (or pressing Ctrl+C)
                stops the server that window started.

Both need Python 3.9 or newer (https://www.python.org/downloads/). They look for it on PATH,
then for the py launcher, then for the newest Python 3.9 or newer registered in the registry,
then for the Microsoft Store / Python install manager version.

When ChartDesk was started with ChartDesk.vbs, the server's messages go to
    <ChartDesk folder>\userdata\server.log
(or to server.log in the folder given with --userdata).

Stopping ChartDesk
------------------
In ChartDesk: Settings (the gear) > About > "Stop ChartDesk", or the command palette (Ctrl+K)
> "Stop ChartDesk (shut down its local server)". It asks once, saves your changes, then stops
the server, however it was started (ChartDesk.vbs, the desktop shortcut, ChartDesk.bat or
start-server.py). Every open ChartDesk window then says that the server isn't running and how
to start it again: the desktop shortcut, or the starter at the top of the ChartDesk folder; the
window reloads by itself once the server is back. server.log gets one line, "ChartDesk stopped
from the app".
Without the app: close the ChartDesk.bat window (or press Ctrl+C in it); for the hidden server,
end the "pythonw.exe" (or "python.exe") process running start-server.py in Task Manager, or
restart Windows.

Get the desktop app (desktop shortcut, or install from the browser)
-------------------------------------------------------------------
In ChartDesk, click the "Get the desktop app" button in the top bar (a screen with an arrow; it
is also in Settings > About). It offers two ways:
  1. Create desktop shortcut (recommended). Puts ChartDesk.lnk on your Desktop (and, if ticked,
     in the Start menu). It runs ChartDesk.vbs, so double-clicking it starts the server when it
     is not running and opens ChartDesk in its own window. The shortcut remembers the port and
     data folder of the server that made it. "Remove shortcut" in the same place deletes it
     again (only shortcuts ChartDesk made are ever replaced or removed).
  2. Install from the browser (Edge, Chrome). The button asks the browser to install ChartDesk;
     otherwise use the browser's own command:
       Chrome: the install icon at the right end of the address bar, or menu (three dots) >
               Cast, save, and share > Install ChartDesk... (some versions: Install page as app...)
       Edge:   menu (three dots) > Apps > Install ChartDesk
     The installed app still needs the server: start it with the desktop shortcut,
     ChartDesk.vbs or the Startup shortcut below.
In the window the starter opens (ChartDesk's own window) the dialog offers the shortcut only, and
the button leaves the top bar once the shortcut exists; Settings > About > "Get the desktop app"
and the command palette still open the dialog (for "Remove shortcut"). An app the browser
installed shows none of this. When the server is not running, an installed
or shortcut window shows a short "ChartDesk's local server isn't running" page with Retry
instead of a browser error, and reconnects by itself once the server is back.

Start the server when you log in (optional)
-------------------------------------------
Nothing is set up for this automatically. To do it yourself:
  1. Press Windows+R, type   shell:startup   and press Enter. The Startup folder opens.
  2. Right-click in that folder > New > Shortcut.
  3. As the location, enter (with your ChartDesk folder in place of <ChartDesk folder>):
        wscript.exe "<ChartDesk folder>\launch\ChartDesk.vbs" --server-only
     --server-only starts the server without opening a browser tab at every log-in; leave it
     out to also open the app.
  4. Name it ChartDesk and press Finish. (Optional: Properties > Change Icon... > Browse, and pick
     <ChartDesk folder>\icons\chartdesk.ico.)
To undo it, delete that shortcut from the Startup folder.

Options (both launchers, and launch.py itself)
----------------------------------------------
  --port N          use port N instead of 8086 (for example when another program holds 8086)
  --userdata DIR    use another data folder (the default is userdata\ in the ChartDesk folder)
  --server-only     start the server if needed and open nothing
  --dry-run         start the server if needed, then print what would be opened instead of
                    opening it (alias --no-browser). With the VBS, run it with cscript:
                      cscript //nologo launch\ChartDesk.vbs --dry-run --port 8187
  --console         keep the server in this console window (what ChartDesk.bat does)
"Start ChartDesk (Windows).vbs", "Start ChartDesk (Mac).command" and the guest edition's start.sh
pass their options on to these.
To use options with a double-click, make a shortcut whose location is, for example:
    wscript.exe "<ChartDesk folder>\launch\ChartDesk.vbs" --port 8087

Exit codes: 0 ok, 1 a launcher file is missing, 2 bad options, a data folder that cannot be used
or Python too old, 3 the port is used by another program, 4 the server did not start, 5 the
browser could not be opened, 6 no Python found.
