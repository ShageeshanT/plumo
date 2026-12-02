// Adapted from Berry themes/overrides/DateTimePickerToolbar.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| OVERRIDES - DATE TIME PICKER TOOLBAR ||============================== //

export default function DateTimePickerToolbar() {
  return {
    MuiDateTimePickerToolbar: {
      styleOverrides: {
        timeDigitsContainer: {
          alignItems: 'center'
        }
      }
    }
  };
}
