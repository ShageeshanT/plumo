// JSON shapes from the Rust backend. See docs/ui-contract.md and docs/dashboard-spec-v3.md.

/**
 * Which AI designs dashboards.
 * - local: Plumo's own private AI (llama.cpp + Qwen3.5-4B), downloaded once, runs on this computer.
 * - external: a model served by Ollama or LM Studio on this computer (Settings.external says which).
 * - codex: ChatGPT through the user's Codex CLI.  - claude: Claude through an API key.
 */
export type ProviderKind = 'local' | 'external' | 'codex' | 'claude';

/** A model found in Ollama or LM Studio running on this computer. */
export interface ExternalModel {
  kind: 'ollama' | 'lmstudio';
  /** OpenAI-compatible base URL, e.g. "http://127.0.0.1:11434/v1". */
  base_url: string;
  /** The model id to request, e.g. "llama3.2:3b". */
  model: string;
  /** For display: "Ollama · llama3.2:3b". */
  label: string;
}

/**
 * Progress of setting up the private AI (engine, then model). Sent as the `local-install` event.
 * When the model comes from a file on this computer it goes first: 'verifying' while the file is
 * checked, then 'model' only if it has to be copied (a hard link needs no copy), then the engine.
 */
export interface LocalInstall {
  stage: 'engine' | 'model' | 'verifying' | 'extracting' | 'done' | 'error' | 'cancelled';
  /** Bytes downloaded (or checked, or copied) so far in this stage, and its total. */
  received: number;
  total: number;
  /** An error or cancellation message, in plain words. */
  message: string | null;
}

/** Plumo's private AI on this computer. */
export interface LocalStatus {
  engine_installed: boolean;
  model_installed: boolean;
  /** Both are installed and verified. */
  ready: boolean;
  /** The engine is running now (it starts on the first question and stops when Plumo closes). */
  running: boolean;
  /** "Qwen3.5-4B". */
  model_name: string;
  /** Total download size of whatever is not installed yet, in bytes (0 when ready). */
  download_bytes: number;
  /** Bytes already downloaded by an interrupted install (kept in .part files; 0 if none). */
  partial_bytes: number;
  ram_total_gb: number;
  ram_available_gb: number;
  /** Set while an install is in progress or just ended. */
  install: LocalInstall | null;
  /**
   * The path of a copy of the model found elsewhere on this computer (same file name and size,
   * e.g. in LM Studio's or Hugging Face's folders, or Downloads), or null. Only looked for while
   * the model is not installed. When set, install_local uses it and download_bytes counts only
   * the engine.
   */
  found_model: string | null;
}

export interface Settings {
  provider: ProviderKind | null;
  claude_model: string;
  codex_model: string | null;
  share_samples: boolean;
  last_folder: string | null;
  /** Most recent first, at most 8. Maintained by open_folder. */
  recent_folders: string[];
  pinned_dashboards: string[];
  /** The Ollama or LM Studio model used when provider is 'external'. */
  external: ExternalModel | null;
  /** The user answered the first-run "set up private AI" prompt (installed it or chose another AI). */
  local_prompt_dismissed: boolean;
}

export interface CodexStatus {
  installed: boolean;
  signed_in: boolean;
  version: string | null;
  detail: string;
}
export interface ClaudeStatus {
  has_key: boolean;
  key_source: 'saved' | 'environment' | null;
  claude_code_installed: boolean;
}
export interface ConnectionStatus {
  local: LocalStatus;
  codex: CodexStatus;
  claude: ClaudeStatus;
  /** Models found in Ollama or LM Studio on this computer (empty when neither is running). */
  external: ExternalModel[];
}

export interface ColumnInfo {
  name: string;
  dtype: string;
  min: string | null;
  max: string | null;
  approx_unique: number | null;
  null_pct: number | null;
  top_values: [string, number][];
  examples: string[];
}
export interface TableInfo {
  name: string;
  source: string;
  sheet: string | null;
  rows: number;
  columns: ColumnInfo[];
}
export interface SkippedFile {
  path: string;
  reason: string;
}
export interface FolderInfo {
  path: string;
  key: string;
  tables: TableInfo[];
  skipped: SkippedFile[];
  load_ms: number;
  reloaded_files: number;
}

export type CellValue = string | number | boolean | null;
export type ColumnKind = 'number' | 'text' | 'date' | 'time' | 'bool' | 'other';
export interface QueryResult {
  columns: string[];
  types: ColumnKind[];
  rows: CellValue[][];
  truncated: boolean;
}

export type WidgetKind =
  | 'kpi'
  | 'hero'
  | 'line'
  | 'area'
  | 'bar'
  | 'stacked_bar'
  | 'hbar'
  | 'breakdown'
  | 'donut'
  | 'list'
  | 'scatter'
  | 'heatmap'
  | 'histogram'
  | 'table';
export type ValueFormat = 'auto' | 'integer' | 'decimal' | 'percent' | 'currency';
export type WidgetSize = 'sm' | 'md' | 'lg' | 'full';
export type Highlight = 'none' | 'last' | 'max' | 'min';

export interface Widget {
  id: string;
  type: WidgetKind;
  title: string;
  subtitle: string | null;
  sql: string;
  /**
   * kpi only: a second SELECT returning the value over time, oldest first
   * (column 1 = period, column 2 = number). Drawn as the sparkline beside the figure.
   */
  trend_sql: string | null;
  x: string | null;
  y: string[];
  series: string | null;
  detail: string | null;
  compare: string | null;
  target: string | null;
  highlight: Highlight;
  headline: string | null;
  body: string | null;
  format: ValueFormat;
  currency: string | null;
  size: WidgetSize;
}
export interface DashboardSpec {
  title: string;
  summary: string;
  widgets: Widget[];
  /** Three short follow-up questions the model suggests, answerable from this data. */
  followups: string[];
}
export interface DashboardDoc {
  id: string;
  folder: string;
  question: string;
  history: string[];
  provider: ProviderKind;
  created_ms: number;
  updated_ms: number;
  spec: DashboardSpec;
  /** Earlier specs, oldest first, at most 10. undo_dashboard restores the last. */
  versions: DashboardSpec[];
}
export interface WidgetData {
  id: string;
  result: QueryResult | null;
  /** Result of the widget's trend_sql, or null when it has none or the query failed. */
  trend: QueryResult | null;
  error: string | null;
}
export interface DashboardView {
  doc: DashboardDoc;
  data: WidgetData[];
  /** "Private AI", "ChatGPT", "Claude", or the external model's label. */
  provider_label: string;
  elapsed_ms: number;
  notes: string[];
}
export interface DashboardMeta {
  id: string;
  title: string;
  question: string;
  updated_ms: number;
  widgets: number;
  pinned: boolean;
  /** Whether undo_dashboard has a version to restore. */
  can_undo: boolean;
}

export interface TablePreview {
  table: string;
  /** Total rows in the table. */
  rows: number;
  columns: ColumnInfo[];
  /** The first rows, in file order. */
  result: QueryResult;
}
