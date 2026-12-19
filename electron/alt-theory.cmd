@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0AltTheory.exe" "%~dp0resources\app.asar\electron\cli.cjs" %*
exit /b %errorlevel%
