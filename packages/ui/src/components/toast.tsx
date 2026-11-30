'use client';
// Toasts: short confirmations announced to screen readers. Errors stay until dismissed, so
// nobody misses one that disappeared while they were reading something else.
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
import { cx } from './primitives';

export interface ToastInput {
  title: string;
  body?: string;
  tone?: 'info' | 'success' | 'warning' | 'danger';
  /** Auto-dismiss delay; errors ignore it and stay until closed. */
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

const DEFAULT_DURATION_MS = 5_000;
const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
  }, []);

  const show = useCallback(
    (input: ToastInput) => {
      next.current += 1;
      const id = next.current;
      setToasts((current) => [...current, { ...input, id }]);
      if (input.tone !== 'danger') {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), input.durationMs ?? DEFAULT_DURATION_MS),
        );
      }
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const polite = toasts.filter((toast) => toast.tone !== 'danger');
  const urgent = toasts.filter((toast) => toast.tone === 'danger');
  const render = (toast: ToastItem) => (
    <div key={toast.id} className={cx('ui-toast', toast.tone && `ui-toast--${toast.tone}`)}>
      <p className="ui-toast__title">{toast.title}</p>
      {toast.body && <p className="ui-toast__body">{toast.body}</p>}
      <button
        type="button"
        className="ui-toast__close"
        aria-label={`Dismiss: ${toast.title}`}
        onClick={() => dismiss(toast.id)}
      >
        ×
      </button>
    </div>
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="ui-toasts">
        <div role="status" aria-live="polite">
          {polite.map(render)}
        </div>
        <div role="alert" aria-live="assertive">
          {urgent.map(render)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

/** Returns `toast(input)`; must be used inside ToastProvider. */
export function useToast(): (toast: ToastInput) => void {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside <ToastProvider>.');
  return useMemo(() => show, [show]);
}
