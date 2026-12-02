//! Settings and saved dashboards, as JSON files in the app's data folder.

use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::providers::claude::DEFAULT_MODEL;
use crate::providers::{ExternalModel, ProviderKind};
use crate::spec::DashboardSpec;
use crate::util;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// The AI to use. None picks whichever is connected, ChatGPT first.
    pub provider: Option<ProviderKind>,
    pub claude_model: String,
    /// None uses Codex's default model.
    pub codex_model: Option<String>,
    /// Send sample values and ranges with the column list (better dashboards),
    /// or only names, types and counts.
    pub share_samples: bool,
    pub last_folder: Option<String>,
    #[serde(default)]
    pub recent_folders: Vec<String>,
    #[serde(default)]
    pub pinned_dashboards: Vec<String>,
    /// The Ollama or LM Studio model used when `provider` is External.
    #[serde(default)]
    pub external: Option<ExternalModel>,
    /// The first-run "set up private AI" prompt was answered.
    #[serde(default)]
    pub local_prompt_dismissed: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            provider: None,
            claude_model: DEFAULT_MODEL.into(),
            codex_model: None,
            share_samples: true,
            last_folder: None,
            recent_folders: Vec::new(),
            pinned_dashboards: Vec::new(),
            external: None,
            local_prompt_dismissed: false,
        }
    }
}

impl Settings {
    pub fn remember_folder(&mut self, path: &str) {
        self.last_folder = Some(path.to_string());
        self.recent_folders.retain(|p| p != path);
        self.recent_folders.insert(0, path.to_string());
        self.recent_folders.truncate(8);
    }
}

/// A saved dashboard. Only the design is saved; numbers are recomputed from
/// the files every time it opens.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardDoc {
    pub id: String,
    pub folder: String,
    pub question: String,
    /// Change requests made after the first build, oldest first.
    pub history: Vec<String>,
    pub provider: String,
    pub created_ms: u64,
    pub updated_ms: u64,
    pub spec: DashboardSpec,
    #[serde(default)]
    pub versions: Vec<DashboardSpec>,
}

impl DashboardDoc {
    /// Earlier specs are kept oldest first; undo consumes the newest one.
    pub fn remember_spec(&mut self) {
        self.versions.push(self.spec.clone());
        if self.versions.len() > 10 {
            self.versions.drain(..self.versions.len() - 10);
        }
    }

    pub fn undo(&mut self) -> Result<()> {
        self.spec = self.versions.pop().context("There is no earlier version to restore.")?;
        self.updated_ms = util::now_ms();
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DashboardMeta {
    pub id: String,
    pub title: String,
    pub question: String,
    pub updated_ms: u64,
    pub widgets: usize,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub can_undo: bool,
}

pub struct Store {
    root: PathBuf,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

impl Store {
    pub fn new(root: PathBuf) -> Result<Store> {
        std::fs::create_dir_all(&root).with_context(|| format!("couldn't create {}", root.display()))?;
        Ok(Store { root })
    }

    fn settings_path(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    fn dashboards_dir(&self, folder_key: &str) -> PathBuf {
        self.root.join("dashboards").join(folder_key)
    }

    fn dashboard_path(&self, folder_key: &str, id: &str) -> Result<PathBuf> {
        if !valid_id(id) || !valid_id(folder_key) {
            bail!("invalid dashboard id");
        }
        Ok(self.dashboards_dir(folder_key).join(format!("{id}.json")))
    }

    pub fn load_settings(&self) -> Settings {
        std::fs::read(self.settings_path())
            .ok()
            .and_then(|bytes| serde_json::from_slice(util::strip_bom(&bytes)).ok())
            .unwrap_or_default()
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        util::write_atomic(&self.settings_path(), &serde_json::to_vec_pretty(settings)?)?;
        Ok(())
    }

    pub fn save_dashboard(&self, folder_key: &str, doc: &DashboardDoc) -> Result<()> {
        let path = self.dashboard_path(folder_key, &doc.id)?;
        util::write_atomic(&path, &serde_json::to_vec_pretty(doc)?)?;
        Ok(())
    }

    pub fn load_dashboard(&self, folder_key: &str, id: &str) -> Result<DashboardDoc> {
        let path = self.dashboard_path(folder_key, id)?;
        let bytes = std::fs::read(&path).context("that dashboard wasn't found")?;
        Ok(serde_json::from_slice(util::strip_bom(&bytes))?)
    }

    pub fn delete_dashboard(&self, folder_key: &str, id: &str) -> Result<()> {
        let path = self.dashboard_path(folder_key, id)?;
        if path.exists() {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }

    /// Saved dashboards for a folder: pinned first, then most recently changed.
    pub fn list_dashboards(&self, folder_key: &str, pinned: &[String]) -> Vec<DashboardMeta> {
        let dir = self.dashboards_dir(folder_key);
        let mut list: Vec<DashboardMeta> = std::fs::read_dir(&dir)
            .map(|entries| {
                entries
                    .flatten()
                    .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
                    .filter_map(|e| std::fs::read(e.path()).ok())
                    .filter_map(|bytes| serde_json::from_slice::<DashboardDoc>(util::strip_bom(&bytes)).ok())
                    .map(|doc| DashboardMeta {
                        pinned: pinned.contains(&doc.id),
                        can_undo: !doc.versions.is_empty(),
                        id: doc.id,
                        title: doc.spec.title,
                        question: doc.question,
                        updated_ms: doc.updated_ms,
                        widgets: doc.spec.widgets.len(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        list.sort_by(|a, b| b.pinned.cmp(&a.pinned).then_with(|| b.updated_ms.cmp(&a.updated_ms)));
        list
    }

    pub fn root(&self) -> &Path {
        &self.root
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_settings_saved_with_a_byte_order_mark() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf()).unwrap();
        let mut bytes = vec![0xEF, 0xBB, 0xBF];
        bytes.extend_from_slice(br#"{"last_folder":"C:\\data","share_samples":false}"#);
        std::fs::write(dir.path().join("settings.json"), bytes).unwrap();
        let settings = store.load_settings();
        assert_eq!(settings.last_folder.as_deref(), Some("C:\\data"));
        assert!(!settings.share_samples);
    }

    #[test]
    fn saves_lists_and_deletes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf()).unwrap();
        assert!(store.load_settings().share_samples);

        let doc = DashboardDoc {
            id: "abc-123".into(),
            folder: "C:/data".into(),
            question: "q".into(),
            history: vec![],
            provider: "codex".into(),
            created_ms: 1,
            updated_ms: 2,
            versions: vec![],
            spec: DashboardSpec {
                title: "T".into(),
                summary: "S".into(),
                widgets: vec![],
                followups: vec![],
                plan: None,
            },
        };
        store.save_dashboard("f00d", &doc).unwrap();
        assert_eq!(store.list_dashboards("f00d", &[]).len(), 1);
        assert_eq!(store.load_dashboard("f00d", "abc-123").unwrap().spec.title, "T");
        assert!(store.load_dashboard("f00d", "../../etc").is_err());
        store.delete_dashboard("f00d", "abc-123").unwrap();
        assert!(store.list_dashboards("f00d", &[]).is_empty());
    }

    fn old_dashboard() -> DashboardDoc {
        serde_json::from_value(serde_json::json!({
            "id": "old", "folder": "C:/data", "question": "q", "history": [],
            "provider": "codex", "created_ms": 1, "updated_ms": 2,
            "spec": { "title": "Original", "summary": "Summary", "theme": "paper", "widgets": [] }
        })).unwrap()
    }

    #[test]
    fn old_json_loads_without_new_fields() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf()).unwrap();
        std::fs::write(dir.path().join("settings.json"), r#"{"last_folder":"C:/data"}"#).unwrap();
        let settings = store.load_settings();
        assert!(settings.recent_folders.is_empty());
        assert!(settings.pinned_dashboards.is_empty());
        let doc = old_dashboard();
        assert!(doc.versions.is_empty());
        assert!(doc.spec.followups.is_empty());
        let path = store.dashboard_path("f00d", "old").unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut json = serde_json::to_value(&doc).unwrap();
        json.as_object_mut().unwrap().remove("versions");
        json["spec"].as_object_mut().unwrap().remove("followups");
        std::fs::write(path, serde_json::to_vec(&json).unwrap()).unwrap();
        let loaded = store.load_dashboard("f00d", "old").unwrap();
        assert!(loaded.versions.is_empty());
        assert!(loaded.spec.followups.is_empty());
        let meta: DashboardMeta = serde_json::from_value(serde_json::json!({
            "id": "old", "title": "Original", "question": "q", "updated_ms": 2, "widgets": 0
        })).unwrap();
        assert!(!meta.pinned && !meta.can_undo);
    }

    #[test]
    fn settings_from_before_the_private_ai_still_load() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf()).unwrap();
        let old = r#"{"provider":"codex","claude_model":"claude-opus-5-5","codex_model":null,
            "share_samples":true,"last_folder":"C:/data","recent_folders":["C:/data"],"pinned_dashboards":["a"]}"#;
        std::fs::write(dir.path().join("settings.json"), old).unwrap();
        let settings = store.load_settings();
        assert_eq!(settings.provider, Some(ProviderKind::Codex));
        assert_eq!(settings.pinned_dashboards, vec!["a"]);
        assert!(settings.external.is_none() && !settings.local_prompt_dismissed);

        let new = r#"{"provider":"external","local_prompt_dismissed":true,"external":{"kind":"ollama",
            "base_url":"http://127.0.0.1:11434/v1","model":"llama3.2:3b","label":"Ollama · llama3.2:3b"}}"#;
        std::fs::write(dir.path().join("settings.json"), new).unwrap();
        let settings = store.load_settings();
        assert_eq!(settings.provider, Some(ProviderKind::External));
        assert_eq!(settings.external.as_ref().unwrap().model, "llama3.2:3b");
        assert!(settings.local_prompt_dismissed);
        store.save_settings(&settings).unwrap();
        let json: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.path().join("settings.json")).unwrap()).unwrap();
        assert_eq!(json["external"]["kind"], "ollama");
        assert_eq!(json["provider"], "external");
        let local: Settings = serde_json::from_str(r#"{"provider":"local"}"#).unwrap();
        assert_eq!(local.provider, Some(ProviderKind::Local));
    }

    #[test]
    fn recent_folders_are_unique_newest_first_and_capped() {
        let mut settings = Settings::default();
        for i in 0..12 { settings.remember_folder(&format!("C:/data/{i}")); }
        assert_eq!(settings.recent_folders.len(), 8);
        assert_eq!(settings.recent_folders[0], "C:/data/11");
        assert_eq!(settings.recent_folders[7], "C:/data/4");
        settings.remember_folder("C:/data/7");
        assert_eq!(settings.recent_folders.len(), 8);
        assert_eq!(settings.recent_folders[0], "C:/data/7");
        assert_eq!(settings.last_folder.as_deref(), Some("C:/data/7"));
        assert_eq!(settings.recent_folders.iter().filter(|p| *p == "C:/data/7").count(), 1);
    }

    #[test]
    fn versions_are_capped_persisted_and_undone_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path().to_path_buf()).unwrap();
        let mut doc = old_dashboard();
        assert!(doc.undo().is_err());
        for i in 0..13 {
            doc.remember_spec();
            doc.spec.title = format!("Revision {i}");
            doc.spec.followups = vec![format!("Question {i}?")];
        }
        assert_eq!(doc.versions.len(), 10);
        assert_eq!(doc.versions[0].title, "Revision 2");
        store.save_dashboard("f00d", &doc).unwrap();
        doc = store.load_dashboard("f00d", "old").unwrap();
        let meta = store.list_dashboards("f00d", &["old".into()]);
        assert!(meta[0].pinned && meta[0].can_undo);
        for i in (2..12).rev() {
            doc.undo().unwrap();
            assert_eq!(doc.spec.title, format!("Revision {i}"));
            assert_eq!(doc.spec.followups, vec![format!("Question {i}?")]);
        }
        assert!(doc.versions.is_empty());
        let last = doc.spec.clone();
        assert!(doc.undo().is_err());
        assert_eq!(doc.spec, last);
        store.save_dashboard("f00d", &doc).unwrap();
        assert!(!store.list_dashboards("f00d", &[])[0].can_undo);
    }
}
