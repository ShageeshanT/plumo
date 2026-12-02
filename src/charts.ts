// Chart presentation adapted from Berry views/dashboard/Default/chart-data (MIT).
// Data pivoting and emphasis retain Plumo's original chart behavior.
import type { ApexOptions, ApexAxisChartSeries, ApexNonAxisChartSeries } from 'apexcharts';
import growthOptions from './berry/chart-data/total-growth-bar-chart';
import orderOptions from './berry/chart-data/total-order-line-chart';
import areaOptions from './berry/chart-data/bajaj-area-chart';
import { prepare, highlightIndex, slices } from './chart-data';
import { categoryLabels, formatValue } from './format';
import { reducedMotion } from './motion';
import type { ChartTheme } from './themes';
import type { QueryResult, Widget } from './types';
export { prepare, highlightIndex, slices } from './chart-data';

export interface ChartConfig {
  type: 'bar' | 'line' | 'area' | 'donut' | 'scatter';
  options: ApexOptions;
  series: ApexNonAxisChartSeries | ApexAxisChartSeries;
}

export function sparklineOption(values: (number | null)[], color: string, area = false): ChartConfig {
  const source = area ? areaOptions : orderOptions;
  return {
    type: area ? 'area' : 'line',
    series: [{ name: 'Value', data: values }],
    options: {
      ...source,
      chart: {
        ...source.chart,
        animations: { enabled: !reducedMotion() },
        toolbar: { show: false },
        zoom: { enabled: false },
      },
      colors: [color],
      yaxis: { labels: { show: false } },
      tooltip: { ...source.tooltip, y: { title: { formatter: () => '' } } },
      fill: area
        ? {
            type: 'gradient',
            gradient: {
              colorStops: [
                [
                  { offset: 0, color, opacity: 0.4 },
                  { offset: 100, color, opacity: 0.1 },
                ],
              ],
            },
          }
        : { type: 'solid', opacity: 1 },
    } as ApexOptions,
  };
}

export function chartOption(widget: Widget, result: QueryResult, t: ChartTheme): ChartConfig {
  const fmt = (v: number) => formatValue(v, widget.format, widget.currency, 'compact');
  const options: ApexOptions = {
    ...growthOptions,
    chart: {
      ...growthOptions.chart,
      background: 'transparent',
      fontFamily: t.font,
      foreColor: t.ink2,
      toolbar: { show: false },
      animations: {
        enabled: !reducedMotion(),
        speed: 800,
        animateGradually: { enabled: true, delay: 150 },
        dynamicAnimation: { enabled: true, speed: 350 },
      },
      zoom: { enabled: false },
    },
    theme: { mode: t.dark ? 'dark' : 'light' },
    colors: t.series,
    grid: { borderColor: t.grid },
    dataLabels: { enabled: false },
    noData: { text: 'No chart data returned', style: { color: t.ink2, fontFamily: t.font } },
    legend: { ...growthOptions.legend, labels: { colors: t.ink2 }, fontFamily: t.font },
    tooltip: {
      theme: t.dark ? 'dark' : 'light',
      y: { formatter: (v) => formatValue(v, widget.format, widget.currency) },
    },
  } as ApexOptions;
  if (widget.type === 'donut') {
    const items = slices(widget, result);
    return {
      type: 'donut',
      series: items.map((d) => d.value),
      options: {
        ...options,
        labels: items.map((d) => d.name),
        colors: items.map((d, i) => (d.other ? t.muted : t.series[i])),
        stroke: { width: 2, colors: [t.card] },
        plotOptions: {
          pie: {
            donut: {
              size: '70%',
              labels: {
                show: true,
                name: { show: true },
                value: { formatter: (v) => fmt(Number(v)) },
                total: {
                  show: true,
                  showAlways: true,
                  label: 'Total',
                  color: t.ink2,
                  formatter: () => fmt(items.reduce((sum, d) => sum + d.value, 0)),
                },
              },
            },
          },
        },
      },
    };
  }
  const { categories, series, target } = prepare(widget, result);
  const labels = categoryLabels(categories);
  const horizontal = widget.type === 'hbar';
  const line = widget.type === 'line' || widget.type === 'area';
  const scatter = widget.type === 'scatter';
  const stacked = widget.type === 'stacked_bar';
  const single = series.length === 1;
  const hi = single && !scatter ? highlightIndex(series[0].values, widget.highlight) : -1;
  const chartSeries: ApexAxisChartSeries = series.map((s, i) => ({
    name: s.name,
    color: s.other ? t.muted : single ? t.mark : t.series[i],
    data: s.values.map((y, j) => {
      if (scatter) return { x: typeof categories[j] === 'number' ? (categories[j] as number) : j, y };
      return {
        x: labels[j],
        y,
        ...(!line && single && hi >= 0 ? { fillColor: j === hi ? t.accent : t.muted2 } : {}),
        ...(!line && !stacked && target?.[j] != null
          ? {
              goals: [
                {
                  name: 'Target',
                  value: target[j]!,
                  strokeColor: t.ink,
                  strokeWidth: horizontal ? 3 : 24,
                  strokeHeight: horizontal ? 14 : 0,
                },
              ],
            }
          : {}),
      };
    }),
  }));
  if (line && target)
    chartSeries.push({ name: 'Target', data: target.map((y, i) => ({ x: labels[i], y })), color: t.ink2 });
  const emphasized = hi >= 0 && series[0].values[hi] != null;
  return {
    type: scatter ? 'scatter' : line ? (widget.type as 'line' | 'area') : 'bar',
    series: chartSeries,
    options: {
      ...options,
      chart: { ...options.chart, stacked },
      plotOptions: {
        bar: {
          ...growthOptions.plotOptions.bar,
          horizontal,
          borderRadius: 4,
          borderRadiusApplication: 'end',
          distributed: false,
        },
      },
      stroke: {
        curve: 'smooth',
        width: line ? chartSeries.map((s) => (s.name === 'Target' ? 1.5 : 3)) : 0,
        dashArray: chartSeries.map((s) => (s.name === 'Target' ? 5 : 0)),
      },
      fill:
        widget.type === 'area'
          ? { type: 'gradient', gradient: { opacityFrom: 0.45, opacityTo: 0.05 } }
          : { type: 'solid', opacity: 1 },
      xaxis: {
        type: scatter ? 'numeric' : 'category',
        labels: {
          style: { colors: t.ink },
          ...(horizontal ? { formatter: (v: string) => fmt(Number(v)) } : {}),
        },
        axisBorder: { show: false },
        axisTicks: { show: false },
      },
      yaxis: { labels: { style: { colors: [t.ink] }, ...(horizontal ? {} : { formatter: fmt }) } },
      markers: {
        size: scatter ? 5 : 0,
        discrete:
          emphasized && line
            ? [{ seriesIndex: 0, dataPointIndex: hi, fillColor: t.accent, strokeColor: t.card, size: 6 }]
            : [],
      },
      annotations: emphasized
        ? horizontal
          ? {
              xaxis: [
                {
                  x: series[0].values[hi]!,
                  borderColor: t.accent,
                  label: { text: fmt(series[0].values[hi]!), style: { background: t.accent, color: '#fff' } },
                },
              ],
            }
          : {
              points: [
                {
                  x: labels[hi],
                  y: series[0].values[hi]!,
                  marker: { size: line ? 5 : 0, fillColor: t.accent, strokeColor: t.card },
                  label: {
                    text: fmt(series[0].values[hi]!),
                    borderColor: t.accent,
                    style: { background: t.accent, color: '#fff' },
                  },
                },
              ],
            }
        : {},
      legend: { ...options.legend, show: series.length > 1 || (line && !!target) },
    },
  };
}
