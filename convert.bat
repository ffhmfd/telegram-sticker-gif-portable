@echo off
setlocal

set "ROOT=%~dp0"
set "NODE=%ROOT%runtime\node\node.exe"
set "APP=%ROOT%app\index.js"

if not exist "%NODE%" (
  echo [ERROR] Missing portable Node runtime.
  echo Please run setup-portable.ps1 first.
  pause
  exit /b 1
)

if not exist "%ROOT%vendor\ffmpeg\ffmpeg.exe" (
  echo [ERROR] Missing portable FFmpeg.
  echo Please run setup-portable.ps1 first.
  pause
  exit /b 1
)

set "PLAYWRIGHT_BROWSERS_PATH=0"

if "%~1"=="" set "NEED_PAUSE=1"
"%NODE%" "%APP%" %*
set "EXIT_CODE=%ERRORLEVEL%"

if defined NEED_PAUSE pause
exit /b %EXIT_CODE%
