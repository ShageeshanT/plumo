import { useEffect, useRef, useState, type ReactNode } from 'react';
import { answeringAi } from './ai';
import { chooseFolder, command, isTauri, onEvent } from './api';
import { saveHtml } from './exports';
import { basename, plural } from './format';
import { smooth } from './motion';
import { toast, useTheme } from './ui';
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
import { SetupPage } from './components/local/SetupPage';
import { useLocalAi } from './components/local/useLocalAi';
import { Building, DashboardScreen, Welcome } from './components/Screens';
import { TablePreview } from './components/TablePreview';
import { Composer } from './components/shell/Composer';
import type { DashboardAction } from './components/shell/DashboardList';
import { DropOverlay, PageError, PageLoading } from './components/shell/PageStatus';
import { ScreenBoundary } from './components/shell/ScreenBoundary';
import { Shell } from './components/shell/Shell';
import { Sidebar } from './components/shell/Sidebar';
import { Thread } from './components/shell/Thread';

const DEFAULT_SETTINGS: Settings = {
  provider: null,
  claude_model: 'claude-opus-5-5',
  codex_model: null,
  share_samples: true,
  last_folder: null,
  recent_folders: [],
  pinned_dashboards: [],
  external: null,
  local_prompt_dismissed: false,
};
type Busy = '' | 'startup' | 'folder' | 'build' | 'update' | 'open' | 'refresh' | 'manage';

const notify = (message: string, failed = false) => {
  toast(message, { tone: failed ? 'error' : 'default' });
};

export default function App() {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [folder, setFolder] = useState<FolderInfo | null>(null);
  const [view, setView] = useState<DashboardView | null>(null);
  const [saved, setSaved] = useState<DashboardMeta[]>([]);
  const [busy, setBusy] = useState<Busy>('startup');
  const [error, setError] = useState('');
  const [chatError, setChatError] = useState('');
  const [connections, setConnections] = useState(false);
  /** The private AI's setup page fills the main area (first run, or asked for from the composer). */
  const [setup, setSetup] = useState(false);
  /** The private AI was set up in this session: the no-folder page says so. */
  const [aiReady, setAiReady] = useState(false);
  const [palette, setPalette] = useState(false);
  const [preview, setPreview] = useState<TableInfo | null>(null);
  const [watch, setWatch] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [folderMessage, setFolderMessage] = useState('Reading the files…');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const lock = useRef(true);
  const lastRequest = useRef<{ question: string; baseId: string | null } | null>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const dismissChanged = useRef<(() => void) | null>(null);
  const theme = useTheme();
  const local = useLocalAi({
    status: status?.local ?? null,
    onStatus: (next) => setStatus((previous) => (previous ? { ...previous, local: next } : previous)),
    onFinished: (stage) => {
      if (stage === 'done') void finishSetup();
    },
  });
  const canUndo =
    !!view && ((view.doc.versions?.length ?? 0) > 0 || !!saved.find((d) => d.id === view.doc.id)?.can_undo);

  // Handlers registered once (backend events, drag and drop) call the current functions through this.
  const latest = useRef({ refresh, openFolder });
  useEffect(() => {
    latest.current = { refresh, openFolder };
  });

  useEffect(() => {
    document.title = view ? `${view.doc.spec.title} · Plumo` : 'Plumo';
  }, [view?.doc.spec.title]);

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
    subscribe('folder-changed', (message) => {
      dismissChanged.current?.();
      dismissChanged.current = toast(message || 'Files changed', {
        sticky: true,
        action: { label: 'Refresh', run: () => latest.current.refresh() },
      });
    });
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
        // Before anything else, the first launch offers the private AI.
        setSetup(!nextStatus.local.ready && !nextSettings.local_prompt_dismissed);
        let nextFolder = current;
        if (!nextFolder && nextSettings.last_folder) {
          try {
            nextFolder = await command('open_folder', { path: nextSettings.last_folder });
          } catch {
            /* Start with no folder if the previous one is unavailable. */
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
    smooth(() => setView(next));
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
      setFolderMessage('Reading the files…');
      const next = await command('open_folder', { path: selected });
      const [dashboards, nextSettings] = await Promise.all([
        command('list_dashboards'),
        command('get_settings'),
      ]);
      // open_folder switches the backend's active folder; restore the UI watcher choice there.
      if (watch) await command('watch_folder', { enabled: true });
      dismissChanged.current?.();
      smooth(() => {
        setSetup(false);
        setFolder(next);
        setView(null);
        setSaved(dashboards);
        setSettings(nextSettings);
        setPreview(null);
      });
      lastRequest.current = null;
      setQuestion('');
      setChatError('');
      notify(`Opened ${basename(next.path)}`);
    });
  }

  function build(text: string, baseId: string | null = null) {
    if (!text.trim() || !folder || lock.current) return;
    lastRequest.current = { question: text.trim(), baseId };
    setQuestion(text.trim());
    setChatError('');
    setProgress([]);
    setSetup(false);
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
  function retry() {
    const request = lastRequest.current;
    if (request) build(request.question, request.baseId);
  }
  function newDashboard() {
    if (lock.current) return;
    smooth(() => {
      setSetup(false);
      setView(null);
      setQuestion('');
      setError('');
      setChatError('');
    });
    lastRequest.current = null;
    requestAnimationFrame(() => composer.current?.focus());
  }
  function openDashboard(id: string) {
    setOpeningId(id);
    setSetup(false);
    void work('open', async () => {
      showDashboard(await command('open_dashboard', { id }));
      lastRequest.current = null;
      setQuestion('');
      setChatError('');
    });
  }
  function showSetup() {
    smooth(() => setSetup(true));
  }
  /** "Use another AI": the prompt is answered, and Settings opens at the AI section, which comes first. */
  async function useAnotherAi() {
    smooth(() => setSetup(false));
    setConnections(true);
    try {
      setSettings(await command('save_settings', { settings: { ...settings, local_prompt_dismissed: true } }));
    } catch (e) {
      notify(String(e), true);
    }
  }
  /** The download finished: the private AI is chosen, and Plumo moves on to opening a folder. */
  async function finishSetup() {
    try {
      setSettings(
        await command('save_settings', {
          settings: { ...settings, provider: 'local', local_prompt_dismissed: true },
        }),
      );
    } catch (e) {
      notify(String(e), true);
    }
    smooth(() => {
      setSetup(false);
      setAiReady(true);
    });
    // Without a folder, the page that follows says so itself.
    if (folder) notify('Private AI is ready');
  }

  function refresh() {
    if (!folder) return;
    dismissChanged.current?.();
    void work('refresh', async () => {
      const next = await command('refresh_folder');
      setFolder(next);
      if (view) await updateView(await command('open_dashboard', { id: view.doc.id }));
      else setSaved(await command('list_dashboards'));
      notify(`Refreshed ${plural(next.tables.length, 'table')}`);
    });
  }
  function undo() {
    if (view && canUndo)
      void work('manage', async () => {
        await updateView(await command('undo_dashboard', { id: view.doc.id }));
        notify('Previous version restored');
      });
  }
  function exportDashboard(kind: 'pdf' | 'html') {
    if (!view || lock.current) return;
    if (kind === 'pdf') {
      const previous = document.title;
      document.title = view.doc.spec.title;
      window.print();
      document.title = previous;
    } else
      void work('manage', async () => {
        if (await saveHtml(view)) notify('Saved the HTML file');
      });
  }
  function watchFolder(enabled: boolean) {
    void work('manage', async () => {
      await command('watch_folder', { enabled });
      setWatch(enabled);
      notify(enabled ? 'Watching the folder for changes' : 'Stopped watching the folder');
    });
  }
  const manage = (action: DashboardAction, item: DashboardMeta, title?: string) =>
    work('manage', async () => {
      if (action === 'delete') {
        await command('delete_dashboard', { id: item.id });
        if (view?.doc.id === item.id) {
          smooth(() => {
            setView(null);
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
          delete: `Deleted “${item.title}”`,
        }[action],
      );
    });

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
              void latest.current.openFolder(event.payload.paths[0]);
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

  const actions: PaletteAction[] = [
    { label: 'New dashboard', run: newDashboard, disabled: !!busy },
    { label: 'Refresh', run: refresh, disabled: !folder || !!busy },
    { label: 'Change folder', run: () => void openFolder(), disabled: !!busy },
    { label: 'Settings', run: () => setConnections(true) },
    { label: 'Set up private AI', run: showSetup, disabled: !status || status.local.ready },
    { label: 'Connections', run: () => setConnections(true) },
    { label: 'Use light theme', run: () => theme.setMode('light'), disabled: theme.mode === 'light' },
    { label: 'Use dark theme', run: () => theme.setMode('dark'), disabled: theme.mode === 'dark' },
    { label: 'Use system theme', run: () => theme.setMode('system'), disabled: theme.mode === 'system' },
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
        !palette &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]')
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

  const building = busy === 'build' || busy === 'update';
  const canRetry = !!chatError && !!lastRequest.current && !busy;
  const openingTitle = saved.find((d) => d.id === openingId)?.title;
  const answer = status ? answeringAi(settings, status) : null;
  const percent = local.fraction === null ? '' : ` · ${Math.floor(local.fraction * 100)}%`;
  const aiText = !status
    ? undefined
    : local.installing
      ? answer
        ? `${answer.label} until private AI is ready`
        : `Setting up private AI${percent}`
      : (answer?.label ??
        ((settings.provider ?? 'local') === 'local' ? 'Set up private AI' : 'Choose an AI in Settings'));
  const openAi = () =>
    status && !status.local.ready && (local.installing || !answer) ? showSetup() : setConnections(true);

  let content: ReactNode;
  if (busy === 'startup') content = <PageLoading label="Starting" />;
  else if (busy === 'folder') content = <PageLoading label={folderMessage} />;
  else if (busy === 'open')
    content = <PageLoading label={openingTitle ? `Opening ${openingTitle}` : 'Opening the dashboard'} />;
  else if (busy === 'build') content = <Building question={question} progress={progress} elapsed={elapsed} />;
  else if (setup && status)
    content = <SetupPage local={local} status={status.local} onUseAnother={() => void useAnotherAi()} />;
  else if (view)
    content = (
      <DashboardScreen
        key={view.doc.id}
        view={view}
        folder={folder}
        onUndo={undo}
        onRefresh={refresh}
        onExport={exportDashboard}
        onBuild={(text) => build(text, view.doc.id)}
        onMutate={mutateDashboard}
        notify={notify}
        busy={!!busy}
        canUndo={canUndo}
      />
    );
  else
    content = (
      <Welcome
        folder={folder}
        onFolder={() => void openFolder()}
        onBuild={build}
        onTable={setPreview}
        disabled={!!busy}
        aiReady={aiReady}
      />
    );

  return (
    <>
      <Shell
        viewKey={setup ? 'setup' : (view?.doc.id ?? folder?.path ?? '')}
        sidebar={
          <Sidebar
            folder={folder}
            recentFolders={settings.recent_folders ?? []}
            watching={watch}
            dashboards={saved}
            activeId={view?.doc.id ?? null}
            disabled={!!busy}
            onOpenFolder={(path) => void openFolder(path)}
            onWatch={watchFolder}
            onSettings={() => setConnections(true)}
            onSearch={() => setPalette(true)}
            onNewDashboard={newDashboard}
            onOpenDashboard={openDashboard}
            onManage={manage}
            onTable={setPreview}
          >
            <Thread
              view={view}
              tables={folder?.tables ?? []}
              hasFolder={!!folder}
              pending={question}
              building={building}
              progress={progress}
              elapsed={elapsed}
              error={chatError}
              canUndo={canUndo}
              disabled={!!busy}
              onAsk={(text) => build(text, view?.doc.id ?? null)}
              onUndo={undo}
              onRetry={retry}
            />
            <Composer
              ref={composer}
              draftKey={view?.doc.id ?? ''}
              placeholder={view ? 'Ask for a change' : 'Ask about your data'}
              ai={aiText}
              disabled={!folder}
              busy={!!busy}
              onSend={(text) => build(text, view?.doc.id ?? null)}
              onAi={openAi}
            />
          </Sidebar>
        }
      >
        {error && (
          <PageError
            message={error}
            action={
              canRetry ? { label: 'Try again', run: retry } : { label: 'Dismiss', run: () => setError('') }
            }
          />
        )}
        <ScreenBoundary resetKey={`${busy}:${setup}:${view?.doc.id ?? folder?.path ?? ''}`}>{content}</ScreenBoundary>
      </Shell>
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
          local={local}
          onStatus={setStatus}
          onSettings={async (next) => {
            setSettings(await command('save_settings', { settings: next }));
            notify('Settings saved');
          }}
          onClose={() => setConnections(false)}
        />
      )}
      {dragging && <DropOverlay />}
    </>
  );
}
