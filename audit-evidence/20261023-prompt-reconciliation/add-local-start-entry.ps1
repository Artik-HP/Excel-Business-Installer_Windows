$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$startFolder = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$legacy = Join-Path $startFolder 'StoreFlow Business Manager.lnk'
$newEntry = Join-Path $startFolder 'StoreFlow — локальная версия.lnk'
$shellObject = New-Object -ComObject WScript.Shell
function Get-EntryHash([string]$file) {
  $algorithm = [Security.Cryptography.SHA256]::Create()
  $stream = [IO.File]::OpenRead($file)
  try { return [BitConverter]::ToString($algorithm.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $algorithm.Dispose() }
}
$existing = @((Join-Path $projectRoot 'Запустить StoreFlow.lnk'), (Join-Path $projectRoot 'StoreFlow — пример.lnk'), $legacy)
$before = @($existing | ForEach-Object {
  if (-not (Test-Path -LiteralPath $_ -PathType Leaf)) { throw "Missing existing shortcut: $_" }
  $entry = $shellObject.CreateShortcut($_)
  [pscustomobject]@{ path = $_; sha256 = Get-EntryHash $_; target = $entry.TargetPath; arguments = $entry.Arguments; cwd = $entry.WorkingDirectory }
})
$before | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'SHORTCUTS_BEFORE.json') -Encoding utf8
$backupFolder = Join-Path $PSScriptRoot 'originals\shortcuts'
$null = New-Item -ItemType Directory -Path $backupFolder -Force
foreach ($item in $before) { Copy-Item -LiteralPath $item.path -Destination (Join-Path $backupFolder (Split-Path $item.path -Leaf)) }
$powershellExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $projectRoot 'OPEN_STOREFLOW.ps1') + '"'
$configuration = Get-Content -LiteralPath (Join-Path $projectRoot 'local-work\CURRENT.json') -Raw | ConvertFrom-Json
$icon = Join-Path $projectRoot ($configuration.bundle + '/win-unpacked/StoreFlow Business Manager.exe')
if (-not (Test-Path -LiteralPath $powershellExe) -or -not (Test-Path -LiteralPath $icon)) { throw 'Local entry dependencies are missing' }
$created = -not (Test-Path -LiteralPath $newEntry)
if ($created) {
  $entry = $shellObject.CreateShortcut($newEntry)
  $entry.TargetPath = $powershellExe
  $entry.Arguments = $arguments
  $entry.WorkingDirectory = $projectRoot
  $entry.IconLocation = $icon + ',0'
  $entry.Description = 'Текущая проверенная локальная сборка StoreFlow; сохранённый профиль main'
  $entry.WindowStyle = 7
  $entry.Save()
}
$entry = $shellObject.CreateShortcut($newEntry)
if ($entry.TargetPath -ne $powershellExe -or $entry.Arguments -ne $arguments -or $entry.WorkingDirectory -ne $projectRoot) { throw 'Existing local entry differs; it was not overwritten' }
$changed = @($before | Where-Object { (Get-EntryHash $_.path) -ne $_.sha256 })
if ($changed.Count -gt 0) { throw 'An existing shortcut changed' }
[pscustomobject]@{ created = $created; path = $newEntry; target = $entry.TargetPath; arguments = $entry.Arguments; cwd = $entry.WorkingDirectory; sha256 = Get-EntryHash $newEntry; oldShortcutsChecked = $before.Count; oldShortcutsUnchanged = $true; liveLaunch = $false } | ConvertTo-Json -Depth 5 | Tee-Object -FilePath (Join-Path $PSScriptRoot 'LOCAL_START_ENTRY.json')
