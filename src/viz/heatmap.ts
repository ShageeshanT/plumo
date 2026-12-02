// A heatmap: x across, series down, each cell one of six --seq-* steps with 2px gaps.
import {
  BOTTOM,
  base,
  categoryAxisOption,
  categoryTicks,
  overhang,
  tickFont,
  tooltip,
  type CategoryTicks,
  type DrawEnv,
} from './common';
import { planDateTicks } from './dates';
import type { VizOption } from './echarts';
import { textWidth, truncate } from './measure';
import type { HeatmapModel } from './model';
import { valueText } from './numbers';
import { SEQ_TOKENS, type VizColor } from './palette';
import { tipHtml } from './tooltip';

const TOP = 4;
const ROW_LABEL_GAP = 10;
const CELL_GAP = 2;

/** The ramp step for a value: six equal steps between the smallest and largest value. */
function stepColor(value: number | null, min: number, max: number): VizColor {
  if (value === null) return '--seq-empty';
  if (max === min) return SEQ_TOKENS[3];
  return SEQ_TOKENS[Math.min(5, Math.floor(((value - min) / (max - min)) * 6))];
}

export function heatmapOption(model: HeatmapModel, env: DrawEnv): VizOption {
  const p = env.palette;
  const spec = tickFont(p);
  const columns = model.x.labels.length;
  const rows = model.rows.length;
  const plotHeight = Math.max(20, env.height - TOP - BOTTOM);
  const rowHeight = plotHeight / rows;

  // Row names on the left, cut to at most a third of the width; every nth when rows are thin.
  const room = Math.min(160, Math.floor(env.width / 3));
  const rowEvery = Math.max(1, Math.ceil(14 / rowHeight));
  const rowLabels = model.rows.map((name, i) => (i % rowEvery === 0 ? truncate(name, room, spec) : ''));
  let left = Math.ceil(Math.max(...rowLabels.map((l) => textWidth(l, spec)))) + ROW_LABEL_GAP + 2;
  let right = 4;
  let ticks: CategoryTicks = { indices: [], labels: [], lines: 1 };
  for (let pass = 0; pass < 2; pass++) {
    const plotWidth = Math.max(10, env.width - left - right);
    const spacing = plotWidth / columns;
    // Column labels stay on one line: the rows are sized before the labels are known.
    ticks = model.x.dates
      ? { ...planDateTicks(model.x.dates, spacing, spec), lines: 1 }
      : categoryTicks(model.x.labels, spacing, spec, false);
    const reach = overhang(ticks, (i) => (i + 0.5) * spacing, plotWidth, spec);
    left = Math.max(left, Math.ceil(reach.left) + 2);
    right = Math.max(right, Math.ceil(reach.right) + 2);
  }
  const plotWidth = Math.max(10, env.width - left - right);
  const cell = [Math.max(1, plotWidth / columns - CELL_GAP), Math.max(1, rowHeight - CELL_GAP)];

  // Empty cells are drawn too, in --seq-empty, so the grid stays whole.
  const data = model.cells.flatMap((values, r) =>
    values.map((value, x) => ({
      value: [x, r],
      itemStyle: { color: p.mark(stepColor(value, model.min, model.max)), opacity: 1 },
    })),
  );

  const fmt = (v: number | null) => valueText(v, model.format, model.currency, 'compact');
  const formatter = (params: unknown) => {
    const [x, r] = ((params as { value?: unknown[] }).value ?? []) as number[];
    if (model.cells[r] === undefined) return '';
    const value = model.cells[r][x];
    return tipHtml(model.x.titles[x], [
      { name: model.rows[r], value: fmt(value), color: stepColor(value, model.min, model.max) },
    ]);
  };

  return {
    ...base(env),
    grid: { left, right, top: TOP, bottom: BOTTOM, outerBoundsMode: 'none' },
    xAxis: categoryAxisOption(columns, ticks, true, p),
    yAxis: {
      type: 'category',
      inverse: true,
      data: model.rows.map((_, i) => String(i)),
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: {
        color: p.ink3,
        fontSize: 11,
        margin: ROW_LABEL_GAP,
        interval: (index: number) => index % rowEvery === 0,
        formatter: (_value: string, index: number) => rowLabels[index] ?? '',
      },
    },
    tooltip: tooltip(env, 'item', formatter, (point) => ({ x: point[0], y: point[1] - 12 })),
    series: [
      {
        type: 'scatter',
        data,
        symbol: 'rect',
        symbolSize: cell,
        emphasis: { scale: false, itemStyle: { borderColor: p.ink, borderWidth: 1 } },
        animationDuration: 300,
      },
    ],
  };
}
