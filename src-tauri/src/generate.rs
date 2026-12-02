//! Builds a dashboard: ask the model, check its answer, run every query,
//! and give the model up to two chances to fix widgets that failed.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Result};
use serde::Serialize;

use crate::engine::{Engine, QueryResult, MAX_RESULT_ROWS};
use crate::prompt;
use crate::providers::{self, ProviderKind, Request, Turn};
use crate::spec::{self, DashboardSpec};
use crate::store::{DashboardDoc, Settings};
use crate::util;

const QUERY_TIMEOUT: Duration = Duration::from_secs(30);
const REPAIR_ROUNDS: usize = 2;

#[derive(Debug, Clone, Serialize)]
pub struct WidgetData {
    pub id: String,
    pub result: Option<QueryResult>,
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

/// Runs every widget's query and checks it can be drawn.
pub async fn run_widgets(engine: &SharedEngine, spec: &mut DashboardSpec) -> Result<Vec<WidgetData>> {
    let engine = engine.clone();
    let mut working = spec.clone();
    let (data, checked) = tokio::task::spawn_blocking(move || -> Result<(Vec<WidgetData>, DashboardSpec)> {
        let guard = engine.lock().map_err(|_| anyhow!("the data engine stopped; reopen the folder"))?;
        let engine = guard.as_ref().ok_or_else(|| anyhow!("open a folder first"))?;
        let mut data = Vec::new();
        for widget in working.widgets.iter_mut() {
            let max_rows = if widget.kind == spec::WidgetKind::Table { 500 } else { MAX_RESULT_ROWS };
            match engine.query(&widget.sql, max_rows, QUERY_TIMEOUT) {
                Ok(result) => match spec::check_result(widget, &result) {
                    Ok(()) => data.push(WidgetData { id: widget.id.clone(), result: Some(result), error: None }),
                    Err(problem) => data.push(WidgetData { id: widget.id.clone(), result: None, error: Some(problem) }),
                },
                Err(e) => data.push(WidgetData {
                    id: widget.id.clone(),
                    result: None,
                    error: Some(util::clip(&format!("{e:#}"), 500)),
                }),
            }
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
}

pub async fn build(job: Job<'_>, progress: impl Fn(String)) -> Result<DashboardView> {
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
    let mut data = run_widgets(job.engine, &mut spec).await?;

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
        let fixed_data = run_widgets(job.engine, &mut fixed).await?;
        let ok_before = data.iter().filter(|d| d.error.is_none()).count();
        let ok_after = fixed_data.iter().filter(|d| d.error.is_none()).count();
        if ok_after >= ok_before {
            spec = fixed;
            data = fixed_data;
        }
    }

    // Leave out widgets that still fail, and say so.
    let mut notes = Vec::new();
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
        let reason = notes.first().cloned().unwrap_or_default();
        bail!("None of the widgets could be drawn. {reason}");
    }
    spec.widgets = kept_widgets;

    let now = util::now_ms();
    let doc = match job.base {
        Some(mut base) => {
            base.remember_spec();
            base.history.push(question.to_string());
            base.updated_ms = now;
            base.provider = format!("{:?}", job.provider).to_lowercase();
            base.spec = spec;
            base
        }
        None => DashboardDoc {
            id: uuid::Uuid::new_v4().to_string(),
            folder,
            question: question.to_string(),
            history: Vec::new(),
            provider: format!("{:?}", job.provider).to_lowercase(),
            created_ms: now,
            updated_ms: now,
            spec,
            versions: Vec::new(),
        },
    };

    Ok(DashboardView {
        doc,
        data: kept_data,
        provider_label: label.to_string(),
        elapsed_ms: started.elapsed().as_millis() as u64,
        notes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The whole pipeline on samples/retail with a real ChatGPT call through
    /// Codex. Run `cargo run --example make_samples` first, then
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
}

/// Reopens a saved dashboard with fresh numbers. No AI call.
pub async fn reopen(engine: &SharedEngine, mut doc: DashboardDoc) -> Result<DashboardView> {
    let started = Instant::now();
    let data = run_widgets(engine, &mut doc.spec).await?;
    let notes = data
        .iter()
        .filter_map(|d| d.error.as_ref().map(|e| format!("A widget couldn't be drawn: {}", util::clip(e, 160))))
        .collect();
    Ok(DashboardView {
        provider_label: if doc.provider == "claude" { "Claude".into() } else { "ChatGPT".into() },
        doc,
        data,
        elapsed_ms: started.elapsed().as_millis() as u64,
        notes,
    })
}
