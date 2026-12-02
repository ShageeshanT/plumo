// Adapted from Berry themes/overrides/ListItemText.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| OVERRIDES - LIST ITEM TEXT ||============================== //

export default function ListItemText(theme) {
  return {
    MuiListItemText: {
      styleOverrides: {
        primary: {
          color: theme.vars.palette.text.dark
        }
      }
    }
  };
}
