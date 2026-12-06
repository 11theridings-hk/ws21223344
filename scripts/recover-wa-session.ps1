<#
.SYNOPSIS
  Recover from Chromium EBUSY / SingletonLock after a hard kill.

.DESCRIPTION
  Stops tracked local-agent if present, removes Chrome profile lock files under
  WA_SESSION_DIR, and optionally ends chrome.exe processes. Does NOT delete the
  LocalAuth session (no re-QR unless you pass -WipeSession).

.EXAMPLE
  .\scripts\recover-wa-session.ps1
  .\scripts\recover-wa-session.ps1 -KillChrome
#>
[CmdletBinding()]
param(
  [switch]$KillChrome,
  [switch]$WipeSession,
  [switch]$SkipConfirm
)

. (Join-Path $PSScriptRoot "lib\local-stack-common.ps1")

$RepoRoot = Get-RepoRoot
Set-Location $RepoRoot

$rootEnv = Import-DotEnvFile -Path (Join-Path $RepoRoot ".env")
$sessionRel = if ($rootEnv["WA_SESSION_DIR"]) { $rootEnv["WA_SESSION_DIR"] } else { ".\.wwebjs_auth" }
$clientId = if ($rootEnv["WA_CLIENT_ID"]) { $rootEnv["WA_CLIENT_ID"] } else { "wa-gateway-local-agent" }

# Prefer package-local session (start-local-stack runs agent with cwd=packages/local-agent).
$candidates = @(
  (Join-Path $RepoRoot "packages\local-agent\.wwebjs_auth"),
  (Join-Path (Join-Path $RepoRoot "packages\local-agent") $sessionRel),
  (Join-Path $RepoRoot $sessionRel)
)

Write-Host "=== WA session EBUSY recovery ==="

$state = Read-PidState -RepoRoot $RepoRoot
if ($state.ContainsKey("local-agent") -and $state["local-agent"].pid) {
  Stop-PidTree -ProcessId ([int]$state["local-agent"].pid) -Name "local-agent"
  Start-Sleep -Seconds 2
}

if ($KillChrome) {
  if (-not $SkipConfirm) {
    Write-Warning "This ends ALL chrome.exe processes on this machine."
    $ans = Read-Host "Type YES to continue"
    if ($ans -ne "YES") {
      Write-Host "Aborted."
      exit 1
    }
  }
  Get-Process chrome -ErrorAction SilentlyContinue | ForEach-Object {
    Write-Host "[recover] stopping chrome pid=$($_.Id)"
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Seconds 2
}

$lockNames = @("SingletonLock", "SingletonCookie", "lockfile", "SingletonSocket")
$removed = @()
foreach ($dir in $candidates) {
  if (-not (Test-Path -LiteralPath $dir)) { continue }
  Write-Host "[recover] scanning $dir"
  Get-ChildItem -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue |
    Where-Object { $lockNames -contains $_.Name } |
    ForEach-Object {
      try {
        Remove-Item -LiteralPath $_.FullName -Force
        $removed += $_.FullName
        Write-Host "[recover] removed $($_.FullName)"
      } catch {
        Write-Warning "[recover] could not remove $($_.FullName): $_"
      }
    }

  if ($WipeSession) {
    if (-not $SkipConfirm) {
      Write-Warning "WipeSession deletes LocalAuth data — you will need to scan QR again."
      $ans = Read-Host "Type YES to wipe $dir"
      if ($ans -ne "YES") {
        Write-Host "Skipped wipe for $dir"
        continue
      }
    }
    Remove-Item -LiteralPath $dir -Recurse -Force
    Write-Host "[recover] wiped $dir"
  }
}

$sessionFolderHint = Join-Path $candidates[0] "session-$clientId"
Write-Host ""
Write-Host "Removed $($removed.Count) lock file(s)."
Write-Host "Expected session folder: $sessionFolderHint"
Write-Host "Next: .\scripts\start-local-stack.ps1"
Write-Host "If still EBUSY: close Chrome, re-run with -KillChrome, then start again."
Write-Host "Only use -WipeSession when you accept re-pairing via /pair."
