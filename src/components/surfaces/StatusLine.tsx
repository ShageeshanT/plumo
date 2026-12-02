import type { ReactNode } from 'react';
import { cx } from '../../ui/util';
import styles from './StatusLine.module.css';

/**
 * A state as plain text with a small dot: green when ready, grey when not set up.
 * The text carries the meaning; the dot only repeats it.
 */
export function StatusLine({ ready, children }: { ready: boolean; children: ReactNode }) {
  return (
    <span className={styles.line}>
      <span aria-hidden className={cx(styles.dot, ready && styles.ready)} />
      <span className={styles.text}>{children}</span>
    </span>
  );
}
