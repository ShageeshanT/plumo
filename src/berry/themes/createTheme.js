// Adapted from Berry themes/index.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// Plumo keeps Berry's palette, typography, shadows and overrides, with two extra presets and dark mode.
import { createTheme } from '@mui/material/styles';
import { merge } from 'lodash-es';
import { buildPalette } from './palette';
import Typography from './typography';
import CustomShadows from './custom-shadows';
import componentsOverrides from './overrides';
import OutlinedInput from './overrides/OutlinedInput';
import { extendPaletteWithChannels } from '../utils/colorUtils';

export default function createBerryTheme({ font, radius, mode, preset }) {
  const palette = structuredClone(buildPalette('default').light);
  palette.mode = mode;
  if (preset === 'lime') {
    Object.assign(palette.primary, { light: '#f1f8e9', main: '#7cb342', dark: '#558b2f', 200: '#c5e1a5', 800: '#33691e' });
    Object.assign(palette.secondary, { light: '#e0f2f1', main: '#00897b', dark: '#00695c', 200: '#80cbc4', 800: '#004d40' });
  }
  if (mode === 'dark') {
    Object.assign(palette.background, { default: '#111936', paper: '#212946' });
    Object.assign(palette.text, { primary: '#bdc8f0', secondary: '#8492c4', dark: '#d7dcec', heading: '#d7dcec' });
    Object.assign(palette.grey, { 50: '#29314f', 100: '#1a223f', 200: '#29314f', 300: '#364568', 400: '#455779' });
    palette.divider = '#29314f';
  }
  const theme = createTheme({
    cssVariables: { cssVarPrefix: 'plumo' },
    direction: 'ltr',
    palette: extendPaletteWithChannels(palette),
    shape: { borderRadius: radius },
    typography: Typography(`'${font}', sans-serif`),
    customShadows: CustomShadows(palette, mode),
    mixins: { toolbar: { minHeight: '48px', padding: '16px', '@media (min-width: 600px)': { minHeight: '48px' } } }
  });
  theme.components = merge(componentsOverrides(theme, radius, true), OutlinedInput(theme, radius, true));
  return theme;
}
