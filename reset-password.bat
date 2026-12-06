@echo off
rem Reset the People Graph password on this computer. Your people are not touched.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
node reset-password.mjs
pause
