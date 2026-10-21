param([string]$Root = '', [string]$Manifest = '')
$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path }
$items = @(Get-ChildItem -LiteralPath (Join-Path $Root 'src'), (Join-Path $Root 'test'), (Join-Path $Root 'scripts'), (Join-Path $Root 'docs') -Recurse -File) +
  @(Get-Item -LiteralPath (Join-Path $Root 'package.json'), (Join-Path $Root 'package-lock.json'), (Join-Path $Root 'electron-builder.cjs'))
$items = $items | Where-Object { $_.FullName -notmatch '\\docs\\screenshots\\' }
$sb = New-Object System.Text.StringBuilder
$rows = foreach ($f in ($items | Sort-Object FullName)) {
  $row = "$($f.FullName.Substring($Root.Length))|$($f.Length)|$((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash)"
  [void]$sb.AppendLine($row)
  $row
}
if ($Manifest) { $rows | Set-Content -LiteralPath $Manifest -Encoding UTF8 }
$bytes = [Text.Encoding]::UTF8.GetBytes($sb.ToString())
$hash = ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes))) -replace '-', ''
$newest = $items | Sort-Object LastWriteTime -Descending | Select-Object -First 1
[pscustomobject]@{files=$items.Count;sha256=$hash;newest=$newest.FullName.Substring($Root.Length);newestTime=$newest.LastWriteTime.ToString('o');powershell=$PSVersionTable.PSVersion.ToString()} | ConvertTo-Json
