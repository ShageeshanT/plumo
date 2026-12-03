# Copy chart: paste a real, editable chart into PowerPoint (v0.3.2)

Every chart on a dashboard gets a **copy** button. Pressing it puts the chart on the Windows
clipboard as a **native Office chart**, not a picture: pasted into PowerPoint (or Word or Excel)
it is a real chart whose data can be edited ("Edit Data" opens its numbers in Excel), restyled
and resized like any chart made in Office. Apps that cannot take a native chart (Google Slides,
Docs, chat apps, image editors) get a sharp PNG instead, and spreadsheets also get the numbers.

## What goes on the clipboard

PowerPoint was asked to copy one of its own charts and every format it offered was saved in
`docs/reference/office-chart-clipboard/` (`column/` and `line/`; the helper that did it is
`scripts/dump-office-chart-clipboard.ps1`). Plumo offers the same, in one clipboard write:

| Format (registered name) | Content | Who uses it |
|---|---|---|
| `Art::GVML ClipFormat` | A zip package (below) containing a DrawingML chart and its data | PowerPoint, Word, Excel: native chart |
| `PNG` | The chart drawn by Plumo at 2x scale on a white background | Office fallback, Google Slides/Docs, chat apps |
| `CF_DIB` (Bitmap) | The same image | Older apps |
| `HTML Format` | A small HTML table of the chart's data, plus the PNG as a data-URL `<img>` before it | Google Docs, email |
| `CF_UNICODETEXT` | Tab-separated data with a header row | Excel, Sheets, plain text |

The GVML package, as PowerPoint makes it (see `docs/reference/office-chart-clipboard/column/gvml/`):

```
[Content_Types].xml
_rels/.rels                                  -> clipboard/drawings/drawing1.xml
clipboard/drawings/drawing1.xml              a:graphic > lockedCanvas > graphicFrame > c:chart r:id="rId1"
clipboard/drawings/_rels/drawing1.xml.rels   rId1 -> ../charts/chart1.xml, rId2 -> ../theme/theme1.xml
clipboard/charts/chart1.xml                  c:chartSpace: the chart, with c:externalData r:id="rId3"
clipboard/charts/_rels/chart1.xml.rels       rId3 -> ../embeddings/Microsoft_Excel_Worksheet.xlsx (+ style, colors)
clipboard/charts/style1.xml, colors1.xml     may be copied verbatim from the reference
clipboard/embeddings/Microsoft_Excel_Worksheet.xlsx   the data, laid out as the chart's formulas expect
clipboard/theme/theme1.xml                   may be copied verbatim from the reference
```

The chart XML's series point at the embedded sheet (`<c:f>Sheet1!$B$1</c:f>` for a name,
`Sheet1!$A$2:$A$13` for categories, `Sheet1!$B$2:$B$13` for values) and also carry the cached
values (`c:strCache`, `c:numCache`), exactly as in the reference. The sheet: column A = categories,
one column per series with the series name in row 1.

## Chart kinds

| Plumo widget | Office chart |
|---|---|
| `line` | `c:lineChart`, straight lines, no markers, 2.25 pt |
| `area` | `c:areaChart` |
| `bar` | `c:barChart` `barDir=col` clustered |
| `stacked_bar` | `c:barChart` `barDir=col` `grouping=stacked` `overlap=100` |
| `hbar`, `breakdown` | `c:barChart` `barDir=bar` clustered, largest at the top (reverse the category axis order) |
| `histogram` | `c:barChart` `barDir=col`, `gapWidth` small |
| `donut` | `c:doughnutChart`, hole 60% |
| `scatter` | `c:scatterChart` with markers only |
| `heatmap` | no native equivalent: copies PNG + data only, and says so in the toast |
| `table`, `list` | copied as a table: HTML table + tab-separated text (PowerPoint pastes HTML tables as native tables) and no GVML |
| `kpi` cells | the figure and its label as text + HTML |

Style so the pasted chart looks like Plumo's: series colours = Plumo's light-theme series tokens
in order (`--series-1` #2a78d6, `--series-2` #eb6834, `--series-3` #1baf7a, `--series-4` #eda100,
`--series-5` #e87ba4, `--series-6` #008300, `--series-7` #6250d6, `--series-8` #e34948, other
#a3a29b), the plan/target series as a dashed grey line, chart title = the widget title, legend at
the bottom when there are 2+ series, light grey major gridlines, no chart border, number format
from the widget (`"$"#,##0` for currency, `0.0%` for percent, `#,##0` for integer), size 16:9-ish
(about 6096000 x 3429000 EMU).

## Where it lives

- **Rust** `src-tauri/src/clipboard/` (new module):
  - `office.rs`: builds the GVML zip (chart XML, drawing, rels, content types, embedded workbook
    via `rust_xlsxwriter`) from a `ChartCopy` value. Pure functions, unit-tested.
  - `windows.rs`: one `OpenClipboard` / `EmptyClipboard` / `SetClipboardData` pass for every
    format (`RegisterClipboardFormatW` for named ones, `GlobalAlloc(GMEM_MOVEABLE)` buffers, the
    "HTML Format" header with correct byte offsets, a BITMAPINFOHEADER DIB from the PNG). Retry
    `OpenClipboard` a few times if another app holds it.
  - A command `copy_chart(chart: ChartCopy) -> ()` registered in `lib.rs`. `ChartCopy`:
    `{ title, kind, categories: string[], series: [{ name, values: (number|null)[], dashed: bool }],
       number_format: "currency"|"percent"|"integer"|"decimal"|"auto", currency: string|null,
       png_base64: string|null, table: { columns: string[], rows: (string|number|null)[][] } | null }`.
- **Frontend**:
  - A copy `IconButton` (Tabler `IconCopy`, size sm, aria-label "Copy chart", tooltip "Copy
    chart") in `src/components/dashboard/WidgetPanel.tsx`'s header, just left of the "more"
    button, also in the full-screen view; tables and lists get "Copy table".
  - The chart's data comes from the same preparation the charts use (`chartModel` /
    `barListModel` in `src/viz/model.ts`), so what is pasted matches what is shown (same
    series, same "Other" folding, same order). The PNG comes from the ECharts instance
    (`getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' })`, rendered with the
    light palette even in dark mode) or, for HTML-drawn widgets (bar lists), is omitted.
  - `src/api.ts`: `copy_chart` in `Commands`; in the browser demo (`src/mock.ts`) it copies the
    PNG with `navigator.clipboard` when allowed and resolves.
  - Toast after copying: "Chart copied. Paste it into PowerPoint, Word or Excel as an editable
    chart." For heatmaps: "Chart copied as an image and data." For tables: "Table copied."
  - Follow docs/redesign.md: sentence case, no emoji, tokens only, keyboard reachable.

## How it is checked

- Unit tests: the GVML zip has the parts and relationships above; chart XML is well-formed and
  its formulas match the sheet; every widget kind produces the right chart element; nulls are
  written as gaps; currency/percent formats; 1 series and 9 series ("Other").
- An example binary or ignored test that puts a sample chart on the clipboard, and
  `scripts/test-paste-powerpoint.ps1`, which opens PowerPoint through COM, pastes
  (`Slide.Shapes.Paste()`), and checks `HasChart`, the chart type, the series count, the series
  names and the first values; then repeats for every kind. This is the real acceptance test.
