# Общие определения для скриптов папки kit (подключается точкой: . (Join-Path $PSScriptRoot 'common.ps1')).
# Рассчитано на Windows PowerShell 5.1 и обычную (не администраторскую) консоль тестового пользователя.
$ErrorActionPreference = 'Stop'
$SF = Split-Path -Parent $PSScriptRoot
$SFNode = Join-Path $SF 'tools\node\node.exe'
$SFFingerprint = Join-Path $SF 'repo\scripts\profile-fingerprint.mjs'
$SFResults = if ($env:SF_RESULTS_DIR) { $env:SF_RESULTS_DIR } else { Join-Path $SF 'results' }
$SFProfile = Join-Path $env:APPDATA 'storeflow-desktop'
$SFPrograms = Join-Path $env:LOCALAPPDATA 'Programs'
if (-not (Test-Path -LiteralPath $SFResults)) { New-Item -ItemType Directory -Path $SFResults | Out-Null }
# Встроенный Node.js нужен для smoke.mjs и profile-fingerprint.mjs; в PATH он добавляется только для этого процесса.
$env:Path = (Split-Path -Parent $SFNode) + ';' + $env:Path

function Write-Utf8([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding $false))
}
function Get-Sha([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Get-StoreFlowProcesses {
  @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'StoreFlow*' })
}
function Read-Sums {
  $file = Join-Path $SF 'SHA256SUMS.txt'
  if (-not (Test-Path -LiteralPath $file)) { throw "Нет файла $file" }
  $table = @{}
  foreach ($line in [IO.File]::ReadAllLines($file)) {
    if ($line -match '^([0-9A-Fa-f]{64}) \*(.+)$') { $table[$Matches[2]] = $Matches[1].ToUpperInvariant() }
  }
  return $table
}
function Test-Label([string]$Label) {
  if ($Label -notmatch '^[A-Za-z0-9._-]{1,40}$') { throw 'Метка: латиница, цифры, точка, дефис и подчёркивание, до 40 знаков (например I4 или after-upgrade).' }
}
