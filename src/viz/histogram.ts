// A histogram: bins as columns 2px apart on a numeric x axis labelled at bin edges.
import {
  BOTTOM,
  TOP,
  Y_LABEL_GAP,
  base,
  tickFont,
  tooltip,
  valueAxis,
  yAxisOption,
  type DrawEnv,
} from './common';
import type {
  CustomSeriesOption,
  CustomSeriesRenderItemAPI,
  CustomSeriesRenderItemReturn,
  VizOption,
} from './echarts';
import { textWidth } from './measure';
import type { HistogramModel } from './model';
import { tickFormatter, valueText } from './numbers';
import { tipHtml } from './tooltip';

const STEPS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

/** Formats x values the way the widget asks (a histogram's x is the measured quantity). */
function binFormatter(model: HistogramModel) {
  const edges = [...model.bins.map((b) => b.start), model.bins[model.bins.length - 1].end];
  return tickFormatter(
    edges,
    model.format === 'integer' || model.format === 'decimal' ? 'auto' : model.format,
    model.currency,
  );
}

export function histogramOption(model: HistogramModel, env: DrawEnv): VizOption {
  const p = env.palette;
  const spec = tickFont(p);
  const { bins } = model;
  const plotHeight = Math.max(20, env.height - TOP - BOTTOM);
  const counts = bins.map((b) => b.count ?? 0);
  const axis = valueAxis(0, Math.max(...counts), plotHeight, true, 'auto', null, spec);
  const label = binFormatter(model);

  const edges = [...bins.map((b) => b.start), bins[bins.length - 1].end];
  const edgeLabels = edges.map(label);
  const left = Math.max(
    Math.ceil(axis.labelWidth) + Y_LABEL_GAP + 2,
    Math.ceil(textWidth(edgeLabels[0], spec) / 2) + 2,
  );
  const right = Math.max(8, Math.ceil(textWidth(edgeLabels[edgeLabels.length - 1], spec) / 2) + 2);
  const plotWidth = Math.max(10, env.width - left - right);
  // Label every nth bin edge so labels stay apart.
  const spacing = plotWidth / bins.length;
  const longest = Math.max(...edgeLabels.map((l) => textWidth(l, spec)));
  const every = STEPS.find((n) => n * spacing >= longest + 12) ?? Math.ceil((longest + 12) / spacing);
  const shown = edges.filter((_, i) => i % every === 0);

  const renderBin = (_params: unknown, api: CustomSeriesRenderItemAPI): CustomSeriesRenderItemReturn => {
    const start = Number(api.value(0));
    const end = Number(api.value(1));
    const count = Number(api.value(2));
    const x0 = Math.round(api.coord([start, 0])[0]);
    const x1 = Math.round(api.coord([end, 0])[0]);
    const zeroY = Math.round(api.coord([start, 0])[1]);
    const topY = Math.round(api.coord([start, count])[1]);
    const width = Math.max(1, x1 - x0 - 2);
    const height = zeroY - topY;
    const r = Math.min(4, Math.floor(width / 4), Math.max(0, height));
    // The whole bin's height is the hover target, shaded like a column chart's hover band.
    const band = {
      type: 'rect' as const,
      shape: { x: x0, y: TOP, width: x1 - x0, height: zeroY - TOP },
      style: { fill: 'transparent' },
      emphasis: { style: { fill: p.fill } },
    };
    const fill = p.mark('--series-1');
    const bar = {
      type: 'rect' as const,
      shape: { x: x0 + 1, y: topY, width, height, r: [r, r, 0, 0] },
      style: { fill },
      emphasis: { style: { fill } },
      originY: zeroY,
      enterFrom: { shape: {}, scaleY: 0 },
    };
    return { type: 'group', children: height > 0 ? [band, bar] : [band] };
  };

  const series: CustomSeriesOption = {
    type: 'custom',
    name: model.measure,
    data: bins.map((b) => [b.start, b.end, b.count ?? 0]),
    encode: { x: [0, 1], y: 2 },
    renderItem: renderBin,
    animationDuration: 300,
  };

  const formatter = (params: unknown) => {
    const bin = bins[(params as { dataIndex?: number }).dataIndex ?? -1];
    if (!bin) return '';
    const edge = (v: number) => valueText(v, model.format, model.currency, 'compact');
    return tipHtml(`${edge(bin.start)}–${edge(bin.end)}`, [
      { name: model.measure, value: valueText(bin.count, 'auto', null, 'compact'), color: '--series-1' },
    ]);
  };

  return {
    ...base(env),
    grid: { left, right, top: TOP, bottom: BOTTOM, outerBoundsMode: 'none' },
    xAxis: {
      type: 'value',
      min: edges[0],
      max: edges[edges.length - 1],
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: {
        color: p.ink3,
        fontSize: 11,
        margin: 10,
        customValues: shown,
        formatter: (value: number) => label(value),
      },
    },
    yAxis: yAxisOption(axis, p),
    tooltip: tooltip(env, 'item', formatter, (point) => ({ x: point[0], y: TOP + 8 })),
    series: [series],
  };
}
