import { IconDownload } from '@tabler/icons-react';
import type { LocalStatus } from '../../types';
import { Button, Note, TextButton, toast } from '../../ui';
import { Page } from '../dashboard/Page';
import { InstallProgress } from './InstallProgress';
import type { LocalAi } from './useLocalAi';
import { bytes, bytesOf, foundLine, memoryLine, memoryWarning } from './units';
import styles from './SetupPage.module.css';

export interface SetupPageProps {
  local: LocalAi;
  status: LocalStatus;
  /** Marks the prompt as answered and opens Settings at the AI section. */
  onUseAnother: () => void;
}

/**
 * The first-run page that offers Plumo's private AI: what it is, what it costs to download
 * and whether this computer has the memory for it. Then the download, and any stop or failure.
 */
export function SetupPage({ local, status, onUseAnother }: SetupPageProps) {
  const install = local.install;
  if (local.installing) return <Installing local={local} status={status} />;
  if (install?.stage === 'done')
    return (
      <Page>
        <h1>Private AI is ready</h1>
        <p className={styles.lede}>{status.model_name} runs on this computer.</p>
      </Page>
    );

  // A model file on this computer that failed its check, or whose check was cancelled: there is no
  // download to continue.
  const fileStopped = local.usingFile && (install?.stage === 'error' || install?.stage === 'cancelled');
  const stopped =
    install?.stage === 'error' ? (
      <Note tone="error" className={styles.note}>
        {sentence(install.message) ?? 'The download stopped.'}
        {fileStopped ? '' : ' Try again to continue from where it stopped.'}
      </Note>
    ) : fileStopped ? (
      <Note className={styles.note} role="status">
        Setup cancelled.
      </Note>
    ) : install?.stage === 'cancelled' ? (
      <Note className={styles.note} role="status">
        Download cancelled{install.total > 0 ? ` at ${bytesOf(install.received, install.total)}` : ''}. Trying
        again continues from where it stopped.
      </Note>
    ) : null;
  const warning = memoryWarning(status);
  const found = foundLine(status);
  const start = () => void local.start();
  const startFromFile = () => void local.startFromFile().catch((e) => toast(String(e), { tone: 'error' }));

  return (
    <Page>
      <h1>Set up private AI</h1>
      <p className={styles.lede}>
        Plumo can design your dashboards with a small AI model that runs on this computer. Your data never
        leaves it, and it is free to use.
      </p>
      {stopped}
      <dl className={styles.facts}>
        <div className={styles.fact}>
          <dt>Model</dt>
          <dd>{status.model_name}, an open-source model</dd>
        </div>
        <div className={styles.fact}>
          <dt>Download</dt>
          <dd>
            {found
              ? status.download_bytes <= 0
                ? `${found} Nothing needs to be downloaded.`
                : `${found} Only the ${bytes(status.download_bytes)} engine will be downloaded.`
              : status.download_bytes <= 0
                ? 'Nothing left to download'
                : status.partial_bytes > 0
                  ? `${bytes(status.download_bytes)}, once. ${bytes(status.partial_bytes)} is already downloaded.`
                  : `${bytes(status.download_bytes)}, once`}
          </dd>
        </div>
        <div className={styles.fact}>
          <dt>Memory</dt>
          <dd>{memoryLine(status)}. It needs about 3.5 GB free while it works.</dd>
        </div>
        <div className={styles.fact}>
          <dt>Speed</dt>
          <dd>A new dashboard takes one to two minutes on a typical laptop.</dd>
        </div>
      </dl>
      {warning && (
        <Note tone="warn" className={styles.note}>
          {warning}
        </Note>
      )}
      <div className={styles.actions}>
        {found ? (
          <Button variant="solid" onClick={start}>
            {stopped && !fileStopped ? 'Try again' : 'Set up'}
          </Button>
        ) : (
          <Button variant="solid" icon={IconDownload} onClick={start}>
            {stopped && !fileStopped
              ? 'Try again'
              : status.partial_bytes > 0
                ? 'Continue the download'
                : 'Download and set up'}
          </Button>
        )}
        <Button onClick={onUseAnother}>Use another AI</Button>
      </div>
      {!found && (
        <p className={styles.fromFile}>
          <TextButton onClick={startFromFile}>Use a model file I already have</TextButton>
        </p>
      )}
      <p className={styles.quiet}>
        Nothing is downloaded until you choose to. You can change this later in Settings.
      </p>
    </Page>
  );
}

function Installing({ local, status }: { local: LocalAi; status: LocalStatus }) {
  return (
    <Page>
      <h1>Setting up private AI</h1>
      <p className={styles.lede}>
        You can open a folder and keep working while it downloads. If Plumo is closed before it finishes, you
        can continue from where it stopped next time.
      </p>
      <div className={styles.progress}>
        <InstallProgress local={local} modelName={status.model_name} />
      </div>
      <div className={styles.actions}>
        <Button
          loading={local.cancelling}
          onClick={() => void local.cancel().catch((e) => toast(String(e), { tone: 'error' }))}
        >
          Cancel
        </Button>
      </div>
    </Page>
  );
}

/** A backend message as a sentence that ends with a full stop, or null when there is none. */
function sentence(message: string | null): string | null {
  const text = message?.trim();
  if (!text) return null;
  return /[.?]$/.test(text) ? text : `${text}.`;
}
