import { useState, type FormEvent } from 'react';
import { command } from '../../api';
import { Button, Select, TextButton, TextField, type SelectOption } from '../../ui';
import type { ConnectionContext } from './connection';
import { StatusLine } from './StatusLine';
import styles from './Provider.module.css';

const MODELS: readonly SelectOption<string>[] = [
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 · best' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · faster' },
  { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · cheapest' },
];

/** Claude through an Anthropic API key: saved, from the environment, or missing. */
export function ClaudeConnection({ ctx }: { ctx: ConnectionContext }) {
  const { settings, status, busy, run, update, link, onStatus } = ctx;
  const claude = status?.claude;
  const [key, setKey] = useState('');
  // A model saved by hand that is not in the list still shows as the selected value.
  const models = MODELS.some((m) => m.value === settings.claude_model)
    ? MODELS
    : [...MODELS, { value: settings.claude_model, label: settings.claude_model }];

  function save(event: FormEvent) {
    event.preventDefault();
    if (!status) return;
    void run('key', async () => {
      const saved = await command('save_claude_key', { key: key.trim() });
      setKey('');
      onStatus({ ...status, claude: saved });
    });
  }

  return (
    <div className={styles.provider}>
      <div className={styles.head}>
        <div className={styles.name}>
          Claude <span className={styles.via}>API key</span>
        </div>
        {!claude ? (
          <StatusLine ready={false}>Checking</StatusLine>
        ) : claude.has_key ? (
          <StatusLine ready>
            Ready · {claude.key_source === 'environment' ? 'key from the environment' : 'key saved'}
          </StatusLine>
        ) : (
          <StatusLine ready={false}>No key</StatusLine>
        )}
      </div>
      {claude?.has_key ? (
        <>
          <p className={styles.text}>
            {claude.key_source === 'environment'
              ? 'Uses the key in the ANTHROPIC_API_KEY environment variable.'
              : 'Uses the key saved in Windows Credential Manager. It is not shown again.'}
          </p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="settings-claude-model">
              Model
            </label>
            <Select
              id="settings-claude-model"
              options={models}
              value={settings.claude_model}
              disabled={!!busy}
              onValueChange={(value) => update({ claude_model: value })}
            />
          </div>
          {claude.key_source === 'saved' && (
            <div className={styles.actions}>
              <Button
                variant="danger"
                size="sm"
                loading={busy === 'remove'}
                disabled={!!busy && busy !== 'remove'}
                onClick={() =>
                  void run('remove', async () => {
                    const next = await command('remove_claude_key');
                    onStatus({ ...status!, claude: next });
                  })
                }
              >
                Remove key
              </Button>
            </div>
          )}
        </>
      ) : (
        <form onSubmit={save} className={styles.field}>
          <label className={styles.label} htmlFor="settings-claude-key">
            Anthropic API key
          </label>
          <div className={styles.keyForm}>
            <TextField
              id="settings-claude-key"
              type="password"
              autoComplete="off"
              placeholder="sk-ant-"
              value={key}
              disabled={!!busy || !claude}
              onChange={(event) => setKey(event.target.value)}
            />
            <Button
              type="submit"
              loading={busy === 'key'}
              disabled={(!!busy && busy !== 'key') || !key.trim()}
            >
              Save
            </Button>
          </div>
          <div>
            <TextButton
              className={styles.link}
              onClick={() => link('https://platform.claude.com/settings/keys')}
            >
              Get an API key
            </TextButton>
          </div>
        </form>
      )}
      <p className={styles.small}>
        {claude?.claude_code_installed ? 'Claude Code is installed, but a ' : 'A '}
        Claude subscription login cannot be used here: it only works inside Anthropic&rsquo;s own apps. Plumo
        needs an API key, which is billed separately from a subscription.
      </p>
    </div>
  );
}
