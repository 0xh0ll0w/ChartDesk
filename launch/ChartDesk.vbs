' ChartDesk.vbs - start ChartDesk with no console window (plan item 11).
'
' Double-click it. It finds Python, then runs launch\launch.py hidden: that starts the ChartDesk
' server if it is not already running and opens the app (errors appear in a message box).
' ChartDesk.bat does the same in a visible console window, for troubleshooting.
'
' Optional arguments, passed on to launch.py (a double-click uses the defaults):
'   --port N          port (default 8086)
'   --userdata DIR    data folder (default: userdata\ in the ChartDesk folder)
'   --dry-run         start the server if needed, then print what would be opened instead of
'                     opening it (alias --no-browser). Run it with cscript so the output has
'                     somewhere to go:
'                       cscript //nologo launch\ChartDesk.vbs --dry-run --port 8186 --userdata C:\scratch
'   --server-only     start the server if needed and open nothing (for a Startup-folder shortcut)
'   --which-python    only say which Python would be used, then stop (exit 6 when none)
'
' Python is looked for in this order; the first one found is used:
'   1. pythonw.exe on PATH
'   2. the py launcher (pyw.exe, else py.exe: on PATH, in %WINDIR%, or in
'      %LOCALAPPDATA%\Programs\Python\Launcher), run as "pyw -3"
'   3. python.exe on PATH (run hidden all the same)
'   4. a Python 3.9+ registered in the registry (PEP 514), newest first
'   5. the Microsoft Store / Python install manager aliases in WindowsApps, but only when a
'      Python package is really installed there (without one the alias just opens the Store)
' Steps 1 to 3 skip the WindowsApps alias folder for that reason.
' Test-only environment variable: CHARTDESK_TEST_NO_REGISTRY=1 skips step 4, so a test can reach
' the "Python is missing" message on a machine that has Python.
'
' Exit codes (seen with cscript): 0 started, 1 launch.py is missing, 6 no Python found;
' with --dry-run, launch.py's own exit code (see launch.py).
Option Explicit

Const HKCU = &H80000001
Const HKLM = &H80000002

Dim sh, fso, here, root, launcher, isConsole, pyExe, pyArgs, pyHow
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
root = fso.GetParentFolderName(here)
launcher = fso.BuildPath(here, "launch.py")
isConsole = (LCase(fso.GetFileName(WScript.FullName)) = "cscript.exe")
pyExe = ""
pyArgs = ""
pyHow = ""

Sub Say(text)
  If isConsole Then
    WScript.StdErr.WriteLine text
  Else
    MsgBox text, vbExclamation, "ChartDesk"
  End If
End Sub

' ---- finding Python ----------------------------------------------------------------------------
Function IsAliasDir(d)
  IsAliasDir = (InStr(1, d, "\Microsoft\WindowsApps", vbTextCompare) > 0)
End Function

Function CleanDir(p)
  Dim d
  d = Trim(Replace(p, """", ""))
  If d <> "" Then d = sh.ExpandEnvironmentStrings(d)
  Do While Len(d) > 3 And Right(d, 1) = "\"
    d = Left(d, Len(d) - 1)
  Loop
  CleanDir = d
End Function

' The first <name> found in a PATH folder. wantAlias False skips the WindowsApps alias folders,
' True looks only in them.
Function OnPath(name, wantAlias)
  Dim p, d
  OnPath = ""
  For Each p In Split(sh.ExpandEnvironmentStrings("%PATH%"), ";")
    d = CleanDir(p)
    If d <> "" Then
      If IsAliasDir(d) = wantAlias Then
        If fso.FileExists(d & "\" & name) Then
          OnPath = d & "\" & name
          Exit Function
        End If
      End If
    End If
  Next
End Function

Function PyLauncher()
  Dim c
  PyLauncher = OnPath("pyw.exe", False)
  If PyLauncher <> "" Then Exit Function
  PyLauncher = OnPath("py.exe", False)
  If PyLauncher <> "" Then Exit Function
  For Each c In Array("%WINDIR%\pyw.exe", "%WINDIR%\py.exe", _
                      "%LOCALAPPDATA%\Programs\Python\Launcher\pyw.exe", _
                      "%LOCALAPPDATA%\Programs\Python\Launcher\py.exe")
    c = sh.ExpandEnvironmentStrings(c)
    If fso.FileExists(c) Then
      PyLauncher = c
      Exit Function
    End If
  Next
End Function

' "3.14" -> 314, "3.11-32" -> 311, anything else -> -1
Function VersionNumber(tag)
  Dim parts, minor, i, ch
  VersionNumber = -1
  parts = Split(tag, ".")
  If UBound(parts) < 1 Then Exit Function
  If Not IsNumeric(parts(0)) Then Exit Function
  minor = ""
  For i = 1 To Len(parts(1))
    ch = Mid(parts(1), i, 1)
    If ch < "0" Or ch > "9" Then Exit For
    minor = minor & ch
  Next
  If minor = "" Then Exit Function
  VersionNumber = CInt(parts(0)) * 100 + CInt(minor)
End Function

Function RegExe(reg, hive, key)
  Dim v, base
  RegExe = ""
  v = Null
  If reg.GetStringValue(hive, key, "WindowedExecutablePath", v) = 0 Then
    If Not IsNull(v) Then
      If fso.FileExists(v) Then
        RegExe = v
        Exit Function
      End If
    End If
  End If
  base = Null
  If reg.GetStringValue(hive, key, "", base) = 0 Then
    If Not IsNull(base) Then
      If fso.FileExists(fso.BuildPath(base, "pythonw.exe")) Then
        RegExe = fso.BuildPath(base, "pythonw.exe")
      ElseIf fso.FileExists(fso.BuildPath(base, "python.exe")) Then
        RegExe = fso.BuildPath(base, "python.exe")
      End If
    End If
  End If
End Function

Function RegistryPython()
  Dim reg, hive, base, keys, k, ver, exe, bestVer
  RegistryPython = ""
  If sh.ExpandEnvironmentStrings("%CHARTDESK_TEST_NO_REGISTRY%") = "1" Then Exit Function
  On Error Resume Next
  Set reg = GetObject("winmgmts:{impersonationLevel=impersonate}!\\.\root\default:StdRegProv")
  If Err.Number <> 0 Then
    Err.Clear
    Exit Function
  End If
  On Error GoTo 0
  bestVer = -1
  For Each hive In Array(HKCU, HKLM)
    For Each base In Array("Software\Python\PythonCore", "Software\WOW6432Node\Python\PythonCore")
      keys = Null
      If reg.EnumKey(hive, base, keys) = 0 Then
        If IsArray(keys) Then
          For Each k In keys
            ver = VersionNumber(k)
            If ver >= 309 And ver > bestVer Then
              exe = RegExe(reg, hive, base & "\" & k & "\InstallPath")
              If exe <> "" Then
                RegistryPython = exe
                bestVer = ver
              End If
            End If
          Next
        End If
      End If
    Next
  Next
End Function

Function HasPythonPackage(d)
  Dim sf
  HasPythonPackage = False
  On Error Resume Next
  For Each sf In fso.GetFolder(d).SubFolders
    If LCase(Left(sf.Name, 31)) = "pythonsoftwarefoundation.python" Then HasPythonPackage = True
  Next
  On Error GoTo 0
End Function

Function StorePython()
  Dim p, d
  StorePython = ""
  For Each p In Split(sh.ExpandEnvironmentStrings("%PATH%"), ";")
    d = CleanDir(p)
    If d <> "" Then
      If IsAliasDir(d) Then
        If fso.FileExists(d & "\pythonw.exe") Then
          If HasPythonPackage(d) Then
            StorePython = d & "\pythonw.exe"
            Exit Function
          End If
        End If
      End If
    End If
  Next
End Function

Function FindPython()
  Dim p
  FindPython = True
  p = OnPath("pythonw.exe", False)
  If p <> "" Then
    pyExe = p
    pyHow = "pythonw.exe on PATH"
    Exit Function
  End If
  p = PyLauncher()
  If p <> "" Then
    pyExe = p
    pyArgs = " -3"
    pyHow = "py launcher"
    Exit Function
  End If
  p = OnPath("python.exe", False)
  If p <> "" Then
    pyExe = p
    pyHow = "python.exe on PATH"
    Exit Function
  End If
  p = RegistryPython()
  If p <> "" Then
    pyExe = p
    pyHow = "registry (PEP 514)"
    Exit Function
  End If
  p = StorePython()
  If p <> "" Then
    pyExe = p
    pyHow = "Microsoft Store / Python install manager"
    Exit Function
  End If
  FindPython = False
End Function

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

' ---- main -----------------------------------------------------------------------------------------
Dim i, a, dryRun, extra, cmd, ex, line, outText, errText

If Not fso.FileExists(launcher) Then
  Say "ChartDesk's launcher is missing: " & launcher & vbCrLf & "Copy the whole ChartDesk folder again."
  WScript.Quit 1
End If

Dim whichOnly
dryRun = False
whichOnly = False
extra = ""
For i = 0 To WScript.Arguments.Count - 1
  a = WScript.Arguments(i)
  If a = "--which-python" Then
    whichOnly = True
  Else
    If a = "--dry-run" Or a = "--no-browser" Then dryRun = True
    extra = extra & " " & QuoteArg(a)
  End If
Next

If Not FindPython() Then
  Say "ChartDesk needs Python 3.9 or newer, and none was found on this computer." & vbCrLf & vbCrLf & _
      "Install it from https://www.python.org/downloads/ (tick ""Add python.exe to PATH"" in the " & _
      "installer), then start ChartDesk again."
  WScript.Quit 6
End If

If whichOnly Then
  If isConsole Then
    WScript.StdOut.WriteLine "PYTHON " & pyExe & pyArgs & "  (" & pyHow & ")"
  Else
    MsgBox "PYTHON " & pyExe & pyArgs & "  (" & pyHow & ")", vbInformation, "ChartDesk"
  End If
  WScript.Quit 0
End If

cmd = QuoteArg(pyExe) & pyArgs & " " & QuoteArg(launcher) & extra
sh.CurrentDirectory = root

If Not dryRun Then
  ' hidden (window style 0), not waited for: launch.py reports its own errors (--gui)
  sh.Run cmd & " --gui", 0, False
  WScript.Quit 0
End If

' --dry-run: run launch.py with its output captured and pass that output on
If isConsole Then WScript.StdOut.WriteLine "PYTHON " & pyExe & pyArgs & "  (" & pyHow & ")"
Set ex = sh.Exec(cmd)
ex.StdIn.Close
outText = ""
Do Until ex.StdOut.AtEndOfStream
  line = ex.StdOut.ReadLine
  If isConsole Then
    WScript.StdOut.WriteLine line
  Else
    outText = outText & line & vbCrLf
  End If
Loop
errText = ex.StdErr.ReadAll
Do While ex.Status = 0
  WScript.Sleep 20
Loop
If isConsole Then
  If errText <> "" Then WScript.StdErr.Write errText
Else
  MsgBox "PYTHON " & pyExe & pyArgs & "  (" & pyHow & ")" & vbCrLf & outText & errText, _
         vbInformation, "ChartDesk (dry run)"
End If
WScript.Quit ex.ExitCode
