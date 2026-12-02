//! The menu the model chooses from, worked out from the folder's catalog:
//! measures (what to count or add up), groupings (what to break them down
//! by, including columns of tables joined by an obvious key) and the tables'
//! date ranges. Every entry carries the SQL that computes it, so the model
//! only ever names entries.

use std::collections::{HashMap, HashSet};

use crate::engine::{ColumnInfo, TableInfo};
use crate::spec::ValueFormat;
use crate::util::{quote_ident, quote_literal};

use super::dates::{self, parse_day};

/// The alias of the measured table in every query; joined tables are j0, j1, …
pub const FACT: &str = "t";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Grain {
    Month,
    Quarter,
    Year,
    Week,
    Weekday,
    Hour,
}

impl Grain {
    pub fn id(self) -> &'static str {
        match self {
            Grain::Month => "month",
            Grain::Quarter => "quarter",
            Grain::Year => "year",
            Grain::Week => "week",
            Grain::Weekday => "weekday",
            Grain::Hour => "hour",
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum DateKind {
    Typed,
    /// Text such as "2024-01".
    TextMonth,
    /// Text such as "2024-01-31".
    TextDay,
}

#[derive(Debug, Clone)]
pub struct DateAxis {
    pub column: String,
    kind: DateKind,
    /// First and last day in the data, when known.
    pub range: Option<(i64, i64)>,
    pub has_time: bool,
    /// Distinct dates, to estimate the range of text dates.
    distinct: Option<u64>,
    /// One row per month (dates on the 1st): no weeks or weekdays.
    pub monthly: bool,
}

impl DateAxis {
    /// The column as a date or timestamp, read through `alias`.
    pub fn expr(&self, alias: &str) -> String {
        let col = format!("{alias}.{}", quote_ident(&self.column));
        match self.kind {
            DateKind::Typed => col,
            DateKind::TextMonth => format!("try_strptime({col}, '%Y-%m')"),
            DateKind::TextDay => format!("TRY_CAST({col} AS DATE)"),
        }
    }
}

#[derive(Debug, Clone)]
pub struct Join {
    pub dim: usize,
    pub fact_col: String,
    pub dim_col: String,
}

/// A table as the planner sees it: one loaded table, or the sheets of one
/// workbook that share their columns, stacked.
#[derive(Debug, Clone)]
pub struct Source {
    /// Words for it: "orders", "support tickets".
    pub label: String,
    /// What goes after FROM.
    pub from: String,
    pub rows: u64,
    pub columns: Vec<ColumnInfo>,
    pub sheet_col: Option<String>,
    pub date: Option<DateAxis>,
    pub joins: Vec<Join>,
    /// A plan table (targets, budgets): it supplies targets, not measures.
    pub plan: bool,
}

/// A measure's plan or target, matched by name: "Revenue target" for "revenue".
#[derive(Debug, Clone)]
pub struct Target {
    pub source: usize,
    pub column: String,
    /// (grouping id, plan column) pairs the target can be split by.
    pub dims: Vec<(String, String)>,
}

#[derive(Debug, Clone)]
pub struct Measure {
    /// The menu name, also the words in titles: "revenue", "gross margin".
    pub id: String,
    pub source: usize,
    /// An aggregate over the rows of `t` (and joined tables).
    pub expr: String,
    pub format: ValueFormat,
    /// Sums and counts: parts add up to the whole, so shares and "Other" make sense.
    pub additive: bool,
    /// A few words for the prompt when the name alone isn't clear.
    pub note: Option<String>,
    /// Columns it reads, to recognise it in a dashboard made by another AI.
    pub cols: Vec<String>,
    pub target: Option<Target>,
}

#[derive(Debug, Clone)]
pub struct Group {
    pub id: String,
    /// The label for each row, as text (or a date for months and weeks).
    pub label: String,
    /// What sorts the labels in their natural order.
    pub order: String,
    pub join: Option<usize>,
    pub grain: Option<Grain>,
    pub distinct: u64,
    /// A few words for the prompt: example values, or where it comes from.
    pub note: Option<String>,
    pub column: Option<String>,
}

#[derive(Debug, Clone)]
pub struct Menu {
    pub sources: Vec<Source>,
    pub measures: Vec<Measure>,
    /// Per source, the groupings its measures can use.
    pub groups: Vec<Vec<Group>>,
    pub currency: Option<String>,
    /// The table whose dates set the periods shown in the prompt.
    pub main: Option<usize>,
    /// Capitalised words from the data's values ("North", "Online"), which a
    /// title keeps capitalised.
    pub names: HashSet<String>,
}

// ------------------------------------------------------------ words

pub fn norm(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn words(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = s.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let camel = c.is_uppercase() && i > 0 && chars[i - 1].is_lowercase();
        if !c.is_alphanumeric() || camel {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
        if c.is_alphanumeric() {
            cur.extend(c.to_lowercase());
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn has_word(s: &str, list: &[&str]) -> bool {
    words(s).iter().any(|w| list.contains(&w.as_str()))
}

fn has_part(s: &str, list: &[&str]) -> bool {
    let n = norm(s);
    list.iter().any(|p| n.contains(p))
}

const CURRENCIES: [&str; 10] = ["usd", "eur", "gbp", "inr", "aud", "cad", "jpy", "cny", "chf", "nzd"];

/// Plain words for a column or table name: "cost_of_goods" -> "cost of goods".
pub fn human(s: &str) -> String {
    let w: Vec<String> = words(s).into_iter().filter(|w| !CURRENCIES.contains(&w.as_str())).collect();
    if w.is_empty() { s.to_lowercase() } else { w.join(" ") }
}

fn singular(word: &str) -> String {
    if let Some(stem) = word.strip_suffix("ies") {
        format!("{stem}y")
    } else if word.ends_with("ss") {
        word.to_string()
    } else {
        word.strip_suffix('s').unwrap_or(word).to_string()
    }
}

fn is_numeric(dtype: &str) -> bool {
    let t = dtype.to_ascii_uppercase();
    ["INT", "DOUBLE", "FLOAT", "DECIMAL", "REAL", "NUMERIC"].iter().any(|k| t.contains(k)) && !t.contains("INTERVAL")
}

fn is_date(dtype: &str) -> bool {
    let t = dtype.to_ascii_uppercase();
    t == "DATE" || t.starts_with("TIMESTAMP")
}

fn is_text(dtype: &str) -> bool {
    let t = dtype.to_ascii_uppercase();
    t == "VARCHAR" || t.starts_with("ENUM") || t == "BOOLEAN"
}

fn is_id(name: &str) -> bool {
    let w = words(name);
    let last = w.last().map(String::as_str).unwrap_or("");
    matches!(last, "id" | "sku" | "code" | "key" | "uuid" | "guid" | "number" | "no" | "num" | "ref")
        || (norm(name).ends_with("id") && norm(name).len() > 3 && !norm(name).ends_with("paid") && !norm(name).ends_with("valid"))
}

fn is_name_like(name: &str) -> bool {
    has_word(name, &["name", "title", "product", "item", "customer", "client", "employee", "agent", "vendor", "supplier"])
}

fn num(s: &Option<String>) -> Option<f64> {
    s.as_deref().and_then(|v| v.trim().parse::<f64>().ok())
}

fn values_note(col: &ColumnInfo) -> Option<String> {
    let v: Vec<&str> = col.top_values.iter().take(4).map(|(v, _)| v.as_str()).collect();
    if v.is_empty() {
        return None;
    }
    let more = col.approx_unique.unwrap_or(0) as usize > v.len();
    Some(format!("{}{}", v.join(", "), if more { ", …" } else { "" }))
}

fn is_flag(col: &ColumnInfo) -> bool {
    if col.dtype.eq_ignore_ascii_case("BOOLEAN") {
        return true;
    }
    !col.top_values.is_empty()
        && col.top_values.len() <= 2
        && col.top_values.iter().all(|(v, _)| {
            matches!(v.trim().to_ascii_lowercase().as_str(), "yes" | "no" | "true" | "false" | "y" | "n" | "1" | "0")
        })
}

fn flag_true(col: &ColumnInfo, alias: &str) -> String {
    let c = format!("{alias}.{}", quote_ident(&col.name));
    if col.dtype.eq_ignore_ascii_case("BOOLEAN") {
        format!("{c} IS TRUE")
    } else {
        format!("lower(trim(CAST({c} AS VARCHAR))) IN ('yes', 'true', 'y', '1')")
    }
}

/// Text holding dates: "2024-01" or "2024-01-31".
fn text_date_kind(col: &ColumnInfo) -> Option<DateKind> {
    let values: Vec<&str> = if col.examples.is_empty() {
        col.top_values.iter().map(|(v, _)| v.as_str()).collect()
    } else {
        col.examples.iter().map(String::as_str).collect()
    };
    if !is_text(&col.dtype) || values.is_empty() {
        return None;
    }
    let shape = |v: &str, len: usize| {
        v.len() == len && v.chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() })
    };
    if values.iter().all(|v| shape(v, 7)) {
        Some(DateKind::TextMonth)
    } else if values.iter().all(|v| shape(v, 10)) {
        Some(DateKind::TextDay)
    } else {
        None
    }
}

const START_WORDS: [&str; 9] = ["open", "opened", "created", "start", "started", "ordered", "placed", "submitted", "received"];
const END_WORDS: [&str; 9] = ["closed", "resolved", "end", "ended", "shipped", "delivered", "completed", "finished", "done"];

fn date_axis(columns: &[ColumnInfo]) -> Option<DateAxis> {
    let mut best: Option<(i32, DateAxis)> = None;
    for col in columns {
        let kind = if is_date(&col.dtype) { DateKind::Typed } else if let Some(k) = text_date_kind(col) { k } else { continue };
        let range = match (&col.min, &col.max) {
            (Some(a), Some(b)) => parse_day(a).zip(parse_day(b)),
            _ => None,
        };
        if let Some((a, b)) = range {
            if b - a < 60 {
                continue; // a snapshot (stock counted on one day), not a time axis
            }
        }
        let mut score = 0;
        if has_word(&col.name, &["date", "month", "day", "period", "week", "time", "at"]) {
            score += 2;
        }
        if has_word(&col.name, &START_WORDS) || has_word(&col.name, &["signup", "joined", "registered"]) {
            score += 1;
        }
        if has_word(&col.name, &END_WORDS) {
            score -= 2;
        }
        if has_word(&col.name, &["birth", "dob", "launched", "updated", "modified", "counted", "due", "expiry", "expires"]) {
            score -= 1;
        }
        let has_time = kind == DateKind::Typed
            && col.dtype.to_ascii_uppercase().starts_with("TIMESTAMP")
            && (col.min.as_deref().is_some_and(dates::has_time) || col.max.as_deref().is_some_and(dates::has_time));
        let monthly = kind == DateKind::TextMonth
            || (range.is_some_and(|(a, b)| dates::ymd(a).2 == 1 && dates::ymd(b).2 == 1)
                && col.approx_unique.is_some_and(|u| u <= 150));
        if score < 0 {
            continue; // a launch or due date describes a row; it isn't when it happened
        }
        let axis = DateAxis { column: col.name.clone(), kind, range, has_time, distinct: col.approx_unique, monthly };
        if best.as_ref().is_none_or(|(s, _)| score > *s) {
            best = Some((score, axis));
        }
    }
    best.map(|(_, a)| a)
}

// ------------------------------------------------------------ sources

fn same_columns(a: &TableInfo, b: &TableInfo) -> bool {
    a.columns.len() == b.columns.len()
        && a.columns.iter().zip(&b.columns).all(|(x, y)| x.name.eq_ignore_ascii_case(&y.name))
}

fn merge_columns(tables: &[&TableInfo]) -> Vec<ColumnInfo> {
    let mut cols = tables[0].columns.clone();
    for t in &tables[1..] {
        for (c, o) in cols.iter_mut().zip(&t.columns) {
            let pick = |a: &Option<String>, b: &Option<String>, max: bool| -> Option<String> {
                match (a, b) {
                    (Some(x), Some(y)) => {
                        let bigger = match (x.parse::<f64>(), y.parse::<f64>()) {
                            (Ok(p), Ok(q)) => q > p,
                            _ => y > x,
                        };
                        Some(if bigger == max { y.clone() } else { x.clone() })
                    }
                    (x, None) => x.clone(),
                    (None, y) => y.clone(),
                }
            };
            c.min = pick(&c.min, &o.min, false);
            c.max = pick(&c.max, &o.max, true);
            c.approx_unique = match (c.approx_unique, o.approx_unique) {
                (Some(a), Some(b)) => Some(a.max(b)),
                (a, b) => a.or(b),
            };
            for (v, n) in &o.top_values {
                match c.top_values.iter_mut().find(|(w, _)| w == v) {
                    Some(entry) => entry.1 += n,
                    None => c.top_values.push((v.clone(), *n)),
                }
            }
            c.top_values.sort_by(|a, b| b.1.cmp(&a.1));
        }
    }
    cols
}

fn file_stem(source: &str) -> String {
    let file = source.rsplit(['/', '\\']).next().unwrap_or(source);
    file.rsplit_once('.').map(|(s, _)| s).unwrap_or(file).to_string()
}

fn is_plan_table(name: &str) -> bool {
    has_part(name, &["target", "budget", "quota", "goal", "forecast"]) || has_word(name, &["plan", "plans"])
}

fn build_sources(tables: &[TableInfo]) -> Vec<Source> {
    let mut used = vec![false; tables.len()];
    let mut out = Vec::new();
    for i in 0..tables.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let t = &tables[i];
        let mut family = vec![t];
        if t.sheet.is_some() {
            for j in i + 1..tables.len() {
                if !used[j] && tables[j].source == t.source && tables[j].sheet.is_some() && same_columns(t, &tables[j]) {
                    used[j] = true;
                    family.push(&tables[j]);
                }
            }
        }
        if family.len() == 1 {
            let columns = t.columns.clone();
            out.push(Source {
                label: human(&t.name),
                from: quote_ident(&t.name),
                rows: t.rows,
                date: date_axis(&columns),
                columns,
                sheet_col: None,
                joins: Vec::new(),
                plan: is_plan_table(&t.name),
            });
            continue;
        }
        // Sheets of one workbook with the same columns: stack them, with the sheet name as a column.
        let mut columns = merge_columns(&family);
        let sheet_col = ["sheet", "sheet_name", "_sheet"]
            .into_iter()
            .find(|c| !columns.iter().any(|x| x.name.eq_ignore_ascii_case(c)))
            .unwrap_or("_sheet")
            .to_string();
        let parts: Vec<String> = family
            .iter()
            .map(|f| {
                format!(
                    "SELECT {} AS {}, * FROM {}",
                    quote_literal(f.sheet.as_deref().unwrap_or(&f.name)),
                    quote_ident(&sheet_col),
                    quote_ident(&f.name)
                )
            })
            .collect();
        let sheets: Vec<String> = family.iter().filter_map(|f| f.sheet.clone()).collect();
        // Sheets named by year ("2024", "2025") repeat the date column; no grouping for them.
        let by_year = sheets.iter().all(|s| s.trim().len() == 4 && s.trim().chars().all(|c| c.is_ascii_digit()));
        if !by_year {
            columns.push(ColumnInfo {
                name: sheet_col.clone(),
                dtype: "VARCHAR".into(),
                min: None,
                max: None,
                approx_unique: Some(sheets.len() as u64),
                null_pct: Some(0.0),
                top_values: family.iter().map(|f| (f.sheet.clone().unwrap_or_default(), f.rows)).collect(),
                examples: Vec::new(),
            });
        }
        let stem = file_stem(&t.source);
        out.push(Source {
            label: human(&stem),
            from: format!("({})", parts.join(" UNION ALL BY NAME ")),
            rows: family.iter().map(|f| f.rows).sum(),
            date: date_axis(&columns),
            columns,
            sheet_col: (!by_year).then_some(sheet_col),
            joins: Vec::new(),
            plan: is_plan_table(&stem) || family.iter().any(|f| is_plan_table(&f.name)),
        });
    }
    out
}

/// Whether an approximate distinct count says every row has its own value.
/// The count is an estimate, so small tables get a little slack; a join also
/// keeps one row per key (DISTINCT ON), so a near miss can't double count.
fn nearly_all(distinct: u64, rows: u64) -> bool {
    distinct as f64 >= 0.93 * rows as f64 || distinct + 2 >= rows
}

/// The column that identifies a row of this table ("order_id" in orders), and
/// whether it is unique.
fn own_id(source: &Source) -> Option<(&ColumnInfo, bool)> {
    let table = norm(&source.label);
    let ids: Vec<&ColumnInfo> = source.columns.iter().filter(|c| is_id(&c.name)).collect();
    let unique = |c: &ColumnInfo| c.approx_unique.is_some_and(|u| nearly_all(u, source.rows));
    let named = ids.iter().copied().find(|c| {
        let stem: String = words(&c.name).into_iter().filter(|w| !matches!(w.as_str(), "id" | "code" | "key" | "number" | "no" | "num")).collect();
        !stem.is_empty() && table.contains(&singular(&stem))
    });
    let first = source.columns.first().filter(|c| is_id(&c.name) && unique(c));
    named.or(first).map(|c| (c, unique(c)))
}

fn find_joins(sources: &mut [Source]) {
    let n = sources.len();
    for f in 0..n {
        if sources[f].plan {
            continue;
        }
        let mut joins = Vec::new();
        for col in sources[f].columns.iter().filter(|c| is_id(&c.name)) {
            for d in 0..n {
                if d == f || sources[d].plan || sources[d].rows < 2 {
                    continue;
                }
                let dim = &sources[d];
                let key = dim.columns.iter().find(|k| {
                    norm(&k.name) == norm(&col.name)
                        && k.approx_unique.is_some_and(|u| nearly_all(u, dim.rows))
                });
                // The fact's own unique id isn't a reason to join (two tables of the same things).
                let fact_unique = col.approx_unique.is_some_and(|u| nearly_all(u, sources[f].rows));
                if let Some(key) = key {
                    if fact_unique && dim.rows >= sources[f].rows {
                        continue;
                    }
                    if !joins.iter().any(|j: &Join| j.dim == d) {
                        joins.push(Join { dim: d, fact_col: col.name.clone(), dim_col: key.name.clone() });
                    }
                }
            }
        }
        sources[f].joins = joins;
    }
}

// ------------------------------------------------------------ measures

const MONEY: [&str; 16] = [
    "revenue", "sales", "amount", "spend", "cost", "price", "payroll", "salary", "wage", "wages", "profit", "income",
    "expense", "expenses", "fee", "budget",
];
const REVENUE: [&str; 5] = ["revenue", "sales", "amount", "income", "turnover"];
const SPEND: [&str; 7] = ["spend", "budget", "payroll", "salary", "wages", "wage", "expense"];
const AVERAGED: [&str; 15] = [
    "price", "rate", "ratio", "pct", "percent", "percentage", "share", "score", "rating", "satisfaction", "discount",
    "age", "level", "margin", "nps",
];
const LEVELS: [&str; 9] = ["headcount", "onhand", "stock", "inventory", "balance", "employees", "staff", "fte", "seats"];
const VOLUMES: [&str; 9] = ["clicks", "signups", "leads", "conversions", "impressions", "visits", "visitors", "sessions", "hours"];
const FUNNEL_FROM: [&str; 5] = ["impressions", "clicks", "sessions", "visits", "visitors"];
const FUNNEL_TO: [&str; 6] = ["leads", "signups", "trials", "conversions", "orders", "purchases"];
const STATUS: [&str; 6] = ["status", "state", "outcome", "result", "stage", "resolution"];

fn money(name: &str) -> bool {
    has_word(name, &MONEY) || has_word(name, &CURRENCIES)
}

fn rate_label(value: &str) -> String {
    let v = value.trim().to_lowercase();
    let noun = match v.as_str() {
        "returned" => "return",
        "cancelled" | "canceled" => "cancellation",
        "refunded" => "refund",
        "failed" => "failure",
        "rejected" => "rejection",
        "churned" => "churn",
        "late" | "overdue" => "late",
        "escalated" => "escalation",
        "won" => "win",
        "lost" => "loss",
        _ => v.as_str(),
    };
    format!("{noun} rate")
}

struct Measures<'a> {
    menu: &'a Menu,
    out: Vec<Measure>,
}

impl Measures<'_> {
    fn push(&mut self, source: usize, id: String, expr: String, format: ValueFormat, additive: bool, note: Option<String>, cols: &[&str]) {
        let id = id.trim().to_lowercase();
        if id.is_empty() {
            return;
        }
        self.out.push(Measure {
            id,
            source,
            expr,
            format,
            additive,
            note,
            cols: cols.iter().map(|c| c.to_string()).collect(),
            target: None,
        });
    }
}

fn col(name: &str) -> String {
    format!("{FACT}.{}", quote_ident(name))
}

/// Where a measure goes in its table's list: the figures people track first
/// (revenue, the count of orders or tickets), averages and lookups last.
fn rank(m: &Measure, table: &str) -> u8 {
    let simple_sum = m.expr.starts_with("sum(") && m.cols.len() == 1 && !m.expr.contains('/');
    if simple_sum && has_word(&m.id, &REVENUE) {
        0
    } else if m.id == table {
        1
    } else if simple_sum && m.format == ValueFormat::Currency {
        2
    } else if simple_sum {
        3
    } else if m.id.contains(" per ") || m.id.starts_with("gross") {
        4
    } else if m.expr.contains("FILTER") || m.expr.contains("CASE") {
        5
    } else if m.expr.starts_with("avg(") || m.expr.starts_with("sum(") {
        6
    } else {
        7
    }
}

fn measures_for(m: &mut Measures, s: usize) {
    let menu: &Menu = m.menu;
    let source = &menu.sources[s];
    let label = source.label.clone();
    let currency = menu.currency.is_some();
    let money_fmt = if currency { ValueFormat::Currency } else { ValueFormat::Decimal };
    let own = own_id(source).map(|(c, u)| (c.name.clone(), u));
    let periodic = source.date.as_ref().is_some_and(|d| d.monthly);
    let date_col = source.date.as_ref().map(|d| d.expr(FACT));

    let mut sums: Vec<(String, String)> = Vec::new(); // (label, column)
    for c in &source.columns {
        if !is_numeric(&c.dtype) || is_id(&c.name) || has_word(&c.name, &["year", "yr", "fy", "zip", "postcode", "phone", "lat", "latitude", "lon", "lng", "longitude", "week", "month", "day", "hour"]) {
            continue;
        }
        let (lo, hi) = (num(&c.min), num(&c.max));
        let integer = c.dtype.to_ascii_uppercase().contains("INT");
        let name = human(&c.name);
        let unit_price = has_word(&c.name, &["unit", "list", "avg", "average", "mean", "per"]);
        if has_word(&c.name, &AVERAGED) || has_part(&c.name, &["rate", "pct"]) || unit_price {
            let fraction = lo.is_some_and(|v| v >= 0.0) && hi.is_some_and(|v| v <= 1.0);
            let format = if fraction && !money(&c.name) {
                ValueFormat::Percent
            } else if money(&c.name) {
                money_fmt
            } else {
                ValueFormat::Decimal
            };
            let id = if name.starts_with("average") { name.clone() } else { format!("average {name}") };
            m.push(s, id, format!("avg({})", col(&c.name)), format, false, None, &[&c.name]);
        } else if LEVELS.iter().any(|l| norm(&c.name).contains(l)) && periodic {
            let d = date_col.clone().unwrap_or_default();
            m.push(s, name.clone(), format!("sum({}) / NULLIF(count(DISTINCT {d}), 0)", col(&c.name)), ValueFormat::Decimal, false,
                Some("average per month".into()), &[&c.name]);
        } else {
            let format = if money(&c.name) { money_fmt } else if integer { ValueFormat::Integer } else { ValueFormat::Decimal };
            m.push(s, name.clone(), format!("sum({})", col(&c.name)), format, true, None, &[&c.name]);
            sums.push((name, c.name.clone()));
        }
    }

    // Rows, and the distinct things the rows are about.
    let stem = singular(label.split(' ').next_back().unwrap_or(&label));
    match &own {
        Some((id_col, false)) => {
            m.push(s, label.clone(), format!("count(DISTINCT {})", col(id_col)), ValueFormat::Integer, false,
                Some(format!("distinct {}", human(id_col))), &[id_col]);
            m.push(s, format!("{stem} lines"), "count(*)".into(), ValueFormat::Integer, true, Some("rows".into()), &[]);
            for (name, c) in sums.iter().filter(|(n, _)| has_word(n, &REVENUE)) {
                m.push(s, format!("{name} per {stem}"), format!("sum({}) / NULLIF(count(DISTINCT {}), 0)", col(c), col(id_col)),
                    money_fmt, false, None, &[c, id_col]);
            }
        }
        Some((_, true)) => m.push(s, label.clone(), "count(*)".into(), ValueFormat::Integer, true, None, &[]),
        None if sums.is_empty() => m.push(s, label.clone(), "count(*)".into(), ValueFormat::Integer, true, Some("rows".into()), &[]),
        None => {}
    }
    for j in &source.joins {
        if own.as_ref().is_some_and(|(o, _)| o == &j.fact_col) {
            continue;
        }
        let dim = &menu.sources[j.dim].label;
        m.push(s, format!("{dim} with {label}"), format!("count(DISTINCT {})", col(&j.fact_col)), ValueFormat::Integer, false,
            Some(format!("distinct {}", human(&j.fact_col))), &[&j.fact_col]);
    }

    // Derived: margin, cost per unit of volume, conversion, duration.
    let revenue = sums.iter().find(|(n, _)| has_word(n, &REVENUE)).cloned();
    let cost = sums.iter().find(|(n, _)| has_word(n, &["cost", "cogs"]) && !has_word(n, &REVENUE)).cloned();
    if let (Some((rn, rc)), Some((cn, cc))) = (&revenue, &cost) {
        m.push(s, "gross profit".into(), format!("sum({}) - sum({})", col(rc), col(cc)), money_fmt, true,
            Some(format!("{rn} minus {cn}")), &[rc, cc]);
        m.push(s, "gross margin".into(), format!("(sum({}) - sum({})) / NULLIF(sum({}), 0)", col(rc), col(cc), col(rc)),
            ValueFormat::Percent, false, Some(format!("share of {rn} kept after {cn}")), &[rc, cc]);
    }
    if revenue.is_none() {
        for (sn, sc) in sums.iter().filter(|(n, _)| has_word(n, &SPEND) || has_word(n, &["cost"])) {
            for (vn, vc) in sums.iter().filter(|(n, _)| has_word(n, &VOLUMES)) {
                let unit = singular(vn.split(' ').next().unwrap_or(vn));
                m.push(s, format!("{sn} per {unit}"), format!("sum({}) / NULLIF(sum({}), 0)", col(sc), col(vc)), money_fmt, false, None, &[sc, vc]);
            }
        }
    }
    for (fname, fc) in sums.iter().filter(|(n, _)| FUNNEL_FROM.contains(&n.as_str())) {
        for (tname, tc) in sums.iter().filter(|(n, _)| FUNNEL_TO.contains(&n.as_str())) {
            m.push(s, format!("{tname} per {}", singular(fname)), format!("sum({}) / NULLIF(sum({}), 0)", col(tc), col(fc)),
                ValueFormat::Percent, false, Some("conversion rate".into()), &[tc, fc]);
        }
    }
    let dates: Vec<&ColumnInfo> = source.columns.iter().filter(|c| is_date(&c.dtype)).collect();
    if let (Some(a), Some(b)) = (
        dates.iter().find(|c| has_word(&c.name, &START_WORDS)),
        dates.iter().find(|c| has_word(&c.name, &END_WORDS)),
    ) {
        let timed = [a, b].iter().any(|c| c.min.as_deref().is_some_and(dates::has_time) || c.max.as_deref().is_some_and(dates::has_time));
        let end_word = words(&b.name).into_iter().find(|w| END_WORDS.contains(&w.as_str())).unwrap_or_default();
        let verb = match end_word.as_str() {
            "closed" => "close", "resolved" => "resolve", "shipped" => "ship", "delivered" => "deliver",
            "completed" => "complete", "finished" | "done" => "finish", _ => "end",
        };
        let (unit, minutes) = if timed { ("hours", 60.0) } else { ("days", 1440.0) };
        m.push(s, format!("average {unit} to {verb}"),
            format!("avg(date_diff('minute', {}, {})) / {minutes:.1}", col(&a.name), col(&b.name)),
            ValueFormat::Decimal, false, Some(format!("from {} to {}", human(&a.name), human(&b.name))), &[&a.name, &b.name]);
    }

    // Flags (yes/no) and statuses: how many, and what share.
    for c in source.columns.iter().filter(|c| is_text(&c.dtype) && !is_id(&c.name)) {
        if is_flag(c) {
            let name = human(&c.name);
            let truth = flag_true(c, FACT);
            m.push(s, format!("{name} count"), format!("count(*) FILTER (WHERE {truth})"), ValueFormat::Integer, true,
                Some(format!("{label} where {name} is yes")), &[&c.name]);
            m.push(s, format!("{name} rate"), format!("avg(CASE WHEN {truth} THEN 1.0 ELSE 0.0 END)"), ValueFormat::Percent, false,
                Some(format!("share of {label} where {name} is yes")), &[&c.name]);
        } else if has_word(&c.name, &STATUS) && c.top_values.len() >= 2 && c.approx_unique.is_some_and(|u| u <= 8) {
            // Every value but the most common (the normal case), at most three.
            for (value, _) in c.top_values.iter().skip(1).take(3) {
                let test = format!("{} = {}", col(&c.name), quote_literal(value));
                let rows_word = match &own {
                    Some((_, false)) => format!("{stem} lines"),
                    _ => label.clone(),
                };
                m.push(s, format!("{} {rows_word}", value.to_lowercase()), format!("count(*) FILTER (WHERE {test})"),
                    ValueFormat::Integer, true, Some(format!("{} = {value}", human(&c.name))), &[&c.name]);
                m.push(s, rate_label(value), format!("avg(CASE WHEN {test} THEN 1.0 ELSE 0.0 END)"), ValueFormat::Percent, false,
                    Some(format!("share of {rows_word} with {} {value}", human(&c.name))), &[&c.name]);
            }
        }
    }
}

// ------------------------------------------------------------ groupings

pub fn text_label(expr: &str) -> String {
    format!("coalesce(CAST({expr} AS VARCHAR), '(blank)')")
}

/// A time bucket's label and sort order for the date expression `d`.
pub fn grain_sql(d: &str, grain: Grain) -> (String, String) {
    match grain {
        Grain::Month => (format!("CAST(date_trunc('month', {d}) AS DATE)"), format!("date_trunc('month', {d})")),
        Grain::Week => (format!("CAST(date_trunc('week', {d}) AS DATE)"), format!("date_trunc('week', {d})")),
        Grain::Quarter => {
            let l = format!("CAST(year({d}) AS VARCHAR) || ' Q' || CAST(quarter({d}) AS VARCHAR)");
            (l.clone(), l)
        }
        Grain::Year => (format!("CAST(year({d}) AS VARCHAR)"), format!("year({d})")),
        Grain::Weekday => (format!("strftime({d}, '%a')"), format!("isodow({d})")),
        Grain::Hour => (format!("hour({d})"), format!("hour({d})")),
    }
}

pub fn time_group(axis: &DateAxis, grain: Grain) -> Group {
    let (label, order) = grain_sql(&axis.expr(FACT), grain);
    let distinct = match grain {
        Grain::Weekday => 7,
        Grain::Hour => 24,
        _ => 0,
    };
    Group { id: grain.id().into(), label, order, join: None, grain: Some(grain), distinct, note: None, column: Some(axis.column.clone()) }
}

fn category_groups(source: &Source, alias: &str, join: Option<usize>, dim: bool) -> Vec<Group> {
    let mut out = Vec::new();
    let date = source.date.as_ref().map(|d| d.column.clone());
    for c in &source.columns {
        if !is_text(&c.dtype) || is_id(&c.name) || Some(&c.name) == date.as_ref() || text_date_kind(c).is_some() {
            continue;
        }
        let distinct = c.approx_unique.unwrap_or(u64::MAX);
        let few = distinct <= 30 && distinct >= 2;
        // A dimension's name column (product, customer) is good for rankings at any size.
        let name_col = dim && is_name_like(&c.name) && distinct >= 2;
        if !few && !name_col {
            continue;
        }
        let mut id = human(&c.name);
        for suffix in [" name", " title"] {
            if let Some(stripped) = id.strip_suffix(suffix) {
                id = stripped.to_string();
            }
        }
        if Some(&c.name) == source.sheet_col.as_ref() {
            id = "sheet".into();
        }
        let expr = text_label(&format!("{alias}.{}", quote_ident(&c.name)));
        let note = values_note(c).or_else(|| (!c.examples.is_empty()).then(|| format!("e.g. {}", c.examples[..c.examples.len().min(2)].join(", "))));
        out.push(Group { id, label: expr.clone(), order: expr, join, grain: None, distinct, note, column: Some(c.name.clone()) });
    }
    out
}

fn groups_for(menu: &Menu, s: usize) -> Vec<Group> {
    let source = &menu.sources[s];
    let mut out = Vec::new();
    if let Some(axis) = &source.date {
        let mut grains = vec![Grain::Month, Grain::Quarter, Grain::Year];
        // A table others look things up in (customers) only needs months and years.
        if !axis.monthly && !menu.is_dim(s) {
            grains.extend([Grain::Week, Grain::Weekday]);
        }
        if axis.has_time {
            grains.push(Grain::Hour);
        }
        out.extend(grains.into_iter().map(|g| time_group(axis, g)));
    }
    out.extend(category_groups(source, FACT, None, false));
    for (i, j) in source.joins.iter().enumerate() {
        let dim = &menu.sources[j.dim];
        for mut g in category_groups(dim, &format!("j{i}"), Some(i), true) {
            if out.iter().any(|o: &Group| o.id == g.id) {
                continue; // the table's own column of that name wins
            }
            let of = singular(&dim.label);
            g.note = Some(match g.note {
                Some(n) if g.id != of => format!("{of} {}: {n}", g.id),
                Some(n) => n,
                None => format!("of the {of}"),
            });
            out.push(g);
        }
    }
    // Ids are menu names; keep them unique within a table.
    let mut seen = HashSet::new();
    out.retain(|g| seen.insert(g.id.clone()));
    out
}

fn find_targets(menu: &mut Menu) {
    let plans: Vec<usize> = (0..menu.sources.len()).filter(|&i| menu.sources[i].plan).collect();
    for p in plans {
        let plan = &menu.sources[p];
        for c in plan.columns.iter().filter(|c| is_numeric(&c.dtype)) {
            let what: Vec<String> = words(&c.name)
                .into_iter()
                .filter(|w| !matches!(w.as_str(), "target" | "targets" | "budget" | "plan" | "planned" | "quota" | "goal" | "forecast" | "usd" | "eur" | "gbp"))
                .collect();
            if what.is_empty() {
                continue;
            }
            let what = what.join(" ");
            for m in menu.measures.iter_mut() {
                let src = &menu.sources[m.source];
                if m.target.is_some() || src.plan || src.date.is_none() || !m.additive || m.cols.len() != 1 || norm(&m.id) != norm(&what) {
                    continue;
                }
                let own_groups = &menu.groups[m.source];
                let dims = plan
                    .columns
                    .iter()
                    .filter(|pc| is_text(&pc.dtype))
                    .filter_map(|pc| {
                        own_groups.iter().find(|g| g.join.is_none() && g.grain.is_none() && g.column.as_deref().is_some_and(|gc| norm(gc) == norm(&pc.name)))
                            .map(|g| (g.id.clone(), pc.name.clone()))
                    })
                    .collect();
                m.target = Some(Target { source: p, column: c.name.clone(), dims });
            }
        }
    }
}

impl Menu {
    pub fn new(tables: &[TableInfo]) -> Menu {
        let mut sources = build_sources(tables);
        find_joins(&mut sources);
        // Text dates have no range in the catalog: assume they end when the
        // rest of the data does, and count back their distinct months or days.
        let last = sources.iter().filter(|s| !s.plan).filter_map(|s| Some(s.date.as_ref()?.range?.1)).max();
        for s in sources.iter_mut() {
            if let (Some(axis), Some(last)) = (s.date.as_mut(), last) {
                if axis.range.is_none() {
                    let n = axis.distinct.unwrap_or(12).max(1) as i64;
                    let first = match axis.kind {
                        DateKind::TextMonth => dates::add_months(dates::month_start(last), 1 - n),
                        _ => last - (n - 1),
                    };
                    axis.range = Some((first, last));
                }
            }
        }
        let currency = tables
            .iter()
            .flat_map(|t| t.columns.iter())
            .flat_map(|c| words(&c.name))
            .find(|w| CURRENCIES.contains(&w.as_str()))
            .map(|w| w.to_uppercase());
        let main = (0..sources.len())
            .filter(|&i| !sources[i].plan && sources[i].date.is_some())
            .max_by_key(|&i| sources[i].rows);
        let names = tables
            .iter()
            .flat_map(|t| t.columns.iter())
            .flat_map(|c| c.top_values.iter().map(|(v, _)| v.as_str()).chain(c.examples.iter().map(String::as_str)))
            .flat_map(|v| v.split_whitespace())
            .filter(|w| w.chars().next().is_some_and(char::is_uppercase))
            .map(str::to_lowercase)
            .collect();
        let mut menu = Menu { sources, measures: Vec::new(), groups: Vec::new(), currency, main, names };
        menu.groups = (0..menu.sources.len()).map(|s| groups_for(&menu, s)).collect();
        let mut m = Measures { menu: &menu, out: Vec::new() };
        for s in 0..menu.sources.len() {
            // A lookup table without dates (products) is reached through the
            // tables that join it; on its own it would only crowd the menu.
            if !menu.sources[s].plan && !(menu.is_dim(s) && menu.sources[s].date.is_none()) {
                let from = m.out.len();
                measures_for(&mut m, s);
                let label = menu.sources[s].label.clone();
                m.out[from..].sort_by_key(|x| rank(x, &label));
            }
        }
        let mut measures = m.out;
        // Menu names are unique: a clash gets its table's name in front.
        let mut count: HashMap<String, usize> = HashMap::new();
        for x in &measures {
            *count.entry(x.id.clone()).or_default() += 1;
        }
        let mut seen = HashSet::new();
        for x in measures.iter_mut() {
            if count[&x.id] > 1 || !seen.insert(x.id.clone()) {
                x.id = format!("{} {}", menu.sources[x.source].label, x.id);
            }
            seen.insert(x.id.clone());
        }
        let mut unique = HashSet::new();
        measures.retain(|x| unique.insert(x.id.clone()));
        menu.measures = measures;
        find_targets(&mut menu);
        menu
    }

    pub fn measure(&self, id: &str) -> Option<usize> {
        let id = id.trim().to_lowercase();
        self.measures.iter().position(|m| m.id == id)
    }

    /// Whether a measure may be broken down by a grouping. A measure computed
    /// from a column (return rate from status, newsletter rate from
    /// newsletter) can't be split by that same column: every group would
    /// read 100% or 0%.
    pub fn allowed(&self, measure: usize, g: &Group) -> bool {
        let m = &self.measures[measure];
        g.grain.is_some()
            || g.join.is_some()
            || !g.column.as_deref().is_some_and(|c| m.cols.iter().any(|mc| mc.eq_ignore_ascii_case(c)))
    }

    /// Whether a time grain makes a readable line for this table: years only
    /// from 4 years of data, quarters from 6 quarters. Fewer points is a stub.
    pub fn trend_grain(&self, source: usize, grain: Grain) -> bool {
        let Some((first, last)) = self.range(source) else { return false };
        let (y1, m1, _) = dates::ymd(first);
        let (y2, m2, _) = dates::ymd(last);
        match grain {
            Grain::Year => y2 - y1 + 1 >= 4,
            Grain::Quarter => (y2 * 4 + (m2 as i64 - 1) / 3) - (y1 * 4 + (m1 as i64 - 1) / 3) + 1 >= 6,
            _ => true,
        }
    }

    pub fn group(&self, source: usize, id: &str) -> Option<&Group> {
        let id = id.trim().to_lowercase();
        self.groups[source].iter().find(|g| g.id == id)
    }

    pub fn range(&self, source: usize) -> Option<(i64, i64)> {
        self.sources[source].date.as_ref()?.range
    }

    /// Sources that have measures, in catalog order.
    /// Tables that have measures: the main one first, then those with dates
    /// (largest first), then the rest.
    pub fn measured(&self) -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        for m in &self.measures {
            if !out.contains(&m.source) {
                out.push(m.source);
            }
        }
        out.sort_by_key(|&s| (Some(s) != self.main, self.sources[s].date.is_none(), std::cmp::Reverse(self.sources[s].rows)));
        out
    }

    /// Whether another table joins this one by its key.
    pub fn is_dim(&self, source: usize) -> bool {
        self.sources.iter().any(|s| s.joins.iter().any(|j| j.dim == source))
    }

    /// FROM clause for a measure's table with the joins these groupings need.
    pub fn from(&self, source: usize, groups: &[&Group]) -> String {
        let s = &self.sources[source];
        let mut out = format!("{} AS {FACT}", s.from);
        let mut joins: Vec<usize> = groups.iter().filter_map(|g| g.join).collect();
        joins.sort();
        joins.dedup();
        for i in joins {
            let j = &s.joins[i];
            let dim = &self.sources[j.dim];
            let key = quote_ident(&j.dim_col);
            out.push_str(&format!(
                " LEFT JOIN (SELECT DISTINCT ON ({key}) * FROM {}) AS j{i} ON CAST({FACT}.{} AS VARCHAR) = CAST(j{i}.{key} AS VARCHAR)",
                dim.from,
                quote_ident(&j.fact_col)
            ));
        }
        out
    }
}
