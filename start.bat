@echo off
setlocal

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH.
  echo Install Node.js 20 or newer, then run this file again.
  echo.
  pause
  exit /b 1
)

node src\index.js %*
set EXIT_CODE=%ERRORLEVEL%

echo.
if "%EXIT_CODE%"=="0" (
  echo Proxy stopped.
) else (
  echo [ERROR] Proxy exited with code %EXIT_CODE%.
)
pause
exit /b %EXIT_CODE%
