import { useEffect, useRef, useState } from 'react';
import {
  IconCopy,
  IconDots,
  IconPencil,
  IconPin,
  IconPinnedOff,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';
import { ConfirmDialog, IconButton, Menu, MenuItem, MenuSeparator, Row, SectionLabel } from '../../ui';
import type { DashboardMeta } from '../../types';
import styles from './DashboardList.module.css';
import section from './section.module.css';

export type DashboardAction = 'rename' | 'duplicate' | 'pin' | 'delete';

interface DashboardListProps {
  /** Newest first, as list_dashboards returns them; pinned ones are moved to the top here. */
  dashboards: DashboardMeta[];
  activeId: string | null;
  disabled: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
  /** Settles once the change is saved, or has failed and been reported. */
  onManage: (action: DashboardAction, item: DashboardMeta, title?: string) => Promise<void>;
}

/** The Dashboards section of the sidebar: a "+" button and one row per saved dashboard. */
export function DashboardList({
  dashboards,
  activeId,
  disabled,
  onNew,
  onOpen,
  onManage,
}: DashboardListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DashboardMeta | null>(null);
  const [confirming, setConfirming] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const deleted = useRef(false);

  const sorted = [...dashboards].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const rowButton = (id: string) =>
    list.current?.querySelector<HTMLElement>(`[data-dashboard="${CSS.escape(id)}"]`) ?? null;

  // Keep the open dashboard in view when it changes from elsewhere (the palette, a new build).
  useEffect(() => {
    if (activeId) rowButton(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const stopEditing = (id: string, refocus: boolean) => {
    setEditingId(null);
    if (refocus) requestAnimationFrame(() => rowButton(id)?.focus());
  };

  const askToDelete = (item: DashboardMeta) => {
    setToDelete(item);
    setConfirming(true);
  };

  // The deleted row held the menu that opened the dialog, so focus needs a new home.
  const closeConfirm = (open: boolean) => {
    setConfirming(open);
    if (open || !deleted.current) return;
    deleted.current = false;
    setTimeout(() =>
      (list.current?.querySelector<HTMLElement>('[data-dashboard]') ?? newButton.current)?.focus(),
    );
  };

  return (
    <div className={section.group}>
      <SectionLabel
        className={section.label}
        action={
          <IconButton
            ref={newButton}
            icon={IconPlus}
            size="xs"
            aria-label="New dashboard"
            disabled={disabled}
            onClick={onNew}
          />
        }
      >
        Dashboards
      </SectionLabel>
      <div ref={list}>
        {sorted.length === 0 && <p className={styles.empty}>No dashboards yet</p>}
        {sorted.map((item) =>
          item.id === editingId ? (
            <RenameField
              key={item.id}
              item={item}
              onRename={(title) => onManage('rename', item, title)}
              onDone={(refocus) => stopEditing(item.id, refocus)}
            />
          ) : (
            <Row
              key={item.id}
              data-dashboard={item.id}
              active={item.id === activeId}
              disabled={disabled}
              onClick={() => item.id !== activeId && onOpen(item.id)}
              trailing={
                item.pinned ? <IconPin size={14} stroke={1.6} role="img" aria-label="Pinned" /> : undefined
              }
              actions={
                <Menu
                  trigger={
                    <IconButton
                      icon={IconDots}
                      size="xs"
                      aria-label={`Options for ${item.title}`}
                      tooltip="Options"
                      disabled={disabled}
                    />
                  }
                >
                  <MenuItem icon={IconPencil} onSelect={() => setEditingId(item.id)}>
                    Rename
                  </MenuItem>
                  <MenuItem icon={IconCopy} onSelect={() => void onManage('duplicate', item)}>
                    Duplicate
                  </MenuItem>
                  <MenuItem
                    icon={item.pinned ? IconPinnedOff : IconPin}
                    onSelect={() => void onManage('pin', item)}
                  >
                    {item.pinned ? 'Unpin' : 'Pin'}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={IconTrash} danger onSelect={() => askToDelete(item)}>
                    Delete
                  </MenuItem>
                </Menu>
              }
            >
              {item.title}
            </Row>
          ),
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={closeConfirm}
        title={`Delete “${toDelete?.title ?? ''}”?`}
        body="The dashboard and its earlier versions are removed. Your data files stay as they are."
        confirmLabel="Delete"
        danger
        onConfirm={async () => {
          if (!toDelete) return;
          await onManage('delete', toDelete);
          deleted.current = true;
        }}
      />
    </div>
  );
}

interface RenameFieldProps {
  item: DashboardMeta;
  onRename: (title: string) => Promise<void>;
  /** `refocus` is true when the edit ended from the keyboard, so focus goes back to the row. */
  onDone: (refocus: boolean) => void;
}

/** The row, edited in place: Enter saves, Escape cancels, and leaving the field saves. */
function RenameField({ item, onRename, onDone }: RenameFieldProps) {
  const [title, setTitle] = useState(item.title);
  const [saving, setSaving] = useState(false);
  const settled = useRef(false);

  const finish = async (save: boolean, refocus: boolean) => {
    if (settled.current) return;
    settled.current = true;
    const next = title.trim();
    if (save && next && next !== item.title) {
      setSaving(true);
      await onRename(next);
    }
    onDone(refocus);
  };

  return (
    <input
      autoFocus
      className={styles.input}
      aria-label={`Rename ${item.title}`}
      value={title}
      readOnly={saving}
      aria-busy={saving || undefined}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setTitle(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        // Handled here: the narrow-window sidebar would otherwise close on Escape.
        event.preventDefault();
        void finish(event.key === 'Enter', true);
      }}
      onBlur={() => void finish(true, false)}
    />
  );
}
