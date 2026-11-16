# Pass 4 (2026-10-20): copy of the pass-3 script; the process filter also matches the pass-4 temp folders and test folders.
# Pass 3 (2026-10-20): copy of the pass-2 script; the process filter also matches the pass-3 temp folders (storeflow-pass3-*).
# Read-only final check of the boundary with the user's data and system. Changes nothing; writes one JSON to stdout.
# - real database: SHA-256, size, mtime, presence of -wal/-shm, neighbours;
# - processes started from my temporary folders or the test identity (must be none);
# - leftovers of the test identity: uninstall keys, shortcuts;
# - Smart App Control value (must stay unchanged);
# - the user's own copy of the program (path from the safety rules) - only existence is reported.
# ASCII only on purpose (Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page).
$ErrorActionPreference = 'Continue'
$data = Join-Path $env:APPDATA 'storeflow-desktop'
$db = Join-Path $data 'storeflow.sqlite'
$result = [ordered]@{ checkedAt = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') }
$expected = '561BADF68DBA686D66FE7A0B6DE8DB00065DA177E4E76E05B9EE55EDCB11F519'
if (Test-Path -LiteralPath $db) {
  $item = Get-Item -LiteralPath $db
  $hash = (Get-FileHash -LiteralPath $db -Algorithm SHA256).Hash
  $result.realDb = [ordered]@{
    sha256 = $hash; unchanged = ($hash -eq $expected); bytes = $item.Length; lastWrite = $item.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
    wal = Test-Path -LiteralPath ($db + '-wal'); shm = Test-Path -LiteralPath ($db + '-shm')
  }
  $result.realDbNeighbours = @(Get-ChildItem -LiteralPath $data -File -Force | Where-Object { $_.Name -in 'demo.sqlite', 'errors.log', 'transfer-runs.json', 'workflow-folders.json' } | ForEach-Object {
      [ordered]@{ name = $_.Name; bytes = $_.Length; lastWrite = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') } })
} else { $result.realDb = 'not found' }
$procs = @(Get-CimInstance Win32_Process | Where-Object {
    $_.CommandLine -and ($_.CommandLine -match 'storeflow-pass2|storeflow-pass3|storeflow-pass4|storeflow-pass5|sf-pass5|sf-wf-isolation|sf-backup-atomic|sf-registry|storeflow-clean|StoreFlow Remediation Test|storeflow-smoke|sf-crawl|sf-decision|sf-metrics') -and $_.ProcessId -ne $PID })
$result.processesFromMyTempFolders = @($procs | ForEach-Object { [ordered]@{ pid = $_.ProcessId; name = $_.Name } })
$unin = @()
foreach ($p in 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall') {
  if (Test-Path $p) { Get-ChildItem $p -ErrorAction SilentlyContinue | ForEach-Object { $x = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; if ($x.DisplayName -match 'Remediation|StoreFlow') { $unin += [ordered]@{ key = $_.PSChildName; name = $x.DisplayName } } } }
}
$result.uninstallKeysMatching = $unin
$lnk = @()
foreach ($dir in "$env:APPDATA\Microsoft\Windows\Start Menu\Programs", [Environment]::GetFolderPath('Desktop')) {
  Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Remediation|StoreFlow' } | ForEach-Object { $lnk += [ordered]@{ path = $_.FullName; lastWrite = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss') } }
}
$result.shortcutsMatching = $lnk
try { $result.smartAppControlVerifiedAndReputablePolicyState = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy' -ErrorAction Stop).VerifiedAndReputablePolicyState } catch { $result.smartAppControlVerifiedAndReputablePolicyState = 'not readable' }
$result.usersOwnCopyFolderExists = Test-Path -LiteralPath 'D:\Program Files (x86)\StoreFlow Business Manager'
$result | ConvertTo-Json -Depth 5

