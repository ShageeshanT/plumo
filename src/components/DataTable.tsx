import { categoryLabels, formatValue, humanizeColumn, signOf } from '../format';
import type { CellValue, QueryResult, ValueFormat } from '../types';
import styles from './DataTable.module.css';

export interface DataTableProps {
  result: QueryResult;
  /** Height at which the table starts to scroll (a number is pixels). Defaults to 360. */
  height?: number | string;
  /** Headers read as words ("net_revenue" becomes "Net revenue"). Off by default: raw column names. */
  humanize?: boolean;
  /** Numeric columns written in a widget's format, as a table widget does with its `y` columns. */
  format?: { columns: string[]; format: ValueFormat; currency: string | null };
  /** What the sticky header is painted on: `page` (--bg, default) or `raised` (dialogs, drawers). */
  surface?: 'page' | 'raised';
  /** Padding outside the first and last columns, to line up with the text around the table: 16 (panels, default) or 20 (dialogs). */
  inset?: 16 | 20;
  /** Names the table for screen readers. Defaults to "Query results". */
  label?: string;
  /** Applies to the scrolling box around the table. */
  className?: string;
}

type Tone = 'pos' | 'neg' | 'muted' | null;

interface Column {
  header: string;
  /** Numbers and signed figures ("+24.1%") sit at the right, in tabular figures. */
  right: boolean;
  text: (value: CellValue, row: number) => string;
  tone: (value: CellValue) => Tone;
}

const LONG = 48;
/** Whole numbers that are names rather than amounts: years and ids are written without separators. */
const NAME_LIKE = /(^|_)(year|yr|id|code|zip)$/i;

function describeColumn(result: QueryResult, i: number, props: DataTableProps): Column {
  const name = result.columns[i];
  const kind = result.types[i];
  const header = props.humanize ? humanizeColumn(name) : name;
  const values = result.rows.map((row) => row[i]);
  const plain: Column = { header, right: false, text: (v) => formatValue(v), tone: () => null };

  if (kind === 'number') {
    const own = props.format?.columns.some((c) => c.toLowerCase() === name.toLowerCase());
    const text = NAME_LIKE.test(name)
      ? (v: CellValue) => (v == null ? '–' : String(v))
      : own
        ? (v: CellValue) => formatValue(v, props.format!.format, props.format!.currency)
        : (v: CellValue) => formatValue(v);
    return { header, right: true, text, tone: () => null };
  }
  if (kind === 'date') {
    // Formatted as a column, so every cell shows the same granularity ("Jan", or "Jan 4").
    const labels = categoryLabels(values);
    return { ...plain, text: (_, row) => labels[row] };
  }
  const present = values.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (present.length && present.every(looksSigned) && present.some((v) => signOf(v) !== 0)) {
    return {
      header,
      right: true,
      text: (v) => formatValue(v),
      tone: (v) => {
        const sign = typeof v === 'string' ? signOf(v) : 0;
        return sign > 0 ? 'pos' : sign < 0 ? 'neg' : null;
      },
    };
  }
  // The first column names the row; later text columns are quieter, as in the sample's "Category".
  return i === 0 ? plain : { ...plain, tone: () => 'muted' };
}

/** A signed figure, or a zero written without a sign ("0.0%"). */
const looksSigned = (text: string) => signOf(text) !== 0 || /^[+\-−]?\s?0([.,]0+)?\s?%?$/.test(text.trim());

/**
 * A query result as a table: 12px --ink-3 headers that stay in view, hairline rows,
 * numbers at the right in tabular figures. Scrolls past `height`.
 */
export function DataTable(props: DataTableProps) {
  const { result, height = 360, surface = 'page', inset = 16, label = 'Query results', className } = props;
  const columns = result.columns.map((_, i) => describeColumn(result, i, props));

  if (!result.rows.length) return <p className={styles.empty}>No rows returned.</p>;

  return (
    <>
      <div
        className={[styles.scroll, surface === 'raised' && styles.raised, inset === 20 && styles.wide, className]
          .filter(Boolean)
          .join(' ')}
        style={{ maxHeight: height }}
      >
        <table className={styles.table} aria-label={label}>
          <thead>
            <tr>
              {columns.map((column, i) => (
                <th key={i} scope="col" className={column.right ? styles.right : undefined}>
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row, r) => (
              <tr key={r}>
                {row.map((value, i) => {
                  const column = columns[i];
                  const text = column.text(value, r);
                  const tone = column.tone(value);
                  return (
                    <td
                      key={i}
                      className={
                        [column.right && styles.right, tone && styles[tone]].filter(Boolean).join(' ') ||
                        undefined
                      }
                      title={text.length > LONG ? text : undefined}
                    >
                      {text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {result.truncated && (
        <p className={styles.truncated}>
          Showing the first {result.rows.length.toLocaleString('en-US')} rows.
        </p>
      )}
    </>
  );
}
