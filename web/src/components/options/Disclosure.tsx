import type React from 'react';
import { useId, useState } from 'react';
import { IconChevronDown } from '../../ui';
import './disclosure.css';

export interface DisclosureProps {
  /** Row title, e.g. "자세한 통계" / "고급 설정". */
  title: string;
  /** One short muted line under the title telling what is inside. */
  hint?: string;
  /** Uncontrolled initial state (closed by default). */
  defaultOpen?: boolean;
  /** Controlled state (optional). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: React.ReactNode;
}

/**
 * Shared collapsed section used by the stats, deck options and editor screens:
 * one full-width button row (title + optional hint + chevron, `aria-expanded`),
 * content rendered below only while open.
 */
export const Disclosure: React.FC<DisclosureProps> = ({
  title,
  hint,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  className,
  children,
}) => {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const panelId = useId();
  const toggle = () => {
    const next = !open;
    if (openProp === undefined) setOpenState(next);
    onOpenChange?.(next);
  };
  return (
    <div className={`amgi-disclosure ${open ? 'is-open' : ''} ${className ?? ''}`.trim()}>
      <button
        type="button"
        className="amgi-disclosure-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
      >
        <span className="amgi-disclosure-text">
          <span className="amgi-disclosure-title">{title}</span>
          {hint && <span className="amgi-disclosure-hint">{hint}</span>}
        </span>
        <IconChevronDown size={20} className="amgi-disclosure-chevron" />
      </button>
      {open && (
        <div id={panelId} className="amgi-disclosure-panel">
          {children}
        </div>
      )}
    </div>
  );
};
