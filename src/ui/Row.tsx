import type { ComponentPropsWithRef, ReactNode } from 'react';
import { cx, renderIcon, type IconLike } from './util';
import styles from './Row.module.css';

export interface RowProps extends ComponentPropsWithRef<'button'> {
  /** Leading icon: a Tabler component or an element. */
  icon?: IconLike;
  /** Always visible at the right, in 12px --ink-3: a Kbd, a count, a small pin. */
  trailing?: ReactNode;
  /**
   * Buttons shown at the right only while the row is hovered or focused (and while
   * one of their menus is open); they replace `trailing` then. Use `xs` IconButtons.
   */
  actions?: ReactNode;
  /** The open item: --fill-strong, --ink, weight 500, and aria-current. */
  active?: boolean;
  /** Lets a long label wrap instead of ending in an ellipsis (follow-up questions). */
  wrap?: boolean;
  /** Applies to the outer row. Every other prop, ref included, goes to the row's button. */
  className?: string;
}

/**
 * A sidebar or list row (6px 8px padding, 6px radius, hover --fill). It fills its
 * container: put rows in a list with 8px side padding, as the sidebar does.
 */
export function Row({
  icon,
  trailing,
  actions,
  active = false,
  wrap = false,
  className,
  type = 'button',
  children,
  ...rest
}: RowProps) {
  const hasActions = actions != null;
  return (
    <div
      className={cx(
        styles.row,
        active && styles.active,
        wrap && styles.wrap,
        hasActions && styles.hasActions,
        className,
      )}
    >
      <button type={type} aria-current={active || undefined} {...rest} className={styles.main}>
        {icon != null && <span className={styles.icon}>{renderIcon(icon)}</span>}
        <span className={styles.label}>{children}</span>
        {trailing != null && <span className={styles.trailing}>{trailing}</span>}
      </button>
      {hasActions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
