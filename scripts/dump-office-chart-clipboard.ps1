<#
  Development helper: asks PowerPoint to create a native chart, copies it, and saves
  every clipboard format PowerPoint offers, so Plumo's "Copy chart" can produce the
  same formats. Needs Microsoft PowerPoint. Writes to docs/reference/office-chart-clipboard/.

    powershell -NoProfile -STA -File scripts\dump-office-chart-clipboard.ps1
#>
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$out = Join-Path $PSScriptRoot '..\docs\reference\office-chart-clipboard'
New-Item -ItemType Directory -Force -Path $out | Out-Null

$pp = New-Object -ComObject PowerPoint.Application
try {
    $deck = $pp.Presentations.Add(-1)              # charts need a window
    $pp.WindowState = 2                            # ppWindowMinimized
    $slide = $deck.Slides.Add(1, 12)               # ppLayoutBlank
    # xlColumnClustered = 51, xlLine = 4. One of each so both shapes are recorded.
    foreach ($kind in @(@{ name = 'column'; type = 51 }, @{ name = 'line'; type = 4 })) {
        $shape = $slide.Shapes.AddChart2(-1, $kind.type, 40, 40, 480, 300)
        $chart = $shape.Chart
        $shape.Copy()
        Start-Sleep -Milliseconds 800
        $data = [System.Windows.Forms.Clipboard]::GetDataObject()
        $dir = Join-Path $out $kind.name
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
        $formats = $data.GetFormats($false)
        $formats | Set-Content -Path (Join-Path $dir 'formats.txt') -Encoding utf8
        foreach ($format in $formats) {
            $value = $data.GetData($format, $false)
            $safe = ($format -replace '[^A-Za-z0-9._-]', '_')
            if ($value -is [System.IO.MemoryStream]) {
                [System.IO.File]::WriteAllBytes((Join-Path $dir "$safe.bin"), $value.ToArray())
            } elseif ($value -is [string]) {
                Set-Content -Path (Join-Path $dir "$safe.txt") -Value $value -Encoding utf8
            }
        }
        $shape.Delete()
        Write-Host "$($kind.name): $($formats -join ', ')"
    }
    $deck.Close()
} finally {
    $pp.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pp) | Out-Null
}
