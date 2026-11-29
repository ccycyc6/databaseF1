# Start the F1-TPUR demo web app on http://127.0.0.1:8000
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:PYTHONIOENCODING = 'utf-8'
$py = Join-Path (Split-Path -Parent $root) '.venv\Scripts\python.exe'
if (!(Test-Path $py)) { $py = Join-Path $root '.venv\Scripts\python.exe' }
& $py -m uvicorn app.main:app --host 127.0.0.1 --port 8000