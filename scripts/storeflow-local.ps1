# Shared by the local launcher and build selector. Windows PowerShell 5.1 compatible.
function Get-StoreFlowSha256([string]$File) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  $stream = $null
  try {
    $stream = [IO.File]::OpenRead($File)
    return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant()
  } finally {
    if ($stream) { $stream.Dispose() }
    $algorithm.Dispose()
  }
}

function Resolve-StoreFlowPath {
  param([string]$Root, [string]$Relative, [ValidateSet('File', 'Directory')][string]$Kind, [switch]$AllowMissing)
  if ([string]::IsNullOrWhiteSpace($Relative) -or [IO.Path]::IsPathRooted($Relative) -or $Relative.Contains(':')) {
    throw "Ожидается непустой относительный путь внутри StoreFlow: $Relative"
  }
  $rootPath = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
  $resolved = [IO.Path]::GetFullPath((Join-Path $rootPath $Relative)).TrimEnd('\', '/')
  if (-not $resolved.StartsWith($rootPath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Путь вышел за папку StoreFlow: $Relative"
  }
  $ancestor = $resolved
  while ($ancestor -and $ancestor.Length -ge $rootPath.Length) {
    # Get-Item also detects a dangling link, unlike Test-Path on its target.
    $item = Get-Item -LiteralPath $ancestor -Force -ErrorAction SilentlyContinue
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw "Путь StoreFlow не должен проходить через ссылку или junction: $Relative"
    }
    $ancestor = [IO.Path]::GetDirectoryName($ancestor)
  }
  if (Test-Path -LiteralPath $resolved) {
    $item = Get-Item -LiteralPath $resolved -Force
    if (($Kind -eq 'Directory') -ne [bool]$item.PSIsContainer) { throw "Неверный тип пути StoreFlow: $Relative" }
  } elseif (-not $AllowMissing) { throw "Не найден путь StoreFlow: $Relative" }
  return $resolved
}

function Get-StoreFlowRelativePath([string]$Root, [string]$Absolute) {
  return $Absolute.Substring([IO.Path]::GetFullPath($Root).TrimEnd('\', '/').Length + 1).Replace('\', '/')
}

function Read-StoreFlowConfiguration([string]$Root, [string]$Relative = 'local-work/CURRENT.json') {
  $file = Resolve-StoreFlowPath -Root $Root -Relative $Relative -Kind File
  $configuration = [IO.File]::ReadAllText($file, [Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($null -eq $configuration -or $configuration -is [array] -or $configuration -isnot [pscustomobject]) {
    throw 'Ожидается JSON-объект настроек StoreFlow'
  }
  foreach ($field in @('bundle', 'manifest', 'profile', 'exampleProfile')) {
    if ($configuration.PSObject.Properties.Name -notcontains $field -or $configuration.$field -isnot [string]) {
      throw "Отсутствует строковое поле настроек StoreFlow: $field"
    }
  }
  return $configuration
}

function Test-StoreFlowSelection {
  param([string]$Root, [pscustomobject]$Configuration, [switch]$Example, [switch]$AllManifestFiles)
  $bundle = Resolve-StoreFlowPath -Root $Root -Relative $Configuration.bundle -Kind Directory
  $manifest = Resolve-StoreFlowPath -Root $Root -Relative $Configuration.manifest -Kind File
  $profiles = @()
  foreach ($field in @('profile', 'exampleProfile')) {
    $selected = $AllManifestFiles -or ($Example -and $field -eq 'exampleProfile') -or (-not $Example -and $field -eq 'profile')
    $profiles += Resolve-StoreFlowPath -Root $Root -Relative $Configuration.$field -Kind Directory -AllowMissing:(-not $selected)
    # A typo must not silently create a fresh working area. Do not open SQLite here.
    if ($selected) { $null = Resolve-StoreFlowPath -Root $Root -Relative ($Configuration.$field + '/storeflow.sqlite') -Kind File }
  }
  if ($profiles[0] -eq $profiles[1]) { throw 'Основной профиль и профиль примера должны быть разными' }
  $metadata = [IO.File]::ReadAllText($manifest, [Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($null -eq $metadata -or $metadata.PSObject.Properties.Name -notcontains 'files' -or @($metadata.files).Count -eq 0) {
    throw 'В manifest StoreFlow отсутствует список файлов'
  }
  $required = @('win-unpacked/StoreFlow Business Manager.exe', 'win-unpacked/resources/app.asar')
  $requiredPaths = @{}
  foreach ($relative in $required) {
    $absolute = Resolve-StoreFlowPath -Root $Root -Relative ($Configuration.bundle + '/' + $relative) -Kind File
    $requiredPaths[$absolute] = $true
  }
  $seen = @{}
  $verified = 0
  foreach ($entry in $metadata.files) {
    if ($null -eq $entry -or $entry.file -isnot [string] -or $entry.sha256 -isnot [string] -or $entry.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
      throw 'Некорректный файл или SHA-256 в manifest StoreFlow'
    }
    $absolute = Resolve-StoreFlowPath -Root $Root -Relative ($Configuration.bundle + '/' + $entry.file) -Kind File
    if ([IO.Path]::IsPathRooted($entry.file) -or -not $absolute.StartsWith($bundle + '\', [StringComparison]::OrdinalIgnoreCase)) {
      throw "Файл manifest вышел за комплект StoreFlow: $($entry.file)"
    }
    if ($seen.ContainsKey($absolute)) { throw "Повтор файла в manifest StoreFlow: $($entry.file)" }
    $seen[$absolute] = $true
    if ($AllManifestFiles -or $requiredPaths.ContainsKey($absolute)) {
      if ((Get-StoreFlowSha256 $absolute) -ne $entry.sha256) { throw "Контрольная сумма StoreFlow не совпала: $($entry.file)" }
      if ((Get-Item -LiteralPath $absolute).Length -eq 0) { throw "Пустой файл комплекта StoreFlow: $($entry.file)" }
      if ($entry.PSObject.Properties.Name -contains 'bytes') {
        if ($entry.bytes -isnot [valuetype] -or (Get-Item -LiteralPath $absolute).Length -ne $entry.bytes) {
          throw "Размер файла StoreFlow не совпал: $($entry.file)"
        }
      }
      $verified++
    }
  }
  foreach ($relative in $required) {
    $absolute = Resolve-StoreFlowPath -Root $Root -Relative ($Configuration.bundle + '/' + $relative) -Kind File
    if (-not $seen.ContainsKey($absolute)) { throw "В manifest отсутствует файл StoreFlow: $relative" }
  }
  # Presence checks for Electron's runtime; hashes cover only manifest entries.
  $runtime = @('chrome_100_percent.pak', 'chrome_200_percent.pak', 'resources.pak', 'icudtl.dat', 'ffmpeg.dll', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'd3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll', 'locales/ru.pak')
  foreach ($file in $runtime) {
    $absolute = Resolve-StoreFlowPath -Root $Root -Relative ($Configuration.bundle + '/win-unpacked/' + $file) -Kind File
    if ((Get-Item -LiteralPath $absolute).Length -eq 0) { throw "Пустой компонент Electron: $file" }
  }
  $version = if ($metadata.PSObject.Properties.Name -contains 'version') { $metadata.version } else { $null }
  return [ordered]@{
    exe = Join-Path $bundle 'win-unpacked/StoreFlow Business Manager.exe'
    bundle = $bundle; manifest = $manifest; version = $version
    profile = $(if ($Example) { $profiles[1] } else { $profiles[0] })
    mainProfile = $profiles[0]; exampleProfile = $profiles[1]; example = [bool]$Example
    hashesValid = $true; manifestFilesHashed = $verified; runtimeFilesPresent = $runtime.Count
  }
}

function Enter-StoreFlowSelectionLock([string]$Root) {
  $file = Resolve-StoreFlowPath -Root $Root -Relative 'local-work/selection.lock' -Kind File -AllowMissing
  try { return [IO.File]::Open($file, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None) }
  catch { throw 'Другой запуск или выбор сборки StoreFlow ещё выполняется. Повторите команду после его завершения.' }
}

function Assert-StoreFlowClosed([string]$Root) {
  $prefix = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/') + '\'
  foreach ($process in [Diagnostics.Process]::GetProcessesByName('StoreFlow Business Manager')) {
    try {
      if ($process.HasExited) { continue }
      $file = $process.MainModule.FileName
      if ($file.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Закройте локальный StoreFlow перед сменой сборки (PID $($process.Id))."
      }
    } finally { $process.Dispose() }
  }
}

function Show-StoreFlowLaunchError([string]$Root, [string]$Message, [string]$Detail, [switch]$Check) {
  if (-not $Check) {
    try {
      $file = Resolve-StoreFlowPath -Root $Root -Relative 'local-work/launcher-error.txt' -Kind File -AllowMissing
      [IO.File]::WriteAllText($file, $Detail, [Text.UTF8Encoding]::new($true))
    } catch { Write-Warning $_.Exception.Message }
    try {
      Add-Type -AssemblyName System.Windows.Forms
      $null = [Windows.Forms.MessageBox]::Show($Message + "`n`nИнструкция: START_HERE.md. Подробности: local-work/launcher-error.txt.", 'Не удалось запустить StoreFlow', 'OK', 'Error')
    } catch { Write-Warning $_.Exception.Message }
  }
  Write-Error $Message -ErrorAction Continue
}
