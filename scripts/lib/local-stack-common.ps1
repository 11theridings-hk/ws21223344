# Shared helpers for Windows local-stack scripts (Windows PowerShell 5.1+ / pwsh).
$ErrorActionPreference = "Stop"

function Get-RepoRoot {
  # scripts/lib -> repo root
  return (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
}

function Import-DotEnvFile {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [hashtable]$Into = $null
  )
  $map = if ($null -ne $Into) { $Into } else { @{} }
  if (-not (Test-Path -LiteralPath $Path)) {
    return $map
  }
  Get-Content -LiteralPath $Path | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $eq = $line.IndexOf("=")
    if ($eq -le 0) { return }
    $key = $line.Substring(0, $eq).Trim()
    $val = $line.Substring($eq + 1).Trim()
    if (
      ($val.StartsWith('"') -and $val.EndsWith('"')) -or
      ($val.StartsWith("'") -and $val.EndsWith("'"))
    ) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    if (-not $map.ContainsKey($key)) {
      $map[$key] = $val
    }
  }
  return $map
}

function Get-PidFile {
  param([string]$RepoRoot)
  $logs = Join-Path $RepoRoot "logs"
  if (-not (Test-Path -LiteralPath $logs)) {
    New-Item -ItemType Directory -Path $logs | Out-Null
  }
  return Join-Path $logs "local-stack.pids.json"
}

function Read-PidState {
  param([string]$RepoRoot)
  $file = Get-PidFile -RepoRoot $RepoRoot
  if (-not (Test-Path -LiteralPath $file)) {
    return @{}
  }
  try {
    $raw = Get-Content -LiteralPath $file -Raw
    if (-not $raw.Trim()) { return @{} }
    $obj = $raw | ConvertFrom-Json
    $map = @{}
    foreach ($p in $obj.PSObject.Properties) {
      $map[$p.Name] = $p.Value
    }
    return $map
  } catch {
    return @{}
  }
}

function Write-PidState {
  param(
    [string]$RepoRoot,
    $State
  )
  $file = Get-PidFile -RepoRoot $RepoRoot
  ($State | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath $file -Encoding UTF8
}

function Test-PortListening {
  param([int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(400)
    if ($ok -and $client.Connected) {
      $client.EndConnect($iar) | Out-Null
      $client.Close()
      return $true
    }
    $client.Close()
    return $false
  } catch {
    return $false
  }
}

function Stop-PidTree {
  param([int]$ProcessId, [string]$Name)
  if ($ProcessId -le 0) { return }
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if ($null -eq $p) {
    Write-Host "[stop] $Name pid=$ProcessId already gone"
    return
  }
  Write-Host "[stop] $Name pid=$ProcessId ($($p.ProcessName)) + children"
  # /T kills the process tree (cmd launcher + node + puppeteer chrome).
  & taskkill.exe /PID $ProcessId /T /F 2>$null | Out-Null
}

function Start-LoggedNode {
  param(
    [string]$Name,
    [string]$RepoRoot,
    [string]$WorkingDirectory,
    [string]$EntryScript,
    [hashtable]$EnvMap,
    [string]$LogName
  )
  $logs = Join-Path $RepoRoot "logs"
  if (-not (Test-Path -LiteralPath $logs)) {
    New-Item -ItemType Directory -Path $logs | Out-Null
  }
  $outLog = Join-Path $logs "$LogName.out.log"
  $errLog = Join-Path $logs "$LogName.err.log"
  $node = (Get-Command node -ErrorAction Stop).Source
  $launcher = Join-Path $logs "_launch-$LogName.cmd"

  $lines = New-Object System.Collections.Generic.List[string]
  [void]$lines.Add("@echo off")
  [void]$lines.Add("cd /d `"$WorkingDirectory`"")
  foreach ($k in ($EnvMap.Keys | Sort-Object)) {
    $v = [string]$EnvMap[$k]
    $safe = $v.Replace('"', '""')
    [void]$lines.Add("set `"$k=$safe`"")
  }
  # cmd file redirects keep working after this PowerShell script exits.
  [void]$lines.Add("`"`$node`" `"$EntryScript`" >> `"$outLog`" 2>> `"$errLog`"")
  # Fix: avoid accidental PowerShell expansion of $node inside double-quoted string above.
  $runLine = "`"$node`" `"$EntryScript`" >> `"$outLog`" 2>> `"$errLog`""
  $lines[$lines.Count - 1] = $runLine
  Set-Content -LiteralPath $launcher -Value ($lines -join "`r`n") -Encoding ASCII

  $proc = Start-Process -FilePath "cmd.exe" `
    -ArgumentList @("/c", "`"$launcher`"") `
    -WorkingDirectory $WorkingDirectory `
    -WindowStyle Hidden `
    -PassThru

  Write-Host "[start] $Name pid=$($proc.Id) log=$outLog"
  return @{
    name      = $Name
    pid       = $proc.Id
    out       = $outLog
    err       = $errLog
    launcher  = $launcher
    startedAt = (Get-Date).ToString("o")
  }
}
