import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { IconCheck } from './Icons';
import { SheetOrDialog } from './SheetOrDialog';

export interface ActionMenuItem {
  id: string;
  label: string;
  description?: string;
  icon?: ReactNode;
  selected?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

export interface ActionMenuProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  items: ActionMenuItem[];
}

export function ActionMenu({
  open,
  onClose,
  title,
  subtitle,
  items,
}: ActionMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);
  // Reserve the leading icon slot for every row when any row has an icon so labels align.
  const hasAnyIcon = items.some((item) => Boolean(item.icon));

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    const list = listRef.current;
    if (!list) return;
    const buttons = Array.from(
      list.querySelectorAll<HTMLButtonElement>('button.amgi-action-item:not(:disabled)')
    );
    if (buttons.length === 0) return;
    e.preventDefault();
    const activeIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Home') {
      buttons[0].focus();
    } else if (e.key === 'End') {
      buttons[buttons.length - 1].focus();
    } else if (e.key === 'ArrowDown') {
      buttons[(activeIdx + 1 + buttons.length) % buttons.length].focus();
    } else {
      buttons[(activeIdx - 1 + buttons.length) % buttons.length].focus();
    }
  };

  return (
    <SheetOrDialog open={open} onClose={onClose} title={title} subtitle={subtitle}>
      <div
        ref={listRef}
        className="amgi-action-list"
        role="menu"
        aria-label={title}
        onKeyDown={handleKeyDown}
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role={item.selected !== undefined ? 'menuitemradio' : 'menuitem'}
            aria-checked={item.selected !== undefined ? item.selected : undefined}
            disabled={item.disabled}
            className={`amgi-action-item ${
              item.destructive ? 'amgi-action-item-danger' : ''
            } ${item.selected ? 'is-selected' : ''}`.trim()}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {hasAnyIcon && (
              <span className="amgi-action-item-icon" aria-hidden="true">
                {item.icon ?? null}
              </span>
            )}
            <span className="amgi-action-item-text">
              <span>{item.label}</span>
              {item.description && (
                <span className="amgi-action-item-desc">{item.description}</span>
              )}
            </span>
            {item.selected && (
              <span className="amgi-action-item-check" aria-hidden="true">
                <IconCheck size={20} />
              </span>
            )}
          </button>
        ))}
      </div>
    </SheetOrDialog>
  );
}
