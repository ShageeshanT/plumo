// Adapted from Berry themes/{palette,typography,custom-shadows}.jsx and theme/default.js (MIT).
import type { Theme as MuiTheme } from '@mui/material/styles';
import createBerryTheme from './berry/themes/createTheme';
import type { Theme } from './types';
import { config } from './config';

export interface Appearance {
  font: 'Roboto' | 'Inter' | 'Poppins';
  radius: number;
  mode: 'light' | 'dark';
  preset: Theme;
}
export const DEFAULT_APPEARANCE: Appearance = {
  font: config.fontFamily,
  radius: config.borderRadius,
  mode: 'light',
  preset: 'paper',
};
export const THEMES: { id: Theme; label: string }[] = [
  { id: 'paper', label: 'Berry default' },
  { id: 'lime', label: 'Lime' },
  { id: 'midnight', label: 'Midnight' },
];

export function berryTheme(a: Appearance): MuiTheme {
  return createBerryTheme(a) as MuiTheme;
}

export interface ChartTheme {
  dark: boolean;
  ink: string;
  ink2: string;
  muted: string;
  grid: string;
  card: string;
  accent: string;
  mark: string;
  muted2: string;
  series: string[];
  font?: string;
}
export function chartTheme(a: Appearance): ChartTheme {
  const t = berryTheme(a);
  return {
    dark: a.mode === 'dark',
    ink: t.palette.text.primary,
    ink2: t.palette.text.secondary,
    muted: a.mode === 'dark' ? '#8492c4' : '#697586',
    grid: t.palette.divider,
    card: t.palette.background.paper,
    accent: t.palette.secondary.main,
    mark: t.palette.primary.dark,
    muted2: a.mode === 'dark' ? '#455779' : '#90caf9',
    series: [
      t.palette.primary[200],
      t.palette.primary.dark,
      t.palette.secondary.main,
      t.palette.secondary.light,
      '#00c853',
      '#ffc107',
      '#f44336',
      '#00897b',
    ],
    font: `'${a.font}', sans-serif`,
  };
}
