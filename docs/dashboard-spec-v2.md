# Dashboard spec v2

The AI answers every question with one `DashboardSpec` (JSON, held to the schema
in `src-tauri/src/spec.rs`). The backend runs each widget's SQL in DuckDB and
checks that the result can draw the widget. The frontend draws it. Nothing in a
spec is ever executed except the SQL, on the locked-down read-only connection.

v2 adds a **theme**, a richer widget vocabulary (hero insight, breakdown, list,
donut), and per-widget fields for comparisons, targets and highlighting. It's
modeled on clean finance and operations dashboards: big confident numbers, one
highlighted mark against muted ones, and plain-language insights.

## DashboardSpec

```ts
interface DashboardSpec {
  title: string;      // short, specific: "Sales, 2024–2025", not "Dashboard"
  summary: string;    // one or two plain sentences on what it shows (no numbers)
  theme: "paper" | "lime" | "midnight";
  widgets: Widget[];  // 4 to 12
}
```

**Themes** set the whole window's look while the dashboard is open:

| theme | canvas | cards | accent | use for |
|---|---|---|---|---|
| `paper` | warm light gray | white | blue `#2a78d6`, muted marks hatched | operations, quality, product, people, anything analytical |
| `lime` | light | white | lime `#b4ec51` with deep-green ink | money: revenue, spending, budgets, payments, finance |
| `midnight` | deep navy | slate | lime `#b4ec51` | live operations, logs, events, tech and web metrics, and when the user asks for dark |

## Widget

Every field is always present; fields that don't apply are `null` (or `[]` for `y`).

```ts
interface Widget {
  id: string;                 // "w1", "w2", …
  type: WidgetKind;
  title: string;
  subtitle: string | null;    // one line of context, for example the period
  sql: string;                // one DuckDB SELECT
  x: string | null;           // label / category / time column
  y: string[];                // numeric value columns (kpi, hero: y[0] is the big number)
  series: string | null;      // long-format column that splits values into series
  detail: string | null;      // list: secondary text column under each label
  compare: string | null;     // kpi, hero: column with the previous or baseline value (gives a delta pill)
  target: string | null;      // kpi, breakdown, bar, line: column with a target or goal value
  highlight: "none" | "last" | "max" | "min";   // bar, line, area, hbar, breakdown: which mark gets the accent
  headline: string | null;    // hero: sentence template with {column} placeholders
  body: string | null;        // hero: supporting sentence template, also with placeholders
  format: "auto" | "integer" | "decimal" | "percent" | "currency";
  currency: string | null;    // ISO code when format is currency
  size: "sm" | "md" | "lg" | "full";
}
```

### Widget kinds

| type | query shape | draws |
|---|---|---|
| `kpi` | 1 row: `y[0]` value, optional `compare`, optional `target` | Big number, a delta pill vs `compare` (▲/▼ %, or points for percent), and a progress bar toward `target` with a marker |
| `hero` | 1 row: values and labels the templates name, optional `y[0]` big number and `compare` | The one featured insight card in the accent style: a chip ("Insight"), a big number, `headline` and `body` with `{placeholders}` filled from row 1. At most one per dashboard |
| `line` / `area` | rows of `x` (time), `y[]` or `series` | Trend line, 2 px. With `highlight: "last"` the final point is marked and labeled. A `target` column draws a dashed reference line |
| `bar` | rows of `x`, `y[0]` (or `series`) | Columns. With `highlight` set, that bar is the accent and the rest are muted (hatched on paper), with a value bubble on the highlighted bar |
| `stacked_bar` | rows of `x`, `series`, `y[0]` | Stacked columns in the categorical palette |
| `hbar` | rows of `x` (label), `y[0]` | Ranked horizontal bars, first row at top |
| `breakdown` | 2 to 8 rows of `x` (label), `y[0]`, optional `target` | A list of labeled horizontal progress bars with values (shares of a total, budget used, completion). Cleaner than a chart for a few items |
| `donut` (alias `pie`) | 2 to 8 rows of `x`, `y[0]` | Segmented donut with gaps and the total in the middle |
| `list` | up to 8 rows of `x` (label), optional `detail`, `y[0]` value | Clean rows: label, detail line, value on the right. For "needs attention" items, top records and exceptions |
| `scatter` | rows of numeric `x`, `y[0]`, optional `series` | Dots |
| `table` | up to 200 rows, any columns | Clean table, numbers right-aligned |

### Templates (hero)

`headline` and `body` may contain `{column}` placeholders naming columns of the
hero query's output. The frontend fills them from row 1, formatting numbers with
the widget's `format` and `currency`. The backend rejects a hero whose
placeholders name missing columns. The model never sees the numbers, so a
template may only state what its query computes. Direction words such as
"up" or "down" must come from a computed column, e.g.
`CASE WHEN cur >= prev THEN 'up' ELSE 'down' END AS direction`.

## Checks (backend, `spec::check_result`)

- Every column named in `x`, `y`, `series`, `detail`, `compare`, `target` must be in the
  result. Names are matched case-insensitively and rewritten to the result's spelling.
- `y`, `compare` and `target` must be numeric, except that kpi `y[0]` may be text or a date
  (for example "Top region: West").
- kpi and hero need at least 1 row. donut and breakdown need 2 or more rows.
- hero needs a non-empty `headline`, and every `{placeholder}` in `headline` and `body` must
  be a result column.
- line, area, bar, stacked_bar, hbar, scatter, donut, breakdown and list need `x`. scatter's `x` must be numeric.
- At most one hero. Extra heroes are turned into kpis.

## Compatibility

Specs saved by v1 (no `theme` and none of the new fields) still load: missing fields
default to `null`, `[]` or `"none"`, and the theme to `"paper"`. The v1 type `pie` is read
as `donut`.
