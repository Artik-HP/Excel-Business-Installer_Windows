<#
.SYNOPSIS
  Отпечаток каталога данных (профиль закрытой программы) и сверка с прежним отпечатком: все прежние таблицы и файлы
  настроек должны совпасть, журнал audit может только пополниться (запись о миграции). Профиль не меняется.
  Шаги I3, I7, I8, I10 плана.

.PARAMETER Label
  Метка нового отпечатка: results\fp-<метка>.json, результат сверки — results\compare-<метка>.txt.
.PARAMETER Against
  С каким отпечатком сверять (метка прежнего fp-<метка>.json). По умолчанию: I3, если он есть, иначе seed;
  с -Backup — seed.
.PARAMETER Backup
  Сверять не профиль, а самую новую копию backups\pre-migration-*: она должна быть равна состоянию до обновления.

.EXAMPLE
  .\kit\04-Compare-Profile.ps1 -Label I3                 # после запуска 0.4.10: что он изменил (ожидается: ничего в таблицах)
  .\kit\04-Compare-Profile.ps1 -Label I7 -Against I3     # после первого запуска новой версии
  .\kit\04-Compare-Profile.ps1 -Label I8 -Backup         # копия перед миграцией
#>
param(
  [Parameter(Mandatory = $true)][string]$Label,
  [string]$Against = '',
  [switch]$Backup,
  [string]$Profile = ''
)
. (Join-Path $PSScriptRoot 'common.ps1')
Test-Label $Label
if (-not $Profile) { $Profile = $SFProfile }
if (Get-StoreFlowProcesses) { Write-Host 'Отказ: программа StoreFlow запущена. Закройте её (профиль нельзя снимать «на лету»).'; exit 1 }
if (-not (Test-Path -LiteralPath (Join-Path $Profile 'storeflow.sqlite'))) { Write-Host "Нет базы в $Profile"; exit 1 }

if (-not $Against) {
  if ($Backup) { $Against = 'seed' }
  elseif (Test-Path -LiteralPath (Join-Path $SFResults 'fp-I3.json')) { $Against = 'I3' }
  else { $Against = 'seed' }
}
$baseline = Join-Path $SFResults "fp-$Against.json"
if (-not (Test-Path -LiteralPath $baseline)) { Write-Host "Нет прежнего отпечатка $baseline (его снимает 02-Seed-Profile.ps1 или этот скрипт с меткой $Against)"; exit 1 }

$subject = $Profile
if ($Backup) {
  $backups = Join-Path $Profile 'backups'
  $list = @(Get-ChildItem -LiteralPath $backups -File -Filter 'pre-migration-*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  Write-Host "Копии перед миграцией в ${backups}: $($list.Count)"
  foreach ($b in $list) { Write-Host ("   {0}  {1} Б" -f $b.Name, $b.Length) }
  $pick = $list | Where-Object { $_.Name -like '*.sqlite' } | Select-Object -First 1
  if (-not $pick) { Write-Host 'Копии pre-migration-*.sqlite нет: сверять нечего.'; exit 1 }
  $subject = Join-Path $SFResults "bk-$Label"
  if (Test-Path -LiteralPath $subject) { Remove-Item -LiteralPath $subject -Recurse -Force }
  New-Item -ItemType Directory -Path $subject | Out-Null
  Copy-Item -LiteralPath $pick.FullName -Destination (Join-Path $subject 'storeflow.sqlite')
  Write-Host "Проверяется копия: $($pick.Name)"
}

$fpOut = Join-Path $SFResults "fp-$Label.json"
$report = Join-Path $SFResults "compare-$Label.txt"
Write-Host "Сверка «$Label» с отпечатком «$Against»:"
$lines = @(& $SFNode $SFFingerprint $subject --out $fpOut --compare $baseline --append-only audit)
$code = $LASTEXITCODE
$lines | ForEach-Object { Write-Host "  $_" }
Write-Utf8 $report (($lines + "exit=$code") -join "`r`n")
Write-Host ('Итог: ' + $(if ($code -eq 0) { 'ОК' } else { 'РАСХОЖДЕНИЯ — остановиться, сохранить results и ничего не чинить' }) + "  (отчёт: $report)")
exit $code
