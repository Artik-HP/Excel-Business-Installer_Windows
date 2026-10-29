<#
.SYNOPSIS
  Упаковывает папку results (журналы, отпечатки, снимки состояния, снимки экрана, RESULTS.md) в один ZIP для переноса
  обратно на основной компьютер. Ничего не удаляет и не отправляет.

.EXAMPLE
  .\kit\05-Collect-Results.ps1
#>
param([string]$Out = '')
. (Join-Path $PSScriptRoot 'common.ps1')
$items = @(Get-ChildItem -LiteralPath $SFResults -Force)
if (-not $items.Count) { Write-Host "Папка $SFResults пуста: собирать нечего."; exit 1 }
if (-not $Out) { $Out = Join-Path $SF ('sf5-results-{0}-{1}.zip' -f $env:COMPUTERNAME, (Get-Date -Format 'yyyyMMdd-HHmm')) }
if (Test-Path -LiteralPath $Out) { Write-Host "Файл уже есть: $Out"; exit 1 }
Compress-Archive -Path (Join-Path $SFResults '*') -DestinationPath $Out
$file = Get-Item -LiteralPath $Out
Write-Host ('Собрано: {0} ({1:N1} МБ, файлов в results: {2})' -f $file.FullName, ($file.Length / 1MB), @(Get-ChildItem -LiteralPath $SFResults -Recurse -File).Count)
Write-Host ('SHA-256: ' + (Get-Sha $Out))
Write-Host 'Перенесите ZIP на основной компьютер и распакуйте в audit-evidence\20261026-v5-0-0\upgrade-vm\.'
