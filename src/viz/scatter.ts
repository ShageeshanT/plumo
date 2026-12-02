// A scatter plot: 8px dots ringed in the background colour, on two numeric axes.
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
import type { ScatterSeriesOption, VizOption } from './echarts';
import { textWidth } from './measure';
import type { ScatterModel } from './model';
import { niceScale, reachesZero, tickFormatter, valueText } from './numbers';
import { tipHtml } from './tooltip';

export function scatterOption(model: ScatterModel, env: DrawEnv): VizOption {
  const p = env.palette;
  const spec = tickFont(p);
  const points = model.series.flatMap((s) => s.points);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [xMin, xMax] = [Math.min(...xs), Math.max(...xs)];
  const [yMin, yMax] = [Math.min(...ys), Math.max(...ys)];
  const plotHeight = Math.max(20, env.height - TOP - BOTTOM);
  const yAxis = valueAxis(
    yMin,
    yMax,
    plotHeight,
    reachesZero(yMin, yMax),
    model.format,
    model.currency,
    spec,
  );

  // The x axis gets about one tick per 80px; its labels decide the side margins.
  let left = Math.ceil(yAxis.labelWidth) + Y_LABEL_GAP + 2;
  let right = 12;
  const roughWidth = Math.max(40, env.width - left - right);
  const xScale = niceScale(
    xMin,
    xMax,
    Math.max(2, Math.min(8, Math.floor(roughWidth / 80))),
    reachesZero(xMin, xMax),
  );
  const xLabel = tickFormatter(xScale.ticks, 'auto', null);
  const xLabels = xScale.ticks.map(xLabel);
  left = Math.max(left, Math.ceil(textWidth(xLabels[0], spec) / 2) + 2);
  right = Math.max(right, Math.ceil(textWidth(xLabels[xLabels.length - 1], spec) / 2) + 2);

  const fmtX = (v: number) => valueText(v, 'auto', null, 'compact');
  const fmtY = (v: number) => valueText(v, model.format, model.currency, 'compact');
  const several = model.series.length > 1;
  const series: ScatterSeriesOption[] = model.series.map((s) => ({
    type: 'scatter',
    name: s.name,
    data: s.points,
    symbol: 'circle',
    symbolSize: 10,
    itemStyle: { color: p.mark(s.color), opacity: 1, borderColor: p.bg, borderWidth: 2 },
    emphasis: { scale: false, itemStyle: { borderColor: p.ink, borderWidth: 2 } },
    large: s.points.length > 3000,
    animationDuration: 300,
  }));

  const formatter = (params: unknown) => {
    const { seriesIndex, value } = params as { seriesIndex: number; value: [number, number] };
    const s = model.series[seriesIndex];
    if (!s || !value) return '';
    return tipHtml(several ? s.name : null, [
      {
        name: model.xName,
        value: fmtX(value[0]),
        ...(several ? {} : { color: s.color, key: 'dot' as const }),
      },
      { name: model.measure, value: fmtY(value[1]) },
    ]);
  };

  return {
    ...base(env),
    grid: { left, right, top: TOP, bottom: BOTTOM, outerBoundsMode: 'none' },
    xAxis: {
      type: 'value',
      min: xScale.lo,
      max: xScale.hi,
      interval: xScale.step,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { show: false },
      axisLabel: {
        color: p.ink3,
        fontSize: 11,
        margin: 10,
        formatter: (value: number) => xLabel(value),
      },
    },
    yAxis: yAxisOption(yAxis, p),
    tooltip: tooltip(env, 'item', formatter, (point) => ({ x: point[0], y: point[1] - 12 })),
    series,
  };
}
