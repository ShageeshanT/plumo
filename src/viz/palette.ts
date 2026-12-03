// Colours for code that cannot read CSS variables (ECharts). Everything comes from
// src/styles/tokens.css through token(); the palette is re-read when the theme changes.
import { token } from '../ui/theme';
import tokenCss from '../styles/tokens.css?inline';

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

export function readPalette(read = token): Palette {
  const marks = new Map(MARK_TOKENS.map((name) => [name, read(name)]));
  return {
    font: read('--font') || 'Inter, system-ui, sans-serif',
    bg: read('--bg'),
    ink: read('--ink'),
    ink2: read('--ink-2'),
    ink3: read('--ink-3'),
    grid: read('--grid'),
    axis: read('--axis'),
    fill: read('--fill'),
    mark: (name) => marks.get(name) ?? '',
  };
}

/** Read the base light tokens without changing the app's theme or painting a flash. */
export function readLightPalette(): Palette {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(tokenCss);
  const root = Array.from(sheet.cssRules).find(
    (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText === ':root',
  );
  if (!root) throw new Error('The light chart palette is unavailable.');
  return readPalette((name) => root.style.getPropertyValue(name).trim());
}

/** Series slot i (0-based) in token order; never cycled. */
export const seriesColor = (i: number): VizColor => SERIES_TOKENS[i] ?? '--series-other';

/** "--series-1" as the value of a data-c attribute, which the stylesheets map back to the token. */
export const colorKey = (name: VizColor) => name.slice(2);
