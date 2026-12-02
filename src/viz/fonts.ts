import { useEffect, useState } from 'react';
import { forgetWidths } from './measure';

let waiting: Promise<void> | null = null;

function loaded(family: string): boolean {
  try {
    return document.fonts.check(`400 11px ${family}`) && document.fonts.check(`600 12px ${family}`);
  } catch {
    return true;
  }
}

/**
 * Whether the chart font is ready to measure. Charts lay out their labels from
 * measured text, so they wait (at most a second) for Inter before the first draw.
 */
export function useFontsReady(family: string): boolean {
  const [ready, setReady] = useState(() => loaded(family));
  useEffect(() => {
    if (ready) return;
    let live = true;
    waiting ??= Promise.race([
      Promise.all([document.fonts.load(`400 11px ${family}`), document.fonts.load(`600 12px ${family}`)]),
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]).then(forgetWidths, forgetWidths);
    waiting.then(() => {
      if (live) setReady(true);
    });
    return () => {
      live = false;
    };
  }, [ready, family]);
  return ready;
}
