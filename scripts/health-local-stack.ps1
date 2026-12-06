<#
.SYNOPSIS
  Quick health probe for local stack + Railway gateway.
#>
[CmdletBinding()]
param()

. (Join-Path $PSScriptRoot "lib\local-stack-common.ps1")
$RepoRoot = Get-RepoRoot
$rootEnv = Import-DotEnvFile -Path (Join-Path $RepoRoot ".env")

function Probe([string]$Label, [string]$Url) {
  try {
    $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 8
    Write-Host "[ok] $Label $($r.StatusCode) $Url"
    try {
      $json = $r.Content | ConvertFrom-Json
      $json | ConvertTo-Json -Compress | Write-Host
    } catch {
      Write-Host $r.Content.Substring(0, [Math]::Min(200, $r.Content.Length))
    }
  } catch {
    Write-Host "[FAIL] $Label $Url — $($_.Exception.Message)"
  }
}

$statusPort = if ($rootEnv["WA_STATUS_PORT"]) { $rootEnv["WA_STATUS_PORT"] } else { "8787" }
$proxyPort = if ($rootEnv["PROXY_PORT"]) { $rootEnv["PROXY_PORT"] } else { "3090" }
$demoAPort = "3089"
$demoBPort = "3091"
$demoAEnv = Import-DotEnvFile -Path (Join-Path $RepoRoot "packages\demo-project\env\demo-a.env")
$demoBEnv = Import-DotEnvFile -Path (Join-Path $RepoRoot "packages\demo-project\env\demo-b.env")
if ($demoAEnv["DEMO_PORT"]) { $demoAPort = $demoAEnv["DEMO_PORT"] }
if ($demoBEnv["DEMO_PORT"]) { $demoBPort = $demoBEnv["DEMO_PORT"] }

Write-Host "=== local stack health ==="
Probe "local-agent" "http://127.0.0.1:$statusPort/health"
Probe "demo-a" "http://127.0.0.1:$demoAPort/health"
Probe "demo-b" "http://127.0.0.1:$demoBPort/health"
Probe "proxy-a" "http://127.0.0.1:$proxyPort/health"
Probe "proxy-b" "http://127.0.0.1:$proxyPort/b/health"

$gw = $rootEnv["WA_GATEWAY_BASE_URL"]
if ($gw) {
  Probe "cloud-gateway" "$($gw.TrimEnd('/'))/v1/health"
} else {
  Write-Host "[skip] WA_GATEWAY_BASE_URL not set in .env"
}
