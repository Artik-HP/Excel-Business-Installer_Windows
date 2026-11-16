// Copies historical probes without ever rewriting their evidence directories.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../..');
const previous = path.join(root, 'audit-evidence/20261020-pass3-fixes/evidence');
const install = path.join(__dirname, 'install');
fs.mkdirSync(install, {recursive:true});
const safeHelpers = `
function Remove-OwnedSmoke([string]$Directory) {
  $full = [IO.Path]::GetFullPath($Directory)
  $tempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\\') + '\\'
  if (-not $full.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or (Split-Path $full -Leaf) -notlike 'storeflow-smoke-*') { throw "Unsafe smoke cleanup: $full" }
  Remove-Item -LiteralPath $full -Recurse -Force -ErrorAction SilentlyContinue
}
`;
for (const name of ['install-test.ps1','install-test-msi.ps1','msi-inspect.ps1']) {
  let code = fs.readFileSync(path.join(previous,'install',name),'utf8');
  code = code.replaceAll('Start-Process -FilePath', 'Start-Process -WindowStyle Hidden -FilePath');
  code = code.replaceAll("Remove-Item -LiteralPath (Split-Path $png -Parent) -Recurse -Force -ErrorAction SilentlyContinue", 'Remove-OwnedSmoke (Split-Path $png -Parent)');
  code = code.replaceAll("Remove-Item -LiteralPath (Split-Path $png2 -Parent) -Recurse -Force -ErrorAction SilentlyContinue", 'Remove-OwnedSmoke (Split-Path $png2 -Parent)');
  if (name !== 'msi-inspect.ps1') {
    const start = code.indexOf("$ErrorActionPreference = 'Stop'");
    code = code.slice(0,start) + safeHelpers + code.slice(start);
    code = code.replace("$testAppData = Join-Path $env:APPDATA 'storeflow-remediation-test'", "$testAppData = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))\nif ($testAppData -ne [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'storeflow-remediation-test'))) { throw 'Unsafe test profile' }\n$InstallDir = [IO.Path]::GetFullPath($InstallDir)\n$testTempRoot = [IO.Path]::GetFullPath($env:TEMP).TrimEnd('\\') + '\\'\nif (-not $InstallDir.StartsWith($testTempRoot, [StringComparison]::OrdinalIgnoreCase) -or $InstallDir -notmatch 'storeflow-pass5-installtest-') { throw 'Unsafe install path' }");
    code = code.replaceAll('.StartsWith($InstallDir,', ".StartsWith($InstallDir.TrimEnd('\\') + '\\',");
  }
  fs.writeFileSync(path.join(install,name),code);
}
let clean = fs.readFileSync(path.join(previous,'clean-export-ci.ps1'),'utf8');
clean = clean.replaceAll('20261020','20261021').replaceAll('storeflow-clean-$Mode-', 'storeflow-clean-pass5-$Mode-');
clean = clean.replaceAll("'sf-clean-head-", "'sf-pass5-clean-head-");
clean = clean.replaceAll('npx ', 'npx --no-install ');
clean = clean.replace("Step 'npm-ci' { npm ci *> (Join-Path $ev 'npm-ci.log') }", "Step 'npm-ci' { npm ci *> (Join-Path $ev 'npm-ci.log') }\nif ($summary['npm-ci'].exit -ne 0) { throw 'npm ci failed; refusing to run with incomplete dependencies' }");
clean += "\n$failedSteps = @($summary.Keys | Where-Object { $summary[$_] -is [System.Collections.IDictionary] -and $summary[$_].Contains('exit') -and $summary[$_].exit -ne 0 })\nif ($failedSteps.Count) { throw ('Clean export failed steps: ' + ($failedSteps -join ', ')) }\n";
fs.writeFileSync(path.join(__dirname,'clean-export-ci.ps1'),clean);
console.log('Prepared isolated pass-5 harness copies');
