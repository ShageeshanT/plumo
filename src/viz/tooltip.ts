// The tooltip's markup, styled by viz.css to match the sample's .tip: a bold title,
// one row per series (key, name, value), then a total or a note under a hairline.
import { colorKey, type VizColor } from './palette';

export type KeyShape = 'line' | 'dashed' | 'swatch' | 'dot';

export interface TipRow {
  name: string;
  value: string;
  color?: VizColor;
  key?: KeyShape;
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );

function row({ name, value, color, key = 'swatch' }: TipRow): string {
  const mark = color ? `<i class="plumo-tip-key" data-key="${key}" data-c="${colorKey(color)}"></i>` : '';
  return `<div class="plumo-tip-row">${mark}<span class="plumo-tip-name">${escape(name)}</span><span class="plumo-tip-value">${escape(value)}</span></div>`;
}

export function tipHtml(
  title: string | null,
  rows: TipRow[],
  footer?: { total?: string; note?: string },
): string {
  let html = '<div class="plumo-tip">';
  if (title) html += `<b>${escape(title)}</b>`;
  html += rows.map(row).join('');
  if (footer?.total !== undefined)
    html += `<div class="plumo-tip-total"><span>Total</span><span class="plumo-tip-value">${escape(footer.total)}</span></div>`;
  if (footer?.note) html += `<em>${escape(footer.note)}</em>`;
  return html + '</div>';
}
