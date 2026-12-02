//! ChatGPT through the OpenAI Codex CLI.
//!
//! Plumo runs the user's own `codex exec` with its sign-in. It never reads
//! Codex's auth files. Each run uses an empty temporary folder, a read-only
//! sandbox, the user's Codex config ignored, and the shell, apps, plugins,
//! browser and web search turned off, so the model can only answer.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use super::{Role, Turn};
use crate::util::{clip, hide_window};

const RUN_TIMEOUT: Duration = Duration::from_secs(300);
const STATUS_TIMEOUT: Duration = Duration::from_secs(20);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(600);

/// Features turned off for every run. Unknown names are ignored by Codex.
const DISABLED_FEATURES: &[&str] = &[
    "shell_tool",
    "unified_exec",
    "apps",
    "plugins",
    "browser_use",
    "browser_use_external",
    "computer_use",
    "in_app_browser",
    "code_mode_host",
    "goals",
    "tool_suggest",
];

#[derive(Debug, Clone, Serialize)]
pub struct CodexStatus {
    pub installed: bool,
    pub signed_in: bool,
    pub version: Option<String>,
    pub detail: String,
}

/// How to start Codex: its own executable, or Node running the npm package's
/// entry script (what the `codex.cmd` shim does).
#[derive(Debug, Clone)]
pub struct CodexCommand {
    program: PathBuf,
    prefix: Vec<OsString>,
}

impl CodexCommand {
    fn command(&self) -> Command {
        let mut cmd = Command::new(&self.program);
        cmd.args(&self.prefix);
        hide_window(&mut cmd);
        cmd.kill_on_drop(true);
        cmd
    }
}

fn path_dirs() -> Vec<PathBuf> {
    std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default()
}

fn find_on_path(names: &[&str]) -> Option<PathBuf> {
    for dir in path_dirs() {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// From an npm shim (`codex.cmd`) to Node and the package's `bin/codex.js`.
fn from_npm_shim(shim: &Path) -> Option<CodexCommand> {
    let dir = shim.parent()?;
    let script = dir.join("node_modules").join("@openai").join("codex").join("bin").join("codex.js");
    if !script.is_file() {
        return None;
    }
    let node = [dir.join("node.exe"), dir.join("node")]
        .into_iter()
        .find(|p| p.is_file())
        .or_else(|| find_on_path(&["node.exe", "node"]))?;
    Some(CodexCommand { program: node, prefix: vec![script.into_os_string()] })
}

/// Finds Codex: PLUMO_CODEX_PATH, a codex executable on PATH, or an npm install.
pub fn locate() -> Option<CodexCommand> {
    if let Some(path) = std::env::var_os("PLUMO_CODEX_PATH").map(PathBuf::from) {
        if path.is_file() {
            return Some(CodexCommand { program: path, prefix: vec![] });
        }
    }
    if cfg!(windows) {
        if let Some(exe) = find_on_path(&["codex.exe"]) {
            return Some(CodexCommand { program: exe, prefix: vec![] });
        }
        let mut shims: Vec<PathBuf> = find_on_path(&["codex.cmd"]).into_iter().collect();
        if let Some(appdata) = std::env::var_os("APPDATA") {
            shims.push(PathBuf::from(appdata).join("npm").join("codex.cmd"));
        }
        shims.into_iter().filter(|s| s.is_file()).find_map(|s| from_npm_shim(&s))
    } else {
        find_on_path(&["codex"]).map(|p| CodexCommand { program: p, prefix: vec![] })
    }
}

async fn run_capture(cmd: &mut Command, timeout: Duration) -> Result<(bool, String)> {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let output = tokio::time::timeout(timeout, cmd.output())
        .await
        .map_err(|_| anyhow!("Codex didn't answer in time"))??;
    let mut text = String::from_utf8_lossy(&output.stdout).to_string();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Ok((output.status.success(), text))
}

pub async fn status() -> CodexStatus {
    let Some(codex) = locate() else {
        return CodexStatus {
            installed: false,
            signed_in: false,
            version: None,
            detail: "Codex isn't installed.".into(),
        };
    };
    let version = match run_capture(codex.command().arg("--version"), STATUS_TIMEOUT).await {
        Ok((true, text)) => text.lines().next().map(|l| l.trim().to_string()),
        _ => None,
    };
    match run_capture(codex.command().args(["login", "status"]), STATUS_TIMEOUT).await {
        Ok((ok, text)) => {
            let lower = text.to_lowercase();
            let signed_in = ok && lower.contains("logged in") && !lower.contains("not logged in");
            let detail = if signed_in {
                text.lines().next().unwrap_or("Signed in").trim().to_string()
            } else {
                "Codex is installed but not signed in.".into()
            };
            CodexStatus { installed: true, signed_in, version, detail }
        }
        Err(e) => CodexStatus { installed: true, signed_in: false, version, detail: format!("Couldn't check Codex: {e}") },
    }
}

/// Runs `codex login`, which opens the browser for "Sign in with ChatGPT" and
/// waits for it to finish. `on_url` gets the sign-in link if Codex prints one,
/// so the app can show it in case the browser didn't open.
pub async fn sign_in(on_url: impl Fn(String)) -> Result<CodexStatus> {
    let codex = locate().ok_or_else(|| anyhow!("Codex isn't installed."))?;
    let mut cmd = codex.command();
    cmd.arg("login").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().context("couldn't start Codex")?;
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");

    let watch = async {
        let mut out = BufReader::new(stdout).lines();
        let mut err = BufReader::new(stderr).lines();
        let mut out_done = false;
        let mut err_done = false;
        while !(out_done && err_done) {
            let line = tokio::select! {
                l = out.next_line(), if !out_done => match l { Ok(Some(l)) => Some(l), _ => { out_done = true; None } },
                l = err.next_line(), if !err_done => match l { Ok(Some(l)) => Some(l), _ => { err_done = true; None } },
            };
            if let Some(line) = line {
                if let Some(start) = line.find("https://") {
                    let url: String = line[start..].split_whitespace().next().unwrap_or("").to_string();
                    if url.contains("auth") || url.contains("openai") {
                        on_url(url);
                    }
                }
            }
        }
        child.wait().await
    };
    match tokio::time::timeout(LOGIN_TIMEOUT, watch).await {
        Ok(Ok(_)) => {}
        Ok(Err(e)) => bail!("Codex sign-in failed: {e}"),
        Err(_) => bail!("The sign-in wasn't finished within 10 minutes. Try again."),
    }
    let status = status().await;
    if !status.signed_in {
        bail!("The sign-in didn't complete. Try again, and finish it in the browser window that opens.");
    }
    Ok(status)
}

/// One prompt for `codex exec`: instructions, then the conversation so far.
fn flatten(system: &str, turns: &[Turn]) -> String {
    let mut out = String::from(system);
    out.push_str("\n\nDon't run any commands or tools. Answer only with the JSON the output schema describes.\n");
    for turn in turns {
        match turn.role {
            Role::User => out.push_str("\n=== Request ===\n"),
            Role::Assistant => out.push_str("\n=== Your previous answer ===\n"),
        }
        out.push_str(&turn.text);
        out.push('\n');
    }
    out
}

pub async fn complete(
    system: &str,
    turns: &[Turn],
    schema: &Value,
    model: Option<&str>,
    work_root: &Path,
) -> Result<String> {
    let codex = locate().ok_or_else(|| anyhow!("Codex isn't installed. Install it, or use Claude instead."))?;
    let run_dir = work_root.join("codex").join(uuid::Uuid::new_v4().to_string());
    let empty_dir = run_dir.join("work");
    std::fs::create_dir_all(&empty_dir)?;
    let schema_path = run_dir.join("schema.json");
    let out_path = run_dir.join("answer.txt");
    std::fs::write(&schema_path, serde_json::to_vec(schema)?)?;

    let result = async {
        let mut cmd = codex.command();
        cmd.arg("exec")
            .args(["--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules"])
            .args(["--sandbox", "read-only", "--color", "never"])
            .arg("-C")
            .arg(&empty_dir)
            .arg("--output-schema")
            .arg(&schema_path)
            .arg("-o")
            .arg(&out_path)
            .args(["-c", "model_reasoning_effort=\"low\"", "-c", "web_search=\"disabled\""]);
        for feature in DISABLED_FEATURES {
            cmd.args(["-c", &format!("features.{feature}=false")]);
        }
        if let Some(model) = model.filter(|m| !m.trim().is_empty()) {
            cmd.args(["-m", model.trim()]);
        }
        cmd.arg("-").current_dir(&empty_dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

        let mut child = cmd.spawn().context("couldn't start Codex")?;
        let mut stdin = child.stdin.take().expect("piped stdin");
        stdin.write_all(flatten(system, turns).as_bytes()).await?;
        stdin.shutdown().await?;
        drop(stdin);

        let output = tokio::time::timeout(RUN_TIMEOUT, child.wait_with_output())
            .await
            .map_err(|_| anyhow!("ChatGPT didn't answer within {} seconds", RUN_TIMEOUT.as_secs()))??;
        let answer = std::fs::read_to_string(&out_path).unwrap_or_default();
        if answer.trim().is_empty() {
            let mut log = String::from_utf8_lossy(&output.stderr).to_string();
            log.push_str(&String::from_utf8_lossy(&output.stdout));
            let lower = log.to_lowercase();
            if lower.contains("usage limit") || lower.contains("rate limit") || lower.contains("429") {
                bail!("ChatGPT's usage limit was reached. Try again later, or switch to Claude.");
            }
            if lower.contains("not logged in") || lower.contains("401") || lower.contains("unauthorized") {
                bail!("Codex isn't signed in anymore. Sign in again in Connections.");
            }
            let tail: Vec<&str> = log.lines().filter(|l| !l.trim().is_empty()).rev().take(6).collect();
            let tail: Vec<&str> = tail.into_iter().rev().collect();
            bail!("ChatGPT returned no answer. Codex said: {}", clip(&tail.join(" | "), 600));
        }
        Ok(answer)
    }
    .await;
    let _ = std::fs::remove_dir_all(&run_dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flattens_turns_in_order() {
        let text = flatten("SYSTEM", &[Turn::user("Q1"), Turn::assistant("{}"), Turn::user("fix it")]);
        let q = text.find("Q1").unwrap();
        let prev = text.find("Your previous answer").unwrap();
        let fix = text.find("fix it").unwrap();
        assert!(text.starts_with("SYSTEM"));
        assert!(q < prev && prev < fix);
    }

    /// Runs a real Codex call. `cargo test -- --ignored codex_live` to try it.
    #[tokio::test]
    #[ignore]
    async fn codex_live() {
        let status = status().await;
        assert!(status.installed && status.signed_in, "{status:?}");
        let work = tempfile::tempdir().unwrap();
        let schema = crate::spec::json_schema();
        let answer = complete(
            &crate::prompt::system_prompt(),
            &[Turn::user("Tables (1):\n\n\"sales\" from sales.csv, 10 rows\n  \"region\" VARCHAR\n  \"amount\" DOUBLE\n\nQuestion: total sales by region")],
            &schema,
            None,
            work.path(),
        )
        .await
        .unwrap();
        let spec = crate::spec::parse(&answer).unwrap();
        assert!(!spec.widgets.is_empty());
    }
}
