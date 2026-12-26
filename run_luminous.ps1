# Run LUMINOUS with a track (default: built-in demo show), looping on http://localhost:8090.
# Stop with Ctrl+C. Add --mute to $ExtraArgs below if you only want the visualiser.
param(
    [string]$Track = (Join-Path $PSScriptRoot 'demo\Amadeus - Sync Test 128.wav'),
    [int]$Port = 8090,
    [int]$WsPort = 8775,
    [string[]]$ExtraArgs = @()
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$cli = Join-Path $PSScriptRoot '.venv\Scripts\luminous.exe'

if (Test-Path -LiteralPath $Track) {
    Write-Host "Open: http://localhost:$Port/?ws=$WsPort"
    while ($true) {
        & $cli play $Track --port $Port --ws-port $WsPort @ExtraArgs
        Start-Sleep -Seconds 2
    }
} else {
    Write-Host "Open: http://localhost:$Port"
    & $cli setup --port $Port
}
