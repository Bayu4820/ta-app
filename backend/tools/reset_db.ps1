# Bangun ulang database uji dari nol (Windows PowerShell).
#   powershell -ExecutionPolicy Bypass -File tools\reset_db.ps1            akun staging, PIN awal ACAK (tampil sekali)
#   powershell -ExecutionPolicy Bypass -File tools\reset_db.ps1 -Test      MODE UJI: PIN uji tetap, hanya untuk uji otomatis di laptop
#   powershell -ExecutionPolicy Bypass -File tools\reset_db.ps1 -Db nama_db
# PERINGATAN: database dengan nama itu DIHAPUS lalu dibuat ulang (koneksi lain, mis. N8N/pgAdmin, diputus). Jangan pakai nama database produksi.
param([string]$Db = "pbc_staging", [switch]$Test)
$ErrorActionPreference = "Stop"
$env:PGCLIENTENCODING = "UTF8"
$env:PGOPTIONS = "-c client_min_messages=warning"   # sembunyikan NOTICE agar PowerShell tidak menganggapnya error
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
  throw "psql tidak ditemukan. Jalankan dulu: `$env:Path += ';C:\Program Files\PostgreSQL\18\bin'  (sesuaikan versi)"
}
Set-Location (Split-Path -Parent $PSScriptRoot)
& psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "DROP DATABASE IF EXISTS $Db WITH (FORCE)" -c "CREATE DATABASE $Db"
if ($LASTEXITCODE -ne 0) { throw "Gagal membuat database $Db (cek PGUSER/PGPASSWORD/PGPORT)" }
foreach ($f in @("sql\01_schema.sql", "sql\02_reference_data.sql", "sql\03_api.sql", "sql\04_views_roles.sql")) {
  & psql -X -q -v ON_ERROR_STOP=1 -d $Db -f $f
  if ($LASTEXITCODE -ne 0) { throw "Gagal menjalankan $f" }
}
if ($Test) {
  & psql -X -q -v ON_ERROR_STOP=1 -d $Db -f sql\05_staging_seed.sql | Out-Null
  & psql -X -q -v ON_ERROR_STOP=1 -d $Db -f tests\test_pins.sql
  if ($LASTEXITCODE -ne 0) { throw "Gagal menyiapkan PIN uji" }
  Write-Host "OK: $Db siap (MODE UJI: PIN uji tetap - jangan dibuka ke orang lain)" -ForegroundColor Yellow
} else {
  & psql -X -q -v ON_ERROR_STOP=1 -d $Db -f sql\05_staging_seed.sql
  if ($LASTEXITCODE -ne 0) { throw "Gagal menjalankan sql\05_staging_seed.sql" }
  Write-Host "OK: $Db siap" -ForegroundColor Green
}
