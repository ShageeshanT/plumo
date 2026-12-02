import type { ReactNode } from 'react';
import { Dialog as RDialog, VisuallyHidden } from 'radix-ui';
import { IconX } from '@tabler/icons-react';
import { useReturnFocus } from './focus';
import { IconButton } from './IconButton';
import { cx } from './util';
import styles from './Dialog.module.css';

/** `sm` 400px, `md` 560px, `lg` 840px, `full` the window less a 24px margin. */
export type DialogSize = 'sm' | 'md' | 'lg' | 'full';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 15px / 600. Always required: it names the dialog for screen readers, even when hidden. */
  title: ReactNode;
  /** One line under the title in --ink-2. */
  description?: ReactNode;
  /** Defaults to `md`. */
  size?: DialogSize;
  /** Buttons, right-aligned under the body: secondary first, the solid one last. */
  footer?: ReactNode;
  children?: ReactNode;
  /** `top` sits the dialog near the top of the window (command palette). Defaults to `center`. */
  placement?: 'center' | 'top';
  /** Hides the title, description and close button visually; they are still announced. */
  hideHeader?: boolean;
  /** Drops the body's side and bottom padding, for tables and lists that run edge to edge. */
  flush?: boolean;
  /** Applies to the dialog surface. */
  className?: string;
  /**
   * Where focus starts: the first field or button (default), or the dialog itself, for dialogs
   * whose first button would be a poor place to land (Settings, where it is Remove).
   */
  initialFocus?: 'first' | 'dialog';
}

/**
 * A modal dialog. Escape, the close button and a click on the overlay close it, and
 * focus returns to whatever opened it. Focus starts on the first field or button in
 * the body or footer; put `autoFocus` on a field to choose another.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  footer,
  children,
  placement = 'center',
  hideHeader = false,
  flush = false,
  className,
  initialFocus = 'first',
}: DialogProps) {
  const returnFocus = useReturnFocus(open);
  const heading = (
    <>
      <RDialog.Title className={styles.title}>{title}</RDialog.Title>
      {description != null && (
        <RDialog.Description className={styles.description}>{description}</RDialog.Description>
      )}
    </>
  );
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className={cx(styles.overlay, placement === 'top' && styles.top)}>
          <RDialog.Content
            {...(description == null && { 'aria-describedby': undefined })}
            onCloseAutoFocus={returnFocus}
            onOpenAutoFocus={(event) => {
              if (initialFocus !== 'dialog') return;
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus();
            }}
            className={cx(styles.content, styles[size], className)}
          >
            {hideHeader ? (
              <VisuallyHidden.Root>{heading}</VisuallyHidden.Root>
            ) : (
              <header className={styles.header}>{heading}</header>
            )}
            <div
              className={cx(
                styles.body,
                flush && styles.flush,
                hideHeader && !flush && styles.headless,
                footer == null && !flush && styles.last,
              )}
            >
              {children}
            </div>
            {footer != null && <footer className={styles.footer}>{footer}</footer>}
            {/* Last in the DOM so focus starts in the body; drawn at the top right. */}
            {!hideHeader && (
              <RDialog.Close asChild>
                <IconButton
                  icon={IconX}
                  aria-label="Close"
                  size="sm"
                  tooltip={false}
                  className={styles.close}
                />
              </RDialog.Close>
            )}
          </RDialog.Content>
        </RDialog.Overlay>
      </RDialog.Portal>
    </RDialog.Root>
  );
}
