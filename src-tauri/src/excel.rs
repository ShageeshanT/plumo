//! Turns Excel and OpenDocument sheets into CSV files, so DuckDB can detect
//! column types and load them the same way it loads any CSV.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use calamine::{open_workbook_auto, Data, Reader};

/// One sheet written out as CSV.
pub struct SheetCsv {
    pub sheet: String,
    pub csv_path: PathBuf,
}

/// Writes every sheet that has a header and at least one data row to
/// `<out_dir>/<file_key>__<n>.csv`. Title rows above the header are skipped.
pub fn sheets_to_csv(path: &Path, out_dir: &Path, file_key: &str) -> Result<Vec<SheetCsv>> {
    let mut workbook =
        open_workbook_auto(path).with_context(|| format!("couldn't open {}", path.display()))?;
    let names: Vec<String> = workbook.sheet_names().to_vec();
    std::fs::create_dir_all(out_dir)?;

    let mut out = Vec::new();
    for (index, name) in names.iter().enumerate() {
        let Ok(range) = workbook.worksheet_range(name) else { continue };
        if range.is_empty() {
            continue;
        }
        let rows: Vec<&[Data]> = range.rows().collect();
        let Some(header_at) = find_header(&rows) else { continue };
        let width = rows[header_at..].iter().map(|r| filled_width(r)).max().unwrap_or(0);
        if width == 0 {
            continue;
        }

        let csv_path = out_dir.join(format!("{file_key}__{index}.csv"));
        let mut writer = csv::Writer::from_path(&csv_path)?;
        writer.write_record(header_names(rows[header_at], width))?;
        let mut data_rows = 0usize;
        for row in &rows[header_at + 1..] {
            if row.iter().all(is_blank) {
                continue;
            }
            let record: Vec<String> =
                (0..width).map(|c| row.get(c).map(cell_text).unwrap_or_default()).collect();
            writer.write_record(&record)?;
            data_rows += 1;
        }
        writer.flush()?;
        drop(writer);

        if data_rows == 0 {
            let _ = std::fs::remove_file(&csv_path);
            continue;
        }
        out.push(SheetCsv { sheet: name.clone(), csv_path });
    }
    Ok(out)
}

fn is_blank(cell: &Data) -> bool {
    match cell {
        Data::Empty => true,
        Data::String(s) => s.trim().is_empty(),
        _ => false,
    }
}

/// Columns up to and including the last non-blank cell.
fn filled_width(row: &[Data]) -> usize {
    row.iter().rposition(|c| !is_blank(c)).map_or(0, |i| i + 1)
}

/// The header is the first row (of the first 30) that fills at least half as
/// many cells as the widest of them, and at least two cells when the table is
/// wider than one column. That skips report titles above a table.
fn find_header(rows: &[&[Data]]) -> Option<usize> {
    let window = &rows[..rows.len().min(30)];
    let counts: Vec<usize> =
        window.iter().map(|r| r.iter().filter(|c| !is_blank(c)).count()).collect();
    let widest = counts.iter().copied().max().unwrap_or(0);
    if widest == 0 {
        return None;
    }
    let needed = if widest >= 2 { widest.div_ceil(2).max(2) } else { 1 };
    counts.iter().position(|&n| n >= needed)
}

fn header_names(row: &[Data], width: usize) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    (0..width)
        .map(|c| {
            let raw = row.get(c).map(cell_text).unwrap_or_default();
            let base = if raw.trim().is_empty() { format!("column_{}", c + 1) } else { raw.trim().to_string() };
            let mut name = base.clone();
            let mut n = 2;
            while !seen.insert(name.to_lowercase()) {
                name = format!("{base}_{n}");
                n += 1;
            }
            name
        })
        .collect()
}

fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty | Data::Error(_) => String::new(),
        Data::String(s) => s.trim().to_string(),
        Data::Int(i) => i.to_string(),
        Data::Float(f) => {
            if f.is_finite() && f.fract() == 0.0 && f.abs() < 1e15 {
                format!("{}", *f as i64)
            } else {
                format!("{f}")
            }
        }
        Data::Bool(b) => b.to_string(),
        Data::DateTime(dt) => {
            if dt.is_duration() {
                // Durations become hours, a number a chart can use.
                format!("{}", dt.as_f64() * 24.0)
            } else {
                let (y, mo, d, h, mi, s, _ms) = dt.to_ymd_hms_milli();
                if dt.as_f64() < 1.0 {
                    format!("{h:02}:{mi:02}:{s:02}")
                } else if h == 0 && mi == 0 && s == 0 {
                    format!("{y:04}-{mo:02}-{d:02}")
                } else {
                    format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}")
                }
            }
        }
        Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_skips_title_rows() {
        let title = [Data::String("Quarterly report".into()), Data::Empty, Data::Empty];
        let header = [Data::String("Region".into()), Data::String("Sales".into()), Data::String("Units".into())];
        let row = [Data::String("West".into()), Data::Float(10.5), Data::Int(3)];
        let rows: Vec<&[Data]> = vec![&title, &[], &header, &row];
        assert_eq!(find_header(&rows), Some(2));

        // Two columns: a one-cell title still isn't the header.
        let title2 = [Data::String("Targets".into()), Data::Empty];
        let header2 = [Data::String("Region".into()), Data::String("Target".into())];
        let row2 = [Data::String("West".into()), Data::Int(5)];
        let rows2: Vec<&[Data]> = vec![&title2, &header2, &row2];
        assert_eq!(find_header(&rows2), Some(1));

        // A single-column sheet's header is its first row.
        let only = [Data::String("Name".into())];
        let value = [Data::String("Ana".into())];
        let rows3: Vec<&[Data]> = vec![&only, &value];
        assert_eq!(find_header(&rows3), Some(0));
    }

    #[test]
    fn duplicate_and_blank_headers_get_names() {
        let header = [Data::String("Name".into()), Data::Empty, Data::String("name".into())];
        assert_eq!(header_names(&header, 3), vec!["Name", "column_2", "name_2"]);
    }

    #[test]
    fn numbers_keep_integers_clean() {
        assert_eq!(cell_text(&Data::Float(42.0)), "42");
        assert_eq!(cell_text(&Data::Float(0.25)), "0.25");
    }
}
