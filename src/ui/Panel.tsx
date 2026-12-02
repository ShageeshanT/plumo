import { useId, type ComponentPropsWithRef, type ReactNode } from 'react';
import { cx } from './util';
import styles from './Panel.module.css';

export interface PanelProps extends Omit<ComponentPropsWithRef<'section'>, 'title'> {
  /** 13px / 600, rendered as an h2 that names the section. */
  title?: ReactNode;
  /** 12px in --ink-3 under the title ("Monthly, 2024"). */
  subtitle?: ReactNode;
  /** Shown at the right of the header, before the actions (a chart's series key). */
  legend?: ReactNode;
  /** Right-most in the header, usually a "more" Menu with an `sm` IconButton trigger. */
  actions?: ReactNode;
  /** Drops the body's padding, for tables and lists that run edge to edge. */
  flush?: boolean;
}

/** The bordered dashboard panel: header (title, subtitle, legend, actions) and a body. No shadow. */
export function Panel({
  title,
  subtitle,
  legend,
  actions,
  flush = false,
  className,
  children,
  ...rest
}: PanelProps) {
  const titleId = useId();
  const hasHeader = title != null || subtitle != null || legend != null || actions != null;
  return (
    <section
      aria-labelledby={title != null ? titleId : undefined}
      {...rest}
      className={cx(styles.panel, className)}
    >
      {hasHeader && (
        <header className={styles.header}>
          {(title != null || subtitle != null) && (
            <div className={styles.heading}>
              {title != null && (
                <h2 id={titleId} className={styles.title}>
                  {title}
                </h2>
              )}
              {subtitle != null && <div className={styles.subtitle}>{subtitle}</div>}
            </div>
          )}
          {legend != null && <div className={styles.legend}>{legend}</div>}
          {actions != null && <div className={styles.actions}>{actions}</div>}
        </header>
      )}
      <div className={cx(styles.body, flush && styles.flush)}>{children}</div>
    </section>
  );
}
