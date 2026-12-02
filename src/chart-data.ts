import type { CellValue, Highlight, QueryResult, Widget } from './types';


const MAX_SERIES = 8;

export interface Series {
  name: string;
  values: (number | null)[];
  other?: boolean;
}

const num = (value: CellValue | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const columnOf = (result: QueryResult, name: string | null) =>
  name == null ? -1 : result.columns.indexOf(name);
/** "net_revenue" reads as "Net revenue" in legends and tooltips. */
const pretty = (name: string) => {
  const text = name.replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
/** Categories along x, one or more series of values, and the target per category if there is one. */
export function prepare(widget: Widget, result: QueryResult) {
  const xi = Math.max(0, columnOf(result, widget.x));
  const yi = columnOf(result, widget.y[0] ?? null);
  const si = columnOf(result, widget.series);
  const ti = columnOf(result, widget.target);
  const limit = widget.type === 'scatter' ? 3 : MAX_SERIES;

  if (si >= 0) {
    // Long format: pivot the series column; biggest series first, the rest folded into Other.
    const categories = [...new Set(result.rows.map((row) => row[xi]))];
    const totals = new Map<string, number>();
    for (const row of result.rows) {
      const name = String(row[si] ?? '–');
      totals.set(name, (totals.get(name) ?? 0) + (num(row[yi]) ?? 0));
    }
    const ordered = [...totals].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    const names = ordered.length > limit ? ordered.slice(0, limit - 1) : ordered;
    const series: Series[] = names.map((name) => ({ name, values: categories.map(() => null) }));
    if (ordered.length > limit)
      series.push({ name: 'Other', other: true, values: categories.map(() => null) });
    const position = new Map(categories.map((x, i) => [x, i]));
    for (const row of result.rows) {
      const value = num(row[yi]);
      if (value == null) continue;
      const at = names.indexOf(String(row[si] ?? '–'));
      const target = series[at < 0 ? series.length - 1 : at];
      const i = position.get(row[xi])!;
      target.values[i] = (target.values[i] ?? 0) + value;
    }
    return { categories, series, target: null as (number | null)[] | null };
  }

  const series: Series[] = widget.y.slice(0, limit).map((name) => {
    const i = columnOf(result, name);
    return { name: pretty(name), values: result.rows.map((row) => num(row[i])) };
  });
  const target = ti >= 0 ? result.rows.map((row) => num(row[ti])) : null;
  return { categories: result.rows.map((row) => row[xi]), series, target };
}

/** Index of the mark to emphasize, or -1. */
export function highlightIndex(values: (number | null)[], mode: Highlight): number {
  if (mode === 'none') return -1;
  let best = -1;
  values.forEach((value, i) => {
    if (value == null) return;
    if (mode === 'last') best = i;
    else if (best < 0 || (mode === 'max' ? value > values[best]! : value < values[best]!)) best = i;
  });
  return best;
}

/** Slices for a donut: largest first, at most 8, the rest as Other. */
export function slices(widget: Widget, result: QueryResult) {
  const xi = Math.max(0, columnOf(result, widget.x));
  const yi = columnOf(result, widget.y[0] ?? null);
  const items = result.rows
    .map((row) => ({ name: String(row[xi] ?? '–'), value: num(row[yi]) ?? 0, other: false }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);
  if (items.length <= MAX_SERIES) return items;
  const rest = items.slice(MAX_SERIES - 1).reduce((sum, item) => sum + item.value, 0);
  return [...items.slice(0, MAX_SERIES - 1), { name: 'Other', value: rest, other: true }];
}

