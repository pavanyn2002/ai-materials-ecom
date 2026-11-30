// A gate in the site's look (TF-UI-40): a page outside the site's chrome with one decision on it
// (signing in) or one message (offline), as one centred white panel on the cream page with the
// brand's mark over its heading. A server component and a `data-ds` root; it holds no words.
import type { ReactNode } from 'react';

/** The gate's one heading, in Poppins. */
// i18n-ignore: class names
export const GATE_TITLE =
  'font-heading text-ink text-3xl leading-tight font-bold tracking-tight text-balance [overflow-wrap:anywhere]';

/** The brand's mark and name at the top of the panel. */
// i18n-ignore: class names
export const GATE_MARK =
  'font-heading text-brand-ink focus-visible:ring-focus-ring flex items-center gap-2 self-start rounded-sm text-lg font-bold whitespace-nowrap outline-none focus-visible:ring-3';

/** The page's `main`, holding the one panel its heading names. */
export function Gate({ labelledBy, children }: { labelledBy: string; children: ReactNode }) {
  return (
    <main
      id="main"
      data-ds
      className="grid min-h-dvh grid-cols-[minmax(0,1fr)] content-center bg-page px-4 py-6 text-ink sm:py-10"
    >
      <section
        aria-labelledby={labelledBy}
        className="mx-auto flex w-full max-w-md min-w-0 flex-col gap-5 rounded-container border border-border bg-surface p-6 shadow-raised sm:p-8"
      >
        {children}
      </section>
    </main>
  );
}
