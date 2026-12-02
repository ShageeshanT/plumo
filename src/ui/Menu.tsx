import type { ComponentPropsWithRef, ReactElement, ReactNode } from 'react';
import { DropdownMenu as RMenu } from 'radix-ui';
import { IconCheck } from '@tabler/icons-react';
import { SwitchGlyph } from './Switch';
import { cx, iconProps, renderIcon, type IconLike } from './util';
import layer from './layer.module.css';
import styles from './Menu.module.css';

export interface MenuProps {
  /**
   * The element that opens the menu, usually a Button or IconButton. It receives
   * the trigger's ref, handlers and aria attributes, and `data-state="open"` while open.
   */
  trigger: ReactElement;
  /** MenuItem, MenuSwitchItem, MenuRadioGroup, MenuLabel and MenuSeparator. */
  children: ReactNode;
  /** Edge of the trigger the menu lines up with. Defaults to `start`. */
  align?: 'start' | 'center' | 'end';
  /** Defaults to `bottom`; flips when there is no room. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** Optional control; the menu manages itself otherwise. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * A dropdown menu. Arrow keys move, Enter picks, typing jumps to an item, Escape
 * closes and focus returns to the trigger.
 *
 *   <Menu trigger={<IconButton icon={IconDots} aria-label="Chart options" />} align="end">
 *     <MenuItem icon={IconTable} onSelect={viewData}>View data</MenuItem>
 *     <MenuSeparator />
 *     <MenuItem icon={IconTrash} danger onSelect={remove}>Remove</MenuItem>
 *   </Menu>
 */
export function Menu({ trigger, children, align = 'start', side = 'bottom', open, onOpenChange }: MenuProps) {
  return (
    <RMenu.Root open={open} onOpenChange={onOpenChange}>
      <RMenu.Trigger asChild>{trigger}</RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          align={align}
          side={side}
          sideOffset={4}
          collisionPadding={8}
          loop
          className={cx(layer.surface, layer.pop, styles.content)}
        >
          {children}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}

export interface MenuItemProps extends Omit<
  ComponentPropsWithRef<typeof RMenu.Item>,
  'asChild' | 'children'
> {
  /** Leading icon: a Tabler component or an element. */
  icon?: IconLike;
  /** Key hint at the right, as text ("Ctrl Z"). */
  shortcut?: string;
  /** --neg text and a --neg-fill highlight, for Remove and Delete. */
  danger?: boolean;
  children: ReactNode;
  /** Runs when picked; the menu then closes. Call `event.preventDefault()` to keep it open. */
  onSelect?: (event: Event) => void;
}

export function MenuItem({ icon, shortcut, danger = false, className, children, ...rest }: MenuItemProps) {
  return (
    <RMenu.Item {...rest} className={cx(styles.item, danger && styles.danger, className)}>
      {icon != null && <span className={styles.icon}>{renderIcon(icon)}</span>}
      <span className={styles.label}>{children}</span>
      {shortcut && <span className={styles.shortcut}>{shortcut}</span>}
    </RMenu.Item>
  );
}

export interface MenuSwitchItemProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  icon?: IconLike;
  disabled?: boolean;
  children: ReactNode;
}

/** An on/off setting inside a menu ("Watch for changes"). The menu stays open when it is toggled. */
export function MenuSwitchItem({ checked, onCheckedChange, icon, disabled, children }: MenuSwitchItemProps) {
  return (
    <RMenu.CheckboxItem
      checked={checked}
      onCheckedChange={onCheckedChange}
      onSelect={(event) => event.preventDefault()}
      disabled={disabled}
      className={styles.item}
    >
      {icon != null && <span className={styles.icon}>{renderIcon(icon)}</span>}
      <span className={styles.label}>{children}</span>
      <SwitchGlyph checked={checked} className={styles.switch} />
    </RMenu.CheckboxItem>
  );
}

export interface MenuRadioGroupProps<T extends string> {
  value: T;
  onValueChange: (value: T) => void;
  /** MenuRadioItem elements. */
  children: ReactNode;
}

/** One choice among a few (Line / Area / Columns). Picking an item closes the menu. */
export function MenuRadioGroup<T extends string>({ value, onValueChange, children }: MenuRadioGroupProps<T>) {
  return (
    <RMenu.RadioGroup value={value} onValueChange={(next) => onValueChange(next as T)}>
      {children}
    </RMenu.RadioGroup>
  );
}

export interface MenuRadioItemProps {
  value: string;
  disabled?: boolean;
  children: ReactNode;
}

/** A choice in a MenuRadioGroup; the chosen one shows a check in the icon column. */
export function MenuRadioItem({ value, disabled, children }: MenuRadioItemProps) {
  return (
    <RMenu.RadioItem value={value} disabled={disabled} className={styles.item}>
      <span className={styles.icon}>
        <RMenu.ItemIndicator>
          <IconCheck {...iconProps} aria-hidden />
        </RMenu.ItemIndicator>
      </span>
      <span className={styles.label}>{children}</span>
    </RMenu.RadioItem>
  );
}

/** A quiet 12px heading for a group of items ("Recent folders"). */
export function MenuLabel({ children }: { children: ReactNode }) {
  return <RMenu.Label className={styles.menuLabel}>{children}</RMenu.Label>;
}

/** A hairline between groups of items. */
export function MenuSeparator() {
  return <RMenu.Separator className={styles.separator} />;
}
