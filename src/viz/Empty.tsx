import styles from './Empty.module.css';

/** Said in place of a chart that cannot be drawn from its data ("No rows to plot"). */
export function EmptyChart({ reason }: { reason: string }) {
  return <p className={styles.empty}>{reason}</p>;
}
