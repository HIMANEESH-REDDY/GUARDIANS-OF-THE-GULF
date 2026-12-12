@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22.16+ required. & pause & exit /b 1)
node --experimental-transform-types --experimental-loader ./tests/ais-loader.mjs scripts/check-ais.mjs
set result=%errorlevel%
pause
exit /b %result%
