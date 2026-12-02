// Chat content inside Berry's MainLayout/Sidebar shell (MIT).
import { useEffect, useRef } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  IconButton,
  Stack,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import { IconCheck, IconFolder, IconHistory, IconPlus } from '@tabler/icons-react';
import SimpleBar from '../berry/ui-component/third-party/SimpleBar';
import { basename } from '../format';
import type { DashboardView, FolderInfo } from '../types';
import { Composer } from './Screens';

interface Props {
  view: DashboardView | null;
  folder: FolderInfo | null;
  pending: string;
  generating: boolean;
  progress: string[];
  elapsed: number;
  error: string;
  canUndo: boolean;
  disabled: boolean;
  watch: boolean;
  collapsed?: boolean;
  onNew: () => void;
  onHistory: (anchor: HTMLElement) => void;
  onRecent: (anchor: HTMLElement) => void;
  onFolder: () => void;
  onWatch: (enabled: boolean) => void;
  onSend: (text: string) => void;
  onUndo: () => void;
  onRetry: () => void;
}

export function ChatPanel(p: Props) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [p.view, p.pending, p.progress.length, p.error, p.collapsed]);
  const messages = p.view ? [p.view.doc.question, ...p.view.doc.history] : [];
  const user = (text: string, key: string | number) => (
    <Box
      key={key}
      sx={{
        ml: 3,
        alignSelf: 'flex-end',
        bgcolor: 'secondary.light',
        color: 'secondary.dark',
        px: 1.75,
        py: 1.5,
        borderRadius: '8px 8px 0 8px',
        overflowWrap: 'anywhere',
      }}
    >
      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
        {text}
      </Typography>
    </Box>
  );
  return (
    <Stack sx={{ height: '100%', minHeight: 0, p: p.collapsed ? 1.5 : 2 }}>
      <Stack direction={p.collapsed ? 'column' : 'row'} spacing={1} sx={{ flexShrink: 0 }}>
        <Tooltip title="New chat" placement="right">
          <Button
            variant="contained"
            color="secondary"
            disabled={p.disabled}
            onClick={p.onNew}
            aria-label="New chat"
            startIcon={p.collapsed ? undefined : <IconPlus size={18} />}
            sx={{ flex: 1, minWidth: 40 }}
          >
            {p.collapsed ? <IconPlus size={20} /> : 'New chat'}
          </Button>
        </Tooltip>
        <Tooltip title="History" placement="right">
          <IconButton
            aria-label="History"
            aria-haspopup="menu"
            aria-controls="chat-history"
            onClick={(e) => p.onHistory(e.currentTarget)}
            sx={{ borderRadius: 2, bgcolor: 'secondary.light', color: 'secondary.dark' }}
          >
            <IconHistory size={20} />
          </IconButton>
        </Tooltip>
      </Stack>
      {!p.collapsed && (
        <>
          <Box
            sx={{
              mt: 2,
              mb: 1,
              p: 1.5,
              bgcolor: 'primary.light',
              borderRadius: 2,
              color: 'primary.dark',
              flexShrink: 0,
            }}
          >
            <Stack direction="row" alignItems="center" spacing={0.75}>
              <IconFolder size={18} />
              <Tooltip title={p.folder?.path ?? 'Choose a folder'}>
                <Typography variant="subtitle1" noWrap sx={{ flex: 1 }}>
                  {p.folder ? basename(p.folder.path) : 'Your data folder'}
                </Typography>
              </Tooltip>
              <Button size="small" disabled={p.disabled} onClick={p.onFolder} sx={{ minWidth: 0, p: 0.5 }}>
                {p.folder ? 'Change' : 'Open'}
              </Button>
              <IconButton
                size="small"
                aria-label="Recent folders"
                onClick={(e) => p.onRecent(e.currentTarget)}
              >
                <IconHistory size={17} />
              </IconButton>
            </Stack>
            {p.folder && (
              <Typography variant="caption" color="text.secondary">
                {new Set(p.folder.tables.map((t) => t.source)).size} files ·{' '}
                {p.folder.tables.reduce((sum, t) => sum + t.rows, 0).toLocaleString()} rows
              </Typography>
            )}
            <FormControlLabel
              sx={{ display: 'flex', m: 0, mt: 0.5, '& .MuiFormControlLabel-label': { fontSize: 12 } }}
              control={
                <Switch
                  size="small"
                  checked={p.watch}
                  disabled={!p.folder || p.disabled}
                  onChange={(_, v) => p.onWatch(v)}
                />
              }
              label="Watch for changes"
            />
          </Box>
          <Divider sx={{ my: 1 }} />
          <Box sx={{ flex: 1, minHeight: 0, mx: -1, overflow: 'hidden' }}>
            <SimpleBar sx={{ height: '100%' }}>
              <Stack
                spacing={2}
                sx={{ px: 1, py: 1 }}
                aria-live="polite"
                role="log"
                aria-label="Dashboard chat"
              >
                {!messages.length && !p.generating && (
                  <Box sx={{ py: 3 }}>
                    <Avatar src="/plumo-icon.png" alt="Plumo" sx={{ width: 40, height: 40, mb: 2 }} />
                    <Typography variant="h4" sx={{ mb: 1 }}>
                      A clearer view of your data
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {p.folder
                        ? 'Ask a question to build a dashboard. Keep chatting to refine it.'
                        : 'Open a data folder, then ask your first question.'}
                    </Typography>
                  </Box>
                )}
                {messages.map((message, i) => (
                  <Stack key={i} spacing={1.5}>
                    {user(message, i)}
                    <Box sx={{ pr: 1 }}>
                      <Typography variant="body2" color="text.secondary">
                        {i === 0 ? (
                          <>
                            Built <strong>{p.view!.doc.spec.title}</strong>: {p.view!.doc.spec.widgets.length}{' '}
                            widgets in {(p.view!.elapsed_ms / 1000).toFixed(1)} s with{' '}
                            {p.view!.provider_label}.
                          </>
                        ) : (
                          'Updated the dashboard.'
                        )}
                      </Typography>
                      {i === messages.length - 1 && !p.generating && (
                        <>
                          {!!p.view?.notes.length && (
                            <Box component="ul" sx={{ pl: 2, color: 'warning.dark', fontSize: 12 }}>
                              {p.view.notes.map((note, n) => (
                                <li key={n}>{note}</li>
                              ))}
                            </Box>
                          )}
                          <Stack spacing={1} alignItems="flex-start" sx={{ mt: 1.5 }}>
                            {p.view?.doc.spec.followups?.map((text) => (
                              <Chip
                                key={text}
                                label={text}
                                variant="outlined"
                                color="secondary"
                                disabled={p.disabled}
                                onClick={() => p.onSend(text)}
                                sx={{
                                  height: 'auto',
                                  maxWidth: '100%',
                                  '& .MuiChip-label': { whiteSpace: 'normal', py: 0.75 },
                                }}
                              />
                            ))}
                          </Stack>
                          {p.canUndo && (
                            <Button size="small" onClick={p.onUndo} disabled={p.disabled} sx={{ mt: 1 }}>
                              Undo last change
                            </Button>
                          )}
                        </>
                      )}
                    </Box>
                  </Stack>
                ))}
                {(p.generating || (p.error && p.pending)) && user(p.pending, 'pending')}
                {p.generating && (
                  <Box
                    sx={{ p: 1.5, bgcolor: 'grey.50', borderRadius: 2 }}
                    aria-label="Live generation progress"
                  >
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                      <CircularProgress size={15} />
                      <Typography variant="body2">Thinking · {p.elapsed}s</Typography>
                    </Stack>
                    {p.progress.map((step, i) => (
                      <Stack key={i} direction="row" alignItems="center" spacing={0.75} sx={{ mt: 0.75 }}>
                        {i < p.progress.length - 1 ? (
                          <IconCheck size={14} color="#00c853" />
                        ) : (
                          <CircularProgress size={12} />
                        )}
                        <Typography variant="caption" color="text.secondary">
                          {step}
                        </Typography>
                      </Stack>
                    ))}
                  </Box>
                )}
                {p.error && (
                  <Alert
                    severity="error"
                    sx={{ '& .MuiAlert-message': { minWidth: 0, overflowWrap: 'anywhere' } }}
                  >
                    {p.error}
                    <Button size="small" color="inherit" onClick={p.onRetry} disabled={p.disabled}>
                      Try again
                    </Button>
                  </Alert>
                )}
                <div ref={end} />
              </Stack>
            </SimpleBar>
          </Box>
          <Box sx={{ pt: 1.5, flexShrink: 0 }}>
            <Composer
              key={p.view?.doc.id ?? 'new'}
              onSubmit={p.onSend}
              disabled={p.disabled || !p.folder}
              placeholder={p.view ? 'Ask for a change…' : 'Ask about your data…'}
            />
          </Box>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ textAlign: 'center', mt: 1, flexShrink: 0 }}
          >
            Plumo · Local data. Clear insights.
          </Typography>
        </>
      )}
    </Stack>
  );
}
