import type { CellValue, ValueFormat } from './types';

/** How numbers are shown: in a chart axis or table cell, or as a card's big number. */
export type NumberStyle = 'plain' | 'compact' | 'big';

const cache = new Map<string, Intl.NumberFormat>();

function formatter(format: ValueFormat, currency: string | null, value: number, style: NumberStyle) {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions = {};
  const compact = (style === 'compact' && abs >= 10_000) || (style === 'big' && abs >= 1_000_000);
  if (format === 'percent') {
    options.style = 'percent';
    options.maximumFractionDigits = abs < 0.1 ? 2 : 1;
    options.minimumFractionDigits = style === 'big' ? 1 : 0;
  } else {
    if (format === 'currency') {
      options.style = 'currency';
      options.currency = (currency || 'USD').toUpperCase();
    }
    if (compact) {
      options.notation = 'compact';
      options.maximumFractionDigits = 1;
    } else if (format === 'integer' || (format === 'auto' && Number.isInteger(value))) {
      options.maximumFractionDigits = 0;
    } else if (format === 'currency') {
      options.maximumFractionDigits = abs >= 1000 && style !== 'big' ? 0 : 2;
      options.minimumFractionDigits = style === 'big' && abs < 1_000_000 ? 2 : 0;
    } else {
      options.maximumFractionDigits = abs >= 100 ? 1 : 2;
    }
  }
  const key = JSON.stringify(options);
  let f = cache.get(key);
  if (!f) {
    try {
      f = new Intl.NumberFormat('en-US', options);
    } catch {
      // An unknown currency code: show the number without a symbol.
      f = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, notation: options.notation });
    }
    cache.set(key, f);
  }
  return f;
}

/** A value as text. Null shows as an en dash. */
export function formatValue(
  value: CellValue | undefined,
  format: ValueFormat = 'auto',
  currency: string | null = null,
  style: NumberStyle = 'plain',
): string {
  if (value == null) return '–';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value !== 'number') return formatCategory(String(value));
  return formatter(format, currency, value, style).format(value);
}

/** The pieces of a big number, so the symbol and decimals can be drawn lighter. */
export function numberParts(value: number, format: ValueFormat, currency: string | null) {
  const parts = formatter(format, currency, value, 'big').formatToParts(value);
  // "$1.2M" keeps its decimals full size; "$19,820.00" draws ".00" lighter.
  const compact = parts.some((p) => p.type === 'compact');
  return parts.map((p) => ({
    text: p.value,
    minor:
      p.type === 'currency' ||
      p.type === 'compact' ||
      p.type === 'percentSign' ||
      (!compact && (p.type === 'fraction' || p.type === 'decimal')),
  }));
}

/** Change from `previous` to `current`: percent change, or points for percentages. */
export function delta(current: number, previous: number, format: ValueFormat) {
  if (format === 'percent') {
    const points = (current - previous) * 100;
    return { up: points >= 0, text: `${Math.abs(points).toFixed(1)} pts` };
  }
  if (previous === 0) return null;
  const change = (current - previous) / Math.abs(previous);
  return {
    up: change >= 0,
    text: formatter('percent', null, Math.abs(change), 'plain').format(Math.abs(change)),
  };
}

const ISO = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

function formatCategory(text: string) {
  if (!ISO.test(text)) return text;
  return categoryLabels([text])[0];
}

/** Axis labels for category values. ISO dates are shown at their granularity. */
export function categoryLabels(values: CellValue[]): string[] {
  const strings = values.map((v) => (v == null ? '–' : String(v)));
  if (!strings.length || !strings.every((v) => ISO.test(v))) return strings;
  const dates = strings.map((v) => new Date(v.replace(' ', 'T') + (v.length === 10 ? 'T00:00:00Z' : 'Z')));
  if (dates.some((d) => Number.isNaN(d.getTime()))) return strings;
  const time = strings.some((v) => v.length > 10 && !v.endsWith('00:00:00'));
  const yearly = dates.length > 1 && dates.every((d) => d.getUTCMonth() === 0 && d.getUTCDate() === 1);
  const quarterly = dates.length > 1 && dates.every((d) => d.getUTCMonth() % 3 === 0 && d.getUTCDate() === 1);
  const monthly = dates.every((d) => d.getUTCDate() === 1);
  const multiYear = new Set(dates.map((d) => d.getUTCFullYear())).size > 1;
  return dates.map((d) => {
    const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    const year = d.getUTCFullYear();
    if (time) {
      const hh = String(d.getUTCHours()).padStart(2, '0');
      const mm = String(d.getUTCMinutes()).padStart(2, '0');
      return `${month} ${d.getUTCDate()} ${hh}:${mm}`;
    }
    if (yearly) return String(year);
    if (quarterly) return `Q${Math.floor(d.getUTCMonth() / 3) + 1} ${year}`;
    if (monthly) return multiYear ? `${month} ${String(year).slice(2)}` : month;
    return `${month} ${d.getUTCDate()}${multiYear ? `, ${year}` : ''}`;
  });
}

/** Fills `{column}` placeholders from one result row. */
export function fillTemplate(
  template: string,
  columns: string[],
  row: CellValue[] | undefined,
  format: ValueFormat,
  currency: string | null,
): string {
  return template.replace(/\{([^{}]+)\}/g, (match, name: string) => {
    const i = columns.findIndex((c) => c.toLowerCase() === name.trim().toLowerCase());
    if (i < 0 || !row) return match;
    const value = row[i];
    return typeof value === 'number' ? formatValue(value, format, currency, 'compact') : formatValue(value);
  });
}

export function relativeTime(ms: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / 1440);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export const basename = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
