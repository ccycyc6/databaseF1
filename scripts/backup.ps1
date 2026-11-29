# Daily full backup (custom format) + restore verification command
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dir = "$root\backups"
New-Item -ItemType Directory -Force $dir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd_HHmm'
$out = "$dir\f1_tpur_$stamp.dump"
& 'D:\postgreSQL\bin\pg_dump.exe' -U postgres -h 127.0.0.1 -Fc -f $out f1_tpur
Write-Host "backup -> $out"
Write-Host "restore test: createdb f1_tpur_restore; pg_restore -U postgres -d f1_tpur_restore --clean --if-exists $out"
