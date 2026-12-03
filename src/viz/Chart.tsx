import { useEffect, useMemo, useRef, useState } from 'react';
import type { QueryResult, Widget, WidgetKind } from '../types';
import { useTheme } from '../ui/theme';
import { BarList } from './BarList';
import styles from './Chart.module.css';
import { init, type EChartsType } from './echarts';
import { EmptyChart } from './Empty';
import { useFontsReady } from './fonts';
import { describe } from './meta';
import { chartModel, type ChartModel, type DonutModel, type EmptyModel, type HeatmapModel } from './model';
import { valueText } from './numbers';
import { chartOption } from './option';
import { SEQ_TOKENS, colorKey, readPalette, readLightPalette } from './palette';
import './viz.css';

export interface ChartProps {
  widget: Widget;
  result: QueryResult;
  /** Draw as this kind instead of widget.type (the panel's local Line / Area / Columns switch). */
  kind?: WidgetKind;
  /** Height of the drawing in pixels, not counting the 8px padding above and below. */
  height?: number;
  onImageReady?: (image: ChartImage | null) => void;
}

export type ChartImage = () => Promise<string>;

/**
 * A widget drawn as a chart: line, area, bar, stacked_bar, histogram, scatter, heatmap,
 * or a donut's ring. hbar and breakdown widgets are drawn as a BarList. When the data
 * cannot be drawn, a quiet line says why.
 */
export function Chart({ widget, result, kind = widget.type, height = 240, onImageReady }: ChartProps) {
  if (kind === 'hbar' || kind === 'breakdown') return <BarList widget={widget} result={result} />;
  const model = chartModel(widget, result, kind);
  if (model.type === 'empty') return <EmptyChart reason={model.reason} />;
  return (
    <div className={styles.chart}>
      <ChartCanvas model={model} height={height} drawKey={kind} onImageReady={onImageReady} />
    </div>
  );
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The ECharts drawing itself. It draws in once when it first appears and when `drawKey`
 * changes; resizing, theme changes and new data redraw without motion.
 */
export function ChartCanvas({
  model,
  height,
  drawKey,
  onImageReady,
}: {
  model: Exclude<ChartModel, EmptyModel>;
  height: number;
  drawKey: string;
  onImageReady?: (image: ChartImage | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const drawnKey = useRef<string | null>(null);
  const drawnSize = useRef('');
  const [width, setWidth] = useState(0);
  const { resolved } = useTheme();
  // Tokens are re-read whenever the resolved theme changes.
  const palette = useMemo(() => readPalette(), [resolved]);
  const fontsReady = useFontsReady(palette.font);

  useEffect(() => {
    const element = host.current!;
    const instance = init(element, null, { renderer: 'svg' });
    chart.current = instance;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
      drawnKey.current = null;
      drawnSize.current = '';
    };
  }, []);

  useEffect(() => {
    const instance = chart.current;
    if (!instance || width <= 0 || !fontsReady) return;
    const animate = drawnKey.current !== drawKey && !reducedMotion();
    drawnKey.current = drawKey;
    const size = `${width}x${height}`;
    if (drawnSize.current !== size) {
      instance.resize({ width, height, animation: { duration: 0 } });
      drawnSize.current = size;
    }
    const option = chartOption(model, { width, height, palette, animate, chart: () => chart.current });
    instance.setOption(option, { notMerge: true });
  }, [model, palette, width, height, fontsReady, drawKey]);

  useEffect(() => {
    if (!onImageReady || width <= 0 || !fontsReady) return;
    onImageReady(async () => {
      await document.fonts.ready;
      // The visible chart uses SVG. A canvas instance gives ECharts' native 2x PNG export.
      const canvas = init(document.createElement('div'), null, { renderer: 'canvas', width, height });
      try {
        canvas.setOption(
          chartOption(model, {
            width,
            height,
            palette: readLightPalette(),
            animate: false,
            chart: () => canvas,
          }),
        );
        return canvas.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
      } finally {
        canvas.dispose();
      }
    });
    return () => onImageReady(null);
  }, [model, width, height, fontsReady, onImageReady]);

  return (
    <div className={styles.canvas} role="img" aria-label={describe(model)}>
      <div ref={host} className={`${styles.host} plumo-chart-host`} style={{ height }} />
      {model.type === 'donut' && <DonutTotal model={model} height={height} />}
      {model.type === 'heatmap' && <Ramp model={model} />}
    </div>
  );
}

function DonutTotal({ model, height }: { model: DonutModel; height: number }) {
  return (
    <div className={styles.center}>
      <span className={height >= 132 ? styles.total : styles.totalSmall}>
        {valueText(model.total, model.format, model.currency, 'compact')}
      </span>
      <span className={styles.totalLabel}>Total</span>
    </div>
  );
}

/** The heatmap's key: lowest value, the six steps, highest value. */
function Ramp({ model }: { model: HeatmapModel }) {
  const fmt = (v: number) => valueText(v, model.format, model.currency, 'compact');
  return (
    <div className={styles.ramp}>
      <span>{fmt(model.min)}</span>
      {SEQ_TOKENS.map((name) => (
        <i key={name} data-c={colorKey(name)} />
      ))}
      <span>{fmt(model.max)}</span>
    </div>
  );
}
