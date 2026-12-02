import type { ComponentPropsWithRef } from 'react';
import { Switch as RSwitch } from 'radix-ui';
import { cx } from './util';
import styles from './Switch.module.css';

/**
 * Radix Switch props: `checked`, `onCheckedChange(checked)`, `disabled`, `id`, `aria-label`.
 * Pair it with a `<label htmlFor>` (or give it an aria-label).
 */
export type SwitchProps = Omit<ComponentPropsWithRef<typeof RSwitch.Root>, 'children' | 'asChild'>;

/** An on/off switch: an outline when off, ink when on. */
export function Switch({ className, ...rest }: SwitchProps) {
  return (
    <RSwitch.Root className={cx(styles.track, className)} {...rest}>
      <RSwitch.Thumb className={styles.thumb} />
    </RSwitch.Root>
  );
}

/** The switch drawing alone, for a control that owns the behaviour (MenuSwitchItem). */
export function SwitchGlyph({ checked, className }: { checked: boolean; className?: string }) {
  const state = checked ? 'checked' : 'unchecked';
  return (
    <span aria-hidden className={cx(styles.track, className)} data-state={state}>
      <span className={styles.thumb} data-state={state} />
    </span>
  );
}
