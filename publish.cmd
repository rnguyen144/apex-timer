@echo off
rem Publishes the code to your Expo account, so the phone opens it without the PC. Set up once as the README says.
set "PATH=%~dp0..\tools\node22;%PATH%"
cd /d "%~dp0"
node tools\firmware.mjs || goto :fail
call npm run -s typecheck || goto :fail
call npm run -s test || goto :fail
set "MSG=%*"
rem with or without quotes around it
if defined MSG set "MSG=%MSG:"=%"
if not defined MSG set "MSG=update"
node tools\bump.mjs || goto :fail
call npx eas-cli@latest update --branch main --environment production --message "%MSG%" --non-interactive || goto :fail
type src\version.ts | findstr VERSION
echo Published. Close and reopen Apex in Expo Go to get it. Setup shows the version.
exit /b 0
:fail
echo NOT published: fix the error above first.
exit /b 1
