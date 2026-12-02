// The donut's ring: thin, 2px gaps in the background colour, starting at twelve o'clock.
import { base, tooltip, type DrawEnv } from './common';
import type { VizOption } from './echarts';
import type { DonutModel } from './model';
import { valueText } from './numbers';
import { tipHtml } from './tooltip';

const RING_WIDTH = 12;

export const shareText = (share: number) =>
  `${(share * 100).toFixed(share < 0.001 ? 2 : 1)}%`;

export function donutOption(model: DonutModel, env: DrawEnv): VizOption {
  const p = env.palette;
  const outer = Math.max(8, Math.floor(Math.min(env.width, env.height) / 2) - 3);
  const formatter = (params: unknown) => {
    const slice = model.slices[(params as { dataIndex?: number }).dataIndex ?? -1];
    if (!slice) return '';
    return tipHtml(slice.name, [
      { name: model.measure, value: valueText(slice.value, model.format, model.currency, 'compact'), color: slice.color },
      { name: 'Share', value: shareText(slice.share) },
    ]);
  };
  return {
    ...base(env),
    tooltip: tooltip(env, 'item', formatter, (point) => ({ x: point[0], y: point[1] - 12 })),
    series: [
      {
        type: 'pie',
        radius: [Math.max(0, outer - RING_WIDTH), outer],
        center: ['50%', '50%'],
        startAngle: 90,
        clockwise: true,
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        data: model.slices.map((s) => ({ name: s.name, value: s.value, itemStyle: { color: p.mark(s.color) } })),
        itemStyle: { borderColor: p.bg, borderWidth: 2 },
        emphasis: { scale: true, scaleSize: 3 },
        animationType: 'expansion',
        animationDuration: 300,
      },
    ],
  };
}
