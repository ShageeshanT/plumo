//! The ways Plumo reaches an AI model:
//! - the private AI, a small model Plumo runs on this computer (`crate::local`),
//! - a model served by Ollama or LM Studio on this computer (`external`),
//! - ChatGPT, through the user's own OpenAI Codex CLI and its sign-in, and
//! - Claude, through an Anthropic API key.
//!
//! Plumo never reads or copies either cloud tool's login tokens. Codex is run as
//! a program, with its tools turned off; Claude is called with the user's key.

pub mod claude;
pub mod codex;
pub mod external;

use std::path::Path;

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::local::{LocalAi, LocalStatus};
pub use external::ExternalModel;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Local,
    External,
    Codex,
    Claude,
}

impl ProviderKind {
    /// A generic name; for External, `display_name` gives the model's label.
    pub fn label(self) -> &'static str {
        match self {
            ProviderKind::Local => "Private AI",
            ProviderKind::External => "Ollama or LM Studio",
            ProviderKind::Codex => "ChatGPT",
            ProviderKind::Claude => "Claude",
        }
    }

    /// The name shown to the user: the external model's label when there is one.
    pub fn display_name(self, external: Option<&ExternalModel>) -> String {
        match (self, external) {
            (ProviderKind::External, Some(model)) => model.label.clone(),
            _ => self.label().to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
}

/// One message of a conversation with the model.
#[derive(Debug, Clone)]
pub struct Turn {
    pub role: Role,
    pub text: String,
}

impl Turn {
    pub fn user(text: impl Into<String>) -> Self {
        Turn { role: Role::User, text: text.into() }
    }
    pub fn assistant(text: impl Into<String>) -> Self {
        Turn { role: Role::Assistant, text: text.into() }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ConnectionStatus {
    pub local: LocalStatus,
    pub codex: codex::CodexStatus,
    pub claude: claude::ClaudeStatus,
    /// Models found in Ollama or LM Studio (empty when neither is running).
    pub external: Vec<ExternalModel>,
}

/// Checks every AI at once: the private AI's files, Codex, the Claude key,
/// and Ollama and LM Studio.
pub async fn status(local: &LocalAi) -> ConnectionStatus {
    let (codex, claude, external) = tokio::join!(codex::status(), claude::status(), external::detect());
    ConnectionStatus { local: local.status(), codex, claude, external }
}

/// The provider to use, and the Ollama or LM Studio model when it's External.
#[derive(Debug, Clone, PartialEq)]
pub struct Choice {
    pub kind: ProviderKind,
    pub external: Option<ExternalModel>,
}

/// The AI the user chose in settings (none chosen means the private AI), if
/// it's ready. Never falls back to another AI: business data goes only where
/// the user said it may. When the chosen AI isn't ready, the error names it
/// and says what to do.
pub fn pick(
    preferred: Option<ProviderKind>,
    chosen_external: Option<&ExternalModel>,
    status: &ConnectionStatus,
) -> Result<Choice> {
    let only = |kind| Ok(Choice { kind, external: None });
    match preferred.unwrap_or(ProviderKind::Local) {
        ProviderKind::Local if status.local.ready => only(ProviderKind::Local),
        ProviderKind::Local => {
            bail!("The private AI isn't set up yet. Set it up from the start page, or choose another AI in Settings.")
        }
        ProviderKind::Codex if status.codex.installed && status.codex.signed_in => only(ProviderKind::Codex),
        ProviderKind::Codex if status.codex.installed => {
            bail!("ChatGPT isn't signed in. Sign in or choose another AI in Settings.")
        }
        ProviderKind::Codex => {
            bail!("ChatGPT needs the Codex app, which isn't installed. Install it or choose another AI in Settings.")
        }
        ProviderKind::Claude if status.claude.has_key => only(ProviderKind::Claude),
        ProviderKind::Claude => bail!("Claude needs an API key. Add one or choose another AI in Settings."),
        ProviderKind::External => {
            let Some(chosen) = chosen_external else {
                bail!("No Ollama or LM Studio model is selected. Choose one in Settings.")
            };
            match status.external.iter().find(|m| m.same_as(chosen)) {
                Some(model) => Ok(Choice { kind: ProviderKind::External, external: Some(model.clone()) }),
                None => {
                    let app = match chosen.kind {
                        external::ExternalKind::Ollama => "Ollama",
                        external::ExternalKind::Lmstudio => "LM Studio",
                    };
                    bail!("The selected {app} model isn't running. Start {app} or choose another AI in Settings.")
                }
            }
        }
    }
}

pub struct Request<'a> {
    pub system: &'a str,
    pub turns: &'a [Turn],
    pub schema: &'a Value,
    pub claude_model: &'a str,
    pub codex_model: Option<&'a str>,
    pub work_root: &'a Path,
}

/// Sends a conversation to the chosen cloud provider and returns its final text.
/// (The private AI and Ollama/LM Studio plan through `crate::smallplan` instead.)
pub async fn complete(kind: ProviderKind, request: Request<'_>) -> Result<String> {
    match kind {
        ProviderKind::Local | ProviderKind::External => {
            bail!("The private AI and Ollama/LM Studio plan dashboards through the small-model planner.")
        }
        ProviderKind::Codex => {
            codex::complete(request.system, request.turns, request.schema, request.codex_model, request.work_root).await
        }
        ProviderKind::Claude => {
            let Some((key, _)) = claude::api_key() else {
                bail!("Add your Anthropic API key in Connections to use Claude.")
            };
            claude::complete(&key, request.claude_model, request.system, request.turns, request.schema).await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use external::ExternalKind;

    fn status(local: bool, codex: bool, claude: bool, external: &[&str]) -> ConnectionStatus {
        ConnectionStatus {
            local: LocalStatus {
                engine_installed: local,
                model_installed: local,
                ready: local,
                running: false,
                model_name: "Qwen3.5-4B".into(),
                download_bytes: 0,
                partial_bytes: 0,
                ram_total_gb: 8.0,
                ram_available_gb: 4.0,
                install: None,
                found_model: None,
            },
            codex: codex::CodexStatus { installed: true, signed_in: codex, version: None, detail: String::new() },
            claude: claude::ClaudeStatus { has_key: claude, key_source: None, claude_code_installed: false },
            external: external
                .iter()
                .map(|m| ExternalModel {
                    kind: ExternalKind::Ollama,
                    base_url: "http://127.0.0.1:11434/v1".into(),
                    model: m.to_string(),
                    label: format!("Ollama · {m}"),
                })
                .collect(),
        }
    }

    fn kind(choice: Result<Choice>) -> ProviderKind {
        choice.unwrap().kind
    }

    fn error(choice: Result<Choice>) -> String {
        choice.unwrap_err().to_string()
    }

    #[test]
    fn pick_uses_only_the_chosen_ai_and_never_falls_back() {
        use ProviderKind::*;
        let all = status(true, true, true, &["a", "b"]);
        let chosen_b = all.external[1].clone();
        // None chosen means the private AI.
        assert_eq!(kind(pick(None, None, &all)), Local);
        assert_eq!(kind(pick(Some(Local), None, &all)), Local);
        assert_eq!(kind(pick(Some(Claude), None, &all)), Claude);
        assert_eq!(kind(pick(Some(Codex), None, &all)), Codex);
        let ext = pick(Some(External), Some(&chosen_b), &all).unwrap();
        assert_eq!((ext.kind, ext.external.unwrap().model.as_str()), (External, "b"));

        // The chosen AI isn't ready: an error naming it, even when others are ready.
        let others_ready = status(false, true, true, &["a", "b"]);
        let e = error(pick(None, None, &others_ready));
        assert!(e.starts_with("The private AI isn't set up yet") && e.contains("Settings"), "{e}");
        assert!(error(pick(Some(Local), None, &others_ready)).contains("private AI"));
        let e = error(pick(Some(Codex), None, &status(true, false, true, &["a"])));
        assert_eq!(e, "ChatGPT isn't signed in. Sign in or choose another AI in Settings.");
        let mut no_codex = status(true, false, true, &[]);
        no_codex.codex.installed = false;
        assert!(error(pick(Some(Codex), None, &no_codex)).contains("isn't installed"));
        assert!(error(pick(Some(Claude), None, &status(true, true, false, &["a"]))).starts_with("Claude needs an API key"));
        let e = error(pick(Some(External), Some(&chosen_b), &status(true, true, true, &["a"])));
        assert_eq!(e, "The selected Ollama model isn't running. Start Ollama or choose another AI in Settings.");
        // External without a model picked: no guessing among the served ones.
        assert!(error(pick(Some(External), None, &all)).contains("Choose one in Settings"));
    }

    #[test]
    fn provider_names_serialise_as_the_window_expects() {
        assert_eq!(serde_json::to_value(ProviderKind::Local).unwrap(), "local");
        assert_eq!(serde_json::to_value(ProviderKind::External).unwrap(), "external");
        assert_eq!(serde_json::from_value::<ProviderKind>("codex".into()).unwrap(), ProviderKind::Codex);
        let model = status(false, false, false, &["m"]).external[0].clone();
        assert_eq!(ProviderKind::External.display_name(Some(&model)), "Ollama · m");
        assert_eq!(ProviderKind::Local.display_name(None), "Private AI");
        let json = serde_json::to_value(status(true, true, true, &["m"])).unwrap();
        for key in ["local", "codex", "claude", "external"] {
            assert!(json.get(key).is_some(), "{key}");
        }
        assert_eq!(json["local"]["install"], serde_json::Value::Null);
    }
}

#[cfg(test)]
mod live {
    /// Prints what `connection_status` returns on this computer, for the app's
    /// real data folder (read only). `cargo test --lib print_connection_status -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn print_connection_status() {
        let data = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap()).join("dev.plumo.app");
        let local = crate::local::LocalAi::with_targets(&data, Default::default());
        let started = std::time::Instant::now();
        let status = super::status(&local).await;
        println!("{}", serde_json::to_string_pretty(&status).unwrap());
        println!("took {} ms", started.elapsed().as_millis());
    }
}
