// The component gallery at /design/ui.html: every component in src/ui in realistic
// use, in an app frame that mirrors design/sample-dashboard.html.
import '../styles/base.css';
import { StrictMode, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  IconArrowBackUp,
  IconArrowUp,
  IconClipboard,
  IconCode,
  IconCopy,
  IconDots,
  IconDownload,
  IconFileTypeHtml,
  IconFileTypePdf,
  IconFolder,
  IconFolderOpen,
  IconMaximize,
  IconPencil,
  IconPin,
  IconPinnedOff,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSelector,
  IconSettings,
  IconTable,
  IconTrash,
} from '@tabler/icons-react';
import {
  Button,
  ConfirmDialog,
  Dialog,
  Drawer,
  IconButton,
  Kbd,
  Menu,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSwitchItem,
  Note,
  Panel,
  Row,
  SectionLabel,
  Segmented,
  Select,
  Skeleton,
  Spinner,
  Switch,
  TextArea,
  TextButton,
  TextField,
  Tooltip,
  UiProvider,
  iconProps,
  toast,
  useTheme,
  type SegmentedOption,
  type ThemeMode,
} from './index';
import styles from './gallery.module.css';

interface Dashboard {
  id: string;
  title: string;
  pinned: boolean;
}

const DASHBOARDS: Dashboard[] = [
  { id: 'revenue', title: 'Revenue and growth', pinned: true },
  { id: 'operations', title: 'Operations', pinned: false },
  { id: 'stores', title: 'Store performance', pinned: false },
  { id: 'returns', title: 'Returns by region, category and sales channel over two years', pinned: false },
];

const TABLES = [
  { name: 'orders', rows: 12480, source: 'orders.csv', columns: 6 },
  { name: 'customers', rows: 1920, source: 'customers.xlsx', columns: 8 },
  { name: 'targets', rows: 48, source: 'targets.xlsx', columns: 4 },
];

const ORDER_COLUMNS = [
  ['order_date', 'DATE', '366', '2024-01-01 to 2024-12-31'],
  ['region', 'VARCHAR', '4', 'East, North, South, West'],
  ['category', 'VARCHAR', '6', 'Apparel, Bags, Footwear …'],
  ['channel', 'VARCHAR', '3', 'Online, Retail, Wholesale'],
  ['revenue', 'DOUBLE', '9,812', '4.50 to 1,840.00'],
  ['units', 'BIGINT', '24', '1 to 24'],
];

const THEMES = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const satisfies readonly SegmentedOption<ThemeMode>[];

const PROVIDERS = [
  { value: 'auto', label: 'Automatic' },
  { value: 'codex', label: 'ChatGPT' },
  { value: 'claude', label: 'Claude' },
] as const;

const MODELS = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
] as const;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REVENUE = [73.0, 79.5, 82.4, 90.1, 103.2, 100.9, 108.6, 104.3, 116.2, 112.8, 130.0, 147.6];
const PLAN = [82, 86, 90, 94, 100, 104, 106, 110, 114, 120, 138, 156];

const SQL = `SELECT date_trunc('month', order_date) AS month,
       sum(revenue) AS revenue,
       any_value(plan) AS plan
FROM orders
JOIN targets USING (month)
GROUP BY 1
ORDER BY 1`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const money = (thousands: number) => `$${thousands.toFixed(1)}K`;

/** A plain stand-in for a chart, so panels have realistic content. */
function LineChart({ className }: { className: string }) {
  const x = (i: number) => (i / 11) * 600;
  const y = (v: number) => 200 - ((v - 60) / 100) * 200;
  const path = (values: number[]) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('');
  return (
    <svg
      className={className}
      viewBox="0 0 600 200"
      preserveAspectRatio="none"
      role="img"
      aria-label="Monthly revenue against plan"
    >
      {[60, 80, 100, 120, 140, 160].map((t) => (
        <line
          key={t}
          x1="0"
          x2="600"
          y1={y(t)}
          y2={y(t)}
          vectorEffect="non-scaling-stroke"
          className={t === 60 ? styles.baseLine : styles.gridLine}
        />
      ))}
      <path d={path(PLAN)} vectorEffect="non-scaling-stroke" className={styles.planLine} />
      <path d={path(REVENUE)} vectorEffect="non-scaling-stroke" className={styles.revLine} />
    </svg>
  );
}

function MonthTable() {
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th>Month</th>
          <th className={styles.r}>Revenue</th>
          <th className={styles.r}>Plan</th>
          <th className={styles.r}>Gap</th>
        </tr>
      </thead>
      <tbody>
        {MONTHS.map((month, i) => {
          const gap = REVENUE[i] - PLAN[i];
          return (
            <tr key={month}>
              <td>{month} 2024</td>
              <td className={styles.r}>{money(REVENUE[i])}</td>
              <td className={styles.r}>{money(PLAN[i])}</td>
              <td className={`${styles.r} ${gap >= 0 ? styles.up : styles.down}`}>
                {gap >= 0 ? '+' : '−'}
                {money(Math.abs(gap))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Gallery() {
  const { mode, setMode } = useTheme();
  const [dashboards, setDashboards] = useState(DASHBOARDS);
  const [activeId, setActiveId] = useState('revenue');
  const [tablesOpen, setTablesOpen] = useState(false);
  const [watching, setWatching] = useState(true);
  const [chartKind, setChartKind] = useState<'line' | 'area' | 'columns'>('line');
  const [dialog, setDialog] = useState<'settings' | 'sql' | 'data' | 'full' | 'palette' | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTable, setDrawerTable] = useState(TABLES[0]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Dashboard | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [running, setRunning] = useState(false);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [sql, setSql] = useState(SQL);
  const [provider, setProvider] = useState<(typeof PROVIDERS)[number]['value']>('auto');
  const [model, setModel] = useState<(typeof MODELS)[number]['value']>('claude-opus-5-5');
  const [shareSamples, setShareSamples] = useState(false);
  const [name, setName] = useState('Revenue and growth');
  const [question, setQuestion] = useState('');
  const [saving, setSaving] = useState(false);
  const dismissSticky = useRef<(() => void) | null>(null);

  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const sorted = [...dashboards].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const active = dashboards.find((d) => d.id === activeId);

  const togglePin = (id: string) =>
    setDashboards((list) => list.map((d) => (d.id === id ? { ...d, pinned: !d.pinned } : d)));

  const askToDelete = (dashboard: Dashboard) => {
    setToDelete(dashboard);
    setConfirmOpen(true);
  };

  const deleteDashboard = async () => {
    if (!toDelete) return;
    await wait(700);
    const removed = toDelete;
    setDashboards((list) => list.filter((d) => d.id !== removed.id));
    toast(`Deleted “${removed.title}”`, {
      action: { label: 'Undo', run: () => setDashboards((list) => [...list, removed]) },
    });
  };

  const refresh = async () => {
    setRefreshing(true);
    await wait(1400);
    setRefreshing(false);
    toast('Refreshed 3 tables');
  };

  const runSql = async () => {
    setRunning(true);
    await wait(900);
    setRunning(false);
    setDialog(null);
    toast('Updated “Revenue against plan”');
  };

  const send = () => {
    if (!draft.trim()) return;
    toast(`Asked: ${draft.trim()}`);
    setDraft('');
  };

  const openTable = (table: (typeof TABLES)[number]) => {
    setDrawerTable(table);
    setDrawerOpen(true);
  };

  const chartMenu = (
    <Menu trigger={<IconButton icon={IconDots} size="sm" aria-label="Chart options" />} align="end">
      <MenuRadioGroup value={chartKind} onValueChange={setChartKind}>
        <MenuRadioItem value="line">Line</MenuRadioItem>
        <MenuRadioItem value="area">Area</MenuRadioItem>
        <MenuRadioItem value="columns">Columns</MenuRadioItem>
      </MenuRadioGroup>
      <MenuSeparator />
      <MenuItem icon={IconTable} onSelect={() => setDialog('data')}>
        View data
      </MenuItem>
      <MenuItem icon={IconDownload} onSelect={() => toast('Saved revenue-against-plan.csv to Downloads')}>
        Download CSV
      </MenuItem>
      <MenuItem icon={IconClipboard} onSelect={() => toast('Copied SQL')}>
        Copy SQL
      </MenuItem>
      <MenuItem icon={IconCode} onSelect={() => setDialog('sql')}>
        Edit SQL
      </MenuItem>
      <MenuItem icon={IconMaximize} onSelect={() => setDialog('full')}>
        Full screen
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        icon={IconTrash}
        danger
        onSelect={() =>
          toast('Removed “Revenue against plan”', {
            action: { label: 'Undo', run: () => toast('Restored “Revenue against plan”') },
          })
        }
      >
        Remove
      </MenuItem>
    </Menu>
  );

  return (
    <div className={styles.app}>
      <aside className={styles.side}>
        <div className={styles.top}>
          <Menu
            trigger={
              <button type="button" className={styles.folder}>
                <IconFolder {...iconProps} aria-hidden />
                <span className={styles.folderText}>
                  <b>Sales data</b>
                  <small>3 files · 14,448 rows</small>
                </span>
                <IconSelector {...iconProps} aria-hidden className={styles.selector} />
              </button>
            }
          >
            <MenuLabel>Recent folders</MenuLabel>
            <MenuItem icon={IconFolder} onSelect={() => toast('Opened Sales data')}>
              Sales data
            </MenuItem>
            <MenuItem icon={IconFolder} onSelect={() => toast('Opened Marketing 2024')}>
              Marketing 2024
            </MenuItem>
            <MenuItem icon={IconFolder} disabled>
              Archive (moved or deleted)
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={IconFolderOpen}
              shortcut="Ctrl O"
              onSelect={() => toast('The folder picker opens here')}
            >
              Open another folder…
            </MenuItem>
            <MenuSeparator />
            <MenuSwitchItem checked={watching} onCheckedChange={setWatching}>
              Watch for changes
            </MenuSwitchItem>
          </Menu>
          <IconButton icon={IconSettings} aria-label="Settings" onClick={() => setDialog('settings')} />
        </div>

        <div className={styles.list}>
          <Row icon={IconSearch} trailing={<Kbd>Ctrl K</Kbd>} onClick={() => setDialog('palette')}>
            Search
          </Row>
          <SectionLabel
            action={
              <IconButton
                icon={IconPlus}
                size="xs"
                aria-label="New dashboard"
                onClick={() => toast('Ask a question to build a dashboard')}
              />
            }
          >
            Dashboards
          </SectionLabel>
          {sorted.map((dashboard) => (
            <Row
              key={dashboard.id}
              active={dashboard.id === activeId}
              onClick={() => setActiveId(dashboard.id)}
              trailing={
                dashboard.pinned ? (
                  <IconPin size={14} stroke={1.6} role="img" aria-label="Pinned" />
                ) : undefined
              }
              actions={
                <Menu
                  trigger={
                    <IconButton
                      icon={IconDots}
                      size="xs"
                      aria-label={`Options for ${dashboard.title}`}
                      tooltip="Options"
                    />
                  }
                  align="start"
                >
                  <MenuItem icon={IconPencil} onSelect={() => toast('Rename edits the row in place')}>
                    Rename
                  </MenuItem>
                  <MenuItem icon={IconCopy} onSelect={() => toast(`Duplicated “${dashboard.title}”`)}>
                    Duplicate
                  </MenuItem>
                  <MenuItem
                    icon={dashboard.pinned ? IconPinnedOff : IconPin}
                    onSelect={() => togglePin(dashboard.id)}
                  >
                    {dashboard.pinned ? 'Unpin' : 'Pin'}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={IconTrash} danger onSelect={() => askToDelete(dashboard)}>
                    Delete
                  </MenuItem>
                </Menu>
              }
            >
              {dashboard.title}
            </Row>
          ))}
          <SectionLabel
            count={TABLES.length}
            open={tablesOpen}
            onOpenChange={setTablesOpen}
            controls="gallery-tables"
          >
            Tables
          </SectionLabel>
          <div id="gallery-tables" hidden={!tablesOpen}>
            {TABLES.map((table) => (
              <Row
                key={table.name}
                trailing={table.rows.toLocaleString('en-US')}
                onClick={() => openTable(table)}
              >
                {table.name}
              </Row>
            ))}
          </div>
        </div>
        <div className={styles.rule} />

        <div className={styles.thread}>
          <div className={styles.ask}>Show revenue, growth and targets</div>
          <p className={styles.answer}>
            Built from 3 tables. Revenue finished <strong>4% under plan</strong>, with the widest gaps in
            January and December.
          </p>
          <div className={styles.meta}>6 charts · 3.2 s · ChatGPT</div>
          <div className={styles.undo}>
            <TextButton onClick={() => toast('Undid the last change')}>Undo</TextButton>
          </div>
          <div className={styles.follow}>
            <p>Ask next</p>
            {[
              'Which region missed its plan by most?',
              'Break revenue down by channel and month',
              'Show the ten best-selling products',
            ].map((q) => (
              <Row key={q} wrap className={styles.followRow} onClick={() => toast(`Asked: ${q}`)}>
                {q}
              </Row>
            ))}
          </div>
        </div>

        <div className={styles.composer}>
          <TextArea
            bare
            autoGrow
            rows={2}
            maxRows={8}
            aria-label="Ask for a change"
            placeholder="Ask for a change"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <div className={styles.bar}>
            <TextButton onClick={() => setDialog('settings')}>ChatGPT</TextButton>
            <IconButton
              icon={IconArrowUp}
              variant="solid"
              size="sm"
              aria-label="Send"
              disabled={!draft.trim()}
              onClick={send}
            />
          </div>
        </div>
      </aside>

      <main className={styles.main}>
        <div className={styles.page}>
          <div className={styles.head}>
            <div>
              <h1>{active?.title ?? 'Revenue and growth'}</h1>
              <div className={styles.meta}>Sales data · 6 charts · updated 4 minutes ago</div>
            </div>
            <div className={styles.actions}>
              <Segmented aria-label="Theme" options={THEMES} value={mode} onValueChange={setMode} />
              <Button icon={IconRefresh} loading={refreshing} onClick={refresh}>
                Refresh
              </Button>
              <Menu trigger={<Button icon={IconDownload}>Export</Button>} align="end">
                <MenuItem icon={IconFileTypePdf} onSelect={() => toast('The print dialog opens here')}>
                  PDF
                </MenuItem>
                <MenuItem
                  icon={IconFileTypeHtml}
                  onSelect={() => toast('Saved revenue-and-growth.html to Downloads')}
                >
                  HTML file
                </MenuItem>
              </Menu>
              <Menu trigger={<IconButton icon={IconDots} variant="default" aria-label="More" />} align="end">
                <MenuItem
                  icon={IconArrowBackUp}
                  shortcut="Ctrl Z"
                  onSelect={() => toast('Undid the last change')}
                >
                  Undo
                </MenuItem>
              </Menu>
            </div>
          </div>
          <p className={styles.finding}>
            Revenue reached <strong>$1.25M</strong> in 2024, 96% of the $1.30M plan. Three months beat plan:
            May, July and September.
          </p>

          <div className={styles.stack}>
            <Panel
              title="Revenue against plan"
              subtitle="Monthly, 2024"
              legend={
                <>
                  <span className={styles.key}>
                    <i className={styles.keyLine} />
                    Revenue
                  </span>
                  <span className={styles.key}>
                    <i className={styles.keyPlan} />
                    Plan
                  </span>
                </>
              }
              actions={chartMenu}
            >
              <LineChart className={styles.chart} />
            </Panel>

            <Panel
              title="Best-selling products"
              subtitle="Top 3 by revenue, 2024"
              actions={<IconButton icon={IconDots} size="sm" aria-label="Table options" />}
              flush
            >
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th className={styles.r}>Units</th>
                    <th className={styles.r}>Revenue</th>
                    <th className={styles.r}>vs 2023</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Trail Runner 2</td>
                    <td className={styles.muted}>Footwear</td>
                    <td className={styles.r}>2,140</td>
                    <td className={styles.r}>$192,600</td>
                    <td className={`${styles.r} ${styles.up}`}>+24.1%</td>
                  </tr>
                  <tr>
                    <td>Summit Jacket</td>
                    <td className={styles.muted}>Outerwear</td>
                    <td className={styles.r}>1,015</td>
                    <td className={styles.r}>$162,400</td>
                    <td className={`${styles.r} ${styles.up}`}>+12.8%</td>
                  </tr>
                  <tr>
                    <td>Merino Base Layer</td>
                    <td className={styles.muted}>Apparel</td>
                    <td className={styles.r}>2,210</td>
                    <td className={styles.r}>$110,500</td>
                    <td className={`${styles.r} ${styles.down}`}>−3.4%</td>
                  </tr>
                </tbody>
              </table>
            </Panel>
          </div>

          <h2 className={styles.group}>Controls</h2>
          <p>Button, IconButton, TextButton, Kbd, Spinner, Tooltip and the form controls.</p>
          <div className={styles.stack}>
            <Panel title="Buttons" subtitle="30px and 26px; one solid button per view">
              <div className={styles.demo}>
                <Button icon={IconRefresh}>Refresh</Button>
                <Button variant="solid">Open a folder</Button>
                <Button variant="ghost">Cancel</Button>
                <Button variant="danger" icon={IconTrash}>
                  Delete
                </Button>
                <Button disabled>Disabled</Button>
              </div>
              <div className={styles.demo}>
                <Button size="sm" icon={IconRefresh}>
                  Refresh
                </Button>
                <Button size="sm" variant="solid">
                  Save
                </Button>
                <Button size="sm" variant="ghost">
                  Cancel
                </Button>
                <Button size="sm" variant="danger">
                  Remove
                </Button>
              </div>
              <div className={styles.demo}>
                <Button icon={IconRefresh} loading>
                  Refresh
                </Button>
                <Button
                  variant="solid"
                  loading={saving}
                  onClick={async () => {
                    setSaving(true);
                    await wait(1200);
                    setSaving(false);
                  }}
                >
                  Save the key
                </Button>
                <span className={styles.caption}>
                  Loading keeps the width: the spinner takes the icon’s place, or covers the label.
                </span>
              </div>
              <div className={styles.demo}>
                <IconButton icon={IconRefresh} variant="default" aria-label="Refresh" />
                <IconButton icon={IconDots} aria-label="More" />
                <IconButton icon={IconDots} size="sm" aria-label="Chart options" />
                <IconButton icon={IconArrowUp} variant="solid" size="sm" aria-label="Send" />
                <IconButton icon={IconPlus} size="xs" aria-label="New dashboard" tooltipSide="right" />
                <IconButton icon={IconRefresh} variant="default" aria-label="Refreshing" loading />
              </div>
              <div className={styles.demo}>
                <span className={styles.inline}>
                  Updated the dashboard.{' '}
                  <TextButton onClick={() => toast('Undid the last change')}>Undo</TextButton>
                </span>
                <span className={styles.inline}>
                  Search <Kbd>Ctrl K</Kbd>
                </span>
                <span className={styles.inline}>
                  <Spinner /> Opening Sales data
                </span>
                <span className={styles.inline}>
                  <Spinner size={12} /> Running 8 queries
                </span>
                <Tooltip content="Re-reads changed files, then re-runs every query" side="bottom">
                  <Button variant="ghost">Hover for a tooltip</Button>
                </Tooltip>
              </div>
            </Panel>

            <Panel title="Form controls" subtitle="Fields are 30px with an 8px radius">
              <div className={styles.fields}>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Dashboard name</span>
                  <TextField value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Search</span>
                  <TextField icon={IconSearch} placeholder="Search dashboards and tables" />
                </label>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="gallery-key">
                    Claude API key
                  </label>
                  <TextField
                    id="gallery-key"
                    type="password"
                    defaultValue="not-a-real-key"
                    invalid
                    aria-describedby="gallery-key-error"
                  />
                  <span id="gallery-key-error" className={styles.fieldError}>
                    Anthropic refused this key. Check it and save again.
                  </span>
                </div>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="gallery-model">
                    Model
                  </label>
                  <Select id="gallery-model" options={MODELS} value={model} onValueChange={setModel} />
                </div>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Question (grows as you type)</span>
                  <TextArea
                    autoGrow
                    placeholder="Ask about your data"
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                  />
                </label>
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>SQL</span>
                  <TextArea
                    mono
                    rows={4}
                    defaultValue={'SELECT region, sum(revenue)\nFROM orders\nGROUP BY 1'}
                  />
                </label>
                <div className={styles.setting}>
                  <div>
                    <label htmlFor="gallery-share">Share sample values</label>
                    <div className={styles.hint}>Sends a few example values with column names.</div>
                  </div>
                  <Switch id="gallery-share" checked={shareSamples} onCheckedChange={setShareSamples} />
                </div>
                <div className={styles.setting}>
                  <span id="gallery-provider">Use for dashboards</span>
                  <Segmented
                    aria-labelledby="gallery-provider"
                    size="sm"
                    options={PROVIDERS}
                    value={provider}
                    onValueChange={setProvider}
                  />
                </div>
              </div>
            </Panel>
          </div>

          <h2 className={styles.group}>Layers and messages</h2>
          <p>
            Menus are in the sidebar and the panel headers above. Escape closes every layer and focus goes
            back.
          </p>
          <div className={styles.stack}>
            <div className={styles.cols}>
              <Panel title="Dialogs and drawer">
                <div className={styles.demo}>
                  <Button onClick={() => setDialog('settings')}>Settings</Button>
                  <Button onClick={() => setDialog('sql')}>Edit SQL</Button>
                  <Button onClick={() => setDialog('data')}>View data</Button>
                  <Button onClick={() => setDialog('full')}>Full screen</Button>
                  <Button onClick={() => setDialog('palette')}>Command palette</Button>
                  <Button onClick={() => openTable(TABLES[0])}>Table preview</Button>
                  <Button variant="danger" onClick={() => askToDelete(dashboards[1] ?? DASHBOARDS[1])}>
                    Delete a dashboard
                  </Button>
                </div>
              </Panel>
              <Panel title="Toasts" subtitle="Bottom right, at most three">
                <div className={styles.demo}>
                  <Button onClick={() => toast('Refreshed 3 tables')}>Plain</Button>
                  <Button
                    onClick={() =>
                      toast('orders.csv changed on disk', {
                        action: { label: 'Refresh', run: () => toast('Refreshed 3 tables') },
                      })
                    }
                  >
                    With action
                  </Button>
                  <Button
                    onClick={() =>
                      toast(
                        'Could not read sales.csv. It is open in another program; close it and refresh.',
                        { tone: 'error' },
                      )
                    }
                  >
                    Error
                  </Button>
                  <Button
                    onClick={() => {
                      dismissSticky.current?.();
                      dismissSticky.current = toast('Watching Sales data for changes', { sticky: true });
                    }}
                  >
                    Sticky
                  </Button>
                  <Button onClick={() => toast('Copied SQL')}>Same message twice</Button>
                  <Button
                    onClick={() =>
                      toast(
                        'Refreshed 3 tables. 2 charts could not run because the column “region” is no longer in orders.csv; edit their SQL or ask for a change.',
                      )
                    }
                  >
                    Long
                  </Button>
                </div>
              </Panel>
            </div>

            <Panel title="Notes">
              <div className={styles.notes}>
                <Note>Rows that could not be read are left out of every chart.</Note>
                <Note tone="warn">
                  Skipped 2 files: notes.docx (not a data file) and budget.xlsx (password protected).
                </Note>
                <Note tone="error" action={{ label: 'Try again', run: () => toast('Asked again') }}>
                  ChatGPT did not answer within 60 seconds.
                </Note>
              </div>
            </Panel>
          </div>

          <h2 className={styles.group}>Loading</h2>
          <p>Building: progress in the sidebar, skeletons in the shape of the page.</p>
          <div className={`${styles.stack} ${styles.building}`}>
            <div className={styles.convo}>
              <div className={styles.ask}>Break revenue down by channel and month</div>
              <ol className={styles.steps}>
                <li>Read 3 tables</li>
                <li>Asked ChatGPT for a design</li>
                <li className={styles.current}>
                  <Spinner size={12} /> Running 8 queries
                </li>
              </ol>
              <div className={styles.meta}>14 s</div>
              <Note tone="error" action={{ label: 'Try again', run: () => toast('Asked again') }}>
                The answer was not valid JSON.
              </Note>
              <p className={styles.empty}>Ask a question to build a dashboard.</p>
            </div>
            <div className={styles.skeletons} aria-busy="true" aria-label="Building the dashboard">
              <div className={styles.kpis}>
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className={styles.kpi}>
                    <Skeleton width={72} height={12} radius="sm" />
                    <Skeleton width="70%" height={26} />
                    <Skeleton width={96} height={12} radius="sm" />
                  </div>
                ))}
              </div>
              <Skeleton height={180} radius="lg" />
              <div className={styles.cols}>
                <Skeleton height={140} radius="lg" />
                <Skeleton height={140} radius="lg" />
              </div>
            </div>
          </div>
        </div>
      </main>

      <Dialog
        open={dialog === 'settings'}
        onOpenChange={closeDialog}
        title="Settings"
        footer={
          <Button variant="solid" onClick={() => setDialog(null)}>
            Done
          </Button>
        }
      >
        <div className={styles.settings}>
          <section className={styles.settingsGroup}>
            <h3 className={styles.settingsTitle}>AI connections</h3>
            <div className={styles.setting}>
              <div>
                <div>ChatGPT</div>
                <div className={styles.hint}>Connected through Codex 0.98</div>
              </div>
              <Button size="sm">Sign out</Button>
            </div>
            <div className={styles.setting}>
              <div>
                <div>Claude</div>
                <div className={styles.hint}>Needs an Anthropic API key</div>
              </div>
            </div>
            <div className={styles.row}>
              <TextField type="password" aria-label="Claude API key" placeholder="API key" />
              <Button>Save</Button>
            </div>
            <div className={styles.setting}>
              <label htmlFor="settings-model">Model</label>
              <Select id="settings-model" options={MODELS} value={model} onValueChange={setModel} />
            </div>
          </section>
          <section className={styles.settingsGroup}>
            <h3 className={styles.settingsTitle}>Privacy</h3>
            <div className={styles.setting}>
              <div>
                <label htmlFor="settings-share">Share sample values</label>
                <div className={styles.hint}>
                  Sends a few example values with column names, for better dashboards.
                </div>
              </div>
              <Switch id="settings-share" checked={shareSamples} onCheckedChange={setShareSamples} />
            </div>
          </section>
          <section className={styles.settingsGroup}>
            <h3 className={styles.settingsTitle}>Appearance</h3>
            <Segmented aria-label="Appearance" options={THEMES} value={mode} onValueChange={setMode} />
          </section>
        </div>
      </Dialog>

      <Dialog
        open={dialog === 'sql'}
        onOpenChange={closeDialog}
        title="Edit SQL"
        description="Revenue against plan"
        size="lg"
        footer={
          <>
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button variant="solid" loading={running} onClick={runSql}>
              Run and save
            </Button>
          </>
        }
      >
        <div className={styles.notes}>
          <TextArea
            mono
            autoGrow
            maxRows={16}
            aria-label="SQL"
            value={sql}
            onChange={(event) => setSql(event.target.value)}
          />
          <Note tone="error">
            Binder error: column “plan” not found in targets. Check the column name and run again.
          </Note>
        </div>
      </Dialog>

      <Dialog
        open={dialog === 'data'}
        onOpenChange={closeDialog}
        title="Revenue against plan"
        description="12 rows"
        size="lg"
        flush
      >
        <MonthTable />
      </Dialog>

      <Dialog
        open={dialog === 'full'}
        onOpenChange={closeDialog}
        title="Revenue against plan"
        description="Monthly, 2024"
        size="full"
      >
        <LineChart className={styles.chartFull} />
      </Dialog>

      <Dialog
        open={dialog === 'palette'}
        onOpenChange={closeDialog}
        title="Search"
        placement="top"
        hideHeader
        flush
      >
        <div className={styles.paletteSearch}>
          <TextField
            icon={IconSearch}
            autoFocus
            aria-label="Search"
            placeholder="Search dashboards, tables and actions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className={styles.paletteList}>
          <div className={styles.paletteGroup}>Dashboards</div>
          {dashboards.map((d) => (
            <Row
              key={d.id}
              onClick={() => {
                setActiveId(d.id);
                setDialog(null);
              }}
            >
              {d.title}
            </Row>
          ))}
          <div className={styles.paletteGroup}>Actions</div>
          <Row icon={IconFolderOpen} trailing={<Kbd>Ctrl O</Kbd>} onClick={() => setDialog(null)}>
            Open a folder
          </Row>
          <Row
            icon={IconRefresh}
            onClick={() => {
              setDialog(null);
              refresh();
            }}
          >
            Refresh
          </Row>
          {query.trim() && (
            <>
              <div className={styles.paletteGroup}>Ask</div>
              <Row
                icon={IconArrowUp}
                onClick={() => {
                  setDialog(null);
                  toast(`Asked: ${query.trim()}`);
                }}
              >
                Ask: {query.trim()}
              </Row>
            </>
          )}
        </div>
      </Dialog>

      <Drawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title={drawerTable.name}
        description={`${drawerTable.rows.toLocaleString('en-US')} rows · ${drawerTable.columns} columns · ${drawerTable.source}`}
        flush
      >
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Column</th>
              <th>Type</th>
              <th className={styles.r}>Distinct</th>
              <th>Range</th>
            </tr>
          </thead>
          <tbody>
            {ORDER_COLUMNS.map(([column, type, distinct, range]) => (
              <tr key={column}>
                <td>{column}</td>
                <td className={styles.muted}>{type}</td>
                <td className={styles.r}>{distinct}</td>
                <td className={styles.muted}>{range}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Drawer>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete “${toDelete?.title ?? ''}”?`}
        body="The dashboard and its conversation are removed. Your data files are not touched."
        confirmLabel="Delete"
        danger
        onConfirm={deleteDashboard}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider>
      <Gallery />
    </UiProvider>
  </StrictMode>,
);
