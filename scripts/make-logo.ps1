<#
  Regenerates Plumo's Tauri app icons from the existing round plum artwork.
  The full header logo remains public\plumo-logo.png.

    powershell -NoProfile -NonInteractive -File scripts\make-logo.ps1
    powershell -NoProfile -NonInteractive -File scripts\make-logo.ps1 -Source C:\art\plum.png
#>
param(
    [string] $Source = (Join-Path $PSScriptRoot '..\public\plumo-icon.png')
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$sourcePath = (Resolve-Path -LiteralPath $Source).Path
$tauri = Join-Path $root 'node_modules\.bin\tauri.cmd'
if (-not (Test-Path -LiteralPath $tauri -PathType Leaf)) {
    throw 'Install npm dependencies before generating icons.'
}

Push-Location $root
try {
    & $tauri icon $sourcePath --output (Join-Path $root 'src-tauri\icons')
    if ($LASTEXITCODE -ne 0) { throw 'tauri icon failed' }
} finally {
    Pop-Location
}
Write-Host 'Plumo app icons written to src-tauri\icons'
