param([string]$Label = 'baseline')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
$ev = Split-Path $PSScriptRoot -Parent
$stage = Join-Path $root ('local-work/stages/' + (Split-Path $ev -Leaf))
Set-Location -LiteralPath $root
$env:TEMP = Join-Path $stage 't'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
$steps = @()
foreach ($name in @('typecheck','lint','unit')) {
  $log = Join-Path $ev ('logs/' + $Label + '-' + $name + '.txt')
  if (Test-Path -LiteralPath $log) { throw 'Refusing to overwrite gate log' }
  $started = [DateTime]::UtcNow.ToString('o')
  if ($name -eq 'unit') { npm test -- --reporter=default --reporter=json "--outputFile=$ev/logs/$Label-unit.json" *> $log }
  else { npm run $name *> $log }
  $code = $LASTEXITCODE
  $steps += @{name=$name;exitCode=$code;started=$started;finished=[DateTime]::UtcNow.ToString('o');log=$log}
  $steps | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $ev ('logs/' + $Label + '-gates.json')) -Encoding utf8
  Write-Output "$name exit=$code"
  if ($code -ne 0) { Get-Content -LiteralPath $log -Tail 60; exit $code }
}
