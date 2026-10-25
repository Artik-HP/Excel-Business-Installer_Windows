$ErrorActionPreference = 'Stop'
$projectPath = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$shell = New-Object -ComObject WScript.Shell
$shell.CurrentDirectory = $projectPath
$results = @()
foreach ($entry in @(@{Name='StoreFlow — пример.lnk'; Example=$true}, @{Name='Запустить StoreFlow.lnk'; Example=$false})) {
  $link = Join-Path $projectPath $entry.Name
  $startedAt = [DateTime]::UtcNow
  $code = $shell.Run(('"' + $link + '"'), 1, $true)
  if ($code -ne 0) { throw "Launcher failed: $($entry.Name), $code" }
  $launch = Get-Content -LiteralPath (Join-Path $projectPath 'local-work/last-launch.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($launch.example -ne $entry.Example -or [DateTime]::Parse($launch.startedAt).ToUniversalTime() -lt $startedAt) { throw 'Stale or wrong launch record' }
  $deadline = [DateTime]::UtcNow.AddSeconds(20)
  $process = $null
  do {
    Start-Sleep -Milliseconds 250
    $process = Get-Process -Id $launch.pid -ErrorAction SilentlyContinue
    if ($process -and $process.MainWindowHandle -ne 0) { break }
  } while ([DateTime]::UtcNow -lt $deadline)
  if (-not $process -or $process.MainWindowHandle -eq 0 -or $process.Path -ne $launch.exe) { throw 'StoreFlow window did not open' }
  $results += [ordered]@{shortcut=$entry.Name;exitCode=$code;pid=$launch.pid;exe=$process.Path;profile=$launch.profile;example=$launch.example;windowTitle=$process.MainWindowTitle;windowHandle=$process.MainWindowHandle.ToInt64();windowOpened=$true;checkedAt=[DateTime]::UtcNow.ToString('o')}
  if ($entry.Example) {
    # A native window exists before the renderer has registered its quit listener.
    # UI readiness and app.quit are tested independently in qa-launcher.mjs.
    Start-Sleep -Seconds 5
    if (-not $process.CloseMainWindow()) { throw 'Example window did not accept a normal close' }
    if (-not $process.WaitForExit(20000)) { throw 'Example app did not close normally' }
  }
}
$results | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'shortcuts-live.json') -Encoding UTF8
$results | ConvertTo-Json -Depth 5
