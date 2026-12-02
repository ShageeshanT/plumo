// Date and time values along an axis: recognising them (also in text columns), naming
// them in tooltips, and choosing which ones get a tick label so the labels read like a
// calendar ("Jan 2024", "Apr", "Jul") and never collide.
import type { CellValue, ColumnKind } from '../types';
import { textWidth } from './measure';

export type Granularity = 'year' | 'quarter' | 'month' | 'week' | 'day' | 'hour' | 'minute' | 'second';

export interface Dates {
  /** Wall-clock times as UTC milliseconds, null where the value is missing. */
  times: (number | null)[];
  granularity: Granularity;
  multiYear: boolean;
  /** TIME values with no date part. */
  clockOnly: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const DATE =
  /^(\d{4})-(\d{1,2})(?:-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?)?(?:\s*(?:Z|[+-]\d{2}(?::?\d{2})?))?$/;
const CLOCK = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

interface Parsed {
  time: number;
  monthOnly: boolean;
  clock: boolean;
}

function parse(value: CellValue, kind: ColumnKind): Parsed | null {
  if (typeof value === 'number') {
    if ((kind !== 'date' && kind !== 'time') || !Number.isFinite(value)) return null;
    // Epoch milliseconds, or seconds for small values.
    return { time: Math.abs(value) >= 1e11 ? value : value * 1000, monthOnly: false, clock: false };
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const date = DATE.exec(text);
  if (date) {
    const [year, month, day, hour, minute, second] = [1, 2, 3, 4, 5, 6].map((i) => Number(date[i] ?? 0));
    if (month < 1 || month > 12 || day > 31 || hour > 23 || minute > 59 || second > 60) return null;
    const time = Date.UTC(year, month - 1, date[3] ? day : 1, hour, minute, second);
    return { time, monthOnly: !date[3], clock: false };
  }
  const clock = CLOCK.exec(text);
  if (clock) {
    const [hour, minute, second] = [1, 2, 3].map((i) => Number(clock[i] ?? 0));
    if (hour > 23 || minute > 59 || second > 60) return null;
    return { time: Date.UTC(1970, 0, 1, hour, minute, second), monthOnly: false, clock: true };
  }
  return null;
}

/**
 * The values as dates when every one of them is a date or time: DATE and TIMESTAMP
 * columns, and text columns that hold ISO dates ("2024-03", "2024-03-12 14:00").
 */
export function detectDates(values: CellValue[], kind: ColumnKind): Dates | null {
  if (kind === 'number' || kind === 'bool') return null;
  const parsed: (Parsed | null)[] = [];
  let found = 0;
  for (const value of values) {
    if (value == null || value === '') {
      parsed.push(null);
      continue;
    }
    const p = parse(value, kind);
    if (!p) return null;
    parsed.push(p);
    found++;
  }
  const present = parsed.filter((p): p is Parsed => p !== null);
  if (!found || present.some((p) => p.clock !== present[0].clock)) return null;
  const clockOnly = present[0].clock;
  const days = present.map((p) => new Date(p.time));
  return {
    times: parsed.map((p) => p?.time ?? null),
    granularity: granularityOf(
      days,
      present.some((p) => p.monthOnly),
      clockOnly,
    ),
    multiYear: !clockOnly && new Set(days.map((d) => d.getUTCFullYear())).size > 1,
    clockOnly,
  };
}

function granularityOf(days: Date[], monthOnly: boolean, clockOnly: boolean): Granularity {
  if (days.some((d) => d.getUTCSeconds())) return 'second';
  if (days.some((d) => d.getUTCMinutes())) return 'minute';
  if (clockOnly || days.some((d) => d.getUTCHours())) return 'hour';
  const several = days.length > 1;
  if (monthOnly || days.every((d) => d.getUTCDate() === 1)) {
    if (several && days.every((d) => d.getUTCMonth() === 0)) return 'year';
    if (several && days.every((d) => d.getUTCMonth() % 3 === 0)) return 'quarter';
    return 'month';
  }
  if (days.length > 2 && new Set(days.map((d) => d.getUTCDay())).size === 1) return 'week';
  return 'day';
}

const pad = (n: number) => String(n).padStart(2, '0');
const clockText = (d: Date, seconds: boolean) =>
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
const quarter = (d: Date) => `Q${Math.floor(d.getUTCMonth() / 3) + 1}`;

/** The full name of one value, for tooltip titles: "December 2024", "12 March 2024". */
export function dateTitle(time: number, dates: Dates): string {
  const d = new Date(time);
  const year = d.getUTCFullYear();
  const clock = clockText(d, dates.granularity === 'second');
  if (dates.clockOnly) return clock;
  switch (dates.granularity) {
    case 'year':
      return String(year);
    case 'quarter':
      return `${quarter(d)} ${year}`;
    case 'month':
      return `${MONTHS_FULL[d.getUTCMonth()]} ${year}`;
    case 'week':
      return `Week of ${d.getUTCDate()} ${MONTHS_FULL[d.getUTCMonth()]} ${year}`;
    case 'day':
      return `${d.getUTCDate()} ${MONTHS_FULL[d.getUTCMonth()]} ${year}`;
    default:
      return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${year}, ${clock}`;
  }
}

/** A short complete name, for sentences: "Jan 2024", "12 Mar 2024". */
export function dateShort(time: number, dates: Dates): string {
  const d = new Date(time);
  const year = d.getUTCFullYear();
  const clock = clockText(d, dates.granularity === 'second');
  if (dates.clockOnly) return clock;
  switch (dates.granularity) {
    case 'year':
      return String(year);
    case 'quarter':
      return `${quarter(d)} ${year}`;
    case 'month':
      return `${MONTHS[d.getUTCMonth()]} ${year}`;
    case 'week':
    case 'day':
      return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${year}`;
    default:
      return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${year} ${clock}`;
  }
}

type LabelStyle = 'clock' | 'day' | 'month' | 'year';
interface Level {
  from?: Granularity;
  /** Values with the same key fall in the same period. */
  key: (time: number) => number;
  style: LabelStyle;
}

const monthIndex = (t: number) => {
  const d = new Date(t);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};
const every = (ms: number) => (t: number) => Math.floor(t / ms);
const months = (n: number) => (t: number) => Math.floor(monthIndex(t) / n);
const years = (n: number) => (t: number) => Math.floor(new Date(t).getUTCFullYear() / n);

/** Tick periods from finest to coarsest. A chart starts at its data's granularity. */
const LEVELS: Level[] = [
  { from: 'second', key: every(SECOND), style: 'clock' },
  ...[5, 15, 30].map((n): Level => ({ key: every(n * SECOND), style: 'clock' })),
  { from: 'minute', key: every(MINUTE), style: 'clock' },
  ...[5, 10, 15, 30].map((n): Level => ({ key: every(n * MINUTE), style: 'clock' })),
  { from: 'hour', key: every(HOUR), style: 'clock' },
  ...[2, 3, 6, 12].map((n): Level => ({ key: every(n * HOUR), style: 'clock' })),
  { from: 'day', key: every(DAY), style: 'day' },
  // Weeks start on Monday; 1 January 1970 was a Thursday.
  { from: 'week', key: (t) => Math.floor((Math.floor(t / DAY) + 3) / 7), style: 'day' },
  { key: (t) => monthIndex(t) * 2 + (new Date(t).getUTCDate() >= 16 ? 1 : 0), style: 'day' },
  { from: 'month', key: months(1), style: 'month' },
  { key: months(2), style: 'month' },
  { from: 'quarter', key: months(3), style: 'month' },
  { key: months(6), style: 'month' },
  { from: 'year', key: years(1), style: 'year' },
  ...[2, 5, 10, 25, 50, 100].map((n): Level => ({ key: years(n), style: 'year' })),
];

function labelsFor(indices: number[], dates: Dates, style: LabelStyle): string[] {
  let previous: number | null = null;
  return indices.map((i) => {
    const time = dates.times[i]!;
    const d = new Date(time);
    const year = d.getUTCFullYear();
    const newYear = previous === null || new Date(previous).getUTCFullYear() !== year;
    const newDay = previous === null || Math.floor(previous / DAY) !== Math.floor(time / DAY);
    previous = time;
    const day = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
    switch (style) {
      case 'year':
        return String(year);
      case 'month': {
        const name = dates.granularity === 'quarter' ? quarter(d) : MONTHS[d.getUTCMonth()];
        return dates.multiYear && newYear ? `${name} ${year}` : name;
      }
      case 'day':
        return dates.multiYear && newYear ? `${day} ${year}` : day;
      default: {
        const clock = clockText(d, dates.granularity === 'second');
        if (dates.clockOnly || !newDay) return clock;
        return time % DAY === 0 ? day : `${day} ${clock}`;
      }
    }
  });
}

export interface TickPlan {
  /** Indices along the axis that get a label, in order. */
  indices: number[];
  labels: string[];
}

/**
 * Which values get a tick label. Tries calendar periods from the data's own granularity
 * upwards (days, weeks, months, quarters, years…) and keeps the finest one whose labels
 * stay `gap` pixels apart. `spacing` is the distance in pixels between neighbouring values.
 */
export function planDateTicks(dates: Dates, spacing: number, spec: string, gap = 12): TickPlan {
  const { times } = dates;
  const fits = (a: number, b: number, la: string, lb: string) =>
    Math.abs(b - a) * spacing >= (textWidth(la, spec) + textWidth(lb, spec)) / 2 + gap;
  const start = Math.max(
    0,
    LEVELS.findIndex((level) => level.from === dates.granularity),
  );
  const end = dates.clockOnly ? LEVELS.findIndex((level) => level.from === 'day') : LEVELS.length;
  for (let l = start; l < end; l++) {
    const { key, style } = LEVELS[l];
    let indices: number[] = [];
    let previous: number | null = null;
    times.forEach((time, i) => {
      if (time === null) return;
      if (previous === null || key(time) !== key(previous)) indices.push(i);
      previous = time;
    });
    let labels = labelsFor(indices, dates, style);
    // The first value may sit inside a period ("12 Mar" labelled "Mar"); give way to the next one.
    const first = times[indices[0]]!;
    if (
      indices.length > 1 &&
      key(first - 1) === key(first) &&
      !fits(indices[0], indices[1], labels[0], labels[1])
    ) {
      indices = indices.slice(1);
      labels = labelsFor(indices, dates, style);
    }
    if (indices.every((index, n) => n === 0 || fits(indices[n - 1], index, labels[n - 1], labels[n])))
      return { indices, labels };
  }
  const index = times.findIndex((time) => time !== null);
  if (index < 0) return { indices: [], labels: [] };
  return { indices: [index], labels: labelsFor([index], dates, LEVELS[start].style) };
}
