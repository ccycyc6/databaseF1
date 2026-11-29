# Full offline-reproducible rebuild: raw snapshot -> processed parquet -> PostgreSQL -> video anchor
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path (Split-Path -Parent $root) '.venv\Scripts\python.exe'
if (!(Test-Path $py)) { $py = Join-Path $root '.venv\Scripts\python.exe' }
$env:PYTHONIOENCODING = 'utf-8'
& $py "$root\etl\fetch_openf1.py"
& $py "$root\etl\build_db.py"
& $py "$root\etl\find_video_anchor.py"
Write-Host 'done: database + video anchor are ready' -ForegroundColor Green