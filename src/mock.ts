import type {
  CellValue,
  ColumnInfo,
  ColumnKind,
  ConnectionStatus,
  DashboardMeta,
  DashboardSpec,
  DashboardView,
  FolderInfo,
  QueryResult,
  Settings,
  Theme,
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

let settings: Settings = {
  provider: null,
  claude_model: 'claude-opus-5-5',
  codex_model: null,
  share_samples: true,
  last_folder: null,
  recent_folders: [],
  pinned_dashboards: ['revenue-and-growth'],
};
const status: ConnectionStatus = {
  codex: { installed: true, signed_in: true, version: 'codex-cli 0.77.0', detail: 'Signed in with ChatGPT' },
  claude: { has_key: false, key_source: null, claude_code_installed: true },
};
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
  if (table === 'customers') return Array.from({ length: 1920 }, (_, i) => [
    i + 1, ['Acme Studio', 'Northstar Co.', 'Bloom & Co.', 'Fieldwork', 'Goodform'][i % 5],
    ['North', 'South', 'East', 'West'][i % 4], ['Consumer', 'Small business', 'Enterprise'][i % 3],
  ]);
  if (table === 'targets') return Array.from({ length: 48 }, (_, i) => [
    month(Math.floor(i / 4)), ['North', 'South', 'East', 'West'][i % 4], monthlyTargets[Math.floor(i / 4)] / 4,
  ]);
  return Array.from({ length: 12480 }, (_, i) => [
    `2024-${String(i % 12 + 1).padStart(2, '0')}-${String(i % 28 + 1).padStart(2, '0')}`,
    i % 1920 + 1, ['North', 'South', 'East', 'West'][i % 4],
    ['Technology', 'Furniture', 'Office', 'Lifestyle'][i % 4],
    ['Online', 'Retail', 'Wholesale'][i % 3], 45 + i % 240, i % 8 + 1,
  ]);
}

/** The demo knows its saved queries and supports simple SELECT edits over sample rows. */
function demoQuery(sql: string): QueryResult {
  const key = queryKey(sql);
  const known = demoQueries.get(key);
  if (known) return structuredClone(known);
  const match = /^select\s+(.+?)(?:\s+from\s+"?(orders|customers|targets)"?)?(?:\s+limit\s+(\d+))?$/i.exec(key);
  if (!match || /;|--|\/\*/.test(key)) throw 'The demo supports simple SELECT queries over orders, customers and targets.';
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
      if (aggregation[1] !== 'count' && table?.columns[index]?.dtype === 'VARCHAR') throw 'Choose a numeric column.';
      const numbers = source.map((row) => Number(row[index] ?? 0));
      const sum = numbers.reduce((a, b) => a + b, 0);
      const value = aggregation[1] === 'count' ? source.length : aggregation[1] === 'sum' ? sum
        : aggregation[1] === 'avg' ? sum / source.length
          : aggregation[1] === 'min' ? Math.min(...numbers) : Math.max(...numbers);
      types.push('number');
      return source.map(() => value);
    }
    const index = table?.columns.findIndex((c) => c.name === expression) ?? -1;
    if (index >= 0 && table) {
      types.push(table.columns[index].dtype === 'DATE' ? 'date' : table.columns[index].dtype === 'VARCHAR' ? 'text' : 'number');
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
  return { columns, types, rows: Array.from({ length: Math.min(count, limit) }, (_, i) => values.map((v) => v[i])), truncated: count > limit };
}

function checkDemoWidget(widget: Widget, result: QueryResult) {
  const fix = (name: string) => {
    const index = result.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
    if (index < 0) throw `Column "${name}" isn't in the query's output.`;
    return result.columns[index];
  };
  if ((widget.type === 'kpi' || widget.type === 'hero') && !result.rows.length) throw 'The query returned no rows.';
  if (!['kpi', 'hero', 'table'].includes(widget.type) && (!widget.x || !widget.y.length)) throw 'A chart needs x and y columns.';
  if (widget.type === 'kpi' && !widget.y.length) widget.y = [result.columns[0]];
  for (const field of ['x', 'series', 'detail', 'compare', 'target'] as const) {
    if (widget[field]) widget[field] = fix(widget[field]);
  }
  widget.y = widget.y.map(fix);
  for (const [index, name] of widget.y.entries()) {
    const kind = result.types[result.columns.indexOf(name)];
    if (kind !== 'number' && !(widget.type === 'kpi' && index === 0 && (kind === 'text' || kind === 'date'))) throw `Column "${name}" must be numeric.`;
  }
  for (const name of [widget.compare, widget.target]) {
    if (name && result.types[result.columns.indexOf(name)] !== 'number') throw `Column "${name}" must be numeric.`;
  }
  if (widget.type === 'scatter' && result.types[result.columns.indexOf(widget.x!)] !== 'number') throw 'A scatter chart needs a numeric x column.';
  if (['donut', 'breakdown'].includes(widget.type) && result.rows.length < 2) throw 'This widget needs at least two rows.';
  if (widget.type === 'hero') {
    if (!widget.headline?.trim()) throw 'A hero needs a headline.';
    for (const field of ['headline', 'body'] as const) {
      if (widget[field]) widget[field] = widget[field].replace(/\{([^}]+)\}/g, (_, name: string) => `{${fix(name)}}`);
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
  return [...saved.values()].map(({ doc }): DashboardMeta => ({
    id: doc.id, title: doc.spec.title, question: doc.question, updated_ms: doc.updated_ms,
    widgets: doc.spec.widgets.length, pinned: settings.pinned_dashboards.includes(doc.id), can_undo: doc.versions.length > 0,
  })).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_ms - a.updated_ms);
}
function refreshDemo(view: DashboardView) {
  view.data = view.doc.spec.widgets.map((widget) => {
    try { return { id: widget.id, result: demoQuery(widget.sql), error: null }; }
    catch (error) { return { id: widget.id, result: null, error: String(error) }; }
  });
  view.doc.updated_ms = Date.now();
  saved.set(view.doc.id, view);
  return structuredClone(view);
}

const monthlyRevenue = [
  72800, 79400, 86200, 90100, 102800, 97800, 108400, 103900, 116200, 112600, 130800, 147600,
];
const monthlyTargets = [
  80000, 85000, 90000, 95000, 105000, 100000, 110000, 110000, 120000, 125000, 140000, 140000,
];
const monthlyOrders = [710, 760, 740, 995, 1075, 1044, 1082, 1030, 1230, 1160, 1324, 1330];
const month = (i: number) => `2024-${String(i + 1).padStart(2, '0')}-01`;
const regionRows: CellValue[][] = [
  ['North', 418260, 440000],
  ['South', 324636, 340000],
  ['East', 287178, 300000],
  ['West', 218526, 220000],
];
const regionSql = `WITH actual AS (
  SELECT region, SUM(revenue) AS revenue FROM orders GROUP BY region
), goals AS (
  SELECT region, SUM(revenue_target) AS goal FROM targets GROUP BY region
)
SELECT a.region, a.revenue, g.goal
FROM actual a JOIN goals g USING (region)
ORDER BY a.revenue DESC`;
const trendSql = `WITH actual AS (
  SELECT CAST(DATE_TRUNC('month', order_date) AS DATE) AS month, SUM(revenue) AS revenue
  FROM orders GROUP BY 1
), goals AS (
  SELECT month, SUM(revenue_target) AS goal FROM targets GROUP BY month
)
SELECT a.month, a.revenue, g.goal
FROM actual a JOIN goals g USING (month) ORDER BY a.month`;

function demoDashboard(theme: Theme, id: string, question: string): DashboardView {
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
  ) => {
    const single = type === 'kpi' || type === 'hero';
    widgets.push({
      id,
      type,
      title,
      subtitle: 'January–December 2024',
      sql,
      x: single || type === 'table' ? null : columns[0],
      y: type === 'table' ? [] : [columns[single ? 0 : 1]],
      series: null,
      detail: null,
      compare: null,
      target: null,
      highlight: 'none',
      headline: null,
      body: null,
      format: 'currency',
      currency: 'USD',
      size: single ? 'sm' : 'md',
      ...extra,
    });
    const result: QueryResult = { columns, types, rows, truncated: false };
    demoQueries.set(queryKey(sql), structuredClone(result));
    data.push({ id, result, error: null });
  };

  if (theme === 'lime') {
    add(
      'growth',
      'hero',
      'Growth insight',
      `WITH halves AS (
  SELECT SUM(revenue) FILTER (WHERE order_date >= DATE '2024-07-01') AS revenue,
    SUM(revenue) FILTER (WHERE order_date < DATE '2024-07-01') AS previous
  FROM orders
)
SELECT revenue, previous,
  CASE WHEN revenue >= previous THEN 'up' ELSE 'down' END AS direction
FROM halves`,
      ['revenue', 'previous', 'direction'],
      ['number', 'number', 'text'],
      [[719500, 529100, 'up']],
      {
        subtitle: 'Second half versus first half · 2024',
        compare: 'previous',
        size: 'lg',
        headline: 'Revenue is {direction} in the second half',
        body: '{revenue} earned, compared with {previous} in the first half.',
      },
    );
    add(
      'annual-revenue',
      'kpi',
      'Annual revenue',
      'SELECT SUM(revenue) AS revenue, (SELECT SUM(revenue_target) FROM targets) AS goal FROM orders',
      ['revenue', 'goal'],
      ['number', 'number'],
      [[1248600, 1300000]],
      { target: 'goal' },
    );
    add(
      'monthly-revenue',
      'line',
      'Revenue and plan',
      trendSql,
      ['month', 'revenue', 'goal'],
      ['date', 'number', 'number'],
      monthlyRevenue.map((value, i) => [month(i), value, monthlyTargets[i]]),
      { target: 'goal', highlight: 'last', size: 'lg' },
    );
    add(
      'regional-goals',
      'breakdown',
      'Regional targets',
      regionSql,
      ['region', 'revenue', 'goal'],
      ['text', 'number', 'number'],
      regionRows,
      { target: 'goal', highlight: 'max' },
    );
    add(
      'channel-share',
      'donut',
      'Revenue by channel',
      'SELECT channel, SUM(revenue) AS revenue FROM orders GROUP BY channel ORDER BY revenue DESC',
      ['channel', 'revenue'],
      ['text', 'number'],
      [
        ['Online', 711702],
        ['Retail', 374580],
        ['Wholesale', 162318],
      ],
    );
    add(
      'category-revenue',
      'bar',
      'Category performance',
      'SELECT category, SUM(revenue) AS revenue FROM orders GROUP BY category ORDER BY revenue DESC',
      ['category', 'revenue'],
      ['text', 'number'],
      [
        ['Technology', 498000],
        ['Furniture', 338000],
        ['Office', 259000],
        ['Lifestyle', 153600],
      ],
      { highlight: 'max' },
    );
  } else if (theme === 'paper') {
    add(
      'operations-insight',
      'hero',
      'Order momentum',
      `WITH quarters AS (
  SELECT COUNT(*) FILTER (WHERE order_date >= DATE '2024-10-01') AS orders,
    COUNT(*) FILTER (WHERE order_date >= DATE '2024-07-01'
      AND order_date < DATE '2024-10-01') AS previous
  FROM orders
)
SELECT orders, previous,
  CASE WHEN orders >= previous THEN 'up' ELSE 'down' END AS direction FROM quarters`,
      ['orders', 'previous', 'direction'],
      ['number', 'number', 'text'],
      [[3814, 3342, 'up']],
      {
        subtitle: 'Fourth quarter versus third quarter · 2024',
        format: 'integer',
        currency: null,
        compare: 'previous',
        size: 'lg',
        headline: 'Order volume is {direction}',
        body: '{orders} orders in the fourth quarter, following {previous} in the third.',
      },
    );
    add(
      'customer-count',
      'kpi',
      'Customers',
      'SELECT COUNT(*) AS customers FROM customers',
      ['customers'],
      ['number'],
      [[1920]],
      { format: 'integer', currency: null },
    );
    add(
      'units-sold',
      'kpi',
      'Units sold',
      'SELECT SUM(units) AS units FROM orders',
      ['units'],
      ['number'],
      [[28642]],
      { format: 'integer', currency: null },
    );
    add(
      'regional-customers',
      'hbar',
      'Customers by region',
      'SELECT region, COUNT(*) AS customers FROM customers GROUP BY region ORDER BY customers DESC',
      ['region', 'customers'],
      ['text', 'number'],
      [
        ['North', 650],
        ['South', 500],
        ['East', 440],
        ['West', 330],
      ],
      { format: 'integer', currency: null, highlight: 'min' },
    );
    add(
      'customer-list',
      'list',
      'Customers to know',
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
      { format: 'integer', currency: null, detail: 'detail' },
    );
    add(
      'order-scatter',
      'scatter',
      'Order size and value',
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
      { series: 'channel' },
    );
    add(
      'segment-table',
      'table',
      'Customer segments',
      'SELECT segment, COUNT(*) AS customers FROM customers GROUP BY segment ORDER BY customers DESC',
      ['segment', 'customers'],
      ['text', 'number'],
      [
        ['Consumer', 1028],
        ['Small business', 604],
        ['Enterprise', 288],
      ],
      { format: 'integer', currency: null },
    );
  } else {
    add(
      'store-insight',
      'hero',
      'Latest month',
      `WITH months AS (
  SELECT SUM(revenue) FILTER (WHERE order_date >= DATE '2024-12-01') AS revenue,
    SUM(revenue) FILTER (WHERE order_date >= DATE '2024-11-01'
      AND order_date < DATE '2024-12-01') AS previous
  FROM orders
)
SELECT revenue, previous,
  CASE WHEN revenue >= previous THEN 'up' ELSE 'down' END AS direction FROM months`,
      ['revenue', 'previous', 'direction'],
      ['number', 'number', 'text'],
      [[147600, 130800, 'up']],
      {
        subtitle: 'December versus November · 2024',
        compare: 'previous',
        size: 'lg',
        headline: 'December revenue is {direction}',
        body: '{revenue} this month, compared with {previous} in November.',
      },
    );
    add(
      'december-orders',
      'kpi',
      'December orders',
      `SELECT COUNT(*) FILTER (WHERE order_date >= DATE '2024-12-01') AS orders,
  COUNT(*) FILTER (WHERE order_date >= DATE '2024-11-01'
    AND order_date < DATE '2024-12-01') AS previous FROM orders`,
      ['orders', 'previous'],
      ['number', 'number'],
      [[1330, 1324]],
      { subtitle: 'December versus November · 2024', format: 'integer', currency: null, compare: 'previous' },
    );
    add(
      'order-trend',
      'area',
      'Orders through the year',
      `SELECT CAST(DATE_TRUNC('month', order_date) AS DATE) AS month, COUNT(*) AS orders
FROM orders GROUP BY 1 ORDER BY month`,
      ['month', 'orders'],
      ['date', 'number'],
      monthlyOrders.map((value, i) => [month(i), value]),
      { format: 'integer', currency: null, highlight: 'last', size: 'lg' },
    );
    add(
      'channel-mix',
      'stacked_bar',
      'Category and channel',
      `SELECT category, SUM(revenue) AS revenue, channel
FROM orders GROUP BY category, channel ORDER BY category, channel`,
      ['category', 'revenue', 'channel'],
      ['text', 'number', 'text'],
      [
        ['Furniture', 195000, 'Online'],
        ['Furniture', 98000, 'Retail'],
        ['Furniture', 45000, 'Wholesale'],
        ['Lifestyle', 93702, 'Online'],
        ['Lifestyle', 45580, 'Retail'],
        ['Lifestyle', 14318, 'Wholesale'],
        ['Office', 145000, 'Online'],
        ['Office', 82000, 'Retail'],
        ['Office', 32000, 'Wholesale'],
        ['Technology', 278000, 'Online'],
        ['Technology', 149000, 'Retail'],
        ['Technology', 71000, 'Wholesale'],
      ],
      { series: 'channel', size: 'lg' },
    );
    add(
      'store-regions',
      'bar',
      'Markets against plan',
      regionSql,
      ['region', 'revenue', 'goal'],
      ['text', 'number', 'number'],
      regionRows,
      { target: 'goal', highlight: 'max' },
    );
  }

  const titles: Record<Theme, string> = {
    lime: 'Revenue and growth',
    paper: 'Operations',
    midnight: 'Store performance',
  };
  const summaries: Record<Theme, string> = {
    lime: 'Follow revenue growth and see how each region is progressing against plan.',
    paper: 'Understand order activity, customer relationships and the mix of work across regions.',
    midnight: 'Monitor store momentum and explore performance across channels and markets.',
  };
  const now = Date.now();
  return {
    doc: {
      id,
      folder: demoFolder.path,
      question,
      history: [],
      provider: settings.provider ?? 'codex',
      created_ms: now - 120000,
      updated_ms: now - 120000,
      spec: { title: titles[theme], summary: summaries[theme], theme, widgets, followups: [
        'Which region has the most revenue?', 'How does revenue compare with targets?', 'Which channels drive sales?',
      ] },
      versions: [],
    },
    data,
    provider_label: settings.provider === 'claude' ? 'Claude' : 'ChatGPT',
    elapsed_ms: 3200,
    notes: [],
  };
}

const saved = new Map<string, DashboardView>([
  ['revenue-and-growth', demoDashboard('lime', 'revenue-and-growth', 'Show revenue, growth and targets')],
  ['operations', demoDashboard('paper', 'operations', 'Give me an operations overview')],
  [
    'store-performance',
    demoDashboard('midnight', 'store-performance', 'Show store performance in dark mode'),
  ],
]);

function themeFor(question: string): Theme {
  if (
    /\b(revenue|growth|sales|money|spend(?:ing)?|costs?|budgets?|payments?|finance|financial|profit|income|cash|targets?|usd|dollars?)\b/i.test(
      question,
    )
  ) {
    return 'lime';
  }
  if (/\b(dark|live|store)\b/i.test(question)) return 'midnight';
  return 'paper';
}

export async function mockCommand(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
  await delay();
  switch (name) {
    case 'get_settings':
      return structuredClone(settings);
    case 'save_settings':
      settings = { ...structuredClone(args.settings as Settings), last_folder: settings.last_folder,
        recent_folders: settings.recent_folders, pinned_dashboards: settings.pinned_dashboards };
      return structuredClone(settings);
    case 'connection_status':
      return structuredClone(status);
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
      settings.recent_folders = [folder.path, ...settings.recent_folders.filter((p) => p !== folder!.path)].slice(0, 8);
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
      return { table: table.name, rows: table.rows, columns: structuredClone(table.columns), result: {
        columns: table.columns.map((c) => c.name),
        types: table.columns.map((c) => c.dtype === 'DATE' ? 'date' : c.dtype === 'VARCHAR' ? 'text' : 'number'),
        rows: demoRows(table.name).slice(0, limit), truncated: table.rows > limit,
      } };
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
      if (!/^(?:[a-z]:\/|\/)/i.test(path) || !/\.(csv|html|json)$/i.test(path)
        || /(?:^|\/)\.\.(?:\/|$)|^(?:[a-z]:)?\/(?:windows|winnt|program files(?: \(x86\))?|programdata|recovery|system volume information|\$recycle\.bin|boot)(?:\/|$)/i.test(path)
        || path.slice(2).includes(':')) throw 'Choose an absolute .csv, .html or .json path outside system folders.';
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
      const question = String(args.question ?? 'Give me an overview');
      const view = base
        ? structuredClone(base)
        : demoDashboard(themeFor(question), crypto.randomUUID(), question);
      for (const message of [
        'Understanding orders, customers and targets…',
        `Asking ${settings.provider === 'claude' ? 'Claude' : 'ChatGPT'} to design your dashboard…`,
        `Running ${view.doc.spec.widgets.length} queries locally…`,
        'Checking columns and adding the finishing touches…',
      ]) {
        emit('gen-progress', message);
        await delay(750);
      }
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
      view.doc.provider = settings.provider ?? 'codex';
      view.provider_label = view.doc.provider === 'claude' ? 'Claude' : 'ChatGPT';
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
