import type { CellValue, ValueFormat } from './types';

/** How numbers are shown: in a chart axis or table cell, or as a card's big number. */
export type NumberStyle = 'plain' | 'compact' | 'big';

const cache = new Map<string, Intl.NumberFormat>();

function formatter(format: ValueFormat, currency: string | null, value: number, style: NumberStyle) {
  const abs = Math.abs(value);
  const options: Intl.NumberFormatOptions = {};
  // A key figure stays exact ("$1,248,600") until it no longer fits its cell.
  const compact = (style === 'compact' && abs >= 10_000) || (style === 'big' && abs >= 10_000_000);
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
      // Cents only below a thousand: "$100.05", "$192,600".
      options.maximumFractionDigits = abs >= 1000 ? 0 : 2;
      options.minimumFractionDigits = style === 'big' && abs < 1000 ? 2 : 0;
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
  // "$12.5M" keeps its decimals full size; "$100.05" draws ".05" lighter.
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

/** The signed change from `previous` to `current`, as a key figure's line shows it. */
export interface Change {
  /** "+18.2%", "−3.4%", "+1.4 pts". */
  text: string;
  direction: 'up' | 'down' | 'flat';
}

/**
 * The change from `previous` to `current` with its sign and one decimal: a percent
 * change ("+18.2%"), or percentage points when the figure is itself a percentage
 * ("+1.4 pts"). Null when there is no sensible change (a previous value of zero).
 */
export function signedChange(current: number, previous: number, format: ValueFormat): Change | null {
  let text: string;
  let change: number;
  if (format === 'percent') {
    change = (current - previous) * 100;
    text = `${Math.abs(change).toFixed(1)} pts`;
  } else {
    if (previous === 0) return null;
    change = (current - previous) / Math.abs(previous);
    const digits = Math.abs(change) >= 10 ? 0 : 1;
    text = `${(Math.abs(change) * 100).toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })}%`;
  }
  if (/^0(\.0)?( pts|%)$/.test(text)) return { text, direction: 'flat' };
  return { text: `${change > 0 ? '+' : '−'}${text}`, direction: change > 0 ? 'up' : 'down' };
}

/**
 * A number short enough for a sentence: "$1.25M", "$1.30M", "$719.5K", "96%", "3,760".
 * Millions keep three significant digits; counts stay exact below 100,000.
 */
export function formatShort(value: number, format: ValueFormat, currency: string | null): string {
  const abs = Math.abs(value);
  if (format === 'percent') return formatValue(value, format, currency, 'compact');
  if (abs >= 1_000_000) {
    const options: Intl.NumberFormatOptions = {
      notation: 'compact',
      minimumSignificantDigits: 3,
      maximumSignificantDigits: 3,
    };
    if (format === 'currency') {
      options.style = 'currency';
      options.currency = (currency || 'USD').toUpperCase();
    }
    try {
      return new Intl.NumberFormat('en-US', options).format(value);
    } catch {
      return formatValue(value, format, currency, 'compact');
    }
  }
  if (format === 'currency' || abs >= 100_000) return formatValue(value, format, currency, 'compact');
  return formatValue(value, format, currency);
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

/** One piece of a filled template; `strong` pieces are figures, set in weight 600. */
export interface TemplatePart {
  text: string;
  strong: boolean;
}

/** Text that reads as a figure: "96%", "$131", "+24.1%", "14.6 pts", "3.2K". */
export function looksNumeric(text: string): boolean {
  return /^[+\-−]?[$€£¥]?\d[\d,]*(\.\d+)?\s?(%|pts?|[KMB])?$/i.test(text.trim());
}

/**
 * Fills `{column}` placeholders from one result row, as parts so figures can be
 * emphasised. Numbers are written with `formatShort`; text is inserted as it is
 * (the query formats other units itself) and counts as a figure when it reads as one.
 * Unknown placeholders are left as written.
 */
export function fillTemplateParts(
  template: string,
  columns: string[],
  row: CellValue[] | undefined,
  format: ValueFormat,
  currency: string | null,
): TemplatePart[] {
  const parts: TemplatePart[] = [];
  const push = (text: string, strong: boolean) => {
    if (!text) return;
    const last = parts[parts.length - 1];
    if (last && last.strong === strong) last.text += text;
    else parts.push({ text, strong });
  };
  let start = 0;
  for (const match of template.matchAll(/\{([^{}]+)\}/g)) {
    push(template.slice(start, match.index), false);
    start = match.index + match[0].length;
    const i = columns.findIndex((c) => c.toLowerCase() === match[1].trim().toLowerCase());
    const value = i >= 0 && row ? row[i] : undefined;
    if (value === undefined) push(match[0], false);
    else if (typeof value === 'number') push(formatShort(value, format, currency), true);
    else {
      const text = value == null ? '–' : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value;
      push(text, looksNumeric(text));
    }
  }
  push(template.slice(start), false);
  return parts;
}

/** "just now", "4 minutes ago", "2 hours ago", "yesterday", "3 days ago". */
export function timeAgo(ms: number): string {
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

const LOWERCASE_WORDS = new Set(['vs', 'per', 'of', 'and', 'or', 'by', 'to', 'in', 'on']);
const UPPERCASE_WORDS = new Set(['id', 'sku', 'url', 'uuid', 'kpi', 'yoy', 'mom', 'aov', 'usd', 'eur', 'gbp']);

/** A column name as a header: "net_revenue" reads "Net revenue", "vs_2023" reads "vs 2023". */
export function humanizeColumn(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[_\s]+/)
    .filter(Boolean);
  return words
    .map((word, i) => {
      const lower = word.toLowerCase();
      if (UPPERCASE_WORDS.has(lower)) return lower.toUpperCase();
      if (word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word)) return word;
      if (i === 0 && !LOWERCASE_WORDS.has(lower)) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return lower;
    })
    .join(' ');
}

/** The sign of a signed figure written as text ("+24.1%" is 1, "−3.4%" is −1), or 0 when it is not one. */
export function signOf(text: string): -1 | 0 | 1 {
  const trimmed = text.trim();
  if (!/^[+\-−]/.test(trimmed) || !looksNumeric(trimmed)) return 0;
  if (/^[+\-−]?[$€£¥]?0([.,]0+)?\s?(%|pts?)?$/i.test(trimmed)) return 0;
  return trimmed.startsWith('+') ? 1 : -1;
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
