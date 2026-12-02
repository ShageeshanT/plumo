import type { ComponentPropsWithRef, ReactNode } from 'react';
import type { ButtonVariant } from './Button';
import { Spinner } from './Spinner';
import { Tooltip, type TooltipProps } from './Tooltip';
import { cx, renderIcon, type IconLike } from './util';
import styles from './Button.module.css';

export interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  /** Required: icon-only buttons are named for screen readers, and the tooltip shows it. */
  'aria-label': string;
  /** A Tabler component (`icon={IconDots}`) or an element. */
  icon: IconLike;
  /** Defaults to `ghost` (no border, --ink-3 until hovered). `default` adds the 1px border. */
  variant?: ButtonVariant;
  /** `md` 30px (default), `sm` 26px (panel headers, dialogs), `xs` 20px (inside rows and section labels). */
  size?: 'md' | 'sm' | 'xs';
  /** Tooltip text; defaults to the aria-label. `false` for none. */
  tooltip?: ReactNode | false;
  tooltipSide?: TooltipProps['side'];
  /** Shows a spinner in place of the icon and ignores clicks. */
  loading?: boolean;
}

/** A square icon-only button with a tooltip naming it. */
export function IconButton({
  icon,
  variant = 'ghost',
  size = 'md',
  tooltip,
  tooltipSide,
  loading = false,
  type = 'button',
  className,
  onClick,
  ...rest
}: IconButtonProps) {
  const button = (
    <button
      type={type}
      {...rest}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      className={cx(
        styles.button,
        styles.square,
        styles[variant],
        size === 'xs' ? styles.xs : styles[size],
        className,
      )}
      onClick={loading ? undefined : onClick}
    >
      {loading ? <Spinner /> : renderIcon(icon)}
    </button>
  );
  if (tooltip === false) return button;
  return (
    <Tooltip content={tooltip ?? rest['aria-label']} side={tooltipSide}>
      {button}
    </Tooltip>
  );
}
