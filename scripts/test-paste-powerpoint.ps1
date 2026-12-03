<#
  Real clipboard acceptance test. Run from the repo root:
    powershell -NoProfile -NonInteractive -STA -File scripts/test-paste-powerpoint.ps1
  One kind:
    powershell -NoProfile -NonInteractive -STA -File scripts/test-paste-powerpoint.ps1 -Kinds line
  The ignored Rust test copies each fixture; PowerPoint must paste an editable chart.
#>
param(
    [ValidateSet('line', 'area', 'bar', 'stacked_bar', 'hbar', 'breakdown', 'histogram', 'donut', 'scatter', 'heatmap', 'table', 'list', 'kpi')]
    [string[]]$Kinds = @('line', 'area', 'bar', 'stacked_bar', 'hbar', 'breakdown', 'histogram', 'donut', 'scatter', 'heatmap', 'table', 'list', 'kpi')
)
$ErrorActionPreference = 'Stop'
$types = @{ line = 4; area = 1; bar = 51; stacked_bar = 52; hbar = 57; breakdown = 57; histogram = 51; donut = -4120; scatter = -4169 }
$root = Split-Path $PSScriptRoot -Parent
$previousKind = $env:PLUMO_COPY_KIND
$pp = $null
$deck = $null
Push-Location (Join-Path $root 'src-tauri')
try {
    $pp = New-Object -ComObject PowerPoint.Application
    $deck = $pp.Presentations.Add(-1)
    $pp.WindowState = 2
    foreach ($kind in $Kinds) {
        $env:PLUMO_COPY_KIND = $kind
        & cargo test --offline --lib clipboard::tests::copy_sample_to_clipboard -- --ignored --exact --nocapture
        if ($LASTEXITCODE -ne 0) { throw "Could not copy the $kind fixture (exit $LASTEXITCODE)." }
        $slide = $deck.Slides.Add($deck.Slides.Count + 1, 12)
        $shapes = $slide.Shapes.Paste()
        if ($shapes.Count -ne 1) { throw "${kind}: expected one shape; got $($shapes.Count)." }
        $shape = $shapes.Item(1)
        if ($types.ContainsKey($kind)) {
            if ($shape.HasChart -ne -1) { throw "${kind}: paste did not produce a native chart (HasChart=$($shape.HasChart))." }
            $chart = $shape.Chart
            if ([int]$chart.ChartType -ne $types[$kind]) { throw "${kind}: ChartType=$($chart.ChartType), expected $($types[$kind])." }
            $series = $chart.SeriesCollection()
            $expectedCount = if ($kind -eq 'donut') { 1 } else { 2 }
            if ($series.Count -ne $expectedCount) { throw "${kind}: series count=$($series.Count), expected $expectedCount." }
            $names = @()
            $firstValues = @()
            for ($i = 1; $i -le $expectedCount; $i++) {
                $item = $series.Item($i)
                $name = [string]$item.Name
                if ($name -ne "Series $i") { throw "${kind}: series $i name='$name'." }
                $values = @($item.Values)
                $first = [double]$values[0]
                if ([Math]::Abs($first - 10 * $i) -gt 0.00001) { throw "${kind}: series $i first value=$first." }
                $names += $name
                $firstValues += $first
            }
            Write-Output "PASS ${kind}: HasChart=$($shape.HasChart); ChartType=$($chart.ChartType); series=$($series.Count); names=$($names -join ', '); first values=$($firstValues -join ', ')"
        } else {
            if ($shape.HasChart -eq -1) { throw "${kind}: fallback unexpectedly produced a chart." }
            if ($kind -in @('table', 'list', 'kpi') -and $shape.HasTable -ne -1) { throw "${kind}: HTML did not paste as a native table." }
            Write-Output "PASS ${kind}: fallback HasChart=$($shape.HasChart); HasTable=$($shape.HasTable); shape type=$($shape.Type)"
        }
    }
} finally {
    $env:PLUMO_COPY_KIND = $previousKind
    if ($null -ne $deck) {
        try { $deck.Saved = -1; $deck.Close() } catch { Write-Warning "Could not close the test deck: $_" }
    }
    if ($null -ne $pp) {
        try { $pp.Quit() } finally { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pp) | Out-Null }
    }
    Pop-Location
}
