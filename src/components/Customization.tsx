// Adapted from Berry layout/Customization/{index,FontFamily,BorderRadius}.jsx (MIT).
import {
  Box,
  Button,
  Divider,
  Drawer,
  IconButton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { IconMoon, IconSettings, IconSun, IconX } from '@tabler/icons-react';
import FontFamily from '../berry/customization/FontFamily';
import BorderRadius from '../berry/customization/BorderRadius';
import AnimateButton from '../berry/ui-component/extended/AnimateButton';
import SimpleBar from '../berry/ui-component/third-party/SimpleBar';
import { THEMES, type Appearance } from '../themes';

export function Customization({
  open,
  onClose,
  appearance,
  onChange,
  onReset,
  onOpen,
}: {
  open: boolean;
  onClose: () => void;
  appearance: Appearance;
  onChange: (patch: Partial<Appearance>) => void;
  onReset: () => void;
  onOpen: () => void;
}) {
  return (
    <>
      <IconButton
        className="customize-trigger no-print"
        aria-label="Theme customization"
        onClick={onOpen}
        sx={{
          position: 'fixed',
          right: 10,
          top: '25%',
          zIndex: 1100,
          bgcolor: 'secondary.main',
          color: '#fff',
          width: 48,
          height: 48,
          borderRadius: '50% 50% 4px 50%',
          boxShadow: '0 6px 16px #673ab755',
          '&:hover': { bgcolor: 'secondary.dark' },
        }}
      >
        <AnimateButton type="rotate"><IconSettings size={24} /></AnimateButton>
      </IconButton>
      <Drawer
        anchor="right"
        open={open}
        onClose={onClose}
        slotProps={{ paper: { sx: { width: 375, maxWidth: '100vw' } } }}
      >
        <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2.5, py: 2 }}>
          <Typography variant="subtitle1" sx={{ flex: 1 }}>
            Theme Customization
          </Typography>
          <Button size="small" color="error" variant="outlined" onClick={onReset}>
            Reset
          </Button>
          <IconButton aria-label="Close customization" onClick={onClose}>
            <IconX size={20} />
          </IconButton>
        </Stack>
        <Divider />
        <SimpleBar sx={{ height: '100%' }}>
        <FontFamily fontFamily={"'" + appearance.font + "', sans-serif"} onChange={(font: string) => onChange({ font: font.split("'")[1] as Appearance['font'] })} />
        <Divider />
        <Box sx={{ pt: 2 }}><BorderRadius borderRadius={appearance.radius} onChange={(radius: number) => onChange({ radius })} /></Box>
        <Divider />
        <Box sx={{ p: 2.5 }}>
          <Typography variant="h6" sx={{ mb: 2 }}>
            MODE
          </Typography>
          <ToggleButtonGroup
            exclusive
            fullWidth
            value={appearance.mode}
            onChange={(_, mode) => {
              if (mode) onChange({ mode });
            }}
          >
            <ToggleButton value="light">
              <IconSun size={18} />
              &nbsp; Light
            </ToggleButton>
            <ToggleButton value="dark">
              <IconMoon size={18} />
              &nbsp; Dark
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
        <Divider />
        <Box sx={{ p: 2.5 }}>
          <Typography variant="h6" sx={{ mb: 2 }}>
            PRESET
          </Typography>
          <Stack spacing={1.5}>
            {THEMES.map((preset, i) => (
              <Button
                key={preset.id}
                variant="outlined"
                onClick={() => onChange({ preset: preset.id })}
                aria-pressed={appearance.preset === preset.id}
                sx={{
                  justifyContent: 'flex-start',
                  gap: 2,
                  borderColor: appearance.preset === preset.id ? 'primary.main' : 'divider',
                  color: 'text.primary',
                }}
              >
                <Box
                  sx={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    background: [
                      'linear-gradient(135deg,#2196f3 50%,#673ab7 50%)',
                      'linear-gradient(135deg,#7cb342 50%,#00897b 50%)',
                      'linear-gradient(135deg,#111936 50%,#7c4dff 50%)',
                    ][i],
                  }}
                />
                {preset.label}
              </Button>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            Your preferences are saved for this dashboard. Reset restores Berry defaults.
          </Typography>
        </Box>
        </SimpleBar>
      </Drawer>
    </>
  );
}
