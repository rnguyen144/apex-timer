@echo off
rem Type check and tests, no phone needed.
set "PATH=%~dp0..\tools\node22;%PATH%"
cd /d "%~dp0"
call npm run -s typecheck && call npm run -s test
pause
