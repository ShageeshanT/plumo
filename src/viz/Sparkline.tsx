import styles from './Sparkline.module.css';

export interface SparklineProps {
  /** Oldest first. Nulls leave a gap. */
  values: (number | null)[];
  width?: number;
  height?: number;
}

/**
 * The sample's sparkline: a 1.5px line in --quiet-line with the latest value as a
 * --series-1 dot ringed in --bg. Decorative; the figure beside it carries the number.
 */
export function Sparkline({ values, width = 84, height = 28 }: SparklineProps) {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = Math.min(...present);
  const hi = Math.max(...present);
  const x = (i: number) => (values.length > 1 ? 3 + ((width - 8) * i) / (values.length - 1) : width - 5);
  const y = (v: number) => (hi === lo ? height / 2 : 4 + (height - 8) * (1 - (v - lo) / (hi - lo)));

  const runs: string[] = [];
  let run: string[] = [];
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      if (run.length) runs.push(run.join(' '));
      run = [];
    } else run.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  if (run.length) runs.push(run.join(' '));

  let last = values.length - 1;
  while (last >= 0 && (values[last] === null || !Number.isFinite(values[last]!))) last--;

  return (
    <svg
      className={styles.spark}
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {runs.map((points, i) => (
        <polyline key={i} className={styles.line} points={points} />
      ))}
      {last >= 0 && <circle className={styles.dot} cx={x(last)} cy={y(values[last]!)} r={3} />}
    </svg>
  );
}
