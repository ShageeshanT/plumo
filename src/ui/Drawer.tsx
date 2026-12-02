import type { CSSProperties, ReactNode } from 'react';
import { Dialog as RDialog } from 'radix-ui';
import { IconX } from '@tabler/icons-react';
import { useReturnFocus } from './focus';
import { IconButton } from './IconButton';
import { cx } from './util';
import dialog from './Dialog.module.css';
import styles from './Drawer.module.css';

export interface DrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 15px / 600, as in Dialog. */
  title: ReactNode;
  /** One line under the title in --ink-2 ("12,480 rows · 6 columns"). */
  description?: ReactNode;
  /** Pixels; defaults to 560. Never wider than the window less 48px. */
  width?: number;
  /** Buttons, right-aligned at the bottom. */
  footer?: ReactNode;
  children?: ReactNode;
  /** Drops the body's side and bottom padding, for tables that run edge to edge. */
  flush?: boolean;
  /** Applies to the panel. */
  className?: string;
}

/** A modal panel at the right edge of the window (table preview). Behaves like Dialog. */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  width = 560,
  footer,
  children,
  flush = false,
  className,
}: DrawerProps) {
  const returnFocus = useReturnFocus(open);
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={styles.overlay}>
          <RDialog.Content
            {...(description == null && { 'aria-describedby': undefined })}
            onCloseAutoFocus={returnFocus}
            className={cx(styles.panel, className)}
            style={{ '--drawer-width': `${width}px` } as CSSProperties}
          >
            <header className={dialog.header}>
              <RDialog.Title className={dialog.title}>{title}</RDialog.Title>
              {description != null && (
                <RDialog.Description className={dialog.description}>{description}</RDialog.Description>
              )}
            </header>
            <div className={cx(dialog.body, flush && dialog.flush, footer == null && !flush && dialog.last)}>
              {children}
            </div>
            {footer != null && <footer className={dialog.footer}>{footer}</footer>}
            <RDialog.Close asChild>
              <IconButton
                icon={IconX}
                aria-label="Close"
                size="sm"
                tooltip={false}
                className={dialog.close}
              />
            </RDialog.Close>
          </RDialog.Content>
        </RDialog.Overlay>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
