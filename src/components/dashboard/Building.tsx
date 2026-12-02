import { Skeleton } from '../../ui';
import { Page } from './Page';
import styles from './Building.module.css';

export interface BuildingProps {
  question: string;
  /** Progress steps; the sidebar shows them, so the page does not. */
  progress: string[];
  /** Seconds so far; the sidebar shows them. */
  elapsed: number;
}

/**
 * While a dashboard is built: the title, the question where the finding will be, and
 * flat skeleton blocks in the shape of the page (key figures, one wide chart, two halves).
 */
export function Building({ question }: BuildingProps) {
  return (
    <Page aria-busy="true">
      <h1>Building the dashboard</h1>
      <p className={styles.question}>{question}</p>
      <div className={styles.shapes} aria-hidden="true">
        <div className={styles.strip}>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className={styles.cell}>
              <Skeleton width={72} height={12} radius="sm" />
              <Skeleton width="62%" height={26} />
              <Skeleton width={96} height={12} radius="sm" />
            </div>
          ))}
        </div>
        <Skeleton height={360} radius="lg" />
        <div className={styles.halves}>
          <Skeleton height={290} radius="lg" />
          <Skeleton height={290} radius="lg" />
        </div>
      </div>
    </Page>
  );
}
