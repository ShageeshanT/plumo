import styles from './Legend.module.css';
import type { LegendEntry } from './meta';
import { colorKey } from './palette';

/** The panel header's legend, as in the sample: a short line, dashed line or swatch, then the name. */
export function Legend({ entries }: { entries: LegendEntry[] }) {
  if (!entries.length) return null;
  return (
    <ul className={styles.legend} aria-label="Legend">
      {entries.map((entry, i) => (
        <li key={i} title={entry.name}>
          <i className={styles.key} data-key={entry.key} data-c={colorKey(entry.color)} aria-hidden="true" />
          <span className={styles.name}>{entry.name}</span>
        </li>
      ))}
    </ul>
  );
}
