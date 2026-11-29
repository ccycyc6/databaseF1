# Create the f1_tpur database, schema and roles (run as Windows admin, PostgreSQL trust auth)
$ErrorActionPreference = 'Stop'
$psql = 'D:\postgreSQL\bin\psql.exe'
$root = Split-Path -Parent $PSScriptRoot
$env:PGCLIENTENCODING = 'UTF8'
chcp 65001 > $null

$exists = (& $psql -U postgres -h 127.0.0.1 -tAc "SELECT 1 FROM pg_database WHERE datname='f1_tpur'").Trim()
if ($exists -ne '1') {
    & $psql -U postgres -h 127.0.0.1 -c "CREATE DATABASE f1_tpur WITH ENCODING 'UTF8' TEMPLATE template0"
}
& $psql -U postgres -h 127.0.0.1 -d f1_tpur -v ON_ERROR_STOP=1 -f "$root\db\schema.sql"
& $psql -U postgres -h 127.0.0.1 -d f1_tpur -v ON_ERROR_STOP=1 -f "$root\db\roles.sql"
& $psql -U postgres -h 127.0.0.1 -d f1_tpur -c "ALTER MATERIALIZED VIEW f1.mv_pu_reliability OWNER TO f1_app;"
& $psql -U postgres -h 127.0.0.1 -d f1_tpur -c "\dt f1.*"
