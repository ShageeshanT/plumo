import { useState } from 'react';
import { IconCopy, IconExternalLink } from '@tabler/icons-react';
import { command } from '../../api';
import { Button, IconButton, Spinner, TextField } from '../../ui';
import type { ConnectionContext } from './connection';
import { StatusLine } from './StatusLine';
import styles from './Provider.module.css';

const INSTALL_COMMAND = 'npm install -g @openai/codex';

/** ChatGPT through the user's own Codex CLI: installed or not, signed in or not. */
export function ChatGptConnection({ ctx, loginUrl }: { ctx: ConnectionContext; loginUrl: string }) {
  const { settings, status, busy, run, update, link, onStatus } = ctx;
  const codex = status?.codex;
  const ready = !!codex?.installed && codex.signed_in;
  return (
    <div className={styles.provider}>
      <div className={styles.head}>
        <div className={styles.name}>
          ChatGPT <span className={styles.via}>through Codex</span>
        </div>
        {!codex ? (
          <StatusLine ready={false}>Checking</StatusLine>
        ) : ready ? (
          <StatusLine ready>Ready{codex.version ? ` · ${codex.version}` : ''}</StatusLine>
        ) : codex.installed ? (
          <StatusLine ready={false}>Not signed in</StatusLine>
        ) : (
          <StatusLine ready={false}>Codex not installed</StatusLine>
        )}
      </div>
      {!codex ? (
        <Spinner label="Checking the connection" />
      ) : ready ? (
        <>
          <p className={styles.text}>Uses your ChatGPT plan through the Codex CLI on this computer.</p>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="settings-codex-model">
              Model
            </label>
            <TextField
              id="settings-codex-model"
              placeholder="Codex default"
              defaultValue={settings.codex_model ?? ''}
              disabled={!!busy}
              autoComplete="off"
              onBlur={(event) => {
                const value = event.target.value.trim() || null;
                if (value !== settings.codex_model) update({ codex_model: value });
              }}
            />
            <p className={styles.small}>Leave blank to use the Codex default.</p>
          </div>
        </>
      ) : codex.installed ? (
        <>
          <p className={styles.text}>Sign in with your ChatGPT account to build dashboards with it.</p>
          {codex.detail && <p className={styles.small}>{codex.detail}</p>}
          <div className={styles.actions}>
            <Button
              loading={busy === 'login'}
              disabled={!!busy && busy !== 'login'}
              onClick={() =>
                void run('login', async () => {
                  const next = await command('codex_sign_in');
                  onStatus({ ...status!, codex: next });
                })
              }
            >
              {busy === 'login' ? 'Finish signing in in your browser' : 'Sign in with ChatGPT'}
            </Button>
            {loginUrl && (
              <Button variant="ghost" icon={IconExternalLink} onClick={() => link(loginUrl)}>
                Open sign-in page
              </Button>
            )}
          </div>
        </>
      ) : (
        <InstallSteps ctx={ctx} />
      )}
    </div>
  );
}

function InstallSteps({ ctx }: { ctx: ConnectionContext }) {
  const { busy, run, link, onStatus } = ctx;
  const [copied, setCopied] = useState(false);
  return (
    <>
      <p className={styles.text}>Install the OpenAI Codex CLI, then check again.</p>
      <div className={styles.command}>
        <code>{INSTALL_COMMAND}</code>
        {copied && <span className={styles.copied}>Copied</span>}
        <IconButton
          icon={IconCopy}
          size="sm"
          aria-label="Copy install command"
          onClick={() =>
            void run('copy', async () => {
              await navigator.clipboard.writeText(INSTALL_COMMAND);
              setCopied(true);
            })
          }
        />
      </div>
      <div className={styles.actions}>
        <Button
          loading={busy === 'check'}
          disabled={!!busy && busy !== 'check'}
          onClick={() => void run('check', async () => onStatus(await command('connection_status')))}
        >
          Check again
        </Button>
        <Button variant="ghost" onClick={() => link('https://developers.openai.com/codex/cli')}>
          Installation guide
        </Button>
      </div>
    </>
  );
}
