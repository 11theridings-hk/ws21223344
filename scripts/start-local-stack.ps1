<#
.SYNOPSIS
  Start local-agent + demo-a + demo-b + dual-demo path proxy (Windows).

.DESCRIPTION
  Loads secrets from local .env files (never committed). Railway cloud gateway
  stays remote — this script only starts home-PC processes.

  Optional ngrok: pass -StartNgrok to tunnel PROXY_PORT (default 3090).

.EXAMPLE
  .\scripts\start-local-stack.ps1
  .\scripts\start-local-stack.ps1 -StartNgrok
#>
[CmdletBinding()]
param(
  [switch]$StartNgrok,
  [switch]$SkipBuild,
  [switch]$DryRunAgent
)

. (Join-Path $PSScriptRoot "lib\local-stack-common.ps1")

$RepoRoot = Get-RepoRoot
Set-Location $RepoRoot

Write-Host "=== local stack start ==="
Write-Host "repo: $RepoRoot"

$rootEnvPath = Join-Path $RepoRoot ".env"
$demoAEnvPath = Join-Path $RepoRoot "packages\demo-project\env\demo-a.env"
$demoBEnvPath = Join-Path $RepoRoot "packages\demo-project\env\demo-b.env"
$demoAExample = Join-Path $RepoRoot "packages\demo-project\env\demo-a.env.example"
$demoBExample = Join-Path $RepoRoot "packages\demo-project\env\demo-b.env.example"

if (-not (Test-Path -LiteralPath $rootEnvPath)) {
  Write-Warning "Missing .env — copy .env.example to .env and set WA_GATEWAY_BASE_URL / WA_AGENT_TOKEN."
  Copy-Item (Join-Path $RepoRoot ".env.example") $rootEnvPath
  Write-Host "Created $rootEnvPath from example — edit secrets before production use."
}

if (-not (Test-Path -LiteralPath $demoAEnvPath)) {
  if (Test-Path -LiteralPath $demoAExample) {
    Copy-Item $demoAExample $demoAEnvPath
    Write-Warning "Created packages/demo-project/env/demo-a.env from example — fill project token/secret."
  }
}
if (-not (Test-Path -LiteralPath $demoBEnvPath)) {
  if (Test-Path -LiteralPath $demoBExample) {
    Copy-Item $demoBExample $demoBEnvPath
    Write-Warning "Created packages/demo-project/env/demo-b.env from example — fill project token/secret."
  }
}

$rootEnv = Import-DotEnvFile -Path $rootEnvPath
$demoAEnv = Import-DotEnvFile -Path $demoAEnvPath
$demoBEnv = Import-DotEnvFile -Path $demoBEnvPath

# Dual-demo ports (path proxy in front of one free ngrok domain)
$demoAPort = 3089
$demoBPort = 3091
$proxyPort = 3090
$statusPort = 8787
if ($rootEnv["WA_STATUS_PORT"]) { $statusPort = [int]$rootEnv["WA_STATUS_PORT"] }
if ($demoAEnv["DEMO_PORT"]) { $demoAPort = [int]$demoAEnv["DEMO_PORT"] }
if ($demoBEnv["DEMO_PORT"]) { $demoBPort = [int]$demoBEnv["DEMO_PORT"] }
if ($rootEnv["PROXY_PORT"]) { $proxyPort = [int]$rootEnv["PROXY_PORT"] }
if ($env:PROXY_PORT) { $proxyPort = [int]$env:PROXY_PORT }

# Force dual-demo port layout unless the operator already set DEMO_PORT in each env file.
if (-not $demoAEnv.ContainsKey("DEMO_PORT")) { $demoAPort = 3089; $demoAEnv["DEMO_PORT"] = "3089" }
if (-not $demoBEnv.ContainsKey("DEMO_PORT")) { $demoBPort = 3091; $demoBEnv["DEMO_PORT"] = "3091" }

# Ensure demos point at same gateway as agent when their env omits it.
if (-not $demoAEnv["WA_GATEWAY_BASE_URL"] -and $rootEnv["WA_GATEWAY_BASE_URL"]) {
  $demoAEnv["WA_GATEWAY_BASE_URL"] = $rootEnv["WA_GATEWAY_BASE_URL"]
}
if (-not $demoBEnv["WA_GATEWAY_BASE_URL"] -and $rootEnv["WA_GATEWAY_BASE_URL"]) {
  $demoBEnv["WA_GATEWAY_BASE_URL"] = $rootEnv["WA_GATEWAY_BASE_URL"]
}

if (-not $SkipBuild) {
  Write-Host "[build] contracts + local-agent + demo-project"
  npm run build -w @wa-gateway/contracts
  if ($LASTEXITCODE -ne 0) { throw "contracts build failed" }
  npm run build -w @wa-gateway/local-agent
  if ($LASTEXITCODE -ne 0) { throw "local-agent build failed" }
  npm run build -w @wa-gateway/demo-project
  if ($LASTEXITCODE -ne 0) { throw "demo-project build failed" }
}

$existing = Read-PidState -RepoRoot $RepoRoot
if ($existing.Count -gt 0) {
  Write-Warning "Found existing logs/local-stack.pids.json — run stop-local-stack.ps1 first if ports are busy."
}

function Assert-PortFree([int]$Port, [string]$Label) {
  if (Test-PortListening -Port $Port) {
    throw "Port $Port already in use ($Label). Stop the old process or run .\scripts\stop-local-stack.ps1"
  }
}

Assert-PortFree -Port $statusPort -Label "local-agent"
Assert-PortFree -Port $demoAPort -Label "demo-a"
Assert-PortFree -Port $demoBPort -Label "demo-b"
Assert-PortFree -Port $proxyPort -Label "dual-demo-proxy"

$agentEnv = @{}
foreach ($k in $rootEnv.Keys) { $agentEnv[$k] = $rootEnv[$k] }
if ($DryRunAgent) { $agentEnv["WA_DRY_RUN"] = "1" }
# Keep session under packages/local-agent so restarts reuse the paired LocalAuth folder.
if (-not $agentEnv["WA_SESSION_DIR"]) {
  $agentEnv["WA_SESSION_DIR"] = ".\.wwebjs_auth"
}

$state = @{}

$state["demo-a"] = Start-LoggedNode `
  -Name "demo-a" `
  -RepoRoot $RepoRoot `
  -WorkingDirectory $RepoRoot `
  -EntryScript (Join-Path $RepoRoot "packages\demo-project\dist\index.js") `
  -EnvMap $demoAEnv `
  -LogName "demo-a"

Start-Sleep -Seconds 1

$state["demo-b"] = Start-LoggedNode `
  -Name "demo-b" `
  -RepoRoot $RepoRoot `
  -WorkingDirectory $RepoRoot `
  -EntryScript (Join-Path $RepoRoot "packages\demo-project\dist\index.js") `
  -EnvMap $demoBEnv `
  -LogName "demo-b"

Start-Sleep -Seconds 1

$proxyEnv = @{
  PROXY_PORT  = "$proxyPort"
  DEMO_A_PORT = "$demoAPort"
  DEMO_B_PORT = "$demoBPort"
  DEMO_A_HOST = "127.0.0.1"
  DEMO_B_HOST = "127.0.0.1"
}
$state["dual-demo-proxy"] = Start-LoggedNode `
  -Name "dual-demo-proxy" `
  -RepoRoot $RepoRoot `
  -WorkingDirectory $RepoRoot `
  -EntryScript (Join-Path $RepoRoot "scripts\dual-demo-proxy.mjs") `
  -EnvMap $proxyEnv `
  -LogName "dual-demo-proxy"

$state["local-agent"] = Start-LoggedNode `
  -Name "local-agent" `
  -RepoRoot $RepoRoot `
  -WorkingDirectory (Join-Path $RepoRoot "packages\local-agent") `
  -EntryScript (Join-Path $RepoRoot "packages\local-agent\dist\index.js") `
  -EnvMap $agentEnv `
  -LogName "local-agent"

if ($StartNgrok) {
  $ngrokCmd = Get-Command ngrok -ErrorAction SilentlyContinue
  if ($null -eq $ngrokCmd) {
    Write-Warning "ngrok not on PATH — start manually: ngrok http $proxyPort"
  } else {
    $ngrokLog = Join-Path $RepoRoot "logs\ngrok.out.log"
    $ngrokProc = Start-Process -FilePath $ngrokCmd.Source `
      -ArgumentList @("http", "$proxyPort") `
      -WindowStyle Minimized `
      -PassThru `
      -RedirectStandardOutput $ngrokLog `
      -RedirectStandardError (Join-Path $RepoRoot "logs\ngrok.err.log")
    $state["ngrok"] = @{
      name = "ngrok"
      pid  = $ngrokProc.Id
      out  = $ngrokLog
    }
    Write-Host "[start] ngrok pid=$($ngrokProc.Id) -> http://127.0.0.1:$proxyPort"
  }
}

Write-PidState -RepoRoot $RepoRoot -State $state

Write-Host ""
Write-Host "Started:"
Write-Host "  local-agent      http://127.0.0.1:$statusPort/health"
Write-Host "  demo-a           http://127.0.0.1:$demoAPort/health"
Write-Host "  demo-b           http://127.0.0.1:$demoBPort/health"
Write-Host "  dual-demo-proxy  http://127.0.0.1:$proxyPort  (/ -> a, /b -> b)"
Write-Host "  pair page        http://127.0.0.1:$statusPort/pair?token=<WA_PAIR_TOKEN>"
Write-Host ""
Write-Host "Cloud health (Railway):"
$gw = $agentEnv["WA_GATEWAY_BASE_URL"]
if ($gw) {
  Write-Host "  $gw/v1/health"
} else {
  Write-Host "  (set WA_GATEWAY_BASE_URL in .env)"
}
Write-Host ""
Write-Host "If ngrok domain changes, update each project's inboundWebhookUrl:"
Write-Host "  demo-a -> https://<ngrok>/inbound"
Write-Host "  demo-b -> https://<ngrok>/b/inbound"
Write-Host "Stop with: .\scripts\stop-local-stack.ps1"
Write-Host "Chinese checklist: docs\ops-checklist-zh.md"
