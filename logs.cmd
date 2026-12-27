@echo off
rem Receives the log from the app on the phone. In the app: Setup, Log to a PC, Find my PC.
title Apex log receiver
"%~dp0..\tools\node22\node.exe" "%~dp0tools\log-server.mjs" %*
pause
