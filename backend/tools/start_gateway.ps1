# Jalankan server uji lokal (pengganti N8N) + menyajikan app (Windows PowerShell).
#   powershell -ExecutionPolicy Bypass -File tools\start_gateway.ps1
# Lalu buka http://127.0.0.1:8790/ di Chrome. API key = nilai -Key. Hentikan dengan Ctrl+C.
# Dengan N8N sungguhan: tambahkan -N8nUrl http://127.0.0.1:5678/webhook/ta-app
param([string]$Key = "kunci-uji", [string]$Db = "pbc_staging", [int]$Port = 8790, [string]$N8nUrl = "")
$ErrorActionPreference = "Stop"
$env:PGCLIENTENCODING = "UTF8"
$env:TA_APP_KEY = $Key
$env:PGDATABASE = $Db
$env:N8N_URL = $N8nUrl
if ($N8nUrl) { Write-Host "Mode: diteruskan ke N8N $N8nUrl" } else { Write-Host "Mode: langsung ke Postgres (tanpa N8N)" }
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path (Split-Path -Parent $root) "app\dist"
if (-not (Test-Path $app)) { throw "Folder app\dist tidak ditemukan di $app" }
$ip = (Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254*" } | Select-Object -First 1).IPAddress
Write-Host "Laptop : http://127.0.0.1:$Port/"
if ($ip) { Write-Host "Tablet : http://${ip}:$Port/   (WiFi yang sama; izinkan Node.js di firewall)" }
Write-Host "API key: $Key"
& node (Join-Path $root "tools\dev_gateway.mjs") $app $Port
