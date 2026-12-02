import { useEffect, useRef } from 'react';
import { Note, Row, Spinner, TextButton } from '../../ui';
import { plural } from '../../format';
import type { DashboardView, TableInfo } from '../../types';
import styles from './Thread.module.css';

interface ThreadProps {
  /** The open dashboard; its question and history are the conversation. */
  view: DashboardView | null;
  /** The open folder's tables, to say which ones the dashboard was built from. */
  tables: TableInfo[];
  hasFolder: boolean;
  /** The question being answered, or the one that failed. */
  pending: string;
  building: boolean;
  /** gen-progress messages so far, oldest first. */
  progress: string[];
  /** Seconds since the build started. */
  elapsed: number;
  /** Why the last build failed. */
  error: string;
  canUndo: boolean;
  disabled: boolean;
  onAsk: (text: string) => void;
  onUndo: () => void;
  onRetry: () => void;
}

/** The conversation for the open dashboard, in the sidebar. */
export function Thread({
  view,
  tables,
  hasFolder,
  pending,
  building,
  progress,
  elapsed,
  error,
  canUndo,
  disabled,
  onAsk,
  onUndo,
  onRetry,
}: ThreadProps) {
  const box = useRef<HTMLDivElement>(null);
  const questions = view ? [view.doc.question, ...view.doc.history] : [];
  const unanswered = building || (!!error && !!pending);
  const followups = view?.doc.spec.followups ?? [];

  // Show the latest entry whenever something is added.
  useEffect(() => {
    const element = box.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [view, questions.length, pending, progress.length, error, building]);

  return (
    <div ref={box} className={styles.thread} role="log" aria-label="Conversation">
      {questions.length === 0 && !unanswered && (
        <p className={styles.empty}>
          {hasFolder
            ? 'Ask a question to build a dashboard.'
            : 'Open a folder, then ask a question to build a dashboard.'}
        </p>
      )}

      {view &&
        questions.map((question, i) => {
          const latest = i === questions.length - 1;
          return (
            <div key={i} className={styles.turn}>
              <div className={styles.ask}>{question}</div>
              <p className={styles.answer}>{i === 0 ? builtFrom(view, tables) : 'Updated the dashboard.'}</p>
              {latest &&
                view.notes.map((note) => (
                  <p key={note} className={styles.answer}>
                    {note}
                  </p>
                ))}
              {latest && <p className={styles.meta}>{meta(view)}</p>}
            </div>
          );
        })}

      {view && !unanswered && (canUndo || followups.length > 0) && (
        <>
          {canUndo && (
            <div className={styles.undo}>
              <TextButton disabled={disabled} onClick={onUndo}>
                Undo
              </TextButton>
            </div>
          )}
          {followups.length > 0 && (
            <div className={styles.follow} role="group" aria-labelledby="thread-ask-next">
              <p id="thread-ask-next" className={styles.followLabel}>
                Ask next
              </p>
              {followups.map((text) => (
                <Row
                  key={text}
                  wrap
                  className={styles.followRow}
                  disabled={disabled}
                  onClick={() => onAsk(text)}
                >
                  {text}
                </Row>
              ))}
            </div>
          )}
        </>
      )}

      {unanswered && (
        <div className={styles.turn}>
          <div className={styles.ask}>{pending}</div>
          {building ? (
            <Progress steps={progress} elapsed={elapsed} />
          ) : (
            <Note tone="error" className={styles.error} action={{ label: 'Try again', run: onRetry }}>
              {error}
            </Note>
          )}
        </div>
      )}
    </div>
  );
}

/** The build's steps so far: finished ones quiet, the current one with a spinner. */
function Progress({ steps, elapsed }: { steps: string[]; elapsed: number }) {
  const shown = steps.length > 0 ? steps : ['Starting'];
  return (
    <>
      <ol className={styles.steps}>
        {shown.map((step, i) => {
          const current = i === shown.length - 1;
          return (
            <li key={i} className={current ? styles.current : undefined}>
              {current && <Spinner size={12} />}
              {step.replace(/(…|\.\.\.)$/, '')}
            </li>
          );
        })}
      </ol>
      <p className={styles.meta}>{elapsed} s</p>
    </>
  );
}

/** "Built from 3 tables.", counting the folder's tables that the dashboard's queries name. */
function builtFrom(view: DashboardView, tables: TableInfo[]): string {
  const sql = view.doc.spec.widgets.map((widget) => `${widget.sql}\n${widget.trend_sql ?? ''}`).join('\n');
  const used = tables.filter((table) => {
    const name = table.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\w])${name}($|[^\\w])`, 'i').test(sql);
  }).length;
  return used > 0 ? `Built from ${plural(used, 'table')}.` : 'Built the dashboard.';
}

/** "4 charts · 3.2 s · ChatGPT". Counts panels, as the page header does: the finding and key figures are not charts. */
function meta(view: DashboardView): string {
  const charts = view.doc.spec.widgets.filter((widget) => widget.type !== 'hero' && widget.type !== 'kpi').length;
  const parts = [plural(charts, 'chart')];
  if (view.elapsed_ms > 0) parts.push(`${(view.elapsed_ms / 1000).toFixed(1)} s`);
  parts.push(view.provider_label);
  return parts.join(' · ');
}
