//! Native Office charts and the image/table clipboard fallbacks.
pub mod office;
#[cfg(windows)]
mod windows;

use serde::Deserialize;

#[derive(Clone, Debug, Deserialize)]
pub struct ChartCopy {
    pub title: String,
    pub kind: String,
    pub categories: Vec<String>,
    pub series: Vec<Series>,
    pub number_format: String,
    pub currency: Option<String>,
    pub png_base64: Option<String>,
    pub table: Option<Table>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Series {
    pub name: String,
    pub values: Vec<Option<f64>>,
    pub dashed: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Table {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<serde_json::Value>>,
}

pub fn copy(chart: &ChartCopy) -> anyhow::Result<()> {
    #[cfg(windows)]
    { windows::copy(chart) }
    #[cfg(not(windows))]
    { let _ = chart; anyhow::bail!("Copying charts is available on Windows.") }
}

impl ChartCopy {
    fn data_table(&self) -> Table {
        self.table.clone().unwrap_or_else(|| Table {
            columns: std::iter::once("Category".into()).chain(self.series.iter().map(|s| s.name.clone())).collect(),
            rows: self.categories.iter().enumerate().map(|(i, category)| {
                std::iter::once(serde_json::Value::String(category.clone()))
                    .chain(self.series.iter().map(|s| s.values.get(i).copied().flatten().map_or(serde_json::Value::Null, serde_json::Value::from))).collect()
            }).collect(),
        })
    }
}

fn cell(value: &serde_json::Value) -> String {
    match value { serde_json::Value::Null => String::new(), serde_json::Value::String(s) => s.clone(), _ => value.to_string() }
}

pub fn text(chart: &ChartCopy) -> String {
    let table = chart.data_table();
    let quote = |s: String| if s.contains(['\t', '\r', '\n', '"']) { format!("\"{}\"", s.replace('"', "\"\"")) } else { s };
    std::iter::once(table.columns.into_iter().map(&quote).collect::<Vec<_>>().join("\t"))
        .chain(table.rows.iter().map(|row| row.iter().map(|v| quote(cell(v))).collect::<Vec<_>>().join("\t")))
        .collect::<Vec<_>>().join("\r\n")
}

pub fn html_fragment(chart: &ChartCopy) -> String {
    let table = chart.data_table();
    let mut html = String::new();
    if let Some(png) = &chart.png_base64 {
        html.push_str(&format!("<img alt=\"{}\" src=\"data:image/png;base64,{}\">", office::xml(&chart.title), office::xml(png)));
    }
    html.push_str("<table><thead><tr>");
    for column in table.columns { html.push_str(&format!("<th>{}</th>", office::xml(&column))); }
    html.push_str("</tr></thead><tbody>");
    for row in table.rows {
        html.push_str("<tr>");
        for value in row { html.push_str(&format!("<td>{}</td>", office::xml(&cell(&value)))); }
        html.push_str("</tr>");
    }
    html.push_str("</tbody></table>");
    html
}

/// CF_HTML offsets count UTF-8 bytes, including the header, but not the terminating NUL.
pub fn html_format(fragment: &str) -> Vec<u8> {
    let prefix = "<html><body><!--StartFragment-->";
    let suffix = "<!--EndFragment--></body></html>";
    let header = |start, end, first, last| format!("Version:0.9\r\nStartHTML:{start:010}\r\nEndHTML:{end:010}\r\nStartFragment:{first:010}\r\nEndFragment:{last:010}\r\n");
    let start = header(0, 0, 0, 0).len();
    let first = start + prefix.len();
    let last = first + fragment.len();
    let mut bytes = format!("{}{prefix}{fragment}{suffix}", header(start, last + suffix.len(), first, last)).into_bytes();
    bytes.push(0);
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sample(kind: &str) -> ChartCopy {
        ChartCopy {
            title: "Revenue & growth <2026>".into(), kind: kind.into(),
            categories: if kind == "scatter" { vec!["1".into(), "2".into(), "3".into()] } else { vec!["West".into(), "East".into(), "North".into()] },
            series: (0..if kind == "donut" { 1 } else { 2 }).map(|i| Series {
                name: format!("Series {}", i + 1), values: vec![Some(10.0 * (i + 1) as f64), None, Some(30.0)], dashed: false,
            }).collect(),
            number_format: "integer".into(), currency: None, table: None,
            png_base64: Some("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=".into()),
        }
    }

    #[test]
    fn html_offsets_and_text_escape_unicode_and_table_cells() {
        let fragment = "<table><tr><td>€ &amp; தமிழ்</td></tr></table>";
        let bytes = html_format(fragment);
        let html = std::str::from_utf8(&bytes[..bytes.len() - 1]).unwrap();
        let offset = |name: &str| html.lines().find_map(|line| line.strip_prefix(name)).unwrap().parse::<usize>().unwrap();
        assert_eq!(&html[offset("StartFragment:")..offset("EndFragment:")], fragment);
        assert_eq!(offset("EndHTML:"), bytes.len() - 1);
        assert!(html[offset("StartHTML:")..].starts_with("<html>"));
        let mut chart = sample("table");
        chart.table = Some(Table { columns: vec!["Label".into()], rows: vec![vec![serde_json::json!("a\tb\n\"<€>\"")]] });
        assert_eq!(text(&chart), "Label\r\n\"a\tb\n\"\"<€>\"\"\"");
        let html = html_fragment(&chart);
        assert!(html.find("<img").unwrap() < html.find("<table").unwrap());
        assert!(html.contains("&lt;€&gt;"));
    }

    /// PLUMO_COPY_KIND selects the sample for scripts/test-paste-powerpoint.ps1.
    #[cfg(windows)]
    #[test]
    #[ignore = "writes to the Windows clipboard; run the PowerPoint acceptance script"]
    fn copy_sample_to_clipboard() {
        let kind = std::env::var("PLUMO_COPY_KIND").unwrap_or_else(|_| "bar".into());
        let mut chart = sample(&kind);
        if matches!(kind.as_str(), "table" | "list" | "kpi") {
            chart.png_base64 = None;
            chart.table = Some(Table { columns: vec!["Label".into(), "Value".into()], rows: vec![vec![serde_json::json!("West"), serde_json::json!(10)]] });
        }
        copy(&chart).unwrap();
        println!("Copied {kind} sample: {} series, first values 10, 20", chart.series.len());
    }
}
