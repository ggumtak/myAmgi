import type { ReactNode } from 'react';
import { IconCheck } from './Icons';

export interface RingProps {
  /** Progress 0..1 (clamped). */
  value: number;
  /** Outer size in px (default 72). */
  size?: number;
  /** Stroke width in px (default 10). */
  stroke?: number;
  /** Centre content. Default: the rounded percentage, or a check when `done`. */
  label?: ReactNode;
  /** Full ring with a check mark in the centre. */
  done?: boolean;
  /** Hide the centre label entirely (e.g. "오늘은 쉬는 날"). */
  hideLabel?: boolean;
  className?: string;
  'aria-label'?: string;
}

/** Daily-goal ring (UI_SPEC §2): SVG, --line track, --green value, round caps. */
export function Ring({
  value,
  size = 72,
  stroke = 10,
  label,
  done = false,
  hideLabel = false,
  className = '',
  'aria-label': ariaLabel,
}: RingProps) {
  const clamped = done ? 1 : Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const pct = done
    ? 100
    : clamped <= 0
      ? 0
      : clamped >= 1
        ? 100
        : Math.min(99, Math.max(1, Math.floor(clamped * 100)));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped);
  const centre =
    label ?? (done ? <IconCheck size={Math.round(size * 0.4)} strokeWidth={3.2} /> : `${pct}%`);

  return (
    <div
      className={`amgi-ring ${done ? 'is-done' : ''} ${className}`.replace(/\s+/g, ' ').trim()}
      style={{ width: size, height: size, ['--ring-inner' as string]: `${stroke}px` }}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={ariaLabel}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="amgi-ring-track"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
        />
        {clamped > 0 && (
          <circle
            className="amgi-ring-value"
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
          />
        )}
      </svg>
      {!hideLabel && <span className="amgi-ring-label">{centre}</span>}
    </div>
  );
}
