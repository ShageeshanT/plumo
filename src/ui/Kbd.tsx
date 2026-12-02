import type { ComponentPropsWithRef } from 'react';
import { cx } from './util';
import styles from './Kbd.module.css';

export type KbdProps = ComponentPropsWithRef<'kbd'>;

/** A small key hint, as in the sidebar's search row: `<Kbd>Ctrl K</Kbd>`. */
export function Kbd({ className, ...rest }: KbdProps) {
  return <kbd className={cx(styles.kbd, className)} {...rest} />;
}
