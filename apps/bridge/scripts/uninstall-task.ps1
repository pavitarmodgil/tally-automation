<#
.SYNOPSIS
  Stops and removes the Tally Bridge start-up task created by install-task.ps1.

.DESCRIPTION
  In PowerShell opened with "Run as administrator":

    powershell -ExecutionPolicy Bypass -File scripts\uninstall-task.ps1

  The folder, .env and logs stay. Vouchers waiting in the app stay queued until a bridge
  runs again.

  Needs owner verification: not yet run on a real PC.
#>
param([string]$TaskName = "Tally Bridge")
$ErrorActionPreference = "Stop"

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Open PowerShell with 'Run as administrator' and run this again."
}
if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
  Write-Host "No task named '$TaskName'; nothing to remove."
  exit 0
}
Stop-ScheduledTask -TaskName $TaskName
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Removed '$TaskName'."
