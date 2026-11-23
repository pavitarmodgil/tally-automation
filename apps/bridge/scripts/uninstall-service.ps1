<#
.SYNOPSIS
  Stops and removes the Tally Bridge service installed by install-service.ps1.

.DESCRIPTION
  In PowerShell opened with "Run as administrator", from the tally-bridge folder:

    powershell -ExecutionPolicy Bypass -File scripts\uninstall-service.ps1 -Nssm C:\tools\nssm.exe

  The folder, .env and logs stay; delete them yourself if you no longer need them.
  Vouchers waiting in the app stay queued until a bridge runs again.

  Needs owner verification: not yet run on a real PC.
#>
param(
  [string]$ServiceName = "TallyBridge",
  [string]$Nssm = "nssm"
)
$ErrorActionPreference = "Stop"

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Open PowerShell with 'Run as administrator' and run this again."
}
if (-not (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue)) {
  Write-Host "No service named $ServiceName; nothing to remove."
  exit 0
}
$nssmExe = (Get-Command $Nssm -ErrorAction SilentlyContinue).Source
if (-not $nssmExe) { throw "NSSM not found. Pass -Nssm C:\path\to\nssm.exe" }

& $nssmExe stop $ServiceName | Out-Null
& $nssmExe remove $ServiceName confirm
if ($LASTEXITCODE -ne 0) { throw "NSSM could not remove $ServiceName." }
Write-Host "Removed $ServiceName."
