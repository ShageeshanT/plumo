//! The planner with the real small model. Start llama-server first:
//!
//! ```text
//! llama-server.exe -m Qwen3.5-4B-Q4_K_M.gguf -c 8192 -np 1 --no-repack --reasoning off --jinja
//!   --cache-ram 0 -t 4 -ngl 0 --host 127.0.0.1 --port 8099
//! cargo test --lib live_planner -- --ignored --nocapture
//! ```
//!
//! `PLUMO_LLM_URL` points elsewhere; `PLUMO_SAMPLE` at another folder.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, Result};
use serde_json::{json, Value};

use super::{build_spec, Ask};
use crate::engine::Engine;
use crate::generate::{run_widgets, SharedEngine};

#[derive(Default, Clone, Debug)]
struct Call {
    seconds: f64,
    written: u64,
    read: u64,
    cached: u64,
}

async fn ask_llama(client: reqwest::Client, url: String, a: Ask, calls: Arc<Mutex<Vec<Call>>>) -> Result<String> {
    let body = json!({
        "messages": [{ "role": "system", "content": a.system }, { "role": "user", "content": a.user }],
        "temperature": 0,
        "seed": 7,
        "max_tokens": a.max_tokens,
        "chat_template_kwargs": { "enable_thinking": false },
        "response_format": { "type": "json_schema", "json_schema": { "name": "answer", "strict": true, "schema": a.schema } },
    });
    let started = Instant::now();
    let reply: Value = client.post(format!("{url}/v1/chat/completions")).json(&body).send().await?.error_for_status()?.json().await?;
    let t = &reply["timings"];
    calls.lock().unwrap().push(Call {
        seconds: started.elapsed().as_secs_f64(),
        written: t["predicted_n"].as_u64().unwrap_or(0),
        read: t["prompt_n"].as_u64().unwrap_or(0),
        cached: t["cache_n"].as_u64().unwrap_or(0),
    });
    reply["choices"][0]["message"]["content"].as_str().map(str::to_string).ok_or_else(|| anyhow!("no content: {reply}"))
}

#[tokio::test]
#[ignore]
async fn live_planner() {
    let url = std::env::var("PLUMO_LLM_URL").unwrap_or_else(|_| "http://127.0.0.1:8099".into());
    let folder = std::env::var("PLUMO_SAMPLE").unwrap_or_else(|_| super::tests::SAMPLE_PATH.into());
    let cache = tempfile::tempdir().unwrap();
    let engine = Engine::open(std::path::Path::new(&folder), cache.path(), &|_| {}).unwrap();
    let tables = engine.tables().to_vec();
    let shared: SharedEngine = Arc::new(Mutex::new(Some(engine)));
    let client = reqwest::Client::builder().timeout(Duration::from_secs(900)).build().unwrap();
    let only: Option<Vec<usize>> = std::env::var("PLUMO_ONLY").ok().map(|s| s.split(',').filter_map(|n| n.trim().parse().ok()).collect());

    // (question, index of the earlier answer it follows up on)
    let questions: [(&str, Option<usize>); 11] = [
        ("Give me an overview of how the business is doing.", None),
        ("How is revenue doing by region against target?", None),
        ("What drives returns?", None),
        ("How is customer support performing?", None),
        ("How efficient is our marketing spend?", None),
        ("Which products sell best?", None),
        ("How is website traffic trending?", None),
        ("Show it by quarter.", Some(0)),
        ("Add a breakdown by channel.", Some(5)),
        ("Which warehouse is running low on stock?", None),
        ("How many employees left the company this year?", None),
    ];
    let mut specs: Vec<Option<crate::spec::DashboardSpec>> = vec![None; questions.len()];
    let mut table = Vec::new();
    for (i, (question, follows)) in questions.iter().enumerate() {
        if only.as_ref().is_some_and(|o| !o.contains(&i)) && follows.is_none_or(|f| only.as_ref().is_some_and(|o| !o.contains(&f))) {
            continue;
        }
        let base = follows.and_then(|f| specs[f].clone());
        if follows.is_some() && base.is_none() {
            continue;
        }
        let calls = Arc::new(Mutex::new(Vec::new()));
        let started = Instant::now();
        let planned = build_spec(&tables, question, base.as_ref(), |a: Ask| ask_llama(client.clone(), url.clone(), a, calls.clone()), &|m| println!("  … {m}")).await;
        let seconds = started.elapsed().as_secs_f64();
        let calls = calls.lock().unwrap().clone();
        let model_seconds: f64 = calls.iter().map(|c| c.seconds).sum();
        let written: u64 = calls.iter().map(|c| c.written).sum();
        let read: u64 = calls.iter().map(|c| c.read).sum();
        let cached: u64 = calls.iter().map(|c| c.cached).sum();
        println!("\n=== {i}. {question}");
        match planned {
            Err(e) => {
                println!("FAILED after {seconds:.1} s: {e:#}");
                table.push(format!("{i} | {question} | {seconds:.1} s | {written} written | {read} read ({cached} cached) | failed"));
            }
            Ok(planned) => {
                let mut spec = planned.spec.clone();
                let data = run_widgets(&shared, &mut spec, true).await.unwrap();
                let ok = data.iter().filter(|d| d.error.is_none()).count();
                println!("{seconds:.1} s ({model_seconds:.1} s in the model), {} call(s), {written} tokens written, {read} read ({cached} from cache)", calls.len());
                println!("plan: {}", serde_json::to_string(&planned.spec.plan).unwrap());
                println!("title: {} | {}", spec.title, spec.summary);
                for (w, d) in spec.widgets.iter().zip(&data) {
                    let rows = d.result.as_ref().map(|r| r.rows.len()).unwrap_or(0);
                    let first = d.result.as_ref().and_then(|r| r.rows.first()).map(|r| serde_json::to_string(r).unwrap()).unwrap_or_default();
                    println!("  {} {:?} {:?} \"{}\" [{}] {rows} rows {} {}", w.id, w.kind, w.size, w.title, w.subtitle.clone().unwrap_or_default(),
                        crate::util::clip(&first, 90), d.error.clone().unwrap_or_default());
                    if w.kind == crate::spec::WidgetKind::Hero {
                        println!("     {} {}", w.headline.clone().unwrap_or_default(), w.body.clone().unwrap_or_default());
                    }
                }
                println!("followups: {:?}", spec.followups);
                for n in &planned.notes {
                    println!("note: {n}");
                }
                table.push(format!("{i} | {question} | {seconds:.1} s | {written} written | {read} read ({cached} cached) | {}/{} ran",
                    ok, spec.widgets.len()));
                specs[i] = Some(planned.spec);
            }
        }
    }
    println!("\n{}", table.join("\n"));
}
