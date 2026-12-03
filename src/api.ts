import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';
import { mockCommand, mockListen } from './mock';
import type { ChartCopy } from './viz/copy';
import type {
  ClaudeStatus,
  CodexStatus,
  ConnectionStatus,
  DashboardMeta,
  DashboardView,
  FolderInfo,
  LocalStatus,
  Settings,
  TablePreview,
} from './types';

export const isTauri = '__TAURI_INTERNALS__' in window;
interface Commands {
  copy_chart: [{ chart: ChartCopy }, null];
  get_settings: [undefined, Settings];
  save_settings: [{ settings: Settings }, Settings];
  connection_status: [undefined, ConnectionStatus];
  codex_sign_in: [undefined, CodexStatus];
  save_claude_key: [{ key: string }, ClaudeStatus];
  remove_claude_key: [undefined, ClaudeStatus];
  open_folder: [{ path: string }, FolderInfo];
  refresh_folder: [undefined, FolderInfo];
  current_folder: [undefined, FolderInfo | null];
  generate_dashboard: [{ question: string; baseId: string | null }, DashboardView];
  list_dashboards: [undefined, DashboardMeta[]];
  open_dashboard: [{ id: string }, DashboardView];
  delete_dashboard: [{ id: string }, null];
  data_location: [undefined, string];
  // Added with the Berry redesign. See docs/berry-redesign.md.
  /** First `limit` rows of one catalog table (max 500), with its column profile. */
  preview_table: [{ table: string; limit: number }, TablePreview];
  /** Replaces one widget's SQL after checking it runs and fits the widget; saves; returns the refreshed view. */
  run_widget: [{ dashboardId: string; widgetId: string; sql: string }, DashboardView];
  /** Removes one widget from a saved dashboard (the old spec goes into versions). */
  remove_widget: [{ dashboardId: string; widgetId: string }, DashboardView];
  /** Restores the previous version of a dashboard (after an AI change, SQL edit or removal). */
  undo_dashboard: [{ id: string }, DashboardView];
  rename_dashboard: [{ id: string; title: string }, DashboardMeta[]];
  /** Copies a dashboard; returns the new list (the copy is titled "<title> copy"). */
  duplicate_dashboard: [{ id: string }, DashboardMeta[]];
  pin_dashboard: [{ id: string; pinned: boolean }, DashboardMeta[]];
  /** Writes text to a path the user picked in a save dialog (CSV, HTML exports). */
  save_text_file: [{ path: string; contents: string }, null];
  /** Starts or stops watching the open folder; changes emit `folder-changed`. */
  watch_folder: [{ enabled: boolean }, null];
  // Private AI (local model). See docs/local-ai.md.
  local_status: [undefined, LocalStatus];
  /**
   * Starts downloading and verifying the engine and model in the background and returns at once.
   * Progress arrives as `local-install` events whose payload is a LocalInstall as JSON text.
   * Ends with stage 'done', 'error' or 'cancelled'. Resumes a partial download.
   * `modelPath`: a model file the user picked (checked in full, then linked or copied, never
   * moved or changed); null uses LocalStatus.found_model if there is one, otherwise downloads.
   */
  install_local: [{ modelPath: string | null }, null];
  cancel_local_install: [undefined, null];
  /** Deletes the downloaded engine and model (stops the engine first). */
  remove_local: [undefined, LocalStatus];
}
export function command<K extends keyof Commands>(
  name: K,
  ...args: Commands[K][0] extends undefined ? [] : [Commands[K][0]]
): Promise<Commands[K][1]> {
  const payload = args[0] as Record<string, unknown> | undefined;
  return (isTauri ? invoke(name, payload) : mockCommand(name, payload)) as Promise<Commands[K][1]>;
}
export async function onEvent(name: string, handler: (payload: string) => void) {
  return isTauri ? listen<string>(name, (event) => handler(event.payload)) : mockListen(name, handler);
}
export async function chooseFolder() {
  return isTauri
    ? open({ directory: true, multiple: false, title: 'Choose a folder of data files' })
    : 'C:\\Users\\demo\\Documents\\Sales data';
}
/** A file picker for the private AI's model file (.gguf); null if cancelled. In the browser demo, a fake path. */
export async function chooseModelFile(): Promise<string | null> {
  if (!isTauri) return 'D:\\Models\\Qwen3.5-4B-Q4_K_M.gguf';
  const picked = await open({
    multiple: false,
    directory: false,
    title: 'Choose the model file',
    filters: [{ name: 'Model file', extensions: ['gguf'] }],
  });
  return typeof picked === 'string' ? picked : null;
}
/** A save dialog; returns the chosen path, or null if cancelled. In the browser demo, a fake path. */
export async function chooseSavePath(defaultName: string, extension: string): Promise<string | null> {
  if (!isTauri) return `C:\\Users\\demo\\Downloads\\${defaultName}`;
  const { save } = await import('@tauri-apps/plugin-dialog');
  return save({
    defaultPath: defaultName,
    filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
  });
}
export async function openLink(url: string) {
  if (isTauri) await openUrl(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}
