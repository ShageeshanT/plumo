import type { ReactNode, Ref } from 'react';
import { RadioGroup } from 'radix-ui';
import { cx, type ControlSize } from './util';
import styles from './Segmented.module.css';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** `md` 30px (default), `sm` 26px. */
  size?: ControlSize;
  disabled?: boolean;
  /** The group needs a name: an aria-label or the id of a visible label. */
  'aria-label'?: string;
  'aria-labelledby'?: string;
  id?: string;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

/**
 * A small segmented control for 2 to 4 choices (System / Light / Dark). It is a
 * radio group: Tab focuses the chosen option, arrow keys move and choose.
 */
export function Segmented<T extends string>({
  options,
  value,
  onValueChange,
  size = 'md',
  className,
  ...rest
}: SegmentedProps<T>) {
  return (
    <RadioGroup.Root
      {...rest}
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      orientation="horizontal"
      className={cx(styles.root, styles[size], className)}
    >
      {options.map((option) => (
        <RadioGroup.Item
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          className={styles.item}
        >
          {option.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  );
}
