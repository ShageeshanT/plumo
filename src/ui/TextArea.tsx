import { useCallback, useLayoutEffect, useRef, type ComponentPropsWithRef, type InputEvent } from 'react';
import { cx } from './util';
import styles from './TextArea.module.css';

export interface TextAreaProps extends ComponentPropsWithRef<'textarea'> {
  /** Grows with its content from `rows` (default 1 when growing) up to `maxRows`, then scrolls. */
  autoGrow?: boolean;
  /** Height limit for `autoGrow`, in lines. Defaults to 10. */
  maxRows?: number;
  /** Monospace text, for SQL. */
  mono?: boolean;
  /**
   * No border, padding or focus ring, for a textarea inside a box that draws them
   * itself (the composer). Style the ring with `:focus-within` on that box.
   */
  bare?: boolean;
  /** Draws the border in --neg and sets aria-invalid. */
  invalid?: boolean;
}

/** A multi-line text input. Fills its container's width. */
export function TextArea({
  autoGrow = false,
  maxRows = 10,
  mono = false,
  bare = false,
  invalid = false,
  rows,
  className,
  ref,
  onInput,
  ...rest
}: TextAreaProps) {
  const inner = useRef<HTMLTextAreaElement | null>(null);

  const setRef = useCallback(
    (el: HTMLTextAreaElement | null) => {
      inner.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );

  const fit = useCallback(() => {
    const el = inner.current;
    if (!autoGrow || !el) return;
    const style = getComputedStyle(el);
    const borders = parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
    const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const max = parseFloat(style.lineHeight) * maxRows + padding + borders;
    el.style.height = 'auto';
    const needed = el.scrollHeight + borders;
    el.style.height = `${Math.min(needed, max)}px`;
    el.style.overflowY = needed > max ? 'auto' : 'hidden';
  }, [autoGrow, maxRows]);

  // Refit when a controlled value changes (cleared after sending, filled from a suggestion).
  useLayoutEffect(fit, [fit, rest.value]);

  const handleInput = (event: InputEvent<HTMLTextAreaElement>) => {
    fit();
    onInput?.(event);
  };

  return (
    <textarea
      ref={setRef}
      rows={rows ?? (autoGrow ? 1 : 3)}
      aria-invalid={invalid || undefined}
      onInput={handleInput}
      {...rest}
      className={cx(
        bare ? styles.bare : styles.area,
        autoGrow && styles.grow,
        mono && styles.mono,
        invalid && styles.invalid,
        className,
      )}
    />
  );
}
