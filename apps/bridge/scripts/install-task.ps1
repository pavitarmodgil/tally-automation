<#
.SYNOPSIS
  Runs the Tally Bridge at Windows start-up with Task Scheduler (no extra software).

.DESCRIPTION
  In PowerShell opened with "Run as administrator", from the tally-bridge folder:

    powershell -ExecutionPolicy Bypass -File scripts\install-task.ps1

  It runs "node bridge\main.js --check" first and stops if anything is wrong. The task starts
  at boot (before anyone signs in), restarts every minute if the bridge stops, and the bridge
  writes logs\bridge.log (rotated at 5 MB, 3 old files kept). Remove it with
  scripts\uninstall-task.ps1. Prefer install-service.ps1 (NSSM) if you can install NSSM.

  Needs owner verification: written for Windows 10/11; not yet run on a real PC.
#>
param([string]$TaskName = "Tally Bridge")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Open PowerShell with 'Run as administrator' and run this again."
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "Node.js is not installed. Install the 24 LTS from https://nodejs.org first." }
if (-not (Test-Path (Join-Path $root ".env"))) {
  throw "Copy .env.example to .env in $root and fill in BRIDGE_API_URL and BRIDGE_KEY first."
}
if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
  throw "A task named '$TaskName' already exists. Run scripts\uninstall-task.ps1 first."
}

Write-Host "Checking the bridge settings..."
& $node (Join-Path $root "bridge\main.js") --check
if ($LASTEXITCODE -ne 0) { throw "The check failed. Fix the lines marked FAIL above, then run this again." }

$action = New-ScheduledTaskAction -Execute $node `
  -Argument "bridge\main.js --log-file logs\bridge.log" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$runAs = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Principal $runAs -Description "Posts vouchers from the order app into TallyPrime on this PC." | Out-Null
Start-ScheduledTask -TaskName $TaskName

Write-Host ""
Write-Host "Registered and started '$TaskName'. It starts with Windows."
Write-Host "Log: $(Join-Path $root 'logs\bridge.log')    Status: Get-ScheduledTask '$TaskName'"
