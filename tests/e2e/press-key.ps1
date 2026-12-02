# 제목에 $Title 이 들어간 창을 앞으로 가져와 실제 키 입력을 보낸다 (가상 키 코드).
# 창이 앞으로 오지 않았으면 키를 보내지 않는다 — 엉뚱한 창에 입력되지 않게.
param(
  [Parameter(Mandatory)] [string]$Title,
  [Parameter(Mandatory)] [int]$Key,
  [int[]]$Modifiers = @()
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class DualtrWin {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
"@

$KEYUP = 2
$zero = [UIntPtr]::Zero
$proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
if (-not $proc) { Write-Output 'NO_WINDOW'; exit }
$hwnd = $proc.MainWindowHandle

# 다른 프로세스의 창을 앞으로 가져오려면 직전에 입력 이벤트가 있어야 한다 (Windows 제약) → Alt 를 한 번 눌렀다 뗀다.
[DualtrWin]::keybd_event(0x12, 0, 0, $zero)
[DualtrWin]::keybd_event(0x12, 0, $KEYUP, $zero)
[DualtrWin]::ShowWindow($hwnd, 9) | Out-Null
[DualtrWin]::SetForegroundWindow($hwnd) | Out-Null
Start-Sleep -Milliseconds 600
if ([DualtrWin]::GetForegroundWindow() -ne $hwnd) { Write-Output 'NOT_FOREGROUND'; exit }

foreach ($m in $Modifiers) { [DualtrWin]::keybd_event([byte]$m, 0, 0, $zero) }
[DualtrWin]::keybd_event([byte]$Key, 0, 0, $zero)
Start-Sleep -Milliseconds 50
[DualtrWin]::keybd_event([byte]$Key, 0, $KEYUP, $zero)
foreach ($m in $Modifiers) { [DualtrWin]::keybd_event([byte]$m, 0, $KEYUP, $zero) }
Write-Output 'SENT'
