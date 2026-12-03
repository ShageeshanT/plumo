import type { QueryResult, Widget } from '../types';
import { ChartCanvas, type ChartImage } from './Chart';
import styles from './Donut.module.css';
import { shareText } from './ring';
import { EmptyChart } from './Empty';
import { chartModel } from './model';
import { valueText } from './numbers';
import { colorKey } from './palette';

const RING = 140;

/** A donut widget: the thin ring with the total in the middle, and beside it each part's name, value and share. */
export function Donut({
  widget,
  result,
  onImageReady,
}: {
  widget: Widget;
  result: QueryResult;
  onImageReady?: (image: ChartImage | null) => void;
}) {
  const model = chartModel(widget, result, 'donut');
  if (model.type === 'empty') return <EmptyChart reason={model.reason} />;
  if (model.type !== 'donut') return null;
  const fmt = (v: number) => valueText(v, model.format, model.currency);
  return (
    <div className={styles.donut}>
      <div className={styles.ring}>
        <ChartCanvas model={model} height={RING} drawKey="donut" onImageReady={onImageReady} />
      </div>
      <ul className={styles.list}>
        {model.slices.map((slice, i) => (
          <li key={i} className={styles.item}>
            <i className={styles.key} data-c={colorKey(slice.color)} aria-hidden="true" />
            <span className={styles.name} title={slice.name}>
              {slice.name}
            </span>
            <span className={styles.value}>{fmt(slice.value)}</span>
            <span className={styles.share}>{shareText(slice.share)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
