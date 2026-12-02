import '@mui/material/styles';

declare module '@mui/material/styles' {
  interface PaletteColor {
    200: string;
    800: string;
  }
  interface SimplePaletteColorOptions {
    200?: string;
    800?: string;
  }
}
