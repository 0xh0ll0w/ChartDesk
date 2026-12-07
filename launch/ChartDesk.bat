@echo off
rem ChartDesk.bat - start ChartDesk in a visible console window (plan item 11).
rem For troubleshooting: the server's output shows in this window, and closing the window (or
rem Ctrl+C) stops the server this window started. ChartDesk.vbs does the same with no window.
rem
rem Optional arguments, passed on to launch.py (a double-click uses the defaults):
rem   --port N          port (default 8086)
rem   --userdata DIR    data folder (default: userdata\ in the ChartDesk folder)
rem   --dry-run         start the server if needed, then print what would be opened instead of
rem                     opening it (alias --no-browser)
rem   --server-only     start the server if needed and open nothing
rem   --which-python    only say which Python would be used, then stop (exit 6 when none)
rem
rem Python is looked for in this order; the first one found is used:
rem   1. python.exe on PATH
rem   2. the py launcher (py.exe on PATH, in %WINDIR%, or in %LOCALAPPDATA%\Programs\Python\Launcher),
rem      run as "py -3"
rem   3. the newest Python 3.9 or newer registered in the registry (PEP 514), the same one
rem      ChartDesk.vbs picks there (python.exe where the VBS takes pythonw.exe)
rem   4. the Microsoft Store / Python install manager alias, only when a Python package is really
rem      installed (without one the alias just opens the Store); steps 1 and 2 skip it for that reason
rem Exit codes: 6 no Python found, otherwise launch.py's (see launch.py).
setlocal EnableExtensions DisableDelayedExpansion
title ChartDesk
set "CD_LAUNCH=%~dp0launch.py"
set "CD_PY="
set "CD_PYARG="

for /f "delims=" %%P in ('where python.exe 2^>nul') do if not defined CD_PY call :plain "%%~P"
if not defined CD_PY for /f "delims=" %%P in ('where py.exe 2^>nul') do if not defined CD_PY call :pylauncher "%%~P"
if not defined CD_PY call :pylauncher "%WINDIR%\py.exe"
if not defined CD_PY call :pylauncher "%LOCALAPPDATA%\Programs\Python\Launcher\py.exe"
if not defined CD_PY call :registry
if not defined CD_PY for /f "delims=" %%P in ('where python.exe 2^>nul') do if not defined CD_PY call :alias "%%~P"
if not defined CD_PY goto :nopython
if not "%~1"=="--which-python" goto :run
echo PYTHON %CD_PY% %CD_PYARG%
exit /b 0

:run
"%CD_PY%" %CD_PYARG% "%CD_LAUNCH%" --console %*
exit /b %ERRORLEVEL%

:nopython
echo ChartDesk needs Python 3.9 or newer, and none was found on this computer.
echo Install it from https://www.python.org/downloads/ (tick "Add python.exe to PATH" in the
echo installer), then start ChartDesk again.
pause
exit /b 6

:plain
rem python.exe from PATH, unless it is a WindowsApps alias (those are tried last, by :alias);
rem the substitution below is case-insensitive: the text changes only if the path contains it
set "CD_CAND=%~1"
if not "%CD_CAND:\Microsoft\WindowsApps\=%"=="%CD_CAND%" goto :eof
if not exist "%~1" goto :eof
set "CD_PY=%~1"
goto :eof

:pylauncher
set "CD_CAND=%~1"
if not "%CD_CAND:\Microsoft\WindowsApps\=%"=="%CD_CAND%" goto :eof
if not exist "%~1" goto :eof
set "CD_PY=%~1"
set "CD_PYARG=-3"
goto :eof

:registry
rem PEP 514: the newest registered Python 3.9 or newer whose python.exe exists, looked for in HKCU
rem then HKLM, each in the 64-bit and the 32-bit (WOW6432Node) view, the first one found winning a
rem tie: RegistryPython in ChartDesk.vbs makes the same choice. /reg:64 reads the 64-bit view even
rem when this runs in a 32-bit cmd.exe.
if "%CHARTDESK_TEST_NO_REGISTRY%"=="1" goto :eof
set "CD_BESTVER=308"
for %%H in (HKCU HKLM) do for %%B in ("Software\Python\PythonCore" "Software\WOW6432Node\Python\PythonCore") do (
  for /f "delims=" %%K in ('reg query "%%H\%%~B" /reg:64 2^>nul ^| findstr /b /i /c:"HKEY_"') do call :regtag "%%K"
)
goto :eof

:regtag
rem %1 is one PythonCore subkey (...\PythonCore\3.14, \3.12-32, \3.13t). Its tag counts as
rem major*100 + minor, the minor being the digits it starts with (VersionNumber in the VBS); a
rem newer one replaces CD_PY only when its python.exe exists
set "CD_TAG=%~nx1"
set "CD_MAJ="
set "CD_MIN="
set "CD_VER="
for /f "tokens=1,2 delims=." %%a in ("%CD_TAG%") do (
  call :leaddigits "%%a" CD_MAJ
  if not defined CD_REST call :leaddigits "%%b" CD_MIN
)
if not defined CD_MAJ goto :eof
if not defined CD_MIN goto :eof
set /a "CD_VER=CD_MAJ*100+CD_MIN" 2>nul
if not defined CD_VER goto :eof
if %CD_VER% leq %CD_BESTVER% goto :eof
call :regexe "%~1\InstallPath"
if not defined CD_EXE goto :eof
set "CD_PY=%CD_EXE%"
set "CD_BESTVER=%CD_VER%"
goto :eof

:regexe
rem CD_EXE: ExecutablePath of key %1 when that file exists, else python.exe in the folder its
rem default value names (the VBS: WindowedExecutablePath, else pythonw.exe or python.exe there)
set "CD_EXE="
call :regsz "%~1" "/v ExecutablePath"
if defined CD_SZ if exist "%CD_SZ%" set "CD_EXE=%CD_SZ%"
if defined CD_EXE goto :eof
call :regsz "%~1" "/ve"
if not defined CD_SZ goto :eof
if "%CD_SZ:~-1%"=="\" set "CD_SZ=%CD_SZ:~0,-1%"
if exist "%CD_SZ%\python.exe" set "CD_EXE=%CD_SZ%\python.exe"
goto :eof

:regsz
rem CD_SZ: the REG_SZ value %2 ("/v Name" or "/ve") of key %1, undefined when there is none
set "CD_SZ="
set "CD_LINE="
for /f "delims=" %%L in ('reg query "%~1" %~2 /reg:64 2^>nul ^| findstr /c:"    REG_SZ    "') do if not defined CD_LINE set "CD_LINE=%%L"
if not defined CD_LINE goto :eof
set "CD_SZ=%CD_LINE:*    REG_SZ    =%"
goto :eof

:leaddigits
rem %2 = the number made of the decimal digits %1 starts with (undefined when there are none),
rem without leading zeros so that set /a does not read it as octal; CD_REST = what follows them
set "%~2="
set "CD_REST=%~1"
set "CD_DIG="
:leaddigits_next
if not defined CD_REST goto :leaddigits_end
for %%D in (0 1 2 3 4 5 6 7 8 9) do if "%CD_REST:~0,1%"=="%%D" (
  set "CD_DIG=%CD_DIG%%%D"
  set "CD_REST=%CD_REST:~1%"
  goto :leaddigits_next
)
:leaddigits_end
if not defined CD_DIG goto :eof
for /f "tokens=* delims=0" %%Z in ("%CD_DIG%") do set "CD_DIG=%%Z"
rem (an all-zero "0" or "00" comes out of that empty)
if not defined CD_DIG set "CD_DIG=0"
set "%~2=%CD_DIG%"
goto :eof

:alias
rem an alias only opens the Microsoft Store unless a Python package is really installed
if exist "%~dp1PythonSoftwareFoundation.Python*" set "CD_PY=%~1"
goto :eof
