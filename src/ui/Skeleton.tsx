import type { ComponentPropsWithRef } from 'react';
import { cx } from './util';
import styles from './Skeleton.module.css';

export interface SkeletonProps extends ComponentPropsWithRef<'div'> {
  /** CSS width; a number is pixels. Defaults to the full width of its container. */
  width?: number | string;
  /** CSS height; a number is pixels. */
  height?: number | string;
  /** Corner radius: `sm` 4px, `md` 6px (default), `lg` 8px (panel shapes). */
  radius?: 'sm' | 'md' | 'lg';
}

/**
 * A flat placeholder block with a slow pulse, in the shape of what is loading.
 * Hidden from screen readers; mark the loading region with `aria-busy` instead.
 */
export function Skeleton({ width, height, radius = 'md', className, style, ...rest }: SkeletonProps) {
  return (
    <div
      aria-hidden
      className={cx(styles.skeleton, styles[radius], className)}
      style={{ width, height, ...style }}
      {...rest}
    />
  );
}
