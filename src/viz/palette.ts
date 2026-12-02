// Colours for code that cannot read CSS variables (ECharts). Everything comes from
// src/styles/tokens.css through token(); the palette is re-read when the theme changes.
import { token } from '../ui/theme';

export const SERIES_TOKENS = [
  '--series-1',
  '--series-2',
  '--series-3',
  '--series-4',
  '--series-5',
  '--series-6',
  '--series-7',
  '--series-8',
] as const;

export const SEQ_TOKENS = ['--seq-1', '--seq-2', '--seq-3', '--seq-4', '--seq-5', '--seq-6'] as const;

/** The token names a mark may be painted with. */
export type VizColor =
  | (typeof SERIES_TOKENS)[number]
  | (typeof SEQ_TOKENS)[number]
  | '--series-other'
  | '--series-1-soft'
  | '--series-1-track'
  | '--quiet-line'
  | '--seq-empty';

const MARK_TOKENS: VizColor[] = [
  ...SERIES_TOKENS,
  ...SEQ_TOKENS,
  '--series-other',
  '--series-1-soft',
  '--series-1-track',
  '--quiet-line',
  '--seq-empty',
];

export interface Palette {
  font: string;
  bg: string;
  ink: string;
  ink2: string;
  ink3: string;
  grid: string;
  axis: string;
  fill: string;
  mark: (name: VizColor) => string;
}

export function readPalette(): Palette {
  const marks = new Map(MARK_TOKENS.map((name) => [name, token(name)]));
  return {
    font: token('--font') || 'Inter, system-ui, sans-serif',
    bg: token('--bg'),
    ink: token('--ink'),
    ink2: token('--ink-2'),
    ink3: token('--ink-3'),
    grid: token('--grid'),
    axis: token('--axis'),
    fill: token('--fill'),
    mark: (name) => marks.get(name) ?? '',
  };
}

/** Series slot i (0-based) in token order; never cycled. */
export const seriesColor = (i: number): VizColor => SERIES_TOKENS[i] ?? '--series-other';

/** "--series-1" as the value of a data-c attribute, which the stylesheets map back to the token. */
export const colorKey = (name: VizColor) => name.slice(2);
