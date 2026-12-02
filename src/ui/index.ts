// The component kit. Feature code imports from here, never from radix-ui directly.
// Import src/styles/base.css once at the app entry, and wrap the app in <UiProvider>.

export { UiProvider } from './UiProvider';

export { Button, type ButtonProps, type ButtonVariant } from './Button';
export { IconButton, type IconButtonProps } from './IconButton';
export { TextButton, type TextButtonProps } from './TextButton';
export { Kbd, type KbdProps } from './Kbd';
export { Spinner, type SpinnerProps } from './Spinner';
export { Skeleton, type SkeletonProps } from './Skeleton';

export { Switch, type SwitchProps } from './Switch';
export { Segmented, type SegmentedOption, type SegmentedProps } from './Segmented';
export { TextField, type TextFieldProps } from './TextField';
export { TextArea, type TextAreaProps } from './TextArea';
export { Select, type SelectOption, type SelectProps } from './Select';

export {
  Menu,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSwitchItem,
  type MenuItemProps,
  type MenuProps,
  type MenuRadioGroupProps,
  type MenuRadioItemProps,
  type MenuSwitchItemProps,
} from './Menu';
export { Tooltip, type TooltipProps } from './Tooltip';
export { Dialog, type DialogProps, type DialogSize } from './Dialog';
export { ConfirmDialog, type ConfirmDialogProps } from './ConfirmDialog';
export { Drawer, type DrawerProps } from './Drawer';
export { Toaster } from './Toaster';
export { toast, dismissToast, type ToastAction, type ToastOptions, type ToastTone } from './toast';

export { Panel, type PanelProps } from './Panel';
export { SectionLabel, type SectionLabelProps } from './SectionLabel';
export { Row, type RowProps } from './Row';
export { Note, type NoteProps, type NoteTone } from './Note';

export { iconProps, type ControlSize, type IconComponent, type IconLike } from './util';
export { useTheme, setThemeMode, token, type ThemeMode, type ResolvedTheme } from './theme';
