// Pieces every chart option shares: motion, type, axes and the tooltip.
import type { EChartsType, TooltipComponentOption, VizOption } from './echarts';
import { font, textWidth, truncate, widest } from './measure';
import { niceScale, tickFormatter, type Scale } from './numbers';
import type { Palette } from './palette';
import type { ValueFormat } from '../types';

export interface DrawEnv {
  width: number;
  height: number;
  palette: Palette;
  animate: boolean;
  /** The live chart, for placing the tooltip. */
  chart: () => EChartsType | null;
}

/** Plot margins; the left one grows to fit the y tick labels. */
export const TOP = 12;
export const BOTTOM = 28;
/** Space between y tick labels and the plot. */
export const Y_LABEL_GAP = 10;
const X_LABEL_MARGIN = 10;
const MIN_LABEL_GAP = 12;

export const tickFont = (p: Palette) => font(11, p.font);

export function base(env: DrawEnv): VizOption {
  return {
    animation: env.animate,
    animationDuration: 300,
    animationEasing: 'cubicOut',
    animationDurationUpdate: 0,
    textStyle: { fontFamily: env.palette.font, fontSize: 11, color: env.palette.ink3 },
  };
}

type Anchor = (point: number[], params: unknown) => { x: number; y: number };

/**
 * A tooltip in the sample's style. ECharts only positions an empty shell (appended to
 * <body> so no panel clips it); the visible box is the .plumo-tip markup inside.
 * It sits beside the anchor, flips to the other side near the window's edge, and
 * stays inside the window.
 */
export function tooltip(
  env: DrawEnv,
  trigger: 'axis' | 'item',
  formatter: (params: unknown) => string,
  anchor: Anchor,
  axisPointer?: TooltipComponentOption['axisPointer'],
): TooltipComponentOption {
  return {
    trigger,
    appendTo: 'body',
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    padding: 0,
    shadowBlur: 0,
    extraCssText: 'box-shadow: none;',
    transitionDuration: 0,
    showDelay: 0,
    hideDelay: 60,
    confine: false,
    formatter: formatter as TooltipComponentOption['formatter'],
    axisPointer: axisPointer ?? { type: 'none' },
    position: (point, params, _dom, _rect, size) => {
      const box = env.chart()?.getDom().getBoundingClientRect() ?? { left: 0, top: 0 };
      const [w, h] = size.contentSize;
      const a = anchor(point, params);
      let x = a.x + 16;
      if (box.left + x + w > window.innerWidth - 8) x = a.x - 16 - w;
      x = Math.max(8 - box.left, x);
      const y = Math.max(8 - box.top, Math.min(a.y, window.innerHeight - 8 - box.top - h));
      return [x, y];
    },
  };
}

/** Category index of an axis tooltip's params (category data are the indices). */
export function axisIndex(params: unknown): number {
  const first = (Array.isArray(params) ? params[0] : params) as
    { axisValue?: string | number; dataIndex?: number } | undefined;
  const value = Number(first?.axisValue ?? first?.dataIndex);
  return Number.isFinite(value) ? value : -1;
}

export interface ValueAxis {
  scale: Scale;
  labels: string[];
  labelWidth: number;
}

export function valueAxis(
  min: number,
  max: number,
  plotHeight: number,
  zero: boolean,
  format: ValueFormat,
  currency: string | null,
  spec: string,
): ValueAxis {
  const count = Math.max(2, Math.min(6, Math.round(plotHeight / 50)));
  const scale = niceScale(min, max, count, zero);
  const label = tickFormatter(scale.ticks, format, currency);
  const labels = scale.ticks.map(label);
  return { scale, labels, labelWidth: widest(labels, spec) };
}

/** The y axis: no line or ticks, 1px gridlines, the baseline (zero, else the bottom) in --axis. */
export function yAxisOption(axis: ValueAxis, p: Palette) {
  const { ticks, lo, hi, step } = axis.scale;
  const zeroAt = ticks.indexOf(0);
  const baseline = zeroAt >= 0 ? zeroAt : 0;
  return {
    type: 'value' as const,
    min: lo,
    max: hi,
    interval: step,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: {
      color: p.ink3,
      fontSize: 11,
      margin: Y_LABEL_GAP,
      formatter: (value: number) =>
        axis.labels[ticks.findIndex((t) => Math.abs(t - value) <= step * 1e-6)] ?? '',
    },
    splitLine: {
      show: true,
      lineStyle: {
        width: 1,
        type: 'solid' as const,
        color: ticks.map((_, i) => (i === baseline ? p.axis : p.grid)),
      },
    },
  };
}

export interface CategoryTicks {
  indices: number[];
  /** One label per index; a label may run to two lines. */
  labels: string[];
  lines: number;
}

/** Extra bottom margin for tick labels that take two lines. */
export const LINE_HEIGHT = 14;

/** Up to two lines within `room` pixels, broken between words; the rest is cut with an ellipsis. */
function wrap(text: string, room: number, spec: string): string {
  if (textWidth(text, spec) <= room) return text;
  const words = text.split(/\s+/);
  let first = '';
  let used = 0;
  while (used < words.length && textWidth(first ? `${first} ${words[used]}` : words[used], spec) <= room) {
    first = first ? `${first} ${words[used]}` : words[used];
    used++;
  }
  if (!first) return truncate(text, room, spec);
  return `${first}\n${truncate(words.slice(used).join(' '), room, spec)}`;
}

/**
 * Which category labels to show so they keep a gap between them. All of them when they
 * fit; otherwise every nth. A few long labels (24 categories or fewer) wrap onto two
 * lines; many are cut to one line with an ellipsis.
 */
export function categoryTicks(
  labels: string[],
  spacing: number,
  spec: string,
  canWrap = true,
): CategoryTicks {
  const widths = labels.map((l) => textWidth(l, spec));
  const all = labels.map((_, i) => i);
  if (widths.every((w, i) => i === 0 || (widths[i - 1] + w) / 2 + MIN_LABEL_GAP <= spacing))
    return { indices: all, labels, lines: 1 };
  const longest = Math.max(...widths);
  const few = canWrap && labels.length <= 24;
  const wanted = Math.min(longest, few ? 40 : 100);
  const every = Math.max(1, Math.ceil((wanted + MIN_LABEL_GAP) / spacing));
  const room = every * spacing - MIN_LABEL_GAP;
  const indices = all.filter((i) => i % every === 0);
  const shown = indices.map((i) => (few ? wrap(labels[i], room, spec) : truncate(labels[i], room, spec)));
  return { indices, labels: shown, lines: shown.some((l) => l.includes('\n')) ? 2 : 1 };
}

export function categoryAxisOption(count: number, ticks: CategoryTicks, boundaryGap: boolean, p: Palette) {
  const shown = new Map(ticks.indices.map((index, n) => [index, ticks.labels[n]]));
  return {
    type: 'category' as const,
    data: Array.from({ length: count }, (_, i) => String(i)),
    boundaryGap,
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { show: false },
    axisLabel: {
      color: p.ink3,
      fontSize: 11,
      lineHeight: LINE_HEIGHT,
      margin: X_LABEL_MARGIN,
      interval: (index: number) => shown.has(index),
      formatter: (_value: string, index: number) => shown.get(index) ?? '',
    },
  };
}

/** How far the first and last tick labels reach past the plot's edges. */
export function overhang(
  ticks: CategoryTicks,
  position: (index: number) => number,
  plotWidth: number,
  spec: string,
): { left: number; right: number } {
  if (!ticks.indices.length) return { left: 0, right: 0 };
  const last = ticks.indices.length - 1;
  const width = (label: string) => Math.max(...label.split('\n').map((line) => textWidth(line, spec)));
  return {
    left: width(ticks.labels[0]) / 2 - position(ticks.indices[0]),
    right: width(ticks.labels[last]) / 2 - (plotWidth - position(ticks.indices[last])),
  };
}
