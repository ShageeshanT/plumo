import type { ComponentPropsWithRef } from 'react';
import { cx, renderIcon, type ControlSize, type IconLike } from './util';
import styles from './TextField.module.css';

export interface TextFieldProps extends Omit<ComponentPropsWithRef<'input'>, 'size'> {
  /** `md` 30px (default), `sm` 26px. */
  size?: ControlSize;
  /** Leading icon inside the field (search). */
  icon?: IconLike;
  /** Draws the border in --neg and sets aria-invalid. Put the message next to the field. */
  invalid?: boolean;
  /** Applies to the outer box, for layout. Every other prop, ref included, goes to the input. */
  className?: string;
}

/** A one-line text input. Fills its container's width; set a width through `className`. */
export function TextField({
  size = 'md',
  icon,
  invalid = false,
  className,
  type = 'text',
  ...rest
}: TextFieldProps) {
  const hasIcon = icon != null;
  return (
    <div className={cx(styles.wrap, className)}>
      {hasIcon && <span className={styles.icon}>{renderIcon(icon)}</span>}
      <input
        type={type}
        aria-invalid={invalid || undefined}
        {...rest}
        className={cx(styles.input, styles[size], hasIcon && styles.withIcon, invalid && styles.invalid)}
      />
    </div>
  );
}
