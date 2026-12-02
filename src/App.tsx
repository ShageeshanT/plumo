import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  CssBaseline,
  Snackbar,
  Stack,
  Typography,
} from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { chooseFolder, command, isTauri, onEvent } from './api';
import { saveHtml } from './exports';
import { smooth } from './motion';
import { berryTheme, DEFAULT_APPEARANCE, type Appearance } from './themes';
import type {
  ConnectionStatus,
  DashboardMeta,
  DashboardView,
  FolderInfo,
  Settings,
  TableInfo,
} from './types';
import { CommandPalette, type PaletteAction } from './components/CommandPalette';
import { Connections } from './components/Connections';
import { Customization } from './components/Customization';
import { MainLayout } from './components/MainLayout';
import { Building, DashboardScreen, Welcome } from './components/Screens';
import { TablePreview } from './components/TablePreview';

const DEFAULT_SETTINGS: Settings = {
  provider: null,
  claude_model: 'claude-opus-5-5',
  codex_model: null,
  share_samples: true,
  last_folder: null,
  recent_folders: [],
  pinned_dashboards: [],
};
type Busy = '' | 'startup' | 'folder' | 'build' | 'update' | 'open' | 'refresh' | 'manage';
const prefKey = (id?: string) => `plumo.appearance.${id ?? 'home'}`;
function loadAppearance(id?: string): Partial<Appearance> {
  try {
    const parsed = JSON.parse(localStorage.getItem(prefKey(id)) ?? '{}') as Partial<Appearance>;
    const result: Partial<Appearance> = {};
    if (['Roboto', 'Inter', 'Poppins'].includes(parsed.font ?? '')) result.font = parsed.font;
    if (typeof parsed.radius === 'number' && parsed.radius >= 4 && parsed.radius <= 24)
      result.radius = parsed.radius;
    if (parsed.mode === 'light' || parsed.mode === 'dark') result.mode = parsed.mode;
    const preset = parsed.preset;
    if (preset === 'paper' || preset === 'lime' || preset === 'midnight') result.preset = preset;
    return result;
  } catch {
    return {};
  }
}

export default function App() {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [view, setView] = useState<DashboardView | null>(null);
  const [saved, setSaved] = useState<DashboardMeta[]>([]);
  const [busy, setBusy] = useState<Busy>('startup');
  const [error, setError] = useState('');
  const [chatError, setChatError] = useState('');
  const [connections, setConnections] = useState(false),
    [customization, setCustomization] = useState(false);
  const [palette, setPalette] = useState(false),
    [preview, setPreview] = useState<TableInfo | null>(null);
  const [watch, setWatch] = useState(false),
    [dragging, setDragging] = useState(false);
  const [preferences, setPreferences] = useState<Partial<Appearance>>(() => loadAppearance());
  const [toast, setToast] = useState<{ message: string; error: boolean; refresh?: boolean } | null>(null);
  const [progress, setProgress] = useState<string[]>([]),
    [folderMessage, setFolderMessage] = useState('Reading your files…');
  const [question, setQuestion] = useState(''),
    [elapsed, setElapsed] = useState(0);
  const lock = useRef(true);
  const lastRequest = useRef<{ question: string; baseId: string | null } | null>(null);
  const preset = preferences.preset ?? DEFAULT_APPEARANCE.preset;
  const appearance = useMemo<Appearance>(
    () => ({
      ...DEFAULT_APPEARANCE,
      ...preferences,
      preset,
      mode: preferences.mode ?? (preset === 'midnight' ? 'dark' : 'light'),
    }),
    [preferences, preset],
  );
  const muiTheme = useMemo(() => berryTheme(appearance), [appearance]);
  const canUndo =
    !!view && ((view.doc.versions?.length ?? 0) > 0 || !!saved.find((d) => d.id === view.doc.id)?.can_undo);
  const notify = (message: string, failed = false) => setToast({ message, error: failed });

  useEffect(() => {
    document.title = view ? `${view.doc.spec.title} · Plumo` : 'Plumo';
  }, [view?.doc.spec.title]);

  useEffect(() => {
    document.documentElement.style.colorScheme = appearance.mode;
    document.documentElement.dataset.mode = appearance.mode;
    document.documentElement.style.setProperty('--app-font', appearance.font);
  }, [appearance]);

  useEffect(() => {
    let disposed = false;
    const cleanups: (() => void)[] = [];
    const subscribe = (name: string, handler: (text: string) => void) => {
      void onEvent(name, (text) => {
        if (!disposed) handler(text);
      })
        .then((fn) => {
          if (disposed) fn();
          else cleanups.push(fn);
        })
        .catch((e) => {
          if (!disposed) notify(String(e), true);
        });
    };
    subscribe('gen-progress', (text) =>
      setProgress((previous) => (previous[previous.length - 1] === text ? previous : [...previous, text])),
    );
    subscribe('folder-progress', setFolderMessage);
    subscribe('folder-changed', (message) =>
      setToast({
        message: message ? `Files changed · ${message}` : 'Files changed',
        error: false,
        refresh: true,
      }),
    );
    void (async () => {
      try {
        const [nextSettings, nextStatus, current] = await Promise.all([
          command('get_settings'),
          command('connection_status'),
          command('current_folder'),
        ]);
        if (disposed) return;
        setSettings(nextSettings);
        setStatus(nextStatus);
        if (!(nextStatus.codex.installed && nextStatus.codex.signed_in) && !nextStatus.claude.has_key)
          setConnections(true);
        let nextFolder = current;
        if (!nextFolder && nextSettings.last_folder) {
          try {
            nextFolder = await command('open_folder', { path: nextSettings.last_folder });
          } catch {
            /* Start at Home if the previous folder is unavailable. */
          }
        }
        if (disposed) return;
        setFolder(nextFolder);
        if (nextFolder) {
          const dashboards = await command('list_dashboards');
          if (!disposed) setSaved(dashboards);
        }
      } catch (e) {
        if (!disposed) setError(String(e));
      } finally {
        if (!disposed) {
          lock.current = false;
          setBusy('');
        }
      }
    })();
    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (busy !== 'build' && busy !== 'update') return;
    const start = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  async function work(kind: Busy, action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setError('');
    setBusy(kind);
    try {
      await action();
    } catch (e) {
      setError(String(e));
      notify(String(e), true);
    } finally {
      lock.current = false;
      setBusy('');
    }
  }
  function showDashboard(next: DashboardView) {
    smooth(() => {
      setView(next);
      setPreferences(loadAppearance(next.doc.id));
    });
  }
  async function updateView(next: DashboardView) {
    smooth(() => setView(next));
    setSaved(await command('list_dashboards'));
  }
  async function mutateDashboard(action: () => Promise<DashboardView>) {
    if (lock.current) throw new Error('Please wait for the current operation to finish.');
    lock.current = true;
    setBusy('manage');
    try {
      await updateView(await action());
    } finally {
      lock.current = false;
      setBusy('');
    }
  }
  async function openFolder(path?: string) {
    await work('folder', async () => {
      const selected = path ?? (await chooseFolder());
      if (!selected || Array.isArray(selected)) return;
      setFolderMessage('Reading your files…');
      const next = await command('open_folder', { path: selected });
      const [dashboards, nextSettings] = await Promise.all([
        command('list_dashboards'),
        command('get_settings'),
      ]);
      // open_folder switches the backend's active folder; restore the UI watcher choice there.
      if (watch) await command('watch_folder', { enabled: true });
      smooth(() => {
        setFolder(next);
        setView(null);
        setSaved(dashboards);
        setSettings(nextSettings);
        setPreferences(loadAppearance());
        setPreview(null);
      });
      lastRequest.current = null;
      setQuestion('');
      setChatError('');
      notify('Folder opened');
    });
  }
  const folderOp = useRef(openFolder);
  folderOp.current = openFolder;
  useEffect(() => {
    if (!isTauri) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (event.payload.type === 'enter' || event.payload.type === 'over') setDragging(true);
          else {
            setDragging(false);
            if (event.payload.type === 'drop' && event.payload.paths[0])
              void folderOp.current(event.payload.paths[0]);
          }
        }),
      )
      .then((fn) => {
        if (disposed) fn();
        else cleanup = fn;
      })
      .catch((e) => notify(String(e), true));
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  function build(text: string, baseId: string | null = null) {
    if (!text.trim() || !folder || lock.current) return;
    lastRequest.current = { question: text.trim(), baseId };
    setQuestion(text.trim());
    setChatError('');
    setProgress([]);
    void work(baseId ? 'update' : 'build', async () => {
      let next: DashboardView;
      try {
        next = await command('generate_dashboard', { question: text.trim(), baseId });
      } catch (e) {
        setChatError(String(e));
        throw e;
      }
      showDashboard(next);
      setSaved(await command('list_dashboards'));
      notify(baseId ? 'Dashboard updated' : 'Dashboard ready');
    });
  }
  function newDashboard() {
    if (lock.current) return;
    smooth(() => {
      setView(null);
      setQuestion('');
      setError('');
      setChatError('');
      setPreferences(loadAppearance());
    });
    lastRequest.current = null;
  }
  const openDashboard = (id: string) =>
    void work('open', async () => {
      showDashboard(await command('open_dashboard', { id }));
      lastRequest.current = null;
      setQuestion('');
      setChatError('');
    });
  const refresh = () => {
    if (folder)
      void work('refresh', async () => {
        setFolder(await command('refresh_folder'));
        if (view) await updateView(await command('open_dashboard', { id: view.doc.id }));
        else setSaved(await command('list_dashboards'));
        notify('Dashboard data refreshed');
      });
  };
  const undo = () => {
    if (view && canUndo)
      void work('manage', async () => {
        await updateView(await command('undo_dashboard', { id: view.doc.id }));
        notify('Previous version restored');
      });
  };
  function exportDashboard(kind: 'pdf' | 'html') {
    if (!view || lock.current) return;
    if (kind === 'pdf') {
      const previous = document.title;
      document.title = view.doc.spec.title;
      window.print();
      document.title = previous;
    } else
      void work('manage', async () => {
        if (await saveHtml(view)) notify('Standalone HTML saved');
      });
  }
  function changeAppearance(patch: Partial<Appearance>) {
    const next = { ...preferences, ...patch };
    smooth(() => setPreferences(next));
    try {
      localStorage.setItem(prefKey(view?.doc.id), JSON.stringify(next));
    } catch {
      /* In-memory preferences remain usable. */
    }
  }
  function resetAppearance() {
    try {
      localStorage.removeItem(prefKey(view?.doc.id));
      if (view) localStorage.removeItem(`plumo.theme.${view.doc.id}`);
    } catch {
      /* Storage may be disabled. */
    }
    smooth(() => setPreferences({}));
  }
  const manage = (action: 'rename' | 'duplicate' | 'pin' | 'delete', item: DashboardMeta, title?: string) =>
    void work('manage', async () => {
      if (action === 'delete') {
        await command('delete_dashboard', { id: item.id });
        if (view?.doc.id === item.id) {
          smooth(() => {
            setView(null);
            setPreferences(loadAppearance());
            setQuestion('');
            setChatError('');
            lastRequest.current = null;
          });
        }
        setSaved(await command('list_dashboards'));
      } else if (action === 'rename') {
        setSaved(await command('rename_dashboard', { id: item.id, title: title ?? item.title }));
        if (view?.doc.id === item.id) showDashboard(await command('open_dashboard', { id: item.id }));
      } else if (action === 'duplicate') setSaved(await command('duplicate_dashboard', { id: item.id }));
      else setSaved(await command('pin_dashboard', { id: item.id, pinned: !item.pinned }));
      notify(
        {
          rename: 'Dashboard renamed',
          duplicate: 'Dashboard duplicated',
          pin: item.pinned ? 'Dashboard unpinned' : 'Dashboard pinned',
          delete: 'Dashboard deleted',
        }[action],
      );
    });
  const actions: PaletteAction[] = [
    { label: 'New dashboard', run: newDashboard, disabled: !!busy },
    { label: 'Refresh', run: refresh, disabled: !folder || !!busy },
    { label: 'Change folder', run: () => void openFolder(), disabled: !!busy },
    { label: 'Connections', run: () => setConnections(true) },
    {
      label: 'Toggle dark mode',
      run: () => changeAppearance({ mode: appearance.mode === 'dark' ? 'light' : 'dark' }),
    },
    { label: 'Export PDF', run: () => exportDashboard('pdf'), disabled: !view || !!busy },
    { label: 'Export HTML', run: () => exportDashboard('html'), disabled: !view || !!busy },
    { label: 'Undo', run: undo, disabled: !canUndo || !!busy },
  ];
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const editable = (event.target as HTMLElement)?.closest('input,textarea,[contenteditable="true"]');
      if (key === 'k') {
        event.preventDefault();
        setPalette((open) => !open);
      } else if (
        !connections &&
        !preview &&
        !customization &&
        !palette &&
        !document.querySelector('[role="dialog"]')
      ) {
        if (key === 'n') {
          event.preventDefault();
          newDashboard();
        }
        if (key === 'r') {
          event.preventDefault();
          refresh();
        }
        if (key === 'z' && !editable) {
          event.preventDefault();
          undo();
        }
        if (key === 'p' && view) {
          event.preventDefault();
          exportDashboard('pdf');
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  return (
    <ThemeProvider theme={muiTheme}>
      <CssBaseline />
      <MainLayout
        view={view}
        generating={busy === 'build' || busy === 'update'}
        pending={question}
        progress={progress}
        elapsed={elapsed}
        error={chatError}
        canUndo={canUndo}
        onSend={(text) => build(text, view?.doc.id ?? null)}
        onUndo={undo}
        onRetry={() => {
          const request = lastRequest.current;
          if (request) build(request.question, request.baseId);
        }}
        folder={folder}
        saved={saved}
        currentId={view?.doc.id}
        settings={settings}
        status={status}
        disabled={!!busy}
        watch={watch}
        onWatch={(enabled) =>
          void work('manage', async () => {
            await command('watch_folder', { enabled });
            setWatch(enabled);
            notify(enabled ? 'Watching folder for changes' : 'Folder watcher paused');
          })
        }
        onFolder={(path) => void openFolder(path)}
        onNew={newDashboard}
        onOpen={openDashboard}
        onTable={setPreview}
        onConnections={() => setConnections(true)}
        onSearch={() => setPalette(true)}
        onManage={manage}
      >
        {error && (
          <Alert
            severity="error"
            onClose={() => setError('')}
            sx={{ mb: 2 }}
            action={
              chatError && lastRequest.current && !busy ? (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    const request = lastRequest.current;
                    if (request) build(request.question, request.baseId);
                  }}
                >
                  Retry
                </Button>
              ) : undefined
            }
          >
            {error}
          </Alert>
        )}
        {busy === 'startup' || busy === 'folder' || busy === 'open' ? (
          <Stack alignItems="center" justifyContent="center" spacing={2} sx={{ minHeight: '65vh' }}>
            <CircularProgress size={32} />
            <Typography color="text.secondary">
              {busy === 'startup' ? 'Getting ready…' : busy === 'open' ? 'Opening dashboard…' : folderMessage}
            </Typography>
          </Stack>
        ) : busy === 'build' ? (
          <Building question={question} progress={progress} elapsed={elapsed} />
        ) : view ? (
          <DashboardScreen
            key={view.doc.id}
            view={view}
            folder={folder}
            appearance={appearance}
            onUndo={undo}
            onRefresh={refresh}
            onExport={exportDashboard}
            onBuild={(text) => build(text, view.doc.id)}
            onMutate={mutateDashboard}
            notify={notify}
            busy={!!busy}
            canUndo={canUndo}
          />
        ) : (
          <Welcome folder={folder} onFolder={() => void openFolder()} onBuild={build} disabled={!!busy} />
        )}
      </MainLayout>
      <Customization
        open={customization}
        onClose={() => setCustomization(false)}
        onOpen={() => setCustomization(true)}
        appearance={appearance}
        onChange={changeAppearance}
        onReset={resetAppearance}
      />
      <CommandPalette
        open={palette}
        onClose={() => setPalette(false)}
        dashboards={busy ? [] : saved}
        tables={busy ? [] : (folder?.tables ?? [])}
        actions={actions}
        onDashboard={openDashboard}
        onTable={setPreview}
        onAsk={(text) => build(text)}
        canAsk={!!folder && !busy}
      />
      <TablePreview table={preview} onClose={() => setPreview(null)} />
      {connections && (
        <Connections
          settings={settings}
          status={status}
          onStatus={setStatus}
          onSettings={async (next) => {
            setSettings(await command('save_settings', { settings: next }));
            notify('Settings saved');
          }}
          onClose={() => setConnections(false)}
        />
      )}
      <Snackbar
        key={toast?.message}
        open={!!toast}
        autoHideDuration={toast?.refresh ? null : toast?.error ? 9000 : 4500}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setToast(null);
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Alert
          variant="filled"
          severity={toast?.error ? 'error' : toast?.refresh ? 'info' : 'success'}
          onClose={() => setToast(null)}
          sx={{ maxWidth: 540, boxShadow: 8, alignItems: 'center', overflowWrap: 'anywhere' }}
          action={
            toast?.refresh ? (
              <Button
                color="inherit"
                size="small"
                disabled={!!busy}
                onClick={() => {
                  setToast(null);
                  refresh();
                }}
              >
                Refresh
              </Button>
            ) : undefined
          }
        >
          {toast?.message}
        </Alert>
      </Snackbar>
      {dragging && (
        <Box className="drop-overlay">
          <IconFolderDrop />
          <Typography variant="h2">Drop your data folder</Typography>
        </Box>
      )}
    </ThemeProvider>
  );
}

function IconFolderDrop() {
  return (
    <Box sx={{ fontSize: 48 }} aria-hidden>
      📂
    </Box>
  );
}
