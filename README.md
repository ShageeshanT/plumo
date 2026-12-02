<p align="center"><img src="public/plumo-logo.png" alt="Plumo" width="320"></p>

**Point it at a folder. Ask a question. Get a dashboard.**

Plumo is a free, open-source desktop app for Windows. Choose a folder of CSV, Excel,
Parquet or JSON files, ask something like *"How are sales doing by region?"*, and it
builds an interactive dashboard in seconds, using your own ChatGPT or Claude account.
Your files never leave your computer.

![A Plumo dashboard: a written finding, key figures with trends, and charts](docs/screenshot.png)

## Install

Open **PowerShell** and run:

```powershell
irm https://raw.githubusercontent.com/ShageeshanT/plumo/main/install.ps1 | iex
```

That downloads the latest release, installs it for your user (no admin rights
needed), adds a **Plumo** shortcut to your desktop and opens the app. Run the same
line again to update.

**Requirements:** 64-bit Windows 10 or 11, 8 GB of RAM, and either:
- a ChatGPT plan, used through the free [OpenAI Codex CLI](https://developers.openai.com/codex/cli)
  (the installer offers to install it), or
- an [Anthropic API key](https://platform.claude.com/settings/keys) for Claude.

## What you get

- **Ask in the sidebar, read the dashboard beside it.** Each dashboard opens with a
  finding in plain words, then the key figures with their change and trend, then the
  charts. Keep asking to change it ("show it weekly", "add a breakdown by channel").
- **Charts that suit the question:** lines against a plan, columns, stacked columns,
  ranked bars, heatmaps, distributions, scatter plots, donuts and tables.
- **History.** Saved dashboards reopen with fresh numbers and no AI call. Rename,
  duplicate, pin or delete them, and undo the last change.
- **Every widget is yours to inspect.** View its data, copy or edit its SQL, download
  it as CSV, open it full screen or remove it.
- **Command palette** (Ctrl+K) for dashboards, tables and actions, plus keyboard
  shortcuts: Ctrl+N new, Ctrl+R refresh, Ctrl+Z undo, Ctrl+P print to PDF.
- **Table preview** of every loaded table: columns, types, ranges and the first rows.
- **Watch folder.** Plumo notices when files change and offers to refresh.
- **Export** to PDF or a standalone HTML file.
- **Light and dark mode**, following Windows or set in Settings.

## Connect an AI

Open **Settings** (the gear at the top of the sidebar). Plumo looks for what you already have:

| | How it connects | What you do |
|---|---|---|
| **ChatGPT** | Runs your own OpenAI Codex CLI and uses its "Sign in with ChatGPT" login | Nothing if Codex is signed in. Otherwise click **Sign in with ChatGPT** |
| **Claude** | Calls the Anthropic API with your key, stored in Windows Credential Manager | Paste an API key once. `ANTHROPIC_API_KEY` is picked up automatically |

**Why not the Claude Code login?** Anthropic's terms don't allow other apps to use a
Claude Pro or Max subscription login, and it blocks apps that try. So Plumo never
reads Claude Code's credentials and uses an API key instead. A dashboard sends only
column names and short summaries, so each one usually costs a few cents.

Plumo never reads or copies Codex's login files either. It starts the `codex`
program, which handles its own sign-in.

## How it works

1. **Load.** Plumo finds the data files in the folder and its subfolders, and loads
   them into a local [DuckDB](https://duckdb.org) cache. A workbook becomes one table per
   sheet, and title rows above the header are skipped. Only new or changed files are
   reloaded next time.
2. **Describe.** For each table it collects column names, types, row counts, value ranges
   and the most common values of short text columns.
3. **Design.** That description and your question go to ChatGPT or Claude. The model
   reads it like an analyst: what the data is about, which numbers matter, how they're
   moving against the previous period or a target, what drives them, and what needs
   attention. It answers with a small JSON dashboard ([format](docs/dashboard-spec-v3.md)):
   KPIs, an insight card, charts, breakdowns and lists, each with one SQL query, plus
   three follow-up questions worth asking next.
4. **Run.** DuckDB runs every query on your computer. If a widget's query fails, the error goes
   back to the model to fix, twice at most.
5. **Draw.** The dashboard appears. Ask for changes in plain words ("show it weekly",
   "add a breakdown by channel"). Saved dashboards reopen with fresh numbers and no AI call.

## Privacy and safety

- **Your files stay local.** Rows are never sent to the AI. It sees table and column names,
  types and counts, plus (unless you turn it off in Connections) value ranges and a few
  example values per column.
- **The AI's SQL is sandboxed.** Queries run on a read-only DuckDB connection with file
  and network access disabled and settings locked. It can read the loaded tables and
  nothing else, and only single `SELECT` statements are accepted.
- **Codex runs with its tools off.** Each run uses an empty temporary folder and a read-only
  sandbox, with your Codex config, the shell, apps, plugins, browser and web search all turned
  off, so the model can only answer.
- Settings, the data cache and saved dashboards live in `%LOCALAPPDATA%\dev.plumo.app`.

## Supported files

CSV / TSV, Excel (`.xlsx`, `.xlsm`, `.xlsb`, `.xls`), OpenDocument (`.ods`), Parquet,
and JSON / JSON Lines. Up to 300 files per folder, four subfolder levels deep. CSV and
Parquet files can be larger than your RAM. Workbooks over 300 MB should be saved as CSV
first.

## Develop

Prerequisites: [Node.js](https://nodejs.org) 20+,
[Rust](https://rustup.rs), and on Windows the
[Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
("Desktop development with C++").

```powershell
npm install
npm run tauri dev          # run the app with hot reload
```

```powershell
cd src-tauri
cargo test --lib                   # unit tests (DuckDB, Excel, SQL guard, prompts)
cargo run --example make_samples   # writes a demo dataset to samples/retail
cargo test -- --ignored codex_live # one real ChatGPT call through Codex
```

`npm run dev` alone runs the UI in a browser with a built-in demo backend, which is
handy for UI work. The first Rust build compiles DuckDB and takes a few minutes.

The header logo is `public/plumo-logo.png`; the round plum is `public/plumo-icon.png`.
Run `scripts\make-logo.ps1` to regenerate Tauri icons from the round plum, or pass
`-Source` with another square PNG. The existing header logo is preserved.

**Layout**

```
src/ui/              buttons, menus, dialogs and the other building blocks
src/viz/             charts (ECharts), bar lists, sparklines
src/components/      the sidebar, the dashboard page, settings, search, table preview
src/styles/          design tokens (colours, type sizes) and the global layer
src-tauri/src/
  engine.rs          folder scan, DuckDB loading, column profiles, locked-down queries
  excel.rs           workbook sheets to CSV (header detection)
  providers/codex.rs ChatGPT via the Codex CLI
  providers/claude.rs Claude via the Anthropic Messages API
  prompt.rs          what the model is told
  spec.rs            the dashboard JSON format and its checks
  generate.rs        ask, run, repair loop
  commands.rs        commands the UI calls
docs/ui-contract.md  the command and type contract between UI and backend
docs/redesign.md     the design rules the interface follows
design/              the reference screen, and preview pages for each part of the UI
install.ps1          the one-line installer
```

**Release:** bump the version in `package.json`, `src-tauri/Cargo.toml` and
`src-tauri/tauri.conf.json`, then push a tag:

```powershell
git tag v0.1.0
git push origin v0.1.0
```

GitHub Actions builds the installer and publishes the release that `install.ps1` downloads.

## Roadmap

- Code-signed installer, so Windows SmartScreen doesn't warn
- macOS and Linux builds and a `curl | sh` installer
- An explore mode where the model can run queries before designing
- Official "Sign in with ChatGPT" without needing Codex installed

## License

MIT. Bundled libraries are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
