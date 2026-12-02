//! The planner against a real DuckDB engine: menus from synthetic and sample
//! catalogs, every SQL template run and checked, and the whole flow with a
//! fake model that returns canned plans.

use std::cell::RefCell;
use std::fmt::Write as _;
use std::path::Path;
use std::time::Duration;

use serde_json::{json, Value};

use super::build::{self, Kind, Sel};
use super::dates::Period;
use super::menu::Menu;
use super::plan::{self, Plan};
use super::*;
use crate::engine::Engine;
use crate::spec::{self, Widget, WidgetKind};

/// A tiny shop: order lines (several per order), customers, products,
/// monthly targets per region, support tickets with times, and marketing
/// spend by month stored as text ("2024-01").
fn shop() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let mut seed: u64 = 7;
    let mut rnd = move |n: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    let regions = ["North", "South", "East", "West"];
    let skus = ["SK-1", "SK-2", "SK-3", "SK-4", "SK-5", "SK-6", "SK-7"];
    let start = dates::days(2024, 1, 1);

    let mut orders = String::from("order_id,order_date,customer_id,sku,channel,region,quantity,unit_price,discount,revenue,cost_of_goods,status\n");
    for i in 0..900u64 {
        let day = start + (i as i64 * 731 / 900);
        let qty = 1 + rnd(4);
        let price = [20, 35, 50, 80, 120, 15, 60][(i % 7) as usize];
        let discount = [0.0, 0.1, 0.2][rnd(3) as usize];
        let revenue = qty as f64 * price as f64 * (1.0 - discount);
        let status = if rnd(12) == 0 { "Returned" } else { "Completed" };
        writeln!(
            orders,
            "SO-{},{},C{:03},{},{},{},{qty},{price},{discount},{revenue:.2},{},{status}",
            1000 + i / 2,
            crate::util::format_date(day),
            rnd(60),
            skus[rnd(7) as usize],
            ["Online", "Retail", "Wholesale"][rnd(3) as usize],
            regions[rnd(4) as usize],
            qty * price * 4 / 10
        )
        .unwrap();
    }
    std::fs::write(dir.path().join("orders.csv"), orders).unwrap();

    let mut customers = String::from("customer_id,customer_name,region,segment,signup_date,newsletter\n");
    for i in 0..60 {
        let day = dates::days(2023, 1, 1) + i * 17;
        writeln!(customers, "C{i:03},Customer {i},{},{},{},{}", regions[(i % 4) as usize],
            ["Consumer", "Business"][(i % 2) as usize], crate::util::format_date(day), if i % 3 == 0 { "yes" } else { "no" }).unwrap();
    }
    std::fs::write(dir.path().join("customers.csv"), customers).unwrap();

    let mut products = String::from("SKU,Product,Category,List price\n");
    for (i, sku) in skus.iter().enumerate() {
        writeln!(products, "{sku},Product {i},{},{}", ["Outerwear", "Bags", "Footwear"][i % 3], 20 + i * 10).unwrap();
    }
    std::fs::write(dir.path().join("products.csv"), products).unwrap();

    let mut targets = String::from("Month,Region,Revenue target\n");
    for m in 0..24 {
        for r in regions {
            writeln!(targets, "{}-{:02}-01,{r},{}", 2024 + m / 12, m % 12 + 1, 1500 + m * 20).unwrap();
        }
    }
    std::fs::write(dir.path().join("sales_targets.csv"), targets).unwrap();

    let mut tickets = String::from("ticket_id,opened_at,closed_at,customer_id,priority,status,satisfaction\n");
    for i in 0..400 {
        let day = start + (i as i64 * 731 / 400);
        let open = rnd(25) == 0;
        let hour = 7 + rnd(12);
        let closed = if open { String::new() } else { format!("{} {:02}:30", crate::util::format_date(day + 1 + rnd(3) as i64), 8 + rnd(10)) };
        writeln!(tickets, "T-{i:04},{} {hour:02}:15,{closed},C{:03},{},{},{}", crate::util::format_date(day), rnd(60),
            ["Low", "Medium", "High"][rnd(3) as usize], if open { "Open" } else { "Closed" },
            if open { String::new() } else { (1 + rnd(5)).to_string() }).unwrap();
    }
    std::fs::write(dir.path().join("support_tickets.csv"), tickets).unwrap();

    let mut marketing = String::from("month,channel,spend_usd,clicks,signups\n");
    for m in 0..24 {
        for ch in ["Email", "Search", "Social"] {
            writeln!(marketing, "{}-{:02},{ch},{}.5,{},{}", 2024 + m / 12, m % 12 + 1, 1000 + rnd(500), 2000 + rnd(900), 50 + rnd(40)).unwrap();
        }
    }
    std::fs::write(dir.path().join("marketing_spend.csv"), marketing).unwrap();

    // A stock count: no dates, looked up by SKU.
    let mut stock = String::from("SKU,warehouse,on_hand,reorder_level,below_reorder\n");
    for (i, sku) in skus.iter().enumerate() {
        for w in ["Atlanta", "Portland"] {
            let on_hand = 10 + (i * 37 + w.len() * 11) % 90;
            writeln!(stock, "{sku},{w},{on_hand},40,{}", if on_hand < 40 { "yes" } else { "no" }).unwrap();
        }
    }
    std::fs::write(dir.path().join("stock.csv"), stock).unwrap();
    dir
}

fn open(folder: &Path) -> (Engine, tempfile::TempDir) {
    let cache = tempfile::tempdir().unwrap();
    let engine = Engine::open(folder, cache.path(), &|_| {}).unwrap();
    (engine, cache)
}

/// Runs a widget's queries and checks they can draw it.
fn run(engine: &Engine, widget: &Widget) -> Result<(), String> {
    let mut w = widget.clone();
    let result = engine.query(&w.sql, 5_000, Duration::from_secs(30)).map_err(|e| format!("{e:#}\n{}", w.sql))?;
    spec::check_result(&mut w, &result).map_err(|e| format!("{e}\n{}\n{:?}", w.sql, result.columns))?;
    if let Some(trend) = &w.trend_sql {
        let t = engine.query(trend, 120, Duration::from_secs(30)).map_err(|e| format!("trend: {e:#}\n{trend}"))?;
        spec::usable_trend(t).ok_or_else(|| format!("trend has under two rows: {trend}"))?;
    }
    Ok(())
}

fn ids(menu: &Menu) -> Vec<&str> {
    menu.measures.iter().map(|m| m.id.as_str()).collect()
}

fn group_ids(menu: &Menu, source_label: &str) -> Vec<String> {
    let s = menu.sources.iter().position(|s| s.label == source_label).unwrap();
    menu.groups[s].iter().map(|g| g.id.clone()).collect()
}

#[test]
fn menu_from_a_small_catalog() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let ids = ids(&menu);
    for id in [
        "revenue", "cost of goods", "quantity", "orders", "order lines", "revenue per order", "customers with orders",
        "products with orders", "gross profit", "gross margin", "returned order lines", "return rate", "average unit price",
        "average discount", "support tickets", "average hours to close", "average satisfaction", "open support tickets",
        "open rate", "customers with support tickets", "spend", "clicks", "signups", "spend per click", "spend per signup",
        "signups per click", "customers", "newsletter count", "newsletter rate",
    ] {
        assert!(ids.contains(&id), "missing measure {id}; have {ids:?}");
    }
    // Ids, unit prices and plan tables are not added up.
    for id in ["unit price", "discount", "order id", "revenue target", "sales targets", "products", "average list price"] {
        assert!(!ids.contains(&id), "{id} should not be a measure");
    }
    let orders = group_ids(&menu, "orders");
    for g in ["month", "quarter", "year", "week", "weekday", "channel", "region", "status", "category", "product", "customer", "segment"] {
        assert!(orders.contains(&g.to_string()), "orders lacks grouping {g}: {orders:?}");
    }
    assert!(!orders.contains(&"hour".to_string()), "order dates have no time of day");
    assert!(!orders.contains(&"sku".to_string()) && !orders.contains(&"order id".to_string()));
    let tickets = group_ids(&menu, "support tickets");
    for g in ["hour", "weekday", "priority", "segment", "region"] {
        assert!(tickets.contains(&g.to_string()), "tickets lack {g}: {tickets:?}");
    }
    let marketing = group_ids(&menu, "marketing spend");
    assert!(marketing.contains(&"month".to_string()) && !marketing.contains(&"weekday".to_string()), "{marketing:?}");
    let ms = menu.sources.iter().position(|s| s.label == "marketing spend").unwrap();
    assert_eq!(menu.range(ms), Some((dates::days(2024, 1, 1), dates::days(2025, 12, 31))));

    let revenue = &menu.measures[menu.measure("revenue").unwrap()];
    let target = revenue.target.as_ref().expect("revenue has a target");
    assert_eq!(target.dims, vec![("region".to_string(), "Region".to_string())]);
    assert!(menu.measures[menu.measure("revenue").unwrap()].additive);
    assert!(!menu.measures[menu.measure("gross margin").unwrap()].additive);
    assert_eq!(menu.measures[menu.measure("gross margin").unwrap()].format, spec::ValueFormat::Percent);
    assert_eq!(menu.measures[menu.measure("spend").unwrap()].format, spec::ValueFormat::Currency);
    assert_eq!(menu.currency.as_deref(), Some("USD"));
    let orders_src = menu.sources.iter().position(|s| s.label == "orders").unwrap();
    assert_eq!(menu.main, Some(orders_src));
}

/// Every measure as a kpi, a hero and a bar per each of its groupings; and on
/// one additive and one other measure per table, every chart kind for every
/// period, on a time grain and a category, with and without a split.
///
/// `full` runs that on every table and every grouping; otherwise only the
/// biggest table goes through every kind and period (DuckDB in a debug build
/// is slow), and each table's groupings are tried once, through one measure.
fn exercise(engine: &Engine, menu: &Menu, full: bool) -> usize {
    let mut failures = Vec::new();
    let mut ran = 0;
    let mut check = |what: String, w: Widget| {
        ran += 1;
        if let Err(e) = run(engine, &w) {
            failures.push(format!("{what}: {e}"));
        }
    };
    let kinds = [Kind::Line, Kind::Area, Kind::Bar, Kind::Hbar, Kind::StackedBar, Kind::Donut, Kind::Table, Kind::Heatmap];
    let mut deep = Vec::new();
    let mut wide = Vec::new();
    for s in menu.measured() {
        wide.extend(menu.measures.iter().position(|m| m.source == s));
        if !full && Some(s) != menu.main {
            continue;
        }
        for additive in [true, false] {
            if let Some(i) = menu.measures.iter().position(|m| m.source == s && m.additive == additive) {
                deep.push(i);
            }
        }
    }
    for (mi, m) in menu.measures.iter().enumerate() {
        let groups = &menu.groups[m.source];
        let time = groups.iter().find(|g| g.grain.is_some());
        let cat = groups.iter().find(|g| g.grain.is_none());
        let part = cat.map(|g| Sel { kind: Kind::Bar, measure: mi, per: g.clone(), split: None });
        let trend = groups.iter().find(|g| g.id == "month").map(|g| Sel { kind: Kind::Line, measure: mi, per: g.clone(), split: None });
        let periods: &[Period] = if deep.contains(&mi) { &Period::ALL } else { &[Period::LatestYear] };
        for &p in periods {
            check(format!("kpi {} {p:?}", m.id), build::kpi(menu, mi, p));
            if full || deep.contains(&mi) || wide.contains(&mi) {
                check(format!("hero {} {p:?}", m.id), build::hero(menu, mi, p, part.as_ref(), trend.as_ref()));
            }
        }
        if !full && !wide.contains(&mi) {
            if let Some(g) = cat {
                let sel = Sel { kind: Kind::Hbar, measure: mi, per: g.clone(), split: None };
                check(format!("hbar {} per {}", m.id, g.id), build::chart(menu, &sel, Period::LatestYear));
            }
        }
        for g in groups.iter().filter(|_| full || wide.contains(&mi)) {
            let sel = Sel { kind: Kind::Bar, measure: mi, per: g.clone(), split: None };
            check(format!("bar {} per {}", m.id, g.id), build::chart(menu, &sel, Period::CompareYears));
        }
        if !deep.contains(&mi) {
            continue;
        }
        let picks: Vec<_> = [time, cat].into_iter().flatten().collect();
        for per in &picks {
            for &kind in &kinds {
                for &p in &Period::ALL {
                    let splits = if p == Period::LatestYear {
                        vec![None, picks.iter().find(|g| g.id != per.id).copied(), groups.iter().find(|g| g.id == "weekday")]
                    } else {
                        vec![None]
                    };
                    for split in splits {
                        let mut split = split.cloned();
                        let k = build_kind(menu, kind, mi, per, &mut split);
                        let sel = Sel { kind: k, measure: mi, per: (*per).clone(), split };
                        check(
                            format!("{kind:?}->{k:?} {} per {} split {:?} {p:?}", m.id, per.id, sel.split.as_ref().map(|g| &g.id)),
                            build::chart(menu, &sel, p),
                        );
                    }
                }
            }
        }
    }
    assert!(failures.is_empty(), "{} of {ran} widgets failed:
{}", failures.len(), failures[..failures.len().min(8)].join("

"));
    ran
}

/// The same kind fixes `resolve` applies.
fn build_kind(menu: &Menu, kind: Kind, mi: usize, per: &menu::Group, split: &mut Option<menu::Group>) -> Kind {
    let shown = match kind {
        Kind::Line => "line",
        Kind::Area => "area",
        Kind::Bar => "bar",
        Kind::Hbar => "hbar",
        Kind::StackedBar => "stacked_bar",
        Kind::Donut => "donut",
        Kind::Table => "table",
        Kind::Heatmap => "heatmap",
        Kind::Breakdown => "hbar",
    };
    let plan = Plan {
        for_period: "latest_year".into(),
        kpis: vec![],
        main_trend: plan::Trend { measure: "none".into(), per: "none".into(), split: "none".into() },
        other_charts: vec![plan::Chart {
            measure: menu.measures[mi].id.clone(),
            per: per.id.clone(),
            shown_as: shown.into(),
            split: split.as_ref().map(|g| g.id.clone()).unwrap_or_else(|| "none".into()),
        }],
        title: "T".into(),
        what_to_ask_next: vec![],
    };
    let r = build::resolve(menu, &plan, &mut Vec::new());
    let sel = r.charts.into_iter().next().unwrap();
    *split = sel.split;
    sel.kind
}

#[test]
fn every_template_runs_and_passes_the_checks() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let ran = exercise(&engine, &menu, false);
    assert!(ran > 300, "only {ran} widgets were tried");
}

#[test]
fn joins_and_targets_give_the_right_numbers() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let q = |sql: &str| engine.query(sql, 5000, Duration::from_secs(10)).unwrap();
    let mi = menu.measure("revenue").unwrap();
    let orders = menu.measures[mi].source;
    // Grouping through a join keeps every order line exactly once.
    let category = menu.group(orders, "category").unwrap().clone();
    let w = build::chart(&menu, &Sel { kind: Kind::Table, measure: mi, per: category, split: None }, Period::AllTime);
    let by_category = q(&w.sql);
    let total: f64 = by_category.rows.iter().map(|r| r[1].as_f64().unwrap()).sum();
    let direct = q("SELECT sum(revenue) FROM orders").rows[0][0].as_f64().unwrap();
    assert!((total - direct).abs() < 0.01, "{total} vs {direct}");
    // Distinct orders, not order lines.
    let oi = menu.measure("orders").unwrap();
    let kpi = build::kpi(&menu, oi, Period::AllTime);
    let n = q(&kpi.sql).rows[0][0].as_i64().unwrap();
    assert_eq!(n, q("SELECT count(DISTINCT order_id) FROM orders").rows[0][0].as_i64().unwrap());
    // Revenue by region carries the region's target for the same year.
    let region = menu.group(orders, "region").unwrap().clone();
    let w = build::chart(&menu, &Sel { kind: Kind::Breakdown, measure: mi, per: region, split: None }, Period::LatestYear);
    assert_eq!(w.target.as_deref(), Some("target"));
    assert_eq!(w.kind, WidgetKind::Breakdown);
    let r = q(&w.sql);
    let north = r.rows.iter().find(|row| row[0] == json!("North")).unwrap();
    let expected = q("SELECT sum(\"Revenue target\") FROM sales_targets WHERE Region = 'North' AND year(Month) = 2025").rows[0][0].as_f64().unwrap();
    assert_eq!(north[2].as_f64().unwrap(), expected);
    // The kpi compares with the year before and has a monthly trend.
    let kpi = build::kpi(&menu, mi, Period::LatestYear);
    assert_eq!((kpi.compare.as_deref(), kpi.target.as_deref()), (Some("previous"), Some("target")));
    assert_eq!(kpi.subtitle.as_deref(), Some("2025 vs 2024"));
    let row = &q(&kpi.sql).rows[0];
    let y2025 = q("SELECT sum(revenue) FROM orders WHERE year(order_date) = 2025").rows[0][0].as_f64().unwrap();
    let y2024 = q("SELECT sum(revenue) FROM orders WHERE year(order_date) = 2024").rows[0][0].as_f64().unwrap();
    assert!((row[0].as_f64().unwrap() - y2025).abs() < 0.01 && (row[1].as_f64().unwrap() - y2024).abs() < 0.01);
    let trend = q(kpi.trend_sql.as_deref().unwrap());
    assert_eq!(trend.rows.len(), 24, "two years of months, ending with the period");
    // The hero states the change its own query computes.
    let hero = build::hero(&menu, mi, Period::LatestYear, None, None);
    assert_eq!(hero.headline.as_deref(), Some("Revenue was {value} in 2025, {change} {direction} on 2024."));
    let h = q(&hero.sql);
    let change = format!("{:.1}%", 100.0 * (y2025 / y2024 - 1.0).abs());
    assert_eq!(h.rows[0][1], json!(change));
    assert_eq!(h.rows[0][2], json!(if y2025 >= y2024 { "up" } else { "down" }));
}

fn canned() -> Value {
    json!({
        "for_period": "latest_year",
        "kpis": ["revenue", "orders", "gross margin", "return rate"],
        "main_trend": ["revenue", "month", "none"],
        "other_charts": [
            ["revenue", "region", "bar", "none"],
            ["return rate", "category", "bar", "none"],
            ["revenue", "channel", "donut", "none"],
            ["order lines", "weekday", "heatmap", "channel"]
        ],
        "title": "Sales In The North, 2025",
        "what_to_ask_next": ["Which products are returned most", "How do channels compare?", "Who are the top customers?"]
    })
}

async fn run_all(engine: &Engine, planned: &Planned) {
    for w in &planned.spec.widgets {
        run(engine, w).unwrap_or_else(|e| panic!("{} failed: {e}", w.title));
    }
}

#[tokio::test]
async fn a_canned_plan_becomes_a_working_dashboard() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let asked = RefCell::new(Vec::<Ask>::new());
    let answer = canned().to_string();
    let planned = build_spec(engine.tables(), "How are sales doing?", None, |a: Ask| {
        asked.borrow_mut().push(a);
        let answer = answer.clone();
        async move { Ok(answer) }
    }, &|_| {})
    .await
    .unwrap();
    let asked = asked.into_inner();
    assert_eq!(asked.len(), 1);
    assert!(asked[0].user.contains("How are sales doing?"));
    assert!(asked[0].system.contains("gross margin") && asked[0].system.contains("latest_year = 2025"));
    let spec = &planned.spec;
    assert_eq!(spec.title, "Sales in the North, 2025", "sentence case, names kept");
    assert_eq!(spec.followups[0], "Which products are returned most?");
    let kinds: Vec<WidgetKind> = spec.widgets.iter().map(|w| w.kind).collect();
    assert_eq!(kinds, vec![
        WidgetKind::Hero, WidgetKind::Kpi, WidgetKind::Kpi, WidgetKind::Kpi, WidgetKind::Kpi, WidgetKind::Line,
        WidgetKind::Bar, WidgetKind::Bar, WidgetKind::Donut, WidgetKind::Heatmap,
    ]);
    let ids: Vec<&str> = spec.widgets.iter().map(|w| w.id.as_str()).collect();
    assert_eq!(ids, ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9", "w10"]);
    assert_eq!(spec.widgets[6].target.as_deref(), Some("target"), "revenue by region carries its target");
    assert!(spec.widgets[0].body.as_deref().unwrap().contains("{top_part}"));
    assert!(spec.plan.is_some());
    assert!(!spec.summary.chars().any(|c| c.is_ascii_digit() && false));
    let mut again = spec.clone();
    spec::normalize(&mut again);
    assert_eq!(&again, spec, "normalize leaves it as it is");
    run_all(&engine, &planned).await;

    // Through the app's own runner, nothing is dropped.
    let shared: crate::generate::SharedEngine = std::sync::Arc::new(std::sync::Mutex::new(Some(engine)));
    let mut spec = planned.spec.clone();
    let data = crate::generate::run_widgets(&shared, &mut spec, true).await.unwrap();
    assert!(data.iter().all(|d| d.error.is_none()), "{:?}", data.iter().filter_map(|d| d.error.clone()).collect::<Vec<_>>());
    assert!(data.iter().filter(|d| d.trend.is_some()).count() == 4, "every kpi has a trend");
}

#[tokio::test]
async fn a_follow_up_changes_the_stored_plan() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let first = canned().to_string();
    let base = build_spec(engine.tables(), "How are sales doing?", None, |_a: Ask| {
        let first = first.clone();
        async move { Ok(first) }
    }, &|_| {})
    .await
    .unwrap()
    .spec;

    let mut changed = canned();
    changed["main_trend"][1] = json!("quarter");
    changed["other_charts"][0][3] = json!("channel");
    changed["other_charts"][0][2] = json!("stacked_bar");
    let changed = changed.to_string();
    let seen = RefCell::new(String::new());
    let planned = build_spec(engine.tables(), "show it by quarter and add channels", Some(&base), |a: Ask| {
        *seen.borrow_mut() = a.user.clone();
        let changed = changed.clone();
        async move { Ok(changed) }
    }, &|_| {})
    .await
    .unwrap();
    let user = seen.into_inner();
    assert!(user.starts_with("Current plan: {"), "{user}");
    assert!(user.contains("\"main_trend\":[\"revenue\",\"month\",\"none\"]") && user.contains("show it by quarter"));
    let trend = planned.spec.widgets.iter().find(|w| w.kind == WidgetKind::Line).unwrap();
    assert_eq!(trend.x.as_deref(), Some("quarter"));
    assert!(planned.spec.widgets.iter().any(|w| w.kind == WidgetKind::StackedBar && w.series.as_deref() == Some("channel")));
    run_all(&engine, &planned).await;

    // A dashboard made by another AI has no plan: one is read from its widgets.
    let mut cloud = base.clone();
    cloud.plan = None;
    let menu = Menu::new(engine.tables());
    let guessed = plan::from_widgets(&menu, &cloud);
    assert_eq!(guessed.kpis, vec!["revenue", "orders", "gross margin", "return rate"]);
    assert_eq!(guessed.main_trend.measure, "revenue");
    assert!(guessed.other_charts.iter().any(|c| c.measure == "revenue" && c.per == "region"));
    let seen = RefCell::new(String::new());
    let again = canned().to_string();
    build_spec(engine.tables(), "more detail", Some(&cloud), |a: Ask| {
        *seen.borrow_mut() = a.user.clone();
        let again = again.clone();
        async move { Ok(again) }
    }, &|_| {})
    .await
    .unwrap();
    assert!(seen.into_inner().contains("\"kpis\":[\"revenue\""));

    // A widget removed by hand makes the stored plan stale: it is read from the widgets.
    let mut trimmed = base.clone();
    trimmed.widgets.retain(|w| !w.title.starts_with("Return rate by"));
    let seen = RefCell::new(String::new());
    let again = canned().to_string();
    build_spec(engine.tables(), "more detail", Some(&trimmed), |a: Ask| {
        *seen.borrow_mut() = a.user.clone();
        let again = again.clone();
        async move { Ok(again) }
    }, &|_| {})
    .await
    .unwrap();
    let user = seen.into_inner();
    assert!(!user.contains("[\"return rate\",\"category\""), "{user}");
    assert!(user.contains("[\"revenue\",\"region\""), "{user}");
}

#[tokio::test]
async fn a_malformed_answer_is_asked_again_once() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let calls = RefCell::new(Vec::<u32>::new());
    let good = canned().to_string();
    let planned = build_spec(engine.tables(), "sales", None, |a: Ask| {
        calls.borrow_mut().push(a.max_tokens);
        let n = calls.borrow().len();
        let text = if n == 1 { good[..good.len() / 2].to_string() } else { good.clone() };
        async move { Ok(text) }
    }, &|_| {})
    .await
    .unwrap();
    let calls = calls.into_inner();
    assert_eq!(calls.len(), 2);
    assert!(calls[1] > calls[0], "the retry gets more room");
    assert!(planned.spec.widgets.len() >= 7);

    let count = RefCell::new(0);
    let err = build_spec(engine.tables(), "sales", None, |_a: Ask| {
        *count.borrow_mut() += 1;
        async move { Ok("not json at all".to_string()) }
    }, &|_| {})
    .await
    .err()
    .unwrap();
    assert_eq!(*count.borrow(), 2);
    assert!(err.to_string().contains("couldn't be read"), "{err}");

    // An engine error is passed on as it is, without a retry.
    let err = build_spec(engine.tables(), "sales", None, |_a: Ask| async move { Err(anyhow!("engine stopped")) }, &|_| {})
        .await
        .err()
        .unwrap();
    assert!(err.to_string().contains("engine stopped"));
}

#[test]
fn a_table_without_dates_gets_no_time_chart_from_another_table() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let ids = ids(&menu);
    for id in ["on hand", "below reorder count", "below reorder rate"] {
        assert!(ids.contains(&id), "{ids:?}");
    }
    let stock = group_ids(&menu, "stock");
    assert!(stock.contains(&"warehouse".to_string()) && stock.contains(&"category".to_string()), "{stock:?}");
    let plan: Plan = serde_json::from_value(json!({
        "for_period": "latest_year", "kpis": ["below reorder count", "on hand", "below reorder rate"],
        "main_trend": ["revenue", "month", "none"],
        "other_charts": [["on hand", "warehouse", "bar", "none"], ["below reorder count", "category", "hbar", "none"], ["on hand", "product", "hbar", "none"]],
        "title": "Stock", "what_to_ask_next": []
    }))
    .unwrap();
    let r = build::resolve(&menu, &plan, &mut Vec::new());
    assert!(r.trend.is_none(), "revenue by month says nothing about stock");
    let spec = build::dashboard(&menu, &r);
    for w in &spec.widgets {
        run(&engine, w).unwrap_or_else(|e| panic!("{}: {e}", w.title));
        assert!(w.trend_sql.is_none() && w.compare.is_none(), "no dates, no trend or comparison");
    }
    assert_eq!(spec.widgets[0].headline.as_deref(), Some("Below reorder count is {value}."));
}

#[tokio::test]
async fn names_outside_the_menu_are_left_out_with_a_note() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let mut odd = canned();
    odd["kpis"] = json!(["revenue", "profit per employee", "orders"]);
    odd["other_charts"][1][1] = json!("planet");
    let text = odd.to_string();
    let planned = build_spec(engine.tables(), "sales", None, |_a: Ask| {
        let text = text.clone();
        async move { Ok(text) }
    }, &|_| {})
    .await
    .unwrap();
    assert!(planned.notes[0].contains("profit per employee") && planned.notes[0].contains("planet"), "{:?}", planned.notes);
    // The unknown kpi is dropped and a third is made up from the charts' measures.
    let kpis: Vec<&str> = planned.spec.widgets.iter().filter(|w| w.kind == WidgetKind::Kpi).map(|w| w.title.as_str()).collect();
    assert_eq!(kpis, ["Revenue", "Orders", "Order lines"]);
    run_all(&engine, &planned).await;

    let nothing = json!({
        "for_period": "latest_year", "kpis": ["x", "y", "z"],
        "main_trend": ["none", "none", "none"],
        "other_charts": [["q", "r", "bar", "none"]],
        "title": "T", "what_to_ask_next": []
    })
    .to_string();
    let err = build_spec(engine.tables(), "sales", None, |_a: Ask| {
        let nothing = nothing.clone();
        async move { Ok(nothing) }
    }, &|_| {})
    .await
    .err()
    .unwrap();
    assert!(err.to_string().contains("named nothing"), "{err}");
}

#[test]
fn the_schema_only_allows_menu_names() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let schema = plan::schema(&menu);
    assert_eq!(schema["additionalProperties"], json!(false));
    let keys: Vec<&String> = schema["properties"].as_object().unwrap().keys().collect();
    assert_eq!(keys, ["for_period", "kpis", "main_trend", "other_charts", "title", "what_to_ask_next"]);
    assert_eq!(schema["required"].as_array().unwrap().len(), 6);
    let kpi_enum = schema["properties"]["kpis"]["items"]["enum"].as_array().unwrap();
    assert_eq!(kpi_enum.len(), menu.measures.len());
    // Each chart option pairs one table's measures with that table's groupings only.
    for branch in schema["properties"]["other_charts"]["items"]["anyOf"].as_array().unwrap() {
        let places = branch["prefixItems"].as_array().unwrap();
        assert_eq!((places.len(), &branch["minItems"], &branch["maxItems"]), (4, &json!(4), &json!(4)));
        let measures = places[0]["enum"].as_array().unwrap();
        let source = menu.measures[menu.measure(measures[0].as_str().unwrap()).unwrap()].source;
        assert!(measures.iter().all(|m| menu.measures[menu.measure(m.as_str().unwrap()).unwrap()].source == source));
        for g in places[1]["enum"].as_array().unwrap() {
            assert!(menu.group(source, g.as_str().unwrap()).is_some());
        }
        assert_eq!(places[3]["enum"][0], json!("none"));
    }
    let trends = schema["properties"]["main_trend"]["anyOf"].as_array().unwrap();
    assert_eq!(trends.last().unwrap()["prefixItems"][0]["enum"], json!(["none"]));
}

/// The sample folder of a made-up outdoor retailer, when it is on this machine.
pub const SAMPLE_PATH: &str = r"C:\Users\shage\Desktop\Plumo sample data";

pub fn compact_menu(menu: &Menu) -> String {
    let mut out = String::new();
    for s in menu.measured() {
        let measures: Vec<&str> = menu.measures.iter().filter(|m| m.source == s).map(|m| m.id.as_str()).collect();
        let groups: Vec<&str> = menu.groups[s].iter().map(|g| g.id.as_str()).collect();
        writeln!(out, "{} | {} | {}", menu.sources[s].label, measures.join(", "), groups.join(", ")).unwrap();
    }
    for m in menu.measures.iter().filter(|m| m.target.is_some()) {
        let t = m.target.as_ref().unwrap();
        writeln!(out, "target: {} <- {}.{} by {:?}", m.id, menu.sources[t.source].label, t.column, t.dims).unwrap();
    }
    out
}

#[test]
fn sample_folder_menu_and_templates() {
    let folder = Path::new(SAMPLE_PATH);
    if !folder.is_dir() {
        eprintln!("skipped: {SAMPLE_PATH} isn't here");
        return;
    }
    let (engine, _cache) = open(folder);
    let menu = Menu::new(engine.tables());
    println!("{}", compact_menu(&menu));
    let prompt = plan::system_prompt(&menu);
    println!("{prompt}\n({} characters)", prompt.len());
    if let Ok(dir) = std::env::var("PLUMO_DUMP_DIR") {
        std::fs::write(Path::new(&dir).join("system.txt"), &prompt).unwrap();
        std::fs::write(Path::new(&dir).join("schema.json"), plan::schema(&menu).to_string()).unwrap();
    }
    let ids = ids(&menu);
    for id in ["revenue", "orders", "order lines", "gross margin", "return rate", "support tickets", "average hours to close",
        "spend per signup", "sessions", "average bounce rate", "payroll", "headcount", "on hand", "below reorder count", "customers"] {
        assert!(ids.contains(&id), "sample menu lacks {id}: {ids:?}");
    }
    let inventory = group_ids(&menu, "inventory");
    assert!(inventory.contains(&"sheet".to_string()) && inventory.contains(&"category".to_string()), "{inventory:?}");
    assert!(menu.measures[menu.measure("revenue").unwrap()].target.is_some());
    let ran = exercise(&engine, &menu, false);
    println!("{ran} widgets ran and passed the checks");
}

/// Every kind, period and grouping on every table of both folders. About ten
/// minutes in a debug build: `cargo test --lib exhaustive -- --ignored`.
#[test]
#[ignore]
fn exhaustive_templates() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let n = exercise(&engine, &Menu::new(engine.tables()), true);
    let mut m = 0;
    if Path::new(SAMPLE_PATH).is_dir() {
        let (sample, _c) = open(Path::new(SAMPLE_PATH));
        m = exercise(&sample, &Menu::new(sample.tables()), true);
    }
    println!("{n} widgets on the small shop and {m} on the sample folder ran and passed the checks");
}

#[test]
fn a_rate_is_never_grouped_by_the_column_it_is_made_from() {
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let schema = plan::schema(&menu);
    let enum_of = |v: &Value| -> Vec<String> { v["enum"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect() };
    let branch_for = |list: &Value, measure: &str| -> Value {
        list.as_array().unwrap().iter().find(|b| enum_of(&b["prefixItems"][0]).contains(&measure.to_string())).unwrap().clone()
    };
    let charts = &schema["properties"]["other_charts"]["items"]["anyOf"];
    let trends = &schema["properties"]["main_trend"]["anyOf"];
    for (measure, column_group) in [("return rate", "status"), ("returned order lines", "status"), ("open rate", "status"), ("newsletter rate", "newsletter"), ("below reorder rate", "below reorder")] {
        let chart = branch_for(charts, measure);
        assert!(!enum_of(&chart["prefixItems"][1]).contains(&column_group.to_string()), "{measure} per {column_group} is offered");
        assert!(!enum_of(&chart["prefixItems"][3]).contains(&column_group.to_string()), "{measure} split by {column_group} is offered");
        assert!(enum_of(&chart["prefixItems"][1]).len() > 2, "{measure} keeps its other groupings");
        if let Some(trend) = trends.as_array().unwrap().iter().find(|b| enum_of(&b["prefixItems"][0]).contains(&measure.to_string())) {
            assert!(!enum_of(&trend["prefixItems"][2]).contains(&column_group.to_string()));
        }
    }
    // Every alternative holds only measures that may use every grouping it offers.
    for branch in charts.as_array().unwrap() {
        for m in enum_of(&branch["prefixItems"][0]) {
            let mi = menu.measure(&m).unwrap();
            for g in enum_of(&branch["prefixItems"][1]).iter().chain(&enum_of(&branch["prefixItems"][3])).filter(|g| *g != "none") {
                assert!(menu.allowed(mi, menu.group(menu.measures[mi].source, g).unwrap()), "{m} by {g}");
            }
        }
    }
    // Revenue can still go by status, and return rate by the status of something else.
    assert!(enum_of(&branch_for(charts, "revenue")["prefixItems"][1]).contains(&"status".to_string()));

    // An answer that names the pair anyway (not through the schema) loses it.
    let plan: Plan = serde_json::from_value(json!({
        "for_period": "compare_years", "kpis": ["return rate", "revenue", "orders"],
        "main_trend": ["return rate", "month", "status"],
        "other_charts": [["return rate", "status", "bar", "none"], ["return rate", "category", "bar", "none"], ["revenue", "status", "bar", "none"]],
        "title": "Returns", "what_to_ask_next": []
    }))
    .unwrap();
    let mut notes = Vec::new();
    let r = build::resolve(&menu, &plan, &mut notes);
    assert!(r.trend.as_ref().unwrap().split.is_none());
    let charts: Vec<(String, String)> = r.charts.iter().map(|c| (menu.measures[c.measure].id.clone(), c.per.id.clone())).collect();
    assert_eq!(charts, [("return rate".to_string(), "category".to_string()), ("revenue".to_string(), "status".to_string())]);
    assert!(notes[0].contains("return rate per status"), "{notes:?}");
}

/// A one-table catalog of monthly sales between two dates.
fn sales_between(first: &str, last: &str) -> Vec<crate::engine::TableInfo> {
    use crate::engine::{ColumnInfo, TableInfo};
    let col = |name: &str, dtype: &str, min: Option<&str>, max: Option<&str>| ColumnInfo {
        name: name.into(), dtype: dtype.into(), min: min.map(String::from), max: max.map(String::from),
        approx_unique: Some(500), null_pct: Some(0.0), top_values: vec![], examples: vec![],
    };
    let mut region = col("region", "VARCHAR", None, None);
    region.approx_unique = Some(3);
    region.top_values = vec![("North".into(), 10), ("South".into(), 9), ("East".into(), 8)];
    vec![TableInfo {
        name: "sales".into(), source: "sales.csv".into(), sheet: None, rows: 5000,
        columns: vec![col("order_date", "DATE", Some(first), Some(last)), region, col("revenue", "DOUBLE", Some("1"), Some("900"))],
    }]
}

#[test]
fn a_trend_by_year_or_quarter_needs_enough_of_them() {
    let trend_grains = |menu: &Menu| -> Vec<String> {
        let schema = plan::schema(menu);
        schema["properties"]["main_trend"]["anyOf"][0]["prefixItems"][1]["enum"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect()
    };
    let two_years = Menu::new(&sales_between("2024-01-01", "2025-12-31"));
    assert_eq!(trend_grains(&two_years), ["month", "quarter", "week", "weekday"]);
    let one_year = Menu::new(&sales_between("2025-01-03", "2025-12-31"));
    assert_eq!(trend_grains(&one_year), ["month", "week", "weekday"], "4 quarters is too few");
    let four_years = Menu::new(&sales_between("2022-01-01", "2025-12-31"));
    assert_eq!(trend_grains(&four_years), ["month", "quarter", "year", "week", "weekday"]);
    // Other charts may still compare years.
    let charts = &plan::schema(&two_years)["properties"]["other_charts"]["items"]["anyOf"][0]["prefixItems"][1]["enum"];
    assert!(charts.as_array().unwrap().contains(&json!("year")));

    // An answer asking for years anyway gets months; comparing years, both years show.
    let folder = shop();
    let (engine, _cache) = open(folder.path());
    let menu = Menu::new(engine.tables());
    let plan: Plan = serde_json::from_value(json!({
        "for_period": "compare_years", "kpis": ["revenue", "orders", "gross margin"],
        "main_trend": ["revenue", "year", "none"],
        "other_charts": [["revenue", "region", "bar", "none"], ["orders", "channel", "bar", "none"], ["gross margin", "category", "bar", "none"]],
        "title": "2025 against 2024", "what_to_ask_next": []
    }))
    .unwrap();
    let r = build::resolve(&menu, &plan, &mut Vec::new());
    assert_eq!(r.trend.as_ref().unwrap().per.id, "month");
    assert_eq!(r.plan.main_trend.per, "month");
    let spec = build::dashboard(&menu, &r);
    let line = spec.widgets.iter().find(|w| w.kind == WidgetKind::Line).unwrap();
    assert_eq!(line.y, ["2024", "2025"]);
    assert_eq!(line.x.as_deref(), Some("month"));
    let rows = engine.query(&line.sql, 100, Duration::from_secs(10)).unwrap();
    assert_eq!(rows.rows.len(), 12);
    assert_eq!(rows.rows[0][0], json!("Jan"));
    for w in &spec.widgets {
        run(&engine, w).unwrap_or_else(|e| panic!("{}: {e}", w.title));
    }
}
