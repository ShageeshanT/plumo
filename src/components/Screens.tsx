import { useState, type CSSProperties } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  LinearProgress,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {
  IconArrowUp,
  IconDownload,
  IconFolderPlus,
  IconRefresh,
  IconSparkles,
  IconArrowBackUp,
} from '@tabler/icons-react';
import { basename, plural, relativeTime } from '../format';
import { layoutCells } from '../layout';
import type { Appearance } from '../themes';
import type { DashboardView, FolderInfo } from '../types';
import { MainCard } from './MainCard';
import { WidgetCard } from './WidgetCard';
import AnimateButton from '../berry/ui-component/extended/AnimateButton';
import SkeletonEarningCard from '../berry/ui-component/cards/Skeleton/EarningCard';
import SkeletonIncomeCard from '../berry/ui-component/cards/Skeleton/TotalIncomeCard';
import SkeletonGrowthChart from '../berry/ui-component/cards/Skeleton/TotalGrowthBarChart';
import SkeletonPopularCard from '../berry/ui-component/cards/Skeleton/PopularCard';

export function Composer({
  onSubmit,
  disabled,
  placeholder,
}: {
  onSubmit: (text: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const submit = () => {
    if (text.trim() && !disabled) {
      onSubmit(text.trim());
      setText('');
    }
  };
  return (
    <Box
      component="form"
      className="no-print"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        bgcolor: 'background.paper',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        p: 0.75,
      }}
    >
      <TextField
        fullWidth
        multiline
        maxRows={4}
        value={text}
        disabled={disabled}
        placeholder={placeholder ?? 'What would you like to explore?'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        slotProps={{ htmlInput: { 'aria-label': 'Chat message', id: 'chat-composer' } }}
        sx={{
          '& .MuiInputBase-root': { bgcolor: 'transparent', p: 0.75 },
          '& textarea': { fontWeight: 400, fontSize: 14 },
        }}
      />
      <AnimateButton>
        <Button
          type="submit"
          variant="contained"
          color="secondary"
          disabled={disabled || !text.trim()}
          aria-label="Send message"
          sx={{ minWidth: 38, width: 38, height: 38, p: 0 }}
        >
          {disabled ? <CircularProgress size={18} color="inherit" /> : <IconArrowUp size={20} />}
        </Button>
      </AnimateButton>
    </Box>
  );
}

function suggestions(folder: FolderInfo) {
  const prompts = ['Give me an overview of everything'];
  for (const table of folder.tables) {
    const cols = table.columns.filter((c) => !/(^|_)(id|uuid|key|email|phone)$/i.test(c.name));
    const measure =
      cols.find(
        (c) =>
          /INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC/i.test(c.dtype) &&
          /revenue|sales|amount|profit|total|value|quantity/i.test(c.name),
      ) ?? cols.find((c) => /INT|DOUBLE|FLOAT|DECIMAL|REAL|NUMERIC/i.test(c.dtype));
    if (!measure) continue;
    const label = measure.name.replace(/_/g, ' ');
    if (cols.some((c) => /DATE|TIME/i.test(c.dtype))) prompts.push(`How has ${label} changed over time?`);
    const group = cols.find(
      (c) =>
        /VARCHAR|TEXT|CHAR/i.test(c.dtype) && (c.approx_unique ?? 0) >= 2 && (c.approx_unique ?? 0) <= 100,
    );
    if (group) prompts.push(`Compare ${label} by ${group.name.replace(/_/g, ' ')}`);
    if (prompts.length >= 4) break;
  }
  return [...new Set(prompts)].slice(0, 4);
}
export function Welcome({
  folder,
  onFolder,
  onBuild,
  disabled,
}: {
  folder: FolderInfo | null;
  onFolder: () => void;
  onBuild: (text: string) => void;
  disabled: boolean;
}) {
  return (
    <Box className="welcome" sx={{ maxWidth: 850, mx: 'auto', pt: { xs: 3, md: 9 } }}>
      <MainCard>
        <Box sx={{ textAlign: 'center', p: { xs: 1, md: 4 } }}>
          <Avatar
            variant="rounded"
            sx={{
              mx: 'auto',
              width: 64,
              height: 64,
              bgcolor: 'secondary.light',
              color: 'secondary.dark',
              mb: 3,
            }}
          >
            <Box
              component="img"
              src="/plumo-icon.png"
              alt="Plumo"
              sx={{ width: 48, height: 48, objectFit: 'contain' }}
            />
          </Avatar>
          <Typography variant="h2" sx={{ mb: 1.5 }}>
            {folder ? 'What would you like to explore?' : 'Welcome to Plumo'}
          </Typography>
          <Typography color="text.secondary" sx={{ mb: 3 }}>
            {folder
              ? `${basename(folder.path)} · ${plural(folder.tables.length, 'table')} · ${plural(
                  folder.tables.reduce((s, t) => s + t.rows, 0),
                  'row',
                )}`
              : 'Choose a folder of data files. Ask a question, and turn your data into an interactive dashboard.'}
          </Typography>
          {folder ? (
            <>
              <Typography color="text.secondary">
                Ask a question in the chat to build your first dashboard.
              </Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mt: 3 }}>
                {suggestions(folder).map((text) => (
                  <Button
                    key={text}
                    onClick={() => onBuild(text)}
                    disabled={disabled}
                    variant="outlined"
                    startIcon={<IconSparkles size={18} />}
                    sx={{
                      textAlign: 'left',
                      textTransform: 'none',
                      justifyContent: 'flex-start',
                      p: 2,
                      borderColor: 'divider',
                      color: 'secondary.dark',
                      bgcolor: 'secondary.light',
                    }}
                  >
                    {text}
                  </Button>
                ))}
              </Box>
            </>
          ) : (
            <Button
              variant="contained"
              color="secondary"
              size="large"
              startIcon={<IconFolderPlus size={20} />}
              onClick={onFolder}
              disabled={disabled}
            >
              Choose data folder
            </Button>
          )}
          {!folder && (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
              CSV · TSV · Excel · Parquet · JSON
            </Typography>
          )}
        </Box>
      </MainCard>
      {!!folder?.skipped.length && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          <Typography variant="subtitle1">{plural(folder.skipped.length, 'file')} skipped</Typography>
          {folder.skipped.map((file) => (
            <Typography variant="caption" component="div" key={file.path}>
              {basename(file.path)} — {file.reason}
            </Typography>
          ))}
        </Alert>
      )}
    </Box>
  );
}

export function Building({
  question,
  progress,
  elapsed,
}: {
  question: string;
  progress: string[];
  elapsed: number;
}) {
  return (
    <Box aria-live="polite">
      <Typography variant="h2">Building your dashboard</Typography>
      <Typography color="text.secondary" sx={{ my: 1 }}>
        {question}
      </Typography>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ my: 3 }}>
        <CircularProgress size={18} />
        <Typography>{progress[progress.length - 1] ?? 'Understanding your data…'}</Typography>
        <Chip size="small" label={`${elapsed}s`} />
      </Stack>
      <LinearProgress sx={{ mb: 3, borderRadius: 1 }} />
      <Box className="widget-grid" aria-busy="true" aria-label="Loading dashboard widgets">
        <Box sx={{ gridColumn: { xs: 'span 12', sm: 'span 6', lg: 'span 4' } }}>
          <SkeletonEarningCard />
        </Box>
        <Box sx={{ gridColumn: { xs: 'span 12', sm: 'span 6', lg: 'span 4' } }}>
          <SkeletonEarningCard />
        </Box>
        <Stack spacing={3} sx={{ gridColumn: { xs: 'span 12', lg: 'span 4' } }}>
          <SkeletonIncomeCard />
          <SkeletonIncomeCard />
        </Stack>
        <Box sx={{ gridColumn: { xs: 'span 12', lg: 'span 8' } }}>
          <SkeletonGrowthChart />
        </Box>
        <Box sx={{ gridColumn: { xs: 'span 12', lg: 'span 4' } }}>
          <SkeletonPopularCard />
        </Box>
      </Box>
    </Box>
  );
}

export function DashboardScreen({
  view,
  folder,
  appearance,
  onUndo,
  onRefresh,
  onExport,
  onBuild,
  onMutate,
  notify,
  busy,
  canUndo,
}: {
  view: DashboardView;
  folder: FolderInfo | null;
  appearance: Appearance;
  onUndo: () => void;
  onRefresh: () => void;
  onExport: (kind: 'pdf' | 'html') => void;
  onBuild: (text: string) => void;
  onMutate: (action: () => Promise<DashboardView>) => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  busy: boolean;
  canUndo: boolean;
}) {
  const [exportAnchor, setExportAnchor] = useState<HTMLElement | null>(null);
  const { widgets } = view.doc.spec;
  const sparkWidget = widgets.find((w) => w.type === 'line' || w.type === 'area');
  const sparkResult = sparkWidget && view.data.find((data) => data.id === sparkWidget.id)?.result;
  const card = (index: number, compact = false) => {
    const widget = widgets[index];
    return (
      <WidgetCard
        key={widget.id}
        widget={widget}
        data={view.data.find((d) => d.id === widget.id)}
        dashboardId={view.doc.id}
        appearance={appearance}
        kpiIndex={widgets.slice(0, index).filter((w) => w.type === 'kpi').length}
        compact={compact}
        onMutate={onMutate}
        notify={notify}
        disabled={busy}
        sparkline={sparkWidget && sparkResult ? { widget: sparkWidget, result: sparkResult } : undefined}
      />
    );
  };
  return (
    <>
      <Stack
        direction={{ xs: 'column', lg: 'row' }}
        justifyContent="space-between"
        spacing={2}
        sx={{ mb: 2 }}
      >
        <Box>
          <Typography variant="h2">{view.doc.spec.title}</Typography>
          <Typography color="text.secondary" sx={{ mt: 0.75 }}>
            {view.doc.spec.summary}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
            {folder ? basename(folder.path) : basename(view.doc.folder)} · {plural(widgets.length, 'widget')}{' '}
            · {view.provider_label} · Updated {relativeTime(view.doc.updated_ms)} ·{' '}
            {(view.elapsed_ms / 1000).toFixed(1)}s
          </Typography>
        </Box>
        <Stack
          className="no-print"
          direction="row"
          spacing={1}
          alignItems="center"
          flexWrap="wrap"
          useFlexGap
          sx={{ flexShrink: 0 }}
        >
          {canUndo && (
            <Button startIcon={<IconArrowBackUp size={18} />} onClick={onUndo} disabled={busy}>
              Undo
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={<IconRefresh size={18} />}
            onClick={onRefresh}
            disabled={busy}
          >
            Refresh
          </Button>
          <Button
            variant="contained"
            startIcon={<IconDownload size={18} />}
            onClick={(e) => setExportAnchor(e.currentTarget)}
            disabled={busy}
          >
            Export
          </Button>
        </Stack>
      </Stack>
      {!!view.doc.spec.followups?.length && (
        <Stack className="no-print" direction="row" flexWrap="wrap" gap={1} sx={{ mb: 3 }}>
          {view.doc.spec.followups.map((text) => (
            <Chip
              key={text}
              label={text}
              icon={<IconSparkles size={15} />}
              onClick={() => onBuild(text)}
              disabled={busy}
              sx={{
                bgcolor: 'background.paper',
                height: 'auto',
                '& .MuiChip-label': { whiteSpace: 'normal', py: 1 },
              }}
            />
          ))}
        </Stack>
      )}
      {view.notes.map((note, i) => (
        <Alert key={i} severity="info" sx={{ mb: 2 }}>
          {note}
        </Alert>
      ))}
      <Box className="widget-grid">
        {layoutCells(widgets).map((cell, index) => (
          <Box
            key={cell.kind === 'card' ? widgets[cell.index].id : `stack-${widgets[cell.indexes[0]].id}`}
            className="widget-cell"
            style={
              {
                '--span': cell.span,
                '--stagger': `${Math.min(index, 10) * 45}ms`,
                viewTransitionName:
                  `plumo-widget-${view.doc.id}-${cell.kind === 'card' ? widgets[cell.index].id : widgets[cell.indexes[0]].id}`.replace(
                    /[^a-zA-Z0-9_-]/g,
                    '-',
                  ),
              } as CSSProperties
            }
          >
            {cell.kind === 'stack' ? (
              <Stack spacing={3} sx={{ height: '100%', '& > *': { flex: 1 } }}>
                {cell.indexes.map((i) => card(i, true))}
              </Stack>
            ) : (
              card(cell.index)
            )}
          </Box>
        ))}
      </Box>
      {!widgets.length && (
        <MainCard>
          <Stack alignItems="center" spacing={2} sx={{ py: 6 }}>
            <Avatar src="/plumo-icon.png" alt="Plumo" sx={{ width: 56, height: 56 }} />
            <Typography variant="h3">Your next insight starts in the chat</Typography>
            <Typography color="text.secondary">
              Ask for a widget to add it to this dashboard, or undo the last removal.
            </Typography>
          </Stack>
        </MainCard>
      )}
      <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={() => setExportAnchor(null)}>
        <MenuItem
          onClick={() => {
            setExportAnchor(null);
            onExport('pdf');
          }}
        >
          Export PDF
        </MenuItem>
        <MenuItem
          onClick={() => {
            setExportAnchor(null);
            onExport('html');
          }}
        >
          Export standalone HTML
        </MenuItem>
      </Menu>
    </>
  );
}
