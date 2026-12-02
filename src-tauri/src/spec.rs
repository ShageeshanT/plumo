//! The dashboard the AI writes: a title, a summary and a list of widgets,
//! each with one SQL query. The app checks it, runs the queries and draws it.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::engine::QueryResult;

pub const MAX_WIDGETS: usize = 12;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DashboardSpec {
    pub title: String,
    pub summary: String,
    #[serde(default)]
    pub theme: Theme,
    pub widgets: Vec<Widget>,
    #[serde(default)]
    pub followups: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Widget {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: WidgetKind,
    pub title: String,
    pub subtitle: Option<String>,
    pub sql: String,
    pub x: Option<String>,
    #[serde(default)]
    pub y: Vec<String>,
    pub series: Option<String>,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub compare: Option<String>,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub highlight: Highlight,
    #[serde(default)]
    pub headline: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    pub format: ValueFormat,
    pub currency: Option<String>,
    pub size: WidgetSize,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    #[default]
    Paper,
    Lime,
    Midnight,
}

#[derive(Debug, Default, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Highlight {
    #[default]
    None,
    Last,
    Max,
    Min,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WidgetKind {
    Kpi,
    Hero,
    Line,
    Area,
    Bar,
    Hbar,
    StackedBar,
    Breakdown,
    #[serde(alias = "pie")]
    Donut,
    List,
    Scatter,
    Table,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ValueFormat {
    Auto,
    Integer,
    Decimal,
    Percent,
    Currency,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum WidgetSize {
    Sm,
    Md,
    Lg,
    Full,
}

fn nullable_string(description: &str) -> Value {
    json!({ "anyOf": [{ "type": "string" }, { "type": "null" }], "description": description })
}

/// The JSON Schema both providers are held to. Every property is required and
/// optional ones are nullable, which is what strict structured outputs need.
pub fn json_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["title", "summary", "theme", "widgets", "followups"],
        "properties": {
            "followups": { "type": "array", "items": { "type": "string" } },
            "title": { "type": "string", "description": "Short, specific dashboard title." },
            "summary": {
                "type": "string",
                "description": "One or two plain sentences on what it shows, without numbers."
            },
            "theme": {
                "type": "string",
                "enum": ["paper", "lime", "midnight"],
                "description": "Window theme: paper for analysis, lime for money, midnight for live or dark."
            },
            "widgets": {
                "type": "array",
                "minItems": 4,
                "maxItems": MAX_WIDGETS,
                "description": "4 to 12 widgets, with at most one featured hero insight.",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": [
                        "id", "type", "title", "subtitle", "sql", "x", "y", "series",
                        "detail", "compare", "target", "highlight", "headline", "body",
                        "format", "currency", "size"
                    ],
                    "properties": {
                        "id": { "type": "string", "description": "w1, w2, …" },
                        "type": {
                            "type": "string",
                            "enum": [
                                "kpi", "hero", "line", "area", "bar", "stacked_bar", "hbar",
                                "breakdown", "donut", "list", "scatter", "table"
                            ],
                            "description": "Widget kind, defining the query shape and visualization."
                        },
                        "title": { "type": "string", "description": "Widget title." },
                        "subtitle": nullable_string("Optional one-line context, e.g. the period covered."),
                        "sql": { "type": "string", "description": "One DuckDB SELECT." },
                        "x": nullable_string("Label, category or time output column; numeric for scatter."),
                        "y": {
                            "type": "array",
                            "items": { "type": "string" },
                            "description": "Numeric value columns; kpi and hero use y[0] as the big number."
                        },
                        "series": nullable_string("Long-format column that splits values into series."),
                        "detail": nullable_string("List secondary text column under each label."),
                        "compare": nullable_string("Kpi or hero baseline value column for a delta pill."),
                        "target": nullable_string("Kpi, breakdown, bar or line target or goal value column."),
                        "highlight": {
                            "type": "string",
                            "enum": ["none", "last", "max", "min"],
                            "description": "Mark to accent on bar, line, area, hbar or breakdown."
                        },
                        "headline": nullable_string("Hero sentence template with {column} placeholders."),
                        "body": nullable_string("Hero supporting template with {column} placeholders."),
                        "format": {
                            "type": "string",
                            "enum": ["auto", "integer", "decimal", "percent", "currency"],
                            "description": "Value and hero placeholder number format."
                        },
                        "currency": nullable_string("ISO code when format is currency, else null."),
                        "size": {
                            "type": "string",
                            "enum": ["sm", "md", "lg", "full"],
                            "description": "Widget size: sm, md, lg or full."
                        }
                    }
                }
            }
        }
    })
}

/// Parses a model's answer. Tolerates a ```json fence around it.
pub fn parse(text: &str) -> Result<DashboardSpec, String> {
    let trimmed = text.trim();
    let body = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(|rest| rest.trim_end().trim_end_matches("```").trim())
        .unwrap_or(trimmed);
    let start = body.find('{').ok_or("the answer had no JSON object")?;
    let end = body.rfind('}').ok_or("the answer had no JSON object")?;
    serde_json::from_str::<DashboardSpec>(&body[start..=end])
        .map_err(|e| format!("the JSON didn't match the dashboard format: {e}"))
}

/// Fixes what can be fixed without asking again: blank titles, duplicate or
/// missing ids, too many widgets and extra heroes.
pub fn normalize(spec: &mut DashboardSpec) {
    spec.title = spec.title.trim().to_string();
    if spec.title.is_empty() {
        spec.title = "Dashboard".into();
    }
    spec.summary = spec.summary.trim().to_string();
    spec.widgets.truncate(MAX_WIDGETS);
    let mut seen = std::collections::HashSet::new();
    let mut has_hero = false;
    for (i, widget) in spec.widgets.iter_mut().enumerate() {
        if widget.kind == WidgetKind::Hero {
            if has_hero {
                widget.kind = WidgetKind::Kpi;
            }
            has_hero = true;
        }
        widget.id = widget.id.trim().to_string();
        if widget.id.is_empty() || !seen.insert(widget.id.clone()) {
            widget.id = format!("w{}", i + 1);
            while !seen.insert(widget.id.clone()) {
                widget.id.push('b');
            }
        }
        widget.title = widget.title.trim().to_string();
        if widget.title.is_empty() {
            widget.title = format!("Widget {}", i + 1);
        }
        widget.y.retain(|c| !c.trim().is_empty());
        if widget.x.as_deref().is_some_and(|x| x.trim().is_empty()) {
            widget.x = None;
        }
        if widget.series.as_deref().is_some_and(|s| s.trim().is_empty()) {
            widget.series = None;
        }
    }
}

/// Finds an output column by name, ignoring case if there's no exact match.
fn find_column(result: &QueryResult, name: &str) -> Option<usize> {
    result
        .columns
        .iter()
        .position(|c| c == name)
        .or_else(|| result.columns.iter().position(|c| c.eq_ignore_ascii_case(name)))
}

/// Validates hero placeholders and preserves the result's spelling in them.
fn check_template(template: &mut String, result: &QueryResult) -> Result<(), String> {
    let mut remaining = template.as_str();
    let mut rewritten = String::with_capacity(template.len());
    while let Some((prefix, rest)) = remaining.split_once('{') {
        let Some((name, suffix)) = rest.split_once('}') else {
            break;
        };
        let i = find_column(result, name).ok_or_else(|| {
            format!(
                "hero placeholder {{{name}}} isn't in the query's output (it returns: {})",
                result.columns.join(", ")
            )
        })?;
        rewritten.push_str(prefix);
        rewritten.push('{');
        rewritten.push_str(&result.columns[i]);
        rewritten.push('}');
        remaining = suffix;
    }
    rewritten.push_str(remaining);
    *template = rewritten;
    Ok(())
}

/// Checks a widget against its query's result, and points its column names
/// at the result's exact spelling. Returns why it can't be drawn, if it can't.
pub fn check_result(widget: &mut Widget, result: &QueryResult) -> Result<(), String> {
    let fix = |name: &mut String| -> Result<usize, String> {
        let i = find_column(result, name).ok_or_else(|| {
            format!(
                "column \"{name}\" isn't in the query's output (it returns: {})",
                result.columns.join(", ")
            )
        })?;
        *name = result.columns[i].clone();
        Ok(i)
    };

    match widget.kind {
        WidgetKind::Table => {
            if result.columns.is_empty() {
                return Err("the query returned no columns".into());
            }
        }
        WidgetKind::Kpi => {
            if result.rows.is_empty() {
                return Err("the KPI query returned no rows".into());
            }
            if widget.y.is_empty() {
                widget.y.push(
                    result.columns.first().cloned().ok_or("the query returned no columns")?,
                );
            }
        }
        WidgetKind::Hero => {
            if result.rows.is_empty() {
                return Err("the hero query returned no rows".into());
            }
            let headline = widget.headline.as_mut()
                .filter(|h| !h.trim().is_empty())
                .ok_or("a hero needs a non-empty headline")?;
            check_template(headline, result)?;
            if let Some(body) = widget.body.as_mut() {
                check_template(body, result)?;
            }
        }
        _ => {
            if widget.x.is_none() {
                return Err("a chart or list needs an x column".into());
            }
            if widget.y.is_empty() {
                return Err("a chart needs at least one y column".into());
            }
        }
    }

    if matches!(widget.kind, WidgetKind::Donut | WidgetKind::Breakdown) && result.rows.len() < 2 {
        return Err("donut and breakdown need at least two rows".into());
    }

    for name in [&mut widget.x, &mut widget.series, &mut widget.detail]
        .into_iter().flatten()
    {
        fix(name)?;
    }
    for (index, y) in widget.y.iter_mut().enumerate() {
        let i = fix(y)?;
        let kind = result.types.get(i).map(String::as_str).unwrap_or("other");
        let text_kpi = widget.kind == WidgetKind::Kpi && index == 0 && matches!(kind, "text" | "date");
        if kind != "number" && !text_kpi {
            return Err(format!(
                "y column \"{y}\" must be numeric but is {kind}; cast or aggregate it in SQL"
            ));
        }
    }
    for (field, name) in [("compare", &mut widget.compare), ("target", &mut widget.target)] {
        if let Some(name) = name {
            let i = fix(name)?;
            if result.types.get(i).map(String::as_str) != Some("number") {
                return Err(format!("{field} column \"{name}\" must be numeric"));
            }
        }
    }
    if widget.kind == WidgetKind::Scatter {
        let x = widget.x.as_deref().unwrap_or_default();
        let i = find_column(result, x).unwrap_or(0);
        if result.types.get(i).map(String::as_str) != Some("number") {
            return Err("a scatter chart needs a numeric x column".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn widget(kind: WidgetKind, x: Option<&str>, y: &[&str]) -> Widget {
        Widget {
            id: "w1".into(),
            kind,
            title: "T".into(),
            subtitle: None,
            sql: "SELECT 1".into(),
            x: x.map(String::from),
            y: y.iter().map(|s| s.to_string()).collect(),
            series: None,
            detail: None,
            compare: None,
            target: None,
            highlight: Highlight::None,
            headline: None,
            body: None,
            format: ValueFormat::Auto,
            currency: None,
            size: WidgetSize::Md,
        }
    }

    fn result(columns: &[&str], types: &[&str]) -> QueryResult {
        QueryResult {
            columns: columns.iter().map(|s| s.to_string()).collect(),
            types: types.iter().map(|s| s.to_string()).collect(),
            rows: vec![vec![json!("a"), json!(1)]],
            truncated: false,
        }
    }

    #[test]
    fn parses_fenced_json() {
        let text = "```json\n{\"title\":\"T\",\"summary\":\"S\",\"widgets\":[]}\n```";
        assert_eq!(parse(text).unwrap().title, "T");
    }

    #[test]
    fn v1_defaults_and_pie_alias() {
        let mut value = serde_json::to_value(widget(WidgetKind::Donut, Some("label"), &["value"])).unwrap();
        let fields = value.as_object_mut().unwrap();
        fields.insert("type".into(), json!("pie"));
        for field in ["detail", "compare", "target", "highlight", "headline", "body"] {
            fields.remove(field);
        }
        let spec = parse(&json!({
            "title": "Old dashboard", "summary": "Saved in v1", "widgets": [value]
        }).to_string()).unwrap();
        assert_eq!(spec.theme, Theme::Paper);
        assert!(spec.followups.is_empty());
        let w = &spec.widgets[0];
        assert_eq!(w.kind, WidgetKind::Donut);
        assert_eq!(w.highlight, Highlight::None);
        assert_eq!(
            (&w.detail, &w.compare, &w.target, &w.headline, &w.body),
            (&None, &None, &None, &None, &None)
        );
        assert_eq!(serde_json::to_value(w).unwrap()["type"], "donut");
    }

    #[test]
    fn hero_templates_validate_and_rewrite_column_names() {
        let r = result(&["Revenue", "Direction", "Region"], &["number", "text", "text"]);
        let mut w = widget(WidgetKind::Hero, None, &["revenue"]);
        w.headline = Some("Revenue is {direction}: {revenue}".into());
        w.body = Some("{region} leads. {REGION} again.".into());
        check_result(&mut w, &r).unwrap();
        assert_eq!(w.headline.as_deref(), Some("Revenue is {Direction}: {Revenue}"));
        assert_eq!(w.body.as_deref(), Some("{Region} leads. {Region} again."));

        for field in ["headline", "body"] {
            let mut bad = w.clone();
            if field == "headline" {
                bad.headline = Some("{missing}".into());
            } else {
                bad.body = Some("{missing}".into());
            }
            assert!(check_result(&mut bad, &r).unwrap_err().contains("{missing}"));
        }
        for headline in [None, Some("".into()), Some(" \n ".into())] {
            w.headline = headline;
            assert!(check_result(&mut w, &r).unwrap_err().contains("non-empty headline"));
        }

        w.headline = Some("A plain insight".into());
        w.body = None;
        w.y.clear();
        check_result(&mut w, &r).unwrap();
        let mut empty = r.clone();
        empty.rows.clear();
        assert!(check_result(&mut w, &empty).unwrap_err().contains("no rows"));
    }

    #[test]
    fn all_column_references_are_checked_even_on_tables() {
        let r = result(&["Label", "Value"], &["text", "number"]);
        let mut w = widget(WidgetKind::Table, Some("label"), &["value"]);
        w.series = Some("label".into());
        w.detail = Some("label".into());
        w.compare = Some("value".into());
        w.target = Some("value".into());
        check_result(&mut w, &r).unwrap();
        assert_eq!(w.x.as_deref(), Some("Label"));
        assert_eq!(w.series.as_deref(), Some("Label"));
        assert_eq!(w.detail.as_deref(), Some("Label"));
        assert_eq!(w.compare.as_deref(), Some("Value"));
        assert_eq!(w.target.as_deref(), Some("Value"));
        for field in ["x", "y", "series", "detail", "compare", "target"] {
            let mut bad = w.clone();
            match field {
                "x" => bad.x = Some("missing".into()),
                "y" => bad.y = vec!["missing".into()],
                "series" => bad.series = Some("missing".into()),
                "detail" => bad.detail = Some("missing".into()),
                "compare" => bad.compare = Some("missing".into()),
                "target" => bad.target = Some("missing".into()),
                _ => unreachable!(),
            }
            assert!(check_result(&mut bad, &r).unwrap_err()
                .contains("isn't in the query's output"));
        }
    }

    #[test]
    fn compare_and_target_must_be_numeric_even_for_text_kpis() {
        let r = result(&["Label", "Value"], &["text", "number"]);
        for field in ["compare", "target"] {
            let mut w = widget(WidgetKind::Kpi, None, &["label"]);
            if field == "compare" {
                w.compare = Some("value".into());
            } else {
                w.target = Some("value".into());
            }
            check_result(&mut w, &r).unwrap();
            if field == "compare" {
                assert_eq!(w.compare.as_deref(), Some("Value"));
                w.compare = Some("label".into());
            } else {
                assert_eq!(w.target.as_deref(), Some("Value"));
                w.target = Some("label".into());
            }
            let error = check_result(&mut w, &r).unwrap_err();
            assert!(error.contains(field) && error.contains("numeric"));
        }
    }

    #[test]
    fn only_first_kpi_value_may_be_text_or_date() {
        for kind in ["text", "date", "bool", "time", "other"] {
            let r = result(&["Value"], &[kind]);
            let mut w = widget(WidgetKind::Kpi, None, &["Value"]);
            assert_eq!(check_result(&mut w, &r).is_ok(), matches!(kind, "text" | "date"));
        }
        let r = result(&["Value", "Label"], &["number", "text"]);
        let mut w = widget(WidgetKind::Kpi, None, &["Value", "Label"]);
        assert!(check_result(&mut w, &r).is_err());
    }

    #[test]
    fn required_rows_and_axes() {
        let r = result(&["Label", "Value"], &["text", "number"]);
        for kind in [WidgetKind::Donut, WidgetKind::Breakdown] {
            let mut w = widget(kind, Some("Label"), &["Value"]);
            assert!(check_result(&mut w, &r).unwrap_err().contains("two rows"));
            let mut two = r.clone();
            two.rows.push(two.rows[0].clone());
            check_result(&mut w, &two).unwrap();
        }
        for kind in [
            WidgetKind::Line,
            WidgetKind::Area,
            WidgetKind::Bar,
            WidgetKind::StackedBar,
            WidgetKind::Hbar,
            WidgetKind::Scatter,
            WidgetKind::Donut,
            WidgetKind::Breakdown,
            WidgetKind::List,
        ] {
            let mut w = widget(kind, None, &["Value"]);
            assert!(check_result(&mut w, &r).unwrap_err().contains("x column"));
        }
        let mut scatter = widget(WidgetKind::Scatter, Some("Label"), &["Value"]);
        assert!(check_result(&mut scatter, &r).unwrap_err().contains("numeric x"));
        scatter.x = Some("Value".into());
        check_result(&mut scatter, &r).unwrap();
        let mut empty = r;
        empty.rows.clear();
        assert!(check_result(&mut widget(WidgetKind::Kpi, None, &["Value"]), &empty).is_err());
    }

    #[test]
    fn extra_heroes_become_kpis() {
        let mut spec = DashboardSpec {
            title: "T".into(),
            summary: "S".into(),
            theme: Theme::Paper,
            followups: vec![],
            widgets: vec![
                widget(WidgetKind::Hero, None, &["value"]),
                widget(WidgetKind::Hero, None, &["value"]),
            ],
        };
        normalize(&mut spec);
        assert_eq!(spec.widgets[0].kind, WidgetKind::Hero);
        assert_eq!(spec.widgets[1].kind, WidgetKind::Kpi);
    }

    #[test]
    fn fixes_column_case_and_rejects_text_values() {
        let r = result(&["Region", "Total"], &["text", "number"]);
        let mut w = widget(WidgetKind::Bar, Some("region"), &["total"]);
        check_result(&mut w, &r).unwrap();
        assert_eq!(w.x.as_deref(), Some("Region"));
        assert_eq!(w.y, vec!["Total"]);

        let mut bad = widget(WidgetKind::Bar, Some("Total"), &["Region"]);
        assert!(check_result(&mut bad, &r).unwrap_err().contains("numeric"));

        let mut missing = widget(WidgetKind::Line, Some("month"), &["Total"]);
        assert!(check_result(&mut missing, &r).unwrap_err().contains("isn't in the query's output"));
    }

    #[test]
    fn normalizes_ids() {
        let mut spec = DashboardSpec {
            title: " ".into(),
            summary: "s".into(),
            theme: Theme::Paper,
            followups: vec![],
            widgets: vec![widget(WidgetKind::Kpi, None, &["a"]), widget(WidgetKind::Kpi, None, &["a"])],
        };
        normalize(&mut spec);
        assert_eq!(spec.title, "Dashboard");
        assert_ne!(spec.widgets[0].id, spec.widgets[1].id);
    }

    #[test]
    fn schema_is_strict() {
        let schema = json_schema();
        assert_eq!(
            schema["required"].as_array().unwrap().len(),
            schema["properties"].as_object().unwrap().len()
        );
        assert_eq!(schema["additionalProperties"], json!(false));
        assert!(schema["required"].as_array().unwrap().contains(&json!("followups")));
        assert_eq!(schema["properties"]["followups"]["type"], "array");
        assert_eq!(schema["properties"]["followups"]["items"]["type"], "string");
        let item = &schema["properties"]["widgets"]["items"];
        let required = item["required"].as_array().unwrap().len();
        let properties = item["properties"].as_object().unwrap().len();
        assert_eq!(required, properties);
        assert_eq!(item["additionalProperties"], json!(false));
    }
}
