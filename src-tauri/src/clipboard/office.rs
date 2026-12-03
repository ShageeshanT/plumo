//! GVML uses the same OPC parts as PowerPoint's own clipboard packages.
use std::io::{Cursor, Write};
use anyhow::{Result, ensure};
use rust_xlsxwriter::{Format, Workbook};
use zip::{ZipWriter, write::SimpleFileOptions};
use super::{ChartCopy, Series};

const COLORS: [&str; 8] = ["2A78D6", "EB6834", "1BAF7A", "EDA100", "E87BA4", "008300", "6250D6", "E34948"];
const AXES: &str = "<c:axId val=\"100\"/><c:axId val=\"200\"/>";

pub fn xml(s: &str) -> String {
    s.chars().filter(|c| matches!(*c, '\t' | '\n' | '\r') || *c >= ' ')
        .collect::<String>().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

pub fn number_format(chart: &ChartCopy) -> String {
    match chart.number_format.as_str() {
        "currency" => {
            let currency = match chart.currency.as_deref().unwrap_or("USD") {
                "USD" => "$", "EUR" => "€", "GBP" => "£", "JPY" | "CNY" => "¥", "INR" => "₹", other => other,
            };
            format!("\"{}\"#,##0", currency.replace('"', "\"\""))
        }
        "percent" => "0.0%".into(),
        "integer" => "#,##0".into(),
        "decimal" => "#,##0.0".into(),
        _ => "General".into(),
    }
}

fn color(index: usize, name: &str) -> &str {
    if name == "Other" { "A3A29B" } else { COLORS.get(index).copied().unwrap_or("A3A29B") }
}
fn fill(color: &str) -> String { format!("<a:solidFill><a:srgbClr val=\"{color}\"/></a:solidFill>") }
fn shape(color: &str) -> String { format!("<c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr>", fill(color)) }

fn column(mut index: usize) -> String {
    let mut s = String::new();
    loop { s.insert(0, (b'A' + (index % 26) as u8) as char); if index < 26 { return s; } index = index / 26 - 1; }
}

fn string_ref(formula: &str, values: &[String]) -> String {
    let points: String = values.iter().enumerate().map(|(i, v)| format!("<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", xml(v))).collect();
    format!("<c:strRef><c:f>{formula}</c:f><c:strCache><c:ptCount val=\"{}\"/>{points}</c:strCache></c:strRef>", values.len())
}
fn number_ref(formula: &str, values: &[Option<f64>], format: &str) -> String {
    let points: String = values.iter().enumerate().filter_map(|(i, v)| v.map(|v| format!("<c:pt idx=\"{i}\"><c:v>{v}</c:v></c:pt>"))).collect();
    format!("<c:numRef><c:f>{formula}</c:f><c:numCache><c:formatCode>{}</c:formatCode><c:ptCount val=\"{}\"/>{points}</c:numCache></c:numRef>", xml(format), values.len())
}

fn series_xml(chart: &ChartCopy, series: &Series, index: usize, kind: &str) -> String {
    let col = column(index + 1);
    let last = chart.categories.len() + 1;
    let format = number_format(chart);
    let paint = if series.dashed { "A3A29B" } else { color(index, &series.name) };
    let mut out = format!("<c:ser><c:idx val=\"{index}\"/><c:order val=\"{index}\"/><c:tx>{}</c:tx>", string_ref(&format!("Sheet1!${col}$1"), &[series.name.clone()]));
    if kind == "line" {
        out.push_str(&format!("<c:spPr><a:ln w=\"28575\">{}{}<a:round/></a:ln></c:spPr><c:marker><c:symbol val=\"none\"/></c:marker>", fill(paint), if series.dashed { "<a:prstDash val=\"dash\"/>" } else { "" }));
    } else if kind == "scatter" {
        out.push_str(&format!("<c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val=\"circle\"/><c:size val=\"6\"/>{}</c:marker>", shape(paint)));
    } else {
        out.push_str(&shape(paint));
        if kind == "donut" {
            for (i, name) in chart.categories.iter().enumerate() {
                out.push_str(&format!("<c:dPt><c:idx val=\"{i}\"/>{}</c:dPt>", shape(color(i, name))));
            }
        }
    }
    if kind == "scatter" {
        let xs = chart.categories.iter().map(|s| s.parse::<f64>().ok()).collect::<Vec<_>>();
        out.push_str(&format!("<c:xVal>{}</c:xVal><c:yVal>{}</c:yVal>", number_ref(&format!("Sheet1!$A$2:$A${last}"), &xs, "General"), number_ref(&format!("Sheet1!${col}$2:${col}${last}"), &series.values, &format)));
    } else {
        out.push_str(&format!("<c:cat>{}</c:cat><c:val>{}</c:val>", string_ref(&format!("Sheet1!$A$2:$A${last}"), &chart.categories), number_ref(&format!("Sheet1!${col}$2:${col}${last}"), &series.values, &format)));
    }
    if kind == "line" || kind == "scatter" { out.push_str("<c:smooth val=\"0\"/>"); }
    out.push_str("</c:ser>");
    out
}

fn axes(chart: &ChartCopy) -> String {
    let horizontal = matches!(chart.kind.as_str(), "hbar" | "breakdown");
    let scatter = chart.kind == "scatter";
    let first = if scatter { "valAx" } else { "catAx" };
    let orientation = if horizontal { "maxMin" } else { "minMax" };
    let first_pos = if horizontal { "l" } else { "b" };
    let second_pos = if horizontal { "b" } else { "l" };
    let format = xml(&number_format(chart));
    let first_extra = if scatter { "" } else { "<c:auto val=\"1\"/><c:lblAlgn val=\"ctr\"/><c:lblOffset val=\"100\"/>" };
    let cross = if horizontal { "max" } else { "autoZero" };
    format!("<c:{first}><c:axId val=\"100\"/><c:scaling><c:orientation val=\"{orientation}\"/></c:scaling><c:axPos val=\"{first_pos}\"/><c:numFmt formatCode=\"General\" sourceLinked=\"0\"/><c:majorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/><c:crossAx val=\"200\"/><c:crosses val=\"autoZero\"/>{first_extra}</c:{first}><c:valAx><c:axId val=\"200\"/><c:scaling><c:orientation val=\"minMax\"/></c:scaling><c:axPos val=\"{second_pos}\"/><c:majorGridlines><c:spPr><a:ln>{}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode=\"{format}\" sourceLinked=\"0\"/><c:majorTickMark val=\"none\"/><c:tickLblPos val=\"nextTo\"/><c:crossAx val=\"100\"/><c:crosses val=\"{cross}\"/><c:crossBetween val=\"between\"/></c:valAx>", fill("E7E6E0"))
}

fn chart_xml(chart: &ChartCopy) -> String {
    let kind = chart.kind.as_str();
    let (tag, settings) = match kind {
        "line" => ("lineChart", "<c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>"),
        "area" => ("areaChart", "<c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>"),
        "donut" => ("doughnutChart", "<c:varyColors val=\"1\"/>"),
        "scatter" => ("scatterChart", "<c:scatterStyle val=\"marker\"/><c:varyColors val=\"0\"/>"),
        "hbar" | "breakdown" => ("barChart", "<c:barDir val=\"bar\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>"),
        "stacked_bar" => ("barChart", "<c:barDir val=\"col\"/><c:grouping val=\"stacked\"/><c:varyColors val=\"0\"/>"),
        _ => ("barChart", "<c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>"),
    };
    // Targets share the axes with the primary chart, but always remain dashed lines.
    let separate_target = kind != "line" && kind != "scatter" && kind != "donut";
    let primary: String = chart.series.iter().enumerate().filter(|(_, s)| !separate_target || !s.dashed)
        .map(|(i, s)| series_xml(chart, s, i, kind)).collect();
    let extra = match kind {
        "donut" => "<c:firstSliceAng val=\"270\"/><c:holeSize val=\"60\"/>".into(),
        "histogram" => format!("<c:gapWidth val=\"10\"/>{AXES}"),
        "stacked_bar" => format!("<c:gapWidth val=\"80\"/><c:overlap val=\"100\"/>{AXES}"),
        "bar" | "hbar" | "breakdown" => format!("<c:gapWidth val=\"80\"/><c:overlap val=\"0\"/>{AXES}"),
        _ => AXES.into(),
    };
    let target: String = if separate_target {
        chart.series.iter().enumerate().filter(|(_, s)| s.dashed).map(|(i, s)| series_xml(chart, s, i, "line")).collect()
    } else { String::new() };
    let target = if target.is_empty() { target } else { format!("<c:lineChart><c:grouping val=\"standard\"/>{target}{AXES}</c:lineChart>") };
    let axes = if kind == "donut" { String::new() } else { axes(chart) };
    let legend = if chart.series.len() >= 2 { "<c:legend><c:legendPos val=\"b\"/><c:overlay val=\"0\"/></c:legend>" } else { "" };
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><c:date1904 val=\"0\"/><c:lang val=\"en-US\"/><c:roundedCorners val=\"0\"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz=\"1300\" b=\"1\"/></a:pPr><a:r><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title><c:autoTitleDeleted val=\"0\"/><c:plotArea><c:layout/><c:{tag}>{settings}{primary}{extra}</c:{tag}>{target}{axes}</c:plotArea>{legend}<c:plotVisOnly val=\"1\"/><c:dispBlanksAs val=\"gap\"/></c:chart><c:spPr>{}<a:ln><a:noFill/></a:ln></c:spPr><c:externalData r:id=\"rId3\"><c:autoUpdate val=\"0\"/></c:externalData></c:chartSpace>", xml(&chart.title), fill("FFFFFF"))
}

pub fn build(chart: &ChartCopy) -> Result<Option<Vec<u8>>> {
    if matches!(chart.kind.as_str(), "heatmap" | "table" | "list" | "kpi") { return Ok(None); }
    ensure!(matches!(chart.kind.as_str(), "line" | "area" | "bar" | "stacked_bar" | "hbar" | "breakdown" | "histogram" | "donut" | "scatter"), "This chart kind cannot be copied.");
    ensure!(!chart.categories.is_empty() && !chart.series.is_empty(), "There is no chart data to copy.");
    ensure!(chart.categories.len() < 1_048_576 && chart.series.len() < 16_384, "The chart is too large for Excel.");
    for series in &chart.series {
        ensure!(series.values.len() == chart.categories.len(), "Chart categories and values must have the same length.");
        ensure!(series.values.iter().flatten().all(|v| v.is_finite()), "Chart values must be finite.");
    }
    let mut workbook = Workbook::new();
    let sheet = workbook.add_worksheet();
    sheet.set_name("Sheet1")?;
    sheet.write_string(0, 0, "Category")?;
    let format = Format::new().set_num_format(number_format(chart));
    for (i, category) in chart.categories.iter().enumerate() {
        if chart.kind == "scatter" {
            let x: f64 = category.parse()?;
            ensure!(x.is_finite(), "Scatter x values must be finite numbers.");
            sheet.write_number((i + 1) as u32, 0, x)?;
        } else { sheet.write_string((i + 1) as u32, 0, category)?; }
    }
    for (i, series) in chart.series.iter().enumerate() {
        sheet.write_string(0, (i + 1) as u16, &series.name)?;
        for (j, value) in series.values.iter().enumerate() {
            if let Some(value) = value { sheet.write_number_with_format((j + 1) as u32, (i + 1) as u16, *value, &format)?; }
        }
    }
    let workbook = workbook.save_to_buffer()?;
    let drawing = include_str!("reference/drawing.xml").replace("3810000", "3429000");
    let chart_xml = chart_xml(chart);
    let parts: [(&str, &[u8]); 10] = [
        ("[Content_Types].xml", include_bytes!("reference/[Content_Types].xml")),
        ("_rels/.rels", include_bytes!("reference/package.rels")),
        ("clipboard/drawings/drawing1.xml", drawing.as_bytes()),
        ("clipboard/drawings/_rels/drawing1.xml.rels", include_bytes!("reference/drawing.rels")),
        ("clipboard/charts/chart1.xml", chart_xml.as_bytes()),
        ("clipboard/charts/_rels/chart1.xml.rels", include_bytes!("reference/chart.rels")),
        ("clipboard/charts/style1.xml", include_str!("reference/style1.xml").as_bytes()),
        ("clipboard/charts/colors1.xml", include_str!("reference/colors1.xml").as_bytes()),
        ("clipboard/theme/theme1.xml", include_str!("reference/theme1.xml").as_bytes()),
        ("clipboard/embeddings/Microsoft_Excel_Worksheet.xlsx", &workbook),
    ];
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for (path, bytes) in parts { zip.start_file(path, SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated))?; zip.write_all(bytes)?; }
    Ok(Some(zip.finish()?.into_inner()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use calamine::{Reader, Xlsx, Data};
    use zip::ZipArchive;

    fn parts(chart: &ChartCopy) -> std::collections::BTreeMap<String, Vec<u8>> {
        let mut zip = ZipArchive::new(Cursor::new(build(chart).unwrap().unwrap())).unwrap();
        (0..zip.len()).map(|i| {
            let mut part = zip.by_index(i).unwrap();
            let mut bytes = Vec::new(); part.read_to_end(&mut bytes).unwrap();
            (part.name().unwrap().into_owned(), bytes)
        }).collect()
    }
    fn chart_text(parts: &std::collections::BTreeMap<String, Vec<u8>>) -> String {
        String::from_utf8(parts["clipboard/charts/chart1.xml"].clone()).unwrap()
    }

    #[test]
    fn package_has_powerpoint_parts_relationships_and_an_editable_workbook() {
        let chart = super::super::tests::sample("line");
        let parts = parts(&chart);
        assert_eq!(parts.len(), 10);
        for (path, target) in [
            ("_rels/.rels", "clipboard/drawings/drawing1.xml"),
            ("clipboard/drawings/_rels/drawing1.xml.rels", "../charts/chart1.xml"),
            ("clipboard/drawings/_rels/drawing1.xml.rels", "../theme/theme1.xml"),
            ("clipboard/charts/_rels/chart1.xml.rels", "../embeddings/Microsoft_Excel_Worksheet.xlsx"),
            ("clipboard/charts/_rels/chart1.xml.rels", "style1.xml"),
            ("clipboard/charts/_rels/chart1.xml.rels", "colors1.xml"),
        ] {
            assert!(String::from_utf8_lossy(&parts[path]).contains(&format!("Target=\"{target}\"")));
        }
        let types = String::from_utf8_lossy(&parts["[Content_Types].xml"]);
        for path in parts.keys().filter(|p| p.ends_with(".xml") && p.as_str() != "[Content_Types].xml") {
            assert!(types.contains(&format!("PartName=\"/{path}\"")));
        }
        assert!(String::from_utf8_lossy(&parts["clipboard/drawings/drawing1.xml"]).contains("cy=\"3429000\""));
        let xml = chart_text(&parts);
        assert!(xml.contains("<c:externalData r:id=\"rId3\">"));
        let mut xlsx: Xlsx<_> = Xlsx::new(Cursor::new(parts["clipboard/embeddings/Microsoft_Excel_Worksheet.xlsx"].clone())).unwrap();
        assert_eq!(xlsx.sheet_names(), &["Sheet1"]);
        let sheet = xlsx.worksheet_range("Sheet1").unwrap();
        for (i, category) in chart.categories.iter().enumerate() {
            assert_eq!(sheet.get_value(((i + 1) as u32, 0)), Some(&Data::String(category.clone())));
        }
        for (i, series) in chart.series.iter().enumerate() {
            let col = column(i + 1);
            assert!(xml.contains(&format!("Sheet1!${col}$1")));
            assert!(xml.contains(&format!("Sheet1!${col}$2:${col}$4")));
            assert_eq!(sheet.get_value((0, (i + 1) as u32)), Some(&Data::String(series.name.clone())));
            assert_eq!(sheet.get_value((1, (i + 1) as u32)), Some(&Data::Float(series.values[0].unwrap())));
            assert_eq!(sheet.get_value((2, (i + 1) as u32)), Some(&Data::Empty));
        }
        assert!(xml.contains("Sheet1!$A$2:$A$4"));
        assert!(xml.contains("<c:ptCount val=\"3\"/><c:pt idx=\"0\"><c:v>10</c:v></c:pt><c:pt idx=\"2\">"));
        assert!(xml.contains("<c:dispBlanksAs val=\"gap\"/>"));
        assert!(xml.contains("Revenue &amp; growth &lt;2026&gt;"));
    }

    #[test]
    fn every_kind_maps_to_the_expected_office_chart_and_fallbacks_skip_gvml() {
        for (kind, needle) in [
            ("line", "<c:lineChart>"), ("area", "<c:areaChart>"),
            ("bar", "<c:barDir val=\"col\"/>"), ("stacked_bar", "<c:grouping val=\"stacked\"/>"),
            ("hbar", "<c:barDir val=\"bar\"/>"), ("breakdown", "<c:barDir val=\"bar\"/>"),
            ("histogram", "<c:gapWidth val=\"10\"/>"), ("donut", "<c:holeSize val=\"60\"/>"),
            ("scatter", "<c:scatterStyle val=\"marker\"/>"),
        ] {
            let chart = super::super::tests::sample(kind);
            let xml = chart_text(&parts(&chart));
            assert!(xml.contains(needle), "{kind}");
            if kind == "hbar" || kind == "breakdown" { assert!(xml.contains("<c:orientation val=\"maxMin\"/>")); }
            if kind == "stacked_bar" { assert!(xml.contains("<c:overlap val=\"100\"/>")); }
            if kind == "scatter" {
                assert!(xml.contains("<c:xVal><c:numRef>"));
                let mut xlsx: Xlsx<_> = Xlsx::new(Cursor::new(parts(&chart)["clipboard/embeddings/Microsoft_Excel_Worksheet.xlsx"].clone())).unwrap();
                assert_eq!(xlsx.worksheet_range("Sheet1").unwrap().get_value((1, 0)), Some(&Data::Float(1.0)));
            }
        }
        for kind in ["heatmap", "table", "list", "kpi"] { assert!(build(&super::super::tests::sample(kind)).unwrap().is_none()); }
        assert!(build(&super::super::tests::sample("hero")).is_err());
    }

    #[test]
    fn formats_series_counts_other_and_targets_are_explicit() {
        let mut chart = super::super::tests::sample("bar");
        chart.series.truncate(1);
        chart.number_format = "currency".into();
        chart.currency = Some("USD".into());
        let one = chart_text(&parts(&chart));
        assert!(!one.contains("<c:legend>"));
        assert!(one.contains("&quot;$&quot;#,##0"));
        for i in 1..9 { let mut series = chart.series[0].clone(); series.name = if i == 8 { "Other".into() } else { format!("Series {i}") }; chart.series.push(series); }
        chart.number_format = "percent".into();
        let nine = chart_text(&parts(&chart));
        assert_eq!(nine.matches("<c:ser>").count(), 9);
        assert!(nine.contains("<c:legendPos val=\"b\"/>"));
        assert!(nine.contains("formatCode=\"0.0%\""));
        for color in COLORS.into_iter().chain(["A3A29B"]) { assert!(nine.contains(color)); }
        chart.series.last_mut().unwrap().dashed = true;
        let target = chart_text(&parts(&chart));
        assert!(target.contains("<c:lineChart>"));
        assert!(target.contains("<a:prstDash val=\"dash\"/>"));
        assert!(target.contains("<a:ln w=\"28575\">"));
        chart.series[0].values.pop();
        assert!(build(&chart).is_err());
        chart.series[0].values.push(Some(f64::NAN));
        assert!(build(&chart).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn all_emitted_xml_is_well_formed() {
        // Use Windows' XML parser so the test needs no additional crate.
        let dir = tempfile::tempdir().unwrap();
        for kind in ["line", "area", "bar", "stacked_bar", "hbar", "breakdown", "histogram", "donut", "scatter"] {
            for (i, (name, bytes)) in parts(&super::super::tests::sample(kind)).into_iter().enumerate() {
                if name.ends_with(".xml") || name.ends_with(".rels") { std::fs::write(dir.path().join(format!("{kind}-{i}.xml")), bytes).unwrap(); }
            }
        }
        let output = std::process::Command::new("powershell").args(["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Get-ChildItem -LiteralPath $env:PLUMO_XML_TEST -Filter *.xml | ForEach-Object { [xml](Get-Content -Raw -LiteralPath $_.FullName) | Out-Null }"]).env("PLUMO_XML_TEST", dir.path()).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    }
}
