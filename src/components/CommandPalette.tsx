import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Chip,
  Dialog,
  DialogContent,
  Divider,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  TextField,
  Typography,
} from '@mui/material';
import { IconDashboard, IconSearch, IconSparkles, IconTable } from '@tabler/icons-react';
import type { DashboardMeta, TableInfo } from '../types';

export interface PaletteAction {
  label: string;
  run: () => void;
  disabled?: boolean;
}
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
export function CommandPalette({
  open,
  onClose,
  dashboards,
  tables,
  actions,
  onDashboard,
  onTable,
  onAsk,
  canAsk,
}: {
  open: boolean;
  onClose: () => void;
  dashboards: DashboardMeta[];
  tables: TableInfo[];
  actions: PaletteAction[];
  onDashboard: (id: string) => void;
  onTable: (table: TableInfo) => void;
  onAsk: (text: string) => void;
  canAsk: boolean;
}) {
  const [query, setQuery] = useState(''),
    [selected, setSelected] = useState(0);
  useEffect(() => {
    if (open) {
      setQuery('');
      setSelected(0);
    }
  }, [open]);
  const items = useMemo(
    () =>
      [
        ...actions
          .filter((action) => !action.disabled)
          .map((a) => ({ ...a, group: 'Action', icon: IconSearch })),
        ...dashboards.map((d) => ({
          label: d.title,
          run: () => onDashboard(d.id),
          group: 'Dashboard',
          icon: IconDashboard,
        })),
        ...tables.map((t) => ({ label: t.name, run: () => onTable(t), group: 'Table', icon: IconTable })),
      ]
        .map((item) => ({ ...item, score: score(query, item.label) }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 20),
    [query, dashboards, tables, actions, onDashboard, onTable],
  );
  const rows =
    query.trim() && canAsk
      ? [
          ...items,
          {
            label: `Ask AI: ${query.trim()}`,
            group: 'Build dashboard',
            icon: IconSparkles,
            run: () => onAsk(query.trim()),
            score: 0,
          },
        ]
      : items;
  const run = (index: number) => {
    const item = rows[index];
    if (item) {
      onClose();
      item.run();
    }
  };
  useEffect(() => {
    if (open) document.getElementById(`command-${selected}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, selected]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      slotProps={{ paper: { sx: { mt: '12vh', alignSelf: 'flex-start' } } }}
    >
      <DialogContent sx={{ p: 0 }}>
        <TextField
          autoFocus
          fullWidth
          placeholder="Search dashboards, tables and actions…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <IconSearch size={21} />
                </InputAdornment>
              ),
            },
            htmlInput: {
              'aria-label': 'Command search',
              role: 'combobox',
              'aria-expanded': true,
              'aria-controls': 'palette-results',
              'aria-activedescendant': rows[selected] ? `command-${selected}` : undefined,
            },
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setSelected(
                (index) =>
                  (index + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % Math.max(1, rows.length),
              );
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              run(selected);
            }
          }}
          sx={{ '& fieldset': { border: 0 }, p: 1 }}
        />
        <Divider />
        <List id="palette-results" role="listbox" sx={{ px: 1, maxHeight: '55vh', overflow: 'auto' }}>
          {rows.map((item, i) => (
            <ListItemButton
              role="option"
              aria-selected={selected === i}
              id={`command-${i}`}
              key={`${item.group}-${item.label}`}
              selected={selected === i}
              onMouseEnter={() => setSelected(i)}
              onClick={() => run(i)}
            >
              <ListItemIcon>
                <item.icon size={20} />
              </ListItemIcon>
              <ListItemText primary={item.label} sx={{ overflowWrap: 'anywhere' }} />
              <Chip size="small" label={item.group} variant="outlined" />
            </ListItemButton>
          ))}
          {!rows.length && (
            <Typography color="text.secondary" sx={{ p: 3 }}>
              No matching commands. {canAsk ? 'Type a question to ask AI.' : 'Open a folder to ask AI.'}
            </Typography>
          )}
        </List>
        <Divider />
        <Box sx={{ px: 2, py: 1 }}>
          <Typography variant="caption" color="text.secondary">
            ↑ ↓ Navigate · Enter Select · Esc Close
          </Typography>
        </Box>
      </DialogContent>
    </Dialog>
  );
}
