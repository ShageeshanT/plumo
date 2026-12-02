// design/dashboard.html: the main-area pages fed by the demo backend (src/mock.ts),
// laid out as in the app: a 296px column at the left, the page in the scrolling area.
// The state lives in the hash, e.g. #operations/dark/failed, so a view can be linked.
import '../../styles/base.css';
import { StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { command } from '../../api';
import { saveHtml } from '../../exports';
import type { DashboardView, FolderInfo } from '../../types';
import { UiProvider, setThemeMode, toast } from '../../ui';
import { Building, DashboardScreen, Loading, Welcome } from '../Screens';
import { errorText } from './widget';
import styles from './preview.module.css';

const DASHBOARDS = [
  ['revenue-and-growth', 'Revenue and growth'],
  ['operations', 'Operations'],
  ['store-performance', 'Store performance'],
] as const;
const PAGES = [
  ['no-folder', 'Welcome without a folder'],
  ['folder', 'Welcome with the folder'],
  ['building', 'Building'],
  ['loading', 'Opening'],
] as const;
type Screen = (typeof DASHBOARDS)[number][0] | (typeof PAGES)[number][0];

interface State {
  screen: Screen;
  theme: 'light' | 'dark';
  failed: boolean;
}

function readHash(): State {
  const [screen, theme, failed] = location.hash.slice(1).split('/');
  const known = [...DASHBOARDS, ...PAGES].some(([id]) => id === screen);
  return {
    screen: known ? (screen as Screen) : 'revenue-and-growth',
    theme: theme === 'dark' ? 'dark' : 'light',
    failed: failed === 'failed',
  };
}

// Themes switch through the app's own store, which saves the choice; give the app its
// saved choice back when the harness closes. The key is src/ui/theme.ts's.
const THEME_KEY = 'plumo.theme';
const savedTheme = (() => {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
})();
addEventListener('pagehide', () => {
  try {
    if (savedTheme === null) localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, savedTheme);
  } catch {
    /* Nothing was saved, so there is nothing to put back. */
  }
});

const writeHash = (state: State) =>
  history.replaceState(null, '', `#${state.screen}/${state.theme}${state.failed ? '/failed' : ''}`);

/** Breaks the finding, the first key figure and the second panel, to show how failures read. */
function withFailures(view: DashboardView): DashboardView {
  const widgets = view.doc.spec.widgets;
  const panels = widgets.filter((w) => w.type !== 'kpi' && w.type !== 'hero');
  const broken = new Set(
    [widgets.find((w) => w.type === 'hero'), widgets.find((w) => w.type === 'kpi'), panels[1]].map(
      (w) => w?.id,
    ),
  );
  return {
    ...view,
    data: view.data.map((item) =>
      broken.has(item.id)
        ? {
            ...item,
            result: null,
            trend: null,
            error:
              'Binder Error: Referenced column "revenue_2024" not found in FROM clause. Candidate bindings: "revenue".',
          }
        : item,
    ),
  };
}

function Preview() {
  const [state, setState] = useState(readHash);
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [view, setView] = useState<DashboardView | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const update = (next: Partial<State>) => {
    const merged = { ...state, ...next };
    setState(merged);
    writeHash(merged);
  };

  useEffect(() => setThemeMode(state.theme), [state.theme]);

  useEffect(() => {
    void command('open_folder', { path: 'C:\\Users\\demo\\Documents\\Sales data' }).then(setFolder);
  }, []);

  const dashboardId = DASHBOARDS.find(([id]) => id === state.screen)?.[0] ?? null;
  useEffect(() => {
    if (!dashboardId) return;
    let current = true;
    setView(null);
    void command('open_dashboard', { id: dashboardId }).then((next) => current && setView(next));
    return () => {
      current = false;
    };
  }, [dashboardId]);

  const notify = useCallback((message: string, error = false) => {
    toast(message, { tone: error ? 'error' : 'default' });
  }, []);

  const onMutate = useCallback(async (action: () => Promise<DashboardView>) => {
    if (busyRef.current) throw new Error('Wait for the current change to finish.');
    busyRef.current = true;
    setBusy(true);
    try {
      setView(await action());
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const run = (action: () => Promise<DashboardView>, done: string) =>
    onMutate(action).then(
      () => notify(done),
      (error) => notify(errorText(error), true),
    );

  let page;
  if (state.screen === 'folder' && !folder) {
    page = <Loading text="Opening Sales data" />;
  } else if (state.screen === 'no-folder' || state.screen === 'folder') {
    page = (
      <Welcome
        folder={state.screen === 'folder' ? folder : null}
        onFolder={() => update({ screen: 'folder' })}
        onBuild={(text) => notify(`Asked: ${text}`)}
        onTable={(table) => notify(`The preview of ${table.name} opens here`)}
        disabled={false}
      />
    );
  } else if (state.screen === 'building') {
    page = <Building question="Show revenue, growth and targets" progress={[]} elapsed={12} />;
  } else if (state.screen === 'loading' || !view) {
    page = <Loading text="Opening Revenue and growth" />;
  } else {
    page = (
      <DashboardScreen
        view={state.failed ? withFailures(view) : view}
        folder={folder}
        busy={busy}
        canUndo={view.doc.versions.length > 0}
        onUndo={() =>
          void run(() => command('undo_dashboard', { id: view.doc.id }), 'Restored the previous version')
        }
        onRefresh={() =>
          void run(() => command('open_dashboard', { id: view.doc.id }), 'Refreshed the dashboard')
        }
        onExport={(kind) => {
          if (kind === 'pdf') window.print();
          else void saveHtml(view).then((saved) => saved && notify('Saved the HTML file'));
        }}
        onBuild={(text) => notify(`Asked: ${text}`)}
        onMutate={onMutate}
        notify={notify}
      />
    );
  }

  return (
    <div className={styles.window}>
      <div className={`${styles.titlebar} no-print`}>Plumo</div>
      <div className={styles.app}>
        <aside className={`${styles.side} no-print`} aria-label="Preview controls">
          <Group label="Dashboards">
            {DASHBOARDS.map(([id, name]) => (
              <Choice key={id} active={state.screen === id} onClick={() => update({ screen: id })}>
                {name}
              </Choice>
            ))}
          </Group>
          <Group label="Pages">
            {PAGES.map(([id, name]) => (
              <Choice key={id} active={state.screen === id} onClick={() => update({ screen: id })}>
                {name}
              </Choice>
            ))}
          </Group>
          <Group label="Theme">
            {(['light', 'dark'] as const).map((theme) => (
              <Choice key={theme} active={state.theme === theme} onClick={() => update({ theme })}>
                {theme === 'light' ? 'Light' : 'Dark'}
              </Choice>
            ))}
          </Group>
          <Group label="Data">
            <Choice active={state.failed} onClick={() => update({ failed: !state.failed })}>
              Failed queries
            </Choice>
          </Group>
        </aside>
        <main className={styles.main}>{page}</main>
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.group} role="group" aria-label={label}>
      <div className={styles.label}>{label}</div>
      {children}
    </div>
  );
}

function Choice({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button type="button" className={styles.choice} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UiProvider>
      <Preview />
    </UiProvider>
  </StrictMode>,
);
