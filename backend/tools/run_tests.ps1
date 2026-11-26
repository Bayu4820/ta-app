# Jalankan 146 uji C1 di database uji, lalu kosongkan lagi databasenya (Windows PowerShell).
#   powershell -ExecutionPolicy Bypass -File tools\run_tests.ps1
param([string]$Db = "pbc_staging")
$ErrorActionPreference = "Stop"
$env:PGCLIENTENCODING = "UTF8"
Set-Location (Split-Path -Parent $PSScriptRoot)
& "$PSScriptRoot\reset_db.ps1" -Db $Db
& psql -X -q -d $Db -f tests\c1_tests.sql | Select-Object -Last 4
Write-Host "Membersihkan database setelah uji..."
& "$PSScriptRoot\reset_db.ps1" -Db $Db
