import { fillTemplateParts, type TemplatePart } from '../../format';
import type { Widget, WidgetData } from '../../types';
import styles from './Finding.module.css';

/**
 * The finding: the hero's headline and body filled from row 1 of its result, as one
 * paragraph with the figures in weight 600. Without a hero, or when its query failed,
 * the spec's summary takes its place.
 */
export function Finding({ hero, data, summary }: { hero?: Widget; data?: WidgetData; summary: string }) {
  const result = data?.result;
  const row = result?.rows[0];
  const fill = (template: string | null): TemplatePart[] =>
    hero && result && template?.trim()
      ? fillTemplateParts(template.trim(), result.columns, row, hero.format, hero.currency)
      : [];
  const headline = fill(hero?.headline ?? null);

  if (!row || !headline.length) {
    return summary.trim() ? <p className={styles.finding}>{summary}</p> : null;
  }
  const body = fill(hero?.body ?? null);
  const parts = body.length ? [...headline, { text: ' ', strong: false }, ...body] : headline;
  return (
    <p className={styles.finding}>
      {parts.map((part, i) => (part.strong ? <strong key={i}>{part.text}</strong> : part.text))}
    </p>
  );
}
