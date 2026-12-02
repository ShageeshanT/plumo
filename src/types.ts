// JSON shapes from the Rust backend. See docs/ui-contract.md and docs/dashboard-spec-v3.md.

export type ProviderKind = 'codex' | 'claude';

export interface Settings {
  provider: ProviderKind | null;
  claude_model: string;
  codex_model: string | null;
  share_samples: boolean;
  last_folder: string | null;
  /** Most recent first, at most 8. Maintained by open_folder. */
  recent_folders: string[];
  pinned_dashboards: string[];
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
  codex: CodexStatus;
  claude: ClaudeStatus;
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
  provider_label: 'ChatGPT' | 'Claude';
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
