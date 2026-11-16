<#
.SYNOPSIS
  Кладёт эталонный профиль (схема 11, синтетические данные) в %APPDATA%\storeflow-desktop ТЕСТОВОГО компьютера
  и снимает его отпечаток (results\fp-seed.json). Нужен для шагов I2 и I11 плана.

.DESCRIPTION
  Только для виртуальной машины / тестовой учётной записи: рабочий каталог данных программы будет заменён тестовым.
  Защита от случайного запуска на рабочем компьютере:
    * без явного ключа -ThisIsATestMachine ничего не делает;
    * если каталог назначения уже есть и не пуст, отказывается; с -Replace переименовывает его в <имя>.bak-<время>
      (ничего не удаляет);
    * отказывается, если запущена программа StoreFlow;
    * -Check — только показать, что было бы сделано (никаких записей).

.EXAMPLE
  .\kit\02-Seed-Profile.ps1 -ThisIsATestMachine -Check
  .\kit\02-Seed-Profile.ps1 -ThisIsATestMachine
  .\kit\02-Seed-Profile.ps1 -ThisIsATestMachine -Replace      # шаг I11: начать заново
#>
param(
  [switch]$ThisIsATestMachine,
  [switch]$Replace,
  [switch]$Check,
  [string]$Target = ''
)
. (Join-Path $PSScriptRoot 'common.ps1')
if (-not $Target) { $Target = $SFProfile }
$seed = Join-Path $SF 'seed'
$seedDb = Join-Path $seed 'storeflow.sqlite'

if (-not $ThisIsATestMachine -and -not $Check) {
  Write-Host 'Отказ: скрипт заменяет рабочий каталог данных программы тестовым профилем.'
  Write-Host 'Запускайте его только на виртуальной машине или в тестовой учётной записи и подтвердите ключом -ThisIsATestMachine.'
  exit 2
}
$problems = @()
if (Get-StoreFlowProcesses) { $problems += 'запущена программа StoreFlow: закройте её' }
$sums = Read-Sums
$expectedSha = $sums['seed\storeflow.sqlite']
if (-not (Test-Path -LiteralPath $seedDb)) { $problems += "нет эталонного профиля $seedDb" }
elseif ((Get-Sha $seedDb) -ne $expectedSha) { $problems += 'хэш seed\storeflow.sqlite не совпадает с SHA256SUMS.txt: пакет повреждён' }
$targetExists = Test-Path -LiteralPath $Target
$targetBusy = $targetExists -and (@(Get-ChildItem -LiteralPath $Target -Force -ErrorAction SilentlyContinue).Count -gt 0)
if ($targetBusy -and -not $Replace) { $problems += "каталог данных уже существует и не пуст: $Target (чтобы начать заново, добавьте -Replace; прежний будет переименован, не удалён)" }

Write-Host "Эталон:      $seedDb"
Write-Host "Назначение:  $Target"
Write-Host ('Действие:    ' + $(if ($problems.Count) { 'ОТКАЗ' } elseif ($targetBusy) { 'переименовать прежний каталог и скопировать эталон' } else { 'скопировать эталон' }))
foreach ($p in $problems) { Write-Host "  - $p" }
if ($problems.Count) { exit 1 }
if ($Check) { Write-Host 'Режим -Check: ничего не изменено.'; exit 0 }

if ($targetBusy) {
  $backup = $Target + '.bak-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
  Rename-Item -LiteralPath $Target -NewName (Split-Path -Leaf $backup)
  Write-Host "Прежний каталог переименован: $backup"
}
New-Item -ItemType Directory -Force -Path $Target | Out-Null
Get-ChildItem -LiteralPath $seed -Force | Copy-Item -Destination $Target -Recurse -Force
if ((Get-Sha (Join-Path $Target 'storeflow.sqlite')) -ne $expectedSha) { throw 'После копирования хэш базы не совпал с эталоном' }

$out = Join-Path $SFResults 'fp-seed.json'
& $SFNode $SFFingerprint $Target --out $out | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Отпечаток не снят (код $LASTEXITCODE)" }
$fp = Get-Content -LiteralPath $out -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Host ''
Write-Host ("Готово. Схема {0}; quick_check: {1}; нарушений внешних ключей: {2}" -f $fp.userVersion, ($fp.quickCheck -join ','), $fp.foreignKeyViolations)
Write-Host ("Позиций остатков {0}; остаток {1} шт.; стоимость {2} грн; документы: {3}" -f $fp.totals.positions, ($fp.totals.qty / 1000), ($fp.totals.value / 100), (($fp.totals.documentsByKind.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join ', '))
Write-Host "Отпечаток сохранён: $out"
