import { chooseSavePath, command } from './api';
import type { DashboardView, QueryResult } from './types';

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

export async function saveHtml(view: DashboardView) {
  const { spec } = view.doc;
  const widgets = spec.widgets
    .map((widget) => {
      const data = view.data.find((item) => item.id === widget.id);
      const result = data?.result;
      return (
        `<section><h2>${escapeHtml(widget.title)}</h2>${widget.subtitle ? `<p>${escapeHtml(widget.subtitle)}</p>` : ''}` +
        (result
          ? `<div class="table"><table><thead><tr>${result.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>` +
            `<tbody>${result.rows.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` +
            (result.truncated ? '<p>Result limited to the returned rows.</p>' : '')
          : `<p>${escapeHtml(data?.error ?? 'No data')}</p>`) +
        '</section>'
      );
    })
    .join('');
  const contents = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(spec.title)}</title><style>
  *{box-sizing:border-box}body{font:14px/1.5 system-ui,sans-serif;color:#364152;background:#eef2f6;margin:0;padding:32px}
  main{max-width:1200px;margin:auto}h1,h2{color:#121926}h1{font-size:28px}h2{font-size:18px}section{background:white;border-radius:8px;padding:24px;margin:24px 0;break-inside:avoid}
  .table{overflow:auto}table{border-collapse:collapse;width:100%;text-align:left}td,th{border-bottom:1px solid #e3e8ef;padding:10px;white-space:nowrap}th{background:#ede7f6;color:#5e35b1}p{color:#697586}
  @media print{body{padding:0;background:white}section{border:1px solid #e3e8ef}.table{overflow:visible}td,th{white-space:normal}}
  </style></head><body><main><h1>${escapeHtml(spec.title)}</h1><p>${escapeHtml(spec.summary)}</p>${widgets}</main></body></html>`;
  const path = await chooseSavePath(`${filename(spec.title)}.html`, 'html');
  if (!path) return false;
  await command('save_text_file', { path, contents });
  return true;
}
