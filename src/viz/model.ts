// Turns a widget and its query result into what a chart draws: the x values, the series
// with their colours, the target, and so on. Everything here is plain data, shared by
// the chart, its legend, its variant menu and its accessible description.
import { formatValue } from '../format';
import type {
  CellValue,
  ColumnKind,
  Highlight,
  QueryResult,
  ValueFormat,
  Widget,
  WidgetKind,
} from '../types';
import { dateShort, dateTitle, detectDates, type Dates } from './dates';
import { seriesColor, type VizColor } from './palette';

const MAX_SERIES = 8;

export interface XModel {
  /** The x column's name, readable. */
  name: string;
  /** One short label per position (category text, or "Jan 2024" for dates). */
  labels: string[];
  /** One full name per position, for tooltip titles. */
  titles: string[];
  dates: Dates | null;
}

export interface SeriesModel {
  name: string;
  color: VizColor;
  values: (number | null)[];
}

interface Common {
  title: string;
  format: ValueFormat;
  currency: string | null;
  /** The measure's name, readable ("Revenue"). */
  measure: string;
}

export interface CartesianModel extends Common {
  type: 'cartesian';
  kind: 'line' | 'area' | 'bar' | 'stacked_bar';
  x: XModel;
  series: SeriesModel[];
  target: SeriesModel | null;
  /** Index of the column drawn in --series-1 against --series-1-soft, or -1. */
  highlight: number;
}

export interface Bin {
  start: number;
  end: number;
  count: number | null;
}
export interface HistogramModel extends Common {
  type: 'histogram';
  xName: string;
  bins: Bin[];
}

export interface ScatterSeries {
  name: string;
  color: VizColor;
  points: [number, number][];
}
export interface ScatterModel extends Common {
  type: 'scatter';
  xName: string;
  series: ScatterSeries[];
}

export interface HeatmapModel extends Common {
  type: 'heatmap';
  x: XModel;
  rowName: string;
  rows: string[];
  /** cells[row][x] */
  cells: (number | null)[][];
  min: number;
  max: number;
}

export interface Slice {
  name: string;
  value: number;
  color: VizColor;
  share: number;
}
export interface DonutModel extends Common {
  type: 'donut';
  slices: Slice[];
  total: number;
}

export interface EmptyModel {
  type: 'empty';
  reason: string;
}

export type ChartModel =
  CartesianModel | HistogramModel | ScatterModel | HeatmapModel | DonutModel | EmptyModel;

const empty = (reason: string): EmptyModel => ({ type: 'empty', reason });

/** A number from a cell; numeric text counts (large DECIMAL values can arrive as text). */
function num(value: CellValue | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** "net_revenue" reads as "Net revenue". */
function pretty(name: string): string {
  const text = name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function columnIndex(result: QueryResult, name: string | null | undefined): number {
  if (!name) return -1;
  const exact = result.columns.indexOf(name);
  if (exact >= 0) return exact;
  const lower = name.toLowerCase();
  return result.columns.findIndex((c) => c.toLowerCase() === lower);
}

/** Category text for one x value. Whole numbers that look like years stay "2024". */
function categoryText(value: CellValue, kind: ColumnKind): string {
  if (value == null || value === '') return '–';
  if (
    typeof value === 'number' &&
    kind === 'number' &&
    Number.isInteger(value) &&
    value >= 1000 &&
    value < 3000
  )
    return String(value);
  return formatValue(value);
}

interface Columns {
  x: number;
  ys: number[];
  series: number;
  target: number;
}

function columnsOf(widget: Widget, result: QueryResult): Columns {
  const series = columnIndex(result, widget.series);
  const target = columnIndex(result, widget.target);
  let ys = widget.y.map((name) => columnIndex(result, name)).filter((i) => i >= 0);
  let x = columnIndex(result, widget.x);
  if (x < 0) x = result.columns.findIndex((_, i) => !ys.includes(i) && i !== series && i !== target);
  if (!ys.length) {
    const numeric = result.types.findIndex(
      (t, i) => t === 'number' && i !== x && i !== series && i !== target,
    );
    if (numeric >= 0) ys = [numeric];
  }
  return { x, ys, series, target };
}

function xModel(values: CellValue[], kind: ColumnKind, name: string): XModel {
  const dates = detectDates(values, kind);
  if (dates) {
    return {
      name,
      dates,
      labels: dates.times.map((t) => (t === null ? '–' : dateShort(t, dates))),
      titles: dates.times.map((t) => (t === null ? '–' : dateTitle(t, dates))),
    };
  }
  const labels = values.map((v) => categoryText(v, kind));
  return { name, dates: null, labels, titles: labels };
}

/** Keeps up to 8 series in their order of first appearance; beyond that the smallest fold into Other. */
function foldSeries(series: { name: string; values: (number | null)[] }[]): SeriesModel[] {
  if (series.length <= MAX_SERIES) return series.map((s, i) => ({ ...s, color: seriesColor(i) }));
  const size = (values: (number | null)[]) => values.reduce<number>((sum, v) => sum + Math.abs(v ?? 0), 0);
  const keep = new Set(
    series
      .map((s, i) => [i, size(s.values)] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SERIES - 1)
      .map(([i]) => i),
  );
  const kept = series.filter((_, i) => keep.has(i)).map((s, i) => ({ ...s, color: seriesColor(i) }));
  const rest = series.filter((_, i) => !keep.has(i));
  const values = rest[0].values.map((_, j) => {
    const present = rest.map((s) => s.values[j]).filter((v): v is number => v !== null);
    return present.length ? present.reduce((a, b) => a + b, 0) : null;
  });
  return [...kept, { name: 'Other', color: '--series-other', values }];
}

/** Index of the mark to emphasise, or -1. */
function highlightIndex(values: (number | null)[], mode: Highlight): number {
  if (mode === 'none') return -1;
  let best = -1;
  values.forEach((value, i) => {
    if (value === null) return;
    if (mode === 'last') best = i;
    else if (best < 0 || (mode === 'max' ? value > values[best]! : value < values[best]!)) best = i;
  });
  return best;
}

/** Row order for an x axis: as queried, or by time when a line needs it. */
function chronological(dates: Dates | null): number[] | null {
  if (!dates) return null;
  const order = dates.times.map((_, i) => i);
  const sorted = [...order].sort((a, b) => (dates.times[a] ?? Infinity) - (dates.times[b] ?? Infinity));
  return sorted.some((v, i) => v !== order[i]) ? sorted : null;
}

function common(widget: Widget, result: QueryResult, columns: Columns): Common {
  return {
    title: widget.title,
    format: widget.format,
    currency: widget.currency,
    measure: pretty(result.columns[columns.ys[0]] ?? 'value'),
  };
}

interface Table {
  xValues: CellValue[];
  series: { name: string; values: (number | null)[] }[];
  target: (number | null)[] | null;
}

/** One row per x value already: one series per y column. */
function wideTable(result: QueryResult, c: Columns): Table {
  return {
    xValues: result.rows.map((r) => r[c.x]),
    series: c.ys.map((ci) => ({
      name: pretty(result.columns[ci]),
      values: result.rows.map((r) => num(r[ci])),
    })),
    target: c.target >= 0 ? result.rows.map((r) => num(r[c.target])) : null,
  };
}

/** One row per (x, series): pivoted, with x values and series names in first-seen order. */
function longTable(result: QueryResult, c: Columns): Table {
  const { rows } = result;
  const dates = detectDates(
    rows.map((r) => r[c.x]),
    result.types[c.x] ?? 'text',
  );
  // "2024-01-01" and "2024-01-01 00:00:00" are the same x.
  const keyOf = (i: number) => (dates ? String(dates.times[i]) : String(rows[i][c.x] ?? ''));
  const positions = new Map<string, number>();
  const firstRows: number[] = [];
  rows.forEach((_, i) => {
    if (!positions.has(keyOf(i))) positions.set(keyOf(i), firstRows.push(i) - 1);
  });
  const byName = new Map<string, (number | null)[]>();
  const target: (number | null)[] = firstRows.map(() => null);
  rows.forEach((row, i) => {
    const name = row[c.series] == null || row[c.series] === '' ? '–' : String(row[c.series]);
    let values = byName.get(name);
    if (!values) byName.set(name, (values = firstRows.map(() => null)));
    const at = positions.get(keyOf(i))!;
    const value = num(row[c.ys[0]]);
    if (value !== null) values[at] = (values[at] ?? 0) + value;
    if (c.target >= 0 && target[at] === null) target[at] = num(row[c.target]);
  });
  return {
    xValues: firstRows.map((i) => rows[i][c.x]),
    series: [...byName].map(([name, values]) => ({ name, values })),
    target: c.target >= 0 ? target : null,
  };
}

function cartesian(
  widget: Widget,
  result: QueryResult,
  kind: CartesianModel['kind'],
  c: Columns,
): ChartModel {
  const xName = pretty(result.columns[c.x] ?? '');
  const xKind = result.types[c.x] ?? 'text';
  const table = c.series >= 0 ? longTable(result, c) : wideTable(result, c);
  let x = xModel(table.xValues, xKind, xName);
  let { series, target } = table;
  // A line runs left to right through time, whatever order the rows came in.
  const order = kind === 'line' || kind === 'area' ? chronological(x.dates) : null;
  if (order) {
    x = xModel(
      order.map((i) => table.xValues[i]),
      xKind,
      xName,
    );
    series = series.map((s) => ({ ...s, values: order.map((i) => s.values[i]) }));
    target = table.target && order.map((i) => table.target![i]);
  }

  const folded = foldSeries(series);
  if (!folded.some((s) => s.values.some((v) => v !== null))) return empty('No numbers to plot');
  const single = folded.length === 1;
  return {
    ...common(widget, result, c),
    type: 'cartesian',
    kind,
    x,
    series: folded,
    target:
      target && target.some((v) => v !== null)
        ? { name: pretty(result.columns[c.target]), color: '--quiet-line', values: target }
        : null,
    highlight: kind === 'bar' && single ? highlightIndex(folded[0].values, widget.highlight) : -1,
  };
}

function histogram(widget: Widget, result: QueryResult, c: Columns): ChartModel {
  const points = result.rows
    .map((row) => ({ start: num(row[c.x]), count: num(row[c.ys[0]]) }))
    .filter((p): p is { start: number; count: number | null } => p.start !== null)
    .sort((a, b) => a.start - b.start);
  // Bins that are not numbers are ordinary categories.
  if (points.length < result.rows.length || result.types[c.x] !== 'number')
    return cartesian(widget, result, 'bar', c);
  if (!points.some((p) => p.count !== null)) return empty('No numbers to plot');
  let width = Infinity;
  for (let i = 1; i < points.length; i++) {
    const gap = points[i].start - points[i - 1].start;
    if (gap > 0) width = Math.min(width, gap);
  }
  if (!Number.isFinite(width)) width = 1;
  return {
    ...common(widget, result, c),
    type: 'histogram',
    xName: pretty(result.columns[c.x]),
    bins: points.map((p) => ({ start: p.start, end: p.start + width, count: p.count })),
  };
}

function scatter(widget: Widget, result: QueryResult, c: Columns): ChartModel {
  if (result.types[c.x] !== 'number' && !result.rows.some((r) => num(r[c.x]) !== null))
    return empty('A scatter plot needs a numeric x column');
  const groups = new Map<string, [number, number][]>();
  const add = (name: string, x: number | null, y: number | null) => {
    if (x === null || y === null) return;
    let points = groups.get(name);
    if (!points) groups.set(name, (points = []));
    points.push([x, y]);
  };
  for (const row of result.rows) {
    if (c.series >= 0)
      add(row[c.series] == null ? '–' : String(row[c.series]), num(row[c.x]), num(row[c.ys[0]]));
    else c.ys.forEach((ci) => add(pretty(result.columns[ci]), num(row[c.x]), num(row[ci])));
  }
  if (!groups.size) return empty('No points to plot');
  let series: ScatterSeries[] = [...groups].map(([name, points], i) => ({
    name,
    points,
    color: seriesColor(i),
  }));
  if (series.length > MAX_SERIES) {
    const keep = new Set(
      [...series]
        .sort((a, b) => b.points.length - a.points.length)
        .slice(0, MAX_SERIES - 1)
        .map((s) => s.name),
    );
    const kept = series.filter((s) => keep.has(s.name)).map((s, i) => ({ ...s, color: seriesColor(i) }));
    const other = series.filter((s) => !keep.has(s.name)).flatMap((s) => s.points);
    series = [...kept, { name: 'Other', color: '--series-other', points: other }];
  }
  return {
    ...common(widget, result, c),
    type: 'scatter',
    xName: pretty(result.columns[c.x]),
    series,
  };
}

function heatmap(widget: Widget, result: QueryResult, c: Columns): ChartModel {
  const xKind = result.types[c.x] ?? 'text';
  const dates = detectDates(
    result.rows.map((r) => r[c.x]),
    xKind,
  );
  const keyOf = (i: number) => (dates ? String(dates.times[i]) : String(result.rows[i][c.x] ?? ''));
  const columns = new Map<string, number>();
  const firstRow: number[] = [];
  result.rows.forEach((_, i) => {
    if (!columns.has(keyOf(i))) {
      columns.set(keyOf(i), firstRow.length);
      firstRow.push(i);
    }
  });
  if (dates) firstRow.sort((a, b) => (dates.times[a] ?? Infinity) - (dates.times[b] ?? Infinity));
  firstRow.forEach((row, i) => columns.set(keyOf(row), i));

  const rows: string[] = [];
  const cells: (number | null)[][] = [];
  const rowOf = (name: string) => {
    let r = rows.indexOf(name);
    if (r < 0) {
      r = rows.push(name) - 1;
      cells.push(firstRow.map(() => null));
    }
    return r;
  };
  const put = (r: number, x: number, value: number | null) => {
    if (value !== null) cells[r][x] = (cells[r][x] ?? 0) + value;
  };
  result.rows.forEach((row, i) => {
    const x = columns.get(keyOf(i))!;
    if (c.series >= 0) put(rowOf(row[c.series] == null ? '–' : String(row[c.series])), x, num(row[c.ys[0]]));
    else c.ys.forEach((ci) => put(rowOf(pretty(result.columns[ci])), x, num(row[ci])));
  });
  const values = cells.flat().filter((v): v is number => v !== null);
  if (!values.length) return empty('No numbers to plot');
  return {
    ...common(widget, result, c),
    type: 'heatmap',
    x: xModel(
      firstRow.map((i) => result.rows[i][c.x]),
      xKind,
      pretty(result.columns[c.x] ?? ''),
    ),
    rowName: c.series >= 0 ? pretty(result.columns[c.series]) : '',
    rows,
    cells,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

function donut(widget: Widget, result: QueryResult, c: Columns): ChartModel {
  const xKind = result.types[c.x] ?? 'text';
  const labels = xModel(
    result.rows.map((r) => r[c.x]),
    xKind,
    '',
  ).labels;
  const items = result.rows
    .map((row, i) => ({ name: labels[i], value: num(row[c.ys[0]]) ?? 0 }))
    .filter((item) => item.value > 0);
  if (!items.length) return empty('No positive values to show as parts of a whole');
  // Up to 8 parts in data order; beyond that the smallest fold into Other.
  const keep = new Set(
    items
      .map((item, i) => [i, item.value] as const)
      .sort((a, b) => b[1] - a[1])
      .slice(0, items.length > MAX_SERIES ? MAX_SERIES - 1 : MAX_SERIES)
      .map(([i]) => i),
  );
  const parts: { name: string; value: number; color: VizColor }[] = items
    .filter((_, i) => keep.has(i))
    .map((item, i) => ({ ...item, color: seriesColor(i) }));
  const rest = items.filter((_, i) => !keep.has(i));
  if (rest.length)
    parts.push({
      name: 'Other',
      value: rest.reduce((sum, item) => sum + item.value, 0),
      color: '--series-other',
    });
  const total = parts.reduce((sum, item) => sum + item.value, 0);
  return {
    ...common(widget, result, c),
    type: 'donut',
    total,
    slices: parts.map((item) => ({ ...item, share: item.value / total })),
  };
}

function build(widget: Widget, result: QueryResult, kind: WidgetKind): ChartModel {
  if (!result.rows.length) return empty('No rows to plot');
  const c = columnsOf(widget, result);
  if (!c.ys.length) return empty('No numbers to plot');
  if (c.x < 0 && kind !== 'donut') return empty('No column to plot along the x axis');
  switch (kind) {
    case 'line':
    case 'area':
    case 'bar':
    case 'stacked_bar':
      return cartesian(widget, result, kind, c);
    case 'histogram':
      return histogram(widget, result, c);
    case 'scatter':
      return scatter(widget, result, c);
    case 'heatmap':
      return heatmap(widget, result, c);
    case 'donut':
      return c.x < 0 ? empty('No column names the parts') : donut(widget, result, c);
    default:
      return empty('This widget is not drawn as a chart');
  }
}

const cache = new WeakMap<QueryResult, Map<string, ChartModel>>();

/** The chart model for a widget's result, drawn as `kind` (the widget's own kind by default). */
export function chartModel(widget: Widget, result: QueryResult, kind: WidgetKind = widget.type): ChartModel {
  const key = JSON.stringify([
    kind,
    widget.x,
    widget.y,
    widget.series,
    widget.target,
    widget.highlight,
    widget.format,
    widget.currency,
    widget.title,
  ]);
  let models = cache.get(result);
  if (!models) cache.set(result, (models = new Map()));
  let model = models.get(key);
  if (!model) {
    model = build(widget, result, kind);
    models.set(key, model);
  }
  return model;
}

export interface BarRow {
  label: string;
  value: number | null;
  target: number | null;
}
export interface BarListModel {
  rows: BarRow[];
  /** Sum of the values, when shares of it make sense (no negatives). */
  total: number | null;
  hasTarget: boolean;
  highlight: number;
  format: ValueFormat;
  currency: string | null;
}

export function barListModel(widget: Widget, result: QueryResult): BarListModel | EmptyModel {
  if (!result.rows.length) return empty('No rows to show');
  const c = columnsOf(widget, result);
  if (!c.ys.length || c.x < 0) return empty('No numbers to show');
  const labels = xModel(
    result.rows.map((r) => r[c.x]),
    result.types[c.x] ?? 'text',
    '',
  ).labels;
  const rows = result.rows.map((row, i) => ({
    label: labels[i],
    value: num(row[c.ys[0]]),
    target: c.target >= 0 ? num(row[c.target]) : null,
  }));
  const values = rows.map((r) => r.value);
  if (values.every((v) => v === null)) return empty('No numbers to show');
  const negative = values.some((v) => v !== null && v < 0);
  const total = values.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  return {
    rows,
    total: negative || total <= 0 ? null : total,
    hasTarget: rows.some((r) => r.target !== null),
    highlight: highlightIndex(values, widget.highlight),
    format: widget.format,
    currency: widget.currency,
  };
}
