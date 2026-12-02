//! Claude through the Anthropic Messages API, with the user's API key.
//!
//! Anthropic doesn't allow other apps to use a Claude Pro/Max subscription
//! login, so Plumo doesn't touch Claude Code's credentials. The key lives
//! in the OS credential store (Windows Credential Manager on Windows), or in
//! the ANTHROPIC_API_KEY environment variable.
//!
//! There is no official Anthropic SDK for Rust, so this is plain HTTPS.

use std::time::Duration;

use anyhow::{anyhow, bail, Result};
use serde::Serialize;
use serde_json::{json, Value};

use super::{Role, Turn};
use crate::util::clip;

const MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";
const MODELS_URL: &str = "https://api.anthropic.com/v1/models?limit=1";
const API_VERSION: &str = "2026-10-21";
/// Server-side fallback: if the model declines, the API reruns the request
/// on a fallback model inside the same call.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
pub const DEFAULT_MODEL: &str = "claude-opus-5-5";

const KEYRING_SERVICE: &str = "Plumo";
const KEYRING_USER: &str = "anthropic_api_key";

#[derive(Debug, Clone, Serialize)]
pub struct ClaudeStatus {
    pub has_key: bool,
    /// "saved" (in the credential store) or "environment".
    pub key_source: Option<String>,
    /// Only to explain, in the app, why Claude Code's login isn't used.
    pub claude_code_installed: bool,
}

fn entry() -> Result<keyring::Entry> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| anyhow!("credential store unavailable: {e}"))
}

fn saved_key() -> Option<String> {
    entry().ok()?.get_password().ok().filter(|k| !k.trim().is_empty())
}

/// The key to use and where it came from: the saved key first, then the environment.
pub fn api_key() -> Option<(String, &'static str)> {
    if let Some(key) = saved_key() {
        return Some((key, "saved"));
    }
    std::env::var("ANTHROPIC_API_KEY").ok().filter(|k| !k.trim().is_empty()).map(|k| (k, "environment"))
}

fn claude_code_installed() -> bool {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    let on_path = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).any(|dir| names.iter().any(|n| dir.join(n).is_file())))
        .unwrap_or(false);
    on_path
        || std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .map(|home| std::path::Path::new(&home).join(".local").join("bin").join(names[0]).is_file())
            .unwrap_or(false)
}

pub async fn status() -> ClaudeStatus {
    let found = tokio::task::spawn_blocking(api_key).await.ok().flatten();
    ClaudeStatus {
        has_key: found.is_some(),
        key_source: found.map(|(_, source)| source.to_string()),
        claude_code_installed: claude_code_installed(),
    }
}

fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(Duration::from_secs(300))
        .connect_timeout(Duration::from_secs(15))
        .user_agent(concat!("Plumo/", env!("CARGO_PKG_VERSION")))
        .build()?)
}

/// Checks a key with a free call (listing models), then saves it.
pub async fn save_key(key: &str) -> Result<ClaudeStatus> {
    let key = key.trim();
    if !key.starts_with("sk-ant-") {
        bail!("That doesn't look like an Anthropic API key. Keys start with sk-ant-.");
    }
    if key.starts_with("sk-ant-oat") {
        bail!("That's a Claude subscription token, which other apps aren't allowed to use. Create an API key at platform.claude.com instead.");
    }
    let response = client()?
        .get(MODELS_URL)
        .header("x-api-key", key)
        .header("anthropic-version", API_VERSION)
        .send()
        .await
        .map_err(|e| anyhow!("couldn't reach Anthropic: {e}"))?;
    match response.status().as_u16() {
        200 => {}
        401 => bail!("Anthropic rejected that key. Check that you copied all of it."),
        403 => bail!("That key isn't allowed to use the API. Check its permissions in the Claude Console."),
        code => bail!("Anthropic answered with an error ({code}). Try again in a minute."),
    }
    let key = key.to_string();
    tokio::task::spawn_blocking(move || entry()?.set_password(&key).map_err(|e| anyhow!("couldn't save the key: {e}")))
        .await??;
    Ok(status().await)
}

pub async fn delete_key() -> Result<ClaudeStatus> {
    tokio::task::spawn_blocking(|| match entry()?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(anyhow!("couldn't remove the key: {e}")),
    })
    .await??;
    Ok(status().await)
}

fn supports_fallbacks(model: &str) -> bool {
    model.starts_with("claude-opus-5") || model.starts_with("claude-sonnet-5") || model.starts_with("claude-fable")
}

fn request_body(model: &str, system: &str, turns: &[Turn], schema: &Value) -> Value {
    let messages: Vec<Value> = turns
        .iter()
        .map(|t| {
            json!({
                "role": if t.role == Role::User { "user" } else { "assistant" },
                "content": t.text,
            })
        })
        .collect();
    let mut body = json!({
        "model": model,
        "max_tokens": 16000,
        "cache_control": { "type": "ephemeral" },
        "system": system,
        "messages": messages,
        "output_config": {
            "effort": "low",
            "format": { "type": "json_schema", "schema": schema }
        }
    });
    if supports_fallbacks(model) {
        body["fallbacks"] = json!("default");
    }
    body
}

fn api_error_message(body: &Value) -> String {
    body["error"]["message"].as_str().map(|m| clip(m, 300)).unwrap_or_else(|| "no details".into())
}

/// Sends the conversation and returns Claude's text answer.
pub async fn complete(key: &str, model: &str, system: &str, turns: &[Turn], schema: &Value) -> Result<String> {
    let model = if model.trim().is_empty() { DEFAULT_MODEL } else { model.trim() };
    let body = request_body(model, system, turns, schema);
    let client = client()?;

    let mut attempt = 0;
    let response_body: Value = loop {
        attempt += 1;
        let mut request = client
            .post(MESSAGES_URL)
            .header("x-api-key", key)
            .header("anthropic-version", API_VERSION)
            .json(&body);
        if supports_fallbacks(model) {
            request = request.header("anthropic-beta", FALLBACK_BETA);
        }
        let response = request.send().await.map_err(|e| {
            if e.is_timeout() { anyhow!("Claude didn't answer in time. Try again.") } else { anyhow!("couldn't reach Anthropic: {e}") }
        })?;
        let status = response.status().as_u16();
        let retry_after = response
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok());
        let parsed: Value = response.json().await.unwrap_or(Value::Null);
        match status {
            200 => break parsed,
            429 | 500 | 502 | 503 | 529 if attempt < 3 => {
                let wait = retry_after.unwrap_or(if status == 429 { 10 } else { 3 }).min(30);
                tokio::time::sleep(Duration::from_secs(wait)).await;
                continue;
            }
            401 => bail!("Anthropic rejected the API key. Update it in Connections."),
            403 => bail!("This API key isn't allowed to do that: {}", api_error_message(&parsed)),
            404 => bail!("The model {model} isn't available to this key: {}", api_error_message(&parsed)),
            429 => bail!("Claude's rate limit was reached. Try again in a minute."),
            529 | 500 | 502 | 503 => bail!("Claude is overloaded right now. Try again in a minute."),
            code => bail!("Claude returned an error ({code}): {}", api_error_message(&parsed)),
        }
    };

    match response_body["stop_reason"].as_str() {
        Some("refusal") => {
            let category = response_body["stop_details"]["category"].as_str().unwrap_or("policy");
            bail!("Claude declined to build this dashboard ({category}). Try rephrasing the question.");
        }
        Some("max_tokens") => bail!("Claude's answer was too long and got cut off. Ask for fewer widgets."),
        _ => {}
    }
    let text: String = response_body["content"]
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter(|b| b["type"] == "text")
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    if text.trim().is_empty() {
        bail!("Claude returned an empty answer. Try again.");
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_uses_structured_output_and_fallbacks() {
        let schema = json!({"type": "object"});
        let body = request_body("claude-opus-5-5", "sys", &[Turn::user("q"), Turn::assistant("a"), Turn::user("fix")], &schema);
        assert_eq!(body["output_config"]["format"]["type"], "json_schema");
        assert_eq!(body["output_config"]["effort"], "low");
        assert_eq!(body["fallbacks"], "default");
        assert_eq!(body["messages"][1]["role"], "assistant");
        assert!(body.get("temperature").is_none());

        let haiku = request_body("claude-haiku-5-5", "sys", &[Turn::user("q")], &schema);
        assert!(haiku.get("fallbacks").is_none());
    }
}
