//! Calendar arithmetic on day numbers (days since 1970-01-01), and the
//! periods the planner offers: latest full year, previous year, both years,
//! the last 12 months and all time. "Now" is the latest date in the data.

use crate::util::{civil_from_days, format_date};

const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// Day number of a calendar date. Howard Hinnant's days_from_civil.
pub fn days(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

pub fn ymd(day: i64) -> (i64, u32, u32) {
    civil_from_days(day)
}

/// "2024-03-01", "2024-03-01 13:45:00" or "2024-03" to a day number.
pub fn parse_day(text: &str) -> Option<i64> {
    let t = text.trim();
    let bytes = t.as_bytes();
    if bytes.len() < 7 || bytes[4] != b'-' {
        return None;
    }
    let y: i64 = t.get(0..4)?.parse().ok()?;
    let m: u32 = t.get(5..7)?.parse().ok()?;
    let d: u32 = if bytes.len() >= 10 && bytes[7] == b'-' { t.get(8..10)?.parse().ok()? } else { 1 };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(1000..=9999).contains(&y) {
        return None;
    }
    Some(days(y, m, d))
}

/// Whether a text value has a time of day other than midnight.
pub fn has_time(text: &str) -> bool {
    text.get(11..).is_some_and(|rest| rest.chars().any(|c| c.is_ascii_digit() && c != '0'))
}

pub fn sql_date(day: i64) -> String {
    format!("DATE '{}'", format_date(day))
}

pub fn month_start(day: i64) -> i64 {
    let (y, m, _) = ymd(day);
    days(y, m, 1)
}

pub fn add_months(day: i64, months: i64) -> i64 {
    let (y, m, d) = ymd(day);
    let total = y * 12 + (m as i64 - 1) + months;
    days(total.div_euclid(12), (total.rem_euclid(12) + 1) as u32, d.min(28))
}

pub fn month_label(day: i64) -> String {
    let (y, m, _) = ymd(day);
    format!("{} {y}", MONTHS[m as usize - 1])
}

/// A stretch of days, `start` inclusive and `end` exclusive.
#[derive(Debug, Clone, PartialEq)]
pub struct Window {
    pub start: i64,
    pub end: i64,
    /// Plain words for it: "2025", "Jan to Jun 2025", "12 months to Dec 2025".
    pub label: String,
}

impl Window {
    /// SQL that is true for rows whose date falls in this window.
    pub fn sql(&self, date: &str) -> String {
        format!("{date} >= {} AND {date} < {}", sql_date(self.start), sql_date(self.end))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Period {
    LatestYear,
    PreviousYear,
    CompareYears,
    Last12Months,
    AllTime,
}

impl Period {
    pub const ALL: [Period; 5] =
        [Period::LatestYear, Period::PreviousYear, Period::CompareYears, Period::Last12Months, Period::AllTime];

    pub fn id(self) -> &'static str {
        match self {
            Period::LatestYear => "latest_year",
            Period::PreviousYear => "previous_year",
            Period::CompareYears => "compare_years",
            Period::Last12Months => "last_12_months",
            Period::AllTime => "all_time",
        }
    }

    pub fn from_id(id: &str) -> Option<Period> {
        Period::ALL.into_iter().find(|p| p.id() == id)
    }
}

/// What one period means for one table: the rows to show (`cur`, none for all
/// time), the comparison (`prev`, when the data covers it) and whether charts
/// show both side by side.
#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub cur: Option<Window>,
    pub prev: Option<Window>,
    pub both: bool,
    /// The subtitle words for the period, empty when the table has no dates.
    pub label: String,
}

fn year_window(y: i64, first: i64, last: i64) -> Window {
    let (start, end) = (days(y, 1, 1), days(y + 1, 1, 1));
    // A year the data only partly covers says which months it has.
    let from = first.max(start);
    let to = last.min(end - 1);
    let label = if from > start + 31 || to < end - 32 {
        let (_, m1, _) = ymd(from);
        let (_, m2, _) = ymd(to);
        if m1 == m2 { format!("{} {y}", MONTHS[m1 as usize - 1]) } else { format!("{} to {} {y}", MONTHS[m1 as usize - 1], MONTHS[m2 as usize - 1]) }
    } else {
        y.to_string()
    };
    Window { start, end, label }
}

/// The latest calendar year the data covers to (nearly) its end; the year of
/// the last date when there is no earlier one.
pub fn latest_full_year(first: i64, last: i64) -> i64 {
    let (y, m, _) = ymd(last);
    if m == 12 || first > days(y - 1, 12, 31) { y } else { y - 1 }
}

/// The period for a table whose dates run from `first` to `last` (inclusive).
pub fn span(period: Period, range: Option<(i64, i64)>) -> Span {
    let Some((first, last)) = range else {
        return Span { cur: None, prev: None, both: false, label: String::new() };
    };
    // A comparison only counts when the data covers the earlier window.
    let covered = |w: &Window| first <= w.start + 31;
    let y = latest_full_year(first, last);
    match period {
        Period::AllTime => Span {
            cur: None,
            prev: None,
            both: false,
            label: if month_start(first) == month_start(last) { month_label(first) } else { format!("{} to {}", month_label(first), month_label(last)) },
        },
        Period::LatestYear | Period::CompareYears | Period::PreviousYear => {
            let y = if period == Period::PreviousYear && first < days(y, 1, 1) { y - 1 } else { y };
            let cur = year_window(y, first, last);
            let prev = Some(year_window(y - 1, first, last)).filter(covered);
            let both = period == Period::CompareYears && prev.is_some();
            let label = match (&prev, both) {
                (Some(p), true) => format!("{} against {}", cur.label, p.label),
                _ => cur.label.clone(),
            };
            Span { cur: Some(cur), prev, both, label }
        }
        Period::Last12Months => {
            let end = add_months(month_start(last), 1);
            let start = add_months(end, -12);
            let label = format!("12 months to {}", month_label(last));
            let cur = Window { start, end, label: label.clone() };
            let prev = Some(Window { start: add_months(start, -12), end: start, label: "the 12 months before".into() })
                .filter(covered);
            Span { cur: Some(cur), prev, both: false, label }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_numbers_round_trip() {
        for (y, m, d) in [(1970, 1, 1), (2024, 2, 29), (2025, 12, 31), (2000, 3, 1)] {
            assert_eq!(ymd(days(y, m, d)), (y, m, d));
        }
        assert_eq!(days(1970, 1, 1), 0);
        assert_eq!(parse_day("2025-12-31 07:44:00"), Some(days(2025, 12, 31)));
        assert_eq!(parse_day("2024-03"), Some(days(2024, 3, 1)));
        assert_eq!(parse_day("hello"), None);
        assert!(has_time("2024-01-01 07:44:00") && !has_time("2024-01-01 00:00:00") && !has_time("2024-01-01"));
        assert_eq!(add_months(days(2025, 1, 31), 1), days(2025, 2, 28));
        assert_eq!(add_months(days(2025, 1, 1), -12), days(2024, 1, 1));
    }

    #[test]
    fn periods_follow_the_data() {
        let full = Some((days(2024, 1, 1), days(2025, 12, 31)));
        let latest = span(Period::LatestYear, full);
        assert_eq!(latest.cur.as_ref().unwrap().label, "2025");
        assert_eq!(latest.prev.as_ref().unwrap().label, "2024");
        assert!(!latest.both);
        assert!(span(Period::CompareYears, full).both);
        let previous = span(Period::PreviousYear, full);
        assert_eq!(previous.cur.unwrap().label, "2024");
        assert!(previous.prev.is_none(), "no 2023 data to compare with");
        let months = span(Period::Last12Months, full);
        assert_eq!(months.cur.as_ref().unwrap().start, days(2025, 1, 1));
        assert_eq!(months.cur.unwrap().end, days(2026, 1, 1));
        assert_eq!(months.prev.unwrap().start, days(2024, 1, 1));
        assert_eq!(span(Period::AllTime, full).label, "Jan 2024 to Dec 2025");

        // Data that stops in June: the latest full year is the one before.
        let partial = Some((days(2023, 1, 1), days(2025, 6, 15)));
        assert_eq!(span(Period::LatestYear, partial).cur.unwrap().label, "2024");
        // Only one, partial year: that year, named by its months.
        let short = Some((days(2025, 2, 1), days(2025, 6, 15)));
        let s = span(Period::LatestYear, short);
        assert_eq!(s.cur.unwrap().label, "Feb to Jun 2025");
        assert!(s.prev.is_none());
        assert_eq!(span(Period::LatestYear, None).label, "");
    }
}
