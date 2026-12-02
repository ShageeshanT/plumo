import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { Tooltip as RTooltip } from 'radix-ui';
import { cx } from './util';
import layer from './layer.module.css';
import styles from './Tooltip.module.css';

export interface TooltipProps {
  /** What the tooltip says. When empty, the child renders alone. */
  content: ReactNode;
  /** Preferred side; it flips when there is no room. Defaults to `top`. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  /** One element that takes a ref and DOM handlers (a Button, IconButton or native element). */
  children: ReactElement;
}

/**
 * A short label on hover (after 400ms) or keyboard focus. Needs UiProvider above it.
 * It does not open when focus returns to its trigger after a mouse click elsewhere,
 * such as picking a menu item; only hover and keyboard focus open it.
 */
export function Tooltip({ content, side = 'top', align = 'center', children }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // A tooltip opened by hover stays up while the pointer rests; close it when focus
  // moves elsewhere, such as into a dialog opened from the keyboard.
  useEffect(() => {
    if (!open) return;
    const close = (event: FocusEvent) => {
      if (event.target !== triggerRef.current) setOpen(false);
    };
    document.addEventListener('focusin', close);
    return () => document.removeEventListener('focusin', close);
  }, [open]);

  if (content == null || content === false || content === '') return children;

  const onOpenChange = (next: boolean) => {
    const trigger = triggerRef.current;
    if (next && trigger && !trigger.matches(':hover') && !trigger.matches(':focus-visible')) return;
    setOpen(next);
  };

  return (
    <RTooltip.Root open={open} onOpenChange={onOpenChange}>
      <RTooltip.Trigger asChild ref={triggerRef}>
        {children}
      </RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className={cx(layer.pop, styles.tooltip)}
        >
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}
