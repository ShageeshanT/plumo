// Adapted from Berry themes/overrides/DatePicker.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// assets
import CalendarTodayTwoTone from '@mui/icons-material/CalendarTodayTwoTone';

// ==============================|| OVERRIDES - DATE PICKER ||============================== //

export default function DatePicker() {
  return {
    MuiDatePicker: {
      defaultProps: {
        slots: { openPickerIcon: () => <CalendarTodayTwoTone /> }
      }
    }
  };
}
