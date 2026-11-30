'use client';
// Toasts (ADR-0025 D2: the existing provider, restyled): short confirmations announced to screen
// readers. A danger toast is assertive and stays until dismissed, so nobody misses one that went
// while they were reading something else; the others are polite and leave after a few seconds.
import { X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { tv } from 'tailwind-variants';
import { Button } from './button';
import { TOAST_DURATION_MS } from './toast-timing';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastInput {
  title: string;
  body?: string;
  tone?: ToastTone;
  /** Auto-dismiss delay; a danger toast ignores it and stays until closed. */
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

const toast = tv({
  base: 'ds-toast rounded-container bg-surface text-ink shadow-overlay pointer-events-auto relative flex w-full flex-col gap-0.5 border py-3 ps-4 pe-12 text-sm',
  variants: {
    tone: {
      info: 'border-info-border',
      success: 'border-success-border',
      warning: 'border-warning-border',
      danger: 'border-danger-border bg-danger-bg text-danger-fg',
    },
  },
  defaultVariants: { tone: 'info' },
});

export interface ToastProviderProps {
  children: ReactNode;
  /** The dismiss button's accessible name for a toast, in the page's language. */
  dismissLabel?: (title: string) => string;
}

export function ToastProvider({
  children,
  dismissLabel = (title) => `Dismiss: ${title}`,
}: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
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
          setTimeout(() => dismiss(id), input.durationMs ?? TOAST_DURATION_MS),
        );
      }
    },
    [dismiss],
  );

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const render = (item: ToastItem) => (
    <div key={item.id} className={toast({ tone: item.tone })}>
      <p className="font-semibold">{item.title}</p>
      {item.body ? <p className="text-ink-muted">{item.body}</p> : null}
      <Button
        tone="ghost"
        size="icon"
        aria-label={dismissLabel(item.title)}
        onPress={() => dismiss(item.id)}
        className="absolute end-1.5 top-1.5 size-8"
      >
        <X aria-hidden />
      </Button>
    </div>
  );

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        data-ds
        className="pointer-events-none fixed inset-x-3 bottom-3 z-50 flex flex-col items-end gap-2 sm:start-auto sm:end-4 sm:bottom-4 sm:w-96"
      >
        <div role="status" aria-live="polite" className="flex w-full flex-col gap-2">
          {toasts.filter((item) => item.tone !== 'danger').map(render)}
        </div>
        <div role="alert" aria-live="assertive" className="flex w-full flex-col gap-2">
          {toasts.filter((item) => item.tone === 'danger').map(render)}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

/** Returns `toast(input)`; must be used inside a ToastProvider. */
export function useToast(): (toast: ToastInput) => void {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside <ToastProvider>.');
  return show;
}
