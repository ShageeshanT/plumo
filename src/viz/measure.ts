// Text measurement for chart layout: margins, label spacing and truncation are worked
// out before ECharts draws, so labels never collide or run off the panel.

let context: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

export const font = (size: number, family: string, weight = 400) => `${weight} ${size}px ${family}`;

/**
 * Width of `text` in pixels. Digits are measured as zeros because chart text is set
 * with tabular figures, where every digit takes the width of a zero.
 */
export function textWidth(text: string, spec: string): number {
  const key = `${spec}\u0000${text}`;
  const known = widths.get(key);
  if (known !== undefined) return known;
  if (context === undefined) context = document.createElement('canvas').getContext('2d');
  let width = text.length * 6.5;
  if (context) {
    context.font = spec;
    width = context.measureText(text.replace(/\d/g, '0')).width;
  }
  if (widths.size > 5000) widths.clear();
  widths.set(key, width);
  return width;
}

export const widest = (texts: string[], spec: string) =>
  texts.reduce((max, text) => Math.max(max, textWidth(text, spec)), 0);

/** `text` cut with an ellipsis so it fits in `max` pixels. */
export function truncate(text: string, max: number, spec: string): string {
  if (textWidth(text, spec) <= max) return text;
  if (max <= textWidth('…', spec)) return '';
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (textWidth(text.slice(0, mid).trimEnd() + '…', spec) <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo ? text.slice(0, lo).trimEnd() + '…' : '';
}

/** Measurements taken before the web font arrived are wrong; drop them once it has. */
export function forgetWidths() {
  widths.clear();
}
