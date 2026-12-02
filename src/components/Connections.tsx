import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { IconCopy, IconExternalLink, IconKey, IconPlugConnected, IconX } from '@tabler/icons-react';
import { command, onEvent, openLink } from '../api';
import type { ConnectionStatus, Settings } from '../types';
import { MainCard } from './MainCard';

export function Connections({
  settings,
  status,
  onStatus,
  onSettings,
  onClose,
}: {
  settings: Settings;
  status: ConnectionStatus | null;
  onStatus: (status: ConnectionStatus) => void;
  onSettings: (settings: Settings) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [key, setKey] = useState('');
  const [loginUrl, setLoginUrl] = useState(''),
    [location, setLocation] = useState('Loading…');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | undefined;
    void onEvent('codex-login-url', (url) => {
      if (active) setLoginUrl(url);
    })
      .then((fn) => {
        if (active) cleanup = fn;
        else fn();
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    void command('data_location')
      .then((value) => {
        if (active) setLocation(value);
      })
      .catch(() => {
        if (active) setLocation('Unavailable');
      });
    return () => {
      active = false;
      cleanup?.();
    };
  }, []);
  async function run(name: string, action: () => Promise<void>) {
    setBusy(name);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy('');
    }
  }
  const update = (patch: Partial<Settings>) =>
    void run('settings', () => onSettings({ ...settings, ...patch }));
  const link = (url: string) => void run('link', () => openLink(url));
  const connected = status?.codex.installed && status.codex.signed_in;
  return (
    <Dialog
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>
        <Stack direction="row" alignItems="center" justifyContent="space-between">
          <Stack direction="row" spacing={1} alignItems="center">
            <IconPlugConnected size={22} />
            <span>Connections</span>
          </Stack>
          <IconButton aria-label="Close connections" disabled={!!busy} onClick={onClose}>
            <IconX size={20} />
          </IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent>
        <Typography color="text.secondary" sx={{ mb: 2.5 }}>
          Connect ChatGPT or Claude. Only column names and short summaries are sent. Your files stay on this
          computer.
        </Typography>
        <Stack spacing={2}>
          <MainCard variant="outlined">
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
              <Box>
                <Typography variant="h4">ChatGPT</Typography>
                <Typography variant="caption" color="text.secondary">
                  Via OpenAI Codex
                </Typography>
              </Box>
              {connected && <Chip label="Connected" color="success" size="small" />}
            </Stack>
            {connected ? (
              <>
                <Typography>Uses your ChatGPT plan through Codex.</Typography>
                <Typography variant="caption" color="text.secondary">
                  {status?.codex.version}
                </Typography>
              </>
            ) : status?.codex.installed ? (
              <>
                <Typography sx={{ mb: 1.5 }}>Connect your ChatGPT account to start building.</Typography>
                <Button
                  variant="contained"
                  disabled={!!busy}
                  onClick={() =>
                    void run('login', async () => {
                      const codex = await command('codex_sign_in');
                      onStatus({ ...status, codex });
                    })
                  }
                >
                  {busy === 'login' ? 'Finish signing in in your browser…' : 'Sign in with ChatGPT'}
                </Button>
                {loginUrl && (
                  <Button startIcon={<IconExternalLink size={16} />} onClick={() => link(loginUrl)}>
                    Open sign-in page
                  </Button>
                )}
              </>
            ) : (
              <>
                <Typography sx={{ mb: 1.5 }}>Install the OpenAI Codex CLI, then check again.</Typography>
                <Stack
                  direction="row"
                  alignItems="center"
                  sx={{ bgcolor: 'action.hover', p: 1, borderRadius: 1 }}
                >
                  <Box component="code" sx={{ flex: 1, fontSize: 12 }}>
                    npm install -g @openai/codex
                  </Box>
                  <IconButton
                    aria-label="Copy install command"
                    onClick={() =>
                      void run('copy', async () => {
                        await navigator.clipboard.writeText('npm install -g @openai/codex');
                        setCopied(true);
                      })
                    }
                  >
                    <IconCopy size={16} />
                  </IconButton>
                  {copied && <Typography variant="caption">Copied</Typography>}
                </Stack>
                <Stack direction="row">
                  <Button size="small" onClick={() => link('https://developers.openai.com/codex/cli')}>
                    Installation guide
                  </Button>
                  <Button
                    size="small"
                    disabled={!!busy}
                    onClick={() =>
                      void run('check', async () => onStatus(await command('connection_status')))
                    }
                  >
                    Check again
                  </Button>
                </Stack>
              </>
            )}
          </MainCard>
          <MainCard variant="outlined">
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
              <Box>
                <Typography variant="h4">Claude</Typography>
                <Typography variant="caption" color="text.secondary">
                  Anthropic API key
                </Typography>
              </Box>
              {status?.claude.has_key && <Chip label="Connected" color="success" size="small" />}
            </Stack>
            {status?.claude.has_key ? (
              <>
                <Typography sx={{ mb: 2 }}>
                  Key{' '}
                  {status.claude.key_source === 'environment'
                    ? 'from the ANTHROPIC_API_KEY environment variable'
                    : 'saved in Windows Credential Manager'}
                  .
                </Typography>
                <TextField
                  select
                  label="Model"
                  fullWidth
                  size="small"
                  value={settings.claude_model}
                  disabled={!!busy}
                  onChange={(e) => update({ claude_model: e.target.value })}
                >
                  <MenuItem value="claude-opus-5-5">Claude Opus 5.5 · Best</MenuItem>
                  <MenuItem value="claude-sonnet-5-5">Claude Sonnet 5.5 · Faster</MenuItem>
                  <MenuItem value="claude-haiku-5-5">Claude Haiku 5.5 · Cheapest</MenuItem>
                </TextField>
                {status.claude.key_source === 'saved' && (
                  <Button
                    color="error"
                    size="small"
                    disabled={!!busy}
                    onClick={() =>
                      void run('remove', async () =>
                        onStatus({ ...status, claude: await command('remove_claude_key') }),
                      )
                    }
                  >
                    Remove key
                  </Button>
                )}
              </>
            ) : (
              <Box
                component="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (status)
                    void run('key', async () => {
                      const claude = await command('save_claude_key', { key: key.trim() });
                      setKey('');
                      onStatus({ ...status, claude });
                    });
                }}
              >
                <Stack direction="row" spacing={1}>
                  <TextField
                    label="Anthropic API key"
                    type="password"
                    autoComplete="off"
                    size="small"
                    fullWidth
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    disabled={!!busy}
                  />
                  <Button
                    type="submit"
                    variant="contained"
                    startIcon={<IconKey size={16} />}
                    disabled={!!busy || !key.trim()}
                  >
                    Save
                  </Button>
                </Stack>
                <Button size="small" onClick={() => link('https://platform.claude.com/settings/keys')}>
                  Get an API key
                </Button>
              </Box>
            )}
            {status?.claude.claude_code_installed && (
              <Typography variant="caption" color="text.secondary">
                Claude Code is installed. This app uses an Anthropic API key for Claude dashboards.
              </Typography>
            )}
          </MainCard>
          {error && <Alert severity="error">{error}</Alert>}
          <Divider />
          <Typography variant="h4">Use for dashboards</Typography>
          <ToggleButtonGroup
            exclusive
            fullWidth
            value={settings.provider ?? 'auto'}
            onChange={(_, value) => {
              if (value) update({ provider: value === 'auto' ? null : value });
            }}
            disabled={!!busy}
          >
            <ToggleButton value="auto">Automatic</ToggleButton>
            <ToggleButton value="codex">ChatGPT</ToggleButton>
            <ToggleButton value="claude">Claude</ToggleButton>
          </ToggleButtonGroup>
          <Typography variant="caption" color="text.secondary">
            Automatic uses ChatGPT first, then Claude.
          </Typography>
          <TextField
            label="Codex model (optional)"
            size="small"
            helperText="Leave blank for the Codex default"
            defaultValue={settings.codex_model ?? ''}
            onBlur={(e) => {
              const value = e.target.value.trim() || null;
              if (value !== settings.codex_model) update({ codex_model: value });
            }}
            disabled={!!busy}
          />
          <Divider />
          <Typography variant="h4">Privacy</Typography>
          <FormControlLabel
            control={
              <Switch
                checked={settings.share_samples}
                disabled={!!busy}
                onChange={(_, checked) => update({ share_samples: checked })}
              />
            }
            label="Send example values with column names"
          />
          <Typography variant="caption" color="text.secondary">
            Settings and dashboards are stored in{' '}
            <Box component="span" sx={{ overflowWrap: 'anywhere' }}>
              {location}
            </Box>
          </Typography>
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
