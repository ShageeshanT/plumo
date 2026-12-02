import { useEffect, useState } from 'react';
import { command, onEvent, openLink } from '../api';
import { Dialog, Note, Segmented, Switch, useTheme, type SegmentedOption, type ThemeMode } from '../ui';
import type { ConnectionStatus, ProviderKind, Settings } from '../types';
import { ChatGptConnection } from './surfaces/ChatGptConnection';
import { ClaudeConnection } from './surfaces/ClaudeConnection';
import type { ConnectionContext } from './surfaces/connection';
import { SettingsField, SettingsSection } from './surfaces/SettingsSection';
import styles from './Connections.module.css';

type ProviderChoice = ProviderKind | 'auto';

const PROVIDERS: readonly SegmentedOption<ProviderChoice>[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'codex', label: 'ChatGPT' },
  { value: 'claude', label: 'Claude' },
];

const THEMES: readonly SegmentedOption<ThemeMode>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** The Settings dialog: AI connection, privacy and appearance. Render it only while it is open. */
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
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [loginUrl, setLoginUrl] = useState('');
  const [location, setLocation] = useState('Loading');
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
  const ctx: ConnectionContext = {
    settings,
    status,
    onStatus,
    busy,
    run,
    update,
    link: (url) => void run('link', () => openLink(url)),
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title="Settings"
    >
      <SettingsSection
        title="AI connection"
        hint="Plumo asks ChatGPT or Claude to design each dashboard. Your files stay on this computer."
      >
        <ChatGptConnection ctx={ctx} loginUrl={loginUrl} />
        <ClaudeConnection ctx={ctx} />
        {error && <Note tone="error">{error}</Note>}
        <SettingsField label="Use for dashboards" help="Automatic uses ChatGPT first, then Claude.">
          <Segmented
            aria-label="Use for dashboards"
            options={PROVIDERS}
            value={settings.provider ?? 'auto'}
            disabled={!!busy}
            onValueChange={(value) => update({ provider: value === 'auto' ? null : value })}
          />
        </SettingsField>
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
