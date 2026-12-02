// Preview harness for Settings, the command palette and the table preview.
// Open it at /design/surfaces.html. Not part of the app.
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../styles/base.css';
import { command } from '../../api';
import { Button, UiProvider, useTheme, Segmented, type SegmentedOption, type ThemeMode } from '../../ui';
import type {
  ColumnInfo,
  ConnectionStatus,
  DashboardMeta,
  ExternalModel,
  LocalStatus,
  Settings,
  TableInfo,
} from '../../types';
import { useLocalAi } from '../local/useLocalAi';
import { CommandPalette, type PaletteAction } from '../CommandPalette';
import { Connections } from '../Connections';
import { TablePreview } from '../TablePreview';
import styles from './preview.module.css';

const codex = (installed: boolean, signedIn: boolean) => ({
  installed,
  signed_in: signedIn,
  version: installed ? 'codex-cli 0.77.0' : null,
  detail: installed
    ? signedIn
      ? 'Signed in with ChatGPT'
      : 'Not signed in. Run codex login or use the button below.'
    : 'Codex was not found on this computer.',
});

const local = (ready: boolean, running = false, ram: [number, number] = [15.7, 9.1]): LocalStatus => ({
  engine_installed: ready,
  model_installed: ready,
  ready,
  running,
  model_name: 'Qwen3.5-4B',
  download_bytes: ready ? 0 : 2_766_503_464,
  partial_bytes: 0,
  ram_total_gb: ram[0],
  ram_available_gb: ram[1],
  install: null,
  found_model: null,
});

const ollama: ExternalModel = {
  kind: 'ollama',
  base_url: 'http://127.0.0.1:11434/v1',
  model: 'llama3.2:3b',
  label: 'Ollama · llama3.2:3b',
};

const STATES: { label: string; status: ConnectionStatus }[] = [
  {
    label: 'No AI connected',
    status: {
      local: local(false),
      codex: codex(false, false),
      claude: { has_key: false, key_source: null, claude_code_installed: true },
      external: [],
    },
  },
  {
    label: 'Codex installed, not signed in',
    status: {
      local: local(false),
      codex: codex(true, false),
      claude: { has_key: false, key_source: null, claude_code_installed: false },
      external: [ollama],
    },
  },
  {
    label: 'ChatGPT ready',
    status: {
      local: local(false),
      codex: codex(true, true),
      claude: { has_key: false, key_source: null, claude_code_installed: true },
      external: [],
    },
  },
  {
    label: 'Claude key saved',
    status: {
      local: local(false, false, [5.9, 2.2]),
      codex: codex(false, false),
      claude: { has_key: true, key_source: 'saved', claude_code_installed: true },
      external: [],
    },
  },
  {
    label: 'Private AI running, Claude key from environment',
    status: {
      local: local(true, true, [15.7, 2.4]),
      codex: codex(true, true),
      claude: { has_key: true, key_source: 'environment', claude_code_installed: false },
      external: [ollama],
    },
  },
];

const THEMES: readonly SegmentedOption<ThemeMode>[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const column = (name: string, dtype: string, unique: number | null): ColumnInfo => ({
  name,
  dtype,
  min: dtype === 'DATE' ? '2024-01-01' : dtype === 'DOUBLE' ? '0.5' : null,
  max: dtype === 'DATE' ? '2024-12-31' : dtype === 'DOUBLE' ? '9,840.25' : null,
  approx_unique: unique,
  null_pct: unique && unique % 3 === 0 ? 4.2 : 0,
  top_values:
    dtype === 'VARCHAR'
      ? [
          ['North', 4210],
          ['South', 3900],
          ['East', 2800],
          ['West', 1570],
        ]
      : [],
  examples: [],
});

/** Not in the demo catalog, so its rows fail to load: this also shows the error state. */
const WIDE_TABLE: TableInfo = {
  name: 'quarterly_regional_sales_summary_with_a_very_long_name_2024',
  source: 'quarterly_regional_sales_summary_with_a_very_long_name_2024.xlsx',
  sheet: 'Summary',
  rows: 1_204_881,
  columns: Array.from({ length: 36 }, (_, i) => {
    if (i === 3) return column('a_column_name_that_is_forty_characters_x', 'VARCHAR', 4);
    return column(
      `column_${i + 1}`,
      ['DATE', 'VARCHAR', 'DOUBLE', 'BIGINT'][i % 4],
      i % 4 === 1 ? 4 : i * 7 + 3,
    );
  }),
};

function Harness() {
  const theme = useTheme();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [status, setStatus] = useState<ConnectionStatus | null>(STATES[0].status);
  const [dashboards, setDashboards] = useState<DashboardMeta[]>([]);
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [surface, setSurface] = useState<'settings' | 'palette' | 'palette-no-ask' | null>(null);
  const [preview, setPreview] = useState<TableInfo | null>(null);
  const [log, setLog] = useState('Nothing run yet.');
  const localAi = useLocalAi({
    status: status?.local ?? null,
    onStatus: (next) => setStatus((previous) => (previous ? { ...previous, local: next } : previous)),
    onFinished: (stage) => setLog(`Private AI install: ${stage}`),
  });

  useEffect(() => {
    void command('get_settings').then(setSettings);
    void command('list_dashboards').then(setDashboards);
    void command('open_folder', { path: 'C:\\Users\\demo\\Documents\\Sales data' }).then((folder) =>
      setTables(folder.tables),
    );
  }, []);

  const actions: PaletteAction[] = [
    { label: 'Open a folder', run: () => setLog('Action: open a folder') },
    { label: 'Refresh', run: () => setLog('Action: refresh') },
    { label: 'Export as HTML', run: () => setLog('Action: export'), disabled: true },
    { label: 'Undo the last change', run: () => setLog('Action: undo'), disabled: true },
  ];

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Settings, search and table preview</h1>
        <Segmented aria-label="Theme" options={THEMES} value={theme.resolved} onValueChange={theme.setMode} />
      </header>

      <section className={styles.group}>
        <h2 className={styles.heading}>Settings</h2>
        <div className={styles.buttons}>
          {STATES.map((state) => (
            <Button
              key={state.label}
              onClick={() => {
                setStatus(state.status);
                setSurface('settings');
              }}
            >
              {state.label}
            </Button>
          ))}
          <Button
            onClick={() => {
              setStatus(null);
              setSurface('settings');
            }}
          >
            Still checking
          </Button>
        </div>
      </section>

      <section className={styles.group}>
        <h2 className={styles.heading}>Command palette</h2>
        <div className={styles.buttons}>
          <Button onClick={() => setSurface('palette')}>Open, can ask</Button>
          <Button onClick={() => setSurface('palette-no-ask')}>Open, no folder (cannot ask)</Button>
        </div>
      </section>

      <section className={styles.group}>
        <h2 className={styles.heading}>Table preview</h2>
        <div className={styles.buttons}>
          {tables.map((table) => (
            <Button key={table.name} onClick={() => setPreview(table)}>
              {table.name}
            </Button>
          ))}
          <Button onClick={() => setPreview(WIDE_TABLE)}>36 columns, long names, rows fail</Button>
        </div>
      </section>

      <p className={styles.log} role="status">
        {log}
      </p>

      {surface === 'settings' && settings && (
        <Connections
          settings={settings}
          status={status}
          local={localAi}
          onStatus={setStatus}
          onSettings={async (next) => setSettings(await command('save_settings', { settings: next }))}
          onClose={() => setSurface(null)}
        />
      )}
      <CommandPalette
        open={surface === 'palette' || surface === 'palette-no-ask'}
        onClose={() => setSurface(null)}
        dashboards={dashboards}
        tables={surface === 'palette-no-ask' ? [] : tables}
        actions={actions}
        onDashboard={(id) => setLog(`Dashboard: ${id}`)}
        onTable={(table) => setPreview(table)}
        onAsk={(text) => setLog(`Ask: ${text}`)}
        canAsk={surface === 'palette'}
      />
      <TablePreview table={preview} onClose={() => setPreview(null)} />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider>
      <Harness />
    </UiProvider>
  </StrictMode>,
);
