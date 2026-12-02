import type { ComponentPropsWithRef, ReactNode } from 'react';
import { IconChevronRight } from '@tabler/icons-react';
import { cx } from './util';
import styles from './SectionLabel.module.css';

export interface SectionLabelProps extends Omit<ComponentPropsWithRef<'div'>, 'children'> {
  /** The label text, written in sentence case; CSS makes it uppercase. */
  children: ReactNode;
  /** A number after the label ("Tables 3"). */
  count?: ReactNode;
  /** At the right: an `xs` IconButton (the "+" for a new dashboard) or a Menu. */
  action?: ReactNode;
  /** With `onOpenChange`, the label becomes a toggle for the section below it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Id of the section the toggle shows and hides (aria-controls). */
  controls?: string;
}

/**
 * The 11px uppercase sidebar label, the one place uppercase appears. Its text lines
 * up with Row labels when both sit in the same list container (8px side padding).
 */
export function SectionLabel({
  children,
  count,
  action,
  open = false,
  onOpenChange,
  controls,
  className,
  ...rest
}: SectionLabelProps) {
  const text = (
    <>
      <span>{children}</span>
      {count != null && <span className={styles.count}>{count}</span>}
    </>
  );
  return (
    <div {...rest} className={cx(styles.label, className)}>
      {onOpenChange ? (
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={controls}
          onClick={() => onOpenChange(!open)}
        >
          {text}
          <IconChevronRight
            size={12}
            stroke={2}
            aria-hidden
            className={cx(styles.chevron, open && styles.open)}
          />
        </button>
      ) : (
        text
      )}
      {action != null && <div className={styles.action}>{action}</div>}
    </div>
  );
}
