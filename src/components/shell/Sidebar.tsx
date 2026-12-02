import type { ReactNode } from 'react';
import { IconSearch, IconSettings } from '@tabler/icons-react';
import { IconButton, Kbd, Row } from '../../ui';
import type { DashboardMeta, FolderInfo, TableInfo } from '../../types';
import { DashboardList, type DashboardAction } from './DashboardList';
import { FolderMenu } from './FolderMenu';
import { TableList } from './TableList';
import styles from './Sidebar.module.css';

interface SidebarProps {
  folder: FolderInfo | null;
  recentFolders: string[];
  watching: boolean;
  dashboards: DashboardMeta[];
  activeId: string | null;
  /** Something is running; actions that would start another wait. */
  disabled: boolean;
  onOpenFolder: (path?: string) => void;
  onWatch: (enabled: boolean) => void;
  onSettings: () => void;
  onSearch: () => void;
  onNewDashboard: () => void;
  onOpenDashboard: (id: string) => void;
  onManage: (action: DashboardAction, item: DashboardMeta, title?: string) => Promise<void>;
  onTable: (table: TableInfo) => void;
  /** The conversation and the composer, which fill the rest of the height. */
  children: ReactNode;
}

/** The sidebar's content, top to bottom: folder, search, dashboards, tables, then the conversation. */
export function Sidebar({
  folder,
  recentFolders,
  watching,
  dashboards,
  activeId,
  disabled,
  onOpenFolder,
  onWatch,
  onSettings,
  onSearch,
  onNewDashboard,
  onOpenDashboard,
  onManage,
  onTable,
  children,
}: SidebarProps) {
  return (
    <>
      <div className={styles.head}>
        <div className={styles.top}>
          <FolderMenu
            folder={folder}
            recent={recentFolders}
            watching={watching}
            disabled={disabled}
            onOpen={onOpenFolder}
            onWatch={onWatch}
          />
          <IconButton icon={IconSettings} aria-label="Settings" onClick={onSettings} />
        </div>
        <Row icon={IconSearch} trailing={<Kbd>Ctrl K</Kbd>} onClick={onSearch}>
          Search
        </Row>
      </div>
      {folder && (
        <nav className={styles.nav} aria-label="Dashboards and tables">
          <DashboardList
            dashboards={dashboards}
            activeId={activeId}
            disabled={disabled}
            onNew={onNewDashboard}
            onOpen={onOpenDashboard}
            onManage={onManage}
          />
          {folder.tables.length > 0 && <TableList tables={folder.tables} onTable={onTable} />}
        </nav>
      )}
      <div className={styles.rule} />
      {children}
    </>
  );
}
