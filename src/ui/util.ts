import { createElement, isValidElement, type ComponentType, type ReactNode } from 'react';

/** Joins class names, skipping falsy ones. */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

/** The size and stroke every icon in the app uses: `<IconFolder {...iconProps} />`. */
export const iconProps = { size: 16, stroke: 1.6 } as const;

/** A Tabler icon component, or any component that takes `size` and `stroke`. */
export type IconComponent = ComponentType<{
  size?: number | string;
  stroke?: number | string;
  'aria-hidden'?: boolean;
}>;

/**
 * What every `icon` prop accepts: a Tabler component such as `IconRefresh`
 * (drawn at 16px, stroke 1.6, hidden from screen readers), or a ready element.
 */
export type IconLike = IconComponent | ReactNode;

/** Control heights shared by buttons, fields and selects: `md` 30px, `sm` 26px. */
export type ControlSize = 'md' | 'sm';

function isComponent(icon: IconLike | undefined): icon is IconComponent {
  if (typeof icon === 'function') return true;
  // forwardRef and memo components are objects; elements are objects too, so rule those out first.
  return typeof icon === 'object' && icon !== null && !isValidElement(icon) && '$$typeof' in icon;
}

export function renderIcon(icon: IconLike | undefined): ReactNode {
  return isComponent(icon) ? createElement(icon, { ...iconProps, 'aria-hidden': true }) : (icon as ReactNode);
}
