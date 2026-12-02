import { useState, type ReactNode } from 'react';
import { AlertDialog } from 'radix-ui';
import { Button } from './Button';
import { useReturnFocus } from './focus';
import { cx } from './util';
import styles from './Dialog.module.css';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A question that names the thing: "Delete “Operations”?" */
  title: ReactNode;
  /** What happens, in a sentence or two. */
  body: ReactNode;
  /** The action, as a verb: "Delete". */
  confirmLabel: string;
  /** Defaults to "Cancel". */
  cancelLabel?: string;
  /** Draws the confirm button in --neg; use for anything that removes data. */
  danger?: boolean;
  /**
   * Runs on confirm. Return a promise to keep the dialog open with a spinner until
   * it settles; it closes when the promise resolves and stays open if it rejects
   * (report the error, for example with a toast).
   */
  onConfirm: () => void | Promise<void>;
}

/** A small alert dialog that asks before an action. Focus starts on Cancel; the overlay does not close it. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger = false,
  onConfirm,
}: ConfirmDialogProps) {
  const [pending, setPending] = useState(false);
  const returnFocus = useReturnFocus(open);

  const confirm = async () => {
    setPending(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch {
      // The caller reports the failure; the dialog stays open so the person can retry or cancel.
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog.Root open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className={styles.overlay}>
          <AlertDialog.Content onCloseAutoFocus={returnFocus} className={cx(styles.content, styles.sm)}>
            <header className={styles.header}>
              <AlertDialog.Title className={styles.title}>{title}</AlertDialog.Title>
            </header>
            <AlertDialog.Description asChild>
              <div className={cx(styles.body, styles.description)}>{body}</div>
            </AlertDialog.Description>
            <footer className={styles.footer}>
              <AlertDialog.Cancel asChild>
                <Button disabled={pending}>{cancelLabel}</Button>
              </AlertDialog.Cancel>
              <Button variant={danger ? 'danger' : 'solid'} loading={pending} onClick={confirm}>
                {confirmLabel}
              </Button>
            </footer>
          </AlertDialog.Content>
        </AlertDialog.Overlay>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
