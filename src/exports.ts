import { chooseSavePath, command } from './api';
import { basename, formatValue, plural } from './format';
import type { DashboardView, QueryResult, Widget, WidgetData } from './types';

export const escapeHtml = (value: unknown) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
const filename = (title: string) =>
  title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 100) || 'dashboard';

export async function saveCsv(title: string, data: QueryResult) {
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    // Prevent spreadsheet formula execution when opening a downloaded CSV.
    const safe = typeof value === 'string' && /^[=+@\-\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const contents = '\ufeff' + [data.columns, ...data.rows].map((row) => row.map(cell).join(',')).join('\r\n');
  const path = await chooseSavePath(`${filename(title)}.csv`, 'csv');
  if (!path) return false;
  await command('save_text_file', { path, contents });
  return true;
}

/*
 * The standalone export reads like a printed copy of the dashboard: one self-contained
 * page with no scripts and no external requests. The colours are the light values from
 * src/styles/tokens.css, written out because the file cannot read the app's stylesheet.
 */
const EXPORT_CSS = `
:root{--bg:#fcfcfb;--ink:#0b0b0b;--ink-2:#52514e;--ink-3:#6b6a65;--border:rgba(11,11,11,.1);--fill:rgba(11,11,11,.05);--neg:#b42a2a}
*{box-sizing:border-box}
html{color-scheme:light}
body{margin:0;background:var(--bg);color:var(--ink);font:13px/1.45 Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:960px;margin:0 auto;padding:40px 32px 64px}
h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-.01em}
.meta{margin:4px 0 0;font-size:12px;color:var(--ink-3)}
.summary{margin:16px 0 0;font-size:15px;line-height:1.5}
section{margin-top:28px;break-inside:avoid-page}
h2{margin:0;font-size:13px;font-weight:600}
.subtitle{margin:2px 0 0;font-size:12px;color:var(--ink-3)}
.table{margin-top:8px;overflow-x:auto;border-top:1px solid var(--border)}
table{width:100%;border-collapse:collapse}
th,td{padding:6px 12px 6px 0;border-bottom:1px solid var(--border);text-align:left;vertical-align:top}
th{font-size:12px;font-weight:500;color:var(--ink-3);white-space:nowrap}
td{overflow-wrap:anywhere}
th:last-child,td:last-child{padding-right:0}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.note{margin:8px 0 0;font-size:12px;color:var(--ink-3)}
.error{color:var(--neg)}
@media print{main{max-width:none;padding:0}.table{overflow:visible}tr{break-inside:avoid}}
`;

function widgetTable(widget: Widget, result: QueryResult) {
  const cell = (value: unknown, column: number) => {
    const isNumber = result.types[column] === 'number';
    const text = isNumber
      ? formatValue(value as number, widget.y.includes(result.columns[column]) ? widget.format : 'auto', widget.currency)
      : formatValue(value as string);
    return `<td${isNumber ? ' class="num"' : ''}>${escapeHtml(text)}</td>`;
  };
  const head = result.columns
    .map((name, i) => `<th scope="col"${result.types[i] === 'number' ? ' class="num"' : ''}>${escapeHtml(name)}</th>`)
    .join('');
  const body = result.rows.map((row) => `<tr>${row.map(cell).join('')}</tr>`).join('');
  return (
    `<div class="table"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>` +
    (result.rows.length === 0 ? '<p class="note">No rows returned.</p>' : '') +
    (result.truncated ? `<p class="note">Showing the first ${plural(result.rows.length, 'row')}.</p>` : '')
  );
}

function widgetSection(widget: Widget, data: WidgetData | undefined) {
  const body = data?.result
    ? widgetTable(widget, data.result)
    : `<p class="note error">${escapeHtml(data?.error ?? 'No data for this chart.')}</p>`;
  return (
    `<section><h2>${escapeHtml(widget.title)}</h2>` +
    (widget.subtitle ? `<p class="subtitle">${escapeHtml(widget.subtitle)}</p>` : '') +
    `${body}</section>`
  );
}

export async function saveHtml(view: DashboardView) {
  const { spec, folder } = view.doc;
  const sections = spec.widgets
    .map((widget) =>
      widgetSection(
        widget,
        view.data.find((item) => item.id === widget.id),
      ),
    )
    .join('');
  const meta = [basename(folder), plural(spec.widgets.filter((w) => w.type !== 'hero' && w.type !== 'kpi').length, 'chart')].filter(Boolean).join(' · ');
  const contents =
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(spec.title)}</title>` +
    `<style>${EXPORT_CSS}</style></head><body><main>` +
    `<h1>${escapeHtml(spec.title)}</h1><p class="meta">${escapeHtml(meta)}</p>` +
    (spec.summary ? `<p class="summary">${escapeHtml(spec.summary)}</p>` : '') +
    `${sections}</main></body></html>`;
  const path = await chooseSavePath(`${filename(spec.title)}.html`, 'html');
  if (!path) return false;
  await command('save_text_file', { path, contents });
  return true;
}
