// What a panel needs to know about a chart besides the drawing: its legend entries,
// the kinds it can switch to, and a sentence describing it for screen readers.
import type { QueryResult, Widget, WidgetKind } from '../types';
import { shareText } from './ring';
import { chartModel, type ChartModel } from './model';
import { valueText } from './numbers';
import type { VizColor } from './palette';

export interface LegendEntry {
  name: string;
  /** Token name, e.g. "--series-1". */
  color: VizColor;
  key: 'line' | 'dashed' | 'swatch';
}

/** Legend entries for the panel header, in series order; empty for a single series. */
export function chartLegend(
  widget: Widget,
  result: QueryResult,
  kind: WidgetKind = widget.type,
): LegendEntry[] {
  const model = chartModel(widget, result, kind);
  let entries: LegendEntry[] = [];
  if (model.type === 'cartesian') {
    const line = model.kind === 'line' || model.kind === 'area';
    entries = model.series.map((s) => ({ name: s.name, color: s.color, key: line ? 'line' : 'swatch' }));
    if (model.target) entries.push({ name: model.target.name, color: '--quiet-line', key: 'dashed' });
  } else if (model.type === 'scatter') {
    entries = model.series.map((s) => ({ name: s.name, color: s.color, key: 'swatch' }));
  }
  return entries.length > 1 ? entries : [];
}

export type ChartVariant = 'line' | 'area' | 'bar';

/**
 * The kinds a panel may offer as a local switch, including the widget's own kind:
 * line, area and columns for a single measure over time or categories. Empty when a
 * switch makes no sense.
 */
export function variantsFor(widget: Widget, result: QueryResult): ChartVariant[] {
  if (widget.type !== 'line' && widget.type !== 'area' && widget.type !== 'bar') return [];
  const model = chartModel(widget, result);
  if (model.type !== 'cartesian' || model.series.length !== 1 || model.x.labels.length < 2) return [];
  return ['line', 'area', 'bar'];
}

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** One or two sentences saying what the chart shows, for its aria-label. */
export function describe(model: ChartModel): string {
  if (model.type === 'empty') return model.reason;
  const fmt = (v: number | null) => valueText(v, model.format, model.currency, 'compact');
  const title = model.title ? sentence(model.title) + ' ' : '';
  switch (model.type) {
    case 'cartesian': {
      const kind = {
        line: 'Line chart',
        area: 'Area chart',
        bar: 'Column chart',
        stacked_bar: 'Stacked column chart',
      }[model.kind];
      const names =
        model.series.length > 4 ? `${model.series.length} series` : list(model.series.map((s) => s.name));
      const n = model.x.labels.length;
      const line = model.kind === 'line' || model.kind === 'area';
      // Dates and lines run in order; other x values are a set of categories.
      const span =
        n > 1 && (model.x.dates || line)
          ? `from ${model.x.labels[0]} to ${model.x.labels[n - 1]}`
          : `across ${n} ${n === 1 ? 'category' : 'categories'}`;
      let detail = '';
      if (line) {
        const ends = [...model.series.slice(0, 4), ...(model.target ? [model.target] : [])]
          .map((s) => {
            const last = [...s.values].reverse().find((v) => v !== null);
            return last === undefined ? null : `${s.name} ends at ${fmt(last)}`;
          })
          .filter(Boolean) as string[];
        detail = list(ends);
      } else if (model.series.length === 1) {
        const values = model.series[0].values;
        let lo = -1;
        let hi = -1;
        values.forEach((v, i) => {
          if (v === null) return;
          if (lo < 0 || v < values[lo]!) lo = i;
          if (hi < 0 || v > values[hi]!) hi = i;
        });
        detail = `Lowest ${model.x.labels[lo]} at ${fmt(values[lo])}, highest ${model.x.labels[hi]} at ${fmt(values[hi])}`;
      } else {
        const totals = model.x.labels.map((_, i) =>
          model.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0),
        );
        detail = `Totals from ${fmt(Math.min(...totals))} to ${fmt(Math.max(...totals))}`;
      }
      return `${title}${kind} of ${names} ${span}. ${sentence(detail)}`;
    }
    case 'histogram': {
      const bins = model.bins;
      const top = bins.reduce((best, b) => ((b.count ?? 0) > (best.count ?? 0) ? b : best), bins[0]);
      const x = (v: number) => valueText(v, model.format, model.currency, 'compact');
      return `${title}Histogram of ${model.measure} across ${bins.length} bins from ${x(bins[0].start)} to ${x(bins[bins.length - 1].end)}. The largest bin is ${x(top.start)} to ${x(top.end)}, with ${valueText(top.count)}.`;
    }
    case 'scatter': {
      const points = model.series.flatMap((s) => s.points);
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const x = (v: number) => valueText(v, 'auto', null, 'compact');
      return `${title}Scatter plot of ${points.length} points: ${model.xName} from ${x(Math.min(...xs))} to ${x(Math.max(...xs))}, ${model.measure} from ${fmt(Math.min(...ys))} to ${fmt(Math.max(...ys))}.`;
    }
    case 'heatmap':
      return `${title}Heatmap of ${model.measure} by ${model.x.name || 'column'} and ${model.rowName || 'row'}, ${model.rows.length} rows by ${model.x.labels.length} columns. Values from ${fmt(model.min)} to ${fmt(model.max)}.`;
    case 'donut': {
      const largest = model.slices.reduce((best, s) => (s.value > best.value ? s : best), model.slices[0]);
      return `${title}Donut chart of ${model.measure} across ${model.slices.length} parts, ${fmt(model.total)} in total. The largest is ${largest.name} at ${shareText(largest.share)}.`;
    }
  }
}
