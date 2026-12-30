# Run from PowerShell with .\start.ps1. The first build needs network access.
param([switch]$Rebuild, [ValidateRange(1,65535)][int]$Port = 8000)
$ErrorActionPreference = "Stop"
function Test-SensrPortAvailable {
    param([int]$Number)
    $probe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Number)
    try {
        $probe.ExclusiveAddressUse = $true
        $probe.Start()
        return $true
    } catch [Net.Sockets.SocketException] {
        return $false
    } finally {
        $probe.Stop()
    }
}

function Test-SensrRunning {
    param([string]$Url)
    $options = @{ UseBasicParsing = $true; TimeoutSec = 3; MaximumRedirection = 0 }
    try {
        $health = Invoke-RestMethod "$Url/api/health" @options
        if ($health.status -ne 'ok') { return $false }
        $schema = Invoke-RestMethod "$Url/openapi.json" @options
        return $schema.info.title -like 'SENSR *' -and $null -ne $schema.paths.'/api/fleet'
    } catch {
        return $false
    }
}

function Invoke-SensrCommand {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed (exit $LASTEXITCODE)" }
}
Push-Location -LiteralPath $PSScriptRoot
try {
    $lastPort = if ($PSBoundParameters.ContainsKey('Port')) { $Port } else { 8010 }
    while ($true) {
        $url = "http://127.0.0.1:$Port"
        if (Test-SensrPortAvailable $Port) { break }
        if (Test-SensrRunning $url) {
            if ($Rebuild) {
                throw "SENSR is running at $url. Stop it before rebuilding."
            }
            Write-Host "SENSR is already running. Open $url"
            return
        }
        if ($Port -eq $lastPort) {
            throw "Port $Port is unavailable. Choose a different port with -Port."
        }
        Write-Host "Port $Port is unavailable. Trying the next port."
        $Port++
    }
    $python = Join-Path $PSScriptRoot ".venv/Scripts/python.exe"
    if (!(Test-Path $python)) {
        Invoke-SensrCommand "python" @("-m","venv",".venv")
        $Rebuild = $true
    }
    if ($Rebuild -or !(Test-Path ".venv/Lib/site-packages/xgboost")) {
        Invoke-SensrCommand $python @("-m","pip","install","-r","requirements.txt")
    }
    Invoke-SensrCommand $python @("scripts/prepare.py")
    $artifacts = @("models/model_bundle.joblib","models/scored_snapshots.parquet",
        "models/24h/model_bundle.joblib","models/24h/scored_snapshots.parquet",
        "reports/results.csv","reports/24h/results.csv","data/processed/hourly_vibration.parquet")
    if ($Rebuild -or ($artifacts | Where-Object {!(Test-Path -LiteralPath $_)})) {
        Invoke-SensrCommand $python @("-m","service.train")
        Invoke-SensrCommand $python @("-m","src.eda")
    }
    if ($Rebuild -or !(Test-Path "frontend/dist/index.html")) {
        Invoke-SensrCommand "npm.cmd" @("--prefix","frontend","ci")
        Invoke-SensrCommand "npm.cmd" @("--prefix","frontend","run","build")
    }
    Write-Host "Open $url"
    Invoke-SensrCommand $python @("-m","uvicorn","service.main:app","--host","127.0.0.1","--port","$Port")
} finally {
    Pop-Location
}
