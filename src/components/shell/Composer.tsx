import { useState, type Ref } from 'react';
import { IconArrowUp } from '@tabler/icons-react';
import { IconButton, TextArea, TextButton } from '../../ui';
import styles from './Composer.module.css';

interface ComposerProps {
  ref?: Ref<HTMLTextAreaElement>;
  /** The open dashboard's id, or '' for none. An unsent question is dropped when it changes. */
  draftKey: string;
  /** "Ask about your data" with no dashboard open, "Ask for a change" with one. */
  placeholder: string;
  /**
   * The AI that will answer ("ChatGPT", "Claude"), null when none is ready, or
   * undefined while that is not known yet.
   */
  provider: string | null | undefined;
  /** No folder is open: nothing can be asked. */
  disabled: boolean;
  /** Something else is running: the question can be written but not sent yet. */
  busy: boolean;
  onSend: (text: string) => void;
  /** Opens Settings, where the AI is chosen and connected. */
  onSettings: () => void;
}

/** The question box at the foot of the sidebar. Enter sends, Shift+Enter adds a line. */
export function Composer({
  ref,
  draftKey,
  placeholder,
  provider,
  disabled,
  busy,
  onSend,
  onSettings,
}: ComposerProps) {
  // The textarea stays mounted across dashboards (it may hold focus); only the draft resets.
  const [draft, setDraft] = useState({ key: draftKey, text: '' });
  const text = draft.key === draftKey ? draft.text : '';
  const setText = (next: string) => setDraft({ key: draftKey, text: next });
  const canSend = !disabled && !busy && text.trim() !== '';

  const send = () => {
    if (!canSend) return;
    onSend(text.trim());
    setText('');
  };

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <TextArea
        ref={ref}
        bare
        autoGrow
        rows={2}
        maxRows={8}
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            send();
          }
        }}
      />
      <div className={styles.bar}>
        {provider !== undefined && (
          <TextButton onClick={onSettings}>{provider ?? 'Connect an AI'}</TextButton>
        )}
        <IconButton
          type="submit"
          icon={IconArrowUp}
          variant="solid"
          size="sm"
          aria-label="Send"
          disabled={!canSend}
        />
      </div>
    </form>
  );
}
