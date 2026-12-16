# Runs the automatic rank reader once.
#
# It opens a SEPARATE Chrome (its own profile, so your everyday Chrome is never touched). A small extension of our own in that
# profile (tools/rank-reader-extension, loaded unpacked once) runs the reader script (tools/tracker-ranks.user.js) when the page
# address ends in "#zs-auto": it asks the league site who is due, reads each player, sends the result back, then tells the site it
# is finished. This script waits for that, then closes the reader's Chrome. (Tampermonkey used to do this job; Chrome kept removing
# it from the profile. Chrome only removes Web Store extensions it thinks are corrupted, not unpacked ones.)
#
# Before every run the extension folder is refreshed: reader.js is a copy of the current script, and config.js holds the site
# address and the reader token (from the site's .env; never committed, never shown on a page: only the extension's background
# script reads it).
#
# Chrome is opened once, on a tiny start page that waits a few seconds (so the extension is ready) and then moves itself to the
# reader page. (It used to open a blank page and then hand the reader address to the running Chrome with a second launch; when the
# scheduled task started it, Chrome stopped taking that hand-off from Nov 20 and sat on the blank page, so there is one launch now.)
#
# The daily scheduled task (install-rank-reader.bat) and the "Read ... now" buttons on the site's Teams page both run this.
#
#   -Setup              open the reader's Chrome on its extensions page, so you can load the extension once ("Load unpacked")
#   -Prepare            refresh the extension folder (reader.js and config.js) and stop
#   -DryRun             show what would be started, start nothing
#   -CloseOnly          close the reader's Chrome properly (if it is open) and do nothing else
#   -MaxMinutes         the longest a run may take (default 120)
#   -NoCheckInMinutes   give up if the script has not contacted the site after this long (default 4)
#   -WarmUpSeconds      how long Chrome gets to start up before the reader page is opened (default 15)

param(
  [switch]$Setup,
  [switch]$Prepare,
  [switch]$DryRun,
  [switch]$CloseOnly,
  [int]$MaxMinutes = 120,
  [int]$NoCheckInMinutes = 4,
  [int]$WarmUpSeconds = 15
)

$ErrorActionPreference = 'Stop'
$profileName = 'ZephyrRankAgent'
$profileDir = Join-Path $env:LOCALAPPDATA $profileName
$siteDir = Split-Path -Parent $PSScriptRoot
$logFile = Join-Path $siteDir 'rank-agent.log'
$envFile = Join-Path $siteDir '.env'
$runUrl = 'https://rocketleague.tracker.network/rocket-league#zs-auto'
$setupUrl = 'chrome://extensions'
# The start page: waits WarmUpSeconds, then goes to the reader page by itself (written into the address, so no file is needed).
function Get-StartUrl([int]$seconds) {
  $page = '<!doctype html><title>Zephyr rank reader</title><meta http-equiv="refresh" content="{0};url={1}"><p style="font:16px sans-serif">Starting the rank reader...</p>' -f $seconds, $runUrl
  return 'data:text/html;charset=utf-8,' + [Uri]::EscapeDataString($page)
}
$extDir = Join-Path $PSScriptRoot 'rank-reader-extension'
$helperDir = Join-Path $PSScriptRoot 'clearance-extension'

function Write-Log([string]$text) {
  $line = '[{0}] {1}' -f (Get-Date -Format 'ddd MM/dd/yyyy HH:mm:ss'), $text
  Write-Output $line
  try {
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    if ((Get-Item $logFile).Length -gt 200KB) { (Get-Content $logFile -Tail 400) | Set-Content -Path $logFile -Encoding UTF8 } # keep it small
  } catch { }
}

# A value from the site's .env (never printed or logged).
function Get-EnvValue([string]$name) {
  if (-not (Test-Path $envFile)) { return $null }
  $m = Select-String -Path $envFile -Pattern ('^\s*' + $name + '\s*=\s*(.+?)\s*$') | Select-Object -First 1
  if (-not $m) { return $null }
  return $m.Matches[0].Groups[1].Value.Trim('"', "'")
}

$port = 3000
$p = Get-EnvValue 'PORT'
if ($p -match '^\d+$') { $port = [int]$p }
$siteBase = "http://127.0.0.1:$port"
# RANK_AGENT_SITE (in THIS PC's .env) points the reader at the league site when the site runs somewhere else, for example RANK_AGENT_SITE=https://zephyrseries.com
$remote = Get-EnvValue 'RANK_AGENT_SITE'
if ($remote -match '^https://[A-Za-z0-9.-]+(:\d+)?/?$') { $siteBase = $remote.TrimEnd('/') }
$token = Get-EnvValue 'RANK_AGENT_TOKEN'

# Refreshes the extension folder: reader.js is the current reader script, config.js the site address and the reader token.
function Update-Extension {
  Copy-Item -Path (Join-Path $PSScriptRoot 'tracker-ranks.user.js') -Destination (Join-Path $extDir 'reader.js') -Force
  $cfg = [ordered]@{ site = $siteBase; token = [string]$token } | ConvertTo-Json -Compress
  $line = 'self.ZS_CONFIG = ' + $cfg + ';'
  [IO.File]::WriteAllText((Join-Path $extDir 'config.js'), $line, (New-Object Text.UTF8Encoding($false)))
}

function Find-Chrome {
  $candidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }
  $reg = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe' -ErrorAction SilentlyContinue
  if ($reg -and $reg.'(default)' -and (Test-Path $reg.'(default)')) { return $reg.'(default)' }
  return $null
}

# Only the reader's own Chrome processes (the ones started with its profile folder), never your everyday Chrome.
function Get-AgentProcesses {
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$profileName*" }
}
# What the reader's Chrome window is showing (its tab title), for the log when a run gives up. ASCII only, short.
function Get-AgentWindowTitle {
  $ids = @(Get-AgentProcesses | ForEach-Object { $_.ProcessId })
  if ($ids.Count -eq 0) { return '' }
  $t = (Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle
  $t = ([string]$t -replace '[^\x20-\x7e]', '' -replace ' - Google Chrome$', '').Trim()
  return $t.Substring(0, [Math]::Min(80, $t.Length))
}
function Test-AgentWindowOpen {
  $ids = @(Get-AgentProcesses | ForEach-Object { $_.ProcessId })
  if ($ids.Count -eq 0) { return $false }
  $withWindow = Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
  return [bool]$withWindow
}

# Closes the reader's Chrome the polite way first (like clicking the window's X), so it can save its profile. Force-closing a
# running Chrome can leave the profile half written and make Chrome report extensions as corrupted. Only if it has not gone
# after 20 seconds is it ended by force.
function Close-AgentChrome {
  $until = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $until -and (Get-AgentProcesses)) {
    $ids = @(Get-AgentProcesses | ForEach-Object { $_.ProcessId })
    foreach ($proc in @(Get-Process -Id $ids -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })) { [void]$proc.CloseMainWindow() }
    Start-Sleep -Seconds 2
  }
  $left = @(Get-AgentProcesses)
  if ($left.Count) {
    Write-Log 'The reader''s Chrome did not close by itself, so it was ended by force.'
    foreach ($proc in $left) { Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue }
  }
}

# What the site says about the reader (has the script contacted it? has the run finished?), or $null if it cannot be asked.
function Get-AgentStatus {
  if (-not $token) { return $null }
  try { return Invoke-RestMethod -Uri "$siteBase/api/rank-agent/status" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 5 } catch { return $null }
}

# Tells the site a run did not work out, so it can alert staff: a run that never reached the site cannot say so itself.
# It uses the same "run is over" call, with a note that starts with Stopped. Nothing is sent if the site cannot be reached.
function Send-Failure([string]$why) {
  if (-not $token) { return }
  $note = switch -Regex ($why) {
    '^gave up.*?after (\d+) minutes' { "Stopped: the reader never contacted the site after $($Matches[1]) minutes. Chrome or its extension on the PC may need attention."; break }
    '^stopped after (\d+) minutes' { "Stopped: the run was still going after $($Matches[1]) minutes."; break }
    '^the window was closed' { "Stopped: the reader's Chrome window was closed before the run finished."; break }
    default { 'Stopped: ' + (($why -replace '\(.*$', '' -replace '\s+', ' ').Trim()) }
  }
  try {
    $body = @{ read = 0; failed = 0; note = $note.Substring(0, [Math]::Min(150, $note.Length)) } | ConvertTo-Json -Compress
    Invoke-RestMethod -Method Post -Uri "$siteBase/api/rank-agent/done" -Headers @{ Authorization = "Bearer $token" } -ContentType 'application/json' -Body $body -TimeoutSec 10 | Out-Null
  } catch { }
}

if ($Prepare) { Update-Extension; Write-Output ('Extension folder refreshed: {0}' -f $extDir); exit 0 }

$chrome = Find-Chrome
if (-not $chrome) { Write-Log 'Chrome was not found, so the reader cannot run.'; exit 1 }

# The flags keep the page running at full speed even if the window is covered or minimized, and stop Chrome lingering in the background.
$common = @(
  ('--user-data-dir="{0}"' -f $profileDir),
  '--no-first-run', '--no-default-browser-check',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  '--disable-background-mode', '--hide-crash-restore-bubble'
)

if ($DryRun) {
  Write-Output "Chrome:   $chrome"
  Write-Output "Profile:  $profileDir"
  if ($Setup) { Write-Output "Opens:    $setupUrl  (load these folders with Load unpacked: $extDir ; $helperDir)" }
  else { Write-Output "Opens:    a start page that waits $WarmUpSeconds s, then goes to $runUrl" }
  Write-Output "Common flags: $($common -join ' ')"
  Write-Output ("Token in .env: {0}   Site: {1}" -f [bool]$token, $siteBase)
  Write-Output ("Already open: {0}" -f [bool](Get-AgentProcesses))
  exit 0
}

if ($CloseOnly) { # close the reader's Chrome properly and stop (handy after setup)
  if (Get-AgentProcesses) { Close-AgentChrome; Write-Log 'Closed the reader''s Chrome.' } else { Write-Output 'The reader''s Chrome is not open.' }
  exit 0
}

$open = @(Get-AgentProcesses)
if ($open.Count) {
  # A window older than the longest run is stuck (or was left open after setup): close it, or no run would ever start again.
  $oldest = ($open | Sort-Object CreationDate | Select-Object -First 1).CreationDate
  if ($Setup -or -not $oldest -or ((Get-Date) - $oldest).TotalMinutes -le $MaxMinutes) {
    Write-Log 'The reader''s Chrome is already open (close it, for example after setup), so nothing was started.'
    exit 0
  }
  Write-Log 'The reader''s Chrome had been open too long, so it is being closed first.'
  Close-AgentChrome
}

if ($Setup) {
  Update-Extension
  try { Set-Clipboard -Value $extDir } catch { } # so the folder can be pasted into Chrome's folder dialog
  Write-Log ('Opening the reader''s Chrome for setup. Turn on Developer mode, press Load unpacked twice, choosing: {0} and {1} (the reader folder is on the clipboard)' -f $extDir, $helperDir)
  Start-Process -FilePath $chrome -ArgumentList ($common + @('--window-size=1280,900', $setupUrl))
  exit 0
}

Update-Extension

$began = Get-Date
Write-Log 'Starting the automatic rank reader.'
$startMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
# Minimized and without taking focus (window style 7), so it never pulls you out of what you are doing. Click it on the taskbar to
# watch. Do not add --window-size here: Chrome then opens a normal window and takes focus (tried Dec 2026).
# Nothing is synced into this profile during a run. Chrome had put Tampermonkey back into it (its changelog tab opened in front of the
# start page on Dec 14 2026 and the run never reached the site). Do NOT add --disable-extensions-except here: it also switches off our
# own "Load unpacked" extension (tested Dec 15 2026, the run never reached the site).
$runFlags = @('--disable-sync')
$commandLine = '"{0}" {1}' -f $chrome, (($common + $runFlags + (Get-StartUrl $WarmUpSeconds)) -join ' ')
[void](New-Object -ComObject WScript.Shell).Run($commandLine, 7, $false)
Start-Sleep -Seconds $WarmUpSeconds
$started = Get-Date

$deadline = $started.AddMinutes($MaxMinutes)
$reason = 'finished'
Start-Sleep -Seconds 20
while ($true) {
  if (-not (Test-AgentWindowOpen)) { $reason = 'the window was closed'; break }
  $st = Get-AgentStatus
  if ($st) {
    if ([int64]$st.doneAt -ge $startMs) {
      if ($st.paused) { $reason = 'finished: waiting after a human check, nothing was read' }
      elseif ($st.lastRun -and $st.lastRun.note) { $reason = 'finished ({0} read, {1} failed). {2}' -f $st.lastRun.read, $st.lastRun.failed, $st.lastRun.note }
      break
    }
    if ([int64]$st.seenAt -lt $startMs -and ((Get-Date) - $started).TotalMinutes -gt $NoCheckInMinutes) {
      $reason = "gave up: the script never contacted the site after $NoCheckInMinutes minutes (is the extension loaded in the reader's Chrome? Settings > Player ranks > Open the reader's Chrome for setup). The window showed: '$(Get-AgentWindowTitle)'"
      break
    }
  }
  if ((Get-Date) -gt $deadline) { $reason = "stopped after $MaxMinutes minutes"; break }
  Start-Sleep -Seconds 10
}
Start-Sleep -Seconds 3
if ($reason -match '^(gave up|stopped after|the window was closed)') {
  $after = Get-AgentStatus # a window that closed itself right after finishing is not a failure
  if (-not $after -or [int64]$after.doneAt -lt $startMs) { Send-Failure $reason }
}
Close-AgentChrome
$took = (Get-Date) - $began
$tookText = if ($took.TotalMinutes -lt 2) { '{0:N0} seconds' -f $took.TotalSeconds } else { '{0:N0} minutes' -f $took.TotalMinutes }
Write-Log ('Rank reader ended: {0} (took {1}).' -f $reason, $tookText)
