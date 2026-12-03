//! The commands the window calls (through `invoke`), and the app's state.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::engine::{Engine, FolderInfo, TablePreview, MAX_RESULT_ROWS};
use crate::generate::{self, DashboardView, SharedEngine};
use crate::local::{LocalAi, LocalInstall, LocalStatus};
use crate::providers::{self, claude, codex, ConnectionStatus, ProviderKind};
use crate::store::{DashboardMeta, Settings, Store};
use crate::{spec, util, watch::FolderWatch};

#[tauri::command]
pub async fn copy_chart(chart: crate::clipboard::ChartCopy) -> Reply<()> {
    tauri::async_runtime::spawn_blocking(move || crate::clipboard::copy(&chart).map_err(err))
        .await.map_err(|e| e.to_string())?
}

pub struct AppState {
    engine: SharedEngine,
    store: Store,
    settings: Mutex<Settings>,
    cache_root: PathBuf,
    work_root: PathBuf,
    /// One dashboard build at a time.
    building: tokio::sync::Mutex<()>,
    watcher: Mutex<Option<FolderWatch>>,
    /// The private AI: its files, install and engine.
    pub local: Arc<LocalAi>,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> anyhow::Result<AppState> {
        let store = Store::new(data_dir.clone())?;
        let settings = store.load_settings();
        let work_root = data_dir.join("work");
        let _ = std::fs::remove_dir_all(&work_root);
        Ok(AppState {
            engine: Arc::new(Mutex::new(None)),
            store,
            settings: Mutex::new(settings),
            cache_root: data_dir.join("cache"),
            work_root,
            building: tokio::sync::Mutex::new(()),
            watcher: Mutex::new(None),
            local: Arc::new(LocalAi::new(&data_dir)),
        })
    }

    fn settings(&self) -> Settings {
        self.settings.lock().map(|s| s.clone()).unwrap_or_default()
    }

    fn folder_key(&self) -> Result<String, String> {
        let guard = self.engine.lock().map_err(|_| "the data engine stopped".to_string())?;
        guard.as_ref().map(|e| e.key().to_string()).ok_or_else(|| "Open a folder first.".to_string())
    }
}

type Reply<T> = Result<T, String>;

fn err(e: anyhow::Error) -> String {
    format!("{e:#}")
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Reply<Settings> {
    Ok(state.settings())
}

#[tauri::command]
pub async fn save_settings(state: State<'_, AppState>, settings: Settings) -> Reply<Settings> {
    let mut current = state.settings.lock().map_err(|_| "settings unavailable")?;
    let mut merged = settings;
    if merged.claude_model.trim().is_empty() {
        merged.claude_model = claude::DEFAULT_MODEL.into();
    }
    merged.codex_model = merged.codex_model.filter(|m| !m.trim().is_empty());
    // The folder is remembered by open_folder, not by the window.
    merged.last_folder = current.last_folder.clone();
    merged.recent_folders = current.recent_folders.clone();
    merged.pinned_dashboards = current.pinned_dashboards.clone();
    state.store.save_settings(&merged).map_err(err)?;
    *current = merged.clone();
    Ok(merged)
}

#[tauri::command]
pub async fn connection_status(state: State<'_, AppState>) -> Reply<ConnectionStatus> {
    Ok(providers::status(&state.local).await)
}

/// While the model isn't installed, the first call looks for a copy of it on this
/// computer (up to about 2 seconds); the answer is kept for the session.
#[tauri::command]
pub async fn local_status(state: State<'_, AppState>) -> Reply<LocalStatus> {
    let local = state.local.clone();
    tokio::task::spawn_blocking(move || local.status()).await.map_err(|e| e.to_string())
}

/// Starts setting up the private AI in the background; progress arrives as
/// `local-install` events (a LocalInstall as JSON text). `model_path` is a model file the
/// user picked; null uses the copy in `LocalStatus.found_model` if there is one, or downloads it.
#[tauri::command]
pub async fn install_local(app: AppHandle, state: State<'_, AppState>, model_path: Option<String>) -> Reply<()> {
    let model_file = model_path.filter(|p| !p.trim().is_empty()).map(PathBuf::from);
    let events = app.clone();
    let emit = Arc::new(move |event: &LocalInstall| {
        if let Ok(json) = serde_json::to_string(event) {
            let _ = events.emit("local-install", json);
        }
    });
    let on_done = Box::new(move |ok: bool| {
        if !ok {
            return;
        }
        // Installed: the first-run prompt is answered, and with no AI chosen yet, this is it.
        let state = app.state::<AppState>();
        if let Ok(mut settings) = state.settings.lock() {
            let mut updated = settings.clone();
            updated.local_prompt_dismissed = true;
            if updated.provider.is_none() {
                updated.provider = Some(ProviderKind::Local);
            }
            if state.store.save_settings(&updated).is_ok() {
                *settings = updated;
            }
        }
    });
    state.local.start_install(model_file, emit, on_done);
    Ok(())
}

#[tauri::command]
pub async fn cancel_local_install(state: State<'_, AppState>) -> Reply<()> {
    state.local.cancel_install();
    Ok(())
}

/// Stops the engine and deletes the downloaded engine and model.
#[tauri::command]
pub async fn remove_local(state: State<'_, AppState>) -> Reply<LocalStatus> {
    state.local.remove().await.map_err(err)?;
    Ok(state.local.status())
}

#[tauri::command]
pub async fn codex_sign_in(app: AppHandle) -> Reply<codex::CodexStatus> {
    codex::sign_in(|url| {
        let _ = app.emit("codex-login-url", url);
    })
    .await
    .map_err(err)
}

#[tauri::command]
pub async fn save_claude_key(key: String) -> Reply<claude::ClaudeStatus> {
    claude::save_key(&key).await.map_err(err)
}

#[tauri::command]
pub async fn remove_claude_key() -> Reply<claude::ClaudeStatus> {
    claude::delete_key().await.map_err(err)
}

async fn load_folder(app: &AppHandle, state: &AppState, path: PathBuf) -> Reply<FolderInfo> {
    let engine = state.engine.clone();
    let cache_root = state.cache_root.clone();
    let app_for_progress = app.clone();
    let info = tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<FolderInfo> {
        let mut guard = engine.lock().map_err(|_| anyhow::anyhow!("the data engine stopped"))?;
        // Close the current folder first: its cache file may be the one we reopen.
        *guard = None;
        let opened = Engine::open(&path, &cache_root, &|message| {
            let _ = app_for_progress.emit("folder-progress", message);
        })?;
        let info = opened.info();
        *guard = Some(opened);
        Ok(info)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(err)?;

    let mut settings = state.settings.lock().map_err(|_| "settings unavailable")?;
    settings.remember_folder(&info.path);
    state.store.save_settings(&settings).map_err(err)?;
    Ok(info)
}

#[tauri::command]
pub async fn open_folder(app: AppHandle, state: State<'_, AppState>, path: String) -> Reply<FolderInfo> {
    let _loading = state.building.lock().await;
    // Dropping the watcher also joins its worker, so no old-folder events leak through.
    state.watcher.lock().map_err(|_| "watcher unavailable")?.take();
    let mut path = PathBuf::from(path);
    // A file dropped on the window opens the folder it's in.
    if path.is_file() {
        if let Some(parent) = path.parent() {
            path = parent.to_path_buf();
        }
    }
    load_folder(&app, &state, path).await
}

#[tauri::command]
pub async fn refresh_folder(app: AppHandle, state: State<'_, AppState>) -> Reply<FolderInfo> {
    let _loading = state.building.lock().await;
    let path = {
        let guard = state.engine.lock().map_err(|_| "the data engine stopped")?;
        guard.as_ref().map(|e| e.folder().to_path_buf()).ok_or("Open a folder first.")?
    };
    load_folder(&app, &state, path).await
}

#[tauri::command]
pub async fn current_folder(state: State<'_, AppState>) -> Reply<Option<FolderInfo>> {
    let guard = state.engine.lock().map_err(|_| "the data engine stopped")?;
    Ok(guard.as_ref().map(|e| e.info()))
}

#[tauri::command]
pub async fn generate_dashboard(
    app: AppHandle,
    state: State<'_, AppState>,
    question: String,
    base_id: Option<String>,
) -> Reply<DashboardView> {
    let _building = state
        .building
        .try_lock()
        .map_err(|_| "A dashboard is already being built. Wait for it to finish.".to_string())?;
    let settings = state.settings();
    let folder_key = state.folder_key()?;
    let base = match base_id {
        Some(id) => Some(state.store.load_dashboard(&folder_key, &id).map_err(err)?),
        None => None,
    };

    let _ = app.emit("gen-progress", "Checking your AI connection…");
    let status = providers::status(&state.local).await;
    let choice = providers::pick(settings.provider, settings.external.as_ref(), &status).map_err(err)?;

    let view = generate::build(
        generate::Job {
            engine: &state.engine,
            settings: &settings,
            provider: choice.kind,
            question: &question,
            base,
            work_root: &state.work_root,
            external: choice.external,
            local: Some(&state.local),
        },
        |message| {
            let _ = app.emit("gen-progress", message);
        },
    )
    .await
    .map_err(err)?;
    state.store.save_dashboard(&folder_key, &view.doc).map_err(err)?;
    Ok(view)
}

#[tauri::command]
pub async fn list_dashboards(state: State<'_, AppState>) -> Reply<Vec<DashboardMeta>> {
    let folder_key = state.folder_key()?;
    Ok(state.store.list_dashboards(&folder_key, &state.settings().pinned_dashboards))
}

#[tauri::command]
pub async fn open_dashboard(state: State<'_, AppState>, id: String) -> Reply<DashboardView> {
    let folder_key = state.folder_key()?;
    let doc = state.store.load_dashboard(&folder_key, &id).map_err(err)?;
    generate::reopen(&state.engine, doc).await.map_err(err)
}

#[tauri::command]
pub async fn delete_dashboard(state: State<'_, AppState>, id: String) -> Reply<()> {
    let _editing = state.building.lock().await;
    let folder_key = state.folder_key()?;
    state.store.delete_dashboard(&folder_key, &id).map_err(err)?;
    let mut settings = state.settings.lock().map_err(|_| "settings unavailable")?;
    let mut updated = settings.clone();
    updated.pinned_dashboards.retain(|p| p != &id);
    state.store.save_settings(&updated).map_err(err)?;
    *settings = updated;
    Ok(())
}

#[tauri::command]
pub async fn preview_table(state: State<'_, AppState>, table: String, limit: usize) -> Reply<TablePreview> {
    let engine = state.engine.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.lock().map_err(|_| "the data engine stopped".to_string())?;
        guard.as_ref().ok_or("Open a folder first.")?.preview_table(&table, limit).map_err(err)
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn run_widget(
    state: State<'_, AppState>, dashboard_id: String, widget_id: String, sql: String,
) -> Reply<DashboardView> {
    let _editing = state.building.lock().await;
    let key = state.folder_key()?;
    let mut doc = state.store.load_dashboard(&key, &dashboard_id).map_err(err)?;
    let index = doc.spec.widgets.iter().position(|w| w.id == widget_id).ok_or("That widget wasn't found.")?;
    let mut widget = doc.spec.widgets[index].clone();
    widget.sql = sql;
    let engine = state.engine.clone();
    let checked = tauri::async_runtime::spawn_blocking(move || -> Reply<spec::Widget> {
        let guard = engine.lock().map_err(|_| "the data engine stopped")?;
        let engine = guard.as_ref().ok_or("Open a folder first.")?;
        let limit = if widget.kind == spec::WidgetKind::Table { 500 } else { MAX_RESULT_ROWS };
        let result = engine.query(&widget.sql, limit, Duration::from_secs(30)).map_err(err)?;
        spec::check_result(&mut widget, &result)?;
        Ok(widget)
    }).await.map_err(|e| e.to_string())??;
    doc.remember_spec();
    doc.spec.widgets[index] = checked;
    doc.updated_ms = util::now_ms();
    let view = generate::reopen(&state.engine, doc).await.map_err(err)?;
    state.store.save_dashboard(&key, &view.doc).map_err(err)?;
    Ok(view)
}

#[tauri::command]
pub async fn remove_widget(
    state: State<'_, AppState>, dashboard_id: String, widget_id: String,
) -> Reply<DashboardView> {
    let _editing = state.building.lock().await;
    let key = state.folder_key()?;
    let mut doc = state.store.load_dashboard(&key, &dashboard_id).map_err(err)?;
    let index = doc.spec.widgets.iter().position(|w| w.id == widget_id).ok_or("That widget wasn't found.")?;
    doc.remember_spec();
    doc.spec.widgets.remove(index);
    doc.updated_ms = util::now_ms();
    let view = generate::reopen(&state.engine, doc).await.map_err(err)?;
    state.store.save_dashboard(&key, &view.doc).map_err(err)?;
    Ok(view)
}

#[tauri::command]
pub async fn undo_dashboard(state: State<'_, AppState>, id: String) -> Reply<DashboardView> {
    let _editing = state.building.lock().await;
    let key = state.folder_key()?;
    let mut doc = state.store.load_dashboard(&key, &id).map_err(err)?;
    doc.undo().map_err(err)?;
    let view = generate::reopen(&state.engine, doc).await.map_err(err)?;
    state.store.save_dashboard(&key, &view.doc).map_err(err)?;
    Ok(view)
}

#[tauri::command]
pub async fn rename_dashboard(state: State<'_, AppState>, id: String, title: String) -> Reply<Vec<DashboardMeta>> {
    let _editing = state.building.lock().await;
    let title = title.trim();
    if title.is_empty() { return Err("Enter a dashboard title.".into()); }
    let key = state.folder_key()?;
    let mut doc = state.store.load_dashboard(&key, &id).map_err(err)?;
    doc.spec.title = title.into();
    doc.updated_ms = util::now_ms();
    state.store.save_dashboard(&key, &doc).map_err(err)?;
    Ok(state.store.list_dashboards(&key, &state.settings().pinned_dashboards))
}

#[tauri::command]
pub async fn duplicate_dashboard(state: State<'_, AppState>, id: String) -> Reply<Vec<DashboardMeta>> {
    let _editing = state.building.lock().await;
    let key = state.folder_key()?;
    let mut doc = state.store.load_dashboard(&key, &id).map_err(err)?;
    doc.id = uuid::Uuid::new_v4().to_string();
    doc.spec.title.push_str(" copy");
    doc.created_ms = util::now_ms();
    doc.updated_ms = doc.created_ms;
    doc.versions.clear();
    state.store.save_dashboard(&key, &doc).map_err(err)?;
    Ok(state.store.list_dashboards(&key, &state.settings().pinned_dashboards))
}

#[tauri::command]
pub async fn pin_dashboard(state: State<'_, AppState>, id: String, pinned: bool) -> Reply<Vec<DashboardMeta>> {
    let _editing = state.building.lock().await;
    let key = state.folder_key()?;
    state.store.load_dashboard(&key, &id).map_err(err)?;
    let mut settings = state.settings.lock().map_err(|_| "settings unavailable")?;
    let mut updated = settings.clone();
    updated.pinned_dashboards.retain(|p| p != &id);
    if pinned { updated.pinned_dashboards.push(id); }
    state.store.save_settings(&updated).map_err(err)?;
    *settings = updated;
    Ok(state.store.list_dashboards(&key, &settings.pinned_dashboards))
}

#[tauri::command]
pub async fn save_text_file(path: String, contents: String) -> Reply<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = export_path(Path::new(&path))?;
        std::fs::write(path, contents).map_err(|e| format!("Couldn't save the export: {e}"))
    }).await.map_err(|e| e.to_string())?
}

/// Resolve existing parents and links before writing, to catch junctions into system folders.
fn export_path(path: &Path) -> Reply<PathBuf> {
    validate_export_path(path)?;
    let resolved = match std::fs::symlink_metadata(path) {
        Ok(_) => path.canonicalize().map_err(|e| e.to_string())?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            path.parent().ok_or("Choose a file path.")?.canonicalize().map_err(|e| e.to_string())?
                .join(path.file_name().ok_or("Choose a file name.")?)
        }
        Err(e) => return Err(e.to_string()),
    };
    validate_export_path(&resolved)?;
    if resolved.is_dir() { return Err("Choose a file, not a directory.".into()); }
    Ok(resolved)
}

fn validate_export_path(path: &Path) -> Reply<()> {
    if !path.is_absolute() { return Err("The export path must be absolute.".into()); }
    let text = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    // Canonical Windows paths have a verbatim prefix; device namespaces are never exports.
    let text = if let Some(unc) = text.strip_prefix("//?/unc/") {
        format!("//{unc}")
    } else if let Some(normal) = text.strip_prefix("//?/") {
        if normal.as_bytes().get(1) != Some(&b':') {
            return Err("Device paths cannot be exported to.".into());
        }
        normal.to_string()
    } else { text };
    if text.starts_with("//./") || text.starts_with("globalroot/") {
        return Err("Device paths cannot be exported to.".into());
    }
    for (i, part) in text.split('/').enumerate() {
        if part == ".." || part.ends_with([' ', '.']) || (part.contains(':') && !(i == 0 && part.len() == 2 && part.as_bytes()[0].is_ascii_alphabetic())) {
            return Err("Choose a normal file path without parent traversal or alternate streams.".into());
        }
        let base = part.split('.').next().unwrap_or("");
        if matches!(base, "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
            || (base.len() == 4 && (base.starts_with("com") || base.starts_with("lpt")) && matches!(base.as_bytes()[3], b'1'..=b'9')) {
            return Err("Device names cannot be exported to.".into());
        }
    }
    let extension = path.extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
    if !matches!(extension.as_str(), "csv" | "html" | "json") {
        return Err("Exports must end in .csv, .html or .json.".into());
    }
    let drive_root = if text.as_bytes().get(1) == Some(&b':') {
        text[..2].to_string()
    } else if text.starts_with("//") {
        text.split('/').take(4).collect::<Vec<_>>().join("/")
    } else { String::new() };
    let mut system_roots: Vec<String> = [
        "windows", "winnt", "program files", "program files (x86)", "programdata",
        "recovery", "system volume information", "$recycle.bin", "boot", "config.msi",
        "documents and settings",
    ].into_iter().map(|name| format!("{drive_root}/{name}")).collect();
    for name in ["SystemRoot", "WINDIR", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"] {
        if let Ok(root) = std::env::var(name) {
            system_roots.push(root.replace('\\', "/").to_ascii_lowercase());
        }
    }
    if system_roots.iter().any(|root| text == root.trim_end_matches('/') || text.starts_with(&format!("{}/", root.trim_end_matches('/')))) {
        return Err("Exports cannot be saved in Windows system directories.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn watch_folder(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Reply<()> {
    let _loading = state.building.lock().await;
    let mut watcher = state.watcher.lock().map_err(|_| "watcher unavailable")?;
    watcher.take();
    if enabled {
        let folder = {
            let guard = state.engine.lock().map_err(|_| "the data engine stopped")?;
            guard.as_ref().ok_or("Open a folder first.")?.folder().to_path_buf()
        };
        *watcher = Some(FolderWatch::start(&folder, state.store.root(), move |message| {
            let _ = app.emit("folder-changed", message);
        }).map_err(err)?);
    }
    Ok(())
}

#[tauri::command]
pub async fn data_location(state: State<'_, AppState>) -> Reply<String> {
    Ok(state.store.root().display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::Manager;

    fn test_app() -> (tempfile::TempDir, tauri::App<tauri::test::MockRuntime>, String) {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("data");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("sales.csv"), "region,amount\nWest,10\nEast,20\n").unwrap();
        let state = AppState::new(root.path().join("app")).unwrap();
        let engine = Engine::open(&folder, &state.cache_root, &|_| {}).unwrap();
        let key = engine.key().to_string();
        let doc = serde_json::from_value(json!({
            "id": "original", "folder": folder, "question": "Show sales", "history": [],
            "provider": "codex", "created_ms": 1, "updated_ms": 2,
            "spec": {"title": "Sales", "summary": "By region", "theme": "paper",
                "followups": ["Which region leads?", "What is the total?", "Compare regions?"],
                "widgets": [{"id": "sales", "type": "bar", "title": "Sales",
                    "sql": "SELECT region, amount FROM sales", "x": "region", "y": ["amount"],
                    "format": "integer", "size": "md"}]}
        })).unwrap();
        state.store.save_dashboard(&key, &doc).unwrap();
        *state.engine.lock().unwrap() = Some(engine);
        let app = tauri::test::mock_builder().manage(state)
            .build(tauri::test::mock_context(tauri::test::noop_assets())).unwrap();
        (root, app, key)
    }

    #[tokio::test]
    async fn widget_edits_validate_before_saving_and_undo_restores_saved_specs() {
        let (_root, app, key) = test_app();
        let state = app.state::<AppState>();
        let original = state.store.load_dashboard(&key, "original").unwrap();
        let preview = preview_table(state.clone(), "sales".into(), 1).await.unwrap();
        assert_eq!(preview.rows, 2);
        assert_eq!(preview.result.rows.len(), 1);
        for (widget, sql) in [
            ("missing", "SELECT region, amount FROM sales"),
            ("sales", "DELETE FROM sales"),
            ("sales", "SELECT region FROM sales"),
            ("sales", "SELECT region, 'text' AS amount FROM sales"),
        ] {
            assert!(run_widget(state.clone(), "original".into(), widget.into(), sql.into()).await.is_err());
            let saved = state.store.load_dashboard(&key, "original").unwrap();
            assert_eq!(saved.spec, original.spec);
            assert!(saved.versions.is_empty());
        }
        let sql = "SELECT region, amount * 2 AS AMOUNT FROM sales ORDER BY region";
        let edited = run_widget(state.clone(), "original".into(), "sales".into(), sql.into()).await.unwrap();
        assert_eq!(edited.doc.versions, vec![original.spec.clone()]);
        assert_eq!(edited.doc.spec.widgets[0].y, vec!["AMOUNT"]);
        assert_eq!(edited.data[0].result.as_ref().unwrap().rows[0][1], json!(40));
        assert_eq!(state.store.load_dashboard(&key, "original").unwrap().spec, edited.doc.spec);
        assert!(remove_widget(state.clone(), "original".into(), "missing".into()).await.is_err());
        let removed = remove_widget(state.clone(), "original".into(), "sales".into()).await.unwrap();
        assert!(removed.doc.spec.widgets.is_empty() && removed.data.is_empty());
        assert_eq!(removed.doc.versions.len(), 2);
        assert!(list_dashboards(state.clone()).await.unwrap()[0].can_undo);
        assert_eq!(undo_dashboard(state.clone(), "original".into()).await.unwrap().doc.spec, edited.doc.spec);
        assert_eq!(undo_dashboard(state.clone(), "original".into()).await.unwrap().doc.spec, original.spec);
        assert!(undo_dashboard(state.clone(), "original".into()).await.is_err());
        assert!(!list_dashboards(state.clone()).await.unwrap()[0].can_undo);
        assert!(state.store.load_dashboard(&key, "original").unwrap().versions.is_empty());
    }

    #[tokio::test]
    async fn dashboard_management_persists_metadata_and_preserves_original() {
        let (_root, app, key) = test_app();
        let state = app.state::<AppState>();
        assert!(rename_dashboard(state.clone(), "original".into(), "  ".into()).await.is_err());
        let renamed = rename_dashboard(state.clone(), "original".into(), "  New title  ".into()).await.unwrap();
        assert_eq!(renamed[0].title, "New title");
        run_widget(state.clone(), "original".into(), "sales".into(),
            "SELECT region, amount * 2 AS amount FROM sales".into()).await.unwrap();
        let list = duplicate_dashboard(state.clone(), "original".into()).await.unwrap();
        assert_eq!(list.len(), 2);
        let copy = list.iter().find(|d| d.id != "original").unwrap();
        assert_eq!(copy.title, "New title copy");
        assert!(!copy.can_undo && !copy.pinned);
        let copied = state.store.load_dashboard(&key, &copy.id).unwrap();
        assert_eq!(copied.created_ms, copied.updated_ms);
        assert_eq!(copied.spec.widgets, state.store.load_dashboard(&key, "original").unwrap().spec.widgets);
        for _ in 0..2 { pin_dashboard(state.clone(), "original".into(), true).await.unwrap(); }
        let list = list_dashboards(state.clone()).await.unwrap();
        assert_eq!(list[0].id, "original");
        assert!(list[0].pinned && list[0].can_undo);
        assert_eq!(state.store.load_settings().pinned_dashboards, vec!["original"]);
        let mut settings = Settings::default();
        settings.remember_folder("C:/untrusted-window-value");
        settings.pinned_dashboards = vec!["fake".into()];
        let saved = save_settings(state.clone(), settings).await.unwrap();
        assert!(saved.recent_folders.is_empty() && saved.last_folder.is_none());
        assert_eq!(saved.pinned_dashboards, vec!["original"]);
        pin_dashboard(state.clone(), "original".into(), false).await.unwrap();
        assert!(state.store.load_settings().pinned_dashboards.is_empty());
        pin_dashboard(state.clone(), "original".into(), true).await.unwrap();
        assert!(pin_dashboard(state.clone(), "missing".into(), true).await.is_err());
        delete_dashboard(state.clone(), "original".into()).await.unwrap();
        assert!(state.store.load_settings().pinned_dashboards.is_empty());
        assert_eq!(list_dashboards(state.clone()).await.unwrap().len(), 1);
        assert!(open_dashboard(state.clone(), "original".into()).await.is_err());
        assert_eq!(open_dashboard(state.clone(), copy.id.clone()).await.unwrap().doc.id, copy.id);
    }

    #[tokio::test]
    async fn save_text_file_accepts_only_absolute_export_paths() {
        let dir = tempfile::tempdir().unwrap();
        for extension in ["csv", "html", "json", "CSV"] {
            let path = dir.path().join(format!("export.{extension}"));
            save_text_file(path.to_string_lossy().into(), "export contents".into()).await.unwrap();
            assert_eq!(std::fs::read_to_string(path).unwrap(), "export contents");
        }
        for path in [
            PathBuf::from("relative.csv"), PathBuf::from("../escape.json"),
            dir.path().join("program.exe"), dir.path().join("export.csv.exe"),
            dir.path().join("missing-parent/export.csv"), dir.path().join("../escape.csv"),
            dir.path().join("export.csv "), dir.path().join("export.csv."),
        ] {
            assert!(save_text_file(path.display().to_string(), "bad".into()).await.is_err(), "accepted {}", path.display());
        }
        let directory = dir.path().join("directory.json");
        std::fs::create_dir(&directory).unwrap();
        assert!(export_path(&directory).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn exports_refuse_windows_system_and_device_paths() {
        for path in [
            r"C:\Windows\Temp\export.csv", r"c:\WINDOWS\System32\export.json",
            r"D:\Windows\export.html", r"C:\Program Files\Plumo\export.csv",
            r"C:\Program Files (x86)\export.csv", r"C:\ProgramData\export.json",
            r"C:\Recovery\export.html", r"C:\System Volume Information\export.csv",
            r"C:\$Recycle.Bin\export.csv", r"C:\Boot\export.json",
            r"\\?\C:\Windows\export.csv", r"\\localhost\c$\Windows\export.csv",
            r"\\?\UNC\localhost\c$\Windows\export.csv", r"\\.\C:\Users\demo\export.csv",
            r"\\?\GLOBALROOT\Device\HarddiskVolume1\Windows\export.csv",
            r"C:\Users\demo\export.csv:payload.json", r"C:relative.csv", r"\relative.csv",
            r"C:\Users\demo\NUL.csv", r"C:\Users\demo\COM1.json",
            r"C:\Users\demo\Windows.\export.csv",
        ] {
            assert!(validate_export_path(Path::new(path)).is_err(), "accepted {path}");
        }
        for path in [r"C:\Users\demo\Downloads\export.csv", r"C:\Windows.old\export.json", r"\\server\share\export.html"] {
            validate_export_path(Path::new(path)).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn exports_refuse_links_to_disallowed_targets() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let disallowed = dir.path().join("program.exe");
        std::fs::write(&disallowed, "original").unwrap();
        let link = dir.path().join("export.csv");
        symlink(&disallowed, &link).unwrap();
        assert!(export_path(&link).is_err());
        assert_eq!(std::fs::read_to_string(&disallowed).unwrap(), "original");
        let broken = dir.path().join("broken.csv");
        symlink(dir.path().join("missing.csv"), &broken).unwrap();
        assert!(export_path(&broken).is_err());
    }
}
