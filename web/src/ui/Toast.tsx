import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { copy } from '../copy/edits';
import { IconCheck, IconClose, IconShield, IconSpark } from './Icons';
import { noReply } from './noReply';

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
  action?: ToastAction;
}

interface ToastContextValue {
  showToast: (message: string, kind?: ToastKind, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

function isBriefToast(toast: Pick<ToastItem, 'kind' | 'action'>) {
  return toast.kind !== 'error' && !toast.action;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (text: string, kind: ToastKind = 'info', action?: ToastAction) => {
      const message = noReply(text) ? copy['engine.noReply'] : text;
      const id = nextId.current++;
      const toast = { id, message, kind, action };
      setToasts((prev) => [...prev.filter((item) => !isBriefToast(item)).slice(-2), toast]);
      const isEink =
        typeof document !== 'undefined' && document.documentElement.dataset.theme === 'eink';
      const duration = action
        ? 5500
        : isBriefToast(toast) && message.length <= 40
          ? isEink
            ? 3200
            : 2400
          : isEink
            ? 4200
            : 3400;
      const timer = window.setTimeout(() => dismiss(id), duration);
      timers.current.set(id, timer);
    },
    [dismiss]
  );

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach((t) => window.clearTimeout(t));
      activeTimers.clear();
    };
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="amgi-toast-region" aria-live="polite" aria-atomic="true">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`amgi-toast amgi-toast-${toast.kind}`}
            data-brief={isBriefToast(toast) || undefined}
          >
            {!isBriefToast(toast) && (
              <span className="amgi-toast-icon" aria-hidden="true">
                {toast.kind === 'success' ? (
                  <IconCheck size={20} />
                ) : toast.kind === 'error' ? (
                  <IconShield size={20} />
                ) : (
                  <IconSpark size={20} />
                )}
              </span>
            )}
            <span className="amgi-toast-message">{toast.message}</span>
            {toast.action && (
              <button
                type="button"
                className="amgi-toast-action compact"
                data-compact="true"
                onClick={() => {
                  const fn = toast.action?.onClick;
                  dismiss(toast.id);
                  if (fn) void fn();
                }}
              >
                {toast.action.label}
              </button>
            )}
            {!isBriefToast(toast) && (
              <button
                type="button"
                className="amgi-toast-close compact"
                data-compact="true"
                onClick={() => dismiss(toast.id)}
                aria-label="알림 닫기"
              >
                <IconClose size={18} />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
