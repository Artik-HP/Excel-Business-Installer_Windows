<#
.SYNOPSIS
  Открывает собранную программу на ТЕСТОВОЙ копии профиля из local-work\profiles (проверка обновления, уровень А плана
  audit-evidence\20261026-v5-0-0\08-INSTALL-UPGRADE-PLAN.md). Установка, реестр, ярлыки и %APPDATA% не затрагиваются.

.EXAMPLE
  .\scripts\open-upgrade-profile.ps1 -Profile up-manual            # 5.0.2 на копии up-manual
  .\scripts\open-upgrade-profile.ps1 -Profile up-manual -Build old # 0.4.10 на той же копии
  .\scripts\open-upgrade-profile.ps1 -Profile up-manual -Check     # только показать, что будет запущено

.NOTES
  Отказывается работать с профилями main и example и с любыми путями вне local-work\profiles: их данные неприкосновенны.
  Работает так же, как OPEN_STOREFLOW.ps1: STOREFLOW_TEST_DATA + ключ --verify; CURRENT.json не читается и не меняется.
#>
param(
  [Parameter(Mandatory = $true)][string]$Profile,
  [ValidateSet('new', 'old')][string]$Build = 'new',
  [switch]$Check
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$profiles = Join-Path $root 'local-work\profiles'
if ($Profile -match '[\\/:]' -or $Profile -in @('main', 'example', '.', '..')) { throw "Недопустимое имя профиля: $Profile (нужна копия из local-work\profiles, не main и не example)" }
$dir = Join-Path $profiles $Profile
if (-not (Test-Path -LiteralPath (Join-Path $dir 'storeflow.sqlite'))) { throw "Нет базы в $dir" }
$exe = if ($Build -eq 'new') { Join-Path $root 'local-work\stages\20261029-v5-0-2\artifacts\win-unpacked\StoreFlow Business Manager.exe' }
       else { Join-Path $root 'local-work\stages\20261026-bulk-stock-transfer\final\artifacts\win-unpacked\StoreFlow Business Manager.exe' }
if (-not (Test-Path -LiteralPath $exe)) { throw "Нет программы: $exe" }
$running = @(Get-Process 'StoreFlow*' -ErrorAction SilentlyContinue)
if ($running.Count) { throw 'StoreFlow уже запущена: закройте её (копируйте и открывайте профили только при закрытой программе)' }
$info = [ordered]@{ build = $Build; exe = $exe; profile = $dir; check = [bool]$Check }
if ($Check) { $info | ConvertTo-Json; return }
$previous = $env:STOREFLOW_TEST_DATA
try {
  $env:STOREFLOW_TEST_DATA = $dir
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $started = Start-Process -FilePath $exe -ArgumentList '--verify' -WorkingDirectory $root -PassThru
} finally { $env:STOREFLOW_TEST_DATA = $previous }
$info.pid = $started.Id
$info | ConvertTo-Json
