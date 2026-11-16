<#
.SYNOPSIS
  Шаг 4.3 плана: автоматическая приёмка пакетов (scripts\verify-release.ps1 из проекта): мастер установки с флажком ярлыка
  и без него, ярлыки, реестр, свойства EXE, дымовой запуск, удаление, тихое удаление, обновление поверх 0.4.10, Portable, MSI.
  Вывод сохраняется в results\verify-release.txt, снимки окон — в results\shots.

.DESCRIPTION
  ТОЛЬКО на чистой виртуальной машине / тестовой учётной записи, где StoreFlow не установлена и каталога
  %APPDATA%\storeflow-desktop ещё нет (запускайте ДО 02-Seed-Profile.ps1). Скрипт управляет окнами мастера:
  не трогайте мышь и клавиатуру, пока он работает (≈ 10–25 минут). -Check только показывает, что будет запущено.

.EXAMPLE
  .\kit\03-Verify-Release.ps1 -Check
  .\kit\03-Verify-Release.ps1 -ThisIsATestMachine
#>
param([switch]$ThisIsATestMachine, [switch]$Check)
. (Join-Path $PSScriptRoot 'common.ps1')
$script = Join-Path $SF 'repo\scripts\verify-release.ps1'
$build = Join-Path $SF 'build'
$version = (Get-Content -LiteralPath (Join-Path $SF 'repo\package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$msi = Join-Path $build "StoreFlow Business Manager $version.msi"
$baseline = Join-Path $SF 'baseline\StoreFlow-Setup-0.4.10.exe'
$shots = Join-Path $SFResults 'shots'
$log = Join-Path $SFResults 'verify-release.txt'

Write-Host "Скрипт:      $script"
Write-Host "Сборка:      $build"
Write-Host "MSI:         $msi"
Write-Host "Базовая:     $baseline"
Write-Host "Вывод:       $log"
Write-Host "Снимки:      $shots"
$missing = @($script, (Join-Path $build "StoreFlow-Setup-$version.exe"), (Join-Path $build "StoreFlow-Portable-$version.exe"), $msi, $baseline) | Where-Object { -not (Test-Path -LiteralPath $_) }
if ($missing) { Write-Host "Отказ: нет файлов: $($missing -join '; ')"; exit 1 }
if ($Check) { Write-Host 'Режим -Check: ничего не запущено.'; exit 0 }
if (-not $ThisIsATestMachine) {
  Write-Host 'Отказ: проверка УСТАНАВЛИВАЕТ и УДАЛЯЕТ программу. Запускайте только на тестовой машине и подтвердите ключом -ThisIsATestMachine.'
  exit 2
}
if (Get-StoreFlowProcesses) { Write-Host 'Отказ: запущена программа StoreFlow: закройте её.'; exit 1 }

New-Item -ItemType Directory -Force -Path $shots | Out-Null
Set-Location (Join-Path $SF 'repo')
Write-Host ''
Write-Host 'Не трогайте мышь и клавиатуру, пока идёт проверка.'
Start-Transcript -LiteralPath $log -Force | Out-Null
try {
  & $script -BuildDir $build -Msi $msi -Baseline $baseline -ShotDir $shots
  $code = $LASTEXITCODE
} finally { Stop-Transcript | Out-Null }
Write-Host "verify-release.ps1 завершён с кодом $code. Журнал: $log"
exit $code
