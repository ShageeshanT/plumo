import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Button } from './Button';
import type { ToastAction } from './toast';
import { cx } from './util';
import styles from './Note.module.css';

export type NoteTone = 'neutral' | 'warn' | 'error';

export interface NoteProps extends Omit<ComponentPropsWithRef<'div'>, 'children'> {
  /** `neutral` --fill with --ink-2 text, `warn` --warn on --warn-fill, `error` --neg on --neg-fill. */
  tone?: NoteTone;
  children: ReactNode;
  /** A small button at the right ("Try again"); the same shape as a toast action. */
  action?: ToastAction;
}

/**
 * An inline message block (skipped files, a failed build). Error notes default to
 * role="alert" so they are announced when they appear; pass `role` to change that.
 */
export function Note({ tone = 'neutral', action, className, children, ...rest }: NoteProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : undefined}
      {...rest}
      className={cx(styles.note, styles[tone], action && styles.withAction, className)}
    >
      <div className={styles.text}>{children}</div>
      {action && (
        <Button size="sm" onClick={action.run}>
          {action.label}
        </Button>
      )}
    </div>
  );
}
