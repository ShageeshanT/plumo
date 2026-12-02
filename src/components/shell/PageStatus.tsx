import { Note, Spinner, type ToastAction } from '../../ui';
import styles from './PageStatus.module.css';

/** A spinner and one line, at the top left of the page column: starting, opening a folder or a dashboard. */
export function PageLoading({ label }: { label: string }) {
  return (
    <div className={styles.page}>
      <p className={styles.loading} role="status">
        <Spinner />
        {label}
      </p>
    </div>
  );
}

/** An error at the top of the page column, above whatever the main area shows. */
export function PageError({ message, action }: { message: string; action: ToastAction }) {
  return (
    <div className={`${styles.page} ${styles.notice}`}>
      <Note tone="error" action={action}>
        {message}
      </Note>
    </div>
  );
}

/** Shown while a folder is dragged over the window. */
export function DropOverlay() {
  return (
    <div className={styles.drop} role="status">
      Drop the folder to open it
    </div>
  );
}
