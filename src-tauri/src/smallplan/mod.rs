//! Dashboards from a small local model: the model picks from a menu built
//! from the folder's catalog, and Plumo writes every query itself.
//! See docs/local-ai.md.
//!
//! - `menu`: measures, groupings, joins, date ranges and targets, from the catalog.
//! - `plan`: the JSON schema (the menu as enums), the prompt, and reading the answer.
//! - `build`: the SQL templates that turn a plan into widgets.
//! - `dates`: periods ("now" is the latest date in the data).

use std::future::Future;

use anyhow::{anyhow, bail, Result};
use serde_json::Value;

use crate::engine::TableInfo;
use crate::spec::DashboardSpec;

mod build;
mod dates;
mod menu;
mod plan;

#[cfg(test)]
mod live;
#[cfg(test)]
mod tests;

/// One request to the model.
pub struct Ask {
    pub system: String,
    pub user: String,
    /// The JSON schema the answer must follow (enforced by the engine).
    pub schema: Value,
    pub max_tokens: u32,
}

/// The planner's result.
pub struct Planned {
    /// A v3 dashboard spec; every widget's SQL is written by Plumo.
    pub spec: DashboardSpec,
    /// Plain notes for the user, e.g. parts of the question the menu could not answer.
    pub notes: Vec<String>,
}

/// Room for a full plan (about 200 tokens written) with a wide margin.
const MAX_TOKENS: u32 = 700;

/// Plans a dashboard with a small model and writes its SQL. `base` is the
/// dashboard being changed by a follow-up request.
pub async fn build_spec<F, Fut>(
    tables: &[TableInfo],
    question: &str,
    base: Option<&DashboardSpec>,
    ask: F,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<Planned>
where
    F: Fn(Ask) -> Fut,
    Fut: Future<Output = Result<String>>,
{
    let question = question.trim();
    if question.is_empty() {
        bail!("Type a question first.");
    }
    let menu = menu::Menu::new(tables);
    if menu.measures.is_empty() {
        bail!("This folder has nothing the private AI can count or add up yet. Try ChatGPT or Claude for it.");
    }
    let system = plan::system_prompt(&menu);
    let schema = plan::schema(&menu);
    let user = match base {
        Some(base) => {
            // The stored plan, if the dashboard still is what it describes (a
            // widget removed by hand, or changed by another AI, makes it stale).
            let current = base
                .plan
                .as_ref()
                .and_then(|p| serde_json::from_value::<plan::Plan>(p.clone()).ok())
                .filter(|p| {
                    let rebuilt = build::dashboard(&menu, &build::resolve(&menu, p, &mut Vec::new()));
                    let titles = |s: &DashboardSpec| s.widgets.iter().map(|w| w.title.clone()).collect::<Vec<_>>();
                    titles(&rebuilt) == titles(base)
                })
                .unwrap_or_else(|| plan::from_widgets(&menu, base));
            plan::followup_message(&current, question)
        }
        None => plan::question_message(question),
    };

    progress(if base.is_some() { "Planning the change…".into() } else { "Planning the dashboard…".into() });
    let answer = ask(Ask { system: system.clone(), user: user.clone(), schema: schema.clone(), max_tokens: MAX_TOKENS }).await?;
    let chosen = match plan::parse(&answer) {
        Ok(p) => p,
        Err(problem) => {
            progress("The answer couldn't be read; asking again…".into());
            let again = format!("{user}\n\nYour last answer couldn't be read ({problem}). Answer with the whole plan as compact JSON.");
            let answer = ask(Ask { system, user: again, schema, max_tokens: MAX_TOKENS * 2 }).await?;
            plan::parse(&answer)
                .map_err(|p| anyhow!("The private AI's plan couldn't be read, twice ({p}). Try again, or ask a shorter question."))?
        }
    };

    progress("Writing the queries…".into());
    let mut notes = Vec::new();
    let resolved = build::resolve(&menu, &chosen, &mut notes);
    if resolved.kpis.is_empty() && resolved.trend.is_none() && resolved.charts.is_empty() {
        bail!("The private AI's plan named nothing this folder's data has. Try asking about the measures in your files.");
    }
    let mut spec = build::dashboard(&menu, &resolved);
    crate::spec::normalize(&mut spec);
    Ok(Planned { spec, notes })
}
