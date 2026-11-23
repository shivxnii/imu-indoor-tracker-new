# Starts the IMU Indoor Tracker dev server (HTTPS) on Windows.
# Usage:  powershell -ExecutionPolicy Bypass -File .\run.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$front = Join-Path $root "frontend"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js 18 or newer is required. Install it with:  winget install OpenJS.NodeJS.LTS" -ForegroundColor Red
  Write-Host "Then close and reopen PowerShell and run this script again."
  exit 1
}
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 18) { Write-Host "Node.js $major found. Version 18 or newer is required." -ForegroundColor Red; exit 1 }

# Read PORT from .env if present
$port = 5173
$envFile = Join-Path $root ".env"
if (Test-Path $envFile) {
  $m = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' | Select-Object -First 1
  if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
}

Set-Location $front
$viteCmd = Join-Path $front "node_modules\\.bin\\vite.cmd"
if (-not (Test-Path $viteCmd)) {
  Write-Host "Frontend dependencies are missing or incomplete. Installing them now..." -ForegroundColor Cyan
  if (Test-Path (Join-Path $front "package-lock.json")) { npm ci } else { npm install }
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Dependency installation failed. Check your internet connection, then run: cd frontend; npm install" -ForegroundColor Red
    exit 1
  }
}
if (-not (Test-Path $viteCmd)) {
  Write-Host "Vite is still missing. Run 'npm install' inside the frontend folder." -ForegroundColor Red
  exit 1
}

# --- Windows Firewall: allow the phone to reach the server (Private networks only) ---
$ruleName = "IMU Indoor Tracker $port"
$hasRule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if (-not $hasRule) {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($isAdmin) {
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private | Out-Null
    Write-Host "Firewall rule added for TCP $port (Private networks)." -ForegroundColor Green
  } else {
    Write-Host "If the phone cannot connect, run this once in an ADMINISTRATOR PowerShell:" -ForegroundColor Yellow
    Write-Host "  New-NetFirewallRule -DisplayName '$ruleName' -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Private" -ForegroundColor Yellow
  }
}

# --- Find the laptop's Wi-Fi/LAN address (prefer the adapter that has a default gateway) ---
$ips = @()
try {
  $ips = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } | ForEach-Object { $_.IPv4Address.IPAddress }
} catch { }
if (-not $ips) {
  $ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -ExpandProperty IPAddress
}
$certDir = Join-Path $root "certs"
$trusted = (Test-Path (Join-Path $certDir "cert.pem")) -and (Test-Path (Join-Path $certDir "key.pem"))

Write-Host ""
Write-Host "LAPTOP MONITOR (open this on the laptop):  https://localhost:$port/#monitor" -ForegroundColor Green
foreach ($ip in $ips) { Write-Host "PHONE (same Wi-Fi, open in Chrome):        https://${ip}:$port" -ForegroundColor Green }
if ($trusted) { Write-Host "Trusted certificate found in .\certs (made by scripts\make-cert.ps1)." -ForegroundColor DarkGray }
else { Write-Host "Self-signed certificate: on the phone press Advanced > Proceed once. For a trusted certificate run scripts\make-cert.ps1." -ForegroundColor DarkGray }
Write-Host "Press Ctrl+C to stop." -ForegroundColor DarkGray
Write-Host ""
npm run dev
