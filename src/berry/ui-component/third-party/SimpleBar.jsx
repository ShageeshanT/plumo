// Adapted from Berry ui-component/third-party/SimpleBar.jsx (MIT; see THIRD_PARTY_NOTICES.md).

// material-ui
import { styled } from '@mui/material/styles';
import Box from '@mui/material/Box';

// project import
import { withAlpha } from '../../utils/colorUtils';

// third party

import SimpleBar from 'simplebar-react';

// root style
const RootStyle = styled(Box)({
  flexGrow: 1,
  height: '100%',
  overflow: 'hidden'
});

// scroll bar wrapper
const SimpleBarStyle = styled(SimpleBar)(({ theme }) => ({
  maxHeight: '100%',
  '& .simplebar-scrollbar': {
    '&:before': { backgroundColor: withAlpha(theme.vars.palette.grey[500], 0.48) },
    '&.simplebar-visible:before': { opacity: 1 }
  },
  '& .simplebar-track.simplebar-vertical': { width: 10 },
  '& .simplebar-track.simplebar-horizontal .simplebar-scrollbar': { height: 6 },
  '& .simplebar-mask': { zIndex: 'inherit' }
}));

// ==============================|| SIMPLE SCROLL BAR  ||============================== //

export default function SimpleBarScroll({ children, sx, ...other }) {
  return (
    <>
      <RootStyle>
        <SimpleBarStyle clickOnTrack={false} sx={sx} data-simplebar-direction={'ltr'} {...other}>
          {children}
        </SimpleBarStyle>
      </RootStyle>

    </>
  );
}

