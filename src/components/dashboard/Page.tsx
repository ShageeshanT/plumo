import type { ComponentPropsWithRef } from 'react';
import { Spinner } from '../../ui';
import styles from './Page.module.css';

/**
 * The main area's page column: at most 1128px, padded 26px 32px 56px, and narrower
 * padding when the main area is 900px or less. Its frame is the size container the
 * dashboard's parts query, so the page adapts to the room it has, not to the window.
 */
export function Page({ className, children, ...rest }: ComponentPropsWithRef<'div'>) {
  return (
    <div className={styles.frame}>
      <div {...rest} className={className ? `${styles.page} ${className}` : styles.page}>
        {children}
      </div>
    </div>
  );
}

/** Starting, opening a folder, opening a dashboard: a small spinner and one line, top left. */
export function Loading({ text }: { text: string }) {
  return (
    <Page>
      <p className={styles.loading} role="status">
        <Spinner />
        {text}
      </p>
    </Page>
  );
}
