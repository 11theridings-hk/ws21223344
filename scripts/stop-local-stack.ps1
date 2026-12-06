<#
.SYNOPSIS
  Stop processes started by start-local-stack.ps1

.EXAMPLE
  .\scripts\stop-local-stack.ps1
#>
[CmdletBinding()]
param(
  [switch]$AlsoKillOrphanChrome
)

. (Join-Path $PSScriptRoot "lib\local-stack-common.ps1")

$RepoRoot = Get-RepoRoot
Set-Location $RepoRoot

Write-Host "=== local stack stop ==="
$state = Read-PidState -RepoRoot $RepoRoot
if ($state.Count -eq 0) {
  Write-Host "No logs/local-stack.pids.json — nothing tracked."
} else {
  foreach ($name in @("ngrok", "local-agent", "dual-demo-proxy", "demo-b", "demo-a")) {
    if ($state.ContainsKey($name)) {
      $entry = $state[$name]
      $pidVal = 0
      if ($entry.pid) { $pidVal = [int]$entry.pid }
      elseif ($entry.Pid) { $pidVal = [int]$entry.Pid }
      Stop-PidTree -ProcessId $pidVal -Name $name
    }
  }
  # Any leftover keys
  foreach ($name in @($state.Keys)) {
    if ($name -in @("ngrok", "local-agent", "dual-demo-proxy", "demo-b", "demo-a")) { continue }
    $entry = $state[$name]
    $pidVal = 0
    if ($entry.pid) { $pidVal = [int]$entry.pid }
    Stop-PidTree -ProcessId $pidVal -Name $name
  }
}

$pidFile = Get-PidFile -RepoRoot $RepoRoot
if (Test-Path -LiteralPath $pidFile) {
  Remove-Item -LiteralPath $pidFile -Force
  Write-Host "[stop] removed $pidFile"
}

if ($AlsoKillOrphanChrome) {
  Write-Host "[stop] AlsoKillOrphanChrome: run recover-wa-session.ps1 for safer lock cleanup"
  & (Join-Path $PSScriptRoot "recover-wa-session.ps1") -SkipConfirm
}

Write-Host "Done. Session files under packages/local-agent/.wwebjs_auth were kept."
