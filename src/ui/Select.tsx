import type { ReactNode, Ref } from 'react';
import { Select as RSelect } from 'radix-ui';
import { IconCheck, IconChevronDown } from '@tabler/icons-react';
import { cx, iconProps, type ControlSize } from './util';
import layer from './layer.module.css';
import styles from './Select.module.css';

export interface SelectOption<T extends string> {
  /** Must not be an empty string. */
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectProps<T extends string> {
  options: readonly SelectOption<T>[];
  /** `undefined` shows the placeholder. */
  value: T | undefined;
  onValueChange: (value: T) => void;
  placeholder?: string;
  /** `md` 30px (default), `sm` 26px. */
  size?: ControlSize;
  disabled?: boolean;
  /** Form field name, when the select sits in a <form>. */
  name?: string;
  /** Give the trigger an id and point a <label htmlFor> at it, or use an aria-label. */
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  /** Applies to the trigger, for width. It is at least 120px wide. */
  className?: string;
  ref?: Ref<HTMLButtonElement>;
}

/** A choice from a short list, styled as a 30px field; the list opens below it. */
export function Select<T extends string>({
  options,
  value,
  onValueChange,
  placeholder,
  size = 'md',
  disabled,
  name,
  className,
  ...trigger
}: SelectProps<T>) {
  return (
    <RSelect.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={disabled}
      name={name}
    >
      <RSelect.Trigger {...trigger} className={cx(styles.trigger, styles[size], className)}>
        <span className={styles.value}>
          <RSelect.Value placeholder={placeholder} />
        </span>
        <RSelect.Icon className={styles.chevron}>
          <IconChevronDown {...iconProps} aria-hidden />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={4}
          collisionPadding={8}
          className={cx(layer.surface, layer.pop, styles.content)}
        >
          <RSelect.Viewport>
            {options.map((option) => (
              <RSelect.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className={styles.item}
              >
                <span className={styles.check}>
                  <RSelect.ItemIndicator>
                    <IconCheck {...iconProps} aria-hidden />
                  </RSelect.ItemIndicator>
                </span>
                <RSelect.ItemText>{option.label}</RSelect.ItemText>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}
