@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "_APPMODE_EXIT=1"
pushd "%~dp0" || goto :failed

if not exist ".\start.local.bat" goto :launch
rem Read optional local settings as UTF-8, then restore the caller's code page.
set "_APPMODE_CP="
for /f "tokens=2 delims=:" %%C in ('chcp') do set "_APPMODE_CP=%%C"
if defined _APPMODE_CP chcp 65001 >nul
call ".\start.local.bat"
if defined _APPMODE_CP chcp %_APPMODE_CP% >nul

:launch
set "_APPMODE_ARGUMENT=%~1"
set "_APPMODE_EXTRA_ARG=%~2"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File ".\tools\start.ps1"
set "_APPMODE_EXIT=%ERRORLEVEL%"
popd
if "%_APPMODE_EXIT%"=="0" exit /b 0

:failed
setlocal EnableDelayedExpansion
if not "!APPMODE_NO_PAUSE!"=="1" pause >nul
exit /b %_APPMODE_EXIT%
