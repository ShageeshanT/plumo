//! Builds a dashboard: ask the model, check its answer, run every query,
//! and give the model up to two chances to fix widgets that failed.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Result};
use serde::Serialize;

use crate::engine::{Engine, QueryResult, TableInfo, MAX_RESULT_ROWS};
use crate::local::{self, LocalAi};
use crate::providers::{self, ExternalModel, ProviderKind, Request, Turn};
use crate::smallplan::{self, Ask};
use crate::prompt;
use crate::spec::{self, DashboardSpec};
use crate::store::{DashboardDoc, Settings};
use crate::util;

const QUERY_TIMEOUT: Duration = Duration::from_secs(30);
/// A trend is a bonus, so it gets less time than the figure itself.
const TREND_TIMEOUT: Duration = Duration::from_secs(10);
const REPAIR_ROUNDS: usize = 2;

#[derive(Debug, Clone, Serialize)]
pub struct WidgetData {
    pub id: String,
    pub result: Option<QueryResult>,
    /// A kpi's trend query result; null when it has none or it failed.
    pub trend: Option<QueryResult>,
    pub error: Option<String>,
}

/// A dashboard ready to draw: its design plus the numbers for each widget.
#[derive(Debug, Clone, Serialize)]
pub struct DashboardView {
    pub doc: DashboardDoc,
    pub data: Vec<WidgetData>,
    pub provider_label: String,
    pub elapsed_ms: u64,
    /// Plain notes for the user, e.g. widgets that had to be left out.
    pub notes: Vec<String>,
}

pub type SharedEngine = Arc<Mutex<Option<Engine>>>;

/// Runs a kpi's trend query on the same locked-down connection. Any failure,
/// or a result that can't draw a line, gives None: it never fails the widget.
fn run_trend(engine: &Engine, widget: &spec::Widget) -> Option<QueryResult> {
    let sql = widget.trend_sql.as_deref().filter(|_| widget.kind == spec::WidgetKind::Kpi)?;
    engine.query(sql, spec::MAX_TREND_ROWS, TREND_TIMEOUT).ok().and_then(spec::usable_trend)
}

/// Runs every widget's query and checks it can be drawn. With `prune_trends`,
/// a kpi whose trend query failed loses its `trend_sql`, so it isn't retried on
/// every open; this is for a dashboard that is about to be saved.
pub async fn run_widgets(
    engine: &SharedEngine,
    spec: &mut DashboardSpec,
    prune_trends: bool,
) -> Result<Vec<WidgetData>> {
    let engine = engine.clone();
    let mut working = spec.clone();
    let (data, checked) = tokio::task::spawn_blocking(move || -> Result<(Vec<WidgetData>, DashboardSpec)> {
        let guard = engine.lock().map_err(|_| anyhow!("the data engine stopped; reopen the folder"))?;
        let engine = guard.as_ref().ok_or_else(|| anyhow!("open a folder first"))?;
        let mut data = Vec::new();
        for widget in working.widgets.iter_mut() {
            let max_rows = if widget.kind == spec::WidgetKind::Table { 500 } else { MAX_RESULT_ROWS };
            let id = widget.id.clone();
            let outcome = match engine.query(&widget.sql, max_rows, QUERY_TIMEOUT) {
                Ok(result) => spec::check_result(widget, &result).map(|()| result),
                Err(e) => Err(util::clip(&format!("{e:#}"), 500)),
            };
            data.push(match outcome {
                Ok(result) => {
                    let trend = run_trend(engine, widget);
                    if prune_trends && trend.is_none() {
                        widget.trend_sql = None;
                    }
                    WidgetData { id, result: Some(result), trend, error: None }
                }
                Err(problem) => WidgetData { id, result: None, trend: None, error: Some(problem) },
            });
        }
        Ok((data, working))
    })
    .await??;
    *spec = checked;
    Ok(data)
}

pub struct Job<'a> {
    pub engine: &'a SharedEngine,
    pub settings: &'a Settings,
    pub provider: ProviderKind,
    pub question: &'a str,
    /// The dashboard being changed, for a follow-up request.
    pub base: Option<DashboardDoc>,
    pub work_root: &'a std::path::Path,
    /// The Ollama or LM Studio model, when `provider` is External.
    pub external: Option<ExternalModel>,
    /// The private AI, when `provider` is Local.
    pub local: Option<&'a LocalAi>,
}

pub async fn build(job: Job<'_>, progress: impl Fn(String) + Send + Sync) -> Result<DashboardView> {
    let started = Instant::now();
    let question = job.question.trim();
    if question.is_empty() {
        bail!("Type a question first.");
    }

    let (tables, folder) = {
        let guard = job.engine.lock().map_err(|_| anyhow!("the data engine stopped; reopen the folder"))?;
        let engine = guard.as_ref().ok_or_else(|| anyhow!("Open a folder first."))?;
        (engine.tables().to_vec(), engine.folder().display().to_string())
    };
    if tables.is_empty() {
        bail!("No data files were found in this folder. Plumo reads CSV, Excel, Parquet and JSON files.");
    }

    if matches!(job.provider, ProviderKind::Local | ProviderKind::External) {
        return build_small(job, &tables, folder, question, started, &progress).await;
    }

    let catalog = prompt::catalog(&tables, job.settings.share_samples);
    let system = prompt::system_prompt();
    let schema = spec::json_schema();
    let first = match &job.base {
        Some(base) => prompt::refine_dashboard(&base.question, &base.spec, question, &catalog),
        None => prompt::new_dashboard(question, &catalog),
    };
    let mut turns = vec![Turn::user(first)];
    let label = job.provider.label();

    let ask = |turns: Vec<Turn>| {
        let system = system.clone();
        let schema = schema.clone();
        let claude_model = job.settings.claude_model.clone();
        let codex_model = job.settings.codex_model.clone();
        let work_root = job.work_root.to_path_buf();
        let provider = job.provider;
        async move {
            providers::complete(
                provider,
                Request {
                    system: &system,
                    turns: &turns,
                    schema: &schema,
                    claude_model: &claude_model,
                    codex_model: codex_model.as_deref(),
                    work_root: &work_root,
                },
            )
            .await
        }
    };

    progress(if job.base.is_some() {
        format!("Asking {label} to update the dashboard…")
    } else {
        format!("Asking {label} to design your dashboard…")
    });
    let mut answer = ask(turns.clone()).await?;
    let mut spec = match spec::parse(&answer) {
        Ok(spec) => spec,
        Err(problem) => {
            progress(format!("{label}'s answer wasn't valid; asking again…"));
            turns.push(Turn::assistant(answer.clone()));
            turns.push(Turn::user(format!("That answer couldn't be read: {problem}. Return only the dashboard JSON.")));
            answer = ask(turns.clone()).await?;
            spec::parse(&answer).map_err(|p| anyhow!("{label} didn't return a dashboard: {p}"))?
        }
    };
    spec::normalize(&mut spec);
    if spec.widgets.is_empty() {
        bail!("{label} returned a dashboard with no widgets. Try a more specific question.");
    }

    progress(format!("Running {} queries…", spec.widgets.len()));
    let mut data = run_widgets(job.engine, &mut spec, true).await?;

    for round in 0..REPAIR_ROUNDS {
        let failures: Vec<(String, String, String)> = spec
            .widgets
            .iter()
            .zip(&data)
            .filter_map(|(w, d)| d.error.as_ref().map(|e| (w.id.clone(), w.title.clone(), e.clone())))
            .collect();
        if failures.is_empty() {
            break;
        }
        progress(format!(
            "Fixing {} widget{}{}…",
            failures.len(),
            if failures.len() == 1 { "" } else { "s" },
            if round > 0 { " (second try)" } else { "" }
        ));
        turns.push(Turn::assistant(serde_json::to_string(&spec)?));
        turns.push(Turn::user(prompt::repair(&failures)));
        let Ok(fixed_answer) = ask(turns.clone()).await else { break };
        let Ok(mut fixed) = spec::parse(&fixed_answer) else { break };
        spec::normalize(&mut fixed);
        if fixed.widgets.is_empty() {
            break;
        }
        let fixed_data = run_widgets(job.engine, &mut fixed, true).await?;
        let ok_before = data.iter().filter(|d| d.error.is_none()).count();
        let ok_after = fixed_data.iter().filter(|d| d.error.is_none()).count();
        if ok_after >= ok_before {
            spec = fixed;
            data = fixed_data;
        }
    }

    finish(job.base, job.provider, label.to_string(), question, folder, spec, data, Vec::new(), started)
}

/// Leaves out widgets whose query failed (saying so), and makes the dashboard
/// document: a new one, or the next version of `base`.
#[allow(clippy::too_many_arguments)]
fn finish(
    base: Option<DashboardDoc>,
    provider: ProviderKind,
    label: String,
    question: &str,
    folder: String,
    mut spec: DashboardSpec,
    data: Vec<WidgetData>,
    mut notes: Vec<String>,
    started: Instant,
) -> Result<DashboardView> {
    // Leave out widgets that still fail, and say so.
    let mut kept_widgets = Vec::new();
    let mut kept_data = Vec::new();
    for (widget, datum) in spec.widgets.into_iter().zip(data) {
        match &datum.error {
            Some(error) => notes.push(format!("Left out \"{}\": {}", widget.title, util::clip(error, 160))),
            None => {
                kept_widgets.push(widget);
                kept_data.push(datum);
            }
        }
    }
    if kept_widgets.is_empty() {
        let reason = notes.iter().find(|n| n.starts_with("Left out")).or(notes.first()).cloned().unwrap_or_default();
        bail!("None of the widgets could be drawn. {reason}");
    }
    spec.widgets = kept_widgets;

    let now = util::now_ms();
    let doc = match base {
        Some(mut base) => {
            base.remember_spec();
            base.history.push(question.to_string());
            base.updated_ms = now;
            base.provider = format!("{provider:?}").to_lowercase();
            base.spec = spec;
            base
        }
        None => DashboardDoc {
            id: uuid::Uuid::new_v4().to_string(),
            folder,
            question: question.to_string(),
            history: Vec::new(),
            provider: format!("{provider:?}").to_lowercase(),
            created_ms: now,
            updated_ms: now,
            spec,
            versions: Vec::new(),
        },
    };

    Ok(DashboardView {
        doc,
        data: kept_data,
        provider_label: label,
        elapsed_ms: started.elapsed().as_millis() as u64,
        notes,
    })
}

/// The private AI or an Ollama/LM Studio model: the small-model planner picks
/// from a menu and writes every query itself.
async fn build_small(
    job: Job<'_>,
    tables: &[TableInfo],
    folder: String,
    question: &str,
    started: Instant,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<DashboardView> {
    let provider = job.provider;
    let label = provider.display_name(job.external.as_ref());
    let local = job.local;
    let external = job.external.clone();
    if provider == ProviderKind::Local && local.is_none() {
        bail!("The private AI isn't available.");
    }
    if provider == ProviderKind::External && external.is_none() {
        bail!("Choose an Ollama or LM Studio model in Settings first.");
    }
    let on_start = || progress("Starting the private AI…".to_string());
    let ask = |ask: Ask| {
        let external = external.clone();
        let on_start = &on_start;
        async move {
            match (local, external) {
                (Some(local), None) => {
                    let retry = Ask {
                        system: ask.system.clone(),
                        user: ask.user.clone(),
                        schema: ask.schema.clone(),
                        max_tokens: ask.max_tokens,
                    };
                    let endpoint = local.ensure_running(on_start).await?;
                    match local::chat_json(&endpoint.base_url, Some(&endpoint.api_key), local::MODEL_NAME, ask).await {
                        // The engine stopped mid-answer: start it again and ask once more.
                        Err(_) if !local.is_running() => {
                            let endpoint = local.ensure_running(on_start).await?;
                            local::chat_json(&endpoint.base_url, Some(&endpoint.api_key), local::MODEL_NAME, retry).await
                        }
                        other => other,
                    }
                }
                (_, Some(model)) => local::chat_json(&model.base_url, None, &model.model, ask).await,
                (None, None) => bail!("No AI on this computer is available."),
            }
        }
    };

    let planned = smallplan::build_spec(tables, question, job.base.as_ref().map(|b| &b.spec), ask, progress).await?;
    let mut spec = planned.spec;
    spec::normalize(&mut spec);
    if spec.widgets.is_empty() {
        bail!("{label} couldn't plan any widgets for this question. Try a more specific question.");
    }
    progress(format!("Running {} queries…", spec.widgets.len()));
    let data = run_widgets(job.engine, &mut spec, true).await?;
    finish(job.base, provider, label, question, folder, spec, data, planned.notes, started)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The whole pipeline on samples/retail with a real ChatGPT call through
    /// Codex. Run `cargo run --example make_samples` first, then
    /// The private AI end to end, as the app runs it: provider pick, engine
    /// start, the small-model planner, every query, and a follow-up change.
    /// Needs the engine and model already downloaded; it links them into a
    /// temporary data folder instead of downloading again. Point it with
    /// PLUMO_LOCAL_FILES (a folder with engine/ and models/, default the
    /// llm-bench folder beside the repo) and PLUMO_SAMPLE (a data folder).
    /// `cargo test --lib live_private_ai -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_private_ai() {
        use crate::local::{LocalAi, Targets};
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let files = std::env::var("PLUMO_LOCAL_FILES")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| manifest.join("../../llm-bench"));
        let sample = std::env::var("PLUMO_SAMPLE")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|_| std::path::PathBuf::from(r"C:\Users\shage\Desktop\Plumo sample data"));
        let data = tempfile::tempdir().unwrap();
        let targets = Targets::default();
        let root = data.path().join("local");
        let engine_dir = root.join("engine");
        let models_dir = root.join("models");
        std::fs::create_dir_all(&engine_dir).unwrap();
        std::fs::create_dir_all(&models_dir).unwrap();
        for entry in std::fs::read_dir(files.join("engine/cpu")).unwrap() {
            let entry = entry.unwrap();
            std::fs::copy(entry.path(), engine_dir.join(entry.file_name())).unwrap();
        }
        std::fs::write(engine_dir.join(".verified"), &targets.engine.sha256).unwrap();
        let model = models_dir.join(&targets.model.file);
        std::fs::hard_link(files.join("models").join(&targets.model.file), &model)
            .or_else(|_| std::fs::copy(files.join("models").join(&targets.model.file), &model).map(|_| ()))
            .unwrap();
        std::fs::write(models_dir.join(format!("{}.verified", targets.model.file)), &targets.model.sha256).unwrap();

        let local = LocalAi::with_targets(data.path(), targets);
        assert!(local.status().ready, "the copied engine and model should count as installed");
        let status = crate::providers::status(&local).await;
        let settings = Settings::default();
        let provider = crate::providers::pick(settings.provider, settings.external.as_ref(), &status).unwrap().kind;
        assert_eq!(provider, ProviderKind::Local, "no provider chosen means the private AI");

        let cache = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let engine = Engine::open(&sample, cache.path(), &|_| {}).unwrap();
        let shared: SharedEngine = Arc::new(Mutex::new(Some(engine)));
        let mut base: Option<DashboardDoc> = None;
        for question in ["How did 2025 go compared with 2024?", "Add a breakdown by channel"] {
            let started = Instant::now();
            let view = build(
                Job {
                    engine: &shared,
                    settings: &settings,
                    provider,
                    question,
                    base: base.clone(),
                    work_root: work.path(),
                    external: None,
                    local: Some(&local),
                },
                |m| println!("  progress: {m}"),
            )
            .await
            .unwrap();
            let ran = view.data.iter().filter(|d| d.error.is_none()).count();
            println!(
                "\n{question}\n=> {} | {} widgets, {} ran | {:.1} s | {}",
                view.doc.spec.title,
                view.doc.spec.widgets.len(),
                ran,
                started.elapsed().as_secs_f64(),
                view.provider_label
            );
            for (w, d) in view.doc.spec.widgets.iter().zip(&view.data) {
                let first = d.result.as_ref().and_then(|r| r.rows.first()).map(|r| format!("{r:?}")).unwrap_or_default();
                println!("   - {:?} {} | {}", w.kind, w.title, crate::util::clip(&first, 90));
            }
            for note in &view.notes {
                println!("   note: {note}");
            }
            assert_eq!(ran, view.data.len(), "every widget should run");
            base = Some(view.doc);
        }
        local.stop().await;
        assert!(!local.is_running());
    }

    /// `cargo test -- --ignored live_build --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_build_on_samples() {
        let samples = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../samples/retail");
        let cache = tempfile::tempdir().unwrap();
        let work = tempfile::tempdir().unwrap();
        let engine = Engine::open(&samples, cache.path(), &|_| {}).unwrap();
        let shared: SharedEngine = Arc::new(Mutex::new(Some(engine)));
        let settings = Settings::default();

        let view = build(
            Job {
                engine: &shared,
                settings: &settings,
                provider: ProviderKind::Codex,
                question: "How are sales doing? Show revenue trends, regions and top products.",
                base: None,
                work_root: work.path(),
                external: None,
                local: None,
            },
            |m| println!("progress: {m}"),
        )
        .await
        .unwrap();

        println!("\n{} ({} ms)\n{}", view.doc.spec.title, view.elapsed_ms, view.doc.spec.summary);
        for (w, d) in view.doc.spec.widgets.iter().zip(&view.data) {
            let rows = d.result.as_ref().map(|r| r.rows.len()).unwrap_or(0);
            println!("- {} [{:?}] {} rows | {}", w.title, w.kind, rows, w.sql.replace('\n', " "));
        }
        for note in &view.notes {
            println!("note: {note}");
        }
        assert!(view.doc.spec.widgets.len() >= 3);
        assert!(view.data.iter().all(|d| d.error.is_none()));
    }

    fn kpi(id: &str, trend_sql: Option<&str>) -> spec::Widget {
        serde_json::from_value(serde_json::json!({
            "id": id, "type": "kpi", "title": id, "sql": "SELECT sum(amount) AS total FROM sales",
            "trend_sql": trend_sql, "y": ["total"], "format": "integer", "size": "sm"
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn a_bad_trend_is_null_and_never_fails_the_widget() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("data");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(
            folder.join("sales.csv"),
            "day,amount
2024-01-05,10
2024-02-05,20
2024-03-05,35
",
        )
        .unwrap();
        let engine = Engine::open(&folder, &root.path().join("cache"), &|_| {}).unwrap();
        let shared: SharedEngine = Arc::new(Mutex::new(Some(engine)));

        let good = "SELECT date_trunc('month', CAST(day AS DATE)) AS period, sum(amount) AS value                     FROM sales GROUP BY 1 ORDER BY 1";
        let cases = [
            ("good", Some(good), true),
            ("none", None, false),
            ("missing column", Some("SELECT nope AS period, sum(amount) AS v FROM sales GROUP BY 1"), false),
            ("one row", Some("SELECT 'all' AS period, sum(amount) AS v FROM sales"), false),
            ("text values", Some("SELECT day AS period, CAST(amount AS VARCHAR) AS v FROM sales"), false),
            ("not a select", Some("DELETE FROM sales"), false),
            ("two statements", Some("SELECT 1; SELECT 2"), false),
        ];
        let make = || DashboardSpec {
            title: "T".into(),
            summary: "S".into(),
            followups: vec![],
            plan: None,
            widgets: cases.iter().map(|(id, sql, _)| kpi(id, *sql)).collect(),
        };

        // Reopening keeps trend_sql as saved.
        let mut reopened = make();
        let data = run_widgets(&shared, &mut reopened, false).await.unwrap();
        assert_eq!(reopened, make());
        // Generating drops the ones that failed.
        let mut generated = make();
        let built = run_widgets(&shared, &mut generated, true).await.unwrap();
        for (((id, sql, works), data), (built, widget)) in
            cases.iter().zip(&data).zip(built.iter().zip(&generated.widgets))
        {
            for d in [data, built] {
                assert!(d.error.is_none() && d.result.is_some(), "{id}: the widget itself must survive");
                assert_eq!(d.trend.is_some(), *works, "{id}");
            }
            assert_eq!(widget.trend_sql.is_some(), *works && sql.is_some(), "{id}");
        }
        let trend = data[0].trend.as_ref().unwrap();
        assert_eq!(trend.columns, ["period", "value"]);
        assert_eq!(trend.rows.len(), 3);
        assert_eq!(trend.rows[2][1], serde_json::json!(35));

        let json = serde_json::to_value(&data[0]).unwrap();
        assert!(json["trend"]["rows"].is_array() && json["error"].is_null());
        assert!(serde_json::to_value(&data[1]).unwrap()["trend"].is_null());
    }
}

/// Reopens a saved dashboard with fresh numbers. No AI call.
pub async fn reopen(engine: &SharedEngine, mut doc: DashboardDoc) -> Result<DashboardView> {
    let started = Instant::now();
    let data = run_widgets(engine, &mut doc.spec, false).await?;
    let notes = data
        .iter()
        .filter_map(|d| d.error.as_ref().map(|e| format!("A widget couldn't be drawn: {}", util::clip(e, 160))))
        .collect();
    Ok(DashboardView {
        provider_label: match doc.provider.as_str() {
            "claude" => "Claude".into(),
            "local" => ProviderKind::Local.label().into(),
            "external" => ProviderKind::External.label().into(),
            _ => "ChatGPT".into(),
        },
        doc,
        data,
        elapsed_ms: started.elapsed().as_millis() as u64,
        notes,
    })
}
