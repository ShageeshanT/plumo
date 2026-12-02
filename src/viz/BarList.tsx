import { useState } from 'react';
import type { QueryResult, Widget } from '../types';
import styles from './BarList.module.css';
import { EmptyChart } from './Empty';
import { shareText } from './ring';
import { Meter } from './Meter';
import { barListModel, type BarRow } from './model';
import { valueText } from './numbers';

const VISIBLE = 10;

/**
 * hbar and breakdown widgets: the sample's "Revenue by region" list. Each row has the
 * name, the value and its share, with a 6px bar under it. With a target column each
 * bar is a meter toward that row's target and the value reads "x of y".
 */
export function BarList({ widget, result }: { widget: Widget; result: QueryResult }) {
  const [expanded, setExpanded] = useState(false);
  const model = barListModel(widget, result);
  if ('type' in model) return <EmptyChart reason={model.reason} />;

  const fmt = (v: number | null) => valueText(v, model.format, model.currency);
  const largest = Math.max(...model.rows.map((r) => Math.abs(r.value ?? 0)));
  const rows = expanded ? model.rows : model.rows.slice(0, VISIBLE);
  const showShare = model.total !== null || model.hasTarget;
  // Soften the other bars only while the highlighted one is on screen.
  const highlight = model.highlight < rows.length ? model.highlight : -1;

  const share = (row: BarRow) => {
    if (row.value === null) return '';
    if (model.hasTarget) return row.target ? shareText(row.value / row.target) : '';
    return model.total ? shareText(row.value / model.total) : '';
  };

  return (
    <div className={styles.bars}>
      <ol className={styles.list}>
        {rows.map((row, i) => {
          const meter = model.hasTarget && row.target !== null && row.value !== null;
          return (
            <li key={i} className={styles.item}>
              <div className={styles.top}>
                <span className={styles.label} title={row.label}>
                  {row.label}
                </span>
                <span className={styles.value}>
                  {meter ? `${fmt(row.value)} of ${fmt(row.target)}` : fmt(row.value)}
                </span>
                {showShare && <span className={styles.share}>{share(row)}</span>}
              </div>
              {meter ? (
                <div className={styles.meter}>
                  <Meter
                    value={row.value!}
                    max={row.target!}
                    label={`${row.label}: ${share(row)} of target`}
                    block
                  />
                </div>
              ) : (
                <div
                  className={styles.bar}
                  data-soft={highlight >= 0 && i !== highlight ? '' : undefined}
                  style={{ width: `${largest ? (Math.abs(row.value ?? 0) / largest) * 100 : 0}%` }}
                />
              )}
            </li>
          );
        })}
      </ol>
      {model.rows.length > VISIBLE && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show fewer' : `Show all ${model.rows.length}`}
        </button>
      )}
    </div>
  );
}
