# Creates a TRUSTED local HTTPS certificate with mkcert, so the Android phone does not show a certificate warning.
# Usage:  powershell -ExecutionPolicy Bypass -File .\scripts\make-cert.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
if (-not (Get-Command mkcert -ErrorAction SilentlyContinue)) {
  Write-Host "mkcert is not installed. Run:  winget install FiloSottile.mkcert   then close and reopen PowerShell and run this script again." -ForegroundColor Red; exit 1
}
mkcert -install   # trusts the local CA on THIS laptop (a Windows prompt may appear)
$ips = @()
try { $ips = Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } | ForEach-Object { $_.IPv4Address.IPAddress } } catch { }
$certDir = Join-Path $root "certs"; New-Item -ItemType Directory -Force $certDir | Out-Null
$names = @("localhost", "127.0.0.1") + $ips
mkcert -key-file (Join-Path $certDir "key.pem") -cert-file (Join-Path $certDir "cert.pem") @names
$caroot = (mkcert -CAROOT)
Copy-Item (Join-Path $caroot "rootCA.pem") (Join-Path $certDir "rootCA.crt") -Force
Write-Host ""
Write-Host "Certificate made for: $($names -join ', ')" -ForegroundColor Green
Write-Host "Now install the CA on the Android phone:" -ForegroundColor Cyan
Write-Host "  1. Send  $certDir\\rootCA.crt  to the phone (USB, Drive, or email to yourself)."
Write-Host "  2. Phone: Settings > Security (or Security & privacy) > More security settings > Encryption & credentials > Install a certificate > CA certificate."
Write-Host "  3. Pick rootCA.crt and confirm the warning. (Exact menu names differ by phone brand.)"
Write-Host "  4. Restart run.ps1. If your Wi-Fi IP changes later, run this script again."
Write-Host "Never share the certs\\key.pem file." -ForegroundColor Yellow
