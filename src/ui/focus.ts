import { useLayoutEffect, useRef } from 'react';

// The element focus should return to when a layer closes. A dialog opened from a
// menu item would otherwise return to the item, which is gone by then, and focus
// would fall to <body>; Radix labels a menu with its trigger's id, so use that.
function opener(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const triggerId = active.closest('[role="menu"]')?.getAttribute('aria-labelledby');
  return (triggerId && document.getElementById(triggerId)) || active;
}

/**
 * Remembers what opened a dialog or drawer and returns an `onCloseAutoFocus`
 * handler that puts focus back there. It records in a layout effect, which runs
 * before Radix moves focus into the layer.
 */
export function useReturnFocus(open: boolean): (event: Event) => void {
  const target = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (open) target.current = opener();
  }, [open]);

  return (event) => {
    const element = target.current;
    if (!element?.isConnected) return;
    event.preventDefault();
    element.focus({ preventScroll: true });
  };
}
