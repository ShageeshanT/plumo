# Dashboard spec v3

The AI answers every question with one `DashboardSpec` (JSON, held to the schema
in `src-tauri/src/spec.rs`). The backend runs each widget's SQL in DuckDB and
checks that the result can draw the widget. The frontend draws it. Nothing in a
spec is ever executed except the SQL, on the locked-down read-only connection.

v3 follows the redesign (`docs/redesign.md`): the dashboard reads like an
analyst's one-page note. A **hero** now carries the finding, **kpi** widgets can
carry a small trend, and there are two new chart kinds, `heatmap` and `histogram`.
The per-dashboard **theme** is gone; the interface has one look in light and dark.

## DashboardSpec

```ts
interface DashboardSpec {
  title: string;        // short noun phrase: "Revenue and growth", never just "Dashboard"
  summary: string;      // one or two plain sentences on what it covers (no numbers)
  widgets: Widget[];    // 4 to 12
  followups: string[];  // exactly three short follow-up questions, answerable from the data
}
```

The page shows the hero's filled text as the finding; with no hero it shows `summary` in
that place.

## Widget

Every field is always present in what the model returns; fields that don't apply are
`null` (or `[]` for `y`). Saved dashboards may omit the optional ones.

```ts
interface Widget {
  id: string;                 // "w1", "w2", …
  type: WidgetKind;
  title: string;              // sentence case, says what is plotted: "Revenue against plan"
  subtitle: string | null;    // the period or unit; on a kpi, the comparison ("vs 2023")
  sql: string;                // one DuckDB SELECT
  trend_sql: string | null;   // kpi only: a second SELECT, the figure over time (see below)
  x: string | null;           // label / category / time column; numeric for scatter and histogram
  y: string[];                // numeric value columns (kpi: y[0] is the figure)
  series: string | null;      // long-format column that splits values into series; heatmap row labels
  detail: string | null;      // list: secondary text column under each label
  compare: string | null;     // kpi: column with the previous period's value (gives the change)
  target: string | null;      // kpi, breakdown, bar, line: column with a target or goal value
  highlight: "none" | "last" | "max" | "min";   // bar, line, area, hbar, breakdown: which mark gets the accent
  headline: string | null;    // hero: the finding, a sentence with {column} placeholders
  body: string | null;        // hero: one or two supporting sentences, also with placeholders
  format: "auto" | "integer" | "decimal" | "percent" | "currency";
  currency: string | null;    // ISO code when format is currency
  size: "sm" | "md" | "lg" | "full";
}
```

### Widget kinds

| type | query shape | draws |
|---|---|---|
| `kpi` | 1 row: `y[0]` value, optional `compare`, optional `target`; optional `trend_sql` | A cell in the key figures strip: the figure, the change against `compare` with `subtitle` naming the comparison, a sparkline when `trend` is present, a meter when there is a `target` |
| `hero` | 1 row: the values and labels the templates name | The finding: `headline` and `body` with `{placeholders}` filled from row 1, as one paragraph of text at the top of the page. At most one per dashboard |
| `line` / `area` | rows of `x` (time), `y[]` or `series`; optional `target` column | Straight 2 px lines. A `target` column draws a dashed line. `area` adds a light fill |
| `bar` | rows of `x`, `y[0]` (or `series`) | Columns. With `highlight`, that column is the accent and the others are muted |
| `stacked_bar` | rows of `x`, `series`, `y[0]` | Stacked columns |
| `hbar` | rows of `x` (label), `y[0]`, largest first | A ranked list with value, share and a bar |
| `breakdown` | 2 to 8 rows of `x`, `y[0]`, optional `target` | The same list; with `target` each bar is a meter and the value reads "x of y" |
| `donut` (alias `pie`) | 2 to 5 rows of `x`, `y[0]` (the parts of one whole) | A thin ring with the total in the middle, beside a list |
| `list` | up to 8 rows of `x` (label), optional `detail`, `y[0]` value | Plain rows: label, detail line, value at the right |
| `scatter` | rows of numeric `x`, `y[0]`, optional `series` | Dots |
| `heatmap` | one row per cell: `x` (column label), `series` (row label), `y[0]` (value). Rows in drawing order | A grid of cells in a sequential colour ramp, `x` across, `series` down |
| `histogram` | one row per bin: numeric `x` = the start of the bin, `y[0]` = the count. The model bins in SQL | Columns that touch, on a numeric x axis |
| `table` | up to 200 rows, any columns | A table, numbers right-aligned |

Example heatmap query (`x` = `hour`, `series` = `weekday`, `y` = `["orders"]`):

```sql
SELECT hour("ordered_at") AS hour, strftime("ordered_at", '%a') AS weekday, count(*) AS orders
FROM "orders" GROUP BY 1, 2, isodow("ordered_at") ORDER BY isodow("ordered_at"), 1
```

Example histogram query (`x` = `bin_start`, `y` = `["orders"]`):

```sql
SELECT floor("amount" / 25) * 25 AS bin_start, count(*) AS orders
FROM "orders" WHERE "amount" < 500 GROUP BY 1 ORDER BY 1
```

### Trend queries (`trend_sql`, kpi only)

A kpi may carry a second SELECT that returns its figure over time: oldest first, column 1 the
period, column 2 the number, 6 to 24 periods. It passes through exactly the same guard as
`sql` (one read-only statement, on the same locked-down connection), and the backend keeps at
most 120 rows.

```sql
SELECT date_trunc('month', "order_date") AS period, sum("amount") AS value
FROM "orders" GROUP BY 1 ORDER BY 1
```

The result arrives beside the widget's own result as `WidgetData.trend` (a `QueryResult`).
A trend is only ever a bonus:

- If the trend query fails, returns fewer than 2 rows, or its second column is not numeric,
  `trend` is `null`. The widget itself is unaffected: no error, no repair round with the model.
- While a dashboard is being generated, a failing `trend_sql` is set to `null` in the spec that
  is saved, so it isn't retried on every open. Opening, refreshing, editing or undoing an
  existing dashboard never rewrites it.
- Only kpi widgets run a trend; the field is cleared on every other kind.

### Templates (hero)

`headline` and `body` may contain `{column}` placeholders naming columns of the hero query's
output. The frontend fills them from row 1, formatting numbers with the widget's `format` and
`currency`. A number in another unit should be returned as text already formatted by the query
(`printf('%.1f%%', 100.0 * x) AS change`). The backend rejects a hero whose placeholders name
missing columns. The model never sees the numbers, so a template may only state what its query
computes. Direction words such as "up" or "down" must come from a computed column, e.g.
`CASE WHEN cur >= prev THEN 'up' ELSE 'down' END AS direction`.

The headline is the single most important thing the data says, as one complete plain sentence;
the body is one or two further sentences (what drives it, what stands out). Calm and specific:
no hype words, no exclamation marks.

## Checks (backend, `spec::check_result`)

- Every column named in `x`, `y`, `series`, `detail`, `compare`, `target` must be in the
  result. Names are matched case-insensitively and rewritten to the result's spelling.
- `y`, `compare` and `target` must be numeric, except that kpi `y[0]` may be text or a date
  (for example "Top region: West").
- kpi and hero need at least 1 row. donut and breakdown need 2 or more rows.
- hero needs a non-empty `headline`, and every `{placeholder}` in `headline` and `body` must
  be a result column.
- Every kind except kpi, hero and table needs `x` and at least one numeric `y`.
- `scatter` and `histogram` need a numeric `x`.
- `heatmap` needs `x`, `series`, a numeric `y[0]` and at least 2 rows.
- `histogram` needs a numeric `x`, a numeric `y[0]` and at least 2 rows.
- At most one hero. Extra heroes are turned into kpis. Blank ids, titles and duplicate ids are
  repaired; `trend_sql` is cleared on anything but a kpi.

## Prompt guidance (what the model is told, in short)

One hero (the finding); three to five kpis, each with `compare`/`subtitle` when a previous
period exists, `target` when the data has a plan, and `trend_sql` when the data has a time
column; one wide `line` first, then two to five supporting widgets answering different
questions, no kind used more than twice apart from kpi; sentence-case titles that say what is
plotted, never generic words; exactly three follow-up questions that lead somewhere new. The
full text is `prompt::system_prompt`.

## Compatibility

- Dashboards saved by v2 still contain `"theme": "paper" | "lime" | "midnight"`. The field is
  ignored on load and not written again. The model is no longer asked for it.
- Widgets saved without `trend_sql` load with `trend_sql: null`.
- v2 heroes keep working; they are now drawn as the finding paragraph rather than a card.
- Specs saved by v1 (no `theme`, none of the v2 fields) still load: missing fields default to
  `null`, `[]` or `"none"`. The v1 type `pie` is read as `donut`.
