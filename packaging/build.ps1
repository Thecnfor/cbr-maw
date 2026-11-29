# CBR-MAW Windows 原生 MSVC 构建脚本（docs/09 §7.2）
# 用法：pwsh packaging/build.ps1 [-SidecarsOnly]
param(
  [switch]$SidecarsOnly
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root

if (-not (Test-Path VERSION)) {
  throw '缺少根 VERSION 文件（应用版本唯一真源）'
}
$Version = (Get-Content VERSION -Raw).Trim()
$SidecarOut = Join-Path $Root 'packaging/sidecars'
New-Item -ItemType Directory -Force -Path $SidecarOut | Out-Null

Write-Host "[build] collector.exe (Go) -> $SidecarOut\collector.exe" -ForegroundColor Cyan
Push-Location services/collector
try {
  go build -trimpath -ldflags "-s -w -X main.version=$Version" -o "$SidecarOut\collector.exe" ./cmd/collector
  if ($LASTEXITCODE -ne 0) { throw 'go build 失败' }
} finally {
  Pop-Location
}

Write-Host "[build] kernel.exe (Rust MSVC) -> $SidecarOut\kernel.exe" -ForegroundColor Cyan
Push-Location services/kernel
try {
  cargo build --release
  if ($LASTEXITCODE -ne 0) { throw 'cargo build --release 失败' }
  Copy-Item -Force 'target\release\cbr-kernel.exe' "$SidecarOut\kernel.exe"
} finally {
  Pop-Location
}

if (-not $SidecarsOnly) {
  Write-Host '[build] flutter build windows --release' -ForegroundColor Cyan
  Push-Location apps/desktop
  try {
    flutter build windows --release
    if ($LASTEXITCODE -ne 0) { throw 'flutter build windows --release 失败' }
  } finally {
    Pop-Location
  }
}

Write-Host "[build] 完成。应用版本 $Version" -ForegroundColor Green
