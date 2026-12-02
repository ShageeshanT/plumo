import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { IconSearch } from '@tabler/icons-react';
import { Dialog, Kbd, TextField } from '../ui';
import { cx } from '../ui/util';
import { plural, timeAgo } from '../format';
import type { DashboardMeta, TableInfo } from '../types';
import styles from './CommandPalette.module.css';

export interface PaletteAction {
  label: string;
  run: () => void;
  disabled?: boolean;
}

interface Item {
  id: string;
  label: string;
  /** Quiet text at the right: a row count, when a dashboard was last updated. */
  detail?: string;
  disabled?: boolean;
  run: () => void;
}
interface Group {
  name: string;
  items: Item[];
}

interface PaletteProps {
  onClose: () => void;
  dashboards: DashboardMeta[];
  tables: TableInfo[];
  actions: PaletteAction[];
  onDashboard: (id: string) => void;
  onTable: (table: TableInfo) => void;
  onAsk: (text: string) => void;
  canAsk: boolean;
}

const GROUP_LIMIT = 12;

/** Fuzzy match of a query against a label: 0 means no match, higher is better. */
function score(query: string, label: string) {
  const q = query.toLowerCase().trim(),
    text = label.toLowerCase();
  if (!q) return 1;
  if (text.includes(q)) return 100 + 1 / (1 + text.indexOf(q));
  let position = -1,
    gaps = 0;
  for (const char of q.replace(/\s/g, '')) {
    const next = text.indexOf(char, position + 1);
    if (next < 0) return 0;
    gaps += next - position - 1;
    position = next;
  }
  return 1 / (1 + gaps);
}

/** The items whose label matches the query, best first; equal scores keep their order. */
function match(query: string, items: Item[]): Item[] {
  return items
    .map((item) => ({ item, score: score(query, item.label) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, GROUP_LIMIT)
    .map((entry) => entry.item);
}

export function CommandPalette({ open, ...palette }: PaletteProps & { open: boolean }) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) palette.onClose();
      }}
      title="Search"
      description="Search dashboards, tables and actions, or type a question."
      placement="top"
      hideHeader
      flush
    >
      {/* Mounted only while open, so the query and the active row start fresh each time. */}
      <Palette {...palette} />
    </Dialog>
  );
}

function Palette({
  onClose,
  dashboards,
  tables,
  actions,
  onDashboard,
  onTable,
  onAsk,
  canAsk,
}: PaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const text = query.trim();

  const groups = useMemo<Group[]>(() => {
    const found: Group[] = [
      {
        name: 'Dashboards',
        items: match(
          query,
          dashboards.map((d) => ({
            id: `dashboard-${d.id}`,
            label: d.title,
            detail: timeAgo(d.updated_ms),
            run: () => onDashboard(d.id),
          })),
        ),
      },
      {
        name: 'Tables',
        items: match(
          query,
          tables.map((t) => ({
            id: `table-${t.name}`,
            label: t.name,
            detail: plural(t.rows, 'row'),
            run: () => onTable(t),
          })),
        ),
      },
      {
        name: 'Actions',
        items: match(
          query,
          actions.map((a, i) => ({ id: `action-${i}`, label: a.label, disabled: a.disabled, run: a.run })),
        ),
      },
    ];
    if (text && canAsk) {
      found.push({ name: 'Ask', items: [{ id: 'ask', label: `Ask: ${text}`, run: () => onAsk(text) }] });
    }
    return found.filter((group) => group.items.length > 0);
  }, [query, text, canAsk, dashboards, tables, actions, onDashboard, onTable, onAsk]);

  const rows = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  // On a missing or disabled row (the list shrank): fall back to the first row that can run.
  const current = rows[active] && !rows[active].disabled ? active : rows.findIndex((row) => !row.disabled);
  const activeId = current >= 0 ? `${listId}-${rows[current].id}` : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const run = (index: number) => {
    const row = rows[index];
    if (!row || row.disabled) return;
    onClose();
    row.run();
  };

  const move = (step: 1 | -1) => {
    for (let i = 1; i <= rows.length; i++) {
      const next = (current + step * i + rows.length * i) % rows.length;
      if (!rows[next].disabled) return setActive(next);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(current);
    }
  };

  let offset = 0;
  return (
    <>
      <div className={styles.search}>
        <TextField
          autoFocus
          icon={IconSearch}
          placeholder="Search dashboards, tables and actions"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="Search"
          aria-expanded
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={activeId}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div id={listId} role="listbox" aria-label="Results" className={styles.list}>
        {groups.map((group) => {
          const start = offset;
          offset += group.items.length;
          const labelId = `${listId}-group-${group.name}`;
          return (
            <div key={group.name} role="group" aria-labelledby={labelId}>
              <div id={labelId} className={styles.groupLabel}>
                {group.name}
              </div>
              {group.items.map((item, i) => (
                <div
                  key={item.id}
                  id={`${listId}-${item.id}`}
                  role="option"
                  aria-selected={start + i === current}
                  aria-disabled={item.disabled || undefined}
                  className={cx(
                    styles.option,
                    start + i === current && styles.active,
                    item.disabled && styles.disabled,
                  )}
                  // Keeps focus in the search field.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => !item.disabled && setActive(start + i)}
                  onClick={() => run(start + i)}
                >
                  <span className={styles.label}>{item.label}</span>
                  {item.detail && <span className={styles.detail}>{item.detail}</span>}
                </div>
              ))}
            </div>
          );
        })}
        {rows.length === 0 && (
          <p className={styles.empty}>
            {text ? `Nothing matches "${text}".` : 'Nothing to show yet.'}{' '}
            {canAsk ? 'Type a question to build a dashboard.' : 'Open a folder to ask a question.'}
          </p>
        )}
      </div>
      <div className={styles.footer} aria-hidden>
        <span>
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> Move
        </span>
        <span>
          <Kbd>Enter</Kbd> Open
        </span>
        <span>
          <Kbd>Esc</Kbd> Close
        </span>
      </div>
    </>
  );
}
