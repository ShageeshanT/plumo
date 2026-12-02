import type { ReactNode } from 'react';
import styles from './SettingsSection.module.css';

/** A titled group in the Settings dialog; groups are separated by a hairline. */
export function SettingsSection({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint: ReactNode;
  /** A control at the right of the title, such as Detect. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section}>
      <div className={styles.top}>
        <div className={styles.heading}>
          <h3 className={styles.title}>{title}</h3>
          <p className={styles.hint}>{hint}</p>
        </div>
        {action != null && <div className={styles.action}>{action}</div>}
      </div>
      <div className={styles.content}>{children}</div>
    </section>
  );
}

/** A label (and optional help) on the left, a control on the right. */
export function SettingsField({
  label,
  htmlFor,
  help,
  children,
}: {
  label: string;
  htmlFor?: string;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.field}>
      <div className={styles.fieldText}>
        {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <div>{label}</div>}
        {help != null && <div className={styles.help}>{help}</div>}
      </div>
      <div className={styles.control}>{children}</div>
    </div>
  );
}
