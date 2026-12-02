import { useEffect, useMemo, useRef, useState } from 'react';
import {
  IconArrowBackUp,
  IconDots,
  IconDownload,
  IconFileTypeHtml,
  IconFileTypePdf,
  IconRefresh,
} from '@tabler/icons-react';
import { basename, plural, timeAgo } from '../../format';
import { layoutCells } from '../../layout';
import type { DashboardView, FolderInfo } from '../../types';
import { Button, IconButton, Menu, MenuItem } from '../../ui';
import { Finding } from './Finding';
import { KeyFigures } from './KeyFigures';
import { Page } from './Page';
import { WidgetPanel } from './WidgetPanel';
import { ActionsContext, type DashboardActions } from './widget';
import styles from './DashboardPage.module.css';

export interface DashboardScreenProps {
  view: DashboardView;
  folder: FolderInfo | null;
  onUndo: () => void;
  onRefresh: () => void;
  onExport: (kind: 'pdf' | 'html') => void;
  /** Kept for the shell's contract; questions are asked in the sidebar. */
  onBuild: (text: string) => void;
  /** Runs a change that returns the new view; rejects with the backend's error. */
  onMutate: (action: () => Promise<DashboardView>) => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  busy: boolean;
  canUndo: boolean;
}

/** "Sales data · 4 charts · updated 4 minutes ago", kept true by its own half-minute clock. */
function Meta({ folder, charts, updated }: { folder: string; charts: number; updated: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className={styles.meta}>
      {[folder, plural(charts, 'chart'), `updated ${timeAgo(updated)}`].join(' · ')}
    </p>
  );
}

/**
 * The dashboard page: header, the finding, the key figures strip, then every other
 * widget in a panel on a 12-column grid.
 */
export function DashboardScreen({
  view,
  folder,
  onUndo,
  onRefresh,
  onExport,
  onMutate,
  notify,
  busy,
  canUndo,
}: DashboardScreenProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const { spec } = view.doc;
  const dataFor = (id: string) => view.data.find((item) => item.id === id);
  const hero = spec.widgets.find((widget) => widget.type === 'hero');
  const figures = spec.widgets.filter((widget) => widget.type === 'kpi');
  const cells = layoutCells(spec.widgets);

  const actions = useMemo<DashboardActions>(
    () => ({
      dashboardId: view.doc.id,
      busy,
      notify,
      onMutate,
      // The removed panel took its menu with it; the page title is the next sensible place.
      onRemoved: () => setTimeout(() => titleRef.current?.focus({ preventScroll: true })),
    }),
    [view.doc.id, busy, notify, onMutate],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <Page aria-busy={busy || undefined}>
        <header className={styles.head}>
          <div className={styles.heading}>
            <h1 ref={titleRef} tabIndex={-1}>
              {spec.title}
            </h1>
            <Meta
              folder={basename(folder?.path ?? view.doc.folder)}
              charts={cells.length}
              updated={view.doc.updated_ms}
            />
          </div>
          <HeaderActions
            busy={busy}
            canUndo={canUndo}
            onRefresh={onRefresh}
            onExport={onExport}
            onUndo={onUndo}
          />
        </header>

        <Finding hero={hero} data={hero && dataFor(hero.id)} summary={spec.summary} />
        <KeyFigures widgets={figures} data={dataFor} />

        {cells.length > 0 && (
          <div className={figures.length ? styles.grid : `${styles.grid} ${styles.loose}`}>
            {cells.map(({ widget, span }) => (
              <WidgetPanel key={widget.id} widget={widget} data={dataFor(widget.id)} span={span} />
            ))}
          </div>
        )}

        {!cells.length && !figures.length && (
          <p className={styles.empty}>
            Nothing is left on this dashboard. Undo brings back the last change, or ask for something new in
            the sidebar.
          </p>
        )}
      </Page>
    </ActionsContext.Provider>
  );
}

function HeaderActions({
  busy,
  canUndo,
  onRefresh,
  onExport,
  onUndo,
}: Pick<DashboardScreenProps, 'busy' | 'canUndo' | 'onRefresh' | 'onExport' | 'onUndo'>) {
  // Refresh shows its own spinner while the work it started runs, and keeps focus.
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (!busy) setRefreshing(false);
  }, [busy]);

  return (
    <div className={`${styles.actions} no-print`}>
      <Button
        icon={IconRefresh}
        loading={busy && refreshing}
        disabled={busy && !refreshing}
        onClick={() => {
          setRefreshing(true);
          onRefresh();
        }}
      >
        Refresh
      </Button>
      <Menu trigger={<Button icon={IconDownload}>Export</Button>} align="end">
        <MenuItem icon={IconFileTypePdf} onSelect={() => onExport('pdf')}>
          PDF
        </MenuItem>
        <MenuItem icon={IconFileTypeHtml} onSelect={() => onExport('html')}>
          HTML file
        </MenuItem>
      </Menu>
      <Menu
        trigger={<IconButton icon={IconDots} variant="default" aria-label="More" tooltip="More" />}
        align="end"
      >
        <MenuItem icon={IconArrowBackUp} disabled={!canUndo || busy} onSelect={onUndo}>
          Undo the last change
        </MenuItem>
      </Menu>
    </div>
  );
}
