// Adapted from Berry layout/MainLayout/Header/ProfileSection/index.jsx (MIT).
import type { ReactNode } from 'react';
import { ClickAwayListener, Paper, Popper } from '@mui/material';
import { bindPopper, type PopupState } from 'material-ui-popup-state/hooks';
import Transitions from '../berry/ui-component/extended/Transitions';

export function BerryPopover({ state, children }: { state: PopupState; children: ReactNode }) {
  return (
    <Popper
      {...bindPopper(state)}
      placement="bottom-end"
      transition
      keepMounted
      sx={{ zIndex: 1300 }}
      modifiers={[{ name: 'offset', options: { offset: [0, 14] } }]}
    >
      {({ TransitionProps }) => (
        <Transitions {...TransitionProps} type="grow" position="top-right">
          <Paper
            elevation={16}
            sx={{ width: 320, maxWidth: 'calc(100vw - 24px)', maxHeight: '70vh', overflow: 'auto', p: 1 }}
          >
            <ClickAwayListener
              onClickAway={(event) => {
                if (!state.anchorEl?.contains(event.target as Node)) state.close();
              }}
            >
              <div
                onKeyDown={(event) => {
                  if (event.key === 'Escape' || event.key === 'Tab') {
                    if (event.key === 'Escape') event.preventDefault();
                    state.close();
                    (state.anchorEl as HTMLElement)?.focus();
                  }
                }}
              >
                {state.isOpen ? children : null}
              </div>
            </ClickAwayListener>
          </Paper>
        </Transitions>
      )}
    </Popper>
  );
}
