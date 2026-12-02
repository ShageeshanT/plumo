// Adapted from Berry themes/overrides/Checkbox.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| OVERRIDES - CHECKBOX ||============================== //

export default function Checkbox() {
  return {
    MuiCheckbox: {
      styleOverrides: {
        root: {
          '& + .MuiFormControlLabel-label': {
            marginTop: 2
          }
        }
      }
    }
  };
}
