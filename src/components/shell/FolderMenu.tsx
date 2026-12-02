import type { ComponentPropsWithRef } from 'react';
import { IconFolder, IconFolderOpen, IconSelector } from '@tabler/icons-react';
import { Menu, MenuItem, MenuLabel, MenuSeparator, MenuSwitchItem, Tooltip, iconProps } from '../../ui';
import { basename, plural } from '../../format';
import type { FolderInfo } from '../../types';
import styles from './FolderMenu.module.css';

interface FolderMenuProps {
  folder: FolderInfo | null;
  /** settings.recent_folders, most recent first. The open folder is left out of the menu. */
  recent: string[];
  watching: boolean;
  disabled: boolean;
  /** Opens the given folder, or the folder picker without one. */
  onOpen: (path?: string) => void;
  onWatch: (enabled: boolean) => void;
}

/** The folder button at the top of the sidebar and its menu. */
export function FolderMenu({ folder, recent, watching, disabled, onOpen, onWatch }: FolderMenuProps) {
  const others = recent.filter((path) => !folder || !samePath(path, folder.path));
  const labels = recentLabels(others);
  return (
    <Menu trigger={<FolderButton folder={folder} />}>
      {others.length > 0 && (
        <>
          <MenuLabel>Recent folders</MenuLabel>
          {others.map((path, i) => (
            <MenuItem key={path} icon={IconFolder} disabled={disabled} onSelect={() => onOpen(path)}>
              {labels[i]}
            </MenuItem>
          ))}
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={IconFolderOpen} disabled={disabled} onSelect={() => onOpen()}>
        {folder ? 'Open another folder…' : 'Open a folder…'}
      </MenuItem>
      {folder && (
        <>
          <MenuSeparator />
          <MenuSwitchItem checked={watching} disabled={disabled} onCheckedChange={onWatch}>
            Watch for changes
          </MenuSwitchItem>
        </>
      )}
    </Menu>
  );
}

interface FolderButtonProps extends ComponentPropsWithRef<'button'> {
  folder: FolderInfo | null;
}

/** The menu trigger. It forwards the trigger's props to the button, as IconButton does. */
function FolderButton({ folder, ...rest }: FolderButtonProps) {
  const button = (
    <button type="button" {...rest} className={styles.folder}>
      <IconFolder {...iconProps} aria-hidden />
      <span className={styles.text}>
        <b>{folder ? basename(folder.path) : 'No folder open'}</b>
        <small>{folder ? summary(folder) : 'Open a folder to start'}</small>
      </span>
      <IconSelector {...iconProps} aria-hidden className={styles.selector} />
    </button>
  );
  // The full path, with break points after each separator so a deep path wraps.
  const path = folder?.path.replace(/([\\/])/g, '$1​');
  return (
    <Tooltip content={path} side="right">
      {button}
    </Tooltip>
  );
}

function summary(folder: FolderInfo): string {
  const files = new Set(folder.tables.map((table) => table.source)).size;
  const rows = folder.tables.reduce((sum, table) => sum + table.rows, 0);
  return `${plural(files, 'file')} · ${plural(rows, 'row')}`;
}

function samePath(a: string, b: string): boolean {
  const normal = (path: string) => path.replace(/[\\/]+$/, '').toLowerCase();
  return normal(a) === normal(b);
}

/** Folder names, with the parent folder added where two share a name ("Data · Desktop"). */
function recentLabels(paths: string[]): string[] {
  const names = paths.map(basename);
  return paths.map((path, i) => {
    if (names.indexOf(names[i]) === names.lastIndexOf(names[i])) return names[i];
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts.length > 1 ? `${names[i]} · ${parts[parts.length - 2]}` : names[i];
  });
}
