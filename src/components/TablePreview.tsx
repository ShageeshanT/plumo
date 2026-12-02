import { useEffect, useRef, useState } from 'react';
import { command } from '../api';
import { plural } from '../format';
import { Drawer, Note, Spinner, TextButton } from '../ui';
import type { ColumnInfo, TableInfo, TablePreview as Preview } from '../types';
import { DataTable } from './DataTable';
import styles from './TablePreview.module.css';

/** Columns listed before "Show all"; wide tables would otherwise push the rows far down. */
const COLUMN_LIMIT = 8;

export function TablePreview({ table, onClose }: { table: TableInfo | null; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [showAll, setShowAll] = useState(false);
  // The drawer keeps showing the last table while it slides out.
  const lastTable = useRef(table);
  if (table) lastTable.current = table;
  const shown = table ?? lastTable.current;

  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    setShowAll(false);
    if (table)
      void command('preview_table', { table: table.name, limit: 100 })
        .then((next) => {
          if (active) setPreview(next);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [table]);

  const columns = preview?.columns ?? shown?.columns ?? [];
  const listed = showAll ? columns : columns.slice(0, COLUMN_LIMIT);
  return (
    <Drawer
      open={!!table}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={<span className={styles.name}>{shown?.name}</span>}
      description={`${plural(preview?.rows ?? shown?.rows ?? 0, 'row')} · ${plural(columns.length, 'column')}`}
    >
      <section className={styles.section} aria-labelledby="preview-columns">
        <h3 id="preview-columns" className={styles.heading}>
          Columns
        </h3>
        <ul className={styles.columns}>
          {listed.map((column) => (
            <ColumnRow key={column.name} column={column} />
          ))}
        </ul>
        {columns.length > COLUMN_LIMIT && (
          <TextButton className={styles.more} onClick={() => setShowAll((all) => !all)}>
            {showAll ? 'Show fewer columns' : `Show all ${columns.length} columns`}
          </TextButton>
        )}
      </section>
      <section className={styles.section} aria-labelledby="preview-rows">
        <h3 id="preview-rows" className={styles.heading}>
          First 100 rows
        </h3>
        {error ? (
          <Note tone="error">{error}</Note>
        ) : preview ? (
          <DataTable result={preview.result} height={360} />
        ) : (
          <p className={styles.loading}>
            <Spinner /> Loading rows
          </p>
        )}
      </section>
    </Drawer>
  );
}

function ColumnRow({ column }: { column: ColumnInfo }) {
  const meta = [
    column.dtype.toLowerCase(),
    column.approx_unique === null ? null : `${column.approx_unique.toLocaleString()} distinct`,
    column.null_pct ? `${column.null_pct.toFixed(1)}% empty` : null,
  ].filter(Boolean);
  const detail =
    column.min !== null || column.max !== null
      ? `${column.min ?? '…'} to ${column.max ?? '…'}`
      : column.top_values.length
        ? `Most common: ${column.top_values
            .slice(0, 3)
            .map(([value]) => value)
            .join(', ')}`
        : null;
  return (
    <li className={styles.column}>
      <span className={styles.columnName}>{column.name}</span>
      <span className={styles.columnMeta}>{meta.join(' · ')}</span>
      {detail && <span className={styles.columnDetail}>{detail}</span>}
    </li>
  );
}
