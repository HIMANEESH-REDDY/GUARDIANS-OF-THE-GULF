@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22+ is required. & pause & exit /b 1)
where npm.cmd >nul 2>nul || (echo npm is required. & pause & exit /b 1)
if not exist node_modules\.bin\vite.cmd (
  call npm.cmd ci
  if errorlevel 1 (echo Dependency installation failed. Check network and npm access. & pause & exit /b 1)
)
call npm.cmd run dev -- --host 127.0.0.1 --open
pause
