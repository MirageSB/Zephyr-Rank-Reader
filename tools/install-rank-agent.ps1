# Makes Windows run the automatic rank reader (tools/run-rank-agent.ps1) once a day.
#   -Time 04:00   when to run (24-hour clock, this PC's time)
#   -Remove       take the daily task away again
#
# It runs as you, only while you are signed in to Windows (Chrome needs your desktop), and if the PC was off at that time it
# runs as soon as it can. A run lasts a few minutes. Look at rank-agent.log in the site folder to see what it did.

param(
  [string]$Time = '04:00',
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$taskName = 'Zephyr Rank Reader'

if ($Remove) {
  if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Output "Removed the daily task '$taskName'."
  } else {
    Write-Output "There was no daily task '$taskName'."
  }
  exit 0
}

if ($Time -notmatch '^([01]?\d|2[0-3]):[0-5]\d$') { Write-Error "The time should look like 04:00 (24-hour clock)."; exit 1 }
$script = Join-Path $PSScriptRoot 'run-rank-agent.ps1'
if (-not (Test-Path $script)) { Write-Error "Could not find $script"; exit 1 }

# Started through wscript.exe and tools/run-hidden.vbs, which have no window at all. A task that starts powershell.exe itself opens a
# Windows Terminal window on Windows 11 even with -WindowStyle Hidden, and that window takes your focus (owner, Dec 2026).
$vbs = Join-Path $PSScriptRoot 'run-hidden.vbs'
if (-not (Test-Path $vbs)) { Write-Error "Could not find $vbs"; exit 1 }
$action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"{0}" "{1}"' -f $vbs, $script)
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId ([System.Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Write-Output "Done. Windows will run the rank reader every day at $Time while you are signed in."
Write-Output "To try it now:  Start-ScheduledTask -TaskName '$taskName'   (or use the Read buttons on the site's Teams page)"
