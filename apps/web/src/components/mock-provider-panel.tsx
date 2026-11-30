// The mock payment and e-sign providers' pages (development and CI only; TF-UI-11): one white
// panel on the cream page, marked as a test provider, with what it asks and its buttons. The real
// providers (Razorpay, the e-sign provider) host their own pages.
import type { ReactNode } from 'react';
import { Notice } from './account/ds';

export function MockProviderPanel({
  id,
  badge,
  title,
  note,
  error,
  children,
}: {
  /** The heading's id, which names the panel. */
  id: string;
  /** Says this is a test provider, never a real payment or signature. */
  badge: ReactNode;
  title: ReactNode;
  note?: ReactNode;
  /** The provider could not do it: said at once. */
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" data-ds className="grid min-h-dvh place-items-center bg-page px-4 py-10">
      <section
        aria-labelledby={id}
        className="flex w-full max-w-md flex-col items-start gap-4 rounded-container border border-dashed border-border-strong bg-surface p-6 shadow-raised sm:p-8"
      >
        <p className="rounded-full bg-warning-bg px-3 py-1 text-xs font-bold tracking-widest text-warning-fg uppercase">
          {badge}
        </p>
        <h1
          id={id}
          className="font-heading text-2xl leading-tight font-bold tracking-tight text-balance text-ink"
        >
          {title}
        </h1>
        {note ? <p className="text-sm leading-relaxed text-ink-muted">{note}</p> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {children}
      </section>
    </main>
  );
}

/** The panel's buttons: the one that does it first. */
// i18n-ignore: class names
export const MOCK_ACTIONS = 'flex w-full flex-wrap items-center gap-3';
