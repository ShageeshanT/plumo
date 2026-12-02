import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IconLayoutSidebar } from '@tabler/icons-react';
import { IconButton } from '../../ui';
import styles from './Shell.module.css';

// Keep in step with the 900px media query in Shell.module.css.
const narrowQuery = window.matchMedia('(max-width: 900px)');

function subscribeNarrow(notify: () => void) {
  narrowQuery.addEventListener('change', notify);
  return () => narrowQuery.removeEventListener('change', notify);
}

function useNarrow(): boolean {
  return useSyncExternalStore(subscribeNarrow, () => narrowQuery.matches);
}

interface ShellProps {
  /** The sidebar's content. */
  sidebar: ReactNode;
  /**
   * Names what the main area shows (the open dashboard, or the folder). In a narrow
   * window the sidebar is an overlay, and it closes when this changes.
   */
  viewKey: string;
  /** The main area's content. Each screen lays out its own page column. */
  children: ReactNode;
}

/**
 * The window: a 296px sidebar and the main area, which scrolls. Below 900px wide the
 * sidebar becomes an overlay, opened by a button at the top of the main area and
 * closed by Escape, a click outside it, or moving to another view.
 */
export function Shell({ sidebar, viewKey, children }: ShellProps) {
  const narrow = useNarrow();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = narrow && openFor === viewKey;
  const aside = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Focus goes into the overlay when it opens and back to its button when it closes.
  useEffect(() => {
    if (open && !wasOpen.current) {
      aside.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    } else if (!open && wasOpen.current) {
      const active = document.activeElement;
      if (!active || active === document.body || aside.current?.contains(active)) toggle.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  const close = () => setOpenFor(null);

  return (
    <div className={styles.shell}>
      <aside
        id="sidebar"
        ref={aside}
        aria-label="Sidebar"
        className={[styles.side, open && styles.open, 'no-print'].filter(Boolean).join(' ')}
        onKeyDown={(event) => {
          // Menus and dialogs opened from the sidebar are portals: their Escape is their own.
          const inside = event.currentTarget.contains(event.target as Node);
          if (open && inside && event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            close();
          }
        }}
      >
        {sidebar}
      </aside>
      {open && <div className={styles.scrim} aria-hidden onClick={close} />}
      <main className={styles.main} inert={open}>
        {narrow && (
          <div className={`${styles.bar} no-print`}>
            <IconButton
              ref={toggle}
              icon={IconLayoutSidebar}
              variant="default"
              aria-label="Show sidebar"
              aria-controls="sidebar"
              aria-expanded={open}
              tooltipSide="right"
              onClick={() => setOpenFor(viewKey)}
            />
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
