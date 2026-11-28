import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';

export interface ClampedTextProps {
  /** Sanitised HTML to show (mutually exclusive with children). */
  html?: string;
  children?: React.ReactNode;
  className?: string;
  /** Lines shown while collapsed (default 2). */
  lines?: number;
}

/**
 * Text collapsed to a few lines with a "더 보기 / 접기" toggle that only appears when
 * the text is actually longer than that. Remount (via `key`) to reset it for another deck.
 */
export const ClampedText: React.FC<ClampedTextProps> = ({ html, children, className = '', lines = 2 }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el || expanded) return;
    setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [expanded]);

  useLayoutEffect(() => {
    measure();
    const el = ref.current;
    if (!el) return;
    // Late images change the content height without resizing the clamped box.
    el.addEventListener('load', measure, true);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => measure());
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('load', measure, true);
      ro?.disconnect();
    };
  }, [measure, html, children]);

  const style = { '--clamp-lines': lines } as React.CSSProperties;

  return (
    <div className={`amgi-clamp ${expanded ? 'is-expanded' : ''}`}>
      {html !== undefined ? (
        <div
          ref={ref}
          className={`amgi-clamp-body ${className}`}
          style={style}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div ref={ref} className={`amgi-clamp-body ${className}`} style={style}>
          {children}
        </div>
      )}
      {(overflows || expanded) && (
        <button
          type="button"
          className="amgi-btn amgi-btn-ghost amgi-btn-sm amgi-clamp-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? '접기' : '더 보기'}
        </button>
      )}
    </div>
  );
};
