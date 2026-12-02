import { formatValue } from '../../format';
import type { QueryResult, Widget } from '../../types';
import { columnIndex } from './widget';
import styles from './ListWidget.module.css';

/** A list widget: plain rows, the label with its detail under it, the value at the right. */
export function ListWidget({ widget, result }: { widget: Widget; result: QueryResult }) {
  const y = columnIndex(result, widget.y[0]);
  const detail = columnIndex(result, widget.detail);
  let x = columnIndex(result, widget.x);
  if (x < 0) x = result.columns.findIndex((_, i) => i !== y && i !== detail);
  if (!result.rows.length) return <p className={styles.empty}>No rows to list.</p>;
  return (
    <ul className={styles.list}>
      {result.rows.map((row, i) => (
        <li key={i} className={styles.item}>
          <div className={styles.text}>
            <div className={styles.label}>{x >= 0 ? formatValue(row[x]) : `Row ${i + 1}`}</div>
            {detail >= 0 && row[detail] != null && row[detail] !== '' && (
              <div className={styles.detail}>{formatValue(row[detail])}</div>
            )}
          </div>
          {y >= 0 && (
            <div className={styles.value}>{formatValue(row[y], widget.format, widget.currency)}</div>
          )}
        </li>
      ))}
    </ul>
  );
}
