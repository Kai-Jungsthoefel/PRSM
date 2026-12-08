@echo off
rem PRSM's command line for agents (src/main/cli.ts, built to out/main/cli.js).
rem In PRSM's terminals PRSM_NODE is PRSM's own Electron, which runs as Node here; elsewhere node.
setlocal
set "PRSM_CLI_JS=%~dp0..\..\out\main\cli.js"
if not defined PRSM_NODE goto node
set ELECTRON_RUN_AS_NODE=1
"%PRSM_NODE%" "%PRSM_CLI_JS%" %*
exit /b %ERRORLEVEL%
:node
node "%PRSM_CLI_JS%" %*
exit /b %ERRORLEVEL%
