@echo off
setlocal
if not defined ALT_LAB_ROOT set "ALT_LAB_ROOT=%USERPROFILE%\.alt-theory\lab"
if not defined ALT_LAB_DATA set "ALT_LAB_DATA=%ALT_LAB_ROOT%\data"
if not defined ALT_LAB_PI set "ALT_LAB_PI=%ALT_LAB_ROOT%\pi-agent"
if not defined ALT_THEORY_CLI set "ALT_THEORY_CLI=D:\llm-theo\public\alt-theory\dist\win-unpacked\alt-theory.cmd"
set "PI_CODING_AGENT_DIR=%ALT_LAB_PI%"
set "ALT_LAB_CLI=%ALT_THEORY_CLI%"
set "ALT_THEORY_CLI_PREFIX=alt-lab"

if /i "%~1"=="env" (
  echo root    ^| %ALT_LAB_ROOT%
  echo dataDir ^| %ALT_LAB_DATA%
  echo piDir   ^| %ALT_LAB_PI%
  echo cli     ^| %ALT_LAB_CLI%
  exit /b 0
)

if not exist "%ALT_LAB_CLI%" (
  echo Alt Theory CLI not found at %ALT_LAB_CLI%
  echo Set ALT_THEORY_CLI to the installed alt-theory.cmd path and retry.
  exit /b 1
)

if /i "%~1"=="gui" goto open-gui

rem sync-config is handled by the product CLI (alt-theory sync-config), so
rem startup seeding and manual sync share one implementation and one default scope.
call "%ALT_LAB_CLI%" --data-dir "%ALT_LAB_DATA%" %*
exit /b %errorlevel%

:open-gui
call "%ALT_LAB_CLI%" --data-dir "%ALT_LAB_DATA%" open
exit /b %errorlevel%
