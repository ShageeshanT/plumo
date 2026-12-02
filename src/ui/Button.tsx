import type { ComponentPropsWithRef } from 'react';
import { Spinner } from './Spinner';
import { cx, renderIcon, type ControlSize, type IconLike } from './util';
import styles from './Button.module.css';

/** `default` 1px border; `solid` ink on paper (one per view); `ghost` no border; `danger` border with --neg text. */
export type ButtonVariant = 'default' | 'solid' | 'ghost' | 'danger';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  /** Defaults to `default`. */
  variant?: ButtonVariant;
  /** `md` 30px (default), `sm` 26px. */
  size?: ControlSize;
  /** Leading icon: a Tabler component (`icon={IconRefresh}`) or an element. */
  icon?: IconLike;
  /**
   * Busy: a spinner takes the icon's place (or covers the label when there is no
   * icon), clicks are ignored and the width stays the same. Focus is kept.
   */
  loading?: boolean;
}

/** A 30px (or 26px) text button. Labels are sentence case; that is the caller's job. */
export function Button({
  variant = 'default',
  size = 'md',
  icon,
  loading = false,
  type = 'button',
  className,
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const hasIcon = icon != null;
  return (
    <button
      type={type}
      {...rest}
      aria-busy={loading || undefined}
      aria-disabled={loading || rest['aria-disabled']}
      data-loading={loading || undefined}
      className={cx(styles.button, styles[variant], styles[size], className)}
      onClick={loading ? undefined : onClick}
    >
      {hasIcon && <span className={styles.icon}>{loading ? <Spinner /> : renderIcon(icon)}</span>}
      <span className={cx(styles.label, loading && !hasIcon && styles.hidden)}>{children}</span>
      {loading && !hasIcon && (
        <span className={styles.cover}>
          <Spinner />
        </span>
      )}
    </button>
  );
}
