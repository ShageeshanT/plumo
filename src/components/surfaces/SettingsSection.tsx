import type { ReactNode } from 'react';
import styles from './SettingsSection.module.css';

/** A titled group in the Settings dialog; groups are separated by a hairline. */
export function SettingsSection({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h3 className={styles.title}>{title}</h3>
      <p className={styles.hint}>{hint}</p>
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
