@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22+ required. & pause & exit /b 1)
call npm.cmd ci --fetch-retries=1 --fetch-timeout=30000
if errorlevel 1 goto fail
call npm.cmd run typecheck
if errorlevel 1 goto fail
call npm.cmd test
if errorlevel 1 goto fail
call npm.cmd run build
if errorlevel 1 goto fail
echo Build and automated tests passed. Live feeds and GPU rendering still require browser checks.
call npm.cmd run preview -- --host 127.0.0.1 --open
exit /b %errorlevel%
:fail
echo Verification failed. See the error above. No successful build is claimed.
pause
exit /b 1
