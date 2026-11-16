# O15 on the PACKAGED exe with the REAL native Windows error dialog (no code injection: the fuses of the packaged app forbid it).
# The dialog belongs to the process we start ourselves (matched by PID), its text is read from the dialog's controls, then the dialog
# is closed with WM_CLOSE. After that the script measures how long the process takes to exit and checks the database file is untouched.
# The data folder is a temporary one (--verify + STOREFLOW_TEST_DATA); the user's installed copy and working data are never touched.
# The dialog is visible on screen for about a second. ASCII only: Windows PowerShell 5.1 reads BOM-less scripts in the ANSI code page.
param(
  [Parameter(Mandatory = $true)][string]$Exe,
  [string[]]$AppArgs = @('--verify'),
  [string]$WorkDir = '',
  [string]$Out = ''
)
$ErrorActionPreference = 'Stop'
if (-not (Test-Path -LiteralPath $Exe)) { throw "exe not found: $Exe" }
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class NativeDialog {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static string Find(uint pid, out IntPtr dialog) {
    IntPtr found = IntPtr.Zero;
    string text = null;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var cls = new StringBuilder(64); GetClassName(h, cls, 64);
      if (cls.ToString() != "#32770") return true;
      var title = new StringBuilder(256); GetWindowText(h, title, 256);
      var parts = new List<string>(); parts.Add("TITLE: " + title);
      EnumChildWindows(h, (c, l2) => { var s = new StringBuilder(8192); GetWindowText(c, s, 8192); if (s.Length > 0) parts.Add(s.ToString()); return true; }, IntPtr.Zero);
      found = h; text = string.Join("\n", parts); return false;
    }, IntPtr.Zero);
    dialog = found;
    return text;
  }
  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}
"@
$dir = Join-Path $env:TEMP ("sf-o15-packaged-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $dir | Out-Null
$db = Join-Path $dir 'storeflow.sqlite'
[IO.File]::WriteAllBytes($db, [Text.Encoding]::UTF8.GetBytes(('this is not a database ' * 400)))
$before = (Get-FileHash -LiteralPath $db -Algorithm SHA256).Hash
$filesBefore = @(Get-ChildItem -LiteralPath $dir -Recurse -Name | Sort-Object)
$report = [ordered]@{ exe = $Exe; data = $dir }
$env:STOREFLOW_TEST_DATA = $dir
$started = Get-Date
$startArgs = @{ FilePath = $Exe; ArgumentList = $AppArgs; PassThru = $true }
if ($WorkDir) { $startArgs.WorkingDirectory = $WorkDir }
$proc = Start-Process @startArgs
Remove-Item Env:\STOREFLOW_TEST_DATA -ErrorAction SilentlyContinue
$text = $null; $dlg = [IntPtr]::Zero; $deadline = (Get-Date).AddSeconds(30)
while ((Get-Date) -lt $deadline -and -not $proc.HasExited) {
  $text = [NativeDialog]::Find([uint32]$proc.Id, [ref]$dlg)
  if ($text) { break }
  Start-Sleep -Milliseconds 100
}
$report.dialogSeenAfterMs = [int]((Get-Date) - $started).TotalMilliseconds
$report.dialogText = $text
if ($text) {
  # A task dialog draws its text with DirectUI (no child windows with text): read it through UI Automation as well.
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $el = [System.Windows.Automation.AutomationElement]::FromHandle($dlg)
    $all = $el.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $names = @($all | ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique)
    $report.dialogTextUiAutomation = ($names -join "`n")
  } catch { $report.dialogTextUiAutomation = "UI Automation failed: $($_.Exception.Message)" }
  $closedAt = Get-Date
  [NativeDialog]::Close($dlg)
  if (-not $proc.WaitForExit(40000)) { $report.exited = $false; try { $proc.Kill() } catch { } }
  else { $report.exited = $true; $report.exitCode = $proc.ExitCode; $report.exitedAfterCloseMs = [int]((Get-Date) - $closedAt).TotalMilliseconds }
} else {
  $report.exited = $proc.HasExited
  if (-not $proc.HasExited) { try { $proc.Kill() } catch { } }
}
Start-Sleep -Milliseconds 500
$report.dbUntouched = ((Get-FileHash -LiteralPath $db -Algorithm SHA256).Hash -eq $before)
$filesAfter = @(Get-ChildItem -LiteralPath $dir -Recurse -Name | Sort-Object)
$report.removedFiles = @($filesBefore | Where-Object { $filesAfter -notcontains $_ })
$report.leftoverProcesses = @(Get-Process -Id $proc.Id -ErrorAction SilentlyContinue).Count
Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
$json = $report | ConvertTo-Json -Depth 4
if ($Out) { $json | Set-Content -Encoding UTF8 $Out }
$json
