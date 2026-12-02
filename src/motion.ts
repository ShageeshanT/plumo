import { flushSync } from 'react-dom';

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Applies a state change as a 150ms cross-fade of the window (the duration is set
 * in styles/app.css) when the webview supports view transitions. Instant otherwise,
 * and for people who ask for reduced motion.
 */
export function smooth(update: () => void) {
  if (!('startViewTransition' in document) || reducedMotion()) {
    update();
    return;
  }
  const transition = document.startViewTransition(() => flushSync(update));
  // A transition skipped by a newer one, or timed out, still applies the update; only the fade is lost.
  transition.ready.catch(() => {});
}
