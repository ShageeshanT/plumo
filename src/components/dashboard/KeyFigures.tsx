import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { formatShort, formatValue, signedChange } from '../../format';
import type { QueryResult, Widget, WidgetData } from '../../types';
import { Tooltip } from '../../ui';
import { Meter, Sparkline } from '../../viz';
import { WidgetMenu } from './WidgetMenu';
import { CopyWidget } from './CopyWidget';
import { columnIndex, numberOf } from './widget';
import styles from './KeyFigures.module.css';

/** Room the sparkline or meter needs beside the figure: 84px and the 10px gap. */
const TREND_ROOM = 94;

/** Strips of at most five cells; six or more split into even strips of up to four. */
function strips(widgets: Widget[]): Widget[][] {
  if (widgets.length <= 5) return [widgets];
  const count = Math.ceil(widgets.length / 4);
  const size = Math.ceil(widgets.length / count);
  const rows: Widget[][] = [];
  for (let i = 0; i < widgets.length; i += size) rows.push(widgets.slice(i, i + size));
  return rows;
}

/** The key figures strip: every kpi widget, in order, divided by hairlines. */
export function KeyFigures({
  widgets,
  data,
}: {
  widgets: Widget[];
  data: (id: string) => WidgetData | undefined;
}) {
  if (!widgets.length) return null;
  return (
    <div className={styles.figures}>
      {strips(widgets).map((row) => (
        <section
          key={row[0].id}
          className={styles.strip}
          aria-label="Key figures"
          data-cols={row.length}
          style={{ '--cols': row.length } as CSSProperties}
        >
          <div className={styles.grid}>
            {row.map((widget) => (
              <Figure key={widget.id} widget={widget} data={data(widget.id)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

interface Reading {
  value: ReactNode;
  /** Numbers set in figures; text (a top region) may wrap. */
  numeric: boolean;
  trend: (number | null)[] | null;
  meter: { value: number; max: number; label: string } | null;
  line: ReactNode;
}

/** What a kpi's result says: the figure, its trend or meter, and the line under it. */
function read(widget: Widget, result: QueryResult, trendResult: QueryResult | null): Reading {
  const row = result.rows[0] ?? [];
  let at = columnIndex(result, widget.y[0]);
  if (at < 0) at = 0;
  const raw = row[at];
  const value = numberOf(raw);
  const numeric = typeof raw === 'number' || (value !== null && result.types[at] === 'number');
  const previous = numberOf(row[columnIndex(result, widget.compare)]);
  const target = numberOf(row[columnIndex(result, widget.target)]);
  const subtitle = widget.subtitle?.trim() || null;

  let figure: string;
  if (numeric && value !== null) figure = formatValue(value, widget.format, widget.currency, 'big');
  else if (result.types[at] === 'date' && typeof raw === 'string') figure = longDate(raw);
  else figure = formatValue(raw);

  const trend =
    trendResult && trendResult.columns.length >= 2 && trendResult.rows.length >= 2
      ? trendResult.rows.map((r) => numberOf(r[1]))
      : null;

  const meter =
    numeric && value !== null && target !== null && target > 0
      ? {
          value,
          max: target,
          label: `${formatValue(value / target, 'percent')} of the target`,
        }
      : null;

  let line: ReactNode = subtitle;
  const change =
    numeric && value !== null && previous !== null ? signedChange(value, previous, widget.format) : null;
  if (widget.compare && change) {
    line = (
      <>
        <span className={styles[change.direction]}>{change.text}</span>
        {subtitle && ` ${subtitle}`}
      </>
    );
  } else if (!widget.compare && numeric && value !== null && target !== null && widget.format !== 'percent') {
    const short = (n: number) => formatShort(n, widget.format, widget.currency);
    const gap = value - target;
    line =
      gap === 0 ? (
        `Level with ${short(target)}`
      ) : (
        <>
          <span className={gap < 0 ? styles.down : styles.up}>{short(Math.abs(gap))}</span>
          {gap < 0 ? ' short of ' : ' over '}
          {short(target)}
        </>
      );
  }

  return { value: figure, numeric, trend, meter, line };
}

/** "2024-03-15" reads "Mar 15, 2024". */
function longDate(text: string): string {
  const date = new Date(text.length === 10 ? `${text}T00:00:00Z` : text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Whether the sparkline or meter fits beside the figure. It is decorative (the line
 * under the figure says the same in words), so a cell too narrow for both drops it.
 */
function useRoomBeside(drawn: boolean) {
  const lineRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(true);
  useLayoutEffect(() => {
    const line = lineRef.current;
    const value = valueRef.current;
    if (!line || !value) return;
    const check = () => setRoom(value.offsetWidth + TREND_ROOM <= line.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(line);
    observer.observe(value);
    return () => observer.disconnect();
  }, [drawn]);
  return { lineRef, valueRef, room };
}

function Figure({ widget, data }: { widget: Widget; data?: WidgetData }) {
  const result = data?.result;
  const { lineRef, valueRef, room } = useRoomBeside(!!result);
  const reading = result ? read(widget, result, data?.trend ?? null) : null;
  const menu = (
    <div className={`${styles.menu} no-print`}>
      <CopyWidget
        widget={widget}
        data={data}
        figure={typeof reading?.value === 'string' ? reading.value : undefined}
      />
      <WidgetMenu widget={widget} data={data} />
    </div>
  );

  if (!result) {
    const error = data?.error ?? 'This query has not run yet.';
    return (
      <div className={styles.cell}>
        <div className={styles.name}>{widget.title}</div>
        <div className={styles.line} ref={lineRef}>
          <Tooltip content={error}>
            <span className={styles.value} ref={valueRef} tabIndex={0} role="img" aria-label="No figure">
              {'–'}
            </span>
          </Tooltip>
        </div>
        <div className={styles.delta}>Could not run the query</div>
        {menu}
      </div>
    );
  }

  if (!reading) return null;
  return (
    <div className={styles.cell}>
      <div className={styles.name}>{widget.title}</div>
      <div className={styles.line} ref={lineRef}>
        <div ref={valueRef} className={reading.numeric ? styles.value : `${styles.value} ${styles.text}`}>
          {reading.value}
        </div>
        {room && reading.trend && (
          <div className={styles.trend}>
            <Sparkline values={reading.trend} />
          </div>
        )}
        {room && !reading.trend && reading.meter && (
          <div className={`${styles.trend} ${styles.meter}`}>
            <Meter value={reading.meter.value} max={reading.meter.max} label={reading.meter.label} />
          </div>
        )}
      </div>
      {reading.line && <div className={styles.delta}>{reading.line}</div>}
      {menu}
    </div>
  );
}
