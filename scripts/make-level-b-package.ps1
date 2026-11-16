<#
.SYNOPSIS
  Собирает пакет уровня Б (папка sf5) для переноса на виртуальную машину: установщики выбранной версии, установщик 0.4.10
  для обновления, эталонный профиль схемы 11, скрипты проверки, встроенный Node.js, хэши (SHA256SUMS.txt), документы.
  Исходные файлы только читаются; пакет создаётся внутри local-work\ (по умолчанию
  local-work\stages\<этап версии>\vm-package\sf5).

.DESCRIPTION
  Перед копированием и после него хэши сверяются с контрольными значениями выпуска (таблица $known ниже; для 5.0.0 —
  06-RELEASE-5.0.0.md, для 0.4.10 — FINAL_RESULT.json); расхождение прерывает сборку. Рабочие и тестовые профили (main,
  example, up-main и другие) в пакет не попадают: берётся только local-work\profiles\up-rich.pristine\storeflow.sqlite
  (синтетические данные). Версия по умолчанию — 5.0.1; для новой версии добавьте её в $stages и $known.

.EXAMPLE
  .\scripts\make-level-b-package.ps1
  .\scripts\make-level-b-package.ps1 -Force                # пересобрать (удаляется только прежний пакет с маркером MANIFEST.json)
  .\scripts\make-level-b-package.ps1 -Version 5.0.0 -Force # пакет прежней версии
#>
param([string]$Version = '5.0.2', [string]$Out = '', [switch]$Force)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# Папка этапа (local-work\stages и audit-evidence) каждой версии.
$stages = @{ '5.0.0' = '20261026-v5-0-0'; '5.0.1' = '20261029-v5-0-1'; '5.0.2' = '20261029-v5-0-2' }
if (-not $stages.ContainsKey($Version)) { throw "Неизвестная версия ${Version}: добавьте её в `$stages и `$known" }
$stage = Join-Path $root "local-work\stages\$($stages[$Version])"
$evidence = Join-Path $root "audit-evidence\$($stages[$Version])"
$evidence500 = Join-Path $root "audit-evidence\$($stages['5.0.0'])"
$old = Join-Path $root 'local-work\stages\20261026-bulk-stock-transfer\final\artifacts'
$levelB = Join-Path $PSScriptRoot 'level-b'
if (-not $Out) { $Out = Join-Path $stage 'vm-package\sf5' }
$Out = [IO.Path]::GetFullPath($Out)
$allowed = [IO.Path]::GetFullPath((Join-Path $root 'local-work')) + '\'
if (-not $Out.StartsWith($allowed, [StringComparison]::OrdinalIgnoreCase)) { throw "Пакет создаётся только внутри $allowed" }

# Контрольные значения выпусков: SHA-256 установщиков, EXE и app.asar. Для новой сборки значения вносятся после её проверки.
$known = [ordered]@{
  '5.0.2'  = [ordered]@{
    setup = '2263D533240E3035668CD62C2E11D9C101B4B82B3F2AA3CAC060F5C8FFA505F6'
    portable = 'B5A93E28330C84A74A28A0A796E94E808DF35361763B46939648182713FDD2CF'
    msi = 'BDAC2616BB89C7C061881D9BF22807E1D82C2EA5120B2C2054ADA0AD965B77FB'
    exe = 'CE5FA68E78F4DD6CC605F4B83781A1485412CB46845265C5D505C5FE8C78D4AF'
    asar = '5AD29B6C71398DAD6A9574C320A9EA102A18A5624447743EB4AD30D836B751B2'
  }
  # 5.0.1 заменена 5.0.2 и не выпускалась; хэши оставлены, чтобы kit\01-State.ps1 опознал случайно установленную сборку.
  '5.0.1'  = [ordered]@{
    setup = 'CC1703F38C1137F87C2066235C82351816FF27B11141723ECED7270649BC7432'
    portable = '0C0234E50A1B9DE7B34F62BE221BE91AB4FFC83E6116BAA3404D06F3FB6A0112'
    msi = '510A15EFF8B5DC3F4A4B01CFC5B35C6B82677BDBF7EC448767542480A27928AA'
    exe = '92FC07133F6A86F35749E53696E7B5BBDD32C7F34EFEA88D0BC11E5BCA9BC3C6'
    asar = '307B8390A81C4250C10C5971F0A32EBA6E066E8CCE6C15BC3789D57E202F4716'
  }
  '5.0.0'  = [ordered]@{
    setup = '31958DEC57AF82F27F291ED994BF971CE7DF97301A5E5899BB42085D8B4A6DA1'
    portable = 'E9B7244E8F59A42683ED9CA21CD1AAE02B0512F25DA9A2DE7A5ECF13E271D5B2'
    msi = 'C374509A1C7F96463616F4A5A8F03BD8953468EB73534C6114CEA31A34753001'
    exe = 'C478431CBF4F4690A55521245D2DD6442C20A9D91F72088E310881B15A6D0884'
    asar = '77AD4516991D730CC1D89894694BCC1D280FD2AC1DECFE1080FD9AAB10F7B234'
  }
  '0.4.10' = [ordered]@{
    setup = '79BE3C77D107DE6FF826FF67BD1FB54A0C907D04148CF81C752A995BD80684D9'
    exe = '83CBF887CD085ABC5466B35DECB6713BB4652852949A626794FB9051A26A78B7'
    asar = 'E80CF729B3CB6AF51A9C62CA6EF000FEAE905F6C79B19775AC3A82784E6F3F68'
  }
}
$notes = @{
  '5.0.2' = 'Относительно 5.0.0 изменились только Telegram-уведомления (причина отказа берётся из ответа Telegram, в подсказке — имя бота; случай «в поле чата стоит номер бота» проверен живым Telegram) и проверка формул (профиль Microsoft 365); схема базы прежняя (12), новой миграции нет — путь обновления 0.4.10 → 5.0.2 тот же, что у 5.0.0. Сборка 5.0.1 заменена этой и не выпускалась.'
  '5.0.0' = ''
  '5.0.1' = 'Относительно 5.0.0 изменились только Telegram-уведомления (точная причина отказа и имя бота в подсказке) и проверка формул (профиль Microsoft 365); схема базы прежняя (12), новой миграции нет — путь обновления 0.4.10 → 5.0.1 тот же, что у 5.0.0.'
}
$current = $known[$Version]
$seedSha = '611623D4F73DFCC0CE3F11156E51FDE05AE334BB138614FF19CCCE6A6845960F'
$sources = @(
  @{ rel = "build\StoreFlow-Setup-$Version.exe"; src = "$stage\artifacts\StoreFlow-Setup-$Version.exe"; sha = $current.setup },
  @{ rel = "build\StoreFlow-Portable-$Version.exe"; src = "$stage\artifacts\StoreFlow-Portable-$Version.exe"; sha = $current.portable },
  @{ rel = "build\StoreFlow Business Manager $Version.msi"; src = "$stage\artifacts\StoreFlow Business Manager $Version.msi"; sha = $current.msi },
  @{ rel = 'baseline\StoreFlow-Setup-0.4.10.exe'; src = "$old\StoreFlow-Setup-0.4.10.exe"; sha = $known['0.4.10'].setup },
  @{ rel = 'seed\storeflow.sqlite'; src = "$root\local-work\profiles\up-rich.pristine\storeflow.sqlite"; sha = $seedSha }
)
# Сверка известных EXE и app.asar с каталогами win-unpacked, если они есть (иначе контрольное значение принимается без сверки).
$guards = @(
  @{ src = "$stage\artifacts\win-unpacked\StoreFlow Business Manager.exe"; sha = $current.exe },
  @{ src = "$stage\artifacts\win-unpacked\resources\app.asar"; sha = $current.asar },
  @{ src = "$old\win-unpacked\StoreFlow Business Manager.exe"; sha = $known['0.4.10'].exe },
  @{ src = "$old\win-unpacked\resources\app.asar"; sha = $known['0.4.10'].asar }
)
if ($Version -ne '5.0.0') {
  $stage500 = Join-Path $root "local-work\stages\$($stages['5.0.0'])"
  $guards += @{ src = "$stage500\artifacts\win-unpacked\StoreFlow Business Manager.exe"; sha = $known['5.0.0'].exe }
  $guards += @{ src = "$stage500\artifacts\win-unpacked\resources\app.asar"; sha = $known['5.0.0'].asar }
}
$repoFiles = @('package.json', 'scripts\verify-release.ps1', 'scripts\installer-gui-test.ps1', 'scripts\smoke.mjs', 'scripts\profile-fingerprint.mjs')
# Документы: отчёт о выпуске — версии пакета; план и результаты уровня А написаны при проверке 5.0.0 (README пакета это оговаривает).
$docs = @(
  @{ dir = $evidence; name = "06-RELEASE-$Version.md" },
  @{ dir = $evidence500; name = '08-INSTALL-UPGRADE-PLAN.md' },
  @{ dir = $evidence500; name = '09-UPGRADE-LEVEL-A-RESULTS.md' },
  @{ dir = $evidence500; name = '10-MANUAL-CHECKLIST.md' },
  @{ dir = $(if (Test-Path -LiteralPath (Join-Path $evidence '11-LEVEL-B-PACKAGE.md')) { $evidence } else { $evidence500 }); name = '11-LEVEL-B-PACKAGE.md' }
)
$kitFiles = Get-ChildItem -LiteralPath $levelB -Filter '*.ps1' -File | Sort-Object Name

function Get-Sha([string]$Path) { (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash }
function Put([string]$Source, [string]$Rel) {
  $dest = Join-Path $Out $Rel
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
  Copy-Item -LiteralPath $Source -Destination $dest
}
function Write-Text([string]$Rel, [string]$Text, [bool]$Bom) {
  $dest = Join-Path $Out $Rel
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null
  [IO.File]::WriteAllText($dest, $Text, (New-Object System.Text.UTF8Encoding $Bom))
}

# --- предварительные проверки (ничего не записано) -------------------------------------------------
foreach ($value in @($current.setup, $current.portable, $current.msi, $current.exe, $current.asar)) {
  if ($value -notmatch '^[0-9A-F]{64}$') { throw "В таблице `$known для $Version не заполнены контрольные хэши (после проверки сборки внесите их)" }
}
foreach ($s in $sources) {
  if (-not (Test-Path -LiteralPath $s.src)) { throw "Нет исходного файла: $($s.src)" }
  if ((Get-Sha $s.src) -ne $s.sha) { throw "Хэш не совпал с контрольным значением выпуска: $($s.src)" }
}
foreach ($g in $guards) {
  if (Test-Path -LiteralPath $g.src) { if ((Get-Sha $g.src) -ne $g.sha) { throw "Контрольный хэш EXE/ASAR не совпал с win-unpacked: $($g.src)" } }
  else { Write-Warning "Нет $($g.src): контрольное значение принято без сверки с win-unpacked" }
}
foreach ($f in $repoFiles) { if (-not (Test-Path -LiteralPath (Join-Path $root $f))) { throw "Нет файла проекта: $f" } }
foreach ($d in $docs) { if (-not (Test-Path -LiteralPath (Join-Path $d.dir $d.name))) { throw "Нет документа: $(Join-Path $d.dir $d.name)" } }
if ((Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version -ne $Version) {
  throw "Версия в package.json не равна ${Version}: пакет собирается из дерева той же версии"
}
foreach ($f in $kitFiles) {
  $bytes = [IO.File]::ReadAllBytes($f.FullName)
  if (-not ($bytes.Length -gt 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)) { throw "Скрипт $($f.Name) без UTF-8 BOM: Windows PowerShell 5.1 прочтёт русский текст как ANSI" }
}
$nodeSrc = (Get-Command node -ErrorAction Stop).Source
$sig = Get-AuthenticodeSignature $nodeSrc
if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike '*OpenJS Foundation*') { throw "node.exe без действительной подписи OpenJS Foundation: $nodeSrc" }
$nodeVersion = (& $nodeSrc --version).Trim().TrimStart('v')

if (Test-Path -LiteralPath $Out) {
  $marker = Join-Path $Out 'MANIFEST.json'
  $isOurs = (Test-Path -LiteralPath $marker) -and ((Get-Content -LiteralPath $marker -Raw -Encoding UTF8) -match '"package":\s*"sf5-level-b"')
  if (-not $Force) { throw "Пакет уже существует: $Out (пересобрать: -Force)" }
  if (-not $isOurs) { throw "В $Out нет маркера нашего пакета (MANIFEST.json): ничего не удаляю" }
  Remove-Item -LiteralPath $Out -Recurse -Force
}

# --- сборка -------------------------------------------------------------------------------------------
try {
  New-Item -ItemType Directory -Force -Path $Out | Out-Null
  foreach ($s in $sources) { Put $s.src $s.rel }
  foreach ($f in $repoFiles) { Put (Join-Path $root $f) ('repo\' + $f) }
  foreach ($f in $kitFiles) { Put $f.FullName ('kit\' + $f.Name) }
  foreach ($d in $docs) { Put (Join-Path $d.dir $d.name) ('docs\' + $d.name) }
  Put $nodeSrc 'tools\node\node.exe'

  $expected = [ordered]@{ note = 'Известные хэши EXE и app.asar установленной программы; их читает kit\01-State.ps1'; versions = $known }
  Write-Text 'kit\expected.json' ($expected | ConvertTo-Json -Depth 5) $false
  Write-Text 'tools\node\NOTICE.txt' ("node.exe версии $nodeVersion скопирован с компьютера владельца ($nodeSrc).`r`nПодпись Authenticode действительна: $($sig.SignerCertificate.Subject).`r`nNode.js распространяется по лицензии MIT, https://nodejs.org.`r`nНужен для scripts\smoke.mjs и scripts\profile-fingerprint.mjs; в PATH добавляется только в процессе скриптов kit.`r`n") $true

  $gitHead = (& git -C $root rev-parse --short HEAD).Trim()
  $gitDirty = @(& git -C $root status --porcelain).Count
  $built = Get-Date -Format 'dd.MM.yyyy HH:mm'
  $fill = {
    param([string]$Text)
    $Text = $Text.Replace('{{VERSION}}', $Version).Replace('{{EVIDENCE}}', $stages[$Version]).Replace('{{BUILT}}', $built).Replace('{{GIT}}', $gitHead).Replace('{{NODE}}', $nodeVersion).Replace('{{NOTE}}', $notes[$Version])
    foreach ($s in $sources) { $Text = $Text.Replace('{{SHA:' + $s.rel + '}}', $s.sha) }
    if ($Text -match '\{\{') { throw 'В тексте остались неподставленные поля {{…}}' }
    return ($Text -replace "`r?`n", "`r`n")
  }
  Write-Text 'README_RU.md' (& $fill (Get-Content -LiteralPath (Join-Path $levelB 'README_RU.md') -Raw -Encoding UTF8)) $true
  Write-Text 'results\RESULTS.md' (& $fill (Get-Content -LiteralPath (Join-Path $levelB 'RESULTS-TEMPLATE.md') -Raw -Encoding UTF8)) $true

  $manifest = [ordered]@{
    package = 'sf5-level-b'; version = $Version; baseline = '0.4.10'; builtAt = (Get-Date).ToString('o')
    git = [ordered]@{ head = $gitHead; uncommittedPaths = $gitDirty }
    node = [ordered]@{ version = $nodeVersion; signer = $sig.SignerCertificate.Subject }
    note = 'Пакеты не подписаны. Профиль seed синтетический. Хэши файлов — в SHA256SUMS.txt.'
    sources = @($sources | ForEach-Object { [ordered]@{ path = $_.rel; from = $_.src.Substring($root.Length + 1); sha256 = $_.sha } })
  }
  Write-Text 'MANIFEST.json' ($manifest | ConvertTo-Json -Depth 6) $false

  $files = Get-ChildItem -LiteralPath $Out -Recurse -File | Where-Object { $_.FullName.Substring($Out.Length + 1) -notlike 'results\*' -and $_.Name -ne 'SHA256SUMS.txt' }
  $lines = foreach ($f in ($files | Sort-Object { $_.FullName.Substring($Out.Length + 1) })) { '{0} *{1}' -f (Get-Sha $f.FullName), $f.FullName.Substring($Out.Length + 1) }
  [IO.File]::WriteAllText((Join-Path $Out 'SHA256SUMS.txt'), (($lines -join "`n") + "`n"), (New-Object System.Text.ASCIIEncoding))

  $sums = @{}
  foreach ($line in $lines) { $sums[$line.Substring(66)] = $line.Substring(0, 64) }
  foreach ($s in $sources) { if ($sums[$s.rel] -ne $s.sha) { throw "После копирования хэш $($s.rel) не совпал с контрольным" } }
  if ($sums['tools\node\node.exe'] -ne (Get-Sha $nodeSrc)) { throw 'После копирования хэш node.exe не совпал с исходным' }
} catch {
  if (Test-Path -LiteralPath $Out) { Remove-Item -LiteralPath $Out -Recurse -Force }
  throw
}

# --- самопроверка пакета его собственным скриптом (в новом Windows PowerShell) -------------------------------
$check = Join-Path $Out 'kit\00-Check-Package.ps1'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $check
if ($LASTEXITCODE -ne 0) { throw "Самопроверка пакета не прошла (код $LASTEXITCODE)" }
$total = (Get-ChildItem -LiteralPath $Out -Recurse -File | Measure-Object Length -Sum)
Write-Host ''
Write-Host ('Пакет готов: {0}  (версия {1}, файлов {2}, {3:N0} МБ)' -f $Out, $Version, $total.Count, ($total.Sum / 1MB))
