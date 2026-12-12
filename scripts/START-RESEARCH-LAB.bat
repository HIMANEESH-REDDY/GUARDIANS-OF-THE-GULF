@echo off
setlocal
cd /d "%~dp0.."
where node >nul 2>&1 || (echo Node.js 22 required. & exit /b 1)
where python >nul 2>&1 || (echo Python 3.11 required. & exit /b 1)
if not exist frontend\node_modules\vite\package.json (
  pushd frontend
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 (popd & exit /b 1)
  popd
)
python -c "import torch, PIL, numpy, fastapi, uvicorn" || (echo Install research_lab\requirements.txt in your Python environment first. & exit /b 1)
pushd frontend
call npm.cmd run build
if errorlevel 1 (popd & exit /b 1)
popd
echo Open http://127.0.0.1:4176/?view=datasets in your browser.
python -c "import json,urllib.request; r=json.load(urllib.request.urlopen('http://127.0.0.1:4176/api/research/health',timeout=2)); assert r.get('engine')=='PyTorch CNN'" >nul 2>&1
if not errorlevel 1 (echo Local research service is already running. & exit /b 0)
python -m uvicorn research_lab.service:app --host 127.0.0.1 --port 4176
exit /b %errorlevel%
