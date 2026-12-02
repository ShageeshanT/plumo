// Adapted from Berry themes/overrides/Divider.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| OVERRIDES - DIVIDER ||============================== //

export default function Divider(theme) {
  return {
    MuiDivider: {
      styleOverrides: {
        root: {
          borderColor: theme.vars.palette.divider
        }
      }
    }
  };
}
