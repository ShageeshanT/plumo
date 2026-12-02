import styles from './Meter.module.css';

export interface MeterProps {
  value: number;
  max: number;
  /** What the meter says, read by screen readers: "96 percent of plan". */
  label: string;
  /** Fill the container's width instead of the sample's 84px. */
  block?: boolean;
}

/** The sample's 6px meter: --series-1 on --series-1-track, full at `max` or beyond. */
export function Meter({ value, max, label, block = false }: MeterProps) {
  const ratio = max > 0 && Number.isFinite(value) ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div
      className={block ? `${styles.meter} ${styles.block}` : styles.meter}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max > 0 ? max : 1}
      aria-valuenow={max > 0 ? Math.max(0, Math.min(max, value)) : 0}
    >
      <div className={styles.fill} style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}
