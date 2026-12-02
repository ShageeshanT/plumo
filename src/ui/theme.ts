// Light / dark / system. The choice is stored per device and applied as
// <html data-theme>, which src/styles/tokens.css reads. "system" removes the
// attribute so the prefers-color-scheme media query decides.
import { useSyncExternalStore } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const KEY = 'plumo.theme';
const listeners = new Set<() => void>();
const media = window.matchMedia('(prefers-color-scheme: dark)');

function read(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

let mode: ThemeMode = read();
const resolve = (): ResolvedTheme => (mode === 'system' ? (media.matches ? 'dark' : 'light') : mode);
let snapshot = `${mode}:${resolve()}`;

function apply() {
  const root = document.documentElement;
  if (mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = mode;
  snapshot = `${mode}:${resolve()}`;
  listeners.forEach((notify) => notify());
}

media.addEventListener('change', apply);
apply();

export function setThemeMode(next: ThemeMode) {
  mode = next;
  try {
    if (next === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {
    /* The choice still applies for this session. */
  }
  apply();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

/**
 * The current theme. `resolved` is what is on screen; components that read CSS
 * variables into JavaScript (charts) re-read them when it changes.
 */
export function useTheme(): { mode: ThemeMode; resolved: ResolvedTheme; setMode: (next: ThemeMode) => void } {
  const value = useSyncExternalStore(subscribe, () => snapshot);
  const [current, resolved] = value.split(':') as [ThemeMode, ResolvedTheme];
  return { mode: current, resolved, setMode: setThemeMode };
}

/** Reads a token from tokens.css, for code that needs the colour as a string. */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
