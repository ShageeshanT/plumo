import type { QueryResult, ValueFormat, Widget, WidgetKind } from '../types';
import { chartModel, barListModel } from './model';

export interface ChartCopy {
  title: string;
  kind: WidgetKind;
  categories: string[];
  series: { name: string; values: (number | null)[]; dashed: boolean }[];
  number_format: ValueFormat;
  currency: string | null;
  png_base64: string | null;
  table: { columns: string[]; rows: (string | number | null)[][] } | null;
}

/** Use the drawn model: date ordering, pivots, nulls and Other folding stay identical. */
export function chartCopy(widget: Widget, result: QueryResult, kind: WidgetKind): ChartCopy {
  const copy: ChartCopy = {
    title: widget.title,
    kind,
    categories: [],
    series: [],
    number_format: widget.format,
    currency: widget.currency,
    png_base64: null,
    table: null,
  };
  if (kind === 'table' || kind === 'list' || kind === 'kpi') {
    copy.table = {
      columns: result.columns,
      rows: result.rows.map((row) => row.map((v) => (typeof v === 'boolean' ? String(v) : v))),
    };
    return copy;
  }
  if (kind === 'hbar' || kind === 'breakdown') {
    const model = barListModel(widget, result);
    if ('type' in model) throw new Error(model.reason);
    copy.categories = model.rows.map((r) => r.label);
    copy.series = [
      { name: readable(widget.y[0] ?? 'Value'), values: model.rows.map((r) => r.value), dashed: false },
    ];
    if (model.hasTarget)
      copy.series.push({
        name: readable(widget.target ?? 'Target'),
        values: model.rows.map((r) => r.target),
        dashed: true,
      });
    return copy;
  }
  const model = chartModel(widget, result, kind);
  switch (model.type) {
    case 'empty':
      throw new Error(model.reason);
    case 'cartesian':
      copy.categories = model.x.labels;
      copy.series = model.series.map((s) => ({ name: s.name, values: s.values, dashed: false }));
      if (model.target)
        copy.series.push({ name: model.target.name, values: model.target.values, dashed: true });
      break;
    case 'donut':
      copy.categories = model.slices.map((s) => s.name);
      copy.series = [{ name: model.measure, values: model.slices.map((s) => s.value), dashed: false }];
      break;
    case 'histogram':
      copy.categories = model.bins.map((b) => `${b.start}–${b.end}`);
      copy.series = [{ name: model.measure, values: model.bins.map((b) => b.count), dashed: false }];
      break;
    case 'heatmap':
      copy.categories = model.x.labels;
      copy.series = model.rows.map((name, i) => ({ name, values: model.cells[i], dashed: false }));
      break;
    case 'scatter': {
      // Each point gets a row, including repeated x values. Other series have gaps on that row.
      copy.categories = model.series.flatMap((s) => s.points.map(([x]) => String(x)));
      let offset = 0;
      copy.series = model.series.map((s) => {
        const values = Array<number | null>(copy.categories.length).fill(null);
        s.points.forEach(([, y], i) => {
          values[offset + i] = y;
        });
        offset += s.points.length;
        return { name: s.name, values, dashed: false };
      });
      break;
    }
  }
  return copy;
}

function readable(name: string) {
  const text = name.replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}
