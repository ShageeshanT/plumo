import type { Widget, WidgetSize } from './types';

/** Columns each size takes on the dashboard's 12-column grid. */
const SPAN: Record<WidgetSize, number> = { sm: 4, md: 6, lg: 8, full: 12 };

/**
 * The narrowest each size may become so that a row with room left can take one
 * more panel: a half and a third with a third after them become three thirds,
 * instead of leaving the last third alone on a row of its own.
 */
const MIN_SPAN: Record<WidgetSize, number> = { sm: 4, md: 4, lg: 6, full: 12 };

/** One panel on the grid. */
export interface LayoutCell {
  widget: Widget;
  /** Columns out of 12. */
  span: number;
}

/** Key figures and the finding have their own places at the top of the page. */
export const inGrid = (widget: Widget) => widget.type !== 'kpi' && widget.type !== 'hero';

const total = (row: Widget[], spans: Record<WidgetSize, number>) =>
  row.reduce((sum, widget) => sum + (spans[widget.size] ?? SPAN.md), 0);

/** Spans for one row that add up to exactly 12. */
function fit(row: Widget[]): LayoutCell[] {
  const cells = row.map((widget) => ({ widget, span: SPAN[widget.size] ?? SPAN.md }));
  const min = (cell: LayoutCell) => MIN_SPAN[cell.widget.size] ?? MIN_SPAN.md;
  let used = cells.reduce((sum, cell) => sum + cell.span, 0);
  // Too wide: take a column at a time from the widest panel that can give one.
  while (used > 12) {
    const widest = cells
      .filter((cell) => cell.span > min(cell))
      .reduce<LayoutCell | null>((best, cell) => (!best || cell.span > best.span ? cell : best), null);
    if (!widest) break;
    widest.span--;
    used--;
  }
  // Room left: share it out a column at a time, from the first panel.
  for (let i = 0; used < 12; i = (i + 1) % cells.length, used++) cells[i].span++;
  return cells;
}

/**
 * Lays the panels out in rows of 12 columns, in order, so that every row is full.
 * sm is a third, md a half, lg two thirds and full the whole width; a row that
 * would otherwise end with room to spare narrows its panels to take the next one.
 */
export function layoutCells(widgets: Widget[]): LayoutCell[] {
  const rows: Widget[][] = [];
  let row: Widget[] = [];
  for (const widget of widgets.filter(inGrid)) {
    const next = [...row, widget];
    const fits = total(next, SPAN) <= 12 || (total(row, SPAN) < 12 && total(next, MIN_SPAN) <= 12);
    if (fits) row = next;
    else {
      rows.push(row);
      row = [widget];
    }
  }
  if (row.length) rows.push(row);
  return rows.flatMap(fit);
}
