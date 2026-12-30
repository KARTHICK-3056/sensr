# Run from PowerShell with .\start.ps1. The first build needs network access.
param([switch]$Rebuild, [int]$Port = 8000)
$ErrorActionPreference = "Stop"
function Invoke-SensrCommand {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed (exit $LASTEXITCODE)" }
}
Push-Location -LiteralPath $PSScriptRoot
try {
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
    Write-Host "Open http://127.0.0.1:$Port"
    Invoke-SensrCommand $python @("-m","uvicorn","service.main:app","--host","127.0.0.1","--port","$Port")
} finally {
    Pop-Location
}
