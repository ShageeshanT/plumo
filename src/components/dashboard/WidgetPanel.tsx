import { memo, useCallback, useId, useRef, useState, type CSSProperties } from 'react';
import type { Widget, WidgetData, WidgetKind } from '../../types';
import { BarList, Chart, Donut, Legend, chartLegend, variantsFor } from '../../viz';
import { DataTable } from '../DataTable';
import { ListWidget } from './ListWidget';
import { WidgetMenu } from './WidgetMenu';
import { CopyWidget } from './CopyWidget';
import type { ChartImage } from '../../viz/Chart';
import styles from './WidgetPanel.module.css';

/** Chart heights: tall across the page, shorter beside another panel so a row lines up. */
const WIDE_HEIGHT = 290;
const NARROW_HEIGHT = 222;

/** Kinds drawn by the charts module's Chart (with a legend when there are two or more series). */
const CHARTS: readonly WidgetKind[] = [
  'line',
  'area',
  'bar',
  'stacked_bar',
  'histogram',
  'scatter',
  'heatmap',
];

/**
 * One panel on the dashboard grid: title, subtitle, the legend for a chart with two
 * or more series, the "more" menu, and the widget drawn by kind.
 */
export const WidgetPanel = memo(function WidgetPanel({
  widget,
  data,
  span,
}: {
  widget: Widget;
  data?: WidgetData;
  span: number;
}) {
  const titleId = useId();
  const image = useRef<ChartImage | null>(null);
  const onImageReady = useCallback((next: ChartImage | null) => {
    image.current = next;
  }, []);
  // The Line / Area / Columns switch is kept here, and forgotten when the widget's own kind changes.
  const [choice, setChoice] = useState<{ base: WidgetKind; kind: WidgetKind } | null>(null);
  const kind = choice?.base === widget.type ? choice.kind : widget.type;
  const result = data?.result ?? null;
  const variants = result ? variantsFor(widget, result) : [];
  const legend = result && CHARTS.includes(kind) ? chartLegend(widget, result, kind) : [];
  const height = span === 12 ? WIDE_HEIGHT : NARROW_HEIGHT;

  return (
    <section className={styles.panel} aria-labelledby={titleId} style={{ '--span': span } as CSSProperties}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={titleId} className={styles.title}>
            {widget.title}
          </h2>
          {widget.subtitle && <p className={styles.subtitle}>{widget.subtitle}</p>}
        </div>
        {legend.length > 0 && (
          <div className={styles.legend}>
            <Legend entries={legend} />
          </div>
        )}
        <div className={`${styles.actions} no-print`}>
          <CopyWidget widget={widget} data={data} kind={kind} image={() => image.current} />
          <WidgetMenu
            widget={widget}
            data={data}
            variants={variants}
            kind={kind}
            onKind={(next) => setChoice({ base: widget.type, kind: next })}
            full={(fullHeight) => (
              <FullWidget widget={widget} data={data} kind={kind} height={fullHeight}>
                {legend.length > 0 && (
                  <div className={styles.fullLegend}>
                    <Legend entries={legend} />
                  </div>
                )}
              </FullWidget>
            )}
          />
        </div>
      </header>
      <WidgetBody widget={widget} data={data} kind={kind} height={height} onImageReady={onImageReady} />
    </section>
  );
});

function FullWidget({
  widget,
  data,
  kind,
  height,
  children,
}: {
  widget: Widget;
  data?: WidgetData;
  kind: WidgetKind;
  height: number;
  children: React.ReactNode;
}) {
  const image = useRef<ChartImage | null>(null);
  const onImageReady = useCallback((next: ChartImage | null) => {
    image.current = next;
  }, []);
  return (
    <>
      <div className={styles.fullActions}>
        <CopyWidget widget={widget} data={data} kind={kind} image={() => image.current} />
      </div>
      {children}
      <WidgetBody widget={widget} data={data} kind={kind} height={height} full onImageReady={onImageReady} />
    </>
  );
}

/** A widget drawn by its kind, or its query's error in --ink-3. */
function WidgetBody({
  widget,
  data,
  kind,
  height,
  full = false,
  onImageReady,
}: {
  widget: Widget;
  data?: WidgetData;
  kind: WidgetKind;
  height: number;
  full?: boolean;
  onImageReady?: (image: ChartImage | null) => void;
}) {
  const result = data?.result;
  if (!result) {
    return (
      <p className={styles.error}>
        {data?.error ?? 'This query has not run yet. Refresh the dashboard to run it.'}
      </p>
    );
  }
  switch (kind) {
    case 'hbar':
    case 'breakdown':
      return <BarList widget={widget} result={result} />;
    case 'donut':
      return <Donut widget={widget} result={result} onImageReady={onImageReady} />;
    case 'list':
      return <ListWidget widget={widget} result={result} />;
    case 'table':
      return (
        <DataTable
          result={result}
          humanize
          format={{ columns: widget.y, format: widget.format, currency: widget.currency }}
          height={full ? height + 40 : 360}
          surface={full ? 'raised' : 'page'}
          inset={full ? 20 : 16}
          label={widget.title}
          className={full ? styles.bleed : styles.table}
        />
      );
    default:
      return (
        <Chart widget={widget} result={result} kind={kind} height={height} onImageReady={onImageReady} />
      );
  }
}
