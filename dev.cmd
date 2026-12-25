@echo off
rem Starts the dev server. Scan the QR code with the phone (iPhone: Camera app; Android: Expo Go). Ctrl+C to stop.
set "PATH=%~dp0..\tools\node22;%PATH%"
cd /d "%~dp0"
if not exist node_modules call npm install
npx expo start --lan
