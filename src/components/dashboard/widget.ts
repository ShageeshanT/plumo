// Small readers shared by the dashboard's parts: where a widget's columns are in its
// result, and what its cells hold.
import { createContext, useContext } from 'react';
import type { CellValue, DashboardView, QueryResult, Widget } from '../../types';

/** What a panel needs from the page to change the dashboard. */
export interface DashboardActions {
  dashboardId: string;
  /** Another change is running: anything that changes the dashboard waits. */
  busy: boolean;
  notify: (message: string, error?: boolean) => void;
  onMutate: (action: () => Promise<DashboardView>) => Promise<void>;
  /** Called once a widget has been removed, so focus can move somewhere sensible. */
  onRemoved: () => void;
}

export const ActionsContext = createContext<DashboardActions | null>(null);

export function useDashboardActions(): DashboardActions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('Dashboard widgets must be drawn inside a DashboardScreen.');
  return actions;
}

/** The index of a named column, matched without regard to case; -1 when absent. */
export function columnIndex(result: QueryResult, name: string | null | undefined): number {
  if (!name) return -1;
  const exact = result.columns.indexOf(name);
  if (exact >= 0) return exact;
  const lower = name.toLowerCase();
  return result.columns.findIndex((column) => column.toLowerCase() === lower);
}

/** A number from a cell; numeric text counts (large DECIMAL values can arrive as text). */
export function numberOf(value: CellValue | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** A backend error as text: Tauri rejects with strings, the browser with Errors. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What the widget is called in a sentence ("Remove the chart"). */
export function noun(widget: Widget): string {
  switch (widget.type) {
    case 'kpi':
      return 'figure';
    case 'table':
      return 'table';
    case 'list':
      return 'list';
    default:
      return 'chart';
  }
}
