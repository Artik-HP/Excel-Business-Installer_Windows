$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$stage = Join-Path $root 'local-work/stages/20261023-early-close'
$exe = Join-Path $stage 'artifacts-final/win-unpacked/StoreFlow Business Manager.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw 'New package is missing' }
$cases = @()
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class StoreFlowNativeCloseProbe {
  public delegate bool EnumProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr data);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
  public static IntPtr Find(uint process) {
    IntPtr result=IntPtr.Zero;
    EnumWindows((window,data)=>{
      uint owner; GetWindowThreadProcessId(window,out owner);
      if(owner!=process)return true;
      var name=new StringBuilder(256); GetClassName(window,name,name.Capacity);
      var title=new StringBuilder(256); GetWindowText(window,title,title.Capacity);
      if(name.ToString()=="Chrome_WidgetWin_1" && title.ToString()=="StoreFlow Business Manager") {result=window;return false;}
      return true;
    },IntPtr.Zero);
    return result;
  }
}
'@
for ($i = 1; $i -le 3; $i++) {
  $case = Join-Path $stage "native-close-verified-$i"
  if (Test-Path -LiteralPath $case) { throw 'Case already exists' }
  New-Item -ItemType Directory -Path $case | Out-Null
  $env:STOREFLOW_TEST_DATA = Join-Path $case 'profile'
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $proc = Start-Process -FilePath $exe -ArgumentList '--verify' -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $case 'stdout.txt') -RedirectStandardError (Join-Path $case 'stderr.txt')
  $sent = $false
  $window = [IntPtr]::Zero
  $visible = $false
  while ($sw.ElapsedMilliseconds -lt 15000 -and -not $proc.HasExited) {
    $proc.Refresh()
    $window = [StoreFlowNativeCloseProbe]::Find([uint32]$proc.Id)
    if ($window -ne [IntPtr]::Zero) {
      $visible = [StoreFlowNativeCloseProbe]::IsWindowVisible($window)
      $sent = [StoreFlowNativeCloseProbe]::PostMessage($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)
      break
    }
    Start-Sleep -Milliseconds 10
  }
  $requestedAt = $sw.ElapsedMilliseconds
  $exited = $proc.WaitForExit(12000)
  $elapsed = $sw.ElapsedMilliseconds
  $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($proc.Id)" | Select-Object -ExpandProperty ProcessId)
  if (-not $exited) {
    # Only the exact process launched above and its verified current children.
    foreach ($child in $children) { Stop-Process -Id $child -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    $proc.WaitForExit(5000) | Out-Null
  }
  $logs = @(Get-ChildItem -LiteralPath $case -Recurse -File | Where-Object { $_.Extension -in '.log','.txt' } | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join "`n"
  $state = [ordered]@{ case=$i; pid=$proc.Id; method='WM_CLOSE to exact owned PID/window'; window=$window.ToInt64(); visible=$visible; closeRequested=$sent; requestedAtMs=$requestedAt; exitAfterCloseMs=($elapsed-$requestedAt); exited=$exited; exitCode=$proc.ExitCode; timeoutLog=($logs -match 'Timed out preparing trading recovery'); remainingChildren=$children; profile=$env:STOREFLOW_TEST_DATA }
  $cases += $state
  $cases | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'native-close.json') -Encoding utf8
  if (-not $sent -or -not $exited -or $proc.ExitCode -ne 0 -or $state.timeoutLog -or $children.Count -gt 0) { throw ('Native close failed: ' + ($state | ConvertTo-Json -Compress)) }
}
$cases | ConvertTo-Json -Depth 5
