// Lines, areas and columns (plain, grouped, stacked) on a category or date x axis.
import {
  BOTTOM,
  LINE_HEIGHT,
  TOP,
  Y_LABEL_GAP,
  axisIndex,
  base,
  categoryAxisOption,
  categoryTicks,
  overhang,
  tickFont,
  tooltip,
  valueAxis,
  yAxisOption,
  type CategoryTicks,
  type DrawEnv,
  type ValueAxis,
} from './common';
import { planDateTicks } from './dates';
import type {
  CustomSeriesOption,
  CustomSeriesRenderItemAPI,
  CustomSeriesRenderItemReturn,
  LineSeriesOption,
  ScatterSeriesOption,
  VizOption,
} from './echarts';
import { font, textWidth, truncate } from './measure';
import type { CartesianModel, SeriesModel } from './model';
import { reachesZero, valueText } from './numbers';
import type { Palette } from './palette';
import { tipHtml, type TipRow } from './tooltip';

const MAX_COLUMN = 24;
const COLUMN_GAP = 2;
const RADIUS = 4;
const END_LABEL_GAP = 12;
const END_LABEL_MIN_DISTANCE = 14;
const MAX_END_LABELS = 4;

const isLine = (m: CartesianModel) => m.kind === 'line' || m.kind === 'area';

/** Running bottoms and tops of each stacked segment; positives stack up, negatives down. */
function stack(series: SeriesModel[], count: number) {
  const up = new Array<number>(count).fill(0);
  const down = new Array<number>(count).fill(0);
  const segments = series.map((s) =>
    s.values.map((v, i) => {
      if (v === null || v === 0) return { base: 0, top: 0 };
      const from = v > 0 ? up[i] : down[i];
      if (v > 0) up[i] += v;
      else down[i] += v;
      return { base: from, top: from + v };
    }),
  );
  // Only the outermost segment in each direction is rounded and has no gap beyond it.
  const outer = series.map(() => new Array<boolean>(count).fill(false));
  for (let i = 0; i < count; i++) {
    let lastUp = -1;
    let lastDown = -1;
    series.forEach((s, k) => {
      if ((s.values[i] ?? 0) > 0) lastUp = k;
      if ((s.values[i] ?? 0) < 0) lastDown = k;
    });
    if (lastUp >= 0) outer[lastUp][i] = true;
    if (lastDown >= 0) outer[lastDown][i] = true;
  }
  return { segments, outer, up, down };
}

function extent(model: CartesianModel, stacked: ReturnType<typeof stack> | null): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  const take = (v: number | null) => {
    if (v === null) return;
    min = Math.min(min, v);
    max = Math.max(max, v);
  };
  if (stacked) {
    stacked.up.forEach(take);
    stacked.down.forEach(take);
  } else model.series.forEach((s) => s.values.forEach(take));
  model.target?.values.forEach(take);
  return [min, max];
}

interface EndLabel {
  series: SeriesModel;
  index: number;
  value: number;
  name: string;
  text: string;
  width: number;
}

const lastPoint = (values: (number | null)[]) => {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
  return -1;
};

/**
 * "Revenue $147.6K" at the right end of each line, for up to four lines. Labels closer
 * than 14px to a more important one (earlier series first, the target last) are dropped;
 * the legend and tooltip still carry them. Names are cut to keep labels within `room`.
 */
function endLabels(
  model: CartesianModel,
  axis: ValueAxis,
  plotHeight: number,
  room: number,
  p: Palette,
): EndLabel[] {
  const lines = model.target ? [...model.series, model.target] : model.series;
  if (lines.length > MAX_END_LABELS) return [];
  const last = model.x.labels.length - 1;
  const { lo, hi } = axis.scale;
  const yOf = (v: number) => TOP + plotHeight * (1 - (v - lo) / (hi - lo));
  const nameFont = font(12, p.font);
  const valueFont = font(12, p.font, 600);
  const kept: { y: number; label: EndLabel }[] = [];
  for (const series of lines) {
    if (lastPoint(series.values) !== last) continue;
    const value = series.values[last]!;
    const y = yOf(value);
    if (kept.some((k) => Math.abs(k.y - y) < END_LABEL_MIN_DISTANCE)) continue;
    const text = valueText(value, model.format, model.currency, 'compact');
    const valueWidth = textWidth(text, valueFont);
    const nameRoom = room - END_LABEL_GAP - valueWidth - 4;
    const name = nameRoom >= 28 ? truncate(series.name, nameRoom, nameFont) : '';
    if (!name && valueWidth > room - END_LABEL_GAP) continue;
    const width = (name ? textWidth(name, nameFont) + 4 : 0) + valueWidth;
    kept.push({ y, label: { series, index: last, value, name, text, width } });
  }
  return kept.map((k) => k.label);
}

interface Layout {
  left: number;
  right: number;
  bottom: number;
  plotWidth: number;
  plotHeight: number;
  axis: ValueAxis;
  ticks: CategoryTicks;
  labels: EndLabel[];
  boundaryGap: boolean;
}

function layout(model: CartesianModel, env: DrawEnv, stacked: ReturnType<typeof stack> | null): Layout {
  const p = env.palette;
  const spec = tickFont(p);
  const count = model.x.labels.length;
  const line = isLine(model);
  const [min, max] = extent(model, stacked);
  const zero = !line || model.kind === 'area' || reachesZero(min, max);
  const boundaryGap = !line || count === 1;
  const room = Math.floor(env.width * 0.38);
  // Lines need room for the end dot; end labels need their own width.
  const rightFor = (labels: EndLabel[]) =>
    labels.length ? END_LABEL_GAP + Math.ceil(Math.max(...labels.map((l) => l.width))) + 6 : line ? 8 : 6;

  let plotHeight = Math.max(20, env.height - TOP - BOTTOM);
  let axis = valueAxis(min, max, plotHeight, zero, model.format, model.currency, spec);
  let labels = line ? endLabels(model, axis, plotHeight, room, p) : [];
  let left = Math.ceil(axis.labelWidth) + Y_LABEL_GAP + 2;
  let right = rightFor(labels);
  let ticks: CategoryTicks = { indices: [], labels: [], lines: 1 };
  // Twice: tick labels at the edges can widen the margins, which narrows the plot.
  for (let pass = 0; pass < 2; pass++) {
    const plotWidth = Math.max(10, env.width - left - right);
    const spacing = boundaryGap ? plotWidth / count : plotWidth / Math.max(1, count - 1);
    const position = (i: number) => (boundaryGap ? (i + 0.5) * spacing : i * spacing);
    ticks = model.x.dates
      ? { ...planDateTicks(model.x.dates, spacing, spec), lines: 1 }
      : categoryTicks(model.x.labels, spacing, spec);
    const reach = overhang(ticks, position, plotWidth, spec);
    left = Math.max(left, Math.ceil(reach.left) + 2);
    right = Math.max(right, Math.ceil(reach.right) + 2);
  }
  // Two-line tick labels take height from the plot.
  const bottom = BOTTOM + (ticks.lines - 1) * LINE_HEIGHT;
  if (bottom !== BOTTOM) {
    plotHeight = Math.max(20, env.height - TOP - bottom);
    axis = valueAxis(min, max, plotHeight, zero, model.format, model.currency, spec);
    labels = line ? endLabels(model, axis, plotHeight, room, p) : [];
    left = Math.max(left, Math.ceil(axis.labelWidth) + Y_LABEL_GAP + 2);
    right = Math.max(right, rightFor(labels));
  }
  return {
    left,
    right,
    bottom,
    plotWidth: Math.max(10, env.width - left - right),
    plotHeight,
    axis,
    ticks,
    labels,
    boundaryGap,
  };
}

function lineSeries(model: CartesianModel, p: Palette): LineSeriesOption[] {
  const draw = (s: SeriesModel, target: boolean): LineSeriesOption => {
    const color = p.mark(s.color);
    return {
      type: 'line',
      name: s.name,
      data: s.values,
      z: target ? 2 : 3,
      smooth: false,
      connectNulls: false,
      showSymbol: false,
      symbol: 'circle',
      symbolSize: 8,
      sampling: s.values.length > 2000 ? 'lttb' : undefined,
      lineStyle: {
        color,
        width: target ? 1.5 : 2,
        type: target ? [4, 4] : 'solid',
        join: 'round',
        cap: 'round',
      },
      itemStyle: { color, borderColor: p.bg, borderWidth: 2 },
      areaStyle: model.kind === 'area' && !target ? { color, opacity: 0.1 } : undefined,
      emphasis: { focus: 'none', scale: false, lineStyle: { width: target ? 1.5 : 2 } },
      animationDuration: 300,
    };
  };
  const lines = model.series.map((s) => draw(s, false));
  if (model.target) lines.push(draw(model.target, true));
  return lines;
}

/** End dots and labels, plus dots for values that have no neighbour to draw a line to. */
function lineMarks(model: CartesianModel, labels: EndLabel[], p: Palette): ScatterSeriesOption {
  const lines = model.target ? [...model.series, model.target] : model.series;
  const data = lines.flatMap((s) => {
    const color = p.mark(s.color);
    const end = lastPoint(s.values);
    const label = labels.find((l) => l.series === s);
    return s.values.flatMap((v, i) => {
      const alone =
        (i === 0 || s.values[i - 1] === null) && (i === s.values.length - 1 || s.values[i + 1] === null);
      if (v === null || (i !== end && !alone)) return [];
      const text =
        label && i === end
          ? `${label.name ? `{n|${escapeRich(label.name)}}` : ''}{v|${escapeRich(label.text)}}`
          : null;
      return [
        {
          value: [i, v],
          symbolSize: i === end ? 8 : 6,
          itemStyle: { color, opacity: 1, borderColor: p.bg, borderWidth: i === end ? 2 : 1 },
          label: text ? { show: true, formatter: text } : { show: false },
        },
      ];
    });
  });
  return {
    type: 'scatter',
    data,
    z: 4,
    silent: true,
    clip: false,
    emphasis: { disabled: true },
    tooltip: { show: false },
    label: {
      position: 'right',
      distance: END_LABEL_GAP - 4,
      rich: {
        n: { color: p.ink2, fontSize: 12, padding: [0, 4, 0, 0] },
        v: { color: p.ink, fontSize: 12, fontWeight: 600 },
      },
    },
    animationDuration: 300,
  };
}

/** ECharts rich text treats {, } and | as markup. */
const escapeRich = (text: string) => text.replace(/[{}|]/g, ' ');

interface ColumnSpec {
  width: number;
  offset: number;
  gap: number;
  color: (i: number) => string;
  outer: (i: number) => boolean;
}

/** One column segment: square at its base, 4px round at the outer end, growing from zero. */
function renderColumn(spec: ColumnSpec) {
  return (_params: unknown, api: CustomSeriesRenderItemAPI): CustomSeriesRenderItemReturn => {
    const i = Number(api.value(0));
    const from = Number(api.value(1));
    const to = Number(api.value(2));
    if (from === to) return null;
    const [cx, yFrom] = api.coord([i, from]);
    const yTo = api.coord([i, to])[1];
    const zeroY = api.coord([i, 0])[1];
    const up = to > from;
    const outer = spec.outer(i);
    let top = Math.round(Math.min(yFrom, yTo));
    let bottom = Math.round(Math.max(yFrom, yTo));
    if (!outer && spec.gap) {
      if (up) top += spec.gap;
      else bottom -= spec.gap;
    }
    const height = bottom - top;
    if (height <= 0) return null;
    const r = outer ? Math.min(RADIUS, spec.width / 2, height) : 0;
    return {
      type: 'rect',
      shape: {
        x: Math.round(cx + spec.offset - spec.width / 2),
        y: top,
        width: spec.width,
        height,
        r: up ? [r, r, 0, 0] : [0, 0, r, r],
      },
      style: { fill: spec.color(i) },
      originY: zeroY,
      enterFrom: { shape: {}, scaleY: 0 },
      // Hovering shades the band behind the column; the column itself does not change.
      emphasisDisabled: true,
    };
  };
}

/** Each column's target as a short dashed rule across it. */
function renderTarget(width: number, color: string) {
  return (_params: unknown, api: CustomSeriesRenderItemAPI): CustomSeriesRenderItemReturn => {
    const [cx, y] = api.coord([Number(api.value(0)), Number(api.value(1))]);
    const half = width / 2 + 4;
    const at = Math.round(y);
    return {
      type: 'line',
      shape: { x1: Math.round(cx - half), y1: at, x2: Math.round(cx + half), y2: at },
      style: { stroke: color, lineWidth: 1.5, lineDash: [3, 2] },
      enterFrom: { shape: {}, style: { opacity: 0 } },
      emphasisDisabled: true,
    };
  };
}

function columnSeries(
  model: CartesianModel,
  lay: Layout,
  stacked: ReturnType<typeof stack> | null,
  p: Palette,
): CustomSeriesOption[] {
  const count = model.x.labels.length;
  const band = lay.plotWidth / count;
  const groups = stacked ? 1 : model.series.length;
  const groupWidth = Math.min(
    band * (groups > 1 ? 0.8 : 0.62),
    groups * MAX_COLUMN + (groups - 1) * COLUMN_GAP,
  );
  const width = Math.max(
    1,
    Math.min(MAX_COLUMN, Math.floor((groupWidth - (groups - 1) * COLUMN_GAP) / groups)),
  );
  const span = groups * width + (groups - 1) * COLUMN_GAP;
  const soft = p.mark('--series-1-soft');

  const series: CustomSeriesOption[] = model.series.map((s, k) => {
    const color = p.mark(s.color);
    const data = s.values.map((v, i) => {
      if (stacked) return [i, stacked.segments[k][i].base, stacked.segments[k][i].top];
      return [i, 0, v ?? 0];
    });
    return {
      type: 'custom',
      name: s.name,
      data,
      encode: { x: 0, y: [1, 2] },
      z: 2,
      renderItem: renderColumn({
        width,
        offset: stacked ? 0 : -span / 2 + width / 2 + k * (width + COLUMN_GAP),
        gap: stacked ? COLUMN_GAP : 0,
        color: (i) => (model.highlight >= 0 && i !== model.highlight ? soft : color),
        outer: (i) => !stacked || stacked.outer[k][i],
      }),
      animationDuration: 300,
    } as CustomSeriesOption;
  });
  if (model.target) {
    series.push({
      type: 'custom',
      name: model.target.name,
      data: model.target.values.map((v, i) => (v === null ? [i, null] : [i, v])),
      encode: { x: 0, y: 1 },
      z: 3,
      renderItem: renderTarget(span, p.mark('--quiet-line')),
      animationDuration: 300,
    } as CustomSeriesOption);
  }
  return series;
}

function tooltipRows(model: CartesianModel, i: number): { rows: TipRow[]; total?: string; note?: string } {
  const fmt = (v: number | null) => valueText(v, model.format, model.currency, 'compact');
  const line = isLine(model);
  const rows: TipRow[] = model.series.map((s) => ({
    name: s.name,
    value: fmt(s.values[i]),
    color: model.highlight >= 0 && i !== model.highlight ? '--series-1-soft' : s.color,
    key: line ? 'line' : 'swatch',
  }));
  const target = model.target?.values[i] ?? null;
  if (model.target)
    rows.push({ name: model.target.name, value: fmt(target), color: '--quiet-line', key: 'dashed' });
  const result: { rows: TipRow[]; total?: string; note?: string } = { rows };
  if (model.kind === 'stacked_bar' && model.series.length > 1) {
    const values = model.series.map((s) => s.values[i]).filter((v): v is number => v !== null);
    result.total = fmt(values.length ? values.reduce((a, b) => a + b, 0) : null);
  }
  const value = model.series.length === 1 ? model.series[0].values[i] : null;
  if (value !== null && target !== null && model.target) {
    const gap = value - target;
    result.note = `${fmt(Math.abs(gap))} ${gap >= 0 ? 'over' : 'under'} ${model.target.name.toLowerCase()}`;
  }
  return result;
}

export function cartesianOption(model: CartesianModel, env: DrawEnv): VizOption {
  const p = env.palette;
  const stacked = model.kind === 'stacked_bar' ? stack(model.series, model.x.labels.length) : null;
  const lay = layout(model, env, stacked);
  const line = isLine(model);
  const { lo, hi } = lay.axis.scale;
  const yOf = (v: number) => TOP + lay.plotHeight * (1 - (v - lo) / (hi - lo));

  const formatter = (params: unknown) => {
    const i = axisIndex(params);
    if (i < 0) return '';
    const { rows, total, note } = tooltipRows(model, i);
    return tipHtml(model.x.titles[i], rows, { total, note });
  };
  // Beside the hovered position: level with the highest point on a line, near the top for columns.
  const anchor = (point: number[], params: unknown) => {
    const i = axisIndex(params);
    const chart = env.chart();
    const x = chart && i >= 0 ? (chart.convertToPixel({ xAxisIndex: 0 }, String(i)) as number) : point[0];
    if (!line || i < 0) return { x, y: TOP + 8 };
    const values = [...model.series, ...(model.target ? [model.target] : [])]
      .map((s) => s.values[i])
      .filter((v): v is number => v !== null);
    return { x, y: values.length ? yOf(Math.max(...values)) + 4 : TOP + 8 };
  };

  return {
    ...base(env),
    grid: { left: lay.left, right: lay.right, top: TOP, bottom: lay.bottom, outerBoundsMode: 'none' },
    xAxis: categoryAxisOption(model.x.labels.length, lay.ticks, lay.boundaryGap, p),
    yAxis: yAxisOption(lay.axis, p),
    tooltip: tooltip(
      env,
      'axis',
      formatter,
      anchor,
      line
        ? {
            type: 'line',
            z: 1,
            animation: false,
            lineStyle: { color: p.axis, width: 1, type: 'solid' },
            label: { show: false },
          }
        : { type: 'shadow', z: 1, animation: false, shadowStyle: { color: p.fill }, label: { show: false } },
    ),
    series: line
      ? [...lineSeries(model, p), lineMarks(model, lay.labels, p)]
      : columnSeries(model, lay, stacked, p),
  };
}
