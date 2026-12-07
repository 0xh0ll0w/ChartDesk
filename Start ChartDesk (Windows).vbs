' Start ChartDesk (Windows).vbs - double-click this to start ChartDesk on Windows (both editions; the Mac's is
' Start ChartDesk (Mac).command). The one thing to click: there is no need to run anything else.
'
' It starts ChartDesk's small local server when it is not already running, then opens ChartDesk
' in its own window (Microsoft Edge or Google Chrome with no address bar; otherwise your default
' browser). No console window appears; problems are shown in a message box. Double-clicking it
' again only opens another window. launch\ChartDesk.bat does the same in a visible console window,
' for troubleshooting only (it shows the server's messages).
'
' ChartDesk needs Python 3.9 or newer. When there is none, a message gives the address to get it,
' https://www.python.org/downloads/, and nothing else happens.
'
' This file is a front for launch\ChartDesk.vbs, which does the work: it looks for Python (PATH,
' the py launcher, the registry, the Microsoft Store version; message and stop when there is none)
' and runs launch\launch.py, which refuses a Python older than 3.9 (with the same address), starts
' the server and opens the app. Arguments are passed on, for example --port 8090 (launch\README.txt
' lists them). Run with cscript, it waits for launch\ChartDesk.vbs and passes on its output and its
' exit code (6: no Python found):
'     cscript //nologo "Start ChartDesk (Windows).vbs" --which-python
Option Explicit

Dim sh, fso, here, inner, isConsole, args, i, cmd, ex
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
inner = fso.BuildPath(here, "launch\ChartDesk.vbs")
isConsole = (LCase(fso.GetFileName(WScript.FullName)) = "cscript.exe")

' Quote one argument for CommandLineToArgvW: backslashes before the closing quote are doubled.
Function QuoteArg(s)
  Dim n
  n = 0
  Do While n < Len(s)
    If Mid(s, Len(s) - n, 1) <> "\" Then Exit Do
    n = n + 1
  Loop
  QuoteArg = """" & Replace(s, """", "\""") & String(n, "\") & """"
End Function

If Not fso.FileExists(inner) Then
  If isConsole Then
    WScript.StdErr.WriteLine "ChartDesk's launcher is missing: " & inner
  Else
    MsgBox "ChartDesk's launcher is missing: " & inner & vbCrLf & vbCrLf & _
           "Unzip the whole ChartDesk folder again.", vbExclamation, "ChartDesk"
  End If
  WScript.Quit 1
End If

args = ""
For i = 0 To WScript.Arguments.Count - 1
  args = args & " " & QuoteArg(WScript.Arguments(i))
Next
' the same script host that runs this file (wscript.exe for a double-click, or cscript.exe)
cmd = QuoteArg(WScript.FullName) & " //nologo " & QuoteArg(inner) & args

If Not isConsole Then
  ' window style 1, not 0: a process started hidden would also start its first window (here
  ' launch\ChartDesk.vbs's message box, "no Python found") hidden; wscript itself shows no window
  WScript.Quit sh.Run(cmd, 1, True)
End If

Set ex = sh.Exec(cmd)
ex.StdIn.Close
Do Until ex.StdOut.AtEndOfStream
  WScript.StdOut.WriteLine ex.StdOut.ReadLine
Loop
WScript.StdErr.Write ex.StdErr.ReadAll
Do While ex.Status = 0
  WScript.Sleep 20
Loop
WScript.Quit ex.ExitCode
