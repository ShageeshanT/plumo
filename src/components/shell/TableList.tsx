import { useState } from 'react';
import { Row, SectionLabel } from '../../ui';
import { plural } from '../../format';
import type { TableInfo } from '../../types';
import section from './section.module.css';

const OPEN_KEY = 'plumo.sidebar.tables';

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === 'open';
  } catch {
    return false;
  }
}

/** The Tables section of the sidebar: collapsed until opened, and remembered per device. */
export function TableList({ tables, onTable }: { tables: TableInfo[]; onTable: (table: TableInfo) => void }) {
  const [open, setOpen] = useState(readOpen);

  const toggle = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? 'open' : 'closed');
    } catch {
      /* The choice still holds until the app closes. */
    }
  };

  return (
    <div className={section.group}>
      <SectionLabel
        className={section.label}
        count={tables.length}
        open={open}
        onOpenChange={toggle}
        controls="sidebar-tables"
      >
        Tables
      </SectionLabel>
      <div id="sidebar-tables" hidden={!open}>
        {tables.map((table) => (
          <Row
            key={table.name}
            aria-label={`${table.name}, ${plural(table.rows, 'row')}`}
            trailing={table.rows.toLocaleString()}
            onClick={() => onTable(table)}
          >
            {table.name}
          </Row>
        ))}
      </div>
    </div>
  );
}
