//! The two ways Plumo reaches an AI model:
//! - ChatGPT, through the user's own OpenAI Codex CLI and its sign-in, and
//! - Claude, through an Anthropic API key.
//!
//! Plumo never reads or copies either tool's login tokens. Codex is run as
//! a program, with its tools turned off; Claude is called with the user's key.

pub mod claude;
pub mod codex;

use std::path::Path;

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    Codex,
    Claude,
}

impl ProviderKind {
    pub fn label(self) -> &'static str {
        match self {
            ProviderKind::Codex => "ChatGPT",
            ProviderKind::Claude => "Claude",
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
    pub codex: codex::CodexStatus,
    pub claude: claude::ClaudeStatus,
}

pub async fn status() -> ConnectionStatus {
    let (codex, claude) = tokio::join!(codex::status(), claude::status());
    ConnectionStatus { codex, claude }
}

/// Which provider to use: the one chosen in settings if it's ready, else
/// whichever is ready (ChatGPT first).
pub fn pick(preferred: Option<ProviderKind>, status: &ConnectionStatus) -> Result<ProviderKind> {
    let codex_ready = status.codex.installed && status.codex.signed_in;
    let claude_ready = status.claude.has_key;
    match preferred {
        Some(ProviderKind::Codex) if codex_ready => return Ok(ProviderKind::Codex),
        Some(ProviderKind::Claude) if claude_ready => return Ok(ProviderKind::Claude),
        _ => {}
    }
    if codex_ready {
        Ok(ProviderKind::Codex)
    } else if claude_ready {
        Ok(ProviderKind::Claude)
    } else {
        bail!("Connect ChatGPT or Claude first: open Connections in the top right.")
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

/// Sends a conversation to the chosen provider and returns its final text.
pub async fn complete(kind: ProviderKind, request: Request<'_>) -> Result<String> {
    match kind {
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
