import { useId } from 'react';
import { IconFolderOpen } from '@tabler/icons-react';
import { basename, plural } from '../../format';
import type { FolderInfo, TableInfo } from '../../types';
import { Button, Note, Panel, Row } from '../../ui';
import { StatusLine } from '../surfaces/StatusLine';
import { Page } from './Page';
import styles from './Welcome.module.css';

export interface WelcomeProps {
  folder: FolderInfo | null;
  onFolder: () => void;
  onBuild: (text: string) => void;
  onTable: (table: TableInfo) => void;
  disabled: boolean;
  /** The private AI was just set up: say so above "Open a folder of data". */
  aiReady?: boolean;
}

/** The page before a dashboard exists: with no folder, how to open one; with a folder, its tables and starting questions. */
export function Welcome({ folder, onFolder, onBuild, onTable, disabled, aiReady = false }: WelcomeProps) {
  if (!folder) return <NoFolder onFolder={onFolder} disabled={disabled} aiReady={aiReady} />;
  return <FolderPage folder={folder} onBuild={onBuild} onTable={onTable} disabled={disabled} />;
}

function FolderPage({
  folder,
  onBuild,
  onTable,
  disabled,
}: Omit<WelcomeProps, 'onFolder' | 'aiReady'> & { folder: FolderInfo }) {
  const questionsId = useId();
  const rows = folder.tables.reduce((sum, table) => sum + table.rows, 0);
  const questions = suggestions(folder);
  return (
    <Page>
      <h1>{basename(folder.path)}</h1>
      <p className={styles.meta}>
        {plural(folder.tables.length, 'table')} · {plural(rows, 'row')}
      </p>

      {folder.skipped.length > 0 && (
        <Note tone="warn" className={styles.skipped}>
          {skippedText(folder)}
        </Note>
      )}

      {folder.tables.length > 0 && (
        <Panel title="Tables" flush className={styles.panel}>
          <ul className={styles.tables}>
            {folder.tables.map((table) => (
              <li key={table.name}>
                <button type="button" className={styles.table} onClick={() => onTable(table)}>
                  <span className={styles.tableName}>{table.name}</span>
                  <span className={styles.tableSize}>
                    {plural(table.rows, 'row')} · {plural(table.columns.length, 'column')}
                  </span>
                  <span className={styles.columns}>{columnPreview(table)}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {questions.length > 0 && (
        <section className={styles.questions} aria-labelledby={questionsId}>
          <h2 id={questionsId} className={styles.heading}>
            Questions to start with
          </h2>
          <div className={styles.rows}>
            {questions.map((text) => (
              <Row key={text} wrap disabled={disabled} onClick={() => onBuild(text)} className={styles.row}>
                {text}
              </Row>
            ))}
          </div>
        </section>
      )}
    </Page>
  );
}

function NoFolder({ onFolder, disabled, aiReady }: { onFolder: () => void; disabled: boolean; aiReady: boolean }) {
  return (
    <Page>
      {aiReady && (
        <p className={styles.ready} role="status">
          <StatusLine ready>Private AI is ready</StatusLine>
        </p>
      )}
      <h1>Open a folder of data</h1>
      <p className={styles.lede}>
        Plumo reads the data files in the folder you choose and builds dashboards from your questions, without
        the files leaving this computer.
      </p>
      <Button
        variant="solid"
        icon={IconFolderOpen}
        onClick={onFolder}
        disabled={disabled}
        className={styles.open}
      >
        Open a folder
      </Button>
      <p className={styles.formats}>CSV, TSV, Excel, OpenDocument, Parquet and JSON files</p>
    </Page>
  );
}

const PREVIEW_COLUMNS = 6;

/** "order_date, region, revenue and 5 more". */
function columnPreview(table: TableInfo): string {
  const names = table.columns.map((column) => column.name);
  if (names.length <= PREVIEW_COLUMNS) return names.join(', ');
  return `${names.slice(0, PREVIEW_COLUMNS).join(', ')} and ${names.length - PREVIEW_COLUMNS} more`;
}

function skippedText(folder: FolderInfo): string {
  const files = folder.skipped.map((file) => `${basename(file.path)} (${file.reason})`);
  return `Skipped ${plural(files.length, 'file')}: ${files.join(', ')}.`;
}

const NUMERIC = /INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC|HUGEINT/i;

/** Up to four questions the folder's tables can answer: an overview, then a trend and a comparison per table. */
export function suggestions(folder: FolderInfo): string[] {
  const prompts = ['Give me an overview of everything'];
  for (const table of folder.tables) {
    const columns = table.columns.filter((column) => !/(^|_)(id|uuid|key|email|phone)$/i.test(column.name));
    const measure =
      columns.find(
        (column) =>
          NUMERIC.test(column.dtype) && /revenue|sales|amount|profit|total|value|quantity/i.test(column.name),
      ) ?? columns.find((column) => NUMERIC.test(column.dtype));
    if (!measure) continue;
    const label = measure.name.replace(/_/g, ' ');
    if (columns.some((column) => /DATE|TIME/i.test(column.dtype)))
      prompts.push(`How has ${label} changed over time?`);
    const group = columns.find(
      (column) =>
        /VARCHAR|TEXT|CHAR/i.test(column.dtype) &&
        (column.approx_unique ?? 0) >= 2 &&
        (column.approx_unique ?? 0) <= 100,
    );
    if (group) prompts.push(`Compare ${label} by ${group.name.replace(/_/g, ' ')}`);
    if (prompts.length >= 4) break;
  }
  return [...new Set(prompts)].slice(0, 4);
}
