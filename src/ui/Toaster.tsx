import { Toast as RToast } from 'radix-ui';
import { IconX } from '@tabler/icons-react';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { dismissToast, useToasts } from './toast';
import { cx } from './util';
import styles from './Toaster.module.css';

/**
 * Renders the toasts from `toast()` at the bottom right. Mount it once; UiProvider
 * already does. Toasts are announced politely, pause while hovered or focused,
 * can be swiped right, and F8 moves focus to them.
 */
export function Toaster() {
  const items = useToasts();
  return (
    <RToast.Provider swipeDirection="right" label="Notification">
      {items.map((item) => (
        <RToast.Root
          key={item.id}
          type="background"
          open={item.open}
          duration={item.duration}
          onOpenChange={(open) => {
            if (!open) dismissToast(item.id);
          }}
          className={cx(styles.toast, item.tone === 'error' && styles.error)}
        >
          <RToast.Description className={styles.message}>{item.message}</RToast.Description>
          {item.action && (
            <RToast.Action altText={item.action.label} asChild>
              <Button size="sm" onClick={item.action.run}>
                {item.action.label}
              </Button>
            </RToast.Action>
          )}
          <RToast.Close asChild>
            <IconButton icon={IconX} aria-label="Dismiss" size="sm" tooltip={false} />
          </RToast.Close>
        </RToast.Root>
      ))}
      <RToast.Viewport className={styles.viewport} />
    </RToast.Provider>
  );
}
