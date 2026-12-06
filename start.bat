@echo off
REM People Graph - double-click to start, then open http://127.0.0.1:8430
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
start "" http://127.0.0.1:8430
node server.mjs %*
pause
