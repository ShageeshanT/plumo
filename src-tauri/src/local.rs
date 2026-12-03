//! Plumo's private AI: llama.cpp's `llama-server` and Qwen3.5-4B, downloaded
//! once into the app's data folder and run on 127.0.0.1. See docs/local-ai.md.
//!
//! Layout under the app's local data folder:
//! ```text
//! local\engine\            llama-server.exe, its DLLs, and .verified (the zip's SHA-256)
//! local\models\            Qwen3.5-4B-Q4_K_M.gguf and Qwen3.5-4B-Q4_K_M.gguf.verified
//! local\*.part             downloads in progress (resumed with HTTP Range)
//! local\engine.log         the engine's output, rewritten on every start
//! ```
//! A file counts as installed only when its marker holds the expected SHA-256,
//! which is written after a full check, never because the file exists.
//!
//! The model can also come from a copy already on this computer (LM Studio's or
//! Hugging Face's cache, or a file the user downloaded or picked): it is checked
//! in full, then hard-linked into `local\models\` when it is on the same drive
//! (no extra space, the user's file is untouched) or copied otherwise.

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::sync::watch;

use crate::smallplan::Ask;
use crate::util::{clip, hide_window};

pub const MODEL_NAME: &str = "Qwen3.5-4B";
/// The model and its quantisation, as an error message names it.
const MODEL_LABEL: &str = "Qwen3.5-4B Q4_K_M";

const HEALTH_TIMEOUT: Duration = Duration::from_secs(120);
const REPORT_EVERY: Duration = Duration::from_millis(250);
/// Looking for a copy of the model on this computer stops after this long or this many entries.
const SEARCH_TIME: Duration = Duration::from_secs(2);
const SEARCH_ENTRIES: usize = 20_000;

/// One file to download and check.
#[derive(Debug, Clone)]
pub struct Target {
    pub url: String,
    /// The file name once verified (the download is `<file>.part`).
    pub file: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone)]
pub struct Targets {
    pub engine: Target,
    pub model: Target,
}

impl Default for Targets {
    fn default() -> Self {
        Targets {
            engine: Target {
                url: "https://github.com/ggml-org/llama.cpp/releases/download/b12927/llama-b12927-bin-win-cpu-x64.zip".into(),
                file: "llama-b12927-bin-win-cpu-x64.zip".into(),
                size: 25_565_576,
                sha256: "b69818710c098cb5bc8ea523916e9ea655d7247c1bd16a37853af6f81d5e018d".into(),
            },
            model: Target {
                url: "https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf".into(),
                file: "Qwen3.5-4B-Q4_K_M.gguf".into(),
                size: 2_740_937_888,
                sha256: "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4".into(),
            },
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Stage {
    Engine,
    Model,
    Verifying,
    Extracting,
    Done,
    Error,
    Cancelled,
}

/// Progress of an install; sent to the window as the `local-install` event.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LocalInstall {
    pub stage: Stage,
    pub received: u64,
    pub total: u64,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalStatus {
    pub engine_installed: bool,
    pub model_installed: bool,
    pub ready: bool,
    pub running: bool,
    pub model_name: String,
    /// Total size of the files not installed yet (0 when ready).
    pub download_bytes: u64,
    /// Bytes already in `.part` files from an interrupted download.
    pub partial_bytes: u64,
    /// Usable physical memory as Windows reports it.
    pub ram_total_gb: f64,
    pub ram_available_gb: f64,
    pub install: Option<LocalInstall>,
    /// A copy of the model found elsewhere on this computer (same name and size), which
    /// an install uses instead of downloading it. Only looked for while the model isn't installed.
    pub found_model: Option<String>,
}

/// How the model from a file on this computer was put into Plumo's folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Placement {
    /// A hard link: the same file under a second name, no extra space.
    Linked,
    Copied,
}

/// One place to look for a copy of the model.
#[derive(Debug, Clone)]
pub enum SearchRoot {
    /// A folder and how many levels of subfolders below it to enter (0 = only its own files).
    Folder(PathBuf, usize),
    /// A Hugging Face hub cache: only `models--*Qwen3.5-4B*GGUF*/snapshots/*/` inside it.
    HfHub(PathBuf),
}

/// Where to look for a copy of the model, and what never to enter.
#[derive(Debug, Clone, Default)]
pub struct Search {
    pub roots: Vec<SearchRoot>,
    /// Folders never entered (Plumo's own data folder).
    pub skip: Vec<PathBuf>,
}

/// Where to send requests to a running engine.
#[derive(Debug, Clone)]
pub struct Endpoint {
    pub base_url: String,
    pub api_key: String,
}

struct Running {
    child: tokio::process::Child,
    port: u16,
    key: String,
}

impl Running {
    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

#[derive(Default)]
struct InstallState {
    active: bool,
    last: Option<LocalInstall>,
    cancel: Option<watch::Sender<bool>>,
    task: Option<tauri::async_runtime::JoinHandle<()>>,
}

pub struct LocalAi {
    root: PathBuf,
    targets: Targets,
    engine: Mutex<Option<Running>>,
    /// Held while the engine starts, so two requests don't start two engines.
    start_lock: tokio::sync::Mutex<()>,
    install: Mutex<InstallState>,
    /// Where to look for a copy of the model; None looks nowhere.
    search: Option<Search>,
    /// The answer of the search, once made: Some(None) means nothing was found.
    /// Kept for the app session; forgotten when the private AI is removed.
    found: Mutex<Option<Option<PathBuf>>>,
    /// How the last install from a file placed the model.
    placed: Mutex<Option<Placement>>,
}

impl LocalAi {
    /// `data_dir` is the app's local data folder. Stops a llama-server left
    /// running from this folder by a crash, in the background.
    pub fn new(data_dir: &Path) -> LocalAi {
        let local = LocalAi::with_targets(data_dir, Targets::default()).with_search(default_search(data_dir));
        let exe = local.server_exe();
        std::thread::spawn(move || {
            for pid in engine_processes(&exe) {
                terminate_process(pid);
            }
        });
        local
    }

    pub fn with_targets(data_dir: &Path, targets: Targets) -> LocalAi {
        LocalAi {
            root: data_dir.join("local"),
            targets,
            engine: Mutex::new(None),
            start_lock: tokio::sync::Mutex::new(()),
            install: Mutex::new(InstallState::default()),
            search: None,
            found: Mutex::new(None),
            placed: Mutex::new(None),
        }
    }

    /// Looks for a copy of the model in these places (`new` uses `default_search`).
    pub fn with_search(mut self, search: Search) -> LocalAi {
        self.search = Some(search);
        self
    }

    // ----- paths -----

    fn engine_dir(&self) -> PathBuf {
        self.root.join("engine")
    }
    fn models_dir(&self) -> PathBuf {
        self.root.join("models")
    }
    pub fn server_exe(&self) -> PathBuf {
        self.engine_dir().join(if cfg!(windows) { "llama-server.exe" } else { "llama-server" })
    }
    fn engine_marker(&self) -> PathBuf {
        self.engine_dir().join(".verified")
    }
    fn zip_path(&self) -> PathBuf {
        self.root.join(&self.targets.engine.file)
    }
    pub fn model_path(&self) -> PathBuf {
        self.models_dir().join(&self.targets.model.file)
    }
    fn model_marker(&self) -> PathBuf {
        self.models_dir().join(format!("{}.verified", self.targets.model.file))
    }
    fn log_path(&self) -> PathBuf {
        self.root.join("engine.log")
    }

    // ----- status -----

    pub fn engine_installed(&self) -> bool {
        self.server_exe().is_file() && marker_matches(&self.engine_marker(), &self.targets.engine.sha256)
    }

    pub fn model_installed(&self) -> bool {
        let size_ok = std::fs::metadata(self.model_path()).map(|m| m.len() == self.targets.model.size).unwrap_or(false);
        size_ok && marker_matches(&self.model_marker(), &self.targets.model.sha256)
    }

    pub fn is_running(&self) -> bool {
        self.engine.lock().map(|mut e| e.as_mut().is_some_and(Running::alive)).unwrap_or(false)
    }

    /// A copy of the model elsewhere on this computer with the right name and size.
    /// Searched for once (up to about 2 seconds) and then remembered; None when the
    /// model is installed or there is nowhere to look.
    pub fn found_model(&self) -> Option<PathBuf> {
        let search = self.search.as_ref()?;
        let Ok(mut cache) = self.found.lock() else { return None };
        let target = &self.targets.model;
        let found = cache
            .get_or_insert_with(|| find_model_copy(search, &target.file, target.size, SEARCH_TIME, SEARCH_ENTRIES))
            .clone()?;
        // Cheap re-check: the file may have been moved or deleted since.
        (file_len(&found) == target.size).then_some(found)
    }

    /// Forgets a found copy (it failed the check), so the next status offers the download.
    fn forget_found(&self) {
        if let Ok(mut cache) = self.found.lock() {
            *cache = Some(None);
        }
    }

    /// How the last install from a file placed the model, if one did in this session.
    pub fn placed(&self) -> Option<Placement> {
        self.placed.lock().ok().and_then(|p| *p)
    }

    pub fn status(&self) -> LocalStatus {
        let engine_installed = self.engine_installed();
        let model_installed = self.model_installed();
        let found = if model_installed { None } else { self.found_model() };
        let partial = |t: &Target, dest: PathBuf| file_len(&part_path(&dest)).min(t.size);
        let (mut download_bytes, mut partial_bytes) = (0, 0);
        if !engine_installed {
            download_bytes += self.targets.engine.size;
            partial_bytes += partial(&self.targets.engine, self.zip_path());
        }
        if !model_installed && found.is_none() {
            download_bytes += self.targets.model.size;
            partial_bytes += partial(&self.targets.model, self.model_path());
        }
        let (total, available) = memory();
        LocalStatus {
            engine_installed,
            model_installed,
            ready: engine_installed && model_installed,
            running: self.is_running(),
            model_name: MODEL_NAME.into(),
            download_bytes,
            partial_bytes,
            ram_total_gb: gb(total),
            ram_available_gb: gb(available),
            install: self.install.lock().ok().and_then(|s| s.last.clone()),
            found_model: found.map(|p| p.to_string_lossy().into_owned()),
        }
    }

    // ----- install -----

    /// Starts the install in the background. Returns false if one is already running.
    /// `model_file` is a model file the user picked; None uses a copy found on this
    /// computer if there is one, or downloads the model.
    /// `emit` gets throttled progress and the final event; `on_done` gets whether it succeeded.
    pub fn start_install(
        self: &Arc<Self>,
        model_file: Option<PathBuf>,
        emit: Arc<dyn Fn(&LocalInstall) + Send + Sync>,
        on_done: Box<dyn FnOnce(bool) + Send>,
    ) -> bool {
        let Ok(mut state) = self.install.lock() else { return false };
        if state.active {
            return false;
        }
        let (tx, rx) = watch::channel(false);
        state.active = true;
        state.cancel = Some(tx);
        state.last = None;
        let me = self.clone();
        state.task = Some(tauri::async_runtime::spawn(async move {
            let last = me.install_from(model_file, rx, &*emit).await;
            if let Ok(mut state) = me.install.lock() {
                state.active = false;
                state.cancel = None;
                state.last = Some(last.clone());
            }
            emit(&last);
            on_done(last.stage == Stage::Done);
        }));
        true
    }

    pub fn cancel_install(&self) {
        if let Ok(state) = self.install.lock() {
            if let Some(cancel) = &state.cancel {
                let _ = cancel.send(true);
            }
        }
    }

    /// Downloads, checks and unpacks whatever is missing. Returns the final
    /// event (done, error or cancelled); `emit` gets progress (not the final event).
    pub async fn install(&self, cancel: watch::Receiver<bool>, emit: &(dyn Fn(&LocalInstall) + Send + Sync)) -> LocalInstall {
        self.install_from(None, cancel, emit).await
    }

    /// `install`, taking the model from `model_file` (a file the user picked) or, when
    /// that is None, from a copy found on this computer if there is one.
    pub async fn install_from(
        &self,
        model_file: Option<PathBuf>,
        mut cancel: watch::Receiver<bool>,
        emit: &(dyn Fn(&LocalInstall) + Send + Sync),
    ) -> LocalInstall {
        let record = |event: &LocalInstall| {
            if let Ok(mut state) = self.install.lock() {
                state.last = Some(event.clone());
            }
            emit(event);
        };
        let mut reporter = Reporter { emit: &record, last: None, every: REPORT_EVERY, current: (0, 0) };
        let outcome = self.install_inner(model_file, &mut cancel, &mut reporter).await;
        let (received, total) = reporter.current;
        match outcome {
            Ok(()) => LocalInstall { stage: Stage::Done, received: 0, total: 0, message: None },
            Err((stop, part)) => {
                let have = file_len(&part);
                let (stage, message) = match stop {
                    Stop::Cancelled if have > 0 => {
                        (Stage::Cancelled, format!("Download paused; Plumo will continue from {} next time.", format_bytes(have)))
                    }
                    Stop::Cancelled => (Stage::Cancelled, "The download was cancelled.".to_string()),
                    Stop::Failed(reason) if have > 0 => (
                        Stage::Error,
                        format!("The download stopped ({reason}); Plumo will continue from {} next time.", format_bytes(have)),
                    ),
                    Stop::Failed(reason) => (Stage::Error, format!("The download stopped ({reason}); try again.")),
                    Stop::Problem(sentence) => (Stage::Error, sentence),
                };
                LocalInstall { stage, received, total, message: Some(message) }
            }
        }
    }

    async fn install_inner(
        &self,
        model_file: Option<PathBuf>,
        cancel: &mut watch::Receiver<bool>,
        reporter: &mut Reporter<'_>,
    ) -> Result<(), (Stop, PathBuf)> {
        let no_part = PathBuf::new();

        // A model file on this computer goes first, so one that fails the check changes nothing.
        if !self.model_installed() {
            let picked = model_file.is_some();
            if let Some(source) = model_file.or_else(|| self.found_model()) {
                match self.install_model_file(&source, reporter, cancel).await {
                    Ok(placement) => {
                        if let Ok(mut placed) = self.placed.lock() {
                            *placed = Some(placement);
                        }
                    }
                    Err(stop) => {
                        if !picked && matches!(stop, Stop::Problem(_)) {
                            self.forget_found();
                        }
                        return Err((stop, no_part));
                    }
                }
            }
        }

        for dir in [self.root.clone(), self.engine_dir(), self.models_dir()] {
            std::fs::create_dir_all(&dir).map_err(|e| (Stop::Failed(io_reason(&e)), no_part.clone()))?;
        }
        let client = download_client().map_err(|e| (Stop::Failed(format!("{e:#}")), no_part.clone()))?;

        if !self.engine_installed() {
            let zip = self.zip_path();
            let part = part_path(&zip);
            fetch_verified(&client, &self.targets.engine, &zip, Stage::Engine, reporter, cancel)
                .await
                .map_err(|s| (s, part.clone()))?;
            reporter.report(Stage::Extracting, 0, 1, true);
            self.stop_now();
            let zip_for_task = zip.clone();
            let engine_dir = self.engine_dir();
            tokio::task::spawn_blocking(move || extract_engine(&zip_for_task, &engine_dir))
                .await
                .map_err(|e| (Stop::Problem(format!("Unpacking the engine failed ({e}).")), no_part.clone()))?
                .map_err(|e| (Stop::Problem(e), no_part.clone()))?;
            write_marker(&self.engine_marker(), &self.targets.engine.sha256).map_err(|e| (Stop::Failed(io_reason(&e)), no_part.clone()))?;
            let _ = std::fs::remove_file(&zip);
            reporter.report(Stage::Extracting, 1, 1, true);
        }

        if !self.model_installed() {
            let model = self.model_path();
            fetch_verified(&client, &self.targets.model, &model, Stage::Model, reporter, cancel)
                .await
                .map_err(|s| (s, part_path(&model)))?;
            write_marker(&self.model_marker(), &self.targets.model.sha256).map_err(|e| (Stop::Failed(io_reason(&e)), no_part.clone()))?;
        }
        Ok(())
    }

    /// Checks `source` in full (size, then SHA-256, with 'verifying' progress), then puts it
    /// in `local\models\`: a hard link when the drive allows it, otherwise a copy (with 'model'
    /// progress). The user's file is only read. A file that fails the check changes nothing.
    async fn install_model_file(
        &self,
        source: &Path,
        reporter: &mut Reporter<'_>,
        cancel: &mut watch::Receiver<bool>,
    ) -> Result<Placement, Stop> {
        let target = &self.targets.model;
        let wrong = |what: &str| {
            Stop::Problem(format!(
                "That file isn't {MODEL_LABEL}: its {what} doesn't match. Choose the file named {}, or download it instead.",
                target.file
            ))
        };
        let unreadable = |reason: String| {
            Stop::Problem(format!("Plumo couldn't read that file ({reason}). Choose another, or download the model instead."))
        };
        let meta = std::fs::metadata(source).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => unreadable("it isn't there any more".into()),
            kind => unreadable(kind.to_string()),
        })?;
        if !meta.is_file() || meta.len() != target.size {
            return Err(wrong("size"));
        }
        let mut hasher = Sha256::new();
        hash_file(source, target.size, &mut hasher, reporter, cancel).await.map_err(|stop| match stop {
            Stop::Failed(_) => unreadable("it couldn't be read to the end".into()),
            other => other,
        })?;
        if !hex::encode(hasher.finalize()).eq_ignore_ascii_case(&target.sha256) {
            return Err(wrong("checksum"));
        }
        reporter.report(Stage::Verifying, target.size, target.size, true);

        let failed = |e: std::io::Error| Stop::Failed(io_reason(&e));
        std::fs::create_dir_all(self.models_dir()).map_err(failed)?;
        let dest = self.model_path();
        // A link to a symbolic link (Hugging Face's cache uses them) would break if it moved: link the real file.
        let source = std::fs::canonicalize(source).unwrap_or_else(|_| source.to_path_buf());
        let placement = if std::fs::canonicalize(&dest).ok().as_deref() == Some(source.as_path()) {
            // The user picked Plumo's own copy.
            Placement::Linked
        } else {
            // Only Plumo's own file (or link) is ever removed here, never the source.
            match std::fs::remove_file(&dest) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(failed(e)),
            }
            if std::fs::hard_link(&source, &dest).is_ok() {
                Placement::Linked
            } else {
                copy_verified(&source, &dest, target, reporter, cancel).await?;
                Placement::Copied
            }
        };
        // A model download left over from before is no longer needed.
        let _ = std::fs::remove_file(part_path(&dest));
        write_marker(&self.model_marker(), &target.sha256).map_err(failed)?;
        Ok(placement)
    }

    /// Stops the engine, cancels an install, and deletes everything downloaded.
    pub async fn remove(&self) -> Result<()> {
        self.cancel_install();
        let task = self.install.lock().ok().and_then(|mut s| s.task.take());
        if let Some(task) = task {
            let _ = task.await;
        }
        self.stop().await;
        if let Ok(mut state) = self.install.lock() {
            state.last = None;
        }
        // A model that was linked from the user's own file loses only Plumo's name for it:
        // the user's file is left as it was.
        let removed = match std::fs::remove_dir_all(&self.root) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(anyhow!("Plumo couldn't delete the private AI's files: {e}")),
        };
        // Look again next time: the user's copy is still there, or may be gone.
        if let Ok(mut found) = self.found.lock() {
            *found = None;
        }
        if let Ok(mut placed) = self.placed.lock() {
            *placed = None;
        }
        removed
    }

    // ----- engine -----

    fn running_endpoint(&self) -> Option<Endpoint> {
        let mut guard = self.engine.lock().ok()?;
        let running = guard.as_mut()?;
        if running.alive() {
            Some(Endpoint { base_url: format!("http://127.0.0.1:{}/v1", running.port), api_key: running.key.clone() })
        } else {
            *guard = None;
            None
        }
    }

    /// The running engine, starting it first if needed (`on_start` is called
    /// only then). A crashed engine is started again.
    pub async fn ensure_running(&self, on_start: &(dyn Fn() + Send + Sync)) -> Result<Endpoint> {
        let _starting = self.start_lock.lock().await;
        if let Some(endpoint) = self.running_endpoint() {
            return Ok(endpoint);
        }
        if !self.engine_installed() || !self.model_installed() {
            bail!("The private AI isn't set up yet. Set it up in Settings, under AI.");
        }
        on_start();
        match self.start_once().await {
            Ok(endpoint) => Ok(endpoint),
            // Another program may have taken the port between choosing and binding it.
            Err(e) if read_log_tail(&self.log_path()).to_lowercase().contains("bind") => {
                self.start_once().await.map_err(|_| e)
            }
            Err(e) => Err(e),
        }
    }

    async fn start_once(&self) -> Result<Endpoint> {
        let port = free_port()?;
        let key = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let log = std::fs::File::create(self.log_path()).context("couldn't create the engine's log file")?;
        let threads = physical_cores().clamp(2, 8);
        let mut cmd = tokio::process::Command::new(self.server_exe());
        cmd.arg("-m")
            .arg(self.model_path())
            .args(["-c", "8192", "-np", "1", "--no-repack", "--reasoning", "off", "--jinja", "--cache-ram", "0"])
            .args(["-t", &threads.to_string()])
            .args(["--host", "127.0.0.1", "--port", &port.to_string()])
            .args(["--api-key", &key])
            .args(["-ngl", "0"])
            .current_dir(self.engine_dir())
            .stdin(Stdio::null())
            .stdout(Stdio::from(log.try_clone()?))
            .stderr(Stdio::from(log))
            .kill_on_drop(true);
        hide_window(&mut cmd);
        let child = cmd.spawn().context("Plumo couldn't start the private AI")?;
        tie_to_plumo(&child);
        *self.engine.lock().map_err(|_| anyhow!("engine state unavailable"))? = Some(Running { child, port, key: key.clone() });

        match self.wait_healthy(port).await {
            Ok(()) => Ok(Endpoint { base_url: format!("http://127.0.0.1:{port}/v1"), api_key: key }),
            Err(e) => {
                self.stop_now();
                Err(e)
            }
        }
    }

    async fn wait_healthy(&self, port: u16) -> Result<()> {
        let client = local_client(Duration::from_secs(3))?;
        let url = format!("http://127.0.0.1:{port}/health");
        let deadline = Instant::now() + HEALTH_TIMEOUT;
        loop {
            let exited = {
                let mut guard = self.engine.lock().map_err(|_| anyhow!("engine state unavailable"))?;
                guard.as_mut().map(|r| !r.alive()).unwrap_or(true)
            };
            if exited {
                let tail = read_log_tail(&self.log_path());
                let lower = tail.to_lowercase();
                if lower.contains("failed to allocate") || lower.contains("out of memory") || lower.contains("bad_alloc") {
                    bail!("The private AI stopped while starting: this computer ran out of free memory. Close some programs and try again.");
                }
                bail!("The private AI stopped while starting. Its last words: {}", clip(&tail, 400));
            }
            if let Ok(response) = client.get(&url).send().await {
                if response.status().as_u16() == 200 {
                    return Ok(());
                }
            }
            if Instant::now() >= deadline {
                bail!("The private AI didn't start within 2 minutes. Close some programs to free memory and try again.");
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
    }

    /// Stops the engine without waiting (used when the app exits).
    pub fn stop_now(&self) {
        if let Some(mut running) = self.engine.lock().ok().and_then(|mut g| g.take()) {
            let _ = running.child.start_kill();
        }
    }

    /// Stops the engine and waits until its process is gone.
    pub async fn stop(&self) {
        let running = self.engine.lock().ok().and_then(|mut g| g.take());
        if let Some(mut running) = running {
            let _ = running.child.kill().await;
        }
    }
}

// ----- downloading -----

enum Stop {
    Cancelled,
    /// Stopped by the network or disk; the `.part` is kept for resuming. A short reason.
    Failed(String),
    /// A full sentence for the user; nothing to resume.
    Problem(String),
}

/// Sends progress at most about four times a second, plus every stage change.
struct Reporter<'a> {
    emit: &'a (dyn Fn(&LocalInstall) + Send + Sync),
    last: Option<(Stage, Instant)>,
    every: Duration,
    /// The latest (received, total), reported or not.
    current: (u64, u64),
}

impl Reporter<'_> {
    fn report(&mut self, stage: Stage, received: u64, total: u64, force: bool) {
        self.current = (received, total);
        let now = Instant::now();
        let due = match self.last {
            Some((s, at)) => force || s != stage || now.duration_since(at) >= self.every,
            None => true,
        };
        if due {
            (self.emit)(&LocalInstall { stage, received, total, message: None });
            self.last = Some((stage, now));
        }
    }
}

/// Puts the engine in a Windows job object that ends it when Plumo's own process ends, for any
/// reason: closing normally, a crash, or "End task". The job's only handle is never closed, so
/// Windows closes it with Plumo's process, and the job then ends everything inside it.
#[cfg(windows)]
pub fn tie_to_plumo(child: &tokio::process::Child) {
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    static JOB: OnceLock<usize> = OnceLock::new();
    let job = *JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let size = std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
        if SetInformationJobObject(job, JobObjectExtendedLimitInformation, &info as *const _ as *const _, size) == 0 {
            return 0;
        }
        job as usize
    });
    if job == 0 {
        return; // Without a job, normal exit still stops the engine, and the next start cleans up.
    }
    if let Some(handle) = child.raw_handle() {
        unsafe {
            AssignProcessToJobObject(job as HANDLE, handle as HANDLE);
        }
    }
}

#[cfg(not(windows))]
pub fn tie_to_plumo(_child: &tokio::process::Child) {}

pub fn part_path(dest: &Path) -> PathBuf {
    let mut name = dest.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".part");
    dest.with_file_name(name)
}

fn file_len(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

fn marker_matches(marker: &Path, sha256: &str) -> bool {
    std::fs::read_to_string(marker).map(|s| s.trim().eq_ignore_ascii_case(sha256)).unwrap_or(false)
}

fn write_marker(marker: &Path, sha256: &str) -> std::io::Result<()> {
    crate::util::write_atomic(marker, sha256.as_bytes())
}

fn download_client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .user_agent(concat!("Plumo/", env!("CARGO_PKG_VERSION")))
        .build()?)
}

/// A client for the engine and other servers on this computer (never through a proxy).
fn local_client(timeout: Duration) -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder().no_proxy().timeout(timeout).connect_timeout(Duration::from_secs(3)).build()?)
}

/// "1.2 GB", "350 MB".
pub fn format_bytes(bytes: u64) -> String {
    const GB: f64 = 1024.0 * 1024.0 * 1024.0;
    const MB: f64 = 1024.0 * 1024.0;
    let b = bytes as f64;
    if b >= GB { format!("{:.1} GB", b / GB) } else { format!("{} MB", (b / MB).round().max(1.0) as u64) }
}

fn io_reason(e: &std::io::Error) -> String {
    // ERROR_HANDLE_DISK_FULL (39), ERROR_DISK_FULL (112)
    if e.kind() == std::io::ErrorKind::StorageFull || matches!(e.raw_os_error(), Some(39) | Some(112)) {
        "the disk is full".into()
    } else {
        format!("Plumo couldn't write the file ({})", e.kind())
    }
}

fn net_reason(e: &reqwest::Error) -> String {
    if e.is_connect() {
        "no internet connection".into()
    } else if e.is_timeout() {
        "the connection timed out".into()
    } else {
        "the connection was interrupted".into()
    }
}

/// "bytes 100-199/200" → (100, Some(200)).
pub fn parse_content_range(value: &str) -> Option<(u64, Option<u64>)> {
    let rest = value.trim().strip_prefix("bytes")?.trim();
    let (range, total) = rest.split_once('/')?;
    let (start, _end) = range.split_once('-')?;
    let total = total.trim().parse().ok();
    Some((start.trim().parse().ok()?, total))
}

/// Resolves when `cancel` becomes true; never if the sender is gone.
async fn cancelled(cancel: &mut watch::Receiver<bool>) {
    loop {
        if *cancel.borrow_and_update() {
            return;
        }
        if cancel.changed().await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

/// Makes sure `dest` exists and matches the target: an existing file is
/// re-checked; otherwise `<dest>.part` is downloaded (resumed), checked and renamed.
async fn fetch_verified(
    client: &reqwest::Client,
    target: &Target,
    dest: &Path,
    stage: Stage,
    reporter: &mut Reporter<'_>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), Stop> {
    if dest.is_file() {
        if file_len(dest) == target.size {
            let mut hasher = Sha256::new();
            hash_file(dest, target.size, &mut hasher, reporter, cancel).await?;
            if hex::encode(hasher.finalize()).eq_ignore_ascii_case(&target.sha256) {
                return Ok(());
            }
        }
        std::fs::remove_file(dest).map_err(|e| Stop::Failed(io_reason(&e)))?;
    }
    let part = part_path(dest);
    download(client, target, &part, stage, reporter, cancel).await?;
    reporter.report(Stage::Verifying, target.size, target.size, true);
    std::fs::rename(&part, dest).map_err(|e| Stop::Failed(io_reason(&e)))?;
    Ok(())
}

/// Reads the first `len` bytes of `path` into the hasher, reporting progress.
async fn hash_file(
    path: &Path,
    len: u64,
    hasher: &mut Sha256,
    reporter: &mut Reporter<'_>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), Stop> {
    let mut file = std::fs::File::open(path).map_err(|e| Stop::Failed(io_reason(&e)))?;
    let mut buf = vec![0u8; 4 << 20];
    let mut done = 0u64;
    reporter.report(Stage::Verifying, 0, len, true);
    while done < len {
        if *cancel.borrow() {
            return Err(Stop::Cancelled);
        }
        let want = ((len - done) as usize).min(buf.len());
        let n = file.read(&mut buf[..want]).map_err(|e| Stop::Failed(io_reason(&e)))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        done += n as u64;
        reporter.report(Stage::Verifying, done, len, false);
        tokio::task::yield_now().await;
    }
    if done != len {
        return Err(Stop::Failed("the partly downloaded file changed on disk".into()));
    }
    Ok(())
}

/// Copies `source` (already checked) to `dest` through `<dest>.part`, hashing as it
/// goes, with 'model' progress. Anything that stops it deletes the partial copy.
async fn copy_verified(
    source: &Path,
    dest: &Path,
    target: &Target,
    reporter: &mut Reporter<'_>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), Stop> {
    let part = part_path(dest);
    let copied = copy_hashing(source, &part, target, reporter, cancel).await;
    if copied.is_err() {
        let _ = std::fs::remove_file(&part);
        return copied;
    }
    std::fs::rename(&part, dest).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        Stop::Problem(format!("Plumo couldn't copy the model ({}).", io_reason(&e)))
    })
}

async fn copy_hashing(
    source: &Path,
    part: &Path,
    target: &Target,
    reporter: &mut Reporter<'_>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), Stop> {
    let write_problem = |e: std::io::Error| Stop::Problem(format!("Plumo couldn't copy the model ({}).", io_reason(&e)));
    let mut input = std::fs::File::open(source)
        .map_err(|e| Stop::Problem(format!("Plumo couldn't read that file ({}).", e.kind())))?;
    let mut output = std::io::BufWriter::with_capacity(1 << 20, std::fs::File::create(part).map_err(write_problem)?);
    let mut buf = vec![0u8; 4 << 20];
    let mut hasher = Sha256::new();
    let mut done = 0u64;
    reporter.report(Stage::Model, 0, target.size, true);
    while done < target.size {
        if *cancel.borrow() {
            return Err(Stop::Cancelled);
        }
        let want = ((target.size - done) as usize).min(buf.len());
        let n = input
            .read(&mut buf[..want])
            .map_err(|e| Stop::Problem(format!("Plumo couldn't read that file ({}).", e.kind())))?;
        if n == 0 {
            break;
        }
        output.write_all(&buf[..n]).map_err(write_problem)?;
        hasher.update(&buf[..n]);
        done += n as u64;
        reporter.report(Stage::Model, done, target.size, false);
        tokio::task::yield_now().await;
    }
    output.flush().and_then(|()| output.get_ref().sync_all()).map_err(write_problem)?;
    reporter.report(Stage::Model, done, target.size, true);
    if done != target.size || !hex::encode(hasher.finalize()).eq_ignore_ascii_case(&target.sha256) {
        return Err(Stop::Problem("The file changed while Plumo was copying it; please try again.".into()));
    }
    Ok(())
}

/// Downloads `target` into `part`, resuming what is already there, hashing as
/// it goes. On success `part` holds exactly the expected bytes. A file that
/// fails the check is deleted.
async fn download(
    client: &reqwest::Client,
    target: &Target,
    part: &Path,
    stage: Stage,
    reporter: &mut Reporter<'_>,
    cancel: &mut watch::Receiver<bool>,
) -> Result<(), Stop> {
    let mut have = file_len(part);
    if have > target.size {
        std::fs::remove_file(part).map_err(|e| Stop::Failed(io_reason(&e)))?;
        have = 0;
    }
    let mut hasher = Sha256::new();
    if have > 0 {
        hash_file(part, have, &mut hasher, reporter, cancel).await?;
    }

    let mut attempts = 0;
    while have < target.size {
        attempts += 1;
        if attempts > 3 {
            return Err(Stop::Failed("the server kept sending the file from the wrong place".into()));
        }
        let mut request = client.get(&target.url);
        if have > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={have}-"));
        }
        let mut response = tokio::select! {
            biased;
            _ = cancelled(cancel) => return Err(Stop::Cancelled),
            r = request.send() => r.map_err(|e| Stop::Failed(net_reason(&e)))?,
        };
        let status = response.status().as_u16();
        let restart = match status {
            206 => {
                let start = response
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .and_then(parse_content_range)
                    .map(|(start, _)| start);
                start != Some(have)
            }
            200 => have > 0,
            416 => {
                // The server says there's nothing after `have`: start over.
                let _ = std::fs::remove_file(part);
                have = 0;
                hasher = Sha256::new();
                continue;
            }
            code => return Err(Stop::Failed(format!("the download server answered with an error ({code})"))),
        };
        if restart {
            if status == 206 {
                // A range we didn't ask for: drop the partial file and ask for everything.
                let _ = std::fs::remove_file(part);
                have = 0;
                hasher = Sha256::new();
                continue;
            }
            have = 0;
            hasher = Sha256::new();
        }

        let file = std::fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(have == 0)
            .open(part)
            .map_err(|e| Stop::Failed(io_reason(&e)))?;
        let mut file = std::io::BufWriter::with_capacity(1 << 20, file);
        if have > 0 {
            use std::io::Seek;
            file.seek(std::io::SeekFrom::Start(have)).map_err(|e| Stop::Failed(io_reason(&e)))?;
        }
        reporter.report(stage, have, target.size, true);
        let outcome = loop {
            let chunk = tokio::select! {
                biased;
                _ = cancelled(cancel) => break Err(Stop::Cancelled),
                c = response.chunk() => c,
            };
            match chunk {
                Ok(Some(bytes)) => {
                    if have + bytes.len() as u64 > target.size {
                        drop(file);
                        let _ = std::fs::remove_file(part);
                        return Err(Stop::Problem(
                            "The downloaded file was larger than expected, so Plumo deleted it; please try again.".into(),
                        ));
                    }
                    if let Err(e) = file.write_all(&bytes) {
                        break Err(Stop::Failed(io_reason(&e)));
                    }
                    hasher.update(&bytes);
                    have += bytes.len() as u64;
                    reporter.report(stage, have, target.size, false);
                }
                Ok(None) => break Ok(()),
                Err(e) => break Err(Stop::Failed(net_reason(&e))),
            }
        };
        let flushed = file.flush().and_then(|()| file.get_ref().sync_all());
        outcome?;
        flushed.map_err(|e| Stop::Failed(io_reason(&e)))?;
        if have < target.size {
            return Err(Stop::Failed("the connection was interrupted".into()));
        }
    }

    reporter.report(stage, have, target.size, true);
    if have != target.size || !hex::encode(hasher.finalize()).eq_ignore_ascii_case(&target.sha256) {
        let _ = std::fs::remove_file(part);
        return Err(Stop::Problem("The downloaded file was damaged, so Plumo deleted it; please try again.".into()));
    }
    Ok(())
}

// ----- unpacking -----

/// The file name to extract an archive entry to, or None for an unsafe path
/// (absolute, a drive or stream, or one that climbs out with `..`).
pub fn safe_entry_name(name: &str) -> Option<&str> {
    let normal = name.trim_end_matches(['/', '\\']);
    if normal.is_empty() || name.starts_with(['/', '\\']) || name.contains(':') || name.contains('\0') {
        return None;
    }
    let parts: Vec<&str> = normal.split(['/', '\\']).collect();
    if parts.iter().any(|p| *p == "..") {
        return None;
    }
    parts.into_iter().rev().find(|p| !p.is_empty() && *p != ".")
}

/// Whether the engine needs this file: the server, its DLLs, and the licence.
fn wanted(file: &str) -> bool {
    let lower = file.to_ascii_lowercase();
    lower == "llama-server.exe" || lower == "llama-server" || lower.ends_with(".dll") || lower.starts_with("license")
}

/// Unpacks the server and its DLLs from the zip into `engine_dir`, replacing it.
fn extract_engine(zip: &Path, engine_dir: &Path) -> Result<(), String> {
    let damaged = |e: &dyn std::fmt::Display| format!("The engine download couldn't be unpacked ({e}); please try again.");
    let file = std::fs::File::open(zip).map_err(|e| damaged(&e))?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| damaged(&e))?;
    let staging = engine_dir.with_extension("new");
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| format!("Plumo couldn't unpack the engine: {}.", io_reason(&e)))?;
    let mut found_server = false;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| damaged(&e))?;
        let name = entry.name().map_err(|e| damaged(&e))?.to_string();
        let Some(file_name) = safe_entry_name(&name) else {
            let _ = std::fs::remove_dir_all(&staging);
            return Err(format!("The engine download contains an unsafe path ({}), so Plumo didn't unpack it.", clip(&name, 80)));
        };
        if entry.is_dir() || !wanted(file_name) {
            continue;
        }
        found_server |= file_name.eq_ignore_ascii_case("llama-server.exe") || file_name == "llama-server";
        let mut out = std::fs::File::create(staging.join(file_name))
            .map_err(|e| format!("Plumo couldn't unpack the engine: {}.", io_reason(&e)))?;
        std::io::copy(&mut entry, &mut out).map_err(|e| format!("Plumo couldn't unpack the engine: {}.", io_reason(&e)))?;
    }
    if !found_server {
        let _ = std::fs::remove_dir_all(&staging);
        return Err("The engine download doesn't contain llama-server; please try again.".into());
    }
    match std::fs::remove_dir_all(engine_dir) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Plumo couldn't replace the old engine ({e}); close Plumo and try again.")),
    }
    std::fs::rename(&staging, engine_dir).map_err(|e| format!("Plumo couldn't unpack the engine ({e})."))
}

// ----- finding a copy of the model -----

/// Where people keep model files: LM Studio's folders, Hugging Face's cache, and the
/// Downloads, Desktop and Documents folders (wherever Windows has them, e.g. in OneDrive).
/// Plumo's own data folder is skipped.
pub fn default_search(data_dir: &Path) -> Search {
    let home = home_dir();
    let mut roots = Vec::new();
    if let Some(home) = &home {
        roots.push(SearchRoot::Folder(home.join(".lmstudio").join("models"), 4));
        roots.push(SearchRoot::Folder(home.join(".cache").join("lm-studio").join("models"), 4));
    }
    let mut hubs: Vec<PathBuf> = Vec::new();
    if let Some(hub) = std::env::var_os("HF_HUB_CACHE") {
        hubs.push(hub.into());
    }
    if let Some(hf_home) = std::env::var_os("HF_HOME") {
        hubs.push(PathBuf::from(hf_home).join("hub"));
    }
    if let Some(home) = &home {
        hubs.push(home.join(".cache").join("huggingface").join("hub"));
    }
    let mut seen = Vec::new();
    for hub in hubs {
        let key = normalize_path(&hub.to_string_lossy());
        if !seen.contains(&key) {
            seen.push(key);
            roots.push(SearchRoot::HfHub(hub));
        }
    }
    let mut folders = Vec::new();
    for (folder, fallback) in user_folders() {
        if let Some(dir) = folder.or_else(|| home.as_ref().map(|h| h.join(fallback))) {
            let key = normalize_path(&dir.to_string_lossy());
            if !folders.contains(&key) {
                folders.push(key);
                roots.push(SearchRoot::Folder(dir, 4));
            }
        }
    }
    Search { roots, skip: vec![data_dir.to_path_buf()] }
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).map(PathBuf::from).filter(|p| !p.as_os_str().is_empty())
}

/// The Downloads, Desktop and Documents folders as Windows reports them (they can be
/// redirected), each with its usual name under the home folder as a fallback.
fn user_folders() -> [(Option<PathBuf>, &'static str); 3] {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::{FOLDERID_Desktop, FOLDERID_Documents, FOLDERID_Downloads};
        [
            (known_folder(&FOLDERID_Downloads), "Downloads"),
            (known_folder(&FOLDERID_Desktop), "Desktop"),
            (known_folder(&FOLDERID_Documents), "Documents"),
        ]
    }
    #[cfg(not(windows))]
    {
        [(None, "Downloads"), (None, "Desktop"), (None, "Documents")]
    }
}

#[cfg(windows)]
fn known_folder(id: &windows_sys::core::GUID) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::System::Com::CoTaskMemFree;
    use windows_sys::Win32::UI::Shell::SHGetKnownFolderPath;
    let mut raw: windows_sys::core::PWSTR = std::ptr::null_mut();
    // SAFETY: the shell allocates the string; it is read up to its terminating zero and
    // then freed with CoTaskMemFree, as the API requires (also when the call fails).
    unsafe {
        let hr = SHGetKnownFolderPath(id, 0, std::ptr::null_mut(), &mut raw);
        let path = if hr >= 0 && !raw.is_null() {
            let mut len = 0;
            while *raw.add(len) != 0 {
                len += 1;
            }
            Some(PathBuf::from(std::ffi::OsString::from_wide(std::slice::from_raw_parts(raw, len))))
        } else {
            None
        };
        CoTaskMemFree(raw as *const core::ffi::c_void);
        path.filter(|p| !p.as_os_str().is_empty())
    }
}

/// Stops a search after a while or a number of folder entries.
struct Budget {
    deadline: Instant,
    left: usize,
}

impl Budget {
    /// Counts one entry; false once the time or the entries are used up.
    fn spend(&mut self) -> bool {
        if self.left == 0 || Instant::now() >= self.deadline {
            return false;
        }
        self.left -= 1;
        true
    }
}

/// Looks for a file called `name` (any case) of exactly `size` bytes in the search's
/// places, shallow folders first across all of them, except that folders named like a
/// home for models ("models", "llm-bench", "LM Studio", "gguf", ...) are looked in first.
/// Only names and sizes are compared, never contents. Skips hidden folders, `node_modules`,
/// `.git`, `AppData`, the search's skip list, links to folders, and files that are only in
/// the cloud (OneDrive). Gives up after `time` or `entries` folder entries.
pub fn find_model_copy(search: &Search, name: &str, size: u64, time: Duration, entries: usize) -> Option<PathBuf> {
    let mut budget = Budget { deadline: Instant::now() + time, left: entries };
    let skip: Vec<String> = search.skip.iter().map(|p| normalize_path(&p.to_string_lossy())).collect();
    // (folder, its level below its root, how deep that root goes)
    let mut queue: VecDeque<(PathBuf, usize, usize)> = VecDeque::new();
    for root in &search.roots {
        match root {
            SearchRoot::Folder(dir, depth) => queue.push_back((dir.clone(), 0, *depth)),
            SearchRoot::HfHub(hub) => {
                for snapshot in hf_snapshots(hub, &mut budget) {
                    queue.push_back((snapshot, 0, 1));
                }
            }
        }
    }
    while let Some((dir, level, depth)) = queue.pop_front() {
        if skip.contains(&normalize_path(&dir.to_string_lossy())) {
            continue;
        }
        let Ok(listing) = std::fs::read_dir(&dir) else { continue };
        for entry in listing.flatten() {
            if !budget.spend() {
                return None;
            }
            let Ok(kind) = entry.file_type() else { continue };
            let file_name = entry.file_name();
            let file_name = file_name.to_string_lossy();
            if kind.is_dir() {
                if level < depth && !skipped_folder(&file_name, &entry) {
                    // A developer's Desktop can hold tens of thousands of entries at the
                    // depth a model folder sits, more than the budget: likely folders go first.
                    if likely_model_folder(&file_name) {
                        queue.push_front((entry.path(), level + 1, depth));
                    } else {
                        queue.push_back((entry.path(), level + 1, depth));
                    }
                }
            } else if file_name.eq_ignore_ascii_case(name) {
                let path = entry.path();
                // A symbolic link (Hugging Face's cache) is judged by the file it points to.
                let meta = if kind.is_symlink() { std::fs::metadata(&path) } else { entry.metadata() };
                if meta.is_ok_and(|m| m.is_file() && m.len() == size && !cloud_only(&m)) {
                    return Some(path);
                }
            }
        }
    }
    None
}

/// `models--*Qwen3.5-4B*GGUF*/snapshots/*/` in a Hugging Face hub cache.
fn hf_snapshots(hub: &Path, budget: &mut Budget) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(repos) = std::fs::read_dir(hub) else { return found };
    for repo in repos.flatten() {
        if !budget.spend() {
            break;
        }
        let name = repo.file_name().to_string_lossy().to_lowercase();
        let wanted = name.starts_with("models--") && name.contains(&MODEL_NAME.to_lowercase()) && name.contains("gguf");
        if !wanted || !repo.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let Ok(snapshots) = std::fs::read_dir(repo.path().join("snapshots")) else { continue };
        for snapshot in snapshots.flatten() {
            if budget.spend() && snapshot.file_type().is_ok_and(|t| t.is_dir()) {
                found.push(snapshot.path());
            }
        }
    }
    found
}

/// A folder name that suggests model files inside ("models", "llm-bench", "LM Studio", "gguf").
fn likely_model_folder(name: &str) -> bool {
    let lower = name.to_lowercase();
    ["model", "llm", "gguf", "lmstudio", "lm studio", "lm-studio", "huggingface", "hugging face", "qwen", "unsloth"]
        .iter()
        .any(|word| lower.contains(word))
}

fn skipped_folder(name: &str, entry: &std::fs::DirEntry) -> bool {
    if name.starts_with('.') || name.eq_ignore_ascii_case("node_modules") || name.eq_ignore_ascii_case("AppData") {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
        if entry.metadata().is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0) {
            return true;
        }
    }
    #[cfg(not(windows))]
    let _ = entry;
    false
}

/// A OneDrive file that is only in the cloud: reading it would download it first.
fn cloud_only(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_OFFLINE: u32 = 0x1000;
        const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x40000;
        const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x400000;
        meta.file_attributes() & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

// ----- the computer -----

fn free_port() -> Result<u16> {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").context("couldn't find a free port")?;
    Ok(listener.local_addr()?.port())
}

fn read_log_tail(path: &Path) -> String {
    let text = std::fs::read(path).map(|b| String::from_utf8_lossy(&b).to_string()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(6)..].join(" | ")
}

fn gb(bytes: u64) -> f64 {
    (bytes as f64 / (1024.0 * 1024.0 * 1024.0) * 10.0).round() / 10.0
}

/// Total and available physical memory, in bytes.
#[cfg(windows)]
pub fn memory() -> (u64, u64) {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    // SAFETY: MEMORYSTATUSEX is plain data; dwLength is set as the API requires.
    unsafe {
        let mut status: MEMORYSTATUSEX = std::mem::zeroed();
        status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        if GlobalMemoryStatusEx(&mut status) != 0 { (status.ullTotalPhys, status.ullAvailPhys) } else { (0, 0) }
    }
}

#[cfg(not(windows))]
pub fn memory() -> (u64, u64) {
    (0, 0)
}

/// Physical CPU cores (not hardware threads).
#[cfg(windows)]
pub fn physical_cores() -> usize {
    use windows_sys::Win32::System::SystemInformation::{
        GetLogicalProcessorInformation, RelationProcessorCore, SYSTEM_LOGICAL_PROCESSOR_INFORMATION,
    };
    let fallback = || std::thread::available_parallelism().map(|n| n.get() / 2).unwrap_or(4).max(1);
    let item = std::mem::size_of::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION>();
    let mut len: u32 = 0;
    // SAFETY: the first call only reports the buffer size; the second fills a buffer of that size.
    unsafe {
        GetLogicalProcessorInformation(std::ptr::null_mut(), &mut len);
        if len == 0 {
            return fallback();
        }
        let mut buf = vec![SYSTEM_LOGICAL_PROCESSOR_INFORMATION::default(); len as usize / item + 1];
        if GetLogicalProcessorInformation(buf.as_mut_ptr(), &mut len) == 0 {
            return fallback();
        }
        let cores = buf[..len as usize / item].iter().filter(|i| i.Relationship == RelationProcessorCore).count();
        if cores == 0 { fallback() } else { cores }
    }
}

#[cfg(not(windows))]
pub fn physical_cores() -> usize {
    std::thread::available_parallelism().map(|n| n.get() / 2).unwrap_or(4).max(1)
}

fn normalize_path(path: &str) -> String {
    let p = path.replace('/', "\\").to_lowercase();
    p.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(p)
}

/// Process ids of llama-server processes started from exactly this file.
#[cfg(windows)]
pub fn engine_processes(exe: &Path) -> Vec<u32> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let wanted_path = normalize_path(&exe.to_string_lossy());
    let wanted_name = exe.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut found = Vec::new();
    // SAFETY: standard Toolhelp enumeration; every handle opened here is closed here.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
            return found;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            let end = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..end]).to_lowercase();
            if name == wanted_name {
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID);
                if !process.is_null() {
                    let mut buf = [0u16; 1024];
                    let mut size = buf.len() as u32;
                    if QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut size) != 0 {
                        let path = String::from_utf16_lossy(&buf[..size as usize]);
                        if normalize_path(&path) == wanted_path {
                            found.push(entry.th32ProcessID);
                        }
                    }
                    CloseHandle(process);
                }
            }
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    found
}

#[cfg(not(windows))]
pub fn engine_processes(_exe: &Path) -> Vec<u32> {
    Vec::new()
}

#[cfg(windows)]
fn terminate_process(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    // SAFETY: opens, terminates and closes one process handle.
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if !process.is_null() {
            TerminateProcess(process, 1);
            CloseHandle(process);
        }
    }
}

#[cfg(not(windows))]
fn terminate_process(_pid: u32) {}

// ----- asking a model -----

fn strip_fences(text: &str) -> &str {
    let t = text.trim();
    let Some(rest) = t.strip_prefix("```") else { return t };
    let rest = rest.strip_prefix("json").unwrap_or(rest);
    rest.strip_suffix("```").unwrap_or(rest).trim()
}

/// The request body for one OpenAI-compatible chat completion held to `ask.schema`.
pub fn chat_body(model: &str, ask: &Ask) -> Value {
    json!({
        "model": model,
        "messages": [
            { "role": "system", "content": ask.system },
            { "role": "user", "content": ask.user },
        ],
        "temperature": 0,
        "seed": 7,
        "max_tokens": ask.max_tokens,
        "stream": false,
        "chat_template_kwargs": { "enable_thinking": false },
        "response_format": {
            "type": "json_schema",
            "json_schema": { "name": "answer", "strict": true, "schema": ask.schema },
        },
    })
}

/// One chat completion from an OpenAI-compatible server on this computer
/// (the private AI, Ollama or LM Studio), returning the message text.
pub async fn chat_json(base_url: &str, api_key: Option<&str>, model: &str, ask: Ask) -> Result<String> {
    let seconds = u64::from(ask.max_tokens) / 4 + 120;
    let client = local_client(Duration::from_secs(seconds))?;
    let mut request = client.post(format!("{}/chat/completions", base_url.trim_end_matches('/'))).json(&chat_body(model, &ask));
    if let Some(key) = api_key {
        request = request.bearer_auth(key);
    }
    let response = request.send().await.map_err(|e| {
        if e.is_timeout() {
            anyhow!("The AI on this computer didn't answer within {} minutes.", seconds.div_ceil(60))
        } else if e.is_connect() {
            anyhow!("Plumo couldn't reach the AI on this computer ({base_url}). Is it still running?")
        } else {
            anyhow!("The connection to the AI on this computer broke: {e}")
        }
    })?;
    let status = response.status().as_u16();
    let body: Value = response.json().await.map_err(|e| {
        if e.is_timeout() {
            anyhow!("The AI on this computer didn't answer within {} minutes.", seconds.div_ceil(60))
        } else {
            anyhow!("The AI on this computer sent an answer Plumo couldn't read: {e}")
        }
    })?;
    if status != 200 {
        let detail = body["error"]["message"].as_str().or(body["error"].as_str()).unwrap_or("no details");
        bail!("The AI on this computer answered with an error ({status}): {}", clip(detail, 300));
    }
    let choice = &body["choices"][0];
    let text = choice["message"]["content"].as_str().unwrap_or("");
    if choice["finish_reason"] == "length" {
        bail!("The AI's answer was too long and got cut off. Try a shorter question.");
    }
    let text = strip_fences(text);
    if text.is_empty() {
        bail!("The AI on this computer returned an empty answer. Try again.");
    }
    Ok(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::BufRead;
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A tiny HTTP/1.1 server for tests. `handler(method_path, headers, body)` returns
    /// (status, extra headers, body). One connection per request.
    struct TestServer {
        url: String,
        requests: Arc<Mutex<Vec<(String, Vec<String>, String)>>>,
    }

    type Handler = dyn Fn(&str, &[String], &str) -> (u16, Vec<String>, Vec<u8>) + Send + Sync;

    fn serve(handler: Arc<Handler>) -> TestServer {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let log = requests.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { continue };
                let handler = handler.clone();
                let log = log.clone();
                std::thread::spawn(move || {
                    let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                    let mut first = String::new();
                    if reader.read_line(&mut first).is_err() {
                        return;
                    }
                    let mut headers = Vec::new();
                    let mut length = 0usize;
                    loop {
                        let mut line = String::new();
                        if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                            break;
                        }
                        let line = line.trim().to_string();
                        if let Some(v) = line.to_lowercase().strip_prefix("content-length:") {
                            length = v.trim().parse().unwrap_or(0);
                        }
                        headers.push(line);
                    }
                    let mut body = vec![0u8; length];
                    let _ = reader.read_exact(&mut body);
                    let body = String::from_utf8_lossy(&body).to_string();
                    let target = first.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
                    log.lock().unwrap().push((target.clone(), headers.clone(), body.clone()));
                    let (status, extra, payload) = handler(&target, &headers, &body);
                    let mut head = format!("HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n", payload.len());
                    for h in extra {
                        head.push_str(&h);
                        head.push_str("\r\n");
                    }
                    head.push_str("\r\n");
                    let _ = stream.write_all(head.as_bytes());
                    for piece in payload.chunks(64 * 1024) {
                        if stream.write_all(piece).is_err() {
                            return;
                        }
                    }
                });
            }
        });
        TestServer { url, requests }
    }

    /// Serves `data` at /file with Range support, and /go redirects to it.
    fn file_server(data: Arc<Vec<u8>>, honour_range: bool) -> TestServer {
        serve(Arc::new(move |target: &str, headers: &[String], _: &str| {
            if target.ends_with("/go") {
                return (302, vec!["Location: /file".into()], vec![]);
            }
            let range = headers
                .iter()
                .find_map(|h| h.to_lowercase().strip_prefix("range: bytes=").map(|r| r.trim_end_matches('-').to_string()))
                .and_then(|s| s.parse::<usize>().ok());
            match range {
                Some(start) if honour_range => {
                    if start >= data.len() {
                        return (416, vec![], vec![]);
                    }
                    let header = format!("Content-Range: bytes {start}-{}/{}", data.len() - 1, data.len());
                    (206, vec![header], data[start..].to_vec())
                }
                _ => (200, vec![], data.to_vec()),
            }
        }))
    }

    fn sample(len: usize) -> Arc<Vec<u8>> {
        Arc::new((0..len).map(|i| (i * 31 % 251) as u8).collect())
    }

    fn target_for(url: String, data: &[u8]) -> Target {
        Target { url, file: "thing.bin".into(), size: data.len() as u64, sha256: hex::encode(Sha256::digest(data)) }
    }

    async fn run_fetch(target: &Target, dest: &Path, events: &Mutex<Vec<LocalInstall>>, cancel_after: Option<u64>) -> Result<(), Stop> {
        let (tx, mut rx) = watch::channel(false);
        let emit = |e: &LocalInstall| {
            events.lock().unwrap().push(e.clone());
            if cancel_after.is_some_and(|n| e.stage == Stage::Model && e.received >= n) {
                let _ = tx.send(true);
            }
        };
        // Report every chunk in tests.
        let mut reporter = Reporter { emit: &emit, last: None, every: Duration::ZERO, current: (0, 0) };
        fetch_verified(&download_client().unwrap(), target, dest, Stage::Model, &mut reporter, &mut rx).await
    }

    fn stop_text(r: &Result<(), Stop>) -> String {
        match r {
            Ok(()) => "ok".into(),
            Err(Stop::Cancelled) => "cancelled".into(),
            Err(Stop::Failed(s)) => format!("failed: {s}"),
            Err(Stop::Problem(s)) => format!("problem: {s}"),
        }
    }

    #[tokio::test]
    async fn downloads_through_a_redirect_and_verifies() {
        let data = sample(300_000);
        let server = file_server(data.clone(), true);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("thing.bin");
        let target = target_for(format!("{}/go", server.url), &data);
        let events = Mutex::new(Vec::new());
        let r = run_fetch(&target, &dest, &events, None).await;
        assert_eq!(stop_text(&r), "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), *data);
        assert!(!part_path(&dest).exists());
        let events = events.lock().unwrap();
        assert!(events.iter().any(|e| e.stage == Stage::Verifying && e.received == data.len() as u64));
        // Fetching again only re-checks the file on disk: no new request.
        drop(events);
        let before = server.requests.lock().unwrap().len();
        assert_eq!(stop_text(&run_fetch(&target, &dest, &Mutex::new(Vec::new()), None).await), "ok");
        assert_eq!(server.requests.lock().unwrap().len(), before);
    }

    #[tokio::test]
    async fn resumes_a_partial_download_and_hashes_both_parts() {
        let data = sample(500_000);
        let server = file_server(data.clone(), true);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("thing.bin");
        std::fs::write(part_path(&dest), &data[..123_456]).unwrap();
        let target = target_for(format!("{}/file", server.url), &data);
        let events = Mutex::new(Vec::new());
        assert_eq!(stop_text(&run_fetch(&target, &dest, &events, None).await), "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), *data);
        let requests = server.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert!(requests[0].1.iter().any(|h| h.eq_ignore_ascii_case("range: bytes=123456-")), "{:?}", requests[0].1);
        let first_model = events.lock().unwrap().iter().find(|e| e.stage == Stage::Model).cloned().unwrap();
        assert_eq!(first_model.received, 123_456);
        assert_eq!(first_model.total, 500_000);
    }

    #[tokio::test]
    async fn starts_over_when_the_server_ignores_the_range() {
        let data = sample(200_000);
        let server = file_server(data.clone(), false);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("thing.bin");
        std::fs::write(part_path(&dest), &data[..50_000]).unwrap();
        let target = target_for(format!("{}/file", server.url), &data);
        assert_eq!(stop_text(&run_fetch(&target, &dest, &Mutex::new(Vec::new()), None).await), "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), *data);
    }

    #[tokio::test]
    async fn a_damaged_or_oversized_part_is_deleted() {
        let data = sample(100_000);
        let server = file_server(data.clone(), true);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("thing.bin");
        // Wrong bytes already on disk: the resumed whole fails the check and is deleted.
        std::fs::write(part_path(&dest), vec![0u8; 10_000]).unwrap();
        let target = target_for(format!("{}/file", server.url), &data);
        let r = run_fetch(&target, &dest, &Mutex::new(Vec::new()), None).await;
        assert!(stop_text(&r).contains("damaged"), "{}", stop_text(&r));
        assert!(!part_path(&dest).exists() && !dest.exists());
        // A part longer than the file is thrown away and the download starts over.
        std::fs::write(part_path(&dest), vec![1u8; 100_001]).unwrap();
        assert_eq!(stop_text(&run_fetch(&target, &dest, &Mutex::new(Vec::new()), None).await), "ok");
        // A wrong expected hash deletes the finished download.
        let dest2 = dir.path().join("other.bin");
        let mut bad = target.clone();
        bad.sha256 = "00".repeat(32);
        let r = run_fetch(&bad, &dest2, &Mutex::new(Vec::new()), None).await;
        assert!(stop_text(&r).contains("damaged"));
        assert!(!part_path(&dest2).exists() && !dest2.exists());
    }

    #[tokio::test]
    async fn cancel_keeps_the_part_and_the_next_run_resumes() {
        let data = sample(3_000_000);
        let server = file_server(data.clone(), true);
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path().join("thing.bin");
        let target = target_for(format!("{}/file", server.url), &data);
        let r = run_fetch(&target, &dest, &Mutex::new(Vec::new()), Some(1)).await;
        assert_eq!(stop_text(&r), "cancelled");
        let kept = file_len(&part_path(&dest));
        assert!(kept > 0 && kept < data.len() as u64, "kept {kept}");
        assert_eq!(std::fs::read(part_path(&dest)).unwrap(), data[..kept as usize]);
        let events = Mutex::new(Vec::new());
        assert_eq!(stop_text(&run_fetch(&target, &dest, &events, None).await), "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), *data);
        let resumed_from = events.lock().unwrap().iter().find(|e| e.stage == Stage::Model).unwrap().received;
        assert_eq!(resumed_from, kept);
    }

    #[test]
    fn content_range_and_sizes() {
        assert_eq!(parse_content_range("bytes 100-199/200"), Some((100, Some(200))));
        assert_eq!(parse_content_range("bytes 0-0/*"), Some((0, None)));
        assert_eq!(parse_content_range("items 1-2/3"), None);
        assert_eq!(format_bytes(1_288_490_189), "1.2 GB");
        assert_eq!(format_bytes(350 * 1024 * 1024), "350 MB");
        assert_eq!(part_path(Path::new("C:/x/model.gguf")), Path::new("C:/x/model.gguf.part"));
    }

    #[test]
    fn zip_entry_paths_are_checked() {
        assert_eq!(safe_entry_name("llama-server.exe"), Some("llama-server.exe"));
        assert_eq!(safe_entry_name("build/bin/ggml.dll"), Some("ggml.dll"));
        assert_eq!(safe_entry_name("bin\\./llama.dll"), Some("llama.dll"));
        assert_eq!(safe_entry_name("bin/"), Some("bin"));
        for bad in ["../evil.dll", "a/../../evil.dll", "a\\..\\evil.dll", "/etc/evil.dll", "\\evil.dll", "C:\\evil.dll", "C:evil.dll", "x.dll:stream", ""] {
            assert_eq!(safe_entry_name(bad), None, "{bad}");
        }
    }

    fn make_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut writer = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        for (name, data) in entries {
            writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn extracts_only_the_server_and_its_dlls() {
        let dir = tempfile::tempdir().unwrap();
        let zip = dir.path().join("e.zip");
        make_zip(&zip, &[("llama-server.exe", b"exe"), ("ggml-cpu.dll", b"dll"), ("llama-cli.exe", b"no"), ("LICENSE-curl", b"l")]);
        let engine = dir.path().join("engine");
        std::fs::create_dir_all(&engine).unwrap();
        std::fs::write(engine.join("old.dll"), b"old").unwrap();
        extract_engine(&zip, &engine).unwrap();
        let mut names: Vec<String> = std::fs::read_dir(&engine).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into()).collect();
        names.sort();
        assert_eq!(names, ["LICENSE-curl", "ggml-cpu.dll", "llama-server.exe"]);

        let evil = dir.path().join("evil.zip");
        make_zip(&evil, &[("llama-server.exe", b"exe"), ("../evil.dll", b"x")]);
        let err = extract_engine(&evil, &engine).unwrap_err();
        assert!(err.contains("unsafe path"), "{err}");
        assert!(!dir.path().join("evil.dll").exists());
        assert!(engine.join("llama-server.exe").exists(), "the old engine is left alone");
        let empty = dir.path().join("empty.zip");
        make_zip(&empty, &[("readme.txt", b"x")]);
        assert!(extract_engine(&empty, &engine).unwrap_err().contains("doesn't contain"));
    }

    #[tokio::test]
    async fn full_install_from_a_local_server_writes_markers_and_status() {
        let dir = tempfile::tempdir().unwrap();
        let zip_path = dir.path().join("src.zip");
        make_zip(&zip_path, &[("llama-server.exe", b"exe"), ("ggml.dll", b"dll")]);
        let zip_bytes = Arc::new(std::fs::read(&zip_path).unwrap());
        let model_bytes = sample(400_000);
        let (zb, mb) = (zip_bytes.clone(), model_bytes.clone());
        let server = serve(Arc::new(move |target: &str, headers: &[String], _: &str| {
            if target.ends_with("/engine.zip") {
                return (200, vec![], zb.to_vec());
            }
            let start = headers
                .iter()
                .find_map(|h| h.to_lowercase().strip_prefix("range: bytes=").map(|r| r.trim_end_matches('-').to_string()))
                .and_then(|s| s.parse::<usize>().ok());
            match start {
                Some(s) => (206, vec![format!("Content-Range: bytes {s}-{}/{}", mb.len() - 1, mb.len())], mb[s..].to_vec()),
                None => (200, vec![], mb.to_vec()),
            }
        }));
        let mut targets = Targets {
            engine: target_for(format!("{}/engine.zip", server.url), &zip_bytes),
            model: target_for(format!("{}/model.gguf", server.url), &model_bytes),
        };
        targets.engine.file = "engine.zip".into();
        targets.model.file = "model.gguf".into();
        let local = LocalAi::with_targets(&dir.path().join("app"), targets);
        let status = local.status();
        assert!(!status.ready && status.download_bytes == (zip_bytes.len() + model_bytes.len()) as u64);
        assert!(status.ram_total_gb > 0.0 || cfg!(not(windows)));
        assert_eq!(status.partial_bytes, 0);

        // Half the model from an earlier run; cancel as soon as the model stage starts.
        std::fs::create_dir_all(local.models_dir()).unwrap();
        std::fs::write(part_path(&local.model_path()), &model_bytes[..150_000]).unwrap();
        let (tx, rx) = watch::channel(false);
        let stopped = local
            .install(rx, &|e| {
                if e.stage == Stage::Model {
                    let _ = tx.send(true);
                }
            })
            .await;
        assert_eq!((stopped.stage, stopped.received, stopped.total), (Stage::Cancelled, 150_000, 400_000), "{stopped:?}");
        let message = stopped.message.unwrap();
        assert!(message.contains("continue from") && message.matches(". ").count() == 0, "{message}");
        let status = local.status();
        assert!(status.engine_installed && !status.model_installed);
        assert_eq!((status.download_bytes, status.partial_bytes), (400_000, 150_000));
        assert_eq!(status.install.unwrap().stage, Stage::Model);

        let (_tx, rx) = watch::channel(false);
        let events = Mutex::new(Vec::new());
        let done = local.install(rx, &|e| events.lock().unwrap().push(e.clone())).await;
        assert_eq!(done.stage, Stage::Done, "{done:?}");
        let status = local.status();
        assert!(status.ready && status.engine_installed && status.model_installed && status.download_bytes == 0);
        assert!(!local.zip_path().exists());
        let events = events.lock().unwrap().clone();
        for s in [Stage::Model, Stage::Verifying] {
            assert!(events.iter().any(|e| e.stage == s), "{events:?}");
        }
        // The second run continued from the 150 000 bytes already there.
        assert_eq!(events.iter().find(|e| e.stage == Stage::Model).unwrap().received, 150_000);
        assert!(server.requests.lock().unwrap().iter().any(|r| r.1.iter().any(|h| h.eq_ignore_ascii_case("range: bytes=150000-"))));
        let json = serde_json::to_value(&done).unwrap();
        assert_eq!(json, json!({"stage": "done", "received": 0, "total": 0, "message": null}));

        // Existence alone is not enough: a wrong marker means not installed.
        std::fs::write(local.model_marker(), "00").unwrap();
        assert!(!local.status().model_installed);
        // ... and a re-run re-checks the file instead of downloading it again.
        let before = server.requests.lock().unwrap().len();
        let (_tx, rx) = watch::channel(false);
        assert_eq!(local.install(rx, &|_| {}).await.stage, Stage::Done);
        assert_eq!(server.requests.lock().unwrap().len(), before);
        assert!(local.status().model_installed);

        local.remove().await.unwrap();
        assert!(!dir.path().join("app").join("local").exists());
        assert!(!local.status().engine_installed);
    }

    // ----- a copy of the model already on this computer -----

    const MODEL_FILE: &str = "Qwen3.5-4B-Q4_K_M.gguf";

    fn link_or_copy(from: &Path, to: &Path) {
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        if std::fs::hard_link(from, to).is_err() {
            std::fs::copy(from, to).unwrap();
        }
    }

    #[test]
    fn the_search_finds_a_copy_by_name_and_size_only_where_it_should_look() {
        let size = Targets::default().model.size;
        let dir = tempfile::tempdir().unwrap();
        // One file of the model's exact size, without writing 2.7 GB; the rest are links to it.
        let original = dir.path().join("original.bin");
        std::fs::File::create(&original).unwrap().set_len(size).unwrap();

        let desktop = dir.path().join("Desktop");
        let data_dir = desktop.join("plumo-data");
        std::fs::create_dir_all(desktop.join("empty")).unwrap();
        std::fs::write(desktop.join("notes.txt"), b"x").unwrap();
        for skipped in [
            desktop.join("node_modules").join("pkg").join(MODEL_FILE),
            desktop.join(".hidden").join(MODEL_FILE),
            desktop.join("AppData").join(MODEL_FILE),
            data_dir.join("local").join("models").join(MODEL_FILE),
            // Five folders down: deeper than the search goes.
            desktop.join("a").join("b").join("c").join("d").join("e").join(MODEL_FILE),
            // Right size, wrong name.
            desktop.join("other").join("Qwen3.5-4B-Q8_0.gguf"),
        ] {
            link_or_copy(&original, &skipped);
        }
        // Right name, wrong size.
        std::fs::create_dir_all(desktop.join("small")).unwrap();
        std::fs::write(desktop.join("small").join(MODEL_FILE), b"not a model").unwrap();
        let search = Search { roots: vec![SearchRoot::Folder(desktop.clone(), 4)], skip: vec![data_dir.clone()] };
        let find = |s: &Search| find_model_copy(s, MODEL_FILE, size, SEARCH_TIME, SEARCH_ENTRIES);
        assert_eq!(find(&search), None);

        // Four folders down, the name in another case: found.
        let good = desktop.join("a").join("b").join("llm-bench").join("models").join("qwen3.5-4b-q4_k_m.GGUF");
        link_or_copy(&original, &good);
        assert_eq!(find(&search), Some(good.clone()));
        // Out of entries or time: gives up rather than keep looking.
        assert_eq!(find_model_copy(&search, MODEL_FILE, size, SEARCH_TIME, 3), None);
        assert_eq!(find_model_copy(&search, MODEL_FILE, size, Duration::ZERO, SEARCH_ENTRIES), None);
        // A missing folder is simply skipped.
        let with_missing = Search {
            roots: vec![SearchRoot::Folder(dir.path().join("nowhere"), 4), SearchRoot::Folder(desktop.clone(), 4)],
            skip: vec![data_dir],
        };
        assert_eq!(find(&with_missing), Some(good));

        // Hugging Face's cache: only the Qwen3.5-4B GGUF repo's snapshots are looked in.
        let hub = dir.path().join("hub");
        link_or_copy(&original, &hub.join("models--someone--Llama-3B-GGUF").join("snapshots").join("abc").join(MODEL_FILE));
        link_or_copy(&original, &hub.join("models--unsloth--Qwen3.5-4B-GGUF").join("blobs").join(MODEL_FILE));
        let hf = Search { roots: vec![SearchRoot::HfHub(hub.clone())], skip: vec![] };
        assert_eq!(find(&hf), None);
        let snapshot = hub.join("models--unsloth--Qwen3.5-4B-GGUF").join("snapshots").join("0123abcd").join(MODEL_FILE);
        link_or_copy(&original, &snapshot);
        assert_eq!(find(&hf), Some(snapshot));

        // A busy folder: 300 entries at the depth where shallow-first would look before the
        // model folder. Folders named like a model's home are looked in first, so a budget of
        // 100 entries still finds it.
        let busy = dir.path().join("Busy");
        for p in 0..10 {
            let folder = busy.join(format!("p{p}"));
            std::fs::create_dir_all(&folder).unwrap();
            for f in 0..30 {
                std::fs::write(folder.join(format!("{f}.txt")), b"").unwrap();
            }
        }
        let model = busy.join("aproject").join("llm-bench").join("models").join(MODEL_FILE);
        link_or_copy(&original, &model);
        let busy_search = Search { roots: vec![SearchRoot::Folder(busy, 4)], skip: vec![] };
        assert_eq!(find_model_copy(&busy_search, MODEL_FILE, size, SEARCH_TIME, 100), Some(model));
    }

    /// Test targets whose engine comes from a local server and whose model is `model_bytes`.
    fn engine_server_and_targets(dir: &Path, model_bytes: &[u8]) -> (TestServer, Targets, usize) {
        let zip_path = dir.join("src.zip");
        make_zip(&zip_path, &[("llama-server.exe", b"exe"), ("ggml.dll", b"dll")]);
        let zip_bytes = Arc::new(std::fs::read(&zip_path).unwrap());
        let zb = zip_bytes.clone();
        let server = serve(Arc::new(move |target: &str, _: &[String], _: &str| {
            if target.ends_with("/engine.zip") {
                (200, vec![], zb.to_vec())
            } else {
                (404, vec![], vec![])
            }
        }));
        let mut targets = Targets {
            engine: target_for(format!("{}/engine.zip", server.url), &zip_bytes),
            model: target_for(format!("{}/model.gguf", server.url), model_bytes),
        };
        targets.engine.file = "engine.zip".into();
        targets.model.file = "model.gguf".into();
        (server, targets, zip_bytes.len())
    }

    #[tokio::test]
    async fn a_model_file_that_fails_the_check_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let model = sample(200_000);
        let (server, targets, _) = engine_server_and_targets(dir.path(), &model);
        let mine = dir.path().join("mine");
        std::fs::create_dir_all(&mine).unwrap();
        let app = dir.path().join("app");
        let local = LocalAi::with_targets(&app, targets)
            .with_search(Search { roots: vec![SearchRoot::Folder(mine.clone(), 4)], skip: vec![] });

        // Picked: the right size, the wrong bytes.
        let wrong = mine.join("wrong.gguf");
        let mut bytes = model.to_vec();
        bytes[100_000] ^= 1;
        std::fs::write(&wrong, &bytes).unwrap();
        let (_tx, rx) = watch::channel(false);
        let events = Mutex::new(Vec::new());
        let end = local.install_from(Some(wrong.clone()), rx, &|e| events.lock().unwrap().push(e.clone())).await;
        assert_eq!(end.stage, Stage::Error);
        assert_eq!(
            end.message.as_deref(),
            Some("That file isn't Qwen3.5-4B Q4_K_M: its checksum doesn't match. Choose the file named model.gguf, or download it instead.")
        );
        assert!(events.lock().unwrap().iter().any(|e| e.stage == Stage::Verifying && e.total == 200_000));
        assert!(!app.join("local").exists(), "nothing is created");
        assert_eq!(std::fs::read(&wrong).unwrap(), bytes, "the user's file is untouched");
        assert!(server.requests.lock().unwrap().is_empty(), "nothing is downloaded");

        // Picked: the wrong size.
        std::fs::write(mine.join("short.gguf"), &model[..1000]).unwrap();
        let (_tx, rx) = watch::channel(false);
        let end = local.install_from(Some(mine.join("short.gguf")), rx, &|_| {}).await;
        assert!(end.message.unwrap().contains("its size doesn't match"));
        assert!(!app.join("local").exists());

        // Found by the search (right name and size) but damaged: it fails, and is then forgotten.
        std::fs::write(mine.join("model.gguf"), &bytes).unwrap();
        let status = local.status();
        assert_eq!(status.found_model.as_deref(), Some(mine.join("model.gguf").to_string_lossy().as_ref()));
        let engine_only = status.download_bytes;
        let (_tx, rx) = watch::channel(false);
        assert_eq!(local.install(rx, &|_| {}).await.stage, Stage::Error);
        assert!(!app.join("local").exists());
        let status = local.status();
        assert_eq!(status.found_model, None);
        assert_eq!(status.download_bytes, engine_only + 200_000);
        assert_eq!(std::fs::read(mine.join("model.gguf")).unwrap(), bytes);
    }

    #[tokio::test]
    async fn a_found_model_file_is_linked_and_removing_keeps_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let model = sample(300_000);
        let (server, targets, zip_len) = engine_server_and_targets(dir.path(), &model);
        let mine = dir.path().join("Downloads").join("models");
        std::fs::create_dir_all(&mine).unwrap();
        let original = mine.join("model.gguf");
        std::fs::write(&original, &*model).unwrap();
        let app = dir.path().join("app");
        let local = LocalAi::with_targets(&app, targets)
            .with_search(Search { roots: vec![SearchRoot::Folder(dir.path().join("Downloads"), 4)], skip: vec![app.clone()] });

        let status = local.status();
        assert_eq!(status.found_model.as_deref(), Some(original.to_string_lossy().as_ref()));
        assert_eq!(status.download_bytes, zip_len as u64, "only the engine is downloaded");
        let json = serde_json::to_value(&status).unwrap();
        assert!(json["found_model"].is_string());

        let (_tx, rx) = watch::channel(false);
        let events = Mutex::new(Vec::new());
        let done = local.install(rx, &|e| events.lock().unwrap().push(e.clone())).await;
        assert_eq!(done.stage, Stage::Done, "{done:?}");
        assert_eq!(local.placed(), Some(Placement::Linked));
        let status = local.status();
        assert!(status.ready && status.model_installed && status.found_model.is_none() && status.download_bytes == 0);
        assert_eq!(std::fs::read(local.model_path()).unwrap(), *model);
        let events = events.lock().unwrap().clone();
        // The model file was checked first, then only the engine was downloaded.
        let first = &events[0];
        assert_eq!((first.stage, first.total), (Stage::Verifying, 300_000));
        assert!(events.iter().any(|e| e.stage == Stage::Engine));
        assert!(!events.iter().any(|e| e.stage == Stage::Model), "a link copies nothing");
        let requests = server.requests.lock().unwrap().clone();
        assert!(requests.iter().all(|r| r.0.ends_with("/engine.zip")), "{requests:?}");

        // Removing deletes Plumo's link only.
        local.remove().await.unwrap();
        assert!(!app.join("local").exists());
        assert_eq!(std::fs::read(&original).unwrap(), *model);
        // ... and the copy is found again.
        assert_eq!(local.status().found_model.as_deref(), Some(original.to_string_lossy().as_ref()));

        // Picking Plumo's own copy of the model doesn't delete it.
        let (_tx, rx) = watch::channel(false);
        assert_eq!(local.install_from(Some(original.clone()), rx, &|_| {}).await.stage, Stage::Done);
        std::fs::write(local.model_marker(), "00").unwrap();
        let (_tx, rx) = watch::channel(false);
        assert_eq!(local.install_from(Some(local.model_path()), rx, &|_| {}).await.stage, Stage::Done);
        assert!(local.model_installed());
        assert_eq!(std::fs::read(local.model_path()).unwrap(), *model);
    }

    #[tokio::test]
    async fn a_copy_reports_model_progress_and_is_checked() {
        let dir = tempfile::tempdir().unwrap();
        let data = sample(9_000_000);
        let source = dir.path().join("source.gguf");
        std::fs::write(&source, &*data).unwrap();
        let target = target_for(String::new(), &data);
        let dest = dir.path().join("out").join("model.gguf");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        let events = Mutex::new(Vec::new());
        let emit = |e: &LocalInstall| events.lock().unwrap().push(e.clone());
        let mut reporter = Reporter { emit: &emit, last: None, every: Duration::ZERO, current: (0, 0) };
        let (_tx, mut rx) = watch::channel(false);
        let r = copy_verified(&source, &dest, &target, &mut reporter, &mut rx).await;
        assert_eq!(stop_text(&r), "ok");
        assert_eq!(std::fs::read(&dest).unwrap(), *data);
        assert!(!part_path(&dest).exists());
        let events = events.lock().unwrap().clone();
        assert!(events.iter().all(|e| e.stage == Stage::Model && e.total == 9_000_000));
        assert_eq!(events.last().unwrap().received, 9_000_000);

        // A different expected hash: the copy is deleted.
        let mut bad = target.clone();
        bad.sha256 = "00".repeat(32);
        let dest2 = dir.path().join("out").join("other.gguf");
        let mut reporter = Reporter { emit: &|_| {}, last: None, every: Duration::ZERO, current: (0, 0) };
        let r = copy_verified(&source, &dest2, &bad, &mut reporter, &mut rx).await;
        assert!(stop_text(&r).contains("changed"), "{}", stop_text(&r));
        assert!(!dest2.exists() && !part_path(&dest2).exists());
    }

    /// The real search and install against a copy of the real model on this computer,
    /// into a temporary folder (not the app's own). Downloads only the 26 MB engine.
    /// `cargo test --lib real_reuse -- --ignored --nocapture`
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn real_reuse_of_a_model_on_this_computer() {
        let dir = real_dir("reuse");
        let local = LocalAi::with_targets(&dir, Targets::default()).with_search(default_search(&dir));
        println!("search roots: {:#?}", default_search(&dir).roots);
        let t = Instant::now();
        let status = local.status();
        println!("status (first, with the search) in {} ms: {}", t.elapsed().as_millis(), serde_json::to_string(&status).unwrap());
        let found = PathBuf::from(status.found_model.clone().expect("a copy of the model should be found"));
        let t = Instant::now();
        let _ = local.status();
        println!("status (cached) in {} ms", t.elapsed().as_millis());
        let original_len = file_len(&found);

        let started = Instant::now();
        let stages = Mutex::new(Vec::<(Stage, f64)>::new());
        let (_tx, rx) = watch::channel(false);
        let done = local
            .install(rx, &|e| {
                let mut s = stages.lock().unwrap();
                let at = started.elapsed().as_secs_f64();
                match s.last_mut() {
                    Some((stage, end)) if *stage == e.stage => *end = at,
                    _ => s.push((e.stage, at)),
                }
            })
            .await;
        println!("install: {} after {:.1}s", serde_json::to_string(&done).unwrap(), started.elapsed().as_secs_f64());
        let mut from = 0.0;
        for (stage, end) in stages.lock().unwrap().iter() {
            println!("  {stage:?}: until {end:.1}s ({:.1}s)", end - from);
            from = *end;
        }
        assert_eq!(done.stage, Stage::Done);
        println!("placed: {:?}", local.placed());
        let status = local.status();
        println!("status after: {}", serde_json::to_string(&status).unwrap());
        assert!(status.model_installed && status.ready);

        let link = local.model_path();
        let before = (std::fs::metadata(&found).unwrap().modified().unwrap(), std::fs::metadata(&link).unwrap().modified().unwrap());
        println!("original and Plumo's model share one modified time (a hard link): {}", before.0 == before.1);
        if cfg!(windows) {
            let names = std::process::Command::new("fsutil").args(["hardlink", "list"]).arg(&found).output();
            if let Ok(out) = names {
                println!("names of the original file (fsutil hardlink list):\n{}", String::from_utf8_lossy(&out.stdout).trim());
            }
        }
        local.remove().await.unwrap();
        assert!(!dir.join("local").exists() && !link.exists());
        println!("after remove: {} exists = {}, {} bytes (was {original_len})", found.display(), found.exists(), file_len(&found));
        assert_eq!(file_len(&found), original_len);
        assert_eq!(std::fs::metadata(&found).unwrap().modified().unwrap(), before.0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn chat_json_sends_the_schema_and_reads_the_answer() {
        let calls = Arc::new(AtomicUsize::new(0));
        let c = calls.clone();
        let server = serve(Arc::new(move |_: &str, headers: &[String], body: &str| {
            c.fetch_add(1, Ordering::SeqCst);
            let body: Value = serde_json::from_str(body).unwrap();
            assert_eq!(body["temperature"], 0);
            assert_eq!(body["seed"], 7);
            assert_eq!(body["chat_template_kwargs"]["enable_thinking"], false);
            assert_eq!(body["response_format"]["type"], "json_schema");
            assert_eq!(body["response_format"]["json_schema"]["strict"], true);
            assert_eq!(body["response_format"]["json_schema"]["schema"]["type"], "object");
            assert!(headers.iter().any(|h| h.eq_ignore_ascii_case("authorization: Bearer k123")));
            let reply = json!({"choices": [{"message": {"content": "```json\n{\"a\": 1}\n```"}, "finish_reason": "stop"}]});
            (200, vec!["Content-Type: application/json".into()], reply.to_string().into_bytes())
        }));
        let ask = Ask { system: "s".into(), user: "u".into(), schema: json!({"type": "object"}), max_tokens: 64 };
        let text = chat_json(&format!("{}/v1", server.url), Some("k123"), "m", ask).await.unwrap();
        assert_eq!(text, "{\"a\": 1}");
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(server.requests.lock().unwrap()[0].0, "POST /v1/chat/completions");

        let failing = serve(Arc::new(|_: &str, _: &[String], _: &str| (500, vec![], br#"{"error":{"message":"boom"}}"#.to_vec())));
        let ask = Ask { system: "s".into(), user: "u".into(), schema: json!({}), max_tokens: 8 };
        let err = chat_json(&format!("{}/v1", failing.url), None, "m", ask).await.unwrap_err().to_string();
        assert!(err.contains("(500)") && err.contains("boom"), "{err}");
    }

    #[test]
    fn this_computer_reports_memory_and_cores() {
        let cores = physical_cores();
        assert!(cores >= 1);
        if cfg!(windows) {
            let (total, available) = memory();
            assert!(total > 0 && available > 0 && available <= total);
        }
    }

    // ----- real downloads; need the internet -----

    fn real_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("plumo-local-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    /// Real install into a temporary folder: download, verify, extract, start,
    /// one answer, stop. `cargo test --lib real_install -- --ignored --nocapture`
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn real_install_and_answer() {
        let dir = real_dir("install");
        let local = LocalAi::with_targets(&dir, Targets::default());
        println!("status before: {}", serde_json::to_string(&local.status()).unwrap());
        let started = Instant::now();
        let (_tx, rx) = watch::channel(false);
        let last = Mutex::new((Stage::Done, Instant::now()));
        let stage_times = Mutex::new(Vec::<(Stage, f64)>::new());
        let done = local
            .install(rx, &|e| {
                let mut l = last.lock().unwrap();
                if l.0 != e.stage {
                    stage_times.lock().unwrap().push((e.stage, started.elapsed().as_secs_f64()));
                    println!("[{:>6.1}s] stage {:?} {}/{}", started.elapsed().as_secs_f64(), e.stage, e.received, e.total);
                    *l = (e.stage, Instant::now());
                } else if l.1.elapsed() > Duration::from_secs(10) {
                    println!("[{:>6.1}s]   {:?} {} of {}", started.elapsed().as_secs_f64(), e.stage, format_bytes(e.received), format_bytes(e.total));
                    l.1 = Instant::now();
                }
            })
            .await;
        let install_secs = started.elapsed().as_secs_f64();
        println!("install result: {} after {install_secs:.1}s", serde_json::to_string(&done).unwrap());
        assert_eq!(done.stage, Stage::Done);
        let status = local.status();
        println!("status after: {}", serde_json::to_string(&status).unwrap());
        assert!(status.ready);
        println!("model file: {} bytes", file_len(&local.model_path()));
        let mut engine_files: Vec<String> = std::fs::read_dir(local.engine_dir()).unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        engine_files.sort();
        println!("engine files ({}): {}", engine_files.len(), engine_files.join(", "));

        let t = Instant::now();
        let endpoint = local.ensure_running(&|| println!("starting the engine…")).await.unwrap();
        println!("engine healthy after {:.1}s at {} with {} threads", t.elapsed().as_secs_f64(), endpoint.base_url, physical_cores().clamp(2, 8));
        assert!(local.is_running());
        let pids = engine_processes(&local.server_exe());
        println!("engine processes: {pids:?}");
        assert_eq!(pids.len(), 1);

        let schema = json!({
            "type": "object",
            "properties": {
                "measure": {"type": "string", "enum": ["revenue", "orders", "customers"]},
                "chart": {"type": "string", "enum": ["line", "bar", "kpi"]}
            },
            "required": ["measure", "chart"],
            "additionalProperties": false
        });
        let ask = Ask {
            system: "You pick a dashboard widget. Answer with JSON only.".into(),
            user: "Question: how did monthly revenue change over the year?".into(),
            schema,
            max_tokens: 64,
        };
        let t = Instant::now();
        let answer = chat_json(&endpoint.base_url, Some(&endpoint.api_key), MODEL_NAME, ask).await.unwrap();
        println!("answer in {:.1}s: {answer}", t.elapsed().as_secs_f64());
        let parsed: Value = serde_json::from_str(&answer).unwrap();
        assert!(parsed["measure"].is_string() && parsed["chart"].is_string());

        // A second ensure_running reuses the engine.
        let again = local.ensure_running(&|| panic!("must not start twice")).await.unwrap();
        assert_eq!(again.base_url, endpoint.base_url);

        local.stop().await;
        tokio::time::sleep(Duration::from_millis(500)).await;
        let left = engine_processes(&local.server_exe());
        println!("engine processes after stop: {left:?}");
        assert!(left.is_empty());
        assert!(!local.is_running());
        println!("connection_status.local: {}", serde_json::to_string(&local.status()).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!dir.exists());
    }

    /// Cancels the model download after ~200 MB, then resumes it and cancels
    /// again after ~300 MB; checks the second run continued rather than restarted.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn real_resume() {
        let dir = real_dir("resume");
        let local = LocalAi::with_targets(&dir, Targets::default());
        let cancel_at = |limit: u64| {
            let (tx, rx) = watch::channel(false);
            let first_model = Mutex::new(None::<u64>);
            (tx, rx, limit, first_model)
        };
        let (tx, rx, limit, first) = cancel_at(200 << 20);
        let t = Instant::now();
        let end = local
            .install(rx, &|e| {
                if e.stage == Stage::Model {
                    first.lock().unwrap().get_or_insert(e.received);
                    if e.received >= limit {
                        let _ = tx.send(true);
                    }
                }
            })
            .await;
        let part = part_path(&local.model_path());
        let kept = file_len(&part);
        println!("run 1: {:?} after {:.1}s; {} | part = {} bytes; model started at {:?}",
            end.stage, t.elapsed().as_secs_f64(), end.message.clone().unwrap_or_default(), kept, first.lock().unwrap());
        assert_eq!(end.stage, Stage::Cancelled);
        assert!(kept >= 200 << 20);
        println!("status between runs: {}", serde_json::to_string(&local.status()).unwrap());

        let (tx, rx, limit, first) = cancel_at(300 << 20);
        let verify_seen = Mutex::new(0u64);
        let t = Instant::now();
        let end = local
            .install(rx, &|e| {
                if e.stage == Stage::Verifying {
                    *verify_seen.lock().unwrap() = e.received;
                }
                if e.stage == Stage::Model {
                    first.lock().unwrap().get_or_insert(e.received);
                    if e.received >= limit {
                        let _ = tx.send(true);
                    }
                }
            })
            .await;
        let kept2 = file_len(&part);
        let resumed_from = first.lock().unwrap().unwrap();
        println!("run 2: {:?} after {:.1}s; re-hashed {} bytes; model resumed from {} bytes; part = {} bytes",
            end.stage, t.elapsed().as_secs_f64(), verify_seen.lock().unwrap(), resumed_from, kept2);
        assert_eq!(resumed_from, kept, "the second run must continue where the first stopped");
        assert!(kept2 > kept);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!dir.exists());
    }
}
