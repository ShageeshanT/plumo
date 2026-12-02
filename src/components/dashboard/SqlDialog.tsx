import { useId, useState, type KeyboardEvent } from 'react';
import { command } from '../../api';
import { Button, Dialog, Note, TextArea } from '../../ui';
import type { Widget } from '../../types';
import { errorText, useDashboardActions } from './widget';
import styles from './SqlDialog.module.css';

/**
 * Edit SQL: the widget's query in a monospace field. "Run and save" checks it on the
 * backend; an error shows under the field and the dialog stays open, success closes it.
 * Mount it fresh (with a new key) each time it opens, so it starts from the saved query.
 */
export function SqlDialog({
  widget,
  open,
  onOpenChange,
}: {
  widget: Widget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { dashboardId, busy, notify, onMutate } = useDashboardActions();
  const [sql, setSql] = useState(widget.sql);
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const errorId = useId();
  const unchanged = sql.trim() === widget.sql.trim();

  const run = async () => {
    if (running || !sql.trim()) return;
    setRunning(true);
    setError('');
    try {
      await onMutate(() => command('run_widget', { dashboardId, widgetId: widget.id, sql }));
      onOpenChange(false);
      notify(`Updated “${widget.title}”`);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setRunning(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void run();
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !running && onOpenChange(next)}
      title="Edit SQL"
      description={widget.title}
      size="lg"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={running}>
            Cancel
          </Button>
          <Button
            variant="solid"
            loading={running}
            disabled={!running && (busy || unchanged || !sql.trim())}
            onClick={run}
          >
            Run and save
          </Button>
        </>
      }
    >
      <div className={styles.sql}>
        <TextArea
          mono
          autoGrow
          rows={6}
          maxRows={18}
          aria-label="SQL"
          spellCheck={false}
          value={sql}
          invalid={error !== ''}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => setSql(event.target.value)}
          onKeyDown={onKeyDown}
        />
        {error ? (
          <Note tone="error" id={errorId}>
            {error}
          </Note>
        ) : (
          <p className={styles.hint}>
            Ctrl Enter runs the query. The dashboard keeps the old one until it works.
          </p>
        )}
      </div>
    </Dialog>
  );
}
