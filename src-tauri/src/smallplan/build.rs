//! Turns a plan into a v3 dashboard: every widget's SQL comes from a template
//! here, filled with the menu's tested expressions. The model never writes SQL.

use std::collections::HashSet;

use crate::spec::{DashboardSpec, Highlight, ValueFormat, Widget, WidgetKind, WidgetSize};
use crate::util::quote_ident;

use super::dates::{self, Period, Span, Window};
use super::menu::{grain_sql, text_label, Grain, Group, Measure, Menu, FACT};
use super::plan::{Chart, Plan, Trend, KINDS, NONE};

/// Rows a ranking, a bar chart and a donut show before folding the rest into "Other".
const TOP_HBAR: usize = 10;
const TOP_BAR: usize = 12;
const TOP_DONUT: usize = 4;
const TOP_SERIES: usize = 5;
const TOP_HEAT: usize = 10;
const TABLE_ROWS: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Line,
    Area,
    Bar,
    Hbar,
    StackedBar,
    Donut,
    Table,
    Heatmap,
    Breakdown,
}

impl Kind {
    fn from_id(id: &str) -> Option<Kind> {
        Some(match id {
            "line" => Kind::Line,
            "area" => Kind::Area,
            "bar" => Kind::Bar,
            "hbar" => Kind::Hbar,
            "stacked_bar" => Kind::StackedBar,
            "donut" | "pie" => Kind::Donut,
            "table" => Kind::Table,
            "heatmap" => Kind::Heatmap,
            "breakdown" => Kind::Breakdown,
            _ => return None,
        })
    }

    fn id(self) -> &'static str {
        match self {
            Kind::Line => "line",
            Kind::Area => "area",
            Kind::Bar => "bar",
            Kind::Hbar => "hbar",
            Kind::StackedBar => "stacked_bar",
            Kind::Donut => "donut",
            Kind::Table => "table",
            Kind::Heatmap => "heatmap",
            Kind::Breakdown => "hbar",
        }
    }

    fn widget(self) -> WidgetKind {
        match self {
            Kind::Line => WidgetKind::Line,
            Kind::Area => WidgetKind::Area,
            Kind::Bar => WidgetKind::Bar,
            Kind::Hbar => WidgetKind::Hbar,
            Kind::StackedBar => WidgetKind::StackedBar,
            Kind::Donut => WidgetKind::Donut,
            Kind::Table => WidgetKind::Table,
            Kind::Heatmap => WidgetKind::Heatmap,
            Kind::Breakdown => WidgetKind::Breakdown,
        }
    }
}

/// One chart, with names resolved to menu entries and the kind fixed to suit them.
#[derive(Debug, Clone)]
pub struct Sel {
    pub kind: Kind,
    pub measure: usize,
    pub per: Group,
    pub split: Option<Group>,
}

/// A plan checked against the menu.
#[derive(Debug, Clone)]
pub struct Resolved {
    pub period: Period,
    pub kpis: Vec<usize>,
    pub trend: Option<Sel>,
    pub charts: Vec<Sel>,
    pub title: String,
    pub followups: Vec<String>,
    /// The plan as it was built, to store with the dashboard.
    pub plan: Plan,
}

pub fn sentence(s: &str) -> String {
    let mut c = s.trim().chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

/// "Top Selling Products in 2025" -> "Top selling products in 2025": words
/// after the first lose their capital unless they are names from the data
/// or abbreviations.
pub fn sentence_case(title: &str, names: &HashSet<String>) -> String {
    let words: Vec<String> = title
        .split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            let mut chars = w.chars();
            let first = chars.next().unwrap_or(' ');
            let rest: String = chars.collect();
            let lower_rest = rest.chars().all(|c| !c.is_uppercase());
            let bare = w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
            if i > 0 && first.is_uppercase() && lower_rest && !names.contains(&bare) {
                w.to_lowercase()
            } else {
                w.to_string()
            }
        })
        .collect();
    sentence(&words.join(" "))
}

/// "was" or "were" for a measure's name: "Orders were", "Revenue was".
fn verb(name: &str) -> &'static str {
    let last = name.split_whitespace().last().unwrap_or("");
    if last.ends_with('s') && !last.ends_with("ss") && !name.contains(" per ") { "were" } else { "was" }
}

/// A value as text in the measure's own unit, for a sentence whose other
/// numbers use another format.
fn as_text(m: &Measure, value: &str, currency: Option<&str>) -> String {
    match m.format {
        ValueFormat::Percent => format!("printf('%.1f%%', 100 * {value})"),
        ValueFormat::Integer => format!("format('{{:,}}', CAST(round({value}) AS BIGINT))"),
        ValueFormat::Currency => {
            let sign = match currency {
                Some("USD") | Some("AUD") | Some("CAD") | Some("NZD") => "$".to_string(),
                Some("EUR") => "€".to_string(),
                Some("GBP") => "£".to_string(),
                Some("INR") => "₹".to_string(),
                Some(code) => format!("{code} "),
                None => String::new(),
            };
            format!("'{sign}' || format('{{:,.0f}}', {value})")
        }
        _ => format!("format('{{:,.1f}}', {value})"),
    }
}

fn slug(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    let out = out.trim_matches('_').to_string();
    if out.is_empty() { "value".into() } else { out }
}

/// Fixes a chart kind that doesn't suit its measure and groupings.
fn fit_kind(kind: Kind, m: &Measure, per: &Group, split: &mut Option<Group>) -> Kind {
    if split.as_ref().is_some_and(|s| s.id == per.id) {
        *split = None;
    }
    let time = per.grain.is_some();
    let mut kind = match kind {
        Kind::Line | Kind::Area if !time => Kind::Bar,
        Kind::Hbar | Kind::Donut if time => Kind::Bar,
        Kind::Donut if !m.additive || per.distinct < 2 => Kind::Bar,
        Kind::StackedBar | Kind::Heatmap if split.is_none() => Kind::Bar,
        Kind::StackedBar if !m.additive => Kind::Bar,
        k => k,
    };
    if matches!(kind, Kind::Hbar | Kind::Donut) {
        *split = None;
    }
    // A target turns a ranking into a list of meters.
    if split.is_none() && target_dim(m, per).is_some() && matches!(kind, Kind::Hbar | Kind::Donut) && per.distinct <= 8 {
        kind = Kind::Breakdown;
    }
    kind
}

/// The plan column a measure's target is split by for this grouping ("" for
/// time, which every plan has), or None when the target can't follow it.
fn target_dim<'a>(m: &'a Measure, per: &Group) -> Option<&'a str> {
    let t = m.target.as_ref()?;
    match per.grain {
        Some(Grain::Month | Grain::Quarter | Grain::Year) => Some(""),
        Some(_) => None,
        None => t.dims.iter().find(|(g, _)| *g == per.id).map(|(_, c)| c.as_str()),
    }
}

pub fn resolve(menu: &Menu, plan: &Plan, notes: &mut Vec<String>) -> Resolved {
    let period = Period::from_id(&plan.for_period).unwrap_or(Period::LatestYear);
    let mut unknown = Vec::new();
    let mut kpis = Vec::new();
    for k in &plan.kpis {
        match menu.measure(k) {
            Some(i) if !kpis.contains(&i) => kpis.push(i),
            Some(_) => {}
            None => unknown.push(k.clone()),
        }
    }
    kpis.truncate(4);

    let mut pick = |measure: &str, per: &str, split: &str, kind: Kind| -> Option<Sel> {
        if measure == NONE {
            return None;
        }
        let Some(mi) = menu.measure(measure) else {
            unknown.push(measure.to_string());
            return None;
        };
        let m = &menu.measures[mi];
        let Some(per_group) = menu.group(m.source, per).filter(|g| menu.allowed(mi, g)).cloned() else {
            unknown.push(format!("{measure} per {per}"));
            return None;
        };
        let mut split_group = if split == NONE { None } else { menu.group(m.source, split).filter(|g| menu.allowed(mi, g)).cloned() };
        if split != NONE && split_group.is_none() {
            unknown.push(format!("{measure} split by {split}"));
        }
        let mut per_group = per_group;
        // A heatmap of weeks would be too wide: use months.
        if kind == Kind::Heatmap && per_group.grain == Some(Grain::Week) {
            if let Some(g) = menu.group(m.source, "month") {
                per_group = g.clone();
            }
        }
        let kind = fit_kind(kind, m, &per_group, &mut split_group);
        Some(Sel { kind, measure: mi, per: per_group, split: split_group })
    };

    let trend = {
        let t = &plan.main_trend;
        pick(&t.measure, &t.per, &t.split, Kind::Line).map(|mut s| {
            // Two years by year is a two-point line: use months (or weeks) instead.
            let source = menu.measures[s.measure].source;
            if s.per.grain.is_some_and(|g| !menu.trend_grain(source, g)) {
                if let Some(g) = menu.group(source, "month").or_else(|| menu.group(source, "week")) {
                    s.per = g.clone();
                }
            }
            if s.per.grain.is_none() {
                s.kind = Kind::Bar;
            } else if !matches!(s.kind, Kind::Line | Kind::Area | Kind::Bar) {
                s.kind = Kind::Line;
            }
            s
        })
    };
    // A question about a table without dates (stock counts) gets no time chart
    // from some other table: the model must fill the slot, so it often does.
    let trend = trend.filter(|t| {
        kpis.first().is_none_or(|&k| {
            let ks = menu.measures[k].source;
            menu.sources[ks].date.is_some() || menu.measures[t.measure].source == ks
        })
    });
    let mut charts = Vec::new();
    let mut seen: HashSet<(usize, String, String)> = HashSet::new();
    if let Some(t) = &trend {
        seen.insert((t.measure, t.per.id.clone(), t.split.as_ref().map(|g| g.id.clone()).unwrap_or_default()));
    }
    for c in &plan.other_charts {
        let kind = Kind::from_id(&c.shown_as).unwrap_or(Kind::Bar);
        if let Some(sel) = pick(&c.measure, &c.per, &c.split, kind) {
            let key = (sel.measure, sel.per.id.clone(), sel.split.as_ref().map(|g| g.id.clone()).unwrap_or_default());
            if seen.insert(key) {
                charts.push(sel);
            }
        }
    }
    charts.truncate(4);
    // Small models repeat themselves: make up 3 different kpis from the
    // charts' measures, then the first kpi's table.
    let mut extra: Vec<usize> = trend.iter().chain(&charts).map(|c| c.measure).collect();
    if let Some(&first) = kpis.first().or(extra.first()) {
        let source = menu.measures[first].source;
        extra.extend((0..menu.measures.len()).filter(|&i| menu.measures[i].source == source));
    }
    for i in extra {
        if kpis.len() >= 3 {
            break;
        }
        if !kpis.contains(&i) {
            kpis.push(i);
        }
    }
    if !unknown.is_empty() {
        notes.push(format!("Left out what isn't in this folder's data: {}.", unknown.join(", ")));
    }

    let mut followups: Vec<String> = plan
        .what_to_ask_next
        .iter()
        .map(|q| q.trim().to_string())
        .filter(|q| q.len() > 3)
        .map(|q| if q.ends_with('?') { sentence(&q) } else { format!("{}?", sentence(q.trim_end_matches('.'))) })
        .collect();
    followups.truncate(3);
    let title = sentence_case(&plan.title, &menu.names);

    let as_trend = |s: &Option<Sel>| match s {
        Some(s) => Trend {
            measure: menu.measures[s.measure].id.clone(),
            per: s.per.id.clone(),
            split: s.split.as_ref().map(|g| g.id.clone()).unwrap_or_else(|| NONE.into()),
        },
        None => Trend { measure: NONE.into(), per: NONE.into(), split: NONE.into() },
    };
    let stored = Plan {
        for_period: period.id().into(),
        kpis: kpis.iter().map(|&i| menu.measures[i].id.clone()).collect(),
        main_trend: as_trend(&trend),
        other_charts: charts
            .iter()
            .map(|s| Chart {
                measure: menu.measures[s.measure].id.clone(),
                per: s.per.id.clone(),
                shown_as: if KINDS.contains(&s.kind.id()) { s.kind.id().into() } else { "bar".into() },
                split: s.split.as_ref().map(|g| g.id.clone()).unwrap_or_else(|| NONE.into()),
            })
            .collect(),
        title: title.clone(),
        what_to_ask_next: followups.clone(),
    };
    Resolved { period, kpis, trend, charts, title, followups, plan: stored }
}

// ------------------------------------------------------------ SQL pieces

fn span_of(menu: &Menu, source: usize, period: Period) -> Span {
    dates::span(period, menu.sources[source].date.as_ref().and(menu.range(source)))
}

fn date_of(menu: &Menu, source: usize) -> String {
    menu.sources[source].date.as_ref().map(|d| d.expr(FACT)).unwrap_or_default()
}

fn cond(window: Option<&Window>, date: &str) -> Vec<String> {
    window.map(|w| vec![w.sql(date)]).unwrap_or_default()
}

fn where_sql(conds: &[String]) -> String {
    if conds.is_empty() { String::new() } else { format!(" WHERE {}", conds.join(" AND ")) }
}

/// The sum of a measure's target over the same window, as a scalar subquery.
fn target_total(menu: &Menu, m: &Measure, window: Option<&Window>) -> Option<String> {
    let t = m.target.as_ref()?;
    let plan = &menu.sources[t.source];
    let d = plan.date.as_ref()?.expr("pl");
    let w = where_sql(&cond(window, &d));
    Some(format!("(SELECT sum(pl.{}) FROM {} AS pl{w})", quote_ident(&t.column), plan.from))
}

/// The measure's value in the current window, and in the previous one when the
/// data covers it, as columns `cur` and `prev` of a CTE named `k`.
fn cur_prev_cte(menu: &Menu, m: &Measure, span: &Span) -> String {
    let d = date_of(menu, m.source);
    let from = menu.from(m.source, &[]);
    match (&span.cur, &span.prev) {
        (Some(c), Some(p)) => format!(
            "g AS (SELECT CASE WHEN {} THEN 'cur' ELSE 'prev' END AS p, {} AS v FROM {from} WHERE ({}) OR ({}) GROUP BY 1), \
             k AS (SELECT (SELECT v FROM g WHERE p = 'cur') AS cur, (SELECT v FROM g WHERE p = 'prev') AS prev)",
            c.sql(&d), m.expr, c.sql(&d), p.sql(&d)
        ),
        _ => format!("k AS (SELECT {} AS cur, NULL::DOUBLE AS prev FROM {from}{})", m.expr, where_sql(&cond(span.cur.as_ref(), &d))),
    }
}

fn base_widget(id: usize, kind: WidgetKind, title: String, sql: String, menu: &Menu, m: &Measure) -> Widget {
    Widget {
        id: format!("w{id}"),
        kind,
        title,
        subtitle: None,
        sql,
        trend_sql: None,
        x: None,
        y: Vec::new(),
        series: None,
        detail: None,
        compare: None,
        target: None,
        highlight: Highlight::None,
        headline: None,
        body: None,
        format: m.format,
        currency: if m.format == ValueFormat::Currency { menu.currency.clone() } else { None },
        size: WidgetSize::Md,
    }
}

// ------------------------------------------------------------ kpi and hero

pub fn kpi(menu: &Menu, mi: usize, period: Period) -> Widget {
    let m = &menu.measures[mi];
    let span = span_of(menu, m.source, period);
    let y = slug(&m.id);
    let target = target_total(menu, m, span.cur.as_ref()).filter(|_| span.cur.is_some());
    let mut sql = format!("WITH {} SELECT cur AS {}", cur_prev_cte(menu, m, &span), quote_ident(&y));
    if span.prev.is_some() {
        sql.push_str(", prev AS previous");
    }
    if let Some(t) = &target {
        sql.push_str(&format!(", {t} AS target"));
    }
    sql.push_str(" FROM k");
    let mut w = base_widget(0, WidgetKind::Kpi, sentence(&m.id), sql, menu, m);
    w.y = vec![y];
    w.size = WidgetSize::Sm;
    if span.prev.is_some() {
        w.compare = Some("previous".into());
    }
    if target.is_some() {
        w.target = Some("target".into());
    }
    w.subtitle = match (&span.cur, &span.prev) {
        (Some(c), Some(p)) if period == Period::Last12Months => Some(format!("{} vs {}", c.label, p.label)),
        (Some(c), Some(p)) => Some(format!("{} vs {}", c.label, p.label)),
        _ if !span.label.is_empty() => Some(span.label.clone()),
        _ => None,
    };
    // The figure month by month: up to 24 months, ending where the period ends.
    if let (Some(axis), Some((first, last))) = (&menu.sources[m.source].date, menu.range(m.source)) {
        let end = span.cur.as_ref().map(|c| c.end).unwrap_or_else(|| dates::add_months(dates::month_start(last), 1));
        let start = dates::add_months(end, -24).max(dates::month_start(first));
        let d = axis.expr(FACT);
        w.trend_sql = Some(format!(
            "SELECT CAST(date_trunc('month', {d}) AS DATE) AS period, {} AS value FROM {} WHERE {d} >= {} AND {d} < {} GROUP BY 1 ORDER BY 1",
            m.expr,
            menu.from(m.source, &[]),
            dates::sql_date(start),
            dates::sql_date(end)
        ));
    }
    w
}

/// The finding, from the first kpi: its value and change, plus the largest
/// part of the first breakdown and the strongest month of the time chart.
pub fn hero(menu: &Menu, mi: usize, period: Period, part: Option<&Sel>, trend: Option<&Sel>) -> Widget {
    let m = &menu.measures[mi];
    let span = span_of(menu, m.source, period);
    let mut ctes = vec![cur_prev_cte(menu, m, &span)];
    let mut cols = vec!["cur AS value".to_string()];
    let name = sentence(&m.id);
    let when = |w: &Window| if period == Period::Last12Months { format!("the {}", w.label.to_lowercase()) } else { w.label.clone() };
    let mut headline = match (&span.cur, &span.prev) {
        (Some(c), Some(p)) => {
            if m.format == ValueFormat::Percent {
                cols.push("printf('%.1f points', 100 * abs(cur - prev)) AS change".into());
            } else {
                cols.push("printf('%.1f%%', 100 * abs(cur / NULLIF(prev, 0) - 1)) AS change".into());
            }
            cols.push("CASE WHEN cur >= prev THEN 'up' ELSE 'down' END AS direction".into());
            format!("{name} {} {{value}} in {}, {{change}} {{direction}} on {}.", verb(&name), when(c), when(p))
        }
        (Some(c), None) => format!("{name} {} {{value}} in {}.", verb(&name), when(c)),
        _ if !span.label.is_empty() => format!("{name} {} {{value}} from {}.", verb(&name), span.label),
        _ => format!("{name} is {{value}}."),
    };
    let mut body = Vec::new();
    if let Some(sel) = part.filter(|s| s.per.grain.is_none() && s.split.is_none()) {
        let pm = &menu.measures[sel.measure];
        let pspan = span_of(menu, pm.source, period);
        let d = date_of(menu, pm.source);
        ctes.push(format!(
            "b AS (SELECT {} AS label, {} AS v FROM {}{} GROUP BY 1)",
            sel.per.label,
            pm.expr,
            menu.from(pm.source, &[&sel.per]),
            where_sql(&cond(pspan.cur.as_ref(), &d))
        ));
        cols.push("(SELECT label FROM b ORDER BY v DESC NULLS LAST LIMIT 1) AS top_part".into());
        if pm.additive {
            cols.push("printf('%.0f%%', 100 * (SELECT max(v) FROM b) / NULLIF((SELECT sum(v) FROM b), 0)) AS top_share".into());
            body.push(format!("{{top_part}} accounted for the largest share of {}, {{top_share}}.", pm.id));
        } else {
            let top = as_text(pm, "(SELECT max(v) FROM b)", menu.currency.as_deref());
            cols.push(format!("{top} AS top_value"));
            body.push(if pm.format == ValueFormat::Integer {
                format!("{{top_part}} had the most {}, {{top_value}}.", pm.id)
            } else {
                format!("{} {} highest for {{top_part}}, at {{top_value}}.", sentence(&pm.id), verb(&pm.id))
            });
        }
    }
    if let Some(sel) = trend.filter(|s| s.per.grain == Some(Grain::Month) && s.split.is_none() && menu.measures[s.measure].additive) {
        let tm = &menu.measures[sel.measure];
        let tspan = span_of(menu, tm.source, period);
        let d = date_of(menu, tm.source);
        ctes.push(format!(
            "mo AS (SELECT date_trunc('month', {d}) AS month, {} AS v FROM {}{} GROUP BY 1)",
            tm.expr,
            menu.from(tm.source, &[]),
            where_sql(&cond(tspan.cur.as_ref(), &d))
        ));
        cols.push("(SELECT strftime(month, '%B %Y') FROM mo ORDER BY v DESC NULLS LAST LIMIT 1) AS best_month".into());
        body.push(format!("{{best_month}} was the strongest month for {}.", tm.id));
    }
    if span.cur.is_none() && span.label.is_empty() {
        headline = format!("{name} is {{value}}.");
    }
    let sql = format!("WITH {} SELECT {} FROM k", ctes.join(", "), cols.join(", "));
    let mut w = base_widget(0, WidgetKind::Hero, name, sql, menu, m);
    w.headline = Some(headline);
    w.body = (!body.is_empty()).then(|| body.join(" "));
    w.size = WidgetSize::Full;
    w
}

// ------------------------------------------------------------ charts

/// A CTE named `name` with the top `n` labels of `g` by the measure.
fn top_cte(name: &str, g: &Group, m: &Measure, from: &str, conds: &[String], n: usize) -> String {
    format!(
        "{name} AS (SELECT {} AS k FROM {from}{} GROUP BY 1 ORDER BY {} DESC NULLS LAST LIMIT {n})",
        g.label,
        where_sql(conds),
        m.expr
    )
}

fn bucket(g: &Group, cte: &str) -> String {
    format!("CASE WHEN {l} IN (SELECT k FROM {cte}) THEN {l} ELSE 'Other' END", l = g.label)
}

/// How a grouping is cut down to a readable number of labels: kept whole,
/// folded into the top `n` and "Other", or filtered to the top `n`.
fn limit_group(g: &Group, m: &Measure, n: usize, from: &str, conds: &[String], cte: &str, ctes: &mut Vec<String>, filters: &mut Vec<String>) -> String {
    if g.grain.is_some() || g.distinct <= n as u64 {
        return g.label.clone();
    }
    ctes.push(top_cte(cte, g, m, from, conds, n));
    if m.additive {
        bucket(g, cte)
    } else {
        filters.push(format!("{} IN (SELECT k FROM {cte})", g.label));
        g.label.clone()
    }
}

fn with(ctes: &[String]) -> String {
    if ctes.is_empty() { String::new() } else { format!("WITH {} ", ctes.join(", ")) }
}

/// Labels for comparing two years side by side: months and quarters lose their year.
fn cyclic(menu: &Menu, source: usize, g: &Group) -> Option<(String, String)> {
    let d = date_of(menu, source);
    match g.grain {
        Some(Grain::Month) => Some((format!("strftime({d}, '%b')"), format!("month({d})"))),
        Some(Grain::Quarter) => Some((format!("'Q' || CAST(quarter({d}) AS VARCHAR)"), format!("quarter({d})"))),
        Some(Grain::Weekday | Grain::Hour) => Some((g.label.clone(), g.order.clone())),
        Some(_) => None,
        None => Some((g.label.clone(), g.order.clone())),
    }
}

fn chart_title(m: &Measure, sel: &Sel, compare: Option<&Span>, target: bool) -> String {
    let what = match sel.kind {
        Kind::Donut => format!("Share of {}", m.id),
        _ => sentence(&m.id),
    };
    let against = if target { " against target" } else { "" };
    let by = match &sel.split {
        Some(s) => format!("{} and {}", sel.per.id, s.id),
        None => sel.per.id.clone(),
    };
    let mut title = format!("{what}{against} by {by}");
    if let Some(span) = compare {
        if let (Some(c), Some(p)) = (&span.cur, &span.prev) {
            title.push_str(&format!(", {} against {}", c.label, p.label));
        }
    }
    title
}

pub fn chart(menu: &Menu, sel: &Sel, period: Period) -> Widget {
    let m = &menu.measures[sel.measure];
    let span = span_of(menu, m.source, period);
    let d = date_of(menu, m.source);
    let groups: Vec<&Group> = std::iter::once(&sel.per).chain(sel.split.as_ref()).collect();
    let from = menu.from(m.source, &groups);
    let base = cond(span.cur.as_ref(), &d);
    let x = slug(&sel.per.id);
    let mut y = slug(&m.id);
    if y == x || y == "target" {
        y = format!("{y}_value");
    }
    let (qx, qy) = (quote_ident(&x), quote_ident(&y));
    let time = sel.per.grain.is_some();
    let mut kind = sel.kind;
    let mut w = base_widget(0, kind.widget(), String::new(), String::new(), menu, m);
    w.x = Some(x.clone());
    w.y = vec![y.clone()];
    w.subtitle = (!span.label.is_empty()).then(|| span.label.clone());
    if time && matches!(kind, Kind::Line | Kind::Area | Kind::Bar | Kind::StackedBar) {
        w.highlight = Highlight::Last;
    }

    // Two years side by side.
    let both = span.both && sel.split.is_none() && kind != Kind::Donut && kind != Kind::Heatmap;
    if let (true, Some(c), Some(p), Some((label, order))) = (both, &span.cur, &span.prev, cyclic(menu, m.source, &sel.per)) {
        let (pc, cc) = (p.label.clone(), c.label.clone());
        let order_by = if time {
            "min(o)".to_string()
        } else {
            format!("{} DESC NULLS LAST LIMIT {}", quote_ident(&cc), if kind == Kind::Table { TABLE_ROWS } else { TOP_BAR })
        };
        w.sql = format!(
            "WITH g AS (SELECT {label} AS k, min({order}) AS o, CASE WHEN {} THEN 'cur' ELSE 'prev' END AS p, {} AS v FROM {from} WHERE ({}) OR ({}) GROUP BY 1, 3) \
             SELECT k AS {qx}, max(v) FILTER (WHERE p = 'prev') AS {}, max(v) FILTER (WHERE p = 'cur') AS {} FROM g GROUP BY 1 ORDER BY {order_by}",
            c.sql(&d), m.expr, c.sql(&d), p.sql(&d), quote_ident(&pc), quote_ident(&cc)
        );
        w.y = vec![pc, cc];
        if kind == Kind::Hbar || kind == Kind::Breakdown {
            kind = Kind::Bar;
        }
        if kind == Kind::Area {
            kind = Kind::Line;
        }
        w.kind = kind.widget();
        w.highlight = Highlight::None;
        w.title = chart_title(m, &Sel { kind, ..sel.clone() }, Some(&span), false);
        return w;
    }

    // Against target.
    let target = if sel.split.is_none() && matches!(kind, Kind::Line | Kind::Area | Kind::Bar | Kind::Breakdown) {
        target_dim(m, &sel.per)
    } else {
        None
    };
    if let (Some(dim), Some(t)) = (target, &m.target) {
        let plan = &menu.sources[t.source];
        if let Some(axis) = &plan.date {
            let pd = axis.expr("pl");
            let plabel = match sel.per.grain {
                Some(g) => grain_sql(&pd, g).0,
                None => text_label(&format!("pl.{}", quote_ident(dim))),
            };
            let order = if time { "a.k".to_string() } else { "a.v DESC NULLS LAST".to_string() };
            w.sql = format!(
                "WITH a AS (SELECT {} AS k, {} AS v FROM {from}{} GROUP BY 1), \
                 g AS (SELECT {plabel} AS k, sum(pl.{}) AS v FROM {} AS pl{} GROUP BY 1) \
                 SELECT a.k AS {qx}, a.v AS {qy}, g.v AS target FROM a LEFT JOIN g ON a.k = g.k ORDER BY {order}",
                sel.per.label,
                m.expr,
                where_sql(&base),
                quote_ident(&t.column),
                plan.from,
                where_sql(&cond(span.cur.as_ref(), &pd)),
            );
            w.target = Some("target".into());
            w.title = chart_title(m, sel, None, true);
            return w;
        }
    }

    let mut ctes = Vec::new();
    let mut filters = base.clone();
    match (&sel.split, kind) {
        (Some(split), _) if kind != Kind::Table => {
            // Long format: one row per (per, split).
            let (n_per, n_split) = if kind == Kind::Heatmap { (TOP_HEAT, TOP_HEAT) } else { (TOP_BAR, TOP_SERIES) };
            let xl = limit_group(&sel.per, m, n_per, &from, &base, "top_x", &mut ctes, &mut filters);
            let sl = limit_group(split, m, n_split, &from, &base, "top_s", &mut ctes, &mut filters);
            let s = slug(&split.id);
            let s = if s == x || s == y { format!("{s}_group") } else { s };
            let order = if kind == Kind::Heatmap {
                format!("min({}), min({})", split.order, sel.per.order)
            } else {
                format!("min({}), 2", sel.per.order)
            };
            w.sql = format!(
                "{}SELECT {xl} AS {qx}, {sl} AS {}, {} AS {qy} FROM {from}{} GROUP BY 1, 2 ORDER BY {order}",
                with(&ctes),
                quote_ident(&s),
                m.expr,
                where_sql(&filters)
            );
            w.series = Some(s);
            if kind == Kind::Bar && !time {
                w.highlight = Highlight::None;
            }
        }
        (split, Kind::Table) => {
            let mut cols = vec![format!("{} AS {qx}", sel.per.label)];
            let mut order = Vec::new();
            if let Some(s) = split {
                let sname = slug(&s.id);
                cols.push(format!("{} AS {}", s.label, quote_ident(&sname)));
            }
            cols.push(format!("{} AS {qy}", m.expr));
            if time {
                order.push(format!("min({})", sel.per.order));
            }
            order.push(format!("{qy} DESC NULLS LAST"));
            let group_by = if split.is_some() { "1, 2" } else { "1" };
            w.sql = format!(
                "SELECT {} FROM {from}{} GROUP BY {group_by} ORDER BY {} LIMIT {TABLE_ROWS}",
                cols.join(", "),
                where_sql(&base),
                order.join(", ")
            );
            w.size = WidgetSize::Full;
        }
        _ if time => {
            w.sql = format!(
                "SELECT {} AS {qx}, {} AS {qy} FROM {from}{} GROUP BY 1 ORDER BY min({})",
                sel.per.label, m.expr, where_sql(&base), sel.per.order
            );
        }
        _ => {
            let n = match kind {
                Kind::Donut => TOP_DONUT,
                Kind::Hbar | Kind::Breakdown => TOP_HBAR,
                _ => TOP_BAR,
            };
            if m.additive && sel.per.distinct > n as u64 {
                ctes.push(top_cte("top_x", &sel.per, m, &from, &base, n));
                w.sql = format!(
                    "{}SELECT * FROM (SELECT {} AS {qx}, {} AS {qy} FROM {from}{} GROUP BY 1) ORDER BY ({qx} = 'Other'), {qy} DESC NULLS LAST",
                    with(&ctes),
                    bucket(&sel.per, "top_x"),
                    m.expr,
                    where_sql(&base)
                );
            } else {
                w.sql = format!(
                    "SELECT {} AS {qx}, {} AS {qy} FROM {from}{} GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT {n}",
                    sel.per.label, m.expr, where_sql(&base)
                );
            }
        }
    }
    w.kind = kind.widget();
    w.title = chart_title(m, sel, None, false);
    w
}

// ------------------------------------------------------------ the dashboard

fn list(items: &[String]) -> String {
    match items.len() {
        0 => String::new(),
        1 => items[0].clone(),
        n => format!("{} and {}", items[..n - 1].join(", "), items[n - 1]),
    }
}

pub fn dashboard(menu: &Menu, r: &Resolved) -> DashboardSpec {
    let mut widgets = Vec::new();
    let first_part = r.charts.iter().find(|c| c.per.grain.is_none());
    if let Some(&first) = r.kpis.first() {
        widgets.push(hero(menu, first, r.period, first_part, r.trend.as_ref()));
    }
    for &k in &r.kpis {
        widgets.push(kpi(menu, k, r.period));
    }
    if let Some(t) = &r.trend {
        let mut w = chart(menu, t, r.period);
        w.size = WidgetSize::Full;
        widgets.push(w);
    }
    let mut charts: Vec<Widget> = r.charts.iter().map(|c| chart(menu, c, r.period)).collect();
    // Two md charts per row; a chart left alone fills its row.
    let mut pending: Option<usize> = None;
    for i in 0..charts.len() {
        if charts[i].size == WidgetSize::Full {
            if let Some(p) = pending.take() {
                charts[p].size = WidgetSize::Full;
            }
            continue;
        }
        charts[i].size = WidgetSize::Md;
        pending = if pending.is_some() { None } else { Some(i) };
    }
    if let Some(p) = pending {
        charts[p].size = WidgetSize::Full;
    }
    widgets.extend(charts);
    for (i, w) in widgets.iter_mut().enumerate() {
        w.id = format!("w{}", i + 1);
    }

    let period_label = r
        .kpis
        .first()
        .map(|&k| span_of(menu, menu.measures[k].source, r.period).label)
        .filter(|l| !l.is_empty());
    let kpi_names: Vec<String> = r.kpis.iter().map(|&k| menu.measures[k].id.clone()).collect();
    let chart_names: Vec<String> = r
        .trend
        .iter()
        .chain(&r.charts)
        .map(|c| {
            let by = match &c.split {
                Some(s) => format!("{} and {}", c.per.id, s.id),
                None => c.per.id.clone(),
            };
            format!("{} by {by}", menu.measures[c.measure].id)
        })
        .collect();
    let mut summary = sentence(&list(&kpi_names));
    if let Some(p) = &period_label {
        summary.push_str(&format!(" for {p}"));
    }
    summary.push('.');
    if !chart_names.is_empty() {
        summary.push_str(&format!(" Charts show {}.", list(&chart_names)));
    }
    let title = if r.title.trim().len() < 3 || r.title.eq_ignore_ascii_case("dashboard") {
        sentence(&kpi_names.first().cloned().unwrap_or_else(|| "Your data".into()))
    } else {
        r.title.clone()
    };
    DashboardSpec {
        title,
        summary,
        widgets,
        followups: r.followups.clone(),
        plan: serde_json::to_value(&r.plan).ok(),
    }
}
