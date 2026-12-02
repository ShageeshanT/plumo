import type { ConnectionStatus, Settings } from '../../types';

/** What the two provider blocks in Settings share: the current state and the guarded actions. */
export interface ConnectionContext {
  settings: Settings;
  status: ConnectionStatus | null;
  onStatus: (status: ConnectionStatus) => void;
  /** Name of the action in flight, or an empty string. Controls are disabled while it is set. */
  busy: string;
  /** Runs an action under `name`: sets busy, clears the error, and shows a failure in the dialog. */
  run: (name: string, action: () => Promise<void>) => Promise<void>;
  /** Saves a change to the settings. */
  update: (patch: Partial<Settings>) => void;
  /** Opens a web page in the system browser. */
  link: (url: string) => void;
}
