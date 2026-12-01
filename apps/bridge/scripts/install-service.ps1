<#
.SYNOPSIS
  Installs the Tally Bridge as a Windows service with NSSM (https://nssm.cc).

.DESCRIPTION
  Run from the tally-bridge folder, in PowerShell opened with "Run as administrator":

    powershell -ExecutionPolicy Bypass -File scripts\install-service.ps1 -Nssm C:\tools\nssm.exe

  It runs "node bridge\main.js --check" first and stops if anything is wrong. The service
  starts with Windows, restarts 10 seconds after a crash, and writes logs\service.log
  (rotated at 5 MB). Remove it with scripts\uninstall-service.ps1.

  Needs owner verification: written for Windows 10/11 and NSSM 2.24; not yet run on a real PC.
#>
param(
  [string]$ServiceName = "TallyBridge",
  [string]$Nssm = "nssm"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Open PowerShell with 'Run as administrator' and run this again."
}
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw "Node.js is not installed. Install the 24 LTS from https://nodejs.org first." }
$nssmExe = (Get-Command $Nssm -ErrorAction SilentlyContinue).Source
if (-not $nssmExe) {
  throw "NSSM not found. Download it from https://nssm.cc, unzip it, and pass -Nssm C:\path\to\nssm.exe"
}
if (-not (Test-Path (Join-Path $root ".env"))) {
  throw "Copy .env.example to .env in $root and fill in BRIDGE_API_URL and BRIDGE_KEY first."
}
if (Get-Service -Name $ServiceName -ErrorAction SilentlyContinue) {
  throw "A service named $ServiceName already exists. Run scripts\uninstall-service.ps1 first."
}

Write-Host "Checking the bridge settings..."
& $node (Join-Path $root "bridge\main.js") --check
if ($LASTEXITCODE -ne 0) { throw "The check failed. Fix the lines marked FAIL above, then run this again." }

$logs = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$log = Join-Path $logs "service.log"

& $nssmExe install $ServiceName $node (Join-Path $root "bridge\main.js")
if ($LASTEXITCODE -ne 0) { throw "NSSM could not install the service." }
& $nssmExe set $ServiceName AppDirectory $root | Out-Null
& $nssmExe set $ServiceName DisplayName "Tally Bridge" | Out-Null
& $nssmExe set $ServiceName Description "Posts vouchers from the order app into TallyPrime on this PC." | Out-Null
& $nssmExe set $ServiceName Start SERVICE_AUTO_START | Out-Null
& $nssmExe set $ServiceName AppExit Default Restart | Out-Null
& $nssmExe set $ServiceName AppRestartDelay 10000 | Out-Null
& $nssmExe set $ServiceName AppStdout $log | Out-Null
& $nssmExe set $ServiceName AppStderr $log | Out-Null
& $nssmExe set $ServiceName AppRotateFiles 1 | Out-Null
& $nssmExe set $ServiceName AppRotateOnline 1 | Out-Null
& $nssmExe set $ServiceName AppRotateBytes 5242880 | Out-Null
& $nssmExe start $ServiceName
if ($LASTEXITCODE -ne 0) { throw "The service was installed but did not start. See $log." }

Write-Host ""
Write-Host "Installed and started $ServiceName. It starts with Windows."
Write-Host "Log: $log    Status: Get-Service $ServiceName"
