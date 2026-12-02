# Private AI: a local model that runs on the user's computer

Plumo's default AI is a small open-source model that runs entirely on the user's computer, so
business data never leaves it. ChatGPT, Claude, Ollama and LM Studio stay available as
alternatives. This document is the shared brief for building it. Read it fully.

## Why it is built this way

- **Target machine: 8 GB of RAM, no graphics card.** Windows and Plumo use about 3.5 GB, so the
  model gets about 4 GB.
- **Model: Qwen3.5-4B, Q4_K_M** (Apache 2.0). It won a benchmark of four small models on Plumo's
  own job (`../llm-bench/`, outside this repo; results summarised below).
- **Engine: llama.cpp `llama-server`** (MIT), the Windows CPU build. It serves an
  OpenAI-compatible HTTP API on 127.0.0.1 and can force output to follow a JSON schema.
- **The model picks from a menu; Plumo writes the SQL.** In the benchmark the best small model
  wrote correct SQL for only 8 of 12 questions, and its mistakes gave wrong numbers without an
  error (counting order lines as orders). When it only chose from a menu of measures, groupings
  and chart types it got 9 of 10. So for local models Plumo builds every query itself from tested
  templates, and the model never writes SQL.

Benchmark (CPU only, 4 threads, i7-1165G7): Qwen3.5-4B wrote about 9.5 tokens a second, read
about 57, took about 9 s per single-widget plan and about 85 s for a 7-widget dashboard plan.
With `-c 8192 --no-repack` it peaked at about 3.3 GB of RAM (default settings: 4.8 GB).

## The user's flow

1. The one-line install (`install.ps1`) installs Plumo and opens it. It asks nothing else.
2. On first launch, before anything else, the main area shows **Set up private AI**: what it is
   (runs on this computer, data never leaves it, free), the download size (about 2.8 GB, once), a
   memory check (total and free RAM, with a plain warning under 8 GB total or under 3.5 GB free),
   and two buttons: **Download and set up** (solid) and **Use another AI**. Nothing is downloaded
   without that click.
3. While downloading: stage ("Downloading the engine", "Downloading Qwen3.5-4B", "Checking the
   files"), a progress bar, MB of total, speed, time left, and **Cancel**. Closing Plumo mid-way and
   reopening resumes the download.
4. When done: "Private AI is ready", and Plumo continues to "Open a folder of data". The private AI
   is selected.
5. **Use another AI** marks the prompt as answered and opens Settings at the AI section.
6. **Settings, AI section**, in this order:
   - **Private AI (on this computer)**: Qwen3.5-4B status (ready, not installed with a Set up
     button, downloading with progress, running), RAM figures, and Remove.
   - **Other AI on this computer**, with a **Detect** button that re-checks: ChatGPT through Codex
     (as today), Claude with an API key (as today), and any models found in Ollama or LM Studio.
   - A selector for which AI designs dashboards. Default and first choice: the private AI.
7. Choosing an AI is a setting (`provider`); none chosen means the private AI. Plumo only ever
   uses the chosen AI: when it is not ready, asking a question says so and what to do, and Plumo
   never switches to another AI on its own, because the data is sensitive.

## Files and constants

Everything is stored under the app's local data folder (`%LOCALAPPDATA%\dev.plumo.app`):

```
local\engine\    llama-server.exe and its DLLs (from the zip)
local\models\Qwen3.5-4B-Q4_K_M.gguf
```

| What | URL | Size (bytes) | SHA-256 |
|---|---|---|---|
| Engine zip | `https://github.com/ggml-org/llama.cpp/releases/download/b12927/llama-b12927-bin-win-cpu-x64.zip` | 25565576 | `b69818710c098cb5bc8ea523916e9ea655d7247c1bd16a37853af6f81d5e018d` |
| Model | `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf` | 2740937888 | `00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4` |

Reusing a copy already on the computer: while the model isn't installed, `local_status` looks once
per session (about 2 s / 20,000 entries at most, names and sizes only, never hashing) for a file
with the model's exact name and size in `~/.lmstudio/models`, `~/.cache/lm-studio/models`, the
Hugging Face cache (`models--*Qwen3.5-4B*GGUF*/snapshots/*/`) and the Downloads, Desktop and
Documents folders (from the Shell, so a OneDrive redirect is followed), skipping hidden folders,
`node_modules`, `AppData`, Plumo's own folder and cloud-only OneDrive files. It reports it as
`found_model`. Installing from it (or from a file picked with "Use a model file I already have")
checks the size and SHA-256 first, so a wrong file changes nothing, then hard-links it into
`local\models\` (same drive: instant, no extra space) or copies it, and downloads only the engine.
Removing the private AI deletes Plumo's link or copy, never the user's file.

Download rules: write to `<name>.part`, resume with an HTTP `Range` header, follow redirects,
check the size and SHA-256 before renaming to the final name, and delete a file that fails the
check. The engine zip is extracted after it verifies, and the zip is deleted. A file counts as
installed only when its verified marker (or a re-check) says so, never on existence alone.

## Running the engine

- Started on first use, not at app start. Stopped when Plumo exits.
- Command: `llama-server.exe -m <model> -c 8192 -np 1 --no-repack --reasoning off --jinja
  --cache-ram 0 -t <physical cores, 2 to 8> --host 127.0.0.1 --port <free port> --api-key <random
  per run> -ngl 0`, started with no console window (`CREATE_NO_WINDOW`), output to a log file in
  `local\`.
- Ready when `GET /health` answers 200; give up after 120 s with a plain error.
- If the engine exits, the next request starts it again. If a stale `llama-server.exe` from
  Plumo's own `local\engine` folder is still running at startup (left behind by a crash), stop it.
- Requests: `POST /v1/chat/completions` with `temperature: 0`, `seed: 7`,
  `chat_template_kwargs: {"enable_thinking": false}`, and
  `response_format: {"type": "json_schema", "json_schema": {"name": "answer", "strict": true,
  "schema": ...}}`, plus the API key as a bearer token. Ollama and LM Studio take the same request
  shape at their own base URLs (`http://127.0.0.1:11434/v1`, `http://127.0.0.1:1234/v1`).

## The small-model planner (`src-tauri/src/smallplan.rs`)

The interface is fixed; the stub in the file shows it:

```rust
pub async fn build_spec<F, Fut>(
    tables: &[TableInfo],
    question: &str,
    base: Option<&DashboardSpec>,
    ask: F,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<Planned>
where
    F: Fn(Ask) -> Fut,
    Fut: Future<Output = Result<String>>;
```

`Ask` carries the system prompt, the user message, the JSON schema and a token limit; `ask`
returns the model's JSON text. `Planned` carries the finished `DashboardSpec` (v3, every widget
with SQL written by Plumo, the same shape the cloud models produce) and notes for the user. The
caller runs the widgets with `generate::run_widgets`, drops the ones that fail, and saves.

What it has to do:
1. Read the catalog (`TableInfo`: names, types, row counts, ranges, common values) and work out the
   menu: measures (numeric columns, plus "number of rows" and "number of distinct ids" per table),
   groupings (time grains on each table's date column, low-cardinality text columns, and the same
   from tables joined by an obvious key such as `orders.sku` to `products.SKU`), periods (latest
   year, previous year, both years compared, last 12 months, all time; "now" is the latest date in
   the data), and chart kinds.
2. Ask the model for a short plan with every choice limited to that menu by the JSON schema (enums
   of real names), so the answer always parses and never names a column that does not exist. Keep
   the prompt short: the model reads about 57 tokens a second.
3. Turn the plan into widgets with SQL from tested templates: totals, grouped totals, time series,
   year-against-year, top N, shares, averages, distinct counts. Add what the model does not need to
   choose: each kpi's `compare` (previous period) and `trend_sql` (monthly), and the finding (the
   `hero` widget) as a template that computes its own numbers, e.g. "Revenue was {value} in 2025,
   {change} {direction} on 2024."
4. For a follow-up request (`base` is set), show the model the current plan and the request, and
   take back a new plan.
5. Store the plan in the spec so a later follow-up can read it back.

## The parts and who builds them

- **Runtime and wiring** (Rust): `local.rs` (download, verify, extract, start, stop, health, RAM),
  Ollama and LM Studio detection, the `local` and `external` providers, settings, commands,
  `generate.rs` calling the planner for those providers.
- **Planner** (Rust): `smallplan.rs` and its tests, measured against the real model.
- **Interface** (React): the first-run setup page, download progress, the Settings AI section,
  the provider name in the composer, and the demo backend in `src/mock.ts`.
