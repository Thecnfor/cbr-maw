# CBR-MAW 全门禁校验（Windows 原生 PowerShell 对等脚本，docs/09 §7）
# 用法：pwsh packaging/verify_all.ps1 [-Quick]
param(
  [switch]$Quick
)

$ErrorActionPreference = 'Continue'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $Root

$Pass = 0
$Fail = 0
$Skip = 0
$Failed = [System.Collections.Generic.List[string]]::new()

function Invoke-Gate([string]$Name, [scriptblock]$Block) {
  Write-Host "`n▶ $Name" -ForegroundColor Cyan
  & $Block
  if ($LASTEXITCODE -eq 0) {
    Write-Host "✔ $Name" -ForegroundColor Green
    $script:Pass++
  } else {
    Write-Host "✘ $Name" -ForegroundColor Red
    $script:Fail++
    $script:Failed.Add($Name)
  }
}

# ---------- Dart / Flutter ----------
Invoke-Gate 'flutter analyze（零 error 零 warning）' { flutter analyze }
Invoke-Gate 'flutter test（app）' { Push-Location apps/desktop; try { flutter test } finally { Pop-Location } }

if (-not $Quick) {
  Invoke-Gate 'dart format 检查' { dart format --set-exit-if-changed . }
  Invoke-Gate 'packages 测试' { flutter test packages/design_system packages/a2ui_catalog }
  Invoke-Gate 'contracts 测试' { dart test packages/contracts_dart }
  Invoke-Gate '契约一致性（validate_contract）' { dart run tools/validate_contract.dart }
  Invoke-Gate '分层依赖（check_layers）' { dart run tools/check_layers.dart }
  Invoke-Gate '版本一致性（check_version）' { dart run tools/check_version.dart }
}

# ---------- Rust ----------
if (Test-Path services/kernel/Cargo.toml) {
  Invoke-Gate 'cargo fmt --check' { Push-Location services/kernel; try { cargo fmt --check } finally { Pop-Location } }
  Invoke-Gate 'cargo clippy -D warnings' { Push-Location services/kernel; try { cargo clippy -- -D warnings } finally { Pop-Location } }
  Invoke-Gate 'cargo test（Rust 内核）' { Push-Location services/kernel; try { cargo test } finally { Pop-Location } }
} else {
  Write-Host '⏭ Rust 内核未就绪，跳过' -ForegroundColor Yellow
  $Skip++
}

# ---------- Go ----------
if (Test-Path services/collector/go.mod) {
  Invoke-Gate 'go vet' { Push-Location services/collector; try { go vet ./... } finally { Pop-Location } }
  Invoke-Gate 'go test（采集器）' { Push-Location services/collector; try { go test ./... } finally { Pop-Location } }
} else {
  Write-Host '⏭ Go 采集器未就绪，跳过' -ForegroundColor Yellow
  $Skip++
}

Write-Host "`n═══ 门禁汇总 ═══" -ForegroundColor White
Write-Host "通过 $Pass · 失败 $Fail · 跳过 $Skip"
if ($Fail -gt 0) {
  Write-Host '失败项：'
  foreach ($f in $Failed) { Write-Host "  - $f" }
  exit 1
}
