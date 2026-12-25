@echo off
rem Puts the numbers into the picture. Select the video and its .ass overlay together and drop both on this file.
setlocal
set "VID=" & set "ASS="
:next
if "%~1"=="" goto ready
if /i "%~x1"==".ass" (set "ASS=%~f1") else (set "VID=%~f1")
shift
goto next
:ready
if not defined VID goto usage
if not defined ASS goto usage
set "FF=ffmpeg"
if exist "%~dp0..\..\tools\ffmpeg\ffmpeg.exe" set "FF=%~dp0..\..\tools\ffmpeg\ffmpeg.exe"
"%FF%" -version >nul 2>&1 || (echo ffmpeg is missing. Install it with:  winget install Gyan.FFmpeg & pause & exit /b 1)
rem ffmpeg reads the overlay by a plain name: Windows paths need awkward escaping inside a filter
set "WORK=%TEMP%\apex-overlay-%RANDOM%"
mkdir "%WORK%" & copy /y "%ASS%" "%WORK%\o.ass" >nul
for %%F in ("%VID%") do set "OUT=%%~dpnF-apex.mp4"
pushd "%WORK%"
"%FF%" -hide_banner -y -i "%VID%" -vf ass=o.ass -c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p -c:a aac -b:a 192k "%OUT%"
set "ERR=%ERRORLEVEL%"
popd
rmdir /s /q "%WORK%"
if not "%ERR%"=="0" (echo Something went wrong, see above. & if not defined NOPAUSE pause & exit /b 1)
echo Done: %OUT%
if not defined NOPAUSE pause
exit /b 0
:usage
echo Select the video and its .ass overlay together and drop both on this file.
if not defined NOPAUSE pause
exit /b 1
