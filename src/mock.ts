import { answeringAi, type AiChoice } from './ai';
import type { ChartCopy } from './viz/copy';
import type {
  CellValue,
  ColumnInfo,
  ColumnKind,
  ConnectionStatus,
  DashboardMeta,
  DashboardSpec,
  DashboardView,
  ExternalModel,
  FolderInfo,
  LocalInstall,
  LocalStatus,
  QueryResult,
  Settings,
  Widget,
} from './types';

type Handler = (payload: string) => void;
const events = new Map<string, Set<Handler>>();
const delay = (ms = 220) => new Promise((resolve) => setTimeout(resolve, ms));
const emit = (name: string, text: string) => events.get(name)?.forEach((fn) => fn(text));

export function mockListen(name: string, handler: Handler) {
  const set = events.get(name) ?? new Set<Handler>();
  set.add(handler);
  events.set(name, set);
  return () => {
    set.delete(handler);
  };
}

/**
 * Which AI state the demo starts in, from the page's `?ai=` parameter:
 * - (none)      first launch: the private AI is not installed and its setup page has not been answered
 * - ready       the private AI is installed and chosen; ChatGPT is signed in too
 * - chatgpt     the private AI was declined and ChatGPT is ready (the demo before the private AI)
 * - none        the setup page was answered and no AI is ready
 * - low-memory  first launch on a 6 GB computer; low-free: 16 GB but only 2.4 GB free
 * - fail        first launch where the first download attempt breaks part way through the model
 * - found       first launch where a copy of the model is already on this computer (found_model):
 *               setting up checks it, links it and downloads only the engine
 * A model file picked with "Use a model file I already have" (chooseModelFile's demo path, on D:)
 * is checked and then copied, since it is on another drive.
 */
const scenario = new URLSearchParams(window.location.search).get('ai') ?? '';
const firstRun = ['', 'low-memory', 'low-free', 'fail', 'found'].includes(scenario);

const ENGINE_BYTES = 25_565_576;
const MODEL_BYTES = 2_740_937_888;
/** The copy of the model the `found` scenario finds. */
const FOUND_MODEL =
  scenario === 'found' ? 'C:\\Users\\demo\\Desktop\\llm-bench\\models\\Qwen3.5-4B-Q4_K_M.gguf' : null;
/** Ollama and LM Studio models appear from the second check on, so Detect has something to find. */
const ollamaModel: ExternalModel = {
  kind: 'ollama',
  base_url: 'http://127.0.0.1:11434/v1',
  model: 'llama3.2:3b',
  label: 'Ollama · llama3.2:3b',
};
const lmStudioModel: ExternalModel = {
  kind: 'lmstudio',
  base_url: 'http://127.0.0.1:1234/v1',
  model: 'qwen2.5-7b-instruct',
  label: 'LM Studio · qwen2.5-7b-instruct',
};

let settings: Settings = {
  provider: scenario === 'ready' ? 'local' : null,
  claude_model: 'claude-opus-5-5',
  codex_model: null,
  share_samples: true,
  last_folder: null,
  recent_folders: [],
  pinned_dashboards: ['revenue-and-growth'],
  external: null,
  local_prompt_dismissed: !firstRun,
};
const local: LocalStatus = {
  engine_installed: scenario === 'ready',
  model_installed: scenario === 'ready',
  ready: scenario === 'ready',
  running: false,
  model_name: 'Qwen3.5-4B',
  download_bytes: scenario === 'ready' ? 0 : FOUND_MODEL ? ENGINE_BYTES : ENGINE_BYTES + MODEL_BYTES,
  partial_bytes: 0,
  ram_total_gb: scenario === 'low-memory' ? 5.9 : 15.7,
  ram_available_gb: scenario === 'low-memory' ? 2.2 : scenario === 'low-free' ? 2.4 : 9.1,
  install: null,
  found_model: FOUND_MODEL,
};
const codexReady = scenario === 'ready' || scenario === 'chatgpt';
const status: Omit<ConnectionStatus, 'local'> = {
  codex: {
    installed: scenario !== 'none',
    signed_in: codexReady,
    version: scenario === 'none' ? null : 'codex-cli 0.77.0',
    detail: codexReady ? 'Signed in with ChatGPT' : 'Not signed in. Run codex login or use the button below.',
  },
  claude: { has_key: false, key_source: null, claude_code_installed: true },
  external: [],
};
let statusChecks = 0;

/** Bytes of each file already downloaded; a cancelled or failed download continues from here. */
const partial = { engine: 0, model: 0 };
let installing = false;
let cancelRequested = false;
let failOnce = scenario === 'fail';
const TICK = 150;

function sendInstall(
  stage: LocalInstall['stage'],
  received: number,
  total: number,
  message: string | null = null,
) {
  local.install = { stage, received: Math.round(received), total, message };
  local.partial_bytes = Math.round(
    (local.engine_installed ? 0 : partial.engine) + (local.model_installed ? 0 : partial.model),
  );
  emit('local-install', JSON.stringify(local.install));
}

/** Streams one file, as the real download does: progress every tick, stopping on cancel or a (scripted) failure. */
async function downloadFile(stage: 'engine' | 'model', total: number, ms: number): Promise<boolean> {
  const step = total / (ms / TICK);
  while (partial[stage] < total) {
    if (cancelRequested) {
      sendInstall('cancelled', partial[stage], total, 'Download cancelled.');
      return false;
    }
    partial[stage] = Math.min(total, partial[stage] + step * (0.8 + Math.random() * 0.4));
    if (stage === 'model' && failOnce && partial[stage] > total * 0.4) {
      failOnce = false;
      sendInstall('error', partial[stage], total, 'The connection to huggingface.co was lost');
      return false;
    }
    sendInstall(stage, partial[stage], total);
    await delay(TICK);
  }
  return true;
}

/** A short stage that reads through `total` bytes (checking a file's SHA-256, unpacking the engine). */
async function quickStage(stage: 'verifying' | 'extracting', total: number, ms: number) {
  const steps = Math.max(1, Math.round(ms / TICK));
  for (let i = 1; i <= steps; i++) {
    sendInstall(stage, (total * i) / steps, total);
    await delay(TICK);
  }
}

/** Reads through a model file on this computer (checking it, or copying it), stopping on cancel. */
async function fileStage(stage: 'verifying' | 'model', ms: number): Promise<boolean> {
  const steps = Math.max(1, Math.round(ms / TICK));
  for (let i = 1; i <= steps; i++) {
    if (cancelRequested) {
      sendInstall('cancelled', (MODEL_BYTES * (i - 1)) / steps, MODEL_BYTES, 'The download was cancelled.');
      return false;
    }
    sendInstall(stage, (MODEL_BYTES * i) / steps, MODEL_BYTES);
    await delay(TICK);
  }
  return true;
}

/**
 * About 8 seconds: the engine, checked and unpacked; then the model, checked; then done.
 * With `modelFile` (found or picked), that file is checked first, copied when it is on another
 * drive than Plumo's (otherwise linked, which takes no time), and only the engine is downloaded.
 */
async function simulateInstall(modelFile: string | null) {
  installing = true;
  cancelRequested = false;
  try {
    if (modelFile && !local.model_installed) {
      if (!(await fileStage('verifying', 1500))) return;
      if (!/^c:/i.test(modelFile) && !(await fileStage('model', 1800))) return;
      local.model_installed = true;
      local.found_model = null;
      partial.model = 0;
      local.download_bytes = local.engine_installed ? 0 : ENGINE_BYTES;
    }
    if (!local.engine_installed) {
      if (!(await downloadFile('engine', ENGINE_BYTES, 900))) return;
      await quickStage('verifying', ENGINE_BYTES, 300);
      await quickStage('extracting', ENGINE_BYTES, 300);
      local.engine_installed = true;
      local.download_bytes = MODEL_BYTES;
    }
    if (!local.model_installed) {
      if (!(await downloadFile('model', MODEL_BYTES, 5400))) return;
      await quickStage('verifying', MODEL_BYTES, 1050);
      local.model_installed = true;
    }
    local.ready = true;
    local.download_bytes = 0;
    partial.engine = partial.model = 0;
    local.partial_bytes = 0;
    sendInstall('done', MODEL_BYTES, MODEL_BYTES);
  } finally {
    installing = false;
  }
}

const connectionStatus = (): ConnectionStatus => ({
  ...structuredClone(status),
  local: structuredClone(local),
});
const column = (name: string, dtype: string, unique: number | null = null): ColumnInfo => ({
  name,
  dtype,
  min: dtype === 'DATE' ? '2024-01-01' : null,
  max: dtype === 'DATE' ? '2024-12-31' : null,
  approx_unique: unique,
  null_pct: 0,
  top_values: [],
  examples: [],
});
const demoFolder: FolderInfo = {
  path: 'C:\\Users\\demo\\Documents\\Sales data',
  key: 'demo-sales',
  load_ms: 380,
  reloaded_files: 3,
  skipped: [],
  tables: [
    {
      name: 'orders',
      source: 'orders.csv',
      sheet: null,
      rows: 12480,
      columns: [
        column('order_date', 'DATE'),
        column('customer_id', 'BIGINT', 1920),
        column('region', 'VARCHAR', 4),
        column('category', 'VARCHAR', 4),
        column('channel', 'VARCHAR', 3),
        column('revenue', 'DOUBLE'),
        column('units', 'BIGINT'),
        column('order_hour', 'BIGINT', 13),
      ],
    },
    {
      name: 'customers',
      source: 'customers.xlsx',
      sheet: 'Customers',
      rows: 1920,
      columns: [
        column('customer_id', 'BIGINT'),
        column('customer_name', 'VARCHAR'),
        column('region', 'VARCHAR', 4),
        column('segment', 'VARCHAR', 3),
      ],
    },
    {
      name: 'targets',
      source: 'targets.xlsx',
      sheet: '2024',
      rows: 48,
      columns: [column('month', 'DATE'), column('region', 'VARCHAR', 4), column('revenue_target', 'DOUBLE')],
    },
  ],
};
let folder: FolderInfo | null = null;
let watchTimer: ReturnType<typeof setInterval> | undefined;
const stopWatching = () => {
  if (watchTimer !== undefined) clearInterval(watchTimer);
  watchTimer = undefined;
};
const queryKey = (sql: string) => sql.trim().replace(/;$/, '').replace(/\s+/g, ' ').toLowerCase();
const demoQueries = new Map<string, QueryResult>();

function demoRows(table: string): CellValue[][] {
  if (table === 'customers')
    return Array.from({ length: 1920 }, (_, i) => [
      i + 1,
      ['Acme Studio', 'Northstar Co.', 'Bloom & Co.', 'Fieldwork', 'Goodform'][i % 5],
      ['North', 'South', 'East', 'West'][i % 4],
      ['Consumer', 'Small business', 'Enterprise'][i % 3],
    ]);
  if (table === 'targets')
    return Array.from({ length: 48 }, (_, i) => [
      month(Math.floor(i / 4)),
      ['North', 'South', 'East', 'West'][i % 4],
      monthlyTargets[Math.floor(i / 4)] / 4,
    ]);
  return Array.from({ length: 12480 }, (_, i) => [
    `2024-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    (i % 1920) + 1,
    ['North', 'South', 'East', 'West'][i % 4],
    ['Technology', 'Furniture', 'Office', 'Lifestyle'][i % 4],
    ['Online', 'Retail', 'Wholesale'][i % 3],
    45 + (i % 240),
    (i % 8) + 1,
    (i % 13) + 8,
  ]);
}

/** The demo knows its saved queries and supports simple SELECT edits over sample rows. */
function demoQuery(sql: string): QueryResult {
  const key = queryKey(sql);
  const known = demoQueries.get(key);
  if (known) return structuredClone(known);
  const match = /^select\s+(.+?)(?:\s+from\s+"?(orders|customers|targets)"?)?(?:\s+limit\s+(\d+))?$/i.exec(
    key,
  );
  if (!match || /;|--|\/\*/.test(key))
    throw 'The demo supports simple SELECT queries over orders, customers and targets.';
  const table = demoFolder.tables.find((t) => t.name === match[2]);
  const source = table ? demoRows(table.name) : [[]];
  const fields = match[1] === '*' && table ? table.columns.map((c) => c.name) : match[1].split(/,\s*/);
  const columns: string[] = [];
  const types: ColumnKind[] = [];
  let aggregate = false;
  const values = fields.map((field) => {
    const parts = /^(.*?)(?:\s+as\s+"?([\w]+)"?)?$/.exec(field)!;
    const expression = parts[1].trim().replace(/^"|"$/g, '');
    columns.push(parts[2] ?? expression);
    const aggregation = /^(sum|avg|min|max|count)\((\*|"?\w+"?)\)$/.exec(expression);
    if (aggregation) {
      aggregate = true;
      const index = table?.columns.findIndex((c) => c.name === aggregation[2].replace(/"/g, '')) ?? -1;
      if (aggregation[2] !== '*' && index < 0) throw `Unknown column: ${aggregation[2]}`;
      if (aggregation[1] !== 'count' && table?.columns[index]?.dtype === 'VARCHAR')
        throw 'Choose a numeric column.';
      const numbers = source.map((row) => Number(row[index] ?? 0));
      const sum = numbers.reduce((a, b) => a + b, 0);
      const value =
        aggregation[1] === 'count'
          ? source.length
          : aggregation[1] === 'sum'
            ? sum
            : aggregation[1] === 'avg'
              ? sum / source.length
              : aggregation[1] === 'min'
                ? Math.min(...numbers)
                : Math.max(...numbers);
      types.push('number');
      return source.map(() => value);
    }
    const index = table?.columns.findIndex((c) => c.name === expression) ?? -1;
    if (index >= 0 && table) {
      types.push(
        table.columns[index].dtype === 'DATE'
          ? 'date'
          : table.columns[index].dtype === 'VARCHAR'
            ? 'text'
            : 'number',
      );
      return source.map((row) => row[index]);
    }
    if (/^-?\d+(\.\d+)?$/.test(expression)) {
      types.push('number');
      return source.map(() => Number(expression));
    }
    if (/^'[^']*'$/.test(expression)) {
      types.push('text');
      return source.map(() => expression.slice(1, -1));
    }
    throw `The demo cannot evaluate ${expression}. Try a column, number or SUM/COUNT query.`;
  });
  const count = aggregate ? 1 : source.length;
  const limit = Math.min(Number(match[3] ?? 500), 500);
  return {
    columns,
    types,
    rows: Array.from({ length: Math.min(count, limit) }, (_, i) => values.map((v) => v[i])),
    truncated: count > limit,
  };
}

function checkDemoWidget(widget: Widget, result: QueryResult) {
  const fix = (name: string) => {
    const index = result.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
    if (index < 0) throw `Column "${name}" isn't in the query's output.`;
    return result.columns[index];
  };
  if ((widget.type === 'kpi' || widget.type === 'hero') && !result.rows.length)
    throw 'The query returned no rows.';
  if (!['kpi', 'hero', 'table'].includes(widget.type) && (!widget.x || !widget.y.length))
    throw 'A chart needs x and y columns.';
  if (widget.type === 'kpi' && !widget.y.length) widget.y = [result.columns[0]];
  for (const field of ['x', 'series', 'detail', 'compare', 'target'] as const) {
    if (widget[field]) widget[field] = fix(widget[field]);
  }
  widget.y = widget.y.map(fix);
  for (const [index, name] of widget.y.entries()) {
    const kind = result.types[result.columns.indexOf(name)];
    if (kind !== 'number' && !(widget.type === 'kpi' && index === 0 && (kind === 'text' || kind === 'date')))
      throw `Column "${name}" must be numeric.`;
  }
  for (const name of [widget.compare, widget.target]) {
    if (name && result.types[result.columns.indexOf(name)] !== 'number')
      throw `Column "${name}" must be numeric.`;
  }
  if (
    ['scatter', 'histogram'].includes(widget.type) &&
    result.types[result.columns.indexOf(widget.x!)] !== 'number'
  ) {
    throw `A ${widget.type} needs a numeric x column.`;
  }
  if (widget.type === 'heatmap' && !widget.series) throw 'A heatmap needs x, series and a numeric y column.';
  if (['donut', 'breakdown', 'heatmap', 'histogram'].includes(widget.type) && result.rows.length < 2)
    throw 'This widget needs at least two rows.';
  if (widget.type === 'hero') {
    if (!widget.headline?.trim()) throw 'A hero needs a headline.';
    for (const field of ['headline', 'body'] as const) {
      if (widget[field])
        widget[field] = widget[field].replace(/\{([^}]+)\}/g, (_, name: string) => `{${fix(name)}}`);
    }
  }
}

function rememberSpec(view: DashboardView) {
  view.doc.versions.push(structuredClone(view.doc.spec));
  view.doc.versions = view.doc.versions.slice(-10);
}
function getSaved(id: unknown): DashboardView {
  const view = saved.get(String(id));
  if (!view) throw 'This dashboard could not be found.';
  return view;
}
function dashboardList(): DashboardMeta[] {
  return [...saved.values()]
    .map(({ doc }): DashboardMeta => ({
      id: doc.id,
      title: doc.spec.title,
      question: doc.question,
      updated_ms: doc.updated_ms,
      widgets: doc.spec.widgets.length,
      pinned: settings.pinned_dashboards.includes(doc.id),
      can_undo: doc.versions.length > 0,
    }))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_ms - a.updated_ms);
}
/** A kpi's trend is a bonus: any failure, or a result that can't draw a line, gives null. */
function demoTrend(widget: Widget): QueryResult | null {
  if (widget.type !== 'kpi' || !widget.trend_sql) return null;
  try {
    const trend = demoQuery(widget.trend_sql);
    trend.rows = trend.rows.slice(0, 120);
    return trend.columns.length >= 2 && trend.rows.length >= 2 && trend.types[1] === 'number' ? trend : null;
  } catch {
    return null;
  }
}
function refreshDemo(view: DashboardView) {
  view.data = view.doc.spec.widgets.map((widget) => {
    try {
      return { id: widget.id, result: demoQuery(widget.sql), trend: demoTrend(widget), error: null };
    } catch (error) {
      return { id: widget.id, result: null, trend: null, error: String(error) };
    }
  });
  view.doc.updated_ms = Date.now();
  saved.set(view.doc.id, view);
  return structuredClone(view);
}

// The first demo dashboard reproduces design/sample-dashboard.html; its arrays are the sample's, in dollars.
const monthlyRevenue = [
  73000, 79500, 82400, 90100, 103200, 100900, 108600, 104300, 116200, 112800, 130000, 147600,
];
const monthlyTargets = [
  82000, 86000, 90000, 94000, 100000, 104000, 106000, 110000, 114000, 120000, 138000, 156000,
];
const monthlyOrders = [780, 830, 850, 930, 1040, 1010, 1080, 1050, 1150, 1120, 1310, 1330];
const monthlyAverage = [93.6, 95.8, 96.9, 96.9, 99.2, 99.9, 100.6, 99.3, 101, 100.7, 99.2, 111];
/** Online and retail share of each month's revenue; wholesale is the rest. */
const channelShares = [
  [0.48, 0.37],
  [0.49, 0.37],
  [0.49, 0.36],
  [0.5, 0.36],
  [0.51, 0.35],
  [0.51, 0.35],
  [0.52, 0.34],
  [0.52, 0.34],
  [0.53, 0.33],
  [0.53, 0.33],
  [0.54, 0.33],
  [0.55, 0.32],
];
const channels = ['Online', 'Retail', 'Wholesale'];
const month = (i: number) => `2024-${String(i + 1).padStart(2, '0')}-01`;
const byMonth = (values: number[]): CellValue[][] => values.map((value, i) => [month(i), value]);
const channelRows: CellValue[][] = monthlyRevenue.flatMap((total, i) => {
  const online = Math.round(total * channelShares[i][0]);
  const retail = Math.round(total * channelShares[i][1]);
  return [online, retail, total - online - retail].map((value, n): CellValue[] => [
    month(i),
    channels[n],
    value,
  ]);
});
const regionRows: CellValue[][] = [
  ['North', 418260, 440000],
  ['South', 324636, 340000],
  ['East', 287178, 300000],
  ['West', 218526, 220000],
];
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Orders by weekday and hour, scaled to the 12,480 orders in the demo data. */
function heatmapRows(): CellValue[][] {
  const hourWeight = [0.3, 0.55, 0.8, 1, 0.95, 0.8, 0.7, 0.75, 0.85, 0.8, 0.6, 0.4, 0.25];
  const dayWeight = [1, 1.05, 1.1, 1.15, 1.1, 0.8, 0.6];
  const cells = weekdays.flatMap((day, d) =>
    hourWeight.map((w, h) => ({ day, hour: h + 8, weight: w * dayWeight[d] })),
  );
  const total = cells.reduce((sum, cell) => sum + cell.weight, 0);
  const rows = cells.map((cell): CellValue[] => [
    cell.hour,
    cell.day,
    Math.round((cell.weight / total) * 12480),
  ]);
  const peak = rows.reduce((best, row, i) => (Number(row[2]) > Number(rows[best][2]) ? i : best), 0);
  rows[peak][2] = Number(rows[peak][2]) + 12480 - rows.reduce((sum, row) => sum + Number(row[2]), 0);
  return rows;
}

const regionSql = `WITH actual AS (
  SELECT region, SUM(revenue) AS revenue FROM orders GROUP BY region
), goals AS (
  SELECT region, SUM(revenue_target) AS goal FROM targets GROUP BY region
)
SELECT a.region, a.revenue, g.goal
FROM actual a JOIN goals g USING (region)
ORDER BY a.revenue DESC`;
const monthly = (
  expression: string,
  name: string,
) => `SELECT CAST(DATE_TRUNC('month', order_date) AS DATE) AS month,
  ${expression} AS ${name}
FROM orders GROUP BY 1 ORDER BY 1`;
const planSql = `WITH actual AS (
  SELECT CAST(DATE_TRUNC('month', order_date) AS DATE) AS month, SUM(revenue) AS revenue
  FROM orders GROUP BY 1
), goals AS (
  SELECT month, SUM(revenue_target) AS plan FROM targets GROUP BY month
)
SELECT a.month, a.revenue, g.plan
FROM actual a JOIN goals g USING (month) ORDER BY a.month`;
const channelSql = (
  order: string,
) => `SELECT CAST(DATE_TRUNC('month', order_date) AS DATE) AS month, channel, SUM(revenue) AS revenue
FROM orders GROUP BY 1, 2 ORDER BY ${order}`;
const yearOverYear = (
  measure: string,
  name: string,
) => `SELECT ${measure} FILTER (WHERE year(order_date) = 2024) AS ${name},
  ${measure} FILTER (WHERE year(order_date) = 2023) AS previous
FROM orders`;

type DemoKind = 'revenue' | 'operations' | 'store';

const chatGpt: AiChoice = { kind: 'codex', label: 'ChatGPT', external: null };

function demoDashboard(kind: DemoKind, id: string, question: string, ai: AiChoice = chatGpt): DashboardView {
  const widgets: Widget[] = [];
  const data: DashboardView['data'] = [];
  const add = (
    id: string,
    type: Widget['type'],
    title: string,
    sql: string,
    columns: string[],
    types: ColumnKind[],
    rows: CellValue[][],
    extra: Partial<Widget> = {},
    trend: { sql: string; rows: CellValue[][] } | null = null,
  ) => {
    const single = type === 'kpi' || type === 'hero';
    widgets.push({
      id,
      type,
      title,
      subtitle: single ? null : 'January–December 2024',
      sql,
      trend_sql: trend?.sql ?? null,
      x: single || type === 'table' ? null : columns[0],
      y: type === 'table' || type === 'hero' ? [] : [columns[single ? 0 : 1]],
      series: null,
      detail: null,
      compare: null,
      target: null,
      highlight: 'none',
      headline: null,
      body: null,
      format: 'currency',
      currency: 'USD',
      size: type === 'kpi' ? 'sm' : type === 'hero' ? 'full' : 'md',
      ...extra,
    });
    const result: QueryResult = { columns, types, rows, truncated: false };
    demoQueries.set(queryKey(sql), structuredClone(result));
    let trendResult: QueryResult | null = null;
    if (trend) {
      trendResult = {
        columns: ['month', columns[0]],
        types: ['date', 'number'],
        rows: trend.rows,
        truncated: false,
      };
      demoQueries.set(queryKey(trend.sql), structuredClone(trendResult));
    }
    data.push({ id, result, trend: trendResult, error: null });
  };

  if (kind === 'revenue') {
    add(
      'finding',
      'hero',
      'The finding',
      `WITH months AS (
  SELECT SUM(revenue) AS revenue, SUM(revenue) FILTER (WHERE order_date >= DATE '2024-07-01') AS second_half
  FROM orders
)
SELECT revenue, (SELECT SUM(revenue_target) FROM targets) AS plan, second_half,
  printf('%.0f%%', 100.0 * revenue / (SELECT SUM(revenue_target) FROM targets)) AS attainment,
  printf('%.0f%%', 100.0 * (second_half / (revenue - second_half) - 1)) AS half_growth,
  'May, July and September' AS beat_months, 'January and December' AS gap_months
FROM months`,
      ['revenue', 'plan', 'second_half', 'attainment', 'half_growth', 'beat_months', 'gap_months'],
      ['number', 'number', 'number', 'text', 'text', 'text', 'text'],
      [[1248600, 1300000, 719500, '96%', '36%', 'May, July and September', 'January and December']],
      {
        headline: 'Revenue reached {revenue} in 2024, {attainment} of the {plan} plan.',
        body: 'The second half brought in {second_half}, {half_growth} more than the first, and three months beat plan: {beat_months}. The widest gaps were in {gap_months}.',
      },
    );
    add(
      'revenue',
      'kpi',
      'Revenue',
      yearOverYear('SUM(revenue)', 'revenue'),
      ['revenue', 'previous'],
      ['number', 'number'],
      [[1248600, 1056345]],
      { subtitle: 'vs 2023', compare: 'previous' },
      { sql: monthly('SUM(revenue)', 'revenue'), rows: byMonth(monthlyRevenue) },
    );
    add(
      'attainment',
      'kpi',
      'Plan attainment',
      'SELECT SUM(revenue) / (SELECT SUM(revenue_target) FROM targets) AS attainment, 1 AS goal FROM orders',
      ['attainment', 'goal'],
      ['number', 'number'],
      [[0.96, 1]],
      { subtitle: 'against the $1.30M plan', target: 'goal', format: 'percent', currency: null },
    );
    add(
      'orders',
      'kpi',
      'Orders',
      yearOverYear('COUNT(*)', 'orders'),
      ['orders', 'previous'],
      ['number', 'number'],
      [[12480, 11408]],
      { subtitle: 'vs 2023', compare: 'previous', format: 'integer', currency: null },
      { sql: monthly('COUNT(*)', 'orders'), rows: byMonth(monthlyOrders) },
    );
    add(
      'average-order',
      'kpi',
      'Average order',
      yearOverYear('AVG(revenue)', 'average_order'),
      ['average_order', 'previous'],
      ['number', 'number'],
      [[100.05, 92.55]],
      { subtitle: 'vs 2023', compare: 'previous' },
      { sql: monthly('AVG(revenue)', 'average_order'), rows: byMonth(monthlyAverage) },
    );
    add(
      'revenue-vs-plan',
      'line',
      'Revenue against plan',
      planSql,
      ['month', 'revenue', 'plan'],
      ['date', 'number', 'number'],
      monthlyRevenue.map((value, i) => [month(i), value, monthlyTargets[i]]),
      { subtitle: 'Monthly, 2024', target: 'plan', highlight: 'last', size: 'full' },
    );
    add(
      'revenue-by-region',
      'hbar',
      'Revenue by region',
      'SELECT region, SUM(revenue) AS revenue FROM orders GROUP BY region ORDER BY revenue DESC',
      ['region', 'revenue'],
      ['text', 'number'],
      regionRows.map(([region, revenue]) => [region, revenue]),
      { subtitle: 'Share of 2024 revenue' },
    );
    add(
      'revenue-by-channel',
      'stacked_bar',
      'Revenue by channel',
      channelSql('1, 2'),
      ['month', 'channel', 'revenue'],
      ['date', 'text', 'number'],
      channelRows,
      { subtitle: 'Monthly, 2024', series: 'channel', y: ['revenue'] },
    );
    add(
      'best-sellers',
      'table',
      'Best-selling products',
      `SELECT product, category, SUM(units) AS units, SUM(revenue) AS revenue,
  printf('%+.1f%%', 100.0 * (SUM(revenue) FILTER (WHERE year(order_date) = 2024)
    / SUM(revenue) FILTER (WHERE year(order_date) = 2023) - 1)) AS vs_2023
FROM orders GROUP BY product, category ORDER BY revenue DESC LIMIT 5`,
      ['product', 'category', 'units', 'revenue', 'vs_2023'],
      ['text', 'text', 'number', 'number', 'text'],
      [
        ['Trail Runner 2', 'Footwear', 2140, 192600, '+24.1%'],
        ['Summit Jacket', 'Outerwear', 1015, 162400, '+12.8%'],
        ['Daypack 22L', 'Bags', 2480, 148800, '+6.3%'],
        ['Merino Base Layer', 'Apparel', 2210, 110500, '−3.4%'],
        ['Ridge Boots', 'Footwear', 620, 105400, '+17.9%'],
      ],
      { subtitle: 'Top 5 by revenue, 2024', y: ['revenue'], size: 'full' },
    );
  } else if (kind === 'operations') {
    const heatmap = heatmapRows();
    const peakCell = heatmap.reduce((best, row) => (Number(row[2]) > Number(best[2]) ? row : best));
    const dayNames: Record<string, string> = {
      Mon: 'Monday',
      Tue: 'Tuesday',
      Wed: 'Wednesday',
      Thu: 'Thursday',
      Fri: 'Friday',
      Sat: 'Saturday',
      Sun: 'Sunday',
    };
    const peakDay = dayNames[String(peakCell[1])];
    add(
      'finding',
      'hero',
      'The finding',
      `WITH quarters AS (
  SELECT COUNT(*) FILTER (WHERE order_date >= DATE '2024-10-01') AS orders,
    COUNT(*) FILTER (WHERE order_date >= DATE '2024-07-01' AND order_date < DATE '2024-10-01') AS previous
  FROM orders
)
SELECT orders, printf('%.1f%%', 100.0 * ABS(orders / previous - 1)) AS change,
  CASE WHEN orders >= previous THEN 'up' ELSE 'down' END AS direction,
  'Thursday' AS peak_day, '11:00' AS peak_hour, 241 AS peak_orders, '$131' AS median_order
FROM quarters`,
      ['orders', 'change', 'direction', 'peak_day', 'peak_hour', 'peak_orders', 'median_order'],
      ['number', 'text', 'text', 'text', 'text', 'number', 'text'],
      [[3760, '14.6%', 'up', peakDay, `${peakCell[0]}:00`, peakCell[2], '$131']],
      {
        format: 'integer',
        currency: null,
        headline: 'Orders reached {orders} in the fourth quarter, {change} {direction} on the third.',
        body: '{peak_day} at {peak_hour} is the busiest hour of the week, with {peak_orders} orders. The typical order is worth {median_order}.',
      },
    );
    add(
      'customers',
      'kpi',
      'Customers',
      'SELECT COUNT(*) AS customers, 1780 AS previous FROM customers',
      ['customers', 'previous'],
      ['number', 'number'],
      [[1920, 1780]],
      { subtitle: 'vs 2023', compare: 'previous', format: 'integer', currency: null },
    );
    add(
      'units-sold',
      'kpi',
      'Units sold',
      'SELECT SUM(units) AS units, 26210 AS previous FROM orders',
      ['units', 'previous'],
      ['number', 'number'],
      [[28642, 26210]],
      { subtitle: 'vs 2023', compare: 'previous', format: 'integer', currency: null },
      {
        sql: monthly('SUM(units)', 'units'),
        rows: byMonth([1790, 1910, 1950, 2140, 2390, 2320, 2480, 2410, 2640, 2570, 3010, 3032]),
      },
    );
    add(
      'orders-per-day',
      'kpi',
      'Orders per day',
      'SELECT COUNT(*) / 366.0 AS orders_per_day FROM orders',
      ['orders_per_day'],
      ['number'],
      [[34.1]],
      { subtitle: 'Average over 2024', format: 'decimal', currency: null },
      {
        sql: monthly('COUNT(*) / COUNT(DISTINCT order_date)', 'orders_per_day'),
        rows: byMonth([25.2, 28.6, 27.4, 31, 33.5, 33.7, 34.8, 33.9, 38.3, 36.1, 43.7, 42.9]),
      },
    );
    add(
      'orders-per-month',
      'area',
      'Orders per month',
      monthly('COUNT(*)', 'orders'),
      ['month', 'orders'],
      ['date', 'number'],
      byMonth(monthlyOrders),
      { subtitle: 'Monthly, 2024', format: 'integer', currency: null, highlight: 'last', size: 'full' },
    );
    add(
      'orders-by-weekday-and-hour',
      'heatmap',
      'Orders by weekday and hour',
      `SELECT order_hour AS hour, strftime(order_date, '%a') AS weekday, COUNT(*) AS orders
FROM orders GROUP BY 1, 2, isodow(order_date) ORDER BY isodow(order_date), 1`,
      ['hour', 'weekday', 'orders'],
      ['number', 'text', 'number'],
      heatmap,
      {
        subtitle: 'Orders placed, 2024',
        series: 'weekday',
        y: ['orders'],
        format: 'integer',
        currency: null,
        size: 'lg',
      },
    );
    add(
      'most-active-customers',
      'list',
      'Most active customers',
      `SELECT c.customer_name AS customer, COUNT(*) AS orders,
  c.region || ' · ' || c.segment AS detail
FROM orders o JOIN customers c USING (customer_id)
GROUP BY c.customer_id, c.customer_name, c.region, c.segment
ORDER BY orders DESC, customer LIMIT 5`,
      ['customer', 'orders', 'detail'],
      ['text', 'number', 'text'],
      [
        ['Acme Studio', 84, 'North · Enterprise'],
        ['Northstar Co.', 72, 'East · Enterprise'],
        ['Bloom & Co.', 68, 'South · Small business'],
        ['Fieldwork', 61, 'West · Small business'],
        ['Goodform', 56, 'North · Consumer'],
      ],
      { subtitle: 'Orders in 2024', format: 'integer', currency: null, detail: 'detail', size: 'sm' },
    );
    add(
      'order-value-distribution',
      'histogram',
      'Order value distribution',
      `SELECT FLOOR(revenue / 25) * 25 AS bin_start, COUNT(*) AS orders
FROM orders GROUP BY 1 ORDER BY 1`,
      ['bin_start', 'orders'],
      ['number', 'number'],
      [210, 780, 1320, 1910, 2150, 1830, 1500, 1120, 780, 520, 360].map((count, i): CellValue[] => [
        25 + i * 25,
        count,
      ]),
      { subtitle: 'Orders by value, bins of $25', format: 'integer', currency: null },
    );
    add(
      'units-against-value',
      'scatter',
      'Units against order value',
      'SELECT units, revenue, channel FROM orders ORDER BY order_date, customer_id, revenue LIMIT 12',
      ['units', 'revenue', 'channel'],
      ['number', 'number', 'text'],
      [
        [1, 45, 'Online'],
        [2, 98, 'Retail'],
        [3, 155, 'Online'],
        [5, 265, 'Wholesale'],
        [2, 124, 'Retail'],
        [4, 340, 'Online'],
        [6, 410, 'Wholesale'],
        [1, 79, 'Online'],
        [3, 215, 'Retail'],
        [8, 560, 'Wholesale'],
        [4, 185, 'Online'],
        [2, 69, 'Retail'],
      ],
      { subtitle: 'A sample of 12 orders', series: 'channel' },
    );
  } else {
    add(
      'finding',
      'hero',
      'The finding',
      `WITH months AS (
  SELECT SUM(revenue) FILTER (WHERE order_date >= DATE '2024-12-01') AS revenue,
    SUM(revenue) FILTER (WHERE order_date >= DATE '2024-11-01' AND order_date < DATE '2024-12-01') AS previous
  FROM orders
)
SELECT revenue, printf('%.1f%%', 100.0 * ABS(revenue / previous - 1)) AS change,
  CASE WHEN revenue >= previous THEN 'up' ELSE 'down' END AS direction,
  'Online' AS best_channel, '55%' AS best_share, 'North' AS short_region
FROM months`,
      ['revenue', 'change', 'direction', 'best_channel', 'best_share', 'short_region'],
      ['number', 'text', 'text', 'text', 'text', 'text'],
      [[147600, '13.5%', 'up', 'Online', '55%', 'North']],
      {
        headline: 'December revenue was {revenue}, {change} {direction} on November.',
        body: '{best_channel} brought in {best_share} of the month, and {short_region} fell furthest short of its annual plan.',
      },
    );
    add(
      'december-revenue',
      'kpi',
      'December revenue',
      `SELECT SUM(revenue) FILTER (WHERE order_date >= DATE '2024-12-01') AS revenue,
  SUM(revenue) FILTER (WHERE order_date >= DATE '2024-11-01' AND order_date < DATE '2024-12-01') AS previous
FROM orders`,
      ['revenue', 'previous'],
      ['number', 'number'],
      [[147600, 130000]],
      { subtitle: 'vs November', compare: 'previous' },
      { sql: monthly('SUM(revenue)', 'revenue'), rows: byMonth(monthlyRevenue) },
    );
    add(
      'december-orders',
      'kpi',
      'December orders',
      `SELECT COUNT(*) FILTER (WHERE order_date >= DATE '2024-12-01') AS orders,
  COUNT(*) FILTER (WHERE order_date >= DATE '2024-11-01' AND order_date < DATE '2024-12-01') AS previous
FROM orders`,
      ['orders', 'previous'],
      ['number', 'number'],
      [[1330, 1310]],
      { subtitle: 'vs November', compare: 'previous', format: 'integer', currency: null },
      { sql: monthly('COUNT(*)', 'orders'), rows: byMonth(monthlyOrders) },
    );
    add(
      'online-share',
      'kpi',
      'Online share',
      `SELECT SUM(revenue) FILTER (WHERE channel = 'Online' AND order_date >= DATE '2024-12-01')
    / SUM(revenue) FILTER (WHERE order_date >= DATE '2024-12-01') AS online_share, 0.54 AS previous
FROM orders`,
      ['online_share', 'previous'],
      ['number', 'number'],
      [[0.55, 0.54]],
      { subtitle: 'vs November', compare: 'previous', format: 'percent', currency: null },
      {
        sql: monthly(`SUM(revenue) FILTER (WHERE channel = 'Online') / SUM(revenue)`, 'online_share'),
        rows: byMonth(channelShares.map(([online]) => online)),
      },
    );
    add(
      'annual-revenue',
      'kpi',
      'Revenue for the year',
      'SELECT SUM(revenue) AS revenue, (SELECT SUM(revenue_target) FROM targets) AS goal FROM orders',
      ['revenue', 'goal'],
      ['number', 'number'],
      [[1248600, 1300000]],
      { subtitle: 'against plan', target: 'goal' },
    );
    add(
      'revenue-by-channel',
      'line',
      'Monthly revenue by channel',
      channelSql('2, 1'),
      ['month', 'channel', 'revenue'],
      ['date', 'text', 'number'],
      [...channelRows].sort(
        (a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[0]).localeCompare(String(b[0])),
      ),
      { subtitle: 'Monthly, 2024', series: 'channel', y: ['revenue'], size: 'full' },
    );
    add(
      'december-by-channel',
      'donut',
      'December revenue by channel',
      `SELECT channel, SUM(revenue) AS revenue FROM orders
WHERE order_date >= DATE '2024-12-01' GROUP BY channel ORDER BY revenue DESC`,
      ['channel', 'revenue'],
      ['text', 'number'],
      [
        ['Online', 81180],
        ['Retail', 47232],
        ['Wholesale', 19188],
      ],
      { subtitle: 'December 2024', size: 'sm' },
    );
    add(
      'revenue-by-category',
      'bar',
      'Revenue by category',
      'SELECT category, SUM(revenue) AS revenue FROM orders GROUP BY category ORDER BY revenue DESC',
      ['category', 'revenue'],
      ['text', 'number'],
      [
        ['Technology', 498000],
        ['Furniture', 338000],
        ['Office', 259000],
        ['Lifestyle', 153600],
      ],
      { subtitle: 'Full year, 2024', highlight: 'max' },
    );
    add(
      'regions-against-plan',
      'breakdown',
      'Regions against plan',
      regionSql,
      ['region', 'revenue', 'goal'],
      ['text', 'number', 'number'],
      regionRows,
      { subtitle: 'Revenue and plan, 2024', target: 'goal', size: 'sm' },
    );
  }

  const titles: Record<DemoKind, string> = {
    revenue: 'Revenue and growth',
    operations: 'Operations',
    store: 'Store performance',
  };
  const summaries: Record<DemoKind, string> = {
    revenue:
      'Revenue for 2024 against plan, with the regional and channel mix and the best-selling products.',
    operations: 'Order activity through the week and the year, how large orders are and who orders most.',
    store: 'Revenue and plan by channel, category and region, with a closer look at December.',
  };
  const followups: Record<DemoKind, string[]> = {
    revenue: [
      'Which region missed its plan by most?',
      'Break revenue down by channel and month',
      'Show the ten best-selling products',
    ],
    operations: [
      'Which weekday has the fewest orders?',
      'How many customers ordered more than once?',
      'What share of orders are wholesale?',
    ],
    store: [
      'Which category grew most in December?',
      'How does online share differ by region?',
      'Which month had the widest gap to plan?',
    ],
  };
  const now = Date.now();
  return {
    doc: {
      id,
      folder: demoFolder.path,
      question,
      history: [],
      provider: ai.kind,
      created_ms: now - 240000,
      updated_ms: now - 240000,
      spec: { title: titles[kind], summary: summaries[kind], widgets, followups: followups[kind] },
      versions: [],
    },
    data,
    provider_label: ai.label,
    elapsed_ms: 3200,
    notes: [],
  };
}

const builtWith: AiChoice =
  scenario === 'ready' ? { kind: 'local', label: 'Private AI', external: null } : chatGpt;
const saved = new Map<string, DashboardView>([
  [
    'revenue-and-growth',
    demoDashboard('revenue', 'revenue-and-growth', 'Show revenue, growth and targets', builtWith),
  ],
  ['operations', demoDashboard('operations', 'operations', 'Give me an operations overview', builtWith)],
  [
    'store-performance',
    demoDashboard('store', 'store-performance', 'Show store performance in dark mode', builtWith),
  ],
]);

function kindFor(question: string): DemoKind {
  if (
    /\b(revenue|growth|sales|money|spend(?:ing)?|costs?|budgets?|payments?|finance|financial|profit|income|cash|targets?|usd|dollars?)\b/i.test(
      question,
    )
  ) {
    return 'revenue';
  }
  if (/\b(dark|live|store)\b/i.test(question)) return 'store';
  return 'operations';
}

export async function mockCommand(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  if (name === 'copy_chart') {
    const chart = args.chart as ChartCopy;
    const write = async () => {
      if (chart.png_base64 && navigator.clipboard?.write) {
        const bytes = Uint8Array.from(atob(chart.png_base64), (c) => c.charCodeAt(0));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
      } else if (navigator.clipboard?.writeText) {
        const columns = chart.table?.columns ?? ['Category', ...chart.series.map((s) => s.name)];
        const rows = chart.table?.rows ?? chart.categories.map((c, i) => [c, ...chart.series.map((s) => s.values[i])]);
        await navigator.clipboard.writeText([columns, ...rows].map((r) => r.map((v) => v ?? '').join('\t')).join('\n'));
      }
    };
    // A browser can hold the request open while it waits for focus or permission; don't wait long.
    const giveUp = new Promise<void>((resolve) => setTimeout(resolve, 1500));
    try {
      await Promise.race([write(), giveUp]);
    } catch { /* The browser demo works even when clipboard permission is unavailable. */ }
    return null;
  }
  await delay();
  switch (name) {
    case 'get_settings':
      return structuredClone(settings);
    case 'save_settings':
      settings = {
        ...structuredClone(args.settings as Settings),
        last_folder: settings.last_folder,
        recent_folders: settings.recent_folders,
        pinned_dashboards: settings.pinned_dashboards,
      };
      return structuredClone(settings);
    case 'connection_status':
      statusChecks += 1;
      if (statusChecks > 1 && scenario !== 'none' && status.external.length === 0)
        status.external.push(ollamaModel, lmStudioModel);
      return connectionStatus();
    case 'local_status':
      return structuredClone(local);
    case 'install_local':
      if (installing) throw 'The private AI is already being set up.';
      if (local.ready) setTimeout(() => sendInstall('done', 0, 0));
      else void simulateInstall((args.modelPath as string | null | undefined) ?? local.found_model);
      return null;
    case 'cancel_local_install':
      if (installing) cancelRequested = true;
      return null;
    case 'remove_local':
      if (installing) throw 'Wait for the download to stop, then remove the private AI.';
      Object.assign(local, {
        engine_installed: false,
        model_installed: false,
        ready: false,
        running: false,
        download_bytes: FOUND_MODEL ? ENGINE_BYTES : ENGINE_BYTES + MODEL_BYTES,
        install: null,
        found_model: FOUND_MODEL,
      });
      partial.engine = partial.model = 0;
      local.partial_bytes = 0;
      return structuredClone(local);
    case 'codex_sign_in':
      emit('codex-login-url', 'https://auth.openai.com');
      await delay(1000);
      status.codex.signed_in = true;
      return { ...status.codex };
    case 'save_claude_key':
      if (!String(args.key).startsWith('sk-ant-'))
        throw 'Enter a valid Anthropic API key (starting with sk-ant-).';
      status.claude.has_key = true;
      status.claude.key_source = 'saved';
      return { ...status.claude };
    case 'remove_claude_key':
      status.claude.has_key = false;
      status.claude.key_source = null;
      return { ...status.claude };
    case 'open_folder':
      stopWatching();
      emit('folder-progress', 'Reading orders.csv (1 of 3)…');
      await delay(350);
      emit('folder-progress', 'Reading customers.xlsx (2 of 3)…');
      await delay(250);
      emit('folder-progress', 'Reading targets.xlsx (3 of 3)…');
      folder = structuredClone(demoFolder);
      folder.path = String(args.path ?? demoFolder.path);
      settings.last_folder = folder.path;
      settings.recent_folders = [
        folder.path,
        ...settings.recent_folders.filter((p) => p !== folder!.path),
      ].slice(0, 8);
      return structuredClone(folder);
    case 'current_folder':
      return structuredClone(folder);
    case 'refresh_folder':
      if (!folder) throw 'Choose a folder first.';
      emit('folder-progress', 'Checking for changed files…');
      await delay(400);
      return structuredClone({ ...folder, reloaded_files: 0 });
    case 'list_dashboards':
      return dashboardList();
    case 'open_dashboard': {
      const view = saved.get(String(args.id));
      if (!view) throw 'This dashboard could not be found.';
      return structuredClone(view);
    }
    case 'delete_dashboard':
      saved.delete(String(args.id));
      settings.pinned_dashboards = settings.pinned_dashboards.filter((id) => id !== args.id);
      return null;
    case 'preview_table': {
      if (!folder) throw 'Choose a folder first.';
      const table = folder.tables.find((t) => t.name === args.table);
      if (!table) throw "That table isn't in the open folder's catalog.";
      const limit = Math.max(0, Math.min(500, Number(args.limit ?? 100)));
      return {
        table: table.name,
        rows: table.rows,
        columns: structuredClone(table.columns),
        result: {
          columns: table.columns.map((c) => c.name),
          types: table.columns.map((c) =>
            c.dtype === 'DATE' ? 'date' : c.dtype === 'VARCHAR' ? 'text' : 'number',
          ),
          rows: demoRows(table.name).slice(0, limit),
          truncated: table.rows > limit,
        },
      };
    }
    case 'run_widget': {
      const view = structuredClone(getSaved(args.dashboardId));
      const widget = view.doc.spec.widgets.find((w) => w.id === args.widgetId);
      if (!widget) throw "That widget wasn't found.";
      const checked = { ...widget, y: [...widget.y], sql: String(args.sql) };
      const result = demoQuery(checked.sql);
      checkDemoWidget(checked, result);
      rememberSpec(view);
      Object.assign(widget, checked);
      demoQueries.set(queryKey(checked.sql), structuredClone(result));
      return refreshDemo(view);
    }
    case 'remove_widget': {
      const view = structuredClone(getSaved(args.dashboardId));
      if (!view.doc.spec.widgets.some((w) => w.id === args.widgetId)) throw "That widget wasn't found.";
      rememberSpec(view);
      view.doc.spec.widgets = view.doc.spec.widgets.filter((w) => w.id !== args.widgetId);
      return refreshDemo(view);
    }
    case 'undo_dashboard': {
      const view = structuredClone(getSaved(args.id));
      const previous: DashboardSpec | undefined = view.doc.versions.pop();
      if (!previous) throw 'There is no earlier version to restore.';
      view.doc.spec = previous;
      return refreshDemo(view);
    }
    case 'rename_dashboard': {
      const title = String(args.title ?? '').trim();
      if (!title) throw 'Enter a dashboard title.';
      const view = getSaved(args.id);
      view.doc.spec.title = title;
      view.doc.updated_ms = Date.now();
      return dashboardList();
    }
    case 'duplicate_dashboard': {
      const view = structuredClone(getSaved(args.id));
      view.doc.id = crypto.randomUUID();
      view.doc.spec.title += ' copy';
      view.doc.versions = [];
      view.doc.created_ms = view.doc.updated_ms = Date.now();
      saved.set(view.doc.id, view);
      return dashboardList();
    }
    case 'pin_dashboard':
      getSaved(args.id);
      settings.pinned_dashboards = settings.pinned_dashboards.filter((id) => id !== args.id);
      if (args.pinned) settings.pinned_dashboards.push(String(args.id));
      return dashboardList();
    case 'save_text_file': {
      const path = String(args.path).replace(/\\/g, '/');
      if (
        !/^(?:[a-z]:\/|\/)/i.test(path) ||
        !/\.(csv|html|json)$/i.test(path) ||
        /(?:^|\/)\.\.(?:\/|$)|^(?:[a-z]:)?\/(?:windows|winnt|program files(?: \(x86\))?|programdata|recovery|system volume information|\$recycle\.bin|boot)(?:\/|$)/i.test(
          path,
        ) ||
        path.slice(2).includes(':')
      )
        throw 'Choose an absolute .csv, .html or .json path outside system folders.';
      const blob = new Blob([String(args.contents)], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = path.split('/').pop()!;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return null;
    }
    case 'watch_folder':
      stopWatching();
      if (args.enabled) {
        if (!folder) throw 'Choose a folder first.';
        watchTimer = setInterval(() => emit('folder-changed', '2 files changed'), 20000);
      }
      return null;
    case 'generate_dashboard': {
      if (!folder) throw 'Choose a folder before building a dashboard.';
      const base = args.baseId ? saved.get(String(args.baseId)) : undefined;
      if (args.baseId && !base) throw 'This dashboard could not be found.';
      const ai = answeringAi(settings, connectionStatus());
      if (!ai)
        throw 'No AI is set up yet. Set up the private AI, or connect ChatGPT or Claude in Settings, then try again.';
      const question = String(args.question ?? 'Give me an overview');
      const view = base
        ? structuredClone(base)
        : demoDashboard(kindFor(question), crypto.randomUUID(), question, ai);
      const steps = [
        'Understanding orders, customers and targets…',
        ai.kind === 'local'
          ? 'Asking the private AI to plan your dashboard…'
          : `Asking ${ai.label} to design your dashboard…`,
        `Running ${view.doc.spec.widgets.length} queries locally…`,
        'Checking columns and adding the finishing touches…',
      ];
      if (ai.kind === 'local' && !local.running) steps.unshift('Starting the private AI…');
      for (const message of steps) {
        emit('gen-progress', message);
        await delay(750);
      }
      if (ai.kind === 'local') local.running = true;
      if (base) {
        rememberSpec(view);
        view.doc.history.push(question);
        // Refinements retain the dashboard and promote the requested view.
        const widget =
          view.doc.spec.widgets.find((w) =>
            /\b(target|goal|budget)\b/i.test(question)
              ? w.target !== null
              : w.type === 'line' || w.type === 'area',
          ) ?? view.doc.spec.widgets.find((w) => w.type !== 'hero' && w.type !== 'kpi');
        if (widget) widget.size = widget.size === 'full' ? 'lg' : 'full';
        view.doc.spec.summary = 'An updated view of performance, with the requested focus brought forward.';
      }
      view.doc.provider = ai.kind;
      view.provider_label = ai.label;
      view.doc.updated_ms = Date.now();
      view.doc.folder = folder.path;
      if (!base) view.doc.created_ms = view.doc.updated_ms;
      saved.set(view.doc.id, view);
      return structuredClone(view);
    }
    case 'data_location':
      return 'C:\\Users\\demo\\AppData\\Roaming\\Plumo';
    default:
      throw `Unknown command: ${name}`;
  }
}
