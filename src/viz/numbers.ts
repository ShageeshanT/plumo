// Value scales and the compact tick labels drawn along them ("$120K", "45%").
import { formatValue, type NumberStyle } from '../format';
import type { CellValue, ValueFormat } from '../types';

export interface Scale {
  lo: number;
  hi: number;
  step: number;
  ticks: number[];
}

const clean = (value: number) => Number(value.toPrecision(12));

/** The smallest round step at least `raw`: 1, 2, 2.5, 4 or 5 times a power of ten. */
function niceStep(raw: number): number {
  const base = 10 ** Math.floor(Math.log10(raw));
  const f = raw / base;
  return clean((f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 4 ? 4 : f <= 5 ? 5 : 10) * base);
}

/**
 * Whether a value axis should reach zero. Bars and areas always do; lines and scatter
 * start above zero (or end below it) only when the data sits far from it.
 */
export function reachesZero(min: number, max: number): boolean {
  if (min <= 0 && max >= 0) return true;
  const span = max - min;
  return min > 0 ? min <= span * 0.5 : -max <= span * 0.5;
}

/** Round ticks covering [min, max] in about `count` steps. */
export function niceScale(min: number, max: number, count: number, zero: boolean): Scale {
  if (!Number.isFinite(min) || !Number.isFinite(max)) [min, max] = [0, 1];
  if (zero) [min, max] = [Math.min(0, min), Math.max(0, max)];
  if (min === max) {
    if (min === 0) max = 1;
    else if (min > 0) min = 0;
    else max = 0;
  }
  let step = niceStep((max - min) / Math.max(1, count));
  let lo = clean(Math.floor(min / step) * step);
  let hi = clean(Math.ceil(max / step) * step);
  while ((hi - lo) / step > count + 1) {
    step = niceStep(step * 1.01);
    lo = clean(Math.floor(min / step) * step);
    hi = clean(Math.ceil(max / step) * step);
  }
  const ticks: number[] = [];
  for (let i = 0; lo + i * step <= hi + step / 2; i++) ticks.push(clean(lo + i * step));
  return { lo, hi: ticks[ticks.length - 1], step, ticks };
}

/** Decimal places needed to write `value` exactly (up to 6). */
function decimals(value: number): number {
  for (let d = 0; d < 6; d++) {
    const scaled = Math.abs(value) * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * Math.max(1, scaled)) return d;
  }
  return 6;
}

const formats = new Map<string, Intl.NumberFormat>();
function numberFormat(options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = JSON.stringify(options);
  let format = formats.get(key);
  if (!format) {
    try {
      format = new Intl.NumberFormat('en-US', options);
    } catch {
      // An unknown currency code: the number without a symbol.
      const plain = { ...options };
      delete plain.style;
      delete plain.currency;
      format = new Intl.NumberFormat('en-US', plain);
    }
    formats.set(key, format);
  }
  return format;
}

/**
 * Labels for the ticks of one axis, written as briefly as the step allows:
 * "$60K", "$1.25M", "45%", "0.5". Zero is written "0" (or "0%").
 */
export function tickFormatter(
  ticks: number[],
  format: ValueFormat,
  currency: string | null,
): (value: number) => string {
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : Math.abs(ticks[0] ?? 1) || 1;
  if (format === 'percent') {
    const f = numberFormat({ style: 'percent', maximumFractionDigits: decimals(step * 100) });
    return (value) => minus(f.format(value));
  }
  const largest = Math.max(...ticks.map(Math.abs));
  const unit =
    largest >= 1e12 ? 1e12 : largest >= 1e9 ? 1e9 : largest >= 1e6 ? 1e6 : largest >= 1e3 ? 1e3 : 1;
  const options: Intl.NumberFormatOptions = {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals(step / unit),
  };
  if (unit > 1) options.notation = 'compact';
  if (format === 'currency') {
    options.style = 'currency';
    options.currency = (currency || 'USD').toUpperCase();
  }
  const f = numberFormat(options);
  return (value) => (value === 0 ? '0' : minus(f.format(value)));
}

/** Intl writes a hyphen; charts set a true minus sign ("−$4,200"). */
const minus = (text: string) => text.replace(/^-/, '−');

/** A value as chart text: format.ts's formatValue, with a true minus sign. */
export function valueText(
  value: CellValue | undefined,
  format: ValueFormat = 'auto',
  currency: string | null = null,
  style: NumberStyle = 'plain',
): string {
  return minus(formatValue(value, format, currency, style));
}
