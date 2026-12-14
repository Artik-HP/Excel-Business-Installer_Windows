<#
.SYNOPSIS
  Проходит мастер установки (или удаления) StoreFlow как пользователь.
  Используется для приёмки установщика: «чекбокс ярлыка действительно предлагается,
  включённый создаёт ярлык, выключенный — нет».

.DESCRIPTION
  Окна NSIS отдают UI Automation только Pane без паттернов, поэтому элементы
  перечисляются через UIA (имя, класс, HWND), а действия выполняются настоящими
  Win32-сообщениями (BM_CLICK / BM_GETCHECK) — как клик мыши.

.EXAMPLE
  # установка с включённым чекбоксом и снимком страницы
  .\installer-gui-test.ps1 -Setup .\StoreFlow-Setup-0.2.0.exe -Desktop on -Screenshot page.png
  # установка со снятым чекбоксом
  .\installer-gui-test.ps1 -Setup .\StoreFlow-Setup-0.2.0.exe -Desktop off
  # удаление (на вопрос про данные отвечаем «Нет»)
  .\installer-gui-test.ps1 -Uninstaller "$env:LOCALAPPDATA\Programs\StoreFlow Business Manager\Uninstall StoreFlow Business Manager.exe" -DeleteData no

  Скрипт НИКОГДА не запускает установленное приложение (снимает галочку «Запустить»).
  Ответ «Да» на вопрос об удалении данных стирает %APPDATA%\<имя пакета> — используйте
  его только с тестовой идентичностью пакета, а не с рабочими данными.
#>
param(
  [string]$Setup = '',
  [string]$Uninstaller = '',
  [ValidateSet('on', 'off')][string]$Desktop = 'on',
  [ValidateSet('yes', 'no')][string]$DeleteData = 'no',
  [string]$InstallDir = '',
  [string]$Screenshot = '',
  [int]$TimeoutSec = 240
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Win32Ui {
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
'@
function Trace([string]$m) { if ($env:SF_GUI_TRACE) { Add-Content -LiteralPath $env:SF_GUI_TRACE -Value ((Get-Date -Format 'HH:mm:ss.fff') + ' ' + $m) } }
$UIA = [System.Windows.Automation.AutomationElement]
$Scope = [System.Windows.Automation.TreeScope]

function Save-WindowPng([IntPtr]$handle, [string]$path) {
  $rect = New-Object Win32Ui+RECT
  [void][Win32Ui]::GetWindowRect($handle, [ref]$rect)
  $w = $rect.Right - $rect.Left; $h = $rect.Bottom - $rect.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  [void][Win32Ui]::PrintWindow($handle, $hdc, 2)
  $g.ReleaseHdc($hdc); $g.Dispose()
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
}
function Get-TopWindows([int]$processId) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($UIA::ProcessIdProperty, $processId)
  $UIA::RootElement.FindAll($Scope::Children, $cond)
}
function Get-Controls($window) {
  $all = $window.FindAll($Scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($e in $all) {
    $h = [IntPtr]$e.Current.NativeWindowHandle
    [pscustomobject]@{
      Class     = $e.Current.ClassName
      Hwnd      = $h
      Name      = $e.Current.Name
      Id        = $e.Current.AutomationId
      Enabled   = ($h -ne [IntPtr]::Zero) -and [Win32Ui]::IsWindowEnabled($h)
      Offscreen = $e.Current.IsOffscreen
    }
  }
}
# Нажатие кнопки доставляется так же, как при настоящем клике: родителю уходит WM_COMMAND(BN_CLICKED, id).
# BM_CLICK кнопке на странице nsDialogs не срабатывает (модальный цикл страницы), а SendMessage
# блокируется на время работы обработчика, поэтому используется PostMessage.
function Click-Button([IntPtr]$hwnd, [string]$id) {
  [void][Win32Ui]::PostMessage([Win32Ui]::GetParent($hwnd), 0x0111, [IntPtr][int]$id, $hwnd)   # WM_COMMAND
}
# Для флажка BM_CLICK работает и переключает состояние так же, как мышь.
function Click-Check([IntPtr]$hwnd) { [void][Win32Ui]::PostMessage($hwnd, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) }
function Get-Check([IntPtr]$hwnd) { return ([int][Win32Ui]::SendMessage($hwnd, 0x00F0, [IntPtr]::Zero, [IntPtr]::Zero)) -eq 1 }   # BM_GETCHECK
function Set-Check([IntPtr]$hwnd, [bool]$want) {
  if ((Get-Check $hwnd) -ne $want) { Click-Check $hwnd; Start-Sleep -Milliseconds 400 }   # настоящий клик пользователя
  return (Get-Check $hwnd)
}

function Get-WizardProcs {
  if ($Uninstaller) {
    # Деинсталлятор NSIS копирует себя во временную папку ~nsu.tmp как Un_<буква>.exe (цепочка Un_A -> Un_B -> Un_C);
    # окно принадлежит одному из порождённых процессов.
    # Путь к временной папке не сравниваем: на раннере GitHub GetTempPath() даёт короткое имя (RUNNER~1), а Process.Path — длинное (runneradmin).
    return @(Get-Process -Name 'Un_*' -ErrorAction SilentlyContinue | Where-Object { $_.Path -match '\\~nsu[^\\]*\\Un_[^\\]*\.exe$' -and $_.StartTime -ge $t0.AddSeconds(-2) })
  }
  $proc.Refresh()
  if ($proc.HasExited) { return @() } else { return @($proc) }
}

$desktopLabel = 'ярлык на рабочем столе|desktop shortcut|ярлик на робочому столі'
$runLabel = 'запустить|run |запустити'
$log = New-Object System.Collections.Generic.List[string]
$sawShortcutPage = $false
$shortcutDefaultChecked = $null
$shortcutFinalChecked = $null
$sawDataPrompt = $false
$installSeenAt = $null

$t0 = Get-Date
if ($Setup) {
  $setupArgs = @('/currentuser')
  if ($InstallDir) { $setupArgs += "/D=$InstallDir" }
  $exe = (Resolve-Path $Setup).Path
  $proc = Start-Process -FilePath $exe -ArgumentList $setupArgs -PassThru
} elseif ($Uninstaller) {
  $exe = (Resolve-Path $Uninstaller).Path
  $launcher = Start-Process -FilePath $exe -ArgumentList '/currentuser' -PassThru
  $proc = $launcher   # только для кода возврата; окна ищутся у всех Un_*
} else { throw 'Укажите -Setup или -Uninstaller' }

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$lastSig = ''
$idle = 0
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 600
  $live = @(Get-WizardProcs)
  if ($live.Count -eq 0) {
    # деинсталлятор-запускатель завершается сразу; ждём появления первого Un_*
    if ($Uninstaller -and ((Get-Date) - $t0).TotalSeconds -lt 20 -and -not $log.Count) { continue }
    $idle++
    if ($idle -ge 2) { break } else { continue }
  }
  $idle = 0
  $windows = @($live | ForEach-Object { Get-TopWindows $_.Id })
  if (-not $windows -or $windows.Count -eq 0) { continue }
  foreach ($win in $windows) {
    Trace 'enumerate controls'
    $controls = @(Get-Controls $win)
    Trace ('controls=' + $controls.Count)
    if (-not $controls.Count) { continue }
    $sig = ($controls | Where-Object { -not $_.Offscreen -and $_.Name } | ForEach-Object { "$($_.Class):$($_.Name)" }) -join ' | '
    if ($sig -ne $lastSig) { $log.Add($sig); $lastSig = $sig }

    # --- вопрос об удалении данных (MessageBox Да/Нет: id 6 / 7) ---
    $yes = $controls | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq '6' -and -not $_.Offscreen } | Select-Object -First 1
    $no  = $controls | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq '7' -and -not $_.Offscreen } | Select-Object -First 1
    if ($yes -and $no) {
      $sawDataPrompt = $true
      if ($DeleteData -eq 'yes') { Click-Button $yes.Hwnd '6' } else { Click-Button $no.Hwnd '7' }
      Start-Sleep -Milliseconds 400
      continue
    }

    # --- страница «Ярлыки» ---
    $desk = $controls | Where-Object { $_.Class -eq 'Button' -and $_.Name -match $desktopLabel } | Select-Object -First 1
    if ($desk -and -not $sawShortcutPage) {
      $sawShortcutPage = $true
      Trace ('page found, hwnd=' + $desk.Hwnd)
      $shortcutDefaultChecked = Get-Check $desk.Hwnd
      Trace ('default=' + $shortcutDefaultChecked)
      if ($Screenshot) { Save-WindowPng ([IntPtr]$win.Current.NativeWindowHandle) $Screenshot }
      Trace 'toggling'
      $shortcutFinalChecked = Set-Check $desk.Hwnd ($Desktop -eq 'on')
      Trace ('final=' + $shortcutFinalChecked)
    }

    # --- страница завершения: приложение не запускаем ---
    $run = $controls | Where-Object { $_.Class -eq 'Button' -and $_.Name -match $runLabel -and $_.Id -ne '1' } | Select-Object -First 1
    if ($run) { [void](Set-Check $run.Hwnd $false) }

    # --- основная кнопка мастера (Далее / Установить / Готово / Удалить), id = 1 ---
    $primary = $controls | Where-Object { $_.Class -eq 'Button' -and $_.Id -eq '1' -and $_.Enabled -and -not $_.Offscreen } | Select-Object -First 1
    if ($primary) {
      # Кнопка «Установить» стоит на последней странице перед копированием. Если чекбокс ярлыка ещё не
      # появился, страница создаётся — подождём, иначе пропустим её (тест не должен нажимать вслепую).
      if ($Setup -and -not $sawShortcutPage -and $primary.Name -match 'установить|install|встановити') {
        if (-not $installSeenAt) { $installSeenAt = Get-Date }
        if (((Get-Date) - $installSeenAt).TotalSeconds -lt 10) { continue }
      }
      Trace ('click primary hwnd=' + $primary.Hwnd + ' name=' + $primary.Name + ' enabled=' + $primary.Enabled)
      Click-Button $primary.Hwnd '1'
    } else { Trace ('no enabled primary; buttons=' + (($controls | Where-Object { $_.Class -eq 'Button' } | ForEach-Object { $_.Id + ':' + $_.Enabled + ':' + $_.Offscreen }) -join ',')) }
  }
}
if ((Get-Date) -ge $deadline) {
  Get-WizardProcs | ForEach-Object { try { $_.Kill() } catch { } }
  throw "Тайм-аут мастера ($TimeoutSec с). Последнее окно: $lastSig"
}
[ordered]@{
  exitCode               = $(if ($Uninstaller) { $null } else { $proc.ExitCode })
  sawShortcutPage        = $sawShortcutPage
  shortcutDefaultChecked = $shortcutDefaultChecked
  shortcutFinalChecked   = $shortcutFinalChecked
  sawDataPrompt          = $sawDataPrompt
  pages                  = $log
} | ConvertTo-Json -Depth 4
