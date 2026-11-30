// What the service worker shows when a page is opened without a signal (field-mode.md §1).
// In the admin's look (TF-UI-40): a centred white card on the console surface, its one action
// thumb-sized.
import type { Metadata } from 'next';
import { cn, opsCta } from '../../components/ds';
import { runtimeBrand } from '../../lib/brand';

export const metadata: Metadata = { title: 'No signal' };

export default async function OfflinePage() {
  const brand = await runtimeBrand();
  return (
    <main
      id="main"
      data-ds
      className="grid min-h-dvh grid-cols-1 place-items-center bg-page px-4 py-10 text-ink"
    >
      <section
        aria-labelledby="offline-title"
        className="flex w-full max-w-md flex-col items-start gap-3 rounded-container border border-border bg-surface p-6 shadow-xs sm:p-8"
      >
        <p className="text-sm font-semibold text-ink-muted">{brand.names.ops}</p>
        <h1 id="offline-title" className="text-2xl leading-tight font-bold tracking-tight">
          No signal here
        </h1>
        <p className="text-sm leading-relaxed text-ink-muted">
          This page needs a connection. Inspection reports you saved are still on this phone and go
          out by themselves when the signal is back.
        </p>
        <a className={cn(opsCta('brand', 'lg'), 'mt-2 min-h-11 w-full sm:w-auto')} href="/field">
          Try again
        </a>
      </section>
    </main>
  );
}
