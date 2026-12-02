//! Models served by Ollama or LM Studio on this computer. Both speak the
//! OpenAI chat API, so Plumo talks to them like to its own private AI.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

const OLLAMA_TAGS: &str = "http://127.0.0.1:11434/api/tags";
const OLLAMA_BASE: &str = "http://127.0.0.1:11434/v1";
const LMSTUDIO_MODELS: &str = "http://127.0.0.1:1234/v1/models";
const LMSTUDIO_BASE: &str = "http://127.0.0.1:1234/v1";
const DETECT_TIMEOUT: Duration = Duration::from_millis(800);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ExternalKind {
    Ollama,
    Lmstudio,
}

/// A model found in Ollama or LM Studio.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ExternalModel {
    pub kind: ExternalKind,
    /// OpenAI-compatible base URL, e.g. "http://127.0.0.1:11434/v1".
    pub base_url: String,
    /// The model id to request.
    pub model: String,
    /// For display: "Ollama · llama3.2:3b".
    pub label: String,
}

impl ExternalModel {
    fn new(kind: ExternalKind, model: &str) -> ExternalModel {
        let (base, app) = match kind {
            ExternalKind::Ollama => (OLLAMA_BASE, "Ollama"),
            ExternalKind::Lmstudio => (LMSTUDIO_BASE, "LM Studio"),
        };
        ExternalModel { kind, base_url: base.into(), model: model.into(), label: format!("{app} · {model}") }
    }

    /// The same model (the base URL is fixed per app).
    pub fn same_as(&self, other: &ExternalModel) -> bool {
        self.kind == other.kind && self.model == other.model
    }
}

fn looks_like_embedding(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("embed") || lower.contains("minilm") || lower.contains("rerank")
}

/// Models from Ollama's `GET /api/tags`, without embedding-only ones.
pub fn parse_ollama(body: &Value) -> Vec<ExternalModel> {
    let Some(models) = body["models"].as_array() else { return Vec::new() };
    models
        .iter()
        .filter_map(|m| {
            let name = m["model"].as_str().or(m["name"].as_str())?.trim();
            let families: Vec<String> = m["details"]["families"]
                .as_array()
                .map(|f| f.iter().filter_map(|x| x.as_str().map(str::to_lowercase)).collect())
                .unwrap_or_default();
            let family = m["details"]["family"].as_str().unwrap_or("").to_lowercase();
            // BERT-family models in Ollama are embedding models.
            let bert = family.contains("bert") || families.iter().any(|f| f.contains("bert"));
            (!name.is_empty() && !bert && !looks_like_embedding(name)).then(|| ExternalModel::new(ExternalKind::Ollama, name))
        })
        .collect()
}

/// Models from LM Studio's `GET /v1/models`, without embedding-only ones.
pub fn parse_lmstudio(body: &Value) -> Vec<ExternalModel> {
    let Some(models) = body["data"].as_array() else { return Vec::new() };
    models
        .iter()
        .filter_map(|m| {
            let id = m["id"].as_str()?.trim();
            let kind = m["type"].as_str().unwrap_or("");
            (!id.is_empty() && !kind.starts_with("embedding") && !looks_like_embedding(id))
                .then(|| ExternalModel::new(ExternalKind::Lmstudio, id))
        })
        .collect()
}

async fn get_json(client: &reqwest::Client, url: &str) -> Option<Value> {
    let response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.json().await.ok()
}

/// Asks Ollama and LM Studio, in parallel, which models they serve. Either
/// one not running just gives no models.
pub async fn detect() -> Vec<ExternalModel> {
    let Ok(client) = reqwest::Client::builder().no_proxy().timeout(DETECT_TIMEOUT).connect_timeout(DETECT_TIMEOUT).build() else {
        return Vec::new();
    };
    let (ollama, lmstudio) = tokio::join!(get_json(&client, OLLAMA_TAGS), get_json(&client, LMSTUDIO_MODELS));
    let mut models = ollama.map(|b| parse_ollama(&b)).unwrap_or_default();
    models.extend(lmstudio.map(|b| parse_lmstudio(&b)).unwrap_or_default());
    models
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_ollama_tags_and_skips_embeddings() {
        let body = json!({"models": [
            {"name": "llama3.2:3b", "model": "llama3.2:3b", "details": {"family": "llama", "families": ["llama"]}},
            {"name": "nomic-embed-text:latest", "model": "nomic-embed-text:latest", "details": {"family": "nomic-bert", "families": ["nomic-bert"]}},
            {"name": "all-minilm:l6", "model": "all-minilm:l6", "details": {"family": "bert"}},
            {"name": "qwen3:4b", "model": "qwen3:4b", "details": {"family": "qwen3"}}
        ]});
        let models = parse_ollama(&body);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0], ExternalModel {
            kind: ExternalKind::Ollama,
            base_url: "http://127.0.0.1:11434/v1".into(),
            model: "llama3.2:3b".into(),
            label: "Ollama · llama3.2:3b".into(),
        });
        assert_eq!(models[1].model, "qwen3:4b");
        assert!(parse_ollama(&json!({"error": "x"})).is_empty());
    }

    #[test]
    fn parses_lm_studio_models_and_skips_embeddings() {
        let body = json!({"object": "list", "data": [
            {"id": "qwen2.5-7b-instruct", "object": "model", "owned_by": "organization_owner"},
            {"id": "text-embedding-nomic-embed-text-v1.5", "object": "model"},
            {"id": "some-model", "object": "model", "type": "embeddings"}
        ]});
        let models = parse_lmstudio(&body);
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].base_url, "http://127.0.0.1:1234/v1");
        assert_eq!(models[0].label, "LM Studio · qwen2.5-7b-instruct");
        let json = serde_json::to_value(&models[0]).unwrap();
        assert_eq!(json["kind"], "lmstudio");
    }
}
