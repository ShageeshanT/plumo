import type { Widget } from './types';

const BASE_SPAN: Record<Widget['size'], number> = { sm: 3, md: 6, lg: 8, full: 12 };
const STACK_MAX = 3;

/** One grid cell: a widget, or a column of KPI widgets stacked beside a taller one. */
export type Cell =
  { kind: 'card'; index: number; span: number } | { kind: 'stack'; indexes: number[]; span: number };

/**
 * Lays widgets out in rows of 12 columns, in order, so every row is full.
 *
 * Small KPI cards never sit alone beside a tall chart: they stack into one
 * column next to it (up to three high), the way finance dashboards pair a
 * hero card with a column of figures. Columns a row leaves empty are shared
 * out among its cells, starting from the last.
 */
export function layoutCells(widgets: Widget[]): Cell[] {
  const isKpi = (i: number) => widgets[i].type === 'kpi';
  const used = (row: Cell[]) => row.reduce((sum, cell) => sum + cell.span, 0);
  const hasTall = (row: Cell[]) => row.some((cell) => cell.kind === 'card' && !isKpi(cell.index));
  const looseKpi = (cell: Cell) => cell.kind === 'card' && isKpi(cell.index);

  const rows: Cell[][] = [];
  let row: Cell[] = [];

  widgets.forEach((widget, i) => {
    const span = BASE_SPAN[widget.size] ?? 6;
    const kpi = widget.type === 'kpi';

    if (used(row) + span <= 12) {
      row.push({ kind: 'card', index: i, span });
      return;
    }

    // A KPI that doesn't fit joins the KPIs already beside a tall widget.
    if (kpi && hasTall(row)) {
      const stack = row.find(
        (cell): cell is Extract<Cell, { kind: 'stack' }> =>
          cell.kind === 'stack' && cell.indexes.length < STACK_MAX,
      );
      if (stack) {
        stack.indexes.push(i);
        return;
      }
      const lone = row.findIndex(looseKpi);
      if (lone >= 0) {
        const cell = row[lone] as Extract<Cell, { kind: 'card' }>;
        row[lone] = { kind: 'stack', indexes: [cell.index, i], span: cell.span };
        return;
      }
    }

    // A tall widget that doesn't fit beside several KPIs gets them stacked into one column.
    if (!kpi && span > BASE_SPAN.sm) {
      const loose = row.filter(looseKpi) as Extract<Cell, { kind: 'card' }>[];
      if (loose.length >= 2 && loose.length <= STACK_MAX) {
        const stackSpan = Math.max(...loose.map((cell) => cell.span));
        const others = row.filter((cell) => !looseKpi(cell));
        if (used(others) + stackSpan + span <= 12) {
          const at = row.findIndex(looseKpi);
          const stack: Cell = { kind: 'stack', indexes: loose.map((cell) => cell.index), span: stackSpan };
          const rebuilt = row
            .filter((cell, j) => !looseKpi(cell) || j === at)
            .map((cell) => (looseKpi(cell) ? stack : cell));
          rebuilt.push({ kind: 'card', index: i, span });
          row = rebuilt;
          return;
        }
      }
    }

    rows.push(row);
    row = [{ kind: 'card', index: i, span }];
  });
  if (row.length) rows.push(row);

  for (const r of rows) {
    for (let left = 12 - used(r), k = 0; left > 0 && r.length; left--, k++) {
      r[r.length - 1 - (k % r.length)].span += 1;
    }
  }
  return rows.flat();
}
