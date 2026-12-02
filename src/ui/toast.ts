// A small store behind toast(), so any code (not only components) can show one.
// The Toaster component (mounted once by UiProvider) renders what is here.
import { useSyncExternalStore } from 'react';

export type ToastTone = 'default' | 'error';

/** The button on a toast; the toast closes after it runs. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastOptions {
  /** `error` draws the message in --neg and keeps it up for 9s instead of 4.5s. */
  tone?: ToastTone;
  action?: ToastAction;
  /** Stays until dismissed (by the person, or by the function toast() returns). */
  sticky?: boolean;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  duration: number;
  open: boolean;
}

const MAX_VISIBLE = 3;
// Longer than the exit fade, so the toast leaves the list only once it is invisible.
const REMOVE_AFTER_MS = 200;

let items: readonly ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function commit(next: readonly ToastItem[]) {
  items = next;
  listeners.forEach((notify) => notify());
}

function close(ids: readonly number[]) {
  if (ids.length === 0) return;
  commit(items.map((item) => (ids.includes(item.id) ? { ...item, open: false } : item)));
  setTimeout(() => commit(items.filter((item) => !ids.includes(item.id))), REMOVE_AFTER_MS);
}

/**
 * Shows one line at the bottom right of the window and returns a function that
 * dismisses it. A newer toast with the same message replaces the older one, and
 * at most three show at once (the oldest leaves first).
 *
 *   toast('Refreshed 3 tables');
 *   toast('Removed the chart', { action: { label: 'Undo', run: undo } });
 *   toast('Could not read sales.csv. Check that it is closed in Excel.', { tone: 'error' });
 */
export function toast(message: string, options: ToastOptions = {}): () => void {
  const tone = options.tone ?? 'default';
  const item: ToastItem = {
    id: nextId++,
    message,
    tone,
    action: options.action,
    duration: options.sticky ? Infinity : tone === 'error' ? 9000 : 4500,
    open: true,
  };
  commit([...items.filter((existing) => existing.message !== message), item]);
  const open = items.filter((existing) => existing.open);
  close(open.slice(0, Math.max(0, open.length - MAX_VISIBLE)).map((existing) => existing.id));
  return () => dismissToast(item.id);
}

/** Closes a toast by id, with its exit fade. */
export function dismissToast(id: number) {
  if (items.some((item) => item.id === id && item.open)) close([id]);
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}

/** The toasts to render, oldest first. For Toaster. */
export function useToasts(): readonly ToastItem[] {
  return useSyncExternalStore(subscribe, () => items);
}
