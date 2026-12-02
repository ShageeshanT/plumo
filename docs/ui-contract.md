# Plumo UI contract and frontend spec

Plumo is a Tauri 2 desktop app. The Rust backend (`src-tauri/`) finds data files
in a folder, loads them into DuckDB, asks ChatGPT (through the user's Codex CLI) or
Claude (API key) to design a dashboard as JSON, runs every widget's SQL locally,
and returns the dashboard with its data. The React frontend (`src/`) draws it.

This file is the contract between the two, plus the spec for the frontend.

## Stack and constraints

- React 19 + TypeScript (strict, `noUnusedLocals`, `noUnusedParameters`), Vite 8.
  `npm run build` runs `tsc && vite build` and must pass.
- Already installed, use these and add nothing else: `echarts` 6 (import from
  `echarts/core`, `echarts/charts`, `echarts/components`, `echarts/renderers`,
  `echarts/features` to keep the bundle small), `lucide-react` icons,
  `@tauri-apps/api` 2, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-opener`.
- The CSP allows only `'self'`: no external fonts, scripts, images or CDNs, and no inline
  `<script>`. Inline styles are allowed.
- Font: the system sans, `system-ui, -apple-system, "Segoe UI Variable Text", "Segoe UI", sans-serif`.
- Light and dark mode follow the OS (`prefers-color-scheme`), with every color a CSS
  custom property on `:root`.

## Talking to the backend

Detect Tauri with `"__TAURI_INTERNALS__" in window`. In Tauri call
`invoke(name, args)` from `@tauri-apps/api/core`. Outside Tauri (plain
`npm run dev` in a browser), use a **mock backend** with realistic demo data
(see "Demo mode"), so the whole UI can be previewed in a browser.

Commands reject with a plain string error message, ready to show to the user.
JS argument names are camelCase; Tauri maps them to the Rust snake_case names.

| Command | Args | Returns | Notes |
|---|---|---|---|
| `get_settings` | none | `Settings` | |
| `save_settings` | `{ settings: Settings }` | `Settings` | `last_folder` is ignored (the backend sets it) |
| `connection_status` | none | `ConnectionStatus` | Takes about 1 s (runs `codex login status`) |
| `codex_sign_in` | none | `CodexStatus` | Opens the browser for "Sign in with ChatGPT" and resolves when done (up to 10 min). Emits `codex-login-url` |
| `save_claude_key` | `{ key: string }` | `ClaudeStatus` | Validates the key with Anthropic, then saves it in the OS credential store |
| `remove_claude_key` | none | `ClaudeStatus` | |
| `open_folder` | `{ path: string }` | `FolderInfo` | Emits `folder-progress`. First open of a big folder can take seconds |
| `refresh_folder` | none | `FolderInfo` | Re-reads changed files only |
| `current_folder` | none | `FolderInfo \| null` | |
| `generate_dashboard` | `{ question: string, baseId: string \| null }` | `DashboardView` | 10 to 60 s. Emits `gen-progress`. `baseId` set means "change this saved dashboard" (a follow-up request) |
| `list_dashboards` | none | `DashboardMeta[]` | Saved dashboards of the open folder, newest first |
| `open_dashboard` | `{ id: string }` | `DashboardView` | Re-runs the queries (no AI call), fast |
| `delete_dashboard` | `{ id: string }` | `null` | |
| `preview_table` | `{ table: string, limit: number }` | `TablePreview` | The first rows of a table, in file order |
| `run_widget` | `{ dashboardId, widgetId, sql }` | `DashboardView` | Replaces one widget's `sql` after running and checking it; saves the old spec for undo. The widget's `trend_sql` is kept |
| `remove_widget` | `{ dashboardId, widgetId }` | `DashboardView` | Saves the old spec for undo |
| `undo_dashboard` | `{ id: string }` | `DashboardView` | Restores the newest earlier spec; errors when there is none |
| `rename_dashboard`, `duplicate_dashboard`, `pin_dashboard` | `{ id, title }`, `{ id }`, `{ id, pinned }` | `DashboardMeta[]` | |
| `save_text_file` | `{ path: string, contents: string }` | `null` | Absolute `.csv`, `.html` or `.json` paths outside system folders |
| `watch_folder` | `{ enabled: boolean }` | `null` | Emits `folder-changed` when files change |
| `data_location` | none | `string` | Folder where settings and dashboards are stored |

Events (from `listen(name, e => e.payload)` in `@tauri-apps/api/event`; the payload is a string):
`folder-progress` (for example "Reading sales.csv (2 of 5)…"), `gen-progress` (for example
"Asking ChatGPT to design your dashboard…", "Running 8 queries…", "Fixing 2 widgets…"),
and `codex-login-url` (the sign-in URL, to show as a fallback link if the browser didn't open).

Other Tauri APIs:
- Folder picker: `open({ directory: true, multiple: false, title })` from `@tauri-apps/plugin-dialog`. It returns a path or null.
- Links: `openUrl(url)` from `@tauri-apps/plugin-opener`.
- Drag and drop: `getCurrentWebview().onDragDropEvent(e => …)` from `@tauri-apps/api/webview`.
  On `e.payload.type === "drop"`, open `e.payload.paths[0]`. A dropped file opens its
  folder; the backend handles that.

## Types (JSON from the backend, field names exactly as shown)

> The dashboard format is now **v3**: no theme, `heatmap` and `histogram` widgets, a kpi
> `trend_sql` whose result arrives as `WidgetData.trend`, and the hero as the finding. See
> [dashboard-spec-v3.md](dashboard-spec-v3.md). `src/types.ts` is the current TypeScript
> version of every type below and wins over this block. The screens described further down
> are the first design; the current interface is specified in [redesign.md](redesign.md).

```ts
type ProviderKind = "codex" | "claude";

interface Settings {
  provider: ProviderKind | null;   // null = automatic (ChatGPT first, then Claude)
  claude_model: string;            // "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5"
  codex_model: string | null;      // null = Codex's default
  share_samples: boolean;          // send example values and ranges with column names
  last_folder: string | null;
  recent_folders: string[];        // most recent first, at most 8; kept by open_folder
  pinned_dashboards: string[];
}

interface CodexStatus { installed: boolean; signed_in: boolean; version: string | null; detail: string }
interface ClaudeStatus { has_key: boolean; key_source: "saved" | "environment" | null; claude_code_installed: boolean }
interface ConnectionStatus { codex: CodexStatus; claude: ClaudeStatus }

interface ColumnInfo {
  name: string; dtype: string;              // DuckDB type, for example "VARCHAR", "DOUBLE", "DATE", "BIGINT"
  min: string | null; max: string | null;   // numeric and date columns only
  approx_unique: number | null; null_pct: number | null;
  top_values: [string, number][];           // low-cardinality text columns
  examples: string[];                       // other text columns
}
interface TableInfo { name: string; source: string; sheet: string | null; rows: number; columns: ColumnInfo[] }
interface SkippedFile { path: string; reason: string }
interface FolderInfo {
  path: string; key: string; tables: TableInfo[]; skipped: SkippedFile[];
  load_ms: number; reloaded_files: number;
}

type CellValue = string | number | boolean | null;   // dates arrive as "2024-03-01" or "2024-03-01 13:45:00"
interface QueryResult {
  columns: string[];
  types: ("number" | "text" | "date" | "time" | "bool" | "other")[];
  rows: CellValue[][];        // row-major, same order as columns
  truncated: boolean;
}

type WidgetKind =
  | "kpi" | "hero" | "line" | "area" | "bar" | "stacked_bar" | "hbar" | "breakdown"
  | "donut" | "list" | "scatter" | "heatmap" | "histogram" | "table";
type ValueFormat = "auto" | "integer" | "decimal" | "percent" | "currency";
type WidgetSize = "sm" | "md" | "lg" | "full";
type Highlight = "none" | "last" | "max" | "min";
interface Widget {
  id: string; type: WidgetKind; title: string; subtitle: string | null; sql: string;
  trend_sql: string | null;   // kpi only: SELECT returning (period, number) oldest first
  x: string | null;           // category/time column (null for kpi, hero, table); numeric for scatter, histogram
  y: string[];                // numeric columns to plot; kpi: y[0] is the value; heatmap, histogram: y[0]
  series: string | null;      // long-format column whose values become separate series; heatmap rows
  detail: string | null;      // list: text under each label
  compare: string | null;     // kpi: previous-period value column
  target: string | null;      // kpi, breakdown, bar, line: goal value column
  highlight: Highlight;
  headline: string | null;    // hero: the finding, with {column} placeholders
  body: string | null;        // hero: supporting sentences, with {column} placeholders
  format: ValueFormat;        // applies to y values; percent = fraction 0..1
  currency: string | null;    // ISO code when format is currency
  size: WidgetSize;
}
interface DashboardSpec {
  title: string; summary: string; widgets: Widget[];
  followups: string[];        // exactly three follow-up questions (no theme: removed in v3)
}
interface DashboardDoc {
  id: string; folder: string; question: string; history: string[];
  provider: ProviderKind; created_ms: number; updated_ms: number; spec: DashboardSpec;
  versions: DashboardSpec[];  // earlier specs, oldest first, at most 10
}
interface WidgetData {
  id: string; result: QueryResult | null;
  trend: QueryResult | null;  // the kpi's trend_sql result; null when absent, failed, <2 rows or non-numeric
  error: string | null;
}
interface DashboardView {
  doc: DashboardDoc; data: WidgetData[];      // data[i].id matches doc.spec.widgets[j].id
  provider_label: "ChatGPT" | "Claude"; elapsed_ms: number;
  notes: string[];                            // for example widgets that were left out
}
interface DashboardMeta {
  id: string; title: string; question: string; updated_ms: number; widgets: number;
  pinned: boolean; can_undo: boolean;
}
```

Trend results: `columns` is `[period, value]`, `types[1]` is `"number"`, `rows` has 2 to 120 entries,
oldest first, the first column usually a date (`"2024-03-01"`). A trend never sets `error`.
Dashboards saved before v3 still carry `"theme"`; the backend ignores it and no longer writes it.

The backend has already checked that `x`, `y` and `series` exist in the widget's result,
using the result's exact spelling, and that `y` columns are numeric (a KPI may also
show a date or text value).

## Screens and behavior

Layout: a left sidebar (about 272 px) and the main area (top bar, content, and a
bottom request bar when a dashboard is open).

1. **First run.** If neither ChatGPT (codex installed and signed in) nor Claude
   (has_key) is connected, open the Connections dialog automatically.
2. **Home (no folder open).** A centered card headed "Turn a folder of
   spreadsheets into a dashboard" with a primary "Choose a folder" button.
   Supported formats: CSV, TSV, Excel (.xlsx .xls .xlsm .ods), Parquet, JSON.
   Mention drag and drop, and a privacy line: "Your files stay on this computer. Only column
   names and short summaries are sent to the AI." On startup, if
   `current_folder()` is null and `settings.last_folder` is set, reopen it automatically
   (and silently fall back to Home if that fails).
3. **Folder open, no dashboard.** An ask view headed "What do you want to know?",
   with a multi-line input (Enter builds, Shift+Enter adds a new line), a "Build dashboard"
   button and up to 4 suggestion chips derived from the catalog. Example
   heuristics: always "Give me an overview of everything". If a table has a date
   column and a numeric column, "How has <numeric> changed over time?". With a text
   column of 2 to 30 values, "Compare <numeric> by <category>". Also "Top 10 <category>
   by <numeric>". Show a compact line saying what was found: "4 tables · 12,480 rows · from 3 files".
   If `skipped` isn't empty, show a muted, expandable "2 files skipped" list with reasons.
4. **Building.** While `generate_dashboard` runs, show a progress panel in the
   content area: a spinner, the latest `gen-progress` message, earlier messages
   as a checked list, and elapsed seconds. Inputs are disabled. On error, show the
   message in a red-tinted callout with a "Try again" action.
5. **Dashboard view.**
   - Header: title (large), summary (secondary ink), and a meta line: "Built by
     ChatGPT in 14 s · 3 tables · updated 2 min ago".
   - `notes` appear as a quiet yellow callout ("2 widgets were left out", with details expandable).
   - A 12-column CSS grid with `grid-auto-flow: row dense`: sm spans 3, md 6,
     lg 8, full 12. Under 1100 px wide, sm spans 6 and md and lg span 12. Under 720 px everything spans 12.
   - **v3 note:** a `hero` is the finding, drawn as a paragraph of text (not a card); `kpi`
     widgets go in one strip and show a sparkline from `WidgetData.trend` when it is not null;
     `heatmap` and `histogram` are drawn as described in redesign.md.
   - **KPI card** (about 120 px tall): title, big value (format with compact
     notation such as "$1.2M"), optional subtitle. If `y.length > 1`, the second
     column is a comparison: show "▲ 12.3% vs <label>" or "▼ …" in secondary ink.
     That's neutral, because up isn't always good.
   - **Chart card** (about 340 px tall): title, subtitle, and a small icon toggle
     to switch between chart and table view (the accessible data view). A "SQL" icon
     button shows the query in a small monospace popover or expandable block.
   - **Table widget**: a scrollable table (max about 420 px), sticky header, numeric
     columns right-aligned with `tabular-nums`, `y` columns formatted with the
     widget's format, and "Showing first N rows" if truncated.
   - Error state (only for reopened dashboards whose data changed): show the error text in the card.
   - Bottom request bar: input "Ask for a change, e.g. 'show revenue by week' or
     'add a breakdown by region'". It calls `generate_dashboard(text, doc.id)` and
     replaces the view. Next to it, "New dashboard" goes back to the ask view.
   - Top bar actions: "Refresh data" re-runs `open_dashboard(id)` (after
     `refresh_folder()`), and "Export PDF" calls `window.print()`. A print stylesheet
     hides the sidebar, top bar and request bar, and avoids breaking cards.
6. **Sidebar.**
   - App name "Plumo" with a small chart icon.
   - Folder section: the folder name (full path in a tooltip) with "Change" and
     refresh buttons, and a "No folder" state.
   - Tables: a collapsible list with the table name, source file (plus sheet) and row
     count. Expanding a table shows its columns with a type badge.
   - Saved dashboards: a list (title, relative time), with a click to open (via
     `open_dashboard`) and a delete icon on hover (confirm first). The current one is highlighted.
   - Bottom: an AI status pill ("ChatGPT connected", "Claude connected", or "Not
     connected") that opens Connections.
7. **Connections dialog** (modal; Esc and the backdrop close it):
   - **ChatGPT card (via OpenAI Codex)**:
     - Signed in: "Connected. Uses your ChatGPT plan through Codex" plus the version.
     - Installed but not signed in: a "Sign in with ChatGPT" button that runs `codex_sign_in`.
       While waiting, it says "Finish signing in in your browser…" and shows the
       `codex-login-url` link if one arrives.
     - Not installed: "Install the OpenAI Codex CLI, then check again", the copyable
       command `npm install -g @openai/codex`, a link to `https://developers.openai.com/codex/cli`,
       and a "Check again" button.
   - **Claude card (Anthropic API key)**:
     - With a key: "Connected with an API key saved in Windows Credential Manager"
       (or "…from the ANTHROPIC_API_KEY environment variable"), a Remove button (saved keys only), and a
       model select: Claude Opus 5.5 (`claude-opus-5-5`, default, best), Claude Sonnet 5.5
       (`claude-sonnet-5-5`, faster) and Claude Haiku 5.5 (`claude-haiku-5-5`, cheapest).
     - Without a key: a password input, a Save button that runs `save_claude_key` and shows its error inline,
       and a "Get an API key" link to `https://platform.claude.com/settings/keys`.
     - If `claude_code_installed` is true, a muted note: "Claude Code is installed, but
       Anthropic doesn't allow other apps to use a Claude subscription login, so
       Plumo uses an API key. A dashboard usually costs a few cents."
   - **"Use for dashboards"**: a segmented control with Automatic, ChatGPT and Claude
     (`settings.provider` null, "codex" or "claude").
   - **Privacy**: a checkbox "Send example values with column names (better
     dashboards)", for `share_samples`.
   - A footer line: "Settings and dashboards are stored in <data_location>".
   - Save settings on change (call `save_settings` with the full object).

## Charts (ECharts)

Use this palette and these mark rules exactly.

Categorical series colors, assigned in this fixed order and never cycled. Past 8
series, fold the rest into "Other" in the muted gray:

| slot | light | dark |
|---|---|---|
| 1 | `#2a78d6` | `#3987e5` |
| 2 | `#eb6834` | `#d95926` |
| 3 | `#1baf7a` | `#199e70` |
| 4 | `#eda100` | `#c98500` |
| 5 | `#e87ba4` | `#d55181` |
| 6 | `#008300` | `#0ca30c` |
| 7 | `#6250d6` | `#9085e9` |
| 8 | `#e34948` | `#e66767` |

Chrome, light then dark:
- Chart and card surface: `#fcfcfb` / `#1a1a19`. Page plane: `#f9f9f7` / `#0d0d0d`.
- Ink: primary `#0b0b0b` / `#f0efec`, secondary `#52514e` / `#c3c2b7`, muted (axes, labels) `#898781` in both.
- Gridline `#e1e0d9` / `#2c2c2a`. Baseline and axis line `#c3c2b7` / `#383835`.
- Card border: `rgba(11,11,11,0.10)` / `rgba(255,255,255,0.10)`.
- Status: critical `#d03b3b`, warning `#fab219`.

Rebuild the chart options when the color scheme changes (`matchMedia`).

Mark rules:
- Lines are 2 px, not smooth. Markers are 8 px, shown only when there are 24 points or fewer. Area fill opacity is about 0.15.
- Bars have 4 px rounded corners at the data end only (top for vertical bars, right for hbar), `barMaxWidth` 36,
  and a 2 px surface-colored gap between adjacent bars and stacked segments (border in the surface color).
- Pie is a donut (radius 55% to 78%) with a 2 px surface border and at most 8 slices (fold the rest into "Other").
- Scatter markers are 8 px. Use at most 3 series colors there and fold the rest into "Other".
- Grid and axes stay recessive: hairline split lines in the gridline color, axis labels in muted 11 px, no axis line on value axes.
- Legend only when there are 2 or more series (top, `roundRect` icons, secondary ink). For line charts with 4 series or fewer, also label each line end with its series name (`endLabel`).
- Tooltips: line and area use `trigger: "axis"` with a line crosshair; bars use axis with a shadow pointer;
  pie and scatter use `trigger: "item"`. The tooltip uses the surface background, a hairline border and primary ink,
  with values formatted with the widget's format.
- Text never wears a series color: labels, values and legends stay in ink colors.
- Never a second y-axis.

Data preparation:
- With `series` set (long format), pivot: x values in first-seen order; series ordered by total
  descending; top 7 plus "Other" when there are more than 8; values summed.
- Without `series`: one series per `y` column (at most 8), one point per row.
- hbar: categories on the y-axis with the first row at the top (`inverse: true`).
- Category labels that are ISO dates are formatted by granularity: all Jan 1 gives "2024"; all quarter starts give
  "Q1 2024"; all 1st of the month gives "Jan 2024"; otherwise "Jan 5" (add the year if the values span more than one year);
  with a time, "Jan 5 14:00".
- Number formatting with `Intl.NumberFormat` (cache the formatters):
  - percent: `style: "percent"`, up to 1 decimal.
  - currency: `style: "currency"` with the code (fall back to plain numbers if the code is invalid).
  - integer: 0 decimals. decimal: up to 2. auto: 0 for integers, else up to 2.
  - Axis ticks and KPI values use compact notation for absolute values of 10,000 and up.
- Null values render as "–" in tables and as gaps in charts.

## Demo mode (no Tauri)

`npm run dev` in a normal browser must show a believable demo. Mock every command with small delays
and mock events for progress:
- A folder `C:\Users\demo\Documents\Sales data` with tables `orders` (orders.csv, 12,480 rows,
  columns order_date DATE, region VARCHAR, category VARCHAR, channel VARCHAR, revenue DOUBLE, units BIGINT),
  `customers` (customers.xlsx, sheet "Customers", 1,920 rows) and `targets` (targets.xlsx, sheet "2024", 48 rows).
- Three saved dashboards. "Revenue and growth" reproduces `design/sample-dashboard.html` (a hero finding, four kpis
  with trends, revenue against plan, revenue by region as hbar, revenue by channel as stacked_bar, best-selling products as
  a table). "Operations" and "Store performance" together cover the other kinds: area, heatmap, histogram, scatter, list,
  line with series, donut, bar with `highlight` and breakdown with targets. Kpis carry `trend_sql` and the data carries `trend`.
- Codex connected in the mock, and Claude without a key.
- `generate_dashboard` emits 3 or 4 progress messages over about 3 seconds and returns the demo dashboard.

## Files

Put the frontend in `src/`, organized as you see fit (for example `types.ts`, `api.ts`,
`mock.ts`, `charts.ts`, `format.ts`, `components/…`, `styles.css`, `App.tsx`,
`main.tsx`). Replace the template's `App.tsx`, `App.css`, `main.tsx` and
`assets/react.svg`, and set the `index.html` title to "Plumo" (drop the vite.svg
icon link). Don't change anything in `src-tauri/`, `package.json` or the lockfile.
