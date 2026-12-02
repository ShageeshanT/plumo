import { useEffect, useState, type ReactNode } from 'react';
import {
  IconCode,
  IconCopy,
  IconDots,
  IconDownload,
  IconMaximize,
  IconTable,
  IconTrash,
} from '@tabler/icons-react';
import { command } from '../../api';
import { saveCsv } from '../../exports';
import {
  ConfirmDialog,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from '../../ui';
import type { Widget, WidgetData, WidgetKind } from '../../types';
import type { ChartVariant } from '../../viz';
import { DataTable } from '../DataTable';
import { SqlDialog } from './SqlDialog';
import { errorText, noun, useDashboardActions } from './widget';

const VARIANT_NAMES: Record<ChartVariant, string> = { line: 'Line', area: 'Area', bar: 'Columns' };

type Open = 'data' | 'sql' | 'full' | 'remove' | null;

export interface WidgetMenuProps {
  widget: Widget;
  data?: WidgetData;
  /** The kinds the chart can switch between locally (Line / Area / Columns), listed first. */
  variants?: ChartVariant[];
  /** The kind drawn now, and how to change it. */
  kind?: WidgetKind;
  onKind?: (kind: WidgetKind) => void;
  /** Draws the widget for Full screen, given the height there is; without it the item is left out. */
  full?: (height: number) => ReactNode;
  /** Applies to the trigger button. */
  className?: string;
}

/**
 * A widget's "more" menu and the dialogs it opens: View data, Download CSV, Copy SQL,
 * Edit SQL, Full screen and Remove. Changes go through the page's onMutate and wait
 * while another change is running.
 */
export function WidgetMenu({ widget, data, variants = [], kind, onKind, full, className }: WidgetMenuProps) {
  const { dashboardId, busy, notify, onMutate, onRemoved } = useDashboardActions();
  const [open, setOpen] = useState<Open>(null);
  // A new key each time Edit SQL opens, so the field starts from the saved query.
  const [sqlKey, setSqlKey] = useState(0);
  const result = data?.result ?? null;
  const close = (next: boolean) => !next && setOpen(null);

  const downloadCsv = async () => {
    if (!result) return;
    try {
      if (await saveCsv(widget.title, result)) notify('Saved the CSV file');
    } catch (failure) {
      notify(errorText(failure), true);
    }
  };

  const copySql = async () => {
    try {
      await navigator.clipboard.writeText(widget.sql);
      notify('Copied the SQL');
    } catch {
      notify('Could not copy to the clipboard. Open Edit SQL and copy it from there.', true);
    }
  };

  const remove = async () => {
    try {
      await onMutate(() => command('remove_widget', { dashboardId, widgetId: widget.id }));
    } catch (failure) {
      notify(errorText(failure), true);
      throw failure;
    }
    notify(`Removed “${widget.title}”`);
    onRemoved();
  };

  return (
    <>
      <Menu
        align="end"
        trigger={
          <IconButton
            icon={IconDots}
            size="sm"
            aria-label={`Options for ${widget.title}`}
            tooltip="Options"
            className={className}
          />
        }
      >
        {variants.length > 1 && kind && onKind && (
          <>
            <MenuRadioGroup value={kind} onValueChange={(next) => onKind(next as WidgetKind)}>
              {variants.map((variant) => (
                <MenuRadioItem key={variant} value={variant}>
                  {VARIANT_NAMES[variant]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={IconTable} disabled={!result} onSelect={() => setOpen('data')}>
          View data
        </MenuItem>
        <MenuItem icon={IconDownload} disabled={!result} onSelect={() => void downloadCsv()}>
          Download CSV
        </MenuItem>
        <MenuItem icon={IconCopy} onSelect={() => void copySql()}>
          Copy SQL
        </MenuItem>
        <MenuItem
          icon={IconCode}
          onSelect={() => {
            setSqlKey((key) => key + 1);
            setOpen('sql');
          }}
        >
          Edit SQL
        </MenuItem>
        {full && (
          <MenuItem icon={IconMaximize} onSelect={() => setOpen('full')}>
            Full screen
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem icon={IconTrash} danger disabled={busy} onSelect={() => setOpen('remove')}>
          Remove
        </MenuItem>
      </Menu>

      {result && (
        <Dialog
          open={open === 'data'}
          onOpenChange={close}
          title={widget.title}
          description={dataSummary(result.rows.length, result.columns.length, result.truncated)}
          size="lg"
          flush
        >
          <DataTable
            result={result}
            height="min(62vh, 600px)"
            surface="raised"
            inset={20}
            label={widget.title}
            format={{ columns: measureColumns(widget), format: widget.format, currency: widget.currency }}
          />
        </Dialog>
      )}

      <SqlDialog key={sqlKey} widget={widget} open={open === 'sql'} onOpenChange={close} />

      {full && (
        <Dialog
          open={open === 'full'}
          onOpenChange={close}
          title={widget.title}
          description={widget.subtitle ?? undefined}
          size="full"
        >
          {open === 'full' && <FullScreen draw={full} />}
        </Dialog>
      )}

      <ConfirmDialog
        open={open === 'remove'}
        onOpenChange={close}
        title={`Remove “${widget.title}”?`}
        body={`The ${noun(widget)} leaves this dashboard. Undo, in the menu at the top of the page, brings it back.`}
        confirmLabel="Remove"
        danger
        onConfirm={remove}
      />
    </>
  );
}

/** The columns that hold the widget's measure, written in its format: the values, the comparison and the target. */
function measureColumns(widget: Widget): string[] {
  return [...widget.y, widget.compare, widget.target].filter((name): name is string => !!name);
}

function dataSummary(rows: number, columns: number, truncated: boolean): string {
  const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
  return `${truncated ? 'The first ' : ''}${count(rows, 'row')} · ${count(columns, 'column')}`;
}

/** The widget drawn as tall as the full-screen dialog allows, redrawn when the window changes. */
function FullScreen({ draw }: { draw: (height: number) => ReactNode }) {
  const [height, setHeight] = useState(() => window.innerHeight);
  useEffect(() => {
    const update = () => setHeight(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  // The dialog leaves 24px around it; its header, padding and the legend take about 170px more.
  return draw(Math.max(240, height - 218));
}
