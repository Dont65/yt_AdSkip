<#
  Downloads local Tesseract.js assets (library, worker, WASM core, Russian language data)
  into the vendor\ folder. Works on Windows PowerShell 5.1 and PowerShell 7+.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\download-tesseract.ps1 [-Force]
#>
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # progress bar makes Invoke-WebRequest very slow on PS 5.1
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$version = '5.1.1'
$projectDir = Split-Path -Parent $PSScriptRoot
$vendorDir = Join-Path $projectDir 'vendor'
$langDir = Join-Path $vendorDir 'lang-data'
New-Item -ItemType Directory -Force -Path $langDir | Out-Null

$assets = @(
  @{ Path = Join-Path $vendorDir 'tesseract.min.js'; MinBytes = 30000; Urls = @(
      "https://unpkg.com/tesseract.js@$version/dist/tesseract.min.js",
      "https://cdn.jsdelivr.net/npm/tesseract.js@$version/dist/tesseract.min.js") },
  @{ Path = Join-Path $vendorDir 'worker.min.js'; MinBytes = 50000; Urls = @(
      "https://unpkg.com/tesseract.js@$version/dist/worker.min.js",
      "https://cdn.jsdelivr.net/npm/tesseract.js@$version/dist/worker.min.js") },
  @{ Path = Join-Path $vendorDir 'tesseract-core.wasm.js'; MinBytes = 1000000; Urls = @(
      "https://unpkg.com/tesseract.js-core@$version/tesseract-core.wasm.js",
      "https://cdn.jsdelivr.net/npm/tesseract.js-core@$version/tesseract-core.wasm.js") },
  @{ Path = Join-Path $langDir 'rus.traineddata.gz'; MinBytes = 1000000; Urls = @(
      "https://tessdata.projectnaptha.com/4.0.0/rus.traineddata.gz",
      "https://cdn.jsdelivr.net/npm/@tesseract.js-data/rus@1.0.0/4.0.0/rus.traineddata.gz") }
)

$failed = 0
foreach ($asset in $assets) {
  $name = Split-Path -Leaf $asset.Path
  if (-not $Force -and (Test-Path $asset.Path) -and ((Get-Item $asset.Path).Length -ge $asset.MinBytes)) {
    Write-Host "[skip] $name already present (use -Force to re-download)"
    continue
  }
  $done = $false
  foreach ($url in $asset.Urls) {
    $tmp = "$($asset.Path).part"
    try {
      Write-Host "[get ] $name  <-  $url"
      Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing
      if ((Get-Item $tmp).Length -lt $asset.MinBytes) { throw "file is too small, probably an error page" }
      Move-Item -Force $tmp $asset.Path
      $done = $true
      break
    } catch {
      Write-Warning "failed: $($_.Exception.Message)"
      if (Test-Path $tmp) { Remove-Item -Force $tmp }
    }
  }
  if (-not $done) { $failed++; Write-Host "[FAIL] $name" -ForegroundColor Red }
}

if ($failed -gt 0) {
  Write-Host "`nDownload finished with $failed error(s). Check your internet connection / proxy and run again." -ForegroundColor Red
  exit 1
}
Write-Host "`nDone. Tesseract.js $version assets are in: $vendorDir" -ForegroundColor Green
