import type { LocalInstall } from '../../types';
import { cx } from '../../ui/util';
import type { LocalAi } from './useLocalAi';
import { bytesOf, speed, stageWords, timeLeft } from './units';
import styles from './InstallProgress.module.css';

/** The current stage's share done, 0 to 1, or null before the first event. */
function stageFraction(install: LocalInstall | null): number | null {
  if (!install || install.total <= 0) return null;
  return Math.min(1, install.received / install.total);
}

/** "1.2 of 2.7 GB · 18.4 MB/s · about 2 minutes left"; while checking, "1.2 of 2.7 GB checked". */
export function progressFigures(local: LocalAi): string {
  const install = local.install;
  if (!install || install.total <= 0) return '';
  const amount = bytesOf(install.received, install.total);
  if (install.stage === 'verifying') return `${amount} checked`;
  if (install.stage === 'extracting') return `${amount} unpacked`;
  const parts = [amount];
  if (local.rate) parts.push(speed(local.rate.bytesPerSecond), timeLeft(local.rate.secondsLeft));
  return parts.join(' · ');
}

function Bar({ value, label, thin }: { value: number | null; label: string; thin?: boolean }) {
  return (
    <div
      className={cx(styles.track, thin && styles.thin)}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
    >
      <div className={styles.fill} style={{ width: `${(value ?? 0) * 100}%` }} />
    </div>
  );
}

/** The download's stage, a bar for that stage, and its figures: for the setup page. */
export function InstallProgress({ local, modelName }: { local: LocalAi; modelName: string }) {
  const words = stageWords(local.install, modelName, local.usingFile);
  const value = stageFraction(local.install);
  const figures = progressFigures(local);
  return (
    <div className={styles.box}>
      <div className={styles.head}>
        <span className={styles.stage} aria-live="polite">
          {words}
        </span>
        {value !== null && <span className={styles.percent}>{Math.floor(value * 100)}%</span>}
      </div>
      <Bar value={value} label={words} />
      {/* Kept even when empty so the box does not change height as the figures arrive. */}
      <p className={styles.figures}>{figures || ' '}</p>
    </div>
  );
}

/** One line and a thin bar: for the private AI's block in Settings. */
export function InstallLine({ local, modelName }: { local: LocalAi; modelName: string }) {
  const words = stageWords(local.install, modelName, local.usingFile);
  const figures = progressFigures(local);
  return (
    <div className={styles.line}>
      <p className={styles.lineText}>
        <span className={styles.lineStage}>{words}</span>
        {figures && <span className={styles.lineFigures}> · {figures}</span>}
      </p>
      <Bar value={stageFraction(local.install)} label={words} thin />
    </div>
  );
}
