import type { ComponentPropsWithRef } from 'react';
import { cx } from './util';
import styles from './TextButton.module.css';

export type TextButtonProps = ComponentPropsWithRef<'button'>;

/**
 * A button that reads as text ("Undo", "Try again", the provider name). It takes
 * its size, weight and colour from the surrounding text; hover underlines it.
 */
export function TextButton({ className, type = 'button', ...rest }: TextButtonProps) {
  return <button type={type} className={cx(styles.textButton, className)} {...rest} />;
}
