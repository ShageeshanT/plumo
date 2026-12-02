// Adapted from Berry themes/overrides/Select.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| OVERRIDES - SELECT ||============================== //

export default function Select() {
  return {
    MuiSelect: {
      styleOverrides: {
        select: {
          '&:focus': {
            backgroundColor: 'transparent'
          }
        }
      }
    }
  };
}
