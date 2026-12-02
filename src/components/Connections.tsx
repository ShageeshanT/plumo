import { useEffect, useState } from 'react';
import { command, onEvent, openLink } from '../api';
import {
  Button,
  Dialog,
  Note,
  Segmented,
  Switch,
  useTheme,
  type SegmentedOption,
  type ThemeMode,
} from '../ui';
import type { ConnectionStatus, Settings } from '../types';
import type { LocalAi } from './local/useLocalAi';
import { ChatGptConnection } from './surfaces/ChatGptConnection';
import { ClaudeConnection } from './surfaces/ClaudeConnection';
import type { ConnectionContext } from './surfaces/connection';
import { ExternalModels } from './surfaces/ExternalModels';
import { LocalConnection } from './surfaces/LocalConnection';
import { ProviderChoice } from './surfaces/ProviderChoice';
import { SettingsField, SettingsSection } from './surfaces/SettingsSection';
import styles from './Connections.module.css';

const THEMES: readonly SegmentedOption<ThemeMode>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Which section shows a failed action's message: the one holding the control that ran it. */
const SECTION_OF: Record<string, 'local' | 'other' | 'choice'> = {
  'install-local': 'local',
  'cancel-local': 'local',
  'remove-local': 'local',
  settings: 'choice',
};

/** How long "Found 2" or "Nothing new found" stays beside Detect. */
const DETECTED_MS = 5000;

/** The AIs that can answer now, as keys, to tell what a new check found. */
function available(status: ConnectionStatus): Set<string> {
  const keys = status.external.map((model) => `external:${model.base_url}#${model.model}`);
  if (status.codex.installed && status.codex.signed_in) keys.push('codex');
  if (status.claude.has_key) keys.push('claude');
  return new Set(keys);
}

/** The Settings dialog: the AI, privacy and appearance. Render it only while it is open. */
export function Connections({
  settings,
  status,
  local,
  onStatus,
  onSettings,
  onClose,
}: {
  settings: Settings;
  status: ConnectionStatus | null;
  local: LocalAi;
  onStatus: (status: ConnectionStatus) => void;
  onSettings: (settings: Settings) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<{ action: string; message: string } | null>(null);
  const [loginUrl, setLoginUrl] = useState('');
  const [location, setLocation] = useState('Loading');
  const [detected, setDetected] = useState('');
  const theme = useTheme();

  useEffect(() => {
    let active = true;
    let cleanup: (() => void) | undefined;
    void onEvent('codex-login-url', (url) => {
      if (active) setLoginUrl(url);
    })
      .then((stop) => {
        if (active) cleanup = stop;
        else stop();
      })
      .catch((e) => {
        if (active) setError({ action: 'login', message: String(e) });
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

  useEffect(() => {
    if (!detected) return;
    const timer = window.setTimeout(() => setDetected(''), DETECTED_MS);
    return () => clearTimeout(timer);
  }, [detected]);

  async function run(name: string, action: () => Promise<void>) {
    setBusy(name);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError({ action: name, message: String(e) });
    } finally {
      setBusy('');
    }
  }

  const update = (patch: Partial<Settings>) =>
    void run('settings', () => onSettings({ ...settings, ...patch }));
  const ctx: ConnectionContext = {
    settings,
    status,
    onStatus,
    busy,
    run,
    update,
    link: (url) => void run('link', () => openLink(url)),
  };

  const detect = () =>
    void run('detect', async () => {
      setDetected('');
      const before = status ? available(status) : new Set<string>();
      const next = await command('connection_status');
      const added = [...available(next)].filter((key) => !before.has(key)).length;
      onStatus(next);
      setDetected(added > 0 ? `Found ${added}` : 'Nothing new found');
    });

  const errorIn = (section: 'local' | 'other' | 'choice') =>
    error && (SECTION_OF[error.action] ?? 'other') === section ? (
      <Note tone="error">{error.message}</Note>
    ) : null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title="Settings"
      initialFocus="dialog"
    >
      <SettingsSection title="Private AI" hint="Runs on this computer, so your data never leaves it.">
        <LocalConnection ctx={ctx} local={local} />
        {errorIn('local')}
      </SettingsSection>

      <SettingsSection
        title="Other AI on this computer"
        hint="ChatGPT and Claude run online and receive column names and summaries, never your files."
        action={
          <>
            <span aria-live="polite">{detected}</span>
            <Button
              size="sm"
              loading={busy === 'detect'}
              disabled={!!busy && busy !== 'detect'}
              onClick={detect}
            >
              Detect
            </Button>
          </>
        }
      >
        <ChatGptConnection ctx={ctx} loginUrl={loginUrl} />
        <ClaudeConnection ctx={ctx} />
        <ExternalModels ctx={ctx} />
        {errorIn('other')}
      </SettingsSection>

      <SettingsSection
        title="Use for dashboards"
        hint="Plumo only uses the AI you choose here. It never switches to another one on its own."
      >
        <ProviderChoice ctx={ctx} local={local} />
        {errorIn('choice')}
      </SettingsSection>

      <SettingsSection title="Privacy" hint="What leaves this computer when you ask for a dashboard.">
        <SettingsField
          label="Share sample values"
          htmlFor="settings-share"
          help="On: a few example values from each column are sent with the column names. Off: only column names and short summaries are sent. Rows and files are never sent."
        >
          <Switch
            id="settings-share"
            checked={settings.share_samples}
            disabled={!!busy}
            onCheckedChange={(checked) => update({ share_samples: checked })}
          />
        </SettingsField>
        <p className={styles.location}>
          Settings and dashboards are stored in <span className={styles.path}>{location}</span>
        </p>
      </SettingsSection>

      <SettingsSection title="Appearance" hint="System follows your Windows setting.">
        <Segmented aria-label="Theme" options={THEMES} value={theme.mode} onValueChange={theme.setMode} />
      </SettingsSection>
    </Dialog>
  );
}
