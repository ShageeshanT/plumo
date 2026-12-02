//! Dashboards from a small local model: the model picks from a menu built
//! from the folder's catalog, and Plumo writes every query itself.
//! See docs/local-ai.md. (Stub: the interface is fixed; the body is being built.)

use std::future::Future;

use anyhow::{bail, Result};
use serde_json::Value;

use crate::engine::TableInfo;
use crate::spec::DashboardSpec;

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
    let _ = (tables, question, base, &ask, progress);
    bail!("The private AI planner is not built yet.")
}
