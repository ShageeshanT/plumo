//! Writes a small, made-up retail dataset to `samples/retail/` for trying
//! Plumo and for tests: an orders CSV, a customers workbook with a title
//! row above its header, and a targets workbook with one sheet per year.
//!
//!     cargo run --example make_samples

use std::io::Write;
use std::path::Path;

use rust_xlsxwriter::{ExcelDateTime, Format, Workbook};

/// A tiny deterministic generator, so the samples are the same every time.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
    fn unit(&mut self) -> f64 {
        (self.next() % 1_000_000) as f64 / 1_000_000.0
    }
    fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len() as u64) as usize]
    }
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe as i64 + era * 400;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

const REGIONS: &[(&str, u64)] = &[("North", 22), ("South", 18), ("East", 27), ("West", 33)];
const CHANNELS: &[(&str, u64)] = &[("Online", 52), ("Retail", 33), ("Partner", 15)];
const PRODUCTS: &[(&str, &str, f64)] = &[
    ("Electronics", "Wireless Earbuds", 79.0),
    ("Electronics", "Smart Speaker", 129.0),
    ("Electronics", "4K Action Camera", 249.0),
    ("Electronics", "Phone Charger", 25.0),
    ("Home", "Ceramic Cookware Set", 189.0),
    ("Home", "Linen Bedding", 119.0),
    ("Home", "Desk Lamp", 45.0),
    ("Home", "Coffee Grinder", 59.0),
    ("Outdoors", "Trail Backpack", 95.0),
    ("Outdoors", "Camping Tent", 229.0),
    ("Outdoors", "Water Bottle", 22.0),
    ("Apparel", "Rain Jacket", 139.0),
    ("Apparel", "Running Shoes", 115.0),
    ("Apparel", "Wool Socks", 18.0),
    ("Toys", "Building Blocks", 49.0),
    ("Toys", "Puzzle 1000pc", 24.0),
];
const FIRST: &[&str] = &["Ana", "Ben", "Chen", "Dara", "Eli", "Fatima", "Gus", "Hana", "Ivan", "Jade", "Kofi", "Lena", "Mateo", "Nina", "Omar", "Priya", "Quinn", "Rosa", "Sami", "Tara"];
const LAST: &[&str] = &["Okafor", "Silva", "Nguyen", "Kowalski", "Haddad", "Larsen", "Moreau", "Tanaka", "Rossi", "Patel", "Novak", "Ibrahim", "Schmidt", "Garcia", "Kim"];
const SEGMENTS: &[&str] = &["Consumer", "Consumer", "Consumer", "Small business", "Enterprise"];

fn weighted<'a>(rng: &mut Rng, items: &'a [(&'a str, u64)]) -> &'a str {
    let total: u64 = items.iter().map(|(_, w)| w).sum();
    let mut roll = rng.below(total);
    for (name, w) in items {
        if roll < *w {
            return name;
        }
        roll -= w;
    }
    items[0].0
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("samples").join("retail");
    std::fs::create_dir_all(&out)?;
    let mut rng = Rng(0x5eed_dead_beef_1234);

    // Orders: 2024-01-01 to 2025-12-31, busier in Nov/Dec and growing in 2025.
    let start = 19_723i64; // 2024-01-01
    let customers = 1_600u64;
    let mut csv = std::io::BufWriter::new(std::fs::File::create(out.join("orders.csv"))?);
    writeln!(csv, "order_id,order_date,customer_id,region,channel,category,product,units,unit_price,discount,revenue")?;
    let mut order = 10_001u64;
    for day in 0..731i64 {
        let (y, m, d) = civil_from_days(start + day);
        let season = match m { 11 => 1.6, 12 => 2.1, 1 | 2 => 0.8, _ => 1.0 };
        let growth = if y == 2025 { 1.25 } else { 1.0 };
        let count = (7.0 * season * growth * (0.7 + 0.6 * rng.unit())).round() as u64;
        for _ in 0..count {
            let (category, product, price) = *rng.pick(PRODUCTS);
            let units = 1 + rng.below(if price > 100.0 { 2 } else { 6 });
            let discount = *rng.pick(&[0.0, 0.0, 0.0, 0.05, 0.1, 0.15]);
            let revenue = (units as f64 * price * (1.0 - discount) * 100.0).round() / 100.0;
            writeln!(
                csv,
                "ORD-{order},{y:04}-{m:02}-{d:02},C-{},{},{},{category},{product},{units},{price:.2},{discount},{revenue:.2}",
                1_001 + rng.below(customers),
                weighted(&mut rng, REGIONS),
                weighted(&mut rng, CHANNELS),
            )?;
            order += 1;
        }
    }
    csv.flush()?;

    // Customers, with a title row above the header like many real exports.
    let date = Format::new().set_num_format("yyyy-mm-dd");
    let bold = Format::new().set_bold();
    let mut book = Workbook::new();
    let sheet = book.add_worksheet();
    sheet.set_name("Customers")?;
    sheet.write_string_with_format(0, 0, "Customer list (exported 2025-12-31)", &bold)?;
    for (col, header) in ["Customer ID", "Name", "Region", "Segment", "Signup date"].iter().enumerate() {
        sheet.write_string_with_format(2, col as u16, *header, &bold)?;
    }
    for i in 0..customers {
        let row = 3 + i as u32;
        let (y, m, d) = civil_from_days(start - 700 + rng.below(1_400) as i64);
        sheet.write_string(row, 0, format!("C-{}", 1_001 + i))?;
        sheet.write_string(row, 1, format!("{} {}", rng.pick(FIRST), rng.pick(LAST)))?;
        sheet.write_string(row, 2, weighted(&mut rng, REGIONS))?;
        sheet.write_string(row, 3, *rng.pick(SEGMENTS))?;
        sheet.write_datetime_with_format(row, 4, ExcelDateTime::from_ymd(y as u16, m as u8, d as u8)?, &date)?;
    }
    sheet.set_column_width(1, 20)?;
    sheet.set_column_width(4, 12)?;
    book.save(out.join("customers.xlsx"))?;

    // Monthly revenue targets per region, one sheet per year.
    let mut book = Workbook::new();
    for year in [2024u16, 2025] {
        let sheet = book.add_worksheet();
        sheet.set_name(year.to_string())?;
        for (col, header) in ["Month", "Region", "Revenue target"].iter().enumerate() {
            sheet.write_string_with_format(0, col as u16, *header, &bold)?;
        }
        let mut row = 1u32;
        for month in 1..=12u8 {
            for (region, weight) in REGIONS {
                let season = match month { 11 => 1.5, 12 => 1.9, 1 | 2 => 0.85, _ => 1.0 };
                let base = if year == 2025 { 1.2 } else { 1.0 };
                let target = (*weight as f64 * 1_150.0 * season * base / 10.0).round() * 10.0;
                sheet.write_datetime_with_format(row, 0, ExcelDateTime::from_ymd(year, month, 1)?, &date)?;
                sheet.write_string(row, 1, *region)?;
                sheet.write_number(row, 2, target)?;
                row += 1;
            }
        }
    }
    book.save(out.join("targets.xlsx"))?;

    println!("Wrote {} orders and {customers} customers to {}", order - 10_001, out.display());
    Ok(())
}
