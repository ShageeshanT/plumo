import type { ReactNode } from 'react';
import { Tooltip } from 'radix-ui';
import { Toaster } from './Toaster';

/** Wrap the app once: tooltips share one 400ms delay, and toasts render at the bottom right. */
export function UiProvider({ children }: { children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={400} skipDelayDuration={300}>
      {children}
      <Toaster />
    </Tooltip.Provider>
  );
}
