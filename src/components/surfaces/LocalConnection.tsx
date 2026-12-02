import { useState } from 'react';
import { Button, ConfirmDialog, Note, Spinner, TextButton } from '../../ui';
import { InstallLine } from '../local/InstallProgress';
import type { LocalAi } from '../local/useLocalAi';
import { bytes, bytesOf, foundLine, memoryLine, memoryWarning } from '../local/units';
import type { ConnectionContext } from './connection';
import { StatusLine } from './StatusLine';
import styles from './Provider.module.css';

/** Plumo's own private AI: not set up, downloading, ready or running, and Remove. */
export function LocalConnection({ ctx, local }: { ctx: ConnectionContext; local: LocalAi }) {
  const { status, busy, run } = ctx;
  const [confirm, setConfirm] = useState(false);
  const info = status?.local;
  if (!info)
    return (
      <div className={styles.provider}>
        <div className={styles.head}>
          <div className={styles.name}>Private AI</div>
          <StatusLine ready={false}>Checking</StatusLine>
        </div>
        <Spinner label="Checking the private AI" />
      </div>
    );

  const install = local.install;
  const stopped =
    !info.ready && !local.installing && (install?.stage === 'error' || install?.stage === 'cancelled');
  const warning = memoryWarning(info);
  const found = foundLine(info);
  // A model file that failed its check (or whose check was cancelled) has no download to continue.
  const fileStopped = stopped && local.usingFile;

  return (
    <div className={styles.provider}>
      <div className={styles.head}>
        <div className={styles.name}>
          {info.model_name} <span className={styles.via}>on this computer</span>
        </div>
        {info.ready ? (
          <StatusLine ready>{info.running ? 'Ready · running' : 'Ready'}</StatusLine>
        ) : local.installing ? (
          <StatusLine ready={false}>Setting up</StatusLine>
        ) : (
          <StatusLine ready={false}>Not set up</StatusLine>
        )}
      </div>

      {info.ready ? (
        <p className={styles.text}>
          Designs dashboards without your data leaving this computer. A new dashboard takes one to two minutes
          on a typical laptop.
        </p>
      ) : local.installing ? (
        <InstallLine local={local} modelName={info.model_name} />
      ) : found ? (
        <p className={styles.text}>
          Designs dashboards without your data leaving this computer. {found}{' '}
          {info.download_bytes > 0
            ? `Only the ${bytes(info.download_bytes)} engine will be downloaded.`
            : 'Nothing needs to be downloaded.'}
        </p>
      ) : (
        <p className={styles.text}>
          Designs dashboards without your data leaving this computer. Free to use; a{' '}
          {bytes(info.download_bytes)} download, once.
        </p>
      )}

      {stopped &&
        (install.stage === 'error' ? (
          <Note tone="error">
            {install.message?.trim() || 'The download stopped.'}
            {fileStopped ? '' : ' Trying again continues from where it stopped.'}
          </Note>
        ) : fileStopped ? (
          <Note role="status">Setup cancelled.</Note>
        ) : (
          <Note role="status">
            Download cancelled{install.total > 0 ? ` at ${bytesOf(install.received, install.total)}` : ''}.
            Trying again continues from where it stopped.
          </Note>
        ))}

      <p className={warning ? styles.warn : styles.small}>
        Memory: {memoryLine(info)}.{warning ? ` ${warning}` : ''}
      </p>

      <div className={styles.actions}>
        {info.ready ? (
          <Button variant="danger" size="sm" disabled={!!busy} onClick={() => setConfirm(true)}>
            Remove
          </Button>
        ) : local.installing ? (
          <Button
            size="sm"
            loading={local.cancelling}
            disabled={!!busy}
            onClick={() => void run('cancel-local', local.cancel)}
          >
            Cancel
          </Button>
        ) : (
          <>
            <Button disabled={!!busy} onClick={() => void run('install-local', () => local.start())}>
              {stopped && !fileStopped ? 'Try again' : 'Set up'}
            </Button>
            {!found && (
              <TextButton
                className={styles.link}
                disabled={!!busy}
                onClick={() => void run('install-local-file', local.startFromFile)}
              >
                Use a model file I already have
              </TextButton>
            )}
          </>
        )}
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Remove the private AI?"
        body={`This deletes ${info.model_name} and its engine from this computer. A model file of your own that Plumo linked to stays where it is.`}
        confirmLabel="Remove"
        danger
        onConfirm={() => run('remove-local', local.remove)}
      />
    </div>
  );
}
