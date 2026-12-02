// Sizes, speeds and times for the private AI's download, in decimal units as Windows Explorer's
// download dialogs and the brief use them ("2.8 GB", "1.2 of 2.7 GB").
import type { LocalInstall, LocalStatus } from '../../types';

const GB = 1e9;
const MB = 1e6;

function unitFor(bytes: number): [number, string, number] {
  if (bytes >= GB) return [GB, 'GB', 1];
  if (bytes >= MB) return [MB, 'MB', 0];
  return [1e3, 'KB', 0];
}

/** "2.8 GB", "26 MB". */
export function bytes(value: number): string {
  const [size, unit, digits] = unitFor(value);
  return `${(value / size).toFixed(digits)} ${unit}`;
}

/** "1.2 of 2.7 GB", "12 of 26 MB": both in the total's unit. */
export function bytesOf(received: number, total: number): string {
  const [size, unit, digits] = unitFor(total);
  return `${(Math.min(received, total) / size).toFixed(digits)} of ${(total / size).toFixed(digits)} ${unit}`;
}

/** "18.4 MB/s", "512 KB/s". */
export function speed(bytesPerSecond: number): string {
  if (bytesPerSecond >= 100 * MB) return `${Math.round(bytesPerSecond / MB)} MB/s`;
  if (bytesPerSecond >= MB) return `${(bytesPerSecond / MB).toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSecond / 1e3))} KB/s`;
}

/** "less than a minute left", "about 4 minutes left", "about 1 hour 20 minutes left". */
export function timeLeft(seconds: number): string {
  if (seconds < 60) return 'less than a minute left';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const h = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return rest === 0 ? `about ${h} left` : `about ${h} ${rest} ${rest === 1 ? 'minute' : 'minutes'} left`;
}

/**
 * What the current stage is doing, in the words the brief uses. `usingFile`: the model comes from
 * a file on this computer, so 'verifying' is checking that file and 'model' is copying it.
 */
export function stageWords(install: LocalInstall | null, modelName: string, usingFile = false): string {
  switch (install?.stage) {
    case 'engine':
      return 'Downloading the engine';
    case 'model':
      return usingFile ? 'Copying the model' : `Downloading ${modelName}`;
    case 'verifying':
      return usingFile ? 'Checking the model file' : 'Checking the files';
    case 'extracting':
      return 'Unpacking the engine';
    case 'done':
      return 'Private AI is ready';
    default:
      return usingFile ? 'Checking the model file' : 'Starting the download';
  }
}

/**
 * Where a found model file is, short enough for one line: its folder's last two parts,
 * e.g. "…\llm-bench\models" for C:\Users\me\Desktop\llm-bench\models\Qwen3.5-4B-Q4_K_M.gguf.
 */
export function shortFolder(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const folder = parts.slice(0, -1);
  if (folder.length <= 2) return folder.join('\\') || path;
  return `…\\${folder.slice(-2).join('\\')}`;
}

/** "Found Qwen3.5-4B on this computer (…\llm-bench\models)." or null when none was found. */
export function foundLine(local: LocalStatus): string | null {
  if (!local.found_model || local.model_installed) return null;
  return `Found ${local.model_name} on this computer (${shortFolder(local.found_model)}).`;
}

/**
 * Below 8 GB in total, or 3.5 GB free, the private AI may be slow or fail to start. Windows
 * reports an 8 GB computer as 7.6 to 7.9 GB (some is reserved for hardware), so the total's
 * line sits just under that, where the target machine does not trip it.
 */
const LOW_TOTAL_GB = 7.5;
const LOW_FREE_GB = 3.5;

const gb = (value: number, digits: number) => `${value.toFixed(digits)} GB`;

/** "16 GB in this computer, 9.1 GB free". */
export function memoryLine(local: LocalStatus): string {
  return `${gb(local.ram_total_gb, 0)} in this computer, ${gb(local.ram_available_gb, 1)} free`;
}

/** A plain warning when memory is short, or null. */
export function memoryWarning(local: LocalStatus): string | null {
  if (local.ram_total_gb < LOW_TOTAL_GB)
    return `This computer has ${gb(local.ram_total_gb, 0)} of memory. The private AI needs about ${LOW_FREE_GB} GB free while it works, so it may be slow or fail to start here. ChatGPT or Claude may suit this computer better.`;
  if (local.ram_available_gb < LOW_FREE_GB)
    return `Only ${gb(local.ram_available_gb, 1)} of memory is free right now. Close some programs before asking a question, or the private AI may be slow or fail to start.`;
  return null;
}
