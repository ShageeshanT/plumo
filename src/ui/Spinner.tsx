import { cx } from './util';
import styles from './Spinner.module.css';

export interface SpinnerProps {
  /** 16px (default) beside body text and in buttons, 12px beside small text. */
  size?: 16 | 12;
  /** Spoken name ("Loading"). Without it the spinner is hidden from screen readers. */
  label?: string;
  className?: string;
}

/** A thin ring in the current text colour. */
export function Spinner({ size = 16, label, className }: SpinnerProps) {
  const stroke = size === 12 ? 2 : 1.5;
  return (
    <svg
      className={cx(styles.spinner, className)}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth={stroke} opacity="0.22" />
      <path
        d="M8 1.75a6.25 6.25 0 0 1 6.25 6.25"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
      />
    </svg>
  );
}
