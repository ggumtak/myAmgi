import type { ReactNode } from 'react';

export interface LoadingStateProps {
  /** Shown as static text in e-ink and to screen readers. */
  label?: string;
  /** Fill the remaining height of a flex-column parent (e.g. the shell's main slot). */
  fill?: boolean;
  className?: string;
}

/** Three bouncing dots ("불러오는 중…" as static text in e-ink). */
export function LoadingState({ label = '불러오는 중…', fill = false, className = '' }: LoadingStateProps) {
  return (
    <div
      className={`amgi-state amgi-loading ${fill ? 'amgi-state-fill' : ''} ${className}`
        .replace(/\s+/g, ' ')
        .trim()}
      role="status"
      aria-live="polite"
    >
      <LoadingDots />
      <span className="amgi-loading-text">{label}</span>
    </div>
  );
}

/** Just the three dots, for inline use (buttons, rows). */
export function LoadingDots() {
  return (
    <span className="amgi-dots" aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  body?: ReactNode;
  /** Anything between the text and the buttons. */
  children?: ReactNode;
  /** One primary + one secondary button (`.amgi-btn …`), stacked. */
  actions?: ReactNode;
  fill?: boolean;
  className?: string;
}

/** Centred column: optional icon, 24/900 title, 15/600 body, stacked actions. */
export function EmptyState({ icon, title, body, children, actions, fill = false, className = '' }: EmptyStateProps) {
  return (
    <div
      className={`amgi-state ${fill ? 'amgi-state-fill' : ''} ${className}`.replace(/\s+/g, ' ').trim()}
    >
      {icon && (
        <span className="amgi-state-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <h2 className="amgi-state-title">{title}</h2>
      {body && <p className="amgi-state-body">{body}</p>}
      {children}
      {actions && <div className="amgi-state-actions">{actions}</div>}
    </div>
  );
}
